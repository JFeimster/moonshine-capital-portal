import { describe, expect, it } from 'vitest';
import { legacyReceiptMatchesSubmission, legacySessionLeadId } from '../lib/funding-leads';

describe('historical Tally session ID compatibility', () => {
  it('only derives a legacy lookup when a session hint exists', () => {
    expect(legacySessionLeadId('session-abc')).toBe('tally-session:session-abc');
    expect(legacySessionLeadId('')).toBeUndefined();
  });

  it('recognizes only an exact historical form-and-submission receipt', () => {
    const receipt = {
      source: 'tally',
      form_id: 'w4R2Ad',
      submission_id: 'sub-old',
      external_lead_id: 'tally-session:session-abc'
    };
    expect(legacyReceiptMatchesSubmission(receipt, 'w4R2Ad', 'sub-old')).toBe(true);
    expect(legacyReceiptMatchesSubmission(receipt, 'dWvEqN', 'sub-old')).toBe(false);
    expect(legacyReceiptMatchesSubmission(receipt, 'w4R2Ad', 'sub-new')).toBe(false);
  });

  it('never treats a session ID alone or a receipt with missing IDs as verified', () => {
    expect(legacyReceiptMatchesSubmission({}, 'w4R2Ad', 'sub-old')).toBe(false);
    expect(legacyReceiptMatchesSubmission({ external_lead_id: 'tally-session:session-abc' }, 'w4R2Ad', 'sub-old')).toBe(false);
  });
});
