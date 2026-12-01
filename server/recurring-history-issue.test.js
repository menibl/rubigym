import test from 'node:test';
import assert from 'node:assert/strict';
import {recurringHistoryIssue,recordRecurringHistoryIssue,clearVerifiedHistoryIssue} from './recurring-history-issue.js';

function fixture(){
  const seriesId='11111111-1111-4111-8111-111111111111';
  return {seriesId,userId:'u',appUrl:'https://fixture.test',now:new Date('2026-12-01T12:00:00Z'),
    payload:{users:[{id:'u',name:'Fixture',role:'TRAINEE',phone:'0500000001',recurringMemberships:{OPEN_GYM:{seriesId,orderId:'o',status:'ACTIVE',amount:280,endsAt:'2027-10-01'}}},{id:'manager',name:'Manager',role:'MANAGER'},{id:'other',role:'TRAINEE'}],
      recurringCheckouts:[{userId:'u',orderId:'o',membershipType:'OPEN_GYM',endsAt:'2027-10-01',dispatchedAt:'2026-10-28T10:00:00Z',recurringSaleId:seriesId}],payments:[{id:'old-paid',amount:280,status:'PAID'}],messages:[]},
    details:{Amount:280,PhoneNumber:'0500000001',AutoCharge:true,IsActive:true,Currency:1,ProRata:false,RecurringCycle:3,RecurringDay:1,RecurringStep:1,RecurringSaleCount:12,ChargeCount:1,
      CreationDate:'2026-10-28T10:00:00Z',EndDate:'2027-10-01T00:00:00Z',IpnUrl:'https://fixture.test/api/payments/rivhit/webhook'},
    history:{error_code:0,RecurringSaleHistoryList:[{Amount:280,Timestamp:'2026-12-01T10:00:00Z',RivhitCode:5,StatusCode:2,StatusDescription:'must-not-store-provider-text'}]}};
}
test('history records an explicit rejected attempt without inventing a receipt, card-block reason or a counter',()=>{
  const f=fixture(),issue=recurringHistoryIssue(f);
  assert.equal(issue.code,'5');assert.equal(issue.status,'REJECTED_ATTEMPT');assert.equal(issue.seriesAmount,280);
  assert.doesNotMatch(JSON.stringify(issue),/must-not-store|Card|ChargeNumber/);
  for(const mutate of [f=>f.history.error_code=9,f=>f.history.RecurringSaleHistoryList[0].RivhitCode=0,f=>f.history.RecurringSaleHistoryList[0].RivhitCode=null,
    f=>f.history.RecurringSaleHistoryList[0].Timestamp='bad',f=>f.history.RecurringSaleHistoryList[0].Amount=1]){
    const copy=fixture();mutate(copy);assert.equal(recurringHistoryIssue(copy),null);
  }
  f.details.PhoneNumber='0509999999';assert.throws(()=>recurringHistoryIssue(f),/הטלפון/);
});
test('issue persistence and notices are idempotent and do not change access, receipts or other members',async()=>{
  const f=fixture();let state={payload:structuredClone(f.payload),revision:1};
  const store={getClubState:async()=>structuredClone(state),putClubState:async(_,payload,rev)=>{if(rev!==state.revision)return {conflict:true};state={payload,revision:rev+1};return {conflict:false};}};
  await Promise.all([recordRecurringHistoryIssue(store,'test',f),recordRecurringHistoryIssue(store,'test',f)]);
  assert.equal(state.payload.users[0].recurringMemberships.OPEN_GYM.billingIssue.code,'5');
  assert.equal(state.payload.users[0].recurringMemberships.OPEN_GYM.status,'ACTIVE');
  assert.deepEqual(state.payload.users[2],f.payload.users[2]);assert.deepEqual(state.payload.payments,f.payload.payments);
  assert.equal(state.payload.messages.length,2);assert.equal(await recordRecurringHistoryIssue(store,'test',f),false);
  assert.doesNotMatch(JSON.stringify(state.payload),/must-not-store-provider-text/);
  await clearVerifiedHistoryIssue(store,'test',f.seriesId,'2026-11-01T00:00:00.000Z');
  assert.ok(state.payload.users[0].recurringMemberships.OPEN_GYM.billingIssue);
  await clearVerifiedHistoryIssue(store,'test',f.seriesId,'2026-12-01T10:00:00.000Z');
  assert.equal(state.payload.users[0].recurringMemberships.OPEN_GYM.billingIssue,undefined);
  assert.equal(state.payload.users[0].recurringMemberships.OPEN_GYM.status,'ACTIVE');
});
