import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {productionChatBuildEnabled} from './buildFlags';

test('production chat is opt-in; Pages and isolated builds cannot inherit its flag',()=>{
  for(const [event,flag,expected] of [['build',undefined,false],['build','true',true],['build','false',false],['build:pages','true',false],['build:chat-test','true',false],['dev','true',false]] as const)assert.equal(productionChatBuildEnabled(event,flag),expected);
  const vite=readFileSync(new URL('../../vite.config.ts',import.meta.url),'utf8');
  assert.match(vite,/productionChatBuildEnabled\(process.env.npm_lifecycle_event,process.env.VITE_CHAT_UI_ENABLED\)/);
  assert.match(vite,/__PRODUCTION_CHAT__:JSON.stringify\(productionChat\)/);
  const docker=readFileSync(new URL('../../Dockerfile',import.meta.url),'utf8');
  const compose=readFileSync(new URL('../../deploy/compose.yaml',import.meta.url),'utf8');
  assert.match(docker,/ARG VITE_CHAT_UI_ENABLED=false/);
  assert.match(compose,/VITE_CHAT_UI_ENABLED: \$\{VITE_CHAT_UI_ENABLED:-true\}/);
});

test('production chat renders original fields and ignores retired user preferences without changing payment storage',async()=>{
  const globals=globalThis as Record<string,unknown>;
  const previous={window:globals.window,sessionStorage:globals.sessionStorage};
  try{
    const values=new Map<string,string>([['baly_rivhit_pending_payment_v1','unchanged-pending-fixture']]);
    globals.sessionStorage={getItem:(key:string)=>values.get(key) || null,setItem:(key:string,value:string)=>values.set(key,value)};
    globals.window={location:{hostname:'baly.example.invalid',origin:'https://baly.example.invalid',search:''}};
    const source=`import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {StagingRegistrationSurface} from './src/prototype/StagingLogicChat.tsx'; export * from './src/prototype/integration.ts'; export const markup=()=>renderToStaticMarkup(React.createElement(StagingRegistrationSurface,null,React.createElement('input',{name:'original-birth',type:'date',value:'1990-01-01',readOnly:true})));`;
    for(const enabled of [false,true]){
      // Bundle React too, so the in-memory module has no external resolution.
      const selfContained=await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',banner:{js:`import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(resolve('package.json'))});`},define:{__CONVERSATION_PROTOTYPE__:'false',__CHAT_ORIGINAL_TEST__:'false',__PRODUCTION_CHAT__:String(enabled),'import.meta.env':JSON.stringify({VITE_APP_MODE:'server'}),'process.env.NODE_ENV':'"production"'}});
      const module=await import('data:text/javascript;base64,'+Buffer.from(selfContained.outputFiles[0].contents).toString('base64'));
      const win=globals.window as {location:{search:string}};win.location.search='';
      assert.equal(module.chatUiEnabled(),enabled,'production activation defaults to chat without a query parameter');
      win.location.search='?ui=chat';
      assert.equal(module.chatUiAvailable(),enabled);assert.equal(module.chatUiEnabled(),enabled);
      assert.equal(module.ORIGINAL_CHAT_TEST_ENABLED,false);assert.equal(module.STAGING_CONVERSATION_ENABLED,false);
      assert.equal(module.CONNECTED_CHAT_ENABLED,enabled);
      const html=module.markup();assert.match(html,/name="original-birth"/);assert.match(html,/value="1990-01-01"/);
      assert.doesNotMatch(html,/<style\b|\sstyle=/,'connected chat must not require inline styles');
      if(enabled){
        assert.match(html,/הרשמה בצ׳אט/);assert.doesNotMatch(html,/נתוני בדיקה בלבד|DB מבודד|staging ·/);
        module.rememberChatInterface('legacy');win.location.search='';assert.equal(module.chatUiEnabled(),true);
        win.location.search='?ui=legacy';assert.equal(module.chatUiEnabled(),true);
        win.location.search='?ui=chat';assert.equal(module.chatUiEnabled(),true);
        module.rememberChatInterface('chat');win.location.search='';assert.equal(module.chatUiEnabled(),true);
      }
      assert.equal(values.get('baly_rivhit_pending_payment_v1'),'unchanged-pending-fixture');
    }
  }finally{globals.window=previous.window;globals.sessionStorage=previous.sessionStorage;}
});

test('all chat presentation ships as scoped static CSS under the unchanged production CSP',()=>{
  const css=readFileSync(new URL('connected-chat.css',import.meta.url),'utf8');
  for(const selector of ['.staging-logic-chat','.staging-family-account','.staging-family-steps'])assert.ok(css.includes(selector));
  assert.match(css,/@media\(max-width:600px\)/);
  assert.match(css,/safe-area-inset-bottom/);
  assert.match(css,/font-size:16px/);
  const entry=readFileSync(new URL('../main.tsx',import.meta.url),'utf8');
  assert.match(entry,/import '\.\/prototype\/connected-chat\.css'/);
  for(const file of ['StagingLogicChat.tsx','StagingFamilyAccount.tsx','StagingFamilyPlanSteps.tsx']){
    assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/<style\b|style=\{/);
  }
  const caddy=readFileSync(new URL('../../deploy/Caddyfile',import.meta.url),'utf8');
  const policy=caddy.match(/Content-Security-Policy "([^"]+)"/)![1];
  assert.match(policy,/style-src 'self' https:\/\/fonts.googleapis.com;/);
  assert.doesNotMatch(policy,/unsafe-inline|unsafe-eval/);
  const fixture=readFileSync(new URL('../../scripts/test-chat-original-runtime.mjs',import.meta.url),'utf8');
  assert.match(fixture,/res.setHeader\('Content-Security-Policy',csp\)/);
});
