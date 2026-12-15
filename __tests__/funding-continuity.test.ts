import { afterEach, describe, expect, it, vi } from 'vitest';
import { fundingContinuityCandidates, upsertFundingLead } from '../lib/funding-leads';
import type { ParsedTallySubmission } from '../lib/tally-webhook';

const envelope = (formId: string, submissionId: string, sessionId: string) => ({
  source: 'tally',
  form_id: formId,
  submission_id: submissionId,
  external_lead_id: `tally:${formId}:${submissionId}`,
  funding_context: { attribution: { session_id: sessionId } }
});

function page(formId: string, submissionId: string, sessionId = 'session-abc', email = 'jane@example.com') {
  return {
    id: `page-${submissionId}`,
    properties: {
      Email: { type: 'email', email },
      'API Payload': {
        type: 'rich_text',
        rich_text: [{ plain_text: JSON.stringify(envelope(formId, submissionId, sessionId)) }]
      }
    }
  };
}

function submission(formId: 'w4R2Ad' | 'dWvEqN', submissionId: string, sessionId = 'session-abc'): ParsedTallySubmission {
  return {
    eventId: `evt-${submissionId}`,
    eventType: 'FORM_RESPONSE',
    formId,
    submissionId,
    kind: formId === 'w4R2Ad' ? 'funding_application' : 'funding_intake',
    fields: formId === 'w4R2Ad'
      ? { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', requestedAmountRangeRaw: '$100,000 - $149,999' }
      : { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', requestedAmount: 75000 },
    hidden: { session_id: sessionId }
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Step 1 and Step 2 candidate continuity', () => {
  const input = { formId: 'w4R2Ad', submissionId: 'new', email: 'jane@example.com' };

  it('offers the opposite-stage candidate for manual review without merging IDs', () => {
    expect(fundingContinuityCandidates([page('dWvEqN', 'step-1')], input, 'session-abc')).toEqual({
      status: 'candidate_unverified',
      method: 'same_session_email_opposite_stage',
      candidate_request_id: 'tally:dWvEqN:step-1'
    });
  });

  it('does not correlate mismatched emails, sessions or same-stage submissions', () => {
    const candidates = [
      page('dWvEqN', 'different-email', 'session-abc', 'other@example.com'),
      page('dWvEqN', 'different-session', 'other-session'),
      page('w4R2Ad', 'same-stage')
    ];
    expect(fundingContinuityCandidates(candidates, input, 'session-abc').status).toBe('none');
  });

  it('marks multiple potential matches ambiguous rather than selecting one', () => {
    expect(fundingContinuityCandidates([
      page('dWvEqN', 'step-1'),
      page('dWvEqN', 'another-step-1')
    ], input, 'session-abc').status).toBe('ambiguous');
  });

  it('works in both directions and does not correlate without a session hint', () => {
    expect(fundingContinuityCandidates([page('w4R2Ad', 'step-2')], {
      formId: 'dWvEqN', submissionId: 'step-1', email: 'jane@example.com'
    }, 'session-abc').candidate_request_id).toBe('tally:w4R2Ad:step-2');
    expect(fundingContinuityCandidates([page('dWvEqN', 'step-1')], input, '').status).toBe('none');
  });

  it('writes separate request with the conservative range bucket and unverified relation (mocked Notion)', async () => {
    vi.stubEnv('NOTION_API_KEY', 'test-only');
    vi.stubEnv('NOTION_FUNDING_LEADS_DB_ID', 'test-db');
    const writes: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const data = JSON.parse(String(init.body || '{}'));
      if (String(url).endsWith('/query')) {
        if (data.filter?.and) return { ok: true, json: async () => ({ results: [page('dWvEqN', 'step-1')], has_more: false }) };
        return { ok: true, json: async () => ({ results: [] }) };
      }
      writes.push({ url: String(url), body: data });
      return { ok: true, json: async () => ({ id: 'new-application-page' }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await upsertFundingLead(submission('w4R2Ad', 'step-2'));
    expect(result.success).toBe(true);
    expect(result.result).toBe('created');
    expect(result.externalLeadId).toBe('tally:w4R2Ad:step-2');
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toMatch(/\/pages$/);
    const properties = writes[0].body.properties;
    expect(properties['Requested Amount']).toBeUndefined();
    expect(properties['Requested Amount Range'].select.name).toBe('$100K–$250K');
    expect(properties['External Lead ID'].rich_text[0].text.content).toBe('tally:w4R2Ad:step-2');
    expect(properties.Notes.rich_text[0].text.content).toContain('Potential related intake request');
    const audit = JSON.parse(properties['API Payload'].rich_text[0].text.content);
    expect(audit.continuity.status).toBe('candidate_unverified');
    expect(audit.continuity.candidate_request_id).toBe('tally:dWvEqN:step-1');
    expect(audit.funding_context.request_amount).toMatchObject({
      type: 'range', min: 100000, max: 149999, original: '$100,000 - $149,999'
    });
    expect(audit.funding_context.consent.granted).toBe(false);
  });
});
