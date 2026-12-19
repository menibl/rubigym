// Isolated HTTP/client/PostgreSQL regression and transfer-size check. Never
// starts application schedulers, reads env files, or contacts external services.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import pg from 'pg';
import { createDatabaseStore } from '../server/database.js';
import { createAuthenticatedSession } from '../server/auth.js';
import worker from '../server/index.js';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const [portArg, optIn] = process.argv.slice(2);
assert.equal(optIn, '--isolated-postgres');
const port = Number(portArg);
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536);
const database = `gymflow_loading_${Date.now()}`;
const connection = name => ({ host: '127.0.0.1', port, user: 'gymflow_test', database: name, ssl: false });
const admin = new pg.Client(connection('postgres'));
await admin.connect();
assert.equal(admin.connectionParameters.host, '127.0.0.1');
const identity = (await admin.query('SELECT current_user AS role,version()')).rows[0];
assert.equal(identity.role, 'gymflow_test'); assert.match(identity.version, /PostgreSQL 17\./);
await admin.query(`CREATE DATABASE "${database}"`);
await admin.end();
const store = await createDatabaseStore(`postgresql://gymflow_test@127.0.0.1:${port}/${database}`, 'false');
const clubId = 'isolated-loading';
let fullReads = 0, externalAttempts = 0, requests = 0, cookie, lastBytes = 0, origin, legacyBootstrap = false;
const previousWindow = globalThis.window;
const countedStore = { ...store, getClubState: async (...args) => { fullReads++; return store.getClubState(...args); } };
const env = { CLUB_ID: clubId, STATE_STORE: countedStore };
const originalFetch = globalThis.fetch;
const server = createServer(async (req, res) => {
  try {
    if (legacyBootstrap && req.url === '/api/bootstrap') { res.writeHead(404,{'Content-Type':'application/json'}); res.end('{}'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const response = await worker.fetch(new Request(origin + req.url, {
      method: req.method, headers: req.headers,
      ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {})
    }), env);
    const body = Buffer.from(await response.arrayBuffer()); lastBytes = body.length;
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(body);
  } catch { res.writeHead(500); res.end('Isolated loading test failed'); }
});
try {
  const manager = { id: 'manager', name: 'Fixture Manager', username: 'fixture-manager', role: 'MANAGER' };
  const trainee = { id: 'trainee', name: 'Fixture Trainee', username: 'fixture-trainee', role: 'TRAINEE' };
  const payload = { users: [manager, trainee], settings: { membershipPlans: [] }, sessions: [], openGymSessions: [],
    payments: [], messages: [], workoutPlans: [], groupWorkoutPrograms: [],
    coachPdfDocuments: [{ id: 'large-fixture', text: 'x'.repeat(4 * 1024 * 1024) }] };
  await store.putClubState(clubId, payload, 0);
  for (const user of [manager, trainee]) await store.upsertAccount({ clubId, userId: user.id,
    username: user.username, role: user.role, passwordHash: 'fixture-disabled', profile: user });
  const remote=(agent,remove=false)=>store.updateRemotePermission(clubId,trainee.id,agent,manager.id,remove);
  assert.equal(await store.updateRemotePermission(clubId,trainee.id,'claude',trainee.id,false),undefined);
  const [claude,dot]=await Promise.all([remote('claude'),remote('dot')]);
  assert.notEqual(claude.link,dot.link);
  assert.equal((await store.remotePermissions(clubId,trainee.id)).length,2);
  assert.equal(await remote('claude'),undefined);
  await remote('claude',true);
  assert.equal(await store.remoteLink(clubId,claude.link),undefined);
  assert.equal((await store.remoteLink(clubId,dot.link)).trainee,trainee.id);
  await remote('dot',true);
  const setAccess = (rev,id,actor=manager.id) => store.setConnectAccess(clubId,'switch01',rev,id,actor);
  assert.equal((await store.getConnectAccess(clubId)).revision,0);
  assert.equal(await setAccess(0,manager.id),undefined);
  assert.equal(await setAccess(0,trainee.id,trainee.id),undefined);
  const concurrent = await Promise.all([setAccess(0,trainee.id),setAccess(0,trainee.id)]);
  assert.equal(concurrent.filter(Boolean).length,1);
  assert.equal((await store.getConnectAccess(clubId)).trainee,trainee.id);
  assert.equal((await setAccess(1,null)).trainee,null);
  assert.equal(await setAccess(1,trainee.id),undefined);
  assert.equal((await store.getConnectAccess(clubId)).trainee,null);
  const enableBooking=rev=>store.setConnectAccess(clubId,'switch01',rev,trainee.id,manager.id,true);
  assert.equal(await enableBooking(2),undefined);
  assert.equal((await setAccess(2,trainee.id)).revision,3);
  assert.equal((await enableBooking(3)).booking,true);
  assert.equal((await store.getConnectAccess(clubId)).booking,true);
  assert.equal((await setAccess(4,null)).revision,5);
  assert.ok(!(await store.getConnectAccess(clubId)).booking);
  const managerSession = await createAuthenticatedSession(store, clubId, manager.id);
  const traineeSession = await createAuthenticatedSession(store, clubId, trainee.id);
  cookie = managerSession.cookie;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  globalThis.window = {location:{origin,pathname:'/',hostname:'127.0.0.1',href:origin+'/'}};
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || input.href);
    if (url.origin !== origin) { externalAttempts++; throw new Error('External requests forbidden'); }
    requests++;
    return originalFetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), Cookie: cookie } });
  };
  const bundle = await build({ stdin: { contents: `export {getAppBootstrap,getClubState,getClubStateIfChanged,getServerSession,saveClubState} from './src/data/clubServer.ts';`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)) }, bundle: true, write: false, format: 'esm', platform: 'browser',
    define: { '__CONVERSATION_PROTOTYPE__': 'false', '__CHAT_ORIGINAL_TEST__': 'false', '__PRODUCTION_CHAT__': 'true',
      'import.meta.env': JSON.stringify({ VITE_APP_MODE: 'server', VITE_API_URL: origin }) } });
  const client = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  // Projection must match canonical data, including false/null flags and scope.
  const access = await store.getClubStateAccess(clubId, trainee.id);
  assert.equal(access.user_exists, true); assert.equal(Number(access.revision), 1);
  assert.equal((await store.getClubStateAccess(clubId, 'missing')).user_exists, false);
  assert.equal(await store.getClubStateAccess('missing-club', trainee.id), null);
  assert.deepEqual(await store.getClubSettings(clubId), payload.settings);
  const beforeBootstrap = {requests,fullReads};
  const bootstrap = await client.getAppBootstrap();
  assert.equal(bootstrap.user.id,manager.id); assert.equal(bootstrap.state.revision,'1');
  assert.equal(requests-beforeBootstrap.requests,1); assert.equal(fullReads-beforeBootstrap.fullReads,1);
  legacyBootstrap = true;
  const beforeFallback = {requests,fullReads};
  const fallback = await client.getAppBootstrap();
  assert.equal(fallback.user.id,manager.id); assert.equal(fallback.state.revision,bootstrap.state.revision);
  assert.equal(requests-beforeFallback.requests,4); // Unsupported bootstrap plus the three original reads.
  assert.equal(fullReads-beforeFallback.fullReads,2);
  legacyBootstrap = false;
  const beforeSession = fullReads;
  const session = await client.getServerSession();
  assert.equal(session.user.id, manager.id); assert.equal(fullReads-beforeSession, 1);
  const initial = await client.getClubState(); const fullBytes = lastBytes;
  assert.equal(initial.payload.coachPdfDocuments[0].text.length, 4 * 1024 * 1024);
  const beforePoll = fullReads;
  for (let i = 0; i < 10; i++) assert.equal(await client.getClubStateIfChanged(initial.revision), null);
  const pollBytes = lastBytes;
  const unchangedFullReads = fullReads - beforePoll;
  assert.equal(unchangedFullReads, 0); assert.ok(pollBytes < 100);
  assert.ok(pollBytes < fullBytes / 1000);
  assert.equal((await store.getClubState(clubId)).revision, initial.revision);
  // A booking/payment committed elsewhere must be seen on the next poll.
  const next = { ...initial.payload, openGymSessions: [{ id: 'slot', registeredUsers: [trainee.id] }],
    payments: [{ id: 'paid-fixture', traineeId: trainee.id, status: 'PAID', amount: 280 }] };
  await store.putClubState(clubId, next, initial.revision);
  cookie = traineeSession.cookie;
  const changed = await client.getClubStateIfChanged(initial.revision);
  assert.equal(Number(changed.revision), Number(initial.revision) + 1);
  assert.deepEqual(changed.payload.openGymSessions, next.openGymSessions);
  assert.deepEqual(changed.payload.payments, next.payments);
  assert.deepEqual(changed.payload.coachPdfDocuments, []);
  assert.equal(await client.getClubStateIfChanged(changed.revision), null);
  // No cached revision is used for conflict recovery or writes.
  cookie = managerSession.cookie;
  await assert.rejects(client.saveClubState(initial.payload, initial.revision, initial.payload), e => e.status === 409);
  const latest = await client.getClubState();
  const result = await client.saveClubState({ ...latest.payload, settings: { ...latest.payload.settings, fixtureNote: 'saved' } }, latest.revision, latest.payload);
  const afterSave = await client.getClubState();
  assert.equal(Number(afterSave.revision), Number(result.revision));
  assert.deepEqual(afterSave.payload.openGymSessions, next.openGymSessions);
  assert.deepEqual(afterSave.payload.payments, next.payments);
  // Incomplete/revoked sessions are checked even for an exact revision.
  await store.putClubState(clubId, { ...afterSave.payload, users: [manager, { ...trainee, registrationIncomplete: true }] }, afterSave.revision);
  cookie = traineeSession.cookie;
  const incomplete = await store.getClubStateAccess(clubId, trainee.id);
  assert.equal(await setAccess(2,trainee.id),undefined);
  assert.equal(incomplete.registration_incomplete, true);
  await assert.rejects(client.getClubStateIfChanged(Number(incomplete.revision)), e => e.status === 401);
  await store.deleteSession(createHash('sha256').update(managerSession.token).digest('hex'));
  cookie = managerSession.cookie;
  await assert.rejects(client.getClubStateIfChanged(Number(incomplete.revision)), e => e.status === 401);
  assert.equal(externalAttempts, 0);
  console.log(JSON.stringify({ passed: true, fullBytes, unchangedPollBytes: pollBytes, unchangedPollFullReads: unchangedFullReads,
    requests, externalAttempts, realCharges: 0, realSms: 0 }));
} finally {
  globalThis.fetch = originalFetch;
  globalThis.window = previousWindow;
  await new Promise(resolve => server.close(resolve));
  await store.close();
  const cleanup = new pg.Client(connection('postgres')); await cleanup.connect();
  assert.match(database, /^gymflow_loading_\d+$/);
  await cleanup.query(`DROP DATABASE "${database}"`); await cleanup.end();
}
