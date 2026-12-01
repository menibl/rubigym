import {clubDate, isCalendarMembership} from './membership-calendar.js';
import {membershipFrozenOn} from './freeze-access.js';

export const freezeFields = ['membershipFreezes','membershipFreezeDecisionAt','isMembershipFrozen','membershipFreezeStartedAt','membershipFreezeUsedAt','membershipFrozenUntil'];
export function monthAfter(date,months=1) {
  const [y,m,d]=date.split('-').map(Number);
  const end=new Date(Date.UTC(y,m+months,0)).getUTCDate();
  return new Date(Date.UTC(y,m-1+months,Math.min(d,end))).toISOString().slice(0,10);
}
export function freezeEligibility(user, now=new Date(),month=clubDate(now).slice(0,7)) {
  const today=clubDate(now);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month<today.slice(0,7) || month>monthAfter(today,12).slice(0,7))return 'יש לבחור את החודש הנוכחי או חודש עתידי עד שנה קדימה.';
  const start=`${month}-01`;
  if (!user || user.role!=='TRAINEE' || user.registrationIncomplete) return 'לא נמצא מנוי מתאמן שהושלם.';
  if(membershipFrozenOn(user,today) || user.membershipFreezes?.some(f=>f.endsAtExclusive>today)) return 'המנוי כבר מוקפא או שיש הקפאה מתוזמנת.';
  if(user.membershipFreezeUsedAt && start<monthAfter(user.membershipFreezeUsedAt,12)) return 'הקפאת השנה כבר נוצלה. ניתן להקפיא פעם אחת בכל 12 חודשים.';
  const liveContract=Object.entries(user.recurringMemberships || {}).some(([type,c])=>isCalendarMembership(type) && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>today);
  const liveTerm=user.membershipStatus==='ACTIVE' && user.membershipExpiry && (user.membershipExpiryExclusive ? user.membershipExpiry>today:user.membershipExpiry>=today);
  if(!liveContract && (!isCalendarMembership(user.membershipType) || !liveTerm)) return 'הקפאה זמינה למנוי מועדון פעיל בלבד, לא לכרטיסיית אימונים או לתוכנית בלבד.';
  if(user.cancellationEffectiveDate) return 'קיימת בקשת ביטול; יש להסדיר אותה עם המנהל לפני הקפאה.';
  const coversStart=Object.entries(user.recurringMemberships || {}).some(([type,c])=>isCalendarMembership(type) && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>start)
    || (liveTerm && user.membershipExpiry>start);
  if(!coversStart)return 'החודש שנבחר נמצא אחרי תום תקופת המנוי. יש לחדש מנוי תחילה.';
  return null;
}

// Frozen access and financial settlement are independent. Never invent a paid
// receipt, credit, extended provider term or a successful provider update here.
export function freezeMember(payload, actorId, role, memberId, requestId, now=new Date(),month=clubDate(now).slice(0,7)) {
  const actor=payload.users?.find(u=>u.id===actorId), user=payload.users?.find(u=>u.id===memberId);
  const allowed=role==='MANAGER' || memberId===actorId || (actor?.isFamilyPayer && actor.familyId && actor.familyId===user?.familyId && user.familyPayerId===actor.id);
  if(!allowed) throw Object.assign(new Error('אין הרשאה להקפיא מנוי זה.'),{status:403});
  const previous=user?.membershipFreezes?.find(f=>f.requestId===requestId);
  if(previous) {
    if(previous.startedAt.slice(0,7)!==month)throw Object.assign(new Error('בקשת ההקפאה כבר נשמרה לחודש אחר. יש לרענן.'),{status:409});
    return {payload,freeze:previous,unchanged:true};
  }
  const error=freezeEligibility(user,now,month);
  if(error) throw Object.assign(new Error(error),{status:409});
  const startedAt=`${month}-01`, endsAtExclusive=monthAfter(startedAt);
  const lastDate=new Date(`${endsAtExclusive}T00:00:00Z`);lastDate.setUTCDate(lastDate.getUTCDate()-1);
  const plans=Object.entries(user.recurringMemberships || {}).filter(([type,c])=>isCalendarMembership(type) && Number.isFinite(c.amount) && c.amount>0 && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>startedAt)
    .map(([membershipType,c])=>({membershipType,seriesId:c.seriesId,orderId:c.orderId,monthlyAmount:c.amount,combinedAmount:c.groupAmount || c.amount,shared:Number(c.groupSize)>1,
      paidUntil:c.paidUntil,creditStatus:'AWAITING_VERIFICATION'}));
  const freeze={id:`freeze-${memberId}-${startedAt}`,requestId,startedAt,endsAtExclusive,createdAt:now.toISOString(),actorId,
    billingStatus:'REVIEW_REQUIRED',coverageExtensionMonths:1,fullMonthCreditEligible:true,plans,
    billingReason:'הקפאה קלנדרית לחודש הנבחר, בזכאות להתאמה לחודש מלא גם אם החודש כבר התחיל. קיזוז, דחיית חיוב והארכת התקופה טרם בוצעו; נדרש טיפול מנהל מול רווחית. אין לבטל הוראה משפחתית משותפת.'};
  const updated={...user,membershipFreezes:[...(user.membershipFreezes || []),freeze],membershipFreezeRequestedAt:undefined,membershipFreezeDecisionAt:now.toISOString(),
    isMembershipFrozen:startedAt<=clubDate(now),membershipFreezeStartedAt:startedAt,membershipFreezeUsedAt:startedAt,membershipFrozenUntil:lastDate.toISOString().slice(0,10)};
  return {payload:{...payload,users:payload.users.map(u=>u.id===memberId ? updated:u)},freeze,unchanged:false};
}

// Protect the journal and its access flags against old manager/trainee tabs.
export function preserveFreezeFields(previous, incoming) {
  const result={...incoming};
  for(const key of freezeFields) {
    if(previous && Object.hasOwn(previous,key)) result[key]=previous[key];
    else delete result[key];
  }
  // Once requested through the endpoint, cancellation dates are server-owned.
  // Legacy manager workflows without a server request ID remain compatible.
  if(previous?.membershipCancellationRequestId)for(const key of ['membershipCancellationRequestId','cancellationRequestedAt','cancellationEffectiveDate','isCancelledEarly'])result[key]=previous[key];
  else delete result.membershipCancellationRequestId;
  return result;
}

export function requestMembershipCancellation(payload,actorId,role,memberId,requestId,now=new Date()) {
  const actor=payload.users?.find(u=>u.id===actorId),user=payload.users?.find(u=>u.id===memberId);
  if(!user || user.role!=='TRAINEE')throw Object.assign(new Error('המתאמן לא נמצא.'),{status:404});
  if(!(role==='MANAGER' || memberId===actorId || actor?.isFamilyPayer && actor.familyId && actor.familyId===user.familyId && user.familyPayerId===actor.id))throw Object.assign(new Error('אין הרשאה לבטל מנוי זה.'),{status:403});
  if(user.membershipCancellationRequestId===requestId)return {payload,effectiveDate:user.cancellationEffectiveDate,unchanged:true};
  if(user.cancellationEffectiveDate)throw Object.assign(new Error(`כבר קיימת בקשת ביטול לתאריך ${user.cancellationEffectiveDate}.`),{status:409});
  const today=clubDate(now);
  const live=Object.entries(user.recurringMemberships || {}).some(([type,c])=>isCalendarMembership(type) && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>today)
    || isCalendarMembership(user.membershipType) && user.membershipStatus==='ACTIVE' && user.membershipExpiry>today;
  if(!live)throw Object.assign(new Error('לא נמצא מנוי מועדון פעיל לביטול. תוכניות וכרטיסיות אינן מבוטלות בפעולה זו.'),{status:409});
  const effectiveDate=monthAfter(today);
  const updated={...user,membershipCancellationRequestId:requestId,cancellationRequestedAt:today,cancellationEffectiveDate:effectiveDate,isCancelledEarly:true};
  return {payload:{...payload,users:payload.users.map(u=>u.id===memberId ? updated:u)},effectiveDate,unchanged:false};
}
