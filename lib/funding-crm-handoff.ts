import type { ParsedTallySubmission } from '@/lib/tally-webhook';
import { asString } from '@/lib/tally-webhook';
import { fundingRequestId, normalizeRequestedAmount } from '@/lib/funding-request-normalization';
import type { VerifiedFundingAttribution } from '@/lib/funding-partner-attribution';
import { FUNDING_NOTICE_VERSION } from '@/lib/funding-consent';

export type FundingHandoffDecision = {
  operatorApproved: boolean;
  consent: { contact: true; privacy: true; version: string; capturedAt: string } | null;
  classification: 'business' | 'personal' | 'real_estate' | 'other' | 'unknown';
  /** A separate funding request needs its own deal identity. No email-only merge. */
  existingHubSpotDealId?: string;
};

/**
 * Stage a payload for the EXISTING PCC applicant-contact/deal adapter.
 * This is not a CRM client and intentionally performs no network writes.
 * A separate approved action must call PCC's established adapter.
 */
export function planFundingApplicantHandoff(
  submission: ParsedTallySubmission,
  attribution: VerifiedFundingAttribution,
  decision: FundingHandoffDecision
) {
  const blockers: string[] = [];
  if (!decision.operatorApproved) blockers.push('operator_approval_required');
  if (!decision.consent || decision.consent.contact !== true || decision.consent.privacy !== true
    || !decision.consent.version || Number.isNaN(Date.parse(decision.consent.capturedAt))) {
    blockers.push('affirmative_versioned_consent_required');
  }
  const recorded = submission.fundingEvidence?.consent;
  if (!recorded || recorded.status !== 'granted' || recorded.granted !== true || recorded.contact !== 'yes' || recorded.privacy !== 'yes'
      || recorded.version !== FUNDING_NOTICE_VERSION || !recorded.recorded_at
      || decision.consent?.version !== recorded.version || decision.consent?.capturedAt !== recorded.recorded_at) {
    blockers.push('canonical_consent_evidence_required');
  }
  if (!['business','personal','real_estate','other'].includes(decision.classification)
      || submission.fundingEvidence?.classification !== decision.classification) {
    blockers.push('funding_classification_required');
  }
  const applicantEmail = asString(submission.fields.email).toLowerCase();
  const name = [asString(submission.fields.firstName), asString(submission.fields.lastName)]
    .filter(Boolean).join(' ');
  if (!applicantEmail || !name) blockers.push('applicant_identity_incomplete');
  if (submission.kind !== 'funding_intake' && submission.kind !== 'funding_application') {
    blockers.push('unsupported_funding_form');
  }
  // The legacy applicant deal adapter can otherwise match a sole deal by email.
  // Require an explicit existing deal choice or a future request-key-safe adapter
  // before any create/update dispatch is activated.
  if (!decision.existingHubSpotDealId || !/^\d+$/.test(decision.existingHubSpotDealId)) blockers.push('case_safe_deal_binding_required');
  if (blockers.length) return { ready: false as const, blockers, applicant: null };

  const amount = normalizeRequestedAmount(
    submission.kind === 'funding_application'
      ? submission.fields.requestedAmountRangeRaw : submission.fields.requestedAmount
  );
  return {
    ready: true as const,
    blockers: [] as string[],
    applicant: {
      external_event_id: fundingRequestId(submission.formId, submission.submissionId),
      name,
      email: applicantEmail,
      phone: asString(submission.fields.phoneNumber),
      business_name: decision.classification === 'business' ? asString(submission.fields.businessName) : '',
      desired_funding_amount: amount.original,
      route_detected: decision.classification,
      status: 'manual_review',
      source: 'tally_canonical',
      partner_id: attribution.status === 'verified_link' ? attribution.partnerId || null : null,
      tracking_link_id: attribution.status === 'verified_link' ? attribution.trackingLinkId || null : null,
      preferred_deal_id: decision.existingHubSpotDealId,
      consent: decision.consent
    }
  };
}
