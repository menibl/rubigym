import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createConnectSupervisor,parseSwitch} from './connect-supervisor.js';

const origin='https://club.test';
const enabled=generation=>JSON.stringify({version:1,enabled:true,trainee:'test-user',generation});
const request=()=>new Request(origin+'/.well-known/oauth-authorization-server');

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
