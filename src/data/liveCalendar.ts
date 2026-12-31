import { getCalendarFeed, type CalendarFeed } from './clubServer';
import { useMemo, useSyncExternalStore } from 'react';
import type { TrainingSession, OpenGymSession, User } from '../types';

export function createCalendarFeedStore(load = getCalendarFeed, visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden', intervalMs = 3000) {
  let state: { feed: CalendarFeed | null; error: string; updatedAt: number } = { feed: null, error: '', updatedAt: 0 };
  let running = false, generation = 0, timer: ReturnType<typeof setInterval> | undefined, controller: AbortController | undefined;
  const listeners = new Set<() => void>();
  let failures = 0, nextAttempt = 0;
  const emit = () => listeners.forEach(listener => listener());
  const refresh = async (force = false) => {
    if (running || (!force && (!visible() || Date.now() < nextAttempt)) || !listeners.size) return;
    running = true; const currentGeneration = generation; const requestController = new AbortController(); controller = requestController;
    const timeout = setTimeout(() => requestController.abort(), 10000);
    try {
      const next = await load(state.feed?.revision, requestController.signal);
      if (currentGeneration !== generation) return;
      failures = nextAttempt = 0;
      state = { feed: next.unchanged && state.feed ? { ...state.feed, serverTime: next.serverTime } : next, error: '', updatedAt: Date.now() };
      emit();
    } catch (error) {
      if (currentGeneration !== generation) return;
      nextAttempt = Date.now() + Math.min(15000, intervalMs * 2 ** Math.min(++failures, 3));
      state = { ...state, error: (error as Error).message || 'לא ניתן לעדכן את היומן.' }; emit();
    } finally { clearTimeout(timeout); if (currentGeneration === generation) running = false; }
  };
  return {
    getSnapshot: () => state,
    refresh: () => refresh(true),
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) { failures = nextAttempt = 0; timer = setInterval(() => void refresh(), intervalMs); void refresh(); }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { clearInterval(timer); generation++; controller?.abort(); running = false; state = { feed: null, error: '', updatedAt: 0 }; }
      };
    }
  };
}
const stores = new Map<string, ReturnType<typeof createCalendarFeedStore>>();
const emptySnapshot = { feed: null, error: '', updatedAt: 0 };
const disabledStore = { getSnapshot: () => emptySnapshot, refresh: async () => {}, subscribe: (_listener: () => void) => () => {} };
export function useLiveCalendar(userId: string, enabled = true) {
  const store = useMemo(() => {
    if (!enabled) return disabledStore;
    if (!stores.has(userId)) stores.set(userId, createCalendarFeedStore());
    return stores.get(userId)!;
  }, [userId, enabled]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { ...snapshot, refresh: store.refresh };
}
export function calendarForDisplay(sessions: TrainingSession[], openGymSessions: OpenGymSession[], users: User[], feed: CalendarFeed | null) {
  if (!feed || feed.unchanged) return { sessions, openGymSessions, users };
  const merge = <T extends { id: string }>(local: T[], remote: T[] | undefined) => !remote ? local : remote.map(item => ({ ...local.find(value => value.id === item.id), ...item }));
  return { sessions: merge(sessions, feed.sessions), openGymSessions: merge(openGymSessions, feed.openGymSessions),
    users: [...users, ...(feed.users || []).filter(user => !users.some(value => value.id === user.id))].map(user => ({ ...user,
      name: feed.users?.find(value => value.id === user.id)?.name || user.name })) };
}
