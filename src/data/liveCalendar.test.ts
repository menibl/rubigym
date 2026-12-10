import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarFeedStore } from './liveCalendar';
test('calendar refresh is independent of club autosave; unchanged responses retain roster and failed polls stay visible', async () => {
  let calls = 0;
  const seen: (number | undefined)[] = [];
  const store = createCalendarFeedStore(async revision => {
    seen.push(revision); calls++;
    if (calls === 3) throw new Error('Fixture offline');
    return calls === 1 ? { revision: 8, serverTime: '2026-12-10T18:00Z', sessions: [], openGymSessions: [], users: [] }
      : { revision: 8, unchanged: true, serverTime: '2026-12-10T18:00:03Z' };
  }, () => true, 100000);
  const unsubscribe = store.subscribe(() => {});
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    await store.refresh(); assert.deepEqual(seen, [undefined, 8]); assert.deepEqual(store.getSnapshot().feed!.sessions, []);
    await store.refresh(); assert.equal(store.getSnapshot().error, 'Fixture offline'); assert.equal(store.getSnapshot().feed!.revision, 8);
  } finally { unsubscribe(); }
  assert.equal(store.getSnapshot().feed, null);
});
test('hidden tabs pause polling; explicit refresh works and concurrent requests never overlap', async () => {
  let resolve!: (value: { revision: number; serverTime: string }) => void, calls = 0;
  const store = createCalendarFeedStore(() => { calls++; return new Promise(r => { resolve = r; }); }, () => false, 100000);
  const unsubscribe = store.subscribe(() => {});
  try {
    assert.equal(calls, 0);
    const pending = store.refresh(); await store.refresh(); assert.equal(calls, 1);
    resolve({ revision: 1, serverTime: '2026-12-10T18:00Z' }); await pending;
    assert.equal(store.getSnapshot().feed!.revision, 1);
  } finally { unsubscribe(); }
});
