import type { FundingLeadResult } from './funding-leads';
import type { ParsedTallySubmission } from './tally-webhook';

const WINDOW_MS = 20 * 60 * 60 * 1000; // Resend retains idempotency keys for 24h.
const SAFE_SUBMISSION_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAILBOX = /^[a-z0-9.!#$%&'*+/=?^_{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const mailbox = (v: unknown) => typeof v === 'string' && v.length <= 254 && MAILBOX.test(v.trim())
  ? v.trim().toLowerCase()
  : '';
const instant = (v: unknown) => typeof v === 'string' && ISO_INSTANT.test(v) ? Date.parse(v) : NaN;

type ReceiptResult =
  | { status: 'skipped' | 'accepted' }
  | { status: 'blocked' | 'retryable'; reason: string };

export const FUNDING_RECEIPT_SUBJECT = 'We received your funding request';
// Select by the original submission, not delivery time, so pre-cutover retries retain
// their exact prior provider payload and idempotency key. The native template is published.
export const FUNDING_RECEIPT_TEMPLATE_ID = '3b3d238b-9c90-47a7-96a1-bd27a9920bb7';
export const FUNDING_RECEIPT_TEMPLATE_CUTOVER = '2026-12-30T10:35:00Z';
const RECEIPT_PARAGRAPHS = [
  "You recently submitted a funding request through Moonshine Capital. We've received it, and you didn't even have to fax us anything. I know. Revolutionary.",
  'Our team will review your request and reach out if we need anything else.',
  'Thanks for giving us the opportunity to help.',
  'The Funding Desk',
];
export const FUNDING_RECEIPT_TEXT = RECEIPT_PARAGRAPHS.join('\n\n');
// Static, publicly shared film reaction; no recipient data in the image URL.
export const FUNDING_RECEIPT_GIF = 'https://media.giphy.com/media/l2SpMDbxk09bYpGPC/giphy.gif';
export const FUNDING_RECEIPT_HTML = [
  '<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#222;">',
  '<p style="margin:0 0 16px;">' + RECEIPT_PARAGRAPHS[0] + '</p>',
  '<p style="margin:0 0 16px;"><img src="' + FUNDING_RECEIPT_GIF + '" alt="Office Space: the printer meets its match" width="440" style="display:block;width:440px;max-width:100%;height:auto;border:0;" /></p>',
  ...RECEIPT_PARAGRAPHS.slice(1).map(paragraph => '<p style="margin:0 0 16px;">' + paragraph + '</p>'),
  '</div>',
].join('');

/** Called only after the signed intake has been persisted. Never sends marketing or follow-ups. */
export async function sendFundingReceipt(
  submission: ParsedTallySubmission,
  persisted: FundingLeadResult,
  { env = process.env, now = Date.now(), fetcher = fetch }: {
    env?: NodeJS.ProcessEnv; now?: number; fetcher?: typeof fetch;
  } = {},
): Promise<ReceiptResult> {
  const mode = env.FUNDING_RECEIPT_MODE;
  if (mode !== 'internal' && mode !== 'live') return { status: 'skipped' };
  if (submission.formId !== 'w4R2Ad' || submission.kind !== 'funding_application' ||
      !SAFE_SUBMISSION_ID.test(submission.submissionId) || !persisted.success ||
      !['created', 'duplicate_replayed'].includes(persisted.result ?? '') ||
      persisted.externalLeadId !== 'tally:w4R2Ad:' + submission.submissionId) return { status: 'skipped' };

  const to = mailbox(submission.fields.email);
  const consent = submission.fundingEvidence?.consent;
  if (!to || !consent?.granted || consent.contact !== 'yes' || consent.privacy !== 'yes' ||
      !Number.isFinite(instant(consent.recorded_at))) return { status: 'skipped' };

  const synthetic = submission.submissionId.startsWith('receipt-smoke-');
  if (mode === 'internal') {
    if (env.VERCEL_ENV === 'production' || !synthetic ||
        to !== mailbox(env.FUNDING_RECEIPT_INTERNAL_EMAIL)) return { status: 'skipped' };
  } else if (env.VERCEL_ENV !== 'production' || synthetic) return { status: 'skipped' };

  const start = instant(env.FUNDING_RECEIPT_START_AT);
  const original = instant(submission.createdAt);
  const from = mailbox(env.FUNDING_RECEIPT_FROM);
  const key = env.RESEND_API_KEY?.trim();
  if (!Number.isFinite(start) || !from || !key) return { status: 'blocked', reason: 'missing_configuration' };
  if (!Number.isFinite(original) || original !== instant(consent.recorded_at) ||
      original < start || original > now || now - original >= WINDOW_MS) return { status: 'skipped' };

  // This key deliberately excludes the webhook event ID. Retries can have a new event ID.
  const idempotencyKey = 'funding-receipt/' + mode + '/w4R2Ad/' + submission.submissionId;
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from: 'Moonshine Capital <' + from + '>',
        to: [to],
        ...(original >= Date.parse(FUNDING_RECEIPT_TEMPLATE_CUTOVER)
          ? {template:{id:FUNDING_RECEIPT_TEMPLATE_ID}}
          : {subject:FUNDING_RECEIPT_SUBJECT,text:FUNDING_RECEIPT_TEXT,html:FUNDING_RECEIPT_HTML}),
      }),
    });
    // Never log provider payloads, which can contain addresses.
    if (response.ok) {
      const result = await response.json();
      return typeof result?.id === 'string' && result.id
        ? { status: 'accepted' }
        : { status: 'retryable', reason: 'unconfirmed_acceptance' };
    }
    if (response.status === 409) {
      const result = await response.json().catch(() => null);
      return result?.name === 'concurrent_idempotent_requests'
        ? { status: 'retryable', reason: 'concurrent_request' }
        : { status: 'blocked', reason: 'provider_conflict' };
    }
    if (response.status === 429 || response.status >= 500) return { status: 'retryable', reason: 'provider_unavailable' };
    return { status: 'blocked', reason: 'provider_rejected' };
  } catch {
    return { status: 'retryable', reason: 'provider_unavailable' };
  }
}
