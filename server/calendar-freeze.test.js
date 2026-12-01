import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeMember,requestMembershipCancellation} from '../shared/membership-freeze.js';
import {membershipFrozenOn} from '../shared/freeze-access.js';
import {appendUserChangeMessages} from './user-change-messages.js';
import {mergePayloadForUser} from './auth.js';
import {saveMembershipCancellation} from './membership-freeze.js';
import {applyVerifiedPurchaseToUsers} from './index.js';

const now=new Date('2026-12-18T10:00:00Z');
function payload(){
  const common={seriesId:'11111111-1111-4111-8111-111111111111',orderId:'order',status:'ACTIVE',groupAmount:1152,groupSize:3,endsAt:'2027-12-01'};
  const member=(id,amount)=>({id,name:`Fixture ${id}`,role:'TRAINEE',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:'2027-02-01',familyId:'family',familyPayerId:'payer',recurringMemberships:{OPEN_GYM:{...common,amount}}});
  return {users:[{...member('payer',450),isFamilyPayer:true},member('child',252),member('third',450),{id:'manager',role:'MANAGER'},{id:'coach',role:'COACH'}],messages:[],payments:[],sessions:[],openGymSessions:[]};
}
test('a mid-month request freezes the full selected calendar month, with full credit eligibility but no financial write',()=>{
  const before=payload(),result=freezeMember(before,'payer','TRAINEE','payer','request-calendar',now,'2026-12');
  assert.equal(result.freeze.startedAt,'2026-12-01');assert.equal(result.freeze.endsAtExclusive,'2027-01-01');
  assert.equal(result.freeze.fullMonthCreditEligible,true);assert.equal(result.freeze.plans[0].monthlyAmount,450);
  assert.deepEqual(result.payload.payments,before.payments);assert.deepEqual(result.payload.users[0].recurringMemberships,before.users[0].recurringMemberships);
  assert.throws(()=>freezeMember(before,'payer','TRAINEE','payer','request-invalid',now,'2026-11'),/לבחור/);
  assert.throws(()=>freezeMember(before,'payer','TRAINEE','payer','request-invalid',now,'2028-01'),/לבחור/);
});
test('future freezes block their session dates, not the period before or after; old bookings are not deleted',()=>{
  const before=payload();before.openGymSessions=[{id:'dec',date:'2026-12-22',registeredUsers:[]},{id:'jan',date:'2027-01-12',registeredUsers:[]},{id:'historic',date:'2026-12-10',registeredUsers:['payer']}];
  const result=freezeMember(before,'payer','TRAINEE','payer','request-calendar',now,'2027-01').payload;
  const user=result.users[0];assert.equal(membershipFrozenOn(user,'2026-12-22'),false);assert.equal(membershipFrozenOn(user,'2027-01-12'),true);assert.equal(membershipFrozenOn(user,'2027-02-01'),false);
  assert.equal(user.isMembershipFrozen,false,'legacy clients must not treat a scheduled freeze as immediate');
  const incoming=structuredClone(result);incoming.openGymSessions.forEach(s=>{if(s.id!=='historic')s.registeredUsers=['payer'];});
  const saved=mergePayloadForUser(result,incoming,'payer','TRAINEE');
  assert.deepEqual(saved.openGymSessions.map(s=>s.registeredUsers),[['payer'],[],['payer']]);
});
test('manager receives actionable family amounts, full-month rule and restoration warning, once only',()=>{
  const before=payload(),frozen=freezeMember(before,'payer','TRAINEE','payer','request-calendar',now,'2026-12').payload;
  const saved=appendUserChangeMessages(before,frozen,now),notice=saved.messages.find(m=>m.id.startsWith('msg-membership-billing-'));
  assert.equal(notice.receiverId,'manager');assert.match(notice.content,/דצמבר 2026/);assert.match(notice.content,/₪702.00 במקום ₪1152.00/);
  assert.match(notice.content,/לחודש מלא/);assert.match(notice.content,/אם חודש ההקפאה כבר שולם/);assert.match(notice.content,/2027-01-01/);
  assert.equal(appendUserChangeMessages(before,saved,now).messages.filter(m=>m.id===notice.id).length,1);
  assert.equal(saved.messages.filter(m=>m.id.startsWith('msg-membership-billing-') && m.receiverId==='coach').length,0);
});
test('overlapping family freezes reduce allocations exactly once and unknown allocations produce no invented amount',()=>{
  const first=freezeMember(payload(),'payer','TRAINEE','payer','request-first',now,'2026-12').payload;
  const next=freezeMember(first,'payer','TRAINEE','child','request-second',now,'2026-12').payload;
  const message=appendUserChangeMessages(first,next,now).messages.find(m=>m.id.includes('billing-freeze-child'));
  assert.match(message.content,/₪450.00 במקום ₪1152.00/);
  const unknown=payload();unknown.users=unknown.users.filter(u=>u.id!=='third');
  const updated=freezeMember(unknown,'payer','TRAINEE','payer','request-first',now,'2026-12').payload;
  const warning=appendUserChangeMessages(unknown,updated,now).messages.find(m=>m.id.startsWith('msg-membership-billing-'));
  assert.match(warning.content,/חסר או לא תואם/);assert.doesNotMatch(warning.content,/₪702.00/);
});
test('cancellation is member-scoped, respects notice, sends manager adjustment and survives stale save/late receipt',async()=>{
  const before=payload(),result=requestMembershipCancellation(before,'payer','TRAINEE','child','cancel-request',now);
  assert.equal(result.effectiveDate,'2027-01-18');assert.deepEqual(result.payload.users[0],before.users[0]);
  assert.equal(requestMembershipCancellation(result.payload,'payer','TRAINEE','child','cancel-request',now).unchanged,true);
  const notice=appendUserChangeMessages(before,result.payload,now).messages.find(m=>m.id.startsWith('msg-membership-billing-'));
  assert.match(notice.content,/₪900.00 במקום ₪1152.00/);assert.match(notice.content,/2027-01-18/);assert.match(notice.content,/לא חושב כאן זיכוי יחסי אוטומטי/);
  const stale=mergePayloadForUser(result.payload,before,'manager','MANAGER');assert.equal(stale.users[1].cancellationEffectiveDate,'2027-01-18');
  const paid=applyVerifiedPurchaseToUsers(result.payload.users,'child',{m:'OPEN_GYM',d:'PRIMARY'},252);assert.equal(paid[1].cancellationEffectiveDate,'2027-01-18');
  let state={payload:before,revision:1};const store={getClubState:async()=>structuredClone(state),putClubState:async(_,next,rev)=>{if(rev!==state.revision)return {conflict:true};state={payload:next,revision:rev+1};return {conflict:false};}};
  await Promise.all([saveMembershipCancellation(store,'test','payer','TRAINEE','child','cancel-request',now),saveMembershipCancellation(store,'test','payer','TRAINEE','child','cancel-request',now)]);
  assert.equal(state.payload.messages.filter(m=>m.id.startsWith('msg-membership-billing-')).length,1);
  assert.throws(()=>requestMembershipCancellation(before,'third','TRAINEE','child','cancel-forged',now),/הרשאה/);
});
