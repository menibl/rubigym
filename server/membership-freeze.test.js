import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeMember,freezeEligibility,monthAfter} from '../shared/membership-freeze.js';
import {saveMembershipFreeze,previewFreezeBilling} from './membership-freeze.js';
import {mergePayloadForUser} from './auth.js';
import worker,{applyVerifiedPurchaseToUsers} from './index.js';

const now=new Date('2026-12-01T08:00:00Z');
const contract={seriesId:'11111111-1111-4111-8111-111111111111',orderId:'order',status:'ACTIVE',amount:450,groupAmount:1152,groupSize:3,endsAt:'2027-11-01',paidUntil:'2027-01-01'};
function payload(){return {users:[{id:'payer',name:'Fixture Payer',role:'TRAINEE',isFamilyPayer:true,familyId:'family',membershipType:'GROUP_ANNUAL',membershipStatus:'ACTIVE',membershipExpiry:'2027-01-01',membershipExpiryExclusive:true,recurringMemberships:{GROUP_ANNUAL:contract}},
  {id:'child',name:'Fixture Child',role:'TRAINEE',familyId:'family',familyPayerId:'payer',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:'2027-01-01'},
  {id:'other',role:'TRAINEE'}],payments:[{id:'receipt',status:'PAID',amount:1152}],messages:[],sessions:[],openGymSessions:[]};}

test('freeze is immediate, exactly one calendar month, and changes no receipt, term or other member',()=>{
  const before=payload(), result=freezeMember(before,'payer','TRAINEE','payer','request-0001',now);
  const frozen=result.payload.users[0];
  assert.equal(frozen.isMembershipFrozen,true);assert.equal(frozen.membershipFrozenUntil,'2026-12-31');assert.equal(result.freeze.endsAtExclusive,'2027-01-01');
  assert.equal(result.freeze.billingStatus,'REVIEW_REQUIRED');assert.equal(result.freeze.plans[0].monthlyAmount,450);
  assert.deepEqual(result.payload.payments,before.payments);assert.deepEqual(frozen.recurringMemberships,before.users[0].recurringMemberships);
  assert.equal(frozen.membershipExpiry,before.users[0].membershipExpiry);assert.deepEqual(result.payload.users.slice(1),before.users.slice(1));
  assert.equal(freezeMember(result.payload,'payer','TRAINEE','payer','request-0001',now).unchanged,true);
  assert.throws(()=>freezeMember(result.payload,'payer','TRAINEE','payer','request-0002',now),/כבר מוקפא/);
  assert.equal(monthAfter('2026-01-31'),'2026-02-28');assert.equal(monthAfter('2028-01-31'),'2028-02-29');
  assert.equal(monthAfter('2028-02-29',12),'2029-02-28');
});
test('eligibility and authorization stay server owned; parent can freeze only its own linked child',()=>{
  assert.throws(()=>freezeMember(payload(),'other','TRAINEE','payer','request-0001',now),/הרשאה/);
  assert.throws(()=>freezeMember(payload(),'other','COACH','payer','request-0001',now),/הרשאה/);
  assert.equal(freezeMember(payload(),'payer','TRAINEE','child','request-0001',now).payload.users[1].isMembershipFrozen,true);
  assert.ok(freezeEligibility({...payload().users[0],membershipFreezeUsedAt:'2026-06-01'},now));
  assert.ok(freezeEligibility({...payload().users[0],membershipType:'PERSONAL_TRAINING',recurringMemberships:{}},now));
  assert.ok(freezeEligibility({...payload().users[0],recurringMemberships:{},membershipExpiry:'2026-11-01'},now));
});
test('a delayed verified payment cannot unfreeze access or reset annual freeze usage',()=>{
  const frozen=freezeMember(payload(),'payer','TRAINEE','payer','request-0001',now).payload;
  const users=applyVerifiedPurchaseToUsers(frozen.users,'payer',{m:'GROUP_ANNUAL',d:'PRIMARY',t:now.getTime()},450);
  assert.equal(users[0].isMembershipFrozen,true);
  assert.equal(users[0].membershipFreezeUsedAt,'2026-12-01');
  assert.deepEqual(users[0].membershipFreezes,frozen.users[0].membershipFreezes);
});
test('a stale manager save cannot erase or forge server freeze journal and flags',()=>{
  const before=payload(),frozen=freezeMember(before,'payer','TRAINEE','payer','request-0001',now).payload;
  const merged=mergePayloadForUser(frozen,before,'manager','MANAGER');
  assert.deepEqual(merged.users[0].membershipFreezes,frozen.users[0].membershipFreezes);assert.equal(merged.users[0].isMembershipFrozen,true);
  const forged=structuredClone(before);forged.users[1].membershipFreezes=[{id:'fake'}];forged.users[1].isMembershipFrozen=true;
  assert.equal(mergePayloadForUser(before,forged,'manager','MANAGER').users[1].membershipFreezes,undefined);
  assert.equal(mergePayloadForUser(before,forged,'manager','MANAGER').users[1].isMembershipFrozen,undefined);
});
test('concurrent retries persist one freeze, without provider writes or lost unrelated changes',async()=>{
  let state={payload:payload(),revision:1},writes=0;
  const store={getClubState:async()=>structuredClone(state),putClubState:async(_,next,revision)=>{
    if(revision!==state.revision)return {conflict:true};state={payload:next,revision:revision+1};writes++;return {conflict:false};}};
  await Promise.all([saveMembershipFreeze(store,'test','payer','TRAINEE','payer','request-0001',now),saveMembershipFreeze(store,'test','payer','TRAINEE','payer','request-0001',now)]);
  assert.equal(writes,1);assert.equal(state.payload.users[0].membershipFreezes.length,1);
  await assert.rejects(saveMembershipFreeze(store,'test','payer','TRAINEE','payer','!',now),/מזהה/);
});
test('billing preview only reads details and never mistakes an active instruction for a paid charge',async()=>{
  const user=freezeMember(payload(),'payer','TRAINEE','payer','request-0001',now).payload.users[0],calls=[];
  const result=await previewFreezeBilling(user,user.membershipFreezes[0].id,async(path)=>{calls.push(path);return {Status:0,data:{IsActive:true}};});
  assert.deepEqual(calls,['/RecurringSaleDetails']);assert.equal(result.applied,false);
  assert.equal(result.plans[0].providerInstructionVerified,true);assert.equal(result.plans[0].proposedCombinedAmount,702);
  assert.equal(user.membershipFreezes[0].plans[0].creditStatus,'AWAITING_VERIFICATION');
  const failed=await previewFreezeBilling(user,user.membershipFreezes[0].id,async()=>({error_code:0,Status:1,data:{IsActive:true}}));
  assert.equal(failed.plans[0].providerInstructionVerified,false);
  let reads=0;
  const timeout=await previewFreezeBilling(user,user.membershipFreezes[0].id,async()=>{reads++;throw new Error('Timeout');});
  assert.equal(reads,1);assert.equal(timeout.applied,false);assert.equal(timeout.plans[0].providerInstructionVerified,false);
  const changed=structuredClone(user);changed.recurringMemberships.GROUP_ANNUAL.amount=999;
  const stale=await previewFreezeBilling(changed,user.membershipFreezes[0].id,async()=>{throw new Error('must not read changed binding');});
  assert.equal(stale.plans[0].providerInstructionVerified,false);
});
test('freeze HTTP endpoint requires a session and denies unrelated members',async()=>{
  const store={getSession:async()=>({club_id:'test',user_id:'other'}),getAccount:async()=>({role:'TRAINEE',user_id:'other'}),getClubState:async()=>({payload:payload(),revision:1})};
  const request=cookie=>new Request('https://fixture.test/api/membership/freeze',{method:'POST',headers:{'Content-Type':'application/json',...(cookie ? {Cookie:'baly_session=fixture'}:{})},body:JSON.stringify({memberId:'payer',requestId:'request-0001'})});
  assert.equal((await worker.fetch(request(false),{STATE_STORE:store})).status,401);
  assert.equal((await worker.fetch(request(true),{STATE_STORE:store})).status,403);
});
