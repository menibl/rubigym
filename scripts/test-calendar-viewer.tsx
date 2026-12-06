import React from 'react';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarViewer } from '../src/components/CalendarViewer';
import { User, UserRole, TrainingSession, OpenGymSession } from '../src/types';

const key = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
const date = key(new Date());
const user = { id: 'viewer', name: 'אור איתן', role: UserRole.CALENDAR_VIEWER } as User;
const trainee = { id: 'trainee', name: 'נרשם לדוגמה' } as User;
const props = { user, users: [user, trainee], onLogout() {},
  sessions: [{ id: 'group', title: 'אימון קבוצתי', date, time: '19:00', maxParticipants: 10,
    registeredUsers: ['trainee'], waitlistUsers: [] }] as TrainingSession[],
  openGymSessions: [{ id: 'gym', date, timeSlot: '20:00 - 21:00', maxParticipants: 15,
    registeredUsers: ['trainee'], waitlistUsers: [] },
  { id: 'cancelled', date, timeSlot: '22:00 - 23:00', excludedDates: [date],
    registeredUsers: ['trainee'], waitlistUsers: [] }] as OpenGymSession[] };
const html = renderToStaticMarkup(<CalendarViewer {...props} />);
for (const text of ['צפייה בלבד', 'Open Gym', 'אימון קבוצתי', 'נרשם לדוגמה', 'כל השבוע', 'יציאה']) assert.ok(html.includes(text), text);
assert.ok(!html.includes('22:00 - 23:00'));
for (const text of ['עריכה', 'סליקה', 'ביטול הרשמה', 'מחיקה', 'תשלום']) assert.ok(!html.includes(text), text);
for (const text of ['הוסף אימון', 'תכנון / עריכה', 'שיבוץ מהיר לקבוצות']) assert.ok(!html.includes(text), text);
const sunday = new Date(); sunday.setDate(sunday.getDate() - sunday.getDay());
const weekGym = Array.from({ length: 7 }, (_, index) => {
  const day = new Date(sunday); day.setDate(day.getDate() + index);
  return { ...props.openGymSessions[0], id: `gym-${index}`, date: key(day), timeSlot: `05:${String(index).padStart(2, '0')} - 06:00` };
});
const weekHtml = renderToStaticMarkup(<CalendarViewer {...props} sessions={[]} openGymSessions={weekGym} />);
for (const item of weekGym) assert.ok(weekHtml.includes(item.timeSlot), 'all seven days and off-hours Open Gym slots are shown');
assert.equal((weekHtml.match(/aria-label="שמות הנרשמים"/g) || []).length, 7);
console.log('Calendar viewer checks passed: all seven days, Open Gym + group names, off-hours, cancellations, no mutation controls.');
