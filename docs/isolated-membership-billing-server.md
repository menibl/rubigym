# Isolated server settlement preparation — staging only

This extends the Pages simulator with a real PostgreSQL-backed server test layer.
It is **not** a live Rivhit adapter, production activation, public backend or a
replacement for the current membership/payment/authentication routes. Neither
`server/index.js`, `server/node-entry.js` nor the production database factory
imports it. GitHub Pages remains the static UI demo; this server is tested on
loopback with a fresh disposable DB, not on the GCP production instance.

## Hard boundaries

- Store construction requires host `127.0.0.1`, role `gymflow_test`, port >1024 and
  a database matching `gymflow_billing_e2e_<digits>`. Passwords, connection strings,
  production hosts, normal database names and extra configuration are rejected.
- A private WeakSet capability prevents injecting an unvalidated store/service.
- The only provider implementation is SQL-backed fake state in this isolated DB.
  There is no provider URL, secret, payment-page creation, token update, charge,
  refund or SMS transport. No environment file is loaded.
- The HTTP server accepts loopback peers/hosts only, rejects foreign Origin and
  non-JSON writes, bounds request size and uses explicit **fixture login** sessions.
  These are fictional identities, not real authentication. Role spoofing and
  cross-series dependent access are rejected. The payer and manager see family
  totals; dependents see only their own profile and addressed messages.
- Seed API accepts fixture kind/paid flag only, never real profiles, allocations,
  receipt bodies or server-owned roles. Test clock is fixed: notice on 1 Dec 2026,
  cancellation effective 1 Jan 2027. This does not change production notice policy.

## Durable state machine

1. A per-series PostgreSQL advisory lock serializes requests and worker actions
   across separate pools/processes. Unrelated series are independent.
2. Validate paid-month evidence from persisted mock provider receipts and exact
   member allocations. Setup/J5, refund, absence or mismatch cannot grant credit.
3. Save the intended amendment, original provider snapshot, domain snapshot and
   projected state as `PREPARED`, using a unique series/period command key.
4. Commit `DISPATCHED` **before** changing the fake provider. Its compare-and-set
   checks all prior financial/date/counter fields. There is no blind retry.
5. A restart after dispatch only reads back. Exact desired state and unchanged
   source domain permit confirmation. A still-old, ambiguous or changed state
   stays in review rather than replaying a relative offset.
6. Commit `CONFIRMED`, updated app fixture and message outbox in one transaction.
   Unique recipient/message keys and transactional delivery to a separate local
   messages table prevent duplicates after a stop between confirmation/delivery.

The explicit mock-bank cycle action creates the fictional provider receipt. The
background fixture scheduler never charges a card, creates an instruction or
retries collection. App receipt acceptance is bound to the confirmed amendment,
period, amount, each member allocation, status, refund flag and charge counter.
A reduced receipt is valid only for its approved reduced period. A crash after
bank completion resumes that receipt without another collection.

## Covered behavior

- Paid December family freeze: January 702 ILS, February 1,152 ILS; other shares
  remain 280 and 422. With another cancelled member, January 422 / February 872.
- Individual full credit moves the existing next date forward a month while
  keeping the nonzero instruction amount. The skipped period is not a zero sale.
- Partial family cancellation reduces only that member's share. Only a fully
  cancelled series becomes inactive. Configured count/end cannot silently expand.
- Member/payer/manager notices remain pending until provider read-back confirms
  the update. Cancellation confirmation is deduplicated and member-scoped too.
- Unknown period, changed source/provider, refunded evidence and tampered reduced
  receipts remain in review. A new request cannot rewrite an already prepared
  installment. Replanning/undo after dispatch requires a separate, audited path;
  this preparation intentionally does not guess a compensating financial write.

## Verification

With a dedicated local PostgreSQL 17 test instance on loopback:

`node scripts/test-membership-billing-server.mjs 55439 --isolated-postgres`

The script creates a unique DB, drives requests over HTTP, uses multiple pools,
starts new Node processes stopped at four journal phases, recreates HTTP/service
instances, tests bank-completion recovery and validates recipient privacy. All
HTTP calls are restricted to its own loopback servers. Connections are closed
before dropping only the freshly created test DB (no forced termination).
CI runs the same isolated integration test. Unit safety guards are included in
`node --test server/*.test.js`. Existing browser/demo tests remain applicable.

## Before any real rollout

The real application still needs an independently approved integration with its
authenticated accounts, production state, private durable store and a constrained
Rivhit transport. Provider-specific DTO serialization, read-back evidence,
nightly collection races, skip/catch-up and authorized term/count semantics must
be validated in the provider sandbox. Fixture login, fixed test clock, mock
receipt trust markers and mock provider tables MUST NOT be promoted as live
proof, credentials or scheduling behavior. No proof is inferred from an active
instruction. Late settlement/end-of-term or partial-period cancellation stays in
review until policy/evidence determines the correct allocation.

Normal checkout, existing bookings, real entitlements, card updates and recurring
contracts are unchanged. All new tables live only in the isolated test database;
rollback of the current production image requires no schema/data conversion.
No MAIN merge, production deployment, live instruction edit, charge or SMS is
authorized or performed by this preparation.
