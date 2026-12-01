import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MembershipFreezeStatus} from '../components/MembershipFreezeStatus';
import {freezeMember} from '../../shared/membership-freeze.js';
import {User} from '../types';

const user={id:'fixture',role:'TRAINEE',name:'Fixture',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:'2027-02-01'} as User;
test('member freeze status separates access from unapplied billing and extension',()=>{
  const result=freezeMember({users:[user]},user.id,user.role,user.id,'fixture-request',new Date('2026-12-01T08:00:00Z'));
  const html=renderToStaticMarkup(<MembershipFreezeStatus user={result.payload.users[0] as User}/>);
  assert.match(html,/הקפאת המנוי הופעלה/);assert.match(html,/ללא אישור מאמן/);
  assert.match(html,/טרם בוצעו/);assert.match(html,/ההארכה טרם יושמה/);assert.match(html,/לא בוצע קיזוז או החזר/);
  assert.doesNotMatch(html,/<button/);
});
test('legacy request is visibly pending and manager activation uses the new endpoint',()=>{
  const html=renderToStaticMarkup(<MembershipFreezeStatus user={{...user,membershipFreezeRequestedAt:'2026-11-30T10:00:00Z'}} manager/>);
  assert.match(html,/בקשת הקפאה ישנה — טרם הופעלה/);assert.match(html,/הפעלת בקשה ישנה לחודש הנבחר/);assert.match(html,/type="month"/);
});
test('no request or history means no invented freeze status',()=>{
  assert.equal(renderToStaticMarkup(<MembershipFreezeStatus user={user}/>),'');
});
