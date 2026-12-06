import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRecurringScheduleSandbox as create,relativeSandboxChargeDate as date,updateSandboxRecurringSchedule as update} from '../shared/recurring-schedule-sandbox.js';

test('operator examples use existing next debit, not today, month start or instruction creation',()=>{
  assert.equal(date('2027-01-01',1,1),'2027-02-01');
  assert.equal(date('2027-01-01',14,-1),'2026-12-14');
  assert.equal(date('2030-07-22',14,1),'2030-08-14');
  assert.equal(date('2027-01-28',14,0),'2027-01-14');
  assert.equal(date('2026-12-28',1,1),'2027-01-01');
  assert.equal(date('2028-02-28',28,12),'2029-02-28');
});

test('only documented day and offset ranges and real date-only values are accepted',()=>{
  for(const day of [0,29,31,1.5,NaN,'14'])assert.throws(()=>date('2027-01-01',day,1),/INVALID_RECURRING_DAY/);
  for(const offset of [-1000,1000,0.5,NaN,'1'])assert.throws(()=>date('2027-01-01',1,offset),/INVALID_RECURRING_OFFSET/);
  for(const value of ['2027-02-29','2027-04-31','2027-13-01','2027-01-01T00:00:00Z',null])assert.throws(()=>date(value,1,1),/INVALID_PROVIDER_DATE/);
});

test('mock update journals exact base, relative fields and verified target; no hidden end/count change',()=>{
  const original=create(),result=update(original,{day:1,offsetMonths:1},'fixture-request-1');
  assert.equal(result.provider.nextChargeDate,'2027-02-01');assert.equal(result.provider.writes,1);
  assert.equal(result.provider.endDate,original.provider.endDate);assert.equal(result.provider.chargeCount,12);
  assert.equal(result.journal[0].before.nextChargeDate,'2027-01-01');assert.equal(result.journal[0].after.nextChargeDate,'2027-02-01');
  assert.deepEqual(result.journal[0].fields,{RecurringDay:1,RecurringOffset:1});
  assert.equal(result.journal[0].stage,'CONFIRMED');assert.equal(result.messages.length,1);
  assert.equal(result.messages[0].simulation,true);assert.deepEqual(original,create());
});

test('same operation is idempotent; a distinct later operation uses the new provider next date',()=>{
  const first=update(create(),{day:1,offsetMonths:1},'fixture-request-1');
  assert.deepEqual(update(first,{day:1,offsetMonths:1},'fixture-request-1'),first);
  const second=update(first,{day:14,offsetMonths:1},'fixture-request-2');
  assert.equal(second.provider.nextChargeDate,'2027-03-14');assert.equal(second.provider.writes,2);
  assert.equal(second.journal[1].before.nextChargeDate,'2027-02-01');
  assert.deepEqual(update(second,{day:1,offsetMonths:1},'fixture-request-1'),second,'old request cannot reset a later legitimate update');
});

test('lost response and a process reload reconcile without applying offset twice',()=>{
  const fields={day:1,offsetMonths:1};
  let state=update(create(),fields,'fixture-request-1',{loseResponse:true});
  assert.equal(state.review,'SCHEDULE_AWAITING_READBACK');assert.equal(state.provider.nextChargeDate,'2027-02-01');
  state=update(JSON.parse(JSON.stringify(state)),fields,'fixture-request-1');
  assert.equal(state.provider.nextChargeDate,'2027-02-01');assert.equal(state.provider.writes,1);
  assert.equal(state.review,null);assert.equal(state.messages.length,2);
  assert.deepEqual(update(state,fields,'fixture-request-1'),state);
});

test('unknown dispatch before write is not replayed even if the provider still has the old date',()=>{
  const fields={day:1,offsetMonths:1};
  const uncertain=update(create(),fields,'fixture-request-1',{loseBeforeWrite:true});
  assert.equal(uncertain.provider.writes,0);
  const result=update(uncertain,fields,'fixture-request-1');
  assert.equal(result.review,'SCHEDULE_READBACK_REVIEW_REQUIRED');assert.equal(result.provider.nextChargeDate,'2027-01-01');
  assert.equal(result.provider.writes,0);
});

test('pending operation blocks another request and changed fields cannot reuse a request ID',()=>{
  const state=update(create(),{day:1,offsetMonths:1},'fixture-request-1',{loseResponse:true});
  assert.throws(()=>update(state,{day:14,offsetMonths:1},'fixture-request-1'),/SCHEDULE_REQUEST_CONFLICT/);
  assert.throws(()=>update(state,{day:1,offsetMonths:1},'fixture-request-2'),/UNRESOLVED_SCHEDULE_COMMAND/);
});

test('provider rejection is not retried automatically or reported as confirmation',()=>{
  const fields={day:14,offsetMonths:-1};
  const result=update(create(),fields,'fixture-request-1',{reject:true});
  assert.equal(result.review,'MOCK_SCHEDULE_REJECTED');assert.equal(result.provider.nextChargeDate,'2027-01-01');
  assert.equal(result.provider.writes,0);assert.equal(result.journal[0].stage,'REJECTED');
  assert.deepEqual(update(result,fields,'fixture-request-1'),result);
});

test('read-back checks date, end, day, count and revision rather than success response only',()=>{
  for(const change of [s=>{s.provider.nextChargeDate='2027-03-01';},s=>{s.provider.day=22;},s=>{s.provider.endDate='2028-01-01';},s=>{s.provider.chargeCount=13;},s=>{s.provider.revision++;},s=>{s.provider.commands=[];}]){
    const fields={day:1,offsetMonths:1},state=update(create(),fields,'fixture-request-1',{loseResponse:true});change(state);
    const checked=update(state,fields,'fixture-request-1');
    assert.equal(checked.review,'SCHEDULE_READBACK_REVIEW_REQUIRED');assert.equal(checked.provider.writes,1);
  }
});

test('EndDate is explicit and never assumed to authorize additional payments or to be next charge',()=>{
  const updated=update(create(),{day:1,offsetMonths:1,endDate:'2027-11-01'},'fixture-request-1');
  assert.equal(updated.provider.endDate,'2027-11-01');assert.equal(updated.provider.nextChargeDate,'2027-02-01');
  assert.equal(updated.provider.chargeCount,12);assert.equal(updated.journal[0].fields.EndDate,'2027-11-01');
  assert.throws(()=>update(create(),{day:1,offsetMonths:1,endDate:'2027-01-01'},'fixture-request-1'),/NEXT_CHARGE_AFTER_END_DATE/);
  assert.throws(()=>update(create(),{day:1,offsetMonths:1,endDate:'2027-02-30'},'fixture-request-1'),/INVALID_PROVIDER_DATE/);
});

test('only the fixture instruction changes, without access to another family series or network',()=>{
  const originalFetch=globalThis.fetch,other=create();
  globalThis.fetch=()=>{throw new Error('NETWORK_FORBIDDEN');};
  try{assert.equal(update(create(),{day:14,offsetMonths:-1},'fixture-request-1').provider.nextChargeDate,'2026-12-14');}
  finally{globalThis.fetch=originalFetch;}
  assert.deepEqual(other,create());assert.throws(()=>update({fixtureOnly:false},{day:1,offsetMonths:1},'fixture-request-1'),/MOCK_ONLY/);
  const core=readFileSync(new URL('../shared/recurring-schedule-sandbox.js',import.meta.url),'utf8');
  assert.doesNotMatch(core,/\bfetch\s*\(|Date\.now\(|process\.env|https:\/\//);
  for(const file of ['index.js','node-entry.js','membership-freeze.js'])assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/recurring-schedule-sandbox/);
});
