import { useState } from 'react';
import { OpenGymSession, TrainingSession, User } from '../types';
import { isCancelledOccurrence } from '../../shared/scheduled-occurrence.js';

export function CalendarViewer({ user, users, sessions, openGymSessions, onLogout }: {
  user: User; users: User[]; sessions: TrainingSession[]; openGymSessions: OpenGymSession[];
  onLogout: () => void;
}) {
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }));
  const names = new Map(users.map(member => [member.id, member.name]));
  const events = [
    ...sessions.map(item => ({ ...item, timeSlot: item.time, label: item.title, kind: 'training' })),
    ...openGymSessions.map(item => ({ ...item, label: 'Open Gym', kind: 'open-gym' }))
  ].filter(item => item.date === date && !isCancelledOccurrence(item)).sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
  return <main dir="rtl" className="min-h-dvh bg-zinc-950 p-4 text-zinc-100 sm:p-6">
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-black text-amber-300">יומן אימונים ונרשמים</h1><p className="text-sm">{user.name} · צפייה בלבד</p></div>
        <button type="button" onClick={onLogout} className="min-h-11 rounded-xl border border-zinc-600 px-4">יציאה</button>
      </header>
      <p className="text-sm text-zinc-400">היומן מתעדכן אוטומטית. חשבון המתאמן שלך נשאר נפרד — לכניסה אליו יש לצאת ולהיכנס בפרטים הרגילים.</p>
      <label className="flex flex-wrap items-center gap-3">תאריך האימונים
        <input aria-label="תאריך האימונים" type="date" value={date} onChange={event => setDate(event.target.value)} className="min-h-11 rounded-xl border border-zinc-600 bg-zinc-900 px-3 text-white [color-scheme:dark]" />
      </label>
      {events.length === 0 && <p>אין אימונים בתאריך הנבחר.</p>}
      {events.map(item => <article key={`${item.kind}-${item.id}`} className="rounded-2xl border border-zinc-700 bg-zinc-900 p-4">
        <h2 className="font-bold text-amber-200">{item.label} <span dir="ltr">{item.timeSlot}</span></h2>
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-2">נרשמים: {item.registeredUsers.length} מתוך {item.maxParticipants}</summary>
          {item.registeredUsers.length ? <ul className="space-y-2 py-2">{item.registeredUsers.map(id => <li key={id}>{names.get(id) || 'מתאמן לא זמין'}</li>)}</ul> : <p>אין נרשמים.</p>}
        </details>
        {item.waitlistUsers.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2">רשימת המתנה: {item.waitlistUsers.length}</summary><ul>{item.waitlistUsers.map(id => <li key={id}>{names.get(id) || 'מתאמן לא זמין'}</li>)}</ul></details>}
      </article>)}
    </div>
  </main>;
}
