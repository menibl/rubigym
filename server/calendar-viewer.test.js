import test from 'node:test';
import assert from 'node:assert/strict';
import { accountFromUser, hashPassword, mergePayloadForUser, payloadForUser } from './auth.js';
import worker from './index.js';

const viewer = { id: 'viewer', name: 'Calendar observer', username: 'calendar-observer', role: 'CALENDAR_VIEWER' };
const payload = {
  users: [viewer, { id: 'trainee', name: 'Registered person', role: 'TRAINEE', phone: 'private-phone',
    healthDeclarationAnswers: { private: 'YES' }, membershipExpiry: '2099-01-01' },
  { id: 'unregistered', name: 'Not needed', role: 'TRAINEE' }],
  sessions: [{ id: 'session', title: 'Group', date: '2099-01-01', time: '20:00', registeredUsers: ['trainee'],
    waitlistUsers: [], pricePerSession: 500, personalBooking: { payerId: 'private' } }],
  openGymSessions: [{ id: 'gym', date: '2099-01-01', timeSlot: '20:00 - 21:00', registeredUsers: ['trainee'], waitlistUsers: [] }],
  payments: [{ id: 'private-payment', amount: 100 }], settings: { privateSecret: 'private-value' },
  recurringCheckouts: [{ private: true }], futurePrivateField: 'must-not-leak', messages: [{ private: true }]
};

test('viewer receives only calendar fields and registrant names, including future-field isolation', () => {
  const visible = payloadForUser(payload, viewer.id, viewer.role);
  assert.deepEqual(visible.users.map(user => user.id), ['viewer', 'trainee']);
  assert.equal(visible.users[1].name, 'Registered person');
  for (const secret of ['private-phone', 'healthDeclarationAnswers', 'membershipExpiry', 'pricePerSession',
    'personalBooking', 'private-payment', 'private-value', 'recurringCheckouts', 'futurePrivateField']) {
    assert.equal(JSON.stringify(visible).includes(secret), false, secret);
  }
  assert.equal(mergePayloadForUser(payload, { users: [], sessions: [], payments: [] }, viewer.id, viewer.role), payload);
  assert.equal(payloadForUser(payload, 'manager', 'MANAGER').payments[0].amount, 100);
});

test('viewer account credentials do not index phone/email and preserve the trainee account', async () => {
  const account = await accountFromUser('baly-wellness', { ...viewer, email: 'ignored@example.test', phone: '0501234567' }, 'fixture-password');
  assert.equal(account.username, 'calendar-observer');
  assert.equal(account.email, ''); assert.equal(account.phone, '');
  assert.equal(account.profile.email, 'ignored@example.test');
  assert.equal(account.profile.phone, '0501234567');
  assert.equal(payload.users[1].role, 'TRAINEE');
});

function fixture() {
  let writes = 0;
  return {
    get writes() { return writes; },
    store: {
      getSession: async () => ({ club_id: 'baly-wellness', user_id: viewer.id }),
      getAccount: async () => ({ user_id: viewer.id, role: viewer.role, profile: viewer }),
      getClubState: async () => ({ payload, revision: 8 }),
      putClubState: async () => { writes++; throw new Error('No writes permitted'); },
      upsertAccount: async () => { writes++; throw new Error('No writes permitted'); }
    }
  };
}

test('authenticated viewer reads authoritative calendar via state endpoint', async () => {
  const f = fixture();
  const response = await worker.fetch(new Request('https://club.test/api/state', { headers: { Cookie: 'baly_session=fixture' } }), { STATE_STORE: f.store });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.payload.openGymSessions[0].registeredUsers[0], 'trainee');
  assert.deepEqual(data.payload.payments, []);
  assert.equal(f.writes, 0);
});

for (const [method, path] of [
  ['PUT', '/api/state'], ['PUT', '/api/auth/password'], ['POST', '/api/admin/trainee-username'],
  ['POST', '/api/membership/freeze'], ['POST', '/api/payments/rivhit/create'],
  ['POST', '/api/payments/rivhit/verify'], ['POST', '/api/payments/rivhit/checkout-recovery'],
  ...['status', 'create', 'verify', 'cancel'].map(action => ['POST', `/api/payments/rivhit/family-split/${action}`])
]) test(`viewer cannot mutate or use financial route: ${method} ${path}`, async () => {
  const f = fixture();
  const response = await worker.fetch(new Request(`https://club.test${path}`, {
    method, headers: { Cookie: 'baly_session=fixture', Origin: 'https://club.test' }, body: '{}'
  }), { STATE_STORE: f.store });
    assert.ok([401, 403].includes(response.status), `unexpected status ${response.status}`);
  assert.equal(f.writes, 0);
});

test('viewer password login accepts username only, not an email alias', async () => {
  const f = fixture(); let sessions = 0;
  const account = { user_id: viewer.id, role: viewer.role, username_normalized: viewer.username,
    password_hash: await hashPassword('fixture-password'), profile: viewer };
  f.store.getAccountsByLogin = async () => [account];
  f.store.createSession = async () => { sessions++; };
  for (const [login, expected] of [[viewer.username, 200], ['alias@example.test', 401], ['0501234567', 401]]) {
    const response = await worker.fetch(new Request('https://club.test/api/auth/login', {
      method: 'POST', body: JSON.stringify({ login, password: 'fixture-password' })
    }), { STATE_STORE: f.store });
    assert.equal(response.status, expected);
  }
  assert.equal(sessions, 1);
});

test('viewer cannot request or complete phone authentication even with legacy contact indexes', async () => {
  const f = fixture(); f.store.getAccountByLogin = async () => ({ role: viewer.role });
  for (const path of ['request-phone-code', 'phone-login']) {
    const response = await worker.fetch(new Request(`https://club.test/api/auth/${path}`, {
      method: 'POST', body: JSON.stringify({ phone: '0501234567', purpose: 'LOGIN', otp: '123456' })
    }), { STATE_STORE: f.store });
    assert.equal(response.status, 403);
  }
});

test('shared viewer contact does not make existing trainee phone lookup ambiguous', async () => {
  const shared={email:'same@example.test',phone:'0501234567'};
  const trainee={id:'or-trainee',name:'Or Eitan',role:'TRAINEE',...shared};
  let challenges=0;
  const response=await worker.fetch(new Request('https://club.test/api/auth/request-phone-code',{
    method:'POST',body:JSON.stringify({phone:shared.phone,purpose:'LOGIN'})
  }),{SMS_TEST_MODE:'true',SMS_OTP_SIGNING_SECRET:'isolated-fixture-secret-at-least-32-characters',STATE_STORE:{
    // Also covers a trainee whose phone account index has not been created yet.
    getAccountByLogin:async()=>null,
    getClubState:async()=>({payload:{users:[{...viewer,...shared},trainee]},revision:1}),
    getOtpRequestStats:async()=>({requestsLastHour:0,lastRequestedAt:null}),
    createOtpChallenge:async()=>{challenges++;}
  }});
  assert.equal(response.status,202,await response.text());
  assert.equal(challenges,1);
});
