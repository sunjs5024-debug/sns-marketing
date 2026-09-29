import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const source = fs.readFileSync(new URL('../server/api/charge/webhook/sms.post.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const checks: string[] = [];
for (const state of ['matched', 'unmatched', 'unconfirmed', 'disabled']) {
  const notifications: string[] = [], jobs: Promise<unknown>[] = [];
  let relayCalls = 0, saved = 0;
  const exports: Record<string, any> = {};
  const context = vm.createContext({ exports, process: { env: { SMS_WEBHOOK_SECRET: 'test-only', BRANCH2_SMS_TOKEN: 'fixture' } },
    console: { warn() {} },
    require(name: string) {
      if (name === 'zod') return { z };
      if (name.endsWith('/sms-relay')) return { relayBankSms: async () => { relayCalls++; return { state, reason: 'timeout' }; } };
      if (name.endsWith('/prisma')) return { prisma: {
        bankSms: { create: async () => { saved++; return { id: 'synthetic-only' }; } },
        charge: { findMany: async () => [] }, order: { findMany: async () => [] },
      } };
      if (name.endsWith('/smm-dispatch')) return { dispatchOrderToProviders: async () => { throw Error('No order may be dispatched in this fixture'); } };
      if (name.endsWith('/telegram')) return new Proxy({}, { get: (_target, prop) => async () => { notifications.push(String(prop)); } });
      throw Error('Unexpected import '+name);
    },
    defineEventHandler: (handler: unknown) => handler,
    setResponseHeader() {}, getHeader: () => 'test-only', getQuery: () => ({}),
    readBody: async () => ({ text: '[KB]\n검증고객\n입금\n13,200\n잔액0' }),
    createError: (details: object) => Object.assign(new Error('Synthetic request error'), details),
  });
  vm.runInContext(compiled, context);
  const pending = exports.default({ context: { waitUntil(job: Promise<unknown>) { jobs.push(job); } } });
  assert.equal(jobs.length, 1, 'protect the entire request before it yields');
  const result = await pending; await Promise.all(jobs);
  assert.equal(relayCalls, 1); assert.equal(saved, 1);
  assert.equal(result.matched, state === 'matched');
  assert.deepEqual(notifications, state === 'matched' ? [] : [state === 'unconfirmed' ? 'notifySmsRelayUnconfirmed' : 'notifySmsUnmatched']);
  checks.push(`Actual handler: ${state}, correct notification/response and one protected invocation`);
}
console.log(JSON.stringify({ scope: 'Compiled production handler with synthetic SMS and mocked database, relay and notifications', checks }, null, 2));
