# Staging-only freeze/cancellation settlement simulator

This is preparation, **not production automation or a verified Rivhit adapter**.
The Pages build alone publishes `billing-sandbox.html`, a separate mobile-friendly
fixture screen. It never loads club state, credentials, cards, actual receipts,
real freeze requests, the real manager chat, or an SMS client. All messages are
explicitly simulation-only and addressed to a fictional manager. The normal
application and server entrypoints do not import this simulator. No env switch
can make it write to Rivhit: there is no network adapter.

## Model and scenarios

- Individual 450 ILS and combined-family 1,152 ILS (450 + 280 + 422) fixtures.
- A verified paid December allocation yields exactly one credit against January;
  a verified NOT_COLLECTED December allocation reduces December, not January too.
- A zero remainder means MOCK_SKIP_INSTALLMENT, not a zero sale or cancelling the
  shared series. All-cancelled allocations mean MOCK_CANCEL_SERIES.
- Cancellation is applied at its supplied post-notice first-of-month effective
  date. Mid-period dates require review; this does not change production policy.
- February restoration is recalculated from still-active member allocations,
  never a blind return to a stale family base. Overlapping freezes add each share
  once. Other family members' amounts and separate instructions remain unchanged.
- J5, instruction activation, missing evidence, stale/refunded evidence, unclear
  member allocation, conflicting cancellation/credit, missed credit window and
  ended terms require review, not an invented credit or charge.
- Commands are journaled before mock dispatch, with deterministic per-series/month
  IDs. Read-back must exactly match the plan before confirmation. A lost response
  can be reconciled from the saved fixture journal without another write. Rejected
  or unprovable writes are not automatically replayed. Messages are deduplicated.
- The explicit “complete simulated cycle” button is a test clock, not a live
  scheduler. It records one fictional monthly outcome and advances the month.
  Session storage is isolated under `baly-fictional-billing-sandbox-v1`.

Run: `node --test server/membership-billing-sandbox.test.js`.

After the approved feature → staging merge and successful Pages deployment, open
`https://menibl.github.io/rubigym/billing-sandbox.html`.
Choose a new individual/family fixture, request the December freeze, run the mock
adjustment, complete the mock January cycle and run again for February restoration.
To check overlap, cancel member B before running member A's freeze adjustment:
January is 422 ILS and February 872 ILS, not the original 1,152 ILS. To check lost
responses, select the loss simulation, reload, then run reconciliation: the mock
write count remains one. No approval or deployment to MAIN is part of this test.

## Still blocked before real rollout

Official references reviewed on 2026-12-02:
- https://icredit.rivhit.co.il/API/PaymentPageRequest.svc/help/operations/RecurringSaleUpdateItems
- https://rivhit-api.readme.io/reference/post_api-paymentpagerequest-svc-recurringsaleupdate

The documented item update changes an instruction's ongoing items/amount; it does
not provide an atomic one-installment override/automatic restore. Relative offset
and reactivation must not be assumed to skip a month without catch-up/retries.
MOCK_* commands intentionally do not map to guessed API fields.

Before real use, obtain the sandbox-tested provider contract for one-period
overrides, zero-amount skip, restoration, retry/catch-up behavior and authorized
term/count preservation. Then implement a private durable SQL amendment/command
journal with shared-series locks, process/restart handling, authenticated evidence
of actual covered months, member allocations and credit consumption, and binding
to the original authorized contract. The existing receipt verifier must understand
versioned reduced amounts without weakening its checks. Provider read-back is not
proof of a paid installment. Do not replay a relative offset after timeout.

This preparation neither extends an existing mandate/coverage nor promises a
deferred thirteenth installment, issues a refund, collects debt, replaces a token,
changes billing dates, cancels real instructions, or reconciles real members.
Unresolved credit at end of term needs an explicit settlement decision. An older
application image still sees exactly the original production state/data.

Promotion to MAIN and live activation are not authorized by this staging task.
