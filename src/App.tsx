/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef } from 'react';
import { isCancelledOccurrence } from '../shared/scheduled-occurrence.js';
import { hasActiveWorkoutGymMembership } from '../shared/workout-gym-access.js';
import { WorkoutMembershipRequired } from './components/WorkoutMembershipRequired';
import { CalendarViewer } from './components/CalendarViewer';
import {
  User,
  TrainingSession,
  OpenGymSession,
  WorkoutPlan,
  NutritionPlan,
  BlackPoint,
  Announcement,
  Payment,
  Message,
  AttendanceLog,
  DiscountCode,
  SystemSettings,
  GymEquipment,
  CoachPdfDocument,
  WorkoutAssistantDraft,
  WorkoutAssistantMessage,
  GroupWorkoutProgram,
  TraineeMemoryEntry,
  TraineeProfessionalProfile,
  UserRole,
  MembershipStatus,
  MembershipType
} from './types';
import {
  INITIAL_USERS,
  INITIAL_SESSIONS,
  INITIAL_OPEN_GYM_SESSIONS,
  INITIAL_WORKOUT_PLANS,
  INITIAL_NUTRITION_PLANS,
  INITIAL_BLACK_POINTS,
  INITIAL_ANNOUNCEMENTS,
  INITIAL_PAYMENTS,
  INITIAL_MESSAGES,
  INITIAL_ATTENDANCE,
  INITIAL_SETTINGS,
  INITIAL_DISCOUNT_CODES
} from './data/initialData';
import { getAppBootstrap, getClubState, getClubStateIfChanged, type ClubStateEnvelope, loginWithPassword, loginWithPhone, logoutServerSession, registerFamilyMember, registerServerUser, requestPhoneCode, saveClubState, syncServerPushSubscription, updateServerPassword, verifyRegistrationPhone } from './data/clubServer';
import { AdminDashboard } from './components/AdminDashboard';
import {unresolvedOrders} from '../shared/club-report.js';
import { CoachDashboard } from './components/CoachDashboard';
import { ConnectPilot } from './components/ConnectPilot';
import { AgentConsent } from './components/AgentConsent';
import { AgentHub } from './components/AgentHub';
import { TraineeDashboard } from './components/TraineeDashboard';
import { resolveSessionProgram } from './data/sessionProgram';
import { homeGroupSessions } from '../shared/group-program-access.js';
import { AuthGateway } from './components/AuthGateway';
import {registerRecoveryGuard} from './data/connectionRecovery';
import {STAGING_CONVERSATION_ENABLED} from './prototype/integration';
import { PublicLandingPage } from './components/PublicLandingPage';
import { RubisLogo } from './components/RubisLogo';
import { UserSettingsModal } from './components/UserSettingsModal';
import { GroupWorkoutDisplay } from './components/GroupWorkoutDisplay';
import { ClubWorkoutDisplay } from './components/ClubWorkoutDisplay';
import { TraineeSessionWorkoutView } from './components/TraineeSessionWorkoutView';
import { ClubChatCenter } from './components/ClubChatCenter';
import { RoleWorkspaceLanding, WorkspaceView } from './components/RoleWorkspaceLanding';
import { LegalLinks } from './components/LegalCenter';
import { isMembershipCancellationEffective } from './data/membershipPolicy';
import { hasNotificationMarker, saveNotificationMarker, showBrowserNotification } from './utils/browserNotifications';
import { isPagesDemoMode } from './data/appMode';
import { saveCalendarBooking, type CalendarBookingInput } from './data/clubServer';
import { preserveCalendarBookings } from '../shared/calendar-booking.js';
import { PublicLandingConfig } from './data/publicLanding';
import { canonicalAppEntry } from './data/publicSiteRouting';
import { syncClubDisplaySchedule } from './data/clubDisplayRemote';
import { personalPlanToDisplayProgram } from './data/workoutAssignment';
import { rebaseClubStateAfterConflict } from './data/clubStateMerge.js';
import { ProgramSaveConflict } from './components/ProgramSaveConflict';
import { mergeWorkoutPrograms } from '../shared/workout-program-sync.js';
import { ArrowRight, CreditCard, Dumbbell, HeartPulse, UserCheck, AlertOctagon, HelpCircle, Flame, Sparkles, LogIn, UserPlus, Settings, User as UserIcon, X } from 'lucide-react';

const isClubWorkoutDisplay = () => window.location.hash === '#club-workout-display';

const getGroupWorkoutDisplayId = () => {
  const match = window.location.hash.match(/^#group-workout-display=(.+)$/);
  return match ? decodeURIComponent(match[1]) : '';
};

const getPersonalWorkoutDisplayId = () => {
  const match = window.location.hash.match(/^#personal-workout-display=(.+)$/);
  return match ? decodeURIComponent(match[1]) : '';
};

const getTraineeSessionWorkoutId = () => {
  const match = window.location.hash.match(/^#trainee-session-workout=(.+)$/);
  return match ? decodeURIComponent(match[1]) : '';
};

const workspaceViews: WorkspaceView[] = ['CLUB_MANAGEMENT', 'TRAINING', 'WORKOUT_PLANNING', 'NUTRITION_PLANNING', 'BOOKING', 'MY_PROGRAM', 'MY_NUTRITION', 'MY_ACCOUNT', 'MY_MEMBERSHIP', 'CHECK_IN', 'CHAT'];
const workspaceFromLocation = (): WorkspaceView | null => {
  const requested = new URLSearchParams(window.location.search).get('workspace');
  if (!requested) return null;
  return workspaceViews.find(view => view.toLowerCase() === requested.toLowerCase()) || null;
};

export default function App() {
  // --- Global Application State ---
  const [settings, setSettings] = useState<SystemSettings>(INITIAL_SETTINGS);
  const [users, setUsers] = useState<User[]>(INITIAL_USERS);
  const [sessions, setSessions] = useState<TrainingSession[]>(INITIAL_SESSIONS);
  const [openGymSessions, setOpenGymSessions] = useState<OpenGymSession[]>(INITIAL_OPEN_GYM_SESSIONS);
  const [workoutPlans, setWorkoutPlans] = useState<WorkoutPlan[]>(INITIAL_WORKOUT_PLANS);
  const [nutritionPlans, setNutritionPlans] = useState<NutritionPlan[]>(INITIAL_NUTRITION_PLANS);
  const [blackPoints, setBlackPoints] = useState<BlackPoint[]>(INITIAL_BLACK_POINTS);
  const [announcements, setAnnouncements] = useState<Announcement[]>(INITIAL_ANNOUNCEMENTS);
  const [payments, setPayments] = useState<Payment[]>(INITIAL_PAYMENTS);
  const [pendingMandateUsers,setPendingMandateUsers]=useState<string[]>([]);
  const [messages, setMessages] = useState<Message[]>(INITIAL_MESSAGES);
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>(INITIAL_ATTENDANCE);
  const [discountCodes, setDiscountCodes] = useState<DiscountCode[]>(INITIAL_DISCOUNT_CODES);
  const [traineeProfiles, setTraineeProfiles] = useState<TraineeProfessionalProfile[]>([]);
  const [traineeMemoryEntries, setTraineeMemoryEntries] = useState<TraineeMemoryEntry[]>([]);
  const [gymEquipment, setGymEquipment] = useState<GymEquipment[]>([]);
  const [coachPdfDocuments, setCoachPdfDocuments] = useState<CoachPdfDocument[]>([]);
  const [workoutAssistantMessages, setWorkoutAssistantMessages] = useState<WorkoutAssistantMessage[]>([]);
  const [workoutAssistantDrafts, setWorkoutAssistantDrafts] = useState<WorkoutAssistantDraft[]>([]);
  const [groupWorkoutPrograms, setGroupWorkoutPrograms] = useState<GroupWorkoutProgram[]>([]);
  const [groupWorkoutDisplayId, setGroupWorkoutDisplayId] = useState(getGroupWorkoutDisplayId);
  const [clubWorkoutDisplay, setClubWorkoutDisplay] = useState(isClubWorkoutDisplay);
  const [personalWorkoutDisplayId, setPersonalWorkoutDisplayId] = useState(getPersonalWorkoutDisplayId);
  const [traineeSessionWorkoutId, setTraineeSessionWorkoutId] = useState(getTraineeSessionWorkoutId);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView | null>(null);
  const [showTraineeAccessAlert, setShowTraineeAccessAlert] = useState(true);
  const [publicLandingConfig, setPublicLandingConfig] = useState<PublicLandingConfig | null>(null);

  // Modals state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState<'profile' | 'health' | 'family' | 'family-add'>('profile');
  const [familyCheckoutRequest, setFamilyCheckoutRequest] = useState(0);
  const [userToEdit, setUserToEdit] = useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const revisionRef = useRef(0);
  const lastFullStateRefreshRef = useRef(0);
  const lastSyncedClubStateRef = useRef<Record<string, unknown>>({});
  const hydratedRef = useRef(false);
  const pendingClubStateRef = useRef<Record<string, unknown> | null>(null);
  const savingClubStateRef = useRef(false);
  const calendarBookingBusyRef = useRef(false);
  const skipNextAutosaveRef = useRef(false);
  const localClubStateRef = useRef<Record<string, unknown> | null>(null);
  const localEditVersionRef = useRef(0);
  const localEditsPendingRef = useRef(false);
  const programSaveBlockedRef = useRef(false);
  const [programSaveConflict,setProgramSaveConflict] = useState('');
  const liveProgramsRef = useRef({workoutPlans,groupWorkoutPrograms});
  const programConflictDraftRef = useRef<Record<string,unknown>|null>(null);
  useEffect(()=>registerRecoveryGuard(()=>Boolean(calendarBookingBusyRef.current || savingClubStateRef.current || pendingClubStateRef.current
    || localEditsPendingRef.current || programSaveBlockedRef.current || programConflictDraftRef.current)),[]);

  // Async builders/media uploads can finish with props captured before a server
  // refresh. Merge their actual intent against that render's base, not against
  // the new global revision as if the stale full collection were intentional.
  const updateProgramSelection = (key:'workoutPlans'|'groupWorkoutPrograms', base:WorkoutPlan[]|GroupWorkoutProgram[], next:WorkoutPlan[]|GroupWorkoutProgram[]) => {
    if(programSaveBlockedRef.current)return;
    try {
      const merged=mergeWorkoutPrograms({[key]:base},{[key]:next},liveProgramsRef.current);
      if(key==='workoutPlans') {
        liveProgramsRef.current={...liveProgramsRef.current,workoutPlans:merged.workoutPlans as WorkoutPlan[]};
        setWorkoutPlans(merged.workoutPlans as WorkoutPlan[]);
      } else {
        liveProgramsRef.current={...liveProgramsRef.current,groupWorkoutPrograms:merged.groupWorkoutPrograms as GroupWorkoutProgram[]};
        setGroupWorkoutPrograms(merged.groupWorkoutPrograms as GroupWorkoutProgram[]);
      }
    } catch(error) {
      if((error as Error).message!=='WORKOUT_PROGRAM_CONFLICT')throw error;
      programConflictDraftRef.current={...localClubStateRef.current,...liveProgramsRef.current,[key]:next};
      programSaveBlockedRef.current=true;pendingClubStateRef.current=null;
      setProgramSaveConflict('העריכה התחילה לפני שהתוכנית עודכנה במכשיר אחר. התוצאה המקומית נשמרה כטיוטה להורדה ולא החליפה את נתוני השרת.');
    }
  };

  // Active signed-in user
  const [activeUser, setActiveUser] = useState<User>(INITIAL_USERS[0]);
  const [accessClock, setAccessClock] = useState(() => new Date());
  useEffect(() => {
    if (!isAuthenticated || activeUser.role !== UserRole.TRAINEE) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') setAccessClock(new Date()); };
    const interval = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh); };
  }, [isAuthenticated, activeUser.role]);

  // State synchronization helper when switching user (so user details like debt, priority score are up to date)
  useEffect(() => {
    const currentDetails = users.find(u => u.id === activeUser.id);
    if (currentDetails) {
      setActiveUser(currentDetails);
    }
  }, [users]);

  const applyServerPayload = (payload: Record<string, unknown>, revision: number) => {
    programSaveBlockedRef.current = false;
    setProgramSaveConflict('');
    programConflictDraftRef.current=null;
    liveProgramsRef.current={workoutPlans:(payload.workoutPlans as WorkoutPlan[]) || [],groupWorkoutPrograms:(payload.groupWorkoutPrograms as GroupWorkoutProgram[]) || []};
    // Server refreshes update many React state slices at once. Do not immediately
    // write the exact same snapshot back, otherwise a device left open can keep
    // creating revisions and race with a new member registration.
    skipNextAutosaveRef.current = true;
    setSettings({ ...INITIAL_SETTINGS, ...((payload.settings as SystemSettings) || {}) });
    setUsers((payload.users as User[]) || []);
    setPendingMandateUsers(unresolvedOrders(payload.users||[],payload.recurringCheckouts||[]));
    setSessions((payload.sessions as TrainingSession[]) || []);
    setOpenGymSessions((payload.openGymSessions as OpenGymSession[]) || []);
    setWorkoutPlans((payload.workoutPlans as WorkoutPlan[]) || []);
    setNutritionPlans((payload.nutritionPlans as NutritionPlan[]) || []);
    setBlackPoints((payload.blackPoints as BlackPoint[]) || []);
    setAnnouncements((payload.announcements as Announcement[]) || []);
    setPayments((payload.payments as Payment[]) || []);
    setMessages((payload.messages as Message[]) || []);
    setAttendanceLogs((payload.attendanceLogs as AttendanceLog[]) || []);
    setDiscountCodes((payload.discountCodes as DiscountCode[]) || []);
    setTraineeProfiles((payload.traineeProfiles as TraineeProfessionalProfile[]) || []);
    setTraineeMemoryEntries((payload.traineeMemoryEntries as TraineeMemoryEntry[]) || []);
    setGymEquipment((payload.gymEquipment as GymEquipment[]) || []);
    setCoachPdfDocuments((payload.coachPdfDocuments as CoachPdfDocument[]) || []);
    setWorkoutAssistantMessages((payload.workoutAssistantMessages as WorkoutAssistantMessage[]) || []);
    setWorkoutAssistantDrafts((payload.workoutAssistantDrafts as WorkoutAssistantDraft[]) || []);
    setGroupWorkoutPrograms((payload.groupWorkoutPrograms as GroupWorkoutProgram[]) || []);
    lastSyncedClubStateRef.current = payload;
    localClubStateRef.current = payload;
    localEditsPendingRef.current = false;
    revisionRef.current = revision;
    lastFullStateRefreshRef.current = Date.now();
    hydratedRef.current = true;
  };

  const loadAuthenticatedState = async (signedInUser: User, initialState?:ClubStateEnvelope) => {
    if (signedInUser.registrationIncomplete) {
      setActiveUser(signedInUser);
      setIsAuthenticated(true);
      return;
    }
    const state = initialState || await getClubState();
    applyServerPayload(state.payload, state.revision);
    setActiveUser(signedInUser);
    setIsAuthenticated(true);
    if(STAGING_CONVERSATION_ENABLED) setShowTraineeAccessAlert(false);
    if (signedInUser.registrationPaymentPending && !STAGING_CONVERSATION_ENABLED) {
      const url = new URL(window.location.href);
      url.searchParams.set('workspace', 'my_membership');
      window.history.replaceState({ balyApp: true, workspace: 'MY_MEMBERSHIP' }, '', url);
      setWorkspaceView('MY_MEMBERSHIP');
    }
  };

  const flushPendingClubState = async () => {
    if (savingClubStateRef.current || calendarBookingBusyRef.current || !hydratedRef.current || programSaveBlockedRef.current) return;
    savingClubStateRef.current = true;
    try {
      while (pendingClubStateRef.current && hydratedRef.current) {
        const payload = pendingClubStateRef.current;
        const editVersion = localEditVersionRef.current;
        pendingClubStateRef.current = null;
        try {
          const result = await saveClubState(payload, revisionRef.current, lastSyncedClubStateRef.current);
          lastSyncedClubStateRef.current = payload;
          revisionRef.current = result.revision;
          if (editVersion === localEditVersionRef.current) localEditsPendingRef.current = false;
          if (result.generatedMessages?.length) {
            setMessages(current => {
              const existingIds = new Set(current.map(message => message.id));
              return [...result.generatedMessages!.filter(message => !existingIds.has(message.id)), ...current];
            });
          }
        } catch (error) {
          const saveError = error as Error & { status?: number };
          if (saveError.status === 409) {
            // Another device updated the club while this payload was being saved.
            // Rebase locally changed fields onto the newest server entities so a
            // stale browser cannot erase a trainee's photo, gender or age.
            const latest = await getClubState();
            // Read AFTER the fetch: include edits still inside the autosave debounce.
            const retryPayload = localClubStateRef.current || pendingClubStateRef.current || payload;
            const basePayload = lastSyncedClubStateRef.current;
            let rebased;
            try {
              rebased = rebaseClubStateAfterConflict(basePayload, retryPayload, latest.payload);
            } catch (mergeError) {
              if ((mergeError as Error).message === 'WORKOUT_PROGRAM_CONFLICT') {
                programSaveBlockedRef.current = true;
                pendingClubStateRef.current = null;
                setProgramSaveConflict('שתי עריכות סותרות או מחיקה ועריכה נעשו לאותה תוכנית. לא בחרנו גרסה אוטומטית ולא דרסנו את התוכנית שבשרת.');
                break;
              }
              if (!['BOOKING_CAPACITY_CONFLICT', 'BOOKING_OCCURRENCE_CONFLICT'].includes((mergeError as Error).message)) throw mergeError;
              // Reject the ENTIRE save, including any coupled punch-card debit.
              // Never overbook, move accepted users, or debit an unaccepted booking.
              pendingClubStateRef.current = null;
              applyServerPayload(latest.payload, latest.revision);
              window.alert('השינויים בשמירה זו לא נשמרו עקב שינוי בתפוסה או במועד האימון ממכשיר אחר. נתוני השרת נשמרו ללא שינוי. יש לבדוק מחדש את המשבצת ולהירשם או להצטרף להמתנה, ולבצע שוב שינויים נוספים שלא נשמרו.');
              break;
            }
            revisionRef.current = latest.revision;
            lastSyncedClubStateRef.current = latest.payload;
            pendingClubStateRef.current = rebased;
            localClubStateRef.current = rebased;
            // Adopt merged bookings too, otherwise a later unrelated local save
            // would mistake the stale UI's missing users for fresh cancellations.
            setSessions(rebased.sessions as TrainingSession[]);
            setOpenGymSessions(rebased.openGymSessions as OpenGymSession[]);
            setUsers(rebased.users as User[]);
            setPayments(rebased.payments as Payment[]);
            setMessages(rebased.messages as Message[]);
            liveProgramsRef.current={workoutPlans:rebased.workoutPlans as WorkoutPlan[],groupWorkoutPrograms:rebased.groupWorkoutPrograms as GroupWorkoutProgram[]};
            // Adopt merged programs in the rendered UI as well as the retry.
            // Otherwise the next autosave could interpret stale UI as deletion.
            setWorkoutPlans(rebased.workoutPlans as WorkoutPlan[]);
            setGroupWorkoutPrograms(rebased.groupWorkoutPrograms as GroupWorkoutProgram[]);
          } else {
            if (saveError.status === 428) {
              programSaveBlockedRef.current = true;
              pendingClubStateRef.current = null;
              setProgramSaveConflict(saveError.message);
              break;
            }
            console.error('Unable to save club state', saveError);
            if (saveError.status === 413) window.alert(saveError.message);
          }
        }
      }
    } finally {
      savingClubStateRef.current = false;
      if (pendingClubStateRef.current && hydratedRef.current && !programSaveBlockedRef.current && !calendarBookingBusyRef.current) void flushPendingClubState();
    }
  };

  const changeBooking = async (input: CalendarBookingInput) => {
    if (calendarBookingBusyRef.current) throw new Error('הרשמה אחרת עדיין נשמרת. יש להמתין לאישור.');
    // Start the DB action immediately, independently of profile/program autosave.
    // Reconcile the receipt after any already in-flight generic save finishes.
    calendarBookingBusyRef.current = true;
    const base = lastSyncedClubStateRef.current;
    const version = localEditVersionRef.current;
    try {
      const [result] = await Promise.all([saveCalendarBooking(input), (async () => {
        while (savingClubStateRef.current) await new Promise(resolve => setTimeout(resolve, 25));
      })()]);
      const edited = version !== localEditVersionRef.current || localEditsPendingRef.current;
      const merged = edited ? preserveCalendarBookings(result.state.payload,
        rebaseClubStateAfterConflict(base, localClubStateRef.current || base, result.state.payload)) : result.state.payload;
      pendingClubStateRef.current = null;
      applyServerPayload(merged, result.state.revision);
      lastSyncedClubStateRef.current = result.state.payload;
      if (edited) {
        localEditsPendingRef.current = true;
        pendingClubStateRef.current = merged;
      }
      return result.receipt;
    } catch (error) {
      const rejected = error as Error & { status?: number; state?: ClubStateEnvelope };
      // Rejections (including a stale device's cancellation) carry the current
      // roster. Refresh it immediately, but never erase unrelated local edits.
      if (rejected.status === 422 && rejected.state && version === localEditVersionRef.current) {
        pendingClubStateRef.current = null;
        applyServerPayload(rejected.state.payload, rejected.state.revision);
      }
      throw error;
    } finally {
      calendarBookingBusyRef.current = false;
      if (pendingClubStateRef.current) void flushPendingClubState();
    }
  };

  useEffect(() => {
    let cancelled = false;
    // Navigate before any authentication or payment request. Preserve existing
    // return parameters; do not replay mutations or touch pending-payment storage.
    const canonical = !isPagesDemoMode() && canonicalAppEntry(window.location.href);
    if (canonical) { window.location.replace(canonical); return; }
    getAppBootstrap()
      .then(async ({config,user,state}) => {
        if (cancelled) return;
        setPublicLandingConfig(config);
        if (config.plans.length) setSettings(current => ({ ...current, membershipPlans: config.plans }));
        if (config.surface === 'landing') return;
        if (!cancelled && user) await loadAuthenticatedState(user,state);
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setIsBootstrapping(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !hydratedRef.current || activeUser.role === UserRole.CALENDAR_VIEWER) return;
    const payload = {
      settings, users, sessions, openGymSessions, workoutPlans, nutritionPlans, blackPoints,
      announcements, payments, messages, attendanceLogs, discountCodes, traineeProfiles,
      traineeMemoryEntries, gymEquipment, coachPdfDocuments, workoutAssistantMessages,
      workoutAssistantDrafts, groupWorkoutPrograms
    };
    localClubStateRef.current = payload;
    if (programSaveBlockedRef.current) return;
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    localEditVersionRef.current += 1;
    localEditsPendingRef.current = true;
    const timer = window.setTimeout(() => {
      if (programSaveBlockedRef.current) return;
      pendingClubStateRef.current = payload;
      void flushPendingClubState();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [settings, users, sessions, openGymSessions, workoutPlans, nutritionPlans, blackPoints, announcements, payments, messages, attendanceLogs, discountCodes, traineeProfiles, traineeMemoryEntries, gymEquipment, coachPdfDocuments, workoutAssistantMessages, workoutAssistantDrafts, groupWorkoutPrograms, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !hydratedRef.current || !isPagesDemoMode()) return;
    const timer = window.setTimeout(() => {
      const personalSchedule = workoutPlans.flatMap(plan => {
        const session = plan.sessionId ? sessions.find(item => item.id === plan.sessionId && item.isPersonalTraining) : undefined;
        if (!session || plan.exercises.length === 0) return [];
        const trainee = users.find(user => user.id === session.targetTraineeId);
        return [personalPlanToDisplayProgram(plan, session.demoTraineeName || trainee?.name || session.title, session)];
      });
      void syncClubDisplaySchedule([...groupWorkoutPrograms, ...personalSchedule]).catch(error => {
        console.warn('Unable to synchronize the demo TV schedule', error);
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [groupWorkoutPrograms, workoutPlans, sessions, users, isAuthenticated]);

  useEffect(() => {
    const handleHashChange = () => {
      setGroupWorkoutDisplayId(getGroupWorkoutDisplayId());
      setClubWorkoutDisplay(isClubWorkoutDisplay());
      setPersonalWorkoutDisplayId(getPersonalWorkoutDisplayId());
      setTraineeSessionWorkoutId(getTraineeSessionWorkoutId());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // Keep this authenticated device registered for production Web Push.
  useEffect(() => {
    if (!isAuthenticated) return;
    let syncing = false;
    const syncPush = async () => {
      if (syncing) return;
      syncing = true;
      try {
        await syncServerPushSubscription(Boolean(activeUser.pushNotificationsEnabled));
      } catch (error) {
        console.warn('Unable to synchronize push subscription', error);
      } finally {
        syncing = false;
      }
    };
    const syncWhenVisible = () => {
      if (document.visibilityState === 'visible') void syncPush();
    };
    void syncPush();
    window.addEventListener('online', syncPush);
    document.addEventListener('visibilitychange', syncWhenVisible);
    const interval = window.setInterval(() => void syncPush(), 6 * 60 * 60 * 1000);
    return () => {
      window.removeEventListener('online', syncPush);
      document.removeEventListener('visibilitychange', syncWhenVisible);
      window.clearInterval(interval);
    };
  }, [activeUser.id, activeUser.pushNotificationsEnabled, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const syncWorkspaceFromHistory = () => setWorkspaceView(workspaceFromLocation());
    const initialWorkspace = workspaceFromLocation();
    if (initialWorkspace && !window.history.state?.balyApp) {
      const workspaceUrl = new URL(window.location.href);
      const homeUrl = new URL(window.location.href);
      homeUrl.searchParams.delete('workspace');
      homeUrl.searchParams.delete('contact');
      window.history.replaceState({ balyApp: true }, '', homeUrl);
      window.history.pushState({ balyApp: true, workspace: initialWorkspace }, '', workspaceUrl);
    } else {
      window.history.replaceState({ ...window.history.state, balyApp: true }, '', window.location.href);
    }
    syncWorkspaceFromHistory();
    window.addEventListener('popstate', syncWorkspaceFromHistory);
    return () => window.removeEventListener('popstate', syncWorkspaceFromHistory);
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || activeUser.registrationIncomplete) return;
    let cancelled = false;
    let refreshing = false;
    let retryAfter = 0, failures = 0;
    const refreshClubState = async (force = false) => {
      if (!force && Date.now() < retryAfter) return;
      if (cancelled || refreshing || document.visibilityState === 'hidden') return;
      // A refresh cannot be applied while local edits are being saved. Avoid
      // competing with that save for bandwidth. Explicit billing events still
      // request the full snapshot, subject to the existing safe-apply guards.
      if (calendarBookingBusyRef.current) return;
      if (!force && (programSaveBlockedRef.current || savingClubStateRef.current
        || pendingClubStateRef.current || localEditsPendingRef.current)) return;
      refreshing = true;
      try {
        // Retain periodic read-time repair (legacy profiles/calendar terms),
        // even if no other device has created a revision in the meantime.
        const requireFullState = force || Date.now() - lastFullStateRefreshRef.current >= 5 * 60 * 1000;
        const latest = requireFullState ? await getClubState(!force) : await getClubStateIfChanged(revisionRef.current);
        retryAfter = failures = 0;
        if (requireFullState) lastFullStateRefreshRef.current = Date.now();
        if (
          latest && !cancelled
          && !programSaveBlockedRef.current
          && !savingClubStateRef.current
          && !calendarBookingBusyRef.current
          && !pendingClubStateRef.current
          && !localEditsPendingRef.current
          && latest.revision > revisionRef.current
        ) applyServerPayload(latest.payload, latest.revision);
      } catch (error) {
        if ((error as Error & { status?: number }).status === 401) {
          hydratedRef.current = false;
          pendingClubStateRef.current = null;
          setIsAuthenticated(false);
          setWorkspaceView(null);
          return;
        }
        retryAfter = Date.now() + Math.min(60000, refreshInterval * 2 ** Math.min(++failures, 4));
        console.warn('Unable to refresh club data', error);
      } finally { refreshing = false; }
    };
    const refreshInterval = workspaceView === 'CHAT' ? 4000 : activeUser.role === UserRole.TRAINEE ? 15000 : 10000;
    const firstRefresh = window.setTimeout(() => void refreshClubState(), 2500);
    const interval = window.setInterval(() => void refreshClubState(), refreshInterval);
    const refreshBilling = () => void refreshClubState(true);
    const refreshWhenVisible = () => { retryAfter = 0; void refreshClubState(); };
    window.addEventListener('online', refreshWhenVisible);
    window.addEventListener('baly:refresh-billing', refreshBilling);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(firstRefresh);
      window.clearInterval(interval);
      window.removeEventListener('baly:refresh-billing', refreshBilling);
      window.removeEventListener('online', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [isAuthenticated, workspaceView, activeUser.id, activeUser.registrationIncomplete, activeUser.role]);

  // In-app notification delivery while the application is open.
  useEffect(() => {
    if (
      !isPagesDemoMode() ||
      !isAuthenticated ||
      !activeUser.pushNotificationsEnabled ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) return;

    const deliverNotifications = async () => {
      if (activeUser.workoutRemindersEnabled) {
        const now = Date.now();
        const nextBooked = sessions
          .filter(session => session.registeredUsers.includes(activeUser.id))
          .map(session => ({
            session,
            startsAt: new Date(`${session.date}T${session.time}:00`).getTime()
          }))
          .filter(item => item.startsAt > now && item.startsAt - now <= 24 * 60 * 60 * 1000)
          .sort((a, b) => a.startsAt - b.startsAt)[0];

        if (nextBooked) {
          const reminderKey = `baly-push-reminder-${activeUser.id}-${nextBooked.session.id}`;
          if (!hasNotificationMarker(reminderKey)) {
            const displayed = await showBrowserNotification(`תזכורת לאימון: ${nextBooked.session.title}`, {
              body: `האימון מחר/היום בשעה ${nextBooked.session.time} עם ${nextBooked.session.coachName}.`
            });
            if (displayed) saveNotificationMarker(reminderKey);
          }
        }
      }

      const unreadMessage = messages.find(message => message.receiverId === activeUser.id && !message.read);
      const staffPushAllowed = activeUser.role !== UserRole.MANAGER || activeUser.managerPushNotificationsEnabled;
      if (unreadMessage && staffPushAllowed) {
        const messagePushKey = `baly-message-push-${unreadMessage.id}`;
        if (!hasNotificationMarker(messagePushKey)) {
          const displayed = await showBrowserNotification(`הודעה חדשה מאת ${unreadMessage.senderName}`, {
            body: unreadMessage.content,
            tag: `message-${unreadMessage.id}`,
            data: { url: `?workspace=chat&contact=${encodeURIComponent(unreadMessage.senderId)}` }
          });
          if (displayed) saveNotificationMarker(messagePushKey);
        }
      }
    };

    void deliverNotifications().catch(error => {
      console.warn('Unable to deliver in-app notifications', error);
    });
  }, [activeUser, isAuthenticated, messages, sessions]);


  // --- AUTOMATED ENGINE: Expire Old Black Points (Section 6) ---
  useEffect(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    let updatedPointsNeeded = false;
    
    const updatedPoints = blackPoints.map(bp => {
      if (bp.status === 'ACTIVE' && bp.expiryDate < todayStr) {
        updatedPointsNeeded = true;
        return { ...bp, status: 'EXPIRED' as const };
      }
      return bp;
    });

    if (updatedPointsNeeded) {
      setBlackPoints(updatedPoints);
      
      // Recalculate priority scores for all users affected
      const updatedUsers = users.map(u => {
        if (u.role === UserRole.TRAINEE) {
          const activeCount = updatedPoints.filter(p => p.traineeId === u.id && p.status === 'ACTIVE').length;
          const score = activeCount >= settings.maxBlackPointsBeforePriorityDrop ? 50 : 100;
          return { ...u, priorityScore: score };
        }
        return u;
      });
      setUsers(updatedUsers);
      console.log('Background Engine: Expired outdated black points and updated trainees priorities.');
    }
  }, []);

  const handleLogout = async () => {
    await syncServerPushSubscription(false).catch(() => undefined);
    await logoutServerSession().catch(() => undefined);
    hydratedRef.current = false;
    pendingClubStateRef.current = null;
    setIsAuthenticated(false);
    setWorkspaceView(null);
    setShowTraineeAccessAlert(true);
    if(STAGING_CONVERSATION_ENABLED){const url=new URL(window.location.href);for(const key of ['screen','plan','workspace','contact'])url.searchParams.delete(key);window.history.replaceState(window.history.state,'',url);}
  };

  const navigateToWorkspace = (view: WorkspaceView, contactId = '') => {
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', view.toLowerCase());
    if (view === 'CHAT' && contactId) url.searchParams.set('contact', contactId);
    else url.searchParams.delete('contact');
    window.history.pushState({ balyApp: true, workspace: view }, '', url);
    setWorkspaceView(view);
  };

  const navigateHome = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('workspace');
    url.searchParams.delete('contact');
    window.history.replaceState({ balyApp: true }, '', url);
    setWorkspaceView(null);
  };

  // Direct send message callback across dashboards
  const handleSendMessage = (content: string, receiverId: string) => {
    const newMessage: Message = {
      id: `msg-${Date.now()}`,
      senderId: activeUser.id,
      senderName: activeUser.name,
      senderRole: activeUser.role,
      receiverId: receiverId,
      content: content,
      timestamp: new Date().toISOString(),
      read: false
    };

    setMessages(prev => [newMessage, ...prev]);
  };

  const handleAcknowledgeStaffAlerts = (alertIds: string[]) => {
    if (!alertIds.length) return;
    const acknowledged = new Set([...(activeUser.staffAlertAcknowledgements || []), ...alertIds]);
    const staffAlertAcknowledgements = [...acknowledged].slice(-500);
    setActiveUser(current => ({ ...current, staffAlertAcknowledgements }));
    setUsers(current => current.map(user => user.id === activeUser.id ? { ...user, staffAlertAcknowledgements } : user));
    const alertIdSet = new Set(alertIds);
    setMessages(current => current.map(message => alertIdSet.has(`chat-${message.id}`) ? { ...message, read: true } : message));
  };

  const handleGatewayRegistration = async (newUser: User, payment: Payment | undefined, familyUsers: User[] = [], phoneVerificationToken = '') => {
    const { user } = await registerServerUser(newUser, payment, familyUsers, phoneVerificationToken);
    await loadAuthenticatedState(user);
    if (newUser.healthDeclarationRequiresMedicalCertificate) {
      const submittedMessage = newUser.healthDeclarationMedicalCertificateFileName
        ? ` והעלה/תה אישור רפואי: ${newUser.healthDeclarationMedicalCertificateFileName}`
        : '. עדיין לא הועלה אישור רפואי';
      const managerMessages: Message[] = users
        .filter(user => user.role === UserRole.MANAGER)
        .map(manager => ({
          id: `msg-health-${newUser.id}-${manager.id}-${Date.now()}`,
          senderId: newUser.id,
          senderName: newUser.name,
          senderRole: UserRole.TRAINEE,
          receiverId: manager.id,
          content: `${newUser.name} נרשם/ה עם תשובה חיובית בהצהרת הבריאות${submittedMessage}. נדרש אישור מנהל בלשונית תיעוד ובקרה.`,
          timestamp: new Date().toISOString(),
          read: false
        }));
      setMessages(previous => [...managerMessages, ...previous]);
    }
  };

  const handleCreateFamilyMember = async (newUser: User) => {
    await registerFamilyMember(newUser);
    const latest = await getClubState();
    applyServerPayload(latest.payload, latest.revision);
    setUserToEdit(current => current ? (latest.payload.users as User[]).find(user => user.id === current.id) || current : current);
  };

  const finishServerLogin = async (user: User) => {
    await loadAuthenticatedState(user);
    setWorkspaceView(null);
    setShowTraineeAccessAlert(!STAGING_CONVERSATION_ENABLED);
    if(STAGING_CONVERSATION_ENABLED){const url=new URL(window.location.href);for(const key of ['screen','plan','workspace','contact'])url.searchParams.delete(key);window.history.replaceState(window.history.state,'',url);}
    return user;
  };

  const handlePasswordLogin = async (login: string, password: string) => {
    const result = await loginWithPassword(login, password);
    return { user: await finishServerLogin(result.user) };
  };

  const handlePhoneLogin = async (phone: string, otp: string) => {
    const { user } = await loginWithPhone(phone, otp);
    return finishServerLogin(user);
  };

  // User details update handler
  const handleUpdateUser = (updatedUser: User) => {
    const { password, ...withoutPassword } = updatedUser;
    const safeUser = withoutPassword as User;
    if (password) updateServerPassword(password).catch(error => console.error('Unable to update password', error));
    setActiveUser(current => current.id === safeUser.id ? safeUser : current);
    setUsers(prev => prev.map(u => u.id === safeUser.id ? safeUser : u));
    setUserToEdit(current => current?.id === safeUser.id ? safeUser : current);
  };

  const handleCloseSettings = () => {
    setIsSettingsOpen(false);
    setUserToEdit(null);
    setSettingsInitialSection('profile');
  };

  if (isBootstrapping) {
    return <div className="min-h-screen grid place-items-center bg-zinc-950 text-amber-400 font-bold" dir="rtl">טוען את נתוני המועדון…</div>;
  }

  if (publicLandingConfig?.surface === 'landing') {
    const plans = publicLandingConfig.plans.length
      ? publicLandingConfig.plans
      : (INITIAL_SETTINGS.membershipPlans || []).filter(plan => plan.active);
    const openAppScreen = (screen: 'login' | 'register', plan?: string) => {
      const appUrl = new URL(publicLandingConfig.appUrl, window.location.href);
      appUrl.searchParams.set('screen', screen);
      appUrl.searchParams.set('surface', 'app');
      if (plan) appUrl.searchParams.set('plan', plan);
      window.location.assign(appUrl.toString());
    };
    return (
      <PublicLandingPage
        plans={plans}
        heroImageUrl={publicLandingConfig.images.hero}
        coachingImageUrl={publicLandingConfig.images.coaching}
        media={publicLandingConfig.images}
        businessDetails={publicLandingConfig.businessDetails}
        onLogin={() => openAppScreen('login')}
        onRegister={plan => openAppScreen('register', plan)}
      />
    );
  }

  if (clubWorkoutDisplay) return <ClubWorkoutDisplay />;

  if (groupWorkoutDisplayId) {
    return <GroupWorkoutDisplay program={groupWorkoutPrograms.find(program => program.id === groupWorkoutDisplayId)} />;
  }

  if (personalWorkoutDisplayId) {
    if (activeUser.role === UserRole.TRAINEE && !hasActiveWorkoutGymMembership(activeUser, accessClock)) {
      return <main className="min-h-screen bg-slate-950 p-6"><WorkoutMembershipRequired onCheckout={() => {
        window.location.href = `${window.location.origin}${window.location.pathname}?workspace=my_membership`;
      }} /></main>;
    }
    const workoutPlan = workoutPlans.find(plan => plan.id === personalWorkoutDisplayId)
      || workoutPlans.find(plan => plan.traineeId === personalWorkoutDisplayId && !plan.sessionId)
      || workoutPlans.find(plan => plan.traineeId === personalWorkoutDisplayId);
    const trainee = users.find(user => user.id === workoutPlan?.traineeId || user.id === personalWorkoutDisplayId);
    const displayProgram = workoutPlan ? personalPlanToDisplayProgram(workoutPlan, trainee?.name || 'אימון אישי') : undefined;
    return <GroupWorkoutDisplay program={displayProgram} />;
  }

  if (!isAuthenticated || activeUser.registrationIncomplete) {
    const authParams = new URLSearchParams(window.location.search);
    const requestedPlan = authParams.get('plan');
    const initialPlan = requestedPlan && Object.values(MembershipType).includes(requestedPlan as MembershipType)
      ? requestedPlan as MembershipType
      : undefined;
    return (
      <AuthGateway
        key={isAuthenticated && activeUser.registrationIncomplete ? `resume-${activeUser.id}` : 'guest'}
        users={users}
        discountCodes={discountCodes}
        settings={settings}
        onPasswordLogin={handlePasswordLogin}
        onPhoneLogin={handlePhoneLogin}
        onRequestPhoneCode={requestPhoneCode}
        onVerifyRegistrationPhone={verifyRegistrationPhone}
        onRegister={handleGatewayRegistration}
        onDemoRegistered={STAGING_CONVERSATION_ENABLED ? async user=>{const url=new URL(window.location.href);for(const key of ['screen','plan','workspace','contact'])url.searchParams.delete(key);window.history.replaceState(window.history.state,'',url);setWorkspaceView(null);await loadAuthenticatedState(user);}:undefined}
        initialScreen={authParams.get('screen') === 'register' ? 'register' : 'login'}
        initialPlan={initialPlan}
        landingUrl={publicLandingConfig?.landingUrl || undefined}
        resumeUser={isAuthenticated && activeUser.registrationIncomplete ? activeUser : undefined}
      />
    );
  }

  const teamConsent=new URLSearchParams(window.location.search).get('remote')?.split('-').slice(0,2).join('-')==='preview-'+activeUser.role.toLowerCase();
  if (activeUser.role === UserRole.CALENDAR_VIEWER && teamConsent)
    return <AgentConsent key={activeUser.id} userId={activeUser.id} name={activeUser.name}/>;
  if (activeUser.role === UserRole.CALENDAR_VIEWER) return <><AgentHub staff="calendar_viewer"/><CalendarViewer user={activeUser} users={users}
    sessions={sessions} openGymSessions={openGymSessions} onLogout={handleLogout} /></>;

  if (traineeSessionWorkoutId && activeUser.role === UserRole.TRAINEE) {
    const session = sessions.find(item => item.id === traineeSessionWorkoutId);
    const isRegistered = Boolean(session?.registeredUsers.includes(activeUser.id));
    const { group: groupProgram, personal: personalPlan } = session
      ? resolveSessionProgram(session, workoutPlans, groupWorkoutPrograms)
      : { group: undefined, personal: undefined };
    const displayProgram = session?.isPersonalTraining
      ? (session && personalPlan ? personalPlanToDisplayProgram(personalPlan, activeUser.name, session) : undefined)
      : groupProgram;
    const homeGroups = homeGroupSessions(activeUser, sessions);
    const hasHomeGroupAccess = !session?.isPersonalTraining && [homeGroups.next?.id, homeGroups.previous?.id].includes(session?.id);
    if (session && !isCancelledOccurrence(session) && (isRegistered || hasHomeGroupAccess) && displayProgram) {
      return <TraineeSessionWorkoutView session={session} program={displayProgram} />;
    }
    return (
      <main className="grid min-h-dvh place-items-center bg-zinc-950 p-5 text-center text-zinc-100" dir="rtl">
        <div className="max-w-sm rounded-2xl border border-zinc-700 bg-zinc-900 p-6 shadow-xl">
          <Dumbbell className="mx-auto text-amber-400" size={34} />
          <h1 className="mt-3 text-lg font-black">תוכנית האימון אינה זמינה</h1>
          <p className="mt-2 text-sm leading-6 text-zinc-400">ניתן לצפות בתוכנית שפורסמה לאימון שנרשמת אליו, וגם בתוכנית הקבוצה הקרובה והקודמת המתאימות למנוי שלך, לגיל ולמין שלך — ללא הרשמה.</p>
          <button type="button" onClick={() => { window.location.hash = ''; }} className="mt-5 min-h-11 w-full rounded-xl bg-amber-400 font-black text-zinc-950">חזרה לאפליקציה</button>
        </div>
      </main>
    );
  }

  const renderCoachWorkspace = (
    mode: 'TRAINING' | 'PLANNING',
    initialPlanningTab: 'programs' | 'nutrition' = 'programs'
  ) => (
    <CoachDashboard
      key={`${activeUser.id}-${mode}-${initialPlanningTab}`}
      reportPayments={payments}
      pendingMandateUsers={pendingMandateUsers}
      users={users}
      sessions={sessions}
      openGymSessions={openGymSessions}
      blackPoints={blackPoints}
      announcements={announcements}
      workoutPlans={workoutPlans}
      nutritionPlans={nutritionPlans}
      messages={messages}
      settings={settings}
      onUpdateWorkoutPlans={plans=>updateProgramSelection('workoutPlans',workoutPlans,plans)}
      onUpdateNutritionPlans={setNutritionPlans}
      onUpdateBlackPoints={setBlackPoints}
      onUpdateSessions={setSessions}
      onUpdateOpenGym={setOpenGymSessions}
      onUpdateAnnouncements={setAnnouncements}
      onUpdateUsers={setUsers}
      onSendMessage={handleSendMessage}
      traineeProfiles={traineeProfiles}
      traineeMemoryEntries={traineeMemoryEntries}
      onUpdateTraineeProfiles={setTraineeProfiles}
      onUpdateTraineeMemoryEntries={setTraineeMemoryEntries}
      gymEquipment={gymEquipment}
      onUpdateGymEquipment={setGymEquipment}
      coachPdfDocuments={coachPdfDocuments}
      onUpdateCoachPdfDocuments={setCoachPdfDocuments}
      workoutAssistantMessages={workoutAssistantMessages}
      workoutAssistantDrafts={workoutAssistantDrafts}
      onUpdateWorkoutAssistantMessages={setWorkoutAssistantMessages}
      onUpdateWorkoutAssistantDrafts={setWorkoutAssistantDrafts}
      groupWorkoutPrograms={groupWorkoutPrograms}
      onUpdateGroupWorkoutPrograms={programs=>updateProgramSelection('groupWorkoutPrograms',groupWorkoutPrograms,programs)}
      activeUser={activeUser}
      initialMode={mode}
      initialPlanningTab={initialPlanningTab}
      hideModeSwitcher
    />
  );

  const traineeInitialTab = workspaceView === 'BOOKING'
    ? 'classes'
    : workspaceView === 'MY_PROGRAM'
      ? 'workout'
      : workspaceView === 'MY_NUTRITION'
        ? 'nutrition'
        : workspaceView === 'MY_MEMBERSHIP'
          ? 'membership'
          : workspaceView === 'CHECK_IN'
            ? 'card'
            : 'profile';

  const familyPayer = activeUser.familyPayerId
    ? users.find(user => user.id === activeUser.familyPayerId)
    : undefined;
  const hasValidPayment = (activeUser.membershipStatus === MembershipStatus.ACTIVE && !isMembershipCancellationEffective(activeUser))
    || Boolean(activeUser.offlinePaymentApproved)
    || (familyPayer?.membershipStatus === MembershipStatus.ACTIVE && !isMembershipCancellationEffective(familyPayer))
    || Boolean(familyPayer?.offlinePaymentApproved);
  const healthSignedAt = activeUser.healthDeclarationDate
    ? new Date(`${activeUser.healthDeclarationDate}T00:00:00`)
    : null;
  const healthExpiresAt = healthSignedAt ? new Date(healthSignedAt) : null;
  if (healthExpiresAt) healthExpiresAt.setFullYear(healthExpiresAt.getFullYear() + 1);
  const hasValidHealthDeclaration = Boolean(
    activeUser.healthDeclarationSigned
    && (!activeUser.healthDeclarationRequiresMedicalCertificate || activeUser.healthDeclarationMedicalCertificateApproved)
    && healthExpiresAt
    && Number.isFinite(healthExpiresAt.getTime())
    && Date.now() <= healthExpiresAt.getTime()
  );
  const showBlockingAlert = activeUser.role === UserRole.TRAINEE
    && showTraineeAccessAlert
    && (!hasValidPayment || !hasValidHealthDeclaration);

  return (
    <div className={`app-shell role-${activeUser.role.toLowerCase()} min-h-screen flex flex-col font-sans antialiased`} dir="rtl">
      {programSaveConflict && <ProgramSaveConflict message={programSaveConflict} getDraft={()=>programConflictDraftRef.current || localClubStateRef.current} onReload={async()=>{
        const latest=await getClubState();pendingClubStateRef.current=null;applyServerPayload(latest.payload,latest.revision);
      }}/>}
      {/* Visual Header */}
      <header className="app-header bg-gradient-to-r from-zinc-950 via-zinc-900 to-amber-950 text-white shadow-md border-b border-amber-500/20">
        <div className="app-header-inner max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row justify-between items-center gap-3">
          <button type="button" onClick={navigateHome} className="app-brand flex items-center gap-3 text-right" aria-label="חזרה לדף הבית">
            <RubisLogo size={192} />
            <div className="app-brand-copy">
              <p>אימונים, בריאות וליווי אישי במקום אחד</p>
            </div>
          </button>

          {/* User Auth & Profile Header Action Bar */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Active user badge */}
            <div className="flex items-center gap-2 bg-zinc-900/90 border border-zinc-800 p-1.5 pr-3 rounded-xl">
              <button type="button" aria-label="עריכת הפרופיל ושינוי תמונת הפרופיל" onClick={() => {
                setUserToEdit(activeUser);
                setSettingsInitialSection('profile');
                setIsSettingsOpen(true);
              }} className="flex min-h-11 min-w-11 items-center justify-center rounded-full hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-amber-400">
              <img
                src={activeUser.imageUrl}
                alt={activeUser.name}
                className="w-7 h-7 rounded-full object-cover border border-amber-500/40"
              />
              </button>
              <div className="text-right">
                <div className="text-xs font-bold text-amber-400 flex items-center gap-1">
                  {activeUser.name}
                  {activeUser.username && (
                    <span className="text-[10px] text-zinc-400 font-mono font-normal">(@{activeUser.username})</span>
                  )}
                </div>
                <div className="text-[9px] text-zinc-400">
                  {activeUser.role === UserRole.MANAGER ? 'מנהל / מאמן ראשי' : activeUser.role === UserRole.COACH ? 'מאמן צוות' : 'מתאמן רשום'}
                </div>
              </div>

              <button
                onClick={() => {
                  setUserToEdit(activeUser);
                  setSettingsInitialSection('profile');
                  setIsSettingsOpen(true);
                }}
                className="mr-2 p-1.5 bg-zinc-800 hover:bg-zinc-700 text-amber-400 rounded-lg transition border border-zinc-700 cursor-pointer"
                title="הגדרות חשבון ועדכון סיסמה / משפחה"
              >
                <Settings size={14} />
              </button>
            </div>

            <button
              onClick={handleLogout}
              className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 text-xs font-bold py-2 px-3 rounded-xl transition flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn size={14} className="text-amber-400" />
              יציאה
            </button>

          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="app-main flex-grow max-w-7xl w-full mx-auto px-4 py-6 sm:px-6 lg:px-8">
        {/* Dynamic Dashboards */}
        <div className="dashboard-stage transition-all duration-300">
          {activeUser.role===UserRole.TRAINEE && !workspaceView && !new URLSearchParams(window.location.search).has('connect') &&
            <AgentHub key={activeUser.id} />}
          {(activeUser.role===UserRole.MANAGER||activeUser.role===UserRole.COACH)&&!teamConsent&&
            <AgentHub staff={activeUser.role===UserRole.MANAGER?'manager':'coach'}/>}
          {(activeUser.role===UserRole.TRAINEE || teamConsent) && new URLSearchParams(window.location.search).get('connect')==='agent' &&
            <AgentConsent key={activeUser.id} userId={activeUser.id} name={activeUser.name} />}
          {activeUser.role===UserRole.TRAINEE && window.location?.origin==='https://balywellness.com' &&
            new URLSearchParams(window.location.search).get('connect')==='pilot' &&
            <ConnectPilot key={activeUser.id} userId={activeUser.id} />}
          {!workspaceView && (
            <RoleWorkspaceLanding
              activeUser={activeUser}
              onSelect={navigateToWorkspace}
              openGymSessions={openGymSessions}
              onOpenProfile={() => {
                setUserToEdit(activeUser);
                setSettingsInitialSection('profile');
                setIsSettingsOpen(true);
              }}
              users={users}
              sessions={sessions}
              announcements={announcements}
              availableGroupSessionIds={sessions.filter(session => !session.isPersonalTraining && resolveSessionProgram(session, workoutPlans, groupWorkoutPrograms).group).map(session => session.id)}
              onOpenSessionProgram={session => window.open(`${window.location.origin}${window.location.pathname}#trainee-session-workout=${encodeURIComponent(session.id)}`, '_blank', 'noopener,noreferrer')}
              messages={messages}
              payments={payments}
              membershipPlans={settings.membershipPlans}
              onUpdateAnnouncements={setAnnouncements}
              onAcknowledgeStaffAlerts={handleAcknowledgeStaffAlerts}
            />
          )}

          {workspaceView && (
            <button
              type="button"
              onClick={navigateHome}
              className="mb-4 flex min-h-11 items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-black text-white transition hover:border-amber-400 hover:text-amber-400"
            >
              <ArrowRight size={17} /> חזרה לבחירת אזור
            </button>
          )}

          {workspaceView === 'CHAT' && (
            <ClubChatCenter
              activeUser={activeUser}
              users={users}
              messages={messages}
              initialContactId={new URLSearchParams(window.location.search).get('contact') || ''}
              onSendMessage={handleSendMessage}
              onUpdateMessages={setMessages}
              onBack={navigateHome}
            />
          )}

          {activeUser.role === UserRole.MANAGER && workspaceView === 'CLUB_MANAGEMENT' && (
            <AdminDashboard
              pendingMandateUsers={pendingMandateUsers}
              users={users}
              sessions={sessions}
              openGymSessions={openGymSessions}
              blackPoints={blackPoints}
              announcements={announcements}
              payments={payments}
              attendanceLogs={attendanceLogs}
              discountCodes={discountCodes}
              settings={settings}
              workoutPlans={workoutPlans}
              nutritionPlans={nutritionPlans}
              messages={messages}
              onUpdateSessions={setSessions}
              onUpdateOpenGym={setOpenGymSessions}
              onUpdateBlackPoints={setBlackPoints}
              onUpdateUsers={setUsers}
              onUpdateAnnouncements={setAnnouncements}
              onUpdatePayments={setPayments}
              onUpdateSettings={setSettings}
              onUpdateDiscountCodes={setDiscountCodes}
              onUpdateWorkoutPlans={plans=>updateProgramSelection('workoutPlans',workoutPlans,plans)}
              onUpdateNutritionPlans={setNutritionPlans}
              onSendMessage={handleSendMessage}
              traineeProfiles={traineeProfiles}
              traineeMemoryEntries={traineeMemoryEntries}
              onUpdateTraineeProfiles={setTraineeProfiles}
              onUpdateTraineeMemoryEntries={setTraineeMemoryEntries}
              gymEquipment={gymEquipment}
              onUpdateGymEquipment={setGymEquipment}
              coachPdfDocuments={coachPdfDocuments}
              onUpdateCoachPdfDocuments={setCoachPdfDocuments}
              workoutAssistantMessages={workoutAssistantMessages}
              workoutAssistantDrafts={workoutAssistantDrafts}
              onUpdateWorkoutAssistantMessages={setWorkoutAssistantMessages}
              onUpdateWorkoutAssistantDrafts={setWorkoutAssistantDrafts}
              groupWorkoutPrograms={groupWorkoutPrograms}
              onUpdateGroupWorkoutPrograms={programs=>updateProgramSelection('groupWorkoutPrograms',groupWorkoutPrograms,programs)}
              activeUser={activeUser}
            />
          )}

          {activeUser.role === UserRole.MANAGER && workspaceView === 'TRAINING' && renderCoachWorkspace('TRAINING')}
          {activeUser.role === UserRole.MANAGER && workspaceView === 'WORKOUT_PLANNING' && renderCoachWorkspace('PLANNING')}
          {activeUser.role === UserRole.MANAGER && workspaceView === 'NUTRITION_PLANNING' && renderCoachWorkspace('PLANNING', 'nutrition')}

          {activeUser.role === UserRole.COACH && workspaceView === 'TRAINING' && renderCoachWorkspace('TRAINING')}
          {activeUser.role === UserRole.COACH && workspaceView === 'WORKOUT_PLANNING' && renderCoachWorkspace('PLANNING')}
          {activeUser.role === UserRole.COACH && workspaceView === 'NUTRITION_PLANNING' && renderCoachWorkspace('PLANNING', 'nutrition')}

          {activeUser.role === UserRole.TRAINEE && workspaceView && workspaceView !== 'CHAT' && (
            <TraineeDashboard
              key={`${activeUser.id}-${workspaceView}`}
              activeUser={activeUser}
              onChangeBooking={changeBooking}
              users={users}
              sessions={sessions}
              openGymSessions={openGymSessions}
              workoutPlans={workoutPlans}
              groupWorkoutPrograms={groupWorkoutPrograms}
              nutritionPlans={nutritionPlans}
              blackPoints={blackPoints}
              messages={messages}
              announcements={announcements}
              payments={payments}
              attendanceLogs={attendanceLogs}
              discountCodes={discountCodes}
              settings={settings}
              onUpdateSessions={setSessions}
              onUpdateOpenGym={setOpenGymSessions}
              onUpdateAttendance={setAttendanceLogs}
              onUpdateUsers={setUsers}
              onUpdateBlackPoints={setBlackPoints}
              onUpdatePayments={setPayments}
              onSendMessage={handleSendMessage}
              onOpenSettings={(section = 'profile') => {
                setUserToEdit(activeUser);
                setSettingsInitialSection(section);
                setIsSettingsOpen(true);
              }}
              onHome={navigateHome}
              onLogout={handleLogout}
              initialTab={traineeInitialTab}
              familyCheckoutRequest={workspaceView === 'MY_MEMBERSHIP' ? familyCheckoutRequest : 0}
            />
          )}
        </div>
      </main>

      {/* Aesthetic Footer */}
      <footer className="app-footer bg-zinc-950 text-zinc-300 text-sm py-6 mt-8 border-t border-zinc-700" aria-label="תנאי האפליקציה ומדיניות המועדון">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row justify-between items-center gap-4 text-center md:text-right">
          <div>
            <span className="font-bold text-white font-sans text-xs text-amber-500">BALY wellness</span> — מערכת חכמה לניהול חוויית האימון והמנוי.
          </div>
          <div><p className="mb-2 font-bold text-zinc-100">תנאי האפליקציה ומדיניות המועדון</p><LegalLinks businessDetails={settings.businessDetails} className="flex flex-wrap justify-center gap-2" /></div>
        </div>
      </footer>
      <UserSettingsModal
        isOpen={isSettingsOpen}
        onClose={handleCloseSettings}
        currentUser={userToEdit || activeUser}
        onUpdateUser={handleUpdateUser}
        allUsers={users}
        onUpdateAllUsers={setUsers}
        onCreateFamilyMember={handleCreateFamilyMember}
        discountCodes={discountCodes}
        onUpdateDiscountCodes={setDiscountCodes}
        isAdminMode={activeUser.role === UserRole.MANAGER && userToEdit?.id !== activeUser.id}
        initialSection={settingsInitialSection}
        onOpenFamilyPurchase={activeUser.role === UserRole.TRAINEE ? () => {
          setFamilyCheckoutRequest(request => request + 1);
          navigateToWorkspace('MY_MEMBERSHIP');
        } : undefined}
        onMedicalCertificateSubmitted={(fileName) => {
          users.filter(user => user.role === UserRole.MANAGER).forEach(manager => {
            handleSendMessage(
              `${userToEdit?.name || activeUser.name} מילא/ה הצהרת בריאות עם תשובה חיובית${fileName ? ` והעלה/תה אישור רפואי: ${fileName}` : '. עדיין לא הועלה אישור רפואי'}. נדרש אישור מנהל בלשונית תיעוד ובקרה.`,
              manager.id
            );
          });
        }}
      />

      {showBlockingAlert && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="access-alert-title">
          <div className="w-full max-w-lg rounded-3xl border border-zinc-700 bg-zinc-950 p-5 text-white shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-black text-amber-400">נדרשת פעולה בחשבון</p>
                <h2 id="access-alert-title" className="mt-1 text-2xl font-black">לפני שנרשמים לאימון</h2>
                <p className="mt-2 text-sm leading-6 text-zinc-400">יש להסדיר את הנושאים הבאים. עד להסדרם ההרשמה לאימונים חסומה.</p>
              </div>
              <button type="button" onClick={() => setShowTraineeAccessAlert(false)} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-zinc-900 text-zinc-400 hover:text-white" aria-label="סגירה"><X size={18} /></button>
            </div>

            <div className="mt-5 space-y-3">
              {!hasValidPayment && (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                  <div className="flex gap-3"><CreditCard className="shrink-0 text-amber-400" size={22} /><div><h3 className="font-black">המנוי אינו משולם או אינו פעיל</h3><p className="mt-1 text-xs leading-5 text-zinc-400">יש לבחור מסלול או להסדיר את התשלום לפני הרשמה לאימון.</p></div></div>
                  <button type="button" onClick={() => { navigateToWorkspace('MY_MEMBERSHIP'); setShowTraineeAccessAlert(false); }} className="mt-3 w-full rounded-xl bg-amber-500 px-4 py-3 text-sm font-black text-zinc-950">להסדרת מנוי ותשלום</button>
                </div>
              )}

              {!hasValidHealthDeclaration && (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
                  <div className="flex gap-3"><HeartPulse className="shrink-0 text-rose-400" size={22} /><div><h3 className="font-black">הצהרת הבריאות חסרה או פגה</h3><p className="mt-1 text-xs leading-5 text-zinc-400">תוקף ההצהרה הוא שנה. לאחר מכן נדרשת חתימה מחדש.</p></div></div>
                  <button type="button" onClick={() => { setUserToEdit(activeUser); setSettingsInitialSection('health'); setIsSettingsOpen(true); setShowTraineeAccessAlert(false); }} className="mt-3 w-full rounded-xl bg-rose-500 px-4 py-3 text-sm font-black text-white">לחתימה על הצהרת בריאות</button>
                </div>
              )}
            </div>

            <button type="button" onClick={() => setShowTraineeAccessAlert(false)} className="mt-5 w-full rounded-xl border border-zinc-700 px-4 py-3 text-sm font-bold text-zinc-300 hover:bg-zinc-900">הבנתי, אטפל מאוחר יותר</button>
          </div>
        </div>
      )}
    </div>
  );
}
