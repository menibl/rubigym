import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Execute the actual dashboard callback, rather than a parallel implementation.
const source = readFileSync(new URL('../components/TraineeDashboard.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  const submitCalendarBooking =');
const end = source.indexOf('  // BOOK / JOIN WAITLIST', start);
assert.ok(start > 0 && end > start);
const compiled = ts.transpileModule(source.slice(start, end) + '\nreturn submitCalendarBooking;', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText;
const make = (save: Function, storage: Map<string, string> = new Map()) => {
  const messages: { text: string; type?: string }[] = [];
  const confirmations: unknown[] = [];
  const callback = new Function('calendarBookingInFlight', 'operationIds', 'sessionStorage', 'activeUser', 'onChangeBooking', 'showFeedback', 'recordBookingAttempt', 'window', 'setCalendarCancellation', compiled)(
    { current: false }, { current: {} }, { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) },
    { id: 'fixture-trainee' }, save, (text: string, type?: string) => messages.push({ text, type }), () => {}, { dispatchEvent: () => {} }, (choice: unknown) => confirmations.push(choice)
  );
  return { callback, storage, messages, confirmations };
};
const item = { id: 'fixture-gym', date: '2099-01-01' };

test('cancellation first opens a distinct confirmation and does not write until explicitly confirmed', async () => {
  const requests: { confirmCancellation?: boolean }[] = [];
  const ui = make(async (request: { confirmCancellation?: boolean }) => { requests.push(request); return { id: 'cancelled', status: 'CANCELLED' }; });
  await ui.callback(item, 'OPEN_GYM', 'CANCEL');
  assert.equal(requests.length, 0); assert.equal(ui.storage.size, 0); assert.equal(ui.confirmations.length, 1);
  await ui.callback(item, 'OPEN_GYM', 'CANCEL', true);
  assert.equal(requests.length, 1); assert.equal(requests[0].confirmCancellation, true);
});

test('no success while request is in flight; only server receipt triggers success', async () => {
  let release!: Function; let calls = 0;
  const deferred = new Promise(resolve => { release = resolve; });
  const ui = make(async () => { calls++; return deferred; });
  const pending = ui.callback(item, 'OPEN_GYM', 'BOOK');
  await ui.callback(item, 'OPEN_GYM', 'BOOK'); // double click ignored
  assert.equal(calls, 1);
  assert.equal(ui.messages.some(m => /בהצלחה/.test(m.text)), false);
  assert.equal(ui.storage.size, 1);
  release({ id: 'saved', status: 'REGISTERED' });
  await pending;
  assert.equal(ui.storage.size, 0);
  assert.match(ui.messages.at(-1)!.text, /נשמרה בשרת/);
});

test('transport error shows no success and retry after navigation uses the same ID', async () => {
  const ids: string[] = [], storage = new Map<string, string>();
  const first = make(async (request: { operationId: string }) => { ids.push(request.operationId); throw new TypeError('Fixture offline'); }, storage);
  await first.callback(item, 'SESSION', 'BOOK');
  assert.equal(storage.size, 1);
  assert.equal(first.messages.some(m => /בהצלחה/.test(m.text)), false);
  assert.equal(first.messages.at(-1)!.type, 'error');
  const second = make(async (request: { operationId: string }) => { ids.push(request.operationId); return { id: request.operationId, status: 'REGISTERED' }; }, storage);
  await second.callback(item, 'SESSION', 'BOOK');
  assert.equal(ids[0], ids[1]); assert.equal(storage.size, 0);
});

test('validation rejection is shown explicitly and never converted to success', async () => {
  const ui = make(async () => { throw Object.assign(new Error('האימון אינו מתאים למנוי'), { status: 422 }); });
  await ui.callback(item, 'SESSION', 'BOOK');
  assert.equal(ui.storage.size, 0);
  assert.equal(ui.messages.some(m => /בהצלחה/.test(m.text)), false);
  assert.match(ui.messages.at(-1)!.text, /אינו מתאים/);
});

test('authoritative App handler does not apply optimistic roster state', async () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const a = app.indexOf('  const changeBooking ='), b = app.indexOf('\n  useEffect(', a);
  assert.ok(a > 0 && b > a);
  const body = ts.transpileModule(app.slice(a, b) + '\nreturn changeBooking;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let release!: Function; const applied: unknown[] = [];
  const deferred = new Promise(resolve => { release = resolve; });
  const ref = (current: unknown) => ({ current });
  const deps = { calendarBookingBusyRef: ref(false), savingClubStateRef: ref(false), localEditsPendingRef: ref(false),
    localClubStateRef: ref({}), pendingClubStateRef: ref(null), programSaveBlockedRef: ref(false),
    flushPendingClubState: async () => {}, lastSyncedClubStateRef: ref({}), localEditVersionRef: ref(0),
    saveCalendarBooking: () => deferred, preserveCalendarBookings: (_a: unknown, b: unknown) => b,
    rebaseClubStateAfterConflict: () => { throw new Error('No local edit expected'); }, applyServerPayload: (...values: unknown[]) => applied.push(values) };
  const callback = new Function(...Object.keys(deps), body)(...Object.values(deps));
  const pending = callback({}); await Promise.resolve();
  assert.equal(applied.length, 0);
  release({ receipt: { status: 'REGISTERED' }, state: { payload: { sessions: ['server-confirmed'] }, revision: 2 } });
  await pending;
  assert.deepEqual(applied, [[{ sessions: ['server-confirmed'] }, 2]]);
});
