# Recurring attempt reporting and card replacement

## Reporting implemented here
The recurring inspector already accepts a verified SaleDetails failure as PAYMENT_FAILED, notifies members/staff and suspends the affected plan. However, mixed failed/success history was previously rejected before any issue was visible in the app.

This change records a separately labelled rejected ATTEMPT from authenticated RecurringSaleHistory only after existing merchant/phone/order/amount/schedule binding. It stores only numeric provider code, attempt timestamp and series amount, with idempotent manager/payer/member notices. It never guesses that the card is specifically blocked, a provider charge counter, paid receipt or settlement. Existing verification remains strict; access is not revoked solely on history records without charge-counter proof. UI distinguishes the total shared instruction amount from each member's allocated amount.

Background inspection is bounded to twenty checkouts/45 seconds per run as before, but existing instructions are eligible once per 15-minute slot rather than once each day. The existing timer wakes every minute; persisted claims prevent duplicate work across restarts/processes. This is not a guarantee of detection within fifteen minutes during provider outages or backlog. No page, charge, retry or new mandate is created by this job.

## Hosted card replacement implemented, disabled until merchant acceptance
Reviewed official documents 2026-12-01:
- https://rivhit-api.readme.io/docs/create-credit-card-token
- https://icredit.rivhit.co.il/API/PaymentPageRequest.svc/help/operations/RecurringSaleUpdateToken
- https://rivhit-api.readme.io/reference/post_api-paymentpagerequest-svc-geturl

GetUrl SaleType=3 creates a hosted token-only page, without a charge. Its item UnitPrice must be 1 ILS for the page request but Verify must use amount 0. This is NOT a 1 ILS test charge. Explicitly disable CreateRecurringSale. This requires merchant tokenization service/configuration to be verified in sandbox.

RecurringSaleUpdateToken accepts the EXISTING RecurringSaleId and newly verified Token. Never use CreateSale or SaleChargeToken to update the card, and do not create another recurring instruction. No PAN/CVV/card token may be read or typed into our app, returned by our API, saved in club JSON/account profiles, exposed to logs or included in analytics. A new opaque token is handled only server-to-server.

Implemented in `server/recurring-card-update.js`, `recurring-card-proof.js`, the authenticated `/api/payments/rivhit/card-update/{options,start,complete}` routes and `RecurringCardUpdate.tsx`:
1. Only the current invoice payer can update a series (including audited family-payer transfers). The preview discloses every beneficiary/plan sharing it. Other series are not affected.
2. Separate AES-GCM authenticated encrypted SQL journal in the existing continuation table, namespaced by series AND current payer. No schema change and no token in club JSON/accounts. Browser sends only series/workflow ids and explicit consent, never a token. Callback query is not trusted as proof.
3. Token-only GetUrl journal binds random nonce and payer. SaleDetails must match the stored page, nonce, zero amount, no recurring id, valid token and SaleId; Verify must return VERIFIED at amount zero. SaleDetails does not document a SaleType field; the immutable server request journal proves SaleType=3 instead of inventing a response field.
4. Shared provider-series advisory lock (also used by payer transfers/name sync), ownership/allocation fingerprint, financial-settings/counters proof, durable dispatch markers and provider read-back. An ambiguous write is READ-BACK ONLY; a lost page response or expired unconfirmed flow is held for review, not automatically recreated.
5. Confirmed token-change proofs extend the original immutable invoice-payer proof. Unrelated amount/calendar/ownership changes still fail closed. A name-sync worker cannot treat a card change as authorization for financial changes.
6. NO payment receipt, access, debt or club-state mutation by the card workflow. Existing failed charges remain unresolved until genuine payment verification. No CreateSale, SaleChargeToken, ChargePendingSale, new recurring setup or arrears retry call exists in this workflow. The adapter allowlists exact operations/fields.

### Live activation prerequisites (NOT performed in this PR)
The route defaults to disabled and the member button is hidden. The original assured-no-retry activation path requires all these server settings:
- `RIVHIT_ENABLE_CARD_UPDATE=true`
- `RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN`: a merchant-authorized hosted tokenization page capability (configure securely; never share/log it).
- Existing `PAYMENT_SIGNING_SECRET`, `PUBLIC_APP_URL` and encrypted SQL storage/series locks.
- `RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED=true`: set ONLY after Rivhit confirms that UpdateToken on this merchant's existing failed series will not itself initiate an immediate arrears retry. The official endpoint describes replacement, but does not explicitly guarantee this merchant-specific behavior.

### Explicitly consented limited pilot (follow-up, Dec 1)
The operator has requested a manual pilot to observe whether Rivhit retries an existing failed debit. Do NOT set NO_RETRY_CONFIRMED merely to bypass that unknown. Instead, with ENABLE_CARD_UPDATE=true and the tokenization capability configured, set `RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS` to the exact approved authenticated payer id(s), comma-separated. Keep NO_RETRY_CONFIRMED unset/false until there is actual evidence/confirmation. Empty list, wildcard and an unlisted member do not enable the pilot. IDs are not names/usernames and are not accepted from browser input.

Only an allowlisted actual invoice payer sees the control. The UI discloses all beneficiaries and expressly warns that the provider may attempt prior failed debits and that this can cause a REAL charge to the new card. A separate unchecked checkbox blocks continuing until `acceptProviderRetryRisk === true`; the server enforces this independently and journals version/payer/timestamp in encrypted SQL. Existing unfinished flows without this consent cannot complete in pilot mode; they must be explicitly resumed/consented first. Revoking pilot eligibility blocks all further card operations. No manager or agent enters a card or runs the pilot on behalf of a member.

The app still sends only the token-only page request and the same-series UpdateToken, never a separate collection/retry/charge command. That does NOT guarantee the provider itself will not collect. Card-update success is NOT reported as a paid or unpaid debt; separate receipt verification remains authoritative. A changed charge counter during read-back causes review without replaying the update. Do not repeat the update to investigate an ambiguous result; inspect the provider series/history instead.

No live pilot has been enabled by this code change. Selecting the pilot account, deploying via the approved branch flow and securely configuring the merchant settings are separate activation steps. No real card updates or charges were performed during development/tests.

### General activation requested by the operator (not a separate pilot UI)
The operator subsequently requested access for ALL authenticated invoice payers, with a manual test by Meni. `RIVHIT_CARD_UPDATE_ALLOW_ALL_WITH_RETRY_CONSENT=true` permits general activation without pretending that provider retry behavior has been confirmed. The same explicit unchecked risk consent, server-side consent journal, ownership checks and zero separate charge API calls remain mandatory.

The approved operations wrapper adds exactly two argument-free commands:
- `sudo /usr/local/sbin/gymflow-ops enable-card-updates`
- `sudo /usr/local/sbin/gymflow-ops disable-card-updates`

These atomically write ONLY a fixed three-field non-secret JSON switch in `/var/lib/gymflow-controls/card-update.json`, with root ownership and a 0755 directory / 0644 file, rejecting symlink targets. They NEVER read or edit the production env/credentials, invoke a provider, replace a card, update a mandate or automatically restart the service. The application sees this directory through a read-only bind mount and cannot change the control. An absent control preserves prior environment behavior; disabled/malformed/unreadable control fails closed.

After deploying the approved MAIN commit, activation requires the enable command followed by a SEPARATELY approved `sudo /usr/local/sbin/gymflow-ops restart-app`. The app loads the non-secret control at startup. It uses a dedicated tokenization page capability when securely configured, otherwise the existing recurring merchant page capability already held by the application. Every new hosted request explicitly sets SaleType=3 and CreateRecurringSale=false; actual tokenization permission/zero-amount completion must still be verified by the provider. No secret values are copied into this switch, source, public state or logs. Unknown merchant permission remains a visible provider error, never permission to charge/create a second series.

Operator disable plus a separately approved restart hides/blocks further card operations without cancelling or altering any existing instruction. Rollback to an older app ignores the new control (the normal environment activation gates still apply). Card replacement is NOT amount adjustment, one-month freeze credit, cancellation or collection settlement; those billing changes remain separate/manual.

Before enabling, validate tokenization permissions, zero-charge SaleDetails/Verify shape, same-series read-back and no immediate retry in a provider sandbox. This PR uses fake providers ONLY and cannot certify merchant permissions or real gateway behavior. No real cards have been replaced, no debt collected and no SMS sent. Settings are server-side and Docker already loads its configured env file; no credentials or deployment changes are committed.

Normal member return/back resumes the original page. Unknown/expired page outcomes require operator review rather than an unsafe fresh token page. No recurring instruction is cancelled or recreated. The update does not replace the existing payment-reconciliation mechanism.

### Observed live users, 2026-12-01 (read/sync only)
- Inbal Schneider: last recorded actual payment 500 ILS on Nov 2; paid coverage through Dec 1 exclusive; instruction itself continues through Nov 2027.
- Nehorai Shilo: recurring Open Gym still PENDING_FIRST_CHARGE; last previous one-off payment 280 ILS on Oct 5. No verified December payment shown.
- Existing no-charge sync for both returned that setup was already approved. This is NOT evidence of a December charge, nor proof of a blocked card. No card/debt/checkout release was performed.

Tests cover personal/shared series, consent/current payer/CSRF/club/session checks, zero-charge payload, duplicate clicks, durable resume, lost page/update response, rejected update/no replay even after expiry, binding/nonce/amount/Verify failures, unchanged member allocation/paidUntil/debt, encrypted storage, and payer-transfer/name-sync proof compatibility. Live activation remains separate from merging the code.
