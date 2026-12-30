import type { FundingLeadResult } from './funding-leads';
import type { ParsedTallySubmission } from './tally-webhook';

export const P01_TEMPLATE_ID = '691e5e2e-b7f8-4218-ba51-0a0156b33857';
export const P01_CUTOVER = '2026-12-30T13:15:00Z';
const MINUTE = 60000;
const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAILBOX = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const ZONES: Record<string,string> = Object.fromEntries(
  [['America/New_York','CT DE DC GA ME MD MA NH NJ NY NC OH PA RI SC VA VT WV'],
   ['America/Chicago','AR IL IA LA MN MS MO OK WI'],
   ['America/Denver','CO MT NM UT WY'],
   ['America/Phoenix','AZ'],
   ['America/Los_Angeles','CA WA'],
   ['Pacific/Honolulu','HI']].flatMap(([zone,states])=>states.split(' ').map(state=>[state,zone]))
);
function localParts(timestamp:number,zone:string) {
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(timestamp);
  const values = Object.fromEntries(parts.map(p=>[p.type,Number(p.value)]));
  return {year:values.year,month:values.month,day:values.day,hour:values.hour,minute:values.minute,second:values.second};
}
function asUTC(p:ReturnType<typeof localParts>) {
  return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
}
export function p01Schedule(original:number,zone:string):number {
  const p=localParts(original,zone);
  const minutes=p.hour*60+p.minute;
  if(minutes >= 7*60 && (minutes < 20*60+27 || minutes === 20*60+27 && p.second===0)) return original+33*MINUTE;
  const target=Date.UTC(p.year,p.month-1,p.day+(minutes>=20*60+27?1:0),7,35);
  let utc=target;
  for(let i=0;i<3;i++)utc+=target-asUTC(localParts(utc,zone));
  return utc;
}
export function applicantZone(postal:unknown,state:unknown):string|undefined {
  const zip=typeof postal==='string'?postal.trim().match(/^([0-9]{5})(?:-[0-9]{4})?$/)?.[1]:undefined;
  try {
    if(zip){const lookup=require('zipcode-to-timezone') as {lookup:(zip:string)=>string|undefined};
      const zone=lookup.lookup(zip);
      if(zone){localParts(Date.now(),zone);return zone;}}
  }catch{/* use only unambiguous state fallback */}
  return ZONES[String(state??'').trim().toUpperCase()];
}
type Result={status:'skipped'|'scheduled'|'blocked'|'retryable';reason?:string;at?:string};
export async function scheduleFounderIntroduction(submission:ParsedTallySubmission,persisted:FundingLeadResult,
  {now=Date.now(),env=process.env,fetcher=fetch}:{now?:number;env?:NodeJS.ProcessEnv;fetcher?:typeof fetch}={}):Promise<Result>{
  const original=Date.parse(submission.createdAt??'');
  const consent=submission.fundingEvidence?.consent;
  if(env.VERCEL_ENV!=='production'||env.FUNDING_P01_MODE!=='live'||submission.formId!=='w4R2Ad'||
    submission.kind!=='funding_application'||!VALID_ID.test(submission.submissionId)||submission.submissionId.startsWith('receipt-smoke-')||
    !persisted.success||!['created','duplicate_replayed'].includes(persisted.result??'')||persisted.externalLeadId!=='tally:w4R2Ad:'+submission.submissionId||
    !consent?.granted||consent.contact!=='yes'||consent.privacy!=='yes'||Date.parse(consent.recorded_at??'')!==original||
    !Number.isFinite(original)||original<Date.parse(P01_CUTOVER)||original>now||now-original>=20*60*MINUTE) return {status:'skipped'};
  const to=typeof submission.fields.email==='string'?submission.fields.email.trim().toLowerCase():'';
  if(!MAILBOX.test(to)||to==='6891090@bcc.hubspot.com'||to.endsWith('@distilledfunding.com'))return {status:'skipped'};
  const name=typeof submission.fields.firstName==='string'&&/^[\p{L}\p{M} .'-]{1,60}$/u.test(submission.fields.firstName.trim())?submission.fields.firstName.trim():'';
  const zone=applicantZone(submission.fields.postalCode,submission.fields.state);
  if(!zone)return {status:'blocked',reason:'recipient_timezone_unconfirmed'};
  const at=p01Schedule(original,zone);
  // Stable original time and payload make repeated Tally webhook attempts idempotent.
  // Never send a stale scheduled message immediately.
  if(at<=now)return {status:'skipped',reason:'send_window_elapsed'};
  if(!env.RESEND_API_KEY?.trim())return {status:'blocked',reason:'missing_configuration'};
  const origin=env.FUNDING_EVENT_ORIGIN??'', secret=env.FUNDING_EVENT_INGEST_SECRET??'';
  if(!/^https:\/\/[a-z0-9.-]+$/.test(origin)||secret.length<32)return {status:'blocked',reason:'preflight_not_configured'};
  try{
    const gate=await fetcher(origin+'/api/funding-p01-preflight',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
      body:JSON.stringify({request_id:persisted.externalLeadId,email:to,submitted_at:new Date(original).toISOString()})});
    if(gate.status>=500||gate.status===429)return {status:'retryable',reason:'preflight_unavailable'};
    if(gate.status!==200)return {status:'blocked',reason:'preflight_review'};
    const result=await gate.json();
    if(result.outcome==='skip')return {status:'skipped',reason:'prior_outreach'};
    if(result.outcome!=='allow')return {status:'blocked',reason:'preflight_review'};
  }catch{return {status:'retryable',reason:'preflight_unavailable'};}
  const body={from:'Jason Feimster | Moonshine Capital <jason@distilledfunding.com>',to:[to],
    reply_to:'jason@distilledfunding.com',subject:name?name+", what's the bigger plan?":"What's the bigger plan?",
    template:{id:P01_TEMPLATE_ID,variables:{APPLICANT_FIRST_NAME:name||'there'}},
    scheduled_at:new Date(at).toISOString(),bcc:['6891090@bcc.hubspot.com'],
    tags:[{name:'template',value:'P01'},{name:'tally_submission',value:submission.submissionId}]};
  try{
    const response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
      headers:{Authorization:'Bearer '+env.RESEND_API_KEY.trim(),'Content-Type':'application/json','Idempotency-Key':'funding-p01/w4R2Ad/'+submission.submissionId},body:JSON.stringify(body)});
    if(response.ok){const data=await response.json();return typeof data?.id==='string'&&data.id?{status:'scheduled',at:body.scheduled_at}:{status:'retryable',reason:'unconfirmed_acceptance'};}
    if(response.status===409){const data=await response.json().catch(()=>null);return data?.name==='concurrent_idempotent_requests'?{status:'retryable',reason:'concurrent_request'}:{status:'blocked',reason:'provider_conflict'};}
    return response.status===429||response.status>=500?{status:'retryable',reason:'provider_unavailable'}:{status:'blocked',reason:'provider_rejected'};
  }catch{return {status:'retryable',reason:'provider_unavailable'};}
}
