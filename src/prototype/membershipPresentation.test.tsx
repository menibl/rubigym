import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';

test('connected purchase ends at review, including a saved obsolete fourth step',async()=>{
  const source=`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import {chatQuestionGroups,StagingChatForm} from './src/prototype/StagingLogicChat';
    import {MembershipHelp} from './src/prototype/MembershipHelp';
    function fields(connected){return [<fieldset key="extras">extras</fieldset>,<label key="discount">discount<input/></label>,<MembershipHelp key="help" label="security">security</MembershipHelp>,connected && <section key="review" aria-label="checkout review"><button type="button">continue securely</button></section>,<button key="submit" hidden={connected} style={connected ? {display:'none'}:undefined} type="submit">original payment</button>];}
    export const groups=connected=>chatQuestionGroups(fields(connected)).map(g=>g.map(n=>n.type==='button' ? {submit:n.props.type,hidden:n.props.hidden}:n.type==='section' ? 'review':'field'));
    export const markup=()=>renderToStaticMarkup(<StagingChatForm flowKey="purchase:annual">{fields(true)}</StagingChatForm>);
    export const hiddenInput=()=>chatQuestionGroups([<input key="id" type="hidden" value="member" readOnly/>,<button key="s" type="submit">save</button>]).flat().some(n=>n.type==='input');`;
  const result=await build({stdin:{contents:source,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',
    banner:{js:`import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve('package.json'))});`},
    define:{__CONVERSATION_PROTOTYPE__:'false',__CHAT_ORIGINAL_TEST__:'false',__PRODUCTION_CHAT__:'true','import.meta.env':JSON.stringify({VITE_APP_MODE:'server'}),'process.env.NODE_ENV':'"production"'}});
  const globals=globalThis as Record<string,unknown>;
  const previous={window:globals.window,sessionStorage:globals.sessionStorage};
  globals.window={location:{hostname:'fixture.invalid',origin:'https://fixture.invalid',search:''}};
  try{
    const fixture=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
    assert.deepEqual(fixture.groups(true),[['field'],['field','field'],['review']]);
    assert.deepEqual(fixture.groups(false).at(-1),[{submit:'submit',hidden:false}],'original checkout retains its real submit');
    assert.equal(fixture.hiddenInput(),true,'hidden form data is preserved');
    for(const savedStep of [2,3,99]){
      globals.sessionStorage={getItem:()=>String(savedStep)};
      const markup=fixture.markup();
      assert.match(markup,/שלב 3 מתוך 3/);
      assert.match(markup,/data-chat-final-step="true"/);
      assert.match(markup,/checkout review/);
      assert.match(markup,/continue securely/);
      assert.doesNotMatch(markup,/original payment|ממשיכים ←/);
      assert.match(markup,/חזרה לשאלה הקודמת/);
    }
  }finally{globals.window=previous.window;globals.sessionStorage=previous.sessionStorage;}
});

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
