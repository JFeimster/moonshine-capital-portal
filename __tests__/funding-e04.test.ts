import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/webhooks/e04/route';
import { buildE04Summary } from '../lib/funding-e04-summary';
const secret='synthetic-operator-token-not-real-123456';
const email='applicant@example.com';
const caseId='tally:w4R2Ad:synthetic';
const notion='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const message='12345678-aaaa-bbbb-cccc-123456789abc';
const input={request_id:caseId,referral_id:'999999',email,quoted_at:'2026-12-30T13:30:00Z',outcome:'no_quote',identity_verified:true,credit_score:612,findings:['an unpaid collection','four recent credit inquiries','limited credit history']};
function env(){
 vi.stubEnv('FUNDING_E04_OPERATOR_SECRET',secret);vi.stubEnv('FUNDING_E04_MODE','live');
 vi.stubEnv('VERCEL_ENV','production');vi.stubEnv('FUNDING_EVENT_ORIGIN','https://pcc.example.com');
 vi.stubEnv('FUNDING_EVENT_INGEST_SECRET','synthetic-relay-token-not-real-123456');
 vi.stubEnv('NOTION_API_KEY','synthetic');vi.stubEnv('RESEND_API_KEY','synthetic');
}
function req(token=secret,payload:Record<string,unknown>=input){return new Request('https://example.com/api/webhooks/e04',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(payload)});}
function json(x:unknown){return new Response(JSON.stringify(x),{status:200});}
function setup(consent=true,duplicate=false,status='New'){
 const mock=vi.fn(async(url:string,init:any)=>{
  if(url.includes('/api/funding-e04-gate')){
   const {action}=JSON.parse(init.body);
   if(action==='preview')return json(duplicate?{outcome:'duplicate'}:{outcome:'allow',notion_id:notion,email,first_name:'Sample'});
   if(action==='claim')return json({outcome:'claimed',notion_id:notion,email,first_name:'Sample'});
   if(action==='finish')return json({outcome:'recorded'});
  }
  if(url.includes('api.notion.com'))return json({properties:{'External Lead ID':{rich_text:[{plain_text:caseId}]},Email:{email},'Consent Received':{checkbox:consent},'Consent Timestamp':{date:{start:'2026-12-30T13:21:00Z'}},'Lead Status':{status:{name:status}}}});
  if(url==='https://api.resend.com/emails')return json({id:message});
  throw Error('unexpected route');
 });
 vi.stubGlobal('fetch',mock);return mock;
}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe('E04 dispatch',()=>{
 it('supports no stated reasons and validates provided findings',()=>{expect(buildE04Summary(612,[])).toContain('credit score of 612');expect(buildE04Summary(null,[])).toBe("We weren't able to get a personal funding offer this time around. The review did not provide any further details.");expect(buildE04Summary(null,undefined)).toBe(buildE04Summary(null,[]));expect(buildE04Summary(612,['<script>bad</script>'])).toBeNull();expect(buildE04Summary(612,['Funding Group'])).toBeNull();expect(buildE04Summary(null,['limited credit history'])).toContain('limited credit history')});
 it('sends the factual outcome when no reasons were provided',async()=>{env();const f=setup();const payload={...input,findings:[],credit_score:undefined};expect((await (await POST(req(secret,payload))).json()).outcome).toBe('accepted');const body=JSON.parse(f.mock.calls[3][1].body);expect(body.template.variables.RESULT_SUMMARY).toBe(buildE04Summary(null,[]));});
 it('does not treat generic closed/funded as withdrawals',async()=>{env();for(const status of ['Closed','Funded','Withdrawn','Cancelled']){setup(true,false,status);expect((await POST(req())).status).toBe(['Withdrawn','Cancelled'].includes(status)?409:200)}});
 it('rejects unauthenticated requests',async()=>{env();const f=setup();expect((await POST(req('invalid'))).status).toBe(401);expect(f).not.toHaveBeenCalled()});
 it('never sends without verified consent',async()=>{env();const f=setup(false);expect((await POST(req())).status).toBe(409);expect(f.mock.calls.some(([url])=>url.includes('api.resend.com'))).toBe(false)});
 it('does not resend a previously claimed referral',async()=>{env();const f=setup(true,true);expect(await (await POST(req())).json()).toEqual({outcome:'duplicate'});expect(f).toHaveBeenCalledTimes(1)});
 it('uses native template only after claim and records provider message',async()=>{env();const f=setup();expect(await (await POST(req())).json()).toEqual({outcome:'accepted',message_id:message});expect(f.mock.calls.map(([url])=>url)).toEqual(['https://pcc.example.com/api/funding-e04-gate','https://api.notion.com/v1/pages/'+notion,'https://pcc.example.com/api/funding-e04-gate','https://api.resend.com/emails','https://pcc.example.com/api/funding-e04-gate']);const body=JSON.parse(f.mock.calls[3][1].body);expect(body.template.id).toBe('1d4b28ce-f006-431a-9d73-0456152d55d4');expect(body.template.variables.RESULT_SUMMARY).toContain('credit score of 612');expect(body.template.variables.RESULT_SUMMARY).toContain('an unpaid collection, four recent credit inquiries, and limited credit history');expect(body.to).toEqual([email]);expect(body.bcc).toEqual(['6891090@bcc.hubspot.com']);expect(f.mock.calls[3][1].headers['Idempotency-Key']).toBe('funding-e04/999999')});
});
