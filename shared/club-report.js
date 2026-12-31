import {clubDate,isCalendarMembership} from './membership-calendar.js';
import {membershipFrozenOn} from './freeze-access.js';
import {validReminderDate} from './payment-reminder-policy.js';
import {uniquePayments} from './payment-ledger.js';
import {isTestPayment} from './admin-trainees.js';
import {familySelectedPlans} from './family-multiple-plans.js';
import {paymentPending} from './registration-status.js';

// Read-only. A billing period is not the term of the contract.
export function memberReport(user, today = clubDate()) {
  const cancelled = Boolean(user.cancellationEffectiveDate && user.cancellationEffectiveDate <= today);
  const frozen = membershipFrozenOn(user,today);
  const types = [...new Set([user.membershipType,...(user.secondaryMemberships || [])].filter(Boolean))];
  const plans = types.map(type => {
    const primary = type === user.membershipType;
    const contract = user.recurringMemberships?.[type];
    const end = validReminderDate(contract?.endsAt) ? contract.endsAt : null;
    const recorded = primary ? user.membershipExpiry : user.membershipPlanExpiries?.[type];
    const live = !cancelled && !contract?.cancelledAt && end && end > today;
    const recurring = !contract ? 'NONE' : contract.cancelledAt || cancelled ? 'CANCELLED'
      : contract.status === 'PAYMENT_FAILED' ? 'FAILED'
      : !end ? 'UNKNOWN' : !live ? 'ENDED'
      : contract.status === 'ACTIVE' ? 'ACTIVE'
      : contract.status === 'PENDING_FIRST_CHARGE' ? 'PENDING' : 'UNKNOWN';
    const useTerm = recurring === 'ACTIVE' || recurring === 'PENDING';
    const expiry = useTerm ? end : validReminderDate(recorded) ? recorded : null;
    const exclusive = useTerm || (primary ? user.membershipExpiryExclusive === true : isCalendarMembership(type));
    const paidUntil = validReminderDate(contract?.paidUntil) ? contract.paidUntil : null;
    const checkBilling = recurring === 'ACTIVE' && (!!contract.billingIssue || !paidUntil || paidUntil <= today);
    return {type, recurring, end, expiry, exclusive, paidUntil, checkBilling, expired: expiry ? (exclusive ? expiry <= today : expiry < today) : null};
  });
  const primary = plans.find(p => p.type === user.membershipType);
  const active = plans.some(p => p.recurring === 'ACTIVE');
  const failed = plans.some(p => p.recurring === 'FAILED');
  const pending = plans.some(p => p.recurring === 'PENDING');
  const expired = !cancelled && !frozen && plans.length > 0 && plans.every(p => p.expired && p.recurring !== 'UNKNOWN');
  const recorded = validReminderDate(user.membershipExpiry) ? user.membershipExpiry : null;
  return {plans,active,failed,pending,expired,frozen,cancelled,recorded,
    expiry: primary ? primary.expiry : recorded, exclusive: primary ? primary.exclusive : user.membershipExpiryExclusive === true,
    review: !plans.length || plans.some(p => !p.expiry || p.recurring === 'UNKNOWN' || p.checkBilling) || failed || pending || user.membershipStatus === 'DEBT'};
}

function dateOf(value, fallback) {
  const time = new Date(value || '');
  return validReminderDate(value) ? value : Number.isFinite(time.getTime()) ? clubDate(time)
    : validReminderDate(fallback) ? fallback : null;
}

export function receipts(payments) {
  return uniquePayments(payments.filter(p => !isTestPayment(p) && ['PAID','REFUNDED'].includes(p.status)))
    .filter(p => Number.isFinite(p.amount) && p.amount > 0)
    .map(p => ({payer:p.traineeId, name:p.traineeName, cents:Math.round(p.amount*100), lines:purchaseLines(p),
      date:dateOf(p.timestamp,p.date), refunded:p.status === 'REFUNDED',
      refundDate:p.status === 'REFUNDED' ? dateOf(p.refundedAt) : null,
      provider:p.provider === 'RIVHIT' || String(p.id).startsWith('payment-rivhit-')}));
}

function purchaseLines(p) {
  if (p.purchaseBreakdown?.lines?.length) return p.purchaseBreakdown.lines.map(line => ({
    id:line.memberId || p.traineeId, type:line.membershipType, quantity:line.quantity
  }));
  if (p.familyMemberPlans?.length) return p.familyMemberPlans
    .filter(plan => !plan.participation || plan.participation === 'INCLUDED')
    .flatMap(plan => familySelectedPlans(plan).map(item => ({
      id:plan.memberId,type:item.membershipType,quantity:item.trainingSessionsCount
    })));
  return [{id:p.traineeId,type:p.membershipTypePurchased,quantity:p.sessionsPurchased}];
}

export function unresolvedOrders(users,checkouts,today=clubDate()){
  const bound=new Set(users.flatMap(u=>Object.values(u.recurringMemberships||{}).map(c=>c?.orderId).filter(Boolean)));
  const ids=new Set();
  for(const c of checkouts){
    if(c.cancelledAt||c.endsAt<=today||bound.has(c.orderId)||c.stage==='RESERVED'||c.recurringSaleId)continue;
    if(!c.requestDispatchedAt&&!c.dispatchedAt)continue;
    ids.add(c.userId);
    for(const line of c.orderSnapshot?.gp||[])ids.add(line.memberId);
  }
  return [...ids].filter(Boolean);
}

/** @returns {Array<[string,string,(r:ReturnType<typeof reportRows>[number])=>boolean]>} */
export function reportCategories(pendingMandateUsers=[],today=clubDate()){
  return [
    ['all','השלימו הרשמה',r=>r.complete],['incomplete','התחילו ולא סיימו',r=>!r.complete],
    ['open','Open Gym',r=>r.types.some(t=>['OPEN_GYM','OPEN_GYM_WITH_PLAN','OPEN_MONTHLY','OPEN_ANNUAL','OPEN_PUNCH_CARD'].includes(t))],
    ['group','קבוצתי',r=>r.types.some(t=>['CORE_GROUPS','GROUP_MONTHLY','GROUP_ANNUAL','DEDICATED_GROUP_HALF_YEAR'].includes(t))],
    ['once','נוער פעם בשבוע',r=>r.types.includes('YOUTH_ONCE_WEEKLY')],
    ['twice','נוער פעמיים בשבוע',r=>r.types.includes('YOUTH_TWICE_WEEKLY')],
    ['personal','רוכשי אימון אישי',r=>r.personal.buyer],['duo','רוכשי אימון זוגי',r=>r.duo.buyer],
    ['active','הוראת קבע פעילה',r=>r.active],
    ['unpaid','לבדיקת הסדרת תשלום',r=>r.unpaid],
    ['unverified','חסר תיעוד אישור הוראה',r=>r.unverified],
    ['requests','בקשות ללא מזהה הוראה',r=>pendingMandateUsers.includes(r.user.id)],
    ['expired','פג תוקף ללא הוראה פעילה',r=>r.expired&&!r.active],
    ['failed','כשל חיוב',r=>r.failed],['pending','ממתינים לחיוב ראשון',r=>r.pending],
    ['frozen','מוקפאים',r=>r.frozen],['cancelled','בוטלו',r=>r.cancelled],
    ['review','לבירור',r=>r.review],
    ['audit','פעילים עם תאריך פרופיל שעבר',r=>r.user.membershipStatus==='ACTIVE'&&!!r.recorded&&(r.recorded<today||(r.recorded===today&&!!r.user.membershipExpiryExclusive))],
  ];
}

export function reportRows(users,ledger,today = clubDate()) {
  const paid = ledger.filter(p=>!p.refunded && p.date && p.date<=today);
  const lines = paid.flatMap(p=>p.lines);
  return users.filter(u=>u.role==='TRAINEE').map(user=>{
    const report = memberReport(user,today);
    const own = paid.filter(p=>p.payer===user.id);
    const purchased = lines.filter(l=>l.id===user.id);
    const sessions = type => {
      const items=purchased.filter(l=>l.type===type);
      const known=items.filter(l=>Number.isSafeInteger(l.quantity)&&l.quantity>0);
      return {buyer:items.length>0, quantity:known.reduce((n,l)=>n+l.quantity,0), unknown:items.length-known.length};
    };
    const types=report.plans.map(p=>p.type);
    const complete=!user.registrationIncomplete;
    const contracts=Object.values(user.recurringMemberships || {}).filter(c=>c&&!c.cancelledAt&&c.endsAt>today);
    const unverified=contracts.some(c=>['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status)&&(!c.seriesId||!c.approvedAt));
    const unpaid=!user.offlinePaymentApproved && !report.active && !report.pending &&
      (paymentPending(user)||user.membershipStatus==='DEBT'||report.failed||
       (!own.length&&!purchased.length&&!report.cancelled&&!report.frozen));
    return {user,...report,complete,unverified,unpaid,types,
      personal:sessions('PERSONAL_TRAINING'),duo:sessions('DUO_TRAINING'),
      count:own.length,last:own[0]?.date,total:own.reduce((n,p)=>n+p.cents,0)};
  }).sort((a,b)=>String(a.user.name||'').localeCompare(String(b.user.name||''),'he'));
}

export function monthReport(rows, today = clubDate()) {
  const [year,month] = today.split('-').map(Number);
  return [1,0].map(back => {
    const period = new Date(Date.UTC(year,month-1-back,1)).toISOString().slice(0,7);
    const entries = rows.flatMap(row => [
      ...(row.date?.startsWith(period) && row.date <= today ? [{...row,day:row.date,value:row.cents}] : []),
      ...(row.refundDate?.startsWith(period) && row.refundDate <= today ? [{...row,day:row.refundDate,value:-row.cents}] : [])
    ]).sort((a,b)=>b.day.localeCompare(a.day));
    const sum = items => items.reduce((n,r)=>n+r.value,0);
    const paid = entries.filter(e=>e.value>0);
    return {period,entries,count:paid.length,gross:sum(paid),refunds:-sum(entries.filter(e=>e.value<0)),
      net:sum(entries),providerNet:sum(entries.filter(e=>e.provider))};
  });
}
