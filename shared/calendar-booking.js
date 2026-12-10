import { membershipExpired, clubDate } from './membership-calendar.js';
import { membershipFrozenOn } from './freeze-access.js';
import { paymentPending } from './registration-status.js';
import { membershipTypesForAccess, recurringSessionBlocked } from './recurring-access.js';
import { hasIncludedOpenGymAccess } from './open-gym-access.js';
import { fitsSessionAge } from './youth-session.js';
import { isCancelledOccurrence } from './scheduled-occurrence.js';
import { personalStart } from './personal-booking.js';

const fail = message => { throw new Error(message); };
const groups = ['CORE_GROUPS', 'GROUP_MONTHLY', 'GROUP_ANNUAL', 'FAMILY_MEMBERSHIP', 'YOUTH_ONCE_WEEKLY', 'YOUTH_TWICE_WEEKLY', 'DEDICATED_GROUP_HALF_YEAR', 'WEIGHT_LOSS_HALF_YEAR', 'POSTPARTUM_HALF_YEAR'];
const equivalents = ['CORE_GROUPS', 'GROUP_MONTHLY', 'GROUP_ANNUAL', 'FAMILY_MEMBERSHIP'];
const dedicated = ['DEDICATED_GROUP_HALF_YEAR', 'WEIGHT_LOSS_HALF_YEAR', 'POSTPARTUM_HALF_YEAR'];
const minutes = value => { const [h, m] = value.trim().split(':').map(Number); return h * 60 + m; };
const range = item => item.timeSlot ? item.timeSlot.split('-').map(minutes) : [minutes(item.time), minutes(item.time) + item.durationMinutes];
const participating = (item, id) => (item.registeredUsers || []).includes(id) || (item.waitlistUsers || []).includes(id);

function resolveOccurrence(items, input) {
  const exact = items.find(item => item.id === input.sessionId);
  if (exact) {
    if (exact.date !== input.date) fail('מועד האימון השתנה. יש לרענן את היומן.');
    return exact;
  }
  // Accept only a projection of a real server template, never client-supplied
  // capacity, coach, membership restrictions, time or existing registrations.
  const date = input.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || new Date(`${date}T12:00Z`).toISOString().slice(0, 10) !== date) fail('מועד האימון אינו תקין.');
  const template = items.filter(item => ['WEEKLY_UNLIMITED', 'WEEKLY_UNTIL_DATE'].includes(item.recurringType)
    && `${item.seriesId || item.id}-${date}` === input.sessionId && item.date <= date
    && new Date(`${item.date}T12:00Z`).getUTCDay() === new Date(`${date}T12:00Z`).getUTCDay()
    && !(item.excludedDates || []).includes(date)
    && (item.recurringType !== 'WEEKLY_UNTIL_DATE' || item.recurringUntilDate >= date))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!template) fail('האימון אינו קיים או שמועדו השתנה. יש לרענן את היומן.');
  if (items.some(item => item.date === date && item.seriesId && item.seriesId === template.seriesId)) fail('מועד האימון השתנה. יש לרענן את היומן.');
  return { ...template, id: input.sessionId, seriesId: template.seriesId || template.id, date,
    registeredUsers: [], waitlistUsers: [], bookingOperations: [], bookingDebits: {} };
}

function validateBooking(payload, user, item, kind, now) {
  const today = clubDate(new Date(now));
  if (isCancelledOccurrence(item) || recurringSessionBlocked(user, item)) fail('האימון בוטל או שהמסלול אינו פעיל.');
  const time = item.timeSlot ? item.timeSlot.split('-')[0].trim() : item.time;
  if (!(personalStart({ date: item.date, time }) > now)) fail('האימון כבר התחיל או שמועדו אינו תקין.');
  if (user.registrationIncomplete || paymentPending(user)) fail('יש להשלים את הרישום והתשלום לפני הרשמה.');
  if (membershipFrozenOn(user, item.date) || user.cancellationEffectiveDate <= item.date) fail('המנוי מוקפא או מבוטל בתאריך האימון.');
  const payer = (payload.users || []).find(candidate => candidate.id === user.familyPayerId);
  const paid = candidate => candidate && (candidate.membershipStatus === 'ACTIVE' || candidate.offlinePaymentApproved)
    && !(candidate.cancellationEffectiveDate <= today);
  if (!paid(user) && !paid(payer)) fail('המנוי אינו פעיל או לא שולם.');
  if (membershipExpired(user.membershipExpiry ? user : payer, today)) fail('תוקף המנוי פג. יש לחדש לפני הרשמה.');
  const signed = Date.parse(user.healthDeclarationDate || '');
  const expiry = new Date(signed); expiry.setUTCFullYear(expiry.getUTCFullYear() + 1);
  if (!user.healthDeclarationSigned || !Number.isFinite(signed) || expiry.getTime() < now
    || ((user.healthDeclarationRequiresMedicalCertificate || Object.values(user.healthDeclarationAnswers || {}).includes('YES'))
      && !user.healthDeclarationMedicalCertificateApproved)) fail('נדרשת הצהרת בריאות בתוקף ואישור רפואי כנדרש.');
  const types = membershipTypesForAccess(user, today);
  let punch = false;
  if (kind === 'OPEN_GYM') {
    punch = !hasIncludedOpenGymAccess(types) && types.includes('OPEN_PUNCH_CARD');
    if (!hasIncludedOpenGymAccess(types) && !punch) fail('המסלול אינו כולל Open Gym.');
    const count = (payload.openGymSessions || []).filter(s => s.date === item.date && !isCancelledOccurrence(s) && participating(s, user.id)).length
      + (payload.attendanceLogs || []).filter(log => log.traineeId === user.id && log.type === 'OPEN_GYM' && log.unscheduled && log.date === item.date).length;
    if (count >= 2) fail('ניתן להירשם לעד שתי משבצות Open Gym ביום.');
  } else {
    const allowed = item.allowedMemberships || [];
    const explicit = allowed.some(type => types.includes(type));
    if (!types.some(type => groups.includes(type)) && !explicit) fail('האימון מצריך מנוי קבוצתי פעיל.');
    if (types.some(type => dedicated.includes(type)) && !allowed.some(type => dedicated.includes(type) && types.includes(type))) fail('האימון אינו שייך לקבוצה הייעודית שלך.');
    if (allowed.length && !explicit && !(allowed.some(type => equivalents.includes(type)) && types.some(type => equivalents.includes(type)))) fail('האימון אינו כלול במסלול שלך.');
    punch = user.membershipType === 'OPEN_PUNCH_CARD';
  }
  if (item.genderRestriction && item.genderRestriction !== 'ALL' && item.genderRestriction !== user.gender) fail('האימון אינו מתאים להגבלת המין.');
  if (!fitsSessionAge(item, user)) fail('האימון אינו מתאים להגבלת הגיל.');
  const [start, end] = range(item);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) fail('שעת האימון אינה תקינה.');
  for (const [collection, values] of [['SESSION', payload.sessions || []], ['OPEN_GYM', payload.openGymSessions || []]]) {
    if (values.some(other => !(collection === kind && other.id === item.id) && other.date === item.date
      && !isCancelledOccurrence(other) && (other.registeredUsers || []).includes(user.id)
      && range(other)[0] < end && start < range(other)[1])) fail('לא ניתן להירשם לאימונים חופפים.');
  }
  if (punch && !(Number(user.punchCardRemaining) > 0)) fail('אזלו הניקובים בכרטיסייה.');
  return punch;
}

// Pure reducer. The caller MUST commit with expectedRevision and re-evaluate on
// conflicts. Receipt and roster/card changes are written in the same transaction.
export function changeCalendarBooking(payload, actorId, input, now = Date.now()) {
  const user = (payload.users || []).find(candidate => candidate.id === actorId && candidate.role === 'TRAINEE');
  if (!user) fail('ההרשמה זמינה לחשבון מתאמן בלבד.');
  if (!['BOOK', 'CANCEL'].includes(input.action) || !['SESSION', 'OPEN_GYM'].includes(input.kind)
    || !/^[\w-]{8,100}$/.test(input.operationId || '') || typeof input.sessionId !== 'string' || input.sessionId.length > 200) fail('בקשת ההרשמה אינה תקינה.');
  const key = input.kind === 'OPEN_GYM' ? 'openGymSessions' : 'sessions';
  const items = payload[key] || [];
  const item = resolveOccurrence(items, input);
  if (item.isPersonalTraining || item.personalBooking) fail('אימון אישי יש לקבוע דרך הכרטיסייה האישית.');
  const receipts = item.bookingOperations || [];
  const receipt = receipts.find(op => op.actorId === actorId && op.id === input.operationId);
  if (receipt) {
    if (receipt.action !== input.action) fail('מזהה הפעולה כבר שימש לבקשה אחרת.');
    return { payload, receipt: { ...receipt, status: (item.registeredUsers || []).includes(actorId) ? 'REGISTERED'
      : (item.waitlistUsers || []).includes(actorId) ? 'WAITLISTED' : 'CANCELLED' } };
  }
  if (input.action === 'CANCEL' && input.confirmCancellation !== true) fail('יש לאשר במפורש את ביטול ההרשמה בחלון האישור. אם אינו מופיע, יש לרענן את האפליקציה.');
  let registered = [...new Set(item.registeredUsers || [])];
  let waiting = [...new Set(item.waitlistUsers || [])].filter(id => !registered.includes(id));
  const previous = receipts.filter(op => op.actorId === actorId).at(-1);
  const desiredAlreadyPresent = input.action === 'BOOK' ? participating(item, actorId) : !participating(item, actorId);
  if (!desiredAlreadyPresent && (previous?.id || undefined) !== input.expectedOperationId) fail('ההרשמה השתנתה ממכשיר אחר. יש לרענן את היומן לפני פעולה נוספת.');
  let users = payload.users, points = payload.blackPoints || [];
  const debits = { ...(item.bookingDebits || {}) };
  let status, promotedReceipt;
  if (input.action === 'BOOK') {
    if (registered.includes(actorId)) status = 'REGISTERED';
    else if (waiting.includes(actorId)) status = 'WAITLISTED';
    else {
      const punch = validateBooking(payload, user, item, input.kind, now);
      if (!Number.isInteger(item.maxParticipants) || item.maxParticipants < 1) fail('תפוסת האימון אינה תקינה.');
      if (registered.length >= item.maxParticipants) { waiting.push(actorId); status = 'WAITLISTED'; }
      else {
        registered.push(actorId); status = 'REGISTERED';
        if (punch) { users = users.map(u => u.id === actorId ? { ...u, punchCardRemaining: u.punchCardRemaining - 1 } : u); debits[actorId] = true; }
      }
    }
  } else {
    const wasRegistered = registered.includes(actorId);
    const start = personalStart({ date: item.date, time: item.time || item.timeSlot.split('-')[0].trim() });
    if (participating(item, actorId) && start <= now) fail('האימון כבר התחיל. יש לפנות למאמן לביטול.');
    const window = Number(payload.settings?.cancellationWindowHours ?? 2);
    const late = input.kind === 'SESSION' && wasRegistered && start - now < (Number.isFinite(window) ? window : 2) * 3600000;
    if (late) points = [{ id: `booking-${input.operationId}`, traineeId: actorId, traineeName: user.name,
      sessionId: item.id, sessionTitle: item.title, sessionDate: item.date, issuedDate: clubDate(new Date(now)),
      expiryDate: clubDate(new Date(now + 30 * 86400000)), status: 'ACTIVE', reason: 'ביטול אימון קבוצתי באיחור' }, ...points];
    if (wasRegistered && debits[actorId] && !late) users = users.map(u => u.id === actorId ? { ...u, punchCardRemaining: Number(u.punchCardRemaining || 0) + 1 } : u);
    delete debits[actorId];
    registered = registered.filter(id => id !== actorId); waiting = waiting.filter(id => id !== actorId);
    // Promote only a currently eligible waiter, debit once, and retain blocked
    // waiters for staff review rather than silently discarding their reservation.
    if (wasRegistered && !isCancelledOccurrence(item)) {
      for (const candidateId of waiting) {
        const candidate = users.find(u => u.id === candidateId);
        try {
          const eligibilityPayload = { ...payload, users, [key]: items.map(s => s.id === item.id ? { ...s, waitlistUsers: s.waitlistUsers.filter(id => id !== candidateId), registeredUsers: registered } : s) };
          const punch = validateBooking(eligibilityPayload, candidate, item, input.kind, now);
          registered.push(candidateId); waiting = waiting.filter(id => id !== candidateId);
          if (punch) { users = users.map(u => u.id === candidateId ? { ...u, punchCardRemaining: u.punchCardRemaining - 1 } : u); debits[candidateId] = true; }
          promotedReceipt = { id: `${input.operationId}-promoted`, actorId: candidateId, action: 'PROMOTE', status: 'REGISTERED', at: new Date(now).toISOString() };
          break;
        } catch { /* no entitlement change or lost waitlist entry */ }
      }
    }
    status = late ? 'CANCELLED_LATE' : 'CANCELLED';
  }
  const nextReceipt = { id: input.operationId, actorId, action: input.action, status, at: new Date(now).toISOString(),
    ...(input.action === 'CANCEL' ? { confirmation: 'USER_CONFIRMED' } : {}) };
  const updated = { ...item, registeredUsers: registered, waitlistUsers: waiting, bookingDebits: debits,
    bookingOperations: [...receipts, ...(promotedReceipt ? [promotedReceipt] : []), nextReceipt] };
  if (points !== payload.blackPoints && points.filter(p => p.traineeId === actorId && p.status === 'ACTIVE').length >= Number(payload.settings?.maxBlackPointsBeforePriorityDrop || 3)) {
    users = users.map(u => u.id === actorId ? { ...u, priorityScore: 50 } : u);
  }
  users = users.map(user => {
    const before = payload.users.find(u => u.id === user.id);
    return user.punchCardRemaining !== before?.punchCardRemaining || user.priorityScore !== before?.priorityScore
      ? { ...user, calendarBookingBalanceVersion: input.operationId } : user;
  });
  return { receipt: nextReceipt, payload: { ...payload, users, blackPoints: points,
    [key]: items.some(s => s.id === item.id) ? items.map(s => s.id === item.id ? updated : s) : [...items, updated] } };
}

// A legacy whole-state save is not an explicit cancellation. Once an actor has
// used the authoritative API, only that API may change their roster membership.
export const calendarBookingBaseline = payload => Object.fromEntries(['sessions', 'openGymSessions'].map(key =>
  [key, Object.fromEntries((payload?.[key] || []).map(item => [item.id, item.bookingOperations?.at(-1)?.id || null]))]));

export function preserveCalendarBookings(current, incoming, staffBaseline) {
  const result = { ...incoming };
  result.users = (incoming.users || []).map(user => {
    const before = (current.users || []).find(u => u.id === user.id);
    const stale = before?.calendarBookingBalanceVersion && before.calendarBookingBalanceVersion !== user.calendarBookingBalanceVersion;
    return { ...user, calendarBookingBalanceVersion: before?.calendarBookingBalanceVersion,
      ...(stale ? { punchCardRemaining: before.punchCardRemaining, priorityScore: before.priorityScore } : {}) };
  });
  const requestedPoints = incoming.blackPoints || [];
  const protectedPoints = (current.blackPoints || []).filter(p => String(p.id).startsWith('booking-'));
  result.blackPoints = [...requestedPoints.filter(p => !String(p.id).startsWith('booking-') || protectedPoints.some(existing => existing.id === p.id)),
    ...protectedPoints.filter(p => !requestedPoints.some(existing => existing.id === p.id))];
  for (const key of ['sessions', 'openGymSessions']) {
    const old = current[key] || [], requested = incoming[key] || [];
    const protect = (before, next) => {
      const protectedIds = new Set((before.bookingOperations || []).map(op => op.actorId));
      if (!protectedIds.size) return { ...next, bookingOperations: undefined, bookingDebits: undefined };
      return { ...next, bookingOperations: before.bookingOperations, bookingDebits: before.bookingDebits,
        excludedDates: [...new Set([...(before.excludedDates || []), ...(next.excludedDates || [])])],
        ...Object.fromEntries(['registeredUsers', 'waitlistUsers'].map(list => [list,
          [...new Set([...(next[list] || []).filter(id => !protectedIds.has(id)), ...(before[list] || []).filter(id => protectedIds.has(id))])]])) };
    };
    result[key] = requested.map(item => protect(old.find(s => s.id === item.id) || {}, item));
    // Missing entities in a stale snapshot cannot delete confirmed registrations.
    result[key].push(...old.filter(item => item.bookingOperations?.length && !requested.some(s => s.id === item.id)).map(item => {
      // A staff deletion based on the exact roster generation is intentional.
      // Keep a cancelled historical record, not an active resurrected workout.
      // A missing/stale baseline (legacy tab) cannot cancel new registrations.
      if (staffBaseline?.[key]?.[item.id] !== item.bookingOperations.at(-1).id) return item;
      return { ...item, excludedDates: [...new Set([...(item.excludedDates || []), item.date])], recurringType: 'NONE' };
    }));
  }
  return result;
}
