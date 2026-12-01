import {clubDate, isCalendarMembership} from './membership-calendar.js';
import {membershipFrozenOn} from './freeze-access.js';

export const freezeFields = ['membershipFreezes','membershipFreezeReversals','membershipFreezeDecisionAt','isMembershipFrozen','membershipFreezeStartedAt','membershipFreezeUsedAt','membershipFrozenUntil'];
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
  if(membershipFrozenOn(user,today) || user.membershipFreezes?.some(f=>!f.cancelledAt && f.endsAtExclusive>today)) return 'המנוי כבר מוקפא או שיש הקפאה מתוזמנת.';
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
    if(previous.cancelledAt)throw Object.assign(new Error('בקשת ההקפאה הזו בוטלה על ידי מנהל. אין להפעיל אותה מחדש בניסיון חוזר.'),{status:409});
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
  if(previous?.membershipFreezeDecisionAt)result.membershipFreezeRequestedAt=previous.membershipFreezeRequestedAt;
  // Once requested through the endpoint, cancellation dates are server-owned.
  // Legacy manager workflows without a server request ID remain compatible.
  if(previous?.membershipCancellationRequestId)for(const key of ['membershipCancellationRequestId','cancellationRequestedAt','cancellationEffectiveDate','isCancelledEarly'])result[key]=previous[key];
  else delete result.membershipCancellationRequestId;
  return result;
}

// The target is a server-recomputed snapshot. A stale manager page must not
// accidentally cancel a different/new freeze, including legacy flags.
export function freezeCancellationTarget(user,now=new Date()) {
  const today=clubDate(now);
  const record=user?.membershipFreezes?.filter(f=>!f.cancelledAt && f.endsAtExclusive>today).at(-1);
  if(record)return {id:record.id,record};
  if(user?.membershipFreezeRequestedAt || user?.isMembershipFrozen && (!user.membershipFrozenUntil || user.membershipFrozenUntil>=today)) {
    return {id:`legacy:${JSON.stringify([Boolean(user.isMembershipFrozen),user.membershipFreezeStartedAt || null,user.membershipFrozenUntil || null,
      user.membershipFreezeRequestedAt || null,user.membershipFreezeDecisionAt || null])}`};
  }
  return null;
}

export function cancelMemberFreeze(payload,actorId,role,memberId,freezeId,requestId,reason,now=new Date()) {
  if(role!=='MANAGER' || !payload.users?.some(user=>user.id===actorId && user.role==='MANAGER'))throw Object.assign(new Error('ביטול הקפאה זמין למנהל בלבד.'),{status:403});
  const user=payload.users?.find(u=>u.id===memberId && u.role==='TRAINEE');
  if(!user)throw Object.assign(new Error('המתאמן לא נמצא.'),{status:404});
  if(typeof requestId!=='string' || !/^[a-zA-Z0-9-]{8,100}$/.test(requestId) || typeof freezeId!=='string' || !freezeId || freezeId.length>800
    || typeof reason!=='string' || reason.trim().length<3 || reason.length>500)throw Object.assign(new Error('נדרשים מזהה הקפאה, בקשה וסיבה לביטול (3–500 תווים).'),{status:400});
  const audit=user.membershipFreezeReversals || [];
  const reused=audit.find(item=>item.requestId===requestId);
  if(reused && reused.freezeId!==freezeId)throw Object.assign(new Error('מזהה הבקשה כבר שימש לביטול הקפאה אחרת.'),{status:409});
  const previous=reused || audit.find(item=>item.freezeId===freezeId);
  if(previous)return {payload,reversal:previous,unchanged:true};
  const target=freezeCancellationTarget(user,now);
  if(!target || target.id!==freezeId)throw Object.assign(new Error('ההקפאה השתנתה או כבר הסתיימה. יש לרענן את נתוני המתאמן.'),{status:409});
  const reversal={id:`unfreeze-${memberId}-${requestId}`,requestId,freezeId,cancelledAt:now.toISOString(),cancelledOn:clubDate(now),cancelledBy:actorId,reason:reason.trim(),
    kind:target.record ? 'JOURNAL':'LEGACY',annualUsageRetained:Boolean(user.membershipFreezeUsedAt),billingStatus:'REVIEW_REQUIRED',
    ...(target.record ? {originalStartedAt:target.record.startedAt,originalEndsAtExclusive:target.record.endsAtExclusive} : {}),
    originalLegacy:{isMembershipFrozen:Boolean(user.isMembershipFrozen),startedAt:user.membershipFreezeStartedAt,until:user.membershipFrozenUntil,requestedAt:user.membershipFreezeRequestedAt}};
  const updated={...user,membershipFreezeReversals:[...audit,reversal],membershipFreezeDecisionAt:now.toISOString(),isMembershipFrozen:false,
    membershipFreezeStartedAt:undefined,membershipFrozenUntil:undefined,membershipFreezeRequestedAt:undefined,
    ...(target.record ? {membershipFreezes:user.membershipFreezes.map(record=>record.id===freezeId ? {...record,cancelledAt:reversal.cancelledAt,
      cancelledBy:actorId,cancellationReason:reversal.reason,originalEndsAtExclusive:record.endsAtExclusive,endsAtExclusive:reversal.cancelledOn,
      billingStatus:'CANCELLED_REVIEW_REQUIRED'}:record)} : {})};
  // Shorten the effective interval, retaining its original bounds in the audit.
  // Even the previous image's date guards then stop blocking after cancellation.
  // Annual usage, expiry, debts, memberships, receipts and bookings are untouched.
  return {payload:{...payload,users:payload.users.map(item=>item.id===memberId ? updated:item)},reversal,unchanged:false};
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
