import {timingSafeEqual} from 'node:crypto';
import {NextResponse} from 'next/server';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const TEMPLATE='1d4b28ce-f006-431a-9d73-0456152d55d4';
const text=(p:any)=>Array.isArray(p?.rich_text)?p.rich_text.map((v:any)=>v.plain_text||v.text?.content||'').join(''):'';
const reply=(status:number,outcome:string,extra:Record<string,unknown>={})=>NextResponse.json({outcome,...extra},{status,headers:{'Cache-Control':'no-store'}});
// This is a factual recap of the provider's already-made result, not an underwriting decision.
// The operator supplies verified, borrower-friendly noun phrases; raw reports and HTML are never sent.
export function buildE04Summary(score:unknown,findings:unknown):string|null{
 if(score!==undefined&&score!==null&&(!Number.isInteger(score)||Number(score)<300||Number(score)>850))return null;
 if(!Array.isArray(findings)||findings.length<1||findings.length>5)return null;
 const reasons:string[]=[];
 for(const value of findings){
  if(typeof value!=='string')return null;
  const v=value.trim().replace(/\s+/g,' ').replace(/[.;,:]+$/,'');
  if(v.length<4||v.length>140||!/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ,.'’()/%$-]*$/u.test(v)||/https?|www\.|funding group|fundinghelp|fundingclient|bankbreezy|@|ignore|instruction|ssn|social security|date of birth/i.test(v))return null;
  reasons.push(v);
 }
 const list=reasons.length===1?reasons[0]:reasons.length===2?reasons.join(' and '):reasons.slice(0,-1).join(', ')+', and '+reasons[reasons.length-1];
 return (score==null?'The preliminary personal funding review flagged '+list+'.':'The preliminary personal funding review came back with a credit score of '+score+' and flagged '+list+'.')+" We weren't able to get a personal funding offer this time around.";
}
export async function POST(req:Request){
 const secret=process.env.FUNDING_E04_OPERATOR_SECRET||'';
 const a=Buffer.from(req.headers.get('authorization')||''),e=Buffer.from('Bearer '+secret);
 if(secret.length<32||a.length!==e.length||!timingSafeEqual(a,e))return reply(401,'unauthorized');
 if(process.env.VERCEL_ENV!=='production'||process.env.FUNDING_E04_MODE!=='live')return reply(503,'disabled');
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))return reply(415,'format');
 const raw=await req.text();if(raw.length>4096)return reply(400,'invalid');
 let b:any;try{b=JSON.parse(raw)}catch{return reply(400,'invalid')}
 if(!b||!/^tally:w4R2Ad:[A-Za-z0-9_-]{1,128}$/.test(b.request_id)||!/^\d{3,15}$/.test(b.referral_id)||b.outcome!=='no_quote'||b.identity_verified!==true||typeof b.email!=='string'||!/^\S+@\S+\.\S+$/.test(b.email)||(!Number.isFinite(Date.parse(b.quoted_at))&&!(typeof b.quoted_on==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(b.quoted_on)&&Number.isFinite(Date.parse(b.submitted_at)))))return reply(400,'invalid');
 const summary=buildE04Summary(b.credit_score,b.findings);
 if(!summary)return reply(422,'findings_review');
 const base=process.env.FUNDING_EVENT_ORIGIN||'',relay=process.env.FUNDING_EVENT_INGEST_SECRET||'';
 if(!/^https:\/\/[a-z0-9.-]+$/.test(base)||relay.length<32||!process.env.NOTION_API_KEY||!process.env.RESEND_API_KEY)return reply(503,'unconfigured');
 const call=async(action:string,extras:Record<string,unknown>={})=>{
  const payload={request_id:b.request_id,referral_id:b.referral_id,email:b.email.trim().toLowerCase(),quoted_at:b.quoted_at,quoted_on:b.quoted_on,submitted_at:b.submitted_at,outcome:'no_quote',identity_verified:true,action,...extras};
  const r=await fetch(base+'/api/funding-e04-gate',{method:'POST',headers:{Authorization:'Bearer '+relay,'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('gate unavailable');return r.json();
 };
 try {
  const check=await call('preview');
  if(check.outcome!=='allow')return reply(200,check.outcome);
  if(!/^[-a-f0-9]{36}$/i.test(check.notion_id))return reply(409,'review');
  const nr=await fetch('https://api.notion.com/v1/pages/'+check.notion_id,{headers:{Authorization:'Bearer '+process.env.NOTION_API_KEY,'Notion-Version':'2022-06-28'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!nr.ok)return reply(503,'consent_unavailable');
  const n=await nr.json(),p=n.properties||{};
  if(n.archived||text(p['External Lead ID'])!==b.request_id||String(p.Email?.email||'').toLowerCase()!==check.email||p['Consent Received']?.checkbox!==true||
  !Number.isFinite(Date.parse(p['Consent Timestamp']?.date?.start||''))||/closed|withdrawn|funded|cancelled/i.test(p['Lead Status']?.status?.name||''))return reply(409,'review');
  // Only the independently portal-verified canonical request can be reserved. The durable ledger prevents repeats even if Resend's 24-hour window expires.
  const claim=await call('claim');
  if(claim.outcome!=='claimed')return reply(200,claim.outcome);
  if(claim.email!==check.email||claim.notion_id!==check.notion_id)return reply(409,'claimed_review');
  const name=typeof claim.first_name==='string'&&/^[\p{L}\p{M} .'-]{1,60}$/u.test(claim.first_name)?claim.first_name:'there';
  const body={from:'The Funding Desk <funding@distilledfunding.com>',to:[check.email],reply_to:'jason@distilledfunding.com',
   subject:'An update on your funding request',template:{id:TEMPLATE,variables:{APPLICANT_FIRST_NAME:name,RESULT_SUMMARY:summary}},bcc:['6891090@bcc.hubspot.com'],
   tags:[{name:'template',value:'E04'},{name:'tally_submission',value:b.request_id.split(':').pop()}]};
  const result=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'funding-e04/'+b.referral_id},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!result.ok)return reply(502,'claimed_send_unconfirmed');
  const data=await result.json();
  if(!/^[a-f0-9-]{36}$/i.test(data.id||''))return reply(502,'claimed_send_unconfirmed');
  try{const logged=await call('finish',{message_id:data.id});if(logged.outcome!=='recorded')return reply(200,'accepted_ledger_review',{message_id:data.id});}
  catch{return reply(200,'accepted_ledger_review',{message_id:data.id});}
  return reply(200,'accepted',{message_id:data.id});
 }catch{return reply(503,'unavailable_or_claimed');}
}
