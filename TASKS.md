# Development Tasks — Funding for ANY Reason

Baseline: December 15, 2026. This is the prioritized implementation checklist for the canonical funding intake integration; update checkboxes as acceptance criteria are met. See [README](./README.md) and [webhook contract](./docs/WEBHOOKS.md).

## Delivered — Phases 1–3

- [x] Canonical Tally intake with separate submission identities and legacy replay compatibility (PR #154).
- [x] PCC-verified link ownership and consent-gated CRM handoff contract (Portal PR #155; PCC PR #130).
- [x] Funding widget referral forwarding (Funding-Any-Reason PR #1) and Distilled Go redirect forwarding (PR #6).
- [x] Approve existing widget destination in PCC; configure shared server-side verification credentials.
- [x] Enable existing Tally webhook and verify authenticated partner attribution and Notion persistence with submission `2jQW06p`.
- [x] Correct Notion reporting schema and verified tracking ID mapping (PR #156).
- [x] Fix single-selection Tally dropdown normalization and deploy (PR #157).
- [x] Reconcile the existing test record without creating a duplicate application.

Validation boundary: Production is READY; the repaired dropdown and tracking projection passed automated tests. The original record was administratively reconciled, not replayed. No additional controlled production submission is requested; live replay protection has not been independently tested. Automatic HubSpot writes remain disabled.

## Phase 4 — Consent and funding classification (High)

- [x] Inspect existing funding forms, consent requirements and canonical schema; define explicit versioned contact/privacy consent and funding classification.
- [x] Publish existing Tally drafts after backend deployment (both returned PUBLISHED).
- [ ] Verify both published form layouts without submitting; runtime consent capture has not been independently tested.
- [x] Implement applicant-facing consent and classification inputs in existing intake surfaces; preserve manual review for missing evidence. Both forms published December 15, 2026.
- [x] Map affirmative consent, version, timestamp and applicant classification into the canonical record without inferring consent (PR #158; operator review still required).
- [x] Add regression tests for affirmative, absent, declined and malformed inputs (PR #158, CI passed).
- [x] Validate schema compatibility and document the rollout boundary before enabling CRM dispatch.

## Phase 5 — Request-safe HubSpot synchronization (High)

- [x] Inspect existing PCC applicant contact/deal adapter and HubSpot pipeline.
- [x] Merge strict existing-deal binding (PCC [#131](https://github.com/JFeimster/partner-command-center/pull/131)).
- [x] Replace custom HubSpot request-key dependency with durable application-owned reservations and native deal ID bindings (PCC [#132](https://github.com/JFeimster/partner-command-center/pull/132)); binding migration applied to platform-core.
- [x] Implement consent-bound planning (Portal #159), single reserved create and canonical Notion loader (PCC [#133](https://github.com/JFeimster/partner-command-center/pull/133)).
- [x] Implement evidence-bound operator approval and exact existing-deal reconciliation in PCC /operator/funding (PCC [#134](https://github.com/JFeimster/partner-command-center/pull/134)); approval migration applied.
- [x] Add mocked concurrency, replay, uncertain response, identity and approval evidence tests; merged PR CI passed.
- [x] Wire persisted approval loader to the disabled operator dispatch invocation (PCC #135; merged).
- [ ] Complete production operator interface validation; live runtime not independently verified.
- [ ] Obtain explicit authorization for live CRM writes before enabling dispatch; verify outcomes without additional test submissions unless separately authorized.

No new HubSpot properties, no automatic retry after uncertain CRM creation, no live dispatch, no new applicant records. Implementation foundation is merged; activation remains separate.

## Phase 6 — Widget UX (Medium)

- [x] Deploy compact responsive wrapper and guarded resize receiver (widget #2); actual Tally resize behavior unverified.
- [x] Preserve allowlisted referral/UTM forwarding and full-screen fallback (widget #2).
- [ ] Validate responsive layouts and form navigation without submitting an application.
- [x] Attribution and resize regression tests passed (widget #2).

## Phase 7 — Broker profiles and Affiliate Link Studio (Medium)

- [x] Confirm current PCC catalog destination is active, owner-approved, public and distribution enabled.
- [x] Add shared widget to existing portal registry and broker pages; use partner-specific links only with exact PCC ownership and destination verification. Portal #160 and PCC #136 merged; authenticated runtime validation pending.
- [x] Preserve partner ownership, approval gates and existing redirect contracts; no duplicate registries (merged PRs and CI).
- [ ] Validate eligible versus ineligible partner access and link generation.

## Phase 8 — Attribution reporting (Medium)

- [x] Define separate metrics for recorded resolver requests, verified link ownership, quote/full application requests and operational funded status (PCC #137).
- [x] Reuse existing PCC link identifiers, canonical Notion request IDs, and durable studio resolver counters (PCC #137).
- [x] Implement partner/campaign reporting with verified, unmatched and unverified categories (PCC #137 merged).
- [x] Automated aggregation and deduplication tests passed; operator-only organization-scoped report merged. Verified ownership is not click proof.
- [ ] Confirm authenticated production report rendering and access behavior; no additional controlled applications required.

## Working rules

- Keep Notion canonical for operational funding records and PCC authoritative for studio link ownership.
- Use focused implementation batches; do not create a competing CRM pipeline or duplicate webhook.
- Keep credentials server-side. No live CRM writes, lender submissions or additional controlled applications without explicit authorization.
- A checkbox is complete only when its acceptance criteria are evidenced; deployment readiness is not a substitute for runtime validation.
