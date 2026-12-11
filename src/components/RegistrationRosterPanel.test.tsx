import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RegistrationRosterPanel } from './RegistrationRosterPanel';
import type { User } from '../types';

test('dark staff roster renders all names, waiting and duplicate evidence without changing registrations', () => {
  const props = { registeredIds: ['one', 'two', 'two'], waitlistIds: ['three'],
    users: [{ id: 'one', name: 'מתאמן דמה ראשון' }, { id: 'two', name: 'מתאמן דמה שני' }, { id: 'three', name: 'ממתין דמה' }] as User[] };
  const before = JSON.stringify(props);
  const html = renderToStaticMarkup(<RegistrationRosterPanel {...props} />);
  for (const label of ['מתאמן דמה ראשון', 'מתאמן דמה שני', 'ממתין דמה', 'רישום כפול לבדיקה', 'רשימת המתנה', 'staff-booking-roster', 'registration-names']) assert.ok(html.includes(label), label);
  assert.doesNotMatch(html, /bg-zinc-100|text-zinc-900|text-slate-700/);
  assert.equal(JSON.stringify(props), before);
  const empty = renderToStaticMarkup(<RegistrationRosterPanel registeredIds={[]} waitlistIds={[]} users={[]} />);
  assert.ok(empty.includes('אין נרשמים')); assert.ok(!empty.includes('רשימת המתנה'));
});

test('roster text and heading colors exceed WCAG AA normal-text contrast against their app background', () => {
  const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  const color = (name: string) => {
    const hex = css.match(new RegExp(`--${name}:\\s*#([0-9a-f]{6});`))![1];
    const rgb = [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  };
  const background = color('app-surface-2');
  for (const foreground of ['app-text', 'app-gold-strong']) {
    const ratio = (color(foreground) + .05) / (background + .05);
    assert.ok(ratio >= 4.5, `${foreground} contrast ${ratio}`);
  }
  assert.match(css, /\.staff-booking-roster\s*\{[^}]*background-color: var\(--app-surface-2\)/);
  assert.match(css, /\.registration-names\s*\{ color: var\(--app-text\)/);
  const board = readFileSync(new URL('./TrainingCategoryBoard.tsx', import.meta.url), 'utf8');
  assert.match(board, /<RegistrationRosterPanel registeredIds=\{slot.registeredUsers\} waitlistIds=\{slot.waitlistUsers\}/);
});
