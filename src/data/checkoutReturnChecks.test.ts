import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkCheckoutReturns } from './checkoutReturnChecks';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PendingCheckoutRecoveryCard } from '../components/PendingCheckoutRecoveryCard';

test('return checks have bounded concurrency, isolate errors and cap the request list', async () => {
  let active = 0, peak = 0;
  const results: string[] = [];
  const errors: string[] = [];
  await checkCheckoutReturns(Array.from({ length: 30 }, (_, id) => ({ id: String(id) })), new AbortController().signal, async id => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 1)); active--;
    if (id === '1') throw new Error('temporary failure');
    return { phase: 'READY' };
  }, (item, value, error) => { if (error) errors.push(item.id); else { assert.deepEqual(value, { phase: 'READY' }); results.push(item.id); } });
  assert.equal(peak, 2); assert.equal(results.length, 19); assert.deepEqual(errors, ['1']);
  assert.ok(!results.includes('20'));
});

test('leaving checkout aborts queued checks and discards late responses', async () => {
  const controller = new AbortController();
  let calls = 0, callbacks = 0;
  await checkCheckoutReturns([{ id: 'a' }, { id: 'b' }, { id: 'c' }], controller.signal, async () => {
    calls++; controller.abort(); return { phase: 'READY' };
  }, () => { callbacks++; });
  assert.equal(calls, 1); assert.equal(callbacks, 0);
});

test('automatic checks run on entry, page return and visible return without redirect, create or release', () => {
  const client = readFileSync(new URL('./rivhitPayments.ts', import.meta.url), 'utf8');
  const component = readFileSync(new URL('../components/PendingCheckoutRecovery.tsx', import.meta.url), 'utf8');
  const check = client.slice(client.indexOf('export const checkSavedCheckout'), client.indexOf('export const restartUndispatchedCheckout'));
  assert.match(check, /retryPaymentApproval\(\(\) => checkoutRecovery\('check'/);
  assert.match(check, /delays: \[2000, 5000\]/);
  assert.match(check, /result.synced \|\| result.phase === 'COMPLETED'/);
  assert.doesNotMatch(check, /location|sessionStorage|startRivhitPayment|familySplitAction|checkoutRecovery\('(resume|restart)'/);
  const automatic = component.slice(0, component.indexOf('const act ='));
  assert.match(automatic, /onPaymentPageReturn/);
  assert.match(automatic, /visibilitychange/);
  assert.match(automatic, /20_000/);
  assert.match(automatic, /checkCheckoutReturns\(result, controller.signal, checkSavedCheckout/);
  assert.match(automatic, /return \(\) => controller.abort\(\)/);
  assert.match(automatic, /\[userId, refresh\]/);
  assert.doesNotMatch(automatic, /await (resumeSavedCheckout|continueFamilySplitPayment|restartUndispatchedCheckout)|setInterval|location.assign/);
  assert.match(component, /autoController.current\?\.abort\(\)/);
  const card = readFileSync(new URL('../components/PendingCheckoutRecoveryCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /checks\[item.id\]\?\.phase !== 'COMPLETED'/);
  assert.match(component, /onContinue=\{item => void act\(item\)\}/);
});

test('completion is the first action; explanations and restart stay collapsed for individual and family requests', () => {
  for (const kind of ['RECURRING', 'FAMILY'] as const) {
    const html = renderToStaticMarkup(React.createElement(PendingCheckoutRecoveryCard, {
      items: [{ id: 'fixture', kind, label: 'בקשת דמה', amount: 280, canRestart: true }],
      checks: { fixture: { phase: 'READY' } }, busy: false, message: '',
      onContinue() {}, onRestart() {}, onRefresh() {},
    }));
    assert.ok(html.indexOf('השלמת תשלום</button>') < html.indexOf('<details'));
    assert.match(html, /w-full/);
    assert.match(html, /<summary[^>]*>פרטים נוספים<\/summary>/);
    assert.doesNotMatch(html, /<details[^>]*\sopen[\s=>]/);
    assert.ok(html.indexOf('שחרור בקשה') > html.indexOf('<details'));
    assert.ok(html.indexOf('פתיחת הדף אינה אישור תשלום') > html.indexOf('<details'));
    assert.equal((html.match(/השלמת תשלום<\/button>/g) || []).length, 1);
  }
});

test('approved requests cannot be paid again; in-flight actions stay disabled and errors remain visible', () => {
  const props = { items: [{ id: 'fixture', kind: 'RECURRING' as const, label: 'בדיקה', canRestart: true }],
    checks: { fixture: { phase: 'COMPLETED' } }, busy: false, message: '', onContinue() {}, onRestart() {}, onRefresh() {} };
  const approved = renderToStaticMarkup(React.createElement(PendingCheckoutRecoveryCard, props));
  assert.ok(approved.includes('התשלום אושר — אין צורך לשלם שוב'));
  assert.ok(!approved.includes('השלמת תשלום'));
  assert.ok(!approved.includes('שחרור בקשה'));
  const busy = renderToStaticMarkup(React.createElement(PendingCheckoutRecoveryCard, { ...props,
    checks: { fixture: { phase: 'READY' } }, busy: true, message: 'שגיאת בדיקה גלויה' }));
  assert.match(busy, /disabled=""/);
  assert.ok(busy.indexOf('שגיאת בדיקה גלויה') > busy.indexOf('</details>'));
});

test('recovery mounts once above the membership navigation and account content in both interface shells', () => {
  const dashboard = readFileSync(new URL('../components/TraineeDashboard.tsx', import.meta.url), 'utf8');
  const surface = readFileSync(new URL('../prototype/StagingLogicChat.tsx', import.meta.url), 'utf8');
  assert.equal((dashboard.match(/<PendingCheckoutRecovery /g) || []).length, 1);
  assert.match(dashboard, /priority=\{!STAGING_CONVERSATION_ENABLED && <PendingCheckoutRecovery/);
  const membership = dashboard.slice(dashboard.indexOf('<StagingMembershipSurface'));
  assert.ok(membership.indexOf('priority={!STAGING_CONVERSATION_ENABLED') < membership.indexOf('<RecurringMembershipNotice'));
  const shell = surface.slice(surface.indexOf('export function StagingMembershipSurface'), surface.indexOf('function StagingCheckoutResult'));
  assert.match(shell, /\{priority\}<ChatInterfaceSwitch\/>\{children\}/);
  assert.ok(shell.lastIndexOf('{priority}') < shell.indexOf('<h2'));
});
