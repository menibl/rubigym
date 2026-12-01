import test,{beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MembershipFreezeStatus} from '../components/MembershipFreezeStatus';
import {freezeMember,cancelMemberFreeze} from '../../shared/membership-freeze.js';
import {User} from '../types';

const user={id:'fixture',role:'TRAINEE',name:'Fixture',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:'2027-02-01'} as User;
// The component reads the club clock. Do not let a calendar rollover turn an
// active-freeze rendering fixture into an expired one in a later CI run.
beforeEach(context=>{
  if(!('mock' in context))throw new Error('Expected an individual test context');
  context.mock.timers.enable({apis:['Date'],now:new Date('2026-12-02T10:00:00Z')});
});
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

test('only manager sees unfreeze with a reason; member cannot cancel and expired freeze has no undo action',()=>{
  const frozen=freezeMember({users:[user]},user.id,user.role,user.id,'fixture-request',new Date('2026-12-01T08:00:00Z')).payload.users[0] as User;
  const manager=renderToStaticMarkup(<MembershipFreezeStatus user={frozen} manager/>);
  assert.match(manager,/ביטול הקפאה — מנהל בלבד/);assert.match(manager,/סיבה לביטול ההקפאה/);
  assert.match(manager,/ללא איפוס הניצול השנתי/);
  assert.doesNotMatch(renderToStaticMarkup(<MembershipFreezeStatus user={frozen}/>),/ביטול הקפאה — מנהל בלבד/);
  const expired={...frozen,isMembershipFrozen:false,membershipFrozenUntil:'2000-01-31',membershipFreezes:frozen.membershipFreezes!.map(record=>({...record,startedAt:'2000-01-01',endsAtExclusive:'2000-02-01'}))};
  assert.doesNotMatch(renderToStaticMarkup(<MembershipFreezeStatus user={expired} manager/>),/ביטול הקפאה — מנהל בלבד/);
});

test('cancelled freeze shows truthful status, no original adjustment/extension promise and no provider preview button',()=>{
  const frozen=freezeMember({users:[user,{id:'manager',role:'MANAGER'}]},user.id,user.role,user.id,'fixture-request',new Date('2026-12-01T08:00:00Z')).payload;
  const cancelled=cancelMemberFreeze(frozen,'manager','MANAGER',user.id,frozen.users[0].membershipFreezes![0].id,'undo-request','בחירה בטעות',new Date('2026-12-02T08:00:00Z')).payload.users[0] as User;
  const html=renderToStaticMarkup(<MembershipFreezeStatus user={cancelled} manager/>);
  assert.match(html,/ההקפאה בוטלה על ידי מנהל/);assert.match(html,/ניצול ההקפאה השנתית לא אופס/);assert.match(html,/בחירה בטעות/);
  assert.match(html,/אין להחיל אוטומטית את בקשת הקיזוז המקורית/);
  assert.doesNotMatch(html,/ההארכה טרם יושמה|בדיקת הוראה ברווחית|ביטול הקפאה — מנהל בלבד/);
});

test('legacy frozen member without a journal has a manager undo control',()=>{
  const legacy={...user,isMembershipFrozen:true,membershipFrozenUntil:'2099-01-01'};
  assert.match(renderToStaticMarkup(<MembershipFreezeStatus user={legacy} manager/>),/ביטול הקפאה — מנהל בלבד/);
});
