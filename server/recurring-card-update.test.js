import test from 'node:test';
import assert from 'node:assert/strict';
import { cardUpdateEnabled, cardUpdateOptions, cardUpdateRequiresRetryConsent, assertCardUpdateOperation, updateRecurringCard } from './recurring-card-update.js';
import { readRecurringContinuation } from './recurring-checkout.js';
import { authorizedCardProof, cardWorkflowKey, recurringBillingProof } from './recurring-card-proof.js';
import { syncRecurringCustomerName } from './recurring-customer-sync.js';
import worker from './index.js';

const seriesId = '11111111-1111-4111-8111-111111111111';
const oldToken = '22222222-2222-4222-8222-222222222222';
const newToken = '33333333-3333-4333-8333-333333333333';
const privateToken = '44444444-4444-4444-8444-444444444444';
const saleId = '55555555-5555-4555-8555-555555555555';
const now = new Date('2026-12-01T10:00:00Z');
function fixture(shared = false, transferred = false) {
  const contract = { seriesId, orderId: 'order', status: 'PAYMENT_FAILED', amount: 280, endsAt: '2027-11-01', paidUntil: '2026-12-01' };
  const payload = { users: [
    { id: 'payer', role: 'TRAINEE', name: 'משלם לדוגמה', phone: '0500000001', ...(shared ? {familyId: 'family', isFamilyPayer: !transferred} : {}), recurringMemberships: { OPEN_GYM: contract } },
    ...(shared ? [{id: 'child', role: 'TRAINEE', name: 'בן משפחה', familyId: 'family', isFamilyPayer: transferred, recurringMemberships: { OPEN_GYM: {...contract} }}] : [])
  ], recurringCheckouts: [{orderId: 'order', userId: 'payer', recurringSaleId: seriesId, orderSnapshot: {o: 'order', u: 'payer', a: shared ? 560 : 280}}],
  payments: [{id: 'paid', amount: shared ? 560 : 280, status: 'PAID'}] };
  let provider = { CustomerFirstName: transferred ? 'בן' : 'משלם', CustomerLastName: transferred ? 'משפחה' : 'לדוגמה',
    PhoneNumber: '0500000001', Token: oldToken, IsActive: true, AutoCharge: true, Amount: shared ? 560 : 280,
    Currency: 1, Discount: 0, RecurringCycle: 3, RecurringDay: 1, RecurringStep: 1, RecurringSaleCount: 12,
    RecurringOffset: 0, StartDate: '2026-11-01', EndDate: '2027-10-01', ChargeCount: 1, ChargeDate: '2026-11-01',
    IpnUrl: 'https://club.invalid/api/payments/rivhit/webhook', GroupId: 'fixture-group', ProRata: false,
    Items: [{UnitPrice: shared ? 560 : 280, Quantity: 1}], CardNum: '****1234' };
  if (transferred) {
    payload.recurringInvoicePayers = [{seriesId, transferId: 'transfer', familyId: 'family', sourcePayerId: 'payer', invoicePayerId: 'child', approvedPreviousName: 'משלם לדוגמה'}];
    payload.familyPayerTransfers = [{id: 'transfer', toId: 'child', familyId: 'family', seriesIds: [seriesId],
      providerNames: {[seriesId]: 'משלם לדוגמה'}, providerProofs: {[seriesId]: recurringBillingProof(provider)}}];
  }
  const rows = new Map(), calls = []; let held = false, body, timeoutUpdate = false, timeoutPage = false, missingUpdate = false;
  const store = {
    getClubState: async () => ({payload, revision: 1}),
    putClubState: async (_club, next) => { Object.assign(payload, next); return {conflict: false}; },
    getRecurringContinuation: async (clubId, key) => rows.get(`${clubId}:${key}`),
    saveRecurringContinuation: async (clubId, key, userId, encrypted) => {
      const prior = rows.get(`${clubId}:${key}`); assert.ok(!prior || prior.user_id === userId);
      rows.set(`${clubId}:${key}`, {user_id: userId, encrypted_checkout: encrypted});
    },
    withRecurringSeriesLock: async (_club, _series, run) => { if (held) return false; held = true; try { await run(); return true; } finally {held = false;} }
  };
  const env = {RIVHIT_ENABLE_CARD_UPDATE: 'true', RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED: 'true', RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN: 'fixture-group-capability',
    PAYMENT_SIGNING_SECRET: 'fixture-signing-key-only', PUBLIC_APP_URL: 'https://club.invalid/', CARD_UPDATE_PROVIDER_ORIGIN: 'https://provider.invalid'};
  const post = async (path, data) => {
    calls.push({path, data});
    if (path === '/RecurringSaleDetails') return {Status: 0, data: structuredClone(provider)};
    if (path === '/GetUrl') {body = data; if (timeoutPage) throw new Error('lost page response'); return {Status: 0, URL: 'https://provider.invalid/token-only-page', PrivateSaleToken: privateToken};}
    if (path === '/SaleDetails') return {Status: 0, Custom1: body.Custom1, TransactionAmount: 0, SaleId: saleId, Token: newToken};
    if (path === '/Verify') return {Status: 'VERIFIED'};
    assert.equal(path, '/RecurringSaleUpdateToken');
    if (!missingUpdate) provider = {...provider, Token: data.Token, CardNum: '****9876'};
    if (timeoutUpdate) throw new Error('lost update response');
    return {Status: missingUpdate ? 4 : 0};
  };
  const payerId = transferred ? 'child' : 'payer';
  const run = args => updateRecurringCard({store, env, clubId: 'club', payerId, seriesId, post, now, ...args});
  return {store, env, run, post, rows, calls, payload, provider: () => provider, page: () => body, payerId,
    lostUpdate: () => {timeoutUpdate = true;}, lostPage: () => {timeoutPage = true;}, rejectedUpdate: () => {missingUpdate = true;}};
}

for (const shared of [false, true]) test(`hosted token replacement ${shared ? 'shared family' : 'personal'} never charges or changes coverage, allocation or debt`, async () => {
  const f = fixture(shared), before = structuredClone(f.payload);
  const options = cardUpdateOptions(f.payload, 'payer');
  assert.equal(options[0].members.length, shared ? 2 : 1);
  assert.deepEqual(cardUpdateOptions(f.payload, 'child'), []);
  const started = await f.run({action: 'start', confirmed: true});
  assert.equal(started.stage, 'PAGE_CREATED');
  assert.equal(f.page().SaleType, 3); assert.equal(f.page().CreateRecurringSale, false);
  assert.equal(f.page().Items[0].UnitPrice, 1);
  const finished = await f.run({action: 'complete', workflowId: started.workflowId});
  assert.equal(finished.stage, 'CONFIRMED'); assert.equal(finished.last4, '9876');
  assert.deepEqual(await f.run({action: 'complete', workflowId: started.workflowId}), finished);
  assert.deepEqual(f.payload, before);
  assert.deepEqual(f.calls.filter(item => item.path === '/Verify')[0].data, {GroupPrivateToken: 'fixture-group-capability', SaleId: saleId, TotalAmount: 0});
  assert.equal(f.calls.filter(item => item.path === '/RecurringSaleUpdateToken').length, 1);
  assert.ok(f.calls.every(item => ['/GetUrl', '/SaleDetails', '/Verify', '/RecurringSaleDetails', '/RecurringSaleUpdateToken'].includes(item.path)));
  const encrypted = JSON.stringify([...f.rows]);
  for (const secret of [newToken, oldToken, privateToken, '9876', 'provider.invalid']) assert.equal(encrypted.includes(secret), false);
  const publicResult = JSON.stringify(finished);
  assert.equal(publicResult.includes(newToken), false); assert.equal(publicResult.includes(privateToken), false);
});

test('concurrent double start, back and resume return the exact original token-only page', async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.run({action: 'start', confirmed: true}), f.run({action: 'start', confirmed: true})]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  const first = results.find(item => item.status === 'fulfilled').value;
  assert.deepEqual(await f.run({action: 'start', confirmed: true}), first);
  assert.equal(f.calls.filter(item => item.path === '/GetUrl').length, 1);
});

test('unknown page outcome remains durable and cannot create another page', async () => {
  const f = fixture(); f.lostPage();
  await assert.rejects(f.run({action: 'start', confirmed: true}));
  assert.equal((await f.run({action: 'start', confirmed: true})).stage, 'PAGE_REQUEST_SENT');
  assert.equal(f.calls.filter(item => item.path === '/GetUrl').length, 1);
});

test('unknown token update response resolves by read-back without a second write', async () => {
  const f = fixture(); f.lostUpdate();
  const started = await f.run({action: 'start', confirmed: true});
  assert.equal((await f.run({action: 'complete', workflowId: started.workflowId})).stage, 'CONFIRMED');
  assert.equal(f.calls.filter(item => item.path === '/RecurringSaleUpdateToken').length, 1);
});

test('rejected or unknown unchanged token cannot be replayed, even after retry and expiry', async () => {
  const f = fixture(); f.rejectedUpdate();
  const started = await f.run({action: 'start', confirmed: true});
  for (const time of [now, new Date('2026-12-04')]) await assert.rejects(f.run({action: 'complete', workflowId: started.workflowId, now: time}), /UPDATE_UNCONFIRMED/);
  assert.equal(f.calls.filter(item => item.path === '/RecurringSaleUpdateToken').length, 1);
  assert.equal(f.provider().Token, oldToken);
});

for (const kind of ['wrong-payer', 'disabled', 'missing-storage', 'no-confirm', 'wrong-phone', 'inactive', 'wrong-amount', 'wrong-ipn']) test(`fail closed before any page or mutation: ${kind}`, async () => {
  const f = fixture(true); const args = {action: 'start', confirmed: true};
  if (kind === 'wrong-payer') args.payerId = 'child';
  if (kind === 'disabled') f.env.RIVHIT_ENABLE_CARD_UPDATE = 'false';
  if (kind === 'missing-storage') delete f.store.saveRecurringContinuation;
  if (kind === 'no-confirm') args.confirmed = false;
  if (kind === 'wrong-phone') f.provider().PhoneNumber = '0500000009';
  if (kind === 'inactive') f.provider().IsActive = false;
  if (kind === 'wrong-amount') f.provider().Amount = 280;
  if (kind === 'wrong-ipn') f.provider().IpnUrl = 'https://other.invalid/api/payments/rivhit/webhook';
  await assert.rejects(f.run(args));
  assert.equal(f.calls.some(item => item.path !== '/RecurringSaleDetails'), false);
});

for (const kind of ['nonce', 'amount', 'verify', 'token', 'recurring', 'workflow', 'profile', 'provider-changed']) test(`unverified completion never updates an instruction: ${kind}`, async () => {
  const f = fixture(true);
  const started = await f.run({action: 'start', confirmed: true});
  if (kind === 'profile') f.payload.users[0].name = 'שם ששונה';
  if (kind === 'provider-changed') f.provider().RecurringDay = 2;
  const post = async (path, body) => {
    const result = await f.post(path, body);
    if (path === '/SaleDetails') {
      if (kind === 'nonce') result.Custom1 = 'other';
      if (kind === 'amount') result.TransactionAmount = 1;
      if (kind === 'token') result.Token = null;
      if (kind === 'recurring') result.RecurringId = seriesId;
    }
    if (path === '/Verify' && kind === 'verify') result.Status = 'NOT_VERIFIED';
    return result;
  };
  await assert.rejects(f.run({action: 'complete', workflowId: kind === 'workflow' ? 'other' : started.workflowId, post}));
  assert.equal(f.calls.some(item => item.path === '/RecurringSaleUpdateToken'), false);
});

test('audited family payer transfer authorizes only current payer; token proof chain preserves name sync', async () => {
  const f = fixture(true, true);
  assert.deepEqual(cardUpdateOptions(f.payload, 'payer'), []);
  assert.equal(cardUpdateOptions(f.payload, 'child').length, 1);
  const immutableTransfer = structuredClone(f.payload.familyPayerTransfers);
  const started = await f.run({action: 'start', confirmed: true});
  await f.run({action: 'complete', workflowId: started.workflowId});
  assert.deepEqual(f.payload.familyPayerTransfers, immutableTransfer);
  assert.equal(await syncRecurringCustomerName(f.store, 'club', seriesId, f.post, now, f.env.PAYMENT_SIGNING_SECRET), 'SYNCED');
  const journal = await readRecurringContinuation(f.store, f.env.PAYMENT_SIGNING_SECRET, 'club', cardWorkflowKey(seriesId, 'child'), 'child');
  assert.equal(journal.rootProof, immutableTransfer[0].providerProofs[seriesId]);
  const target = {invoicePayerId: 'child', providerProof: journal.rootProof};
  assert.equal(await authorizedCardProof(f.store, f.env.PAYMENT_SIGNING_SECRET, 'club', seriesId, target, recurringBillingProof(f.provider())), true);
  f.provider().Amount = 999;
  assert.equal(await authorizedCardProof(f.store, f.env.PAYMENT_SIGNING_SECRET, 'club', seriesId, target, recurringBillingProof(f.provider())), false);
});

test('provider adapter refuses charging, cancellation, arbitrary fields and nonzero verification', () => {
  for (const path of ['/SaleChargeToken', '/CreateSale', '/ChargePendingSale', '/RecurringSaleCancel', '/RecurringSaleUpdateItems']) assert.throws(() => assertCardUpdateOperation(path, {}));
  assert.throws(() => assertCardUpdateOperation('/Verify', {GroupPrivateToken: 'fixture', SaleId: saleId, TotalAmount: 1}));
  assert.throws(() => assertCardUpdateOperation('/RecurringSaleUpdateToken', {RecurringSaleId: seriesId, Token: newToken, Amount: 1}));
  assert.equal(cardUpdateEnabled({}), false);
});

test('HTTP route requires session, payer, correct club/origin, explicit consent and no browser token; disabled by default', async () => {
  const f = fixture(true);
  let actor = 'payer', sessionClub = 'baly-wellness', authenticated = true;
  f.store.getSession = async () => authenticated ? {user_id: actor, club_id: sessionClub} : null;
  f.store.getAccount = async () => ({user_id: actor, role: 'TRAINEE'});
  const env = {...f.env, STATE_STORE: f.store, RIVHIT_ENVIRONMENT: 'test',
    RIVHIT_FETCH: async (url, init) => {
      const path = `/${new URL(url).pathname.split('/').at(-1)}`;
      const result = await f.post(path, JSON.parse(init.body));
      if (path === '/GetUrl') result.URL = 'https://testicredit.rivhit.co.il/token-only-page';
      return Response.json(result);
    }};
  const request = (action, body, origin = 'https://club.invalid') => worker.fetch(new Request(`https://club.invalid/api/payments/rivhit/card-update/${action}`, {
    method: action === 'options' ? 'GET' : 'POST', headers: {Cookie: 'baly_session=fixture', Origin: origin},
    ...(action === 'options' ? {} : {body: JSON.stringify(body)})
  }), env);
  authenticated = false; assert.equal((await request('options')).status, 401);
  authenticated = true;
  env.RIVHIT_ENABLE_CARD_UPDATE = 'false';
  assert.deepEqual(await (await request('options')).json(), {enabled: false, instructions: []});
  assert.equal((await request('start', {seriesId, confirmed: true})).status, 503);
  env.RIVHIT_ENABLE_CARD_UPDATE = 'true';
  env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED = 'false';
  assert.equal((await request('start', {seriesId, confirmed: true})).status, 503);
  env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED = 'true';
  assert.equal((await request('options')).status, 200);
  assert.equal((await request('start', {seriesId, confirmed: true}, 'https://evil.invalid')).status, 403);
  sessionClub = 'other'; assert.equal((await request('options')).status, 403); sessionClub = 'baly-wellness';
  actor = 'child'; assert.deepEqual((await (await request('options')).json()).instructions, []);
  assert.equal((await request('start', {seriesId, confirmed: true})).status, 409);
  actor = 'payer'; assert.equal((await request('start', {seriesId, confirmed: true, Token: newToken})).status, 400);
  assert.equal((await request('start', {seriesId})).status, 409);
  assert.equal(f.calls.length, 0);
  const started = await request('start', {seriesId, confirmed: true});
  assert.equal(started.status, 200);
  assert.equal(started.headers.get('Cache-Control').includes('no-store'), true);
  const result = await started.json();
  assert.equal(result.url, 'https://testicredit.rivhit.co.il/token-only-page');
  const completed = await request('complete', {seriesId, workflowId: result.workflowId});
  assert.equal(completed.status, 200); assert.equal((await completed.json()).stage, 'CONFIRMED');
  assert.equal(f.payload.users[0].recurringMemberships.OPEN_GYM.status, 'PAYMENT_FAILED');
});

test('unconfirmed provider retry behavior enables only exact pilot payers and requires distinct true consent before any provider call', async () => {
  const f = fixture(true);
  f.env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED = 'false';
  f.env.RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS = ' other, payer ';
  const configured = {...f.env, STATE_STORE: f.store};
  assert.equal(cardUpdateRequiresRetryConsent(f.env), true);
  assert.equal(cardUpdateEnabled(configured), false);
  assert.equal(cardUpdateEnabled(configured, 'payer'), true);
  assert.equal(cardUpdateEnabled(configured, 'child'), false);
  assert.equal(cardUpdateEnabled({...configured, RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS: '*'}, 'payer'), false);
  for (const value of [undefined, false, 'true', 1]) await assert.rejects(f.run({action: 'start', confirmed: true, acceptProviderRetryRisk: value}), /RETRY_CONSENT_REQUIRED/);
  assert.equal(f.calls.length, 0);
  const before = structuredClone(f.payload);
  const started = await f.run({action: 'start', confirmed: true, acceptProviderRetryRisk: true});
  const key = cardWorkflowKey(seriesId, 'payer');
  const journal = await readRecurringContinuation(f.store, f.env.PAYMENT_SIGNING_SECRET, 'club', key, 'payer');
  assert.deepEqual(journal.providerRetryConsent, {version: 1, payerId: 'payer', acceptedAt: now.toISOString()});
  assert.equal((await f.run({action: 'complete', workflowId: started.workflowId})).stage, 'CONFIRMED');
  assert.deepEqual(f.payload, before);
  assert.equal(f.calls.filter(item => item.path === '/RecurringSaleUpdateToken').length, 1);
  assert.ok(f.calls.every(item => !/Charge|CreateSale/.test(item.path)));
});

test('general activation still enforces independent payer ownership and explicit retry-risk consent', async () => {
  const f = fixture(true);
  f.env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED = 'false';
  f.env.RIVHIT_CARD_UPDATE_ALLOW_ALL_WITH_RETRY_CONSENT = 'true';
  const configured = {...f.env, STATE_STORE: f.store};
  assert.equal(cardUpdateEnabled(configured, 'payer'), true);
  assert.equal(cardUpdateEnabled(configured, 'child'), true);
  await assert.rejects(f.run({action: 'start', confirmed: true}), /RETRY_CONSENT_REQUIRED/);
  await assert.rejects(f.run({action: 'start', confirmed: true, acceptProviderRetryRisk: true, payerId: 'child'}), /NOT_PAYER/);
  assert.equal(f.calls.length, 0);
  const before = structuredClone(f.payload);
  const start = await f.run({action: 'start', confirmed: true, acceptProviderRetryRisk: true});
  await f.run({action: 'complete', workflowId: start.workflowId});
  assert.deepEqual(f.payload, before);
  assert.equal(f.calls.filter(call => call.path === '/RecurringSaleUpdateToken').length, 1);
});

test('pilot revocation stops completion; an old unconsented page cannot be silently used under pilot mode', async () => {
  const f = fixture();
  const started = await f.run({action: 'start', confirmed: true});
  f.env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED = 'false';
  await assert.rejects(f.run({action: 'complete', workflowId: started.workflowId}), /NOT_CONFIGURED/);
  f.env.RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS = 'payer';
  await assert.rejects(f.run({action: 'complete', workflowId: started.workflowId}), /RETRY_CONSENT_REQUIRED/);
  assert.equal(f.calls.some(item => item.path === '/SaleDetails' || item.path === '/RecurringSaleUpdateToken'), false);
  const resumed = await f.run({action: 'start', confirmed: true, acceptProviderRetryRisk: true});
  assert.equal(resumed.workflowId, started.workflowId);
  await f.run({action: 'complete', workflowId: resumed.workflowId});
  assert.equal(f.calls.filter(item => item.path === '/GetUrl').length, 1);
});

test('HTTP pilot eligibility comes from authenticated payer, never request body; retry consent is exposed and enforced', async () => {
  const f = fixture(); let actor = 'payer';
  f.store.getSession = async () => ({user_id: actor, club_id: 'baly-wellness'});
  f.store.getAccount = async () => ({user_id: actor, role: 'TRAINEE'});
  const env = {...f.env, STATE_STORE: f.store, RIVHIT_ENVIRONMENT: 'test', RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED: 'false',
    RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS: 'payer', RIVHIT_FETCH: async () => {throw new Error('No provider request expected');}};
  const request = (action, body) => worker.fetch(new Request(`https://club.invalid/api/payments/rivhit/card-update/${action}`, {
    method: action === 'options' ? 'GET' : 'POST', headers: {Cookie: 'baly_session=fixture', Origin: 'https://club.invalid'},
    ...(action === 'options' ? {} : {body: JSON.stringify(body)})
  }), env);
  const options = await (await request('options')).json();
  assert.equal(options.enabled, true); assert.equal(options.requiresRetryConsent, true);
  const denied = await request('start', {seriesId, confirmed: true});
  assert.equal(denied.status, 409); assert.equal((await denied.json()).code, 'CARD_UPDATE_RETRY_CONSENT_REQUIRED');
  actor = 'other';
  assert.deepEqual(await (await request('options')).json(), {enabled: false, instructions: []});
  assert.equal((await request('start', {seriesId, confirmed: true, acceptProviderRetryRisk: true})).status, 503);
  assert.equal(f.calls.length, 0);
});
