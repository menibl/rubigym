import {freezeMember,requestMembershipCancellation,cancelMemberFreeze} from '../shared/membership-freeze.js';
import {appendUserChangeMessages} from './user-change-messages.js';

export async function saveMembershipFreeze(store,clubId,actorId,role,memberId,requestId,now=new Date(),month) {
  if(typeof requestId!=='string' || !/^[a-zA-Z0-9-]{8,100}$/.test(requestId)) throw Object.assign(new Error('מזהה בקשת ההקפאה אינו תקין.'),{status:400});
  for(let attempt=0;attempt<5;attempt++) {
    const state=await store.getClubState(clubId);
    if(!state) throw Object.assign(new Error('נתוני המועדון אינם זמינים.'),{status:503});
    const result=freezeMember(state.payload,actorId,role,memberId,requestId,now,month);
    if(result.unchanged)return {freeze:result.freeze};
    const payload=appendUserChangeMessages(state.payload,result.payload,now);
    const saved=await store.putClubState(clubId,payload,state.revision);
    if(!saved.conflict)return {freeze:result.freeze};
  }
  throw Object.assign(new Error('נתוני המנוי השתנו. יש לרענן ולנסות שוב.'),{status:409});
}

export async function saveMembershipCancellation(store,clubId,actorId,role,memberId,requestId,now=new Date()) {
  if(typeof requestId!=='string' || !/^[a-zA-Z0-9-]{8,100}$/.test(requestId))throw Object.assign(new Error('מזהה בקשת הביטול אינו תקין.'),{status:400});
  for(let attempt=0;attempt<5;attempt++) {
    const state=await store.getClubState(clubId);
    if(!state)throw Object.assign(new Error('נתוני המועדון אינם זמינים.'),{status:503});
    const result=requestMembershipCancellation(state.payload,actorId,role,memberId,requestId,now);
    if(result.unchanged)return {effectiveDate:result.effectiveDate};
    const payload=appendUserChangeMessages(state.payload,result.payload,now);
    const saved=await store.putClubState(clubId,payload,state.revision);
    if(!saved.conflict)return {effectiveDate:result.effectiveDate};
  }
  throw Object.assign(new Error('נתוני המנוי השתנו. יש לרענן ולנסות שוב.'),{status:409});
}

export async function saveFreezeCancellation(store,clubId,actorId,role,memberId,freezeId,requestId,reason,now=new Date()) {
  if(role!=='MANAGER')throw Object.assign(new Error('ביטול הקפאה זמין למנהל בלבד.'),{status:403});
  for(let attempt=0;attempt<5;attempt++) {
    const state=await store.getClubState(clubId);
    if(!state)throw Object.assign(new Error('נתוני המועדון אינם זמינים.'),{status:503});
    const result=cancelMemberFreeze(state.payload,actorId,role,memberId,freezeId,requestId,reason,now);
    if(result.unchanged)return {reversal:result.reversal};
    const payload=appendUserChangeMessages(state.payload,result.payload,now);
    const saved=await store.putClubState(clubId,payload,state.revision);
    if(!saved.conflict)return {reversal:result.reversal};
  }
  throw Object.assign(new Error('נתוני המנוי השתנו. יש לרענן ולנסות שוב.'),{status:409});
}

// Only the details endpoint is accepted. No create/update/cancel/charge call.
export async function previewFreezeBilling(user,freezeId,readDetails) {
  const freeze=user?.membershipFreezes?.find(f=>f.id===freezeId);
  if(!freeze)throw Object.assign(new Error('לא נמצאה הקפאה.'),{status:404});
  if(freeze.cancelledAt)throw Object.assign(new Error('ההקפאה בוטלה. אין להחיל את חישוב הקיזוז המקורי שלה; נדרשת בדיקת מנהל.'),{status:409});
  const plans=[];
  for(const plan of freeze.plans) {
    let verified=false;
    const current=user.recurringMemberships?.[plan.membershipType];
    const unchanged=current?.seriesId===plan.seriesId && current?.orderId===plan.orderId && current.amount===plan.monthlyAmount && !current.cancelledAt;
    try {
      if(!unchanged)throw new Error('Instruction changed since freeze');
      const result=await readDetails('/RecurringSaleDetails',{RecurringSaleId:plan.seriesId});
      const details=result?.data || result?.Data || result;
      // Details verify only the instruction, never that a debit actually paid.
      verified=(result?.error_code===0 || result?.Status===0) && (result.error_code===undefined || result.error_code===0)
        && (result.Status===undefined || result.Status===0) && !Array.isArray(details) && details?.IsActive===true;
    }catch { /* Uncertain provider evidence never releases money or retries a write. */ }
    plans.push({...plan,providerInstructionVerified:verified,proposedReduction:plan.monthlyAmount,
      proposedCombinedAmount:Math.round((plan.combinedAmount-plan.monthlyAmount)*100)/100});
  }
  return {freezeId,readOnly:true,applied:false,plans,message:'זו בדיקת הוראה בלבד, לא אישור תשלום. לא שונו סכום או מועד חיוב. קיזוז חד־פעמי ושמירת מספר התשלומים מחייבים אישור תפעולי מרווחית ובדיקת חיובים בפועל.'};
}
