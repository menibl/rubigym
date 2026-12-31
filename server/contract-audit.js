import {clubDate} from '../shared/membership-calendar.js';
import {recurringId,recurringSyncIdentity,prepareRecurringIdSync} from './recurring-id-sync.js';

// One request per provider series, including a shared family mandate.
export function auditTasks(payload, today=clubDate()) {
  const tasks=new Map();
  const add=(id,userId)=>{
    const series=recurringId(id);
    if(!series||!userId)return;
    if(!tasks.has(series))tasks.set(series,new Set());
    tasks.get(series).add(userId);
  };
  for(const user of payload.users||[]){
    if(user.role!=='TRAINEE'||user.registrationIncomplete||payload.deletedUserIds?.includes(user.id))continue;
    for(const c of Object.values(user.recurringMemberships||{})){
      if(c&&!c.cancelledAt && !(c.endsAt<=today) && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status))add(c.seriesId,user.id);
    }
  }
  for(const c of payload.recurringCheckouts||[]){
    if(c.cancelledAt||c.endsAt<=today||!c.recurringSaleId)continue;
    if(!tasks.has(recurringId(c.recurringSaleId))&&payload.users?.some(u=>u.id===c.userId&&u.role==='TRAINEE'&&!u.registrationIncomplete&&!payload.deletedUserIds?.includes(u.id)))add(c.recurringSaleId,c.userId);
  }
  return [...tasks].map(([seriesId,ids])=>({seriesId,ids:[...ids]}));
}

export async function inspectMandate(payload,task,appUrl,read,now=new Date()){
  const {seriesId,ids}=task;
  let details;
  try {details=await read('/RecurringSaleDetails',{RecurringSaleId:seriesId});}
  catch {return 'UNAVAILABLE';}
  const input={payload,userId:ids[0],seriesId,details,appUrl,now};
  try {
    const {count}=recurringSyncIdentity(input);
    if(!count)return 'NO_CHARGES';
  } catch {return 'REVIEW';}
  try {
    const history=await read('/RecurringSaleHistory',{RecurringSaleId:seriesId});
    const verified=prepareRecurringIdSync({...input,history});
    const mismatch=ids.some(id=>!Object.values(payload.users.find(u=>u.id===id)?.recurringMemberships||{})
      .some(c=>c&&recurringId(c.seriesId)===seriesId&&c.status==='ACTIVE'&&!c.cancelledAt&&c.lastPaidCharge===verified.payments.length));
    return mismatch?'DIFFERENCE':'MATCH';
  } catch {return 'HISTORY_REVIEW';}
}
