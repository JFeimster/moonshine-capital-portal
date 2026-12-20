import { randomUUID } from 'node:crypto';
import { sendFundingReceipt } from '../lib/funding-receipt.ts';

if (process.env.FUNDING_RECEIPT_MODE !== 'internal' ||
    process.env.VERCEL_ENV === 'production' ||
    !process.env.FUNDING_RECEIPT_INTERNAL_EMAIL ||
    !process.env.FUNDING_RECEIPT_FROM ||
    !process.env.RESEND_API_KEY) {
  throw new Error('Configure internal mode, a test-only mailbox, verified sender and sending key. Never run in production.');
}

const occurred = new Date(Date.now() - 1000).toISOString();
const env = { ...process.env, FUNDING_RECEIPT_START_AT: occurred };
const submissionId = 'receipt-smoke-' + randomUUID();
const submission = {
  formId:'w4R2Ad', submissionId, kind:'funding_application', createdAt:occurred,
  fields:{email:env.FUNDING_RECEIPT_INTERNAL_EMAIL},
  fundingEvidence:{consent:{granted:true,contact:'yes',privacy:'yes',recorded_at:occurred}},
};
const acceptedIds = [];
const capture = async (...args) => {
  const response = await fetch(...args);
  if (response.ok) acceptedIds.push((await response.clone().json()).id);
  return response;
};
const persisted = {success:true, externalLeadId:'tally:w4R2Ad:' + submissionId};
const first = await sendFundingReceipt(submission, {...persisted,result:'created'}, {env,fetcher:capture});
if (first.status !== 'accepted') throw new Error('Test receipt not accepted: ' + (first.reason ?? first.status));
const duplicate = await sendFundingReceipt(submission, {...persisted,result:'duplicate_replayed'}, {env,fetcher:capture});
if (duplicate.status !== 'accepted' || acceptedIds.length !== 2 || acceptedIds[0] !== acceptedIds[1]) {
  throw new Error('The provider did not confirm the same message on retry.');
}
console.log('Provider accepted one unique internal receipt. Check the internal inbox for one message; no funding records were written.');
