import type { CalendarBookingInput, BookingHistoryEvent } from './clubServer';
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
const key = (userId: string) => `baly_booking_attempts_v1:${userId}`;
export function readBookingAttempts(storage: StorageLike | undefined, userId: string): BookingHistoryEvent[] {
  try {
    const value = JSON.parse((storage || globalThis.localStorage).getItem(key(userId)) || '[]');
    return Array.isArray(value) ? value.filter(event => event && typeof event.id === 'string' && typeof event.status === 'string' && typeof event.date === 'string') : [];
  } catch { return []; }
}
export function recordBookingAttempt(storage: StorageLike | undefined, userId: string, input: CalendarBookingInput,
  detail: { title: string; time: string }, status: string, reason?: string) {
  try {
    storage ||= globalThis.localStorage;
    const events = readBookingAttempts(storage, userId), previous = events.find(event => event.requestId === input.operationId);
    const event: BookingHistoryEvent = { id: `local:${input.operationId}`, requestId: input.operationId, actorId: userId,
      kind: input.kind, sessionId: input.sessionId, date: input.date, title: detail.title, time: detail.time,
      action: input.action, status, at: previous?.at || new Date().toISOString(), reason, source: 'CLIENT_ATTEMPT' };
    storage.setItem(key(userId), JSON.stringify([event, ...events.filter(value => value.id !== event.id)].slice(0, 100)));
  } catch { /* unavailable storage never means a server confirmation */ }
}
