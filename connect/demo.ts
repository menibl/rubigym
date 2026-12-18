import { DEFAULT_MEMBERSHIP_PLAN_CONFIGS } from '../src/types';
import { familySplitLines, groupFamilyRecurringLines } from '../server/family-split.js';
import { recurringPlan } from '../shared/recurring-billing.js';
import { canPurchasePlan } from '../shared/youth-plan.js';

export const plans = DEFAULT_MEMBERSHIP_PLAN_CONFIGS.filter(p => p.active)
  .map(p => ({ ...p, recurring: recurringPlan(p) }));
export const people = [
  { id: 'demo', name: 'אני', age: 35 },
  { id: 'partner', name: 'יובל', age: 34 },
  { id: 'teen', name: 'עומר', age: 16 }
];
export const profiles = [...people, {id:'expired',name:'דנה · מנוי שפג',age:28},
  {id:'frozen',name:'טל · בהקפאה',age:32}, {id:'empty',name:'גל · כרטיסייה ריקה',age:26}];
export const available = (person: typeof people[number]) => plans.filter(p => canPurchasePlan(p, person));
export type Basket = { memberId: string; ids: string[]; quantities?: Record<string, number> };

function selection(row: Basket) {
  const person = profiles.find(p => p.id === row?.memberId);
  if (!person || Object.keys(row).some(k => !['memberId','ids','quantities'].includes(k)))
    throw Error('פרטי הבחירה אינם תקינים');
  const { ids, quantities = {} } = row;
  if (!Array.isArray(ids) || !ids.length || ids.length > plans.length || new Set(ids).size !== ids.length)
    throw Error('בחירת מסלולים לא תקינה');
  const items = available(person).filter(p => ids.includes(p.id));
  if (items.length !== ids.length || items.filter(p => p.category === 'PRIMARY').length > 1)
    throw Error('יש לבחור לכל אדם מסלול ראשי אחד לכל היותר ובהתאם לגיל');
  if (!quantities || typeof quantities !== 'object' || Array.isArray(quantities) ||
      Object.entries(quantities).some(([id,n]) => !items.some(p => p.id === id && p.priceUnit === 'SESSION') ||
        !Number.isInteger(n) || n < 1 || n > 50)) throw Error('כמות אימונים נדרשת: 1–50');
  const [first,...additionalPlans] = items.map(p => ({
    membershipType: p.id, trainingSessionsCount: p.priceUnit === 'SESSION' ? quantities[p.id] ?? 1 : undefined
  }));
  return { memberId: person.id, memberName: person.name, participation: 'INCLUDED', ...first, additionalPlans };
}

export function calculate(input: string[] | Basket[], code = '', separate = false) {
  if (!Array.isArray(input) || !input.length || typeof separate !== 'boolean') throw Error('בחירה לא תקינה');
  const rows: Basket[] = typeof input[0] === 'string' ? [{ memberId: 'demo', ids: input as string[] }] : input as Basket[];
  if (rows.length > 1 && rows.some(row => !people.some(p => p.id === row?.memberId)))
    throw Error('אין לשלב חשבון דמה נפרד ברכישה משפחתית');
  if (rows.length > people.length || new Set(rows.map(r => r?.memberId)).size !== rows.length)
    throw Error('יש לבחור כל אדם פעם אחת בלבד');
  if (typeof code !== 'string' || (code.trim() && code.trim().toUpperCase() !== 'DEMO10'))
    throw Error('הקוד אינו תקין. נסו DEMO10 או מחקו את הקוד.');
  const now = new Date();
  const paid = [{ traineeId:'partner', membershipTypePurchased:'OPEN_GYM', status:'PAID', isMock:true,
    timestamp: now.toISOString() }];
  const lines = familySplitLines(rows.map(selection), plans, paid,
    code.trim() ? {discountPercent:10} : undefined, false, now);
  const steps = groupFamilyRecurringLines(lines, separate ? 'SEPARATE' : 'COMBINED')
    .filter(line => line.status === 'READY')
    .sort((a,b) => Number(b.recurring) - Number(a.recurring))
    .map(line => ({recurring:line.recurring, amount:line.amount,
      ...(separate ? {description: line.memberName + ' · ' + line.label} : {})}));
  return { demo:true, currency:'ILS', lines, steps };
}

export type Quote = ReturnType<typeof calculate>;

// One simulated household, one immutable order per sandbox. No provider or storage adapter.
export function sandbox() {
  let current: { id: string; quote: Quote; step: number; expires: number } | undefined;
  let prepared = false;
  function read(id?: string) {
    if (!current || id !== current.id || current.expires <= Date.now()) throw Error('הצעת הדמה אינה בתוקף');
    return current;
  }
  function status() {
    const order = read(current?.id);
    return { ...order, status: !prepared ? 'PREVIEW' :
      order.step === order.quote.steps.length ? 'DEMO_COMPLETE' : 'DEMO_PENDING' };
  }
  return {
    preview(ids: string[] | Basket[], code?: string, separate = false) {
      if (prepared) throw Error('כבר קיים תשלום דמה בסבב זה');
      current = undefined;
      current = { id: crypto.randomUUID(), quote: calculate(ids, code, separate), step: 0, expires: Date.now() + 900000 };
      return status();
    },
    prepare(id: string, confirmed: boolean) {
      if (!read(id).quote.steps.length) throw Error("אין יתרה לתשלום");
      if (confirmed !== true) throw Error('נדרש אישור');
      prepared = true;
      return status();
    },
    status,
    // Only the simulated browser handoff can advance a step. Never an MCP tool.
    complete(id: string, step: number) {
      const order = read(id);
      if (!prepared || step !== order.step || !order.quote.steps[step]) throw Error('שלב לא פעיל');
      order.step++;
      return status();
    }
  };
}

export function summary(quote: Quote) {
  const total = quote.steps.reduce((sum, s) => sum + Math.round(s.amount * 100), 0) / 100;
  const rows = profiles.flatMap(person => {
    const lines = quote.lines.filter(l => l.memberId === person.id);
    if (!lines.length) return [];
    const subtotal = lines.reduce((sum,l) => sum + (l.status === 'READY' ? Math.round(l.amount*100) : 0),0)/100;
    return [person.name + ' · סה״כ כעת ₪' + subtotal, ...lines.map(l =>
      l.status !== 'READY' ? l.label + ' · כבר שולם' :
      l.label + (l.includedSessions ? ' × ' + l.includedSessions : '') + ' · ₪' + l.baseAmount +
      ' · הנחה ₪' + (l.discountAmount || 0) + ' · לתשלום ₪' + l.amount +
      (l.recurring ? ' בכל חודש × 12' : ' חד־פעמי')), ''];
  });
  return [...rows, 'סה״כ לתשלום ראשון כולל חד־פעמי: ₪' + total].join('\n');
}
