import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {CardUpdateScope, CardUpdateRetryConsent} from '../components/RecurringCardUpdate';

test('shared card preview discloses every affected member/plan and does not call a card change a payment', () => {
  const html = renderToStaticMarkup(<CardUpdateScope instruction={{seriesId: 'fixture', amount: 780, members: [
    {userId: 'payer', name: 'ראש משפחה', type: 'OPEN_GYM', amount: 280},
    {userId: 'child', name: 'בן משפחה', type: 'GROUP_MONTHLY', amount: 500}
  ]}}/>);
  for (const value of ['ראש משפחה', 'בן משפחה', '280.00', '500.00', 'כל המסלולים', 'לא מסומן כשולם', 'מועדי החיוב והמנויים לא ישתנו']) assert.ok(html.includes(value));
  assert.doesNotMatch(html, /<input|<iframe/);
});

test('card adapter keeps prototype/provider fences and opaque-only browser requests; no public card input', () => {
  const adapter = readFileSync(new URL('./rivhitPayments.ts', import.meta.url), 'utf8');
  const view = readFileSync(new URL('../components/RecurringCardUpdate.tsx', import.meta.url), 'utf8');
  const block = adapter.slice(adapter.indexOf('export interface CardUpdateInstruction'), adapter.indexOf('export async function', adapter.indexOf('export async function recurringCardUpdate(') + 1));
  assert.match(block, /if \(STAGING_CONVERSATION_ENABLED\) return \{enabled: false/);
  assert.match(block, /const response = await fetch\(/);
  assert.match(adapter, /assertOriginalTestUrl/);
  assert.match(view, /result.stage !== 'PAGE_CREATED'/);
  assert.match(view, /result.stage !== 'CONFIRMED'/);
  assert.match(view, /submitted.current/);
  assert.doesNotMatch(view, /<iframe|\.Token|\.privateSaleToken|type="(?:text|number|tel)"/);
});

test('pilot risk is explicit, unchecked by default and blocks start until separately accepted', () => {
  const html = renderToStaticMarkup(<CardUpdateRetryConsent checked={false} disabled={false} onChange={() => {}}/>);
  assert.match(html, /ייתכן חיוב בפועל בכרטיס החדש/);
  assert.match(html, /חיובים קודמים שנכשלו/);
  assert.match(html, /ההוראה המשפחתית כולה/);
  assert.match(html, /type="checkbox"/);
  assert.doesNotMatch(html, /checked=""/);
  const view = readFileSync(new URL('../components/RecurringCardUpdate.tsx', import.meta.url), 'utf8');
  assert.match(view, /requiresRetryConsent && !retryAccepted/);
  assert.match(view, /setRetryAccepted\(false\)/);
  assert.match(view, /acceptProviderRetryRisk: retryAccepted/);
});
