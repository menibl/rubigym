import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.js';
import { familySplitLines, groupFamilyRecurringLines, publicFamilySplit, rebaseFamilySplitSelection } from './family-split.js';
import { recurringSchedule } from '../shared/recurring-billing.js';

const catalog = [
  { id: 'GROUP_ANNUAL', label: 'שנתי', price: 500, active: true, category: 'PRIMARY', billingPeriod: 'MONTHLY_ANNUAL_COMMITMENT', paymentMode: 'RECURRING' },
  { id: 'OPEN_GYM', label: 'פתוח', price: 280, active: true, category: 'PRIMARY', billingPeriod: 'MONTHLY', paymentMode: 'ONE_TIME' },
  { id: 'NUTRITION_PLAN', label: 'תזונה', price: 300, active: true, category: 'ADD_ON', billingPeriod: 'ONE_TIME', paymentMode: 'ONE_TIME' }
];
const members = [
  { memberId: 'payer', memberName: 'Payer Example', membershipType: 'OPEN_GYM', participation: 'INCLUDED' },
  { memberId: 'child', memberName: 'Child Example', membershipType: 'GROUP_ANNUAL', participation: 'INCLUDED' }
];

test('automatic family preflight never creates a page for a ready selection or accepts a different payer', async () => {
  const f = fixture(true); const quote = await (await f.quote()).json();
  assert.equal((await (await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId })).json()).phase, 'NOT_SENT');
  assert.equal(f.calls.length, 0);
  f.authenticate('child');
  assert.equal((await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId, userId: 'payer' })).status, 404);
  assert.equal(f.calls.length, 0);
});

test('automatic family preflight synchronizes only the verified existing line and preserves the next selection', async () => {
  const f = fixture(true); const quote = await (await f.quote({ familyPaymentGrouping: 'SEPARATE' })).json();
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  const first = await (await f.post('family-split/create', input)).json();
  const checked = await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal(checked.status, 200, await checked.clone().text());
  const result = await checked.json(); assert.equal(result.phase, 'SAVED'); assert.equal(result.synced, true);
  assert.ok(!JSON.stringify(result).includes(first.paymentReference)); assert.ok(!JSON.stringify(result).includes(first.url));
  assert.equal(f.journal().payload.items[0].status, 'SETUP');
  assert.equal(f.journal().payload.items[1].status, 'READY');
  assert.equal(f.state().payload.users[0].recurringMemberships.OPEN_GYM.status, 'PENDING_FIRST_CHARGE');
  assert.equal(f.state().payload.users[1].membershipStatus, 'DEBT');
  assert.deepEqual(f.state().payload.payments, []);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.equal((await (await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId })).json()).phase, 'NOT_SENT');
});

test('automatic family preflight checks a one-off original reference once without paying for the next member', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  const first = await (await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true })).json();
  const response = await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal(response.status, 200, await response.clone().text());
  const checked = await response.json(); assert.equal(checked.synced, true); assert.equal(checked.phase, 'SAVED');
  assert.equal(f.journal().payload.items[0].status, 'PAID'); assert.equal(f.journal().payload.items[1].status, 'READY');
  assert.equal(f.state().payload.payments.length, 1);
  assert.ok(!JSON.stringify(checked).includes(first.paymentReference));
  await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal(f.state().payload.payments.length, 1);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
});

test('automatic family preflight recovers a lost journal page without creating or activating an unpaid instruction', async () => {
  const f = fixture(true); f.state().payload.users[0].phone = '0541234567';
  const quote = await (await f.quote()).json();
  await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true });
  delete f.journal().payload.items[0].checkout; f.journal().payload.items[0].status = 'REVIEW';
  const original = f.env.RIVHIT_FETCH;
  f.env.RIVHIT_FETCH = async (url, init) => url.endsWith('/SaleDetails') ? Response.json({ Status: 1 })
    : url.endsWith('/RecurringSaleList') ? Response.json({ RecurringSales: [] }) : original(url, init);
  const response = await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).phase, 'READY');
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.ok(f.state().payload.users.every(user => user.membershipStatus === 'DEBT'));
});

test('automatic family preflight distinguishes a completed combined setup from an unpaid one-off page', async () => {
  const combined = fixture(true); const quote = await (await combined.quote()).json();
  assert.equal(quote.items.length, 1);
  await combined.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true });
  const complete = await combined.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal((await complete.json()).phase, 'COMPLETED');
  assert.ok(combined.state().payload.users.every(user => user.recurringMemberships?.[user.membershipType]?.status === 'PENDING_FIRST_CHARGE'));
  assert.equal(combined.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  const unpaid = fixture(); const pending = await (await unpaid.quote()).json();
  await unpaid.post('family-split/create', { batchId: pending.batchId, itemId: pending.items[0].id, acknowledged: true });
  const original = unpaid.env.RIVHIT_FETCH;
  unpaid.env.RIVHIT_FETCH = async (url, init) => url.endsWith('/Verify') ? Response.json({ Status: 'NOT_VERIFIED' }) : original(url, init);
  const response = await unpaid.post('checkout-recovery', { action: 'check', orderId: pending.batchId });
  assert.equal(response.status, 200, await response.clone().text());
  assert.notEqual((await response.json()).phase, 'COMPLETED');
  assert.deepEqual(unpaid.state().payload.payments, []);
  assert.equal(unpaid.journal().payload.items[0].status, 'PAGE');
  assert.ok(unpaid.state().payload.users.every(user => user.membershipStatus === 'DEBT'));
});

test('a family selection replaced during automatic verification is never marked complete from a stale response', async () => {
  const f = fixture(true); const quote = await (await f.quote()).json();
  await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true });
  const original = f.env.RIVHIT_FETCH;
  f.env.RIVHIT_FETCH = async (url, init) => {
    const result = await original(url, init);
    if (url.endsWith('/SaleDetails')) f.journal().payload.id = 'replacement-batch';
    return result;
  };
  const response = await f.post('checkout-recovery', { action: 'check', orderId: quote.batchId });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).phase, 'REVIEW_REQUIRED');
  assert.equal(f.journal().payload.id, 'replacement-batch');
  assert.equal(f.journal().payload.items[0].status, 'PAGE');
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
});

test('a family member can pay for only personal or duo sessions without any gym subscription', async () => {
  for (const type of ['PERSONAL_TRAINING', 'DUO_TRAINING']) {
    const f = fixture();
    const state = f.state().payload;
    state.settings.membershipPlans.push({ id: type, label: type, price: 100, active: true, category: 'ADD_ON',
      billingPeriod: 'SESSION_PACK', paymentMode: 'ONE_TIME', supportsTrainingCard: true });
    state.users[0].registrationPaymentPending = true;
    const originalChild = structuredClone(state.users[1]);
    const response = await f.quote({ familyPaymentGrouping: 'SEPARATE', familyMemberPlans: [
      { memberId: 'payer', memberName: 'Payer Example', participation: 'INCLUDED', membershipType: type, trainingSessionsCount: 6 },
      { memberId: 'child', memberName: 'Child Example', participation: 'SKIP', membershipType: '' }
    ] });
    assert.equal(response.status, 200, await response.clone().text());
    const quote = await response.json();
    assert.equal(quote.items.length, 1);
    assert.equal(quote.items[0].membershipType, type);
    assert.equal(quote.items[0].amount, 540); // Six sessions, configured unit price, existing 10% coupon.
    assert.equal(quote.items[0].recurring, false);
    assert.equal(state.users[0].registrationPaymentPending, true); // Quote is not proof of payment.
    const request = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
    assert.equal((await f.post('family-split/create', request)).status, 200);
    const verified = await f.post('family-split/verify', request);
    assert.equal(verified.status, 200, await verified.clone().text());
    assert.equal((await f.post('family-split/verify', request)).status, 200); // Replays do not add more credit.
    const payer = f.state().payload.users[0];
    assert.equal(payer.membershipType, type);
    assert.equal(payer.membershipStatus, 'ACTIVE');
    assert.equal(payer.registrationPaymentPending, false);
    assert.equal(payer[type === 'PERSONAL_TRAINING' ? 'personalTrainingRemaining' : 'duoTrainingRemaining'], 6);
    assert.ok(!(payer.secondaryMemberships || []).includes('OPEN_GYM'));
    assert.deepEqual(f.state().payload.users[1], originalChild);
    assert.equal(f.state().payload.payments.length, 1);
    assert.equal(f.state().payload.payments[0].amount, 540);
    assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
    assert.equal(f.calls.find(call => call.url.endsWith('/GetUrl')).body.CreateRecurringSale, false);
  }
});

test('an abandoned family page with empty sale details resumes the same page; a released line cannot replay', async () => {
  const f = fixture(true); f.state().payload.users[0].phone = '0541234567';
  const quote = await (await f.quote()).json();
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  const first = await (await f.post('family-split/create', input)).json();
  const recoverable = await (await f.post('checkout-recovery', { action: 'status' })).json();
  assert.equal(recoverable.items.length, 1); assert.equal(recoverable.items[0].kind, 'FAMILY');
  assert.equal(recoverable.items[0].id, quote.batchId);
  assert.ok(!JSON.stringify(recoverable).includes(first.paymentReference));
  f.authenticate('child');
  assert.deepEqual((await (await f.post('checkout-recovery', { action: 'status' })).json()).items, []);
  f.authenticate('payer');
  const original = f.env.RIVHIT_FETCH;
  f.env.RIVHIT_FETCH = async (url, options) => url.endsWith('/SaleDetails') ? Response.json({ Status: 0, data: [] })
    : url.endsWith('/RecurringSaleList') ? Response.json({ RecurringSales: [] }) : original(url, options);
  const resumed = await f.post('family-split/create', input); assert.equal(resumed.status, 200, await resumed.clone().text());
  assert.equal((await resumed.json()).url, first.url);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  const record = await f.env.STATE_STORE.getFamilySplitCheckout('test', 'payer');
  record.payload.items[0].status = 'CANCELLED';
  await f.env.STATE_STORE.putFamilySplitCheckout('test', 'payer', record.payload, record.revision);
  assert.equal((await f.post('family-split/create', input)).status, 409);
  assert.equal((await f.post('family-split/verify', input)).status, 409);
  assert.deepEqual(f.state().payload.payments, []);
});

test('family recurring page resumes after a SaleDetails status failure without another dispatch or granting members access', async () => {
  const f = fixture(true); f.state().payload.users[0].phone = '0541234567';
  const quote = await (await f.quote()).json();
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  const first = await (await f.post('family-split/create', input)).json();
  const original = f.env.RIVHIT_FETCH;
  f.env.RIVHIT_FETCH = async (url, options) => url.endsWith('/SaleDetails') ? Response.json({ Status: 1 })
    : url.endsWith('/RecurringSaleList') ? Response.json({ RecurringSales: [] }) : original(url, options);
  const response = await f.post('family-split/create', input);
  assert.equal(response.status, 200, await response.clone().text());
  const resumed = await response.json(); assert.equal(resumed.url, first.url); assert.equal(resumed.resumed, true);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.deepEqual(f.state().payload.payments, []);
  assert.ok(f.state().payload.users.every(user => user.membershipStatus === 'DEBT'));
});

test('released family items allow a fresh quote without replacing another dispatched item', async () => {
  for (const otherStatus of ['READY', 'PAGE']) {
    const f = fixture(true); const old = await (await f.quote({ familyPaymentGrouping: 'SEPARATE' })).json();
    const record = await f.env.STATE_STORE.getFamilySplitCheckout('test', 'payer');
    record.payload.items[0].status = 'CANCELLED'; record.payload.items[1].status = otherStatus;
    await f.env.STATE_STORE.putFamilySplitCheckout('test', 'payer', record.payload, record.revision);
    const next = await (await f.quote({ familyPaymentGrouping: 'SEPARATE' })).json();
    if (otherStatus === 'READY') assert.notEqual(next.batchId, old.batchId);
    else assert.equal(next.batchId, old.batchId);
    assert.equal(f.calls.length, 0);
  }
});

test('two family members and two additions use exactly one recurring page and one manual page', async () => {
  const f = fixture(true);
  f.state().payload.nutritionPlans = [{ id: 'n1', traineeId: 'payer', isPaid: false }, { id: 'n2', traineeId: 'child', isPaid: false }];
  const quote = await (await f.quote({ unifiedCheckout: true, familyMemberPlans: members.map(member => ({ ...member, additionalPlans: [{ membershipType: 'NUTRITION_PLAN' }] })) })).json();
  assert.equal(quote.items.length, 2);
  assert.deepEqual(quote.items.map(item => [item.recurring, item.amount, item.groupLines.length]), [[true, 702, 2], [false, 540, 2]]);
  for (const item of quote.items) {
    const request = { batchId: quote.batchId, itemId: item.id, acknowledged: true };
    assert.equal((await f.post('family-split/create', request)).status, 200);
    assert.equal((await f.post('family-split/verify', request)).status, 200);
    assert.equal((await f.post('family-split/verify', request)).status, 200);
  }
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 2);
  assert.equal(f.state().payload.payments.length, 1, 'setup approval is not an extra paid receipt');
  assert.equal(f.state().payload.payments[0].amount, 540);
  assert.ok(f.state().payload.nutritionPlans.every(plan => plan.isPaid && plan.price === 270));
  for (const user of f.state().payload.users) {
    assert.equal(user.nutritionPlanPaid, true);
    assert.ok(user.membershipPlanExpiries.NUTRITION_PLAN);
    assert.equal(user.membershipStatus, 'ACTIVE');
  }
});

test('chat quotes a single annual, open-gym or add-on plan without provider calls or family changes', async () => {
  for (const [membershipType, mode, amount] of [['GROUP_ANNUAL', 'PRIMARY', 500], ['OPEN_GYM', 'PRIMARY', 280], ['NUTRITION_PLAN', 'ADDON', 300]]) {
    const f = fixture(true);
    const before = structuredClone(f.state().payload.users);
    const response = await f.post('create', { userId: 'payer', membershipType, mode,
      individualSelections: [{ membershipType }], quoteOnly: true, unifiedCheckout: true, reviewCurrentSelection: true });
    assert.equal(response.status, 200, await response.clone().text());
    const quote = await response.json();
    assert.equal(quote.split, true); assert.equal(quote.items.length, 1);
    assert.equal(quote.items[0].amount, amount);
    assert.equal(quote.items[0].status, 'READY');
    assert.equal(f.calls.length, 0); assert.equal(f.state().payload.payments.length, 0);
    assert.deepEqual(f.state().payload.users, before);
  }
});

test('single-line chat quotes retain coupon, known-plan, mode and empty-basket validation', async () => {
  const f = fixture(true);
  const base = { userId: 'payer', membershipType: 'GROUP_ANNUAL', mode: 'PRIMARY',
    individualSelections: [{ membershipType: 'GROUP_ANNUAL' }], quoteOnly: true, unifiedCheckout: true, reviewCurrentSelection: true };
  const discounted = await f.post('create', { ...base, discountCode: 'SAVE10' });
  assert.equal(discounted.status, 200); assert.equal((await discounted.json()).items[0].amount, 450);
  for (const patch of [{ individualSelections: [] }, { membershipType: 'UNKNOWN', individualSelections: [{ membershipType: 'UNKNOWN' }] },
    { individualSelections: [{ membershipType: 'OPEN_GYM' }] }, { mode: 'ADDON' }, { mode: 'REGISTRATION' }]) {
    assert.equal((await f.post('create', { ...base, ...patch })).status, 400);
  }
  assert.equal(f.calls.length, 0); assert.equal(f.state().payload.payments.length, 0);
});

test('an individual selects a primary plan and additions together without creating a family account', async () => {
  const f = fixture(true);
  const payer = f.state().payload.users[0];
  delete payer.familyId; delete payer.isFamilyPayer;
  const response = await f.post('create', { userId: 'payer', membershipType: 'OPEN_GYM', mode: 'PRIMARY', quoteOnly: true,
    individualSelections: [{ membershipType: 'OPEN_GYM' }, { membershipType: 'NUTRITION_PLAN' }] });
  assert.equal(response.status, 200, await response.clone().text());
  const quote = await response.json();
  assert.equal(quote.items.length, 2); assert.equal(quote.items[0].recurring, true);
  for (const item of quote.items) {
    const request = { batchId: quote.batchId, itemId: item.id, acknowledged: true };
    assert.equal((await f.post('family-split/create', request)).status, 200);
    assert.equal((await f.post('family-split/verify', request)).status, 200);
  }
  assert.equal(f.state().payload.users[0].nutritionPlanPaid, true);
  assert.equal(f.state().payload.users[0].isFamilyPayer, undefined);
  assert.equal(f.state().payload.users[1].nutritionPlanPaid, undefined);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 2);
});

test('personal and duo add-on basket uses one manual page and preserves the primary subscription', async () => {
  for (const hasPrimary of [true, false]) {
    const f = fixture(); const state = f.state().payload;
    state.settings.membershipPlans.push(...['PERSONAL_TRAINING', 'DUO_TRAINING'].map((id, index) => ({
      id, label: id, price: index ? 150 : 100, active: true, category: 'ADD_ON',
      billingPeriod: 'SESSION_PACK', paymentMode: 'ONE_TIME', supportsTrainingCard: true
    })));
    const user = state.users[0];
    delete user.familyId; delete user.isFamilyPayer;
    user.membershipType = hasPrimary ? 'GROUP_ANNUAL' : undefined;
    user.membershipStatus = hasPrimary ? 'ACTIVE' : 'DEBT';
    user.membershipExpiry = hasPrimary ? '2027-01-01' : undefined;
    user.personalTrainingRemaining = 2; user.duoTrainingRemaining = 1;
    const before = structuredClone(user), sibling = structuredClone(state.users[1]);
    const response = await f.post('create', { userId: 'payer', membershipType: 'PERSONAL_TRAINING', mode: 'ADDON', quoteOnly: true,
      discountCode: 'SAVE10', individualSelections: [
        { membershipType: 'PERSONAL_TRAINING', trainingSessionsCount: 6 },
        { membershipType: 'DUO_TRAINING', trainingSessionsCount: 4 }
      ], planAmount: 1 });
    assert.equal(response.status, 200, await response.clone().text());
    const quote = await response.json(); assert.equal(quote.items.length, 1);
    assert.equal(quote.items[0].amount, 1080);
    assert.ok(quote.items[0].groupLines.every(line => line.mode === 'ADDON'));
    const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
    assert.equal((await f.post('family-split/create', input)).status, 200);
    assert.deepEqual(f.state().payload.users[0], before, 'a hosted page alone grants nothing');
    for (const plan of f.state().payload.settings.membershipPlans) plan.price = 9999;
    assert.equal((await f.post('family-split/verify', input)).status, 200);
    assert.equal((await f.post('family-split/verify', input)).status, 200);
    const updated = f.state().payload.users[0];
    for (const key of ['membershipType', 'membershipStatus', 'membershipExpiry']) assert.equal(updated[key], before[key]);
    assert.equal(updated.personalTrainingRemaining, 8); assert.equal(updated.duoTrainingRemaining, 5);
    assert.deepEqual(updated.secondaryMemberships, ['PERSONAL_TRAINING', 'DUO_TRAINING']);
    assert.deepEqual(f.state().payload.users[1], sibling);
    assert.equal(f.state().payload.payments.length, 1);
    const breakdown = f.state().payload.payments[0].purchaseBreakdown;
    assert.deepEqual(breakdown.lines.map(line => line.quantity), [6, 4]);
    assert.deepEqual(breakdown.lines.map(line => line.unitPrice), [100, 150]);
    assert.equal(breakdown.discountAmount, 120);
    assert.equal(breakdown.total, 1080);
    assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
    assert.equal(f.calls.find(call => call.url.endsWith('/GetUrl')).body.CreateRecurringSale, false);
  }
});

test('an add-on basket rejects primary plans, duplicates and forged session counts before dispatch', async () => {
  for (const selection of [
    [{ membershipType: 'OPEN_GYM' }, { membershipType: 'NUTRITION_PLAN' }],
    [{ membershipType: 'NUTRITION_PLAN' }, { membershipType: 'NUTRITION_PLAN' }],
    [{ membershipType: 'NUTRITION_PLAN' }, { membershipType: 'DUO_TRAINING', trainingSessionsCount: 51 }]
  ]) {
    const f = fixture();
    f.state().payload.settings.membershipPlans.push({ id: 'DUO_TRAINING', label: 'Duo', price: 150, active: true, category: 'ADD_ON', billingPeriod: 'SESSION_PACK' });
    assert.equal((await f.post('create', { userId: 'payer', membershipType: selection[0].membershipType,
      mode: 'ADDON', quoteOnly: true, individualSelections: selection })).status, 400);
    assert.equal(f.calls.length, 0);
  }
});

test('return verification recovers an approved series when SaleDetails has incomplete recurring receipt fields', async () => {
  for (const approved of [true, false]) {
    const f = fixture(true);
    f.state().payload.users[0].phone = '0541234567';
    const quote = await (await f.quote()).json();
    const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
    assert.equal((await f.post('family-split/create', input)).status, 200);
    const seriesId = '11111111-1111-4111-8111-111111111111';
    Object.assign(f.signed.get('sale-1'), { RecurringId: seriesId });
    delete f.signed.get('sale-1').RecurringSaleChargeNumber;
    const checkout = f.state().payload.recurringCheckouts[0];
    const provider = f.env.RIVHIT_FETCH;
    const paths = [];
    f.env.RIVHIT_FETCH = async (url, options) => {
      const operation = url.split('/').at(-1); paths.push(operation);
      if (operation === 'RecurringSaleList') return Response.json({ RecurringSales: approved ? [{ RecurringSaleId: seriesId, IsActive: true }] : [] });
      if (operation === 'RecurringSaleDetails') return Response.json({ Amount: checkout.orderSnapshot.a, PhoneNumber: '0541234567',
        Token: 'fixture-only-card-proof', AutoCharge: true, IsActive: true, Currency: 1, ProRata: false, RecurringCycle: 3, RecurringDay: checkout.orderSnapshot.rd, RecurringStep: 1,
        RecurringSaleCount: 12, ChargeCount: 0, CreationDate: checkout.dispatchedAt,
        EndDate: `${recurringSchedule(new Date(checkout.orderSnapshot.t)).lastDebitAt}T00:00:00Z`,
        IpnUrl: 'https://club.test/api/payments/rivhit/webhook' });
      if (operation === 'RecurringSaleHistory') return Response.json({ RecurringSaleHistoryList: [] });
      return provider(url, options);
    };
    const response = await f.post('family-split/verify', input);
    assert.equal(response.status, approved ? 200 : 409, await response.clone().text());
    assert.equal(f.state().payload.payments.length, 0);
    assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
    assert.ok(!paths.includes('GetUrl'));
    for (const user of f.state().payload.users) assert.equal(user.membershipStatus, approved ? 'ACTIVE' : 'DEBT');
  }
});

test('percentage and fixed family discounts are frozen per line without multiplying the fixed coupon', () => {
  const percent = familySplitLines(members, catalog, [], { discountPercent: 10 }, true);
  assert.deepEqual(percent.map(item => item.amount), [252, 450]);
  const fixed = familySplitLines(members, catalog, [], { discountAmount: 100 }, true);
  assert.equal(fixed.reduce((sum, item) => sum + Math.round(item.discountAmount * 100), 0), 10000);
  assert.equal(fixed.reduce((sum, item) => sum + Math.round(item.amount * 100), 0), 68000);
  assert.equal(fixed[1].recurring, true);
  assert.throws(() => familySplitLines(members, catalog, [], { discountPercent: 100 }, true), /SPLIT_ZERO_AMOUNT/);
});

test('only new matching recurring periods group; one-off, different terms and existing series stay separate', () => {
  const lines = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, memberId: id, memberName: id, membershipType: 'OPEN_GYM', amount: 100,
    baseAmount: 100, discountAmount: 0, recurring: true, status: 'READY', startsAt: '01-11-2026', endsAt: '2027-11-01', recurringMonths: 12 }));
  lines[2].endsAt = '2027-12-01'; lines[3].recurring = false; lines[4].status = 'EXISTING_RECURRING';
  const grouped = groupFamilyRecurringLines(lines);
  assert.equal(grouped.length, 4); assert.equal(grouped[0].amount, 200); assert.equal(grouped[0].groupLines.length, 2);
  assert.equal(groupFamilyRecurringLines(lines, 'SEPARATE').length, 5);
});

test('one family page creates one fixed discounted series, grants both members, and records one aggregate receipt', async () => {
  const f = fixture(true); const quote = await (await f.quote()).json();
  assert.equal(quote.items.length, 1); assert.equal(quote.items[0].amount, 702);
  assert.deepEqual(quote.items[0].groupLines.map(line => line.amount), [252, 450]);
  const request = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  const responses = await Promise.all([f.post('family-split/create', request), f.post('family-split/create', request)]);
  assert.ok(responses.some(response => response.status === 200));
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.equal(f.calls.find(call => call.url.endsWith('/GetUrl')).body.Items[0].UnitPrice, 702);
  assert.equal((await f.post('family-split/verify', request)).status, 200);
  assert.equal(f.state().payload.payments.length, 0);
  const [payer, child] = f.state().payload.users;
  assert.equal(payer.recurringMemberships.OPEN_GYM.amount, 252);
  assert.equal(child.recurringMemberships.GROUP_ANNUAL.amount, 450);
  assert.equal(child.recurringMemberships.GROUP_ANNUAL.groupAmount, 702);
  assert.equal(child.recurringMemberships.GROUP_ANNUAL.status, 'PENDING_FIRST_CHARGE');
  const sale = f.signed.get('sale-1'); Object.assign(sale, { RecurringSaleChargeNumber: 1, TransactionParamJ: 0 });
  assert.equal((await f.post('webhook', sale)).status, 200);
  assert.equal((await f.post('webhook', sale)).status, 200);
  assert.equal(f.state().payload.payments.length, 1);
  assert.equal(f.state().payload.payments[0].amount, 702);
  assert.equal(f.state().payload.payments[0].traineeId, 'payer');
  assert.equal(f.state().payload.payments[0].familyMemberPlans.length, 2);
  assert.equal(f.state().payload.users[1].recurringMemberships.GROUP_ANNUAL.status, 'ACTIVE');
  // Failure affects this shared instruction, not an unrelated paid nutrition plan.
  f.state().payload.users[1].secondaryMemberships = ['NUTRITION_PLAN'];
  Object.assign(sale, { SaleId: 'decline', CustomerTransactionId: 'decline', RecurringSaleChargeNumber: 2, TransactionStatus: 4 });
  f.signed.set('decline', sale);
  assert.equal((await f.post('webhook', sale)).status, 200);
  for (const user of f.state().payload.users) assert.equal(Object.values(user.recurringMemberships)[0].status, 'PAYMENT_FAILED');
  assert.equal(f.state().payload.users[1].membershipStatus, 'ACTIVE');
  assert.equal(f.state().payload.payments.length, 1);
});

test('payer can select independent payments and cannot combine/change an already dispatched quote', async () => {
  const f = fixture(true); let quote = await (await f.quote({ familyPaymentGrouping: 'SEPARATE' })).json();
  assert.equal(quote.items.length, 2);
  quote = await (await f.quote({ familyPaymentGrouping: 'COMBINED' })).json(); assert.equal(quote.items.length, 1);
  const request = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  await f.post('family-split/create', request);
  const retry = await (await f.quote({ familyPaymentGrouping: 'SEPARATE' })).json();
  assert.equal(retry.batchId, quote.batchId); assert.equal(retry.items.length, 1);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
});

test('separate one-off family payments do not require a recurring merchant page or recurring activation', async () => {
  const f = fixture(); f.state().payload.settings.membershipPlans[0].paymentMode = 'ONE_TIME';
  f.env.RIVHIT_ENABLE_RECURRING = 'false'; f.env.RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING = 'false'; f.env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN = '';
  const response = await f.quote({ familyPaymentGrouping: 'SEPARATE' }); assert.equal(response.status, 200);
  const quote = await response.json(); assert.equal(quote.items.length, 2); assert.ok(quote.items.every(item => !item.recurring));
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  assert.equal((await f.post('family-split/create', input)).status, 200);
  assert.equal(f.calls[0].body.GroupPrivateToken, 'fixture-manual');
  assert.equal(f.calls[0].body.CreateRecurringSale, false);
});

test('a non-lead unlinked/frozen/already-paid member blocks the entire group before provider dispatch', async () => {
  for (const mutate of [f => { f.state().payload.users[1].familyPayerId = 'other'; },
    f => { f.state().payload.users[1].isMembershipFrozen = true; },
    f => { f.state().payload.payments.push({ traineeId: 'child', membershipTypePurchased: 'GROUP_ANNUAL', status: 'PAID', amount: 500, timestamp: new Date().toISOString() }); }]) {
    const f = fixture(true); const quote = await (await f.quote()).json(); mutate(f);
    const response = await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true, amount: 1 });
    assert.ok([403, 409].includes(response.status)); assert.equal(f.calls.length, 0);
  }
});

test('adding a family member never replaces or recharges an existing shared instruction', async () => {
  const f = fixture(true); const quote = await (await f.quote()).json();
  const request = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  await f.post('family-split/create', request); await f.post('family-split/verify', request);
  f.state().payload.users.push({ id: 'new', name: 'New', role: 'TRAINEE', familyId: 'fam', familyPayerId: 'payer' });
  const added = { memberId: 'new', memberName: 'New', membershipType: 'GROUP_ANNUAL', participation: 'INCLUDED' };
  const next = await (await f.quote({ familyMembersCount: 3, familyMemberPlans: [...members, added], discountCode: undefined })).json();
  assert.equal(next.items.filter(item => item.status === 'EXISTING_RECURRING').length, 2);
  const due = next.items.find(item => item.status === 'READY'); assert.equal(due.memberId, 'new'); assert.equal(due.amount, 500); assert.equal(due.groupLines, undefined);
  assert.equal((await f.post('family-split/create', { batchId: next.batchId, itemId: due.id, acknowledged: true })).status, 200);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 2);
});

test('manager must explicitly confirm shared cancellation; all linked entitlements end together', async () => {
  const f = fixture(true); const quote = await (await f.quote()).json();
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  await f.post('family-split/create', input);
  const sale = f.signed.get('sale-1'); Object.assign(sale, { RecurringSaleChargeNumber: 1, TransactionParamJ: 0 });
  await f.post('webhook', sale); f.asManager();
  const paymentId = f.state().payload.payments[0].id;
  let cancellations = 0; const providerFetch = f.env.RIVHIT_FETCH;
  f.env.RIVHIT_FETCH = async (url, options) => {
    if (url.endsWith('/RecurringSaleCancel')) { cancellations++; return Response.json({ Status: 0 }); }
    return providerFetch(url, options);
  };
  assert.equal((await f.post('admin/cancel-recurring', { paymentId, reason: 'fixture cancellation' })).status, 409);
  assert.equal(cancellations, 0);
  assert.equal((await f.post('admin/cancel-recurring', { paymentId, reason: 'fixture cancellation', confirmFamilySeries: true })).status, 200);
  assert.equal(cancellations, 1);
  for (const user of f.state().payload.users) assert.ok(Object.values(user.recurringMemberships)[0].cancelledAt);
  assert.ok(f.state().payload.recurringCheckouts[0].cancelledAt);
});

function fixture(bothRecurring = false) {
  const configuredCatalog = structuredClone(catalog);
  if (bothRecurring) configuredCatalog[1].paymentMode = 'RECURRING';
  let state = { revision: 1, payload: { users: [
    { id: 'payer', name: 'Payer Example', role: 'TRAINEE', familyId: 'fam', isFamilyPayer: true, membershipType: 'OPEN_GYM', membershipStatus: 'DEBT' },
    { id: 'child', name: 'Child Example', role: 'TRAINEE', familyId: 'fam', familyPayerId: 'payer', membershipType: 'GROUP_ANNUAL', membershipStatus: 'DEBT' }
  ], settings: { membershipPlans: configuredCatalog }, payments: [], discountCodes: [{ id: 'coupon', code: 'SAVE10', discountPercent: 10, isSingleUse: true }], messages: [] } };
  let journal = { revision: 0, payload: null }, signed = new Map(), calls = [], count = 0;
  let authenticatedUser = 'payer', authenticatedRole = 'TRAINEE';
  const continuations = new Map();
  const clone = obj => structuredClone(obj);
  const store = {
    async getRecurringContinuation(_club, order) { return continuations.get(order) || null; },
    async saveRecurringContinuation(_club, order, user, encrypted) { continuations.set(order, { user_id: user, encrypted_checkout: encrypted }); },
    async getSession() { return { club_id: 'test', user_id: authenticatedUser }; },
    async getAccount() { return { user_id: authenticatedUser, role: authenticatedRole }; },
    async getClubState() { return clone(state); },
    async putClubState(_club, payload, revision) {
      if (state.revision !== revision) return { conflict: true };
      state = { payload: clone(payload), revision: revision + 1 }; return { conflict: false };
    },
    async getFamilySplitCheckout(_club, user) { return user === 'payer' ? clone(journal) : { revision: 0, payload: null }; },
    async putFamilySplitCheckout(_club, user, payload, revision) {
      assert.equal(user, 'payer'); if (journal.revision !== revision) return false;
      journal = { payload: clone(payload), revision: revision + 1 }; return true;
    }
  };
  const env = { STATE_STORE: store, CLUB_ID: 'test', RIVHIT_ENVIRONMENT: 'production',
    RIVHIT_GROUP_PRIVATE_TOKEN: 'fixture-manual', RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN: 'fixture-recurring',
    RIVHIT_ENABLE_RECURRING: 'true', RIVHIT_RECURRING_CALENDAR_VERIFIED: 'true',
    RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING: 'true',
    PAYMENT_SIGNING_SECRET: 'fixture-not-a-secret', PUBLIC_APP_URL: 'https://club.test/',
    RIVHIT_FETCH: async (url, init) => {
      const body = JSON.parse(init.body); calls.push({ url, body });
      if (url.endsWith('/GetUrl')) {
        const id = `sale-${++count}`;
        signed.set(id, { SaleId: id, Custom1: body.Custom1, Amount: body.Items[0].UnitPrice, TransactionAmount: body.Items[0].UnitPrice,
          CustomerTransactionId: `tx-${count}`, ...(body.CreateRecurringSale ? { RecurringId: `series-${count}`, RecurringSaleChargeNumber: 0, TransactionStatus: 0, TransactionParamJ: 5 } : {}) });
        return Response.json({ Status: 0, URL: `https://icredit.rivhit.co.il/payment/${id}`, PrivateSaleToken: id });
      }
      if (url.endsWith('/SaleDetails')) return Response.json({ Status: 0, data: [signed.get(body.SalePrivateToken || body.SaleId)] });
      if (url.endsWith('/Verify')) return Response.json({ Status: 'VERIFIED' });
      throw new Error('Unexpected operation');
    }
  };
  const post = (path, body) => worker.fetch(new Request(`https://club.test/api/payments/rivhit/${path}`, {
    method: 'POST', headers: { Cookie: 'baly_session=fixture', 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }), env);
  const quote = (patch = {}) => post('create', { userId: 'payer', membershipType: 'FAMILY_MEMBERSHIP', mode: 'PRIMARY', familyBillingMode: 'CUSTOM_COMBINED',
    familyMembersCount: 2, familyMemberPlans: members, discountCode: 'SAVE10', quoteOnly: true, ...patch });
  return { env, quote, post, state: () => state, journal: () => journal, calls, signed,
    authenticate: user => { authenticatedUser = user; }, asManager: () => { authenticatedRole = 'MANAGER'; } };
}

test('mixed family checkout uses different pages, grants the beneficiary once, and resumes without duplicate dispatch', async () => {
  const f = fixture();
  const quote = await (await f.quote()).json();
  assert.equal(quote.split, true); assert.equal(quote.items.length, 2);
  assert.deepEqual(quote.items.map(item => item.amount), [252, 450]);
  assert.equal(f.calls.length, 0);
  const batchId = quote.batchId;
  const first = { batchId, itemId: quote.items[0].id, acknowledged: true };
  const race = await Promise.all([f.post('family-split/create', first), f.post('family-split/create', first)]);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.ok(race.some(response => response.status === 200));
  const retry = await f.post('family-split/create', first); assert.equal(retry.status, 200);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
  assert.equal(f.calls.find(call => call.url.endsWith('/GetUrl')).body.GroupPrivateToken, 'fixture-manual');
  assert.equal((await f.post('family-split/verify', first)).status, 200);
  assert.equal(f.state().payload.payments.length, 1);
  assert.equal(f.state().payload.payments[0].amount, 252);
  assert.equal((await f.post('family-split/create', first)).status, 409);
  const resumed = await (await f.quote()).json(); assert.equal(resumed.batchId, batchId);
  const second = { batchId, itemId: quote.items[1].id, acknowledged: true };
  assert.equal((await f.post('family-split/create', second)).status, 200);
  const recurringRequest = f.calls.filter(call => call.url.endsWith('/GetUrl'))[1].body;
  assert.equal(recurringRequest.GroupPrivateToken, 'fixture-recurring');
  assert.equal(recurringRequest.Items[0].UnitPrice, 450);
  assert.equal(recurringRequest.RecurringSaleCount, 12);
  assert.equal((await f.post('family-split/verify', second)).status, 200);
  assert.equal(f.state().payload.users[1].membershipStatus, 'ACTIVE'); // Verified J5 grants provisional access, never a receipt.
  assert.equal(f.state().payload.payments.length, 1);
  assert.equal(f.state().payload.users[1].recurringMemberships.GROUP_ANNUAL.status, 'PENDING_FIRST_CHARGE');
  const sale = f.signed.get('sale-2');
  Object.assign(sale, { RecurringSaleChargeNumber: 1, TransactionParamJ: 0 });
  assert.equal((await f.post('webhook', sale)).status, 200);
  assert.equal((await f.post('webhook', sale)).status, 200);
  assert.equal(f.state().payload.payments.length, 2);
  const receipt = f.state().payload.payments.find(payment => payment.traineeId === 'child');
  assert.equal(receipt.amount, 450); assert.equal(receipt.familyPayerId, 'payer'); assert.equal(receipt.discountCode, 'SAVE10');
  assert.equal(f.state().payload.users[1].membershipStatus, 'ACTIVE');
  Object.assign(sale, { SaleId: 'charge-2', CustomerTransactionId: 'tx-next', RecurringSaleChargeNumber: 2 });
  f.signed.set('charge-2', sale);
  assert.equal((await f.post('webhook', sale)).status, 200);
  assert.equal(f.state().payload.payments[0].amount, 450); // coupon already used, contract price unchanged.
  assert.equal(f.state().payload.discountCodes[0].isUsed, true);
});

test('split checkout cannot create a payment for an unlinked family member or accept client prices', async () => {
  const f = fixture();
  const quote = await (await f.quote()).json();
  f.state().payload.users[1].familyPayerId = 'other';
  assert.equal((await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[1].id, acknowledged: true, amount: 1 })).status, 403);
  assert.equal(f.calls.length, 0);
});

test('another family member cannot dispatch or inspect the payer batch', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  f.authenticate('child');
  assert.equal((await f.quote()).status, 403);
  assert.equal((await f.post('family-split/status', { batchId: quote.batchId })).status, 404);
  assert.equal(f.calls.length, 0);
});

test('unknown provider failure never retries GetUrl or silently moves to another billing type', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  let attempts = 0;
  f.env.RIVHIT_FETCH = async () => { attempts++; throw new Error('fixture-timeout'); };
  const input = { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true };
  assert.equal((await f.post('family-split/create', input)).status, 502);
  assert.equal((await f.post('family-split/create', input)).status, 409);
  assert.equal(attempts, 1);
});

test('family retry recovers encrypted original page even if its journal checkout write was lost', async () => {
  for (const status of ['REVIEW', 'DISPATCHING']) {
    const f = fixture(); const quote = await (await f.quote()).json();
    const line = quote.items.find(item => item.recurring);
    const input = { batchId: quote.batchId, itemId: line.id, acknowledged: true };
    const first = await (await f.post('family-split/create', input)).json();
    const sale = f.signed.get('sale-1');
    Object.assign(sale, { RecurringId: '00000000-0000-0000-0000-000000000000', Token: '00000000-0000-0000-0000-000000000000',
      TransactionStatus: null, TransactionAmount: 0, TransactionParamJ: undefined });
    const journalLine = f.journal().payload.items.find(item => item.id === line.id);
    delete journalLine.checkout; journalLine.status = status;
    const response = await f.post('family-split/create', input);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).url, first.url);
    assert.equal(f.journal().payload.items.find(item => item.id === line.id).status, 'PAGE');
    assert.equal(f.journal().payload.items.find(item => item.id === line.id).checkout.url, first.url);
    assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
    assert.equal(f.state().payload.payments.length, 0);
  }
});

test('existing recurring, current-month manual receipts and excluded members are not charged again', () => {
  const receipts = [
    { traineeId: 'child', membershipTypePurchased: 'GROUP_ANNUAL', status: 'PAID', timestamp: new Date().toISOString(), providerRecurringSaleId: 'existing' },
    { traineeId: 'payer', membershipTypePurchased: 'OPEN_GYM', status: 'PAID', timestamp: new Date().toISOString(), amount: 280 }
  ];
  const lines = familySplitLines(members, catalog, receipts, { discountPercent: 10 }, true);
  assert.deepEqual(lines.map(line => line.status), ['ALREADY_PAID', 'EXISTING_RECURRING']);
  assert.equal(familySplitLines([{ ...members[0], participation: 'SKIP' }, members[1]], catalog, [], null, true).length, 1);
  const familyReceipt = [{ membershipTypePurchased: 'FAMILY_MEMBERSHIP', status: 'PAID', timestamp: new Date().toISOString(), familyMemberPlans: members }];
  assert.deepEqual(familySplitLines(members, catalog, familyReceipt, null, true).map(line => line.status), ['ALREADY_PAID', 'ALREADY_PAID']);
});

test('a manual payment arriving after the quote is caught again before dispatch', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  f.state().payload.payments.push({ traineeId: 'payer', membershipTypePurchased: 'OPEN_GYM', status: 'PAID', timestamp: new Date().toISOString(), amount: 280 });
  assert.equal((await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true })).status, 409);
  assert.equal(f.calls.length, 0);
  assert.equal(f.journal().payload.items[0].status, 'ALREADY_PAID');
});

test('operator switches still prevent all provider calls for a new mixed batch', async () => {
  const f = fixture(); f.env.RIVHIT_ENABLE_RECURRING = 'false';
  const response = await f.quote(); assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'RECURRING_DISABLED');
  assert.equal(f.calls.length, 0); assert.equal(f.journal().payload, null);
});

test('family split activation is a separate default-off switch, including existing checkout creation', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  f.env.RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING = 'false';
  assert.equal((await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true })).status, 503);
  assert.equal(f.calls.length, 0);
  const fresh = fixture(); delete fresh.env.RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING;
  const response = await fresh.quote(); assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'FAMILY_SPLIT_DISABLED');
});

test('quote refresh applies or removes a coupon immediately without cancellation or provider calls', async () => {
  const f=fixture();
  const initial=await (await f.quote({discountCode:undefined})).json();
  assert.equal(initial.discountCode,null);
  const repeat=await (await f.quote({discountCode:undefined})).json();
  assert.equal(repeat.batchId,initial.batchId);
  const discounted=await (await f.quote()).json();
  assert.equal(discounted.discountCode,'SAVE10');
  assert.notEqual(discounted.batchId,initial.batchId);
  assert.equal(discounted.items.reduce((sum,line)=>sum+line.amount,0),initial.items.reduce((sum,line)=>sum+line.amount,0)*.9);
  const cleared=await (await f.quote({discountCode:undefined})).json();
  assert.equal(cleared.discountCode,null);
  assert.equal(cleared.items.reduce((sum,line)=>sum+line.amount,0),initial.items.reduce((sum,line)=>sum+line.amount,0));
  assert.equal(f.calls.length,0);
});

test('skipping the payer updates the ready quote to charge only the included child', async () => {
  const f=fixture();const initial=await (await f.quote()).json();
  const response=await f.quote({familyMemberPlans:[{...members[0],participation:'SKIP'},members[1]]});
  assert.equal(response.status,200,await response.clone().text());
  const next=await response.json();assert.notEqual(next.batchId,initial.batchId);
  const lines=next.items.flatMap(item=>item.groupLines || [item]);
  assert.ok(lines.length>0);assert.ok(lines.every(line=>line.memberId==='child'));
  assert.equal(f.calls.length,0);
});

test('a receipt arriving after the first quote is labelled paid before confirming checkout', async () => {
  const f=fixture();const initial=await (await f.quote()).json();
  f.state().payload.payments.push({id:'new-paid',traineeId:'payer',membershipTypePurchased:'OPEN_GYM',status:'PAID',amount:280,date:new Date().toISOString(),isMock:false});
  const next=await (await f.quote()).json();assert.notEqual(next.batchId,initial.batchId);
  const paid=next.items.find(line=>line.memberId==='payer');assert.equal(paid.status,'ALREADY_PAID');
  assert.equal(next.items.filter(line=>line.status==='READY').length,1);
  assert.equal(f.calls.length,0);
});

test('a changed coupon or skipped payer never replaces a dispatched family checkout', async () => {
  const f=fixture(true);const initial=await (await f.quote()).json();
  assert.equal((await f.post('family-split/create',{batchId:initial.batchId,itemId:initial.items[0].id,acknowledged:true})).status,200);
  const next=await (await f.quote({discountCode:undefined,familyMemberPlans:[{...members[0],participation:'SKIP'},members[1]]})).json();
  assert.equal(next.batchId,initial.batchId);assert.equal(next.discountCode,'SAVE10');
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,1);
});

test('an undispatched quote can be cancelled, but not after creating a hosted payment page', async () => {
  const f = fixture(); const quote = await (await f.quote()).json();
  assert.equal((await (await f.post('family-split/cancel', { batchId: quote.batchId })).json()).cancelled, true);
  assert.equal((await f.post('family-split/create', { batchId: quote.batchId, itemId: quote.items[0].id, acknowledged: true })).status, 409);
  const next = await (await f.quote()).json(); assert.notEqual(next.batchId, quote.batchId);
  assert.equal((await f.post('family-split/create', { batchId: next.batchId, itemId: next.items[0].id, acknowledged: true })).status, 200);
  assert.equal((await (await f.post('family-split/cancel', { batchId: next.batchId })).json()).cancelled, false);
  assert.equal(f.calls.filter(call => call.url.endsWith('/GetUrl')).length, 1);
});

test('current chat summary does not reuse sent basket prices or coupon, and cannot dispatch a preview', async () => {
  const f=fixture(true);f.state().payload.discountCodes[0].isSingleUse=false;
  const initial=await (await f.quote()).json();
  await f.post('family-split/create',{batchId:initial.batchId,itemId:initial.items[0].id,acknowledged:true});
  const before=structuredClone(f.journal());
  const response=await f.quote({reviewCurrentSelection:true,discountCode:undefined,
    familyMemberPlans:[{...members[0],participation:'SKIP'},members[1]]});
  assert.equal(response.status,200,await response.clone().text());
  const next=await response.json();
  assert.equal(next.discountCode,null);assert.equal(next.previewOnly,true);assert.equal(next.blockedByPreviousCheckout,true);
  assert.ok(next.items.every(line=>line.memberId==='child'));assert.equal(next.items[0].amount,500);
  assert.deepEqual(f.journal(),before,'preview does not replace or cancel sent journal');
  assert.equal((await f.post('family-split/create',{batchId:next.batchId,itemId:next.items[0].id,acknowledged:true})).status,404);
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,1);
  const discounted=await (await f.quote({reviewCurrentSelection:true,familyMemberPlans:[{...members[0],participation:'SKIP'},members[1]]})).json();
  assert.equal(discounted.items[0].amount,450);assert.equal(discounted.discountCode,'SAVE10');
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,1);
});

test('a skipped payer can buy an unrelated child service while retaining the original sent page', async () => {
  const f=fixture(true);f.state().payload.discountCodes[0].isSingleUse=false;
  const initial=await (await f.quote()).json();
  const original=await (await f.post('family-split/create',{batchId:initial.batchId,itemId:initial.items[0].id,acknowledged:true})).json();
  const oldLine=structuredClone(f.journal().payload.items[0]);
  const selection={reviewCurrentSelection:true,unifiedCheckout:true,discountCode:undefined,
    familyMemberPlans:[{...members[0],participation:'SKIP'},{...members[1],membershipType:'NUTRITION_PLAN'}]};
  const response=await f.quote(selection);assert.equal(response.status,200,await response.clone().text());
  const next=await response.json();assert.equal(next.previewOnly,undefined);assert.equal(next.items.length,1);
  assert.equal(next.items[0].memberId,'child');assert.equal(next.items[0].amount,300);
  assert.deepEqual(f.journal().payload.items.find(item=>item.id===oldLine.id),oldLine);
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,1);
  const status=await (await f.post('family-split/status',{batchId:next.batchId})).json();
  assert.deepEqual(status.items,next.items,'automatic continuation sees only the current selection');
  const discounted=await (await f.quote({...selection,discountCode:'SAVE10'})).json();
  assert.equal(discounted.items[0].amount,270);
  assert.deepEqual(f.journal().payload.items.find(item=>item.id===oldLine.id),oldLine);
  const dispatch=await f.post('family-split/create',{batchId:next.batchId,itemId:next.items[0].id,acknowledged:true});
  assert.equal(dispatch.status,200,await dispatch.clone().text());
  const created=f.calls.filter(call=>call.url.endsWith('/GetUrl'));
  assert.equal(created.length,2);assert.equal(created[1].body.Items[0].UnitPrice,270);
  assert.ok(original.url);assert.equal(f.state().payload.payments.length,0,'no fake payment completion or benefits granted');
  assert.equal((await (await f.post('family-split/cancel',{batchId:next.batchId})).json()).cancelled,false);
  const childPayment={batchId:next.batchId,itemId:next.items[0].id};
  assert.equal((await f.post('family-split/verify',childPayment)).status,200);
  const paymentCount=f.state().payload.payments.length;
  assert.equal((await f.post('family-split/verify',childPayment)).status,200);
  assert.equal(f.state().payload.payments.length,paymentCount,'new child receipt remains idempotent');
  const overlap=await (await f.quote({...selection,familyMemberPlans:[{...members[0],participation:'SKIP'},members[1]]})).json();
  assert.equal(overlap.previewOnly,true,'completing the new selection cannot hide an unresolved older page from duplicate checks');
  assert.deepEqual(f.journal().payload.items.find(item=>item.id===oldLine.id),oldLine);
  assert.equal((await f.post('family-split/verify',{batchId:initial.batchId,itemId:oldLine.id})).status,200,
    'the original return link still verifies after changing the visible selection');
  assert.equal(f.journal().payload.items.find(item=>item.id===oldLine.id).status,'SETUP');
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,2);
});

test('Meni/Noam regression: paid family group coverage removes Open Gym from the fresh summary of an old page',async()=>{
  const f=fixture(true), initial=await (await f.quote({discountCode:undefined})).json();
  await f.post('family-split/create',{batchId:initial.batchId,itemId:initial.items[0].id,acknowledged:true});
  const original=structuredClone(f.journal().payload.items[0]);
  f.state().payload.payments.push({id:'family-paid',membershipTypePurchased:'FAMILY_MEMBERSHIP',status:'PAID',
    timestamp:new Date().toISOString(),familyMemberPlans:members.map(member=>({...member,membershipType:'GROUP_ANNUAL'}))});
  const response=await f.quote({reviewCurrentSelection:true,discountCode:undefined,
    familyMemberPlans:[{...members[0],participation:'SKIP'},{...members[1],membershipType:'OPEN_GYM'}]});
  assert.equal(response.status,200,await response.clone().text());
  const next=await response.json();assert.equal(next.items.length,1);assert.equal(next.items[0].memberId,'child');
  assert.equal(next.items[0].status,'ALREADY_PAID');assert.equal(next.items.filter(item=>item.status==='READY').length,0);
  assert.equal(next.previewOnly,undefined);assert.equal(next.completed,true);
  assert.deepEqual(f.journal().payload.items.find(item=>item.id===original.id),original);
  assert.equal(f.calls.filter(call=>call.url.endsWith('/GetUrl')).length,1);
});

test('paid group coverage excludes Open Gym before grouping and discount allocation',()=>{
  const now=new Date(), receipts=[{traineeId:'payer',membershipTypePurchased:'GROUP_ANNUAL',status:'PAID',timestamp:now.toISOString()}];
  const lines=familySplitLines(members,catalog,receipts,{discountAmount:20},true,now);
  assert.equal(lines[0].status,'ALREADY_PAID');assert.equal(lines[0].discountAmount,undefined);
  assert.equal(lines[1].amount,480);
  for(const patch of [{isMock:true},{refundedAt:now.toISOString()},{status:'PENDING'}]){
    assert.equal(familySplitLines(members,catalog,[{...receipts[0],...patch}],null,true,now)[0].status,'READY');
  }
  const grouped=[{...receipts[0],traineeId:'other',membershipTypePurchased:'FAMILY_MEMBERSHIP',familyMemberPlans:[
    {memberId:'payer',membershipType:'GROUP_ANNUAL',participation:'INCLUDED'}]}];
  assert.equal(familySplitLines(members,catalog,grouped,null,true,now)[0].status,'ALREADY_PAID');
  grouped[0].familyMemberPlans[0].memberId='unrelated';
  assert.equal(familySplitLines(members,catalog,grouped,null,true,now)[0].status,'READY');
});

test('a sent combined page covers every beneficiary and survives hidden completed selections',()=>{
  const sent={id:'combined:old',status:'PAGE',checkout:{url:'original'},groupLines:[
    {memberId:'payer',membershipType:'OPEN_GYM'},{memberId:'child',membershipType:'OPEN_GYM'}]};
  const previous={id:'batch',items:[sent],fingerprint:'old'};
  for(const memberId of ['payer','child'])assert.equal(rebaseFamilySplitSelection(previous,{items:[
    {id:`${memberId}:OPEN_GYM`,memberId,membershipType:'OPEN_GYM',status:'READY'}]}),null);
  const next=rebaseFamilySplitSelection(previous,{fingerprint:'new',items:[
    {id:'child:GROUP_ANNUAL',memberId:'child',membershipType:'GROUP_ANNUAL',status:'ALREADY_PAID'}]});
  assert.deepEqual(next.items[0],sent);assert.equal(publicFamilySplit(next).completed,true);
  const later=rebaseFamilySplitSelection(next,{fingerprint:'later',items:[
    {id:'child:OPEN_GYM',memberId:'child',membershipType:'OPEN_GYM',status:'READY'}]});
  assert.equal(later,null,'hidden unresolved page still blocks overlapping purchases');
});
