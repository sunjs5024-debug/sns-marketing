import assert from 'node:assert/strict';
import { relayBankSms, SMS_RELAY_TIMEOUT_MS } from '../server/utils/sms-relay';

const config = { token: 'test-only', url: 'https://relay.example.test/api/sms' };
const checks: string[] = [];
async function check(name: string, fn: () => Promise<void>) { await fn(); checks.push(name); }

await check('A valid match arriving after the former four-second deadline is accepted', async () => {
  let calls = 0;
  const result = await relayBankSms('synthetic-message', undefined, config, (async (url, init) => {
    calls++; assert.equal(url, config.url);
    assert.equal(new Headers(init?.headers).get('x-sms-token'), 'test-only');
    assert.deepEqual(JSON.parse(String(init?.body)), { from: null, text: 'synthetic-message' });
    await new Promise(resolve => setTimeout(resolve, 4300));
    assert.equal(init?.signal?.aborted, false);
    return Response.json({ ok: true, matched: true });
  }) as typeof fetch);
  assert.equal(result.state, 'matched'); assert.equal(calls, 1);
  assert.equal(SMS_RELAY_TIMEOUT_MS, 25000);
});
await check('Only a successful explicit negative result is unmatched', async () => {
  for (const [response, expected] of [
    [Response.json({ ok: true, matched: false }), 'unmatched'],
    [Response.json({ ok: true, matched: true }), 'matched'],
    [Response.json({ ok: true, matched: false, alreadyProcessed: true }), 'unconfirmed'],
    [Response.json({ matched: false }), 'unconfirmed'],
    [Response.json({ ok: true, matched: true }, { status: 500 }), 'unconfirmed'],
    [new Response('<html>error</html>'), 'unconfirmed'],
    [Response.json({ error: 'unauthorized' }, { status: 401 }), 'unconfirmed'],
  ] as const) {
    const result = await relayBankSms('fixture', undefined, config, (async () => response) as typeof fetch);
    assert.equal(result.state, expected);
  }
});
await check('Timeout and network errors are unconfirmed and are never retried', async () => {
  for (const kind of ['TimeoutError', 'AbortError', 'TypeError']) {
    let calls = 0;
    const result = await relayBankSms('fixture', undefined, config, (async () => {
      calls++; const e = new Error('contains hypothetical private provider details'); e.name = kind; throw e;
    }) as typeof fetch);
    assert.equal(result.state, 'unconfirmed'); assert.equal(calls, 1);
    assert(!JSON.stringify(result).includes('private'));
  }
});
await check('Missing configuration sends no network request', async () => {
  const result = await relayBankSms('fixture', undefined, {}, (async () => { throw new Error('must not call'); }) as typeof fetch);
  assert.equal(result.state, 'disabled');
});
console.log(JSON.stringify({ scope: 'Synthetic messages and mocked transport; no production writes, messages or supplier orders', checks }, null, 2));
