import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingCategorySlots, currentAndNext } from './trainingCategoryBoard';
import { personalStart } from '../../shared/personal-booking.js';
import { hydrateBookingLedger, bookingHistoryFromPayload } from '../../shared/booking-ledger.js';
import { recordBookingAttempt, readBookingAttempts } from './bookingAttempt';
import type { TrainingSession, OpenGymSession } from '../types';
const date = '2026-12-10';
const sessions = [
  { id: 'past', title: 'Past group', date, time: '07:00', durationMinutes: 60, registeredUsers: ['a'], waitlistUsers: [] },
  { id: 'personal', title: 'PT', date, time: '20:00', durationMinutes: 60, isPersonalTraining: true, registeredUsers: ['b'], waitlistUsers: [] },
  { id: 'next', title: 'Next group', date, time: '21:00', durationMinutes: 60, registeredUsers: [], waitlistUsers: [] }
] as TrainingSession[];
const gym = [{ id: 'gym', date, timeSlot: '20:00 - 21:00', registeredUsers: ['c'], waitlistUsers: ['d'] }] as OpenGymSession[];
test('three categories retain past registrations and empty hours without mixing personal/group/Open Gym', () => {
  const slots = trainingCategorySlots(sessions, gym, date);
  assert.deepEqual(slots.map(slot => slot.category).sort(), ['GROUP','GROUP','OPEN_GYM','PERSONAL']);
  assert.deepEqual(slots.find(slot => slot.key === 'SESSION:past')!.registeredUsers, ['a']);
  const result = currentAndNext(slots.filter(slot => slot.category === 'GROUP'), personalStart({ date, time: '20:30' }));
  assert.equal(result.current, undefined); assert.equal(result.next!.session!.id, 'next');
  assert.equal(currentAndNext(slots.filter(slot => slot.category === 'OPEN_GYM'), personalStart({ date, time: '20:30' })).current!.openGym!.id, 'gym');
});
test('recurring projection has one canonical ID; real occurrence always wins and cancelled history remains', () => {
  const template = { ...sessions[0], id: 'template', date: '2026-12-03', recurringType: 'WEEKLY_UNLIMITED' } as TrainingSession;
  const virtual = trainingCategorySlots([template], [], date);
  assert.equal(virtual.length, 1); assert.equal(virtual[0].session!.id, `template-${date}`); assert.deepEqual(virtual[0].registeredUsers, []);
  const stored = { ...virtual[0].session!, registeredUsers: ['a'], excludedDates: [date] };
  const items = trainingCategorySlots([template, stored], [], date);
  assert.equal(items.length, 1); assert.equal(items[0].cancelled, true); assert.deepEqual(items[0].registeredUsers, ['a']);
});
test('independent ledger rehydrates lost JSON records and retains cancelled evidence without restoring deleted accounts', () => {
  const snapshot = { ...sessions[0], bookingOperations: [{ id: 'saved', actorId: 'a', action: 'BOOK', status: 'REGISTERED', at: '2026-12-10T17:00Z' }] };
  const result = hydrateBookingLedger({ sessions: [], users: [], deletedUserIds: ['removed'] }, [{ kind: 'SESSION', snapshot: { ...snapshot, registeredUsers: ['a','removed'] } }]);
  assert.deepEqual(result.sessions[0].registeredUsers, ['a']);
  const history = bookingHistoryFromPayload(result, 'a');
  assert.equal(history[0].at, '2026-12-10T17:00Z'); assert.equal(history[0].requestId, 'saved');
  const old = bookingHistoryFromPayload({ sessions }, 'a'); assert.equal(old[0].at, undefined); assert.equal(old[0].source, 'EXISTING_SNAPSHOT');
});
test('client attempts persist failures but never promote missing server evidence to registered', () => {
  const values = new Map<string,string>(), storage = { getItem: (k: string) => values.get(k) || null, setItem: (k: string, v: string) => values.set(k,v) };
  const request = { operationId: 'operation-fixture', kind: 'OPEN_GYM' as const, action: 'BOOK' as const, sessionId: 'gym', date };
  recordBookingAttempt(storage, 'a', request, { title: 'Open Gym', time: '20:00-21:00' }, 'PENDING');
  const at = readBookingAttempts(storage, 'a')[0].at;
  recordBookingAttempt(storage, 'a', request, { title: 'Open Gym', time: '20:00-21:00' }, 'UNCONFIRMED', 'network');
  assert.equal(readBookingAttempts(storage, 'a').length, 1); assert.equal(readBookingAttempts(storage, 'a')[0].at, at);
  assert.equal(readBookingAttempts(storage, 'a')[0].status, 'UNCONFIRMED'); assert.equal(readBookingAttempts(storage, 'b').length, 0);
});
