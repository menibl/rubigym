import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';

test('public staging also ignores a retired interface bookmark',async()=>{
  const globals=globalThis as Record<string,unknown>;
  const previous=globals.window;
  globals.window={location:{hostname:'menibl.github.io',origin:'https://menibl.github.io',search:'?ui=legacy'}};
  try{
    const result=await build({stdin:{contents:"export {chatUiEnabled} from './src/prototype/integration';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',
      define:{__CONVERSATION_PROTOTYPE__:'true',__CHAT_ORIGINAL_TEST__:'false',__PRODUCTION_CHAT__:'false'}});
    const fixture=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
    assert.equal(fixture.chatUiEnabled(),true);
  }finally{globals.window=previous;}
});

test('new membership surface keeps summary/errors visible, help closed, and home action independent from checkout',async()=>{
  const globals=globalThis as Record<string,unknown>;
  const previous=globals.window;
  globals.window={location:{hostname:'fixture.invalid',origin:'https://fixture.invalid',search:'?ui=legacy'}};
  try{
    const source=`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
      import {MembershipHelp} from './src/prototype/MembershipHelp';
      import {ChatInterfaceSwitch} from './src/prototype/ChatInterfaceSwitch';
      import {StagingMembershipSurface,chatQuestionGroups} from './src/prototype/StagingLogicChat';
      export const help=()=>renderToStaticMarkup(<MembershipHelp label="תנאי המסלול"><p>הסבר אופציונלי</p></MembershipHelp>);
      export const retiredSwitch=()=>renderToStaticMarkup(<ChatInterfaceSwitch/>);
      export const markup=()=>renderToStaticMarkup(<StagingMembershipSurface selected={true} choice="plans" onChoice={()=>{}} onClose={()=>{}} family={true}>
        <MembershipHelp label="תנאי המסלול"><p>הסבר אופציונלי</p></MembershipHelp><section aria-label="סיכום לתשלום"><strong>₪280</strong></section><p role="alert">שגיאת תשלום לבדיקה</p>
      </StagingMembershipSurface>);
      export const home=()=>{let called=0;const tree=StagingMembershipSurface({selected:true,choice:'plans',onChoice(){},onClose(){called++;},family:true,children:null});tree.props.onClose();return {called,label:tree.props.backLabel};};
      export const groups=()=>chatQuestionGroups([<label key="a">first<input/></label>,<MembershipHelp key="h" label="עזרה">help</MembershipHelp>,<label key="b">second<input/></label>,<button key="s" type="submit">submit</button>]).map(group=>group.length);`;
    const result=await build({stdin:{contents:source,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',
      banner:{js:`import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve('package.json'))});`},
      define:{__CONVERSATION_PROTOTYPE__:'false',__CHAT_ORIGINAL_TEST__:'false',__PRODUCTION_CHAT__:'true','import.meta.env':JSON.stringify({VITE_APP_MODE:'server'}),'process.env.NODE_ENV':'"production"'}});
    const fixture=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
    assert.equal(fixture.retiredSwitch(),'');
    const help=fixture.help();
    assert.match(help,/<details class="membership-help">/);assert.doesNotMatch(help,/<details[^>]*\bopen\b/);
    assert.match(help,/summary aria-label="מידע נוסף: תנאי המסלול"/);
    assert.doesNotMatch(help,/<button|<input|<form|\sstyle=/);
    const markup=fixture.markup();
    assert.match(markup,/חזרה לדף הבית/);assert.doesNotMatch(markup,/ממשק הישן|מעבר לממשק/);
    assert.match(markup,/<\/details><section aria-label="סיכום לתשלום"><strong>₪280<\/strong><\/section><p role="alert">/);
    assert.deepEqual(fixture.home(),{called:1,label:'חזרה לדף הבית'});
    assert.deepEqual(fixture.groups(),[2,1,1],'help attaches to its field rather than introducing another chat question');
    const dashboard=readFileSync(new URL('../components/TraineeDashboard.tsx',import.meta.url),'utf8');
    assert.match(dashboard,/onClose=\{\(\)=>onHome \? onHome\(\):setActiveTab\('home'\)\}/);
    assert.match(dashboard,/<ConnectedCheckoutReview request=/);
    const helpSource=readFileSync(new URL('MembershipHelp.tsx',import.meta.url),'utf8');
    assert.doesNotMatch(helpSource,/fetch\(|localStorage|sessionStorage|startRivhit|onSubmit|sendSms/);
  }finally{globals.window=previous;}
});
