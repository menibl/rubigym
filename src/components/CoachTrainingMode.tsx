import React, { useEffect, useMemo, useState } from 'react';
import { assignRosterGroup, registrationRoster } from '../data/registrationRoster';
import { CalendarDays, Clock3, FastForward, Library, MonitorPlay, Pause, Play, RotateCcw, UsersRound } from 'lucide-react';
import { GroupWorkoutLiveStatus, getGroupWorkoutStatus, sendGroupWorkoutCommand, subscribeToGroupWorkoutStatus } from '../data/groupWorkoutRemote';
import { GroupWorkoutProgram, OpenGymSession, TrainingSession, User, UserRole, WorkoutPlan } from '../types';
import { WeeklyCalendar } from './WeeklyCalendar';
import { RegistrationNames } from './RegistrationNames';
import { isCancelledOccurrence } from '../../shared/scheduled-occurrence.js';
import { activateClubDisplay, clubDisplayUrl } from '../data/clubDisplayRemote';
import { personalPlanToDisplayProgram } from '../data/workoutAssignment';
import { isGroupLibraryEntry } from '../data/programLibrary';
import { WorkoutLibraryPickerDialog } from './WorkoutLibraryPickerDialog';

interface CoachTrainingModeProps {
  activeUser: User;
  users: User[];
  sessions: TrainingSession[];
  openGymSessions?: OpenGymSession[];
  initialScheduleView?: 'DAY' | 'WEEK';
  onUpdateSessions: (sessions: TrainingSession[]) => void;
  workoutPlans: WorkoutPlan[];
  onUpdateWorkoutPlans: (plans: WorkoutPlan[]) => void;
  groupWorkoutPrograms: GroupWorkoutProgram[];
  onUpdateGroupWorkoutPrograms: (programs: GroupWorkoutProgram[]) => void;
  onOpenProgram: (session: TrainingSession) => void;
}

const sessionDateTime = (session: TrainingSession) => new Date(`${session.date}T${session.time}:00`);
const formatTimer = (seconds: number) => `${String(Math.floor(Math.max(0, seconds) / 60)).padStart(2, '0')}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`;
const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const LiveControls: React.FC<{ program: GroupWorkoutProgram }> = ({ program }) => {
  const [status, setStatus] = useState<GroupWorkoutLiveStatus | undefined>(() => getGroupWorkoutStatus(program.id));

  useEffect(() => {
    setStatus(getGroupWorkoutStatus(program.id));
    return subscribeToGroupWorkoutStatus(program.id, setStatus);
  }, [program.id]);

  const restartWorkout = () => {
    sendGroupWorkoutCommand(program.id, 'RESET');
    window.setTimeout(() => sendGroupWorkoutCommand(program.id, 'RESUME'), 150);
  };

  return <div className="rounded-2xl border border-indigo-200 bg-slate-950 p-3 text-white">
    <div className="mb-3 flex items-center justify-between gap-2"><div><p className="text-[10px] font-black text-indigo-300">שלט למסך</p><p className="text-sm font-black">{status ? `${status.phase === 'WORK' ? 'עבודה' : status.phase === 'REST' ? 'מנוחה' : status.phase === 'TRANSITION' ? 'מעבר' : status.phase === 'COMPLETE' ? 'הושלם' : 'הכנה'} · ${formatTimer(status.secondsLeft)}` : 'פתח את מסך האימון לחיבור'}</p></div><span className={`h-2.5 w-2.5 rounded-full ${status ? 'bg-emerald-400' : 'bg-slate-600'}`} /></div>
    <div className="grid grid-cols-2 gap-2">
      <button onClick={() => sendGroupWorkoutCommand(program.id, 'PAUSE')} disabled={!status?.isRunning} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 disabled:opacity-35"><Pause size={15} fill="currentColor" /> עצירה</button>
      <button onClick={() => sendGroupWorkoutCommand(program.id, 'RESUME')} disabled={!status || status.isRunning || status.phase === 'COMPLETE'} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-black disabled:opacity-35"><Play size={15} fill="currentColor" /> המשך</button>
      <button onClick={restartWorkout} disabled={!status} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-red-500 px-3 py-2 text-xs font-black disabled:opacity-35"><RotateCcw size={15} /> הפעלה מחדש</button>
      <button onClick={() => sendGroupWorkoutCommand(program.id, 'NEXT_STEP')} disabled={!status || status.phase === 'COMPLETE'} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-indigo-500 px-3 py-2 text-xs font-black disabled:opacity-35"><FastForward size={15} /> השלב הבא</button>
      <button onClick={() => sendGroupWorkoutCommand(program.id, 'ADD_REST', 10)} disabled={!status || !['REST', 'TRANSITION'].includes(status.phase)} className="col-span-2 min-h-11 rounded-xl bg-white/10 px-3 py-2 text-xs font-black disabled:opacity-35">+10 שניות למנוחה</button>
    </div>
  </div>;
};

export const CoachTrainingMode: React.FC<CoachTrainingModeProps> = ({ activeUser, users, sessions, openGymSessions = [], initialScheduleView = 'WEEK', onUpdateSessions, workoutPlans, onUpdateWorkoutPlans, groupWorkoutPrograms, onUpdateGroupWorkoutPrograms, onOpenProgram }) => {
  const [libraryPickerSession, setLibraryPickerSession] = useState<TrainingSession | null>(null);
  const [scheduleView, setScheduleView] = useState<'DAY' | 'WEEK'>(initialScheduleView);
  const [selectedScheduleDate, setSelectedScheduleDate] = useState(() => localDateKey());
  const displayedSessions = useMemo(() => {
    if (scheduleView === 'DAY') {
      return sessions
        .filter(session => session.date === selectedScheduleDate && !isCancelledOccurrence(session))
        .sort((a, b) => sessionDateTime(a).getTime() - sessionDateTime(b).getTime());
    }
    const anchor = new Date(`${selectedScheduleDate}T12:00:00`);
    const weekStart = new Date(anchor);
    weekStart.setDate(anchor.getDate() - anchor.getDay());
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    return sessions
      .filter(session => {
        const date = sessionDateTime(session);
        return date >= weekStart && date < weekEnd && !isCancelledOccurrence(session);
      })
      .sort((a, b) => sessionDateTime(a).getTime() - sessionDateTime(b).getTime());
  }, [scheduleView, selectedScheduleDate, sessions]);
  const dailyOpenGym = openGymSessions.filter(item => item.date === selectedScheduleDate && !isCancelledOccurrence(item))
    .sort((left, right) => left.timeSlot.localeCompare(right.timeSlot));
  const shiftSchedule = (direction: -1 | 1) => {
    const date = new Date(`${selectedScheduleDate}T12:00:00`);
    date.setDate(date.getDate() + direction * (scheduleView === 'WEEK' ? 7 : 1));
    setSelectedScheduleDate(localDateKey(date));
  };
  const returnToToday = () => setSelectedScheduleDate(localDateKey());

  const openGroupDisplay = async (program: GroupWorkoutProgram) => {
    try {
      await activateClubDisplay(program);
      window.alert('האימון נשלח למסך המועדון הקבוע.');
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'לא ניתן להפעיל את מסך המועדון.');
    }
  };

  const openPersonalClubDisplay = async (session: TrainingSession, plan: WorkoutPlan) => {
    try {
      const trainee = users.find(user => user.id === session.targetTraineeId);
      await activateClubDisplay(personalPlanToDisplayProgram(
        plan,
        session.demoTraineeName || trainee?.name || 'אימון הדגמה אישי',
        session
      ));
      window.alert('האימון האישי נשלח למסך המועדון הקבוע.');
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'לא ניתן להפעיל את מסך המועדון.');
    }
  };

  const personalLibrary = useMemo(() => workoutPlans.filter(plan => !plan.sessionId && plan.exercises.length > 0 && plan.libraryEntry !== false), [workoutPlans]);
  const groupLibrary = useMemo(() => groupWorkoutPrograms.filter(isGroupLibraryEntry), [groupWorkoutPrograms]);

  const assignPersonalPlan = (session: TrainingSession, sourceId: string) => {
    const source = personalLibrary.find(plan => plan.id === sourceId);
    if (!source) return;
    const stamp = Date.now();
    const assigned: WorkoutPlan = {
      ...source,
      id: `session-plan-${stamp}`,
      title: source.title || `תוכנית של ${users.find(user => user.id === source.traineeId)?.name || 'מתאמן'}`,
      traineeId: session.targetTraineeId || session.registeredUsers[0] || source.traineeId || `demo-session-${session.id}`,
      sessionId: session.id,
      sourcePlanId: source.id,
      libraryEntry: false,
      coachId: activeUser.id,
      coachName: activeUser.name,
      lastUpdated: new Date().toISOString().split('T')[0],
      exercises: source.exercises.map((exercise, index) => ({ ...exercise, id: `session-exercise-${stamp}-${index}` }))
    };
    onUpdateWorkoutPlans([assigned, ...workoutPlans.filter(plan => plan.sessionId !== session.id)]);
    onUpdateSessions(sessions.map(item => item.id === session.id ? { ...item, assignedWorkoutPlanId: assigned.id } : item));
    setLibraryPickerSession(null);
    window.alert('התוכנית האישית שובצה לאימון ונפתחה לצפייה למתאמן הרשום.');
  };

  const assignGroupPlan = (session: TrainingSession, sourceId: string) => {
    const source = groupLibrary.find(program => program.id === sourceId);
    if (!source) return;
    const stamp = Date.now();
    const stationCount = Math.max(1, (source.stations || []).length);
    const participants = session.registeredUsers.map((userId, index) => ({
      id: userId,
      name: users.find(user => user.id === userId)?.name || `מתאמן ${index + 1}`,
      groupIndex: index % stationCount
    }));
    const assigned: GroupWorkoutProgram = {
      ...source,
      id: `group-program-${stamp}`,
      sourceProgramId: source.id,
      libraryEntry: false,
      sessionId: session.id,
      sessionDate: session.date,
      sessionTime: session.time,
      groupName: session.title,
      coachId: activeUser.id,
      coachName: activeUser.name,
      exercises: source.exercises.map((exercise, index) => ({ ...exercise, id: `group-exercise-${stamp}-${index}` })),
      stations: (source.stations || []).map((station, stationIndex) => ({
        ...station,
        id: `group-station-${stamp}-${stationIndex}`,
        exercises: station.exercises.map((exercise, exerciseIndex) => ({ ...exercise, id: `group-station-exercise-${stamp}-${stationIndex}-${exerciseIndex}` }))
      })),
      participants,
      participantCount: participants.length,
      status: 'PUBLISHED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      publishedAt: new Date().toISOString()
    };
    onUpdateGroupWorkoutPrograms([assigned, ...groupWorkoutPrograms.filter(program => program.sessionId !== session.id)]);
    onUpdateSessions(sessions.map(item => item.id === session.id ? { ...item, assignedGroupWorkoutProgramId: assigned.id } : item));
    setLibraryPickerSession(null);
    window.alert('התוכנית הקבוצתית שובצה לאימון ונפתחה לצפייה למתאמנים הרשומים.');
  };

  const updateParticipantGroup = (program: GroupWorkoutProgram, session: TrainingSession, participantId: string, groupIndex: number) => {
    onUpdateGroupWorkoutPrograms(groupWorkoutPrograms.map(item => item.id === program.id
      ? assignRosterGroup(item, session.registeredUsers, users, participantId, groupIndex) : item));
  };

  return <section className="space-y-3 p-3 sm:p-5" dir="rtl">
    <div className="rounded-2xl bg-gradient-to-l from-slate-950 to-indigo-950 p-4 text-white">
      <div className="flex items-center gap-2"><CalendarDays className="text-indigo-300" size={20} /><h2 className="text-xl font-black">לוח האימונים של המועדון</h2></div>
      <p className="mt-1 text-xs text-slate-300">כל האימונים, התוכניות והשליטה במסך במקום אחד</p>
      <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-white/10 p-1">
        <button type="button" onClick={() => setScheduleView('DAY')} className={`min-h-10 rounded-lg text-xs font-black ${scheduleView === 'DAY' ? 'bg-white text-slate-950' : 'text-white'}`}>תצוגה יומית</button>
        <button type="button" onClick={() => setScheduleView('WEEK')} className={`min-h-10 rounded-lg text-xs font-black ${scheduleView === 'WEEK' ? 'bg-white text-slate-950' : 'text-white'}`}>תצוגה שבועית</button>
      </div>
      <div className="mt-3 grid grid-cols-[auto_1fr_auto] gap-2">
        <button type="button" onClick={() => shiftSchedule(-1)} className="min-h-11 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-black text-white" aria-label={scheduleView === 'WEEK' ? 'הצגת השבוע הקודם' : 'הצגת היום הקודם'}>{scheduleView === 'WEEK' ? 'שבוע קודם' : 'יום קודם'}</button>
        <input type="date" value={selectedScheduleDate} onChange={event => setSelectedScheduleDate(event.target.value)} className="min-h-11 w-full rounded-xl border border-white/20 bg-white px-3 text-center font-bold text-slate-900" aria-label="בחירת תאריך, כולל תאריכים ואימונים מהעבר" />
        <button type="button" onClick={() => shiftSchedule(1)} className="min-h-11 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-black text-white" aria-label={scheduleView === 'WEEK' ? 'הצגת השבוע הבא' : 'הצגת היום הבא'}>{scheduleView === 'WEEK' ? 'שבוע הבא' : 'יום הבא'}</button>
      </div>
      <button type="button" onClick={returnToToday} className="mt-2 min-h-10 w-full rounded-xl bg-amber-300 px-3 text-xs font-black text-slate-950">חזרה להיום</button>
      <p className="mt-2 text-center text-[11px] font-bold text-slate-200">אפשר לבחור כל תאריך כדי לצפות גם באימונים שכבר התקיימו.</p>
    </div>
    {scheduleView === 'WEEK' && <WeeklyCalendar key={selectedScheduleDate} role={UserRole.CALENDAR_VIEWER}
      activeUser={activeUser} users={users} sessions={sessions} openGymSessions={openGymSessions}
      initialDate={selectedScheduleDate} onWeekChange={setSelectedScheduleDate} />}
    {scheduleView === 'DAY' && dailyOpenGym.map(item => <article key={item.id} className="rounded-2xl border border-amber-400/40 bg-white p-4">
      <h3 className="font-bold text-slate-900">Open Gym · {item.date} · <span dir="ltr">{item.timeSlot}</span></h3>
      <p className="mt-2 text-xs text-slate-600">{item.registeredUsers.length}/{item.maxParticipants} נרשמים</p>
      <RegistrationNames ids={item.registeredUsers} users={users} />
      {item.waitlistUsers.length > 0 && <div className="mt-3"><p className="text-xs font-bold text-amber-700">בהמתנה: {item.waitlistUsers.length}</p><RegistrationNames ids={item.waitlistUsers} users={users} /></div>}
    </article>)}
    {scheduleView === 'WEEK' && displayedSessions.length > 0 && <h3 className="text-sm font-bold text-slate-700">תוכניות לאימוני השבוע</h3>}
    {displayedSessions.map(session => {
      const isPastSession = sessionDateTime(session).getTime() < Date.now();
      const program = groupWorkoutPrograms.find(item => item.id === session.assignedGroupWorkoutProgramId)
        || groupWorkoutPrograms.find(item => item.sessionId === session.id);
      const roster = registrationRoster(session.registeredUsers, users, program?.participants);
      const traineeId = session.targetTraineeId || session.registeredUsers[0] || session.coTrainees?.[0];
      const trainee = users.find(user => user.id === traineeId);
      const assignedPersonalPlan = workoutPlans.find(plan => plan.id === session.assignedWorkoutPlanId)
        || workoutPlans.find(plan => plan.sessionId === session.id);
      const personalPlan = assignedPersonalPlan;
      return <article key={session.id} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2 text-[10px] font-black"><span className={`rounded-full px-2 py-1 ${session.isPersonalTraining ? 'bg-sky-100 text-sky-800' : 'bg-indigo-100 text-indigo-800'}`}>{session.isPersonalTraining ? session.isDemoSession ? 'אישי · הדגמה' : 'אישי' : 'קבוצתי'}</span>{isPastSession && <span className="rounded-full border border-zinc-600 bg-zinc-800 px-2 py-1 text-zinc-200">התקיים</span>}<span className="flex items-center gap-1 text-slate-500"><Clock3 size={12} /> {session.date} · {session.time}</span></div><h3 className="schedule-session-title mt-2 truncate text-lg font-black">{session.title}</h3><p className="mt-1 text-xs text-slate-500">{session.isPersonalTraining ? session.demoTraineeName || trainee?.name || 'מתאמן טרם שובץ' : `${session.registeredUsers.length}/${session.maxParticipants} נרשמים`}</p></div><button onClick={() => onOpenProgram(session)} className="shrink-0 rounded-xl bg-slate-100 px-3 py-2 text-xs font-black text-slate-700">תכנון / עריכה</button></div>

        {session.isPersonalTraining ? <div className="mt-3 space-y-3 rounded-xl border border-sky-100 bg-sky-50 p-3">
          {personalPlan
            ? <div><p className="schedule-assigned-program-title text-sm font-black leading-6">אימון “{personalPlan.title || session.title}” שובץ לאימון הזה</p><p className="mt-1 text-[10px] font-bold text-sky-700">{personalPlan.exercises.length} תרגילים בתוכנית המשובצת</p></div>
            : <p className="text-xs font-black text-sky-900">עדיין לא שובצה תוכנית לאימון הזה</p>}
          <button onClick={() => setLibraryPickerSession(session)} disabled={personalLibrary.length === 0} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2 text-xs font-black text-white disabled:opacity-40"><Library size={16} /> {assignedPersonalPlan ? 'החלף תוכנית מהמאגר' : 'בחר ושבץ מהמאגר'}</button>
          {personalPlan && <div className="grid gap-2 sm:grid-cols-2">
            <button onClick={() => window.open(`${window.location.origin}${window.location.pathname}#personal-workout-display=${encodeURIComponent(personalPlan.id)}`, '_blank', 'noopener,noreferrer')} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-black text-white"><MonitorPlay size={16} /> פתח תצוגת אימון</button>
            <button onClick={() => void openPersonalClubDisplay(session, personalPlan)} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-3 py-2 text-xs font-black text-white"><MonitorPlay size={16} /> הצג במסך המועדון</button>
          </div>}
          {personalPlan && <>
            <a href={clubDisplayUrl()} target="_blank" rel="noreferrer" className="block text-left text-[10px] font-bold text-sky-800 underline">פתח את כתובת המסך הקבועה במחשב זה</a>
            <LiveControls program={personalPlanToDisplayProgram(personalPlan, session.demoTraineeName || trainee?.name || 'אימון אישי', session)} />
          </>}
        </div> : <>
          {program ? <div className="mt-3 space-y-3">
            <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3"><div className="flex items-center justify-between gap-2"><div className="min-w-0"><p className="schedule-assigned-program-title text-sm font-black leading-6">אימון “{program.title || program.groupName || session.title}” שובץ לאימון הזה</p><p className="mt-1 text-[10px] text-indigo-700">{program.mode === 'ROTATING_GROUPS' ? `${(program.stations || []).length} קבוצות · ${(program.stations || []).reduce((sum, station) => sum + station.exercises.length, 0)} תרגילים` : `${program.exercises.length} תרגילים`}</p></div><button onClick={() => void openGroupDisplay(program)} disabled={program.status !== 'PUBLISHED'} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-black text-white disabled:opacity-40"><MonitorPlay size={15} /> הצג במסך המועדון</button></div><a href={clubDisplayUrl()} target="_blank" rel="noreferrer" className="mt-2 block text-left text-[10px] font-bold text-indigo-700 underline">פתח את כתובת המסך הקבועה במחשב זה</a></div>
            {program.mode === 'ROTATING_GROUPS' && roster.length > 0 && <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3"><div className="mb-2 flex items-center gap-2"><UsersRound size={15} className="text-emerald-700" /><p className="text-xs font-black text-emerald-900">שיבוץ מהיר לקבוצות · {roster.length} נרשמים מהיומן</p></div><div className="space-y-2">{roster.map((participant, rowIndex) => <div key={`${participant.id}-${rowIndex}`} className="rounded-xl bg-white p-2"><strong className="block truncate text-xs text-slate-800">{participant.name}</strong>{participant.groupIndex === undefined && <p className="text-xs text-amber-700">טרם שובץ לקבוצה</p>}{participant.duplicate && <p className="text-xs text-amber-700">רישום כפול לבדיקה — לא שונתה הרשמה</p>}<div className="mt-2 grid grid-cols-2 gap-1.5">{(program.stations || []).map((station, index) => <button key={station.id} onClick={() => updateParticipantGroup(program, session, participant.id, index)} className={`rounded-lg px-2 py-2 text-[10px] font-black ${participant.groupIndex === index ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{(program.participantGroupNames || [])[index] || `קבוצה ${index + 1}`}</button>)}</div></div>)}</div></div>}
            <button onClick={() => setLibraryPickerSession(session)} disabled={groupLibrary.length === 0} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black text-white disabled:opacity-40"><Library size={16} /> החלף תוכנית מהמאגר</button>
            <LiveControls program={program} />
          </div> : <button onClick={() => onOpenProgram(session)} className="mt-3 w-full min-h-12 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-black text-white">צור או שבץ תוכנית לאימון</button>}
          {!program && <button onClick={() => setLibraryPickerSession(session)} disabled={groupLibrary.length === 0} className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-3 text-sm font-black text-white disabled:opacity-40"><Library size={17} /> {groupLibrary.length ? 'בחר ושבץ תוכנית מהמאגר' : 'אין תוכניות קבוצתיות במאגר'}</button>}
        </>}
      </article>;
    })}
    {scheduleView === 'DAY' && displayedSessions.length === 0 && dailyOpenGym.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center"><CalendarDays className="mx-auto text-slate-300" size={34} /><p className="mt-3 text-sm font-black text-slate-600">אין אימונים במועד שנבחר</p></div>}
    <WorkoutLibraryPickerDialog
      open={Boolean(libraryPickerSession)}
      fixedKind={libraryPickerSession?.isPersonalTraining ? 'PERSONAL' : 'GROUP'}
      personalPlans={workoutPlans}
      groupPrograms={groupWorkoutPrograms}
      users={users}
      selectedId={libraryPickerSession?.isPersonalTraining
        ? workoutPlans.find(plan => plan.id === libraryPickerSession.assignedWorkoutPlanId)?.sourcePlanId
        : groupWorkoutPrograms.find(program => program.id === libraryPickerSession?.assignedGroupWorkoutProgramId)?.sourceProgramId}
      title={libraryPickerSession ? `שיבוץ תוכנית · ${libraryPickerSession.title}` : 'שיבוץ תוכנית מהמאגר'}
      onClose={() => setLibraryPickerSession(null)}
      onSelect={(kind, id) => {
        if (!libraryPickerSession) return;
        if (kind === 'PERSONAL') assignPersonalPlan(libraryPickerSession, id);
        else assignGroupPlan(libraryPickerSession, id);
      }}
    />
  </section>;
};
