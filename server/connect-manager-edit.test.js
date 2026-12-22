import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareEdit,reviewEdit} from './manager-edit.js';
import {changeCalendarBooking} from '../shared/calendar-booking.js';

const channel='preview-manager-edit-dot';
const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
const slot={date,time:'19:00'};
function fixture(){
  const manager={role:'MANAGER',id:'boss',name:'Boss'};
  const who={account:{role:'MANAGER',user_id:'boss'},session:{user_id:'boss',club_id:'stage',tokenHash:'fixture'}};
  const member={id:'member',role:'TRAINEE',name:'Alex',membershipType:'OPEN_PUNCH_CARD',punchCardRemaining:4,
    membershipExpiry:'2099-01-01',membershipStatus:'ACTIVE',healthDeclarationSigned:true,healthDeclarationDate:new Date().toISOString()};
  const state={revision:1,payload:{users:[manager,member],sessions:[{id:'s',...slot,registeredUsers:[],waitlistUsers:[],durationMinutes:60}],
    openGymSessions:[{id:'gym',date,timeSlot:'19:00 - 20:00',registeredUsers:[],waitlistUsers:[],maxParticipants:5}],
    nutritionPlans:[{traineeId:'member',active:true,price:350,paymentStatus:'PAID'}]}};
  const durable={role:'MANAGER',user_id:'boss',client_id:'baly-'+channel,grant_id:'fixture'};
  const store={staffGrants:{MANAGER:{status:async()=>durable}},getClubState:async()=>state,
    putClubState:async(c,p,r)=>{assert.equal(r,state.revision++);state.payload=p;return {conflict:false};},
    changeCalendarBooking:async(c,id,input,r)=>{
      assert.equal(r,state.revision++);
      const changed=changeCalendarBooking(state.payload,id,input);
      state.payload=changed.payload;
      return changed;
    }};
  const ctx={STATE_STORE:store,CLUB_ID:'stage',BALY_MCP_ORIGIN:'https://stage.invalid',BALY_CONNECT_TRAINEE_ID:'boss',
    remotePrefix:'/agents/'+channel,durable};
  async function prepare(name,args){
    const draft=prepareEdit(state,ctx,channel,'prepare_'+name,args);
    assert.ok(draft);
    const review=new URL(draft.reviewUrl).searchParams.get('review');
    const request=(action,confirm)=>reviewEdit(ctx,channel,'dot',{action,userId:'boss',review,confirm},who);
    const {confirm}=await (await request('inspectEdit')).json();
    return ()=>request('applyEdit',confirm);
  }
  return {state,prepare,store,ctx};
}

test('manager booking and cancellation use existing Open Gym ledger entrypoint',async()=>{
  const {state,prepare}=fixture();
  for(const action of ['BOOK','CANCEL']){
    const apply=await prepare('booking',{...slot,action,member:'Alex',kind:'OPEN_GYM'});
    assert.equal((await apply()).status,200);
    assert.equal(state.payload.openGymSessions[0].registeredUsers.length,action==='BOOK'?1:0);
  }
  assert.equal(state.payload.openGymSessions[0].bookingOperations.length,2);
});
test('schedule, group program and nutrition preserve existing billing and prevent stale changes',async()=>{
  const {state,prepare,ctx,store}=fixture();
  const update={...slot,title:'Team',newTime:'20:00',capacity:10};
  const old=await prepare('schedule',update);
  const apply=await prepare('nutrition',{member:'Alex',meals:'demo',calories:2100,protein:100,carbs:200,fat:90});
  assert.equal((await apply()).status,200);
  assert.equal(state.payload.nutritionPlans[0].price,350);
  assert.equal(state.payload.nutritionPlans[0].paymentStatus,'PAID');
  assert.equal((await old()).status,403);
  assert.equal((await (await prepare('schedule',update))()).status,200);
  const workout={date,time:'20:00',title:'Group',exercises:['Demo']};
  assert.equal((await (await prepare('workout',workout))()).status,200);
  assert.equal(state.payload.sessions[0].assignedGroupWorkoutProgramId,state.payload.groupWorkoutPrograms[0].id);
  assert.equal(prepareEdit(state,ctx,channel,'prepare_workout',workout),null);
  for(const name of ['charge','delete','refund'])assert.equal(prepareEdit(state,ctx,channel,name,{}),null);
  const post=await prepare('announcement',{title:'test',content:'test'});
  store.staffGrants.MANAGER.status=async()=>null;
  assert.equal((await post()).status,403);
});
