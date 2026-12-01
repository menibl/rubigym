// Authenticated HTTP + isolated PostgreSQL only. Never loads environment files.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import pg from 'pg';
import {createDatabaseStore} from '../server/database.js';
import {createAuthenticatedSession} from '../server/auth.js';
import worker from '../server/index.js';
import {clubDate} from '../shared/membership-calendar.js';
import {monthAfter} from '../shared/membership-freeze.js';
import {membershipFrozenOn} from '../shared/freeze-access.js';

const [portArg,optIn]=process.argv.slice(2),port=Number(portArg);
assert.equal(optIn,'--isolated-postgres');assert.ok(Number.isInteger(port)&&port>1024);
const database=`gymflow_freeze_${Date.now()}`;assert.match(database,/^gymflow_freeze_\d+$/);
const admin=new pg.Client({host:'127.0.0.1',port,user:'gymflow_test',database:'postgres',ssl:false});await admin.connect();
assert.equal((await admin.query('SELECT current_user AS role')).rows[0].role,'gymflow_test');
await admin.query(`CREATE DATABASE "${database}"`);
const store=await createDatabaseStore(`postgresql://gymflow_test@127.0.0.1:${port}/${database}`,'false');
const clubId='isolated-freeze';let origin,externalAttempts=0;
const realFetch=globalThis.fetch;
const env={CLUB_ID:clubId,STATE_STORE:store};
const server=createServer(async(req,res)=>{
  try{const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})}),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Isolated fixture failed');}
});
try{
  const today=clubDate(),expiry=monthAfter(`${today.slice(0,7)}-01`,3);
  const payer={id:'payer',name:'Fixture Payer',role:'TRAINEE',familyId:'family',isFamilyPayer:true,membershipType:'GROUP_ANNUAL',membershipStatus:'ACTIVE',membershipExpiry:expiry,membershipExpiryExclusive:true};
  const child={id:'child',name:'Fixture Child',role:'TRAINEE',familyId:'family',familyPayerId:'payer',membershipType:'OPEN_GYM',membershipStatus:'ACTIVE',membershipExpiry:expiry};
  await store.putClubState(clubId,{users:[payer,child,{id:'manager',role:'MANAGER'}],payments:[{id:'receipt',traineeId:'payer',status:'PAID',amount:1152}],messages:[],settings:{},sessions:[],openGymSessions:[]},0);
  await store.upsertAccount({clubId,userId:payer.id,username:'fixture-payer',passwordHash:'fixture-login-disabled',role:payer.role,profile:payer});
  const session=await createAuthenticatedSession(store,clubId,payer.id);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${server.address().port}`;
  globalThis.fetch=async(url,init)=>{if(!String(url).startsWith(origin+'/')){externalAttempts++;throw new Error('External request blocked');}return realFetch(url,init);};
  const freeze=(memberId,requestId,month)=>fetch(origin+'/api/membership/freeze',{method:'POST',headers:{Cookie:session.cookie,'Content-Type':'application/json'},body:JSON.stringify({memberId,requestId,month})});
  const selectedMonth=monthAfter(`${today.slice(0,7)}-01`).slice(0,7);
  const responses=await Promise.all([freeze('child','fixture-request-0001',selectedMonth),freeze('child','fixture-request-0001',selectedMonth)]);
  assert.deepEqual(responses.map(r=>r.status),[200,200]);
  let state=await store.getClubState(clubId);
  assert.equal(state.payload.users[1].isMembershipFrozen,false);assert.equal(state.payload.users[1].membershipFreezes.length,1);
  assert.equal(state.payload.users[1].membershipFreezes[0].endsAtExclusive,monthAfter(`${selectedMonth}-01`));
  assert.equal(state.payload.users[1].membershipFreezes[0].startedAt,`${selectedMonth}-01`);
  assert.deepEqual(state.payload.users[0],payer);assert.equal(state.payload.payments[0].amount,1152);
  assert.equal((await freeze('child','fixture-request-0002')).status,409);
  const restored=await fetch(origin+'/api/state',{headers:{Cookie:session.cookie}});assert.equal(restored.status,200);
  const reloaded=await restored.json();assert.equal(reloaded.payload.users.find(u=>u.id==='child').membershipFreezes.length,1);
  const cancel=()=>fetch(origin+'/api/membership/cancel',{method:'POST',headers:{Cookie:session.cookie,'Content-Type':'application/json'},body:JSON.stringify({memberId:'payer',requestId:'cancel-fixture-request'})});
  assert.deepEqual((await Promise.all([cancel(),cancel()])).map(r=>r.status),[200,200]);
  state=await store.getClubState(clubId);
  assert.equal(state.payload.users[0].cancellationEffectiveDate,monthAfter(today));
  assert.equal(state.payload.messages.filter(m=>m.id.startsWith('msg-membership-billing-') && m.receiverId==='manager').length,2);
  await store.upsertAccount({clubId,userId:'manager',username:'fixture-manager',passwordHash:'fixture-login-disabled',role:'MANAGER',profile:{id:'manager',role:'MANAGER'}});
  const managerSession=await createAuthenticatedSession(store,clubId,'manager');
  const freezeId=state.payload.users.find(user=>user.id==='child').membershipFreezes[0].id;
  const unfreeze=cookie=>fetch(origin+'/api/membership/freeze/cancel',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({memberId:'child',freezeId,requestId:'undo-fixture-0001',reason:'Scheduled freeze selected by mistake'})});
  assert.equal((await unfreeze(session.cookie)).status,403);
  assert.deepEqual((await Promise.all([unfreeze(managerSession.cookie),unfreeze(managerSession.cookie)])).map(response=>response.status),[200,200]);
  state=await store.getClubState(clubId);
  const unfrozen=state.payload.users.find(user=>user.id==='child');
  assert.equal(unfrozen.membershipFreezeReversals.length,1);assert.equal(unfrozen.membershipFreezeReversals[0].cancelledBy,'manager');
  assert.equal(unfrozen.membershipFreezes[0].originalEndsAtExclusive,monthAfter(`${selectedMonth}-01`));
  assert.equal(unfrozen.membershipFreezes[0].endsAtExclusive,today);assert.equal(unfrozen.membershipFreezeUsedAt,`${selectedMonth}-01`);
  assert.equal(membershipFrozenOn(unfrozen,`${selectedMonth}-15`),false);assert.equal(unfrozen.membershipExpiry,expiry);
  assert.equal(state.payload.users[0].cancellationEffectiveDate,monthAfter(today));assert.equal(state.payload.payments[0].amount,1152);
  assert.equal(state.payload.messages.filter(message=>message.id.startsWith('msg-membership-unfreeze-')).length,1);
  const afterUndo=await fetch(origin+'/api/state',{headers:{Cookie:session.cookie}});
  const undoReload=await afterUndo.json();
  assert.equal(undoReload.payload.users.find(user=>user.id==='child').membershipFreezeReversals.length,1);
  assert.equal(externalAttempts,0);
  console.log(JSON.stringify({passed:true,checks:['authenticated parent HTTP calendar freeze','concurrent freeze and cancellation retries idempotent','selected future month persisted in PostgreSQL and returned after reload','manager-only unfreeze and durable reversal audit','concurrent unfreeze creates one manager notice','other family member and paid receipt unchanged'],externalAttempts,realCharges:0,realSms:0}));
}finally{
  globalThis.fetch=realFetch;if(server.listening)await new Promise(resolve=>server.close(resolve));
  await store.close();await admin.query(`DROP DATABASE "${database}"`);await admin.end();
}
