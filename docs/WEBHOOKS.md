# Webhook Integration Flow

## Canonical raw Tally receiver

Use:

```text
POST /api/webhooks/tally
```

This is the canonical receiver for raw Tally `FORM_RESPONSE` events. Tally sends the raw JSON body directly to the Next.js/Vercel application; n8n is not required for field normalization or canonical persistence.

The receiver:

1. requires `application/json`
2. verifies the Tally HMAC signature against `TALLY_SIGNING_SECRET` (with `TALLY_WEBHOOK_SECRET` retained as a migration fallback)
3. allowlists the canonical form IDs
4. maps live Tally question UUIDs/labels into stable semantic fields
5. dispatches to the existing canonical Funding Agent services or Funding Leads persistence
6. returns an error rather than silently accepting unsupported forms or failed persistence

### Canonical form dispatch

| Tally form | Purpose | Destination |
| --- | --- | --- |
| `rjM6do` | Funding Agent Join | shared Funding Agent Join service → Partners CRM |
| `9qjWEE` | Funding Agent Profile | shared profile-enrichment service → existing Partners CRM record |
| `dWvEqN` | Step 1 funding intake | Funding Leads upsert |
| `w4R2Ad` | Step 2/full funding application | Funding Leads upsert |

The Funding Agent Join/Profile paths reuse the same business logic as the trusted normalized endpoints. There is only one lifecycle implementation.

## Trusted compatibility endpoints

These routes remain available for already-normalized trusted callers:

- `POST /api/intake/tally/application`
- `POST /api/intake/tally/profile`

They continue to use `TALLY_WEBHOOK_SECRET` through the existing trusted-adapter authentication contract. They are **not** the raw Tally webhook URL.

## Funding Agent lifecycle boundary

### Join

A new Join submission creates/reconciles identity as:

```text
approvalStatus = needs_review
profileStatus = draft
```

The public Join form cannot self-approve or self-publish. Existing operator-controlled approved/published states are preserved when the same canonical identity re-submits.

### Profile

Profile enrichment is update-only. It must match an existing canonical partner and cannot independently change approval/publication state.

Public eligibility remains:

```text
approvalStatus = approved
AND
profileStatus = published
```

## Funding Leads persistence

`dWvEqN` and `w4R2Ad` persist to the existing Notion **Funding Leads** database configured by:

```text
NOTION_API_KEY
NOTION_FUNDING_LEADS_DB_ID
```

`External Lead ID` is the idempotent external key.

- Every funding submission is identified by `tally:<formId>:<submissionId>`; a public `session_id` must never merge distinct requests.
- When two steps share a session and email, the other step is a **candidate for manual review**, never an automatic merge.
- Historical `tally-session:` receipts are only reused when the **form and submission ID match exactly**; ambiguous histories require review.
- Applicant-selected funding ranges remain ranges, with their original bounds in the versioned audit and an existing Notion reporting bucket.
- Replayed webhook events do not create duplicate records. Identity conflicts return `409`.

The full `w4R2Ad` Tally form currently collects DOB and residential-address data. Those fields are intentionally **not mapped into the Funding Leads projection** by this receiver. The Notion lead record only receives operational fields needed for funding review, attribution, and workflow state.

## Safe audit data

Funding Leads `API Payload` stores only a small audit envelope such as:

```json
{
  "source": "tally",
  "form_id": "dWvEqN",
  "submission_id": "sub_...",
  "webhook_event_id": "evt_...",
  "stage": "funding_intake",
  "external_lead_id": "tally:dWvEqN:sub_..."
}
```

Do not persist the complete raw Tally webhook payload into Notion.

## n8n role

n8n remains useful **after canonical persistence** for automation such as:

- notifications
- follow-up sequences
- document requests
- external CRM/lender handoffs
- enrichment
- retry/orchestration workflows

It is not part of the required normalization path.

## Failure responses

- `415` — non-JSON request
- `401` — invalid/missing Tally signature
- `400` — malformed JSON, unsupported form, or incomplete canonical data
- `404` — Funding Agent profile submitted without a matching canonical partner
- `409` — canonical identity conflict
- `503` — required persistence configuration/downstream storage unavailable
- `500` — unexpected processing failure

Detailed adapter/storage errors are logged server-side; public webhook responses do not expose secrets, database IDs, or internal configuration values.

## Phase 2 — Verified partner attribution and CRM handoff

The canonical Tally receiver continues to own funding-request persistence. **Partner Command Center (PCC) remains the identity, link, and destination registry authority.**

- A browser/Tally `partner_id`, `referral_partner`, or `referral_code` is an **unverified hint**. A canonical Notion `Partner ID` is populated only after PCC validates a live approved studio link and its active owning partner.
- An approved studio-link slug uses `p-<32 hex characters>`. Until the widget's referral propagation is implemented, the existing Tally `referral_code` hidden field is used **only when it contains that exact slug**. Other referral codes remain review hints.
- The portal calls PCC's **read-only** `POST /api/funding/attribution` verification endpoint through server-side `PCC_ATTRIBUTION_VERIFY_URL` and `PCC_ATTRIBUTION_READ_TOKEN`. The PCC endpoint uses the same shared read token and its existing Supabase service-role configuration. Configure these **only after** the PCC verification route has been reviewed and deployed; do not expose either secret to Tally/browser code.
- PCC checks partner/link ownership and the latest registry's public, active, verified destination policy. It does not invoke the redirect RPC, increment link click counters, verify an actual visitor click, or grant contact consent.
- A missing token, unavailable PCC endpoint, or mismatched partner leaves the partner **unverified**; the existing funding intake still persists to Notion under manual review.
- No new CRM pipeline is introduced. `lib/funding-crm-handoff.ts` prepares the field contract for PCC's existing HubSpot applicant contact/deal adapter **but does not execute CRM writes**. The current Tally form has no verified affirmative contact/privacy consent or funding classification; the contract therefore blocks handoff. The existing PCC HubSpot deal matching can fall back to email, so any eventual caller must bind an explicit reviewed deal ID (or implement request-key-safe deal matching) rather than risk merging independent requests.
- DOB, residential addresses, and raw signed Tally webhook bodies are never exported into PCC or HubSpot.

**Rollout prerequisites:** Deploy and independently validate the PCC read-only endpoint; configure matching server-only tokens; verify that the current funding destination is approved in PCC's registry; implement permitted slug forwarding in the widget (Phase 3); record affirmative versioned consent and operator-reviewed funding classification before activating a CRM dispatch. No live CRM test writes are authorized by this documentation.

## Phase 4 — funding consent evidence (v1)

The two funding form drafts add visible single-choice classification, contact permission and privacy acknowledgment. `lib/funding-consent.ts` pins the actual question and option UUIDs to `funding-2026-12-15-v1`; future wording changes require a new version and identifiers. Only signed Tally receipts with matching visible question IDs and recognized options are evidence. Both affirmative answers and the original submission timestamp are required for `granted`; missing, declined, malformed or conflicting answers do not grant consent. Hidden fields and referral parameters cannot supply consent. The applicant classification is not operator approval. Existing Notion Consent Received, Consent Timestamp and Lead Type are reused; the audit preserves separate responses and version. No CRM dispatch is activated. Publish form drafts only after backend deployment and review of the privacy notice; no live test submission is required for this code batch.

## Phase 5 — strict handoff preparation

The pure portal planner requires matching recorded receipt consent (both answers, notice version, timestamp), applicant classification confirmed by an operator, and an explicit numeric existing deal ID. PCC PR #131 adds strict existing-deal lookup with exact request and applicant email matching, no email fallback, no automatic deal creation, and no mutation of reviewed deal stages or descriptions. A unique CRM request-key property and atomic create/upsert mechanism are still required for new deals. No executable CRM dispatch route is enabled by this change.
