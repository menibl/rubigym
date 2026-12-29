import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { membershipStatusLabel, TraineeMembershipStatus } from './TraineeMembershipStatus';
import { MembershipStatus, MembershipType, type User } from '../types';
import { membershipExpired } from '../../shared/membership-calendar.js';
import { primaryMembershipExpired } from '../data/membershipRenewal';
const user = { id: 'u', name: 'מתאמן לדוגמה', membershipStatus: MembershipStatus.ACTIVE, membershipExpiry: '2026-11-01', membershipExpiryExclusive: true } as User;
const today = '2026-10-27';
test('annual Open Gym expiry remains visible before receipt sync',()=>{
  const member:User={...user,membershipType:MembershipType.OPEN_GYM,membershipExpiry:'2026-12-01',
    recurringMemberships:{OPEN_GYM:{seriesId:'example',orderId:'example',amount:1,status:'PENDING_FIRST_CHARGE',endsAt:'2027-11-01'}}};
  const html=renderToStaticMarkup(<TraineeMembershipStatus user={member}/>);
  assert.ok(html.includes('01/11/2027'));
  assert.match(html,/ממתין לאימות החיוב הראשון/);
  assert.doesNotMatch(html,/2026-12-01|תשלום מאומת עד/);
  assert.equal(membershipExpired(member,'2026-12-29'),false);
});
test('January payment boundary is not the October contract end',()=>{
  const member:User={...user,membershipType:MembershipType.GROUP_MONTHLY,membershipExpiry:'2027-01-01',
    recurringMemberships:{GROUP_MONTHLY:{seriesId:'test',orderId:'test',amount:1,status:'ACTIVE',endsAt:'2027-10-01',paidUntil:'2027-01-01'}}};
  const html=renderToStaticMarkup(<TraineeMembershipStatus user={member}/>);
  assert.ok(html.includes('תוקף המנוי לפי הוראת הקבע: <bdi>01/10/2027'));
  assert.match(html,/תשלום מאומת עד <bdi>2027-01-01/);
  assert.equal(primaryMembershipExpired(member,'2027-01-01'),false);
  assert.equal(membershipExpired(member,'2027-01-01'),false);
  assert.equal(membershipExpired({...member,recurringMemberships:undefined},'2027-01-01'),true);
  assert.equal(membershipExpired(member,'2027-10-01'),true);
});
test('active status is explicitly an entitlement setting, never a payment receipt', () => {
  assert.equal(membershipStatusLabel(user, today), 'מנוי פעיל לפי הגדרת המערכת');
  const html = renderToStaticMarkup(<TraineeMembershipStatus user={user} />);
  assert.doesNotMatch(html, /שולם/); assert.match(html, /2026-11-01/); assert.match(html, /בתחילת התאריך/);
});
test('manual approval, expired approval, freeze and cancellation take precedence over active status', () => {
  assert.equal(membershipStatusLabel({ ...user, offlinePaymentApproved: true }, today), 'אישור חריג מנהל — בתוקף');
  assert.equal(membershipStatusLabel({ ...user, offlinePaymentApproved: true, membershipExpiry: '2026-10-01' }, today), 'תוקף המנוי פג');
  assert.equal(membershipStatusLabel({ ...user, isMembershipFrozen: true }, today), 'המנוי מוקפא');
  assert.equal(membershipStatusLabel({ ...user, cancellationEffectiveDate: today }, today), 'המנוי בוטל');
});
test('missing or invalid expiry cannot be displayed as an active paid term', () => {
  for (const expiry of [undefined, 'invalid', '2026-02-30']) assert.equal(membershipStatusLabel({ ...user, membershipExpiry: expiry }, today), 'תוקף מנוי לא הוגדר');
});
test('explicit exclusive expiry is expired on the first, legacy inclusive expiry remains valid that day', () => {
  assert.equal(membershipStatusLabel(user, '2026-11-01'), 'תוקף המנוי פג');
  assert.equal(membershipStatusLabel({ ...user, membershipExpiryExclusive: false }, '2026-11-01'), 'מנוי פעיל לפי הגדרת המערכת');
});
test('manual override and not-paying exemption are labelled, not inferred as receipts', () => {
  const html = renderToStaticMarkup(<TraineeMembershipStatus user={{ ...user, offlinePaymentApproved: true, membershipExpiryManualOverride: true, paymentReminderExempt: true }} />);
  assert.match(html, /אינו הוכחת תשלום/); assert.match(html, /אינו מעיד כשלעצמו/); assert.match(html, /תזכורות תשלום כבויות/);
});
