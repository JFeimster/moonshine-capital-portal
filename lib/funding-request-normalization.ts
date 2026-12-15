/** Pure, conservative funding-request normalization. No CRM writes or inferred consent. */
import type { FundingEvidence } from '@/lib/funding-consent';
export type FundingClassification = 'business' | 'personal' | 'real_estate' | 'other' | 'unknown';
export type RequestedAmount = {
  type: 'exact' | 'range' | 'minimum' | 'unknown';
  exact?: number;
  min?: number;
  max?: number;
  original: string;
};

function money(token: string): number | undefined {
  const match = token.trim().replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?)([kKmM])?$/);
  if (!match) return undefined;
  const value = Number(match[1]) * (match[2]?.toLowerCase() === 'm' ? 1_000_000 : match[2]?.toLowerCase() === 'k' ? 1_000 : 1);
  return Number.isFinite(value) ? value : undefined;
}

export function normalizeRequestedAmount(input: unknown): RequestedAmount {
  const original = typeof input === 'number' && Number.isFinite(input)
    ? String(input)
    : typeof input === 'string' ? input.trim() : '';
  if (!original) return { type: 'unknown', original };
  const token = String.raw`\$?\s*\d[\d,]*(?:\.\d+)?\s*[kKmM]?`;
  const exact = new RegExp(`^\\s*(${token})\\s*$`).exec(original);
  if (exact) {
    const value = money(exact[1]);
    return value === undefined ? { type: 'unknown', original } : { type: 'exact', exact: value, min: value, max: value, original };
  }
  const minimum = new RegExp(`^\\s*(${token})\\s*\\+\\s*$`).exec(original);
  if (minimum) {
    const min = money(minimum[1]);
    return min === undefined ? { type: 'unknown', original } : { type: 'minimum', min, original };
  }
  const range = new RegExp(`^\\s*(${token})\\s*(?:-|–|—|to)\\s*(${token})\\s*$`, 'i').exec(original);
  if (range) {
    const min = money(range[1]);
    const max = money(range[2]);
    if (min !== undefined && max !== undefined && min <= max) return { type: 'range', min, max, original };
  }
  return { type: 'unknown', original };
}

/**
 * Notion's existing Requested Amount Range select is a coarse reporting band,
 * not the applicant's selected range. Use the ceiling for bounded intervals;
 * open-ended minimums are only bucketable when they fit the highest band.
 * Original bounds remain untouched in the versioned audit envelope.
 */
export function requestedAmountReportingBand(amount: RequestedAmount): string {
  const band = (value: number): string => {
    if (value < 10_000) return 'Under $10K';
    if (value <= 25_000) return '$10K–$25K';
    if (value <= 50_000) return '$25K–$50K';
    if (value <= 100_000) return '$50K–$100K';
    if (value <= 250_000) return '$100K–$250K';
    if (value <= 500_000) return '$250K–$500K';
    return '$500K+';
  };
  if (amount.type === 'exact' && amount.exact !== undefined) return band(amount.exact);
  if (amount.type === 'range' && amount.max !== undefined) return band(amount.max);
  if (amount.type === 'minimum' && amount.min !== undefined && amount.min > 500_000) return '$500K+';
  return 'Unknown';
}

export function fundingRequestId(formId: string, submissionId: string): string {
  if (!formId.trim() || !submissionId.trim()) throw new Error('Missing canonical funding submission identity');
  return `tally:${formId.trim()}:${submissionId.trim()}`;
}

export function normalizeFundingContext(input: {
  formId: string;
  submissionId: string;
  amount: unknown;
  fundingEvidence?: FundingEvidence;
  sessionId?: string;
  partnerId?: string;
  referralCode?: string;
  trackingLinkId?: string;
  verifiedAttribution?: { status: 'verified_link' | 'unverified' | 'not_configured' | 'verification_unavailable' | 'rejected'; partnerId?: string; trackingLinkId?: string };
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
}) {
  return {
    schema_version: 1 as const,
    request_id: fundingRequestId(input.formId, input.submissionId),
    request_amount: normalizeRequestedAmount(input.amount),
    funding_classification: input.fundingEvidence?.classification || 'unknown' as FundingClassification,
    funding_purpose: null,
    consent: input.fundingEvidence?.consent || { status: 'not_collected' as const, granted: false, version: null, recorded_at: null },
    attribution: {
      verification: input.verifiedAttribution?.status === 'verified_link' ? 'verified_link' as const : 'unverified' as const,
      click_verified: false as const,
      verified_partner_id: input.verifiedAttribution?.status === 'verified_link' ? input.verifiedAttribution.partnerId || null : null,
      session_id: input.sessionId || null,
      partner_id: input.partnerId || null,
      referral_code: input.referralCode || null,
      tracking_link_id: input.verifiedAttribution?.status === 'verified_link'
        ? input.verifiedAttribution.trackingLinkId || null : null,
      utm_source: input.utmSource || null,
      utm_medium: input.utmMedium || null,
      utm_campaign: input.utmCampaign || null,
      utm_content: input.utmContent || null
    },
    review_required: true as const
  };
}
