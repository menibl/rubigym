# Targeted state performance — staging preparation

No production activation, payment/SMS calls, scheduler policy changes or browser
poll interval changes are included. The optimistic revision checks, program
baselines, booking merges and payment protections are unchanged.

## Changes

- `/api/state` saves synchronize **only changed user profiles**, comparing their
  persisted JSON values (key order/undefined/credentials do not create a delta).
  Unchanged settings/bookings no longer cause a lookup and update for every
  existing account. Legitimate legacy normalization can still change profiles
  on the first save; these changes are not silently discarded.
- The SQL store updates changed existing accounts within the **same transaction
  and club row lock** as the revision-protected state write. This removes the
  old post-commit profile synchronization window. Passwords are untouched;
  no account is created by synchronization. A unique-login error rolls back
  state, identity updates and the access projection together. Legacy store
  adapters retain a delta-only compatibility fallback.
- An additive `club_state_access` table stores only user IDs and incomplete
  registration flags, tagged with the exact canonical revision. It is updated
  in the state transaction. Authorization reads that small projection only if
  its revision matches the canonical row in the same SQL statement. Missing
  projections, other writers or a rolled-back application image fall back to
  canonical JSONB. No in-memory authorization snapshot or expiry-based cache.
- Normal authenticated requests read only account ID, role and the incomplete
  registration flag, rather than the complete profile/attachments/hash. The
  two existing password-confirmed manager routes still explicitly read the
  password hash. Login and recovery paths keep their original full reads.

## Isolated verification

`node scripts/test-state-performance.mjs 55439 --isolated-postgres`

Creates/drops only a unique loopback test database as `gymflow_test`, disables
external fetch and starts no application schedulers. A test-only SQL trigger
counts account writes for 60 fictional accounts; a settings-only save writes
zero identities, one changed profile writes one, and a rejected stale write
writes none. Two independent SQL pools and a unique-login fault verify atomic
state/profile/projection consistency. Tests cover missing/stale projections and
the narrow account read. A synthetic ~4 MB snapshot has a ~3 KB access projection;
reported loop timings are diagnostic, not a production performance guarantee.

Also run `scripts/test-state-loading.mjs`, `scripts/test-workout-program-sync.mjs`
and existing booking/registration regressions against isolated PostgreSQL.
Never disable revision/baseline checks to make concurrent saves appear faster.

The existing non-strict checkout fixture now waits until its continuation phase
before automatically returning a completed fake sale. Previously its parallel
page-creation check could report completion before the first caller stored the
pending page, clearing the very fixture reference the test expected to inspect.
This changes only fake-provider timing; strict manual-completion scenarios and
the real checkout implementation are unchanged.

## Limits and rollout

Full `/api/state` reads, legacy read-time recovery, broad scheduler reads and
other endpoints' existing synchronization remain unchanged in this first patch.
The projection avoids the large canonical payload only on a matching revision;
its first population occurs on a normal new-version state save, not an implicit
backfill or mutation during a read. No changes are required in an older image;
the extra table can remain in place after rollback. Production query timings and
CPU must be re-measured after a separately approved deployment. Do not increase
the connection pool or weaken authentication, CAS or booking capacity checks.
