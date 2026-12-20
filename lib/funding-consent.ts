/** Versioned, visible Tally question/option identifiers. Never read consent from hidden fields. */
export const FUNDING_NOTICE_VERSION = 'funding-2026-12-15-v1';
type Classification = 'business' | 'personal' | 'real_estate' | 'other' | 'unknown';
type Answer = 'yes' | 'no' | 'missing' | 'invalid';
type Field = {key?: string; questionId?: string; uuid?: string; type?: string; value?: unknown; answer?: unknown};
export const FUNDING_QUESTIONS = {
  w4R2Ad: {
    classification: ['72f55b69-2eaa-468e-bb4f-27053829b8cb','0af02945-63c8-4e5a-a5c2-37e0d0e19b09','516ede86-381e-46ab-94f8-5ac0ccb404db','26d31379-ce40-49b5-80f3-77cbae6efed1','3184d0a2-9078-4f54-a806-b02665096c82','1fa97c63-ab27-4576-b27f-45df28aaa8f2'],
    contact: ['9fd93f9a-e399-43c1-84dc-ea143f13077a','b7df876a-fad0-4935-97a0-255af5f95dc9','4487787f-5a10-4e59-ac9a-67f990b04d98'],
    privacy: ['d1e69826-a934-4a45-ba00-fbecec6a15ea','d9032b83-9d4e-423f-9206-8cf012ae3664','e6de0ae1-5553-49d4-8668-58014a9d6b80']
  },
  dWvEqN: {
    classification: ['a742c0c9-7701-4612-901a-0a1bfd8eccf2','a0251398-6f03-4369-a9c7-75e0f074762d','38821c29-f6dd-45cf-b3fe-4720e7e1f863','25fe4efb-c4b9-4bb0-a45b-f8eeafe168e9','aa2f532e-3a35-46ff-ac24-0ff1fac2eea8','40395591-093f-4ce2-a496-adf424edcbe3'],
    contact: ['7c943497-3586-46be-88aa-ff53eda477e5','b583f3cf-4c19-4133-b3e3-3b2606200913','40c5b6d5-1b71-484e-92bd-5e6a0f4f0d21'],
    privacy: ['88684815-8187-4f24-95e8-e8cf0b3b6dc0','13e8bf88-fb8e-4ba1-b6e6-3c4914f012a1','f84dd7d4-15e6-41f5-9ba6-1982b2f557e6']
  }
} as const;

// Tally's delivered question keys are separate from the editor question UUIDs.
const FUNDING_WEBHOOK_KEYS: Partial<Record<keyof typeof FUNDING_QUESTIONS, {
  classification: string; contact: string; privacy: string;
}>> = {
  w4R2Ad: {
    classification: 'question_Obl60A',
    contact: 'question_VbjK8l',
    privacy: 'question_PbD700',
  },
};

function selected(fields: Field[], ids: readonly string[], webhookKey?: string): number {
  const matching = fields.filter(f =>
    (webhookKey !== undefined && f.key === webhookKey) ||
    [f.key,f.questionId,f.uuid].some(v => v === ids[0] || v === 'question_'+ids[0]));
  if (!matching.length) return -1;
  if (matching.length !== 1 || matching[0].type !== 'MULTIPLE_CHOICE') return -2;
  const f = matching[0];
  const raw = f.value !== undefined ? f.value : f.answer;
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return -1;
  const value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (typeof value !== 'string') return -2;
  const idx = ids.indexOf(value);
  return idx > 0 ? idx : -2;
}
const answer = (n: number): Answer => n===1?'yes':n===2?'no':n===-1?'missing':'invalid';
export type FundingConsent = {
  status: 'not_collected' | 'granted' | 'declined' | 'incomplete';
  granted: boolean; version: string | null; recorded_at: string | null;
  contact?: Answer; privacy?: Answer;
};
export type FundingEvidence = { classification: Classification; consent: FundingConsent };
export function fundingEvidence(formId: string, fields: Field[], createdAt?: string): FundingEvidence | undefined {
  const q = FUNDING_QUESTIONS[formId as keyof typeof FUNDING_QUESTIONS];
  if (!q) return undefined;
  const keys = FUNDING_WEBHOOK_KEYS[formId as keyof typeof FUNDING_QUESTIONS];
  const c = selected(fields,q.classification,keys?.classification);
  const classification = (['business','personal','real_estate','other','unknown'] as const)[c-1] || 'unknown';
  const contact = answer(selected(fields,q.contact,keys?.contact)), privacy = answer(selected(fields,q.privacy,keys?.privacy));
  const timestamp = createdAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(createdAt) && Number.isFinite(Date.parse(createdAt)) ? new Date(createdAt).toISOString() : null;
  const status = contact==='no'||privacy==='no'?'declined':contact==='missing'&&privacy==='missing'?'not_collected':contact==='yes'&&privacy==='yes'&&timestamp?'granted':'incomplete';
  return {classification,consent:{status,granted:status==='granted',version:status==='not_collected'?null:FUNDING_NOTICE_VERSION,recorded_at:status==='not_collected'?null:timestamp,contact,privacy}};
}
