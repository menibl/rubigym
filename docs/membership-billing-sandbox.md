# Staging-only freeze/cancellation settlement simulator

This is preparation, **not production automation or a verified Rivhit adapter**.
The Pages build alone publishes `billing-sandbox.html`, a separate mobile-friendly
fixture screen. It never loads club state, credentials, cards, actual receipts,
real freeze requests, the real manager/member chat, or an SMS client. All messages
are explicitly simulation-only and addressed to fictional recipients. The normal
application and server entrypoints do not import this simulator. No env switch
can make it write to Rivhit: there is no network adapter.

## Model and scenarios

- Individual 450 ILS and combined-family 1,152 ILS (450 + 280 + 422) fixtures.
- A verified paid December allocation yields exactly one credit against January;
  a verified NOT_COLLECTED December allocation reduces December, not January too.
- A zero remainder means MOCK_SKIP_INSTALLMENT, not a zero sale or cancelling the
  shared series. It keeps the nonzero instruction amount and moves the fictional
  provider next date by one month with the existing day. A positive partial-family
  remainder does not move any member's next date. All-cancelled allocations mean
  MOCK_CANCEL_SERIES.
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
  Session storage is isolated under `baly-fictional-billing-sandbox-v1`. Older
  fictional snapshots without an explicit provider date are reset, not guessed.

## Relative schedule clarification (operator, 2026-12-02)

The operator confirmed that the day and month offset are applied to the next debit
already stored at the provider, NOT today's date. From 2027-01-01, day 1 / offset +1
gives 2027-02-01; day 14 / offset -1 gives 2026-12-14. A separate fixture section
exercises RecurringDay, RecurringOffset and optional EndDate-shaped fields, while
keeping its payment count unchanged. EndDate is the instruction end, not a new
payment or authorization to extend everyone's coverage. No live serialization or
network adapter is supplied. The clarification is modeled, not proof of actual
provider skip/catch-up behavior or response semantics.

Each relative operation stores its original provider date, target and request ID
before dispatch. Repeating that ID never computes another offset from the moved
date. Unknown outcomes are read back, not replayed. A pending relative operation
blocks another change; changed inputs cannot reuse its ID. Explicit later actions
use a fresh ID and the newly stored provider next date. Mock read-back checks the
date, day, end, configured count and revision. Its command proof is fictional;
it must not be assumed to exist in a real Rivhit response.

The relative scheduling panel is independent of member billing allocations and
uses `baly-fictional-relative-schedule-v1`. For manual testing, reset to 1/1/2027,
choose day/offset, run, repeat, reload and run again. Only one shift is recorded.
Reset and test day 14 / -1 separately. End date changes are explicit opt-in.

## Member and manager freeze billing notices

The fictional member first receives a pending notice: requesting a freeze is not
confirmation that a debit will be skipped or reduced. Only after exact mock
read-back does the journal issue a deduplicated confirmed notice to the invoice
payer and manager, showing the skipped/reduced debit's actual stored day and the
planned next payment date/amount. A personal paid December example says Jan 1 is
skipped and Feb 1 is planned at 450 ILS. A combined family says Jan 1 is 702 ILS,
with Feb 1 planned at 1,152 ILS. If another member cancels, the forecast instead
uses the remaining allocations (e.g. 422 then 872), not a blind original total.

Future restoration is described as planned according to current active members,
not as an already-applied future provider change or a receipt for money collected.
If the future allocation is unknown or the term ends first, no normal resumption
date/amount is promised. Pending/rejected/ambiguous updates remain unconfirmed.
Lost-response reconciliation sends each recipient the confirmation once only.

The fixture page separates member notices and manager chat. Only the fictional
invoice payer and manager receive the family total; a dependent receives their
own share and dates, not anyone else's prices. Other siblings receive no notice.
Messages never go to real club users, production chat or SMS. Older fixture
snapshots without a known invoice payer reset rather than guessing recipients.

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
not provide an atomic one-installment override/automatic restore. The operator
clarified the relative date basis; skip/catch-up, count preservation and real
lost-response evidence still need provider-tested confirmation. MOCK_* commands
and their field names are explanatory, not executable Rivhit request payloads.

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

## Isolated server preparation

The private SQL/HTTP test layer and its restart, receipt-verification and message
delivery guarantees are documented in [isolated-membership-billing-server.md](isolated-membership-billing-server.md).
It uses fictional identities and a SQL-backed fake provider only; the public
Pages simulator and production application remain disconnected from that layer.
