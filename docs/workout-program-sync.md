# Concurrent workout program saves

Personal `workoutPlans` and `groupWorkoutPrograms` use a three-way merge after a
global state revision conflict. Remote additions and unchanged remote fields are
retained; conflicting field/array edits and delete-versus-edit stop the save.
Intentional deletion succeeds only against an unchanged counterpart. Exercise
working values remain owned by their dedicated endpoint.

The merged collections must be adopted in React state, not just in the pending
retry payload, so a later autosave cannot treat a stale UI as an intentional
deletion.

Callbacks from asynchronous builders/uploads are also rebased from the program
collection captured by their originating render onto the latest local program
reference. A delayed callback cannot silently remove programs loaded by a newer
background refresh. Conflicting results remain available as a local draft.

Each new client save includes `programBaseline`, SHA-256 hashes of the program
versions in its last synchronized payload. The server requires a matching hash
before staff can edit/delete an existing program. Missing collections preserve
the server collections, rather than implying deletion. Old clients without a
baseline may still save unchanged programs or append new ones, but destructive
or modifying writes return HTTP 428 and require refresh. This protects data even
while an old staff tab remains open. No database migration is required; the
previous application image can still read the same program records.

On a program conflict/428 the client pauses autosave and background hydration,
keeps its unsaved local draft, and presents a modal with a local JSON download
(program collections only) and explicitly confirmed reload. There is no automatic
choice between conflicting program versions and no automatic restoration.

Verification: `node --test server/workout-program-sync.test.js` and
`node scripts/test-workout-program-sync.mjs 55439 --isolated-postgres`.
The latter requires the isolated loopback PostgreSQL 17 test role, creates and
drops its own uniquely named fixture DB, and blocks all external fetches.
