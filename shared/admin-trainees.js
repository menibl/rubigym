import { uniquePayments } from './payment-ledger.js';
import { familySelectedPlans } from './family-multiple-plans.js';

/** @param {any[]} users @param {string} id @param {string[]} additions */
export function manageTraineeFamily(users, id, additions) {
  const head = users.find(u => u.id === id && u.role === 'TRAINEE');
  if (head?.isFamilyPayer && head.familyId && !additions.length) return users;
  if (!head || (head.familyPayerId && head.familyPayerId !== id) || (head.familyId && !head.isFamilyPayer))
    throw new Error('יש לבחור מתאמן עצמאי או ראש משפחה קיים.');
  const familyId = head.familyId || 'fam-' + id;
  if (users.some(u => u.id !== id && u.familyId === familyId && (!head.familyId || u.isFamilyPayer || u.familyPayerId !== id)))
    throw new Error('שיוך המשפחה אינו תקין. יש לבדוק את המשפחה הקיימת.');
  let next = head.isFamilyPayer && head.familyId ? users : users.map(u => u !== head ? u : {
    ...u, familyId, isFamilyPayer: true, familyPayerId: undefined,
    familyName: 'משפחת ' + head.name.trim().split(/\s+/).slice(1).join(' '),
    familyMembersCount: 1,
    familyMemberPlans: [{ memberId: id, memberName: head.name, membershipType: head.membershipType || 'OPEN_GYM',
      participation: head.membershipStatus === 'ACTIVE' ? 'SKIP' : 'INCLUDED' }],
  });
  for (const memberId of additions) {
    const member = next.find(u => u.id === memberId);
    if (!member || member.role !== 'TRAINEE' || member.familyId || member.familyPayerId || member.isFamilyPayer)
      throw new Error('ניתן לצרף רק מתאמנים עצמאיים. יש לבדוק את הבחירה מחדש.');
    next = assignTraineeFamily(next, memberId, id);
  }
  return next.map(u => u.id !== id || !u.familyMemberPlans ? u : {
    ...u, familyMemberPlans: [...u.familyMemberPlans.filter(p => p.memberId === id), ...u.familyMemberPlans.filter(p => p.memberId !== id)],
  });
}

export const isTestPayment = payment => payment.isMock === true || /מדומה|בדיקה|\b(mock|test|demo)\b/i.test(String(payment.paymentMethod || ''));

// Match the receipt's purchased plan, never the user's current label or catalog price.
export function paymentCoversPlan(payment, userId, type) {
  if (payment.traineeId === userId && type === 'FAMILY_MEMBERSHIP' && payment.membershipTypePurchased === type) return true;
  if (payment.familyMemberPlans?.length) return payment.familyMemberPlans.some(member => member.memberId === userId
    && (!member.participation || member.participation === 'INCLUDED')
    && familySelectedPlans(member).some(plan => plan.membershipType === type));
  return payment.traineeId === userId && payment.membershipTypePurchased === type;
}
/** @param {any[]} payments @param {string} userId */
export function traineePayments(payments, userId) {
  return uniquePayments(payments.filter(payment => payment.traineeId === userId));
}

/** @param {any} payment @param {any[]} discounts */
export function recordedDiscount(payment, discounts) {
  if (payment.discountCode !== undefined) return payment.discountCode;
  const ids = [payment.providerTransactionId, payment.providerSaleId, payment.paymentReference,
    String(payment.id || '').replace(/^payment-rivhit-/, '')].filter(Boolean);
  return discounts.find(code => code.usedByPaymentId && ids.includes(code.usedByPaymentId))?.code;
}

/** Reassign only family links. Never fabricate a payment or change a plan/status.
 * @param {any[]} users @param {string} userId @param {string} payerId
 */
export function assignTraineeFamily(users, userId, payerId) {
  const user = users.find(member => member.id === userId);
  if (!user || user.role !== 'TRAINEE') throw new Error('המתאמן לא נמצא.');
  if ((user.familyPayerId || (user.isFamilyPayer ? user.id : '')) === payerId) return users;
  if (user.isFamilyPayer && users.some(member => member.id !== user.id && member.familyId === user.familyId)) {
    throw new Error('לפני העברת ראש משפחה יש להעביר את האחריות על המשפחה למשלם אחר.');
  }
  const payer = payerId ? users.find(member => member.id === payerId && member.isFamilyPayer && member.familyId && member.role === 'TRAINEE') : null;
  if (payerId && (!payer || payer.id === userId)) throw new Error('יש לבחור משלם של משפחה קיימת.');
  const next = users.map(member => member.id === userId ? {
    ...member, familyId: payer?.familyId, familyName: payer?.familyName,
    familyPayerId: payer?.id, isFamilyPayer: false,
    familyMembersCount: undefined, familyMemberPlans: undefined,
    ...(payer ? {} : { familyPaymentPending: false,
      registrationPaymentPending: Boolean(member.registrationPaymentPending || (member.familyPaymentPending && member.membershipStatus !== 'ACTIVE')) }),
  } : member);
  if (payer && next.filter(member => member.familyId === payer.familyId).length > 6) throw new Error('ניתן לשייך עד שישה בני משפחה.');
  return next.map(member => {
    if (!member.isFamilyPayer || !member.familyId || ![user.familyId, payer?.familyId].includes(member.familyId)) return member;
    const family = next.filter(candidate => candidate.familyId === member.familyId);
    return { ...member, familyMembersCount: family.length, familyMemberPlans: family.map(candidate => ({
      ...(member.familyMemberPlans?.find(plan => plan.memberId === candidate.id) || {
        membershipType: candidate.membershipType || 'OPEN_GYM',
        participation: candidate.membershipStatus === 'ACTIVE' ? 'SKIP' : 'INCLUDED',
      }), memberId: candidate.id, memberName: candidate.name,
    })) };
  });
}
