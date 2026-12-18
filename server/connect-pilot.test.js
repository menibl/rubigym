import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.js';
import {createAuthenticatedSession} from './auth.js';
import {pilotClient} from '../connect/pilot.mjs';
import {createConnectPilot} from './connect-pilot.js';

test('single trainee consent: scoped, no replay or writes, fail closed on logout',async()=>{
  const base='https://balywellness.com';
  const sessions=new Map();
  const users=['one','two','manager'].map(id=>({id,role:id==='manager'?'MANAGER':'TRAINEE',
    personalTrainingRemaining:2,duoTrainingRemaining:1,name:'private'}));
  const session={date:'2099-01-01',time:'17:00',title:'private',registeredUsers:['one','two']};
  const payload={users, sessions:[session,{...session,registeredUsers:['two']},
    {...session,excludedDates:[session.date]},{...session,date:'2001-01-01'}],
    openGymSessions:[{...session,timeSlot:'19:00-20:00',registeredUsers:[],waitlistUsers:['one']}]};
  const original=structuredClone(payload);
  const store={
    createSession:async(hash,club_id,user_id)=>sessions.set(hash,{club_id,user_id}),
    getSession:async hash=>sessions.get(hash),
    getAccount:async(_,id)=>({user_id:id,role:users.find(u=>u.id===id).role}),
    getClubState:async()=>({payload})
  };
  const env={STATE_STORE:store,CLUB_ID:'test',BALY_CONNECT_TRAINEE_ID:'one'};
  const cookies=await Promise.all(['one','two','manager'].map(id=>createAuthenticatedSession(store,'test',id)));
  const post=(action,body={},index=0,origin=base)=>worker.fetch(new Request(base+'/api/connect-pilot/'+action,
    {method:'POST',headers:{Origin:origin,Cookie:cookies[index]?.cookie||'','Content-Type':'application/json'},body:JSON.stringify(body)}),env);
  assert.equal((await post('status')).status,404);
  env.BALY_CONNECT_PILOT='read-once';
  for (const i of [1,2,3]) assert.equal((await post('approve',{},i)).status,404);
  assert.equal((await post('status',{},0,'https://other.invalid')).status,404);
  assert.equal((await post('status')).status,200);
  let repeat;
  const client=pilotClient(async(url,options)=>{
    const read=()=>worker.fetch(new Request(url,options),env);
    const first=read();
    repeat=await read();
    return first;
  });
  const pair=async()=>({code:(await client('pair_account')).code,confirmed:true,userId:'one'});
  const body=await pair();
  assert.equal((await post('approve',{...body,userId:'two'})).status,404);
  assert.equal((await post('approve',{...body,confirmed:false})).status,404);
  assert.equal((await post('approve',body)).status,200);
  const view=await client('read_my_bookings');
  assert.equal(repeat.status,404);
  assert.deepEqual(view,{readOnly:true,zone:'Asia/Jerusalem',personalRemaining:2,duoRemaining:1,more:false,
    bookings:[{date:session.date,time:'17:00',kind:'GROUP',status:'REGISTERED'},
      {date:session.date,time:'19:00',kind:'OPEN_GYM',status:'WAITLISTED'}]});
  await assert.rejects(client('read_my_bookings'));
  await post('approve',await pair());
  await post('revoke');
  await assert.rejects(client('read_my_bookings'));
  await post('approve',await pair());
  sessions.clear();
  await assert.rejects(client('read_my_bookings'));
  assert.deepEqual(payload,original);
});

test('consent expires in two minutes even if browser remains open',async()=>{
  let now=100;
  const handler=createConnectPilot(()=>now);
  const origin='https://balywellness.com';
  const identity=async()=>({account:{role:'TRAINEE',user_id:'a'},session:{user_id:'a',club_id:'test',tokenHash:'fixture'}});
  const env={CLUB_ID:'test',BALY_CONNECT_PILOT:'read-once',BALY_CONNECT_TRAINEE_ID:'a'};
  const call=async op=>(await handler(new Request(origin+'/api/connect-pilot/'+op,{method:'POST',
    headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,userId:'a',code:'a'.repeat(64)})}),env,identity)).json();
  assert.equal((await call('approve')).expires,120100);
  now+=120000;
  assert.equal((await call('status')).expires,null);
});
