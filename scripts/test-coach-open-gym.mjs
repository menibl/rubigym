import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// Exercise the actual regular-coach component, not just CalendarViewer. All
// records below are synthetic; rendering must not invoke callbacks or HTTP.
let networkCalls = 0, writes = 0;
globalThis.fetch = async () => { networkCalls++; throw new Error('HTTP forbidden'); };
globalThis.window = { location: { origin: 'https://fixture.invalid' } };
globalThis.localStorage = { getItem: () => null, setItem: () => { throw new Error('Storage write forbidden'); } };
const result = await build({
  stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
    import {CoachTrainingMode} from './src/components/CoachTrainingMode';
    export const render=props=>renderToStaticMarkup(React.createElement(CoachTrainingMode,props));`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'es2022', external: ['react', 'react-dom/server'],
  define: { 'import.meta.env': JSON.stringify({ VITE_APP_MODE: 'demo', BASE_URL: '/' }) }
});
const module = { exports: {} };
new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const key = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const today = new Date(), sunday = new Date(today); sunday.setDate(sunday.getDate() - sunday.getDay());
const registered = Array.from({ length: 5 }, (_, index) => `fixture-${index}`);
const users = registered.map((id, index) => ({ id, name: `Fixture Name ${index}`, role: 'TRAINEE' }));
const gym = Array.from({ length: 7 }, (_, index) => {
  const day = new Date(sunday); day.setDate(day.getDate() + index);
  return { id: `gym-${index}`, date: key(day), timeSlot: `05:${String(index).padStart(2, '0')} - 06:00`, maxParticipants: 15,
    registeredUsers: [registered[index % 5]], waitlistUsers: [] };
});
const session = { id: 'group', title: 'Fixture Group', date: key(today), time: '18:00', durationMinutes: 60,
  coachId: 'other-coach', coachName: 'Other coach', maxParticipants: 15, registeredUsers: registered, waitlistUsers: [],
  assignedGroupWorkoutProgramId: 'program' };
const program = { id: 'program', sessionId: session.id, title: 'Fixture Program', mode: 'ROTATING_GROUPS', status: 'DRAFT',
  exercises: [], stations: [{ id: 'station', exercises: [] }], participants: registered.slice(0, 4).map(id => ({ id, name: id, groupIndex: 0 })) };
const props = { activeUser: { id: 'regular-coach', role: 'COACH', name: 'Fixture Coach' }, users,
  sessions: [session], openGymSessions: gym, workoutPlans: [], groupWorkoutPrograms: [program],
  onUpdateSessions: () => writes++, onUpdateWorkoutPlans: () => writes++, onUpdateGroupWorkoutPrograms: () => writes++, onOpenProgram: () => writes++ };
const snapshot = JSON.stringify(props);
const week = module.exports.render(props);
for (const text of ['אימונים אישיים', 'אימונים קבוצתיים', 'Open Gym', 'לוח שבועי נוסף', 'יומן אימונים שבועי', 'כל השבוע', 'Fixture Group', 'Fixture Name 4']) assert.ok(week.includes(text), text);
assert.ok(!week.includes('5 נרשמים מהיומן'), 'rich program controls stay collapsed until a category is selected');
for (const slot of gym) assert.ok(week.includes(slot.timeSlot), 'regular COACH receives every day of Open Gym, even for other coaches/off-hours');
const day = module.exports.render({ ...props, initialScheduleView: 'DAY' });
assert.ok(day.includes('Open Gym')); assert.ok(day.includes(gym[today.getDay()].timeSlot));
assert.ok(day.includes(users[today.getDay() % 5].name));
assert.equal(JSON.stringify(props), snapshot); assert.equal(writes, 0); assert.equal(networkCalls, 0);
// Both real entry points must pass the data to the component (training and
// assignment). This assertion catches the wiring omission that caused this bug.
const dashboard = readFileSync('src/components/CoachDashboard.tsx', 'utf8');
const calls = [...dashboard.matchAll(/<CoachTrainingMode\b[\s\S]*?\/>/g)];
assert.equal(calls.length, 2);
for (const [call] of calls) assert.ok(call.includes('openGymSessions={openGymSessions}'));
console.log('PASS: regular-coach entry wiring, three collapsed categories plus optional weekly Open Gym/names, no data/permission mutations or network.');
