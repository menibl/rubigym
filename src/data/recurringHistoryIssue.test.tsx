import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RecurringMembershipNotice} from '../components/RecurringMembershipNotice';
import {RecurringFinanceStatus} from '../components/RecurringFinanceStatus';
import type {User} from '../types';
test('failed history attempt is visible to member and finance without treating the shared total as the member allocation',()=>{
  const user={id:'fixture',name:'Fixture',recurringMemberships:{OPEN_GYM:{seriesId:'fixture',orderId:'order',status:'ACTIVE',amount:280,groupAmount:560,groupSize:2,endsAt:'2027-12-01',
    billingIssue:{id:'issue',status:'REJECTED_ATTEMPT',code:'5',attemptedAt:'2026-12-01T10:00:00.000Z',seriesAmount:560}}}} as User;
  const member=renderToStaticMarkup(<RecurringMembershipNotice user={user}/>),finance=renderToStaticMarkup(<RecurringFinanceStatus users={[user]}/>);
  assert.match(member,/ניסיון חיוב שלא אושר/);assert.match(member,/סכום ההוראה כולה: ₪560/);
  assert.match(member,/סכום קבוע לכל חיוב: ₪280/);assert.match(finance,/ניסיון חיוב לא אושר/);
  assert.doesNotMatch(member,/<input|עדכון הכרטיס הושלם|חוב שולם/);
});
