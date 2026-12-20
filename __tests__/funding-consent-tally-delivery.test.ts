import { describe, expect, it } from 'vitest';
import { FUNDING_QUESTIONS, fundingEvidence } from '../lib/funding-consent';
import { normalizeFundingContext } from '../lib/funding-request-normalization';
import { parseTallySubmission } from '../lib/tally-webhook';

const formId = 'w4R2Ad';
const time = '2026-12-18T12:00:00Z';
const q = FUNDING_QUESTIONS[formId];
const choice = (key: string, value: string | string[], type = 'MULTIPLE_CHOICE') => ({
  key, type, value: typeof value === 'string' ? [value] : value,
});
const classification = 'question_Obl60A';
const contact = 'question_VbjK8l';
const privacy = 'question_PbD700';
const yesContact = choice(contact, 'b7df876a-fad0-4935-97a0-255af5f95dc9');
const yesPrivacy = choice(privacy, 'd9032b83-9d4e-423f-9206-8cf012ae3664');

describe('funding consent from the Tally delivery format', () => {
  it.each([
    ['0af02945-63c8-4e5a-a5c2-37e0d0e19b09', 'business'],
    ['516ede86-381e-46ab-94f8-5ac0ccb404db', 'personal'],
  ] as const)('preserves application type and requested-contact evidence', (option, expected) => {
    const s = parseTallySubmission({ data: {
      formId, submissionId: 'synthetic-no-delivery', createdAt: time,
      fields: [choice(classification, option), yesContact, yesPrivacy],
    } });
    const ctx = normalizeFundingContext({ formId, submissionId: s.submissionId, amount: null, fundingEvidence: s.fundingEvidence });
    expect(ctx.funding_classification).toBe(expected);
    expect(ctx.consent).toMatchObject({
      status: 'granted', granted: true, contact: 'yes', privacy: 'yes',
      version: 'funding-2026-12-15-v1', recorded_at: '2026-12-18T12:00:00.000Z',
    });
    expect(ctx.review_required).toBe(true);
  });

  it('keeps declines and missing answers distinct', () => {
    expect(fundingEvidence(formId, [choice(contact, q.contact[2]), yesPrivacy], time)?.consent)
      .toMatchObject({ status: 'declined', granted: false, contact: 'no', privacy: 'yes' });
    expect(fundingEvidence(formId, [yesContact, choice(privacy, q.privacy[2])], time)?.consent)
      .toMatchObject({ status: 'declined', granted: false, contact: 'yes', privacy: 'no' });
    expect(fundingEvidence(formId, [yesContact], time)?.consent)
      .toMatchObject({ status: 'incomplete', granted: false, contact: 'yes', privacy: 'missing' });
  });

  it('rejects duplicate short/legacy keys, unknown options, hidden values and multi-selection', () => {
    for (const contactFields of [
      [yesContact, yesContact],
      [yesContact, choice('question_' + q.contact[0], q.contact[2])],
      [choice(contact, q.privacy[1])],
      [choice(contact, q.contact[1], 'HIDDEN_FIELDS')],
      [choice(contact, [q.contact[1], q.contact[2]])],
    ]) {
      expect(fundingEvidence(formId, [...contactFields, yesPrivacy], time)?.consent)
        .toMatchObject({ status: 'incomplete', granted: false, contact: 'invalid', privacy: 'yes' });
    }
    expect(fundingEvidence(formId, [yesContact, yesPrivacy], 'not-a-timestamp')?.consent.status).toBe('incomplete');
    expect(fundingEvidence('dWvEqN', [yesContact, yesPrivacy], time)?.consent.status).toBe('not_collected');
    expect(fundingEvidence(formId, [choice(contact + '_unknown', q.contact[1]), yesPrivacy], time)?.consent.contact).toBe('missing');
  });
});
