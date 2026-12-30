import { relayFundingEvent } from '@/lib/funding-event-relay';
import { NextResponse } from 'next/server';
import { sendPartnerApplication } from '@/lib/partner-crm-ingest';
import { upsertFundingLead } from '@/lib/funding-leads';
import { sendFundingReceipt } from '@/lib/funding-receipt';
import { scheduleFounderIntroduction } from '@/lib/funding-founder-intro';
import { processFundingAgentJoin, processFundingAgentProfile } from '@/lib/intake/funding-agent';
import {
  TallyWebhookPayload,
  asString,
  asStringList,
  firstUrl,
  parseTallySubmission,
  verifyTallyWebhookSignature
} from '@/lib/tally-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function signatureHeader(request: Request) {
  return request.headers.get('tally-signature') || request.headers.get('x-tally-signature');
}

function agentJoinPayload(submission: ReturnType<typeof parseTallySubmission>) {
  return {
    fullName: asString(submission.fields.fullName),
    email: asString(submission.fields.email),
    phoneNumber: asString(submission.fields.phoneNumber),
    formId: submission.formId,
    submissionId: submission.submissionId,
    tallyFormId: submission.formId,
    tallySubmissionId: submission.submissionId,
    createdAt: submission.createdAt,
    consentToContact: submission.consentToContact === true,
  };
}

function agentProfilePayload(submission: ReturnType<typeof parseTallySubmission>) {
  return {
    // A hidden partner_id is useful for attribution, but it is not proof that the
    // public respondent owns an existing profile. Raw public enrichment therefore
    // resolves by email and is additionally constrained to an approved or
    // needs_review draft record.
    email: asString(submission.fields.email),
    displayName: asString(submission.fields.displayName),
    agencyName: asString(submission.fields.agencyName),
    city: asString(submission.fields.city),
    state: asString(submission.fields.state),
    shortBio: asString(submission.fields.shortBio),
    whyChooseYou: asString(submission.fields.whyChooseYou),
    profileImage: firstUrl(submission.fields.profileImage) || undefined,
    websiteUrl: asString(submission.fields.websiteUrl),
    bookingUrl: asString(submission.fields.bookingUrl),
    fundingTypes: asStringList(submission.fields.fundingTypes),
    industries: asStringList(submission.fields.industries),
    markets: asStringList(submission.fields.markets),
    primaryCtaLabel: asString(submission.fields.primaryCtaLabel),
    primaryCtaLink: asString(submission.fields.primaryCtaLink),
    formId: submission.formId,
    submissionId: submission.submissionId,
    tallyFormId: submission.formId,
    tallySubmissionId: submission.submissionId,
    createdAt: submission.createdAt
  };
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return NextResponse.json({ success: false, error: 'Expected application/json' }, { status: 415 });
  }

  const rawBody = await request.text();
  if (!verifyTallyWebhookSignature(rawBody, signatureHeader(request))) {
    return NextResponse.json({ success: false, error: 'Invalid Tally webhook signature' }, { status: 401 });
  }

  let payload: TallyWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as TallyWebhookPayload;
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  if (payload.eventType && payload.eventType !== 'FORM_RESPONSE') {
    return NextResponse.json({
      success: true,
      accepted: false,
      ignored: true,
      reason: 'Unsupported Tally event type'
    }, { status: 202 });
  }

  let submission: ReturnType<typeof parseTallySubmission>;
  try {
    submission = parseTallySubmission(payload);
  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error?.message === 'Unsupported or missing Tally formId'
        ? 'Unsupported or missing Tally form'
        : 'Invalid Tally submission payload'
    }, { status: 400 });
  }

  try {
    if (submission.kind === 'funding_agent_join') {
      if (submission.consentToContact !== true) {
        return NextResponse.json({
          success: false,
          error: 'Affirmative contact consent is required before partner enrollment'
        }, { status: 400 });
      }
      // Persist the canonical CRM receipt first. If configured delivery fails, reject
      // the webhook so Tally retries. The Supabase RPC deduplicates by submission ID,
      // making a retry safe if the downstream Notion projection subsequently fails.
      await sendPartnerApplication({
        source: 'tally',
        submission_id: submission.submissionId,
        form_id: submission.formId,
        email: asString(submission.fields.email),
        name: asString(submission.fields.fullName),
        applicant_type: 'funding_agent',
        answers: {
          consent_source: 'tally',
          consent_to_contact: submission.consentToContact === true,
          consent_event_id: submission.eventId,
          consent_submission_id: submission.submissionId,
          consent_form_id: submission.formId,
          consent_question_key: 'question_j7QeO1',
          consent_option_id: '811dbf16-3837-4427-bb3f-0c5e7ec377a0',
          consent_occurred_at: submission.createdAt
        }
      });
      const result = await processFundingAgentJoin(agentJoinPayload(submission), { publicCreateOnly: true });
      return NextResponse.json({
        ...result.body,
        source: 'tally_webhook',
        formId: submission.formId,
        submissionId: submission.submissionId
      }, { status: result.status });
    }

    if (submission.kind === 'funding_agent_profile') {
      const result = await processFundingAgentProfile(agentProfilePayload(submission), { publicDraftOnly: true });
      return NextResponse.json({
        ...result.body,
        source: 'tally_webhook',
        formId: submission.formId,
        submissionId: submission.submissionId
      }, { status: result.status });
    }

    const result = await upsertFundingLead(submission);
    if (!result.success) {
      console.error('Direct Tally funding lead persistence failed', {
        formId: submission.formId,
        submissionId: submission.submissionId,
        status: result.status,
        error: result.error
      });
      return NextResponse.json({
        success: false,
        error: result.status === 409
          ? 'Funding lead identity conflict requires review'
          : result.status === 400
            ? 'Funding lead submission is incomplete'
            : 'Funding lead persistence failed',
        retryable: result.retryable || false
      }, { status: result.status });
    }

    const relay = await relayFundingEvent({formId:submission.formId,
      submissionId:submission.submissionId,email:asString(submission.fields.email) || '',
      persistedRequestId:result.result === 'stale_stage_ignored' ? undefined : result.externalLeadId,
      notionPageId:result.notionId,firstName:asString(submission.fields.firstName) || undefined,
      lastName:asString(submission.fields.lastName) || undefined});
    if (relay !== 'accepted' && relay !== 'disabled') {
      console.warn('Funding event requires reconciliation', {
        formId:submission.formId, submissionId:submission.submissionId, outcome:relay
      });
    }
    const receipt = await sendFundingReceipt(submission, result);
    if (receipt.status === 'retryable' || receipt.status === 'blocked') {
      console.warn('Funding receipt delivery not accepted', {
        formId: submission.formId,
        submissionId: submission.submissionId,
        reason: receipt.reason,
      });
    }
    // The intake is already saved. Retry transient side-effect failures using the
    // same canonical request and receipt idempotency keys; never retry identity review.
    if (receipt.status === 'retryable') {
      return NextResponse.json({
        success: false,
        error: 'Funding lead saved; receipt delivery pending retry',
        retryable: true,
      }, { status: 503 });
    }

    // P01 is independent of receipt acceptance retries and is scheduled by Resend.
    if (receipt.status === 'accepted' && relay === 'accepted') {
      const intro = await scheduleFounderIntroduction(submission, result);
      if (intro.status === 'retryable' || intro.status === 'blocked') {
        console.warn('Founder introduction scheduling requires review', {formId:submission.formId,submissionId:submission.submissionId,reason:intro.reason});
      }
      if (intro.status === 'retryable') {
        return NextResponse.json({success:false,error:'Funding lead saved; P01 schedule pending retry',retryable:true}, {status:503});
      }
    }
    if (relay === 'unconfirmed') {
      return NextResponse.json({success:false,error:'Funding lead saved; event synchronization pending retry',retryable:true}, {status:503});
    }

    return NextResponse.json({
      success: true,
      source: 'tally_webhook',
      formId: submission.formId,
      submissionId: submission.submissionId,
      externalLeadId: result.externalLeadId,
      persistence: result.result
    }, { status: result.status });
  } catch (error: any) {
    console.error('Direct Tally webhook processing failed', {
      formId: submission.formId,
      submissionId: submission.submissionId,
      message: error?.message || 'Unknown error'
    });
    return NextResponse.json({ success: false, error: 'Tally webhook processing failed' }, { status: 500 });
  }
}
