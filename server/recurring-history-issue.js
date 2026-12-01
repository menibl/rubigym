import {createHash} from 'node:crypto';
import {providerTimestamp} from './provider-date.js';
import {recurringSyncIdentity} from './recurring-id-sync.js';

// History proves a failed ATTEMPT, not a charge counter or settled debt. Keep
// that evidence separate from verified PAYMENT_FAILED and paid receipt records.
export function recurringHistoryIssue(input) {
  const identity=recurringSyncIdentity(input);
  const result=input.history;
  if(!result || (result.error_code!==undefined && Number(result.error_code)!==0) || (result.Status!==undefined && Number(result.Status)!==0))return null;
  const history=result.data || result.Data || result;
  const records=history?.RecurringSaleHistoryList;
  if(!Array.isArray(records) || records.length>100)return null;
  const now=input.now || new Date();
  const failed=records.map(record=>({record,time:providerTimestamp(record.Timestamp)})).filter(({record,time})=>{
    const code=record.RivhitCode;
    return time && time>=identity.creation && time<=now && Number(record.Amount)===identity.amount
      && (typeof code==='number' || typeof code==='string' && /^\d+$/.test(code)) && Number.isInteger(Number(code)) && Number(code)>0 && Number(code)<100000;
  }).sort((a,b)=>b.time-a.time)[0];
  if(!failed)return null;
  const attemptedAt=failed.time.toISOString(),code=String(Number(failed.record.RivhitCode));
  const key=createHash('sha256').update(JSON.stringify([input.seriesId,attemptedAt,code,identity.amount])).digest('hex').slice(0,24);
  return {id:key,status:'REJECTED_ATTEMPT',code,attemptedAt,seriesAmount:identity.amount};
}

export async function recordRecurringHistoryIssue(store,clubId,input) {
  const issue=recurringHistoryIssue(input);
  if(!issue)return false;
  for(let attempt=0;attempt<5;attempt++) {
    const state=await store.getClubState(clubId);
    // Re-bind against current ownership/terms; never trust a stale snapshot.
    recurringSyncIdentity({...input,payload:state.payload});
    const affected=state.payload.users.filter(user=>Object.values(user.recurringMemberships || {}).some(c=>c.seriesId===input.seriesId && !c.cancelledAt));
    if(!affected.length)return false;
    if(affected.every(user=>Object.values(user.recurringMemberships || {}).filter(c=>c.seriesId===input.seriesId && !c.cancelledAt)
      .every(c=>c.billingIssue?.id===issue.id || c.billingIssue?.attemptedAt>issue.attemptedAt)))return false;
    const users=state.payload.users.map(user=>!user.recurringMemberships ? user:({...user,recurringMemberships:Object.fromEntries(Object.entries(user.recurringMemberships).map(([type,c])=>[type,
      c.seriesId===input.seriesId && !c.cancelledAt && (!c.billingIssue || c.billingIssue.attemptedAt<=issue.attemptedAt) ? {...c,billingIssue:issue}:c]))}));
    const manager=users.find(u=>u.role==='MANAGER');
    const recipients=[...new Set([manager?.id,...affected.map(u=>u.id),...affected.map(u=>u.familyPayerId)].filter(Boolean))];
    const messages=manager ? recipients.map(receiverId=>({id:`recurring-history-issue-${issue.id}-${receiverId}`,senderId:manager.id,senderName:manager.name,senderRole:'MANAGER',receiverId,
      content:`ניסיון חיוב בהוראת קבע לא אושר ברווחית\nמתאמנים משויכים: ${affected.map(u=>u.name).join(', ')}\nמועד הניסיון: ${issue.attemptedAt}; קוד ספק: ${issue.code}; סכום ההוראה כולה: ₪${issue.seriesAmount}.\nיש לבדוק ולעדכן את אמצעי התשלום מול רווחית. אין ליצור הוראת קבע נוספת. אין כאן אישור ששולם חוב או הוכחה שהכרטיס חסום דווקא; נדרש אימות העסקה. לא בוצע חיוב נוסף ולא שונו הרשאות לפי היסטוריה בלבד.`,
      timestamp:(input.now || new Date()).toISOString(),read:false,systemGenerated:true})).filter(m=>!state.payload.messages?.some(old=>old.id===m.id)):[];
    const saved=await store.putClubState(clubId,{...state.payload,users,messages:[...(state.payload.messages || []),...messages]},state.revision);
    if(!saved.conflict)return true;
  }
  throw new Error('HISTORY_ISSUE_STATE_CONFLICT');
}

// Only called after the original full-history receipt verification succeeded.
// An active instruction, new card or timeout is never enough to clear an issue.
export async function clearVerifiedHistoryIssue(store,clubId,seriesId,verifiedThrough) {
  if(!Number.isFinite(Date.parse(verifiedThrough)))return;
  for(let attempt=0;attempt<5;attempt++) {
    const state=await store.getClubState(clubId);let changed=false;
    const users=state.payload.users.map(user=>!user.recurringMemberships ? user:{...user,recurringMemberships:Object.fromEntries(Object.entries(user.recurringMemberships).map(([type,c])=>{
      if(c.seriesId!==seriesId || !c.billingIssue || c.billingIssue.attemptedAt>verifiedThrough)return [type,c];
      changed=true;const {billingIssue:_issue,...rest}=c;return [type,rest];
    }))});
    if(!changed)return;
    if(!(await store.putClubState(clubId,{...state.payload,users},state.revision)).conflict)return;
  }
  throw new Error('HISTORY_ISSUE_STATE_CONFLICT');
}
