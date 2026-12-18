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
  const catalog = await tool('get_plans');
  assert.ok(catalog.plans.some(p => p.id === 'DUO_TRAINING'));
  const members = [{memberId:'demo',ids:['PERSONAL_TRAINING','DUO_TRAINING'],quantities:{PERSONAL_TRAINING:2}},
    {memberId:'partner',ids:['OPEN_GYM','NUTRITION_COACHING']}];
  const family = await tool('calculate_checkout',{members,code:'DEMO10'});
  assert.equal(family.quote.steps.length,1);
  assert.equal(family.quote.steps[0].amount,990);
  await assert.rejects(tool('calculate_checkout',{members,ids:['OPEN_GYM']}));
  await assert.rejects(tool('calculate_checkout',{members:[{...members[0],price:1}]}));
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

test('standalone services and mixed quantities without any subscription', () => {
  for (const [id,price] of Object.entries({NUTRITION_COACHING:350,PERSONAL_TRAINING:200,DUO_TRAINING:350,WORKOUT_COACHING:350}))
    assert.deepEqual(calculate([id]).steps,[{recurring:false,amount:price}]);
  const row = {memberId:'demo',ids:['PERSONAL_TRAINING','DUO_TRAINING']};
  assert.equal(calculate([{...row,quantities:{PERSONAL_TRAINING:2,DUO_TRAINING:3}}]).steps[0].amount,1450);
  for (const n of [0,-1,51,1.1]) assert.throws(() => calculate([{...row,quantities:{DUO_TRAINING:n}}]));
  assert.throws(() => calculate([{...row,quantities:{OPEN_GYM:1}}]));
  assert.throws(() => calculate([row,row]));
  assert.throws(() => calculate([{...row,memberId:'unknown'}]));
  assert.throws(() => calculate(['YOUTH_ONCE_WEEKLY']));
  assert.equal(calculate([{memberId:'teen',ids:['YOUTH_ONCE_WEEKLY']}]).steps.length,1);
});
test('family: exclude paid, group compatible series, preserve individual steps when separate', () => {
  const paid = {memberId:'partner',ids:['OPEN_GYM']};
  const demo = sandbox();
  const empty = demo.preview([paid]);
  assert.equal(empty.quote.steps.length,0);
  assert.throws(() => demo.prepare(empty.id,true));
  const orders = ['demo','partner'].map(memberId => ({memberId,ids:['GROUP_ANNUAL','NUTRITION_COACHING']}));
  const combined = calculate(orders,'DEMO10');
  assert.deepEqual(combined.steps,[{recurring:true,amount:900},{recurring:false,amount:630}]);
  const split = calculate(orders,'DEMO10',true);
  assert.equal(split.steps.length,4);
  assert.equal(split.steps.reduce((sum,s)=>sum+s.amount,0),1530);
});
