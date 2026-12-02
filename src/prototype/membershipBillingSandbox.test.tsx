import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {MembershipBillingSandbox} from './MembershipBillingSandbox';
import {createMembershipBillingSandbox,requestSandboxFreeze,runSandboxBilling} from '../../shared/membership-billing-sandbox.js';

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

test('test page cannot enter production entrypoints or issue API/payment/SMS requests',()=>{
  const source=readFileSync(new URL('MembershipBillingSandbox.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/\bfetch\s*\(|rivhitPayments|clubServer|sendSms|localStorage/);
  const main=readFileSync(new URL('billingSandboxMain.tsx',import.meta.url),'utf8');
  assert.match(main,/__CONVERSATION_PROTOTYPE__/);assert.match(main,/menibl\.github\.io/);
  assert.match(main,/סביבת הדמה אינה זמינה כאן/);
  const vite=readFileSync(new URL('../../vite.config.ts',import.meta.url),'utf8');
  assert.match(vite,/build: conversationPrototype \? \{/);assert.match(vite,/billingSandbox: path\.resolve\(projectRoot, 'billing-sandbox.html'\)/);
  assert.doesNotMatch(readFileSync(new URL('../main.tsx',import.meta.url),'utf8'),/billingSandbox|MembershipBillingSandbox/);
  const css=readFileSync(new URL('billing-sandbox.css',import.meta.url),'utf8');
  assert.match(css,/@media\(max-width:600px\)/);assert.match(css,/min-height:48px/);
});
