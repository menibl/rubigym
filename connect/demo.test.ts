import {bookingDemo,type Request} from './bookings';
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
  assert.equal((await rpc('tools/list')).tools.length,8);
  const single = await tool('get_calendar',{memberIds:['partner']});
  assert.ok(!single.slots.some(s=>s.kind==='GROUP'||s.kind==='DUO'));
  const offer = single.unavailable.find(u=>u.kind==='GROUP').offer;
  assert.equal(offer.memberId,'partner');
  assert.equal(offer.planId,'GROUP_MONTHLY');
  await assert.rejects(tool('get_calendar',{memberIds:['unknown']}));
  const slot = (await tool('get_calendar',{memberIds:['demo','partner']})).slots.find(s=>s.kind==='DUO' && s.free);
  const preview = await tool('preview_booking',{action:'BOOK',memberIds:['demo','partner'],slotId:slot.id});
  await assert.rejects(tool('confirm_booking',{id:preview.id,confirmed:false}));
  assert.equal((await tool('get_calendar')).bookings.length,0);
  for (let i=0;i<2;i++) await tool('confirm_booking',{id:preview.id,confirmed:true});
  const calendar = await tool('get_calendar');
  assert.equal(calendar.members[0].duo,2);
  assert.equal(calendar.bookings.length,1);
  assert.equal(calendar.history.length,1);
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

const fixed = Date.parse('2026-12-18T08:00Z');
function fixture() {
  const demo = bookingDemo(()=>fixed);
  const commit = (slotId:string,memberIds=['demo'],action:Request['action']='BOOK',targetId?:string) =>
    demo.confirm(demo.preview({action,memberIds,slotId,targetId}).id,true);
  return {demo,commit};
}
test('calendar: waitlist, failed move rollback, daily limit and confirmed changes',()=>{
  const {demo,commit}=fixture();
  commit('OPEN_GYM-1-18');
  const before=demo.view();
  assert.throws(()=>commit('OPEN_GYM-1-18',['demo'],'MOVE','OPEN_GYM-1-21'));
  assert.deepEqual(demo.view(),before);
  commit('OPEN_GYM-1-18',['demo'],'MOVE','OPEN_GYM-1-19');
  commit('OPEN_GYM-1-21');
  assert.match(demo.view().bookings[1].label,/בהמתנה/);
  assert.throws(()=>commit('OPEN_GYM-1-20'));
  commit('OPEN_GYM-1-19',['demo'],'CANCEL');
  assert.equal(demo.view().bookings.length,1);
  assert.equal(demo.view().history.length,4);
});
test('family all or nothing; expired, frozen, empty and unknown profiles',()=>{
  const {demo,commit}=fixture();
  for(const id of ['expired','frozen','unknown']) assert.throws(()=>commit('GROUP-1-17',[id]));
  assert.throws(()=>commit('SOLO-1-16',['empty']));
  assert.throws(()=>commit('GROUP-1-17',['demo','partner']));
  assert.throws(()=>commit('OPEN_GYM-1-20',['demo','partner']));
  assert.equal(demo.view().bookings.length,0);
  commit('OPEN_GYM-1-18',['demo','partner']);
  assert.equal(demo.view().bookings.length,2);
  commit('GROUP-1-17');
  assert.equal(demo.view().bookings.length,3);
});
test('solo and duo balances, conflict, move and refund',()=>{
  const {demo,commit}=fixture();
  commit('SOLO-1-16');
  assert.equal(demo.view().members[0].solo,3);
  commit('SOLO-1-16',['demo'],'MOVE','SOLO-1-19');
  assert.equal(demo.view().members[0].solo,3);
  commit('SOLO-1-19',['demo'],'CANCEL');
  assert.equal(demo.view().members[0].solo,4);
  commit('GROUP-1-17');
  assert.throws(()=>commit('DUO-1-17',['demo','partner']));
  commit('DUO-1-20',['demo','partner']);
  assert.equal(demo.view().members[1].duo,3);
  commit('DUO-1-20',['demo','partner'],'CANCEL');
  assert.equal(demo.view().members[0].duo,3);
});
test('late cancellation needs fresh explicit confirmation and does not refund',()=>{
  let time=Date.parse('2026-12-18T13:00Z');
  const demo=bookingDemo(()=>time);
  const req={slotId:'SOLO-0-16',memberIds:['demo']};
  demo.confirm(demo.preview({...req,action:'BOOK'}).id,true);
  const late=demo.preview({...req,action:'CANCEL'});
  assert.match(late.message,/ללא החזר/);
  time+=121000;
  assert.throws(()=>demo.confirm(late.id,true));
  demo.confirm(demo.preview({...req,action:'CANCEL'}).id,true);
  assert.equal(demo.view().members[0].solo,3);
});

test('options enforce permissions and do not consume a preview, seats or credits',()=>{
  const {demo}=fixture();
  const before=demo.view();
  const preview=demo.preview({action:'BOOK',slotId:'DUO-1-17',memberIds:['demo','partner']});
  const single=demo.options(['partner']);
  assert.ok(single.slots.some(s=>s.kind==='OPEN_GYM' && s.waitlistOnly));
  assert.ok(single.slots.every(s=>s.kind==='OPEN_GYM'||s.kind==='SOLO'));
  const pair=demo.options(['demo','partner']);
  assert.ok(pair.slots.some(s=>s.kind==='DUO'));
  assert.ok(pair.slots.every(s=>!s.waitlistOnly && s.free>=2 && s.kind!=='GROUP'));
  assert.equal(pair.unavailable.find(u=>u.kind==='GROUP')?.offer?.memberId,'partner');
  assert.deepEqual(demo.view(),before);
  demo.confirm(preview.id,true);
  assert.ok(!demo.options(['demo','partner']).slots.some(s=>s.id==='DUO-1-17'));
  assert.ok(!demo.options(['demo']).slots.some(s=>s.id==='GROUP-1-17'));
  assert.equal(demo.view().members[0].duo,2);
});
test('blocked accounts, missing credit offers and safe moves',()=>{
  const {demo,commit}=fixture();
  for (const id of ['expired','frozen']) {
    const result=demo.options([id]);
    assert.equal(result.slots.length,0);
    assert.ok(result.unavailable.every(u=>!u.offer));
  }
  const empty=demo.options(['empty']);
  assert.equal(empty.slots.length,0);
  const offer=empty.unavailable.find(u=>u.kind==='SOLO')!.offer!;
  assert.equal(offer.planId,'PERSONAL_TRAINING');
  assert.equal(calculate([{memberId:offer.memberId,ids:[offer.planId]}]).lines[0].memberId,'empty');
  assert.throws(()=>calculate(['empty','demo'].map(memberId=>({memberId,ids:['OPEN_GYM']}))));
  commit('OPEN_GYM-1-18');
  commit('OPEN_GYM-1-19');
  assert.ok(!demo.options().slots.some(s=>s.id.startsWith('OPEN_GYM-1-')));
  const move=demo.options(['demo'],'OPEN_GYM-1-18');
  assert.deepEqual(move.slots.filter(s=>s.id.startsWith('OPEN_GYM-1-')).map(s=>s.id),['OPEN_GYM-1-20']);
  assert.equal(demo.view().bookings.length,2);
});
