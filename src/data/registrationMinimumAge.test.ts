import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const source = readFileSync(new URL('../components/AuthGateway.tsx', import.meta.url), 'utf8');
const callback = source.slice(source.indexOf('const handleRegistrationDetails ='), source.indexOf('const handleRegistrationPayment ='));

async function submit(age: number, healthApproved = true, agreementApproved = true) {
  let completed = 0, error = '';
  const fixture = {
    registerFirstName: 'Fixture', registerLastName: 'Person', registerName: 'Fixture Person', registerUsername: 'fixture',
    registerEmail: 'fixture@example.com', registerPassword: 'fixture-password', registerBirthDate: '2014-12-17',
    registrationUserId: '', users: [], healthApproved, agreementApproved, pushApproved: false,
    EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, UserRole: { CALENDAR_VIEWER: 'CALENDAR_VIEWER' },
    hasFullPersonName: () => true, calculateAge: () => age, resetMessages() {},
    setError: (message: string) => { error = message; },
    handleRegistrationPayment: async () => { completed++; },
  };
  const js = transformSync(callback, { loader: 'ts', target: 'es2022' }).code;
  const handler = new Function('fixture', `const {${Object.keys(fixture).join(',')}}=fixture; ${js}; return handleRegistrationDetails;`)(fixture);
  await handler({ preventDefault() {} });
  return { completed, error };
}

test('actual individual registration allows ages 12–15 and keeps older applicants eligible', async () => {
  for (const age of [12, 13, 14, 15, 16, 18, 40]) assert.deepEqual(await submit(age), { completed: 1, error: '' });
});

test('under-12 self-registration stays blocked with the updated family-account guidance', async () => {
  for (const age of [0, 10, 11]) {
    const result = await submit(age);
    assert.equal(result.completed, 0); assert.match(result.error, /מגיל 12/); assert.match(result.error, /חשבון משפחתי/);
    assert.doesNotMatch(result.error, /16/);
  }
});

test('lower minimum age does not bypass signed health declaration or club agreement', async () => {
  const health = await submit(12, false, true);
  assert.equal(health.completed, 0); assert.match(health.error, /הבריאות/);
  const agreement = await submit(12, true, false);
  assert.equal(agreement.completed, 0); assert.match(agreement.error, /הצטרפות/);
  const form = readFileSync(new URL('../components/HealthDeclarationForm.tsx', import.meta.url), 'utf8');
  assert.match(form, /const isMinor = age > 0 && age < 18/);
  assert.match(form, /isMinor && \(!parentName.trim\(\)/);
});
