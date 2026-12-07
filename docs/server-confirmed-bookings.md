# Server-confirmed calendar bookings

Group and Open Gym trainee registrations/cancellations use
`POST /api/bookings/calendar`, not the general 700 ms club-state autosave.
Personal/duo reservations continue using their existing separate endpoint.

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

No schema migration, booking backfill, live data rewrite, provider call or payment
change is required. Existing bookings are not changed on startup. New JSON fields
are additive and older application images can read the data after rollback.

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
