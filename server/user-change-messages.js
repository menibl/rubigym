import {membershipBillingMessage} from './membership-billing-message.js';
const membershipLabels = {
  OPEN_GYM: 'Open Gym', GROUP_MONTHLY: 'קבוצתי חודשי', GROUP_ANNUAL: 'קבוצתי שנתי',
  CORE_GROUPS: 'קבוצות', YOUTH_TWICE_WEEKLY: 'נוער פעמיים בשבוע', YOUTH_ONCE_WEEKLY: 'נוער פעם בשבוע',
  DEDICATED_GROUP_HALF_YEAR: 'קבוצה ייעודית', FAMILY_MEMBERSHIP: 'משפחתי',
  NUTRITION_COACHING: 'תוכנית תזונה וליווי', NUTRITION_PLAN: 'תוכנית תזונה', WORKOUT_PLAN: 'תוכנית אימון',
  PERSONAL_TRAINING: 'אימון אישי', DUO_TRAINING: 'אימון זוגי'
};

const stableJson = value => {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(item => stableJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value)
      .filter(key => value[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

// PostgreSQL JSONB does not preserve object-key insertion order. Comparing raw
// JSON.stringify output made an unchanged health questionnaire look modified on
// every autosave, which in turn generated another message and another autosave.
const sameValue = (left, right) => stableJson(left) === stableJson(right);
const membershipName = value => membershipLabels[value] || String(value || 'ללא מסלול');
const changed = (before, after, fields) => fields.some(field => !sameValue(before?.[field], after?.[field]));

const describeUserChanges = (before, after) => {
  const descriptions = [];
  if (after.membershipFreezeRequestedAt && !sameValue(before.membershipFreezeRequestedAt, after.membershipFreezeRequestedAt)) descriptions.push('בקשת הקפאת מנוי לחודש ממתינה לאישור מנהל');
  if (!sameValue(before.membershipType, after.membershipType)) descriptions.push(`המסלול השתנה מ־${membershipName(before.membershipType)} ל־${membershipName(after.membershipType)}`);
  if (changed(before, after, ['secondaryMemberships', 'requestedWorkoutPlan', 'nutritionPlanPaid'])) descriptions.push('שירותים ותוכניות עודכנו');
  if (changed(before, after, ['membershipStatus', 'membershipExpiry', 'membershipStartedAt', 'membershipCommitmentEndsAt', 'recurringBillingMonths', 'monthlyBillingDay', 'isMembershipFrozen', 'membershipFreezeStartedAt', 'membershipFreezeUsedAt', 'membershipFrozenUntil', 'isCancelledEarly', 'cancellationPenaltyPaid', 'cancellationRequestedAt', 'cancellationEffectiveDate'])) descriptions.push('סטטוס המנוי, תוקף, הקפאה או ביטול עודכנו');
  if (changed(before, after, ['punchCardRemaining', 'personalTrainingCardSize', 'personalTrainingRemaining', 'duoTrainingCardSize', 'duoTrainingRemaining', 'openGymMonthlyLimit', 'offlinePaymentApproved', 'offlinePaymentNote'])) descriptions.push('כרטיסיית האימונים, יתרת האימונים או אישור התשלום עודכנו');
  if (changed(before, after, ['name', 'username', 'email', 'phone', 'gender', 'age', 'birthDate'])) descriptions.push('הפרטים האישיים או פרטי ההתחברות עודכנו');
  if (!sameValue(before.imageUrl, after.imageUrl)) descriptions.push('תמונת הפרופיל עודכנה');
  if (changed(before, after, ['healthDeclarationSigned', 'healthDeclarationSignatureUrl', 'healthDeclarationDate', 'healthDeclarationAnswers', 'healthDeclarationRequiresMedicalCertificate', 'healthDeclarationMedicalCertificateApproved', 'healthDeclarationParentConsent', 'healthDeclarationParentName', 'healthDeclarationParentIdNumber', 'healthDeclarationSignatureName', 'healthDeclarationMedicalCertificateFileName', 'healthDeclarationMedicalCertificateDataUrl', 'healthDeclarationHistory'])) descriptions.push('הצהרת הבריאות או האישור הרפואי עודכנו');
  if (changed(before, after, ['clubAgreementSigned', 'clubAgreementDate'])) descriptions.push('סטטוס החתימה על ההסכם עודכן');
  if (changed(before, after, ['familyId', 'familyName', 'familyPayerId', 'isFamilyPayer', 'familyMembersCount', 'familyTrackName', 'familyBillingMode', 'familyMemberPlans', 'familyCombinedAmount'])) descriptions.push('פרטי החשבון המשפחתי עודכנו');
  if (changed(before, after, ['pushNotificationsEnabled', 'workoutRemindersEnabled'])) descriptions.push('הגדרות ההתראות עודכנו');
  return descriptions;
};

const messageFor = (user, staff, content, timestamp, sequence) => ({
  id: `msg-user-update-${user.id}-${staff.id}-${Date.parse(timestamp)}-${sequence}`,
  senderId: user.id, senderName: user.name, senderRole: 'TRAINEE', receiverId: staff.id,
  content, timestamp, read: false, systemGenerated: true
});

// Autosave retries and stale mobile clients can repeat the same state transition
// long after the first save. Keep one identical staff alert per day while still
// allowing a genuinely recurring change to be reported on a later day.
const DUPLICATE_ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;
const hasRecentEquivalentMessage = (existingMessages, user, staff, content, now) => existingMessages.some(message => {
  if (!message?.systemGenerated || message.senderId !== user.id || message.receiverId !== staff.id || message.content !== content) return false;
  const messageTime = Date.parse(message.timestamp);
  if (!Number.isFinite(messageTime)) return false;
  const age = now.getTime() - messageTime;
  return age >= 0 && age <= DUPLICATE_ALERT_WINDOW_MS;
});

export const appendUserChangeMessages = (beforePayload = {}, afterPayload = {}, now = new Date()) => {
  const beforeUsers = Array.isArray(beforePayload.users) ? beforePayload.users : [];
  const afterUsers = Array.isArray(afterPayload.users) ? afterPayload.users : [];
  const staff = afterUsers.filter(user => ['MANAGER', 'COACH'].includes(user.role));
  if (!staff.length) return afterPayload;
  const beforeById = new Map(beforeUsers.map(user => [user.id, user]));
  const beforeProfiles = new Map((beforePayload.traineeProfiles || []).map(profile => [profile.traineeId, profile]));
  const afterProfiles = new Map((afterPayload.traineeProfiles || []).map(profile => [profile.traineeId, profile]));
  const timestamp = now.toISOString();
  const existingMessages = Array.isArray(afterPayload.messages) ? afterPayload.messages : [];
  const messages = [];
  let sequence = 0;
  for (const user of afterUsers.filter(candidate => candidate.role === 'TRAINEE')) {
    const previous = beforeById.get(user.id);
    if(previous) {
      const events=(user.membershipFreezes || []).filter(f=>!(previous.membershipFreezes || []).some(old=>old.id===f.id)).map(record=>({kind:'FREEZE',record,key:record.id}));
      if(user.cancellationEffectiveDate && previous.cancellationEffectiveDate!==user.cancellationEffectiveDate)events.push({kind:'CANCEL',key:`cancel-${user.id}-${user.cancellationEffectiveDate}`});
      for(const event of events)for(const manager of staff.filter(s=>s.role==='MANAGER')) {
        const id=`msg-membership-billing-${event.key}-${manager.id}`;
        if(existingMessages.some(m=>m.id===id))continue;
        messages.push({...messageFor(user,manager,membershipBillingMessage(afterPayload,user,event),timestamp,sequence++),id});
      }
      for(const reversal of (user.membershipFreezeReversals || []).filter(item=>!(previous.membershipFreezeReversals || []).some(old=>old.id===item.id)))for(const manager of staff.filter(s=>s.role==='MANAGER')) {
        const id=`msg-membership-unfreeze-${reversal.id}-${manager.id}`;
        if(existingMessages.some(message=>message.id===id))continue;
        const content=`${user.name} — ההקפאה בוטלה על ידי מנהל החל מ־${reversal.cancelledOn}. סיבה: ${reversal.reason}.\n`
          +`בקשת התאמת הגבייה המקורית עבור הקפאה זו אינה הנחיה לביצוע לאחר הביטול. אם כבר הוחל ברווחית קיזוז, דחייה או שינוי סכום, יש לבדוק את החיובים בפועל ולעדכן ידנית בהתאם. אין להשיב אוטומטית סכום ישן או לפגוע ביתר בני המשפחה.\n`
          +`לא שונו הוראות קבע, חיובים, קבלות או תוקף מנוי. החזרה להרשמה כפופה למנוי בתוקף וליתר תנאי הזכאות. ניצול ההקפאה השנתית לא אופס אוטומטית.`;
        messages.push({...messageFor(user,manager,content,timestamp,sequence++),id});
      }
    }
    let content = '';
    if (!previous) content = `עדכון מערכת: ${user.name} הצטרף/ה למועדון במסלול ${membershipName(user.membershipType)}.`;
    else {
      const descriptions = describeUserChanges(previous, user);
      if (!sameValue(beforeProfiles.get(user.id), afterProfiles.get(user.id))) descriptions.push('נתוני המתאמן, המטרות או המגבלות עודכנו');
      if (descriptions.length) content = `עדכון מערכת: בפרטי ${user.name} בוצע שינוי — ${descriptions.join(' · ')}.`;
    }
    if (!content) continue;
    for (const staffUser of staff) {
      if (hasRecentEquivalentMessage(existingMessages, user, staffUser, content, now)) continue;
      messages.push(messageFor(user, staffUser, content, timestamp, sequence++));
    }
  }
  return messages.length ? { ...afterPayload, messages: [...messages, ...(afterPayload.messages || [])] } : afterPayload;
};
