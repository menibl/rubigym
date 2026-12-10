# Server-confirmed calendar bookings

Group and Open Gym trainee registrations/cancellations use
`POST /api/bookings/calendar`, not the general 700 ms club-state autosave.
Personal/duo reservations continue using their existing separate endpoint.

## Durable source of truth and independent refresh (December 2026)

PostgreSQL now processes calendar actions under the club row lock directly.
`calendar_booking_occurrences` stores the authoritative participation snapshot;
`calendar_booking_events` is a separate append-only operation history. Both are
committed together with the club state and card balance. A failed audit insert
rolls the entire action back. Denied requests are recorded without changing access.

Every `putClubState` path is guarded at the storage boundary, including background
writers that bypass `/api/state`. Reads rehydrate independent occurrence records
even after a legacy writer loses the JSON collection. Existing snapshot evidence
is imported additively on writes; original timestamps are never fabricated.
Personal bookings and QR arrivals declare explicit authorized roster mutations.

The staff-only `/api/bookings/calendar-view` projection refreshes every three
seconds independently of program/profile autosave. Exact revisions receive a small
unchanged response. It exposes no payment, medical or credential fields and pauses
in hidden tabs. Failures retain the last roster with an explicit stale-data warning.
The default staff board has personal/Open Gym/group tiles with current/next slots;
populated hours expand and empty hours collapse. The weekly view remains optional.

Cancellation requires a separate confirmation showing the trainee, date and hour.
The server refuses a new cancellation without `confirmCancellation: true`; its
receipt records `USER_CONFIRMED`. This also blocks a cached old UI's one-click
toggle from cancelling a newly accepted booking. An already-committed receipt can
still be replayed without another mutation. Cached clients must refresh to cancel.

`/api/bookings/history` scopes trainee history to the authenticated user; authorized
staff can select a trainee. Event cursors preserve SQL microseconds. History retains
workout date/time and original action time after the workout has ended. Unknown
legacy action times are labelled unknown. Local pending/unconfirmed attempts are
labelled as device evidence only and never counted as confirmed DB registrations.

## Consistency guarantees

- The client shows success only after a committed server receipt and adopts the
  server's scoped state snapshot. Validation failures include the current snapshot.
- The authenticated trainee ID comes from the session, not the request body.
- A stable operation ID survives transport failures/navigation in session storage.
  Retrying a committed request does not debit, refund, register, or promote twice.
- Roster, waitlist, punch balance, late-cancellation points, and receipt are one
  revision-checked PostgreSQL transaction. Conflicts re-read and revalidate.
- A stale cancellation cannot remove a newer registration from another device.
- Recurring occurrences are materialized from an actual server template. Client
  capacity, restrictions, times, and roster data are never accepted as templates.
- Legacy whole-state saves preserve managed participation and audit records.
  Staff deletion requires the current booking baseline and retains a cancelled
  historical occurrence. Old/missing baselines cannot delete new registrations.
- Punch refunds apply only to debits recorded by this mechanism; legacy balances
  are not guessed or retrospectively rewritten.

## Rollout and verification

The migration only adds independent tables/indexes, without rewriting existing
registrations on startup. There are no provider calls or billing changes. Older
application images still understand the original tables/JSON after rollback; the
independent journal survives legacy writes and is rehydrated by the updated image.

Local and CI verification (isolated PostgreSQL 17, `gymflow_test`, loopback only):

```
pnpm run lint
pnpm run build
node --test server/calendar-booking.test.js
pnpm exec tsx --test src/data/calendarBooking.test.ts
node scripts/test-calendar-booking-sync.mjs 55439 --isolated-postgres
```

The PostgreSQL test creates and drops its own uniquely named database, rejects
non-test roles/databases, and blocks external network requests. It checks parallel
devices, one-seat races, lost responses, stale autosaves, single refunds, and an
unchanged pre-existing registration. UI callback tests execute the actual callback
with deferred/rejected server promises, not a second implementation.

Accepted operation receipts live on each occurrence in `bookingOperations` and
contain actor ID, action, operation ID, result and timestamp (no credentials,
medical answers, card details or payment data). Slow booking requests also use the
existing request timing diagnostics. A transport failure is an unknown result,
not a successful booking; retry with the retained operation ID to resolve it.
