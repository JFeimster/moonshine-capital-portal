import { describe, expect, it } from 'vitest';
import { fundingRequestId, normalizeFundingContext, normalizeRequestedAmount } from '../lib/funding-request-normalization';

describe('canonical funding request normalization', () => {
  it('keeps an exact requested amount exact', () => {
    expect(normalizeRequestedAmount('$75,000')).toEqual({type: 'exact', exact: 75000, min: 75000, max: 75000, original: '$75,000'});
  });
  it('does not misreport a selected range as an exact midpoint', () => {
    expect(normalizeRequestedAmount('$100,000 - $149,999')).toEqual({type: 'range', min: 100000, max: 149999, original: '$100,000 - $149,999'});
  });
  it('keeps an open-ended amount open-ended', () => {
    expect(normalizeRequestedAmount('$5M+')).toEqual({type: 'minimum', min: 5000000, original: '$5M+'});
  });
  it('fails closed on ambiguous amounts', () => {
    expect(normalizeRequestedAmount('around $50k')).toEqual({type: 'unknown', original: 'around $50k'});
    expect(normalizeRequestedAmount('$150k - $50k').type).toBe('unknown');
  });
  it('replays the same submission but never merges two requests by session', () => {
    expect(fundingRequestId('w4R2Ad', 'abc')).toBe(fundingRequestId('w4R2Ad', 'abc'));
    expect(fundingRequestId('w4R2Ad', 'abc')).not.toBe(fundingRequestId('w4R2Ad', 'def'));
    expect(fundingRequestId('dWvEqN', 'abc')).not.toBe(fundingRequestId('w4R2Ad', 'abc'));
  });
  it('does not infer business funding, partner identity, or contact consent', () => {
    const context = normalizeFundingContext({formId:'w4R2Ad',submissionId:'sub-1',amount:'$5M+',partnerId:'self-declared',sessionId:'reused'});
    expect(context.funding_classification).toBe('unknown');
    expect(context.consent.granted).toBe(false);
    expect(context.consent.status).toBe('not_collected');
    expect(context.attribution.verification).toBe('unverified');
    expect(context.attribution.partner_id).toBe('self-declared');
    expect(context.review_required).toBe(true);
  });
});
