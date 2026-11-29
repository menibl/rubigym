import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mergeWorkoutProgramCollection,workoutProgramBaseline,assertWorkoutProgramWrite} from '../shared/workout-program-sync.js';
import {rebaseClubStateAfterConflict} from '../src/data/clubStateMerge.js';
import worker from './index.js';

const plan=(patch={})=>({id:'p',title:'Original',traineeId:'t',exercises:[{id:'e',name:'Squat',sets:3}],...patch});
const state=(patch={})=>({users:[],payments:[],messages:[],sessions:[],openGymSessions:[],workoutPlans:[],groupWorkoutPrograms:[],...patch});

test('remote personal and group programs survive an unrelated stale browser save and subsequent retry',()=>{
  const base=state(), local=state({messages:[{id:'local'}]}), remote=state({workoutPlans:[plan()],groupWorkoutPrograms:[plan({id:'g'})]});
  const merged=rebaseClubStateAfterConflict(base,local,remote);
  assert.deepEqual(merged.workoutPlans,remote.workoutPlans);assert.deepEqual(merged.groupWorkoutPrograms,remote.groupWorkoutPrograms);
  const nextLocal={...merged,messages:[...merged.messages,{id:'later'}]};
  const retry=rebaseClubStateAfterConflict(merged,nextLocal,{...merged,workoutPlans:[...merged.workoutPlans,plan({id:'another'})]});
  assert.deepEqual(retry.workoutPlans.map(p=>p.id),['p','another']);
});

test('independent additions and fields of the same program merge without losing either device changes',()=>{
  const original=plan(), local=[plan({title:'Local'}),plan({id:'local'})], remote=[plan({traineeId:'new-target'}),plan({id:'remote'})];
  const merged=mergeWorkoutProgramCollection([original],local,remote);
  assert.equal(merged[0].title,'Local');assert.equal(merged[0].traineeId,'new-target');
  assert.deepEqual(merged.map(p=>p.id),['p','local','remote']);
  assert.deepEqual(original,plan(),'inputs remain immutable');
});

test('conflicting exercise edits, same-field edits and colliding new ids fail closed',()=>{
  for(const [base,local,remote] of [
    [[plan()],[plan({title:'A'})],[plan({title:'B'})]],
    [[plan()],[plan({exercises:[{id:'e',sets:4}]})],[plan({exercises:[{id:'e',sets:5}]})]],
    [[],[plan({title:'A'})],[plan({title:'B'})]]
  ])assert.throws(()=>mergeWorkoutProgramCollection(base,local,remote),/WORKOUT_PROGRAM_CONFLICT/);
  assert.throws(()=>mergeWorkoutProgramCollection([],[plan(),plan()],[]),/WORKOUT_PROGRAM_CONFLICT/);
  assert.throws(()=>mergeWorkoutProgramCollection([],[],[{}]),/WORKOUT_PROGRAM_CONFLICT/);
});

test('intentional deletion is accepted only against an unchanged counterpart, never against a concurrent edit',()=>{
  assert.deepEqual(mergeWorkoutProgramCollection([plan()],[],[plan()]),[]);
  assert.deepEqual(mergeWorkoutProgramCollection([plan()],[plan()],[]),[]);
  assert.deepEqual(mergeWorkoutProgramCollection([plan()],[],[]),[]);
  assert.throws(()=>mergeWorkoutProgramCollection([plan()],[],[plan({title:'Remote edit'})]),/WORKOUT_PROGRAM_CONFLICT/);
  assert.throws(()=>mergeWorkoutProgramCollection([plan()],[plan({title:'Local edit'})],[]),/WORKOUT_PROGRAM_CONFLICT/);
  assert.throws(()=>mergeWorkoutProgramCollection([plan()],[],[plan({exercises:[{...plan().exercises[0],workingValues:{weightKg:'40',revision:1}}]})]),/WORKOUT_PROGRAM_CONFLICT/);
});

test('coach exercise edits retain the latest trainee-owned working values and never copy them to a new plan',()=>{
  const base=state({workoutPlans:[plan()]}), local=state({workoutPlans:[plan({exercises:[{id:'e',name:'Squat',sets:4}]}),plan({id:'copy',exercises:[{id:'e',workingValues:{weightKg:'99'}}]})]});
  const remote=state({workoutPlans:[plan({exercises:[{id:'e',name:'Squat',sets:3,workingValues:{weightKg:'40',restSeconds:'60',revision:2}}]})]});
  const merged=rebaseClubStateAfterConflict(base,local,remote);
  assert.equal(merged.workoutPlans[0].exercises[0].sets,4);
  assert.equal(merged.workoutPlans[0].exercises[0].workingValues.revision,2);
  assert.equal(merged.workoutPlans[1].exercises[0].workingValues,undefined);
});

test('baseline hashes are stable across object key order and do not duplicate program contents',async()=>{
  const a=await workoutProgramBaseline(state({workoutPlans:[plan()]}));
  const b=await workoutProgramBaseline(state({workoutPlans:[{exercises:[{sets:3,name:'Squat',id:'e'}],traineeId:'t',title:'Original',id:'p'}]}));
  assert.deepEqual(a,b);assert.match(a.workoutPlans.p,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(a).includes('Squat'),false);
});

test('server precondition rejects stale removals/edits without a matching baseline and permits additive legacy saves',async()=>{
  const current=state({workoutPlans:[plan()]});
  await assert.rejects(assertWorkoutProgramWrite(current,state(),undefined),{status:428});
  await assert.rejects(assertWorkoutProgramWrite(current,state({workoutPlans:[plan({title:'Old tab'})]}),undefined),{status:428});
  await assertWorkoutProgramWrite(current,state({workoutPlans:[plan(),plan({id:'added'})]}),undefined);
  const baseline=await workoutProgramBaseline(current);
  await assertWorkoutProgramWrite(current,state(),baseline);
  await assert.rejects(assertWorkoutProgramWrite(state({workoutPlans:[plan({title:'New remote edit'})]}),state(),baseline),{status:428});
});

function fixture(role='MANAGER'){
  let stored={revision:1,payload:state({users:[{id:'staff',role,name:'Coach Example'}],settings:{},workoutPlans:[plan()],groupWorkoutPrograms:[plan({id:'g'})]})},writes=0;
  const env={CLUB_ID:'test',STATE_STORE:{
    getSession:async()=>({club_id:'test',user_id:'staff'}),getAccount:async()=>({user_id:'staff',role}),updateAccountIdentity:async()=>{},
    getClubState:async()=>structuredClone(stored),
    putClubState:async(_club,payload,revision)=>{
      if(revision!==stored.revision)return {conflict:true};
      stored={payload:structuredClone(payload),revision:revision+1};writes++;return {conflict:false,revision:stored.revision};
    }
  }};
  const put=(payload,revision,programBaseline)=>worker.fetch(new Request('https://club.test/api/state',{
    method:'PUT',headers:{Cookie:'baly_session=fixture','Content-Type':'application/json'},body:JSON.stringify({payload,expectedRevision:revision,programBaseline})
  }),env);
  return {put,get:()=>structuredClone(stored),writes:()=>writes};
}

for(const role of ['MANAGER','COACH'])test(`${role}: stale API cannot delete programs even after retrying with the latest global revision`,async()=>{
  const f=fixture(role), current=f.get(), stale={...current.payload,workoutPlans:[],groupWorkoutPrograms:[]};
  assert.equal((await f.put(stale,0)).status,409);
  const blocked=await f.put(stale,1);assert.equal(blocked.status,428,await blocked.clone().text());
  assert.equal(f.writes(),0);assert.equal(f.get().payload.workoutPlans.length,1);assert.equal(f.get().payload.groupWorkoutPrograms.length,1);
  const baseline=await workoutProgramBaseline(current.payload);
  const accepted=await f.put(stale,1,baseline);assert.equal(accepted.status,200,await accepted.clone().text());
  assert.equal(f.get().payload.workoutPlans.length,0);assert.equal(f.writes(),1);
});

test('missing program fields preserve existing collections and malformed collections cannot erase them',async()=>{
  const f=fixture(), payload=f.get().payload;delete payload.workoutPlans;delete payload.groupWorkoutPrograms;
  const response=await f.put(payload,1);assert.equal(response.status,200,await response.clone().text());
  assert.equal(f.get().payload.workoutPlans.length,1);assert.equal(f.get().payload.groupWorkoutPrograms.length,1);
  assert.equal((await f.put({...f.get().payload,workoutPlans:null},2)).status,422);
  assert.equal(f.get().payload.workoutPlans.length,1);
});

test('application adopts merged programs, sends their baseline, and pauses autosave without dropping the local draft',()=>{
  const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
  assert.match(app,/setWorkoutPlans\(rebased.workoutPlans/);assert.match(app,/setGroupWorkoutPrograms\(rebased.groupWorkoutPrograms/);
  assert.match(app,/saveClubState\(payload, revisionRef.current, lastSyncedClubStateRef.current\)/);
  assert.match(app,/programSaveBlockedRef.current = true/);assert.match(app,/saveError.status === 428/);
  assert.match(app,/getDraft=\{\(\)=>programConflictDraftRef.current \|\| localClubStateRef.current\}/);
  assert.doesNotMatch(app,/onUpdateWorkoutPlans=\{setWorkoutPlans\}|onUpdateGroupWorkoutPrograms=\{setGroupWorkoutPrograms\}/);
  assert.match(app,/mergeWorkoutPrograms\(\{\[key\]:base\},\{\[key\]:next\},liveProgramsRef.current\)/);
});
