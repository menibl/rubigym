export const CALENDAR_VIEWER = 'CALENDAR_VIEWER';

// Shared contact details are profile data, not login aliases for this role.
export const accountLoginContacts = user => ({
  email: user.role === CALENDAR_VIEWER ? null : String(user.email || '').trim().toLowerCase() || null,
  phone: user.role === CALENDAR_VIEWER ? null : String(user.phone || '').replace(/\D/g, '') || null
});

export const viewerRouteAllowed = (path, method) =>
  (method === 'GET' && ['/api/bootstrap', '/api/auth/session', '/api/state', '/api/bookings/calendar-view'].includes(path))
  || (method === 'POST' && path === '/api/auth/logout');

// Deliberate allowlists: future financial/medical fields must not leak to viewers.
const pick = (value, keys) => Object.fromEntries(keys.filter(key => key in value).map(key => [key, value[key]]));
export const calendarViewerPayload = (payload, userId) => {
  const visibleIds = new Set([userId, ...[...(payload.sessions || []), ...(payload.openGymSessions || [])]
    .flatMap(item => [...(item.registeredUsers || []), ...(item.waitlistUsers || [])])]);
  return {
  settings: {},
  users: (payload.users || []).filter(user => visibleIds.has(user.id)).map(user => ({
    ...pick(user, ['id', 'name', 'role']),
    ...(user.id === userId ? pick(user, ['username']) : {}),
    email: '', phone: '', imageUrl: ''
  })),
  sessions: (payload.sessions || []).map(session => pick(session, [
    'id', 'title', 'date', 'time', 'durationMinutes', 'coachName', 'maxParticipants',
    'registeredUsers', 'waitlistUsers', 'excludedDates', 'cancelled', 'cancelledAt', 'status',
    'recurringType', 'recurringUntilDate', 'seriesId', 'isPersonalTraining'
  ])),
  openGymSessions: (payload.openGymSessions || []).map(session => pick(session, [
    'id', 'date', 'timeSlot', 'maxParticipants', 'registeredUsers', 'waitlistUsers',
    'excludedDates', 'cancelled', 'cancelledAt', 'status', 'recurringType', 'recurringUntilDate', 'seriesId'
  ])),
  workoutPlans: [], nutritionPlans: [], blackPoints: [], announcements: [], payments: [],
  messages: [], attendanceLogs: [], discountCodes: [], traineeProfiles: [], traineeMemoryEntries: [],
  gymEquipment: [], coachPdfDocuments: [], workoutAssistantMessages: [], workoutAssistantDrafts: [],
  groupWorkoutPrograms: []
  };
};
