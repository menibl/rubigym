import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { BALY_APP_ORIGIN, bootstrapApiBase, canonicalAppEntry, isBalyLandingLocation } from './publicSiteRouting';

test('only the exact HTTPS landing origin gets same-origin bootstrap; test and production API settings stay unchanged elsewhere', () => {
  assert.equal(bootstrapApiBase(BALY_APP_ORIGIN, 'https://home.balywellness.com/'), '');
  for (const href of ['https://balywellness.com/', 'http://127.0.0.1:55440/', 'https://menibl.github.io/rubigym/',
    'https://home.balywellness.com.evil.invalid/', 'https://home.balywellness.com:444/', 'http://home.balywellness.com/']) {
    assert.equal(isBalyLandingLocation(href), false);
    assert.equal(bootstrapApiBase('https://fixture.invalid', href), 'https://fixture.invalid');
    assert.equal(canonicalAppEntry(href), null);
  }
});

test('landing remains available while app, family and payment-return links preserve path, query and hash on canonical app host', () => {
  for (const suffix of ['/', '/?utm_source=fixture', '/landing/', '/?surface=landing', '/#tracks', '/#club', '/#contact', '/#rubi', '/#top']) {
    assert.equal(canonicalAppEntry(`https://home.balywellness.com${suffix}`), null);
  }
  for (const suffix of ['/?screen=login&surface=app', '/?screen=register&plan=OPEN_GYM',
    '/?workspace=my_membership&contact=fixture', '/?rivhit=success&paymentReference=fixture',
    '/?workspace=my_membership#family', '/tv', '/#trainee-session-workout=fixture']) {
    assert.equal(canonicalAppEntry(`https://home.balywellness.com${suffix}`), `${BALY_APP_ORIGIN}${suffix}`);
  }
  assert.equal(canonicalAppEntry('https://home.balywellness.com/?screen=login&next=https://evil.invalid'),
    `${BALY_APP_ORIGIN}/?screen=login&next=https://evil.invalid`);
});

function originalBootstrap(href: string, fail = false) {
  const source = readFileSync(new URL('./clubServer.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('export async function getAppBootstrap'), source.indexOf('export type PasswordLoginResult'))
    .replace('export async function', 'async function');
  const js = transformSync(body, { loader: 'ts', target: 'es2022' }).code;
  const calls: string[] = [];
  const config = { surface: isBalyLandingLocation(href) ? 'landing' : 'app', appUrl: `${BALY_APP_ORIGIN}/`, plans: [], images: {} };
  const request = async (path: string, _init: unknown, base: string) => {
    calls.push(path);
    // Fake production CSP: an API request to another origin is rejected before
    // any server, SMS or payment provider can be reached.
    assert.equal(new URL(`${base}${path}`, href).origin, new URL(href).origin);
    if (fail) throw new TypeError('Fixture unavailable');
    return { config };
  };
  const run = new Function('isPagesDemoMode', 'window', 'request', 'apiBase', 'bootstrapApiBase', 'isBalyLandingLocation',
    'getPublicLandingConfig', 'getServerSession', 'getClubState', `${js};return getAppBootstrap;`)(
    () => false, { location: new URL(href) }, request, () => BALY_APP_ORIGIN, bootstrapApiBase, isBalyLandingLocation,
    async () => config, () => { throw new Error('Unexpected authentication'); }, () => { throw new Error('Unexpected DB read'); });
  return { run, calls };
}

test('actual bootstrap works under connect-src self and never sends auth/payment/SMS calls from the landing host', async () => {
  const fixture = originalBootstrap('https://home.balywellness.com/');
  assert.equal((await fixture.run()).config.surface, 'landing');
  assert.deepEqual(fixture.calls, ['/api/bootstrap']);
  const app = originalBootstrap('https://balywellness.com/');
  assert.equal((await app.run()).config.surface, 'app');
});

test('landing bootstrap outage falls back to landing config, not a broken login; app outages retain existing error behavior', async () => {
  const landing = originalBootstrap('https://home.balywellness.com/', true);
  assert.equal((await landing.run()).config.surface, 'landing');
  await assert.rejects(originalBootstrap('https://balywellness.com/', true).run(), /Fixture unavailable/);
  const source = readFileSync(new URL('./publicLanding.ts', import.meta.url), 'utf8');
  assert.match(source, /const surface = isBalyLandingLocation\(url.href\)/);
  assert.match(source, /isBalyLandingLocation\(url.href\) \? BALY_APP_ORIGIN/);
});

test('canonical navigation precedes bootstrap, respects demo fence, and does not replay writes or modify pending-payment storage', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const start = app.indexOf('const canonical =');
  const block = app.slice(start, app.indexOf('getAppBootstrap()', start));
  assert.match(block, /!isPagesDemoMode\(\) && canonicalAppEntry/);
  assert.match(block, /window.location.replace\(canonical\); return;/);
  assert.doesNotMatch(block, /fetch\(|localStorage|sessionStorage|Payment\(/);
});
