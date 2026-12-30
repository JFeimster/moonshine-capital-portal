import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/webhooks/tally/route';
import { FUNDING_QUESTIONS as Q } from '../lib/funding-consent';
import { FUNDING_RECEIPT_SUBJECT, FUNDING_RECEIPT_TEMPLATE_ID, FUNDING_RECEIPT_TEMPLATE_CUTOVER } from '../lib/funding-receipt';

const original = '2026-12-20T06:00:00Z';
const start = '2026-12-20T05:00:00Z';
const internalEmail = 'internal@example.invalid';
const applicantEmail = 'synthetic@example.invalid';
const secret = 'test-secret';

function setup(options: {
  mode?: string; vercel?: string; submission?: string; to?: string; at?: string; startAt?: string; nowAt?: string;
  denied?: boolean; notionFailure?: boolean; providerFailures?: number; sender?: string;
} = {}) {
  const formId = 'w4R2Ad';
  const {mode='live', vercel='production', submission='synthetic-funding', to=applicantEmail,
    at=original, startAt=start, denied=false, notionFailure=false, sender='funding@example.invalid'} = options;
  vi.stubEnv('TALLY_SIGNING_SECRET', secret);
  vi.stubEnv('NOTION_API_KEY', 'test-only');
  vi.stubEnv('NOTION_FUNDING_LEADS_DB_ID', 'test-database');
  vi.stubEnv('FUNDING_RECEIPT_MODE', mode);
  vi.stubEnv('VERCEL_ENV', vercel);
  vi.stubEnv('FUNDING_RECEIPT_START_AT', startAt);
  vi.stubEnv('FUNDING_RECEIPT_INTERNAL_EMAIL', internalEmail);
  vi.stubEnv('FUNDING_RECEIPT_FROM', sender);
  vi.stubEnv('RESEND_API_KEY', 'fake-test-key');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(options.nowAt ?? '2026-12-20T07:00:00Z'));

  const q = Q[formId];
  const receiptKey = 'tally:' + formId + ':' + submission;
  const choice = (key: string, value: string) => ({ key, type: 'MULTIPLE_CHOICE', value: [value] });
  const fields = [
    { label: 'Primary email', type: 'INPUT_EMAIL', value: to },
    { label: 'What is your first name?', type: 'INPUT_TEXT', value: 'Synthetic' },
    { label: 'What is your last name?', type: 'INPUT_TEXT', value: 'Probe' },
    choice('question_Obl60A',q.classification[1]),
    choice('question_VbjK8l',q.contact[denied ? 2 : 1]),
    choice('question_PbD700',q.privacy[1]),
  ];
  const request = (eventId = 'evt-funding-receipt', sign = true) => {
    const raw = JSON.stringify({eventId, eventType:'FORM_RESPONSE',
      data:{formId, submissionId:submission, createdAt:at, fields}});
    return new Request('http://localhost/api/webhooks/tally', {
      method:'POST', body:raw, headers:{
        'content-type':'application/json',
        'tally-signature':sign ? createHmac('sha256',secret).update(raw).digest('base64') : 'invalid',
      },
    });
  };

  let page:any = null;
  const writes:string[] = [];
  const accepted = new Set<string>();
  const mailCalls:{key:string; body:any}[] = [];
  let failures = options.providerFailures ?? 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const target = new URL(url);
    const data = JSON.parse(String(init.body || '{}'));
    if (target.href === 'https://api.resend.com/emails') {
      expect(page).not.toBeNull(); // Must persist before email delivery.
      const key = new Headers(init.headers).get('Idempotency-Key') ?? '';
      mailCalls.push({key, body:data});
      if (failures > 0) {
        failures--;
        return Response.json({message:'test failure'}, {status:503});
      }
      // Simulate the real provider's documented idempotency behavior.
      accepted.add(key);
      return Response.json({id:'synthetic-provider-id'});
    }
    if (target.hostname !== 'api.notion.com') throw new Error('Unexpected outbound request');
    if (target.pathname.endsWith('/query')) return Response.json({
      results: page && data.filter?.rich_text?.equals === receiptKey ? [page] : [],
    });
    if (target.pathname.endsWith('/pages') && init.method === 'POST') {
      writes.push('create');
      if (notionFailure) return Response.json({message:'test write failure'}, {status:503});
      const properties = Object.fromEntries(Object.entries(data.properties).map(([key, prop]: [string, any]) => [
        key, prop.rich_text ? {type:'rich_text', rich_text:prop.rich_text.map((t:any) => ({...t,plain_text:t.text.content}))} :
             prop.email ? {type:'email', ...prop} : prop,
      ]));
      page = {id:'mock-notion-page',properties};
      return Response.json(page);
    }
    throw new Error('Unexpected Notion operation');
  }));
  return {request, writes, mailCalls, accepted, fields, formId};
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('sends a responsive HTML receipt with text fallback after persistence; duplicate deliveries reuse one provider key and payload', async () => {
  const x = setup();
  expect((await (await POST(x.request())).json()).persistence).toBe('created');
  expect((await (await POST(x.request('evt-different'))).json()).persistence).toBe('duplicate_replayed');
  expect(x.writes).toEqual(['create']);
  expect(x.mailCalls).toHaveLength(2);
  expect(x.mailCalls[0]).toEqual(x.mailCalls[1]);
  expect(x.mailCalls[0]).toMatchObject({
    key:'funding-receipt/live/w4R2Ad/synthetic-funding',
    body:{
      from:'Moonshine Capital <funding@example.invalid>',
      to:[applicantEmail],subject:FUNDING_RECEIPT_SUBJECT,
      text:[
        "You recently submitted a funding request through Moonshine Capital. We've received it, and you didn't even have to fax us anything. I know. Revolutionary.",
        'Our team will review your request and reach out if we need anything else.',
        'Thanks for giving us the opportunity to help.',
        'The Funding Desk',
      ].join('\n\n'),
    },
  });
  expect(x.mailCalls[0].body.text).not.toContain(applicantEmail);
  const html = x.mailCalls[0].body.html;
  expect(html).toContain('fax us anything. I know. Revolutionary.');
  expect(html).toContain('https://media.giphy.com/media/l2SpMDbxk09bYpGPC/giphy.gif');
  expect(html).toContain('width="440"');
  expect(html).toContain('max-width:100%;height:auto');
  expect(html).toContain('Our team will review your request');
  expect(html).not.toContain(applicantEmail);
  expect(x.accepted.size).toBe(1);
});

it('retries only after the lead is saved and recovers without a second write', async () => {
  const x = setup({providerFailures:1});
  expect((await POST(x.request())).status).toBe(503);
  expect((await (await POST(x.request())).json()).persistence).toBe('duplicate_replayed');
  expect(x.writes).toEqual(['create']);
  expect(x.accepted.size).toBe(1);
});

it('never sends when persistence fails or the delivery is unsigned', async () => {
  const x = setup({notionFailure:true});
  expect((await POST(x.request('bad',false))).status).toBe(401);
  expect((await POST(x.request())).ok).toBe(false);
  expect(x.writes).toEqual(['create']);
  expect(x.mailCalls).toHaveLength(0);
});

it.each([
  {mode:'off'}, {mode:'internal'}, {vercel:'preview'}, {denied:true},
  {at:'2026-12-20T04:59:00Z'}, {at:'2026-12-19T10:00:00Z', startAt:'2026-12-19T00:00:00Z'},
  {at:'2026-12-20T08:00:00Z'}, {startAt:''}, {sender:''}, {submission:'receipt-smoke-no-live'},
  {mode:'internal', vercel:'preview', submission:'receipt-smoke-wrong-to'},
  {mode:'internal', submission:'receipt-smoke-no-prod', to:internalEmail},
])('does not send while disabled, stale, out of scope, or unapproved: %j', async options => {
  const x = setup(options);
  expect((await POST(x.request())).ok).toBe(true);
  expect(x.mailCalls).toHaveLength(0);
});

it('allows only a named internal address for synthetic deliveries outside production', async () => {
  const x = setup({mode:'internal', vercel:'preview', submission:'receipt-smoke-synthetic', to:internalEmail});
  expect((await POST(x.request())).ok).toBe(true);
  expect(x.mailCalls).toHaveLength(1);
  expect(x.mailCalls[0].body.to).toEqual([internalEmail]);
  expect(x.mailCalls[0].key).toBe('funding-receipt/internal/w4R2Ad/receipt-smoke-synthetic');
});

it('uses the published native template for new requests and preserves a single idempotency key', async()=>{
  const x=setup({at:FUNDING_RECEIPT_TEMPLATE_CUTOVER,nowAt:'2026-12-30T10:36:00Z',startAt:'2026-12-29T13:11:00Z'});
  expect((await POST(x.request())).ok).toBe(true);
  expect((await POST(x.request('replayed-event'))).ok).toBe(true);
  expect(x.mailCalls[0]).toEqual(x.mailCalls[1]);
  expect(x.mailCalls[0]).toEqual({
    key:'funding-receipt/live/w4R2Ad/synthetic-funding',
    body:{from:'Moonshine Capital <funding@example.invalid>',to:[applicantEmail],template:{id:FUNDING_RECEIPT_TEMPLATE_ID}},
  });
  expect(x.accepted.size).toBe(1);
});
it('keeps the original inline payload for a pre-cutover submission retried after cutover',async()=>{
  const x=setup({at:'2026-12-30T10:34:59Z',nowAt:'2026-12-30T10:36:00Z',startAt:'2026-12-29T13:11:00Z'});
  expect((await POST(x.request())).ok).toBe(true);
  expect(x.mailCalls[0].body.subject).toBe(FUNDING_RECEIPT_SUBJECT);
  expect(x.mailCalls[0].body.html).toContain('giphy.gif');
  expect(x.mailCalls[0].body).not.toHaveProperty('template');
});