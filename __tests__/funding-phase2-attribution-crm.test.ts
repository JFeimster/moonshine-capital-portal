import { afterEach, describe, expect, it, vi } from 'vitest';
import { fundingStudioSlug, verifyFundingPartnerAttribution } from '../lib/funding-partner-attribution';
import { planFundingApplicantHandoff } from '../lib/funding-crm-handoff';
import type { ParsedTallySubmission } from '../lib/tally-webhook';

const slug = 'p-' + 'a'.repeat(32);
const hidden = { referral_code: slug, partner_id: 'PARTNER1', utm_source: 'newsletter' };
const submission: ParsedTallySubmission = {
  kind: 'funding_application', formId: 'w4R2Ad', submissionId: 'sub-2',
  eventId: 'evt-2', eventType: 'FORM_RESPONSE',
  fields: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', requestedAmountRangeRaw: '$1M - $5M' },
  hidden
};

afterEach(() => vi.unstubAllEnvs());

describe('PCC partner link evidence', () => {
  it('treats arbitrary partner IDs and ordinary referral codes as unverified hints', async () => {
    expect(fundingStudioSlug({ partner_id: 'PARTNER1', referral_code: 'PARTNER1' })).toBeUndefined();
    expect(await verifyFundingPartnerAttribution({ partner_id: 'PARTNER1' })).toEqual({
      status: 'unverified', clickVerified: false
    });
  });

  it('fails closed when the server-only integration is unconfigured', async () => {
    vi.stubEnv('PCC_ATTRIBUTION_READ_TOKEN', '');
    vi.stubEnv('PCC_ATTRIBUTION_VERIFY_URL', '');
    expect((await verifyFundingPartnerAttribution(hidden)).status).toBe('not_configured');
  });

  it('accepts only a matching verified PCC response, never a bare public claim', async () => {
    vi.stubEnv('PCC_ATTRIBUTION_READ_TOKEN', 'a'.repeat(40));
    vi.stubEnv('PCC_ATTRIBUTION_VERIFY_URL', 'https://partner-command-center-rho.vercel.app/api/funding/attribution');
    const caller = vi.fn(async (_url: string | URL | Request, opts?: RequestInit) => {
      const sent = JSON.parse(String(opts?.body));
      expect(sent.tracking_slug).toBe(slug);
      expect(sent.claimed_partner_id).toBe('PARTNER1');
      expect(String(opts?.headers && (opts.headers as Record<string,string>).Authorization)).toMatch(/^Bearer /);
      return { ok: true, json: async () => ({
        verified: true, link_slug: slug, partner_id: 'partner-uuid', tracking_link_id: 'link-uuid', click_verified: false
      }) } as Response;
    });
    const result = await verifyFundingPartnerAttribution(hidden, caller as typeof fetch);
    expect(result).toMatchObject({
      status: 'verified_link', partnerId: 'partner-uuid', trackingLinkId: 'link-uuid', clickVerified: false
    });
    expect(caller).toHaveBeenCalledTimes(1);
  });

  it('rejects mismatched returned slug and fails closed on backend error', async () => {
    vi.stubEnv('PCC_ATTRIBUTION_READ_TOKEN', 'a'.repeat(40));
    vi.stubEnv('PCC_ATTRIBUTION_VERIFY_URL', 'https://partner-command-center-rho.vercel.app/api/funding/attribution');
    const wrong = async () => ({ ok: true, json: async () => ({
      verified: true, link_slug: 'p-' + 'b'.repeat(32), partner_id: 'p1', tracking_link_id: 'l1', click_verified: false
    }) } as Response);
    expect((await verifyFundingPartnerAttribution(hidden, wrong as typeof fetch)).status).toBe('rejected');
    const unavailable = async () => { throw new Error('connection down'); };
    expect((await verifyFundingPartnerAttribution(hidden, unavailable as typeof fetch)).status).toBe('verification_unavailable');
  });
});

describe('PCC existing HubSpot applicant adapter handoff', () => {
  const attribution = { status: 'verified_link' as const, partnerId: 'partner-uuid', trackingLinkId: 'link-uuid', clickVerified: false as const };
  const consent = { contact: true as const, privacy: true as const, version: 'funding-2026-12-15-v1', capturedAt: '2026-12-15T10:00:00.000Z' };

  it('blocks writing applicant CRM records without operator approval, consent and case-safe deal ID', () => {
    const plan = planFundingApplicantHandoff(submission, attribution, {
      operatorApproved: false, consent: null, classification: 'unknown'
    });
    expect(plan.ready).toBe(false);
    expect(plan.blockers).toContain('operator_approval_required');
    expect(plan.blockers).toContain('affirmative_versioned_consent_required');
    expect(plan.blockers).toContain('case_safe_deal_binding_required');
  });

  it('maps only reviewed, consented and case-bound applicant data without synthetic qualifications', () => {
    const plan = planFundingApplicantHandoff({...submission, fundingEvidence: {classification: 'personal', consent: {status: 'granted', granted: true, version: consent.version, recorded_at: consent.capturedAt, contact: 'yes', privacy: 'yes'}}}, attribution, {
      operatorApproved: true, consent, classification: 'personal', existingHubSpotDealId: '123'
    });
    expect(plan.ready).toBe(true);
    if (!plan.ready) throw new Error('expected handoff');
    expect(plan.applicant.external_event_id).toBe('tally:w4R2Ad:sub-2');
    expect(plan.applicant.business_name).toBe('');
    expect(plan.applicant.desired_funding_amount).toBe('$1M - $5M');
    expect(plan.applicant.status).toBe('manual_review');
    expect(plan.applicant.preferred_deal_id).toBe('123');
  });
});
