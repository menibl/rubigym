# Automatic access freeze and separate billing settlement

## Implemented
- Authenticated `POST /api/membership/freeze` selects a YYYY-MM calendar month (current month or up to twelve months ahead, within the active term). Even mid-month the entitlement to adjustment is for the FULL month, without proration. Stored bounds are the first day and exclusive first day of next month. Existing attendance/bookings are not deleted. Date-scoped booking/arrival/access guards support future scheduling without blocking earlier dates.
- One use per rolling twelve months, self/linked family payer/manager authorization, CAS retries and durable request ID idempotency. Other family members, receipts, amounts, tokens and contracts are untouched.
- A server-owned per-user journal records the member's original discounted recurring allocations and requested one-month coverage extension. Generic state synchronization cannot forge or erase journal/access fields. New registrations cannot inject them.
- Existing pending requests are not silently mass-activated. The member chooses the month through a dialog, or the manager chooses the month when activating an individual legacy request.
- Both freeze and authenticated `POST /api/membership/cancel` create a deterministic, manager-only billing chat notice, with member allocation after discount, existing instruction amount, proposed remaining amount and effective/restoration dates. Active instructions are not proof that a month was paid. Shared allocation totals must balance before suggesting a number; overlapping frozen/cancelled shares count once. Notices are snapshots and require current provider/receipt checks before action.
- No background job is needed to start/end date-based blocking in the new runtime. Future freezes keep the legacy immediate boolean false; date-scoped guards use the journal. An older rollback image does not understand scheduled journals, so pending scheduled freezes require manual operational review during rollback. No provider money changes are automatic, and the JSON additions do not prevent the old image from running.
- Cancellation preserves the existing one-month notice policy and affects only the chosen member. It does not cancel the provider instruction, issue a refund, erase other services or change other family members. Its dates survive stale manager saves and delayed receipts.
- Manager `POST /api/membership/freeze/billing-preview` reads only `RecurringSaleDetails`. Active instruction evidence is explicitly NOT proof of a successful charge. A debit, a credit, a refund, a provider extension and a future discount are never reported as applied.
- No financial mutation scheduler or new charge is enabled. Membership/commitment expiry is not extended before the billing/coverage arrangement is verified; the extension is recorded as requested only.

## Manager cancellation of a freeze (2026-12-02)
- In Trainees, the freeze status panel offers **ביטול הקפאה — מנהל בלבד** for an active/scheduled freeze or a legacy freeze/request. A reason and explicit confirmation are required. Coaches, members and family payers cannot undo freezes. The authenticated same-club, same-origin POST `/api/membership/freeze/cancel` independently enforces manager role and canonical manager identity.
- The command binds to the exact current freeze id (or a recomputed legacy flags snapshot), requires a durable request id, and uses optimistic state CAS. Duplicate clicks/retries create one reversal and one detailed manager notice; stale targets cannot cancel a different/new freeze. Generic stale saves/new registrations cannot forge or erase the journal or reapply a cleared legacy request.
- Original history is retained with actor/time/reason and original bounds in a server-owned reversal record. The freeze's effective exclusive end is shortened to the cancellation's club date. For a scheduled freeze cancelled before it starts, this produces an empty interval; even the previous app image's date guards then cannot re-block the original month. Past attendance/bookings are never erased. Earlier frozen dates remain historical.
- Only the selected member's freeze blocking ends. Membership/medical/debt/cancellation eligibility checks still apply. Receipts, mandate amounts/tokens, membership expiry, other family members and the annual freeze-used date are not changed. Annual usage is deliberately NOT automatically refunded by undo.
- The cancelled original billing estimate/extension request is no longer shown as actionable. A deduplicated manager chat notice warns that any already-applied discount, deferral or provider amount change must be checked manually. No automatic restoration of an old family total, credit, refund, charge or provider update occurs. Cancelled freezes are excluded from new overlapping billing estimates and their old billing preview is rejected before any provider call.
- Additive JSON fields only; no DB migration or automatic data conversion. Unchanged previous fields/shortened interval keep rollback readable. Legacy pending requests still need explicit manager action; no live freeze is cancelled by deployment.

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
