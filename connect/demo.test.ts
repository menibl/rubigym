import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { calculate, sandbox } from './demo';

test('only allowed baskets; fresh preview invalidates old confirmation', () => {
  assert.throws(() => calculate(['OPEN_GYM','OPEN_GYM']));
  assert.throws(() => calculate(['OPEN_GYM','GROUP_ANNUAL']));
  assert.throws(() => calculate(['UNKNOWN']));
  assert.throws(() => calculate(['OPEN_GYM'],'fake'));
  const demo = sandbox();
  const first = demo.preview(['OPEN_GYM']);
  const second = demo.preview(['OPEN_GYM'],'demo10');
  assert.equal(second.quote.steps[0].amount, first.quote.steps[0].amount * .9);
  assert.throws(() => demo.prepare(first.id,true));
  assert.throws(() => demo.prepare(second.id,false));
  assert.throws(() => demo.complete(second.id,0));
});

test('MCP stdio, interrupted checkout, browser-only steps and replay', {timeout:15000}, async t => {
  const child = spawn(process.execPath,['--import','tsx','connect/mcp.ts'],{stdio:['pipe','pipe','inherit']});
  t.after(() => { child.stdin.end(); child.kill(); });
  const stream = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method:string,params = {}) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
    const response = JSON.parse((await stream.next()).value);
    assert.equal(response.id,id);
    return response.result;
  }
  async function tool(name:string,args = {}) {
    const result = await rpc('tools/call',{name,arguments:args});
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  assert.ok((await rpc('initialize',{protocolVersion:'2025-06-18'})).capabilities.tools);
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await rpc('tools/list')).tools.length,5);
  assert.equal((await tool('get_plans')).plans.length,3);
  await assert.rejects(tool('complete'));
  await assert.rejects(tool('calculate_checkout',{ids:['OPEN_GYM'],amount:1}));
  const args = {ids:['GROUP_ANNUAL','WORKOUT_COACHING'],code:'DEMO10'};
  const order = await tool('calculate_checkout',args);
  assert.deepEqual(order.quote.steps,[{recurring:true,amount:450},{recurring:false,amount:315}]);
  const accept = {id:order.id,confirmed:true};
  const {demoUrl} = await tool('prepare_checkout',accept);
  assert.match(demoUrl,/^http:\/\/127\.0\.0\.1:/);
  const origin = new URL(demoUrl).origin;
  const post = (step:number,source=origin) => fetch(demoUrl,{method:'POST',redirect:'manual',
    headers:{origin:source},body:new URLSearchParams({step:String(step)})});
  assert.equal((await fetch(demoUrl)).status,200);
  assert.equal((await tool('resume_payment')).demoUrl,demoUrl);
  assert.equal((await post(0,'https://invalid.example')).status,403);
  assert.equal((await post(0)).status,303);
  assert.equal((await post(0)).status,403);
  assert.equal((await tool('prepare_checkout',accept)).step,1);
  await assert.rejects(tool('calculate_checkout',args));
  assert.equal((await post(1)).status,303);
  assert.equal((await tool('get_payment_status')).status,'DEMO_COMPLETE');
  assert.equal((await tool('resume_payment')).demoUrl,undefined);
  assert.equal((await post(1)).status,403);
});
