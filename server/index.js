import {teamRead} from './team-read.js';
import {remoteAgents} from './remote-agents.js';
import { connectPilot } from './connect-pilot.js';
import { connectRoute } from './connect-read.js';
import { handleWorkoutAi, resolveOpenAiApiKey } from './workout-ai.js';
import { CALENDAR_VIEWER, viewerRouteAllowed, calendarViewerPayload } from './calendar-viewer.js';
import {changedAccountUsers} from './account-identity-sync.js';
import {withRequestTiming,measureRequestStage} from './request-timing.js';
import { dispatchStateChangePushes, isPushConfigured, sendPushToUsers, validatePushSubscription } from './push.js';
import { appendUserChangeMessages } from './user-change-messages.js';
import { recoverUsersFromAccounts } from './user-recovery.js';
import { familyPurchaseIdentity, repairPaidFamilyOwners } from './family-purchase.js';
import { calendarTerm, clubDate, repairCalendarMemberships } from '../shared/membership-calendar.js';
import { recurringPlan, recurringSchedule, recurringReceipt, recurringEvent, familyRecurringSelections } from '../shared/recurring-billing.js';
import { applyRecurringMembershipEvent, rivhitChargeDate } from '../shared/recurring-membership-events.js';
import { prepareRecurringIdSync, recurringId } from './recurring-id-sync.js';
import { cardUpdateEnabled, cardUpdateOptions, cardUpdateRequiresRetryConsent, updateRecurringCard } from './recurring-card-update.js';
import { discoverTodayRecurring, publicRecovery } from './bulk-recurring-recovery.js';
import { discoverApprovedSetup } from './recurring-setup-discovery.js';
import { continuationSale, unavailableContinuationSale, checkNoActiveContinuation, hasProviderValue, hasContinuationCardEvidence } from './checkout-continuation.js';
import { checkoutPreflightTarget, publicCheckoutPreflight } from './checkout-preflight.js';
import { autoReleaseUndispatched, canRestartUndispatched, ownedRecoveryCheckouts, recoveryItems } from './checkout-recovery.js';
import { checkStuckCheckout, releaseStuckCheckout } from './stuck-checkout-release.js';
import { openRecurringCheckout, readRecurringContinuation, saveRecurringContinuation, updateRecurringCheckout, releaseUndispatchedRecurringCheckout } from './recurring-checkout.js';
import { familySplitLines, groupFamilyRecurringLines, groupedReceiptPlans, publicFamilySplit, changeFamilySplit, hasUnresolvedSplitDispatch, rebaseFamilySplitSelection } from './family-split.js';
import { familyCreditQuote, validateFamilySelection } from './family-credit.js';
import { openGroupUpgradeQuote } from './open-group-upgrade.js';
import { recoverFamilyCredit } from './family-credit-recovery.js';
import { familyPlanAmount } from '../shared/family-pricing.js';
import { familySelectedPlans, familyPurchaseBenefits } from '../shared/family-multiple-plans.js';
import { invoiceCustomerName, hasFullPersonName } from '../shared/person-name.js';
import { prepareFamilyPayerTransfer } from '../shared/family-payer-transfer.js';
import { transferFingerprint, inspectFamilyPayerTransfer } from './family-payer-transfer.js';
import { changePersonalBooking } from '../shared/personal-booking.js';
import { changeCalendarBooking, preserveCalendarBookings } from '../shared/calendar-booking.js';
import { bookingHistoryFromPayload, publicBookingEvent, bookingMutationTargets } from '../shared/booking-ledger.js';
import { repeatedMonthlyPayments, repeatedPaymentMessage } from '../shared/monthly-payment-warning.js';
import { invalidYouthPurchase } from '../shared/youth-plan.js';
import { assertWorkoutProgramWrite, workoutProgramCollections } from '../shared/workout-program-sync.js';
import { clubArrivalChoices, recordClubArrival, clubArrivalResult, recordClubScan } from '../shared/club-check-in.js';
import { COACH_EXCEPTION_PREFIX, createCoachArrivalApproval, recordHistoricalCoachArrival, recordCoachExceptionScan, redeemCoachArrivalApproval, coachArrivalResult } from '../shared/coach-exception-arrival.js';
import { unpaidRegistration, completedLegacyRegistration } from '../shared/registration-status.js';
import { deleteClubUser, removeDeletedUserData } from '../shared/user-deletion.js';
const deletionAttempts = new Map();
const checkoutReleaseAttempts = new Map();
import {
  createPhoneVerificationToken,
  normalizeIsraeliMobile,
  requestPhoneCode,
  verifyPhoneCode,
  verifyPhoneVerificationToken
} from './sms-auth.js';
import {
  accountFromUser,
  clearSessionCookie,
  createAuthenticatedSession,
  getAuthenticatedSession,
  isValidEmail,
  mergePayloadForUser,
  normalizeLogin,
  normalizePhone,
  payloadForUser,
  hashPassword,
  stripCredentials,
  verifyPassword
} from './auth.js';
import { invoiceDescription } from '../shared/invoice-description.js';
import { purchaseBreakdown } from './purchase-breakdown.js';
import { reviewMedicalCertificate } from './medical-certificate.js';
import { pendingMedicalReview } from '../shared/medical-certificate.js';
import { queueAnnouncement, queueAnnouncementSmsTest } from './announcement-sms.js';
import { preservePaidWorkoutPlan } from '../shared/workout-gym-access.js';
import { updateExerciseWorkingValues } from '../shared/exercise-working-values.js';
import { sameProviderPayment } from '../shared/payment-ledger.js';
import { financeSyncTasks } from './finance-reconciliation.js';
import {auditTasks,inspectMandate} from './contract-audit.js';
import {recordRecurringHistoryIssue,clearVerifiedHistoryIssue} from './recurring-history-issue.js';
import {saveMembershipFreeze,saveMembershipCancellation,saveFreezeCancellation,previewFreezeBilling} from './membership-freeze.js';
import {preserveFreezeFields} from '../shared/membership-freeze.js';
import {membershipFrozenOn} from '../shared/freeze-access.js';

const RIVHIT_TEST_BASE_URL = 'https://testicredit.rivhit.co.il/API/PaymentPageRequest.svc';
const RIVHIT_PRODUCTION_BASE_URL = 'https://icredit.rivhit.co.il/API/PaymentPageRequest.svc';
const liveDisplayState = { program: null, demoProgram: null, demoSchedule: [], commands: new Map(), statuses: new Map() };
const DEMO_DISPLAY_CLUB_ID = 'baly-wellness-pages-demo';
const DEMO_DISPLAY_SCHEDULE_ID = `${DEMO_DISPLAY_CLUB_ID}:schedule`;

const israelClockParts = date => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
}).formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));

const timelineMinute = (date, time) => {
  const dateMatch = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = String(time || '').match(/^(\d{2}):(\d{2})/);
  if (!dateMatch || !timeMatch) return Number.NaN;
  return Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]), Number(timeMatch[1]), Number(timeMatch[2])) / 60000;
};

const israelTimelineMinute = (now = new Date()) => {
  const parts = israelClockParts(now);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 60000;
};

const parseWorkoutDisplaySeconds = (value, fallback) => {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return /min|דק/i.test(String(value || '')) ? parsed * 60 : parsed;
};

const personalPlanDisplayProgram = (plan, session) => {
  const mode = plan.mode || 'LINEAR';
  const subgroupCount = mode === 'ROTATING_GROUPS' ? Math.max(2, Number(plan.subgroupCount) || 3) : 1;
  const exercises = (plan.exercises || []).map((exercise, index) => ({
    ...exercise,
    stationNumber: mode === 'ROTATING_GROUPS' ? Number(exercise.stationNumber) || (index % subgroupCount) + 1 : undefined,
    workSeconds: plan.effortMetric === 'REPS' ? 0 : parseWorkoutDisplaySeconds(exercise.workDuration, plan.defaultWorkSeconds ?? 45),
    restSeconds: plan.effortMetric === 'REPS' ? 0 : parseWorkoutDisplaySeconds(exercise.restDuration, plan.defaultRestSeconds ?? 60),
    rounds: Math.max(1, Number(plan.roundsPerStation) || Number(exercise.sets) || 1)
  }));
  return {
    id: `personal-display-${plan.id}`,
    sessionId: session.id,
    sessionDate: session.date,
    sessionTime: session.time,
    groupName: session.demoTraineeName || session.title || 'אימון אישי',
    title: plan.title || 'תוכנית אימון אישית',
    description: `תוכנית אישית בהנחיית ${plan.coachName || session.coachName || ''}`,
    coachId: plan.coachId || session.coachId,
    coachName: plan.coachName || session.coachName,
    mode,
    exercises: mode === 'LINEAR' ? exercises : [],
    stations: mode === 'ROTATING_GROUPS' ? Array.from({ length: subgroupCount }, (_, index) => ({
      id: `personal-station-${plan.id}-${index + 1}`,
      name: `תחנה ${index + 1}`,
      exercises: exercises.filter(exercise => exercise.stationNumber === index + 1)
    })) : [],
    participantGroupNames: mode === 'ROTATING_GROUPS' ? Array.from({ length: subgroupCount }, (_, index) => `קבוצה ${index + 1}`) : undefined,
    roundsPerStation: Math.max(1, Number(plan.roundsPerStation) || 3),
    transitionSeconds: Math.max(0, Number(plan.transitionSeconds) || 0),
    defaultWorkSeconds: plan.effortMetric === 'REPS' ? 0 : plan.defaultWorkSeconds ?? 45,
    defaultRestSeconds: plan.effortMetric === 'REPS' ? 0 : plan.defaultRestSeconds ?? 60,
    effortMetric: plan.effortMetric || 'TIME',
    defaultRepetitions: plan.defaultRepetitions,
    preparationSeconds: 10,
    status: 'PUBLISHED',
    createdAt: plan.lastUpdated || session.date,
    updatedAt: plan.lastUpdated || session.date,
    publishedAt: plan.lastUpdated || session.date
  };
};

export const findScheduledLiveDisplayCandidate = (payload, now = new Date()) => {
  const sessions = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const groupPrograms = Array.isArray(payload?.groupWorkoutPrograms) ? payload.groupWorkoutPrograms : [];
  const personalPrograms = (Array.isArray(payload?.workoutPlans) ? payload.workoutPlans : [])
    .filter(plan => plan?.id && plan.sessionId && Array.isArray(plan.exercises) && plan.exercises.length > 0)
    .map(plan => {
      const session = sessions.find(item => item.id === plan.sessionId && item.isPersonalTraining);
      return session ? personalPlanDisplayProgram(plan, session) : undefined;
    })
    .filter(Boolean);
  const programs = [...groupPrograms, ...personalPrograms];
  const currentMinute = israelTimelineMinute(now);
  return programs
    .filter(program => program?.id && program.status === 'PUBLISHED' && (program.sessionId || (program.sessionDate && program.sessionTime)))
    .map(program => {
      const session = sessions.find(item => item.id === program.sessionId);
      const startMinute = timelineMinute(program.sessionDate || session?.date, program.sessionTime || session?.time);
      return { program, startMinute, durationMinutes: Math.max(1, Number(session?.durationMinutes) || 180) };
    })
    .filter(item => Number.isFinite(item.startMinute) && currentMinute >= item.startMinute && currentMinute < item.startMinute + item.durationMinutes)
    .sort((a, b) => b.startMinute - a.startMinute || String(b.program.updatedAt || '').localeCompare(String(a.program.updatedAt || '')))[0];
};

export const findScheduledLiveDisplayProgram = (payload, now = new Date()) =>
  findScheduledLiveDisplayCandidate(payload, now)?.program;

export const shouldPromoteScheduledDisplay = (candidate, activeProgram) => {
  if (!candidate?.program) return false;
  if (!activeProgram) return true;
  const sameProgram = candidate.program.id === activeProgram.id
    && candidate.program.updatedAt === activeProgram.updatedAt;
  if (sameProgram) return false;
  if (activeProgram.displayActivation === 'MANUAL'
    && Number(activeProgram.displayActivatedMinute) >= candidate.startMinute) return false;
  return true;
};

const displayRevision = prefix => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const manuallyActivatedProgram = program => ({
  ...program,
  displayRevision: displayRevision('manual'),
  displayActivation: 'MANUAL',
  displayActivatedMinute: israelTimelineMinute()
});
const scheduledActivatedProgram = candidate => ({
  ...candidate.program,
  displayRevision: `schedule-${candidate.program.id}-${candidate.program.updatedAt || ''}-${candidate.startMinute}`,
  displayActivation: 'SCHEDULED',
  displayActivatedMinute: candidate.startMinute
});

const displays = new WeakMap();
const remoteReads = new WeakMap();
function displaySlot(store, clubId) {
  let clubs = displays.get(store);
  if (!clubs) displays.set(store, clubs = new Map());
  if (!clubs.has(clubId)) clubs.set(clubId, {});
  return clubs.get(clubId);
}

// Serialize manual changes behind schedule promotion; concurrent TVs share one read.
export async function readClubDisplay(store, clubId, now = new Date(), manual) {
  const slot = displaySlot(store, clubId);
  const previous = slot.pending;
  if (!manual && previous) return previous;
  const minute = Math.floor(now.getTime()/60000);
  if (!manual && slot.minute === minute && now.getTime() >= slot.at && now.getTime()-slot.at < 900) return slot.program;
  const pending = (async () => {
    if (manual) {
      await previous?.catch(() => undefined);
      await store.setActiveProgram(clubId, manual);
      slot.at = undefined;
      return manual;
    }
    const state = store.getDisplaySchedule
      ? await store.getDisplaySchedule(clubId, slot.revision)
      : await store.getClubState?.(clubId);
    if (!state?.unchanged) {
      slot.payload = state?.payload;
      slot.revision = state?.revision;
    }
    // Time may change even if the schedule revision is identical.
    const candidate = findScheduledLiveDisplayCandidate(slot.payload, now);
    let program = await store.getActiveProgram(clubId);
    if (shouldPromoteScheduledDisplay(candidate, program)) {
      program = scheduledActivatedProgram(candidate);
      await store.setActiveProgram(clubId, program);
    }
    Object.assign(slot,{minute,at:now.getTime(),program});
    return program;
  })();
  slot.pending = pending;
  try { return await pending; } finally { if (slot.pending === pending) slot.pending = null; }
}

const scheduledDemoProgram = async env => {
  const envelope = env.STATE_STORE
    ? await env.STATE_STORE.getActiveProgram(DEMO_DISPLAY_SCHEDULE_ID)
    : { programs: liveDisplayState.demoSchedule };
  return findScheduledLiveDisplayCandidate({ groupWorkoutPrograms: envelope?.programs || [] });
};

const membershipPrices = {
  OPEN_GYM: 280,
  NUTRITION_COACHING: 350,
  WORKOUT_COACHING: 350,
  OPEN_GYM_WITH_PLAN: 450,
  CORE_GROUPS: 500,
  DUO_TRAINING: 350,
  YOUTH_TWICE_WEEKLY: 500,
  YOUTH_ONCE_WEEKLY: 300,
  DEDICATED_GROUP_HALF_YEAR: 3600,
  FAMILY_MEMBERSHIP: 900,
  GROUP_MONTHLY: 600,
  GROUP_ANNUAL: 500,
  OPEN_MONTHLY: 300,
  OPEN_ANNUAL: 250,
  OPEN_PUNCH_CARD: 400,
  PERSONAL_TRAINING: 200,
  NUTRITION_PLAN: 200,
  WORKOUT_PLAN: 150,
  WEIGHT_LOSS_HALF_YEAR: 1800,
  POSTPARTUM_HALF_YEAR: 1800
};

const membershipLabels = {
  OPEN_GYM: 'Open Gym',
  NUTRITION_COACHING: 'תוכנית תזונה + ליווי אישי',
  WORKOUT_COACHING: 'תוכנית אימון + ליווי אישי',
  OPEN_GYM_WITH_PLAN: 'Open Gym + תוכנית',
  CORE_GROUPS: 'קבוצות (ליבה)',
  DUO_TRAINING: 'אימון זוגי',
  YOUTH_TWICE_WEEKLY: 'נוער – פעמיים בשבוע',
  YOUTH_ONCE_WEEKLY: 'נוער – פעם בשבוע',
  DEDICATED_GROUP_HALF_YEAR: 'קבוצה ייעודית – חצי שנתי',
  FAMILY_MEMBERSHIP: 'מנוי משפחתי',
  GROUP_MONTHLY: 'קבוצתי חודשי – ₪600 לחודש',
  GROUP_ANNUAL: 'קבוצתי שנתי – הוראת קבע חודשית ל־12 חודשים',
  OPEN_MONTHLY: 'Open Gym חודשי',
  OPEN_ANNUAL: 'Open Gym שנתי',
  OPEN_PUNCH_CARD: 'כרטיסיית Open Gym',
  PERSONAL_TRAINING: 'אימון אישי',
  NUTRITION_PLAN: 'תוכנית תזונה',
  WORKOUT_PLAN: 'תוכנית אימון אישית',
  WEIGHT_LOSS_HALF_YEAR: 'קבוצת הרזיה – חצי שנתי',
  POSTPARTUM_HALF_YEAR: 'נשים אחרי לידה – חצי שנתי'
};

const trainingCardVariants = {
  PERSONAL_1: { amount: 200, label: 'אימון אישי בודד', membershipType: 'PERSONAL_TRAINING' },
  PERSONAL_4: { amount: 800, label: 'כרטיסיית 4 אימונים אישיים', membershipType: 'PERSONAL_TRAINING' },
  PERSONAL_8: { amount: 1600, label: 'כרטיסיית 8 אימונים אישיים', membershipType: 'PERSONAL_TRAINING' },
  PERSONAL_12: { amount: 2400, label: 'כרטיסיית 12 אימונים אישיים', membershipType: 'PERSONAL_TRAINING' },
  DUO_1: { amount: 350, label: 'אימון זוגי בודד', membershipType: 'DUO_TRAINING' },
  DUO_4: { amount: 1400, label: 'כרטיסיית 4 אימונים זוגיים', membershipType: 'DUO_TRAINING' },
  DUO_8: { amount: 2800, label: 'כרטיסיית 8 אימונים זוגיים', membershipType: 'DUO_TRAINING' },
  DUO_12: { amount: 4200, label: 'כרטיסיית 12 אימונים זוגיים', membershipType: 'DUO_TRAINING' }
};

const familyPrices = { 2: 900, 3: 1350, 4: 1800, 5: 2250, 6: 2700 };
const familyMonthlyPricePerMember = 550;

const normalizeDiscountCode = value => String(value || '').trim().toUpperCase();

const findAvailableDiscount = (availableDiscountCodes, rawCode) => {
  const code = normalizeDiscountCode(rawCode);
  if (!code) return null;
  const discount = (Array.isArray(availableDiscountCodes) ? availableDiscountCodes : [])
    .find(candidate => normalizeDiscountCode(candidate?.code) === code);
  if (!discount) throw new Error('INVALID_DISCOUNT');
  if (discount.isSingleUse && (discount.reservedFamilySplitId || discount.reservedRecurringOrderId)) throw new Error('DISCOUNT_ALREADY_USED');
  if (discount.isSingleUse && discount.isUsed) throw new Error('DISCOUNT_ALREADY_USED');
  const percent = Number(discount.discountPercent || 0);
  const fixedAmount = Number(discount.discountAmount || 0);
  if ((!Number.isFinite(percent) || percent < 0 || percent > 100)
    || (!Number.isFinite(fixedAmount) || fixedAmount < 0)
    || (percent <= 0 && fixedAmount <= 0)) throw new Error('INVALID_DISCOUNT');
  return { ...discount, code, discountPercent: percent, discountAmount: fixedAmount };
};

const applyDiscount = (amount, discountCode, availableDiscountCodes = []) => {
  const discount = findAvailableDiscount(availableDiscountCodes, discountCode);
  if (!discount) return amount;
  return discount.discountPercent > 0
    ? Math.max(0, Math.round(amount * (1 - discount.discountPercent / 100)))
    : Math.max(0, amount - discount.discountAmount);
};

const normalizedBillingPeriod = plan => {
  const allowed = new Set(['ONE_TIME', 'MONTHLY', 'THREE_MONTHS', 'SIX_MONTHS', 'ANNUAL', 'SESSION_PACK', 'MONTHLY_ANNUAL_COMMITMENT']);
  if (allowed.has(plan?.billingPeriod)) return plan.billingPeriod;
  if (plan?.priceUnit === 'MONTH') return 'MONTHLY';
  if (plan?.priceUnit === 'SESSION') return 'SESSION_PACK';
  return 'ONE_TIME';
};

const planTermMonths = period => ({ MONTHLY: 1, THREE_MONTHS: 3, SIX_MONTHS: 6, ANNUAL: 12, MONTHLY_ANNUAL_COMMITMENT: 12 }[period] || 1);

const configuredPlan = (catalog, membershipType) => Array.isArray(catalog)
  ? catalog.find(plan => plan?.id === membershipType && plan.active !== false)
  : undefined;

const planPrice = (membershipType, catalog) => {
  const plan = configuredPlan(catalog, membershipType);
  if (Array.isArray(catalog) && catalog.length > 0 && !plan) throw new Error('INVALID_MEMBERSHIP');
  const price = plan ? Number(plan.price) : Number(membershipPrices[membershipType]);
  if (!Number.isFinite(price) || price <= 0) throw new Error('INVALID_MEMBERSHIP');
  return { plan, price };
};

const normalizeFamilyPlans = (plans, catalog) => {
  if (!Array.isArray(plans)) return [];
  return plans.map((plan, index) => {
    const participation = plan?.participation || 'INCLUDED';
    if (!['INCLUDED', 'NOT_STARTED', 'SKIP', 'FROZEN'].includes(participation)) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
    const membershipType = String(plan?.membershipType || '');
    if (participation === 'INCLUDED') {
      if (membershipType === 'FAMILY_MEMBERSHIP') throw new Error('INVALID_FAMILY_MEMBER_PLAN');
      planPrice(membershipType, catalog);
    }
    const isTraining = membershipType === 'PERSONAL_TRAINING' || membershipType === 'DUO_TRAINING';
    const trainingSessionsCount = isTraining ? Math.max(1, Math.min(50, Math.round(Number(plan?.trainingSessionsCount || 1)))) : undefined;
    if (plan.additionalPlans !== undefined && (!Array.isArray(plan.additionalPlans) || plan.additionalPlans.length > 20)) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
    const additionalPlans = participation === 'INCLUDED' ? (plan.additionalPlans || []).map(item => {
      const type = String(item?.membershipType || '');
      const configured = planPrice(type, catalog).plan;
      if (configured ? configured.category !== 'ADD_ON' : !['WORKOUT_COACHING', 'WORKOUT_PLAN', 'NUTRITION_COACHING', 'NUTRITION_PLAN', 'PERSONAL_TRAINING', 'DUO_TRAINING'].includes(type)) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
      const count = ['PERSONAL_TRAINING', 'DUO_TRAINING'].includes(type) ? Number(item.trainingSessionsCount || 1) : undefined;
      if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 50)) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
      return { membershipType: type, trainingSessionsCount: count };
    }) : [];
    if (new Set([membershipType, ...additionalPlans.map(item => item.membershipType)]).size !== additionalPlans.length + 1) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
    return {
      memberId: plan?.memberId ? String(plan.memberId).slice(0, 100) : undefined,
      memberName: String(plan?.memberName || `בן משפחה ${index + 1}`).slice(0, 100),
      membershipType,
      participation,
      trainingSessionsCount,
      ...(additionalPlans.length ? { additionalPlans } : {})
    };
  });
};

const resolvePurchase = (body, catalog = [], availableDiscountCodes = []) => {
  if (body.individualSelections !== undefined) {
    // Chat checkout uses the same basket shape for a single plan and additions.
    // Keep server-owned pricing/validation even when there is just one line.
    if (!['PRIMARY', 'ADDON'].includes(body.mode) || !Array.isArray(body.individualSelections) || body.individualSelections.length < 1 || body.individualSelections.length > 21
      || body.individualSelections[0]?.membershipType !== body.membershipType) throw new Error('INVALID_MEMBERSHIP');
    const [primary, ...additions] = body.individualSelections;
    const familyMemberPlans = normalizeFamilyPlans([{ ...primary, memberId: body.userId, additionalPlans: additions }], catalog);
    // An add-on basket must never smuggle a primary subscription into an
    // ADDON purchase. Every line remains an addition when approval is applied.
    if (body.mode === 'ADDON' && body.individualSelections.some(selection => {
      const plan = planPrice(selection.membershipType, catalog).plan;
      return plan ? plan.category !== 'ADD_ON' : !['WORKOUT_COACHING', 'WORKOUT_PLAN', 'NUTRITION_COACHING', 'NUTRITION_PLAN', 'PERSONAL_TRAINING', 'DUO_TRAINING'].includes(selection.membershipType);
    })) throw new Error('INVALID_MEMBERSHIP');
    return { individual: true, familyMemberPlans, recurring: familyRecurringSelections(familyMemberPlans, catalog).length > 0 };
  }
  if (body.familyMembersCount || body.membershipType === 'FAMILY_MEMBERSHIP') {
    const count = Number(body.familyMembersCount);
    const mode = body.familyBillingMode || 'ANNUAL_BY_SIZE';
    if (!Number.isInteger(count) || count < 2 || count > 6 || body.membershipType !== 'FAMILY_MEMBERSHIP') throw new Error('INVALID_FAMILY_PLAN');
    let baseAmount;
    let label;
    let familyMemberPlans;
    if (mode === 'ANNUAL_BY_SIZE') {
      baseAmount = familyPrices[count];
      label = `משפחתי שנתי – ${count} מתאמנים`;
    } else if (mode === 'MONTHLY_PER_MEMBER') {
      baseAmount = count * familyMonthlyPricePerMember;
      label = `משפחתי חודשי – ${count} × ₪${familyMonthlyPricePerMember}`;
    } else if (mode === 'CUSTOM_COMBINED') {
      familyMemberPlans = normalizeFamilyPlans(body.familyMemberPlans, catalog);
      if (body.mode !== 'PRIMARY' && familyMemberPlans.some(plan => plan.participation !== 'INCLUDED')) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
      if (familyMemberPlans.length !== count) throw new Error('INVALID_FAMILY_MEMBER_COUNT');
      if (!familyMemberPlans.some(plan => plan.participation === 'INCLUDED')) throw new Error('INVALID_FAMILY_MEMBER_PLAN');
      baseAmount = familyMemberPlans.reduce((sum, plan) => sum + (plan.participation !== 'INCLUDED' ? 0 : familySelectedPlans(plan).reduce((memberSum, item) =>
        memberSum + familyPlanAmount(item.membershipType, planPrice(item.membershipType, catalog).price * (item.trainingSessionsCount || 1)), 0)), 0);
      label = `משפחתי מותאם – חיוב מאוחד עבור ${count} מתאמנים`;
    } else throw new Error('INVALID_FAMILY_BILLING_MODE');
    const familyRecurring = mode === 'ANNUAL_BY_SIZE' || familyRecurringSelections(familyMemberPlans, catalog).length > 0;
    return { baseAmount, amount: applyDiscount(baseAmount, body.discountCode, availableDiscountCodes), label, familyBillingMode: mode, familyMemberPlans, billingPeriod: mode === 'ANNUAL_BY_SIZE' ? 'MONTHLY_ANNUAL_COMMITMENT' : 'MONTHLY', termMonths: mode === 'ANNUAL_BY_SIZE' ? 12 : 1, recurring: familyRecurring, recurringRequired: familyRecurring, recurringMonths: familyRecurring ? 12 : 0 };
  }
  if (body.purchaseVariant) {
    const variant = trainingCardVariants[body.purchaseVariant];
    if (!variant || variant.membershipType !== body.membershipType) throw new Error('INVALID_VARIANT');
    const { plan, price } = planPrice(body.membershipType, catalog);
    const sessions = Number(String(body.purchaseVariant).split('_')[1]);
    const baseAmount = plan ? price * sessions : variant.amount;
    return { ...variant, baseAmount, amount: applyDiscount(baseAmount, body.discountCode, availableDiscountCodes), label: plan?.label || variant.label, billingPeriod: 'SESSION_PACK', includedSessions: sessions, termMonths: 1 };
  }
  const { plan, price } = planPrice(body.membershipType, catalog);
  const billingPeriod = normalizedBillingPeriod(plan);
  return {
    baseAmount: price,
    amount: applyDiscount(price, body.discountCode, availableDiscountCodes),
    label: plan?.label || membershipLabels[body.membershipType] || String(body.membershipType),
    billingPeriod,
    includedSessions: billingPeriod === 'SESSION_PACK' ? Math.max(1, Number(plan?.includedSessions) || 1) : undefined,
    termMonths: planTermMonths(billingPeriod),
    recurring: recurringPlan(plan),
    recurringRequired: plan?.paymentMode === 'RECURRING',
    recurringMonths: recurringPlan(plan) ? 12 : undefined
  };
};

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
});

const smsFailureResponse = (error, headers) => {
  if (error?.message === 'OTP_RATE_LIMITED') return json({ message: 'נשלחו יותר מדי קודים. יש להמתין לפני ניסיון נוסף.' }, 429, headers);
  if (error?.message === 'SMS_NOT_CONFIGURED') return json({ message: 'שירות ה-SMS עדיין לא הוגדר בשרת.' }, 503, headers);
  if (error?.message === 'SMS_PROVIDER_UNAVAILABLE') return json({ message: 'שליחת ה-SMS נכשלה. נסו שוב מאוחר יותר.' }, 502, headers);
  return null;
};

const landingMediaSlots = new Set(['hero', 'coaching','heroMobile','coachingMobile']);
const landingImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxLandingImageBytes = 800_000;

const configuredHosts = value => String(value || '')
  .split(',')
  .map(host => host.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0])
  .filter(Boolean);

const publicSurface = (request, env, url) => {
  const requestHost = String(request.headers.get('x-forwarded-host') || url.hostname).split(':')[0].toLowerCase();
  const landingHosts = configuredHosts(env.LANDING_DOMAIN);
  const isDevelopmentPreview = env.NODE_ENV !== 'production' && url.searchParams.get('surface') === 'landing';
  return landingHosts.includes(requestHost) || isDevelopmentPreview ? 'landing' : 'app';
};
const publicLandingPayload = async (request, env, url, clubId, settingsOverride) => {
  const surface = publicSurface(request, env, url);
  const settings = settingsOverride !== undefined ? settingsOverride : env.STATE_STORE?.getClubSettings
    ? await env.STATE_STORE.getClubSettings(clubId)
    : (await env.STATE_STORE?.getClubState(clubId))?.payload?.settings;
  const state = { payload: { settings } };
  const plans = Array.isArray(state?.payload?.settings?.membershipPlans)
    ? state.payload.settings.membershipPlans.filter(plan => plan?.active).map(plan => ({
      id: plan.id,
      label: plan.label,
      description: plan.description,
      price: plan.price,
      category: plan.category,
      active: true,
      priceUnit: plan.priceUnit,
      billingPeriod: plan.billingPeriod,
      paymentMode: plan.paymentMode,
      includedSessions: plan.includedSessions,
      supportsTrainingCard: Boolean(plan.supportsTrainingCard)
    }))
    : [];
  const media = env.STATE_STORE?.listLandingMedia
    ? await env.STATE_STORE.listLandingMedia(clubId)
    : [];
  const mediaBySlot = Object.fromEntries(media.map(item => [item.slot, item]));
  const imageUrl = slot => mediaBySlot[slot]
    ? `/api/public/landing-media/${slot}?v=${new Date(mediaBySlot[slot].updated_at).getTime()}`
    : null;
  const configuredBusiness = state?.payload?.settings?.businessDetails || {};
  return {
    surface,
    appUrl: env.PUBLIC_APP_URL || `${url.origin}/`,
    landingUrl: env.PUBLIC_LANDING_URL || (surface === 'landing' ? `${url.origin}/` : ''),
    plans,
    businessDetails: {
      legalName: configuredBusiness.legalName || 'BALY WELLNESS',
      registrationNumber: configuredBusiness.registrationNumber || '',
      managerName: configuredBusiness.managerName || 'רובי באלי',
      phone: configuredBusiness.phone || '054-6995885',
      email: configuredBusiness.email || '',
      address: configuredBusiness.address || 'מושב שילת'
    },
    images: {
      hero: imageUrl('hero'),
      coaching: imageUrl('coaching'),
      heroMobile: imageUrl('heroMobile'),
      coachingMobile: imageUrl('coachingMobile'),
      frames: Object.fromEntries(media.filter(m=>m.framing).map(m=>[m.slot,m.framing]))
    }
  };
};

const base64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encodePayload = value => base64Url(new TextEncoder().encode(JSON.stringify(value)));
const decodePayload = value => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)), char => char.charCodeAt(0))));

const sign = async (value, secret) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))));
};

const createSignedOrder = async (body, env, purchase) => {
  const { amount } = purchase;
  if (!['PRIMARY', 'ADDON', 'REGISTRATION'].includes(body.mode)) throw new Error('INVALID_MODE');
  const createdAt = new Date();
  const schedule = purchase.recurring ? recurringSchedule(createdAt) : null;
  const payload = encodePayload({
    o: crypto.randomUUID(),
    u: body.userId ? String(body.userId).slice(0, 100) : undefined,
    bu: purchase.beneficiaryId,
    bs: purchase.familySplitBatchId,
    bi: purchase.familySplitItemId,
    gp: purchase.groupLines,
    bd: purchase.breakdown,
    m: body.membershipType,
    d: body.mode,
    v: body.purchaseVariant || undefined,
    f: body.familyMembersCount || undefined,
    fn: body.familyName ? String(body.familyName).trim().slice(0, 100) : undefined,
    fm: purchase.familyBillingMode || undefined,
    fp: purchase.familyMemberPlans || undefined,
    c: purchase.discountCode || (body.discountCode ? String(body.discountCode).toUpperCase() : undefined),
    da: purchase.discountAmount,
    a: amount,
    fa: purchase.packageAmount,
    ca: purchase.creditAmount,
    cs: purchase.sourcePaymentId,
    ug: purchase.upgrade,
    pa: rivhitChargeAmount(amount, env),
    bp: purchase.billingPeriod,
    tm: purchase.termMonths,
    rr: purchase.recurring,
    rc: purchase.recurring ? 1 : undefined,
    re: schedule?.endsAt,
    rd: schedule?.billingDay,
    rs: schedule?.start,
    rm: purchase.recurringMonths,
    sc: purchase.includedSessions,
    t: createdAt.getTime()
  });
  return `${payload}.${await sign(payload, env.PAYMENT_SIGNING_SECRET)}`;
};

const verifySignedOrder = async (value, env, allowExpired = false) => {
  if (!value || typeof value !== 'string') throw new Error('INVALID_ORDER');
  const [payload, signature] = value.split('.');
  if (!payload || !signature || await sign(payload, env.PAYMENT_SIGNING_SECRET) !== signature) throw new Error('INVALID_SIGNATURE');
  const order = decodePayload(payload);
  const maximumAge = order.rr
    ? (Number(order.rm) > 0 ? (Number(order.rm) + 1) * 31 * 24 * 60 * 60 * 1000 : 10 * 366 * 24 * 60 * 60 * 1000)
    : 24 * 60 * 60 * 1000;
  if (!allowExpired && Date.now() - Number(order.t) > maximumAge) throw new Error('ORDER_EXPIRED');
  if (!Number.isFinite(Number(order.a)) || Number(order.a) <= 0 || !order.m) throw new Error('INVALID_AMOUNT');
  if (order.pa !== undefined && Number(order.pa) !== rivhitChargeAmount(Number(order.a), env)) throw new Error('INVALID_PROVIDER_AMOUNT');
  if (rivhitEnvironment(env) === 'production' && signedOrderChargeAmount(order) !== Number(order.a)) throw new Error('INVALID_PROVIDER_AMOUNT');
  if (!['PRIMARY', 'ADDON', 'REGISTRATION'].includes(order.d)) throw new Error('INVALID_MODE');
  return order;
};

const rivhitEnvironment = env => String(env.RIVHIT_ENVIRONMENT || 'test').trim().toLowerCase();
const rivhitBaseUrl = env => rivhitEnvironment(env) === 'production' ? RIVHIT_PRODUCTION_BASE_URL : RIVHIT_TEST_BASE_URL;
const rivhitChargeAmount = (purchaseAmount, env) => {
  const amount = Number(purchaseAmount);
  if (rivhitEnvironment(env) === 'production') return amount;
  const configured = Number(env.RIVHIT_TEST_CHARGE_AMOUNT || 1);
  if (!Number.isFinite(configured) || configured <= 0 || configured > 120) return 1;
  return Math.round(configured * 100) / 100;
};
const signedOrderChargeAmount = order => Number(order.pa === undefined ? order.a : order.pa);

const rivhitPost = async (path, body, env) => measureRequestStage(env,'provider',async () => {
  const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
  const response = await providerFetch(`${rivhitBaseUrl(env)}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const responseText = await response.text();
  let result = null;
  try { result = responseText ? JSON.parse(responseText) : null; }
  catch { /* A non-JSON upstream response is handled below without logging its body. */ }
  if (!result) {
    console.error('RIVHIT request unavailable', {
      operation: path.replace(/^\//, ''),
      environment: rivhitEnvironment(env),
      httpStatus: response.status,
      contentType: response.headers.get('content-type') || 'unknown',
      responseBytes: responseText.length
    });
    throw new Error('RIVHIT_UNAVAILABLE');
  }
  if (!response.ok) {
    console.warn('RIVHIT request rejected', {
      operation: path.replace(/^\//, ''),
      environment: rivhitEnvironment(env),
      httpStatus: response.status,
      providerStatus: rivhitValue(result, 'Status', 'status')
    });
  }
  return result;
});

export const recurringCustomerPost = (path, body, env) => {
  if (!['/RecurringSaleDetails', '/RecurringSaleUpdateCustomer'].includes(path)) throw new Error('NAME_SYNC_OPERATION_NOT_ALLOWED');
  const allowed = path === '/RecurringSaleDetails' ? ['RecurringSaleId'] : ['RecurringSaleId', 'CustomerFirstName', 'CustomerLastName'];
  if (!body || Object.keys(body).some(key => !allowed.includes(key)) || allowed.some(key => typeof body[key] !== 'string' || !body[key].trim())) throw new Error('NAME_SYNC_FIELDS_NOT_ALLOWED');
  requirePaymentEnv(env);
  const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
  return rivhitPost(path, body, { ...env, RIVHIT_FETCH: (url, options) => providerFetch(url, { ...options, signal: AbortSignal.timeout(8000) }) });
};

const createPaymentReference = async (order, privateSaleToken, publicSaleToken, env) => {
  const payload = encodePayload({ o: order, p: privateSaleToken, q: publicSaleToken, t: Date.now() });
  return `${payload}.${await sign(payload, env.PAYMENT_SIGNING_SECRET)}`;
};

const verifyPaymentReference = async (value, env, allowExpired = false) => {
  if (!value || typeof value !== 'string') throw new Error('INVALID_PAYMENT_REFERENCE');
  const [payload, signature] = value.split('.');
  if (!payload || !signature || await sign(payload, env.PAYMENT_SIGNING_SECRET) !== signature) throw new Error('INVALID_PAYMENT_REFERENCE');
  const reference = decodePayload(payload);
  if (!reference.o || !reference.p || (!allowExpired && Date.now() - Number(reference.t) > 24 * 60 * 60 * 1000)) throw new Error('PAYMENT_REFERENCE_EXPIRED');
  return reference;
};

const corsHeaders = (request, env) => {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.PAYMENT_ALLOWED_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean);
  return allowed.includes(origin) ? {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin'
  } : {};
};

const requirePaymentEnv = env => {
  if (!['test', 'production'].includes(rivhitEnvironment(env))) throw new Error('INVALID_RIVHIT_ENVIRONMENT');
  if (!env.RIVHIT_GROUP_PRIVATE_TOKEN || !env.PAYMENT_SIGNING_SECRET || !env.PUBLIC_APP_URL) {
    throw new Error('PAYMENT_NOT_CONFIGURED');
  }
};

const rivhitValue = (object, ...keys) => {
  for (const key of keys) if (object?.[key] !== undefined && object?.[key] !== null && object?.[key] !== '') return object[key];
  return undefined;
};

const getRivhitSale = async (privateSaleToken, env) => {
  const detailsResult = await rivhitPost('/SaleDetails', { SalePrivateToken: privateSaleToken }, env);
  const sale = Array.isArray(detailsResult.data) ? detailsResult.data[0] : (detailsResult.Data?.[0] || detailsResult.data || detailsResult);
  const saleId = rivhitValue(sale, 'SaleId', 'saleId');
  const amount = Number(rivhitValue(sale, 'TransactionAmount', 'TotalAmount', 'Amount', 'amount', 'totalAmount'));
  if (Number(detailsResult.Status) !== 0 || !sale || !saleId || !Number.isFinite(amount)) throw new Error('RIVHIT_PAYMENT_FAILED');
  return { sale, saleId: String(saleId), amount };
};

const verifyRivhitSale = async (saleId, amount, env, order = {}) => {
  const result = await rivhitPost('/Verify', {
    GroupPrivateToken: order.rc === 1 ? env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN : env.RIVHIT_GROUP_PRIVATE_TOKEN,
    SaleId: saleId,
    TotalAmount: amount
  }, env);
  if (String(result.Status || '').toUpperCase() !== 'VERIFIED') throw new Error('RIVHIT_PAYMENT_NOT_VERIFIED');
};

const verifiedRivhitPayment = async (paymentReference, env, allowExpired = false) => {
  const reference = await verifyPaymentReference(paymentReference, env, allowExpired);
  const order = await verifySignedOrder(reference.o, env, allowExpired);
  let { sale, saleId, amount } = await getRivhitSale(reference.p, env);
  if (order.rc === 1 && (!String(sale.RecurringId || sale.RecurringSaleId || '')
    || (sale.RecurringId || sale.RecurringSaleId) === '00000000-0000-0000-0000-000000000000')) {
    if (amount !== signedOrderChargeAmount(order)) throw new Error('AMOUNT_MISMATCH');
    throw new Error('RIVHIT_RECURRING_PENDING');
  }
  if (order.rc === 1 && !recurringEvent(sale).failed && !recurringEvent(sale).paid && env.STATE_STORE) {
    const state = await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness');
    const receipt = (state?.payload?.payments || []).find(payment => payment.traineeId === (order.gp ? order.u : order.bu || order.u)
      && payment.providerRecurringSaleId === recurringReceipt(sale).id && payment.recurringChargeNumber === 1 && payment.status === 'PAID');
    if (receipt?.providerSaleId) {
      const result = await rivhitPost('/SaleDetails', { SaleId: receipt.providerSaleId }, env);
      const charged = Array.isArray(result.data) ? result.data[0] : (result.Data?.[0] || result.data || result);
      if (Number(result.Status) !== 0 || charged?.SaleId !== receipt.providerSaleId
        || recurringReceipt(charged).id !== recurringReceipt(sale).id) throw new Error('INVALID_RECURRING_RECEIPT');
      sale = charged; saleId = charged.SaleId;
      amount = Number(rivhitValue(charged, 'TransactionAmount', 'Amount', 'TotalAmount'));
    }
  }
  const providerAmount = signedOrderChargeAmount(order);
  if (amount !== providerAmount) throw new Error('AMOUNT_MISMATCH');
  const recurring = order.rc === 1 ? recurringEvent(sale) : null;
  if (!recurring?.failed) await verifyRivhitSale(saleId, providerAmount, env, order);
  const cardNumber = String(rivhitValue(sale, 'TransactionCardNum', 'CardNum', 'CardNumber', 'cardNum', 'cardNumber') || '');
  return {
    order,
    payment: {
      paymentReference,
      saleId,
      transactionId: String(rivhitValue(sale, 'CustomerTransactionId', 'TransactionId', 'transactionId', 'SaleId', 'saleId') || saleId),
      recurringSaleId: recurring?.id || String(rivhitValue(sale, 'RecurringSaleId', 'recurringSaleId') || ''),
      recurringChargeNumber: recurring?.charge,
      recurringPending: recurring ? !recurring.paid : false,
      recurringFailed: Boolean(recurring?.failed), recurringFailureCode: recurring?.failureCode,
      providerChargeDate: rivhitChargeDate(sale),
      last4Digits: (cardNumber.match(/(\d{4})\D*$/) || [])[1]
    }
  };
};

const recurringFieldsFor = (purchase, order) => {
  return purchase.recurring ? recurringSchedule(new Date(order.t)).fields : { CreateRecurringSale: false };
};

const discoveryPostFor = env => (path, data) => {
  const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
  return rivhitPost(path, data, { ...env, RIVHIT_FETCH: (url, options) => providerFetch(url, { ...options,
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000) }) });
};

const verifyPaymentWithSetupDiscovery = async (paymentReference, env, allowExpired = false) => {
  try { return await verifiedRivhitPayment(paymentReference, env, allowExpired); }
  catch (error) {
    if (!['RIVHIT_RECURRING_PENDING', 'INVALID_RECURRING_RECEIPT', 'RIVHIT_PAYMENT_FAILED'].includes(error?.message)) throw error;
    const reference = await verifyPaymentReference(paymentReference, env, allowExpired);
    const order = await verifySignedOrder(reference.o, env, allowExpired);
    if (order.rc !== 1) throw error;
    try {
      const recovered = await discoverApprovedSetup(env, order, discoveryPostFor(env));
      if (recovered) return { ...recovered, payment: { ...recovered.payment, paymentReference } };
    } catch {
      // Provider errors and ambiguous results never turn into payment approval.
    }
    throw Object.assign(new Error('RIVHIT_RECURRING_PENDING'), { code: 'RIVHIT_RECURRING_PENDING' });
  }
};

const reserveRecurringCheckout = async (env, order) => {
  if (!env.STATE_STORE) throw new Error('RECURRING_STORAGE_REQUIRED');
  const clubId = env.CLUB_ID || 'baly-wellness';
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = await env.STATE_STORE.getClubState(clubId);
    if (!state) throw new Error('CLUB_STATE_MISSING');
    const reservations = state.payload.recurringCheckouts || [];
    if ((order.gp || [{ memberId: order.bu || order.u, membershipType: order.m }]).some(line =>
      openRecurringCheckout(state.payload, line.memberId, line.membershipType))) return false;
    const saved = await env.STATE_STORE.putClubState(clubId, { ...state.payload,
      recurringCheckouts: [...reservations, { orderId: order.o, userId: order.bu || order.u, membershipType: order.m, endsAt: order.re, dispatchedAt: new Date().toISOString(), orderSnapshot: order, stage: 'RESERVED' }]
    }, state.revision);
    if (!saved.conflict) return true;
  }
  throw new Error('PAYMENT_STATE_CONFLICT');
};

const paymentReturnUrl = (request, env) => {
  const stagingUrl = env.PAYMENT_STAGING_APP_URL ? new URL(env.PAYMENT_STAGING_APP_URL) : null;
  return stagingUrl && request.headers.get('Origin') === stagingUrl.origin ? stagingUrl.toString() : env.PUBLIC_APP_URL;
};

const getOrderFromWebhook = async (payload, env) => {
  const rawOrder = rivhitValue(payload, 'Custom1', 'custom1');
  if (!rawOrder) throw new Error('RIVHIT_WEBHOOK_ORDER_MISSING');
  return verifySignedOrder(String(rawOrder), env);
};

const verifyWebhookSale = async (payload, order, env) => {
  const saleId = String(rivhitValue(payload, 'SaleId', 'saleId') || '');
  const amount = Number(rivhitValue(payload, 'TransactionAmount', 'TotalAmount', 'Amount', 'totalAmount', 'amount'));
  const providerAmount = signedOrderChargeAmount(order);
  if (!saleId || !Number.isFinite(amount) || amount !== providerAmount) throw new Error('INVALID_RIVHIT_WEBHOOK');
  // Do not trust the posted charge counter/status. Retrieve them from Rivhit.
  let recurring;
  if (order.rc === 1) {
    const details = await rivhitPost('/SaleDetails', { SaleId: saleId }, env);
    const sale = Array.isArray(details.data) ? details.data[0] : (details.Data?.[0] || details.data || details);
    if (Number(details.Status) !== 0 || String(sale?.SaleId) !== saleId
      || String(sale?.Custom1) !== String(payload.Custom1)
      || Number(rivhitValue(sale, 'TransactionAmount', 'Amount', 'TotalAmount')) !== providerAmount) throw new Error('INVALID_RECURRING_RECEIPT');
    recurring = recurringEvent(sale);
    payload = sale;
  }
  if (!recurring?.failed) await verifyRivhitSale(saleId, providerAmount, env, order);
  const cardNumber = String(rivhitValue(payload, 'TransactionCardNum', 'CardNum', 'CardNumber', 'cardNum', 'cardNumber') || '');
  return {
    paymentReference: saleId,
    saleId,
    transactionId: String(rivhitValue(payload, 'CustomerTransactionId', 'TransactionId', 'transactionId') || saleId),
    recurringSaleId: recurring?.id || String(rivhitValue(payload, 'RecurringSaleId', 'recurringSaleId') || ''),
    recurringChargeNumber: recurring?.charge,
    recurringPending: recurring ? !recurring.paid : false,
    recurringFailed: Boolean(recurring?.failed), recurringFailureCode: recurring?.failureCode,
    providerChargeDate: rivhitChargeDate(payload),
    last4Digits: (cardNumber.match(/(\d{4})\D*$/) || [])[1]
  };
};

const isoDate = date => date.toISOString().slice(0, 10);
const membershipTermFor = (type, order = {}) => {
  const startedAt = new Date();
  const expiresAt = new Date(startedAt);
  const months = Math.max(1, Number(order.tm) || (type === 'GROUP_ANNUAL' ? 12 : type === 'DEDICATED_GROUP_HALF_YEAR' ? 6 : 1));
  const originalDay = expiresAt.getUTCDate();
  expiresAt.setUTCDate(1);
  expiresAt.setUTCMonth(expiresAt.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(expiresAt.getUTCFullYear(), expiresAt.getUTCMonth() + 1, 0)).getUTCDate();
  expiresAt.setUTCDate(Math.min(originalDay, lastDay));
  const endDate = isoDate(expiresAt);
  const hasAnnualCommitment = Number(order.rm) > 0 || type === 'GROUP_ANNUAL';
  const hasRecurringBilling = Boolean(order.rr) || hasAnnualCommitment;
  return {
    membershipStartedAt: isoDate(startedAt),
    membershipExpiry: endDate,
    membershipCommitmentEndsAt: hasAnnualCommitment ? endDate : undefined,
    recurringBillingMonths: hasRecurringBilling ? (Number(order.rm) || (type === 'GROUP_ANNUAL' ? 12 : 0)) : undefined,
    monthlyBillingDay: hasRecurringBilling ? startedAt.getUTCDate() : undefined,
    membershipExpiryManualOverride: false,
    membershipExpiryExclusive: false,
    ...calendarTerm(type, startedAt)
  };
};

export const applyVerifiedPurchaseToUsers = (users, userId, order, amount, catalog = []) => {
  if (order.gp) {
    if (order.gp.length < 2 || order.gp.length > 30 || new Set(order.gp.map(line => `${line.memberId}:${line.membershipType}`)).size !== order.gp.length
      || order.gp.some(line => !(line.amount > 0) || !users.some(user => user.id === line.memberId))
      || order.gp.reduce((sum, line) => sum + Math.round(line.amount * 100), 0) !== Math.round(amount * 100)) throw new Error('INVALID_GROUP_PURCHASE');
    return order.gp.reduce((current, line) => applyVerifiedPurchaseToUsers(current, line.memberId,
      { ...order, gp: undefined, m: line.membershipType, d: line.mode, a: line.amount, bp: line.billingPeriod,
        tm: planTermMonths(line.billingPeriod), sc: line.includedSessions }, line.amount, catalog), users);
  }
  const workoutTypes = ['WORKOUT_COACHING', 'WORKOUT_PLAN', 'OPEN_GYM_WITH_PLAN'];
  const nutritionTypes = ['NUTRITION_COACHING', 'NUTRITION_PLAN'];
  return (users || []).map(candidate => {
    const customPlan = order.m === 'FAMILY_MEMBERSHIP' && order.fm === 'CUSTOM_COMBINED'
      ? order.fp?.find(plan => plan.memberId === candidate.id)
        || (candidate.id === userId ? order.fp?.[0] : undefined)
      : undefined;
    if (candidate.id !== userId && !customPlan) return candidate;

    if (customPlan) {
      if (customPlan.participation && customPlan.participation !== 'INCLUDED') {
        return candidate.id === userId ? { ...candidate, ...familyPurchaseIdentity(candidate, order) } : candidate;
      }
      const type = customPlan.membershipType;
      return {
        ...candidate,
        membershipType: type,
        membershipStatus: 'ACTIVE',
        familyPaymentPending: false,
        registrationPaymentPending: false,
        ...membershipTermFor(type, (() => {
          const plan = catalog.find(plan => plan.id === type);
          const bp = plan ? normalizedBillingPeriod(plan) : undefined;
          return { ...order, tm: bp ? planTermMonths(bp) : undefined, rm: bp === 'MONTHLY_ANNUAL_COMMITMENT' ? 12 : undefined, rr: bp === 'MONTHLY', bp };
        })()),
        familyBillingMode: 'CUSTOM_COMBINED',
        familyCombinedAmount: amount,
        familyTrackName: 'משפחתי מותאם – תשלום מאוחד',
        ...(candidate.id === userId ? familyPurchaseIdentity(candidate, order) : {}),
        personalTrainingRemaining: type === 'PERSONAL_TRAINING' ? customPlan.trainingSessionsCount : candidate.personalTrainingRemaining,
        duoTrainingRemaining: type === 'DUO_TRAINING' ? customPlan.trainingSessionsCount : candidate.duoTrainingRemaining,
        nutritionPlanPaid: nutritionTypes.includes(type) ? true : candidate.nutritionPlanPaid,
        requestedWorkoutPlan: workoutTypes.includes(type) ? true : candidate.requestedWorkoutPlan,
        ...familyPurchaseBenefits(candidate, customPlan)
      };
    }

    if (order.d === 'PRIMARY') {
      const termType = order.m === 'FAMILY_MEMBERSHIP' && order.fm === 'ANNUAL_BY_SIZE' ? 'GROUP_ANNUAL' : order.m;
      return {
        ...candidate,
        ...preservePaidWorkoutPlan(candidate, order.m),
        membershipType: order.m,
        membershipStatus: 'ACTIVE',
        registrationPaymentPending: false,
        familyPaymentPending: false,
        personalTrainingRemaining: order.m === 'PERSONAL_TRAINING' ? Number(order.v?.split('_')[1] || order.sc || 1) : candidate.personalTrainingRemaining,
        duoTrainingRemaining: order.m === 'DUO_TRAINING' ? Number(order.v?.split('_')[1] || order.sc || 1) : candidate.duoTrainingRemaining,
        nutritionPlanPaid: nutritionTypes.includes(order.m) ? true : candidate.nutritionPlanPaid,
        requestedWorkoutPlan: workoutTypes.includes(order.m) ? true : candidate.requestedWorkoutPlan,
        ...membershipTermFor(termType, order),
        // A late receipt/new purchase must not cancel a timed freeze or reset
        // its rolling-year usage. Existing date-based guards end it naturally.
        isCancelledEarly: false,
        cancellationRequestedAt: undefined,
        cancellationEffectiveDate: undefined,
        ...(candidate.membershipCancellationRequestId ? {isCancelledEarly:candidate.isCancelledEarly,cancellationRequestedAt:candidate.cancellationRequestedAt,cancellationEffectiveDate:candidate.cancellationEffectiveDate}:{}),
        offlinePaymentApproved: false,
        familyMembersCount: order.f || candidate.familyMembersCount,
        ...familyPurchaseIdentity(candidate, order),
        familyBillingMode: order.fm || candidate.familyBillingMode,
        familyMemberPlans: order.fp || candidate.familyMemberPlans,
        familyCombinedAmount: order.m === 'FAMILY_MEMBERSHIP' ? amount : candidate.familyCombinedAmount,
        familyTrackName: order.m === 'FAMILY_MEMBERSHIP'
          ? order.fm === 'MONTHLY_PER_MEMBER' ? `משפחתי חודשי (${order.f} מתאמנים)` : `משפחתי שנתי (${order.f} מתאמנים)`
          : candidate.familyTrackName
      };
    }

    const secondaryMemberships = candidate.secondaryMemberships || [];
    const variantCount = order.v ? Number(String(order.v).split('_')[1]) : Math.max(0, Number(order.sc) || 0);
    return {
      ...candidate,
      secondaryMemberships: secondaryMemberships.includes(order.m) ? secondaryMemberships : [...secondaryMemberships, order.m],
      membershipPlanExpiries: { ...(candidate.membershipPlanExpiries || {}), [order.m]: membershipTermFor(order.m, order).membershipExpiry },
      nutritionPlanPaid: nutritionTypes.includes(order.m) ? true : candidate.nutritionPlanPaid,
      requestedWorkoutPlan: workoutTypes.includes(order.m) ? true : candidate.requestedWorkoutPlan,
      personalTrainingCardSize: order.m === 'PERSONAL_TRAINING' && variantCount ? variantCount : candidate.personalTrainingCardSize,
      personalTrainingRemaining: order.m === 'PERSONAL_TRAINING' && variantCount ? (candidate.personalTrainingRemaining || 0) + variantCount : candidate.personalTrainingRemaining,
      duoTrainingCardSize: order.m === 'DUO_TRAINING' && variantCount ? variantCount : candidate.duoTrainingCardSize,
      duoTrainingRemaining: order.m === 'DUO_TRAINING' && variantCount ? (candidate.duoTrainingRemaining || 0) + variantCount : candidate.duoTrainingRemaining
    };
  });
};

const persistVerifiedPurchase = async (env, order, payment, fallbackUserId, snapshot) => {
  if (!env.STATE_STORE || (order.d === 'REGISTRATION' && order.rc !== 1)) return;
  if (order.d === 'REGISTRATION' && !(await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness'))?.payload?.users?.some(user => user.id === order.u)) return;
  if (order.d === 'REGISTRATION') order = { ...order, d: 'PRIMARY' };
  if (order.rc === 1 && (payment.recurringPending || payment.recurringFailed)) return persistRecurringMembershipEvent(env, order, payment);
  const userId = order.bu || order.u || fallbackUserId;
  if (!userId) return;
  const paymentId = `payment-rivhit-${payment.transactionId || payment.saleId || payment.paymentReference}`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const club = env.CLUB_ID || 'baly-wellness';
    const state = attempt === 0 && snapshot && await env.STATE_STORE.revisionMatches?.(club, snapshot.revision)
      ? snapshot : await env.STATE_STORE.getClubState(club);
    if (!state) throw new Error('CLUB_STATE_MISSING');
    const user = (state.payload.users || []).find(candidate => candidate.id === userId);
    if (!user) throw new Error('PAYMENT_USER_NOT_FOUND');
    const matching = (state.payload.payments || []).filter(existing => sameProviderPayment(existing, {
      id: paymentId, provider: 'RIVHIT', isMock: rivhitEnvironment(env) !== 'production',
      providerSaleId: payment.saleId, providerTransactionId: payment.transactionId,
      providerRecurringSaleId: payment.recurringSaleId, recurringChargeNumber: payment.recurringChargeNumber
    }));
    if (matching.length) {
      const enrich = existing => ({ ...existing, provider: 'RIVHIT', providerSaleId: payment.saleId || existing.providerSaleId,
        purchaseBreakdown: existing.purchaseBreakdown || order.bd,
        providerTransactionId: payment.providerHistoryVerified ? existing.providerTransactionId || payment.transactionId : payment.transactionId,
        ...(payment.recoveryDiscountUnknown ? {} : { discountCode: normalizeDiscountCode(order.c) || null, discountAmount: order.da }),
        paymentMethod: payment.last4Digits ? `RIVHIT iCredit •••• ${payment.last4Digits}` : existing.paymentMethod });
      const enriched = (state.payload.payments || []).map(existing => matching.includes(existing) ? enrich(existing) : existing);
      const enrichedPayload = order.rc === 1
        ? applyRecurringMembershipEvent({ ...state.payload, payments: enriched }, order, payment)
        : { ...state.payload, payments: enriched };
      // Compare only changed branches; unrelated images and booking ledgers retain identity.
      if (Object.keys(enrichedPayload).every(key => enrichedPayload[key] === state.payload[key]
        || JSON.stringify(enrichedPayload[key]) === JSON.stringify(state.payload[key]))
        && Object.keys(enrichedPayload).length === Object.keys(state.payload).length) return;
      const saved = await env.STATE_STORE.putClubState(env.CLUB_ID || 'baly-wellness', enrichedPayload, state.revision);
      if (!saved.conflict) return;
      continue;
    }

    if (order.rc === 1 && payment.recurringChargeNumber > 1 && user.recurringMemberships?.[order.m]?.seriesId !== payment.recurringSaleId
      && !(state.payload.payments || []).some(existing => existing.traineeId === userId
        && existing.providerRecurringSaleId === payment.recurringSaleId)) throw new Error('RECURRING_CONTRACT_MISSING');
    let updatedUsers = order.rc === 1 ? state.payload.users : applyVerifiedPurchaseToUsers(state.payload.users, userId, order, Number(order.fa ?? order.a), state.payload.settings?.membershipPlans || []);
    if (order.cs) {
      // Adding a member does not buy another free month for the existing payer.
      updatedUsers = updatedUsers.map(updated => {
        const previous = state.payload.users.find(item => item.id === updated.id);
        if (!order.fp?.some(plan => plan.memberId === updated.id)) return updated;
        const expirySource = previous?.familyPaymentPending ? user : previous?.membershipExpiry ? previous : updated;
        return { ...updated, membershipExpiry: expirySource.membershipExpiry,
          membershipExpiryExclusive: expirySource.membershipExpiryExclusive,
          membershipExpiryManualOverride: expirySource.membershipExpiryManualOverride };
      });
    }
    if (order.ug) updatedUsers = updatedUsers.map(updated => updated.id === userId ? {
      ...updated, membershipExpiry: order.ug.expiry, membershipExpiryExclusive: true, monthlyBillingDay: 1,
      membershipExpiryManualOverride: true, membershipExpiryFromUpgrade: true,
      secondaryMemberships: (updated.secondaryMemberships || []).filter(type => type !== order.ug.from)
    } : updated);
    let payload = appendUserChangeMessages(state.payload, {
      ...state.payload,
      recurringCheckouts: order.rc === 1 ? (state.payload.recurringCheckouts || []).map(item => item.orderId === order.o
        ? { ...item, recurringSaleId: payment.recurringSaleId } : item) : state.payload.recurringCheckouts,
      users: updatedUsers,
      nutritionPlans: (state.payload.nutritionPlans || []).map(plan => {
        const groupedNutrition = order.gp?.find(line => line.memberId === plan.traineeId && ['NUTRITION_COACHING', 'NUTRITION_PLAN'].includes(line.membershipType));
        const familySelection = order.m === 'FAMILY_MEMBERSHIP' && order.fm === 'CUSTOM_COMBINED'
          ? order.fp?.find(item => item.memberId === plan.traineeId && item.participation === 'INCLUDED') : undefined;
        const nutrition = familySelection ? familySelectedPlans(familySelection).find(item => ['NUTRITION_COACHING', 'NUTRITION_PLAN'].includes(item.membershipType)) : undefined;
        if ((['NUTRITION_COACHING', 'NUTRITION_PLAN'].includes(order.m) && plan.traineeId === userId) || nutrition || groupedNutrition) return {
            ...plan,
            isPaid: true,
            price: groupedNutrition ? Number(groupedNutrition.amount) : nutrition ? plan.price : Number(order.a),
            paymentStatus: 'PAID'
          };
        return plan;
      }),
      payments: [{
        id: paymentId,
        traineeId: order.gp ? order.u : userId,
        traineeName: order.gp ? state.payload.users.find(member => member.id === order.u)?.name || user.name : user.name,
        amount: Number(order.a),
        purchaseBreakdown: order.bd,
        familyPackageAmount: order.fa,
        familyPartialPurchase: Boolean(order.fp?.some(plan => plan.participation && plan.participation !== 'INCLUDED')),
        familyMemberPlans: order.gp ? groupedReceiptPlans(order.gp) : order.fp,
        familyCreditAmount: order.ug ? undefined : order.ca,
        familyCreditSourcePaymentId: order.cs,
        upgradeCreditAmount: order.ug ? order.ca : undefined,
        upgradeFrom: order.ug?.from,
        purchaseMode: order.d,
        date: payment.historyTimestamp ? clubDate(new Date(payment.historyTimestamp)) : new Date().toISOString().slice(0, 10),
        timestamp: payment.historyTimestamp || new Date().toISOString(),
        status: 'PAID',
        membershipTypePurchased: order.gp ? 'FAMILY_MEMBERSHIP' : order.m,
        familyMembersCount: order.f,
        familyBillingMode: order.fm,
        billingPeriod: order.bp,
        billingTermMonths: order.tm,
        sessionsPurchased: order.sc,
        paymentMethod: `RIVHIT iCredit${payment.last4Digits ? ` •••• ${payment.last4Digits}` : ''}`,
        isMock: rivhitEnvironment(env) !== 'production',
        provider: 'RIVHIT',
        providerSaleId: payment.saleId,
        providerTransactionId: payment.transactionId,
        providerDocumentKey: payment.providerDocumentKey,
        providerHistoryVerifiedAt: payment.providerHistoryVerified ? new Date().toISOString() : undefined,
        discountCode: payment.recoveryDiscountUnknown ? undefined : normalizeDiscountCode(order.c) || null,
        discountAmount: order.da,
        familyPayerId: order.gp || order.bu ? order.u : undefined,
        familySplitBatchId: order.bs,
        providerRecurringSaleId: payment.recurringSaleId || undefined,
        recurringChargeNumber: payment.recurringChargeNumber,
        recurringOrderId: order.rc === 1 ? order.o : undefined,
        recurringAmount: order.rr ? Number(order.a) : undefined
      }, ...(state.payload.payments || [])]
    });
    if (order.rc === 1) payload = applyRecurringMembershipEvent(payload, order, payment);
    const saved = await env.STATE_STORE.putClubState(env.CLUB_ID || 'baly-wellness', payload, state.revision);
    if (!saved.conflict) {
      try {
        await dispatchStateChangePushes(env.STATE_STORE, env, env.CLUB_ID || 'baly-wellness', state.payload, payload);
      } catch (error) {
        console.warn('Unable to dispatch payment push notification', error?.message || error);
      }
      return;
    }
  }
  throw new Error('PAYMENT_STATE_CONFLICT');
};

const persistRecurringMembershipEvent = async (env, order, payment) => {
  if (!env.STATE_STORE) throw new Error('PAYMENT_NOT_CONFIGURED');
  const clubId = env.CLUB_ID || 'baly-wellness';
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await env.STATE_STORE.getClubState(clubId);
    if (!state) throw new Error('CLUB_STATE_MISSING');
    let payload = applyRecurringMembershipEvent(state.payload, order, payment);
    if (payload === state.payload) return;
    payload = { ...payload, recurringCheckouts: (payload.recurringCheckouts || []).map(item => item.orderId === order.o
      ? { ...item, recurringSaleId: payment.recurringSaleId, status: payment.recurringFailed ? 'PAYMENT_FAILED' : 'PENDING_FIRST_CHARGE' } : item) };
    if ((await env.STATE_STORE.putClubState(clubId, payload, state.revision)).conflict) continue;
    await dispatchStateChangePushes(env.STATE_STORE, env, clubId, state.payload, payload).catch(() => console.warn('Recurring membership push dispatch failed'));
    return;
  }
  throw new Error('PAYMENT_STATE_CONFLICT');
};

// Read-only provider calls; never GetUrl, Charge, Cancel or a second contract.
export async function inspectRecurringCheckout(env, checkout) {
  const clubId = env.CLUB_ID || 'baly-wellness';
  const current = env.STATE_STORE.currentCheckout
    ? await env.STATE_STORE.currentCheckout(clubId, checkout.orderId)
    : (await env.STATE_STORE.getClubState(clubId))?.payload?.recurringCheckouts?.find(item => item.orderId === checkout.orderId);
  if (!current || current.cancelledAt) throw new Error('CHECKOUT_UNAVAILABLE');
  let seriesId = current.recurringSaleId;
  // A verified series has its own authoritative history. An expired original
  // payment page must not prevent its subsequent receipt reconciliation.
  const saved = !recurringId(seriesId) ? await readRecurringContinuation(env.STATE_STORE, env.PAYMENT_SIGNING_SECRET, clubId, current.orderId, current.userId) : null;
  if (saved?.paymentReference) {
    const reference = await verifyPaymentReference(saved.paymentReference, env, true);
    const signed = await verifySignedOrder(reference.o, env, true);
    if (signed.o !== current.orderId || (signed.bu || signed.u) !== current.userId || signed.m !== current.membershipType || signed.rc !== 1) throw new Error('INVALID_RECURRING_CHECKOUT');
    const verified = await verifyPaymentWithSetupDiscovery(saved.paymentReference, env, true);
    if (seriesId && seriesId !== verified.payment.recurringSaleId) throw new Error('INVALID_RECURRING_RECEIPT');
    await persistVerifiedPurchase(env, verified.order, verified.payment);
    await persistVerifiedDiscountUsage(env, verified.order, verified.payment);
    seriesId = verified.payment.recurringSaleId;
  }
  if (!recurringId(seriesId) && current.orderSnapshot) {
    const recovered = await discoverApprovedSetup(env, current.orderSnapshot, discoveryPostFor(env));
    if (!recovered) return { status: 'REVIEW', code: 'NO_VERIFIED_MATCH', message: 'לא נמצאה התאמה מאומתת. לא שונה דבר.' };
    await persistVerifiedPurchase(env, recovered.order, recovered.payment);
    await persistVerifiedDiscountUsage(env, recovered.order, recovered.payment);
    seriesId = recovered.payment.recurringSaleId;
  }
  if (!recurringId(seriesId)) return { status: 'REVIEW', code: 'NO_VERIFIED_MATCH', message: 'לא נמצאה התאמה מאומתת. לא שונה דבר.' };
  const details = await rivhitPost('/RecurringSaleDetails', { RecurringSaleId: seriesId }, env);
  let history;
  try { history = await rivhitPost('/RecurringSaleHistory', { RecurringSaleId: seriesId }, env); }
  catch { history = null; }
  let state = await env.STATE_STORE.getClubState(clubId);
  if(await recordRecurringHistoryIssue(env.STATE_STORE,clubId,{payload:state.payload,userId:current.userId,seriesId,details,history,appUrl:env.PUBLIC_APP_URL}))state = await env.STATE_STORE.getClubState(clubId);
  const prepared = prepareRecurringIdSync({ payload: state.payload, userId: current.userId, seriesId, details, history, appUrl: env.PUBLIC_APP_URL });
  if (prepared.payments.length) {
    for (const payment of prepared.payments) {
      await new Promise(resolve => setTimeout(resolve, 0));
      await persistVerifiedPurchase(env, prepared.order, { ...payment, recoveryDiscountUnknown: prepared.discountUnknown }, undefined, state);
    }
    if(state.payload.users.some(user=>Object.values(user.recurringMemberships || {}).some(c=>c.seriesId===seriesId && c.billingIssue))) {
      const through=prepared.payments.map(p=>p.historyTimestamp).filter(Boolean).sort().at(-1);
      await clearVerifiedHistoryIssue(env.STATE_STORE,clubId,seriesId,through);
    }
  } else {
    await persistVerifiedPurchase(env, prepared.order, { saleId: `setup-${seriesId}`, recurringSaleId: seriesId, recurringChargeNumber: 0, recurringPending: true });
  }
  return { successfulCharges: prepared.payments.length, nextChargeDate: prepared.preview.nextChargeDate,
    status: prepared.payments.length ? 'VERIFIED' : 'PENDING' };
}

const persistVerifiedDiscountUsage = async (env, order, payment) => {
  if (payment.recurringFailed) return;
  // A series keeps its signed discounted amount even after a single-use code
  // is consumed. Monthly receipts do not redeem the coupon a second time.
  if (order.rc === 1 && Number(payment.recurringChargeNumber) > 1) return;
  const code = normalizeDiscountCode(order.c);
  if (!env.STATE_STORE || !code) return;
  const paymentId = String(order.rc === 1 ? order.o : payment.transactionId || payment.saleId || payment.paymentReference || '');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const state = await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness');
    if (!state) throw new Error('CLUB_STATE_MISSING');
    const discount = (state.payload.discountCodes || []).find(candidate => normalizeDiscountCode(candidate.code) === code);
    if (!discount || !discount.isSingleUse || discount.usedByPaymentId === paymentId
      || (order.bs && discount.reservedFamilySplitId === order.bs && discount.isUsed)) return;
    if (discount.isUsed) {
      console.warn('Verified payment used a discount code that was consumed by another payment', { code });
      return;
    }
    const usedAt = new Date().toISOString();
    const payload = {
      ...state.payload,
      discountCodes: (state.payload.discountCodes || []).map(candidate => candidate.id === discount.id ? {
        ...candidate,
        isUsed: true,
        usedAt,
        usedBy: order.u || undefined,
        usedByPaymentId: paymentId || undefined
      } : candidate)
    };
    const saved = await env.STATE_STORE.putClubState(env.CLUB_ID || 'baly-wellness', payload, state.revision);
    if (!saved.conflict) return;
  }
  throw new Error('DISCOUNT_STATE_CONFLICT');
};

const handleValidateDiscount = async (request, env) => {
  if (!env.STATE_STORE) return json({ message: 'שירות קודי ההנחה אינו זמין.' }, 503, corsHeaders(request, env));
  const body = await request.json();
  const state = await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness');
  let discount;
  try {
    discount = findAvailableDiscount(state?.payload?.discountCodes || [], body.code);
  } catch (error) {
    if (error?.message === 'INVALID_DISCOUNT' || error?.message === 'DISCOUNT_ALREADY_USED') {
      return json({ message: 'קוד ההנחה אינו תקין או שכבר נוצל.' }, 400, corsHeaders(request, env));
    }
    throw error;
  }
  if (!discount) return json({ message: 'יש להזין קוד הנחה.' }, 400, corsHeaders(request, env));
  return json({
    valid: true,
    discount: {
      id: discount.id,
      code: discount.code,
      discountPercent: discount.discountPercent,
      discountAmount: discount.discountAmount,
      isSingleUse: Boolean(discount.isSingleUse),
      createdBy: discount.createdBy || '',
      createdAt: discount.createdAt || ''
    }
  }, 200, corsHeaders(request, env));
};

const prepareFamilySplit = async (request, env, body, purchase, state) => {
  if (body.mode !== 'PRIMARY' && !(purchase.individual && body.mode === 'ADDON')) return json({ message: 'יש להשלים הרשמה ולשייך את בני המשפחה לפני תשלום מפוצל.' }, 422, corsHeaders(request, env));
  if (purchase.recurring) {
    if (String(env.RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING).toLowerCase() !== 'true') return json({ code: 'FAMILY_SPLIT_DISABLED', message: 'תשלום משפחתי מפוצל בהוראת קבע טרם הופעל. לא נוצר חיוב.' }, 503, corsHeaders(request, env));
    if (String(env.RIVHIT_ENABLE_RECURRING).toLowerCase() !== 'true') return json({ code: 'RECURRING_DISABLED', message: 'הוראות הקבע עדיין לא הופעלו בשרת. לא נוצר חיוב.' }, 503, corsHeaders(request, env));
    if (!env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN || String(env.RIVHIT_RECURRING_CALENDAR_VERIFIED).toLowerCase() !== 'true') return json({ code: 'RECURRING_NOT_READY', message: 'הוראות הקבע עדיין בבדיקת חיבור. לא נוצר חיוב.' }, 503, corsHeaders(request, env));
  }
  const members = purchase.individual ? purchase.familyMemberPlans.map(plan => ({ ...plan,
    memberId: body.userId, memberName: state.payload.users.find(user => user.id === body.userId)?.name }))
    : validateFamilySelection(state.payload, body.userId, purchase.familyMemberPlans);
  const discount = findAvailableDiscount(state.payload.discountCodes || [], body.discountCode);
  let lines;
  const pendingSeries = (state.payload.recurringCheckouts || []).filter(item => !item.cancelledAt && item.endsAt > clubDate()
    && (!(body.quoteOnly && body.reviewCurrentSelection === true) || item.recurringSaleId))
    .flatMap(item => (item.orderSnapshot?.gp || [{ memberId: item.userId, membershipType: item.membershipType }]).map(line =>
      ({ traineeId: line.memberId, membershipTypePurchased: line.membershipType, status: 'PAID', providerRecurringSaleId: item.recurringSaleId || item.orderId,
        timestamp: item.dispatchedAt, isMock: rivhitEnvironment(env) !== 'production' })));
  try { lines = familySplitLines(members, state.payload.settings.membershipPlans, [...(state.payload.payments || []), ...pendingSeries], discount, rivhitEnvironment(env) === 'production'); }
  catch (error) { return json({ message: error.message === 'SPLIT_ZERO_AMOUNT' ? 'הנחה שמאפסת מסלול אינה נתמכת בתשלום מפוצל. יש לפנות למנהל.' : 'מסלולי החיוב אינם תקינים.' }, 422, corsHeaders(request, env)); }
  if (purchase.individual && body.mode === 'ADDON') lines = lines.map(line => ({ ...line, mode: 'ADDON' }));
  const grouping = body.familyPaymentGrouping === 'SEPARATE' ? 'SEPARATE' : 'COMBINED';
  lines = groupFamilyRecurringLines(lines, grouping);
  if (lines.some(line => line.groupLines?.length > 30)) return json({ message: 'הבחירה גדולה מדי לחיוב מאוחד אחד. יש לבחור תשלום נפרד או לפנות למנהל; לא נפתח חיוב.' }, 422, corsHeaders(request, env));
  if (body.unifiedCheckout === true || purchase.individual) lines.sort((a, b) => Number(b.recurring) - Number(a.recurring));
  const fingerprint = JSON.stringify({ members, discountCode: discount?.code || null, lines, grouping });
  const batch = await changeFamilySplit(env.STATE_STORE, env.CLUB_ID || 'baly-wellness', body.userId, previous => {
    const next = { id: crypto.randomUUID(), fingerprint, payerId: body.userId, discountCode: discount?.code,
      createdAt: new Date().toISOString(), grouping, items: lines };
    const locked = hasUnresolvedSplitDispatch(previous) || (previous && !publicFamilySplit(previous).completed
      && previous.items.some(item => !['READY', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status)));
    if (locked) {
      if (previous.fingerprint === fingerprint) return null;
      return body.quoteOnly && body.reviewCurrentSelection === true && hasUnresolvedSplitDispatch(previous)
        ? rebaseFamilySplitSelection(previous, next) : null;
    }
    if (previous && !previous.cancelled && previous.fingerprint === fingerprint
      && previous.items.every(item => ['READY', 'EXISTING_RECURRING', 'ALREADY_PAID'].includes(item.status))) return null;
    return next;
  });
  if (body.quoteOnly && body.reviewCurrentSelection === true && batch.fingerprint !== fingerprint) {
    // Display the current basket, NEVER the old hosted-page prices. This is
    // deliberately not a dispatchable replacement: an unresolved sent page
    // may still charge. Keep its journal, signed amounts and resume path intact.
    return json({ ...publicFamilySplit({ ...batch, selectedItemIds: undefined, items: lines, discountCode: discount?.code, grouping }),
      previewOnly: true, blockedByPreviousCheckout: lines.some(line => line.status === 'READY'),
      previousCheckout: { batchId: batch.id,
        message: 'קיימת בקשת סליקה קודמת שטרם הושלמה או אומתה. הסיכום מציג את הבחירה החדשה בלבד, ולא את הבקשה הקודמת. לפני תשלום חדש יש לאמת או לסגור בבטחה את הבקשה הקודמת, כדי למנוע חיוב כפול.' } }, 200, corsHeaders(request, env));
  }
  return json(publicFamilySplit(batch), 200, corsHeaders(request, env));
};

const handleFamilySplit = async (request, env, action) => {
  const identity = await getAuthenticatedSession(request, env.STATE_STORE);
  if (!identity || !env.STATE_STORE?.getFamilySplitCheckout) return json({ message: 'אין גישה לתשלום המשפחתי.' }, 403, corsHeaders(request, env));
  const body = await request.json();
  const payerId = identity.user_id, clubId = identity.club_id || 'baly-wellness';
  let batch = (await env.STATE_STORE.getFamilySplitCheckout(clubId, payerId)).payload;
  if (!batch || batch.id !== body.batchId) return json({ message: 'בקשת התשלום לא נמצאה.' }, 404, corsHeaders(request, env));
  if (action === 'status') return json(publicFamilySplit(batch), 200, corsHeaders(request, env));
  if (action === 'cancel') {
    const result = await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => {
      if (current.id !== batch.id || current.items.some(item => !['READY', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status))) return null;
      return { ...current, cancelled: true };
    });
    return json({ cancelled: Boolean(result?.cancelled) }, 200, corsHeaders(request, env));
  }
  if (batch.cancelled) return json({ message: 'בקשת התשלום בוטלה. יש לבחור מסלולים מחדש.' }, 409, corsHeaders(request, env));
  const line = batch.items.find(item => item.id === body.itemId);
  if (!line) return json({ message: 'מסלול התשלום לא נמצא.' }, 404, corsHeaders(request, env));
  if (line.status === 'CANCELLED') return json({ code: 'SPLIT_ITEM_CANCELLED', message: 'הבקשה הזאת שוחררה על ידי המנהל. יש לבחור מסלולים מחדש, ולא להמשיך בדף הישן.' }, 409, corsHeaders(request, env));
  if (action === 'verify') {
    if (!line.checkout?.paymentReference) return json({ message: 'לא נפתח דף תשלום למסלול הזה.' }, 409, corsHeaders(request, env));
    const { order, payment } = await verifyPaymentWithSetupDiscovery(line.checkout.paymentReference, env);
    if (order.u !== payerId || order.bs !== batch.id || order.bi !== line.id || order.bu !== line.memberId) throw new Error('INVALID_FAMILY_SPLIT_ORDER');
    await persistVerifiedPurchase(env, order, payment);
    if (payment.recurringFailed) return json({ code: 'RECURRING_PAYMENT_FAILED', message: 'רווחית אישרה כשל בחיוב. המסלול הושהה ונשלחה הודעה למנהל. אין לבצע תשלום כפול.' }, 409, corsHeaders(request, env));
    await persistVerifiedDiscountUsage(env, order, payment);
    batch = await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => ({ ...current,
      items: current.items.map(item => item.id === line.id ? { ...item, status: payment.recurringPending ? 'SETUP' : 'PAID', recurringSaleId: payment.recurringSaleId } : item) }));
    return json(publicFamilySplit(batch), 200, corsHeaders(request, env));
  }
  if (action !== 'create') return json({ message: 'פעולה לא מוכרת.' }, 400, corsHeaders(request, env));
  const ageState = await env.STATE_STORE.getClubState(clubId);
  if (invalidYouthPurchase(ageState.payload, { membershipType: line.membershipType }, { ...line, beneficiaryId: line.memberId })) {
    return json({ code: 'YOUTH_PLAN_AGE_MISMATCH', message: 'מסלול נוער אינו מתאים לגיל של בן המשפחה. יש לעדכן את הבחירה לפני התשלום. לא נפתח חיוב.' }, 422, corsHeaders(request, env));
  }
  if (batch.items.some(item => item.recurring) && String(env.RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING).toLowerCase() !== 'true') return json({ code: 'FAMILY_SPLIT_DISABLED', message: 'תשלום משפחתי מפוצל אינו פעיל. לא נפתח דף סליקה חדש.' }, 503, corsHeaders(request, env));
  if (['PAID', 'SETUP', 'EXISTING_RECURRING', 'ALREADY_PAID'].includes(line.status)) return json({ message: 'המסלול כבר טופל. לא נפתח חיוב נוסף.' }, 409, corsHeaders(request, env));
  // Recover from the authoritative reservation even if the browser response or
  // the family journal write was lost after GetUrl succeeded. Do not issue a
  // second page for a REVIEW/DISPATCHING family line with a saved original page.
  if (line.checkout || line.recurring) {
    if (line.recurring) {
      const latest = await env.STATE_STORE.getClubState(clubId);
      const pending = openRecurringCheckout(latest.payload, line.memberId, line.membershipType);
      if (pending && (pending.orderSnapshot?.bs !== batch.id || pending.orderSnapshot?.bi !== line.id)) return json({
        message: 'קיימת בקשה אחרת למסלול. יש להמשיך את הבקשה המקורית של המשלם; לא נפתח דף נוסף.' }, 409, corsHeaders(request, env));
      if (pending) {
        const resumed = await resumeRecurringPayment(request, env, { userId: payerId, mode: line.mode, pendingPaymentReference: line.checkout?.paymentReference }, pending, { familySplitBatchId: batch.id, familySplitItemId: line.id });
        const result = await resumed.json();
        if (resumed.ok) {
          const synced = await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => current.id !== batch.id || current.cancelled ? null : ({ ...current,
            items: current.items.map(item => item.id === line.id && !['PAID', 'SETUP', 'CANCELLED'].includes(item.status)
              ? { ...item, status: result.completed ? result.recurringPending ? 'SETUP' : 'PAID' : 'PAGE',
                ...(result.url && result.paymentReference ? { checkout: result } : {}) } : item) }));
          const freshLine = synced.items.find(item => item.id === line.id);
          if (synced.id !== batch.id || synced.cancelled || freshLine?.status === 'CANCELLED') return json({ message: 'הבקשה בוטלה בזמן הבדיקה. לא נפתח דף נוסף.' }, 409, corsHeaders(request, env));
          if (!result.completed && ['PAID', 'SETUP'].includes(freshLine?.status)) return json({ completed: true, recurringPending: freshLine.status === 'SETUP', batchId: batch.id, itemId: line.id }, 200, corsHeaders(request, env));
        }
        return json({ ...result, batchId: batch.id, itemId: line.id }, resumed.status, corsHeaders(request, env));
      }
      if (line.checkout) return json({ message: 'לא נמצאה הרשומה המקורית של הוראת הקבע. נדרשת בדיקה לפני המשך; לא נפתח חיוב נוסף.' }, 409, corsHeaders(request, env));
    }
    if (line.checkout) return json({ ...line.checkout, batchId: batch.id, itemId: line.id }, 200, corsHeaders(request, env));
  }
  if (line.status !== 'READY') return json({ message: 'המסלול כבר טופל או דורש בירור. לא נפתח חיוב נוסף.' }, 409, corsHeaders(request, env));
  if (body.acknowledged !== true) return json({ message: 'יש לאשר את הסכום ואת אופן התשלום.' }, 409, corsHeaders(request, env));
  const state = await env.STATE_STORE.getClubState(clubId);
  // Revalidate ownership at dispatch; prices/discounts stay frozen in the batch.
  const payer = state.payload.users.find(user => user.id === payerId);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  for (const child of line.groupLines || [line]) {
    const member = state.payload.users.find(user => user.id === child.memberId);
    if (!payer || !member || (member.id !== payerId && (member.familyPayerId !== payerId || !payer.isFamilyPayer || member.familyId !== payer.familyId))) return json({ message: 'בן המשפחה אינו משויך למשלם.' }, 403, corsHeaders(request, env));
    if (membershipFrozenOn(member,today)) return json({ message: 'המנוי מוקפא. לא נפתח חיוב.' }, 409, corsHeaders(request, env));
    // Check every beneficiary, not just the group's lead. A new receipt or
    // another pending series must not be rolled into a duplicate family charge.
    const refreshed = familySplitLines([{ memberId: child.memberId, memberName: child.memberName, membershipType: child.membershipType, participation: 'INCLUDED' }],
      state.payload.settings.membershipPlans, state.payload.payments || [], null, rivhitEnvironment(env) === 'production')[0];
    if (refreshed.status !== 'READY' || openRecurringCheckout(state.payload, child.memberId, child.membershipType)) {
      if (!line.groupLines && refreshed.status !== 'READY') await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => ({ ...current,
        items: current.items.map(item => item.id === line.id ? { ...item, status: refreshed.status } : item) }));
      return json({ message: 'אחד המסלולים כבר שולם או משויך לבקשה קיימת. יש לעדכן את הבחירה; לא נפתח חיוב נוסף.' }, 409, corsHeaders(request, env));
    }
    if (line.groupLines && line.recurring && (!refreshed.recurring || child.startsAt !== recurringSchedule().start || child.endsAt !== recurringSchedule().endsAt)) return json({ message: 'תקופת ההוראה או הגדרת המסלול השתנתה. יש להכין בחירה חדשה; לא נפתח חיוב.' }, 409, corsHeaders(request, env));
    if (line.groupLines && !line.recurring && refreshed.recurring) return json({ message: 'אופן החיוב השתנה. יש לבחור מסלולים מחדש; לא נפתח חיוב.' }, 409, corsHeaders(request, env));
  }
  const dispatchId = crypto.randomUUID();
  batch = await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => {
    if (current.cancelled || current.id !== batch.id) return null;
    return { ...current, items: current.items.map(item => item.id === line.id && item.status === 'READY' ? { ...item, status: 'DISPATCHING', dispatchId } : item) };
  });
  if (batch.cancelled || batch.items.find(item => item.id === line.id)?.dispatchId !== dispatchId) return json({ message: 'בקשת סליקה כבר מטופלת או בוטלה. אין לבצע תשלום נוסף.' }, 409, corsHeaders(request, env));
  if (batch.discountCode) {
    let reserved = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await env.STATE_STORE.getClubState(clubId);
      const coupon = (current.payload.discountCodes || []).find(code => normalizeDiscountCode(code.code) === batch.discountCode);
      if (!coupon || (coupon.isSingleUse && ((coupon.isUsed && coupon.reservedFamilySplitId !== batch.id)
        || coupon.reservedRecurringOrderId || (coupon.reservedFamilySplitId && coupon.reservedFamilySplitId !== batch.id)))) break;
      if (!coupon.isSingleUse || coupon.reservedFamilySplitId === batch.id) { reserved = true; break; }
      const saved = await env.STATE_STORE.putClubState(clubId, { ...current.payload,
        discountCodes: current.payload.discountCodes.map(code => code === coupon ? { ...code, reservedFamilySplitId: batch.id } : code)
      }, current.revision);
      if (!saved.conflict) { reserved = true; break; }
    }
    if (!reserved) {
      await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => ({ ...current,
        items: current.items.map(item => item.id === line.id && item.dispatchId === dispatchId ? { ...item, status: 'READY', dispatchId: undefined } : item) }));
      return json({ message: 'קוד ההנחה כבר אינו זמין. לא נפתח חיוב חדש; יש לפנות למנהל.' }, 409, corsHeaders(request, env));
    }
  }
  const childBody = { userId: payerId, userName: payer.name, email: payer.email, phone: payer.phone,
    membershipType: line.membershipType, mode: line.mode, recurringAcknowledged: true };
  // The internal override is never accepted from an HTTP client's JSON.
  const response = await handleCreatePayment(new Request(request.url, { method: 'POST', headers: request.headers, body: JSON.stringify(childBody) }), env,
    { ...line, beneficiaryId: line.memberId, familySplitBatchId: batch.id, familySplitItemId: line.id, discountCode: batch.discountCode });
  const result = await response.json();
  batch = await changeFamilySplit(env.STATE_STORE, clubId, payerId, current => ({ ...current,
    items: current.items.map(item => item.id === line.id ? { ...item,
      status: ['PAID', 'SETUP'].includes(item.status) ? item.status : result.completed ? result.recurringPending ? 'SETUP' : 'PAID' : response.ok ? 'PAGE' : 'REVIEW',
      ...(response.ok ? { checkout: result } : {}) } : item) }));
  return json({ ...result, batchId: batch.id, itemId: line.id }, response.status, corsHeaders(request, env));
};

const resumeRecurringPayment = async (request, env, body, reservation, splitLine) => {
  const headers = corsHeaders(request, env), clubId = env.CLUB_ID || 'baly-wellness';
  const review = (message, reasonCode = 'CONTINUATION_REVIEW_REQUIRED') => {
    console.warn('RIVHIT checkout continuation deferred', { reasonCode, orderId: reservation.orderId });
    return json({ code: 'RECURRING_CHECKOUT_REVIEW', reasonCode, message: `${message} (קוד בדיקה: ${reasonCode})` }, 409, headers);
  };
  if (body.mode === 'REGISTRATION') return review('כבר קיימת בקשה. יש להיכנס לחשבון הרשום כדי להמשיך אותה; לא נפתח חיוב נוסף.');
  if (reservation.orderSnapshot?.bs && (reservation.orderSnapshot.bs !== splitLine?.familySplitBatchId
    || reservation.orderSnapshot.bi !== splitLine?.familySplitItemId)) return review('הבקשה שייכת לתהליך תשלום משפחתי קיים. יש להמשיך אותו דרך המשלם הראשי, ללא חיוב נוסף.', 'CONTINUATION_FAMILY_ROUTE');
  const current = await env.STATE_STORE.getClubState(clubId);
  const contract = Object.values(current.payload.users.find(user => user.id === reservation.userId)?.recurringMemberships || {})
    .find(item => item.orderId === reservation.orderId);
  if (contract && ['ACTIVE', 'PENDING_FIRST_CHARGE'].includes(contract.status) && !contract.cancelledAt && contract.endsAt > clubDate()) {
    return json({ completed: true, recurringPending: contract.status === 'PENDING_FIRST_CHARGE', message: 'הוראת הקבע כבר אושרה. לא נפתח דף תשלום נוסף.' }, 200, headers);
  }
  if (contract) return review('קיים רישום הוראת קבע המחייב בדיקת מנהל. לא נפתח חיוב נוסף.');
  if (String(env.RIVHIT_ENABLE_RECURRING).toLowerCase() !== 'true' || String(env.RIVHIT_RECURRING_CALENDAR_VERIFIED).toLowerCase() !== 'true') return review('המשך הקמת הוראות קבע אינו פעיל כעת בשרת. יש לפנות למנהל; לא נפתחה בקשה נוספת.');
  try {
    let saved = await readRecurringContinuation(env.STATE_STORE, env.PAYMENT_SIGNING_SECRET, clubId, reservation.orderId, reservation.userId);
    // Old requests can be recovered from the authenticated customer's signed
    // browser reference, never from a pasted arbitrary URL or client price.
    const referenceValue = saved?.paymentReference || body.pendingPaymentReference;
    if (!referenceValue) return review(reservation.stage === 'RESERVED'
      ? 'בקשת התשלום עדיין בהכנה. נסה שוב בעוד רגע; אם נשארה תקועה פנה למנהל לבדיקת בקשה שלא נשלחה.'
      : 'זו בקשה ישנה ללא קישור שמור בשרת. יש לנסות להמשיך מאותו מכשיר ולשונית שבהם נפתחה, או לפנות למנהל. לא נפתח חיוב נוסף.', 'CONTINUATION_REFERENCE_MISSING');
    const reference = await verifyPaymentReference(referenceValue, env, true);
    const order = await verifySignedOrder(reference.o, env, true);
    if (order.o !== reservation.orderId || (order.bu || order.u) !== reservation.userId || order.u !== body.userId || order.m !== reservation.membershipType || order.re !== reservation.endsAt || order.rc !== 1) return review('הבקשה השמורה אינה תואמת למשתמש או למסלול. לא נפתח חיוב נוסף.');
    if (order.re <= clubDate()) return review('תקופת הבקשה הישנה הסתיימה. נדרשת בדיקת מנהל מול רווחית לפני החלפת הדף; לא נפתח חיוב נוסף.');
    const result = await rivhitPost('/SaleDetails', { SalePrivateToken: reference.p }, env);
    let parsed;
    try { parsed = continuationSale(result, reference.o, signedOrderChargeAmount(order)); }
    catch (error) {
      if (error.code !== 'CONTINUATION_PROVIDER_STATUS') throw error;
      const numericStatus = value => typeof value !== 'boolean' && value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : 'missing-or-nonnumeric';
      console.warn('RIVHIT checkout details status error', { providerStatus: numericStatus(result?.Status),
        providerErrorCode: numericStatus(result?.error_code), orderId: reservation.orderId, originalPageSaved: Boolean(saved?.url) });
      if (!saved?.url) throw error;
      // No new GetUrl and no reservation release: only the authenticated,
      // encrypted original URL can be resumed via the stricter lookup below.
      parsed = unavailableContinuationSale(result, reference.o, signedOrderChargeAmount(order));
    }
    const { sale, incomplete, unsubmitted } = parsed;
    const seriesId = [sale.RecurringId, sale.RecurringSaleId].find(hasProviderValue);
    if (hasProviderValue(seriesId)) {
      const verified = await verifyPaymentWithSetupDiscovery(referenceValue, env, true);
      await persistVerifiedPurchase(env, verified.order, verified.payment);
      await persistVerifiedDiscountUsage(env, verified.order, verified.payment);
      if (verified.payment.recurringFailed) return review('רווחית אישרה כשל בחיוב ההוראה. יש לפנות למנהל להסדרה, ללא יצירת הוראה נוספת.');
      return json({ completed: true, recurringPending: verified.payment.recurringPending, message: 'הבקשה הקיימת סונכרנה מול רווחית. לא נוצר חיוב נוסף.' }, 200, headers);
    }
    // A record/transaction UUID can exist before the customer types a card.
    // Card/approval evidence without a matching recurring series requires review.
    if ((sale.TransactionStatus == null || Number(sale.TransactionStatus) === 0) && hasContinuationCardEvidence(sale)) return review('רווחית מחזירה נתוני עסקה ללא אישור הוראת קבע תואם. נדרשת בדיקת מנהל לפני תשלום נוסף.', 'CONTINUATION_CARD_WITHOUT_SERIES');
    if (incomplete && !unsubmitted) {
      if (!saved?.url) return review('פרטי העסקה עדיין חסרים ואין קישור מקורי שמור לשחזור. נדרש טיפול מנהל, ללא פתיחת בקשה נוספת.', 'CONTINUATION_ORIGINAL_PAGE_MISSING');
      try {
        await checkNoActiveContinuation({ payload: current.payload, order, groupToken: env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN,
          post: discoveryPostFor(env), requireNoUnknownSeries: parsed.unavailable === true });
      } catch (error) {
        if (error.code !== 'CONTINUATION_ACTIVE_SERIES') throw error;
        // The hosted-page receipt may lag behind an already-approved setup.
        // Recover only through the existing strict ownership/calendar/history
        // verification. An unmatched active series still blocks the old page.
        const approved = await discoverApprovedSetup(env, order, discoveryPostFor(env)).catch(() => null);
        if (!approved) throw error;
        await persistVerifiedPurchase(env, approved.order, approved.payment);
        await persistVerifiedDiscountUsage(env, approved.order, approved.payment);
        return json({ completed: true, recurringPending: approved.payment.recurringPending,
          message: 'הוראת הקבע הקיימת אומתה והמנוי סונכרן. לא נפתח דף תשלום נוסף.' }, 200, headers);
      }
    }
    // A webhook or manager may have completed/released the request while the
    // provider read was in flight. Never reopen from that stale snapshot.
    const fresh = await env.STATE_STORE.getClubState(clubId);
    const freshReservation = fresh?.payload.recurringCheckouts?.find(item => item.orderId === reservation.orderId);
    if (!freshReservation || freshReservation.cancelledAt) return review('מצב הבקשה השתנה. יש לרענן את הבחירה; לא נפתח דף תשלום נוסף.', 'CONTINUATION_STATE_CHANGED');
    const targets = order.gp || [{ memberId: order.bu || order.u, membershipType: order.m }];
    const linked = targets.map(target => fresh.payload.users?.find(user => user.id === target.memberId)?.recurringMemberships?.[target.membershipType]);
    if (linked.every(contract => contract?.orderId === order.o && !contract.cancelledAt && ['ACTIVE', 'PENDING_FIRST_CHARGE'].includes(contract.status) && contract.endsAt > clubDate())) return json({
      completed: true, recurringPending: linked.some(contract => contract.status === 'PENDING_FIRST_CHARGE'), message: 'הבקשה כבר אושרה בזמן הבדיקה. לא נפתח דף תשלום נוסף.' }, 200, headers);
    if (linked.some(contract => contract?.orderId === order.o) || freshReservation.recurringSaleId
      || fresh.payload.payments?.some(payment => payment.recurringOrderId === order.o)) return review('התקבל עדכון תשלום לבקשה. נדרשת השלמת האימות ולא פתיחת דף נוסף.', 'CONTINUATION_STATE_CHANGED');
    if (targets.some(target => repeatedMonthlyPayments(fresh.payload, { userId: target.memberId, membershipType: target.membershipType }).length)) return review('כבר תועד החודש תשלום עבור המסלול או מסלול הכולל אותו. אין להמשיך בדף ישן לפני בדיקת מנהל, כדי למנוע תשלום כפול.');
    if (!saved) {
      // This URL shape is documented in GetUrl. Both identifiers come from
      // the signed browser reference and provider response, not from user text.
      if (!recurringId(sale.GroupId) || !recurringId(reference.q)) return review('חסרים מזהי הדף המקורי לשחזור בטוח. פנה למנהל; אין לפתוח חיוב נוסף.');
      const url = new URL('/payment/PaymentItems.aspx', rivhitBaseUrl(env));
      url.searchParams.set('GroupId', sale.GroupId); url.searchParams.set('Token', reference.q);
      saved = { url: url.href, paymentReference: referenceValue, returnOrigin: new URL(paymentReturnUrl(request, env)).origin };
      await saveRecurringContinuation(env.STATE_STORE, env.PAYMENT_SIGNING_SECRET, clubId, reservation.orderId, reservation.userId, saved);
    }
    if (new URL(saved.url).origin !== new URL(rivhitBaseUrl(env)).origin || saved.returnOrigin !== new URL(paymentReturnUrl(request, env)).origin) return review('יש להמשיך את הבקשה באותו אתר שבו נפתחה (אתר המועדון או סביבת הבדיקות). לא נפתח חיוב נוסף.');
    const paymentReference = await createPaymentReference(reference.o, reference.p, reference.q, env);
    return json({ url: saved.url, paymentReference, resumed: true,
      resumeSummary: { amount: Number(order.a), membershipType: order.m, mode: order.d, discountCode: order.c || null,
        purchaseVariant: order.v, familyMembersCount: order.f, familyName: order.fn, familyBillingMode: order.fm,
        label: current.payload.settings?.membershipPlans?.find(plan => plan.id === order.m)?.label || order.m,
        endsAt: order.re, familyMemberPlans: order.fp },
      familyMemberPlans: order.fp }, 200, headers);
  } catch (error) {
    const code = error?.code || error?.message;
    const reasonCode = /^[A-Z_]{3,80}$/.test(code || '') ? code : 'CONTINUATION_PROVIDER_UNAVAILABLE';
    const descriptions = {
      CONTINUATION_ORDER_MISMATCH: 'פרטי העסקה ברווחית אינם תואמים לבקשה השמורה. נדרשת בדיקת מנהל לפני המשך.',
      CONTINUATION_AMOUNT_MISMATCH: 'הסכום שחזר מרווחית שונה מהסכום שאושר בבקשה המקורית. לא נפתח חיוב נוסף.',
      CONTINUATION_PHONE_MISSING: 'חסר מספר טלפון תקין בפרופיל לצורך בדיקה בטוחה. יש לעדכן טלפון אצל המנהל ואז לנסות שוב.',
      CONTINUATION_OWNER_MISSING: 'חסר פרופיל של אחד מבני המשפחה שבבקשה. יש לפנות למנהל.',
      CONTINUATION_ACTIVE_SERIES: 'נמצאה הוראת קבע פעילה שעדיין לא ניתן לשייך בוודאות לבקשה הזאת או לרכישה אחרת. הבקשה נשמרה לבדיקה; אין להזין אשראי מחדש או לפתוח חיוב נוסף.',
      CONTINUATION_LIST_INVALID: 'רווחית לא החזירה רשימת הוראות מלאה במבנה מוכר. הבקשה נשמרה להמשך ולא נפתח חיוב נוסף.',
      CONTINUATION_LIST_UNAVAILABLE: 'בדיקת הוראות הקבע ברווחית אינה זמינה כרגע. הבקשה נשמרה להמשך; יש לנסות שוב בהמשך.',
      CONTINUATION_PROVIDER_STATUS: 'רווחית דחתה את בדיקת פרטי הבקשה השמורה. אין בכך אישור לדחיית כרטיס; נדרשת בדיקת מנהל.',
      RIVHIT_RECURRING_PENDING: 'ממתינים לאישור הקמת ההוראה ברווחית. אין להזין אשראי מחדש או לפתוח בקשה נוספת.'
    };
    return review(Object.hasOwn(descriptions, reasonCode) ? descriptions[reasonCode] : 'לא ניתן לאמת או לשחזר כרגע את הבקשה הקיימת. לא נפתח חיוב נוסף. יש לנסות שוב או לפנות למנהל.', reasonCode);
  }
};

const handleCheckoutRecovery = async (request, env) => {
  const headers = corsHeaders(request, env);
  const identity = await getAuthenticatedSession(request, env.STATE_STORE);
  if (!identity || identity.club_id !== (env.CLUB_ID || 'baly-wellness')) return json({ message: 'יש להתחבר לחשבון כדי להמשיך תשלום.' }, 403, headers);
  const body = await request.json();
  const state = await env.STATE_STORE.getClubState(identity.club_id);
  if (!state?.payload?.users?.some(user => user.id === identity.user_id)) return json({ message: 'החשבון לא נמצא.' }, 404, headers);
  if (body.action === 'status') {
    const batch = (await env.STATE_STORE.getFamilySplitCheckout?.(identity.club_id, identity.user_id))?.payload;
    return json({ items: recoveryItems(state.payload, identity.user_id, batch) }, 200, headers);
  }
  if (body.action === 'check') {
    // Bounded client preflight: verify existing work only. Never dispatch a
    // checkout, release a reservation, or return a redirect from this action.
    const batch = (await env.STATE_STORE.getFamilySplitCheckout?.(identity.club_id, identity.user_id))?.payload;
    const target = checkoutPreflightTarget(state.payload, identity.user_id, body.orderId, batch);
    if (!target) return json({ code: 'CHECKOUT_STATE_CHANGED', message: 'הבקשה אינה פתוחה בחשבון המחובר. יש לרענן את הרשימה.' }, 404, headers);
    if (target.phase) return json({ phase: target.phase, ...(target.phase === 'COMPLETED'
      ? { message: 'הבקשה כבר טופלה. יש לרענן את מצב המנוי לפני תשלום נוסף.' } : {}) }, 200, headers);
    requirePaymentEnv(env);
    if (target.oneOff) {
      try {
        const verified = await handleFamilySplit(new Request(request.url, { method: 'POST', headers: request.headers,
          body: JSON.stringify(target.oneOff) }), env, 'verify');
        if (!verified.ok) return json({ phase: 'REVIEW_REQUIRED', message: 'לא התקבל אישור לתשלום הקיים. הבקשה נשמרה לבדיקה, ללא חיוב חדש.' }, 200, headers);
        const family = await verified.json();
        return json({ phase: family.completed ? 'COMPLETED' : 'SAVED', synced: true, message: 'התשלום הקיים אומת וסונכרן. אפשר להמשיך לבחירות הבאות ללא תשלום חוזר על פריט זה.' }, 200, headers);
      } catch (error) {
        if (['RIVHIT_PAYMENT_FAILED', 'RIVHIT_PAYMENT_NOT_VERIFIED'].includes(error?.message)) return json({ phase: 'SAVED' }, 200, headers);
        throw error;
      }
    }
    const response = await resumeRecurringPayment(request, env, { userId: identity.user_id,
      mode: target.reservation.orderSnapshot?.d === 'ADDON' ? 'ADDON' : 'PRIMARY' }, target.reservation, target.split);
    const outcome = await response.json();
    if (target.split && response.ok && outcome.completed) {
      const updated = await changeFamilySplit(env.STATE_STORE, identity.club_id, identity.user_id, current =>
        !current || current.id !== target.split.familySplitBatchId || current.cancelled ? null : ({ ...current,
          items: current.items.map(line => line.id === target.split.familySplitItemId && !['PAID', 'SETUP', 'CANCELLED'].includes(line.status)
            ? { ...line, status: outcome.recurringPending ? 'SETUP' : 'PAID' } : line) }));
      const line = updated?.items?.find(line => line.id === target.split.familySplitItemId);
      if (!line || updated.id !== target.split.familySplitBatchId || updated.cancelled || line.status === 'CANCELLED') return json({ phase: 'REVIEW_REQUIRED', message: 'הבחירה השתנתה במהלך הבדיקה. יש לרענן לפני המשך.' }, 200, headers);
      return json({ phase: publicFamilySplit(updated).completed ? 'COMPLETED' : 'SAVED', synced: true,
        message: 'ההוראה הקיימת אומתה וסונכרנה. אפשר להמשיך לבחירות הבאות ללא הקמת הוראה נוספת לפריט שאושר.' }, 200, headers);
    }
    return json(publicCheckoutPreflight(outcome, response.ok), response.status, headers);
  }
  const item = ownedRecoveryCheckouts(state.payload, identity.user_id).find(row => row.orderId === body.orderId);
  if (!item) return json({ message: 'הבקשה אינה פתוחה או אינה שייכת לחשבון המחובר. יש לרענן את הרשימה.' }, 404, headers);
  if (body.action === 'restart') {
    if (body.confirmUndispatched !== true || !canRestartUndispatched(item)) return json({ message: 'אי אפשר להתחיל מחדש: הבקשה נשלחה לרווחית או שמצבה עדיין לא ידוע. אפשר לנסות להמשיך את הבקשה המקורית.' }, 409, headers);
    const released = await releaseUndispatchedRecurringCheckout(env.STATE_STORE, identity.club_id, item.userId, item.orderId,
      identity.user_id, 'CUSTOMER_RESTART_VERIFIED_NEVER_DISPATCHED');
    return json({ released, message: released ? 'שוחררה בקשה שלא נשלחה לרווחית. אפשר לבחור מסלול מחדש; לא בוצע חיוב.'
      : 'מצב הבקשה השתנה ולא שוחררה חסימה. לא נפתח חיוב נוסף.' }, released ? 200 : 409, headers);
  }
  if (body.action !== 'resume') return json({ message: 'פעולה לא מוכרת.' }, 400, headers);
  if (canRestartUndispatched(item)) {
    const released = await autoReleaseUndispatched(env.STATE_STORE, identity.club_id, identity.user_id,
      { ...state.payload, recurringCheckouts: [item] });
    if (released.includes(item.orderId)) return json({ released: true,
      message: 'שוחררה אוטומטית בקשה שבוודאות לא נשלחה לרווחית. אפשר לבחור מסלול ולשלם מחדש; לא בוצע חיוב.' }, 200, headers);
    // A concurrent dispatch/storage write may have won. Re-read rather than
    // continuing from the stale RESERVED snapshot or issuing another request.
    return json({ code: 'CHECKOUT_STATE_CHANGED', message: 'מצב הבקשה השתנה בזמן הבדיקה. יש לנסות להמשיך שוב; לא נפתח חיוב נוסף.' }, 409, headers);
  }
  requirePaymentEnv(env);
  // Read/verify and re-open the ORIGINAL page only; safe for bounded retries.
  // Never route this operation through create/GetUrl or accept a client URL.
  return resumeRecurringPayment(request, env, { userId: identity.user_id,
    mode: item.orderSnapshot?.d === 'ADDON' ? 'ADDON' : 'PRIMARY' }, item);
};

const handleCreatePayment = async (request, env, splitLine) => {
  requirePaymentEnv(env);
  const body = await request.json();
  if (body.mode !== 'REGISTRATION') {
    const identity = await getAuthenticatedSession(request, env.STATE_STORE);
    if (!identity || identity.user_id !== body.userId || identity.club_id !== (env.CLUB_ID || 'baly-wellness')) {
      return json({ message: 'לא ניתן ליצור תשלום עבור משתמש אחר.' }, 403, corsHeaders(request, env));
    }
  }
  const ageState = env.STATE_STORE?.getClubState ? await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness') : null;
  if (invalidYouthPurchase(ageState?.payload, body, splitLine)) {
    return json({ code: 'YOUTH_PLAN_AGE_MISMATCH', message: 'מסלול נוער מיועד עד גיל 18 כולל. יש לעדכן תאריך לידה תקין ולבחור מסלול המתאים לגיל של המתאמן. לא נפתחה בקשת תשלום.' }, 422, corsHeaders(request, env));
  }
  if (!splitLine && body.mode !== 'REGISTRATION' && ageState?.payload?.users?.some(user => user.id === body.userId)) {
    await autoReleaseUndispatched(env.STATE_STORE, env.CLUB_ID || 'baly-wellness', body.userId, ageState.payload);
  }
  if (!splitLine && ((body.membershipType === 'FAMILY_MEMBERSHIP' && body.mode === 'PRIMARY') || (body.individualSelections && ['PRIMARY', 'ADDON'].includes(body.mode))) && body.quoteOnly && env.STATE_STORE?.getFamilySplitCheckout) {
    const previous = (await env.STATE_STORE.getFamilySplitCheckout(env.CLUB_ID || 'baly-wellness', body.userId)).payload;
    const releasedUndispatched = previous?.items.some(item => item.status === 'CANCELLED')
      && previous.items.every(item => ['READY', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status));
    // Undispatched quotes must be recomputed from today's receipts, selection
    // and coupon. Only an already dispatched batch remains immutable/resumable.
    if (previous && !releasedUndispatched && !publicFamilySplit(previous).completed
      && previous.items.some(item => !['READY', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status))
      && body.reviewCurrentSelection !== true) return json(publicFamilySplit(previous), 200, corsHeaders(request, env));
  }
  // Fresh after any release. Share this read-only validation snapshot within
  // this request only; reservations/dispatch/CAS still reload under their
  // original guards. Never carry a snapshot across a mutation or provider call.
  const validationState = env.STATE_STORE?.getClubState ? await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness') : null;
  if (body.mode !== 'REGISTRATION' && !body.quoteOnly && !body.individualSelections && body.membershipType !== 'FAMILY_MEMBERSHIP' && env.STATE_STORE?.getClubState) {
    const state = validationState;
    const pending = openRecurringCheckout(state?.payload || {}, splitLine?.beneficiaryId || body.userId, body.membershipType);
    if (pending) return resumeRecurringPayment(request, env, body, pending, splitLine);
  }
  let purchase;
  let checkoutState;
  try {
    const state = validationState;
    purchase = splitLine ? { ...splitLine, termMonths: planTermMonths(splitLine.billingPeriod),
      recurringRequired: splitLine.recurring, recurringMonths: splitLine.recurring ? 12 : undefined } : resolvePurchase(
      body,
      state?.payload?.settings?.membershipPlans || [],
      state?.payload?.discountCodes || []
    );
    checkoutState = state;
  }
  catch (error) {
    if (error?.message === 'INVALID_DISCOUNT' || error?.message === 'DISCOUNT_ALREADY_USED') {
      return json({ message: 'קוד ההנחה אינו תקין או שכבר נוצל.' }, 400, corsHeaders(request, env));
    }
    return json({ message: 'מסלול התשלום אינו מוכר.' }, 400, corsHeaders(request, env));
  }
  const invoiceUsers = env.STATE_STORE?.getClubState ? checkoutState?.payload?.users || [] : undefined;
  const customer = invoiceCustomerName(invoiceUsers, body.userId, body.userName);
  if (!customer) return json({ code: 'INVOICE_FULL_NAME_REQUIRED', message: 'להפקת חשבונית יש להשלים שם פרטי ושם משפחה בפרטי הגורם המשלם (לא בשם המשתמש). לא נפתח דף תשלום חדש. ניתן לעדכן בפרופיל או לפנות למנהל.' }, 422, corsHeaders(request, env));
  if (customer.firstName.length > 20 || customer.lastName.length > 30) return json({ code: 'INVOICE_NAME_TOO_LONG', message: 'השם לחשבונית ארוך מהמותר ברווחית (שם פרטי עד 20 תווים ושם משפחה עד 30). יש לפנות למנהל לעדכון; לא נפתח דף תשלום.' }, 422, corsHeaders(request, env));
  if (purchase.individual) {
    if (!env.STATE_STORE?.getFamilySplitCheckout || !checkoutState?.payload?.users?.some(user => user.id === body.userId)) return json({ message: 'יש להיכנס לחשבון כדי לשלם על הבחירה.' }, 403, corsHeaders(request, env));
    if (invalidYouthPurchase(checkoutState.payload, { membershipType: 'FAMILY_MEMBERSHIP', familyMemberPlans: purchase.familyMemberPlans })) return json({ code: 'YOUTH_PLAN_AGE_MISMATCH', message: 'אחד המסלולים אינו מתאים לגיל.' }, 422, corsHeaders(request, env));
    // Do not silently bypass the existing audited Open-to-group credit flow.
    try {
      const primary = resolvePurchase({ ...body, individualSelections: undefined }, checkoutState.payload.settings.membershipPlans, checkoutState.payload.discountCodes || []);
      if (openGroupUpgradeQuote(checkoutState.payload, body, primary)) return json({ code: 'UPGRADE_REVIEW_REQUIRED', message: 'שדרוג מ־Open Gym לקבוצתי עם קיזוז מחייב את מסך השדרוג הקיים. יש להשלים את השדרוג ללא תוספות ואז להוסיף שירותים; לא נוצר חיוב.' }, 409, corsHeaders(request, env));
    } catch { return json({ code: 'UPGRADE_REVIEW_REQUIRED', message: 'הבחירה כוללת שדרוג או קיזוז הדורשים בדיקה. לא נפתח חיוב.' }, 409, corsHeaders(request, env)); }
    return await prepareFamilySplit(request, env, body, purchase, checkoutState);
  }
  if (!splitLine && body.membershipType === 'FAMILY_MEMBERSHIP' && purchase.familyBillingMode === 'CUSTOM_COMBINED'
    && (familyRecurringSelections(purchase.familyMemberPlans, checkoutState?.payload?.settings?.membershipPlans || []).length
      || body.unifiedCheckout === true
      || body.familyPaymentGrouping === 'SEPARATE'
      || new Set(purchase.familyMemberPlans.filter(member => member.participation === 'INCLUDED').flatMap(member => familySelectedPlans(member).map(selection =>
        normalizedBillingPeriod((checkoutState?.payload?.settings?.membershipPlans || []).find(plan => plan.id === selection.membershipType))))).size > 1)
    && env.STATE_STORE?.getFamilySplitCheckout) {
    return await prepareFamilySplit(request, env, body, purchase, checkoutState);
  }
  // Keep legacy one-off behaviour while operators test and enable the service.
  if (body.membershipType === 'FAMILY_MEMBERSHIP' && purchase.familyMemberPlans) {
    const payments = checkoutState?.payload?.payments || [];
    const cancelled = new Set(payments.filter(payment => payment.recurringCancelledAt).map(payment => payment.providerRecurringSaleId));
    const duplicate = purchase.familyMemberPlans.filter(member => member.participation === 'INCLUDED')
      .some(member => payments.some(payment => payment.traineeId === member.memberId
        && payment.status === 'PAID' && payment.providerRecurringSaleId
        && !cancelled.has(payment.providerRecurringSaleId)
        && new Date(payment.timestamp || payment.date).getTime() > Date.now() - 366 * 24 * 60 * 60 * 1000
        && familySelectedPlans(member).some(selection => selection.membershipType === payment.membershipTypePurchased)));
    if (duplicate) return json({ code: 'FAMILY_RECURRING_ALREADY_ACTIVE', message: 'לבן משפחה שנכלל בתשלום כבר קיימת הוראת קבע למסלול שנבחר. לא ניצור חיוב ידני נוסף. בחרו עבורו ״לא לחדש כעת / כבר שולם״ או פנו למנהל לבדיקת הוראת הקבע; היא אינה מתבטלת בעקבות שינוי הבחירה.' }, 409, corsHeaders(request, env));
  }
  const wantsRecurring = purchase.recurring;
  purchase.recurring = wantsRecurring && String(env.RIVHIT_ENABLE_RECURRING).toLowerCase() === 'true';
  if ((purchase.recurringRequired || wantsRecurring) && !purchase.recurring) return json({ code: 'RECURRING_DISABLED', message: 'הוראות הקבע עדיין לא הופעלו בשרת. לא נוצר חיוב חד־פעמי במקום הוראת הקבע.' }, 503, corsHeaders(request, env));
  if (wantsRecurring && body.membershipType === 'FAMILY_MEMBERSHIP') {
    return json({ code: 'FAMILY_RECURRING_UNSUPPORTED', message: 'החבילה כוללת מסלול בהוראת קבע. שילוב הוראת קבע ותשלום ידני דורש חיובים נפרדים לכל מסלול ואינו נתמך עדיין. לא נפתחה סליקה ולא נוצר חיוב; מסלול שכבר משולם בהוראת קבע לא ייגבה שוב במסגרת תשלום משפחתי. יש לפנות למנהל.' }, 422, corsHeaders(request, env));
  }
  if (purchase.recurring) {
    if (!env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN
      || String(env.RIVHIT_RECURRING_CALENDAR_VERIFIED).toLowerCase() !== 'true') {
      return json({ code: 'RECURRING_NOT_READY', message: 'הוראות הקבע עדיין בבדיקת חיבור. יש לפנות למנהל; לא נוצר חיוב.' }, 503, corsHeaders(request, env));
    }
    if (!['MONTHLY', 'MONTHLY_ANNUAL_COMMITMENT'].includes(purchase.billingPeriod)
      || body.membershipType === 'FAMILY_MEMBERSHIP' || purchase.includedSessions || (body.mode === 'ADDON' && !splitLine)) {
      return json({ code: 'RECURRING_UNSUPPORTED_COMBINATION', message: 'המסלול אינו מתאים להוראת קבע. חבילה משפחתית מחייבת תשלום מפוצל; כרטיסייה או תוספת נפרדת שאינה בתהליך המשפחתי אינן נתמכות כאן. לא נוצר חיוב.' }, 422, corsHeaders(request, env));
    }
    const cancelledSeries = new Set((checkoutState?.payload?.payments || []).filter(payment => payment.recurringCancelledAt).map(payment => payment.providerRecurringSaleId));
    if ((checkoutState?.payload?.payments || []).some(payment => payment.traineeId === (splitLine?.beneficiaryId || body.userId)
      && (!payment.membershipTypePurchased || payment.membershipTypePurchased === body.membershipType)
      && payment.providerRecurringSaleId && !payment.recurringCancelledAt
      && !cancelledSeries.has(payment.providerRecurringSaleId)
      && payment.recurringChargeNumber !== undefined
      && new Date(payment.timestamp || payment.date).getTime() > Date.now() - 366 * 24 * 60 * 60 * 1000)) {
      return json({ code: 'RECURRING_ALREADY_ACTIVE', message: 'כבר קיימת הוראת קבע לחשבון הזה. יש לפנות למנהל לפני פתיחת הוראת קבע נוספת; לא נוצר חיוב.' }, 409, corsHeaders(request, env));
    }
    if (!(purchase.amount > 0)) return json({ message: 'הנחה מלאה אינה נתמכת ביצירת הוראת קבע. לא נוצר חיוב.' }, 422, corsHeaders(request, env));
    if (body.recurringAcknowledged !== true) {
      const schedule = recurringSchedule();
      return json({ code: 'RECURRING_CONSENT_REQUIRED', message: `המסלול בהוראת קבע: ₪${purchase.amount} לכל חיוב, כולל החיוב הראשון. ${body.discountCode || purchase.discountCode ? 'ההנחה נשמרת לכל תקופת הוראת הקבע. ' : ''}12 חיובים בסך הכול, ביום ${schedule.billingDay} בכל חודש, ללא חידוש אוטומטי. תאריך תחילת החיובים: ${schedule.start}; בקשה ב־29–31 מתחילה ב־1 בחודש הבא. תוקף המנוי נשאר קלנדרי עד ה־1 בחודש העוקב לחודש ששולם. תוקף ההתקשרות עד ${schedule.endsAt}. לאשר מעבר לדף הוראת הקבע?` }, 409, corsHeaders(request, env));
    }
    purchase.recurringMonths = 12;
  }
  const repeatWarning = () => {
    const matches = repeatedMonthlyPayments(checkoutState?.payload, body, purchase);
    return matches.length && body.repeatPaymentAcknowledged !== true
      ? json({ code: 'REPEAT_MONTHLY_PAYMENT', message: repeatedPaymentMessage(matches) }, 409, corsHeaders(request, env)) : null;
  };
  let creditClaim;
  const clubId = env.CLUB_ID || 'baly-wellness';
  if (!splitLine) {
    let quote;
    try { quote = openGroupUpgradeQuote(checkoutState?.payload, body, purchase); }
    catch {
      return json({ code: 'UPGRADE_REVIEW_REQUIRED', message: 'שדרוג זה דורש בדיקת מנהל: הוראת קבע, חיוב משפחתי או תוקף מיוחד. לא נוצר חיוב נוסף.' }, 409, corsHeaders(request, env));
    }
    if (body.upgradeQuoteKey && !quote) return json({ code: 'UPGRADE_QUOTE_CHANGED',
      message: 'נתוני התשלום או המנוי השתנו מאז אישור הקיזוז. יש לבדוק את המחיר מחדש; לא נוצר חיוב.' }, 409, corsHeaders(request, env));
    if (quote) {
      purchase = { ...purchase, ...quote, amount: quote.amountDue };
      const upgradeQuoteKey = await sign(JSON.stringify({ userId: body.userId, purchase }), env.PAYMENT_SIGNING_SECRET);
      if (body.upgradeQuoteKey !== upgradeQuoteKey) return json({ code: 'OPEN_GROUP_UPGRADE_CONFIRMATION',
        upgradeQuoteKey, ...quote, message: `שדרוג מ־Open Gym לקבוצתי: מחיר המסלול ₪${quote.packageAmount}, קיזוז תשלום Open ששולם החודש ₪${quote.creditAmount}. לתשלום עכשיו ₪${quote.amountDue}. התוקף עד ${quote.upgrade.expiry}, ללא חודש נוסף. להמשיך?` }, 409, corsHeaders(request, env));
      if (!env.STATE_STORE?.reserveFamilyCredit) throw new Error('FAMILY_CREDIT_STORAGE_UNAVAILABLE');
      // Share the durable source-receipt lock with family credit: the same
      // receipt cannot fund both an upgrade and a family checkout.
      creditClaim = await env.STATE_STORE.reserveFamilyCredit(clubId, quote.sourcePaymentId, crypto.randomUUID(), upgradeQuoteKey);
      if (!creditClaim.created) {
        if (creditClaim.fingerprint === upgradeQuoteKey && creditClaim.checkout) return json(creditClaim.checkout, 200, corsHeaders(request, env));
        return json({ code: 'UPGRADE_CHECKOUT_EXISTS', message: 'התשלום הקודם כבר משויך לבקשת קיזוז. יש להשלים את הבקשה הקיימת או לפנות למנהל; לא נפתח חיוב נוסף.' }, 409, corsHeaders(request, env));
      }
    }
  }
  if (body.membershipType === 'FAMILY_MEMBERSHIP' && body.mode === 'PRIMARY' && purchase.familyBillingMode === 'CUSTOM_COMBINED') {
    try {
      purchase.familyMemberPlans = validateFamilySelection(checkoutState?.payload || {}, body.userId, purchase.familyMemberPlans);
    } catch {
      return json({ message: 'יש לבחור לכל מסלול בן משפחה משויך, ללא כפילויות, כשהמשלם הראשי ראשון.' }, 400, corsHeaders(request, env));
    }
    // A partial purchase must never spend credit belonging to an excluded
    // member, nor use the full value of an earlier family package.
    const hasPendingMember = purchase.familyMemberPlans.every(plan => plan.participation === 'INCLUDED')
      && purchase.familyMemberPlans.some(plan => checkoutState.payload.users.some(member => member.id === plan.memberId && member.familyPaymentPending));
    const quote = hasPendingMember ? familyCreditQuote(checkoutState.payload, body.userId, purchase.amount, rivhitEnvironment(env) === 'production')
      : { packageAmount: purchase.amount, creditAmount: 0, amountDue: purchase.amount, sourcePaymentId: null };
    purchase = { ...purchase, ...quote, amount: quote.amountDue };
    const quoteKey = await sign(JSON.stringify({ userId: body.userId, purchase }), env.PAYMENT_SIGNING_SECRET);
    if (body.quoteOnly) return json({ ...quote, quoteKey }, 200, corsHeaders(request, env));
    if (body.quoteKey !== quoteKey) return json({ message: 'פרטי החיוב השתנו. יש לבדוק ולאשר את הסכום מחדש.' }, 409, corsHeaders(request, env));
    const warning = repeatWarning();
    if (warning) return warning;
    if (quote.sourcePaymentId) {
      if (!env.STATE_STORE.reserveFamilyCredit) throw new Error('FAMILY_CREDIT_STORAGE_UNAVAILABLE');
      creditClaim = await env.STATE_STORE.reserveFamilyCredit(clubId, quote.sourcePaymentId, crypto.randomUUID(), quoteKey);
      // Recover a pre-dispatch crash only. The database CAS excludes checkout,
      // fresh claims and concurrent dispatch; never retry an uncertain GetUrl.
      if (!creditClaim.created && creditClaim.recovery_stage === 'RESERVED' && !creditClaim.checkout
        && Date.now() - Date.parse(creditClaim.created_at) > 5 * 60 * 1000
        && env.STATE_STORE.releaseUndispatchedFamilyCredit) {
        const released = await env.STATE_STORE.releaseUndispatchedFamilyCredit(clubId, quote.sourcePaymentId,
          creditClaim.claim_id, body.userId, 'Automatic retry of stale undispatched family checkout');
        if (released) creditClaim = await env.STATE_STORE.reserveFamilyCredit(clubId, quote.sourcePaymentId, crypto.randomUUID(), quoteKey);
      }
      if (!creditClaim.created) {
        if (creditClaim.fingerprint === quoteKey && creditClaim.checkout) return json(creditClaim.checkout, 200, corsHeaders(request, env));
        return json({ message: 'התשלום הקודם כבר משויך לבקשת תשלום משפחתית. יש להשלים אותה או לפנות למנהל; לא נוצר חיוב נוסף.' }, 409, corsHeaders(request, env));
      }
    }
  }
  if (!(body.membershipType === 'FAMILY_MEMBERSHIP' && body.mode === 'PRIMARY' && purchase.familyBillingMode === 'CUSTOM_COMBINED')) {
    const warning = repeatWarning();
    if (warning) return warning;
  }
  const { amount } = purchase;
  const providerAmount = rivhitChargeAmount(amount, env);
  purchase.breakdown = purchaseBreakdown(body, purchase, checkoutState?.payload?.settings?.membershipPlans || []);
  const signedOrder = await createSignedOrder(body, env, purchase);
  if (purchase.recurring && (!env.STATE_STORE?.getRecurringContinuation || !env.STATE_STORE?.saveRecurringContinuation)) return json({ message: 'שמירת המשך התשלום אינה זמינה. לא נפתח דף תשלום; יש לפנות למנהל.' }, 503, corsHeaders(request, env));
  if (purchase.recurring && !await reserveRecurringCheckout(env, decodePayload(signedOrder.split('.')[0]))) {
    const state = await env.STATE_STORE.getClubState(clubId);
    const pending = openRecurringCheckout(state.payload, splitLine?.beneficiaryId || body.userId, body.membershipType);
    return pending ? resumeRecurringPayment(request, env, body, pending, splitLine) : json({ message: 'בקשת התשלום השתנתה. יש לנסות שוב.' }, 409, corsHeaders(request, env));
  }
  if (purchase.recurring && body.discountCode && !splitLine && env.STATE_STORE) {
    const order = decodePayload(signedOrder.split('.')[0]);
    let reserved = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const state = await env.STATE_STORE.getClubState(clubId);
      const coupon = state.payload.discountCodes?.find(code => normalizeDiscountCode(code.code) === normalizeDiscountCode(body.discountCode));
      if (!coupon || coupon.isUsed || coupon.reservedFamilySplitId || coupon.reservedRecurringOrderId) break;
      if (!coupon.isSingleUse) { reserved = true; break; }
      const saved = await env.STATE_STORE.putClubState(clubId, { ...state.payload,
        discountCodes: state.payload.discountCodes.map(code => code === coupon ? { ...code, reservedRecurringOrderId: order.o } : code)
      }, state.revision);
      if (!saved.conflict) { reserved = true; break; }
    }
    if (!reserved) return json({ message: 'קוד ההנחה כבר משויך לבקשה אחרת. לא נפתח חיוב.' }, 409, corsHeaders(request, env));
  }
  if (creditClaim && env.STATE_STORE.markFamilyCreditDispatched
    && !await env.STATE_STORE.markFamilyCreditDispatched(clubId, purchase.sourcePaymentId, creditClaim.claim_id)) {
    return json({ message: 'בקשת הקיזוז השתנתה. יש להתחיל מחדש; לא נשלחה בקשה לספק.' }, 409, corsHeaders(request, env));
  }
  if (amount === 0 && creditClaim) {
    const order = decodePayload(signedOrder.split('.')[0]);
    const creditPayment = { transactionId: `credit-${creditClaim.claim_id}` };
    await persistVerifiedPurchase(env, order, creditPayment);
    await persistVerifiedDiscountUsage(env, order, creditPayment);
    const completed = { completed: true };
    await env.STATE_STORE.saveFamilyCreditCheckout(clubId, purchase.sourcePaymentId, creditClaim.claim_id, completed);
    return json(completed, 200, corsHeaders(request, env));
  }
  const appUrl = new URL(paymentReturnUrl(request, env));
  appUrl.searchParams.set('rivhit', 'success');
  const failedUrl = new URL(paymentReturnUrl(request, env));
  failedUrl.searchParams.set('rivhit', 'failed');
  const webhookUrl = new URL('/api/payments/rivhit/webhook', request.url).toString();
  const recurringOrder = purchase.recurring ? decodePayload(signedOrder.split('.')[0]) : null;
  if (recurringOrder && !await updateRecurringCheckout(env.STATE_STORE, clubId, recurringOrder.o, item => !item.cancelledAt && item.stage === 'RESERVED'
    ? { ...item, stage: 'DISPATCHED', requestDispatchedAt: new Date().toISOString() } : null)) return json({ message: 'הבקשה שוחררה או השתנתה לפני ההפניה. לא נשלחה בקשה לרווחית.' }, 409, corsHeaders(request, env));
  const createResult = await rivhitPost('/GetUrl', {
    GroupPrivateToken: purchase.recurring ? env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN : env.RIVHIT_GROUP_PRIVATE_TOKEN,
    Items: [{ UnitPrice: providerAmount, Quantity: 1, Description: invoiceDescription(checkoutState?.payload?.settings, purchase.label) }],
    CustomerFirstName: customer.firstName,
    CustomerLastName: customer.lastName,
    EmailAddress: body.email ? String(body.email).slice(0, 50) : undefined,
    PhoneNumber: body.phone ? String(body.phone).slice(0, 15) : undefined,
    RedirectURL: appUrl.toString(),
    FailRedirectURL: failedUrl.toString(),
    IPNURL: webhookUrl,
    IPNFailureURL: webhookUrl,
    IPNMethod: 1,
    Currency: 1,
    SaleType: 1,
    NumberOfPayments: 1,
    DocumentLanguage: 'he',
    Custom1: signedOrder,
    UniqueNum: crypto.randomUUID().replace(/-/g, '').slice(0, 20),
    Use3DS: String(env.RIVHIT_USE_3DS).toLowerCase() === 'true',
    ...recurringFieldsFor(purchase, recurringOrder)
  }, env);
  const status = Number(rivhitValue(createResult, 'Status', 'status'));
  const url = rivhitValue(createResult, 'URL', 'Url', 'url');
  const privateSaleToken = rivhitValue(createResult, 'PrivateSaleToken', 'privateSaleToken');
  const publicSaleToken = rivhitValue(createResult, 'PublicSaleToken', 'publicSaleToken');
  let paymentUrlIsTrusted = false;
  try { paymentUrlIsTrusted = new URL(String(url)).origin === new URL(rivhitBaseUrl(env)).origin; } catch { /* invalid provider URL */ }
  if (status !== 0 || !url || !privateSaleToken || !paymentUrlIsTrusted) {
    const providerMessage = rivhitValue(createResult, 'ErrorMessage', 'DebugMessage', 'Message', 'message');
    if (String(providerMessage || '').trim().toLowerCase() === 'account has expired') {
      console.warn('RIVHIT checkout rejected', { code: 'RIVHIT_ACCOUNT_EXPIRED', operation: 'GetUrl' });
      return json({ code: 'RIVHIT_ACCOUNT_EXPIRED', message: 'לא ניתן ליצור דף תשלום לבקשה זו. רווחית החזירה את ההודעה Account has expired. ההודעה לבדה אינה קובעת אם הבעיה בחשבון, בהרשאה או בבקשה המסוימת, ואינה מעידה שפג תוקף המנוי שלך. יש לפנות למנהל לבדיקת הבקשה מול רווחית.' }, 502, corsHeaders(request, env));
    }
    return json({ message: rivhitValue(createResult, 'ErrorMessage', 'DebugMessage', 'Message', 'message') || 'שירות התשלום לא הצליח ליצור דף תשלום. יש לבדוק את הגדרת דף התשלום.' }, 502, corsHeaders(request, env));
  }
  const paymentReference = await createPaymentReference(signedOrder, String(privateSaleToken), String(publicSaleToken || ''), env);
  const checkout = { url: String(url), paymentReference, familyMemberPlans: purchase.familyMemberPlans };
  if (recurringOrder) {
    await saveRecurringContinuation(env.STATE_STORE, env.PAYMENT_SIGNING_SECRET, clubId, recurringOrder.o, recurringOrder.bu || recurringOrder.u,
      { ...checkout, returnOrigin: appUrl.origin });
    await updateRecurringCheckout(env.STATE_STORE, clubId, recurringOrder.o, item => ({ ...item, stage: 'PAGE_AVAILABLE' }));
  }
  if (creditClaim) await env.STATE_STORE.saveFamilyCreditCheckout(clubId, purchase.sourcePaymentId, creditClaim.claim_id, checkout);
  return json(checkout, 200, corsHeaders(request, env));
};

const handleVerifyPayment = async (request, env) => {
  requirePaymentEnv(env);
  const { paymentReference } = await request.json();
  if (!paymentReference) return json({ message: 'חסר מזהה עסקה.' }, 400, corsHeaders(request, env));
  const reference = await verifyPaymentReference(paymentReference, env);
  const expected = await verifySignedOrder(reference.o, env);
  const identity = expected.d === 'REGISTRATION' ? null : await getAuthenticatedSession(request, env.STATE_STORE);
  if (expected.d !== 'REGISTRATION' && (!identity || (expected.u && identity.user_id !== expected.u))) {
    return json({ message: 'לא ניתן לשייך את התשלום למשתמש המחובר.' }, 403, corsHeaders(request, env));
  }
  const { order, payment: providerPayment } = await verifyPaymentWithSetupDiscovery(paymentReference, env);
  const payment = {
    success: true,
    isMock: rivhitEnvironment(env) !== 'production',
    userId: order.u || identity?.user_id,
    membershipType: order.m,
    mode: order.d,
    purchaseVariant: order.v,
    familyMembersCount: order.f,
    familyBillingMode: order.fm,
    familyMemberPlans: order.fp,
    billingPeriod: order.bp,
    termMonths: order.tm,
    recurringMonths: order.rm,
    recurringContractEndsAt: order.rc === 1 ? order.re : undefined,
    includedSessions: order.sc,
    amount: order.a,
    packageAmount: order.fa,
    discountCode: normalizeDiscountCode(order.c) || null,
    ...providerPayment
  };
  await persistVerifiedPurchase(env, order, payment, identity?.user_id);
  if (payment.recurringFailed) return json({ code: 'RECURRING_PAYMENT_FAILED', message: 'רווחית אישרה כשל בחיוב. המסלול הושהה ונשלחה הודעה למנהל. אין לבצע תשלום כפול.' }, 409, corsHeaders(request, env));
  if ((order.rc === 1 || order.ug) && env.STATE_STORE) {
    const state = await env.STATE_STORE.getClubState(env.CLUB_ID || 'baly-wellness');
    payment.membershipExpiry = state?.payload?.users?.find(user => user.id === order.u)?.membershipExpiry;
    payment.openGroupUpgrade = Boolean(order.ug);
  }
  await persistVerifiedDiscountUsage(env, order, payment);
  return json(payment, 200, corsHeaders(request, env));
};

const handleWebhook = async (request, env) => {
  requirePaymentEnv(env);
  const contentType = request.headers.get('Content-Type') || '';
  let payload;
  if (request.method === 'GET') payload = Object.fromEntries(new URL(request.url).searchParams);
  else if (contentType.includes('application/json')) payload = await request.json();
  else payload = Object.fromEntries(await request.formData());
  if (Array.isArray(payload)) payload = payload[0] || {};
  // GET notifications may contain only SaleId. Recover the signed order from
  // the provider, never from client-supplied user or membership fields.
  if (!rivhitValue(payload, 'Custom1', 'custom1')) {
    const saleId = String(rivhitValue(payload, 'SaleId', 'saleId') || '');
    if (!saleId) throw new Error('RIVHIT_WEBHOOK_ORDER_MISSING');
    const result = await rivhitPost('/SaleDetails', { SaleId: saleId }, env);
    const sale = Array.isArray(result.data) ? result.data[0] : (result.Data?.[0] || result.data || result);
    if (Number(result.Status) !== 0 || !sale || String(rivhitValue(sale, 'SaleId', 'saleId')) !== saleId) {
      throw new Error('RIVHIT_PAYMENT_FAILED');
    }
    payload = sale;
  }
  const order = await getOrderFromWebhook(payload, env);
  const payment = await verifyWebhookSale(payload, order, env);
  await persistVerifiedPurchase(env, order, payment);
  await persistVerifiedDiscountUsage(env, order, payment);
  if (order.bs && env.STATE_STORE?.getFamilySplitCheckout) {
    await changeFamilySplit(env.STATE_STORE, env.CLUB_ID || 'baly-wellness', order.u, current => {
      if (!current || current.id !== order.bs) return null;
      return { ...current, items: current.items.map(item => item.id === order.bi && item.memberId === order.bu
        ? { ...item, status: payment.recurringFailed ? 'REVIEW' : item.status === 'PAID' ? 'PAID' : payment.recurringPending ? 'SETUP' : 'PAID', recurringSaleId: payment.recurringSaleId } : item) };
    });
  }
  if (payment.recurringPending) return new Response('OK', { status: 200 });
  return new Response('OK', { status: 200 });
};

const updatePersistedPayment = async (env, clubId, paymentId, patch) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const state = await env.STATE_STORE.getClubState(clubId);
    if (!state) throw new Error('CLUB_STATE_MISSING');
    const payment = (state.payload.payments || []).find(candidate => candidate.id === paymentId);
    if (!payment) throw new Error('PAYMENT_NOT_FOUND');
    const updatedPayment = { ...payment, ...patch };
    const payload = {
      ...state.payload,
      recurringCheckouts: patch.recurringCancelledAt ? (state.payload.recurringCheckouts || []).map(item =>
        item.orderId === payment.recurringOrderId || item.recurringSaleId === payment.providerRecurringSaleId
          ? { ...item, cancelledAt: patch.recurringCancelledAt } : item) : state.payload.recurringCheckouts,
      users: patch.recurringCancelledAt ? state.payload.users.map(user => {
        return Object.entries(user.recurringMemberships || {}).filter(([, contract]) => contract.seriesId === payment.providerRecurringSaleId)
          .reduce((updated, [type, contract]) => {
            const endsAt = contract.paidUntil || clubDate();
            return { ...updated, recurringMemberships: { ...updated.recurringMemberships, [type]: { ...contract, endsAt, cancelledAt: patch.recurringCancelledAt } },
              membershipPlanExpiries: { ...updated.membershipPlanExpiries, [type]: endsAt },
              ...(updated.membershipType === type ? { membershipExpiry: endsAt, membershipExpiryExclusive: true } : {}) };
          }, user);
      }) : state.payload.users,
      payments: (state.payload.payments || []).map(candidate => candidate.id === paymentId ? updatedPayment : candidate)
    };
    const saved = await env.STATE_STORE.putClubState(clubId, payload, state.revision);
    if (!saved.conflict) return updatedPayment;
  }
  throw new Error('PAYMENT_STATE_CONFLICT');
};

const providerSucceeded = result => Number(rivhitValue(result, 'Status', 'status', 'error_code')) === 0;

const handleApi = async (request, env, url) => {
  const origin = request.headers.get('Origin') || '';
  const isPagesDisplayRequest = url.pathname.startsWith('/api/demo/live-display') && origin === 'https://menibl.github.io';
  const headers = isPagesDisplayRequest ? {
    ...corsHeaders(request, env),
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin'
  } : corsHeaders(request, env);
  const liveDisplayHeaders = {
    ...headers,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0'
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  // Bound telemetry DB consumers independently of manual coach commands.
  const telemetry = env.STATE_STORE && /^\/api\/live-display\/[^/]+\/(commands|status)$/.test(url.pathname)
    && (request.method === 'GET' || request.method === 'PUT');
  if (telemetry) {
    const count = remoteReads.get(env.STATE_STORE) || 0;
    if (count >= 2) return new Response(null,{status:429,headers:{...headers,'Retry-After':'2','Cache-Control':'no-store'}});
    remoteReads.set(env.STATE_STORE, count + 1);
  }
  try {
    const clubId = env.CLUB_ID || 'baly-wellness';
    const getIdentity = async ({ allowIncomplete = false, allowViewer = false } = {}) => {
      const session = await getAuthenticatedSession(request, env.STATE_STORE);
      if (!session) return null;
      const account = env.STATE_STORE.getRequestAccount
        ? await env.STATE_STORE.getRequestAccount(session.club_id,session.user_id,
          ['/api/admin/delete-user','/api/payments/rivhit/admin/stuck-checkout-release'].includes(url.pathname))
        : await env.STATE_STORE.getAccount(session.club_id, session.user_id);
      if (!account) return null;
      if (account.role === CALENDAR_VIEWER && !allowViewer && !viewerRouteAllowed(url.pathname, request.method)) return null;
      // Session restoration already loads the canonical profile below. Other
      // requests only need a fresh access flag, not a second full club snapshot.
      let stateAccess;
      if (!allowIncomplete) {
        if (env.STATE_STORE.getClubStateAccess) {
          stateAccess = await env.STATE_STORE.getClubStateAccess(session.club_id, account.user_id);
          const incomplete = stateAccess?.user_exists ? stateAccess.registration_incomplete : account.profile?.registrationIncomplete;
          if (incomplete) return null;
        } else {
          const current = await env.STATE_STORE.getClubState?.(session.club_id);
          const profile = current?.payload?.users?.find(user => user.id === account.user_id) || account.profile;
          if (profile?.registrationIncomplete) return null;
        }
      }
      return { session, account, stateAccess };
    };

    const notifyStateChange = async (stateBefore, stateAfter, targetClubId = clubId) => {
      try {
        await dispatchStateChangePushes(env.STATE_STORE, env, targetClubId, stateBefore, stateAfter);
      } catch (error) {
        console.warn('Unable to dispatch state change push notifications', error?.message || error);
      }
    };

    const loadClubState = async targetClubId => {
      let state = await env.STATE_STORE.getClubState(targetClubId);
      if (!state) return state;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const accounts = env.STATE_STORE.listAccounts ? await env.STATE_STORE.listAccounts(targetClubId) : [];
        if (env.STATE_STORE.updateAccountIdentity) {
          const usersById = new Map((state.payload?.users || []).map(user => [user.id, user]));
          await Promise.all(accounts
            .filter(account => !account.profile && usersById.has(account.user_id))
            .map(account => env.STATE_STORE.updateAccountIdentity(targetClubId, stripCredentials(usersById.get(account.user_id)))));
        }
        const recovered = recoverUsersFromAccounts(state.payload, accounts);
        const repairedFamily = repairPaidFamilyOwners(recovered.payload);
        repairedFamily.payload = { ...repairedFamily.payload, users: (repairedFamily.payload.users || []).map(user => {
          if (!completedLegacyRegistration(user)) return user;
          if ((repairedFamily.payload.payments || []).some(payment => payment.traineeId === user.id && payment.status === 'PAID')) return user;
          repairedFamily.changed = true;
          return unpaidRegistration(user);
        }) };
        const calendarRepair = repairCalendarMemberships(repairedFamily.payload);
        if (!recovered.recoveredUsers.length && !repairedFamily.changed && !calendarRepair.changed) return state;
        const nextPayload = appendUserChangeMessages(state.payload, calendarRepair.payload);
        const result = await env.STATE_STORE.putClubState(targetClubId, nextPayload, state.revision);
        if (!result.conflict) {
          console.warn('Recovered trainee profiles from durable login accounts', { count: recovered.recoveredUsers.length });
          await notifyStateChange(state.payload, nextPayload, targetClubId);
          return { payload: nextPayload, revision: result.revision };
        }
        state = await env.STATE_STORE.getClubState(targetClubId);
        if (!state) return state;
      }
      return state;
    };

    const userForPhone = (state, phone, account = null) => {
      const matches = (state?.payload?.users || []).filter(user =>
        user.role !== CALENDAR_VIEWER && normalizeIsraeliMobile(user.phone) === phone && !(state.payload.deletedUserIds || []).includes(user.id));
      if (account) return matches.find(user => user.id === account.user_id) || null;
      if (matches.length > 1) return null;
      return matches.find(user => user.role === 'TRAINEE') || null;
    };
    const ensurePhoneAccount = async user => {
      // A stale phone index must not replace an existing password.
      const durable = await env.STATE_STORE.getAccount?.(clubId, user.id);
      if (durable) {
        await env.STATE_STORE.updateAccountIdentity?.(clubId, stripCredentials(user));
      } else {
        await env.STATE_STORE.upsertAccount(await accountFromUser(clubId, stripCredentials(user), crypto.randomUUID()));
      }
    };

    if (url.pathname === '/api/bootstrap' && request.method === 'GET') {
      // A single canonical read feeds both session restoration and hydration.
      // Marketing/anonymous/incomplete sessions never receive private club data.
      const identity = publicSurface(request, env, url) === 'app' ? await getIdentity({ allowIncomplete: true }) : null;
      const state = identity ? await loadClubState(identity.session.club_id) : null;
      const user = state?.payload?.users?.find(item => item.id === identity.account.user_id);
      const config = await publicLandingPayload(request, env, url, clubId, user ? state.payload.settings || {} : undefined);
      return json({ config, ...(user ? { user: stripCredentials(user),
        ...(!user.registrationIncomplete ? { state: { ...state, payload: payloadForUser(state.payload, identity.account.user_id, identity.account.role) } } : {}) } : {}) },
      200, { ...headers, 'Cache-Control': 'private, no-store' });
    }
    if (url.pathname === '/api/public/landing' && request.method === 'GET') {
      return json(await publicLandingPayload(request, env, url, clubId), 200, {
        ...headers,
        'Cache-Control': 'no-store'
      });
    }

    const publicLandingMediaMatch = url.pathname.match(/^\/api\/public\/landing-media\/((?:hero|coaching)(?:Mobile)?)$/);
    if (publicLandingMediaMatch && request.method === 'GET') {
      const media = env.STATE_STORE?.getLandingMedia
        ? await env.STATE_STORE.getLandingMedia(clubId, publicLandingMediaMatch[1])
        : null;
      if (!media) return new Response(null, { status: 404, headers });
      return new Response(media.body, {
        status: 200,
        headers: {
          ...headers,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Content-Length': String(media.body.length),
          'Content-Type': media.mime_type
        }
      });
    }

    const landingMediaMatch = url.pathname.match(/^\/api\/landing-media\/((?:hero|coaching)(?:Mobile)?)$/);
    if (landingMediaMatch && request.method === 'PUT') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'Unauthorized' }, 401, headers);
      if (!env.STATE_STORE?.putLandingMedia) return json({ message: 'Landing media storage is not configured' }, 503, headers);
      const slot = landingMediaMatch[1];
      const mimeType = String(request.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
      if (!landingMediaSlots.has(slot) || !landingImageMimeTypes.has(mimeType)) {
        return json({ message: 'יש לבחור תמונת JPG, PNG או WebP.' }, 415, headers);
      }
      const body = new Uint8Array(await request.arrayBuffer());
      if (!body.length || body.length > maxLandingImageBytes) {
        return json({ message: 'התמונה גדולה מדי. הגודל המרבי לאחר כיווץ הוא 800KB.' }, 413, headers);
      }
      const params=url.searchParams;
      let framing=null;
      if(params.has('fit')){
        const fit=params.get('fit');
        const [x,y,zoom]=['x','y','zoom'].map(key=>Number(params.get(key)||NaN));
        if(!['cover','contain'].includes(fit)||![x,y,zoom].every(Number.isFinite)||x<0||x>100||y<0||y>100||zoom<1||zoom>3)
          return json({message:'Invalid framing'},400,headers);
        framing={fit,x,y,zoom};
      }
      const saved = await env.STATE_STORE.putLandingMedia(identity.session.club_id, slot, mimeType, body, framing);
      return json({ ok: true, slot, size: Number(saved.size), updatedAt: saved.updated_at }, 200, headers);
    }

    if (landingMediaMatch && request.method === 'DELETE') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'Unauthorized' }, 401, headers);
      if (!env.STATE_STORE?.deleteLandingMedia) return json({ message: 'Landing media storage is not configured' }, 503, headers);
      await env.STATE_STORE.deleteLandingMedia(identity.session.club_id, landingMediaMatch[1]);
      return json({ ok: true, slot: landingMediaMatch[1] }, 200, headers);
    }

    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const body = await request.json();
      const candidates = env.STATE_STORE.getAccountsByLogin
        ? await env.STATE_STORE.getAccountsByLogin(clubId, body.login)
        : [await env.STATE_STORE.getAccountByLogin(clubId, body.login)].filter(Boolean);
      let account = null;
      for (const candidate of candidates) {
        if (candidate.role === CALENDAR_VIEWER && normalizeLogin(body.login) !== candidate.username_normalized) continue;
        if (await verifyPassword(body.password, candidate.password_hash)) {
          account = candidate;
          break;
        }
      }
      if (!account) {
        return json({ message: 'שם המשתמש או הסיסמה אינם נכונים.' }, 401, headers);
      }
      const state = await loadClubState(clubId);
      const user = state?.payload?.users?.find(candidate => candidate.id === account.user_id);
      if (!user) return json({ message: 'חשבון המשתמש אינו קיים בנתוני המועדון.' }, 409, headers);
      const auth = await createAuthenticatedSession(env.STATE_STORE, clubId, user.id);
      return json({ user: stripCredentials(user) }, 200, { ...headers, 'Set-Cookie': auth.cookie });
    }

    if (url.pathname === '/api/auth/request-phone-code' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const body = await request.json();
      const phone = normalizeIsraeliMobile(body.phone);
      const purpose = String(body.purpose || '').toUpperCase();
      if (!phone || !['LOGIN', 'REGISTER'].includes(purpose)) {
        return json({ message: 'יש להזין מספר טלפון נייד תקין.' }, 400, headers);
      }
      const existingAccount = await env.STATE_STORE.getAccountByLogin(clubId, phone);
      if (existingAccount?.role === CALENDAR_VIEWER) return json({ message: 'חשבון צפייה נכנס בשם משתמש וסיסמה בלבד.' }, 403, headers);
      // An indexed account already determines the response. Verification still
      // reloads the authoritative profile before issuing a session.
      const existingState = existingAccount ? null : await loadClubState(clubId);
      const existingUser = userForPhone(existingState, phone, existingAccount);
      if (existingUser?.role === CALENDAR_VIEWER) return json({ message: 'חשבון צפייה נכנס בשם משתמש וסיסמה בלבד.' }, 403, headers);
      if (purpose === 'LOGIN' && !existingAccount && !existingUser) {
        return json({ ok: false, registrationRequired: true }, 200, headers);
      }
      if (purpose === 'REGISTER' && (existingAccount || existingUser)) {
        return json({ ok: false, loginRequired: true }, 200, headers);
      }
      try {
        const result = await requestPhoneCode({ store: env.STATE_STORE, env, clubId, phone, purpose });
        return json({ ok: true, expiresInSeconds: result.expiresInSeconds, testMode: result.testMode }, 202, headers);
      } catch (error) {
        const response = smsFailureResponse(error, headers);
        if (response) return response;
        throw error;
      }
    }

    if (url.pathname === '/api/auth/verify-registration-phone' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const body = await request.json();
      const phone = normalizeIsraeliMobile(body.phone);
      const verified = phone && await verifyPhoneCode({ store: env.STATE_STORE, env, clubId, phone, purpose: 'REGISTER', code: body.otp });
      if (!verified) return json({ message: 'קוד האימות אינו תקין או שפג תוקפו.' }, 401, headers);
      const state = await loadClubState(clubId);
      if (!state) return json({ message: 'נתוני המועדון אינם מאותחלים.' }, 503, headers);
      // An older registration can have a profile but no login account. Reuse it
      // only after phone ownership was verified, instead of creating a duplicate.
      const existingAccount = await env.STATE_STORE.getAccountByLogin(clubId, phone);
      const existingUser = userForPhone(state, phone, existingAccount);
      if (existingAccount || (state.payload.users || []).some(user => user.role !== CALENDAR_VIEWER && normalizeIsraeliMobile(user.phone) === phone)) {
        if (!existingUser?.registrationIncomplete) return json({ message: 'החשבון כבר רשום. יש להיכנס באמצעות קוד SMS להמשך התהליך.' }, 409, headers);
        if (!existingAccount) await ensurePhoneAccount(existingUser);
        const auth = await createAuthenticatedSession(env.STATE_STORE, clubId, existingUser.id);
        return json({ verified: true, phoneVerificationToken: await createPhoneVerificationToken({ env, clubId, phone }),
          registrationUserId: existingUser.id, user: stripCredentials(existingUser) }, 200, { ...headers, 'Set-Cookie': auth.cookie });
      }
      const now = new Date().toISOString();
      const registrationUser = stripCredentials({
        id: `registration-${crypto.randomUUID()}`,
        name: 'הרשמה בתהליך',
        username: `registration-${phone}`,
        email: '',
        phone,
        role: 'TRAINEE',
        gender: 'MALE',
        age: 0,
        priorityScore: 100,
        membershipStatus: 'DEBT',
        registrationIncomplete: true,
        registrationVerifiedAt: now
      });
      const nextPayload = appendUserChangeMessages(state.payload, {
        ...state.payload,
        users: [registrationUser, ...(state.payload.users || [])]
      });
      const saved = await env.STATE_STORE.putClubState(clubId, nextPayload, state.revision);
      if (saved.conflict) return json(saved, 409, headers);
      await env.STATE_STORE.upsertAccount(await accountFromUser(clubId, registrationUser, crypto.randomUUID()));
      await notifyStateChange(state.payload, nextPayload);
      const phoneVerificationToken = await createPhoneVerificationToken({ env, clubId, phone });
      const auth = await createAuthenticatedSession(env.STATE_STORE, clubId, registrationUser.id);
      return json({
        verified: true,
        phoneVerificationToken,
        registrationUserId: registrationUser.id,
        user: registrationUser
      }, 200, { ...headers, 'Set-Cookie': auth.cookie });
    }

    if (url.pathname === '/api/auth/phone-login' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const body = await request.json();
      const phone = normalizeIsraeliMobile(body.phone);
      const account = phone ? await env.STATE_STORE.getAccountByLogin(clubId, phone) : null;
      if (account?.role === CALENDAR_VIEWER) return json({ message: 'חשבון צפייה נכנס בשם משתמש וסיסמה בלבד.' }, 403, headers);
      const verified = phone && await verifyPhoneCode({ store: env.STATE_STORE, env, clubId, phone, purpose: 'LOGIN', code: body.otp });
      if (!verified) return json({ message: 'מספר הטלפון או קוד האימות אינם תקינים.' }, 401, headers);
      const state = await loadClubState(clubId);
      const user = userForPhone(state, phone, account);
      if (user?.role === CALENDAR_VIEWER) return json({ message: 'חשבון צפייה נכנס בשם משתמש וסיסמה בלבד.' }, 403, headers);
      if (!user) return json({ message: 'חשבון המשתמש אינו קיים בנתוני המועדון.' }, 409, headers);
      if (!account) await ensurePhoneAccount(user);
      const auth = await createAuthenticatedSession(env.STATE_STORE, clubId, user.id);
      return json({ user: stripCredentials(user) }, 200, { ...headers, 'Set-Cookie': auth.cookie });
    }

    if (url.pathname === '/api/auth/session' && request.method === 'GET') {
      const identity = await getIdentity({ allowIncomplete: true });
      if (!identity) return json({ authenticated: false }, 401, headers);
      const state = await loadClubState(identity.session.club_id);
      const user = state?.payload?.users?.find(candidate => candidate.id === identity.account.user_id);
      return user ? json({ authenticated: true, user: stripCredentials(user) }, 200, headers) : json({ authenticated: false }, 401, headers);
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      const identity = await getIdentity({ allowIncomplete: true });
      if (identity) await env.STATE_STORE.deleteSession(identity.session.tokenHash);
      return json({ ok: true }, 200, { ...headers, 'Set-Cookie': clearSessionCookie });
    }

    if (url.pathname === '/api/auth/password' && request.method === 'PUT') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'Unauthorized' }, 401, headers);
      const body = await request.json();
      if (typeof body.password !== 'string' || body.password.length < 8) return json({ message: 'הסיסמה חייבת להכיל לפחות 8 תווים.' }, 400, headers);
      await env.STATE_STORE.updatePassword(identity.session.club_id, identity.account.user_id, await hashPassword(body.password));
      return json({ ok: true }, 200, headers);
    }

    if (url.pathname === '/api/admin/delete-user' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'נדרשת כניסה מחדש.' }, 401, headers);
      if (identity.account.role !== 'MANAGER') return json({ message: 'הפעולה מותרת למנהל בלבד.' }, 403, headers);
      if (origin && origin !== url.origin) return json({ message: 'הפעולה מותרת מאתר המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      if (body.confirm !== true || typeof body.userId !== 'string' || typeof body.password !== 'string' || body.password.length > 1024) return json({ message: 'נדרשים אישור מפורש וסיסמת המנהל.' }, 400, headers);
      const attemptKey = `${identity.session.club_id}:${identity.account.user_id}`;
      const now = Date.now();
      for (const [key, value] of deletionAttempts) if (value.until <= now) deletionAttempts.delete(key);
      const attempt = deletionAttempts.get(attemptKey) || { count: 0, until: now + 15 * 60 * 1000 };
      if (attempt.count >= 5) return json({ message: 'יותר מדי ניסיונות. נסו שוב בעוד 15 דקות.' }, 429, headers);
      attempt.count += 1;
      deletionAttempts.set(attemptKey, attempt);
      if (!await verifyPassword(body.password, identity.account.password_hash)) return json({ message: 'סיסמת המנהל אינה נכונה.' }, 403, headers);
      const state = await env.STATE_STORE.getClubState(identity.session.club_id);
      try { deleteClubUser(state?.payload || {}, body.userId, identity.account.user_id, body.successorId); }
      catch (error) { return json({ message: error.message }, 409, headers); }
      await env.STATE_STORE.deleteClubUser(identity.session.club_id, body.userId, identity.account.user_id, body.successorId);
      deletionAttempts.delete(attemptKey);
      return json({ ok: true }, 200, headers);
    }

    if (url.pathname === '/api/auth/register' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const body = await request.json();
      const user = body.user;
      const familyUsers = Array.isArray(body.familyUsers) ? body.familyUsers : [];
      if (!user?.id || typeof user?.password !== 'string' || user.password.length < 8 || !user?.email || !isValidEmail(user.email) || user.role !== 'TRAINEE') {
        return json({ message: 'פרטי ההרשמה או כתובת האימייל אינם תקינים.' }, 400, headers);
      }
      if (!hasFullPersonName(user.name)) return json({ message: 'יש להזין שם פרטי ושם משפחה.' }, 400, headers);
      const identity = await getIdentity({ allowIncomplete: true });
      const state = await loadClubState(clubId);
      if (!state) return json({ message: 'נתוני המועדון אינם מאותחלים.' }, 503, headers);
      const provisionalUser = identity?.session?.club_id === clubId
        ? state.payload?.users?.find(candidate => candidate.id === identity.account.user_id && candidate.registrationIncomplete)
        : null;
      const completingProvisionalRegistration = Boolean(
        provisionalUser
        && provisionalUser.id === user.id
        && normalizePhone(provisionalUser.phone) === normalizePhone(user.phone)
      );
      if (!completingProvisionalRegistration && !await verifyPhoneVerificationToken({ env, clubId, phone: user.phone, token: body.phoneVerificationToken })) {
        return json({ message: 'אימות מספר הטלפון חסר או שפג תוקפו. יש לשלוח קוד חדש.' }, 401, headers);
      }
      if (familyUsers.length > 5 || (familyUsers.length && (!user.isFamilyPayer || !user.familyId))) {
        return json({ message: 'פרטי החשבון המשפחתי אינם תקינים.' }, 400, headers);
      }
      const registrations = [user, ...familyUsers];
      for (const candidate of registrations) {
        const isFamilyMember = candidate.id !== user.id;
        if (!hasFullPersonName(candidate?.name)) return json({ message: 'יש להזין שם פרטי ושם משפחה לכל בן משפחה.' }, 400, headers);
        if (!candidate?.id || !candidate?.name || !candidate?.username || !candidate?.email || !isValidEmail(candidate.email)
          || typeof candidate.password !== 'string' || candidate.password.length < 8 || candidate.role !== 'TRAINEE'
          || (isFamilyMember && (candidate.familyPayerId !== user.id || candidate.familyId !== user.familyId))) {
          return json({ message: 'חסרים פרטי כניסה תקינים לאחד מבני המשפחה.' }, 400, headers);
        }
      }
      const usernames = registrations.map(candidate => normalizeLogin(candidate.username)).filter(Boolean);
      const phones = registrations.map(candidate => normalizePhone(candidate.phone)).filter(Boolean);
      const emails = [...new Set(registrations.map(candidate => normalizeLogin(candidate.email)).filter(Boolean))];
      if (new Set(usernames).size !== usernames.length || new Set(phones).size !== phones.length) {
        return json({ message: 'שם משתמש או מספר טלפון מופיעים יותר מפעם אחת בהרשמה.' }, 409, headers);
      }
      for (const identityValue of [...usernames, ...phones, ...emails]) {
        const existingAccounts = env.STATE_STORE.getAccountsByLogin
          ? await env.STATE_STORE.getAccountsByLogin(clubId, identityValue)
          : [await env.STATE_STORE.getAccountByLogin(clubId, identityValue)].filter(Boolean);
        if (existingAccounts.some(accountItem => accountItem.user_id !== provisionalUser?.id)) {
          return json({ message: 'שם המשתמש, האימייל או הטלפון כבר רשומים.' }, 409, headers);
        }
      }
      const previousRegistration = state.payload.users?.find(candidate => candidate.id === user.id);
      let safeUser = stripCredentials(pendingMedicalReview({ ...preserveFreezeFields(previousRegistration,user), recurringMemberships: undefined, registrationIncomplete: false,
        registrationVerifiedAt: previousRegistration?.registrationVerifiedAt,
        registrationCompletedAt: previousRegistration?.registrationCompletedAt || new Date().toISOString() }));
      let registrationPayment = body.payment;
      let recurringRegistration;
      if (env.RIVHIT_GROUP_PRIVATE_TOKEN && registrationPayment) {
        if (!registrationPayment.paymentReference) return json({ message: 'נדרש אישור עסקה מאומת. יש לרענן את הדף ולהשלים את אימות התשלום.' }, 400, headers);
        const verified = await verifiedRivhitPayment(registrationPayment.paymentReference, env);
        if (verified.order.u !== user.id || verified.order.d !== 'REGISTRATION') return json({ message: 'התשלום אינו שייך להרשמה הזו.' }, 400, headers);
        if (verified.payment.recurringFailed) return json({ message: 'רווחית אישרה כשל בחיוב. יש להסדיר את ההוראה מול המנהל; אין לבצע חיוב כפול.' }, 409, headers);
        if (verified.order.rc === 1) recurringRegistration = verified;
        const { paymentReference: _reference, ...receipt } = registrationPayment;
        registrationPayment = { ...receipt, id: `payment-rivhit-${verified.payment.transactionId}`, traineeId: user.id,
          discountCode: normalizeDiscountCode(verified.order.c) || null,
          purchaseBreakdown: verified.order.bd,
          familyMemberPlans: verified.order.fp,
          amount: verified.order.a, status: 'PAID', membershipTypePurchased: verified.order.m,
          provider: 'RIVHIT', providerSaleId: verified.payment.saleId, providerTransactionId: verified.payment.transactionId,
          providerRecurringSaleId: verified.payment.recurringSaleId || undefined,
          recurringChargeNumber: verified.payment.recurringChargeNumber,
          purchaseMode: 'REGISTRATION', isMock: rivhitEnvironment(env) !== 'production' };
        if (verified.payment.recurringPending) registrationPayment = undefined;
      }
      if (!registrationPayment) safeUser = unpaidRegistration(safeUser);
      else safeUser = { ...safeUser, ...calendarTerm(safeUser.membershipType) };
      const safeFamilyUsers = familyUsers.map(candidate => {
        const registered = pendingMedicalReview({ ...preserveFreezeFields(undefined,stripCredentials(candidate)), recurringMemberships: undefined,
          registrationCompletedAt: new Date().toISOString(), registrationVerifiedAt: undefined });
        return registrationPayment ? { ...registered, ...calendarTerm(candidate.membershipType) } : unpaidRegistration(registered);
      });
      let nextPayload = appendUserChangeMessages(state.payload, {
        ...state.payload,
        users: [safeUser, ...safeFamilyUsers, ...(state.payload.users || []).filter(candidate => !registrations.some(registration => registration.id === candidate.id))],
        payments: registrationPayment ? [registrationPayment, ...(state.payload.payments || [])] : (state.payload.payments || [])
      });
      if (recurringRegistration) {
        nextPayload = applyRecurringMembershipEvent(nextPayload, recurringRegistration.order, recurringRegistration.payment);
        safeUser = nextPayload.users.find(member => member.id === user.id);
      }
      const saved = await env.STATE_STORE.putClubState(clubId, nextPayload, state.revision);
      if (saved.conflict) return json(saved, 409, headers);
      for (const candidate of registrations) {
        const completedCandidate = candidate.id === user.id ? safeUser : safeFamilyUsers.find(member => member.id === candidate.id);
        await env.STATE_STORE.upsertAccount(await accountFromUser(clubId, completedCandidate, candidate.password));
      }
      await notifyStateChange(state.payload, nextPayload);
      const auth = await createAuthenticatedSession(env.STATE_STORE, clubId, safeUser.id);
      return json({ user: safeUser, familyUsers: safeFamilyUsers, revision: saved.revision }, 201, { ...headers, 'Set-Cookie': auth.cookie });
    }

    if (url.pathname === '/api/auth/family-members' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'TRAINEE') return json({ message: 'Unauthorized' }, 401, headers);
      const body = await request.json();
      const candidate = body.user;
      if (!hasFullPersonName(candidate?.name)) return json({ message: 'יש להזין שם פרטי ושם משפחה עבור בן המשפחה.' }, 400, headers);
      const state = await loadClubState(identity.session.club_id);
      const payer = state?.payload?.users?.find(userItem => userItem.id === identity.account.user_id);
      const familyMembers = state?.payload?.users?.filter(userItem => userItem.familyId && userItem.familyId === payer?.familyId) || [];
      if (!payer || (payer.familyPayerId && payer.familyPayerId !== payer.id) || (payer.familyId && !payer.isFamilyPayer) || familyMembers.length >= 6) {
        return json({ message: 'אין מקום נוסף בחשבון המשפחתי או שהמשתמש אינו המשלם הראשי.' }, 403, headers);
      }
      if (!candidate?.id || !candidate?.name || !candidate?.username || !candidate?.email || !isValidEmail(candidate.email)
        || typeof candidate.password !== 'string' || candidate.password.length < 8 || candidate.role !== 'TRAINEE'
        || candidate.familyPayerId !== payer.id || candidate.familyId !== (payer.familyId || `fam-${payer.id}`)
        || state.payload.users.some(existing => existing.id === candidate.id)) {
        return json({ message: 'פרטי בן המשפחה או פרטי הכניסה אינם תקינים.' }, 400, headers);
      }
      for (const identityValue of [candidate.username, candidate.phone].filter(Boolean)) {
        if (await env.STATE_STORE.getAccountByLogin(identity.session.club_id, identityValue)) {
          return json({ message: 'שם המשתמש, האימייל או הטלפון כבר רשומים.' }, 409, headers);
        }
      }
      const emailAccounts = env.STATE_STORE.getAccountsByLogin
        ? await env.STATE_STORE.getAccountsByLogin(identity.session.club_id, candidate.email)
        : [await env.STATE_STORE.getAccountByLogin(identity.session.club_id, candidate.email)].filter(Boolean);
      if (emailAccounts.some(accountItem => accountItem.user_id !== payer.id && (!payer.familyId || accountItem.profile?.familyId !== payer.familyId))) {
        return json({ message: 'כתובת האימייל כבר רשומה בחשבון שאינו שייך למשפחה.' }, 409, headers);
      }
      const hasPaidSlot = payer.membershipType === 'FAMILY_MEMBERSHIP' && payer.membershipStatus === 'ACTIVE'
        && payer.familyBillingMode !== 'CUSTOM_COMBINED' && familyMembers.length < Number(payer.familyMembersCount || 0);
      const familyId = payer.familyId || `fam-${payer.id}`;
      const familyName = payer.familyName || String(candidate.familyName || `משפחת ${payer.name}`).slice(0, 100);
      const safeUser = pendingMedicalReview({
        ...preserveFreezeFields(undefined,stripCredentials(candidate)),
        registrationCompletedAt: new Date().toISOString(), registrationVerifiedAt: undefined,
        recurringMemberships: undefined,
        familyId, familyName, familyPayerId: payer.id, isFamilyPayer: false,
        membershipType: hasPaidSlot ? 'FAMILY_MEMBERSHIP' : candidate.membershipType,
        membershipStatus: hasPaidSlot ? 'ACTIVE' : 'DEBT',
        membershipExpiry: hasPaidSlot ? payer.membershipExpiry : new Date().toISOString().slice(0, 10),
        familyPaymentPending: !hasPaidSlot,
        secondaryMemberships: [], nutritionPlanPaid: false, requestedWorkoutPlan: false,
        personalTrainingRemaining: 0, duoTrainingRemaining: 0, offlinePaymentApproved: false,
      });
      const nextPayload = appendUserChangeMessages(state.payload, {
        ...state.payload,
        users: [safeUser, ...(state.payload.users || []).map(existing => existing.id === payer.id
          ? { ...existing, familyId, familyName, isFamilyPayer: true } : existing)]
      });
      const saved = await env.STATE_STORE.putClubState(identity.session.club_id, nextPayload, state.revision);
      if (saved.conflict) return json(saved, 409, headers);
      await env.STATE_STORE.upsertAccount(await accountFromUser(identity.session.club_id, safeUser, candidate.password));
      await notifyStateChange(state.payload, nextPayload, identity.session.club_id);
      return json({ user: safeUser, revision: saved.revision }, 201, headers);
    }
    if (url.pathname === '/api/admin/announcements/sms-test' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'נדרשת הרשאת מנהל.' }, 403, headers);
      const body = await request.json();
      if (!env.PULSEEM_API_KEY || !env.PULSEEM_FROM_NUMBER) return json({ message: 'שירות SMS אינו מוגדר.' }, 503, headers);
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const state = await env.STATE_STORE.getClubState(identity.session.club_id);
          const manager = state?.payload?.users?.find(user => user.id === identity.account.user_id);
          if (!manager) return json({ message: 'המנהל לא נמצא.' }, 404, headers);
          const result = queueAnnouncementSmsTest(state.payload, body, manager);
          if (result.payload === state.payload) return json(result.preview, 200, headers);
          const saved = await env.STATE_STORE.putClubState(identity.session.club_id, result.payload, state.revision);
          if (saved.conflict) continue;
          return json(result.preview, 201, headers);
        }
        return json({ message: 'הנתונים השתנו. יש לנסות שוב.' }, 409, headers);
      } catch (error) { return json({ message: error.status ? error.message : 'בדיקת SMS נכשלה.' }, error.status || 500, headers); }
    }
    if (url.pathname === '/api/admin/announcements' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'נדרשת הרשאת מנהל.' }, 403, headers);
      const body = await request.json();
      if (body?.sendSms === true && (!env.PULSEEM_API_KEY || !env.PULSEEM_FROM_NUMBER)) return json({ message: 'שירות SMS אינו מוגדר. אפשר לפרסם ללא SMS.' }, 503, headers);
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const state = await env.STATE_STORE.getClubState(identity.session.club_id);
          const manager = state?.payload?.users?.find(user => user.id === identity.account.user_id);
          if (!manager) return json({ message: 'המנהל לא נמצא.' }, 404, headers);
          const result = queueAnnouncement(state.payload, body, manager);
          if (result.reused) return json({ announcement: result.announcement, revision: state.revision }, 200, headers);
          const saved = await env.STATE_STORE.putClubState(identity.session.club_id, result.payload, state.revision);
          if (saved.conflict) continue;
          await notifyStateChange(state.payload, result.payload, identity.session.club_id);
          return json({ announcement: result.announcement, revision: saved.revision }, 201, headers);
        }
        return json({ message: 'הנתונים השתנו. יש לנסות שוב.' }, 409, headers);
      } catch (error) { return json({ message: error.status ? error.message : 'פרסום ההודעה נכשל.' }, error.status || 500, headers); }
    }
    if (url.pathname === '/api/admin/medical-certificate' && request.method === 'POST') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'נדרשת הרשאת מנהל.' }, 403, headers);
      const body = await request.json();
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const state = await env.STATE_STORE.getClubState(identity.session.club_id);
          const user = state?.payload?.users?.find(member => member.id === body.userId && member.role === 'TRAINEE');
          if (!user) return json({ message: 'המתאמן לא נמצא.' }, 404, headers);
          const updated = reviewMedicalCertificate(user, body, { id: identity.account.user_id });
          if (updated === user) return json({ user, revision: state.revision }, 200, headers);
          const result = await env.STATE_STORE.putClubState(identity.session.club_id, { ...state.payload,
            users: state.payload.users.map(member => member.id === user.id ? updated : member) }, state.revision);
          if (!result.conflict) return json({ user: updated, revision: result.revision }, 200, headers);
        }
        return json({ message: 'הנתונים השתנו. יש לרענן ולנסות שוב.' }, 409, headers);
      } catch (error) { return json({ message: error.status ? error.message : 'שמירת האישור הרפואי נכשלה.' }, error.status || 500, headers); }
    }
    if (url.pathname === '/api/push/public-key' && request.method === 'GET') {
      return isPushConfigured(env)
        ? json({publicKey: env.VAPID_PUBLIC_KEY}, 200, headers)
        : json({message: 'Push notifications are not configured'}, 503, headers);
    }
    if (url.pathname === '/api/push/subscriptions' && request.method === 'POST') {
      if (!env.STATE_STORE || !isPushConfigured(env)) return json({message: 'Push notifications are not configured'}, 503, headers);
      const identity = await getIdentity();
      if (!identity) return json({message: 'Unauthorized'}, 401, headers);
      const subscription = validatePushSubscription(await request.json());
      if (!subscription) return json({message: 'Invalid push subscription'}, 400, headers);
      await env.STATE_STORE.upsertPushSubscription(
        identity.session.club_id,
        identity.account.user_id,
        subscription,
        request.headers.get('User-Agent')?.slice(0, 500)
      );
      return json({ok: true}, 201, headers);
    }
    if (url.pathname === '/api/push/subscriptions' && request.method === 'DELETE') {
      if (!env.STATE_STORE) return json({message: 'Database is not configured'}, 503, headers);
      const identity = await getIdentity();
      if (!identity) return json({message: 'Unauthorized'}, 401, headers);
      const body = await request.json().catch(() => ({}));
      await env.STATE_STORE.deletePushSubscription(identity.session.club_id, identity.account.user_id, body.endpoint);
      return json({ok: true}, 200, headers);
    }
    if (url.pathname === '/api/push/test' && request.method === 'POST') {
      if (!env.STATE_STORE || !isPushConfigured(env)) return json({message: 'Push notifications are not configured'}, 503, headers);
      const identity = await getIdentity();
      if (!identity) return json({message: 'Unauthorized'}, 401, headers);
      const body = await request.json().catch(() => ({}));
      const subscription = validatePushSubscription(body);
      if (!subscription) return json({message: 'Invalid push subscription'}, 400, headers);
      const result = await sendPushToUsers(env.STATE_STORE, env, identity.session.club_id, [identity.account.user_id], {
        title: 'התראות BALY WELLNESS פעילות',
        body: 'המכשיר מחובר בהצלחה לקבלת עדכונים ותזכורות.',
        tag: `push-test-${identity.account.user_id}`,
        url: '/',
      }, subscription.endpoint);
      return json({ok: true, ...result}, 200, headers);
    }
    if (url.pathname === '/api/demo/live-display/schedule' && request.method === 'PUT') {
      const body = await request.json();
      if (!Array.isArray(body?.programs) || body.programs.length > 250) return json({ message: 'Invalid schedule' }, 400, headers);
      const programs = body.programs.filter(program => program?.id && program.status === 'PUBLISHED' && program.sessionDate && program.sessionTime);
      if (env.STATE_STORE) await env.STATE_STORE.setActiveProgram(DEMO_DISPLAY_SCHEDULE_ID, { programs });
      else liveDisplayState.demoSchedule = programs;
      return json({ ok: true, count: programs.length }, 200, headers);
    }
    if (url.pathname === '/api/demo/live-display/active' && request.method === 'GET') {
      const scheduled = await scheduledDemoProgram(env);
      let program = env.STATE_STORE ? await env.STATE_STORE.getActiveProgram(DEMO_DISPLAY_CLUB_ID) : liveDisplayState.demoProgram;
      if (shouldPromoteScheduledDisplay(scheduled, program)) {
        program = scheduledActivatedProgram(scheduled);
        if (env.STATE_STORE) await env.STATE_STORE.setActiveProgram(DEMO_DISPLAY_CLUB_ID, program);
        else liveDisplayState.demoProgram = program;
      }
      return program ? json({ program }, 200, liveDisplayHeaders) : new Response(null, { status: 204, headers: liveDisplayHeaders });
    }
    if (url.pathname === '/api/demo/live-display/active' && request.method === 'PUT') {
      const body = await request.json();
      if (!body?.program?.id) return json({ message: 'Invalid program' }, 400, headers);
      const program = manuallyActivatedProgram(body.program);
      if (env.STATE_STORE) await env.STATE_STORE.setActiveProgram(DEMO_DISPLAY_CLUB_ID, program);
      else liveDisplayState.demoProgram = program;
      return json({ ok: true, programId: program.id, displayRevision: program.displayRevision }, 200, liveDisplayHeaders);
    }
    const demoCommandMatch = url.pathname.match(/^\/api\/demo\/live-display\/([^/]+)\/commands$/);
    if (demoCommandMatch && request.method === 'GET') {
      const programId = `demo:${decodeURIComponent(demoCommandMatch[1])}`;
      return json(env.STATE_STORE ? await env.STATE_STORE.getCommand(programId) : liveDisplayState.commands.get(programId) || null, 200, headers);
    }
    if (demoCommandMatch && request.method === 'POST') {
      const command = await request.json();
      if (!command?.id || !command?.action) return json({ message: 'Invalid command' }, 400, headers);
      const programId = `demo:${decodeURIComponent(demoCommandMatch[1])}`;
      if (env.STATE_STORE) await env.STATE_STORE.setCommand(programId, command); else liveDisplayState.commands.set(programId, command);
      return json({ ok: true }, 200, headers);
    }
    const demoStatusMatch = url.pathname.match(/^\/api\/demo\/live-display\/([^/]+)\/status$/);
    if (demoStatusMatch && request.method === 'GET') {
      const programId = `demo:${decodeURIComponent(demoStatusMatch[1])}`;
      const status = env.STATE_STORE ? await env.STATE_STORE.getStatus(programId) : liveDisplayState.statuses.get(programId);
      return status ? json(status, 200, headers) : new Response(null, { status: 204, headers });
    }
    if (demoStatusMatch && request.method === 'PUT') {
      const status = await request.json();
      const programId = `demo:${decodeURIComponent(demoStatusMatch[1])}`;
      if (env.STATE_STORE) await env.STATE_STORE.setStatus(programId, status); else liveDisplayState.statuses.set(programId, status);
      return json({ ok: true }, 200, headers);
    }
    if (url.pathname === '/api/live-display/active' && request.method === 'GET') {
      const targetClubId = env.CLUB_ID || 'baly-wellness';
      const program = env.STATE_STORE ? await readClubDisplay(env.STATE_STORE, targetClubId) : liveDisplayState.program;
      if (program?.displayRevision && url.searchParams.get('known') === program.displayRevision)
        return json({ unchanged:true }, 200, liveDisplayHeaders);
      return program ? json({ program }, 200, liveDisplayHeaders) : new Response(null, { status: 204, headers: liveDisplayHeaders });
    }
    if (url.pathname === '/api/live-display/active' && request.method === 'PUT') {
      const identity = await getIdentity();
      if (!identity || !['MANAGER', 'COACH'].includes(identity.account.role)) return json({ message: 'Unauthorized' }, 401, headers);
      const body = await request.json();
      if (!body?.program?.id) return json({ message: 'Invalid program' }, 400, headers);
      const program = manuallyActivatedProgram(body.program);
      if (env.STATE_STORE) await readClubDisplay(env.STATE_STORE, clubId, new Date(), program);
      else liveDisplayState.program = program;
      return json({ ok: true, programId: program.id, displayRevision: program.displayRevision }, 200, liveDisplayHeaders);
    }
    const commandMatch = url.pathname.match(/^\/api\/live-display\/([^/]+)\/commands$/);
    if (commandMatch && request.method === 'GET') {
      const programId = decodeURIComponent(commandMatch[1]);
      return json(env.STATE_STORE ? await env.STATE_STORE.getCommand(programId) : liveDisplayState.commands.get(programId) || null, 200, headers);
    }
    if (commandMatch && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity || !['MANAGER', 'COACH'].includes(identity.account.role)) return json({ message: 'Unauthorized' }, 401, headers);
      const command = await request.json();
      if (!command?.id || !command?.action) return json({ message: 'Invalid command' }, 400, headers);
      const programId = decodeURIComponent(commandMatch[1]);
      if (env.STATE_STORE) await env.STATE_STORE.setCommand(programId, command); else liveDisplayState.commands.set(programId, command);
      return json({ ok: true }, 200, headers);
    }
    const statusMatch = url.pathname.match(/^\/api\/live-display\/([^/]+)\/status$/);
    if (statusMatch && request.method === 'GET') {
      const programId = decodeURIComponent(statusMatch[1]);
      const status = env.STATE_STORE ? await env.STATE_STORE.getStatus(programId) : liveDisplayState.statuses.get(programId);
      return status ? json(status, 200, headers) : new Response(null, { status: 204, headers });
    }
    if (statusMatch && request.method === 'PUT') {
      const status = await request.json();
      const programId = decodeURIComponent(statusMatch[1]);
      if (env.STATE_STORE) await env.STATE_STORE.setStatus(programId, status); else liveDisplayState.statuses.set(programId, status);
      return json({ ok: true }, 200, headers);
    }
    if (url.pathname === '/api/attendance/coach-exception' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      if (!['MANAGER', 'COACH'].includes(identity.account.role)) return json({ message: 'אישור חריג מותר למאמן או למנהל בלבד.' }, 403, headers);
      const body = await request.json(), token = crypto.randomUUID();
      for (let attempt = 0; attempt < 4; attempt++) {
        const state = await loadClubState(identity.session.club_id);
        if (!state) return json({ message: 'נתוני המועדון אינם זמינים.' }, 503, headers);
        let payload, approval;
        try {
          if (body.action === 'CREATE') { approval = createCoachArrivalApproval(state.payload, identity.account.user_id, body, token); payload = approval.payload; }
          else if (body.action === 'HISTORICAL') payload = recordHistoricalCoachArrival(state.payload, identity.account.user_id, body);
          else return json({ message: 'פעולת אישור אינה תקינה.' }, 400, headers);
        } catch (error) { return json({ message: error.message }, 400, headers); }
        if (payload === state.payload) return json(coachArrivalResult(payload, body.traineeId, body, true), 200, headers);
        const saved = await env.STATE_STORE.putClubState(identity.session.club_id, payload, state.revision);
        if (saved.conflict) continue;
        for (const user of payload.users || []) {
          if (state.payload.users.find(u => u.id === user.id) !== user) await env.STATE_STORE.updateAccountIdentity?.(identity.session.club_id, stripCredentials(user));
        }
        await notifyStateChange(state.payload, payload, identity.session.club_id);
        return json(approval ? { code: approval.code, expiresAt: approval.expiresAt } : coachArrivalResult(payload, body.traineeId, body), 200, headers);
      }
      return json({ message: 'הנתונים השתנו במקביל. יש לנסות שוב.' }, 409, headers);
    }
    if (url.pathname === '/api/attendance/arrival' && ['GET', 'POST'].includes(request.method)) {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      const body = request.method === 'POST' ? await request.json() : null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const state = await loadClubState(identity.session.club_id);
        if (!state) return json({ message: 'נתוני המועדון אינם זמינים.' }, 503, headers);
        let payload;
        let scan;
        try {
          if (!body) return json({ choices: clubArrivalChoices(state.payload, identity.account.user_id) }, 200, headers);
          if (body.action === 'SCAN') {
            scan = String(body.code).startsWith(COACH_EXCEPTION_PREFIX) ? recordCoachExceptionScan(state.payload, identity.account.user_id, body) : recordClubScan(state.payload, identity.account.user_id, body);
            payload = scan.payload;
          } else payload = String(body.code).startsWith(COACH_EXCEPTION_PREFIX) ? redeemCoachArrivalApproval(state.payload, identity.account.user_id, body) : recordClubArrival(state.payload, identity.account.user_id, body);
        } catch (error) { return json({ message: error.message }, 400, headers); }
        const arrivalResult = String(body.code).startsWith(COACH_EXCEPTION_PREFIX) ? coachArrivalResult : clubArrivalResult;
        if (payload === state.payload) return json(scan ? { choices: scan.choices, error: scan.error } : arrivalResult(payload, identity.account.user_id, body, true), 200, headers);
        const saved = await env.STATE_STORE.putClubState(identity.session.club_id, payload, state.revision,
          { bookingMutation: { actorId: identity.account.user_id, action: 'ARRIVAL', targets: bookingMutationTargets(state.payload, payload) } });
        if (saved.conflict) continue;
        if (env.STATE_STORE.updateAccountIdentity) {
          for (const user of payload.users) {
            if (state.payload.users.find(u => u.id === user.id) !== user) await env.STATE_STORE.updateAccountIdentity(identity.session.club_id, stripCredentials(user));
          }
        }
        await notifyStateChange(state.payload, payload, identity.session.club_id);
        return json(scan ? { choices: scan.choices, error: scan.error } : arrivalResult(payload, identity.account.user_id, body), 200, headers);
      }
      return json({ message: 'היומן השתנה במקביל. יש לנסות שוב.' }, 409, headers);
    }
    if (url.pathname === '/api/workouts/exercise-values' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      const body = await request.json();
      for (let attempt = 0; attempt < 4; attempt++) {
        const state = await loadClubState(identity.session.club_id);
        if (!state) return json({ message: 'נתוני המועדון אינם זמינים.' }, 503, headers);
        let payload;
        try { payload = updateExerciseWorkingValues(state.payload, identity.account.user_id, body); }
        catch (error) { return json({ message: error.message }, error.status || 400, headers); }
        const saved = await env.STATE_STORE.putClubState(identity.session.club_id, payload, state.revision);
        if (saved.conflict) continue;
        const values = payload.workoutPlans.find(plan => plan.id === body.planId).exercises.find(ex => ex.id === body.exerciseId).workingValues;
        return json({ workingValues: values }, 200, headers);
      }
      return json({ message: 'התוכנית עודכנה במקביל. יש לרענן ולנסות שוב.' }, 409, headers);
    }
    if (['/api/admin/remote-agents','/api/remote-consent','/api/my-agents'].includes(url.pathname)) return remoteAgents(request,env,getIdentity);
    if (url.pathname === '/api/admin/connect-access') return env.connectHandler?.(request,env,getIdentity) ?? new Response(null,{status:404});
    if (url.pathname==='/api/team-consent') return teamRead(request,env,()=>getIdentity({
      allowViewer:/^preview-calendar_viewer(?:-(dot|claude|grok|muse|local|other))?$/.test(url.searchParams.get('remote'))
    }));
    if (url.pathname === '/api/connect-read') return env.connectHandler?.(request,env,getIdentity) ?? new Response(null,{status:404});
    if (url.pathname.startsWith('/api/connect-pilot/')) {
      return await connectPilot(request,env,getIdentity);
    }
    if (url.pathname === '/api/bookings/calendar-view' && request.method === 'GET') {
      const identity = await getIdentity({ allowViewer: true });
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      if (!['MANAGER','COACH',CALENDAR_VIEWER].includes(identity.account.role)) return json({ message: 'אין הרשאה לצפות ביומן הצוות.' }, 403, headers);
      // Same request, fresh revision from the authorization query. Never cache identities.
      if (identity.stateAccess?.user_exists && identity.stateAccess.revision != null
        && String(identity.stateAccess.revision) === url.searchParams.get('sinceRevision')) {
        return json({ unchanged: true, revision: Number(identity.stateAccess.revision), serverTime: new Date().toISOString() },
          200, { ...headers, 'Cache-Control': 'private, no-store' });
      }
      const state = env.STATE_STORE.getCalendarSnapshot
        ? await env.STATE_STORE.getCalendarSnapshot(identity.session.club_id, url.searchParams.get('sinceRevision')) : await loadClubState(identity.session.club_id);
      if (!state) return json({ message: 'היומן אינו זמין.' }, 503, headers);
      const cache = { ...headers, 'Cache-Control': 'private, no-store' };
      if (String(state.revision) === url.searchParams.get('sinceRevision')) return json({ unchanged: true, revision: Number(state.revision), serverTime: new Date().toISOString() }, 200, cache);
      const view = calendarViewerPayload(state.payload, identity.account.user_id);
      return json({ revision: Number(state.revision), sessions: view.sessions, openGymSessions: view.openGymSessions, users: view.users, serverTime: new Date().toISOString() }, 200, cache);
    }
    if (url.pathname === '/api/bookings/history' && request.method === 'GET') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      const actorId = url.searchParams.get('userId') || identity.account.user_id;
      if (actorId !== identity.account.user_id && !['MANAGER','COACH'].includes(identity.account.role)) return json({ message: 'אין הרשאה להיסטוריה זו.' }, 403, headers);
      const date = url.searchParams.get('date');
      const beforeAt = url.searchParams.get('beforeAt'), beforeId = url.searchParams.get('beforeId');
      if ((date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) || Boolean(beforeAt) !== Boolean(beforeId) || (beforeAt && !Number.isFinite(Date.parse(beforeAt))) || (beforeId && !/^[a-f0-9]{64}$/.test(beforeId))) return json({ message: 'מסנן היסטוריה אינו תקין.' }, 400, headers);
      const history = env.STATE_STORE.getBookingHistory ? await env.STATE_STORE.getBookingHistory(identity.session.club_id, actorId, { date, beforeAt, beforeId }) : { events: [], next: null };
      if (!beforeAt) {
        const state = await env.STATE_STORE.getCalendarSnapshot?.(identity.session.club_id) || await loadClubState(identity.session.club_id);
        // The full state carries legacy operation timestamps, unlike the staff
        // privacy projection. Read only on initial history load, never polling.
        const legacyState = state?.payload?.sessions?.some(s => s.bookingOperations) ? state : await loadClubState(identity.session.club_id);
        const archived = new Set(history.archived || []);
        const legacy = bookingHistoryFromPayload(legacyState?.payload || {}, actorId).filter(event => (!date || event.date === date) && !archived.has(`${event.kind}:${event.sessionId}`));
        const key = event => [event.kind,event.sessionId,event.action,event.at || '',event.status].join('|');
        const known = new Set(history.events.map(key));
        history.events.push(...legacy.filter(event => !known.has(key(event))));
      }
      return json({ events: history.events.map(publicBookingEvent), next: history.next }, 200, { ...headers, 'Cache-Control': 'private, no-store' });
    }
    if (url.pathname === '/api/bookings/calendar' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      const body = await request.json();
      if (env.STATE_STORE.changeCalendarBooking) {
        const result = await env.STATE_STORE.changeCalendarBooking(identity.session.club_id, identity.account.user_id, body);
        if (result.previous) await notifyStateChange(result.previous, result.state.payload, identity.session.club_id);
        const scoped = { revision: result.state.revision, payload: payloadForUser(result.state.payload, identity.account.user_id, identity.account.role) };
        return json(result.rejected ? { message: result.message, state: scoped } : { receipt: result.receipt, state: scoped }, result.rejected ? 422 : 200,
          { ...headers, 'Cache-Control': 'private, no-store' });
      }
      for (let attempt = 0; attempt < 8; attempt++) {
        const state = await loadClubState(identity.session.club_id);
        if (!state) return json({ message: 'נתוני המועדון אינם זמינים.' }, 503, headers);
        let changed;
        try { changed = changeCalendarBooking(state.payload, identity.account.user_id, body); }
        catch (error) { return json({ message: error.message, state: { revision: state.revision,
          payload: payloadForUser(state.payload, identity.account.user_id, identity.account.role) } }, 422,
          { ...headers, 'Cache-Control': 'private, no-store' }); }
        let revision = state.revision;
        if (changed.payload !== state.payload) {
          const saved = await env.STATE_STORE.putClubState(identity.session.club_id, changed.payload, state.revision);
          if (saved.conflict) continue;
          revision = saved.revision;
          // Notification failure must not turn a committed booking into a failed
          // response. Retrying the operation returns the persisted receipt.
          await notifyStateChange(state.payload, changed.payload, identity.session.club_id).catch(error => console.error('Booking notification deferred', error?.name));
        }
        return json({ receipt: changed.receipt, state: { revision,
          payload: payloadForUser(changed.payload, identity.account.user_id, identity.account.role) } }, 200,
          { ...headers, 'Cache-Control': 'private, no-store' });
      }
      return json({ message: 'היומן מתעדכן כעת. יש לנסות שוב; לא תיווצר הרשמה כפולה.' }, 409, headers);
    }
    if (url.pathname === '/api/bookings/personal' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity) return json({ message: 'יש להתחבר מחדש.' }, 401, headers);
      const body = await request.json();
      for (let attempt = 0; attempt < 4; attempt++) {
        const state = await loadClubState(identity.session.club_id);
        if (!state) return json({ message: 'נתוני המועדון אינם זמינים.' }, 503, headers);
        let payload;
        try { payload = changePersonalBooking(state.payload, identity.account.user_id, body); }
        catch (error) { return json({ message: error.message }, 400, headers); }
        if (payload === state.payload) return json({ ok: true }, 200, headers);
        const saved = await env.STATE_STORE.putClubState(identity.session.club_id, payload, state.revision,
          { bookingMutation: { actorId: identity.account.user_id, action: body.action, targets: [{ kind: 'SESSION', id: body.sessionId }] } });
        if (saved.conflict) continue;
        if (env.STATE_STORE.updateAccountIdentity) {
          for (const user of payload.users) {
            const before = state.payload.users.find(candidate => candidate.id === user.id);
            if (before !== user) await env.STATE_STORE.updateAccountIdentity(identity.session.club_id, stripCredentials(user));
          }
        }
        await notifyStateChange(state.payload, payload, identity.session.club_id);
        return json({ ok: true }, 200, headers);
      }
      return json({ message: 'היומן השתנה במקביל. יש לרענן ולנסות שוב.' }, 409, headers);
    }
    if (url.pathname === '/api/admin/family-payer-transfer' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER' || identity.session.club_id !== clubId
        || (origin && origin !== url.origin)) return json({ message: 'החלפת משלם משפחתי זמינה למנהל המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      if (!['preview', 'confirm', 'status'].includes(body.action)) return json({ message: 'יש לבחור פעולה תקינה.' }, 400, headers);
      const state = await env.STATE_STORE.getClubState(clubId);
      const transferStatus = (payload, record) => {
        if (!record) return { transfer: null };
        const series = record.seriesIds.map(seriesId => {
          const sync = payload.recurringCheckouts?.find(item => String(item.recurringSaleId).toLowerCase() === seriesId)?.customerNameSync;
          return { seriesId, status: sync?.status || 'PENDING', code: sync?.code, name: sync?.name };
        });
        const managementApplied = payload.users?.some(user => user.id === record.toId && user.familyId === record.familyId && user.isFamilyPayer);
        return { transfer: { id: record.id, fromName: record.fromName, toName: record.toName, approvedAt: record.approvedAt,
          managementStatus: managementApplied ? 'APPLIED' : 'REVIEW_REQUIRED',
          status: !managementApplied ? 'REVIEW_REQUIRED' : series.every(item => item.status === 'SYNCED') ? 'COMPLETE' : series.some(item => item.status === 'REVIEW_REQUIRED') ? 'REVIEW_REQUIRED' : 'PENDING', series } };
      };
      if (body.action === 'status') {
        const user = state?.payload?.users?.find(member => member.id === body.userId);
        if (!user?.familyId) return json({ transfer: null }, 200, headers);
        return json(transferStatus(state.payload, [...(state.payload.familyPayerTransfers || [])].reverse().find(record => record.familyId === user.familyId)), 200, headers);
      }
      requirePaymentEnv(env);
      if (!env.STATE_STORE.transferFamilyPayer || !env.STATE_STORE.withRecurringSeriesLocks) return json({ message: 'פעולת ההעברה אינה זמינה כעת.' }, 503, headers);
      try {
        if (body.action === 'preview') {
          if (typeof body.fromId !== 'string' || typeof body.toId !== 'string') throw new Error('יש לבחור את ראש המשפחה ואת המשלם החדש.');
          const plan = prepareFamilyPayerTransfer(state.payload, body.fromId, body.toId, clubDate());
          const provider = await inspectFamilyPayerTransfer(state.payload, plan, (path, data) => recurringCustomerPost(path, data, env));
          const claim = { id: crypto.randomUUID(), clubId, managerId: identity.account.user_id, fromId: plan.fromId, toId: plan.toId,
            planHash: transferFingerprint(plan), providerNames: provider.providerNames, providerProofs: provider.providerProofs, expiresAt: Date.now() + 10 * 60_000 };
          const encoded = encodePayload(claim);
          return json({ preview: { fromName: plan.fromName, toName: plan.toName, members: plan.members, instructions: provider.instructions },
            token: `${encoded}.${await sign(encoded, env.PAYMENT_SIGNING_SECRET)}` }, 200, headers);
        }
        if (body.confirmed !== true || typeof body.token !== 'string' || body.token.length > 32000) throw new Error('יש לאשר במפורש את התצוגה המקדימה.');
        const [encoded, signature, extra] = body.token.split('.');
        if (!encoded || !signature || extra || signature !== await sign(encoded, env.PAYMENT_SIGNING_SECRET)) throw new Error('האישור אינו תקין. יש לפתוח תצוגה מקדימה מחדש.');
        const claim = decodePayload(encoded);
        if (claim.clubId !== clubId || claim.managerId !== identity.account.user_id || !(claim.expiresAt > Date.now())
          || claim.expiresAt > Date.now() + 10 * 60_000) throw new Error('האישור פג תוקף או אינו שייך למנהל הנוכחי.');
        const existing = state.payload.familyPayerTransfers?.find(record => record.id === claim.id);
        if (existing) return json(transferStatus(state.payload, existing), 200, headers);
        const plan = prepareFamilyPayerTransfer(state.payload, claim.fromId, claim.toId, clubDate());
        if (transferFingerprint(plan) !== claim.planHash) throw new Error('פרטי המשפחה השתנו. יש לפתוח תצוגה מקדימה מחדש.');
        const locked = await env.STATE_STORE.withRecurringSeriesLocks(clubId, plan.instructions.map(item => item.seriesId), async () => {
          const fresh = await env.STATE_STORE.getClubState(clubId);
          const freshPlan = prepareFamilyPayerTransfer(fresh.payload, claim.fromId, claim.toId, clubDate());
          if (transferFingerprint(freshPlan) !== claim.planHash) throw new Error('פרטי המשפחה השתנו. יש לפתוח תצוגה מקדימה מחדש.');
          const provider = await inspectFamilyPayerTransfer(fresh.payload, freshPlan, (path, data) => recurringCustomerPost(path, data, env));
          if (JSON.stringify(provider.providerProofs) !== JSON.stringify(claim.providerProofs) || JSON.stringify(provider.providerNames) !== JSON.stringify(claim.providerNames)) throw new Error('נתוני ההוראה השתנו ברווחית. יש לרענן את התצוגה המקדימה.');
          const result = await env.STATE_STORE.transferFamilyPayer(clubId, claim);
          const latest = await env.STATE_STORE.getClubState(clubId);
          return transferStatus(latest.payload, result.record);
        });
        if (!locked.locked) throw new Error('מתבצע כעת סנכרון של אחת ההוראות. יש להמתין ולנסות שוב; לא בוצעה העברה.');
        return json(locked.result, 200, headers);
      } catch (error) {
        const message = /^NAME_SYNC_/.test(error.message || '') || /^RIVHIT_/.test(error.message || '')
          ? 'לא ניתן לאמת את פרטי ההוראה ברווחית. לא בוצעה העברה; יש לבדוק ולנסות שוב.'
          : /[\u0590-\u05ff]/.test(error.message || '') ? error.message : 'לא ניתן להשלים את העברת המשלם. לא נוצר חיוב; יש לרענן ולבדוק את מצב ההעברה.';
        return json({ message }, 409, headers);
      }
    }
    if (url.pathname === '/api/admin/trainee-username' && request.method === 'POST') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'שינוי שם משתמש זמין למנהל בלבד.' }, 403, headers);
      if (identity.session.club_id !== clubId || (origin && origin !== url.origin)) return json({ message: 'יש לבצע את הפעולה מאתר המועדון.' }, 403, headers);
      const body = await request.json();
      if (typeof body.userId !== 'string' || typeof body.username !== 'string') return json({ message: 'יש לבחור מתאמן ושם משתמש.' }, 400, headers);
      if (!env.STATE_STORE.renameTraineeUsername) return json({ message: 'שינוי שם משתמש אינו זמין כעת. יש לנסות שוב.' }, 503, headers);
      try { return json(await env.STATE_STORE.renameTraineeUsername(clubId, body.userId, body.username), 200, headers); }
      catch (error) { return json({ message: error.code === '23505' ? 'שם המשתמש כבר תפוס.' : 'לא ניתן לשנות את שם המשתמש. ודאו שהשם אינו תפוס ושהמתאמן קיים.' }, 409, headers); }
    }
    if (url.pathname === '/api/membership/freeze' && request.method === 'POST') {
      const identity=await getIdentity();
      if(!identity)return json({message:'Unauthorized'},401,headers);
      const body=await request.json();
      try {
        return json(await saveMembershipFreeze(env.STATE_STORE,identity.session.club_id,identity.account.user_id,identity.account.role,body.memberId,body.requestId,new Date(),body.month),200,headers);
      }catch(error){if(!error.status)throw error;return json({message:error.message},error.status,headers);}
    }
    if (url.pathname === '/api/membership/cancel' && request.method === 'POST') {
      const identity=await getIdentity();
      if(!identity)return json({message:'Unauthorized'},401,headers);
      const body=await request.json();
      try {return json(await saveMembershipCancellation(env.STATE_STORE,identity.session.club_id,identity.account.user_id,identity.account.role,body.memberId,body.requestId),200,headers);}
      catch(error){if(!error.status)throw error;return json({message:error.message},error.status,headers);}
    }
    if (url.pathname === '/api/membership/freeze/cancel' && request.method === 'POST') {
      const identity=await getIdentity();
      if(!identity)return json({message:'נדרשת כניסה מחדש.'},401,headers);
      if(identity.account.role!=='MANAGER' || identity.session.club_id!==clubId || origin!==url.origin)return json({message:'ביטול הקפאה זמין למנהל מאתר המועדון בלבד.'},403,headers);
      const body=await request.json();
      try{return json(await saveFreezeCancellation(env.STATE_STORE,clubId,identity.account.user_id,identity.account.role,body.memberId,body.freezeId,body.requestId,body.reason),200,headers);}
      catch(error){if(!error.status)throw error;return json({message:error.message},error.status,headers);}
    }
    if (url.pathname === '/api/membership/freeze/billing-preview' && request.method === 'POST') {
      const identity=await getIdentity();
      if(!identity || identity.account.role!=='MANAGER')return json({message:'הבדיקה זמינה למנהל בלבד.'},403,headers);
      requirePaymentEnv(env);
      const body=await request.json();
      const state=await env.STATE_STORE.getClubState(identity.session.club_id);
      try {return json(await previewFreezeBilling(state?.payload?.users?.find(u=>u.id===body.memberId),body.freezeId,(path,data)=>rivhitPost(path,data,env)),200,headers);}
      catch(error){if(!error.status)throw error;return json({message:error.message},error.status,headers);}
    }
    if (url.pathname === '/api/state' && request.method === 'GET') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity) return json({ message: 'Unauthorized' }, 401, headers);
      const sinceRevision = url.searchParams.get('sinceRevision');
      const noStoreHeaders = { ...headers, 'Cache-Control': 'private, no-store' };
      // An exact match only: future/invalid revisions must receive a full
      // authoritative snapshot. Missing users still go through recovery below.
      if (sinceRevision !== null && /^\d+$/.test(sinceRevision)
        && identity.stateAccess?.user_exists
        && Number(sinceRevision) === Number(identity.stateAccess.revision)) {
        return json({ unchanged: true, revision: Number(identity.stateAccess.revision) }, 200, noStoreHeaders);
      }
      const state = await loadClubState(identity.session.club_id);
      return state ? json({ ...state, payload: payloadForUser(state.payload, identity.account.user_id, identity.account.role) }, 200, noStoreHeaders) : new Response(null, { status: 204, headers: noStoreHeaders });
    }
    if (url.pathname === '/api/state' && request.method === 'PUT') {
      if (!env.STATE_STORE) return json({ message: 'Database is not configured' }, 503, headers);
      const identity = await getIdentity();
      if (!identity) return json({ message: 'Unauthorized' }, 401, headers);
      const body = await request.json();
      const current = await loadClubState(identity.session.club_id);
      if (!current) return json({ message: 'Club state was not initialized' }, 503, headers);
      if (Number(body.expectedRevision) !== Number(current.revision)) return json({ conflict: true, revision: current.revision }, 409, headers);
      if (['MANAGER', 'COACH'].includes(identity.account.role)) {
        body.payload = body.payload || {};
        for (const key of workoutProgramCollections) {
          if (!(key in body.payload)) body.payload[key] = current.payload[key] || [];
          if (!Array.isArray(body.payload[key])) return json({ message: 'רשימת תוכניות האימון אינה תקינה. לא נשמר שינוי.' }, 422, headers);
        }
        try { await assertWorkoutProgramWrite(current.payload, body.payload, body.programBaseline); }
        catch (error) { if (error.status !== 428) throw error; return json({ code: 'WORKOUT_PROGRAM_BASE_REQUIRED', message: error.message }, 428, headers); }
      }
      body.payload = removeDeletedUserData(body.payload || {}, current.payload.deletedUserIds || []);
      const incomingUsers = Array.isArray(body.payload?.users) ? body.payload.users : [];
      const visibleUsers = payloadForUser(current.payload, identity.account.user_id, identity.account.role).users;
      if (visibleUsers.some(user => !incomingUsers.some(candidate => candidate.id === user.id))) {
        return json({ message: 'מחיקת משתמש מותרת רק באמצעות פעולת המחיקה של המנהל ואימות סיסמתו.' }, 403, headers);
      }
      for (const candidate of incomingUsers) {
        if (!candidate?.password || candidate.password.length < 8) continue;
        const mayProvision = identity.account.role === 'MANAGER'
          || (candidate.role === 'TRAINEE' && candidate.familyPayerId === identity.account.user_id
            && current.payload.users.some(user => user.id === identity.account.user_id && user.isFamilyPayer
              && user.familyId && user.familyId === candidate.familyId));
        if (mayProvision) await env.STATE_STORE.upsertAccount(await accountFromUser(identity.session.club_id, candidate, candidate.password));
      }
      const mergedBeforeAudit = preserveCalendarBookings(current.payload,
        mergePayloadForUser(current.payload, body.payload, identity.account.user_id, identity.account.role),
        ['MANAGER', 'COACH'].includes(identity.account.role) ? body.calendarBookingBaseline : undefined);
      const merged = appendUserChangeMessages(
        current.payload,
        mergedBeforeAudit
      );
      const existingMessageIds = new Set((mergedBeforeAudit.messages || []).map(message => message.id));
      const generatedMessages = (merged.messages || []).filter(message => !existingMessageIds.has(message.id));
      const atomicIdentities=env.STATE_STORE.supportsAtomicAccountIdentitySync===true;
      const result = await env.STATE_STORE.putClubState(identity.session.club_id, merged, current.revision,
        {syncAccountIdentities:atomicIdentities,
          calendarBookingBaseline: ['MANAGER','COACH'].includes(identity.account.role) ? body.calendarBookingBaseline : undefined});
      if (!result.conflict) {
        // SQL stores synchronize only the delta under the same state row lock.
        // Retain delta-only compatibility with older/test store adapters.
        if(!atomicIdentities && env.STATE_STORE.updateAccountIdentity)for (const user of changedAccountUsers(current.payload.users,merged.users)) {
          if (await env.STATE_STORE.getAccount(identity.session.club_id, user.id)) await env.STATE_STORE.updateAccountIdentity(identity.session.club_id, user);
        }
        await notifyStateChange(current.payload, merged, identity.session.club_id);
      }
      return result.conflict ? json(result, 409, headers) : json({ ...result, generatedMessages }, 200, headers);
    }
    if (request.method === 'GET' && url.pathname === '/api/ai/status') {
      return json({
        configured: Boolean(resolveOpenAiApiKey(env)),
        configurationSource: 'OPENAI_API_KEY server environment',
        model: env.OPENAI_WORKOUT_MODEL || 'gpt-5-mini'
      }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/ai/workout-plan') {
      const identity = await getIdentity();
      if (!identity || !['MANAGER', 'COACH'].includes(identity.account.role)) return json({ message: 'שירות ה-AI זמין למאמנים ולמנהלים בלבד.' }, 403, headers);
      return await handleWorkoutAi(request, env, headers, json);
    }
    if (url.pathname.startsWith('/api/payments/rivhit/card-update/')) {
      Object.assign(headers, { 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache' });
      const identity = await getIdentity();
      if (!identity) return json({ message: 'נדרשת כניסה מחדש.' }, 401, headers);
      if (identity.session.club_id !== clubId) return json({ message: 'יש לבצע את הפעולה במועדון המתאים.' }, 403, headers);
      const action = url.pathname.split('/').pop();
      const enabled = cardUpdateEnabled(env, identity.session.user_id);
      if (request.method === 'GET' && action === 'options') {
        const state = enabled ? await env.STATE_STORE.getClubState(identity.session.club_id) : null;
        return json({ enabled, ...(enabled ? { requiresRetryConsent: cardUpdateRequiresRetryConsent(env) } : {}),
          instructions: enabled ? cardUpdateOptions(state?.payload || {}, identity.session.user_id) : [] }, 200, headers);
      }
      if (request.method !== 'POST' || !['start', 'complete'].includes(action)) return json({ message: 'פעולה לא מוכרת.' }, 404, headers);
      if (!enabled) return json({ message: 'עדכון כרטיס עדיין אינו מופעל. יש לפנות למנהל.' }, 503, headers);
      // Cookie authentication is not sufficient for a financial profile write.
      if (!origin || ![url.origin, new URL(env.PUBLIC_APP_URL).origin].includes(origin)) return json({ message: 'מקור הבקשה אינו מאושר.' }, 403, headers);
      const body = await request.json();
      if (Object.keys(body).some(key => !['seriesId', 'workflowId', 'confirmed', 'acceptProviderRetryRisk'].includes(key))) return json({ message: 'פרטי בקשה לא תקינים.' }, 400, headers);
      const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
      const boundedEnv = { ...env, RIVHIT_FETCH: (target, options) => providerFetch(target, { ...options, signal: AbortSignal.timeout(8000) }) };
      try {
        const result = await updateRecurringCard({ store: env.STATE_STORE, env: { ...env, CARD_UPDATE_PROVIDER_ORIGIN: new URL(rivhitBaseUrl(env)).origin },
          clubId: identity.session.club_id, payerId: identity.session.user_id, seriesId: body.seriesId, workflowId: body.workflowId,
          action, confirmed: body.confirmed, acceptProviderRetryRisk: body.acceptProviderRetryRisk, post: (path, data) => rivhitPost(path, data, boundedEnv) });
        return json(result, 200, headers);
      } catch (error) {
        const code = /^CARD_UPDATE_[A-Z_]+$/.test(error?.message || '') ? error.message : 'CARD_UPDATE_PROVIDER_UNAVAILABLE';
        console.warn('RIVHIT card update deferred', { code });
        return json({ code, message: code === 'CARD_UPDATE_RETRY_CONSENT_REQUIRED'
          ? 'נדרש אישור מפורש לכך שרווחית עשויה לנסות לגבות חיובים קודמים שנכשלו לאחר החלפת הכרטיס.'
          : cardUpdateRequiresRetryConsent(env)
          ? 'עדכון הכרטיס לא אומת. האפליקציה אינה שולחת בקשת חיוב נפרדת, אך רווחית עשויה לנסות לגבות חוב קיים בעקבות העדכון. יש לבדוק את מצב ההוראה לפני ניסיון נוסף.'
          : code === 'CARD_UPDATE_TOKEN_NOT_VERIFIED'
          ? 'הוספת הכרטיס טרם אומתה ברווחית. אפשר להשלים את הזנת הכרטיס בדף הקיים ולבדוק שוב. לא בוצע חיוב.'
          : 'לא ניתן לאשר כרגע את עדכון הכרטיס. לא נוצרה הוראה נוספת ולא נשלח חיוב חוזר. יש לבדוק מול המנהל לפני ניסיון נוסף.' }, 409, headers);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/family-credit-recovery') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      requirePaymentEnv(env);
      const body = await request.json();
      const reason = String(body.reason || '').trim().slice(0, 500);
      if (!body.paymentId || !['check', 'release'].includes(body.action) || (body.action === 'release' && reason.length < 3)) return json({ message: 'יש לבחור תשלום, פעולה וסיבה לשחרור.' }, 400, headers);
      const state = await loadClubState(identity.session.club_id);
      const payments = state?.payload?.payments || [];
      const payment = payments.find(item => item.id === body.paymentId);
      if (!payment) return json({ message: 'התשלום לא נמצא.' }, 404, headers);
      const result = await recoverFamilyCredit({
        store: env.STATE_STORE, clubId: identity.session.club_id, payment, payments,
        action: body.action, managerId: identity.session.user_id, reason,
        logDiagnostic: details => console.warn('RIVHIT family credit recovery', details),
        readOrder: async referenceValue => {
          const reference = await verifyPaymentReference(referenceValue, env, true);
          return verifySignedOrder(reference.o, env, true);
        },
        verifyAndPersist: async referenceValue => {
          // Only a manager recovering a server-stored reference may reconcile an
          // expired redirect. Signature, amount and provider verification remain mandatory.
          const { order, payment: verified } = await verifiedRivhitPayment(referenceValue, env, true);
          await persistVerifiedPurchase(env, order, verified);
          await persistVerifiedDiscountUsage(env, order, verified);
        }
      });
      return json(result, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/stuck-checkout-release') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל בלבד.' }, 403, headers);
      if (identity.session.club_id !== (env.CLUB_ID || 'baly-wellness') || (origin && origin !== url.origin)) return json({ message: 'יש לבצע את הפעולה מאתר המועדון המתאים.' }, 403, headers);
      requirePaymentEnv(env);
      const body = await request.json();
      if (!['preview', 'confirm'].includes(body.action) || typeof body.userId !== 'string' || typeof body.orderId !== 'string') return json({ message: 'יש לבחור בקשה ולבצע בדיקה מקדימה.' }, 400, headers);
      const now = Date.now(), checkedAt = body.action === 'preview' ? now : Number(body.checkedAt);
      if (!Number.isFinite(checkedAt) || checkedAt > now || now - checkedAt > 5 * 60_000) return json({ message: 'הבדיקה פגה. יש לבדוק מחדש.' }, 409, headers);
      const reason = String(body.reason || '').trim().slice(0, 300), providerReference = String(body.providerReference || '').trim().slice(0, 200);
      if (body.action === 'confirm') {
        if (body.oldPageUnusable !== true || body.noChargeOrInstruction !== true || reason.length < 10 || providerReference.length < 10
          || typeof body.password !== 'string' || !body.password || body.password.length > 1024) return json({ message: 'נדרשים סיסמת מנהל, סיבה, אסמכתת בירור מול רווחית ואישור מפורש שאין חיוב או הוראה ושדף ישן אינו שמיש.' }, 400, headers);
        const attemptKey = `${identity.session.club_id}:${identity.session.user_id}`;
        for (const [key, value] of checkoutReleaseAttempts) if (value.until <= now) checkoutReleaseAttempts.delete(key);
        const attempt = checkoutReleaseAttempts.get(attemptKey) || { count: 0, until: now + 15 * 60_000 };
        if (attempt.count >= 5) return json({ message: 'יותר מדי ניסיונות. יש להמתין 15 דקות.' }, 429, headers);
        attempt.count++; checkoutReleaseAttempts.set(attemptKey, attempt);
        if (!await verifyPassword(body.password, identity.account.password_hash)) return json({ message: 'סיסמת המנהל אינה נכונה.' }, 403, headers);
      }
      try {
        const state = await loadClubState(identity.session.club_id);
        const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
        const boundedEnv = { ...env, RIVHIT_FETCH: (target, options) => providerFetch(target, { ...options, signal: AbortSignal.timeout(10_000) }) };
        const context = await checkStuckCheckout({ payload: state.payload, userId: body.userId, orderId: body.orderId,
          groupToken: env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN, post: (path, data) => rivhitPost(path, data, boundedEnv),
          readSplit: env.STATE_STORE.getFamilySplitCheckout ? payerId => env.STATE_STORE.getFamilySplitCheckout(identity.session.club_id, payerId) : undefined });
        const confirmationKey = await sign(JSON.stringify({ clubId: identity.session.club_id, managerId: identity.session.user_id,
          userId: body.userId, orderId: body.orderId, checkedAt, fingerprint: context.fingerprint }), env.PAYMENT_SIGNING_SECRET);
        if (body.action === 'preview') return json({ ok: true, confirmationKey, checkedAt, message: context.unrelatedSeriesIds.length
          ? 'לא נמצאה הוראה פעילה בלתי משויכת לבקשה. הוראות מאומתות לרכישות נפרדות של בני משפחה אחרים הוחרגו ואינן מבוטלות. עדיין נדרש בירור שאין חיוב לבקשה ושהדף הישן אינו שמיש לפני שחרור.'
          : 'לא נמצאה הוראה פעילה בטלפונים שנבדקו. זו אינה הוכחה שהדף הישן אינו שמיש. נדרש אישור בירור מול רווחית לפני שחרור.' }, 200, headers);
        if (confirmationKey !== body.confirmationKey) return json({ message: 'הבקשה השתנתה. יש לבדוק מחדש; לא שוחררה בקשה.' }, 409, headers);
        await releaseStuckCheckout(env.STATE_STORE, identity.session.club_id, body.userId, body.orderId,
          { managerId: identity.session.user_id, reason, providerReference, releasedAt: new Date().toISOString() }, context.fingerprint);
        checkoutReleaseAttempts.delete(`${identity.session.club_id}:${identity.session.user_id}`);
        return json({ ok: true, message: 'הבקשה שוחררה לפי אישור המנהל והאסמכתה. המתאמן יכול לבחור מסלול ולפתוח בקשה חדשה. לא בוצע חיוב ולא נמחקה היסטוריה.' }, 200, headers);
      } catch (error) {
        const descriptions = {
          STUCK_REQUEST_MISSING: 'הבקשה או המתאמן אינם זמינים.', STUCK_ALREADY_RELEASED: 'הבקשה כבר שוחררה. יש לרענן את הרשימה.',
          STUCK_LINKED_SERIES: 'הבקשה כבר מקושרת להוראת קבע. יש לסנכרן או לטפל בהוראה הקיימת.',
          STUCK_LOCAL_PAYMENT_OR_CONTRACT: 'כבר קיים תשלום או רישום הוראה מקומי לבקשה. נדרש סנכרון, לא איפוס.',
          STUCK_OWNER_MISSING: 'חסר בן משפחה שאליו שייכת הבקשה.', STUCK_PHONE_MISSING: 'חסר טלפון תקין לבדיקת הבקשה מול רווחית.',
          STUCK_SPLIT_STORAGE_REQUIRED: 'אין גישה ליומן התשלום המשפחתי; השחרור נחסם.',
          STUCK_SPLIT_MISMATCH: 'יומן התשלום המשפחתי אינו תואם לבקשה.', STUCK_SPLIT_COMPLETED: 'שלב התשלום המשפחתי כבר אושר; אין לשחרר אותו כבקשה נטושה.',
          STUCK_SPLIT_IN_PROGRESS: 'יצירת דף התשלום עדיין מתבצעת. יש להמתין לסיומה ולבדוק שוב; אין לשחרר בקשה בזמן שליחה.',
          STUCK_MERCHANT_MISSING: 'מזהה דף הוראות הקבע לא הוגדר בשרת.',
          STUCK_PROVIDER_UNAVAILABLE: 'בדיקת רווחית נכשלה; אין בכך אישור שאין הוראה.', STUCK_PROVIDER_LIST_INVALID: 'רווחית לא החזירה רשימת הוראות מלאה במבנה מוכר.',
          STUCK_ACTIVE_SERIES_FOR_OWNER: 'נמצאה הוראה פעילה באחד הטלפונים שנבדקו. ייתכן שהיא שייכת למסלול אחר; נדרש שיוך לפני שחרור.',
          STUCK_REQUEST_CHANGED: 'הבקשה או יומן התשלום השתנו. יש לבצע בדיקה מקדימה מחדש; לא נפתח חיוב נוסף.'
        };
        const reasonCode = Object.hasOwn(descriptions, error?.code || '') ? error.code : 'STUCK_PROVIDER_UNAVAILABLE';
        console.warn('RIVHIT checkout release deferred', { reasonCode });
        return json({ code: reasonCode, message: `${descriptions[reasonCode]} (קוד בדיקה: ${reasonCode})` }, 409, headers);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/recurring-checkouts') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל בלבד.' }, 403, headers);
      const body = await request.json();
      const state = await loadClubState(identity.session.club_id);
      const target = state?.payload?.users?.find(user => user.id === body.userId && user.role === 'TRAINEE');
      if (!target) return json({ message: 'המתאמן לא נמצא.' }, 404, headers);
      if (body.action === 'release') {
        const reason = String(body.reason || '').trim().slice(0, 300);
        if (body.confirmUndispatched !== true || reason.length < 10) return json({ message: 'יש לאשר שחרור בקשה שלא נשלחה ולהזין סיבה מפורטת.' }, 400, headers);
        const released = await releaseUndispatchedRecurringCheckout(env.STATE_STORE, identity.session.club_id, target.id, body.orderId, identity.session.user_id, reason);
        return json({ ok: released, message: released ? 'שוחררה בקשה שלא נשלחה לרווחית. אפשר לבחור מסלול מחדש; לא בוצע חיוב.' : 'לא ניתן לשחרר: הבקשה נשלחה, מצבה אינו ידוע או שהנתונים השתנו. אין לפתוח הוראה נוספת.' }, released ? 200 : 409, headers);
      }
      if (body.action === 'inspect') {
        const item = (state.payload.recurringCheckouts || []).find(item => item.userId === target.id && item.orderId === body.orderId && !item.cancelledAt);
        if (!item) return json({ message: 'הבקשה אינה זמינה לבדיקה.' }, 404, headers);
        const result = await resumeRecurringPayment(request, env, { userId: item.orderSnapshot?.u || target.id, mode: 'PRIMARY' }, item,
          item.orderSnapshot?.bs ? { familySplitBatchId: item.orderSnapshot.bs, familySplitItemId: item.orderSnapshot.bi } : undefined);
        const outcome = await result.json();
        return json({ ok: true, reasonCode: outcome.reasonCode, message: outcome.completed ? outcome.message : result.ok
          ? 'קיים דף תשלום שמור. המתאמן יכול ללחוץ שוב על תשלום כדי להמשיך באותו דף, ללא פתיחת בקשה חדשה.' : outcome.message }, 200, headers);
      }
      const items = (state.payload.recurringCheckouts || []).filter(item => item.userId === target.id && !item.cancelledAt && (item.endsAt > clubDate() || !item.recurringSaleId))
        .map(item => ({ orderId: item.orderId, label: item.orderSnapshot?.gp ? 'הוראת קבע משפחתית מאוחדת' : state.payload.settings?.membershipPlans?.find(plan => plan.id === item.membershipType)?.label || item.membershipType,
          amount: item.orderSnapshot?.a, createdAt: item.dispatchedAt, stage: item.stage || 'LEGACY_UNKNOWN',
          canRelease: item.stage === 'RESERVED' && !item.requestDispatchedAt && !item.recurringSaleId && Date.now() - Date.parse(item.dispatchedAt) > 5 * 60000 }));
      return json({ ok: true, items }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/contract-audit') {
      const identity = await getIdentity();
      if (identity?.account.role !== 'MANAGER' || identity.session.club_id !== (env.CLUB_ID || 'baly-wellness'))
        return json({message:'בדיקה למנהל בלבד'},403,headers);
      requirePaymentEnv(env);
      const body = await request.json();
      // Do not use loadClubState: profile repairs and financial reconciliation are not part of an audit.
      const state = env.STATE_STORE.recurringClubs
        ? (await env.STATE_STORE.recurringClubs(identity.session.club_id,true))[0]
        : await env.STATE_STORE.getClubState(identity.session.club_id);
      if (!state) return json({message:'הנתונים אינם זמינים'},503,headers);
      const tasks = auditTasks(state.payload);
      if (body.action==='list') return json({tasks},200,headers);
      const task = body.action==='inspect' && tasks.find(t=>t.seriesId===body.seriesId);
      if (!task) return json({message:'נדרשת בדיקה חדשה'},409,headers);
      const providerFetch = env.RIVHIT_FETCH || fetch;
      const signal = AbortSignal.timeout(18000);
      const status = await inspectMandate(state.payload,task,env.PUBLIC_APP_URL,(path,data)=>
        rivhitPost(path,data,{...env,RIVHIT_FETCH:(url,options)=>providerFetch(url,{...options,signal})}));
      return json({status,ids:task.ids},200,headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/full-sync') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      if (identity.session.club_id !== (env.CLUB_ID || 'baly-wellness')) return json({ message: 'הגדרות הסליקה אינן שייכות למועדון המחובר.' }, 403, headers);
      requirePaymentEnv(env);
      const body = await request.json();
      const state = await loadClubState(identity.session.club_id);
      const tasks = financeSyncTasks(state.payload);
      if (body.action === 'list') return json({ tasks, startedAt: new Date().toISOString() }, 200, headers);
      const task = body.action === 'sync' && tasks.find(item => item.id === body.taskId);
      if (!task) return json({ message: 'הרשומה אינה זמינה לסנכרון. יש לרענן את הרשימה.' }, 409, headers);
      const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
      const deadline = AbortSignal.timeout(40_000);
      const syncEnv = { ...env, CLUB_ID: identity.session.club_id,
        RIVHIT_FETCH: (target, options) => providerFetch(target, { ...options, signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]) }) };
      try {
        if (task.kind === 'UNLINKED') throw new Error('ORIGINAL_ORDER_MISSING');
        if (task.kind === 'RECURRING') {
          const checkout = state.payload.recurringCheckouts.find(item => item.orderId === task.orderId);
          const result = await inspectRecurringCheckout(syncEnv, checkout);
          return json({ ...task, ...result, checkedAt: new Date().toISOString() }, 200, headers);
        }
        const payment = state.payload.payments.find(item => item.id === task.paymentId);
        let verified;
        if (!payment.providerSaleId && payment.paymentReference?.includes('.')) verified = await verifiedRivhitPayment(payment.paymentReference, syncEnv, true);
        else {
          const saleId = payment.providerSaleId || payment.providerTransactionId || payment.id.replace(/^payment-rivhit-/, '');
          const details = await rivhitPost('/SaleDetails', { SaleId: saleId }, syncEnv);
          const sale = Array.isArray(details.data) ? details.data[0] : details.data || details.Data?.[0] || details;
          if (Number(details.Status) !== 0 || String(sale?.SaleId) !== String(saleId)) throw new Error('SALE_NOT_VERIFIED');
          const order = await verifySignedOrder(String(rivhitValue(sale, 'Custom1', 'custom1') || ''), syncEnv, true);
          verified = { order, payment: await verifyWebhookSale({ ...sale, TransactionAmount: rivhitValue(sale, 'TransactionAmount', 'Amount', 'TotalAmount') }, order, syncEnv) };
        }
        if (verified.order.u !== payment.traineeId || Number(verified.order.a) !== Number(payment.amount)
          || Boolean(payment.isMock) !== (rivhitEnvironment(syncEnv) !== 'production')) throw new Error('RECEIPT_MISMATCH');
        const receipt = verified.payment;
        if (receipt.recurringPending || receipt.recurringFailed || receipt.recurringSaleId) throw new Error('RECURRING_REVIEW_REQUIRED');
        if (payment.status === 'PENDING') {
          await persistVerifiedPurchase(syncEnv, verified.order, receipt);
          await persistVerifiedDiscountUsage(syncEnv, verified.order, receipt);
        } else await updatePersistedPayment(syncEnv, identity.session.club_id, payment.id, {
          provider: 'RIVHIT', providerSaleId: receipt.saleId, providerTransactionId: receipt.transactionId,
          providerDetailsVerifiedAt: new Date().toISOString()
        });
        return json({ ...task, status: 'VERIFIED', checkedAt: new Date().toISOString() }, 200, headers);
      } catch (error) {
        // A failed lookup never revokes access, cancels a request, or marks PAID.
        return json({ ...task, status: 'REVIEW', checkedAt: new Date().toISOString(),
          code: /^[A-Z_]{3,80}$/.test(error?.code || error?.message || '') ? (error.code || error.message) : 'VERIFICATION_REQUIRED',
          message: 'הבדיקה לא הושלמה בבטחה. ייתכן שחלק מהנתונים המאומתים כבר סונכרנו; לא נוצר חיוב חדש. נדרש בירור.' }, 200, headers);
      }
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/recurring-recovery') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      if (identity.session.club_id !== (env.CLUB_ID || 'baly-wellness')) return json({ message: 'הגדרות הסליקה אינן שייכות למועדון המחובר.' }, 403, headers);
      requirePaymentEnv(env);
      const body = await request.json();
      if (!['preview', 'confirm'].includes(body.action)) return json({ message: 'יש לבצע בדיקה מקדימה לפני הסנכרון.' }, 400, headers);
      const checkedAt = body.action === 'preview' ? Date.now() : Number(body.checkedAt);
      if (!Number.isFinite(checkedAt) || checkedAt > Date.now() || Date.now() - checkedAt > 10 * 60_000) return json({ message: 'הבדיקה פגה. יש לבדוק שוב לפני סנכרון.' }, 409, headers);
      const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
      const boundedEnv = { ...env, RIVHIT_FETCH: (target, options) => providerFetch(target, { ...options, signal: AbortSignal.timeout(10_000) }) };
      let recovery;
      try {
        const state = await loadClubState(identity.session.club_id);
        recovery = await discoverTodayRecurring({ payload: state.payload,
          post: (path, data) => rivhitPost(path, data, boundedEnv), appUrl: env.PUBLIC_APP_URL, groupToken: env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN });
      } catch {
        return json({ message: 'לא ניתן להשלים בדיקת הוראות היום. לא בוצע סנכרון או חיוב. יש לבדוק הגדרות וחיבור לרווחית.' }, 422, headers);
      }
      // Provider bodies are server-only. A scoped HMAC binds every match and
      // exception, the operator, date, amounts and receipts to this preview.
      const canonical = { day: recovery.day, entries: recovery.entries.map(({ provider: _provider, ...entry }) => entry) };
      const key = await sign(JSON.stringify({ clubId: identity.session.club_id, managerId: identity.session.user_id,
        checkedAt, recovery: canonical }), env.PAYMENT_SIGNING_SECRET);
      if (body.action === 'preview') return json({ ...publicRecovery(recovery), checkedAt, confirmationKey: key }, 200, headers);
      if (body.confirmationKey !== key) return json({ message: 'הנתונים השתנו מאז הבדיקה. יש לבצע בדיקה חדשה; לא בוצע סנכרון.' }, 409, headers);
      const results = [];
      for (const entry of recovery.entries) {
        if (entry.status !== 'VERIFIED') { results.push({ orderId: entry.orderId, name: entry.name, status: 'REVIEW', code: entry.code }); continue; }
        try {
          const latest = await loadClubState(identity.session.club_id);
          const prepared = prepareRecurringIdSync({ payload: latest.payload, userId: entry.userId, seriesId: entry.seriesId,
            details: entry.provider.details, history: entry.provider.history, appUrl: env.PUBLIC_APP_URL });
          if (prepared.order.o !== entry.orderId) throw new Error('RECOVERY_ORDER_CHANGED');
          const audit = { recoveryManagerId: identity.session.user_id, recoveryDiscountUnknown: prepared.discountUnknown };
          if (prepared.payments.length) {
            for (const payment of prepared.payments) await persistVerifiedPurchase(env, prepared.order, { ...payment, ...audit });
          } else await persistVerifiedPurchase(env, prepared.order, { saleId: `setup-${entry.seriesId}`, recurringSaleId: entry.seriesId,
            recurringChargeNumber: 0, recurringPending: true, ...audit });
          const after = await loadClubState(identity.session.club_id);
          const targets = prepared.order.gp || [{ memberId: prepared.order.bu || prepared.order.u, membershipType: prepared.order.m }];
          if (!targets.every(target => {
            const contract = after.payload.users.find(user => user.id === target.memberId)?.recurringMemberships?.[target.membershipType];
            return contract?.seriesId === entry.seriesId && contract.orderId === entry.orderId && !contract.cancelledAt
              && ['ACTIVE', 'PENDING_FIRST_CHARGE'].includes(contract.status);
          })) throw new Error('RECOVERY_ACCESS_NOT_CONFIRMED');
          if (!prepared.discountUnknown) await persistVerifiedDiscountUsage(env, prepared.order, prepared.payments[0] || { recurringChargeNumber: 0 });
          results.push({ orderId: entry.orderId, name: entry.name, status: 'SYNCED', code: prepared.payments.length ? 'PAID_VERIFIED' : 'PENDING_FIRST_CHARGE' });
        } catch { results.push({ orderId: entry.orderId, name: entry.name, status: 'REVIEW', code: 'APPLY_REQUIRES_REVIEW' }); }
      }
      return json({ ok: true, day: recovery.day, results, message: 'הסנכרון הסתיים. רק הוראות שאומתו עודכנו; לא נוצר חיוב חדש.' }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/recurring-sync') {
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      requirePaymentEnv(env);
      const body = await request.json();
      if (body.recurringSaleId !== undefined) {
        const seriesId = recurringId(body.recurringSaleId);
        if (!seriesId || !body.userId || !['preview', 'confirm'].includes(body.action)) return json({ message: 'יש להזין מזהה הוראת קבע ולבחור בדיקה לפני אישור הסנכרון.' }, 400, headers);
        let prepared;
        try {
          const state = await loadClubState(identity.session.club_id);
          const details = await rivhitPost('/RecurringSaleDetails', { RecurringSaleId: seriesId }, env);
          let history;
          try { history = await rivhitPost('/RecurringSaleHistory', { RecurringSaleId: seriesId }, env); }
          catch { history = null; }
          prepared = prepareRecurringIdSync({ payload: state.payload, userId: body.userId, seriesId, details, history, appUrl: env.PUBLIC_APP_URL });
        } catch (error) {
          if (error?.diagnostic) console.warn('RIVHIT recurring sync rejected', error.diagnostic);
          const safe = error?.message && !/RIVHIT_|fetch|network|timeout/i.test(error.message) ? error.message : 'לא ניתן לאמת כרגע את פרטי ההוראה והחיובים ברווחית. לא שונה דבר ולא נוצר חיוב.';
          return json({ message: safe, code: error?.code, diagnostic: error?.diagnostic }, 422, headers);
        }
        const confirmationKey = await sign(JSON.stringify({ clubId: identity.session.club_id, userId: body.userId, managerId: identity.session.user_id, prepared }), env.PAYMENT_SIGNING_SECRET);
        if (body.action === 'preview') return json({ ok: true, preview: prepared.preview, confirmationKey }, 200, headers);
        if (body.confirmationKey !== confirmationKey) return json({ message: 'פרטי ההוראה השתנו או שלא בוצעה בדיקה מקדימה. יש לבדוק שוב לפני אישור הסנכרון.' }, 409, headers);
        const audit = { recoveryManagerId: identity.session.user_id, recoveryDiscountUnknown: prepared.discountUnknown };
        if (prepared.payments.length) {
          for (const payment of prepared.payments) await persistVerifiedPurchase(env, prepared.order, { ...payment, ...audit });
        } else {
          const latest = await loadClubState(identity.session.club_id);
          const existing = latest.payload.users.find(user => user.id === body.userId)?.recurringMemberships?.[prepared.order.m];
          if (existing?.seriesId !== seriesId || existing.status !== 'PENDING_FIRST_CHARGE') await persistVerifiedPurchase(env, prepared.order,
            { saleId: `setup-${seriesId}`, recurringSaleId: seriesId, recurringChargeNumber: 0, recurringPending: true, ...audit });
        }
        if (!prepared.discountUnknown) await persistVerifiedDiscountUsage(env, prepared.order, prepared.payments[0] || { recurringChargeNumber: 0 });
        return json({ ok: true, message: prepared.payments.length ? `סונכרנו ${prepared.payments.length} חיובים מאומתים מהיסטוריית רווחית. לא נוצר חיוב חדש.` : 'ההוראה אושרה והמנוי פעיל בהמתנה לחיוב הראשון. לא נרשם תשלום שלא בוצע ולא נוצר חיוב חדש.' }, 200, headers);
      }
      const saleId = String(body.saleId || '').trim();
      if (!saleId || saleId.length > 100 || !body.userId) return json({ message: 'יש לבחור מתאמן ולהזין מזהה עסקת הקמה (SaleId) מרווחית, לא מזהה דף תשלום.' }, 400, headers);
      const result = await rivhitPost('/SaleDetails', { SaleId: saleId }, env);
      const sale = Array.isArray(result.data) ? result.data[0] : result.Data?.[0] || result.data || result;
      if (Number(result.Status) !== 0 || String(sale?.SaleId) !== saleId) return json({ message: 'רווחית לא אישרה את פרטי העסקה. לא שונה דבר ולא נוצר חיוב.' }, 422, headers);
      const order = await verifySignedOrder(String(sale.Custom1 || ''), env, true);
      if (order.rc !== 1 || (order.bu || order.u) !== body.userId) return json({ message: 'העסקה אינה הוראת קבע של המתאמן שנבחר. לא שונה דבר.' }, 422, headers);
      const payment = await verifyWebhookSale({ ...sale, TransactionAmount: rivhitValue(sale, 'TransactionAmount', 'Amount', 'TotalAmount') }, order, env);
      await persistVerifiedPurchase(env, order, payment);
      await persistVerifiedDiscountUsage(env, order, payment);
      return json({ ok: true, message: payment.recurringFailed ? 'רווחית אישרה כשל בחיוב; המסלול הושהה ונשלחו התראות.' : payment.recurringPending ? 'הוראת הקבע אושרה. המנוי פעיל בהמתנה לחיוב הראשון, ללא רישום תשלום שלא בוצע.' : 'החיוב אומת וסונכרן. לא נוצר חיוב נוסף.' }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/reconcile') {
      requirePaymentEnv(env);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      const state = await loadClubState(identity.session.club_id);
      const payment = state?.payload?.payments?.find(candidate => candidate.id === body.paymentId);
      if (!payment || !String(payment.id).startsWith('payment-rivhit-')) return json({ message: 'יש לבחור עסקת רווחית קיימת.' }, 400, headers);
      if (Boolean(payment.isMock) !== (rivhitEnvironment(env) !== 'production')) return json({ message: 'סביבת העסקה אינה תואמת לסביבת הסליקה הנוכחית.' }, 422, headers);
      let verified;
      try {
        if (!payment.providerSaleId && payment.paymentReference?.includes('.')) verified = await verifiedRivhitPayment(payment.paymentReference, env, true);
        else {
          const candidateId = payment.providerSaleId || payment.providerTransactionId || String(payment.id).replace(/^payment-rivhit-/, '');
          const details = await rivhitPost('/SaleDetails', { SaleId: candidateId }, env);
          const sale = Array.isArray(details.data) ? details.data[0] : details.data || details.Data?.[0] || details;
          if (Number(details.Status) !== 0) throw new Error('SALE_NOT_FOUND');
          const order = await verifySignedOrder(String(rivhitValue(sale, 'Custom1', 'custom1') || ''), env, true);
          const receipt = await verifyWebhookSale({ ...sale, TransactionAmount: rivhitValue(sale, 'TransactionAmount', 'Amount', 'TotalAmount') }, order, env);
          verified = { order, payment: receipt };
        }
        if (verified.order.u !== payment.traineeId || Number(verified.order.a) !== Number(payment.amount)) throw new Error('RECEIPT_MISMATCH');
      } catch {
        return json({ message: 'לא ניתן להתאים בבטחה את הרשומה לעסקה ברווחית. לא שונה דבר; אין לאחד לפי סכום ותאריך בלבד.' }, 422, headers);
      }
      const receipt = verified.payment;
      if (receipt.recurringPending || receipt.recurringFailed) return json({ message: 'זו אינה קבלה על חיוב מאושר. יש לסנכרן את הוראת הקבע בפעולות המתאמן, ללא יצירת תשלום נוסף.' }, 422, headers);
      const updatedPayment = await updatePersistedPayment(env, identity.session.club_id, payment.id, {
        provider: 'RIVHIT', providerSaleId: receipt.saleId, providerTransactionId: receipt.transactionId,
        paymentMethod: receipt.last4Digits ? `RIVHIT iCredit •••• ${receipt.last4Digits}` : payment.paymentMethod,
        providerDetailsVerifiedAt: new Date().toISOString()
      });
      return json({ payment: updatedPayment }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/refund') {
      requirePaymentEnv(env);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      const reason = String(body.reason || '').trim();
      if (!body.paymentId || reason.length < 3) return json({ message: 'יש לבחור עסקה ולהזין סיבת החזר.' }, 400, headers);
      const state = await loadClubState(identity.session.club_id);
      const payment = (state?.payload?.payments || []).find(candidate => candidate.id === body.paymentId);
      if (!payment) return json({ message: 'העסקה לא נמצאה.' }, 404, headers);
      if (payment.status === 'REFUNDED') return json({ message: 'העסקה כבר סומנה כמוחזרת.' }, 409, headers);
      if (await env.STATE_STORE.getFamilyCreditClaim?.(identity.session.club_id, payment.id)) return json({ message: 'העסקה משמשת לקיזוז משפחתי. יש להסדיר את הקיזוז לפני ביצוע החזר, כדי לא לזכות פעמיים.' }, 409, headers);
      if (!payment.providerSaleId) return json({ message: 'לעסקה אין מזהה מכירה של רווחית. יש לבצע את ההחזר ברווחית ולעדכן את הרישום ידנית.' }, 422, headers);
      const result = await rivhitPost('/CancelSale', { SaleId: payment.providerSaleId }, env);
      if (!providerSucceeded(result)) return json({ message: rivhitValue(result, 'ClientMessage', 'DebugMessage') || 'רווחית דחתה את ההחזר.' }, 422, headers);
      const providerData = result.data || result.Data || {};
      const updatedPayment = await updatePersistedPayment(env, identity.session.club_id, payment.id, {
        status: 'REFUNDED',
        refundedAt: new Date().toISOString(),
        refundedBy: identity.account.profile?.name || identity.account.login || 'מנהל',
        refundReason: reason,
        refundDocumentLink: rivhitValue(providerData, 'DocumentLink', 'ReceiptLink') || undefined
      });
      return json({ ok: true, payment: updatedPayment }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/cancel-recurring') {
      requirePaymentEnv(env);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      const reason = String(body.reason || '').trim();
      const state = await loadClubState(identity.session.club_id);
      const payment = (state?.payload?.payments || []).find(candidate => candidate.id === body.paymentId);
      if (!payment?.providerRecurringSaleId) return json({ message: 'לעסקה אין מזהה הוראת קבע של רווחית.' }, 422, headers);
      if ((payment.familyMemberPlans?.length || 0) > 1 && body.confirmFamilySeries !== true) return json({ message: 'זו הוראת קבע משפחתית מאוחדת. ביטולה משפיע על כל המשתתפים; נדרש אישור מפורש לביטול ההוראה כולה.' }, 409, headers);
      if (reason.length < 3) return json({ message: 'יש להזין סיבת ביטול.' }, 400, headers);
      const result = await rivhitPost('/RecurringSaleCancel', { RecurringSaleId: payment.providerRecurringSaleId }, env);
      if (!providerSucceeded(result)) return json({ message: rivhitValue(result, 'ClientMessage', 'DebugMessage') || 'רווחית דחתה את ביטול הוראת הקבע.' }, 422, headers);
      const updatedPayment = await updatePersistedPayment(env, identity.session.club_id, payment.id, {
        recurringCancelledAt: new Date().toISOString(),
        recurringCancelledBy: identity.account.profile?.name || identity.account.login || 'מנהל',
        refundReason: reason
      });
      return json({ ok: true, payment: updatedPayment }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/admin/update-recurring') {
      requirePaymentEnv(env);
      const identity = await getIdentity();
      if (!identity || identity.account.role !== 'MANAGER') return json({ message: 'הפעולה זמינה למנהל המועדון בלבד.' }, 403, headers);
      const body = await request.json();
      const amount = Number(body.amount);
      const reason = String(body.reason || '').trim();
      const state = await loadClubState(identity.session.club_id);
      const payment = (state?.payload?.payments || []).find(candidate => candidate.id === body.paymentId);
      if (!payment?.providerRecurringSaleId) return json({ message: 'לעסקה אין מזהה הוראת קבע של רווחית.' }, 422, headers);
      if (!Number.isFinite(amount) || amount <= 0 || reason.length < 3) return json({ message: 'יש להזין סכום תקין וסיבת שינוי.' }, 400, headers);
      if (payment.recurringChargeNumber !== undefined) return json({ message: 'סכום ההתקשרות הזו אושר מראש ואינו ניתן לשינוי במקום. יש לבטל את הוראת הקבע וליצור התקשרות חדשה באישור המתאמן.' }, 422, headers);
      const result = await rivhitPost('/RecurringSaleUpdateItems', {
        RecurringSaleId: payment.providerRecurringSaleId,
        items: [{ Name: invoiceDescription(state?.payload?.settings,
          state?.payload?.settings?.membershipPlans?.find(plan => plan.id === payment.membershipTypePurchased)?.label
            || membershipLabels[payment.membershipTypePurchased] || payment.membershipTypePurchased), Quantity: 1, UnitPrice: amount }]
      }, env);
      if (!providerSucceeded(result)) return json({ message: rivhitValue(result, 'ClientMessage', 'DebugMessage') || 'רווחית דחתה את שינוי החיוב.' }, 422, headers);
      const updatedPayment = await updatePersistedPayment(env, identity.session.club_id, payment.id, {
        recurringAmount: amount,
        recurringUpdatedAt: new Date().toISOString(),
        recurringUpdatedBy: identity.account.profile?.name || identity.account.login || 'מנהל',
        recurringUpdateReason: reason
      });
      return json({ ok: true, payment: updatedPayment }, 200, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/discount/validate') return await handleValidateDiscount(request, env);
    // These legacy payment handlers authenticate outside getIdentity. Apply the
    // same viewer boundary before invoking them (and before any provider call).
    if (request.method === 'POST' && ['/api/payments/rivhit/checkout-recovery', '/api/payments/rivhit/create',
      '/api/payments/rivhit/verify'].concat(['status', 'create', 'verify', 'cancel'].map(action => `/api/payments/rivhit/family-split/${action}`)).includes(url.pathname)) {
      const identity = await getIdentity({ allowViewer: true, allowIncomplete: true });
      if (identity?.account.role === CALENDAR_VIEWER) return json({ message: 'חשבון זה מיועד לצפייה ביומן בלבד.' }, 403, headers);
    }
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/checkout-recovery') return await handleCheckoutRecovery(request, env);
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/create') return await handleCreatePayment(request, env);
    if (request.method === 'POST' && /^\/api\/payments\/rivhit\/family-split\/(status|create|verify|cancel)$/.test(url.pathname)) return await handleFamilySplit(request, env, url.pathname.split('/').pop());
    if (request.method === 'POST' && url.pathname === '/api/payments/rivhit/verify') return await handleVerifyPayment(request, env);
    if (['GET', 'POST'].includes(request.method) && url.pathname === '/api/payments/rivhit/webhook') return await handleWebhook(request, env);
    return json({ message: 'Not found' }, 404, headers);
  } catch (error) {
    console.error('API request error', error instanceof Error ? error.message : error);
    if (error?.message === 'RIVHIT_RECURRING_PENDING') return json({ code: 'RIVHIT_RECURRING_PENDING', message: 'הקמת הוראת הקבע עדיין לא אושרה ברווחית. מתבצעות בדיקות חוזרות; אין לבצע תשלום נוסף.' }, 409, headers);
    return json({ message: 'שירות השרת אינו זמין כרגע. נסו שוב מאוחר יותר.' }, 502, headers);
  } finally {
    if (telemetry) remoteReads.set(env.STATE_STORE, remoteReads.get(env.STATE_STORE) - 1);
  }
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (/^\/(?:\.well-known\/oauth-(?:authorization-server|protected-resource)\/)?agents\/preview-/.test(url.pathname)) return teamRead(request,env);
    if (url.pathname.startsWith('/agents/') || (url.pathname.startsWith('/.well-known/') && url.pathname.includes('/agents/'))) return remoteAgents(request,env);
    if (connectRoute(url.pathname)) return env.connectHandler?.(request,env) ?? new Response(null,{status:404});
    if (url.pathname.startsWith('/api/')) return withRequestTiming(request, env, scoped => handleApi(request, scoped, url));
    const userAgent = request.headers.get('User-Agent') || '';
    const isLgTelevision = /(?:Web0S|WebOS|NetCast|SmartTV)/i.test(userAgent) && /LG|Web0S|WebOS|NetCast/i.test(userAgent);
    if (url.pathname === '/tv' || (url.pathname === '/' && isLgTelevision)) {
      const response = await env.ASSETS.fetch(new Request(new URL('/tv.html', url), request));
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      responseHeaders.set('Pragma', 'no-cache');
      responseHeaders.set('Expires', '0');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    }
    if (url.pathname === '/tv/') return Response.redirect(new URL('/tv', url), 302);
    const assetRequest = url.pathname === '/'
      ? new Request(new URL('/index.html', url), request)
      : request;
    const response = await env.ASSETS.fetch(assetRequest);
    if (response.status !== 404) return response;
    if (url.pathname.includes('.')) return response;
    return env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
  }
};
