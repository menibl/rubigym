import test from 'node:test';
import assert from 'node:assert/strict';
import {actionPilot} from './connect-actions.js';
import {changeCalendarBooking} from '../shared/calendar-booking.js';

for(const kind of ['GROUP','OPEN_GYM']) test('Dot booking and cancellation '+kind,async()=>{
  const date='2026-12-14',id='fixture';
  let clock=Date.parse('2026-12-07T06:00:00Z'),writes=0;
  const row={id:'s',title:'fixture',date,time:'18:00',timeSlot:'18:00-19:00',durationMinutes:60,maxParticipants:2,
    registeredUsers:['other'],waitlistUsers:[],genderRestriction:'ALL'};
  const state={revision:1,payload:{users:[{id,role:'TRAINEE',membershipType:'GROUP_MONTHLY',membershipStatus:'ACTIVE',
    membershipExpiry:'2027-02-01',healthDeclarationSigned:true,healthDeclarationDate:'2026-12-01',age:30,gender:'FEMALE'}],
    settings:{},blackPoints:[],messages:[],attendanceLogs:[],sessions:kind==='GROUP'?[row]:[],openGymSessions:kind==='OPEN_GYM'?[row]:[]}};
  const store={getClubState:async()=>state,async changeCalendarBooking(club,who,input,rev){
    assert.equal(who,id);
    assert.equal(rev,state.revision);
    const result=changeCalendarBooking(state.payload,who,input,clock);
    state.payload=result.payload;
    state.revision++;
    writes++;
    return result;
  }};
  const pilot=actionPilot({store,club:'fixture',id,origin:'https://club.test',live:()=>true,now:()=>clock});
  const run=(name,args)=>pilot.run(name,args,'one');
  const pick=async()=>({slot:(await run('list_training_slots',{date})).items[0].slot});
  const target=await pick();
  assert.equal(await run('book_training',{...target,userId:'other'}),null);
  assert.equal((await pilot.run('book_training',target,'two')).status,'REFRESH_REQUIRED');
  const both=await Promise.all([run('book_training',target),run('book_training',target)]);
  assert.equal(both[0].status,'REGISTERED');
  assert.equal(writes,1);
  const stale=await pick();
  state.revision++;
  assert.equal((await run('cancel_training',stale)).status,'REFRESH_REQUIRED');
  assert.equal((await run('cancel_training',await pick())).status,'CANCELLED');
  assert.equal(writes,2);
  assert.deepEqual([...state.payload.sessions,...state.payload.openGymSessions][0].registeredUsers,['other']);
  for(const summary of [{change:'FREEZE',month:'2027-01'},{change:'CHANGE_PLAN',plan:'OPEN_GYM'},{change:'ADD_MEMBER'},{change:'CANCEL_PLAN'}]){
    const draft=await run('prepare_membership_review',summary);
    const key=new URL(draft.url).searchParams.get('agentReview');
    assert.equal(pilot.review(key,'two'),undefined);
    assert.equal(pilot.review(key,'one').change,summary.change);
    clock+=300001;
    assert.equal(pilot.review(key,'one'),undefined);
  }
  assert.equal(writes,2);
});
