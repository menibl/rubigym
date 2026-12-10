import { calendarOccurrencesForDate } from '../../shared/calendar-occurrences.js';
import { personalStart } from '../../shared/personal-booking.js';
import { isCancelledOccurrence } from '../../shared/scheduled-occurrence.js';
import type { TrainingSession, OpenGymSession } from '../types';
export type TrainingCategory = 'PERSONAL' | 'OPEN_GYM' | 'GROUP';
export type BoardSlot = { key: string; category: TrainingCategory; title: string; date: string; time: string; registeredUsers: string[];
  waitlistUsers: string[]; start: number; end: number; cancelled: boolean; session?: TrainingSession; openGym?: OpenGymSession };
export const categoryLabels: Record<TrainingCategory, string> = { PERSONAL: 'אימונים אישיים', OPEN_GYM: 'Open Gym', GROUP: 'אימונים קבוצתיים' };
export function trainingCategorySlots(sessions: TrainingSession[], gyms: OpenGymSession[], date: string): BoardSlot[] {
  const group = (calendarOccurrencesForDate(sessions, date) as TrainingSession[]).map(session => {
    const start = personalStart(session);
    return { key: `SESSION:${session.id}`, category: session.isPersonalTraining ? 'PERSONAL' as const : 'GROUP' as const,
      title: session.title, date, time: session.time, start, end: start + session.durationMinutes * 60000,
      registeredUsers: session.registeredUsers || [], waitlistUsers: session.waitlistUsers || [], cancelled: isCancelledOccurrence(session), session };
  });
  const open = (calendarOccurrencesForDate(gyms, date) as OpenGymSession[]).map(openGym => {
    const [from, to] = openGym.timeSlot.split('-').map(t => t.trim());
    return { key: `OPEN_GYM:${openGym.id}`, category: 'OPEN_GYM' as const, title: 'Open Gym', date, time: openGym.timeSlot,
      start: personalStart({ date, time: from }), end: personalStart({ date, time: to }), registeredUsers: openGym.registeredUsers || [],
      waitlistUsers: openGym.waitlistUsers || [], cancelled: isCancelledOccurrence(openGym), openGym };
  });
  return [...group, ...open].sort((a,b) => a.start - b.start || a.key.localeCompare(b.key));
}
export function currentAndNext(slots: BoardSlot[], now: number) {
  const active = slots.filter(slot => !slot.cancelled);
  return { current: active.find(slot => slot.start <= now && now < slot.end), next: active.find(slot => slot.start > now) };
}
