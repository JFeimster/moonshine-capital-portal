import { describe,it,expect } from 'vitest';
import { FUNDING_QUESTIONS, fundingEvidence } from '../lib/funding-consent';
import { parseTallySubmission } from '../lib/tally-webhook';
import { normalizeFundingContext } from '../lib/funding-request-normalization';
const time='2026-12-15T11:00:00Z';
const field=(ids:readonly string[], n:number)=>({questionId:ids[0],type:'MULTIPLE_CHOICE',value:[ids[n]]});
describe('funding consent evidence',()=>{
  for(const form of ['w4R2Ad','dWvEqN'] as const){
    const q=FUNDING_QUESTIONS[form];
    it('parses signed-receipt shape for '+form,()=>{
      const s=parseTallySubmission({data:{formId:form,submissionId:'sample',createdAt:time,fields:[field(q.classification,1),field(q.contact,1),field(q.privacy,1)]}});
      const c=normalizeFundingContext({formId:form,submissionId:s.submissionId,amount:10000,fundingEvidence:s.fundingEvidence});
      expect(c.funding_classification).toBe('business');
      expect(c.consent).toMatchObject({granted:true,status:'granted',version:'funding-2026-12-15-v1',recorded_at:'2026-12-15T11:00:00.000Z',contact:'yes',privacy:'yes'});
      expect(c.review_required).toBe(true);
    });
    it('declines, missing, malformed, duplicate and hidden values never grant '+form,()=>{
      for(const fields of [[],[field(q.contact,2),field(q.privacy,1)],[field(q.contact,1)],[{...field(q.contact,1),value:[q.contact[1],q.contact[2]]},field(q.privacy,1)],[field(q.contact,1),field(q.contact,2),field(q.privacy,1)],[{...field(q.contact,1),type:'HIDDEN_FIELDS'},field(q.privacy,1)],[{...field(q.contact,1),value:['Yes, I agree']},field(q.privacy,1)]]){
        expect(fundingEvidence(form,fields,time)?.consent.granted).toBe(false);
      }
      expect(fundingEvidence(form,[field(q.contact,1),field(q.privacy,1)])?.consent.granted).toBe(false);
      expect(fundingEvidence(form,[field(q.contact,2),field(q.privacy,1)],time)?.consent.status).toBe('declined');
    });
  }
});
