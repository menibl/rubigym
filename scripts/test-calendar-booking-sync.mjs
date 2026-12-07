// Authenticated HTTP -> original worker -> a new isolated database. No ENV,
// production data, notifications, SMS or payment provider requests are allowed.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import pg from 'pg';
import { createDatabaseStore } from '../server/database.js';
import { createAuthenticatedSession } from '../server/auth.js';
import worker from '../server/index.js';

const [portArg, optIn] = process.argv.slice(2), port = Number(portArg);
const reverseRace = process.argv.includes('--reverse-race');
assert.equal(optIn, '--isolated-postgres'); assert.ok(Number.isInteger(port) && port > 1024);
const connection = { host: '127.0.0.1', port, user: 'gymflow_test', database: 'postgres', ssl: false };
const database = `gymflow_booking_${Date.now()}`;
assert.match(database, /^gymflow_booking_\d+$/);
const admin = new pg.Client(connection); await admin.connect();
const identity = (await admin.query('SELECT current_user AS role,current_database() AS db,version()')).rows[0];
assert.equal(identity.role, 'gymflow_test'); assert.equal(identity.db, 'postgres'); assert.match(identity.version, /PostgreSQL 17\./);
await admin.query(`CREATE DATABASE "${database}"`);
const store = await createDatabaseStore(`postgresql://gymflow_test@127.0.0.1:${port}/${database}`, 'false');
const clubId = 'isolated-calendar-booking', env = { STATE_STORE: store, CLUB_ID: clubId };
let origin, externalAttempts = 0, conflicts = 0;
const originalFetch = globalThis.fetch, originalPut = store.putClubState;
let barrierEntries = 0, releaseBarrier;
const barrier = new Promise(resolve => { releaseBarrier = resolve; });
store.putClubState = async (...args) => {
  // Force the first pair to read the same revision, so the conflict assertion
  // does not depend on runner/network scheduling accidentally overlapping them.
  if (barrierEntries > 0) {
    if (--barrierEntries === 0) releaseBarrier();
    await barrier;
  }
  const result = await originalPut(...args); if (result.conflict) conflicts++; return result;
};
const server = createServer(async (req, res) => {
  try {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const response = await worker.fetch(new Request(origin + req.url, { method: req.method, headers: req.headers,
      ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}) }), env);
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(500); res.end('Isolated fixture failure'); }
});
try {
  const users = ['a', 'b', 'c'].map(id => ({ id, name: `Fixture ${id}`, username: `fixture-${id}`, role: 'TRAINEE',
    membershipStatus: 'ACTIVE', membershipType: 'OPEN_PUNCH_CARD', punchCardRemaining: 8,
    membershipExpiry: '2099-02-01', healthDeclarationSigned: true, healthDeclarationDate: new Date().toISOString().slice(0, 10) }));
  const session = (id, time) => ({ id, title: 'Fixture', date: '2099-01-12', time, durationMinutes: 60,
    maxParticipants: 1, registeredUsers: [], waitlistUsers: [], genderRestriction: 'ALL', allowedMemberships: ['OPEN_PUNCH_CARD'] });
  const seed = { users, settings: {}, sessions: [session('group', '18:00'), session('other', '20:00'),
    { ...session('legacy', '15:00'), registeredUsers: ['c'] }], openGymSessions: [{ ...session('gym', '19:00'), timeSlot: '19:00-20:00' }],
    messages: [], payments: [], attendanceLogs: [], blackPoints: [], workoutPlans: [], groupWorkoutPrograms: [] };
  await store.putClubState(clubId, seed, 0);
  for (const user of users) await store.upsertAccount({ clubId, userId: user.id, username: user.username,
    passwordHash: 'fixture-disabled-login', role: user.role, profile: user });
  const cookies = await Promise.all(['a', 'a', 'b', 'c'].map(id => createAuthenticatedSession(store, clubId, id)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (url, init) => {
    if (!String(url).startsWith(origin + '/')) { externalAttempts++; throw new Error('External network forbidden'); }
    return originalFetch(url, init);
  };
  const send = (device, path, body, method = 'POST') => fetch(origin + path, { method,
    headers: { Cookie: cookies[device].cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const request = (id, sessionId = 'group', kind = 'SESSION', action = 'BOOK', expectedOperationId) => ({ operationId: `fixture-${id}`, sessionId, kind, action, date: '2099-01-12', expectedOperationId });
  const book = async (device, body) => {
    const response = await send(device, '/api/bookings/calendar', body);
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  // Two devices sharing one account, same request: one registration/debit.
  barrierEntries = 2;
  await Promise.all([book(0, request('same')), book(1, request('same'))]);
  let state = await store.getClubState(clubId);
  assert.equal(state.payload.users[0].punchCardRemaining, 7);
  assert.deepEqual(state.payload.sessions[0].registeredUsers, ['a']);
  assert.equal(state.payload.sessions[0].bookingOperations.length, 1);
  const revision = state.revision;
  await book(1, request('same')); // original response lost
  assert.equal((await store.getClubState(clubId)).revision, revision);
  // Different users competing for one remaining slot cannot overbook.
  const race = await Promise.all([book(0, request('gym-a', 'gym', 'OPEN_GYM')), book(2, request('gym-b', 'gym', 'OPEN_GYM'))]);
  assert.deepEqual(race.map(r => r.receipt.status).sort(), ['REGISTERED', 'WAITLISTED']);
  // Same user on two devices books different workouts: neither is erased.
  const independent = [[1, request('other', 'other')], [3, request('other-c', 'other')]];
  if (reverseRace) independent.reverse();
  await Promise.all(independent.map(([device, body]) => book(device, body)));
  state = await store.getClubState(clubId);
  assert.ok(state.payload.sessions[0].registeredUsers.includes('a'));
  assert.equal(state.payload.sessions[1].registeredUsers.length, 1);
  assert.equal(state.payload.sessions[1].waitlistUsers.length, 1);
  // Even an unsafe old-client retry using the newest global revision cannot
  // interpret a stale roster as an explicit cancellation.
  const response = await send(1, '/api/state', { payload: { ...seed, users: state.payload.users }, expectedRevision: state.revision }, 'PUT');
  assert.equal(response.status, 200, await response.clone().text());
  state = await store.getClubState(clubId);
  assert.deepEqual(state.payload.sessions.find(s => s.id === 'group').registeredUsers, ['a']);
  assert.deepEqual(state.payload.sessions.find(s => s.id === 'legacy').registeredUsers, ['c']);
  // Either request may win each last-seat race. Validate the exact debit for
  // EVERY participant against the committed roster, not an assumed winner.
  for (const user of state.payload.users) {
    const accepted = [...state.payload.sessions.filter(s => s.id !== 'legacy'), ...state.payload.openGymSessions]
      .filter(s => s.registeredUsers.includes(user.id)).length;
    assert.equal(user.punchCardRemaining, 8 - accepted, `${user.id}: only accepted registrations consume punches`);
  }
  // Two cancellation retries return exactly one card credit.
  const cancel = request('cancel', 'group', 'SESSION', 'CANCEL', 'fixture-same');
  const before = state.payload.users[0].punchCardRemaining;
  await Promise.all([book(0, cancel), book(1, cancel)]);
  state = await store.getClubState(clubId);
  assert.equal(state.payload.users[0].punchCardRemaining, before + 1);
  assert.deepEqual(state.payload.sessions.find(s => s.id === 'legacy').registeredUsers, ['c']);
  assert.ok(conflicts > 0); assert.equal(externalAttempts, 0);
  console.log(JSON.stringify({ passed: true, reverseRace, conflicts, externalAttempts, realCharges: 0, realSms: 0,
    checks: ['simultaneous duplicate operation', 'one-seat race and waitlist', 'lost response replay', 'independent devices', 'stale autosave protected', 'single cancellation refund', 'legacy booking unchanged'] }));
} finally {
  globalThis.fetch = originalFetch;
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await store.close();
  assert.match(database, /^gymflow_booking_\d+$/);
  try { await admin.query(`DROP DATABASE "${database}"`); } finally { await admin.end(); }
}
