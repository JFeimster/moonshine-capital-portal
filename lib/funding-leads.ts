import { ParsedTallySubmission, asString } from '@/lib/tally-webhook';
import { fundingRequestId, normalizeFundingContext, requestedAmountReportingBand } from '@/lib/funding-request-normalization';
import { verifyFundingPartnerAttribution, type VerifiedFundingAttribution } from '@/lib/funding-partner-attribution';

const NOTION_VERSION = '2022-06-28';
const NOTION_API_BASE = 'https://api.notion.com/v1';

type FundingStage = 'funding_intake' | 'funding_application';

type NotionFundingLeadPage = {
  id: string;
  created_time?: string;
  properties?: Record<string, any>;
};

export type FundingLeadResult = {
  success: boolean;
  status: number;
  result?: 'created' | 'updated' | 'duplicate_replayed' | 'stale_stage_ignored';
  notionId?: string;
  externalLeadId?: string;
  error?: string;
  retryable?: boolean;
};

type FundingLeadInput = {
  externalLeadId: string;
  eventId: string;
  formId: string;
  submissionId: string;
  stage: FundingStage;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  requestedAmount?: number;
  requestedAmountRange?: string;
  averageMonthlyRevenue?: number;
  timeInBusiness?: string;
  businessBankAccount?: 'Yes' | 'No' | 'Unknown';
  accountType?: 'business' | 'personal' | 'mixed' | 'unknown';
  partnerId: string;
  referralCode: string;
  referralPartner: string;
  campaignId: string;
  sourceUrl: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  originalRequestedRange: string;
  requestContext: ReturnType<typeof normalizeFundingContext>;
  continuity?: FundingContinuity;
  notes: string;
};

type FundingAuditEnvelope = {
  source?: string;
  form_id?: string;
  submission_id?: string;
  webhook_event_id?: string;
  stage?: FundingStage;
  external_lead_id?: string;
  funding_context?: ReturnType<typeof normalizeFundingContext>;
  continuity?: FundingContinuity;
};

export type FundingContinuity = {
  status: 'none' | 'candidate_unverified' | 'ambiguous';
  method: 'same_session_email_opposite_stage';
  candidate_request_id?: string;
};

function config() {
  const token = process.env.NOTION_API_KEY;
  const databaseId = process.env.NOTION_FUNDING_LEADS_DB_ID;
  if (!token || !databaseId) {
    throw Object.assign(new Error('Funding Leads persistence is not configured'), {
      publicStatus: 503,
      retryable: false
    });
  }
  return { token, databaseId };
}

async function notionRequest(path: string, init: RequestInit = {}) {
  const { token } = config();
  const response = await fetch(`${NOTION_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    },
    cache: 'no-store'
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(body?.message || `Notion Funding Leads request failed with ${response.status}`), {
      publicStatus: response.status === 409 ? 409 : 503,
      retryable: response.status === 429 || response.status >= 500
    });
  }
  return body;
}

function compactProperties(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

const title = (value: string) => ({ title: [{ type: 'text', text: { content: value.slice(0, 2000) } }] });
const text = (value?: string) => value ? { rich_text: [{ type: 'text', text: { content: value.slice(0, 2000) } }] } : undefined;
const email = (value?: string) => value ? { email: value.toLowerCase() } : undefined;
const phone = (value?: string) => value ? { phone_number: value } : undefined;
const url = (value?: string) => value && /^https?:\/\//i.test(value) ? { url: value } : undefined;
const number = (value?: number) => Number.isFinite(value) ? { number: value } : undefined;
const select = (value?: string) => value ? { select: { name: value } } : undefined;
const status = (value?: string) => value ? { status: { name: value } } : undefined;
const checkbox = (value: boolean) => ({ checkbox: value });
const auditText = (value: string) => value.length <= 2000 ? text(value) : ({rich_text: (value.match(/[\s\S]{1,1000}/gu) || []).map(content => ({type:'text', text:{content}}))});

function propText(prop: any): string {
  if (!prop) return '';
  if (prop.type === 'title') return (prop.title || []).map((item: any) => item.plain_text || item.text?.content || '').join('');
  if (prop.type === 'rich_text') return (prop.rich_text || []).map((item: any) => item.plain_text || item.text?.content || '').join('');
  if (prop.type === 'email') return prop.email || '';
  return '';
}

function propNumber(prop: any): number | undefined {
  return prop?.type === 'number' && Number.isFinite(prop.number) ? prop.number : undefined;
}

function parseMagnitude(value: string): number | undefined {
  const normalized = value.replace(/[$,\s]/g, '').toLowerCase();
  const match = normalized.match(/(-?\d+(?:\.\d+)?)([km])?/);
  if (!match) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  const multiplier = match[2] === 'm' ? 1_000_000 : match[2] === 'k' ? 1_000 : 1;
  return base * multiplier;
}

export function parseMoneyValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const raw = asString(value);
  if (!raw) return undefined;

  const tokens = raw.match(/\$?\s*\d[\d,]*(?:\.\d+)?\s*[kKmM]?/g) || [];
  const values = tokens
    .map((token) => parseMagnitude(token))
    .filter((item): item is number => item !== undefined);
  if (!values.length) return undefined;
  if (values.length === 1) return values[0];
  return Math.round((values[0] + values[1]) / 2);
}

export function requestedAmountBand(amount?: number): string {
  if (!Number.isFinite(amount)) return 'Unknown';
  if ((amount as number) < 10_000) return 'Under $10K';
  if ((amount as number) <= 25_000) return '$10K–$25K';
  if ((amount as number) <= 50_000) return '$25K–$50K';
  if ((amount as number) <= 100_000) return '$50K–$100K';
  if ((amount as number) <= 250_000) return '$100K–$250K';
  if ((amount as number) <= 500_000) return '$250K–$500K';
  return '$500K+';
}

export function timeInBusinessBand(value: unknown): string {
  const raw = asString(value).toLowerCase();
  if (!raw) return 'Unknown';
  if (/pre[-\s]?revenue|not started|startup/.test(raw)) return 'Pre-revenue';

  const numberMatch = raw.match(/(\d+(?:\.\d+)?)/);
  const quantity = numberMatch ? Number(numberMatch[1]) : NaN;
  if (Number.isFinite(quantity)) {
    const months = /year|yr/.test(raw) ? quantity * 12 : quantity;
    if (months < 3) return 'Under 3 months';
    if (months < 6) return '3–6 months';
    if (months < 12) return '6–12 months';
    if (months < 24) return '1–2 years';
    return '2+ years';
  }

  if (/2\+|over 2|more than 2/.test(raw)) return '2+ years';
  return 'Unknown';
}

export function bankAccountClassification(value: unknown) {
  const raw = asString(value).toLowerCase();
  const hasBusiness = /business|company|llc|corp/.test(raw);
  const hasPersonal = /personal|individual|my name/.test(raw);

  if (hasBusiness && hasPersonal) return { businessBankAccount: 'Yes' as const, accountType: 'mixed' as const };
  if (hasBusiness) return { businessBankAccount: 'Yes' as const, accountType: 'business' as const };
  if (hasPersonal) return { businessBankAccount: 'No' as const, accountType: 'personal' as const };
  return { businessBankAccount: 'Unknown' as const, accountType: 'unknown' as const };
}

export function externalLeadIdForSubmission(submission: ParsedTallySubmission): string {
  // Public session IDs only correlate submissions; they cannot merge requests.
  return fundingRequestId(submission.formId, submission.submissionId);
}

export function shouldIgnoreFundingStage(existingStage: FundingStage | undefined, incomingStage: FundingStage): boolean {
  return existingStage === 'funding_application' && incomingStage === 'funding_intake';
}

export function selectCanonicalFundingLeadPage<T extends { id: string; created_time?: string }>(matches: T[]): T | undefined {
  return [...matches].sort((a, b) => {
    const timeCompare = (a.created_time || '').localeCompare(b.created_time || '');
    return timeCompare || a.id.localeCompare(b.id);
  })[0];
}

function cleanEmail(value: unknown): string {
  return asString(value).trim().toLowerCase();
}

function safeUrl(value: unknown): string {
  const candidate = asString(value);
  return /^https?:\/\//i.test(candidate) ? candidate : '';
}

function normalizeFundingLead(submission: ParsedTallySubmission, verifiedAttribution: VerifiedFundingAttribution): FundingLeadInput {
  const firstName = asString(submission.fields.firstName);
  const lastName = asString(submission.fields.lastName);
  const contactName = [firstName, lastName].filter(Boolean).join(' ').trim();
  const businessName = asString(submission.fields.businessName);
  const emailValue = cleanEmail(submission.fields.email);
  const phoneValue = asString(submission.fields.phoneNumber);

  if (!emailValue) throw Object.assign(new Error('Funding lead email is required'), { publicStatus: 400, retryable: false });
  if (!contactName) throw Object.assign(new Error('Funding lead contact name is required'), { publicStatus: 400, retryable: false });

  const requestedRaw = submission.kind === 'funding_application'
    ? submission.fields.requestedAmountRangeRaw
    : submission.fields.requestedAmount;
  const requestContext = normalizeFundingContext({
    formId: submission.formId,
    submissionId: submission.submissionId,
    amount: requestedRaw,
    fundingEvidence: submission.fundingEvidence,
    sessionId: asString(submission.hidden.session_id),
    partnerId: asString(submission.hidden.partner_id),
    referralCode: asString(submission.hidden.referral_code),
    verifiedAttribution,
    utmSource: asString(submission.hidden.utm_source),
    utmMedium: asString(submission.hidden.utm_medium),
    utmCampaign: asString(submission.hidden.utm_campaign),
    utmContent: asString(submission.hidden.utm_content)
  });
  const requestedAmount = requestContext.request_amount.type === 'exact'
    ? requestContext.request_amount.exact : undefined;
  const requestedRange = requestedAmountReportingBand(requestContext.request_amount);
  const averageMonthlyRevenue = parseMoneyValue(submission.fields.averageMonthlyRevenue);
  const bank = bankAccountClassification(submission.fields.bankAccountOwnership);
  const originalRequestedRange = requestContext.request_amount.type !== 'exact'
    ? requestContext.request_amount.original : '';
  const referralCode = asString(submission.hidden.referral_code);
  const referralPartner = asString(submission.hidden.referral_partner);

  const notes = [
    submission.kind === 'funding_intake' ? 'Canonical Step 1 funding intake.' : 'Canonical Step 2/full funding application.',
    originalRequestedRange ? `Applicant-selected funding range: ${originalRequestedRange}. Reporting bucket is a coarse classification, not an exact requested amount.` : '',
    submission.kind === 'funding_application'
      ? 'DOB and residential address fields are intentionally excluded from the Funding Leads projection.'
      : '',
    referralCode ? `Referral code: ${referralCode}.` : '',
    referralPartner ? `Unverified referral partner hint: ${referralPartner}.` : '',
    verifiedAttribution.status === 'verified_link'
      ? `PCC active-link ownership verified; actual referral click not verified.`
      : referralCode || submission.hidden.partner_id
        ? 'Partner attribution remains unverified pending PCC studio-link evidence.' : '',
    'Applicant classification: ' + requestContext.funding_classification + '; consent evidence: ' + requestContext.consent.status + '. Manual review required. No credit inquiry or lender submission authorized.'
  ].filter(Boolean).join(' ');

  return {
    externalLeadId: externalLeadIdForSubmission(submission),
    eventId: submission.eventId,
    formId: submission.formId,
    submissionId: submission.submissionId,
    stage: submission.kind as FundingStage,
    businessName,
    contactName,
    email: emailValue,
    phone: phoneValue,
    requestedAmount,
    requestedAmountRange: requestedRange,
    averageMonthlyRevenue,
    timeInBusiness: submission.kind === 'funding_intake'
      ? timeInBusinessBand(submission.fields.timeInBusiness)
      : undefined,
    businessBankAccount: submission.kind === 'funding_intake' ? bank.businessBankAccount : undefined,
    accountType: submission.kind === 'funding_intake' ? bank.accountType : undefined,
    // Only a PCC-verified active studio link may populate the canonical partner ID.
    partnerId: verifiedAttribution.status === 'verified_link' ? verifiedAttribution.partnerId || '' : '',
    referralCode,
    referralPartner,
    campaignId: asString(submission.hidden.campaign || submission.hidden.utm_campaign),
    sourceUrl: safeUrl(submission.hidden.originPage),
    utmSource: asString(submission.hidden.utm_source),
    utmMedium: asString(submission.hidden.utm_medium),
    utmCampaign: asString(submission.hidden.utm_campaign),
    utmContent: asString(submission.hidden.utm_content),
    utmTerm: asString(submission.hidden.utm_term),
    originalRequestedRange,
    requestContext,
    notes
  };
}

function intakeChannel(input: FundingLeadInput): string {
  if (input.partnerId) return 'Partner';
  if (input.referralCode || input.referralPartner || input.requestContext.attribution.partner_id) return 'Referral';
  return 'Website';
}

function nextAction(input: FundingLeadInput): string {
  return input.stage === 'funding_intake'
    ? 'Review core funding request and determine whether the full application or another next step is appropriate.'
    : 'Review full application, reconcile it to any prior funding intake, and request any missing underwriting information.';
}

function safeAuditEnvelope(input: FundingLeadInput) {
  return JSON.stringify({
    source: 'tally',
    form_id: input.formId,
    submission_id: input.submissionId,
    webhook_event_id: input.eventId,
    stage: input.stage,
    external_lead_id: input.externalLeadId,
    continuity: input.continuity,
    funding_context: input.requestContext
  });
}

function readAuditEnvelope(existing: any): FundingAuditEnvelope {
  const raw = propText(existing?.properties?.['API Payload']);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as FundingAuditEnvelope : {};
  } catch {
    return {};
  }
}

function buildProperties(input: FundingLeadInput, existing?: any) {
  const isExisting = Boolean(existing);
  const displayName = input.businessName || input.contactName || input.email;
  const existingExactRequestedAmount = propNumber(existing?.properties?.['Requested Amount']);
  const shouldWriteRequestedAmount = input.stage === 'funding_intake' || existingExactRequestedAmount === undefined;

  return compactProperties({
    Name: isExisting ? undefined : title(`${displayName} — Tally Funding Lead`),
    'External Lead ID': isExisting ? undefined : text(input.externalLeadId),
    'Webhook Event ID': text(input.eventId),
    Company: text(input.businessName),
    'Contact Name': text(input.contactName),
    Email: email(input.email),
    Phone: phone(input.phone),
    'Requested Amount': shouldWriteRequestedAmount ? number(input.requestedAmount) : undefined,
    'Requested Amount Range': select(input.requestedAmountRange),
    'Monthly Revenue': number(input.averageMonthlyRevenue),
    'Average Monthly Revenue': number(input.averageMonthlyRevenue),
    'Time in Business': select(input.timeInBusiness),
    'Business Bank Account': select(input.businessBankAccount),
    'Account Type': select(input.accountType),
    'Lead Status': isExisting ? undefined : status('New'),
    'Review Status': isExisting ? undefined : status('Received'),
    'Lead Priority': isExisting ? undefined : select('Warm'),
    'Funding Readiness Tier': isExisting ? undefined : select('Manual Review'),
    'Manual Review Recommended': isExisting ? undefined : checkbox(true),
    // Applicant-stated classification is not operator approval. Do not overwrite reviewed types.
    'Lead Type': isExisting ? undefined : select(({business:'Business Funding', personal:'Personal / Startup Funding', real_estate:'Real Estate Funding', other:'Other', unknown:'Manual Review'})[input.requestContext.funding_classification]),
    'Consent Received': checkbox(input.requestContext.consent.granted),
    'Consent Timestamp': input.requestContext.consent.granted && input.requestContext.consent.recorded_at ? { date: { start: input.requestContext.consent.recorded_at } } : undefined,
    Source: isExisting ? undefined : select('Tally'),
    'Lead Source Asset': isExisting ? undefined : select('Tally'),
    'Intake Channel': isExisting ? undefined : select(intakeChannel(input)),
    'Submission Method': isExisting ? undefined : select('Form'),
    'Sync Status': select('Synced'),
    'Partner ID': text(input.partnerId),
    'Tracking Link ID': text(input.requestContext.attribution.tracking_link_id || undefined),
    'Campaign ID': text(input.campaignId),
    'Source URL': url(input.sourceUrl),
    'UTM Source': text(input.utmSource),
    'UTM Medium': text(input.utmMedium),
    'UTM Campaign': text(input.utmCampaign),
    'UTM Content': text(input.utmContent),
    'UTM Term': text(input.utmTerm),
    'Next Action': isExisting ? undefined : text(nextAction(input)),
    Notes: text([input.notes, input.continuity?.status === 'candidate_unverified'
      ? `Potential related intake request (unverified; review before linking): ${input.continuity.candidate_request_id}.`
      : input.continuity?.status === 'ambiguous'
        ? 'Several possible related intake requests; manual reconciliation required.' : ''].filter(Boolean).join(' ')),
    'API Payload': auditText(safeAuditEnvelope(input))
  });
}

async function queryByExternalLeadId(externalLeadId: string): Promise<NotionFundingLeadPage[]> {
  const { databaseId } = config();
  const body = await notionRequest(`/databases/${databaseId}/query`, {
    method: 'POST',
    body: JSON.stringify({
      page_size: 100,
      filter: {
        property: 'External Lead ID',
        rich_text: { equals: externalLeadId }
      }
    })
  });
  return body.results || [];
}

/**
 * Correlate the two known Tally funding stages for human review only.
 * Public session IDs cannot prove a shared request. Never merge or edit a
 * counterpart and never infer an applicant's intent from a match.
 */
export function fundingContinuityCandidates(
  pages: NotionFundingLeadPage[],
  input: Pick<FundingLeadInput, 'formId' | 'submissionId' | 'email'>,
  sessionId: string
): FundingContinuity {
  const empty: FundingContinuity = { status: 'none', method: 'same_session_email_opposite_stage' };
  const expectedForm = input.formId === 'dWvEqN' ? 'w4R2Ad'
    : input.formId === 'w4R2Ad' ? 'dWvEqN' : '';
  if (!expectedForm || !sessionId) return empty;

  const matches = pages.filter((page) => {
    const audit = readAuditEnvelope(page);
    return audit.form_id === expectedForm
      && Boolean(audit.submission_id)
      && propText(page.properties?.Email).toLowerCase() === input.email
      && audit.funding_context?.attribution.session_id === sessionId;
  });
  if (!matches.length) return empty;
  if (matches.length !== 1) return { status: 'ambiguous', method: empty.method };
  return {
    status: 'candidate_unverified',
    method: empty.method,
    candidate_request_id: fundingRequestId(expectedForm, matches[0] && readAuditEnvelope(matches[0]).submission_id!)
  };
}

async function lookupFundingContinuity(input: FundingLeadInput, sessionId: string): Promise<FundingContinuity> {
  const empty: FundingContinuity = { status: 'none', method: 'same_session_email_opposite_stage' };
  // A session ID is a publicly supplied hint, not a credential.
  if (!sessionId || sessionId.length > 128) return empty;
  const { databaseId } = config();
  const body = await notionRequest(`/databases/${databaseId}/query`, {
    method: 'POST',
    body: JSON.stringify({
      page_size: 100,
      filter: {
        and: [
          { property: 'Email', email: { equals: input.email } },
          { property: 'API Payload', rich_text: { contains: sessionId } }
        ]
      }
    })
  });
  const pages = Array.isArray(body.results) ? body.results as NotionFundingLeadPage[] : [];
  // A truncated result set is not safe to interpret as a unique match.
  if (body.has_more) return { status: 'ambiguous', method: empty.method };
  return fundingContinuityCandidates(pages, input, sessionId);
}

async function reconcileDuplicateFundingLeads(matches: NotionFundingLeadPage[]): Promise<NotionFundingLeadPage | null> {
  if (!matches.length) return null;
  const winner = selectCanonicalFundingLeadPage(matches);
  if (!winner) return null;

  const duplicates = matches.filter((page) => page.id !== winner.id);
  await Promise.all(duplicates.map((page) => notionRequest(`/pages/${page.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ archived: true })
  })));

  return winner;
}

async function canonicalFundingLead(externalLeadId: string) {
  const matches = await queryByExternalLeadId(externalLeadId);
  return matches.length > 1 ? reconcileDuplicateFundingLeads(matches) : matches[0] || null;
}

function assertIdentityCompatible(existing: any, input: FundingLeadInput) {
  if (!existing?.properties) return;
  const existingEmail = propText(existing.properties.Email).toLowerCase();
  const existingCompany = propText(existing.properties.Company).toLowerCase();
  if (existingEmail && existingEmail !== input.email.toLowerCase()) {
    throw Object.assign(new Error('External lead ID is associated with a different email identity'), { publicStatus: 409, retryable: false });
  }
  if (existingCompany && input.businessName && existingCompany !== input.businessName.toLowerCase()) {
    throw Object.assign(new Error('External lead ID is associated with a different business identity'), { publicStatus: 409, retryable: false });
  }
}

/** Historical session IDs are untrusted hints, never sufficient for merging requests. */
export function legacySessionLeadId(sessionId: unknown): string | undefined {
  const value = asString(sessionId);
  return value ? `tally-session:${value}` : undefined;
}

/** Exact persisted audit receipt required for replay compatibility. */
export function legacyReceiptMatchesSubmission(
  audit: FundingAuditEnvelope,
  formId: string,
  submissionId: string
): boolean {
  return audit.form_id === formId && audit.submission_id === submissionId;
}

function isReplay(existing: any, input: FundingLeadInput) {
  const audit = readAuditEnvelope(existing);
  return propText(existing?.properties?.['Webhook Event ID']) === input.eventId || audit.submission_id === input.submissionId;
}

export async function upsertFundingLead(submission: ParsedTallySubmission): Promise<FundingLeadResult> {
  try {
    const verifiedAttribution = await verifyFundingPartnerAttribution(submission.hidden);
    const input = normalizeFundingLead(submission, verifiedAttribution);
    const { databaseId } = config();
    const existing = await canonicalFundingLead(input.externalLeadId);

    // Legacy session key is only a lookup hint. Never merge two separate requests.
    if (!existing) {
      const legacyId = legacySessionLeadId(submission.hidden.session_id);
      if (legacyId) {
        const legacyMatches = await queryByExternalLeadId(legacyId);
        const verified = legacyMatches.filter((page) =>
          legacyReceiptMatchesSubmission(readAuditEnvelope(page), input.formId, input.submissionId)
        );
        if (verified.length > 1 || (verified.length === 0 && legacyMatches.some((page) => {
          const receipt = readAuditEnvelope(page);
          return !receipt.form_id || !receipt.submission_id;
        }))) {
          throw Object.assign(new Error('Legacy session receipt is ambiguous; manual review required'), {
            publicStatus: 409,
            retryable: false
          });
        }
        if (verified.length === 1) {
          assertIdentityCompatible(verified[0], input);
          return {
            success: true,
            status: 200,
            result: 'duplicate_replayed',
            notionId: verified[0].id,
            externalLeadId: legacyId
          };
        }
      }
    }
    assertIdentityCompatible(existing, input);

    if (existing && isReplay(existing, input)) {
      return {
        success: true,
        status: 200,
        result: 'duplicate_replayed',
        notionId: existing.id,
        externalLeadId: input.externalLeadId
      };
    }

    input.continuity = await lookupFundingContinuity(input, asString(submission.hidden.session_id));

    if (existing) {
      const audit = readAuditEnvelope(existing);
      if (shouldIgnoreFundingStage(audit.stage, input.stage)) {
        return {
          success: true,
          status: 200,
          result: 'stale_stage_ignored',
          notionId: existing.id,
          externalLeadId: input.externalLeadId
        };
      }

      const page = await notionRequest(`/pages/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ properties: buildProperties(input, existing) })
      });
      return {
        success: true,
        status: 200,
        result: 'updated',
        notionId: page.id,
        externalLeadId: input.externalLeadId
      };
    }

    const created = await notionRequest('/pages', {
      method: 'POST',
      body: JSON.stringify({
        parent: { database_id: databaseId },
        properties: buildProperties(input)
      })
    });

    // Notion has no uniqueness constraint for rich-text External Lead ID. Re-query
    // after creation so concurrent deliveries are deterministically reconciled.
    // If another delivery of the SAME submission won the canonical page,
    // reconcile it without ever merging distinct session-sharing requests.
    const canonical = await canonicalFundingLead(input.externalLeadId) || created;
    if (canonical.id !== created.id) {
      assertIdentityCompatible(canonical, input);
      const audit = readAuditEnvelope(canonical);

      if (isReplay(canonical, input)) {
        return {
          success: true,
          status: 200,
          result: 'duplicate_replayed',
          notionId: canonical.id,
          externalLeadId: input.externalLeadId
        };
      }

      if (shouldIgnoreFundingStage(audit.stage, input.stage)) {
        return {
          success: true,
          status: 200,
          result: 'stale_stage_ignored',
          notionId: canonical.id,
          externalLeadId: input.externalLeadId
        };
      }

      const merged = await notionRequest(`/pages/${canonical.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ properties: buildProperties(input, canonical) })
      });
      return {
        success: true,
        status: 200,
        result: 'updated',
        notionId: merged.id,
        externalLeadId: input.externalLeadId
      };
    }

    return {
      success: true,
      status: 201,
      result: 'created',
      notionId: created.id,
      externalLeadId: input.externalLeadId
    };
  } catch (error: any) {
    return {
      success: false,
      status: Number(error?.publicStatus) || 500,
      error: error?.message || 'Funding Leads persistence failed',
      retryable: Boolean(error?.retryable)
    };
  }
}
