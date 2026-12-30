# Funding application email receipt

The signed Portal Tally webhook saves a completed Funding for ANY Reason application (form w4R2Ad), then can send one transactional HTML email with a plain-text fallback. The verified contact and privacy answers and original timestamp must be present. No partner, quote, marketing, approval, lender, or account-access message is included. Other forms and manual review are unchanged.

## Approved copy

From: Moonshine Capital <funding@distilledfunding.com> (configured sender)

Subject: We received your funding request

> You recently submitted a funding request through Moonshine Capital. We've received it, and you didn't even have to fax us anything. I know. Revolutionary.
>
> [Office Space printer GIF](https://giphy.com/gifs/foxhomeent-l2SpMDbxk09bYpGPC)
>
> Our team will review your request and reach out if we need anything else.
>
> Thanks for giving us the opportunity to help.
>
> The Funding Desk

The public GIF URL contains no recipient identifiers. Display at 440px wide, constrained to the available width; plain-text recipients see the same confirmation and next steps without the image. The Funding Desk is the signature. The original submission cutoff and receipt deduplication are unchanged.

## Resend template ownership

Published R01: https://resend.com/templates/3b3d238b-9c90-47a7-96a1-bd27a9920bb7/editor

For eligible submissions at or after 2026-12-30T10:35:00Z the sender references this published template by ID. Resend owns the subject, body and generated plain-text alternative; the existing configured From mailbox remains authoritative. Edit and publish future copy changes in Resend. The old inline body is retained only for older pre-cutover receipts so in-flight retries use the identical API payload and idempotency key. No change to original receipt eligibility, 20-hour window, consent, or intake workflow. No fallback send on template rejection.

## Internal gate (no Tally submission or production write)

1. Leave Production mode unset/off. Use an authorized sending-only Resend key and verified sender address, and one Moonshine-controlled test mailbox.
2. Set FUNDING_RECEIPT_MODE=internal, FUNDING_RECEIPT_FROM, FUNDING_RECEIPT_INTERNAL_EMAIL and RESEND_API_KEY in a local test-only env file. Never commit the file, send an API key in chat, or use an applicant address.
3. On Node 24 run: node --env-file=<local-test-env-file> scripts/smoke-funding-receipt.mjs
4. Confirm that the provider returned the same email ID twice and the test mailbox received one receipt. The smoke script invokes the same sender but does not call the webhook or touch a live CRM. The CI integration tests separately exercise the signed webhook, persistence, retry and the adapter with mocked Notion and email endpoints.

## Production gate

After sign-off on the message and inbox smoke test, set FUNDING_RECEIPT_FROM and RESEND_API_KEY in the existing Portal project. Set FUNDING_RECEIPT_START_AT to the planned activation time (UTC ISO instant) and FUNDING_RECEIPT_MODE=live for Production only, then deploy normally. Do not backdate activation. Keep Tally's respondent receipt off to avoid duplicate messaging. Disable using FUNDING_RECEIPT_MODE=off and redeploy.

A stable key per form and submission deduplicates provider requests. Resend retains keys for 24 hours; the Portal allows only submissions under 20 hours old and never changes the key to bypass a collision. Missing configuration, permanent rejection, or payload conflict is logged by technical IDs for operator review; temporary provider errors return a retryable 503 after the lead is saved. If retries expire there is no automatic catch-up, and no historical submission should be replayed; review the specific case instead. A provider acknowledgment is not inbox delivery.

Provider contract: https://resend.com/docs/dashboard/emails/idempotency-keys
