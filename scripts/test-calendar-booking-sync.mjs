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
  const request = (id, sessionId = 'group', kind = 'SESSION', action = 'BOOK', expectedOperationId) => ({ operationId: `fixture-${id}`, sessionId, kind, action, date: '2099-01-12', expectedOperationId,
    ...(action === 'CANCEL' ? { confirmCancellation: true } : {}) });
  const book = async (device, body) => {
    const response = await send(device, '/api/bookings/calendar', body);
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  // Two devices sharing one account, same request: one registration/debit.
  barrierEntries = store.changeCalendarBooking ? 0 : 2;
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
  assert.ok(store.changeCalendarBooking || conflicts > 0); assert.equal(externalAttempts, 0);
  if (store.getBookingHistory) {
    const historyBefore = await store.getBookingHistory(clubId, 'a');
    assert.ok(historyBefore.events.some(event => event.action === 'BOOK' && event.sessionId === 'group'));
    assert.ok(historyBefore.events.some(event => event.action === 'CANCEL' && event.sessionId === 'group'));
    assert.ok(historyBefore.events.filter(event => event.source === 'SERVER_RECEIPT').every(event => event.at));
    // Reproduce a non-/api/state background writer with a stale full snapshot.
    await store.putClubState(clubId, { ...state.payload, sessions: [], openGymSessions: [] }, state.revision);
    const protectedState = await store.getClubState(clubId);
    assert.deepEqual(protectedState.payload.openGymSessions[0].registeredUsers, state.payload.openGymSessions[0].registeredUsers);
    assert.deepEqual(protectedState.payload.sessions.find(s => s.id === 'legacy').registeredUsers, ['c']);
    assert.equal((await store.getBookingHistory(clubId, 'a')).events.length, historyBefore.events.length);
    const feed = await store.getCalendarSnapshot(clubId);
    assert.deepEqual(feed.payload.openGymSessions[0].registeredUsers, protectedState.payload.openGymSessions[0].registeredUsers);
    assert.equal((await store.getCalendarSnapshot(clubId, feed.revision)).unchanged, true);
    // Even a raw legacy SQL writer cannot erase the independent source records.
    const legacySql = new pg.Client({ ...connection, database }); await legacySql.connect();
    try { await legacySql.query("UPDATE club_state SET payload=payload || '{\"sessions\":[],\"openGymSessions\":[]}'::jsonb,revision=revision+1 WHERE club_id=$1", [clubId]); }
    finally { await legacySql.end(); }
    const recovered = await store.getCalendarSnapshot(clubId);
    assert.deepEqual(recovered.payload.sessions.find(s => s.id === 'legacy').registeredUsers, ['c']);
    assert.equal((await store.getBookingHistory(clubId, 'a')).events.length, historyBefore.events.length);
    const rejected = await send(0, '/api/bookings/calendar', { ...request('wrong-date'), date: '2099-01-13' });
    assert.equal(rejected.status, 422);
    assert.ok((await store.getBookingHistory(clubId, 'a')).events.some(event => event.status === 'REJECTED' && event.requestId === 'fixture-wrong-date'));
    // Trainees cannot retrieve another trainee's history or the staff feed.
    const noHistory = await fetch(origin + '/api/bookings/history?userId=b', { headers: { Cookie: cookies[0].cookie } });
    assert.equal(noHistory.status, 403);
    const noFeed = await fetch(origin + '/api/bookings/calendar-view', { headers: { Cookie: cookies[0].cookie } });
    assert.equal(noFeed.status, 403);
    // An event insert failure must roll back the roster, debit and receipt too.
    const probe = new pg.Client({ ...connection, database }); await probe.connect();
    try {
      await probe.query(`CREATE FUNCTION fixture_fail_booking_event() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.event->>'requestId'='fixture-rollback' THEN RAISE EXCEPTION 'Fixture journal failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER fixture_booking_failure BEFORE INSERT ON calendar_booking_events FOR EACH ROW EXECUTE FUNCTION fixture_fail_booking_event();`);
      const beforeFailure = await store.getClubState(clubId);
      const failed = await send(0, '/api/bookings/calendar', request('rollback', 'group', 'SESSION', 'BOOK', 'fixture-cancel'));
      assert.equal(failed.status, 502);
      const afterFailure = await store.getClubState(clubId);
      assert.equal(afterFailure.revision, beforeFailure.revision);
      assert.deepEqual(afterFailure.payload.sessions, beforeFailure.payload.sessions);
      assert.deepEqual(afterFailure.payload.users, beforeFailure.payload.users);
      assert.ok(!(await store.getBookingHistory(clubId, 'a')).events.some(event => event.requestId === 'fixture-rollback'));
      await probe.query('DROP TRIGGER fixture_booking_failure ON calendar_booking_events; DROP FUNCTION fixture_fail_booking_event();');
      await book(0, request('rollback', 'group', 'SESSION', 'BOOK', 'fixture-cancel'));
      assert.equal((await store.getClubState(clubId)).payload.users[0].punchCardRemaining, beforeFailure.payload.users[0].punchCardRemaining - 1);
      assert.equal((await store.getBookingHistory(clubId, 'a')).events.filter(event => event.requestId === 'fixture-rollback').length, 1);
    } finally { await probe.end(); }
    const current = await store.getClubState(clubId);
    const viewer = { id: 'fixture-viewer', name: 'Fixture viewer', username: 'fixture-viewer', role: 'CALENDAR_VIEWER' };
    await store.putClubState(clubId, { ...current.payload, users: [...current.payload.users, viewer] }, current.revision);
    await store.upsertAccount({ clubId, userId: viewer.id, username: viewer.username, passwordHash: 'fixture-disabled', role: viewer.role, profile: viewer });
    const viewerSession = await createAuthenticatedSession(store, clubId, viewer.id);
    const staffFeed = await fetch(origin + '/api/bookings/calendar-view', { headers: { Cookie: viewerSession.cookie } });
    assert.equal(staffFeed.status, 200);
    const publicFeed = await staffFeed.json();
    assert.ok(publicFeed.sessions.find(s => s.id === 'group').registeredUsers.includes('a'));
    for (const privateField of ['punchCardRemaining','healthDeclaration','payments','bookingOperations']) assert.ok(!JSON.stringify(publicFeed).includes(privateField));
    const unchanged = await fetch(origin + `/api/bookings/calendar-view?sinceRevision=${publicFeed.revision}`, { headers: { Cookie: viewerSession.cookie } });
    assert.equal((await unchanged.json()).unchanged, true);
    // Existing personal/duo and QR-arrival engines must opt into roster changes
    // explicitly, rather than being silently blocked by the new persistence guard.
    let personalBase = await store.getClubState(clubId);
    const personal = { ...session('fixture-personal', '16:00'), isPersonalTraining: true, allowedMemberships: ['PERSONAL_TRAINING'] };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
    const arrivalSlot = { ...session('fixture-arrival', '00:00'), date: today, timeSlot: '00:00-23:59', maxParticipants: 10 };
    await store.putClubState(clubId, { ...personalBase.payload,
      users: personalBase.payload.users.map(user => user.id === 'a' ? { ...user, secondaryMemberships: ['PERSONAL_TRAINING'], personalTrainingRemaining: 2 } : user),
      sessions: [...personalBase.payload.sessions, personal], openGymSessions: [...personalBase.payload.openGymSessions, arrivalSlot] }, personalBase.revision);
    const personalBook = { action: 'BOOK', sessionId: personal.id, bookingId: 'fixture-personal-booking', type: 'SOLO' };
    const personalResponse = await send(0, '/api/bookings/personal', personalBook);
    assert.equal(personalResponse.status, 200, await personalResponse.clone().text());
    assert.equal((await store.getClubState(clubId)).payload.users[0].personalTrainingRemaining, 1);
    const personalCancel = await send(0, '/api/bookings/personal', { ...personalBook, action: 'CANCEL' });
    assert.equal(personalCancel.status, 200, await personalCancel.clone().text());
    const personalState = await store.getClubState(clubId);
    assert.equal(personalState.payload.users[0].personalTrainingRemaining, 2);
    assert.equal(personalState.payload.sessions.find(item => item.id === personal.id).personalBooking.status, 'CANCELLED');
    const personalHistory = await store.getBookingHistory(clubId, 'a');
    assert.ok(personalHistory.events.some(event => event.sessionId === personal.id && event.action === 'BOOK'));
    assert.ok(personalHistory.events.some(event => event.sessionId === personal.id && event.action === 'CANCEL'));
    const punchBefore = personalState.payload.users[0].punchCardRemaining;
    const arrivalInput = { code: 'BALY-CLUB-CHECKIN-V1', type: 'OPEN_GYM', targetId: arrivalSlot.id, trainingType: 'OPEN_GYM' };
    const arrivalResponse = await send(0, '/api/attendance/arrival', arrivalInput);
    assert.equal(arrivalResponse.status, 200, await arrivalResponse.clone().text());
    assert.equal((await send(0, '/api/attendance/arrival', arrivalInput)).status, 200);
    const arrivalState = await store.getClubState(clubId);
    assert.deepEqual(arrivalState.payload.openGymSessions.find(item => item.id === arrivalSlot.id).registeredUsers, ['a']);
    assert.equal(arrivalState.payload.users[0].punchCardRemaining, punchBefore - 1);
    // Imported legacy operations can share an exact SQL timestamp. Cursor
    // pagination must preserve microseconds and not skip ties in that batch.
    const pagesProbe = new pg.Client({ ...connection, database }); await pagesProbe.connect();
    try {
      for (let i = 1; i <= 3; i++) {
        const id = 'a'.repeat(63) + i;
        await pagesProbe.query(`INSERT INTO calendar_booking_events(club_id,event_id,actor_id,kind,session_id,event,recorded_at)
          VALUES($1,$2,'a','SESSION','fixture-pagination',$3,'2026-01-01T00:00:00.123456Z')`, [clubId,id,{ id,actorId:'a',kind:'SESSION',sessionId:'fixture-pagination',action:'BOOK',status:'REGISTERED',date:'2026-01-01',time:'08:00',source:'FIXTURE' }]);
      }
    } finally { await pagesProbe.end(); }
    const expectedHistory = await store.getBookingHistory(clubId, 'a', { limit: 500 });
    const seen = new Set(); let cursor;
    for (let page = 0; page < 100; page++) {
      const result = await store.getBookingHistory(clubId, 'a', { limit: 1, beforeAt: cursor?.at, beforeId: cursor?.id });
      result.events.forEach(event => { assert.ok(!seen.has(event.id)); seen.add(event.id); });
      cursor = result.next; if (!cursor) break;
    }
    assert.equal(seen.size, expectedHistory.events.length);
  }
  console.log(JSON.stringify({ passed: true, reverseRace, conflicts, externalAttempts, realCharges: 0, realSms: 0,
    checks: ['simultaneous duplicate operation', 'one-seat race and waitlist', 'lost response replay', 'independent devices', 'stale autosave protected', 'single cancellation refund', 'legacy booking unchanged',
      'independent append-only history survives raw legacy JSON loss', 'journal failure rolls back roster and debit', 'scoped staff polling excludes private fields'] }));
} finally {
  globalThis.fetch = originalFetch;
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await store.close();
  assert.match(database, /^gymflow_booking_\d+$/);
  try { await admin.query(`DROP DATABASE "${database}"`); } finally { await admin.end(); }
}
