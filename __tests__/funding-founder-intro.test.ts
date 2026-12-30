import {describe,it,expect,vi} from 'vitest';
import {applicantZone,p01Schedule,scheduleFounderIntroduction,P01_TEMPLATE_ID} from '../lib/funding-founder-intro';
import type {ParsedTallySubmission} from '../lib/tally-webhook';
import type {FundingLeadResult} from '../lib/funding-leads';
const original='2026-12-30T23:30:00Z'; // 6:30 PM EST
const input:ParsedTallySubmission={formId:'w4R2Ad',kind:'funding_application',submissionId:'synthetic-p01',eventId:'test',eventType:'FORM_RESPONSE',createdAt:original,hidden:{},fields:{email:'test@example.invalid',firstName:'Example',postalCode:'22306',state:'VA'},fundingEvidence:{classification:'business',consent:{status:'granted',granted:true,version:'synthetic',recorded_at:original,contact:'yes',privacy:'yes'}}};
const persisted={success:true,status:200,result:'created',externalLeadId:'tally:w4R2Ad:synthetic-p01'} as FundingLeadResult;
const env:NodeJS.ProcessEnv={NODE_ENV:'test',VERCEL_ENV:'production',FUNDING_P01_MODE:'live',RESEND_API_KEY:'test',FUNDING_EVENT_ORIGIN:'https://example.invalid',FUNDING_EVENT_INGEST_SECRET:'z'.repeat(48)};
const opts=(fetcher:typeof fetch)=>({env,now:Date.parse(original)+1000,fetcher});
describe('P01 scheduling',()=>{
 it('keeps the 33-minute delay and precise evening cutoff',()=>{
   expect(new Date(p01Schedule(Date.parse(original),'America/New_York')).toISOString()).toBe('2026-12-31T00:03:00.000Z');
   expect(new Date(p01Schedule(Date.parse('2026-12-31T01:27:00Z'),'America/New_York')).toISOString()).toBe('2026-12-31T02:00:00.000Z');
   expect(new Date(p01Schedule(Date.parse('2026-12-31T01:28:00Z'),'America/New_York')).toISOString()).toBe('2026-12-31T12:35:00.000Z');
   expect(new Date(p01Schedule(Date.parse('2026-12-30T10:00:00Z'),'America/New_York')).toISOString()).toBe('2026-12-30T12:35:00.000Z');
 });
 it('handles actual postal zones and DST',()=>{
  expect(applicantZone('85281','AZ')).toBe('America/Phoenix');
  expect(applicantZone('94110','CA')).toBe('America/Los_Angeles');
  expect(new Date(p01Schedule(Date.parse('2027-03-14T06:30:00Z'),'America/New_York')).toISOString()).toBe('2027-03-14T11:35:00.000Z');
 });
 it('uses native published template, native Resend schedule and CRM logging once per request',async()=>{
  const fetcher=vi.fn(async(url:string)=>url.endsWith('/api/funding-p01-preflight')?Response.json({outcome:'allow'}):Response.json({id:'synthetic'})) as unknown as typeof fetch;
  expect((await scheduleFounderIntroduction(input,persisted,opts(fetcher))).status).toBe('scheduled');
  const calls=(fetcher as any).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[1][0]).toBe('https://api.resend.com/emails');
  const body=JSON.parse(calls[1][1].body);
  expect(body).toMatchObject({to:['test@example.invalid'],bcc:['6891090@bcc.hubspot.com'],subject:"Example, what's the bigger plan?",scheduled_at:'2026-12-31T00:03:00.000Z',template:{id:P01_TEMPLATE_ID,variables:{APPLICANT_FIRST_NAME:'Example'}}});
  expect(body).not.toHaveProperty('html');expect(calls[1][1].headers['Idempotency-Key']).toBe('funding-p01/w4R2Ad/synthetic-p01');
 });
 it('does not send when prior outreach exists, identity held or consent absent',async()=>{
  const fetcher=vi.fn(async()=>Response.json({outcome:'skip'})) as unknown as typeof fetch;
  expect((await scheduleFounderIntroduction(input,persisted,opts(fetcher))).reason).toBe('prior_outreach');
  expect((fetcher as any).mock.calls).toHaveLength(1);
  expect((await scheduleFounderIntroduction({...input,fundingEvidence:undefined},persisted,opts(fetcher))).status).toBe('skipped');
  expect((await scheduleFounderIntroduction(input,{...persisted,externalLeadId:'other'},opts(fetcher))).status).toBe('skipped');
 });
 it('does not replay before cutover or send stale requests immediately',async()=>{
  const fetcher=vi.fn(async()=>{throw new Error('not called')}) as unknown as typeof fetch;
  expect((await scheduleFounderIntroduction(input,persisted,{...opts(fetcher),now:Date.parse(original)+34*60000})).status).toBe('skipped');
  expect((await scheduleFounderIntroduction({...input,createdAt:'2026-12-30T12:00:00Z'},persisted,opts(fetcher))).status).toBe('skipped');
  expect((fetcher as any).mock.calls).toHaveLength(0);
 });
});
