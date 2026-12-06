import assert from 'node:assert/strict';
import { build } from 'esbuild';

// In-memory demo only: no browser profile, real account, HTTP, SMS or DB access.
const memory = new Map(); let failStateWrite = false; let networkCalls = 0;
globalThis.localStorage = {
  getItem: key => memory.get(key) ?? null,
  setItem(key, value) { if (failStateWrite && key === 'baly_pages_demo_state_v1') throw new Error('fixture-quota'); memory.set(key, value); },
  removeItem: key => memory.delete(key)
};
globalThis.window = { location: { origin: 'https://menibl.github.io', hostname: 'menibl.github.io', search: '', pathname: '/rubigym/' } };
globalThis.fetch = async () => { networkCalls++; throw new Error('Network forbidden in this test'); };
async function client(mode) {
  const result = await build({
    stdin: { contents: `export * from './src/data/clubServer.ts'; export {createDemoVerifier,checkDemoVerifier,validDemoVerifier} from './src/prototype/demoAccount.ts';`, resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022',
    define: { 'import.meta.env': JSON.stringify({ VITE_APP_MODE: mode, VITE_DEMO_MANAGER_PASSWORD: 'FixtureManagerOnly123!' }),
      __CONVERSATION_PROTOTYPE__: 'false', __CHAT_ORIGINAL_TEST__: 'false', __PRODUCTION_CHAT__: 'false' }
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const api = await client('demo');
const stateKey = 'baly_pages_demo_state_v1', passwordsKey = 'baly_pages_demo_passwords_v1';
const manager = { id: 'user-robi', name: 'Fixture Manager', username: 'fixture-manager', role: 'MANAGER' };
const trainee = { id: 'trainee', name: 'Fixture Person', username: 'fixture-trainee', role: 'TRAINEE',
  email: 'shared@example.test', phone: '0500000000', membershipExpiry: '2099-01-01' };
const legacy = { id: 'legacy-viewer', name: trainee.name, username: 'legacy-staff', role: 'CALENDAR_VIEWER',
  email: trainee.email, phone: trainee.phone, password: 'LegacyFixtureOnly123!' };
const initial = { revision: 1, payload: { users: [manager, trainee, legacy], sessions: [], openGymSessions: [],
  workoutPlans: [], groupWorkoutPrograms: [], messages: [], attendanceLogs: [], payments: [{ id: 'fixture-payment', amount: 5 }], settings: {} } };
memory.set(stateKey, JSON.stringify(initial));
const traineeVerifier = await api.createDemoVerifier('FixtureTraineeOnly123!');
memory.set(passwordsKey, JSON.stringify({ trainee: traineeVerifier }));
await api.loginWithPassword(manager.username, 'FixtureManagerOnly123!');
let state = await api.getClubState();
assert.equal('password' in state.payload.users.find(user => user.id === legacy.id), false, 'legacy plaintext is not hydrated');
const viewer = { ...legacy, id: 'new-viewer', username: 'Fixture Person Coach', password: 'FixtureViewerOnly123!' };
const coach = { id: 'new-coach', name: 'Fixture Coach', username: 'full-coach', role: 'COACH', password: 'FixtureCoachOnly123!' };
await api.saveClubState({ ...state.payload, users: [viewer, coach, ...state.payload.users] }, state.revision, state.payload);
const persisted = JSON.parse(memory.get(stateKey));
assert.equal(JSON.stringify(persisted).includes('password'), false, 'no plaintext or hashes in profiles');
assert.deepEqual(persisted.payload.users.find(user => user.id === trainee.id), trainee);
assert.deepEqual(persisted.payload.payments, initial.payload.payments);
let credentials = JSON.parse(memory.get(passwordsKey));
assert.equal(credentials.trainee, traineeVerifier);
assert.ok(api.validDemoVerifier(credentials[viewer.id]));
assert.ok(api.validDemoVerifier(credentials[coach.id]));
assert.equal((await api.loginWithPassword(coach.username, 'FixtureCoachOnly123!')).user.role, 'COACH');
await assert.rejects(api.resetDemoStaffPassword(viewer.id, 'ForbiddenFixture123!'), /מנהל/);
const coachState = await api.getClubState();
await assert.rejects(api.saveClubState({ ...coachState.payload, users: [{ ...viewer, id: 'forbidden-new' }, ...coachState.payload.users] }, coachState.revision, coachState.payload), /מנהל/);
await api.logoutServerSession();
assert.equal((await api.loginWithPassword(viewer.username, 'FixtureViewerOnly123!')).user.role, 'CALENDAR_VIEWER');
state = await api.getClubState();
assert.deepEqual(state.payload.payments, []);
await assert.rejects(api.saveClubState(state.payload, state.revision), /צפייה/);
await assert.rejects(api.resetDemoStaffPassword(viewer.id, 'ForbiddenFixture123!'), /מנהל/);
await assert.rejects(api.loginWithPassword(viewer.username, 'wrong-fixture-password'));
await assert.rejects(api.loginWithPassword(trainee.email, 'FixtureViewerOnly123!'));
assert.equal((await api.loginWithPassword(trainee.email, 'FixtureTraineeOnly123!')).user.id, trainee.id);
assert.equal((await api.loginWithPhone(trainee.phone, '1111')).user.id, trainee.id);
await api.loginWithPassword(manager.username, 'FixtureManagerOnly123!');
state = await api.getClubState();
const profilesBefore = JSON.stringify(state.payload.users);
await api.resetDemoStaffPassword(legacy.id, 'ResetLegacyFixture123!');
await assert.rejects(api.resetDemoStaffPassword(trainee.id, 'ForbiddenFixture123!'), /מתאמן/);
assert.equal(JSON.stringify((await api.getClubState()).payload.users), profilesBefore);
assert.equal(JSON.parse(memory.get(passwordsKey)).trainee, traineeVerifier);
await api.loginWithPassword(legacy.username, 'ResetLegacyFixture123!');
await api.loginWithPassword(manager.username, 'FixtureManagerOnly123!');
await api.resetDemoStaffPassword(viewer.id, 'NewViewerFixture123!');
await assert.rejects(api.loginWithPassword(viewer.username, 'FixtureViewerOnly123!'));
await api.loginWithPassword(viewer.username, 'NewViewerFixture123!');
await api.loginWithPassword(manager.username, 'FixtureManagerOnly123!');
state = await api.getClubState();
const nextStaff = { ...viewer, id: 'quota-staff', username: 'quota-staff' };
const beforeState = memory.get(stateKey), beforePasswords = memory.get(passwordsKey);
await assert.rejects(api.saveClubState({ ...state.payload, users: [nextStaff, ...state.payload.users] }, state.revision - 1, state.payload), /STATE_CONFLICT/);
assert.equal(memory.get(passwordsKey), beforePasswords);
failStateWrite = true;
await assert.rejects(api.saveClubState({ ...state.payload, users: [nextStaff, ...state.payload.users] }, state.revision, state.payload), /fixture-quota/);
failStateWrite = false;
assert.equal(memory.get(stateKey), beforeState);
assert.equal(memory.get(passwordsKey), beforePasswords, 'credential changes roll back if state fails');
const production = await client('production');
await assert.rejects(production.resetDemoStaffPassword(viewer.id, 'NeverSentFixture123!'), /staging/);
assert.equal(memory.get(passwordsKey), beforePasswords);
assert.equal(networkCalls, 0);
console.log('PASS: demo staff creation, login, legacy reset, role isolation, shared contacts, trainee preservation, conflicts, rollback and production fence; zero network calls.');
