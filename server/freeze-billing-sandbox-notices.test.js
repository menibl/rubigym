import test from 'node:test';
import assert from 'node:assert/strict';
import {createMembershipBillingSandbox as create,requestSandboxFreeze as freeze,requestSandboxCancellation as cancel,
  runSandboxBilling as run,advanceSandboxInstallment as advance} from '../shared/membership-billing-sandbox.js';

const prepared=(kind='individual')=>freeze(create(kind),'fixture-a','2026-12','fixture-freeze-a');
const confirmations=state=>state.messages.filter(message=>message.kind==='FREEZE_BILLING_CONFIRMED');

test('personal paid December notice gives skipped January date and planned February resumption to member and manager',()=>{
  const state=run(prepared()),messages=confirmations(state);
  assert.equal(messages.length,2);assert.deepEqual(messages.map(message=>message.receiverRole).sort(),['MANAGER','TRAINEE']);
  const member=messages.find(message=>message.receiverId==='fixture-a');
  assert.match(member.content,/התשלום המתוכנן לתאריך 01\/01\/2027 לא יתקיים/);
  assert.match(member.content,/מתוכננת לתאריך 01\/02\/2027 בסכום ₪450.00/);
  assert.equal(member.paymentDate,'2027-01-01');assert.equal(member.returnDate,'2027-02-01');
  assert.equal(member.amountCents,0);assert.equal(member.returnAmountCents,45000);
  assert.equal(member.content,messages.find(message=>message.receiverRole==='MANAGER').content);
});

test('family payer and manager receive exact reduced amount, debit date and expected restoration date',()=>{
  const state=run(prepared('family')),messages=confirmations(state);
  assert.equal(messages.length,2);
  for(const message of messages){
    assert.match(message.content,/התשלום המשפחתי הבא יהיה בסך ₪702.00 בתאריך 01\/01\/2027/);
    assert.match(message.content,/01\/02\/2027 בסכום ₪1152.00/);
    assert.equal(message.returnAmountCents,115200);assert.equal(message.simulation,true);
  }
});

test('notices follow actual stored billing day instead of assuming the first',()=>{
  const state=prepared();state.provider.nextChargeDate='2027-01-22';state.provider.recurringDay=22;
  const result=run(state),member=confirmations(result).find(message=>message.receiverRole==='TRAINEE');
  assert.match(member.content,/22\/01\/2027 לא יתקיים/);assert.match(member.content,/22\/02\/2027/);
  assert.equal(member.returnDate,'2027-02-22');assert.equal(result.provider.nextChargeDate,'2027-02-22');
});

test('uncollected December message refers to December and January, not an invented February credit',()=>{
  const state=run(freeze(create('individual',false),'fixture-a','2026-12','fixture-freeze-a'));
  const member=confirmations(state).find(message=>message.receiverRole==='TRAINEE');
  assert.equal(member.paymentDate,'2026-12-01');assert.equal(member.returnDate,'2027-01-01');
  assert.match(member.content,/01\/12\/2026 לא יתקיים/);assert.match(member.content,/01\/01\/2027 בסכום ₪450.00/);
});

test('restoration notice excludes another cancelled family share',()=>{
  const state=run(cancel(prepared('family'),'fixture-b','2027-01-01','fixture-cancel-b'));
  const member=confirmations(state).find(message=>message.receiverRole==='TRAINEE');
  assert.equal(member.amountCents,42200);assert.equal(member.returnAmountCents,87200);
  assert.match(member.content,/₪422.00/);assert.match(member.content,/01\/02\/2027 בסכום ₪872.00/);
  assert.doesNotMatch(member.content,/בסכום ₪1152.00/);
});

test('dependent receives own share only; payer and manager receive family totals',()=>{
  const state=run(freeze(create('family'),'fixture-b','2026-12','fixture-freeze-b'));
  const messages=confirmations(state);assert.equal(messages.length,3);
  const child=messages.find(message=>message.receiverId==='fixture-b'),payer=messages.find(message=>message.receiverId==='fixture-a');
  assert.match(payer.content,/₪872.00/);assert.match(child.content,/חלקך בתשלום בתאריך 01\/01\/2027 יהיה ₪0.00/);
  assert.match(child.content,/חלקך הרגיל, ₪280.00/);
  assert.doesNotMatch(child.content,/1152|872|450|422/);
  assert.equal(child.returnAmountCents,28000);assert.equal(child.amountCents,0);
  assert.equal(messages.some(message=>message.receiverId==='fixture-c'),false);
});

test('request, rejection and unknown result never promise a skipped or reduced payment',()=>{
  const requested=prepared();assert.equal(confirmations(requested).length,0);
  assert.equal(requested.messages.some(message=>message.kind==='FREEZE_BILLING_PENDING'),true);
  for(const result of [run(prepared(),{reject:true}),run(prepared(),{loseResponse:true})]){
    assert.equal(confirmations(result).length,0);
    const members=result.messages.filter(message=>message.receiverRole==='TRAINEE');
    assert.equal(members.some(message=>message.content.includes('התאמת הגבייה עדיין לא אושרה')),true);
    assert.equal(members.every(message=>!message.content.includes('לא יתקיים')),true);
    assert.equal(result.debits.length,0);
  }
});

test('confirmation after response loss sends each recipient one notice, even after reload and repeated runs',()=>{
  const pending=run(prepared('family'),{loseResponse:true});assert.equal(confirmations(pending).length,0);
  const verified=run(JSON.parse(JSON.stringify(pending)));assert.equal(confirmations(verified).length,2);
  const replay=run(verified);assert.deepEqual(replay.messages,verified.messages);assert.equal(replay.provider.writeCount,1);
  const next=run(advance(verified));assert.equal(confirmations(next).length,2,'February does not reissue the January freeze confirmation');
});

test('uncertain future or end-of-term never promises normal automatic resumption',()=>{
  const state=prepared();state.termEndMonth='2027-02';
  const message=confirmations(run(state)).find(item=>item.receiverRole==='TRAINEE');
  assert.equal(message.returnDate,null);assert.equal(message.returnAmountCents,null);
  assert.match(message.content,/אין עדיין מועד מאומת לחזרה/);
  assert.doesNotMatch(message.content,/החזרה לתשלומי הוראת הקבע מתוכננת/);
});

test('notices do not change financial state, do not call a network or send real messages',()=>{
  const original=prepared('family'),before=structuredClone(original),previous=globalThis.fetch;
  globalThis.fetch=()=>{throw new Error('NETWORK_FORBIDDEN');};
  try{
    const state=run(original);assert.deepEqual(original,before);
    assert.equal(state.provider.writeCount,1);assert.equal(state.debits.length,0);
    assert.deepEqual(state.members,before.members);assert.equal(state.messages.every(message=>message.simulation===true),true);
  }finally{globalThis.fetch=previous;}
});
