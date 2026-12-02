import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeMember,cancelMemberFreeze,freezeCancellationTarget,freezeEligibility} from '../shared/membership-freeze.js';
import {membershipFrozenOn} from '../shared/freeze-access.js';
import {hasActiveWorkoutGymMembership} from '../shared/workout-gym-access.js';
import {saveFreezeCancellation,previewFreezeBilling} from './membership-freeze.js';
import {appendUserChangeMessages} from './user-change-messages.js';
import {mergePayloadForUser} from './auth.js';
import worker,{applyVerifiedPurchaseToUsers} from './index.js';

const created=new Date('2026-12-02T10:00:00Z'),now=new Date('2026-12-12T10:00:00Z');
function fixture(month='2026-12') {
  const contract={seriesId:'11111111-1111-4111-8111-111111111111',orderId:'order',status:'ACTIVE',amount:280,groupAmount:500,groupSize:2,endsAt:'2027-12-01',paidUntil:'2027-01-01'};
  const member=(id,amount)=>({id,name:`Fixture ${id}`,role:'TRAINEE',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:'2027-02-01',membershipExpiryExclusive:true,
    familyId:'family',familyPayerId:'payer',recurringMemberships:{OPEN_GYM:{...contract,amount}}});
  const initial={users:[{...member('payer',280),isFamilyPayer:true},member('child',220),{id:'manager',role:'MANAGER'},{id:'coach',role:'COACH'}],
    messages:[],payments:[{id:'receipt',traineeId:'payer',status:'PAID',amount:500}],sessions:[{id:'existing',registeredUsers:['child']}],openGymSessions:[]};
  const frozen=freezeMember(initial,'payer','TRAINEE','child','initial-freeze',created,month).payload;
  const id=frozen.users[1].membershipFreezes[0].id;
  const cancel=(payload=frozen,patch={})=>cancelMemberFreeze(payload,patch.actor || 'manager',patch.role || 'MANAGER','child',patch.id || id,patch.request || 'cancel-request',patch.reason ?? 'הקפאה שנבחרה בטעות',patch.now || now);
  return {initial,frozen,id,cancel};
}

test('manager cancels active freeze immediately, preserving original history, yearly usage, money, other members and bookings',()=>{
  const f=fixture(),result=f.cancel(),user=result.payload.users[1];
  assert.equal(user.isMembershipFrozen,false);assert.equal(user.membershipFrozenUntil,undefined);
  assert.equal(user.membershipFreezeUsedAt,'2026-12-01');
  assert.equal(user.membershipFreezes[0].endsAtExclusive,'2026-12-12');
  assert.equal(user.membershipFreezes[0].originalEndsAtExclusive,'2027-01-01');
  assert.equal(user.membershipFreezes[0].cancelledBy,'manager');
  assert.equal(user.membershipFreezeReversals[0].originalStartedAt,'2026-12-01');
  assert.equal(membershipFrozenOn(user,'2026-12-05'),true,'historical freeze interval remains recorded');
  assert.equal(membershipFrozenOn(user,'2026-12-12'),false);assert.equal(membershipFrozenOn(user,'2026-12-20'),false);
  assert.equal(hasActiveWorkoutGymMembership(user,now),true);
  assert.match(freezeEligibility(user,now),/השנה כבר נוצלה/);
  for(const key of ['payments','sessions','openGymSessions'])assert.deepEqual(result.payload[key],f.frozen[key]);
  for(const key of ['membershipExpiry','membershipStatus','recurringMemberships'])assert.deepEqual(user[key],f.frozen.users[1][key]);
  assert.deepEqual(result.payload.users.filter(u=>u.id!=='child'),f.frozen.users.filter(u=>u.id!=='child'));
  assert.throws(()=>freezeMember(result.payload,'payer','TRAINEE','child','initial-freeze',created),/בוטלה/);
});

test('scheduled cancellation never blocks its original month, including on a previous-image date guard',()=>{
  const f=fixture('2027-01'),user=f.cancel().payload.users[1];
  assert.equal(user.membershipFreezes[0].originalEndsAtExclusive,'2027-02-01');
  assert.equal(membershipFrozenOn(user,'2027-01-10'),false);
  assert.equal(user.membershipFreezes.some(record=>record.startedAt<='2027-01-10' && '2027-01-10'<record.endsAtExclusive),false);
});

test('legacy active and requested freezes can be cancelled without inventing a journal or losing yearly usage',()=>{
  const f=fixture();
  for(const flags of [{isMembershipFrozen:true,membershipFreezeStartedAt:'2026-12-01',membershipFrozenUntil:'2026-12-31',membershipFreezeUsedAt:'2026-12-01'},
    {membershipFreezeRequestedAt:'2026-12-01T10:00:00Z'}]) {
    const payload=structuredClone(f.initial);Object.assign(payload.users[1],flags);
    const target=freezeCancellationTarget(payload.users[1],now);
    const result=f.cancel(payload,{id:target.id});
    assert.equal(result.payload.users[1].membershipFreezes,undefined);
    assert.equal(result.payload.users[1].membershipFreezeRequestedAt,undefined);
    assert.equal(result.reversal.kind,'LEGACY');
    assert.equal(result.payload.users[1].membershipFreezeUsedAt,flags.membershipFreezeUsedAt);
    const stale=mergePayloadForUser(result.payload,payload,'manager','MANAGER');
    assert.equal(stale.users[1].isMembershipFrozen,false);assert.equal(stale.users[1].membershipFreezeRequestedAt,undefined);
    assert.deepEqual(stale.users[1].membershipFreezeReversals,result.payload.users[1].membershipFreezeReversals);
    const changed=structuredClone(payload);changed.users[1].membershipFrozenUntil='2027-01-31';
    assert.throws(()=>f.cancel(changed,{id:target.id}),/השתנתה/);
  }
});

test('manager-only authorization, validation, stale targets and old completed freezes fail closed',()=>{
  const f=fixture();
  for(const patch of [{actor:'payer',role:'TRAINEE'},{actor:'child',role:'TRAINEE'},{actor:'coach',role:'COACH'},{actor:'coach',role:'MANAGER'}])assert.throws(()=>f.cancel(f.frozen,patch),/מנהל בלבד/);
  for(const patch of [{reason:' '},{request:'!'},{id:'different-freeze'}])assert.throws(()=>f.cancel(f.frozen,patch));
  assert.throws(()=>f.cancel(f.frozen,{now:new Date('2027-02-01T10:00:00Z')}),/השתנתה או כבר הסתיימה/);
  const ended=f.cancel().payload;
  assert.equal(f.cancel(ended).unchanged,true);
  assert.equal(f.cancel(ended,{request:'different-retry'}).unchanged,true);
  assert.throws(()=>f.cancel(ended,{id:'different-freeze'}),/שימש/);
  const expired=structuredClone(f.frozen);expired.users[1].recurringMemberships={};expired.users[1].membershipExpiry='2026-12-01';
  assert.equal(hasActiveWorkoutGymMembership(f.cancel(expired).payload.users[1],now),false,'unfreeze does not grant an unpaid/expired gym entitlement');
});

test('stale generic manager/client sync cannot erase cancellation, restore blocking or forge audit',()=>{
  const f=fixture(),cancelled=f.cancel().payload;
  const merged=mergePayloadForUser(cancelled,f.frozen,'manager','MANAGER');
  assert.equal(membershipFrozenOn(merged.users[1],'2026-12-20'),false);
  assert.deepEqual(merged.users[1].membershipFreezes,cancelled.users[1].membershipFreezes);
  assert.deepEqual(merged.users[1].membershipFreezeReversals,cancelled.users[1].membershipFreezeReversals);
  const paid=applyVerifiedPurchaseToUsers(cancelled.users,'child',{m:'OPEN_GYM',d:'PRIMARY',t:now.getTime()},220);
  assert.deepEqual(paid[1].membershipFreezeReversals,cancelled.users[1].membershipFreezeReversals);
  assert.equal(paid[1].isMembershipFrozen,false);
  const forged=structuredClone(f.initial);forged.users[1].membershipFreezeReversals=[{id:'fake'}];
  assert.equal(mergePayloadForUser(f.initial,forged,'manager','MANAGER').users[1].membershipFreezeReversals,undefined);
});

test('cancelled billing preview makes zero provider calls; overlapping family estimates exclude cancelled freezes',async()=>{
  const f=fixture(),cancelled=f.cancel().payload;
  await assert.rejects(previewFreezeBilling(cancelled.users[1],f.id,async()=>assert.fail('must not call provider')),/בוטלה/);
  const payerFrozen=freezeMember(cancelled,'payer','TRAINEE','payer','freeze-payer-new',now).payload;
  const notice=appendUserChangeMessages(cancelled,payerFrozen,now).messages.find(m=>m.id.startsWith('msg-membership-billing-'));
  assert.match(notice.content,/₪220.00 במקום ₪500.00/);
});

test('CAS conflict and concurrent repeats preserve unrelated writes and one detailed manager-only reversal notice',async()=>{
  const f=fixture();let state={payload:f.frozen,revision:1},inject=true;
  const store={getClubState:async()=>structuredClone(state),putClubState:async(_,payload,revision)=>{
    if(inject){inject=false;state.payload.payments.push({id:'concurrent',status:'PAID',amount:99});state.revision++;return {conflict:true};}
    if(revision!==state.revision)return {conflict:true};state={payload,revision:revision+1};return {conflict:false};}};
  const save=()=>saveFreezeCancellation(store,'test','manager','MANAGER','child',f.id,'cancel-request','הקפאה שנבחרה בטעות',now);
  await Promise.all([save(),save()]);
  assert.equal(state.payload.users[1].membershipFreezeReversals.length,1);
  assert.equal(state.payload.payments.length,2);
  const notices=state.payload.messages.filter(m=>m.id.startsWith('msg-membership-unfreeze-'));
  assert.equal(notices.length,1);assert.equal(notices[0].receiverId,'manager');
  assert.match(notices[0].content,/אינה הנחיה לביצוע/);assert.match(notices[0].content,/אין להשיב אוטומטית/);
});

test('HTTP unfreeze requires authenticated manager of this club and same-origin request',async()=>{
  const f=fixture();let actor='manager',role='MANAGER',club='test',state={payload:f.frozen,revision:1};
  const store={getSession:async()=>({club_id:club,user_id:actor}),getAccount:async()=>({user_id:actor,role}),getClubState:async()=>structuredClone(state),
    putClubState:async(_,payload,revision)=>{if(revision!==state.revision)return {conflict:true};state={payload,revision:revision+1};return {conflict:false};}};
  const request=(cookie=true,origin='https://fixture.test',body={memberId:'child',freezeId:f.id,requestId:'cancel-request',reason:'ביטול בדיקה'})=>worker.fetch(new Request('https://fixture.test/api/membership/freeze/cancel',{
    method:'POST',headers:{...(cookie?{Cookie:'baly_session=fixture'}:{}),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),{STATE_STORE:store,CLUB_ID:'test'});
  assert.equal((await request(false)).status,401);
  actor='payer';role='TRAINEE';assert.equal((await request()).status,403);
  actor='coach';role='COACH';assert.equal((await request()).status,403);
  actor='manager';role='MANAGER';club='other';assert.equal((await request()).status,403);club='test';
  assert.equal((await request(true,'https://evil.test')).status,403);
  assert.equal((await request()).status,200);assert.equal((await request()).status,200);
  assert.equal(state.payload.users[1].membershipFreezeReversals.length,1);
});
