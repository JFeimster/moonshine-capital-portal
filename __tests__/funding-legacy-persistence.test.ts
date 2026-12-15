import { afterEach, describe, expect, it, vi } from 'vitest';
import { upsertFundingLead } from '../lib/funding-leads';
import type { ParsedTallySubmission } from '../lib/tally-webhook';

function submission(submissionId: string): ParsedTallySubmission {
  return {
    eventId: 'event-' + submissionId,
    eventType: 'FORM_RESPONSE',
    formId: 'w4R2Ad',
    submissionId,
    kind: 'funding_application',
    fields: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', requestedAmountRangeRaw: '$5M+' },
    hidden: { session_id: 'legacy-session' }
  };
}

function legacyPage(receipt: unknown) {
  return {
    id: 'legacy-page',
    properties: {
      Email: { type: 'email', email: 'jane@example.com' },
      'API Payload': { type: 'rich_text', rich_text: [{ plain_text: JSON.stringify(receipt) }] }
    }
  };
}

function response(body: unknown) {
  return { ok: true, json: async () => body };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('funding legacy replay persistence (mocked Notion)', () => {
  function configure(pages: unknown[]) {
    vi.stubEnv('NOTION_API_KEY', 'test-only');
    vi.stubEnv('NOTION_FUNDING_LEADS_DB_ID', 'test-database');
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const target = String(url);
      if (target.endsWith('/query')) {
        const filter = JSON.parse(String(init.body)).filter.rich_text?.equals ??
          JSON.parse(String(init.body)).filter?.rich_text?.equals ??
          JSON.parse(String(init.body)).filter?.rich_text;
        const id = filter?.equals ?? filter;
        return response({ results: id === 'tally-session:legacy-session' ? pages : [] });
      }
      if (target.endsWith('/pages') && init.method === 'POST') return response({ id: 'new-page' });
      return response({ id: 'new-page' });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('returns verified old record without creating another Notion page', async () => {
    const fetchMock = configure([legacyPage({
      form_id: 'w4R2Ad', submission_id: 'sub-old', external_lead_id: 'tally-session:legacy-session'
    })]);
    const result = await upsertFundingLead(submission('sub-old'));
    expect(result.success).toBe(true);
    expect(result.result).toBe('duplicate_replayed');
    expect(result.notionId).toBe('legacy-page');
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method !== 'POST' || String((init as RequestInit).body).includes('filter'))).toBe(true);
  });

  it('does not merge a distinct request merely because it shares the session', async () => {
    const fetchMock = configure([legacyPage({
      form_id: 'w4R2Ad', submission_id: 'sub-old', external_lead_id: 'tally-session:legacy-session'
    })]);
    const result = await upsertFundingLead(submission('sub-new'));
    expect(result.success).toBe(true);
    expect(result.externalLeadId).toBe('tally:w4R2Ad:sub-new');
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/pages') && (init as RequestInit).method === 'POST')).toBe(true);
  });

  it('blocks ambiguous legacy receipt without writing a new page', async () => {
    const fetchMock = configure([legacyPage({ external_lead_id: 'tally-session:legacy-session' })]);
    const result = await upsertFundingLead(submission('sub-new'));
    expect(result.success).toBe(false);
    expect(result.status).toBe(409);
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/pages') && (init as RequestInit).method === 'POST')).toBe(false);
  });
});
