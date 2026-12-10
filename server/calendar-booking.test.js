import test from 'node:test';
import assert from 'node:assert/strict';
import { changeCalendarBooking, preserveCalendarBookings, calendarBookingBaseline } from '../shared/calendar-booking.js';
import worker from './index.js';
import { createAuthenticatedSession, mergePayloadForUser } from './auth.js';

const now = Date.parse('2026-12-07T06:00:00Z');
const member = id => ({ id, name: id, role: 'TRAINEE', membershipType: 'GROUP_MONTHLY', membershipStatus: 'ACTIVE',
  membershipExpiry: '2027-02-01', healthDeclarationSigned: true, healthDeclarationDate: '2026-12-01', age: 30, gender: 'FEMALE' });
const session = (id, time = '18:00') => ({ id, title: 'Fixture', date: '2026-12-14', time, durationMinutes: 60,
  maxParticipants: 1, registeredUsers: [], waitlistUsers: [], genderRestriction: 'ALL' });
const fixture = () => ({ users: [member('a'), member('b'), member('c')], settings: {}, blackPoints: [], messages: [],
  sessions: [session('group'), session('other', '20:00')], openGymSessions: [{ ...session('gym'), timeSlot: '19:00-20:00' }], attendanceLogs: [] });
let counter = 0;
const input = (action = 'BOOK', kind = 'SESSION', sessionId = 'group', expectedOperationId) => ({ action, kind, sessionId,
  date: '2026-12-14', operationId: `fixture-operation-${++counter}`, expectedOperationId, ...(action === 'CANCEL' ? { confirmCancellation: true } : {}) });
const change = (state, actor, request) => changeCalendarBooking(state, actor, request, now);

test('no mutation of existing registrations; duplicate request and duplicate click debit once', () => {
  const state = fixture(); state.users[0] = { ...member('a'), membershipType: 'OPEN_PUNCH_CARD', punchCardRemaining: 2 };
  state.sessions[0].allowedMemberships = ['OPEN_PUNCH_CARD'];
  state.sessions[1].registeredUsers = ['legacy'];
  const snapshot = structuredClone(state), request = input();
  const first = change(state, 'a', request);
  assert.deepEqual(state, snapshot);
  assert.equal(first.receipt.status, 'REGISTERED');
  assert.equal(first.payload.users[0].punchCardRemaining, 1);
  assert.equal(change(first.payload, 'a', request).payload, first.payload);
  const secondClick = change(first.payload, 'a', input()).payload;
  assert.equal(secondClick.users[0].punchCardRemaining, 1);
  assert.deepEqual(secondClick.sessions[0].registeredUsers, ['a']);
  assert.deepEqual(secondClick.sessions[1].registeredUsers, ['legacy']);
});

test('last seat, waitlist, atomic cancellation/promotion, retry and stale cancellation', () => {
  let state = fixture(); const bookA = input();
  state = change(state, 'a', bookA).payload;
  const b = change(state, 'b', input()); state = b.payload;
  assert.equal(b.receipt.status, 'WAITLISTED');
  const cancel = input('CANCEL', 'SESSION', 'group', bookA.operationId);
  state = change(state, 'a', cancel).payload;
  assert.deepEqual(state.sessions[0].registeredUsers, ['b']);
  assert.deepEqual(state.sessions[0].waitlistUsers, []);
  assert.equal(change(state, 'a', cancel).payload, state);
  // Simulate space becoming available, rebook, then replay the OLD cancellation.
  state.sessions[0] = { ...state.sessions[0], maxParticipants: 2 };
  state = change(state, 'a', input('BOOK', 'SESSION', 'group', cancel.operationId)).payload;
  assert.equal(change(state, 'a', cancel).payload, state);
  assert.ok(change(state, 'a', cancel).payload.sessions[0].registeredUsers.includes('a'));
  assert.throws(() => change(state, 'a', input('CANCEL', 'SESSION', 'group', bookA.operationId)), /ממכשיר אחר/);
});

test('a second click cannot cancel an accepted booking without an explicit confirmation', () => {
  const book = input('BOOK', 'OPEN_GYM', 'gym');
  const saved = change(fixture(), 'a', book).payload;
  const cancel = input('CANCEL', 'OPEN_GYM', 'gym', book.operationId);
  const before = structuredClone(saved);
  assert.throws(() => change(saved, 'a', { ...cancel, confirmCancellation: undefined }), /לאשר במפורש/);
  assert.deepEqual(saved, before);
  const result = change(saved, 'a', cancel);
  assert.equal(result.receipt.confirmation, 'USER_CONFIRMED');
});

test('Open Gym limit, overlaps and cancellation refund are server-authoritative', () => {
  let state = fixture(); state.users[0] = { ...member('a'), membershipType: 'OPEN_PUNCH_CARD', punchCardRemaining: 3 };
  state.openGymSessions.push({ ...session('gym2'), timeSlot: '20:00-21:00' }, { ...session('gym3'), timeSlot: '21:00-22:00' });
  const first = input('BOOK', 'OPEN_GYM', 'gym'); state = change(state, 'a', first).payload;
  state = change(state, 'a', input('BOOK', 'OPEN_GYM', 'gym2')).payload;
  assert.throws(() => change(state, 'a', input('BOOK', 'OPEN_GYM', 'gym3')), /שתי משבצות/);
  const cancel = input('CANCEL', 'OPEN_GYM', 'gym', first.operationId);
  state = change(state, 'a', cancel).payload;
  assert.equal(state.users[0].punchCardRemaining, 2);
  assert.equal(change(state, 'a', cancel).payload.users[0].punchCardRemaining, 2);
  assert.throws(() => change(state, 'a', input('BOOK', 'OPEN_GYM', 'gym', first.operationId)), /ממכשיר אחר/);
  const overlap = fixture(); overlap.sessions[0].registeredUsers = ['a'];
  overlap.openGymSessions[0].timeSlot = '18:30-19:30';
  assert.throws(() => change(overlap, 'a', input('BOOK', 'OPEN_GYM', 'gym')), /חופפים/);
});

test('recurring group/Open Gym occurrences are materialized from server templates only', () => {
  for (const kind of ['SESSION', 'OPEN_GYM']) {
    const state = fixture(), key = kind === 'SESSION' ? 'sessions' : 'openGymSessions';
    state[key] = [{ ...state[key][0], recurringType: 'WEEKLY_UNLIMITED', date: '2026-12-07', seriesId: 'series', registeredUsers: ['legacy'] }];
    const request = input('BOOK', kind, 'series-2026-12-14');
    const result = change(state, 'a', request);
    assert.deepEqual(result.payload[key][0].registeredUsers, ['legacy']);
    assert.deepEqual(result.payload[key][1].registeredUsers, ['a']);
    assert.equal(change(result.payload, 'a', request).payload[key].length, 2);
    assert.throws(() => change(state, 'a', { ...request, sessionId: 'series-2026-12-15', date: '2026-12-15' }), /אינו קיים/);
    state[key][0].excludedDates = ['2026-12-14'];
    assert.throws(() => change(state, 'a', request), /אינו קיים/);
  }
});

test('medical, freeze, unpaid, failed recurring and age rejections do not write a receipt', () => {
  const cases = [u => { u.healthDeclarationSigned = false; }, u => { u.registrationPaymentPending = true; },
    u => { u.healthDeclarationAnswers = { q1: 'YES' }; }, u => { u.membershipExpiry = '2020-01-01'; },
    u => { u.cancellationEffectiveDate = '2026-12-01'; }];
  for (const alter of cases) {
    const state = fixture(); alter(state.users[0]); const before = structuredClone(state);
    assert.throws(() => change(state, 'a', input())); assert.deepEqual(state, before);
  }
  const youth = fixture(); youth.sessions[0].title = 'קבוצת נוער';
  assert.throws(() => change(youth, 'a', input()), /גיל/);
});

test('stale full-state saves cannot cancel, resurrect, delete or forge managed bookings', () => {
  const base = fixture(), request = input();
  const booked = change(base, 'a', request).payload;
  for (const role of ['TRAINEE', 'COACH', 'MANAGER']) {
    const stale = structuredClone(base);
    const protectedPayload = preserveCalendarBookings(booked, mergePayloadForUser(booked, stale, 'a', role));
    assert.deepEqual(protectedPayload.sessions[0].registeredUsers, ['a']);
    assert.deepEqual(protectedPayload.sessions[0].bookingOperations, booked.sessions[0].bookingOperations);
    assert.ok(preserveCalendarBookings(booked, { ...stale, sessions: [] }).sessions.some(s => s.id === 'group'));
  }
  const cancelled = change(booked, 'a', input('CANCEL', 'SESSION', 'group', request.operationId)).payload;
  assert.deepEqual(preserveCalendarBookings(cancelled, booked).sessions[0].registeredUsers, []);
  const forged = structuredClone(base); forged.sessions[0].bookingOperations = [{ actorId: 'a', id: 'forged' }];
  assert.equal(preserveCalendarBookings(base, forged).sessions[0].bookingOperations, undefined);
});

test('stale staff snapshot cannot restore spent punches; current-version manual adjustment remains possible', () => {
  const base = fixture(); base.users[0] = { ...member('a'), membershipType: 'OPEN_PUNCH_CARD', punchCardRemaining: 2 };
  const saved = change(base, 'a', input('BOOK', 'OPEN_GYM', 'gym')).payload;
  assert.equal(saved.users[0].punchCardRemaining, 1);
  const unsafe = preserveCalendarBookings(saved, base);
  assert.equal(unsafe.users[0].punchCardRemaining, 1);
  assert.equal(unsafe.users[0].calendarBookingBalanceVersion, saved.users[0].calendarBookingBalanceVersion);
  const explicit = structuredClone(saved); explicit.users[0].punchCardRemaining = 5;
  assert.equal(preserveCalendarBookings(saved, explicit).users[0].punchCardRemaining, 5);
});

test('intentional staff workout deletion cancels the occurrence only with its current booking baseline', () => {
  const state = fixture(), booked = change(state, 'a', input()).payload;
  const deletion = { ...booked, sessions: booked.sessions.filter(s => s.id !== 'group') };
  const stale = preserveCalendarBookings(booked, deletion, calendarBookingBaseline(state));
  assert.equal(stale.sessions.find(s => s.id === 'group').excludedDates, undefined);
  const accepted = preserveCalendarBookings(booked, deletion, calendarBookingBaseline(booked));
  const historical = accepted.sessions.find(s => s.id === 'group');
  assert.deepEqual(historical.registeredUsers, ['a']);
  assert.deepEqual(historical.excludedDates, [historical.date]);
  assert.equal(historical.recurringType, 'NONE');
  assert.deepEqual(preserveCalendarBookings(accepted, booked).sessions.find(s => s.id === 'group').excludedDates, [historical.date]);
});

// Real request/auth/worker path with an atomic in-memory CAS adapter; all
// external network access is forbidden. PostgreSQL integration runs separately.
test('worker confirms only committed writes; simultaneous devices, lost response and explicit rejection', async () => {
  let state = { payload: fixture(), revision: 1 };
  // Use a fixed future fixture relative to runtime for the worker's real clock.
  state.payload.users.forEach(u => { u.membershipExpiry = '2099-02-01'; u.healthDeclarationDate = new Date().toISOString().slice(0, 10); });
  state.payload.sessions.forEach(s => { s.date = '2099-01-12'; });
  state.payload.openGymSessions[0].date = '2099-01-12';
  const sessions = new Map(); let conflicts = 0, failWrites = false;
  const store = {
    getClubState: async () => structuredClone(state),
    getAccount: async (_club, id) => ({ user_id: id, role: 'TRAINEE', profile: state.payload.users.find(u => u.id === id) }),
    createSession: async (hash, club_id, user_id) => sessions.set(hash, { club_id, user_id }),
    getSession: async hash => sessions.get(hash),
    putClubState: async (_club, payload, expected) => {
      await new Promise(resolve => setTimeout(resolve, 1));
      if (failWrites) throw new Error('Fixture storage unavailable');
      if (state.revision !== expected) { conflicts++; return { conflict: true, revision: state.revision }; }
      state = structuredClone({ payload, revision: state.revision + 1 });
      return { conflict: false, revision: state.revision };
    }
  };
  const env = { STATE_STORE: store, CLUB_ID: 'booking-fixture' };
  const cookies = await Promise.all(['a', 'a', 'b'].map(id => createAuthenticatedSession(store, env.CLUB_ID, id)));
  const post = (device, body) => worker.fetch(new Request('https://fixture.invalid/api/bookings/calendar', {
    method: 'POST', headers: { Cookie: cookies[device].cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, date: '2099-01-12' })
  }), env);
  const original = globalThis.fetch; globalThis.fetch = () => { throw new Error('External calls forbidden'); };
  try {
    const a = input(), b = input();
    const responses = await Promise.all([post(0, a), post(2, b)]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const results = await Promise.all(responses.map(r => r.json()));
    assert.deepEqual(results.map(r => r.receipt.status).sort(), ['REGISTERED', 'WAITLISTED']);
    assert.ok(conflicts > 0);
    assert.equal(state.payload.sessions[0].registeredUsers.length, 1);
    const revision = state.revision;
    assert.equal((await post(1, a)).status, 200); // retry after dropping original response
    assert.equal(state.revision, revision);
    failWrites = true;
    assert.equal((await post(0, input('BOOK', 'SESSION', 'other'))).status, 502);
    assert.deepEqual(state.payload.sessions[1].registeredUsers, []);
    failWrites = false;
    state.payload.users[1].healthDeclarationSigned = false;
    assert.equal((await post(2, input('BOOK', 'SESSION', 'other'))).status, 422);
    assert.deepEqual(state.payload.sessions[1].registeredUsers, []);
    const anonymous = await worker.fetch(new Request('https://fixture.invalid/api/bookings/calendar', { method: 'POST', body: '{}' }), env);
    assert.equal(anonymous.status, 401);
  } finally { globalThis.fetch = original; }
});
