import test from 'node:test';
import assert from 'node:assert/strict';
import {memberReport,receipts,monthReport,reportRows,unresolvedOrders} from '../shared/club-report.js';
import {auditTasks,inspectMandate} from './contract-audit.js';
import {project} from './team-read.js';

const today='2026-12-31';
test('coach report pages and session totals match app without amounts, payer or contact details',()=>{
  const data={users:[{id:'c',role:'COACH'},{id:'v',role:'CALENDAR_VIEWER'},
    ...Array.from({length:31},(_,i)=>({id:String(i),name:'Test '+i,role:'TRAINEE',membershipType:'OPEN_GYM',phone:'not-public'})),
    {id:'unfinished',role:'TRAINEE',registrationIncomplete:true,name:'Partial'},
    {id:'deleted',role:'TRAINEE'}],deletedUserIds:['deleted'],
    payments:[{id:'not-public',status:'PAID',date:'2020-01-01',traineeId:'1',amount:739.44,membershipTypePurchased:'DUO_TRAINING',sessionsPurchased:8}]};
  const call=args=>project(data,'coach','c','read_club_report',args);
  const {counts}=call({});
  assert.equal(counts.all.count,31);
  assert.equal(counts.incomplete.count,1);
  assert.equal(counts.duo.sessions,8);
  assert.equal(call({category:'open',offset:30}).members.length,1);
  assert.deepEqual(call({category:'incomplete'}).members,[{name:'Partial'}]);
  assert.doesNotMatch(JSON.stringify(call({category:'duo'})),/not-public|739|amount|seriesId/);
  assert.equal(call({category:'invalid'}),null);
  assert.equal(call({offset:-1}),null);
  assert.equal(project(data,'calendar_viewer','v','read_club_report',{}),null);
});
test('open requests exclude unsent, already linked and cancelled orders',()=>{
  const base={dispatchedAt:today,endsAt:'2027-12-01'};
  const users=[{recurringMemberships:{OPEN_GYM:{orderId:'linked'}}}];
  assert.deepEqual(unresolvedOrders(users,[{...base,userId:'a',orderId:'linked'},
    {...base,userId:'b',stage:'RESERVED'},{...base,userId:'c',cancelledAt:today},
    {...base,userId:'d',orderSnapshot:{gp:[{memberId:'e'}]}}],today),['d','e']);
});

test('buyers counted once across grouped and individual purchases, no refunds, tests or incomplete registrations',()=>{
  const users=[{id:'a',name:'A',role:'TRAINEE',membershipType:'OPEN_GYM',secondaryMemberships:['GROUP_ANNUAL']},
    {id:'b',name:'B',role:'TRAINEE',registrationIncomplete:true},{id:'c',role:'COACH'}];
  const base={status:'PAID',date:'2026-10-01',traineeId:'a',amount:50,membershipTypePurchased:'PERSONAL_TRAINING',sessionsPurchased:2};
  const rows=reportRows(users,receipts([{...base,id:'one'},{...base,id:'one'},{...base,id:'mock',isMock:true},
    {...base,id:'refund',status:'REFUNDED'},{...base,id:'family',traineeId:'parent',familyMemberPlans:[
      {memberId:'a',membershipType:'DUO_TRAINING',trainingSessionsCount:5,additionalPlans:[{membershipType:'PERSONAL_TRAINING',trainingSessionsCount:3}]}]},
    {...base,id:'two',purchaseBreakdown:{lines:[{memberId:'a',membershipType:'DUO_TRAINING',quantity:4}]}}]),today);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r.complete),[true,false]);
  assert.deepEqual(rows[0].types,['OPEN_GYM','GROUP_ANNUAL']);
  assert.equal(rows[0].personal.quantity,5);
  assert.equal(rows[0].duo.quantity,9);
  assert.equal(rows[0].unpaid,false);
});

test('provider setup and first payment are distinct; only a single check for one family',async()=>{
  const seriesId='11111111-1111-4111-8111-111111111111';
  const c={seriesId,status:'PENDING_FIRST_CHARGE',endsAt:'2027-10-01',approvedAt:'2026-10-01'};
  const users=['a','b'].map(id=>({role:'TRAINEE',id,membershipType:'OPEN_GYM',recurringMemberships:{OPEN_GYM:c}}));
  const payload={users};
  const tasks=auditTasks(payload,today);
  assert.deepEqual(tasks,[{seriesId,ids:['a','b']}]);
  const rows=reportRows(users,[],today);
  assert.ok(rows.every(r=>r.pending&&!r.unpaid&&!r.unverified));
  const calls=[];
  assert.equal(await inspectMandate(payload,tasks[0],'https://club.test',async path=>{calls.push(path);throw Error();}),'UNAVAILABLE');
  assert.deepEqual(calls,['/RecurringSaleDetails']);
});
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
