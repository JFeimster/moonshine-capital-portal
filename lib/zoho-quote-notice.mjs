import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Review-only parser. It cannot choose an applicant or produce a send instruction.
const MAX_BYTES = 32 * 1024;
const MAX_AGE = 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW = 5 * 60 * 1000;
const PROVIDER = 'jvann@fundingclient.com';
const INBOX = 'jason@distilledfunding.com';
const outcome = (value) => ({ outcome: value, dispatch: false });

function mailbox(value) {
  if (typeof value !== 'string') return '';
  const match = value.trim().match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/);
  return (match?.[1] || match?.[2] || '').trim().toLowerCase();
}

export function evaluateZohoQuoteNotice({ raw, signature, secret, now = Date.now() }) {
  if (typeof secret !== 'string' || !secret.trim()) return outcome('unconfigured');
  if (!(raw instanceof Uint8Array) || !raw.length || raw.length > MAX_BYTES) return outcome('invalid');
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return outcome('unauthorized');
  const expected = createHmac('sha256', secret).update(raw).digest();
  const actual = Buffer.from(signature, 'base64');
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return outcome('unauthorized');
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { return outcome('invalid'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return outcome('invalid');
  // Require Limited Data List. Never accept email body, HTML, or attachments.
  if (['summary','html','body','attachments','content','text'].some(k => Object.hasOwn(data,k))) return outcome('minimal_payload_required');
  if (mailbox(data.fromAddress) !== PROVIDER || mailbox(data.toAddress) !== INBOX) return outcome('not_provider_notice');
  if (typeof data.subject !== 'string' || data.subject.length > 200 || !/^No Quote for [^\r\n]+$/.test(data.subject)) return outcome('not_provider_notice');
  // Zoho documents timestamps as milliseconds. No coercion from names or strings.
  if (!Number.isSafeInteger(data.receivedTime) || !Number.isSafeInteger(data.sentDateInGMT)
      || data.receivedTime > now + MAX_FUTURE_SKEW
      || data.sentDateInGMT > now + MAX_FUTURE_SKEW
      || data.receivedTime < now - MAX_AGE
      || data.sentDateInGMT < now - MAX_AGE) return outcome('outside_window');
  // Digest exact signed bytes only. Never log raw data, subject/name or credit details.
  // This is an event fingerprint, NOT a case/referral identifier.
  return {
    ...outcome('needs_verified_referral'),
    provider: 'tfg',
    eventKind: 'provider_quote_notice',
    receivedAt: new Date(data.receivedTime).toISOString(),
    eventFingerprint: createHash('sha256').update(raw).digest('hex')
  };
}
