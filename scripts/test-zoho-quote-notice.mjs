import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { evaluateZohoQuoteNotice } from '../lib/zoho-quote-notice.mjs';
const now = Date.parse('2026-12-30T18:00:00Z');
const secret = 'synthetic-test-secret';
const valid = {fromAddress:'jvann@fundingclient.com',toAddress:'"Mailbox"<jason@distilledfunding.com>', subject:'No Quote for Test Person',receivedTime: now-1000,sentDateInGMT:now-2000};
const make = (payload=valid) => {
 const raw=Buffer.from(JSON.stringify(payload));
 return {raw,signature:createHmac('sha256',secret).update(raw).digest('base64'),secret,now};
};
test('signed limited event produces review only, never a recipient or raw subject',()=>{
 const a=evaluateZohoQuoteNotice(make()); const b=evaluateZohoQuoteNotice(make());
 assert.equal(a.outcome,'needs_verified_referral'); assert.equal(a.dispatch,false); assert.equal(a.eventFingerprint,b.eventFingerprint);
 assert.equal(JSON.stringify(a).includes('Test Person'),false); assert.equal(JSON.stringify(a).includes('@'),false);
});
test('missing secret and invalid signature fail closed',()=>{
 assert.equal(evaluateZohoQuoteNotice({...make(),secret:''}).outcome,'unconfigured');
 assert.equal(evaluateZohoQuoteNotice({...make(),signature:'invalid'}).outcome,'unauthorized');
 assert.equal(evaluateZohoQuoteNotice({...make(),raw:Buffer.from('{}')}).outcome,'unauthorized');
});
test('full body never accepted even with a valid signature',()=>{
 for(const k of ['html','summary','body','attachments','text','content']) {
   const a=evaluateZohoQuoteNotice(make({...valid,[k]:'synthetic private info'}));
   assert.deepEqual(a,{outcome:'minimal_payload_required',dispatch:false});
 }
});
test('other recipients, senders, subject formats, and stale events stay outside workflow',()=>{
 for(const body of [{...valid,fromAddress:'wrong@example.invalid'},{...valid,toAddress:'wrong@example.invalid'},{...valid,subject:'Quote available for Test Person'}]) {
  assert.equal(evaluateZohoQuoteNotice(make(body)).outcome,'not_provider_notice');
 }
 for(const body of [{...valid,receivedTime:now-86400001},{...valid,sentDateInGMT:now-86400001},{...valid,sentDateInGMT:now+300001},{...valid,receivedTime:'unknown'}]){
  assert.equal(evaluateZohoQuoteNotice(make(body)).outcome,'outside_window');
 }
});
test('same applicant subject with different mail time is a distinct review signal, never a decision',()=>{
 const a=evaluateZohoQuoteNotice(make()),b=evaluateZohoQuoteNotice(make({...valid,receivedTime:now-2000}));
 assert.notEqual(a.eventFingerprint,b.eventFingerprint);assert.equal(b.dispatch,false);
});
