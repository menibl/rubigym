import {randomUUID} from 'node:crypto';
import {createPurchasePlanner} from './connect-purchase.js';
import {personalStart} from '../shared/personal-booking.js';
import {isCancelledOccurrence} from '../shared/scheduled-occurrence.js';

const schema=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const str={type:'string'};
const actions=['CHANGE_PLAN','FREEZE','ADD_MEMBER','CANCEL_PLAN'];
export const bookingScope='baly.book';
export const actionTools=[
  ['list_training_slots','Find group and Open Gym slots on an Israel date before acting. Never guess a slot.',schema({date:str})],
  ['book_training','Only on explicit user request for one unambiguous slot. May waitlist or consume a pass.',schema({slot:str})],
  ['cancel_training','Cancel only on explicit request. Late cancellation can add a penalty point.',schema({slot:str})],
  ['prepare_membership_review','Draft only. Return the private review URL to the user. Do not open it or collect personal data.',schema({
    change:{type:'string',enum:actions},plan:str,month:str
  },['change'])]
].map(([name,description,inputSchema])=>{
  const securitySchemes=[{type:'oauth2',scopes:['baly.read',bookingScope]}];
  return {name,title:name.replaceAll('_',' '),description,inputSchema,securitySchemes,_meta:{securitySchemes},
    annotations:{readOnlyHint:name==='list_training_slots',destructiveHint:name==='cancel_training',openWorldHint:false}};
});

// One short-lived capability per displayed occurrence, bound to the granting session.
export function actionPilot({store,club,id,origin,live,now=Date.now,one=false}) {
  const planner=one?createPurchasePlanner(id):null;
  const slots=new Map(), drafts=new Map();
  const unavailable={status:'REFRESH_REQUIRED'};
  const put=(map,value)=>{
    if(map.size>=500) map.delete(map.keys().next().value);
    const key=randomUUID();
    map.set(key,{...value,until:now()+300000});
    return key;
  };
  const get=(map,key,session)=>{
    const value=map.get(key);
    return value?.session===session && value?.until>now()?value:null;
  };
  const review=(key,session)=>get(drafts,key,session)?.summary;
  async function run(name,args,session,durable) {
    if(!args || typeof args!=='object'||Array.isArray(args)||!live()) return null;
    if(planner && ['read_purchase_options','prepare_purchase'].includes(name)){
      const data=(await store.getClubState(club))?.payload;
      if(!live()) return null;
      if(name==='read_purchase_options')return Object.keys(args).length?null:planner.options(data);
      const summary=planner.prepare(data,args);
      if(!summary)return null;
      const key=put(drafts,{session,summary});
      return {status:'DRAFT_ONLY',expiresInSeconds:300,url:origin+'/?workspace=my_membership&agentReview='+key};
    }
    const spec=actionTools.find(tool=>tool.name===name)?.inputSchema;
    if(!spec || Object.keys(args).some(k=>!Object.hasOwn(spec.properties,k)||typeof args[k]!=='string') ||
      spec.required.some(k=>!args[k])) return null;
    const state=await store.getClubState(club);
    const data=state?.payload;
    const user=data?.users?.find(u=>u.id===id);
    if(user?.role!=='TRAINEE'||user.registrationIncomplete||data.deletedUserIds?.includes(id)||!live()) return null;
    if(name==='prepare_membership_review'){
      const {change,month,plan}=args;
      if(!actions.includes(change) || (change==='FREEZE'?!/^\d{4}-(0[1-9]|1[0-2])$/.test(month):month!==undefined)
        || (change==='CHANGE_PLAN'?!/^[\w-]{1,80}$/.test(plan||''):plan!==undefined)) return null;
      const key=put(drafts,{session,summary:{change,month,plan}});
      return {status:'DRAFT_ONLY',url:origin+'/?workspace=my_membership&agentReview='+key};
    }
    if(name==='list_training_slots'){
      if(!/^\d{4}-\d\d-\d\d$/.test(args.date)) return null;
      const items=[];
      for(const kind of ['SESSION','OPEN_GYM']){
        for(const row of (kind==='SESSION'?data.sessions:data.openGymSessions)||[]){
          if(row.date!==args.date||row.isPersonalTraining||row.personalBooking||isCancelledOccurrence(row)) continue;
          const time=kind==='SESSION'?row.time:row.timeSlot?.split('-')[0].trim();
          if(!(personalStart({date:row.date,time})>now())) continue;
          const status=row.registeredUsers?.includes(id)?'REGISTERED':row.waitlistUsers?.includes(id)?'WAITLISTED':'NONE';
          const slot=put(slots,{session,status,revision:state.revision,input:{kind,date:row.date,sessionId:row.id,
            expectedOperationId:row.bookingOperations?.filter(op=>op.actorId===id).at(-1)?.id}});
          items.push({slot,time,kind,status});
        }
      }
      return {date:args.date,items};
    }
    const item=get(slots,args.slot,session);
    if(!item) return unavailable;
    const cancel=name==='cancel_training';
    if(cancel!==(item.status!=='NONE')) return unavailable;
    if(item.result) return item.result;
    if(item.revision!==state.revision||!live()) return unavailable;
    item.result=(async()=>{
      const input={...item.input,operationId:'agent-'+args.slot,
        action:cancel?'CANCEL':'BOOK',confirmCancellation:cancel};
      const result=durable
        ? await store.changeRemoteBooking(club,id,input,item.revision,{durable,live,agent:'private-dot',link:session})
        : await store.changeCalendarBooking(club,id,input,item.revision);
      return {status:result.rejected?'REJECTED':result.receipt?.status||'CHECK_BOOKINGS'};
    })().catch(()=>({status:'CHECK_BOOKINGS'}));
    return item.result;
  }
  return {run,review,checkReview:planner?.checkReview};
}
