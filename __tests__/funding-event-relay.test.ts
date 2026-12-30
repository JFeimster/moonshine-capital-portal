import { test, expect, vi, afterEach } from 'vitest';
import { relayFundingEvent, deliverFundingEvent } from '../lib/funding-event-relay';
afterEach(()=>{vi.unstubAllEnvs()});
test('relay is opt-in, minimal and does not retry',async()=>{
  const input={formId:'w4R2Ad',submissionId:'demo',email:'demo@example.invalid'};
  const send=vi.fn(async (_url:RequestInfo|URL,opts?:RequestInit)=>{
    expect(opts?.redirect).toBe('error');
    return Response.json({dispatch:false,outcome:'duplicate'});
  });
  vi.stubEnv('FUNDING_EVENT_RELAY','off');
  expect(await deliverFundingEvent(input,send)).toBe('disabled');
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv('FUNDING_EVENT_RELAY','enabled');
  vi.stubEnv('FUNDING_EVENT_INGEST_SECRET','x'.repeat(32));
  vi.stubEnv('FUNDING_EVENT_ORIGIN','https://example.invalid');
  expect(await relayFundingEvent(input)).toBe('disabled');
  expect(await deliverFundingEvent(input,send)).toBe('accepted');
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(new Response(null,{status:409}));
  expect(await deliverFundingEvent(input,send)).toBe('review');
  send.mockRejectedValueOnce(new Error('timeout'));
  expect(await deliverFundingEvent(input,send)).toBe('unconfirmed');
  expect(send).toHaveBeenCalledTimes(3);
});
