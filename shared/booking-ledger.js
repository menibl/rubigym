const collections = [['SESSION', 'sessions'], ['OPEN_GYM', 'openGymSessions']];
export const bookingCollection = kind => kind === 'OPEN_GYM' ? 'openGymSessions' : 'sessions';
export const bookingRows = payload => collections.flatMap(([kind, key]) => (payload?.[key] || []).map(snapshot => ({ kind, snapshot })));
export const hasBookingEvidence = item => Boolean(item.registeredUsers?.length || item.waitlistUsers?.length || item.bookingOperations?.length || item.personalBooking);
export const bookingMutationTargets = (before, after) => bookingRows(after).filter(row => {
  const previous = (before[bookingCollection(row.kind)] || []).find(item => item.id === row.snapshot.id);
  return JSON.stringify([previous?.registeredUsers, previous?.waitlistUsers, previous?.personalBooking]) !== JSON.stringify([row.snapshot.registeredUsers, row.snapshot.waitlistUsers, row.snapshot.personalBooking]);
}).map(row => ({ kind: row.kind, id: row.snapshot.id }));

// SQL snapshots are authoritative for participation; local/program fields may
// still be edited independently. A missing snapshot is restored, never deleted.
export function hydrateBookingLedger(payload, rows) {
  const result = { ...payload };
  const deleted = new Set(payload.deletedUserIds || []);
  for (const [kind, key] of collections) {
    const byId = new Map((rows || []).filter(row => row.kind === kind).map(row => [row.snapshot.id, row.snapshot]));
    result[key] = (payload[key] || []).map(item => {
      const saved = byId.get(item.id); byId.delete(item.id);
      return saved ? { ...item,
        ...Object.fromEntries(['registeredUsers','waitlistUsers'].filter(key => Array.isArray(saved[key])).map(key => [key, saved[key].filter(id => !deleted.has(id))])),
        bookingOperations: saved.bookingOperations, bookingDebits: saved.bookingDebits, personalBooking: saved.personalBooking,
        ...((item.excludedDates || saved.excludedDates) ? { excludedDates: [...new Set([...(item.excludedDates || []), ...(saved.excludedDates || [])])] } : {}) } : item;
    });
    result[key].push(...[...byId.values()].map(item => ({ ...item,
      ...Object.fromEntries(['registeredUsers','waitlistUsers'].filter(key => Array.isArray(item[key])).map(key => [key, item[key].filter(id => !deleted.has(id))])) })));
  }
  return result;
}

export function protectBookingLedgerWrite(previous, incoming, rows, options = {}) {
  const hydrated = hydrateBookingLedger(incoming, rows);
  const targets = new Set((options.bookingMutation?.targets || []).map(target => `${target.kind}:${target.id}`));
  for (const [kind, key] of collections) {
    hydrated[key] = hydrated[key].map(item => {
      const requested = (incoming[key] || []).find(value => value.id === item.id);
      if (targets.has(`${kind}:${item.id}`) && requested) return requested;
      const baseline = options.calendarBookingBaseline?.[key];
      if (!requested && baseline && Object.hasOwn(baseline, item.id)
        && baseline[item.id] === (item.bookingOperations?.at(-1)?.id || null)) {
        return { ...item, excludedDates: [...new Set([...(item.excludedDates || []), item.date])], recurringType: 'NONE' };
      }
      return item;
    });
  }
  return hydrated;
}

export function publicBookingEvent(event) {
  const { id, requestId, actorId, kind, sessionId, title, date, time, action, status, at, recordedAt, reason, source } = event;
  return { id, requestId, actorId, kind, sessionId, title, date, time, action, status, at, recordedAt, reason, source };
}

// Legacy snapshots do NOT prove when the button was clicked. Keep the original
// receipt timestamp if one exists; otherwise explicitly show an unknown time.
export function bookingHistoryFromPayload(payload, userId) {
  return bookingRows(payload).flatMap(({ kind, snapshot: item }) => {
    const common = { kind, sessionId: item.id, title: item.title || 'Open Gym', date: item.date, time: item.timeSlot || item.time };
    const operations = (item.bookingOperations || []).filter(op => op.actorId === userId).map(op => ({ ...common,
      id: `${kind}:${item.id}:${op.id}`, requestId: op.id, actorId: userId, action: op.action, status: op.status, at: op.at, source: 'LEGACY_RECEIPT' }));
    if (operations.length) return operations;
    const personal = item.personalBooking;
    if (personal?.participantIds?.includes(userId)) {
      const booked = { ...common, id: `${kind}:${item.id}:${personal.id}:${userId}:BOOK`, requestId: personal.id,
        actorId: userId, action: 'BOOK', status: 'REGISTERED', at: personal.createdAt || personal.bookedAt, source: 'PERSONAL_RECEIPT' };
      return personal.status === 'CANCELLED' ? [booked, { ...booked, id: `${kind}:${item.id}:${personal.id}:${userId}:CANCEL`,
        action: 'CANCEL', status: 'CANCELLED', at: personal.cancelledAt }] : [booked];
    }
    const status = item.registeredUsers?.includes(userId) ? 'REGISTERED' : item.waitlistUsers?.includes(userId) ? 'WAITLISTED' : undefined;
    return status ? [{ ...common, id: `${kind}:${item.id}:${userId}:observed`, actorId: userId, action: 'OBSERVED', status,
      at: undefined, source: 'EXISTING_SNAPSHOT' }] : [];
  }).sort((a, b) => `${b.date || ''} ${b.at || ''}`.localeCompare(`${a.date || ''} ${a.at || ''}`));
}
