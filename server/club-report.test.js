import test from 'node:test';
import assert from 'node:assert/strict';
import {memberReport,receipts,monthReport} from '../shared/club-report.js';
import {project} from './team-read.js';

const today='2026-12-31';
const member={id:'u',name:'Example',role:'TRAINEE',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',
  membershipExpiry:'2026-12-01',membershipExpiryExclusive:true};
const contract={status:'ACTIVE',endsAt:'2027-10-01',paidUntil:'2026-12-01',seriesId:'private'};
const withPlan={...member,recurringMemberships:{OPEN_GYM:contract}};

test('stale paid period requires checking, not expiration; manager gets safe contract term',()=>{
  const row=memberReport(withPlan,today);
  assert.equal(row.expiry,contract.endsAt);
  assert.ok(row.active && row.review && !row.expired);
  const data={users:[{id:'m',role:'MANAGER'}, {...withPlan,recurringMemberships:{OPEN_GYM:{...contract,endsAt:'2099-10-01'}}}]};
  const result=project(data,'manager','m','read_members',{});
  assert.equal(result.members[0].expiry,'2099-10-01');
  assert.equal(result.members[0].profile_expiry,member.membershipExpiry);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('no blanket extension, failed and pending are not active, secondary coverage and boundaries',()=>{
  assert.ok(memberReport(member,today).expired);
  for(const status of ['PAYMENT_FAILED','PENDING_FIRST_CHARGE']){
    const row=memberReport({...member,recurringMemberships:{OPEN_GYM:{...contract,status}}},today);
    assert.ok(!row.active && row.review);
  }
  assert.equal(memberReport({...member,secondaryMemberships:['GROUP_ANNUAL'],recurringMemberships:{GROUP_ANNUAL:contract}},today).expired,false);
  assert.ok(memberReport({...member,membershipExpiry:today},today).expired);
  assert.ok(!memberReport({...member,membershipExpiry:today,membershipExpiryExclusive:false},today).expired);
  assert.ok(!memberReport({...member,isMembershipFrozen:true},today).expired);
  assert.ok(!memberReport({...member,recurringMemberships:{OPEN_GYM:{...contract,cancelledAt:today}}},today).active);
});

test('December and January in Jerusalem: duplicate, refund from previous period, mock, pending and manual',()=>{
  const p={id:'1',provider:'RIVHIT',providerSaleId:'a',amount:120.13,status:'PAID',date:'2026-12-01'};
  const rows=receipts([p,{...p,id:'copy'},{...p,isMock:true},{...p,id:'pending',status:'PENDING'},
    {id:'2',status:'REFUNDED',amount:40,date:'2026-11-01',refundedAt:'2026-12-15'},
    {id:'3',status:'PAID',amount:20,date:'2026-12-11'},
    {id:'4',status:'PAID',amount:10,timestamp:'2026-12-31T22:05:00Z'}]);
  const [dec,jan]=monthReport(rows,'2027-01-05');
  assert.deepEqual([dec.period,dec.gross,dec.refunds,dec.net,dec.count,jan.net],['2026-12',14013,4000,10013,2,1000]);
});
