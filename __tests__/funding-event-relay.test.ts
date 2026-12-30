import { test, expect, vi, afterEach } from 'vitest';
import { relayFundingEvent, deliverFundingEvent } from '../lib/funding-event-relay';
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
test('relay is opt-in, minimal and does not retry',async()=>{
  const input={formId:'w4R2Ad',submissionId:'demo',email:'demo@example.invalid'};
  const send=vi.fn(async (url:RequestInfo|URL,opts?:RequestInit)=>{
    expect(url).toBe('https://example.invalid/api/funding-event-ingest');
    expect(opts?.redirect).toBe('error');
    expect(opts?.headers).toEqual({Authorization:'Bearer '+'x'.repeat(32),'Content-Type':'application/json'});
    expect(JSON.parse(String(opts?.body))).toEqual({form_id:'w4R2Ad',submission_id:'demo',channel:'portal',event_type:'funding.application.received',email:'demo@example.invalid'});
    return Response.json({dispatch:false,outcome:'duplicate'});
  });
  vi.stubEnv('FUNDING_EVENT_RELAY','off');
  vi.stubGlobal('fetch',send);
  expect(await relayFundingEvent(input)).toBe('disabled');
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv('FUNDING_EVENT_RELAY','enabled');
  vi.stubEnv('FUNDING_EVENT_INGEST_SECRET','x'.repeat(32));
  vi.stubEnv('FUNDING_EVENT_ORIGIN','https://example.invalid');
  expect(await relayFundingEvent(input)).toBe('accepted');
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(new Response(null,{status:409}));
  expect(await deliverFundingEvent(input,send)).toBe('review');
  send.mockRejectedValueOnce(new Error('timeout'));
  expect(await deliverFundingEvent(input,send)).toBe('unconfirmed');
  expect(send).toHaveBeenCalledTimes(3);
});
