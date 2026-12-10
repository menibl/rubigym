import { OpenGymSession, TrainingSession, User, UserRole } from '../types';
import { WeeklyCalendar } from './WeeklyCalendar';
import { TrainingCategoryBoard } from './TrainingCategoryBoard';

export function CalendarViewer({ user, users, sessions, openGymSessions, onLogout }: {
  user: User; users: User[]; sessions: TrainingSession[]; openGymSessions: OpenGymSession[];
  onLogout: () => void;
}) {
  return <main dir="rtl" className="app-shell role-calendar_viewer min-h-dvh bg-zinc-950 p-3 text-zinc-100 sm:p-6">
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-black text-amber-300">יומן אימונים ונרשמים</h1><p className="text-sm">{user.name} · צפייה בלבד</p></div>
        <button type="button" onClick={onLogout} className="min-h-11 rounded-xl border border-zinc-600 px-4">יציאה</button>
      </header>
      <TrainingCategoryBoard user={user} users={users} sessions={sessions} openGymSessions={openGymSessions} />
      <details className="rounded-xl border border-zinc-700 p-3"><summary className="cursor-pointer font-bold">לוח שבועי נוסף</summary><WeeklyCalendar role={UserRole.CALENDAR_VIEWER} activeUser={user} users={users}
        sessions={sessions} openGymSessions={openGymSessions} /></details>
    </div>
  </main>;
}
