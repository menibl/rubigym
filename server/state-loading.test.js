import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index.js';

test('request identity stays narrow except the two password-confirmed manager routes',async()=>{
  for(const [path,method,hash] of [['/api/state?sinceRevision=7','GET',false],
    ['/api/admin/delete-user','POST',true],['/api/payments/rivhit/admin/stuck-checkout-release','POST',true]]){
    const f=fixture();let called=false;
    f.store.getAccount=async()=>{throw new Error('Full account read forbidden in this request');};
    f.store.getRequestAccount=async(club,user,includeHash)=>{
      called=true;assert.equal(club,'test');assert.equal(user,'member');assert.equal(includeHash,hash);
      return {user_id:'member',role:'TRAINEE',profile:{registrationIncomplete:false}};
    };
    const response=await worker.fetch(new Request(`https://balywellness.test${path}`,{method,
      headers:{Cookie:'baly_session=fake','Content-Type':'application/json'},...(method==='POST' ? {body:'{}'}:{})}),f.env);
    assert.equal(called,true);assert.equal(response.status,method==='GET' ? 200:403);
  }
});

// In-memory stores and fake sessions only. No production or provider access.
function fixture() {
  let state = { revision: 7, payload: { users: [
    { id: 'member', name: 'Test Member', role: 'TRAINEE' },
    { id: 'other', name: 'Private Member', role: 'TRAINEE' }
  ], settings: {}, payments: [], messages: [], sessions: [], openGymSessions: [] } };
  const counts = { full: 0, access: 0, writes: 0 };
  let authenticated = true;
  const store = {
    async getSession() { return authenticated ? { club_id: 'test', user_id: 'member' } : null; },
    async getAccount() { return { user_id: 'member', role: 'TRAINEE', profile: { id: 'member' } }; },
    async getClubStateAccess(clubId, userId) {
      assert.equal(clubId, 'test'); assert.equal(userId, 'member'); counts.access++;
      const user = state.payload.users.find(u => u.id === userId);
      return { revision: state.revision, user_exists: Boolean(user), registration_incomplete: user?.registrationIncomplete };
    },
    async getClubState() { counts.full++; return structuredClone(state); },
    async putClubState(_club, payload, revision) {
      assert.equal(revision, state.revision); counts.writes++;
      state = { payload, revision: revision + 1 };
      return { revision: state.revision, conflict: false };
    }
  };
  const env = { CLUB_ID: 'test', STATE_STORE: store };
  const get = suffix => worker.fetch(new Request(`https://balywellness.test${suffix}`, { headers: { Cookie: 'baly_session=fake' } }), env);
  return { get, store, env, counts, state: () => state, expire: () => { authenticated = false; } };
}

test('50 concurrent staff readers over 20 rounds skip unchanged snapshots but recheck access', async () => {
  const f = fixture();
  const path = '/api/bookings/calendar-view?sinceRevision=7';
  assert.equal((await f.get(path)).status, 403);
  f.store.getAccount = async () => ({user_id:'member',role:'COACH'});
  let snapshots = 0;
  f.store.getCalendarSnapshot = async () => { snapshots++; return f.state(); };
  for (let i = 0; i < 20; i++) {
    await Promise.all(Array.from({length:50}, async () => {
      const response = await f.get(path);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).unchanged, true);
    }));
  }
  assert.equal(f.counts.access, 1001);
  assert.equal(snapshots, 0);
  f.state().revision++;
  assert.equal((await f.get(path)).status, 200);
  assert.equal(snapshots, 1);
  f.expire();
  assert.equal((await f.get(path)).status, 401);
  assert.equal(f.counts.writes, 0);
});

test('unchanged poll checks fresh authentication/access without loading or writing the club', async () => {
  const f = fixture();
  const response = await f.get('/api/state?sinceRevision=7');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { unchanged: true, revision: 7 });
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(f.counts, { full: 0, access: 1, writes: 0 });
});

test('new revisions return the normal filtered payload including bookings and payments', async () => {
  const f = fixture();
  f.state().payload.openGymSessions.push({ id: 'booking', registeredUsers: ['member'] });
  f.state().payload.payments.push({ id: 'paid', traineeId: 'member', status: 'PAID', amount: 280 });
  const response = await f.get('/api/state?sinceRevision=6');
  const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.revision, 7);
  assert.deepEqual(body.payload.openGymSessions, f.state().payload.openGymSessions);
  assert.deepEqual(body.payload.payments, f.state().payload.payments);
  assert.deepEqual(body.payload.users.map(u => u.id), ['member']);
  assert.equal(f.counts.full, 1); assert.equal(f.counts.writes, 0);
});

test('expired sessions and incomplete registrations cannot use the unchanged fast path', async () => {
  const f = fixture(); f.state().payload.users[0].registrationIncomplete = true;
  assert.equal((await f.get('/api/state?sinceRevision=7')).status, 401);
  f.state().payload.users[0].registrationIncomplete = false; f.expire();
  assert.equal((await f.get('/api/state?sinceRevision=7')).status, 401);
  assert.equal(f.counts.full, 0);
});

test('initial, future and malformed revisions always fetch a full snapshot', async () => {
  for (const suffix of ['', '?sinceRevision=8', '?sinceRevision=abc', '?sinceRevision=-1']) {
    const f = fixture();
    const response = await f.get(`/api/state${suffix}`);
    assert.ok((await response.json()).payload); assert.equal(f.counts.full, 1);
  }
});

test('legacy stores without access projection still work and never skip recovery', async () => {
  const f = fixture(); delete f.store.getClubStateAccess;
  assert.ok((await (await f.get('/api/state?sinceRevision=7')).json()).payload);
  assert.equal(f.counts.full, 2);
});

test('missing user at the same revision still runs account recovery', async () => {
  const f = fixture(); f.state().payload.users.shift();
  f.store.listAccounts = async () => [{ user_id: 'member', role: 'TRAINEE', profile: { id: 'member', name: 'Test Member', role: 'TRAINEE' } }];
  const body = await (await f.get('/api/state?sinceRevision=7')).json();
  assert.ok(body.payload.users.some(u => u.id === 'member'));
  assert.equal(f.counts.writes, 1);
});

test('session restore reads the full state only once and returns the canonical profile', async () => {
  const f = fixture(); f.state().payload.users[0].name = 'Updated Name';
  const response = await f.get('/api/auth/session');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.name, 'Updated Name');
  assert.equal(f.counts.full, 1); assert.equal(f.counts.access, 0);
});

test('bootstrap restores the canonical user and role-filtered state in a single full read', async () => {
  const f = fixture();
  f.store.getClubSettings = async () => { throw new Error('Authenticated bootstrap must reuse snapshot settings'); };
  const response = await f.get('/api/bootstrap');
  const body = await response.json();
  assert.equal(response.status,200); assert.equal(body.config.surface,'app');
  assert.equal(body.user.id,'member'); assert.equal(body.state.revision,7);
  assert.deepEqual(body.state.payload.users.map(u=>u.id),['member']);
  assert.equal(f.counts.full,1); assert.equal(f.counts.writes,0);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
});

test('anonymous, incomplete and marketing bootstrap never disclose club state', async () => {
  const anonymous = fixture(); anonymous.expire();
  anonymous.store.getClubSettings = async () => ({});
  const body = await (await anonymous.get('/api/bootstrap')).json();
  assert.equal(body.user,undefined); assert.equal(body.state,undefined); assert.equal(anonymous.counts.full,0);
  const incomplete = fixture(); incomplete.state().payload.users[0].registrationIncomplete = true;
  const pending = await (await incomplete.get('/api/bootstrap')).json();
  assert.equal(pending.user.registrationIncomplete,true); assert.equal(pending.state,undefined);
  const marketing = fixture(); marketing.env.LANDING_DOMAIN = 'balywellness.test';
  marketing.store.getClubSettings = async () => ({});
  marketing.store.getSession = async () => { throw new Error('Marketing bootstrap must not read a session'); };
  const landing = await (await marketing.get('/api/bootstrap')).json();
  assert.equal(landing.config.surface,'landing'); assert.equal(landing.user,undefined); assert.equal(landing.state,undefined);
  assert.equal(marketing.counts.full,0);
});

test('public landing reads settings only, with the same safe plan/business response', async () => {
  const f = fixture();
  f.store.getClubSettings = async () => ({ membershipPlans: [
    { id: 'OPEN_GYM', label: 'Test', active: true, price: 280, internal: 'private' },
    { id: 'HIDDEN', active: false, price: 99 }
  ] });
  const body = await (await f.get('/api/public/landing')).json();
  assert.equal(f.counts.full, 0); assert.equal(body.plans.length, 1);
  assert.equal(body.plans[0].id, 'OPEN_GYM'); assert.equal(body.plans[0].internal, undefined);
});
