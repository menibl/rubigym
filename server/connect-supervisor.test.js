import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createConnectSupervisor,parseSwitch} from './connect-supervisor.js';

const origin='https://club.test';
const enabled=generation=>JSON.stringify({version:1,enabled:true,trainee:'test-user',generation});
const request=()=>new Request(origin+'/.well-known/oauth-authorization-server');

test('auth diagnostics use fixed labels only, never request values',async t=>{
  const logs=[];
  t.mock.method(console,'info',(...args)=>logs.push(args));
  const supervisor=createConnectSupervisor({origin,read:async()=>enabled('trace01')});
  t.after(supervisor.close);
  const send=(path,options)=>supervisor.handle(new Request(origin+path,options),{},async()=>null);
  await send('/connect/authorize?client_id=private-marker&scope=private-marker');
  await send('/connect/authorize?client_id=baly-chatgpt-pilot&redirect_uri=private-marker');
  await send('/api/connect-read',{method:'POST',headers:{origin},body:'private-marker'});
  await send('/connect/token',{method:'POST',body:new URLSearchParams({code:'private-marker'})});
  assert.deepEqual(logs.filter(([p])=>p==='BALY Connect requested scope').map(a=>a[1]),['missing_or_other','missing_or_other']);
  assert.deepEqual(logs.filter(([p])=>p==='BALY Connect auth').map(args=>args.slice(2)),[
    ['authorize',400,'client'],['authorize',400,'redirect'],['consent',404,'no_session'],['token',400,'client']
  ]);
  assert.ok(!JSON.stringify(logs).includes('private-marker'));
  logs.length=0;
  await send('/mcp',{method:'POST',headers:{'Content-Type':'Application/JSON; charset=utf-8'},
    body:JSON.stringify({jsonrpc:'2.0',method:'tools/list',id:'private-marker'})});
  await send('/mcp',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer private-marker'},
    body:JSON.stringify({jsonrpc:'2.0',method:'private-marker',id:2})});
  assert.deepEqual(logs.filter(([p])=>p==='BALY Connect tools returned'),[['BALY Connect tools returned',3]]);
  assert.deepEqual(logs.filter(([p])=>p==='BALY Connect MCP').map(([prefix,status,time,...rest])=>[status,...rest]),
    [['success','tools/list',200,'anonymous'],['failure','other',401,'with_auth']]);
  assert.ok(!JSON.stringify(logs).includes('private-marker'));
});

test('worker fails closed, isolates crashes and requires a fresh activation',async t=>{
  let config,child;
  const supervisor=createConnectSupervisor({origin,read:async()=>config,spawn:(url,args,options)=>{
    assert.deepEqual(options.env,{NODE_ENV:'production'});
    child=fork(url,args,options);
    return child;
  }});
  t.after(supervisor.close);
  for (const raw of [undefined,'{','{}',enabled('test01').replace('test-user',''),enabled('test01').replace('true','false')]) {
    config=raw;
    assert.equal(parseSwitch(raw),null);
    assert.equal((await supervisor.handle(request(),{})).status,404);
    assert.equal(supervisor.running(),false);
  }
  config=enabled('test01');
  assert.equal((await supervisor.handle(request(),{})).status,200);
  const exited=once(child,'exit');
  child.kill();
  await exited;
  assert.equal((await supervisor.handle(request(),{})).status,503);
  assert.equal(supervisor.running(),false);
  config=enabled('test02');
  assert.equal((await supervisor.handle(request(),{})).status,200);
  const stopped=once(child,'exit');
  config=undefined;
  await stopped;
  assert.equal(supervisor.running(),false);
});

test('disable discards the pending response; timeout does not restart the worker',async t=>{
  let config=enabled('test01');
  const {EventEmitter}=await import('node:events');
  const child=new EventEmitter();
  child.kill=()=>{child.killed=true;};
  child.send=({ticket})=>{child.ticket=ticket;};
  const supervisor=createConnectSupervisor({origin,read:async()=>config,spawn:()=>child,timeout:100});
  t.after(supervisor.close);
  const pending=supervisor.handle(request(),{});
  await new Promise(resolve=>setImmediate(resolve));
  config='{}';
  child.emit('message',{ticket:child.ticket,status:200,body:'not allowed'});
  const response=await pending;
  assert.equal(response.status,503);
  assert.equal(await response.text(),'');
  assert.equal(child.killed,true);
  config=enabled('test02');
  assert.equal((await supervisor.handle(request(),{})).status,503);
  assert.equal(supervisor.running(),false);
});
