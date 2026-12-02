// Isolated simulator, NOT a Rivhit adapter. Only fictional state created here is
// accepted. No fetch, timers, environment, application store or provider secrets.
// MOCK_* commands describe desired per-installment semantics, not Rivhit APIs.
import {relativeSandboxChargeDate} from './recurring-schedule-sandbox.js';
import {appendPendingFreezeBillingNotices,appendConfirmedFreezeBillingNotices} from './freeze-billing-sandbox-notices.js';
const VERSION = 'membership-billing-sandbox-v1';
const copy = value => structuredClone(value);
// PostgreSQL JSONB preserves values but not object-key order across a restart.
const ordered=value=>value && typeof value==='object' ? Array.isArray(value) ? value.map(ordered)
  : Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])) : value;
const same=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const validMonth = value => typeof value === 'string' && monthPattern.test(value);
export const nextSandboxMonth = month => {
  if (!validMonth(month)) throw new Error('INVALID_MONTH');
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 7);
};
const requireSandbox = state => {
  if (state?.version !== VERSION || state.fixtureOnly !== true || state.provider?.kind !== 'IN_MEMORY_MOCK') throw new Error('MOCK_ONLY');
  if (!validMonth(state.nextMonth)) throw new Error('INVALID_MONTH');
};
const cents = value => Number.isSafeInteger(value) && value >= 0;
const money = value => `₪${(value / 100).toFixed(2)}`;
const notify = (state, id, content) => {
  if (!state.messages.some(message => message.id === id)) state.messages.push({id, receiverRole: 'MANAGER', simulation: true, content: `הדמיה בלבד — ${content}`});
};

export function createMembershipBillingSandbox(kind = 'family', alreadyPaid = true) {
  if (!['family', 'individual'].includes(kind)) throw new Error('INVALID_FIXTURE');
  const members = [{id: 'fixture-a', name: 'מתאמן א׳ לדוגמה', amountCents: 45000},
    ...(kind === 'family' ? [{id: 'fixture-b', name: 'מתאמן ב׳ לדוגמה', amountCents: 28000}, {id: 'fixture-c', name: 'מתאמן ג׳ לדוגמה', amountCents: 42200}] : [])];
  const amountCents = members.reduce((sum, member) => sum + member.amountCents, 0);
  return {version: VERSION, fixtureOnly: true, seriesId: 'fixture-series', payerId:'fixture-a', nextMonth: alreadyPaid ? '2027-01' : '2026-12',
    termEndMonth: '2027-11', members, baseAmountCents: amountCents,
    evidence: [{id: 'fixture-december-proof', month: '2026-12', status: alreadyPaid ? 'PAID' : 'NOT_COLLECTED',
      verified: true, isMock: true, allocations: members.map(member => ({memberId: member.id, amountCents: member.amountCents})),
      transactionId: alreadyPaid ? 'fixture-transaction-december' : null, refunded: false}],
    freezes: [], cancellations: [], commands: [], messages: [], debits: [], stopped: false,
    provider: {kind: 'IN_MEMORY_MOCK', amountCents, nextChargeDate: `${alreadyPaid ? '2027-01':'2026-12'}-01`, recurringDay:1,
      active: true, commands: [], writeCount: 0}, review: null};
}

function allocationsValid(state) {
  return cents(state.baseAmountCents) && state.members.length > 0 && new Set(state.members.map(member => member.id)).size === state.members.length
    && state.members.every(member => cents(member.amountCents) && member.amountCents > 0)
    && state.members.reduce((sum, member) => sum + member.amountCents, 0) === state.baseAmountCents;
}

export function requestSandboxFreeze(input, memberId, month, requestId) {
  requireSandbox(input);
  if (!validMonth(month) || !requestId || typeof requestId !== 'string') throw new Error('INVALID_FREEZE');
  const existing = input.freezes.find(freeze => freeze.requestId === requestId);
  if (existing) {
    if (existing.memberId !== memberId || existing.month !== month) throw new Error('REQUEST_ID_CONFLICT');
    return copy(input);
  }
  const member = input.members.find(candidate => candidate.id === memberId);
  if (!member || !allocationsValid(input)) throw new Error('ALLOCATION_REVIEW_REQUIRED');
  if (input.freezes.some(freeze => freeze.memberId === memberId && freeze.month === month)) throw new Error('DUPLICATE_FREEZE');
  const evidence = input.evidence.filter(item => item.month === month && item.verified === true && item.isMock === true);
  const proof = evidence.length === 1 ? evidence[0] : null;
  // An active instruction, paidUntil, absent receipt or J5 setup is NOT paid proof.
  const part = proof?.allocations.filter(item => item.memberId === memberId);
  const known = part?.length === 1 && part[0].amountCents === member.amountCents && !proof.refunded
    && (proof.status === 'NOT_COLLECTED' || proof.status === 'PAID' && !!proof.transactionId);
  const settlementMonth = known ? proof.status === 'PAID' ? nextSandboxMonth(month) : month : null;
  const state = copy(input);
  state.freezes.push({id: `freeze:${memberId}:${month}`, requestId, memberId, month, amountCents: member.amountCents,
    evidenceId: known ? proof.id : null, settlementMonth, consumedBy: null, cancelled: false});
  notify(state, `freeze:${requestId}`, `${member.name}: הקפאת ${month}. ${known
    ? `${proof.status === 'PAID' ? 'החודש כבר שולם; קיזוז' : 'לא נגבה; הפחתה'} של ${money(member.amountCents)} מתוכנן ל־${settlementMonth}.`
    : 'אין ראיה מספקת לתשלום או לאי־גבייה; נדרשת בדיקה ולא מתוכנן קיזוז.'} לא שונתה הוראה אמיתית.`);
  return appendPendingFreezeBillingNotices(state);
}

export function requestSandboxCancellation(input, memberId, effectiveDate, requestId) {
  requireSandbox(input);
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(effectiveDate) || !requestId) throw new Error('PARTIAL_PERIOD_REVIEW_REQUIRED');
  const existing = input.cancellations.find(item => item.memberId === memberId);
  if (existing) {
    if (existing.requestId !== requestId || existing.effectiveMonth !== effectiveDate.slice(0, 7)) throw new Error('CANCELLATION_CONFLICT');
    return copy(input);
  }
  const member = input.members.find(candidate => candidate.id === memberId);
  if (!member || !allocationsValid(input)) throw new Error('ALLOCATION_REVIEW_REQUIRED');
  const state = copy(input);
  state.cancellations.push({memberId, requestId, effectiveMonth: effectiveDate.slice(0, 7)});
  notify(state, `cancel:${requestId}`, `${member.name}: הפסקת חלקו בגבייה החל מ־${effectiveDate}, לאחר תקופת ההודעה המוקדמת. יתר בני המשפחה לא מבוטלים.`);
  return state;
}

export function planSandboxInstallment(state, month = state.nextMonth) {
  requireSandbox(state);
  if (!validMonth(month) || !allocationsValid(state)) throw new Error('ALLOCATION_REVIEW_REQUIRED');
  if (month >= state.termEndMonth) throw new Error('TERM_ENDED_REVIEW_REQUIRED');
  for (const freeze of state.freezes.filter(item => !item.cancelled && !item.consumedBy)) {
    const proof = state.evidence.find(item => item.id === freeze.evidenceId);
    const part = proof?.allocations.filter(item => item.memberId === freeze.memberId);
    const expectedMonth = proof?.status === 'PAID' ? nextSandboxMonth(freeze.month) : freeze.month;
    if (!proof || proof.month !== freeze.month || proof.verified !== true || proof.isMock !== true || proof.refunded
      || !['PAID','NOT_COLLECTED'].includes(proof.status) || proof.status === 'PAID' && !proof.transactionId
      || part?.length !== 1 || part[0].amountCents !== freeze.amountCents || freeze.settlementMonth !== expectedMonth) throw new Error('CREDIT_REVIEW_REQUIRED');
  }
  if (state.freezes.some(freeze => !freeze.cancelled && !freeze.consumedBy && (!freeze.settlementMonth || freeze.settlementMonth < month))) throw new Error('CREDIT_REVIEW_REQUIRED');
  const appliedCredits = [];
  const allocations = state.members.map(member => {
    const cancelled = state.cancellations.some(item => item.memberId === member.id && item.effectiveMonth <= month);
    const credits = state.freezes.filter(freeze => freeze.memberId === member.id && !freeze.cancelled && !freeze.consumedBy && freeze.settlementMonth === month);
    if (credits.length > 1 || cancelled && credits.length) throw new Error('CREDIT_REVIEW_REQUIRED');
    const reduction = credits.reduce((sum, freeze) => sum + freeze.amountCents, 0);
    if (reduction > member.amountCents) throw new Error('CREDIT_REVIEW_REQUIRED');
    appliedCredits.push(...credits.map(freeze => freeze.id));
    return {memberId: member.id, amountCents: cancelled ? 0 : member.amountCents - reduction, cancelled};
  });
  const amountCents = allocations.reduce((sum, item) => sum + item.amountCents, 0);
  const cancelled = allocations.every(item => item.cancelled);
  return {id: `fixture-adjust:${state.seriesId}:${month}`, month, allocations, amountCents, appliedCredits,
    operation: cancelled ? 'MOCK_CANCEL_SERIES' : amountCents === 0 ? 'MOCK_SKIP_INSTALLMENT' : 'MOCK_SET_INSTALLMENT',
    // Recompute from current members/cancellations on the next run, not base amount.
    restoreNotBeforeMonth: nextSandboxMonth(month)};
}

// Simulate persist-before-dispatch, a mock write and exact read-back. An uncertain
// operation is NEVER sent again. State can be serialized/reloaded between calls.
export function runSandboxBilling(input, {loseResponse = false, reject = false} = {}) {
  requireSandbox(input);
  const state = copy(input);
  if (state.stopped) return state;
  let plan;
  try { plan = planSandboxInstallment(state); }
  catch (error) {
    state.review = error.message;
    notify(state, `review:${state.nextMonth}:${error.message}`, `התאמת ${state.nextMonth} לא בוצעה: ${error.message}. נדרשת בדיקת מנהל.`);
    return appendPendingFreezeBillingNotices(state,state.review);
  }
  const lastConfirmed = [...state.commands].reverse().find(command => command.stage === 'CONFIRMED');
  const expectedAmount = lastConfirmed?.providerAmountAfter ?? lastConfirmed?.amountCents ?? state.baseAmountCents;
  let command = state.commands.find(item => item.id === plan.id);
  if (command && !same(command.plan,plan)) {
    state.review = 'PLAN_CHANGED_REVIEW_REQUIRED';
    notify(state, `changed:${plan.id}`, 'הבחירה השתנתה לאחר הכנת העדכון. לא נשלחה פעולה נוספת; נדרשת בדיקת מנהל.');
    return appendPendingFreezeBillingNotices(state,state.review);
  }
  if (!command) {
    if (state.provider.amountCents !== expectedAmount || !state.provider.active) {
      state.review = 'PROVIDER_CHANGED_REVIEW_REQUIRED';
      notify(state, `provider:${plan.id}`, 'מצב ההוראה המדומה השתנה מחוץ למנגנון. לא נדרס השינוי; נדרשת בדיקה.');
      return appendPendingFreezeBillingNotices(state,state.review);
    }
    if(!state.provider.nextChargeDate?.startsWith(`${plan.month}-`)) {
      state.review='PROVIDER_DATE_REVIEW_REQUIRED';
      notify(state,`date:${plan.id}`,'מועד הספק אינו תואם למחזור המתוכנן. לא בוצעה הזזה או התאמת סכום.');
      return appendPendingFreezeBillingNotices(state,state.review);
    }
    const skip = plan.operation === 'MOCK_SKIP_INSTALLMENT';
    command = {id: plan.id, plan, amountCents: plan.amountCents, stage: 'DISPATCHED', beforeAmountCents: state.provider.amountCents,
      providerAmountAfter:skip ? state.provider.amountCents:plan.amountCents,
      beforeNextChargeDate:state.provider.nextChargeDate,
      returnChargeDate:relativeSandboxChargeDate(state.provider.nextChargeDate,state.provider.recurringDay,1),
      afterNextChargeDate:skip ? relativeSandboxChargeDate(state.provider.nextChargeDate,state.provider.recurringDay,1):state.provider.nextChargeDate,
      scheduleFields:skip ? {RecurringDay:state.provider.recurringDay,RecurringOffset:1}:null};
    state.commands.push(command);
    if (reject) {
      command.stage = 'REJECTED';
      state.review = 'MOCK_PROVIDER_REJECTED';
      notify(state, `rejected:${plan.id}`, 'הספק המדומה דחה את העדכון; אין אישור לשינוי ולא בוצע ניסיון חיוב.');
      return appendPendingFreezeBillingNotices(state,state.review);
    }
    state.provider.writeCount++;
    state.provider.commands.push(copy(plan));
    // Zero cannot be an instruction amount: skip by moving the mock next date.
    state.provider.amountCents = command.providerAmountAfter;
    state.provider.nextChargeDate = command.afterNextChargeDate;
    if (plan.operation === 'MOCK_CANCEL_SERIES') state.provider.active = false;
    if (loseResponse) {
      state.review = 'AWAITING_READBACK';
      notify(state, `pending:${plan.id}`, 'תשובת העדכון אבדה. ממתינים לאימות מצב, ללא שליחת העדכון שוב.');
      return appendPendingFreezeBillingNotices(state,state.review);
    }
  }
  if (command.stage === 'REJECTED') return state;
  const applied = state.provider.commands.find(item => item.id === plan.id);
  if (!applied || !same(applied,plan) || state.provider.amountCents !== command.providerAmountAfter
    || state.provider.nextChargeDate !== command.afterNextChargeDate
    || state.provider.active !== (plan.operation !== 'MOCK_CANCEL_SERIES')) {
    state.review = 'READBACK_REVIEW_REQUIRED';
    notify(state, `unconfirmed:${plan.id}`, 'לא ניתן לאמת שהעדכון נקלט במדויק. לא שודר עדכון נוסף ולא אושר קיזוז.');
    return appendPendingFreezeBillingNotices(state,state.review);
  }
  command.stage = 'CONFIRMED';
  state.review = null;
  let nextPlan;
  try{
    const nextState=copy(state);
    for(const freeze of nextState.freezes)if(plan.appliedCredits.includes(freeze.id))freeze.consumedBy=plan.id;
    nextPlan=planSandboxInstallment(nextState,plan.restoreNotBeforeMonth);
  }catch{/* Do not promise a normal restoration when the future allocation is uncertain. */}
  appendConfirmedFreezeBillingNotices(state,command,nextPlan);
  notify(state, `confirmed:${plan.id}`, `עדכון מדומה אומת עבור ${plan.month}: ${money(plan.amountCents)} במקום ${money(command.beforeAmountCents)}. ${plan.operation === 'MOCK_CANCEL_SERIES'
    ? 'כל חלקי ההוראה בוטלו; הוראת הדמה נעצרה.' : `בחודש ${plan.restoreNotBeforeMonth} הסכום יחושב מחדש לפי החלקים הפעילים, בלי להחזיר חלק שבוטל.`} אין אישור לחיוב בפועל ואין שינוי ברווחית.`);
  return state;
}

// Test-clock action only. Never debit a card: record exactly one fictional event
// per month after a confirmed override, including a zero-amount skipped period.
export function advanceSandboxInstallment(input) {
  requireSandbox(input);
  const state = copy(input);
  if (state.stopped) throw new Error('SERIES_CANCELLED');
  const id = `fixture-adjust:${state.seriesId}:${state.nextMonth}`;
  const command = state.commands.find(item => item.id === id && item.stage === 'CONFIRMED');
  if (state.review || !command) throw new Error('CONFIRMED_ADJUSTMENT_REQUIRED');
  if (state.debits.some(item => item.month === state.nextMonth)) throw new Error('INSTALLMENT_ALREADY_RECORDED');
  const plan = planSandboxInstallment(state);
  if (!same(plan,command.plan) || state.provider.amountCents !== command.providerAmountAfter
    || state.provider.nextChargeDate !== command.afterNextChargeDate) throw new Error('PLAN_CHANGED_REVIEW_REQUIRED');
  state.debits.push({id: `fixture-debit:${state.nextMonth}`, month: state.nextMonth, amountCents: command.amountCents,
    status: command.plan.operation === 'MOCK_CANCEL_SERIES' ? 'CANCELLED' : command.amountCents === 0 ? 'SKIPPED' : 'MOCK_PAID',
    allocations: copy(command.plan.allocations), isMock: true});
  for (const freeze of state.freezes) if (command.plan.appliedCredits.includes(freeze.id)) freeze.consumedBy = id;
  notify(state, `debit:${id}`, `מחזור ${state.nextMonth} הושלם בהדמיה בלבד: ${money(command.amountCents)}.${command.plan.appliedCredits.length ? ' הקיזוז סומן כמנוצל פעם אחת.':''}`);
  if(command.plan.operation==='MOCK_SET_INSTALLMENT') state.provider.nextChargeDate=relativeSandboxChargeDate(state.provider.nextChargeDate,state.provider.recurringDay,1);
  state.nextMonth = nextSandboxMonth(state.nextMonth);
  state.stopped = command.plan.operation === 'MOCK_CANCEL_SERIES';
  return state;
}
