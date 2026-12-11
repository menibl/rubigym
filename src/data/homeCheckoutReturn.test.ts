import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { canonicalAppEntry } from './publicSiteRouting';
import { checkCheckoutReturns } from './checkoutReturnChecks';
import { PendingCheckoutRecoveryCard } from '../components/PendingCheckoutRecoveryCard';

test('home return preserves membership route and original saved order; completion renders without resume/create/restart or payment changes', async () => {
  for (const kind of ['RECURRING', 'FAMILY'] as const) {
    const target = canonicalAppEntry('https://home.balywellness.com/?workspace=my_membership&surface=app');
    assert.equal(target, 'https://balywellness.com/?workspace=my_membership&surface=app');
    const saved = Object.freeze({ id: `existing-${kind}`, kind, label: 'בקשה קיימת לדמה', amount: 280, canRestart: false });
    const payments = Object.freeze([Object.freeze({ id: 'existing-paid-fixture', amount: 280, status: 'PAID' })]);
    const snapshot = JSON.stringify({ saved, payments });
    const source = readFileSync(new URL('../components/PendingCheckoutRecovery.tsx', import.meta.url), 'utf8');
    const functionBody = source.slice(source.indexOf('export function PendingCheckoutRecovery')).replace('export function', 'function');
    const js = transformSync(functionBody, { loader: 'tsx', jsx: 'transform', jsxFactory: 'React.createElement', target: 'es2022' }).code;
    const values: unknown[] = [], refs: { current: unknown }[] = [], effects: (() => unknown)[] = [];
    let stateIndex = 0, refIndex = 0, mounting = true;
    const calls: string[] = [];
    const useState = (initial: unknown) => {
      const index = stateIndex++;
      if (!(index in values)) values[index] = initial;
      return [values[index], (next: unknown) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }];
    };
    const useRef = (initial: unknown) => refs[refIndex++] ||= { current: initial };
    const useEffect = (effect: () => unknown) => { if (mounting) effects.push(effect); };
    const blocked = () => { calls.push('FORBIDDEN_MUTATION'); throw new Error('No create, resume, restart, SMS or provider write permitted'); };
    const component = new Function('React', 'useEffect', 'useRef', 'useState', 'isPagesDemoMode', 'onPaymentPageReturn',
      'listRecoverableCheckouts', 'checkCheckoutReturns', 'checkSavedCheckout', 'continueFamilySplitPayment',
      'restartUndispatchedCheckout', 'resumeSavedCheckout', 'PendingCheckoutRecoveryCard', 'document',
      `${js};return PendingCheckoutRecovery;`)(React, useEffect, useRef, useState, () => false, () => () => {},
      async () => { calls.push('status'); return [saved]; }, checkCheckoutReturns,
      async (id: string) => { assert.equal(id, saved.id); calls.push('check-original'); return { phase: 'READY' }; },
      blocked, blocked, blocked, PendingCheckoutRecoveryCard,
      { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
    component({ userId: 'fixture-only' });
    effects.forEach(effect => effect());
    for (let tick = 0; tick < 8; tick++) await Promise.resolve();
    mounting = false; stateIndex = 0; refIndex = 0;
    const html = renderToStaticMarkup(component({ userId: 'fixture-only' }));
    assert.ok(html.includes('השלמת תשלום</button>'));
    assert.ok(html.indexOf('השלמת תשלום</button>') < html.indexOf('<details'));
    assert.deepEqual(calls, ['status', 'check-original']);
    assert.equal(JSON.stringify({ saved, payments }), snapshot);
  }
});
