import test from 'node:test';
import assert from 'node:assert/strict';
import {cardUpdateRuntimeEnv} from './card-update-runtime.js';
import {cardUpdateEnabled, cardUpdateRequiresRetryConsent} from './recurring-card-update.js';

const base = () => ({RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN: 'fixture-existing-page', PAYMENT_SIGNING_SECRET: 'fixture-key',
  PUBLIC_APP_URL: 'https://club.invalid/', STATE_STORE: {withRecurringSeriesLock() {}, getRecurringContinuation() {}, saveRecurringContinuation() {}}});
test('general operator control enables all payers with required consent, reusing only existing merchant config', async () => {
  const env = base();
  const result = await cardUpdateRuntimeEnv(env, async (path, encoding) => {
    assert.equal(path, '/run/gymflow-controls/card-update.json'); assert.equal(encoding, 'utf8');
    return JSON.stringify({version: 1, enabled: true, acceptProviderRetryRisk: true});
  });
  assert.equal(cardUpdateEnabled(result, 'first-payer'), true);
  assert.equal(cardUpdateEnabled(result, 'another-payer'), true);
  assert.equal(cardUpdateRequiresRetryConsent(result), true);
  assert.equal(result.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN, env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN);
  assert.equal(env.RIVHIT_ENABLE_CARD_UPDATE, undefined);
  const dedicated = await cardUpdateRuntimeEnv({...env, RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN: 'fixture-dedicated'}, async () => '{"version":1,"enabled":true,"acceptProviderRetryRisk":true}');
  assert.equal(dedicated.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN, 'fixture-dedicated');
});
test('missing control preserves legacy behavior; disable or invalid control fail closed, not a process crash', async () => {
  const env = {...base(), RIVHIT_ENABLE_CARD_UPDATE: 'true', RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED: 'true', RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN: 'fixture'};
  assert.deepEqual(await cardUpdateRuntimeEnv(env, async () => {throw Object.assign(new Error(), {code: 'ENOENT'});}), env);
  for (const content of ['{}', 'null', '[]', '{bad json', 'x'.repeat(513),
    '{"version":1,"enabled":false,"acceptProviderRetryRisk":false}', '{"version":1,"enabled":true,"acceptProviderRetryRisk":false}',
    '{"version":2,"enabled":true,"acceptProviderRetryRisk":true}', '{"version":1,"enabled":true,"acceptProviderRetryRisk":true,"Token":"not-accepted"}']) {
    assert.equal(cardUpdateEnabled(await cardUpdateRuntimeEnv(env, async () => content), 'payer'), false);
  }
  assert.equal(cardUpdateEnabled(await cardUpdateRuntimeEnv(env, async () => {throw new Error('fixture unreadable');}), 'payer'), false);
});
test('general control cannot enable a merchant that has no configured recurring or tokenization page', async () => {
  const env = base(); delete env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN;
  assert.equal(cardUpdateEnabled(await cardUpdateRuntimeEnv(env, async () => '{"version":1,"enabled":true,"acceptProviderRetryRisk":true}'), 'payer'), false);
});
