/** Pure, conservative funding-request normalization. No CRM writes or inferred consent. */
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

export function fundingRequestId(formId: string, submissionId: string): string {
  if (!formId.trim() || !submissionId.trim()) throw new Error('Missing canonical funding submission identity');
  return `tally:${formId.trim()}:${submissionId.trim()}`;
}

export function normalizeFundingContext(input: {
  formId: string;
  submissionId: string;
  amount: unknown;
  sessionId?: string;
  partnerId?: string;
  referralCode?: string;
  trackingLinkId?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
}) {
  return {
    schema_version: 1 as const,
    request_id: fundingRequestId(input.formId, input.submissionId),
    request_amount: normalizeRequestedAmount(input.amount),
    funding_classification: 'unknown' as FundingClassification,
    funding_purpose: null,
    consent: { status: 'not_collected' as const, granted: false, version: null, recorded_at: null },
    attribution: {
      verification: 'unverified' as const,
      session_id: input.sessionId || null,
      partner_id: input.partnerId || null,
      referral_code: input.referralCode || null,
      tracking_link_id: input.trackingLinkId || null,
      utm_source: input.utmSource || null,
      utm_medium: input.utmMedium || null,
      utm_campaign: input.utmCampaign || null,
      utm_content: input.utmContent || null
    },
    review_required: true as const
  };
}
