import React, { useState } from 'react';
import type { TrainingSession, OpenGymSession, User } from '../types';
import { useLiveCalendar, calendarForDisplay } from '../data/liveCalendar';
import { categoryLabels, currentAndNext, trainingCategorySlots, type TrainingCategory, type BoardSlot } from '../data/trainingCategoryBoard';
import { clubDate } from '../../shared/membership-calendar.js';
import { RegistrationNames } from './RegistrationNames';
import { BookingHistoryPanel } from './BookingHistoryPanel';

export function TrainingCategoryBoard({ user, users, sessions, openGymSessions, renderSession }: {
  user: User; users: User[]; sessions: TrainingSession[]; openGymSessions: OpenGymSession[];
  renderSession?: (session: TrainingSession, users: User[]) => React.ReactNode;
}) {
  const live = useLiveCalendar(user.id);
  const view = calendarForDisplay(sessions, openGymSessions, users, live.feed);
  const [date, setDate] = useState(() => clubDate());
  const [category, setCategory] = useState<TrainingCategory | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [historyUser, setHistoryUser] = useState('');
  const slots = trainingCategorySlots(view.sessions, view.openGymSessions, date);
  const now = live.feed?.serverTime ? Date.parse(live.feed.serverTime) : Date.now();
  const shift = (delta: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + delta); setDate(d.toISOString().slice(0,10)); };
  const preview = (slot: BoardSlot | undefined, fallback: string) => slot ? `${slot.time} · ${slot.title}` : fallback;
  return <section dir="rtl" className="space-y-3" aria-label="יומן צוות לפי סוג אימון">
    <div className="rounded-2xl border border-zinc-700 bg-zinc-900 p-3 text-zinc-100">
      <h2 className="text-lg font-bold text-amber-300">אימונים ונרשמים</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" onClick={() => shift(-1)} className="min-h-10 rounded-lg border border-zinc-600 px-3">יום קודם</button>
        <input aria-label="תאריך יומן הצוות" type="date" value={date} onChange={event => { if (event.target.value) setDate(event.target.value); }} className="min-h-10 min-w-0 rounded-lg border border-zinc-600 bg-zinc-950 px-2" />
        <button type="button" onClick={() => shift(1)} className="min-h-10 rounded-lg border border-zinc-600 px-3">יום הבא</button>
        <button type="button" onClick={() => setDate(clubDate())} className="min-h-10 rounded-lg bg-amber-300 px-3 font-bold text-zinc-950">היום</button>
        <button type="button" onClick={() => void live.refresh()} className="min-h-10 rounded-lg border border-zinc-600 px-3">רענון נרשמים</button></div>
      <p role="status" className="mt-2 text-xs text-zinc-300">{live.updatedAt ? `עודכן מהשרת: ${new Date(live.updatedAt).toLocaleTimeString('he-IL')} · בדיקה אוטומטית כל 3 שניות` : 'מחבר ליומן השרת…'}</p>
      {live.error && <p role="alert" className="mt-2 rounded-lg border border-red-400 p-2 text-sm text-red-300">עדכון היומן נכשל: {live.error} מוצגים הנתונים האחרונים שהתקבלו; הם עלולים להיות לא מעודכנים.</p>}
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{(['PERSONAL','OPEN_GYM','GROUP'] as TrainingCategory[]).map(kind => {
      const items = slots.filter(slot => slot.category === kind), { current, next } = currentAndNext(items, now);
      return <button type="button" key={kind} aria-pressed={category === kind} onClick={() => setCategory(category === kind ? null : kind)}
        className={`min-h-36 rounded-2xl border p-4 text-right text-zinc-100 ${category === kind ? 'border-amber-300 bg-amber-950' : 'border-zinc-600 bg-zinc-900'}`}>
        <strong className="block text-lg text-amber-300">{categoryLabels[kind]}</strong><span className="mt-2 block text-sm">נוכחי: {preview(current, 'אין אימון פעיל')}</span>
        <span className="mt-1 block text-sm">הבא: {preview(next, 'אין אימון נוסף היום')}</span>
        <span className="mt-2 block text-xs text-zinc-400">{items.filter(slot => !slot.cancelled && (slot.registeredUsers.length || slot.waitlistUsers.length)).length} שעות עם נרשמים / המתנה · לפתיחת היום</span>
      </button>;
    })}</div>
    {category && <div className="space-y-2" aria-label={`רשימת היום — ${categoryLabels[category]}`}>
      <div className="flex items-center justify-between gap-2"><h3 className="font-bold text-amber-300">{categoryLabels[category]} · {date}</h3><button type="button" className="min-h-10 rounded-lg border border-zinc-600 px-3 text-zinc-100" onClick={() => setCategory(null)}>סגירת הרשימה</button></div>
      {!slots.some(slot => slot.category === category) && <p className="rounded-xl border border-zinc-700 p-4 text-zinc-300">אין שעות מסוג זה בתאריך שנבחר.</p>}
      {slots.filter(slot => slot.category === category).map(slot => {
        const populated = Boolean(slot.registeredUsers.length || slot.waitlistUsers.length), open = expanded[slot.key] ?? (populated && !slot.cancelled);
        return <article key={slot.key} className="overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 text-zinc-100">
          <button type="button" aria-expanded={open} aria-controls={`slot-${slot.key}`} onClick={() => setExpanded(current => ({ ...current, [slot.key]: !open }))} className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 p-3 text-right">
            <span><strong dir="ltr" className="text-amber-300">{slot.time}</strong> · {slot.title}</span><span className="text-xs">{slot.cancelled ? 'האימון בוטל — תיעוד נשמר' : `${slot.registeredUsers.length} נרשמים${slot.waitlistUsers.length ? ` · ${slot.waitlistUsers.length} בהמתנה` : ''}`}{!populated && !slot.cancelled ? ' · שעה פנויה, מכווצת' : ''} {open ? '−' : '+'}</span>
          </button>
          {open && <div id={`slot-${slot.key}`} className="space-y-3 border-t border-zinc-700 p-3">
            <div className="rounded-xl bg-zinc-100 p-3 text-zinc-900"><strong className="text-sm">נרשמים מהשרת</strong><RegistrationNames ids={slot.registeredUsers} users={view.users} />
              {slot.waitlistUsers.length > 0 && <div className="mt-2"><strong className="text-sm">רשימת המתנה</strong><RegistrationNames ids={slot.waitlistUsers} users={view.users} /></div>}</div>
            {slot.session && !slot.cancelled && renderSession?.(slot.session, view.users)}
          </div>}
        </article>;
      })}
    </div>}
    {['MANAGER','COACH'].includes(user.role) && <details className="rounded-xl border border-zinc-700 p-3 text-zinc-100"><summary className="cursor-pointer font-bold">בדיקת תיעוד הרשמות למתאמן</summary>
      <select aria-label="מתאמן לבדיקת הרשמות" value={historyUser} onChange={event => setHistoryUser(event.target.value)} className="my-3 min-h-11 max-w-full rounded-lg bg-zinc-900 px-3"><option value="">בחירת מתאמן</option>{view.users.filter(member => member.role === 'TRAINEE').map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select>
      {historyUser && <BookingHistoryPanel key={historyUser} userId={historyUser} />}
    </details>}
  </section>;
}
