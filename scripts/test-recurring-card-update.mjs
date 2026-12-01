// Isolated PostgreSQL acceptance only. Never loads env, schedulers or real providers.
import assert from 'node:assert/strict';
import pg from 'pg';
import {createDatabaseStore} from '../server/database.js';
import {updateRecurringCard} from '../server/recurring-card-update.js';
import {cardWorkflowKey} from '../server/recurring-card-proof.js';
import {readRecurringContinuation} from '../server/recurring-checkout.js';
import {cardUpdateRuntimeEnv} from '../server/card-update-runtime.js';

const [portArg, optIn] = process.argv.slice(2);
assert.equal(optIn, '--isolated-postgres');
const port = Number(portArg);
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536);
const database = `gymflow_card_${Date.now()}`;
const connection = name => ({host: '127.0.0.1', port, user: 'gymflow_test', database: name, ssl: false});
const admin = new pg.Client(connection('postgres')); await admin.connect();
const identity = (await admin.query('SELECT current_user AS role,version()')).rows[0];
assert.equal(identity.role, 'gymflow_test'); assert.match(identity.version, /PostgreSQL 17\./);
await admin.query(`CREATE DATABASE "${database}"`); await admin.end();
const databaseUrl = `postgresql://gymflow_test@127.0.0.1:${port}/${database}`;
const store = await createDatabaseStore(databaseUrl, 'false');
let restoredStore, realRequests = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { realRequests++; throw new Error('All external providers forbidden'); };
try {
  const seriesId = '11111111-1111-4111-8111-111111111111';
  const oldToken = '22222222-2222-4222-8222-222222222222', newToken = '33333333-3333-4333-8333-333333333333';
  const privateToken = '44444444-4444-4444-8444-444444444444';
  const clubId = 'isolated-card', payerId = 'payer';
  const contract = {seriesId, orderId: 'order', amount: 280, status: 'PAYMENT_FAILED', endsAt: '2027-11-01', paidUntil: '2026-12-01'};
  const payload = {users: [
    {id: payerId, name: 'משלם בדיקה', role: 'TRAINEE', phone: '0500000001', familyId: 'family', isFamilyPayer: true, recurringMemberships: {OPEN_GYM: contract}},
    {id: 'child', name: 'בן משפחה', role: 'TRAINEE', familyId: 'family', familyPayerId: payerId, recurringMemberships: {OPEN_GYM: {...contract}}}
  ], recurringCheckouts: [{orderId: 'order', userId: payerId, recurringSaleId: seriesId, orderSnapshot: {o: 'order', u: payerId, a: 560}}],
  payments: [{id: 'original-paid', status: 'PAID', amount: 560}], sessions: [{id: 'existing', registeredUsers: [payerId]}]};
  await store.putClubState(clubId, payload, 0);
  const before = await store.getClubState(clubId);
  const details = {CustomerFirstName: 'משלם', CustomerLastName: 'בדיקה', PhoneNumber: '0500000001', Amount: 560,
    Currency: 1, IsActive: true, AutoCharge: true, Token: oldToken, RecurringCycle: 3, RecurringDay: 1, RecurringStep: 1,
    RecurringSaleCount: 12, StartDate: '2026-11-01', EndDate: '2027-10-01', ChargeCount: 1,
    IpnUrl: 'https://club.invalid/api/payments/rivhit/webhook', CardNum: '****1234'};
  const env = await cardUpdateRuntimeEnv({
    RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN: 'fixture-page-only', PAYMENT_SIGNING_SECRET: 'isolated-test-secret',
    PUBLIC_APP_URL: 'https://club.invalid/', CARD_UPDATE_PROVIDER_ORIGIN: 'https://provider.invalid'},
    async () => '{"version":1,"enabled":true,"acceptProviderRetryRisk":true}');
  let nonce, pages = 0, updates = 0, checks = 0;
  const post = async (path, body) => {
    if (path === '/RecurringSaleDetails') return {Status: 0, data: structuredClone(details)};
    if (path === '/GetUrl') {pages++; nonce = body.Custom1; assert.equal(body.SaleType, 3); assert.equal(body.CreateRecurringSale, false);
      return {Status: 0, URL: 'https://provider.invalid/card', PrivateSaleToken: privateToken};}
    if (path === '/SaleDetails') return {Status: 0, Custom1: nonce, TransactionAmount: 0, Token: newToken, SaleId: '55555555-5555-4555-8555-555555555555'};
    if (path === '/Verify') {checks++; assert.equal(body.TotalAmount, 0); return {Status: 'VERIFIED'};}
    assert.equal(path, '/RecurringSaleUpdateToken'); updates++; assert.deepEqual(body, {RecurringSaleId: seriesId, Token: newToken});
    details.Token = newToken; details.CardNum = '****9876';
    throw new Error('Simulated lost successful response');
  };
  const run = (databaseStore, args) => updateRecurringCard({store: databaseStore, env, clubId, payerId, seriesId, post, ...args});
  await assert.rejects(run(store, {action: 'start', confirmed: true}), /RETRY_CONSENT_REQUIRED/);
  assert.equal(pages, 0);
  const first = await run(store, {action: 'start', confirmed: true, acceptProviderRetryRisk: true});
  assert.equal(first.stage, 'PAGE_CREATED');
  restoredStore = await createDatabaseStore(databaseUrl, 'false');
  assert.deepEqual(await run(restoredStore, {action: 'start', confirmed: true, acceptProviderRetryRisk: true}), first);
  // Real cross-pool advisory locking, same namespace as family transfers/name sync.
  await store.withRecurringSeriesLock(clubId, seriesId, async () => {
    await assert.rejects(run(restoredStore, {action: 'start', confirmed: true, acceptProviderRetryRisk: true}), /CARD_UPDATE_BUSY/);
  });
  const encrypted = await restoredStore.getRecurringContinuation(clubId, cardWorkflowKey(seriesId, payerId));
  assert.equal(encrypted.user_id, payerId);
  const journal = await readRecurringContinuation(restoredStore, env.PAYMENT_SIGNING_SECRET, clubId, cardWorkflowKey(seriesId, payerId), payerId);
  assert.equal(journal.providerRetryConsent.version, 1); assert.equal(journal.providerRetryConsent.payerId, payerId);
  for (const secret of [privateToken, oldToken, 'provider.invalid']) assert.equal(encrypted.encrypted_checkout.includes(secret), false);
  const result = await run(restoredStore, {action: 'complete', workflowId: first.workflowId});
  assert.equal(result.stage, 'CONFIRMED'); assert.equal(result.last4, '9876');
  assert.deepEqual(await run(store, {action: 'complete', workflowId: first.workflowId}), result);
  assert.equal(pages, 1); assert.equal(updates, 1); assert.equal(checks, 1);
  const after = await store.getClubState(clubId);
  assert.equal(after.revision, before.revision); assert.deepEqual(after.payload, before.payload);
  assert.equal(realRequests, 0);
  console.log(JSON.stringify({passed: true, generalControl: true, encryptedSql: true, retryConsentPersisted: true, crossPoolLock: true, resumedAfterReconnect: true,
    unchangedClubState: true, pages, tokenUpdates: updates, zeroAmountVerifications: checks, realRequests, realCharges: 0, realSms: 0}));
} finally {
  globalThis.fetch = originalFetch;
  await restoredStore?.close(); await store.close();
  const cleanup = new pg.Client(connection('postgres')); await cleanup.connect();
  assert.match(database, /^gymflow_card_\d+$/);
  await cleanup.query(`DROP DATABASE "${database}"`); await cleanup.end();
}
