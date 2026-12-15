import {describe,it,expect} from 'vitest';
import {planFundingApplicantHandoff, type FundingHandoffDecision} from '../lib/funding-crm-handoff';
import {parseTallySubmission} from '../lib/tally-webhook';
import {FUNDING_QUESTIONS,FUNDING_NOTICE_VERSION} from '../lib/funding-consent';
const q=FUNDING_QUESTIONS.w4R2Ad;
const capturedAt='2026-12-15T11:00:00.000Z';
const field=(ids:readonly string[],i:number)=>({type:'MULTIPLE_CHOICE',questionId:ids[0],value:[ids[i]]});
const make=(contact=1)=>({...parseTallySubmission({data:{formId:'w4R2Ad',submissionId:'sample',createdAt:capturedAt,fields:[field(q.classification,1),field(q.contact,contact),field(q.privacy,1)]}}),fields:{firstName:'Sample',lastName:'Applicant',email:'sample@example.com',requestedAmountRangeRaw:'$100,000 - $149,999',dob:'excluded',residentialAddress:'excluded'}});
const attribution={status:'unverified' as const,clickVerified:false as const};
const decision:FundingHandoffDecision={operatorApproved:true,consent:{contact:true,privacy:true,version:FUNDING_NOTICE_VERSION,capturedAt},classification:'business',existingHubSpotDealId:'123'};
describe('canonical funding handoff planning',()=>{
 it('plans only a matching approved request and never includes sensitive raw fields',()=>{
  const result=planFundingApplicantHandoff(make(),attribution,decision);
  expect(result.ready).toBe(true);
  expect(result.applicant).toMatchObject({external_event_id:'tally:w4R2Ad:sample',preferred_deal_id:'123',desired_funding_amount:'$100,000 - $149,999'});
  expect(JSON.stringify(result)).not.toContain('excluded');
 });
 it('cannot replace declined or missing receipt consent with operator assertions',()=>{
  expect(planFundingApplicantHandoff(make(2),attribution,decision).ready).toBe(false);
  expect(planFundingApplicantHandoff({...make(),fundingEvidence:undefined},attribution,decision).ready).toBe(false);
  expect(planFundingApplicantHandoff(make(),attribution,{...decision,consent:{...decision.consent!,capturedAt:'2026-12-16T11:00:00.000Z'}}).ready).toBe(false);
 });
 it('requires reviewed matching classification, approval and explicit numeric binding',()=>{
  for(const patch of [{classification:'personal' as const},{operatorApproved:false},{existingHubSpotDealId:undefined},{existingHubSpotDealId:'arbitrary'}]){
   expect(planFundingApplicantHandoff(make(),attribution,{...decision,...patch}).ready).toBe(false);
  }
 });
});
