# Automatic access freeze and separate billing settlement

## Implemented
- Authenticated `POST /api/membership/freeze` immediately freezes one eligible member for one calendar month, using the club timezone. The displayed last frozen day is inclusive; the journal's end date is exclusive.
- One use per rolling twelve months, self/linked family payer/manager authorization, CAS retries and durable request ID idempotency. Other family members, receipts, amounts, tokens and contracts are untouched.
- A server-owned per-user journal records the member's original discounted recurring allocations and requested one-month coverage extension. Generic state synchronization cannot forge or erase journal/access fields. New registrations cannot inject them.
- Existing pending requests are not silently mass-activated. The member can activate through the new flow, or the manager can activate an individual legacy request starting today.
- Manager `POST /api/membership/freeze/billing-preview` reads only `RecurringSaleDetails`. Active instruction evidence is explicitly NOT proof of a successful charge. A debit, a credit, a refund, a provider extension and a future discount are never reported as applied.
- No financial mutation scheduler or new charge is enabled. Membership/commitment expiry is not extended before the billing/coverage arrangement is verified; the extension is recorded as requested only.

## Provider verification and remaining prerequisite
Official contracts reviewed 2026-12-01:
- https://rivhit-api.readme.io/reference/post_api-paymentpagerequest-svc-recurringsaleupdate
- https://icredit.rivhit.co.il/API/PaymentPageRequest.svc/help/operations/RecurringSaleUpdateItems
- https://icredit.rivhit.co.il/API/PaymentPageRequest.svc/help/operations/RecurringSaleUpdate

`RecurringSaleUpdateItems` changes instruction items/amount, not a documented single future installment override. `RecurringSaleUpdate` exposes EndDate, activation/automatic charging and a relative RecurringOffset. It does not document a charge-count update or atomic one-installment credit with automatic restoration. Do not blindly replay offsets after a timeout.

Before enabling automatic collection adjustment, obtain a supported sandbox-tested contract from iCredit for a per-installment override and restoring the original amount, preserving the authorized count. For partial-family freezing the original series must continue to collect everyone else's shares and dates; after its original last installment only the frozen member's deferred share may remain. Merely increasing EndDate does not prove another installment can be collected, and this code never increases a count or creates another mandate.

The existing verifier accepts the original signed constant series amount. A successful provider amount change alone is insufficient: add a versioned, member-scoped amendment journal to receipt verification before enabling writes, or valid reduced receipts would be rejected. Require exact before/after read-back, command locks and lost-response reconciliation, not create/charge retries.

## Settlement choices (not executed by this implementation)
1. If the freeze period's payment is verified as paid: one recorded credit allocated to that member, redeem once against the next eligible debit. Do not infer the covered month just from a receipt's issue date.
2. If it was not collected: defer the member's payment, no refund/credit for money never collected.
3. If uncertain: wait for verified receipts, without generating another payment or treating active instruction setup as paid.
4. Prepaid/no future debit: agree an equivalent coverage extension or a manager-authorized refund instead; never grant both for the same period.

Example only after verifying a full-month paid allocation: 1152 family total minus 450 member share = 702 on the one adjusted installment, then restore 1152. No other member is frozen or has an altered last debit/expiry. The frozen member's deferred installment/extension must be separately supported; do not waive a payment and claim the original 12 were preserved.

All actual provider amount/schedule changes require a separately approved rollout after the prerequisites above, not a manual edit of JSON, a new order, or cancellation of the combined family instruction.
