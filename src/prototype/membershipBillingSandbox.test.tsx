import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {MembershipBillingSandbox} from './MembershipBillingSandbox';
import {createMembershipBillingSandbox,requestSandboxFreeze,runSandboxBilling} from '../../shared/membership-billing-sandbox.js';
import {RecurringScheduleSandbox} from './RecurringScheduleSandbox';
import {createRecurringScheduleSandbox,updateSandboxRecurringSchedule} from '../../shared/recurring-schedule-sandbox.js';

test('relative scheduling panel identifies provider next date as its base, not today',()=>{
  const markup=renderToStaticMarkup(<RecurringScheduleSandbox/>);
  for(const text of ['2027-01-01','ההזזה מחושבת ממועד החיוב הבא הקיים, לא מהיום','1/2/2027','14/12/2026','יום בחודש (1–28)','הזזה בחודשים','תאריך סיום','מספר תשלומים'])assert.ok(markup.includes(text),text);
  assert.doesNotMatch(markup,/type="password"|\/api\//);
  assert.match(markup,/הודעות שינוי מועד מדומות/);
});

test('uncertain relative schedule survives fixture reload with original request and without a second shift',()=>{
  const globals=globalThis as Record<string,unknown>,previous=globals.sessionStorage;
  const fixture=updateSandboxRecurringSchedule(createRecurringScheduleSandbox(),{day:1,offsetMonths:1},'fixture-schedule-1',{loseResponse:true});
  globals.sessionStorage={getItem:(key:string)=>key==='baly-fictional-relative-schedule-v1' ? JSON.stringify(fixture):null};
  try{
    const markup=renderToStaticMarkup(<RecurringScheduleSandbox/>);
    assert.match(markup,/2027-02-01/);assert.match(markup,/SCHEDULE_AWAITING_READBACK/);
    assert.match(markup,/value="fixture-schedule-1"/);
    assert.equal(updateSandboxRecurringSchedule(fixture,{day:1,offsetMonths:1},'fixture-schedule-1').provider.writes,1);
  }finally{globals.sessionStorage=previous;}
});

test('reload restores nondefault pending day, offset, end date and request ID before read-back',()=>{
  const globals=globalThis as Record<string,unknown>,previous=globals.sessionStorage;
  const fields={day:14,offsetMonths:-1,endDate:'2027-12-01'};
  const fixture=updateSandboxRecurringSchedule(createRecurringScheduleSandbox(),fields,'fixture-schedule-42',{loseResponse:true});
  globals.sessionStorage={getItem:(key:string)=>key==='baly-fictional-relative-schedule-v1' ? JSON.stringify(fixture):null};
  try{
    const markup=renderToStaticMarkup(<RecurringScheduleSandbox/>);
    for(const value of ['value="14"','value="-1"','value="2027-12-01"','value="fixture-schedule-42"'])assert.ok(markup.includes(value),value);
    assert.equal(updateSandboxRecurringSchedule(fixture,fields,'fixture-schedule-42').provider.writes,1);
  }finally{globals.sessionStorage=previous;}
});

test('staging billing page presents fictional members, explicit test actions and a separate manager chat',()=>{
  const markup=renderToStaticMarkup(<MembershipBillingSandbox/>);
  for(const text of ['אין חיבור לרווחית','אין חיובים','אין SMS','מתאמן א׳ לדוגמה','דצמבר 2026','לאחר הודעה מוקדמת','צ׳אט מנהל','אין תזמון או פעולה ברקע'])assert.ok(markup.includes(text));
  assert.doesNotMatch(markup,/type="password"|type="tel"|\/api\//);
});

test('saved uncertain mock write renders manager warning and can resume without another update',()=>{
  const globals=globalThis as Record<string,unknown>,previous=globals.sessionStorage;
  const fixture=runSandboxBilling(requestSandboxFreeze(createMembershipBillingSandbox(),'fixture-a','2026-12','fixture-request'),{loseResponse:true});
  globals.sessionStorage={getItem:(key:string)=>key==='baly-fictional-billing-sandbox-v1' ? JSON.stringify(fixture):null};
  try{
    const markup=renderToStaticMarkup(<MembershipBillingSandbox/>);
    assert.match(markup,/AWAITING_READBACK/);assert.match(markup,/תשובת העדכון אבדה/);assert.match(markup,/₪702\.00/);
    assert.equal(runSandboxBilling(fixture).provider.writeCount,1);
  }finally{globals.sessionStorage=previous;}
});

test('confirmed freeze billing screen separates member notice and manager chat with exact planned dates',()=>{
  const globals=globalThis as Record<string,unknown>,previous=globals.sessionStorage;
  const fixture=runSandboxBilling(requestSandboxFreeze(createMembershipBillingSandbox('individual'),'fixture-a','2026-12','fixture-request'));
  globals.sessionStorage={getItem:(key:string)=>key==='baly-fictional-billing-sandbox-v1' ? JSON.stringify(fixture):null};
  try{
    const markup=renderToStaticMarkup(<MembershipBillingSandbox/>);
    for(const text of ['הודעות למתאמן — הדמיה','הודעות מתאמן מדומות','הודעות מנהל מדומות','התשלום המתוכנן לתאריך 01/01/2027 לא יתקיים','מתוכננת לתאריך 01/02/2027 בסכום ₪450.00'])assert.ok(markup.includes(text),text);
    assert.match(markup,/צפייה בהודעות מתאמן/);
    assert.equal(fixture.messages.filter(message=>message.kind==='FREEZE_BILLING_CONFIRMED' && message.receiverRole==='TRAINEE').length,1);
    assert.equal(fixture.messages.filter(message=>message.kind==='FREEZE_BILLING_CONFIRMED' && message.receiverRole==='MANAGER').length,1);
  }finally{globals.sessionStorage=previous;}
});

test('test page cannot enter production entrypoints or issue API/payment/SMS requests',()=>{
  const source=readFileSync(new URL('MembershipBillingSandbox.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/\bfetch\s*\(|rivhitPayments|clubServer|sendSms|localStorage/);
  assert.doesNotMatch(readFileSync(new URL('RecurringScheduleSandbox.tsx',import.meta.url),'utf8'),/\bfetch\s*\(|rivhitPayments|clubServer|sendSms|localStorage/);
  const main=readFileSync(new URL('billingSandboxMain.tsx',import.meta.url),'utf8');
  assert.match(main,/__CONVERSATION_PROTOTYPE__/);assert.match(main,/menibl\.github\.io/);
  assert.match(main,/סביבת הדמה אינה זמינה כאן/);
  const vite=readFileSync(new URL('../../vite.config.ts',import.meta.url),'utf8');
  assert.match(vite,/build: conversationPrototype \? \{/);assert.match(vite,/billingSandbox: path\.resolve\(projectRoot, 'billing-sandbox.html'\)/);
  assert.doesNotMatch(readFileSync(new URL('../main.tsx',import.meta.url),'utf8'),/billingSandbox|MembershipBillingSandbox/);
  const css=readFileSync(new URL('billing-sandbox.css',import.meta.url),'utf8');
  assert.match(css,/@media\(max-width:600px\)/);assert.match(css,/min-height:48px/);
});
