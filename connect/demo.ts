import { DEFAULT_MEMBERSHIP_PLAN_CONFIGS } from '../src/types';
import { familySplitLines } from '../server/family-split.js';
import { recurringPlan } from '../shared/recurring-billing.js';

export const plans = DEFAULT_MEMBERSHIP_PLAN_CONFIGS
  .filter(p => ['OPEN_GYM', 'GROUP_ANNUAL', 'WORKOUT_COACHING'].includes(p.id))
  .map(p => ({ ...p, recurring: recurringPlan(p) }));

export function calculate(ids: string[], code = '') {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => !plans.some(p => p.id === id))) throw Error('בחירת מסלולים לא תקינה');
  const selected = plans.filter(p => ids.includes(p.id));
  if (selected.filter(p => p.category === 'PRIMARY').length !== 1)
    throw Error('בחרו מנוי אחד להדגמה');
  if (typeof code !== 'string' || (code.trim() && code.trim().toUpperCase() !== 'DEMO10'))
    throw Error('קוד הדגמה לא תקין');
  const lines = familySplitLines([{
    memberId: 'demo', memberName: 'דוגמה', participation: 'INCLUDED',
    membershipType: selected[0].id,
    additionalPlans: selected.slice(1).map(p => ({ membershipType: p.id }))
  }], plans, [], code.trim() ? { discountPercent: 10 } : undefined, false);
  const steps = [true, false].flatMap(recurring => {
    const amount = lines.filter(line => line.recurring === recurring)
      .reduce((sum, line) => sum + Math.round(line.amount * 100), 0) / 100;
    return amount ? [{ recurring, amount }] : [];
  });
  return { demo: true, currency: 'ILS', lines, steps };
}

export type Quote = ReturnType<typeof calculate>;

// One simulated adult, one immutable order per sandbox. No provider or storage adapter.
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
    preview(ids: string[], code?: string) {
      if (prepared) throw Error('כבר קיים תשלום דמה בסבב זה');
      current = undefined;
      current = { id: crypto.randomUUID(), quote: calculate(ids, code), step: 0, expires: Date.now() + 900000 };
      return status();
    },
    prepare(id: string, confirmed: boolean) {
      read(id);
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
  return quote.lines.map(line => line.label + ' · ₪' + line.baseAmount +
    ' · הנחה ₪' + (line.discountAmount || 0) + ' · לתשלום ₪' + line.amount +
    (line.recurring ? ' בכל חודש × 12' : ' חד־פעמי')).join('\n');
}
