// A transport failure is not evidence that no order matched. Never retry here:
// the receiving worker may already have confirmed payment or contacted a supplier.
export type SmsRelayResult = {
  state: 'matched' | 'unmatched' | 'unconfirmed' | 'disabled';
  reason?: 'timeout' | 'network' | 'http' | 'invalid-response';
  status?: number;
};

export const SMS_RELAY_TIMEOUT_MS = 25_000;

export async function relayBankSms(
  text: string,
  from: string | undefined,
  config: { token?: string; url?: string },
  transport: typeof fetch = fetch,
): Promise<SmsRelayResult> {
  if (!config.token) return { state: 'disabled' };
  try {
    const response = await transport(config.url || 'https://nowsns.com/api/sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SMS-Token': config.token },
      body: JSON.stringify({ from: from ?? null, text }),
      signal: AbortSignal.timeout(SMS_RELAY_TIMEOUT_MS),
    });
    if (!response.ok) return { state: 'unconfirmed', reason: 'http', status: response.status };
    const result = await response.json().catch(() => null) as { ok?: boolean; matched?: boolean; alreadyProcessed?: boolean } | null;
    if (result?.ok === true && result.matched === true) return { state: 'matched' };
    if (result?.ok === true && result.matched === false && !result.alreadyProcessed) return { state: 'unmatched' };
    return { state: 'unconfirmed', reason: 'invalid-response' };
  } catch (error) {
    return { state: 'unconfirmed', reason: error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'network' };
  }
}
