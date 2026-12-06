import test from 'node:test';
import assert from 'node:assert/strict';
import { restrictStaffToCalendar } from './staffPermissions';
import { UserRole, type User } from '../types';

const manager = { id: 'manager', role: UserRole.MANAGER } as User;
const trainee = { id: 'trainee', role: UserRole.TRAINEE, name: 'Or', phone: '0500000000', email: 'shared@example.test', membershipExpiry: '2099-01-01' } as User;
const staff = { ...trainee, id: 'staff', role: UserRole.COACH, username: 'Or coach' };
const users = [manager, trainee, staff];
test('restricting a staff account preserves trainee, contacts, username and all unrelated users', () => {
  const result = restrictStaffToCalendar(users, manager, staff.id);
  assert.equal(result[1], trainee); assert.equal(result[0], manager);
  assert.deepEqual(result[2], { ...staff, role: UserRole.CALENDAR_VIEWER });
  assert.equal(users[2].role, UserRole.COACH, 'input state is not mutated');
});
test('staff restriction cannot target a trainee or be performed by non-managers', () => {
  assert.throws(() => restrictStaffToCalendar(users, manager, trainee.id));
  assert.throws(() => restrictStaffToCalendar(users, manager, manager.id));
  assert.throws(() => restrictStaffToCalendar(users, staff, staff.id));
});
