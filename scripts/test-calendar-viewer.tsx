import React from 'react';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarViewer } from '../src/components/CalendarViewer';
import { User, UserRole, TrainingSession, OpenGymSession } from '../src/types';

const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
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
for (const text of ['צפייה בלבד', 'Open Gym', 'אימון קבוצתי', 'נרשם לדוגמה', 'תאריך האימונים', 'יציאה']) assert.ok(html.includes(text), text);
assert.ok(!html.includes('22:00 - 23:00'));
for (const text of ['עריכה', 'סליקה', 'ביטול הרשמה', 'מחיקה', 'תשלום']) assert.ok(!html.includes(text), text);
assert.equal((html.match(/<button/g) || []).length, 1, 'Only logout is an action; registration details use native disclosure');
console.log('Calendar viewer render checks passed (group, Open Gym, roster, cancellation, no mutation controls).');
