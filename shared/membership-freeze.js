import {clubDate, isCalendarMembership} from './membership-calendar.js';

export const freezeFields = ['membershipFreezes','membershipFreezeDecisionAt','isMembershipFrozen','membershipFreezeStartedAt','membershipFreezeUsedAt','membershipFrozenUntil'];
export function monthAfter(date,months=1) {
  const [y,m,d]=date.split('-').map(Number);
  const end=new Date(Date.UTC(y,m+months,0)).getUTCDate();
  return new Date(Date.UTC(y,m-1+months,Math.min(d,end))).toISOString().slice(0,10);
}
export function freezeEligibility(user, now=new Date()) {
  const today=clubDate(now);
  if (!user || user.role!=='TRAINEE' || user.registrationIncomplete) return 'לא נמצא מנוי מתאמן שהושלם.';
  if(user.isMembershipFrozen && (!user.membershipFrozenUntil || user.membershipFrozenUntil>=today)) return 'המנוי כבר מוקפא.';
  if(user.membershipFreezeUsedAt && today<monthAfter(user.membershipFreezeUsedAt,12)) return 'הקפאת השנה כבר נוצלה. ניתן להקפיא פעם אחת בכל 12 חודשים.';
  const liveContract=Object.entries(user.recurringMemberships || {}).some(([type,c])=>isCalendarMembership(type) && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>today);
  const liveTerm=user.membershipStatus==='ACTIVE' && user.membershipExpiry && (user.membershipExpiryExclusive ? user.membershipExpiry>today:user.membershipExpiry>=today);
  if(!liveContract && (!isCalendarMembership(user.membershipType) || !liveTerm)) return 'הקפאה זמינה למנוי מועדון פעיל בלבד, לא לכרטיסיית אימונים או לתוכנית בלבד.';
  if(user.cancellationEffectiveDate) return 'קיימת בקשת ביטול; יש להסדיר אותה עם המנהל לפני הקפאה.';
  return null;
}

// Frozen access and financial settlement are independent. Never invent a paid
// receipt, credit, extended provider term or a successful provider update here.
export function freezeMember(payload, actorId, role, memberId, requestId, now=new Date()) {
  const actor=payload.users?.find(u=>u.id===actorId), user=payload.users?.find(u=>u.id===memberId);
  const allowed=role==='MANAGER' || memberId===actorId || (actor?.isFamilyPayer && actor.familyId && actor.familyId===user?.familyId && user.familyPayerId===actor.id);
  if(!allowed) throw Object.assign(new Error('אין הרשאה להקפיא מנוי זה.'),{status:403});
  const previous=user?.membershipFreezes?.find(f=>f.requestId===requestId);
  if(previous) return {payload,freeze:previous,unchanged:true};
  const error=freezeEligibility(user,now);
  if(error) throw Object.assign(new Error(error),{status:409});
  const startedAt=clubDate(now), endsAtExclusive=monthAfter(startedAt);
  const lastDate=new Date(`${endsAtExclusive}T00:00:00Z`);lastDate.setUTCDate(lastDate.getUTCDate()-1);
  const plans=Object.entries(user.recurringMemberships || {}).filter(([type,c])=>isCalendarMembership(type) && Number.isFinite(c.amount) && c.amount>0 && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>startedAt)
    .map(([membershipType,c])=>({membershipType,seriesId:c.seriesId,orderId:c.orderId,monthlyAmount:c.amount,combinedAmount:c.groupAmount || c.amount,shared:Number(c.groupSize)>1,
      paidUntil:c.paidUntil,creditStatus:'AWAITING_VERIFICATION'}));
  const freeze={id:`freeze-${memberId}-${startedAt}`,requestId,startedAt,endsAtExclusive,createdAt:now.toISOString(),actorId,
    billingStatus:'REVIEW_REQUIRED',coverageExtensionMonths:1,plans,
    billingReason:'הקפאה פעילה. קיזוז, דחיית חיוב והארכת התקופה טרם בוצעו; נדרשת התאמה מאומתת מול רווחית. אין לבטל הוראה משפחתית משותפת.'};
  const updated={...user,membershipFreezes:[...(user.membershipFreezes || []),freeze],membershipFreezeRequestedAt:undefined,membershipFreezeDecisionAt:now.toISOString(),
    isMembershipFrozen:true,membershipFreezeStartedAt:startedAt,membershipFreezeUsedAt:startedAt,membershipFrozenUntil:lastDate.toISOString().slice(0,10)};
  return {payload:{...payload,users:payload.users.map(u=>u.id===memberId ? updated:u)},freeze,unchanged:false};
}

// Protect the journal and its access flags against old manager/trainee tabs.
export function preserveFreezeFields(previous, incoming) {
  const result={...incoming};
  for(const key of freezeFields) {
    if(previous && Object.hasOwn(previous,key)) result[key]=previous[key];
    else delete result[key];
  }
  return result;
}
