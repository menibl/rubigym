// Two authenticated devices -> HTTP -> original worker -> isolated PostgreSQL.
// Never loads environment files or contacts payment/SMS services.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import pg from 'pg';
import {createDatabaseStore} from '../server/database.js';
import {createAuthenticatedSession} from '../server/auth.js';
import worker from '../server/index.js';
import {workoutProgramBaseline} from '../shared/workout-program-sync.js';
import {rebaseClubStateAfterConflict} from '../src/data/clubStateMerge.js';

const [portArg,optIn]=process.argv.slice(2), port=Number(portArg);
assert.equal(optIn,'--isolated-postgres');assert.ok(Number.isInteger(port) && port>1024);
const connection={host:'127.0.0.1',port,user:'gymflow_test',database:'postgres',ssl:false};
const database=`gymflow_program_sync_${Date.now()}`;assert.match(database,/^gymflow_program_sync_\d+$/);
const admin=new pg.Client(connection);await admin.connect();
const identity=(await admin.query('SELECT current_user AS role,current_database() AS db,version()')).rows[0];
assert.equal(identity.role,'gymflow_test');assert.equal(identity.db,'postgres');assert.match(identity.version,/PostgreSQL 17\./);
await admin.query(`CREATE DATABASE "${database}"`);
const store=await createDatabaseStore(`postgresql://gymflow_test@127.0.0.1:${port}/${database}`,'false');
let origin,requests=0,externalAttempts=0,result;
const originalFetch=globalThis.fetch;
const env={STATE_STORE:store,CLUB_ID:'isolated-program-sync'};
const server=createServer(async(req,res)=>{
  try{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,
      ...(!['GET','HEAD'].includes(req.method) ? {body:Buffer.concat(chunks)}:{})}),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Isolated fixture error');}
});
try{
  const user={id:'fixture-manager',name:'Fixture Coach',username:'fixture-coach',role:'MANAGER'};
  await store.putClubState(env.CLUB_ID,{users:[user],settings:{},workoutPlans:[],groupWorkoutPrograms:[],sessions:[],openGymSessions:[],payments:[],messages:[]},0);
  await store.upsertAccount({clubId:env.CLUB_ID,userId:user.id,username:user.username,passwordHash:'fixture-login-disabled',role:user.role,profile:user});
  const devices=await Promise.all([createAuthenticatedSession(store,env.CLUB_ID,user.id),createAuthenticatedSession(store,env.CLUB_ID,user.id)]);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${server.address().port}`;
  globalThis.fetch=async(input,init)=>{
    if(!String(input).startsWith(origin+'/')){externalAttempts++;throw new Error('External request blocked by isolated test');}
    requests++;return originalFetch(input,init);
  };
  const get=async device=>{
    const response=await fetch(origin+'/api/state',{headers:{Cookie:devices[device].cookie}});
    assert.equal(response.status,200);return response.json();
  };
  const put=(device,payload,revision,programBaseline)=>fetch(origin+'/api/state',{method:'PUT',headers:{Cookie:devices[device].cookie,'Content-Type':'application/json'},
    body:JSON.stringify({payload,expectedRevision:revision,programBaseline})});
  const save=async(device,payload,base)=>{
    const response=await put(device,payload,base.revision,await workoutProgramBaseline(base.payload));
    assert.equal(response.status,200,await response.clone().text());return get(device);
  };
  const a=await get(0),b=await get(1);
  const plan={id:'personal',title:'Fixture personal',traineeId:'fixture-trainee',coachId:user.id,exercises:[{id:'e',name:'Squat',sets:3}]};
  const group={id:'group',title:'Fixture group',groupName:'Fixture',coachId:user.id,exercises:[],stations:[{id:'s',name:'Station',exercises:[]}]};
  await save(0,{...a.payload,workoutPlans:[plan],groupWorkoutPrograms:[group]},a);
  const local={...b.payload,settings:{...b.payload.settings,fixtureNote:'unrelated edit'}};
  assert.equal((await put(1,local,b.revision,await workoutProgramBaseline(b.payload))).status,409);
  const remote=await get(1),merged=rebaseClubStateAfterConflict(b.payload,local,remote.payload);
  const mergedSaved=await save(1,merged,remote);
  assert.equal(mergedSaved.payload.workoutPlans.length,1);assert.equal(mergedSaved.payload.groupWorkoutPrograms.length,1);
  // Reproduce the old client's unsafe retry using the new global revision.
  assert.equal((await put(1,local,mergedSaved.revision)).status,428);
  assert.equal((await get(1)).payload.workoutPlans.length,1);
  const editBaseA=await get(0),editBaseB=await get(1);
  const editedA={...editBaseA.payload,workoutPlans:[{...editBaseA.payload.workoutPlans[0],title:'Remote title'}]};
  await save(0,editedA,editBaseA);
  const editedB={...editBaseB.payload,workoutPlans:[{...editBaseB.payload.workoutPlans[0],exercises:[{...plan.exercises[0],sets:4}]}]};
  const latest=await get(1),rebased=rebaseClubStateAfterConflict(editBaseB.payload,editedB,latest.payload);
  const editedSaved=await save(1,rebased,latest);
  assert.equal(editedSaved.payload.workoutPlans[0].title,'Remote title');assert.equal(editedSaved.payload.workoutPlans[0].exercises[0].sets,4);
  const conflictBase=await get(0);
  const remoteEdit={...conflictBase.payload,workoutPlans:[{...conflictBase.payload.workoutPlans[0],exercises:[{...plan.exercises[0],sets:5}]}]};
  await save(0,remoteEdit,conflictBase);
  const localEdit={...conflictBase.payload,workoutPlans:[{...conflictBase.payload.workoutPlans[0],exercises:[{...plan.exercises[0],sets:6}]}]};
  const conflictRemote=await get(1);
  assert.throws(()=>rebaseClubStateAfterConflict(conflictBase.payload,localEdit,conflictRemote.payload),/WORKOUT_PROGRAM_CONFLICT/);
  assert.equal((await get(1)).payload.workoutPlans[0].exercises[0].sets,5);
  const deletionBase=await get(1);
  await save(1,{...deletionBase.payload,groupWorkoutPrograms:[]},deletionBase);
  const final=await get(0);assert.equal(final.payload.groupWorkoutPrograms.length,0);assert.equal(final.payload.workoutPlans.length,1);
  const parallelBase=[await get(0),await get(1)];
  const parallelPayload=[{...parallelBase[0].payload,workoutPlans:[...parallelBase[0].payload.workoutPlans,{...plan,id:'parallel-personal'}]},
    {...parallelBase[1].payload,groupWorkoutPrograms:[{...group,id:'parallel-group'}]}];
  const baseline=await workoutProgramBaseline(parallelBase[0].payload);
  const raced=await Promise.all(parallelPayload.map((payload,device)=>put(device,payload,parallelBase[device].revision,baseline)));
  assert.deepEqual(raced.map(response=>response.status).sort(),[200,409]);
  const loser=raced.findIndex(response=>response.status===409),afterRace=await get(loser);
  await save(loser,rebaseClubStateAfterConflict(parallelBase[loser].payload,parallelPayload[loser],afterRace.payload),afterRace);
  const racedFinal=await get(0);
  assert.ok(racedFinal.payload.workoutPlans.some(item=>item.id==='parallel-personal'));
  assert.ok(racedFinal.payload.groupWorkoutPrograms.some(item=>item.id==='parallel-group'));
  assert.equal(externalAttempts,0);
  result={ok:true,requests,externalAttempts,checks:['concurrent personal/group creation preserved','legacy stale retry blocked',
    'independent fields merged','conflicting exercises rejected without writing','intentional deletion with exact baseline','simultaneous HTTP writes retain both devices programs after retry']};
}finally{
  globalThis.fetch=originalFetch;
  if(server.listening)await new Promise(resolve=>server.close(resolve));
  try{
    await store.close();
    const remaining=await admin.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1',[database]);
    assert.equal(remaining.rows[0].n,0,'Store connections must be closed before dropping the isolated database');
    assert.match(database,/^gymflow_program_sync_\d+$/);
    await admin.query(`DROP DATABASE "${database}"`);
  }finally{await admin.end();}
}
// Report success only once the connection/drain/drop checks have passed too.
console.log(JSON.stringify({...result,cleanup:'all store connections closed; database dropped without FORCE'},null,2));
