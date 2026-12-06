# PostgreSQL pool shutdown / isolated test cleanup

The store already awaited `pool.end()`. The installed pg-pool implementation
removes a client from its internal client list before `client.end(callback)`
completes; its pool end promise can therefore resolve before the physical
connection closes. A forced test database drop can race those idle connections
and emit 57P01 on the pool after the assertions have passed.

The store now installs lifecycle listeners before its first connection. It tracks
connected clients until each client emits its public `end` event, and `close()`
waits for both `pool.end()` and all tracked
disconnects. Shutdown is idempotent. Only 57P01 emitted after shutdown begins is
ignored. Normal-operation 57P01 and every other pool error retain failure
behavior, with sanitized code-only messages rather than attached client details.

The workout sync fixture closes its HTTP server, awaits store shutdown, verifies
zero remaining sessions for its exact generated local database, and drops it
without FORCE. The admin connection is closed in a finally block. Success is
printed only after cleanup succeeds; genuine leaks/failures still fail CI.

Unit tests deterministically model early pool.end resolution, multiple delayed
disconnects, repeat close, errors inside/outside cleanup and end rejection. CI
runs the isolated workout program test three times to exercise repeated teardown.
No production SQL/schema, booking, payment or authentication logic is changed.
No deployment or automatic merge is part of this maintenance PR.
