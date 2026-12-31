import {clubDate,isCalendarMembership} from './membership-calendar.js';
import {membershipFrozenOn} from './freeze-access.js';
import {validReminderDate} from './payment-reminder-policy.js';
import {uniquePayments} from './payment-ledger.js';
import {isTestPayment} from './admin-trainees.js';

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
    .map(p => ({payer:p.traineeId, name:p.traineeName, cents:Math.round(p.amount*100),
      date:dateOf(p.timestamp,p.date), refunded:p.status === 'REFUNDED',
      refundDate:p.status === 'REFUNDED' ? dateOf(p.refundedAt) : null,
      provider:p.provider === 'RIVHIT' || String(p.id).startsWith('payment-rivhit-')}));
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
