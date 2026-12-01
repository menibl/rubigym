# Recurring attempt reporting and card replacement

## Reporting implemented here
The recurring inspector already accepts a verified SaleDetails failure as PAYMENT_FAILED, notifies members/staff and suspends the affected plan. However, mixed failed/success history was previously rejected before any issue was visible in the app.

This change records a separately labelled rejected ATTEMPT from authenticated RecurringSaleHistory only after existing merchant/phone/order/amount/schedule binding. It stores only numeric provider code, attempt timestamp and series amount, with idempotent manager/payer/member notices. It never guesses that the card is specifically blocked, a provider charge counter, paid receipt or settlement. Existing verification remains strict; access is not revoked solely on history records without charge-counter proof. UI distinguishes the total shared instruction amount from each member's allocated amount.

Background inspection is bounded to twenty checkouts/45 seconds per run as before, but existing instructions are eligible once per 15-minute slot rather than once each day. The existing timer wakes every minute; persisted claims prevent duplicate work across restarts/processes. This is not a guarantee of detection within fifteen minutes during provider outages or backlog. No page, charge, retry or new mandate is created by this job.

## Verified provider contract for card replacement (not yet wired/enabled)
Reviewed official documents 2026-12-01:
- https://rivhit-api.readme.io/docs/create-credit-card-token
- https://icredit.rivhit.co.il/API/PaymentPageRequest.svc/help/operations/RecurringSaleUpdateToken
- https://rivhit-api.readme.io/reference/post_api-paymentpagerequest-svc-geturl

GetUrl SaleType=3 creates a hosted token-only page, without a charge. Its item UnitPrice must be 1 ILS for the page request but Verify must use amount 0. This is NOT a 1 ILS test charge. Explicitly disable CreateRecurringSale. This requires merchant tokenization service/configuration to be verified in sandbox.

RecurringSaleUpdateToken accepts the EXISTING RecurringSaleId and newly verified Token. Never use CreateSale or SaleChargeToken to update the card, and do not create another recurring instruction. No PAN/CVV/card token may be read or typed into our app, returned by our API, saved in club JSON/account profiles, exposed to logs or included in analytics. A new opaque token is handled only server-to-server.

Required before enabling a card-update button:
1. Actual family payer authorization, corroborated same-series ownership including audited payer transfers. Update only the selected series and disclose all family members sharing it.
2. Separate encrypted durable card-update workflow with server-created nonce, private hosted-page capability and expiry. Never allow a browser-supplied arbitrary token, series or callback to choose the target.
3. Authenticate completion through server-to-server SaleDetails/Verify at amount zero, verify token-only mode and bound nonce before calling UpdateToken.
4. Series lock, compare-before-write, durable dispatched marker and read-back proving the new Token AND unchanged amount, count, schedule, payer and member allocations. Resolve a lost update response by reading; never blindly replay unknown financial writes.
5. Integrate authorized card-change proofs with existing invoice-payer transfer/name-sync proof chains (which currently include the original token); otherwise a legitimate update would invalidate their ownership/safety checks.
6. Keep debt/failed-payment status until a genuine payment is verified. Updating a card does not pay a past failed charge; no automatic retry is authorized by this feature request.

No card-update UI or live provider writes are enabled in this change. That part remains outstanding; the reporting PR must not be described as implementing hosted card replacement.
