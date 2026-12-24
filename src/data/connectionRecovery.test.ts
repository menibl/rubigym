import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createConnectionRecovery,connectionRecovery,installRecoveryDraftGuard,registerRecoveryGuard,type RecoveryDiagnostic} from './connectionRecovery';
import {isApprovalRetryable} from './paymentApprovalRetry';

function fixture(handler:typeof fetch=async()=>Response.json({ok:true})){
  const calls:{input:RequestInfo|URL;init?:RequestInit}[]=[],reports:RecoveryDiagnostic[]=[];
  let blocked=false,reloads=0;
  const recovery=createConnectionRecovery({fetch:async(input,init)=>{calls.push({input,init});return handler(input,init);},
    online:()=>true,release:()=> 'index-fixture.js',browser:()=> 'Chrome',blocked:()=>blocked,reload:()=>{reloads++;},
    report:d=>reports.push(d),probeUrl:'https://fixture.invalid/index.html'});
  return {recovery,calls,reports,block:(value:boolean)=>{blocked=value;},reloads:()=>reloads};
}
test('failed OTP and payment writes are never replayed; diagnostic excludes URL/body/headers',async()=>{
  for(const [path,label] of [['/api/auth/request-phone-code','SMS_CODE_REQUEST'],['/api/payments/rivhit/create','PAYMENT']]){
    const f=fixture(async()=>{throw new TypeError('Failed to fetch SECRET');});
    await assert.rejects(f.recovery.fetch(`https://fixture.invalid${path}?token=SECRET`,{method:'POST',body:'PHONE_SECRET',headers:{Authorization:'SECRET'}}),/לא נשלחה שוב/);
    assert.equal(f.calls.length,1);assert.equal(f.reports[0].operation,label);
    assert.doesNotMatch(JSON.stringify(f.recovery.getSnapshot()),/SECRET|fixture\.invalid|Authorization/);
    f.recovery.offerUpdate();assert.equal(f.reloads(),0);
  }
});
test('HTTP rejection/conflict remains the original response, not a connection error',async()=>{
  for(const status of [401,409,422,502]){const response=Response.json({message:'Fixture rejection'},{status});
    const f=fixture(async()=>response);assert.equal(await f.recovery.fetch('/api/state',{method:'PUT'}),response);
    assert.equal(f.reports.length,0);assert.equal(f.calls.length,1);}
});
test('friendly transport errors preserve existing read-only approval retry classification',async()=>{
  const f=fixture(async()=>{throw new TypeError('SECRET');});
  await assert.rejects(f.recovery.fetch('/api/payments/rivhit/verify',{method:'POST'}),error=>{
    assert.ok(error instanceof TypeError);assert.equal(isApprovalRetryable(error),true);assert.doesNotMatch(error.message,/SECRET/);return true;
  });
  assert.equal(f.calls.length,1);
});
test('intentional cancellation is silent and never retried',async()=>{
  const controller=new AbortController();controller.abort();
  const f=fixture(async()=>{throw new DOMException('aborted','AbortError');});
  await assert.rejects(f.recovery.fetch('/api/state',{signal:controller.signal}),/aborted/);
  assert.equal(f.calls.length,1);assert.equal(f.reports.length,0);
});
test('pending writes and unsaved guards block even an explicit refresh; new release never auto-refreshes',async()=>{
  let finish!:(response:Response)=>void;
  const f=fixture(()=>new Promise<Response>(resolve=>{finish=resolve;}));
  const pending=f.recovery.fetch('/api/payments/rivhit/create',{method:'POST'});
  f.recovery.offerUpdate();assert.equal(f.reloads(),0);assert.equal(f.recovery.reload(),false);
  finish(Response.json({ok:true}));await pending;
  f.block(true);assert.equal(f.recovery.reload(),false);
  f.block(false);assert.equal(f.recovery.reload(),true);assert.equal(f.reloads(),1);assert.equal(f.calls.length,1);
});
test('connection probe is only one credential-free GET, never a replay of the failed mutation',async()=>{
  let succeed=false;
  const f=fixture(async()=>{if(!succeed)throw new TypeError('network');return new Response('fixture');});
  await assert.rejects(f.recovery.fetch('/api/auth/request-phone-code',{method:'POST'}));
  succeed=true;await f.recovery.probe();
  assert.equal(f.calls.length,2);assert.equal(f.calls[1].input,'https://fixture.invalid/index.html');
  assert.equal(f.calls[1].init?.method,'GET');assert.equal(f.calls[1].init?.credentials,'omit');
  assert.equal(f.calls[1].init?.body,undefined);assert.equal(f.recovery.getSnapshot().probe,'reachable');
  assert.equal(f.reloads(),0);
});
test('simultaneous probe clicks share one probe and failed probes do not reload',async()=>{
  let reject!:(error:Error)=>void;
  const f=fixture(()=>new Promise<Response>((_,r)=>{reject=r;}));
  const first=f.recovery.probe();await f.recovery.probe();assert.equal(f.calls.length,1);
  reject(new Error('network'));await first;assert.equal(f.recovery.getSnapshot().probe,'failed');assert.equal(f.reloads(),0);
});
test('diagnostic failure cannot replay the request or leak the original exception',async()=>{
  let calls=0;
  const recovery=createConnectionRecovery({fetch:async()=>{calls++;throw new Error('SECRET');},online:()=>false,
    release:()=> 'fixture.js',browser:()=> 'Other',blocked:()=>false,reload:()=>{},probeUrl:'/index.html',report:()=>{throw new Error('logger');}});
  await assert.rejects(recovery.fetch('/api/state'),/לא התקבלה תשובה/);
  assert.equal(calls,1);assert.equal(recovery.getSnapshot().diagnostic?.kind,'OFFLINE');
});
test('draft inputs, conflict guards and pending payment reference protect explicit refresh without clearing storage',()=>{
  class Input {value='';type='text';checked=false;isConnected=true;disposable=false;matches(){return true;}closest(){return this.disposable ? this:null;}}
  const globals=globalThis as unknown as Record<string,unknown>;
  const keys=['Element','HTMLInputElement','window','sessionStorage'];
  const old=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  let reloads=0,pending:string|null=null;
  for(const [key,value] of Object.entries({Element:Input,HTMLInputElement:Input,window:{location:{reload(){reloads++;}}},
    sessionStorage:{getItem(){return pending;},removeItem(){throw new Error('Storage must not be cleared');},clear(){throw new Error('Storage must not be cleared');}}})){
    Object.defineProperty(globals,key,{configurable:true,value});
  }
  const listeners=new Map<string,EventListener>();
  const doc={addEventListener:(type:string,fn:EventListener)=>listeners.set(type,fn),removeEventListener:(type:string)=>listeners.delete(type)} as unknown as Document;
  const cleanup=installRecoveryDraftGuard(doc);
  const fire=(type:string,target:Input)=>listeners.get(type)?.({target} as unknown as Event);
  try{
    const input=new Input();fire('focusin',input);input.value='draft';fire('input',input);
    assert.equal(connectionRecovery.reload(),false);assert.equal(reloads,0);
    input.isConnected=false;assert.equal(connectionRecovery.reload(),true);assert.equal(reloads,1);
    const dispose=registerRecoveryGuard(()=>true);assert.equal(connectionRecovery.reload(),false);dispose();
    pending='fixture-payment';assert.equal(connectionRecovery.reload(),false);assert.equal(pending,'fixture-payment');pending=null;
    const login=new Input();login.disposable=true;fire('input',login);assert.equal(connectionRecovery.reload(),true);
  }finally{cleanup();connectionRecovery.dismiss();for(const key of keys){const descriptor=old.get(key);if(descriptor)Object.defineProperty(globals,key,descriptor);else delete globals[key];}}
});
test('release and worker updates no longer navigate an open editor or checkout automatically',()=>{
  const main=readFileSync(new URL('../main.tsx',import.meta.url),'utf8');
  const sw=readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8');
  assert.doesNotMatch(main,/location\.reload\(|reloadForNewRelease/);
  assert.match(main,/connectionRecovery\.offerUpdate\(nextEntry\.pathname\)/);assert.match(main,/pageshow/);
  assert.doesNotMatch(sw.slice(sw.indexOf("'activate'"),sw.indexOf("'push'")),/\.navigate\(/);
  assert.match(sw,/type: 'BALY_RELEASE_AVAILABLE'/);
  assert.doesNotMatch(sw,/type: 'BALY_RELEASE_UPDATED'/);
  const app=readFileSync(new URL('../App.tsx',import.meta.url),'utf8');
  for(const ref of ['savingClubStateRef','pendingClubStateRef','localEditsPendingRef','programSaveBlockedRef','programConflictDraftRef']){
    assert.match(app.slice(app.indexOf('useEffect(()=>registerRecoveryGuard'),app.indexOf('// Async builders')),new RegExp(ref));
  }
});

test('background failures are grouped, dismissed until recovery, and cannot mask writes',async()=>{
  let ok=false;
  const {recovery:r}=fixture(async()=>{if(!ok)throw new TypeError();return Response.json({});});
  const poll=(kind:'calendar'|'state'='state')=>r.fetch('/api/state',{},kind);
  const fail=()=>assert.rejects(poll());
  await fail();await fail();
  assert.ok(!r.getSnapshot().delayed&&!r.getSnapshot().problem);
  ok=true;await poll();ok=false;
  await fail();assert.ok(!r.getSnapshot().delayed);
  await fail();await fail();assert.equal(r.getSnapshot().delayed,true);
  ok=true;await poll('calendar');assert.equal(r.getSnapshot().delayed,true);
  await poll();assert.equal(r.getSnapshot().delayed,false);
  ok=false;await fail();await fail();await fail();r.dismiss();await fail();
  assert.equal(r.getSnapshot().delayed,false);
  await assert.rejects(r.fetch('/api/state',{method:'PUT'},'state'));
  ok=true;await poll();assert.equal(r.getSnapshot().problem,true);
  assert.equal(r.getSnapshot().diagnostic?.method,'PUT');
});
test('same update stays dismissed but new versions are offered',()=>{
  const r=fixture().recovery;
  r.offerUpdate('a.js');r.dismiss();r.offerUpdate('a.js');
  assert.equal(r.getSnapshot().update,false);
  r.offerUpdate('b.js');assert.equal(r.getSnapshot().update,true);
});
test('startup retries only safe reads; a recovered connection clears the compact status',async()=>{
  let attempts=0;
  const f=fixture(async()=>{if(++attempts<3)throw new TypeError();return Response.json({});});
  await assert.rejects(f.recovery.fetch('/api/bootstrap'));
  assert.equal(attempts,2);
  assert.equal(f.recovery.getSnapshot().problem,false);
  assert.equal(f.recovery.getSnapshot().delayed,true);
  await f.recovery.fetch('/api/bootstrap');
  assert.equal(f.recovery.getSnapshot().delayed,false);
  const push=fixture(async()=>{throw new TypeError();});
  await assert.rejects(push.recovery.fetch('/api/push/subscriptions',{method:'POST'}));
  assert.equal(push.calls.length,1);
  assert.equal(push.recovery.getSnapshot().problem,false);
});
