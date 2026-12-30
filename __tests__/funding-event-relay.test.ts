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
  send.mockResolvedValueOnce(new Response(null,{status:401}));
  expect(await deliverFundingEvent(input,send)).toBe('configuration');
  send.mockResolvedValueOnce(new Response(null,{status:503}));
  expect(await deliverFundingEvent(input,send)).toBe('unconfirmed');
});

test('only exact durable receipt can authorize lead projection',async()=>{
  const pageId='12345678-1234-1234-1234-123456789abc';
  const base={formId:'w4R2Ad',submissionId:'demo',email:'demo@example.invalid',notionPageId:pageId,firstName:'Mary Ann',lastName:'Example'};
  vi.stubEnv('FUNDING_EVENT_RELAY','enabled');
  vi.stubEnv('FUNDING_EVENT_INGEST_SECRET','x'.repeat(32));
  vi.stubEnv('FUNDING_EVENT_ORIGIN','https://example.invalid');
  const payloads:Record<string,unknown>[]=[];
  const send=vi.fn(async (_url:RequestInfo|URL,opts?:RequestInit)=>{
    payloads.push(JSON.parse(String(opts?.body)));
    return Response.json({dispatch:false,outcome:'received'});
  });
  for(const persistedRequestId of ['tally:w4R2Ad:demo','tally-session:legacy',undefined]){
    expect(await deliverFundingEvent({...base,persistedRequestId},send)).toBe('accepted');
  }
  expect(payloads[0]).toEqual({form_id:'w4R2Ad',submission_id:'demo',channel:'portal',event_type:'funding.application.received',
    email:'demo@example.invalid',request_id:'tally:w4R2Ad:demo',projection:{notion_page_id:pageId,first_name:'Mary Ann',last_name:'Example'}});
  expect(payloads[1]).not.toHaveProperty('projection');
  expect(payloads[2]).not.toHaveProperty('projection');
});