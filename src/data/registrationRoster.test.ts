import test from 'node:test';
import assert from 'node:assert/strict';
import { assignRosterGroup, registrationRoster } from './registrationRoster';
import type { GroupWorkoutParticipant, GroupWorkoutProgram, User } from '../types';

test('five current registrations are shown even when the saved workout contains only four assignments', () => {
  const ids = ['one', 'two', 'three', 'four', 'late'];
  const users = ids.map(id => ({ id, name: `Name ${id}` })) as User[];
  const saved = ids.slice(0, 4).map((id, index) => ({ id, name: `Old ${id}`, groupIndex: index % 2 }));
  const snapshot = JSON.stringify({ ids, users, saved });
  const rows = registrationRoster(ids, users, saved);
  assert.equal(rows.length, 5); assert.equal(rows[4].name, 'Name late'); assert.equal(rows[4].groupIndex, undefined);
  assert.deepEqual(rows.slice(0, 4).map(row => row.groupIndex), [0, 1, 0, 1]);
  assert.equal(JSON.stringify({ ids, users, saved }), snapshot, 'rendering never changes registration or program data');
});

test('unknown profiles, removed registrations and duplicate IDs are not silently hidden', () => {
  const saved = [{ id: 'cancelled', name: 'Cancelled', groupIndex: 1 }] as GroupWorkoutParticipant[];
  const rows = registrationRoster(['unknown', 'known', 'known'], [{ id: 'known', name: 'Known' }] as User[], saved);
  assert.equal(rows.length, 3); assert.match(rows[0].name, /אינם זמינים/);
  assert.equal(rows[1].duplicate, false); assert.equal(rows[2].duplicate, true);
  assert.equal(rows.some(row => row.id === 'cancelled'), false);
});

test('explicit assignment adds only the late registrant and preserves other saved groups without modifying bookings', () => {
  const ids = ['first', 'late'];
  const program = { id: 'program', stations: [{ id: 's1' }, { id: 's2' }],
    participants: [{ id: 'first', name: 'First', groupIndex: 1 }], participantCount: 1 } as GroupWorkoutProgram;
  const users = [{ id: 'late', name: 'Late' }] as User[];
  const next = assignRosterGroup(program, ids, users, 'late', 0);
  assert.deepEqual(next.participants, [...program.participants, { id: 'late', name: 'Late', groupIndex: 0 }]);
  assert.equal(next.participantCount, 2); assert.equal(program.participantCount, 1);
  assert.deepEqual(ids, ['first', 'late']);
  assert.equal(assignRosterGroup(program, ids, users, 'not-registered', 0), program);
  assert.equal(assignRosterGroup(program, ids, users, 'late', 99), program);
});
