import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingDayLabel } from '../shared/booking-day-label.js';

test('daily calendar count explicitly describes displayed options, never bookings', () => {
  assert.equal(bookingDayLabel(1), 'אימון אחד מוצג');
  assert.equal(bookingDayLabel(2), '2 אימונים מוצגים');
  assert.equal(bookingDayLabel(12), '12 אימונים מוצגים');
  assert.equal(bookingDayLabel(0), '0 אימונים מוצגים');
});
