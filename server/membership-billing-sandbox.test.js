import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMembershipBillingSandbox as create,requestSandboxFreeze as freeze,requestSandboxCancellation as cancel,
  planSandboxInstallment as plan,runSandboxBilling as run,advanceSandboxInstallment as advance,nextSandboxMonth} from '../shared/membership-billing-sandbox.js';

const freezeA = state => freeze(state,'fixture-a','2026-12','freeze-request-a');
const cancelledB = state => cancel(state,'fixture-b','2027-01-01','cancel-request-b');

test('JSONB-style object key reordering preserves the confirmed plan across recovery',()=>{
  const reorder=value=>value && typeof value==='object' ? Array.isArray(value) ? value.map(reorder)
    : Object.fromEntries(Object.keys(value).reverse().map(key=>[key,reorder(value[key])])) : value;
  const confirmed=run(freezeA(create()));
  const restored=reorder(confirmed);
  assert.equal(run(restored).review,null);
  const january=advance(restored);
  assert.equal(january.debits[0].amountCents,70200);
  assert.equal(run(reorder(january)).provider.amountCents,115200);
});

test('paid family freeze reduces next month once, then restores only active member shares',()=>{
  const original=create(),frozen=freezeA(original),prepared=run(frozen);
  assert.equal(prepared.nextMonth,'2027-01');assert.equal(prepared.provider.amountCents,70200);
  assert.deepEqual(plan(prepared).allocations.map(item=>item.amountCents),[0,28000,42200]);
  assert.equal(prepared.messages.filter(item=>item.id.startsWith('confirmed:')).length,1);
  assert.equal(prepared.messages.every(item=>['MANAGER','TRAINEE'].includes(item.receiverRole) && item.simulation),true);
  const afterJanuary=advance(prepared);assert.ok(afterJanuary.freezes[0].consumedBy);
  const february=run(afterJanuary);assert.equal(february.provider.amountCents,115200);
  const final=advance(february);assert.equal(final.debits.length,2);assert.equal(final.debits[0].amountCents,70200);assert.equal(final.debits[1].amountCents,115200);
  assert.deepEqual(original,create(),'original fixture is not mutated');
});

test('paid individual month is skipped with no zero-value payment, followed by full restoration',()=>{
  let state=run(freezeA(create('individual')));
  assert.equal(state.commands[0].plan.operation,'MOCK_SKIP_INSTALLMENT');
  assert.equal(state.provider.amountCents,45000,'zero is not sent as instruction amount');
  assert.equal(state.provider.nextChargeDate,'2027-02-01');
  assert.deepEqual(state.commands[0].scheduleFields,{RecurringDay:1,RecurringOffset:1});
  state=advance(state);assert.equal(state.debits[0].status,'SKIPPED');assert.equal(state.debits[0].amountCents,0);
  state=run(state);assert.equal(state.provider.amountCents,45000);
  state=advance(state);assert.equal(state.debits[1].status,'MOCK_PAID');assert.equal(state.debits[1].amountCents,45000);
});

test('zero-amount skip moves from provider next date once, including lost response; positive family keeps its date',()=>{
  let state=run(freezeA(create('individual')),{loseResponse:true});
  assert.equal(state.provider.nextChargeDate,'2027-02-01');assert.equal(state.provider.amountCents,45000);
  state=run(JSON.parse(JSON.stringify(state)));state=run(state);
  assert.equal(state.provider.nextChargeDate,'2027-02-01');assert.equal(state.provider.writeCount,1);
  state=advance(state);assert.equal(state.nextMonth,'2027-02');assert.equal(state.provider.nextChargeDate,'2027-02-01');
  state=run(state);state=advance(state);assert.equal(state.provider.nextChargeDate,'2027-03-01');
  assert.deepEqual(state.debits.map(item=>item.status),['SKIPPED','MOCK_PAID']);
  const family=run(freezeA(create()));assert.equal(family.provider.nextChargeDate,'2027-01-01');
  assert.equal(family.commands[0].scheduleFields,null,'a partial family credit never shifts everyone else');
});

test('unexpected provider date blocks a skip instead of applying an offset to the wrong month',()=>{
  const state=freezeA(create('individual'));state.provider.nextChargeDate='2027-02-01';
  const checked=run(state);assert.equal(checked.review,'PROVIDER_DATE_REVIEW_REQUIRED');assert.equal(checked.provider.writeCount,0);
});

for(const kind of ['family','individual'])test(`verified uncollected ${kind} month is reduced in that month, without a second credit`,()=>{
  let state=run(freezeA(create(kind,false)));
  assert.equal(state.nextMonth,'2026-12');assert.equal(state.provider.amountCents,kind==='family' ? 70200:45000);
  state=advance(state);state=run(state);
  assert.equal(state.nextMonth,'2027-01');assert.equal(state.provider.amountCents,state.baseAmountCents);
  state=advance(state);state=run(state);
  assert.equal(state.provider.amountCents,state.baseAmountCents);assert.equal(state.freezes.length,1);
});

test('cancelling one family member leaves everyone else running, permanently',()=>{
  let state=cancelledB(create());
  state=run(state);assert.equal(state.provider.amountCents,87200);assert.equal(state.provider.active,true);
  assert.deepEqual(plan(state).allocations.map(item=>item.amountCents),[45000,0,42200]);
  state=advance(state);state=run(state);assert.equal(state.provider.amountCents,87200);
});

test('restoration never brings back a cancelled family member',()=>{
  let state=run(cancelledB(freezeA(create())));
  assert.equal(state.provider.amountCents,42200);
  state=advance(state);state=run(state);assert.equal(state.provider.amountCents,87200);
  assert.deepEqual(plan(state).allocations.map(item=>item.amountCents),[45000,0,42200]);
});

test('multiple overlapping freezes aggregate discounted cents once per member',()=>{
  let state=freeze(freezeA(create()),'fixture-b','2026-12','freeze-request-b');
  state=run(state);assert.equal(state.provider.amountCents,42200);
  state=advance(state);state=run(state);assert.equal(state.provider.amountCents,115200);
  assert.equal(state.freezes.every(item=>!!item.consumedBy),true);
});

test('separate personal instructions isolate cancellation and freeze from other family instructions',()=>{
  const first=create('individual'),second=create('individual');
  const changed=run(cancel(first,'fixture-a','2027-01-01','cancel-request-a'));
  assert.equal(changed.provider.active,false);assert.equal(changed.commands[0].plan.operation,'MOCK_CANCEL_SERIES');
  const completed=advance(changed);assert.equal(completed.stopped,true);assert.deepEqual(run(completed),completed);
  assert.throws(()=>advance(completed),/SERIES_CANCELLED/);
  assert.deepEqual(second,create('individual'));
  const frozen=run(freezeA(second));assert.equal(frozen.provider.active,true);assert.equal(frozen.commands[0].plan.operation,'MOCK_SKIP_INSTALLMENT');
});

test('cancellation respects its effective month, never the request month',()=>{
  let state=cancel(create('individual',false),'fixture-a','2027-01-01','cancel-request-a');
  state=run(state);assert.equal(state.provider.amountCents,45000);assert.equal(state.provider.active,true);
  state=advance(state);state=run(state);assert.equal(state.provider.active,false);
});

test('duplicate requests, scheduler runs and lost response reconciliation never repeat an update',()=>{
  const initial=freezeA(create());assert.deepEqual(freezeA(initial),initial);
  assert.throws(()=>freeze(initial,'fixture-b','2026-12','freeze-request-a'),/REQUEST_ID_CONFLICT/);
  assert.throws(()=>freeze(initial,'fixture-a','2026-12','a-different-request'),/DUPLICATE_FREEZE/);
  let state=run(initial,{loseResponse:true});assert.equal(state.review,'AWAITING_READBACK');assert.equal(state.provider.writeCount,1);
  assert.throws(()=>advance(state),/CONFIRMED_ADJUSTMENT_REQUIRED/);
  state=run(JSON.parse(JSON.stringify(state)));assert.equal(state.review,null);assert.equal(state.provider.writeCount,1);
  const again=run(state);assert.equal(again.provider.writeCount,1);assert.deepEqual(again.messages,state.messages);
});

test('unknown write without matching provider proof is not replayed after reload',()=>{
  let state=run(freezeA(create()),{loseResponse:true});
  state.provider.commands=[];
  state=run(JSON.parse(JSON.stringify(state)));
  assert.equal(state.review,'READBACK_REVIEW_REQUIRED');assert.equal(state.provider.writeCount,1);
  const again=run(state);assert.equal(again.provider.writeCount,1);assert.deepEqual(again.messages,state.messages);
});

test('rejection stays visible and is not silently retried or treated as a charge',()=>{
  const state=run(freezeA(create()),{reject:true});assert.equal(state.review,'MOCK_PROVIDER_REJECTED');
  assert.equal(state.provider.writeCount,0);assert.equal(state.debits.length,0);
  assert.deepEqual(run(state),state);assert.throws(()=>advance(state),/CONFIRMED_ADJUSTMENT_REQUIRED/);
});

test('unknown, refunded, J5 and incomplete evidence never grants a credit',()=>{
  for(const edit of [state=>{state.evidence=[];},state=>{state.evidence[0].status='J5';},state=>{state.evidence[0].verified=false;},
    state=>{state.evidence[0].refunded=true;},state=>{state.evidence[0].transactionId=null;},
    state=>{state.evidence[0].allocations[0].amountCents=1;}]){
    const state=create();edit(state);const checked=run(freezeA(state));
    assert.equal(checked.review,'CREDIT_REVIEW_REQUIRED');assert.equal(checked.provider.writeCount,0);
  }
});

test('proof changed or refunded after scheduling invalidates credit before dispatch',()=>{
  const state=freezeA(create());state.evidence[0].refunded=true;
  assert.equal(run(state).review,'CREDIT_REVIEW_REQUIRED');assert.equal(run(state).provider.writeCount,0);
});

test('cancellation and credit on same member, missed credit window and ended term require review',()=>{
  const cancelled=cancel(freezeA(create()),'fixture-a','2027-01-01','cancel-request-a');assert.equal(run(cancelled).review,'CREDIT_REVIEW_REQUIRED');
  const late=freezeA(create());late.nextMonth='2027-02';assert.equal(run(late).review,'CREDIT_REVIEW_REQUIRED');
  const ended=create();ended.nextMonth='2027-11';assert.equal(run(ended).review,'TERM_ENDED_REVIEW_REQUIRED');
  assert.throws(()=>cancel(create(),'fixture-a','2027-01-15','cancel-request-a'),/PARTIAL_PERIOD_REVIEW_REQUIRED/);
});

test('manual provider change and post-dispatch selection change cannot be overwritten',()=>{
  const manual=freezeA(create());manual.provider.amountCents=99999;
  assert.equal(run(manual).review,'PROVIDER_CHANGED_REVIEW_REQUIRED');assert.equal(run(manual).provider.writeCount,0);
  const confirmed=run(freezeA(create()));const changed=cancelledB(confirmed);
  assert.equal(run(changed).review,'PLAN_CHANGED_REVIEW_REQUIRED');assert.equal(run(changed).provider.writeCount,1);
  assert.throws(()=>advance(changed),/PLAN_CHANGED_REVIEW_REQUIRED/);
});

test('balanced allocations, integer cents and mock-only state are mandatory',()=>{
  for(const edit of [state=>{state.members[0].amountCents=1;},state=>{state.members[0].amountCents=45000.5;},state=>{state.members[1].id=state.members[0].id;}]){
    const state=create();edit(state);assert.equal(run(state).review,'ALLOCATION_REVIEW_REQUIRED');assert.equal(run(state).provider.writeCount,0);
  }
  assert.throws(()=>run({fixtureOnly:false}),/MOCK_ONLY/);
  const state=create();state.provider.kind='RIVHIT';assert.throws(()=>run(state),/MOCK_ONLY/);
  assert.equal(nextSandboxMonth('2026-12'),'2027-01');assert.throws(()=>nextSandboxMonth('2026-13'),/INVALID_MONTH/);
});

test('running the entire mock lifecycle performs no network calls, real messages or state mutations',()=>{
  const previous=globalThis.fetch;globalThis.fetch=()=>{throw new Error('NETWORK_FORBIDDEN');};
  try{
    const initial=create();let state=advance(run(freezeA(initial)));state=advance(run(state));
    assert.equal(state.debits.length,2);assert.deepEqual(initial,create());
    assert.equal(state.messages.every(message=>message.simulation===true),true);
  }finally{globalThis.fetch=previous;}
  const core=readFileSync(new URL('../shared/membership-billing-sandbox.js',import.meta.url),'utf8');
  assert.doesNotMatch(core,/\bfetch\s*\(|setInterval\s*\(|process\.env|https:\/\//);
  for(const file of ['index.js','node-entry.js','membership-freeze.js']){
    assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/membership-billing-sandbox/,'live entrypoints cannot dispatch mock operations');
  }
  assert.doesNotMatch(readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8'),/MembershipBillingSandbox/);
});
