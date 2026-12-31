import { Gender, MembershipStatus, Payment, User, UserRole } from '../types';
import {recoveryFetch as fetch} from './connectionRecovery';
import { isPagesDemoMode } from './appMode';
import {getPublicLandingConfig,type PublicLandingConfig} from './publicLanding';
import {freezeMember,requestMembershipCancellation,cancelMemberFreeze} from '../../shared/membership-freeze.js';
import { createDemoPayload } from './demoData';
import { deleteClubUser, removeDeletedUserData } from '../../shared/user-deletion.js';
import { changePersonalBooking } from '../../shared/personal-booking.js';
import { changeCalendarBooking, preserveCalendarBookings, calendarBookingBaseline } from '../../shared/calendar-booking.js';
import { preserveExerciseWorkingValues, updateExerciseWorkingValues } from '../../shared/exercise-working-values.js';
import { workoutProgramBaseline, assertWorkoutProgramWrite } from '../../shared/workout-program-sync.js';
import { clubArrivalChoices, recordClubArrival, clubArrivalResult, recordClubScan } from '../../shared/club-check-in.js';
import { COACH_EXCEPTION_PREFIX, createCoachArrivalApproval, recordHistoricalCoachArrival, recordCoachExceptionScan, redeemCoachArrivalApproval, coachArrivalResult, preserveCoachArrivalAudit } from '../../shared/coach-exception-arrival.js';
import { validateUsernameChange } from '../../shared/username-change.js';
import {buildDemoChatAccounts,createDemoVerifier,checkDemoVerifier,validDemoVerifier} from '../prototype/demoAccount';
import {STAGING_CONVERSATION_ENABLED,assertOriginalTestUrl} from '../prototype/integration';
import {assertDemoStaffReset, commitDemoStaffSave, findDemoLoginUser, prepareDemoStaffSave, withoutDemoCredentials} from './demoStaffAuth';
import {calendarViewerPayload} from '../../server/calendar-viewer.js';
import { bookingHistoryFromPayload } from '../../shared/booking-ledger.js';
import { bootstrapApiBase, isBalyLandingLocation } from './publicSiteRouting';

const DEMO_STATE_KEY = 'baly_pages_demo_state_v1';
const DEMO_SESSION_KEY = 'baly_pages_demo_session_v1';
const DEMO_PASSWORDS_KEY = 'baly_pages_demo_passwords_v1';

type DemoState = ClubStateEnvelope;

const normalizeLogin = (value: string) => value.trim().toLowerCase().replace(/[^\p{L}\p{N}@.+]/gu, '');

const readDemoState = (): DemoState => {
  try {
    const stored = localStorage.getItem(DEMO_STATE_KEY);
    if (stored) {
      const state = JSON.parse(stored) as DemoState;
      state.payload.users = ((state.payload.users as User[]) || []).map(withoutDemoCredentials);
      return state;
    }
  } catch { /* start again from the public demo seed */ }
  const state = { payload: createDemoPayload(), revision: 1 };
  localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
  return state;
};

const writeDemoState = (state: DemoState) => {
  localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
  return state;
};

const demoPasswords = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(DEMO_PASSWORDS_KEY) || '{}'); }
  catch { return {}; }
};

const findDemoUser = (login: string) => {
  return findDemoLoginUser((readDemoState().payload.users as User[]) || [], login);
};

const currentDemoUser = () => {
  const id = localStorage.getItem(DEMO_SESSION_KEY);
  return id ? ((readDemoState().payload.users as User[]) || []).find(user => user.id === id) : undefined;
};

const apiBase = () => (import.meta.env.VITE_API_URL || import.meta.env.VITE_AI_API_URL || import.meta.env.VITE_PAYMENT_API_URL || '').replace(/\/$/, '');

const request = async <T>(path: string, init: RequestInit = {}, base = apiBase(), poll?:'state'|'calendar'): Promise<T> => {
  if(STAGING_CONVERSATION_ENABLED) throw new Error('קריאות שרת אמיתיות חסומות בגרסת הצ׳אט הנבדקת.');
  assertOriginalTestUrl(base+path);
  const installed = path.startsWith('/api/auth/') && typeof window !== 'undefined'
    && (window.matchMedia?.('(display-mode: standalone)')?.matches || (window.navigator as Navigator & {standalone?: boolean} | undefined)?.standalone);
  const response = await fetch(`${base}${path}${installed && !base && !path.includes('?') ? '?display=installed' : ''}`, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) }
  },poll);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status === 409
      ? 'STATE_CONFLICT'
      : response.status === 413
        ? 'השינוי גדול ממגבלת השמירה של השרת. יש לפנות למנהל המערכת.'
        : 'שירות המועדון אינו זמין כרגע.';
    const serverMessage = result.message === 'Request too large' ? fallback : result.message;
    const error = new Error(serverMessage || fallback) as Error & { status?: number; state?: ClubStateEnvelope };
    error.status = response.status;
    if (path === '/api/bookings/calendar' && response.status === 422 && result.state) error.state = result.state;
    throw error;
  }
  return result as T;
};

export async function manageMedicalCertificate(body: { userId: string; recordId: string; action: 'upload' | 'approve';
  expectedDocumentId?: string; document?: { fileName: string; dataUrl: string } }) {
  if (isPagesDemoMode()) throw new Error('ניהול אישורים רפואיים זמין באתר המועדון המחובר לשרת, לא בסביבת ההדגמה.');
  const result = await request<{ user: User; revision: number }>('/api/admin/medical-certificate', { method: 'POST', body: JSON.stringify(body) });
  window.dispatchEvent(new Event('baly:refresh-billing'));
  return result.user;
}

export type FamilyPayerTransferResult = {
  preview?: { fromName: string; toName: string; members: { id: string; name: string }[];
    instructions: { seriesId: string; amount: number; currentInvoiceName: string }[] };
  token?: string;
  transfer?: { id: string; fromName: string; toName: string; approvedAt: string; status: 'COMPLETE' | 'PENDING' | 'REVIEW_REQUIRED';
    managementStatus: 'APPLIED' | 'REVIEW_REQUIRED';
    series: { seriesId: string; status: string; code?: string; name?: string }[] } | null;
};

export async function manageFamilyPayerTransfer(body: { action: 'preview' | 'confirm' | 'status'; fromId?: string; toId?: string;
  token?: string; confirmed?: boolean; userId?: string }) {
  if (isPagesDemoMode()) throw new Error('העברת משלם ואימות הוראה קיימת זמינים באתר המחובר לשרת בלבד. לא בוצע שינוי.');
  const result = await request<FamilyPayerTransferResult>('/api/admin/family-payer-transfer', { method: 'POST', body: JSON.stringify(body) });
  if (body.action === 'confirm') window.dispatchEvent(new Event('baly:refresh-billing'));
  return result;
}

export async function publishClubAnnouncement(announcement: import('../types').Announcement, sendSms: boolean) {
  if (isPagesDemoMode()) throw new Error('שליחת SMS זמינה באתר המועדון המחובר לשרת בלבד. לא נשלחה הודעה.');
  const result = await request<{ announcement: import('../types').Announcement }>('/api/admin/announcements', {
    method: 'POST', body: JSON.stringify({ announcement, sendSms })
  });
  window.dispatchEvent(new Event('baly:refresh-billing'));
  return result.announcement;
}

export type AnnouncementSmsTestResult = { title: string; text: string; phoneSuffix: string; fingerprint: string;
  delivery: null | { status: string; providerReference: string | null; diagnostic?: { reason: string; httpStatus?: number;
    code?: string; status?: string; message?: string; details?: { path?: string; code?: string; status?: string; message?: string }[]; truncated?: boolean } } };

export async function announcementSmsTest(body: { announcementId: string; phone: string; action: 'preview' | 'send'; confirmed?: boolean; fingerprint?: string }) {
  if (isPagesDemoMode()) throw new Error('בדיקת SMS זמינה באתר המועדון המחובר לשרת בלבד. לא נשלחה הודעה.');
  return request<AnnouncementSmsTestResult>('/api/admin/announcements/sms-test', { method: 'POST', body: JSON.stringify(body) });
}

export type ClubStateEnvelope = { payload: Record<string, unknown>; revision: number; updated_at?: string };

export type CalendarBookingInput = { action: 'BOOK' | 'CANCEL'; kind: 'SESSION' | 'OPEN_GYM'; sessionId: string; date: string; operationId: string; expectedOperationId?: string; confirmCancellation?: boolean };
export type CalendarBookingResult = { receipt: { id: string; status: string }; state: ClubStateEnvelope };
export type CalendarFeed = { revision: number; serverTime: string; unchanged?: boolean; sessions?: import('../types').TrainingSession[];
  openGymSessions?: import('../types').OpenGymSession[]; users?: User[] };
export type BookingHistoryEvent = { id: string; requestId?: string; actorId: string; kind: string; sessionId: string; title: string; date: string; time: string;
  action: string; status: string; at?: string; recordedAt?: string; reason?: string; source?: string };
export async function getCalendarFeed(sinceRevision?: number, signal?: AbortSignal): Promise<CalendarFeed> {
  if (isPagesDemoMode()) {
    const actor = currentDemoUser();
    if (!actor || ![UserRole.MANAGER,UserRole.COACH,UserRole.CALENDAR_VIEWER].includes(actor.role)) throw new Error('היומן זמין לצוות בלבד.');
    const state = readDemoState(), view = calendarViewerPayload(state.payload, actor.id);
    return { revision: state.revision, serverTime: new Date().toISOString(), ...(sinceRevision === state.revision ? { unchanged: true } : {
      sessions: view.sessions, openGymSessions: view.openGymSessions, users: view.users as User[] }) };
  }
  return request(`/api/bookings/calendar-view${sinceRevision === undefined ? '' : `?sinceRevision=${sinceRevision}`}`, { signal },apiBase(),'calendar');
}
export async function getBookingHistory(input: { userId?: string; date?: string; before?: { at: string; id: string } } = {}) {
  if (isPagesDemoMode()) {
    const actor = currentDemoUser(), userId = input.userId || actor?.id;
    if (!actor || (userId !== actor.id && ![UserRole.MANAGER,UserRole.COACH].includes(actor.role))) throw new Error('אין הרשאה להיסטוריה זו.');
    let audit: BookingHistoryEvent[] = [];
    try { audit = JSON.parse(localStorage.getItem('baly_demo_booking_audit_v1') || '[]'); } catch { /* no audit yet */ }
    const events = [...audit.filter(event => event.actorId === userId), ...bookingHistoryFromPayload(readDemoState().payload, userId)];
    return { events: [...new Map(events.map(event => [event.id, event])).values()].filter(event => !input.date || event.date === input.date), next: null };
  }
  const query = new URLSearchParams();
  if (input.userId) query.set('userId', input.userId);
  if (input.date) query.set('date', input.date);
  if (input.before) { query.set('beforeAt', input.before.at); query.set('beforeId', input.before.id); }
  return request<{ events: BookingHistoryEvent[]; next: { at: string; id: string } | null }>(`/api/bookings/history?${query}`);
}
export async function saveCalendarBooking(input: CalendarBookingInput): Promise<CalendarBookingResult> {
  try {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const changed = changeCalendarBooking(state.payload, currentDemoUser()?.id, input);
    const saved = changed.payload === state.payload ? state : writeDemoState({ payload: changed.payload, revision: state.revision + 1 });
    const existing: BookingHistoryEvent[] = JSON.parse(localStorage.getItem('baly_demo_booking_audit_v1') || '[]');
    const events = bookingHistoryFromPayload(saved.payload, currentDemoUser()?.id);
    localStorage.setItem('baly_demo_booking_audit_v1', JSON.stringify([...new Map([...existing, ...events].map(event => [event.id, event])).values()]));
    return { receipt: changed.receipt, state: saved };
  }
  return await request('/api/bookings/calendar', { method: 'POST', body: JSON.stringify(input) });
  } finally { if (typeof window !== 'undefined') window.dispatchEvent(new Event('baly:booking-history')); }
}

export async function saveExerciseWorkingValues(input: { planId: string; exerciseId: string; weightKg: string; restSeconds: string; expectedRevision: number }) {
  let result: { workingValues: NonNullable<import('../types').Exercise['workingValues']> };
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const payload = updateExerciseWorkingValues(state.payload, currentDemoUser()?.id, input);
    writeDemoState({ payload, revision: state.revision + 1 });
    result = { workingValues: payload.workoutPlans.find(plan => plan.id === input.planId)!.exercises.find(ex => ex.id === input.exerciseId)!.workingValues };
  } else result = await request('/api/workouts/exercise-values', { method: 'POST', body: JSON.stringify(input) });
  window.dispatchEvent(new Event('baly:refresh-billing'));
  return result.workingValues;
}

export type ArrivalChoice = {
  key: string; type: 'SESSION' | 'OPEN_GYM'; targetId: string; title: string; time: string;
  trainingType: 'SOLO' | 'DUO' | 'GROUP' | 'OPEN_GYM'; registered: boolean; checkedIn: boolean;
  partners?: Array<{ id: string; name: string }>;
  unscheduled?: boolean;
  exception?: boolean;
  usesPunchCard?: boolean;
};
export async function getArrivalChoices(scanId?: string, code = 'BALY-CLUB-CHECKIN-V1'): Promise<{ choices: ArrivalChoice[] }> {
  if (scanId) {
    const input = { action: 'SCAN', code, scanId };
    let result: { choices: ArrivalChoice[]; error?: string };
    if (isPagesDemoMode()) {
      const state = readDemoState();
      const scanned = code.startsWith(COACH_EXCEPTION_PREFIX) ? recordCoachExceptionScan(state.payload, currentDemoUser()?.id, input) : recordClubScan(state.payload, currentDemoUser()?.id, input);
      writeDemoState({ ...state, payload: scanned.payload, revision: state.revision + 1 });
      result = scanned;
    } else result = await request('/api/attendance/arrival', { method: 'POST', body: JSON.stringify(input) });
    if (result.error) throw new Error(result.error);
    return result;
  }
  if (isPagesDemoMode()) return { choices: clubArrivalChoices(readDemoState().payload, currentDemoUser()?.id) as ArrivalChoice[] };
  return request('/api/attendance/arrival');
}
export type ArrivalResult = { ok: boolean; message: string; alreadyRecorded: boolean; remaining?: number; cardSize?: number | null };
export async function saveClubArrival(input: { code: string; type: 'SESSION' | 'OPEN_GYM'; targetId: string; trainingType: string; partnerId?: string; confirmUnscheduled?: boolean }): Promise<ArrivalResult> {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const exception = input.code.startsWith(COACH_EXCEPTION_PREFIX);
    const payload = exception ? redeemCoachArrivalApproval(state.payload, currentDemoUser()?.id, input) : recordClubArrival(state.payload, currentDemoUser()?.id, input);
    writeDemoState({ ...state, payload, revision: state.revision + 1 });
    return (exception ? coachArrivalResult : clubArrivalResult)(payload, currentDemoUser()?.id, input, payload === state.payload);
  }
  return request<ArrivalResult>('/api/attendance/arrival', { method: 'POST', body: JSON.stringify(input) });
}

export async function createCoachException(input: { traineeId: string; reason: string }): Promise<{ code: string; expiresAt: string }> {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const result = createCoachArrivalApproval(state.payload, currentDemoUser()?.id, input, crypto.randomUUID());
    writeDemoState({ ...state, payload: result.payload, revision: state.revision + 1 });
    return { code: result.code, expiresAt: result.expiresAt };
  }
  return request('/api/attendance/coach-exception', { method: 'POST', body: JSON.stringify({ ...input, action: 'CREATE' }) });
}

export async function saveHistoricalCoachArrival(input: { traineeId: string; trainingType: 'SOLO' | 'DUO'; date: string; reason: string; eventId: string; confirmDebit: boolean }): Promise<ArrivalResult> {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const payload = recordHistoricalCoachArrival(state.payload, currentDemoUser()?.id, input);
    writeDemoState({ ...state, payload, revision: state.revision + 1 });
    return coachArrivalResult(payload, input.traineeId, input, payload === state.payload);
  }
  return request('/api/attendance/coach-exception', { method: 'POST', body: JSON.stringify({ ...input, action: 'HISTORICAL' }) });
}

export const savePersonalBooking = async (input: {
  action: 'BOOK' | 'CANCEL'; sessionId: string; bookingId: string;
  type?: 'SOLO' | 'DUO'; partnerId?: string; payerId?: string;
  acknowledgeLate?: boolean; newSession?: import('../types').TrainingSession;
}) => {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const payload = changePersonalBooking(state.payload, currentDemoUser()?.id, input);
    writeDemoState({ ...state, payload, revision: state.revision + 1 });
    return;
  }
  await request('/api/bookings/personal', { method: 'POST', body: JSON.stringify(input) });
};

export const getServerSession = async () => {
  if (isPagesDemoMode()) {
    const user = currentDemoUser();
    if (!user) throw new Error('DEMO_SESSION_NOT_FOUND');
    return { authenticated: true, user };
  }
  return request<{ authenticated: boolean; user: User }>('/api/auth/session');
};

export async function getAppBootstrap(): Promise<{config:PublicLandingConfig;user?:User;state?:ClubStateEnvelope}> {
  if (!isPagesDemoMode()) {
    const preview = /\/landing\/?$/.test(window.location.pathname) ? '?surface=landing' : '';
    try {
      const result = await request<{config:PublicLandingConfig;user?:User;state?:ClubStateEnvelope}>(`/api/bootstrap${preview}`, {}, bootstrapApiBase(apiBase(), window.location.href));
      if (result.config && ['app','landing'].includes(result.config.surface) && Array.isArray(result.config.plans)) return result;
      // Compatibility with an older backend during a rolling update/rollback.
    } catch (error) {
      if (!isBalyLandingLocation(window.location.href) && ![404,405].includes((error as Error & {status?:number}).status || 0)) throw error;
    }
  }
  const config = await getPublicLandingConfig();
  if (config.surface === 'landing') return {config};
  try {
    const {user} = await getServerSession();
    return {config,user,state:user.registrationIncomplete ? undefined:await getClubState()};
  } catch (error) {
    if (isPagesDemoMode() || (error as Error & {status?:number}).status === 401) return {config};
    throw error;
  }
}

export type PasswordLoginResult = { user: User };

export const loginWithPassword = async (login: string, password: string): Promise<PasswordLoginResult> => {
  if (isPagesDemoMode()) {
    const user = findDemoUser(login);
    const passwords = demoPasswords();
    const expected = passwords[user?.id || ''] || (user?.id === 'user-robi' ? import.meta.env.VITE_DEMO_MANAGER_PASSWORD : '');
    if (!user || !expected || !(validDemoVerifier(expected) ? await checkDemoVerifier(password,expected):password === expected)) throw new Error('שם המשתמש או הסיסמה אינם נכונים.');
    localStorage.setItem(DEMO_SESSION_KEY, user.id);
    return { user };
  }
  return request<PasswordLoginResult>('/api/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) });
};

export const loginWithPhone = async (phone: string, otp: string) => {
  if (isPagesDemoMode()) {
    const user = findDemoLoginUser(((readDemoState().payload.users as User[]) || []).filter(item => item.role !== UserRole.CALENDAR_VIEWER), phone);
    if (!user || otp !== '1111') throw new Error('מספר הטלפון או קוד האימות אינם תקינים.');
    localStorage.setItem(DEMO_SESSION_KEY, user.id);
    return { user };
  }
  return request<{ user: User }>('/api/auth/phone-login', { method: 'POST', body: JSON.stringify({ phone, otp }) });
};

export type PhoneCodeRequestResult =
  | { ok: true; expiresInSeconds: number; testMode?: boolean }
  | { ok: false; registrationRequired: true }
  | { ok: false; loginRequired: true };

export const requestPhoneCode = async (phone: string, purpose: 'LOGIN' | 'REGISTER'): Promise<PhoneCodeRequestResult> => {
  if (isPagesDemoMode()) {
    const user = findDemoLoginUser(((readDemoState().payload.users as User[]) || []).filter(item => item.role !== UserRole.CALENDAR_VIEWER), phone);
    if (purpose === 'LOGIN' && !user) return { ok: false, registrationRequired: true };
    if (purpose === 'REGISTER' && user) return { ok: false, loginRequired: true };
    return { ok: true, expiresInSeconds: 300, testMode: true };
  }
  return request<PhoneCodeRequestResult>('/api/auth/request-phone-code', {
    method: 'POST',
    body: JSON.stringify({ phone, purpose })
  });
};

export type RegistrationPhoneVerificationResult = {
  verified: true;
  phoneVerificationToken: string;
  registrationUserId?: string;
  user?: User;
};

export const verifyRegistrationPhone = async (phone: string, otp: string): Promise<RegistrationPhoneVerificationResult> => {
  if (isPagesDemoMode()) {
    if (otp !== '1111') throw new Error('קוד האימות אינו תקין או שפג תוקפו.');
    const state = readDemoState();
    const normalizedPhone = phone.replace(/\D/g, '');
    const existingPending = ((state.payload.users as User[]) || []).find(candidate => candidate.registrationIncomplete && candidate.phone.replace(/\D/g, '') === normalizedPhone);
    const pendingUser: User = existingPending || {
      id: `registration-${Date.now()}`,
      name: 'הרשמה בתהליך',
      username: `registration-${normalizedPhone}`,
      email: '',
      phone,
      role: UserRole.TRAINEE,
      gender: Gender.MALE,
      age: 0,
      priorityScore: 100,
      membershipStatus: MembershipStatus.DEBT,
      registrationIncomplete: true,
      registrationVerifiedAt: new Date().toISOString()
    };
    if (!existingPending) writeDemoState({
      payload: { ...state.payload, users: [pendingUser, ...(((state.payload.users as User[]) || []))] },
      revision: state.revision + 1
    });
    localStorage.setItem(DEMO_SESSION_KEY, pendingUser.id);
    return { verified: true as const, phoneVerificationToken: 'pages-demo', registrationUserId: pendingUser.id, user: pendingUser };
  }
  return request<RegistrationPhoneVerificationResult>('/api/auth/verify-registration-phone', {
    method: 'POST',
    body: JSON.stringify({ phone, otp })
  });
};

export const registerServerUser = async (user: User, payment: Payment | undefined, familyUsers: User[] = [], phoneVerificationToken = '') => {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const users = (state.payload.users as User[]) || [];
    const registrations = [user, ...familyUsers];
    const usernames = registrations.map(candidate => normalizeLogin(String(candidate.username || ''))).filter(Boolean);
    const phones = registrations.map(candidate => String(candidate.phone || '').replace(/\D/g, '')).filter(Boolean);
    const emails = [...new Set(registrations.map(candidate => normalizeLogin(String(candidate.email || ''))).filter(Boolean))];
    const existingIdentityValues = [...usernames, ...phones, ...emails];
    if (new Set(usernames).size !== usernames.length || new Set(phones).size !== phones.length
      || users.filter(candidate => !registrations.some(registration => registration.id === candidate.id))
        .some(candidate => [candidate.username, candidate.email, candidate.phone].filter(Boolean).some(value => existingIdentityValues.includes(normalizeLogin(String(value)))))) {
      throw new Error('שם המשתמש, האימייל או הטלפון כבר רשומים.');
    }
    const passwords = demoPasswords();
    for(const candidate of registrations) passwords[candidate.id] = candidate.password ? await createDemoVerifier(candidate.password):'';
    localStorage.setItem(DEMO_PASSWORDS_KEY, JSON.stringify(passwords));
    const { password: _password, ...safeUser } = user;
    const safeFamilyUsers = familyUsers.map(({ password: _familyPassword, ...candidate }) => candidate as User);
    const next = writeDemoState({
      payload: { ...state.payload, users: [safeUser, ...safeFamilyUsers, ...users.filter(candidate => !registrations.some(registration => registration.id === candidate.id))], payments: [...(payment ? [payment] : []), ...((state.payload.payments as Payment[]) || [])] },
      revision: state.revision + 1
    });
    localStorage.setItem(DEMO_SESSION_KEY, safeUser.id);
    return { user: safeUser as User, familyUsers: safeFamilyUsers, revision: next.revision };
  }
  return request<{ user: User; familyUsers: User[]; revision: number }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ user, payment, familyUsers, phoneVerificationToken })
  });
};

export async function createChatDemoAccount(draft:import('../prototype/model').Draft,verifiers:string[],registrationId:string) {
  if(!(typeof __CONVERSATION_PROTOTYPE__!=='undefined' && __CONVERSATION_PROTOTYPE__ && isPagesDemoMode()) || !['menibl.github.io','localhost','127.0.0.1'].includes(window.location.hostname)) throw new Error('שמירת חשבון זו זמינה בהדגמה המקומית בלבד.');
  const state=readDemoState();
  const existing=(state.payload.users || []) as User[];
  const result=buildDemoChatAccounts(draft,verifiers,registrationId,existing);
  if(!result.alreadySaved) {
    const previous=localStorage.getItem(DEMO_PASSWORDS_KEY);
    const next={...demoPasswords()};
    result.users.forEach((user,i)=>{next[user.id]=verifiers[i];});
    localStorage.setItem(DEMO_PASSWORDS_KEY,JSON.stringify(next));
    try {writeDemoState({payload:{...state.payload,users:[...result.users,...existing]},revision:state.revision+1});}
    catch(error){if(previous===null) localStorage.removeItem(DEMO_PASSWORDS_KEY);else localStorage.setItem(DEMO_PASSWORDS_KEY,previous);throw error;}
  }
  localStorage.setItem(DEMO_SESSION_KEY,result.users[0].id);
  return result.users[0];
}

export const registerFamilyMember = async (user: User) => {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const users = (state.payload.users as User[]) || [];
    const payer = users.find(candidate => candidate.id === user.familyPayerId);
    if (!payer || (payer.familyPayerId && payer.familyPayerId !== payer.id)) throw new Error('המשלם הראשי אינו תקין.');
    const identities = [user.username, user.phone].filter(Boolean).map(value => normalizeLogin(String(value)));
    if (users.some(candidate => [candidate.username, candidate.phone].filter(Boolean).some(value => identities.includes(normalizeLogin(String(value)))))) {
      throw new Error('שם המשתמש, האימייל או הטלפון כבר רשומים.');
    }
    const passwords = demoPasswords();
    passwords[user.id] = user.password ? await createDemoVerifier(user.password):'';
    localStorage.setItem(DEMO_PASSWORDS_KEY, JSON.stringify(passwords));
    const { password: _password, ...safeUser } = user;
    const next = writeDemoState({ payload: { ...state.payload, users: [{ ...safeUser, membershipStatus: 'DEBT', familyPaymentPending: true }, ...users.map(candidate => candidate.id === payer.id ? { ...candidate, familyId: user.familyId, familyName: user.familyName, isFamilyPayer: true } : candidate)] }, revision: state.revision + 1 });
    return { user: safeUser as User, revision: next.revision };
  }
  return request<{ user: User; revision: number }>('/api/auth/family-members', { method: 'POST', body: JSON.stringify({ user }) });
};

export const logoutServerSession = async () => {
  if (isPagesDemoMode()) {
    localStorage.removeItem(DEMO_SESSION_KEY);
    return { ok: true };
  }
  return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
};

export const updateServerPassword = async (password: string) => {
  if (isPagesDemoMode()) {
    const user = currentDemoUser();
    if (!user) throw new Error('DEMO_SESSION_NOT_FOUND');
    localStorage.setItem(DEMO_PASSWORDS_KEY, JSON.stringify({ ...demoPasswords(), [user.id]: password }));
    return { ok: true };
  }
  return request<{ ok: boolean }>('/api/auth/password', { method: 'PUT', body: JSON.stringify({ password }) });
};

export const resetDemoStaffPassword = async (userId: string, password: string) => {
  if (!isPagesDemoMode()) throw new Error('הגדרת סיסמה זו זמינה ב־staging המקומי בלבד. לא בוצע שינוי בשרת.');
  assertDemoStaffReset(currentDemoUser(), ((readDemoState().payload.users as User[]) || []).find(user => user.id === userId));
  const verifier = await createDemoVerifier(password);
  // Hashing is asynchronous: recheck the active manager and target afterwards.
  const state = readDemoState();
  assertDemoStaffReset(currentDemoUser(), ((state.payload.users as User[]) || []).find(user => user.id === userId));
  const next = { ...state, revision: state.revision + 1 };
  commitDemoStaffSave(localStorage, DEMO_STATE_KEY, DEMO_PASSWORDS_KEY, next, { ...demoPasswords(), [userId]: verifier });
  return { ok: true, revision: next.revision };
};

const urlBase64ToBytes = (value: string) => {
  const padded = `${value}${'='.repeat((4 - value.length % 4) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
};

const PUSH_BINDING_KEY = 'baly-push-vapid-binding-v2';

const storedPushBinding = () => {
  try { return localStorage.getItem(PUSH_BINDING_KEY); }
  catch { return null; }
};

const savePushBinding = (publicKey?: string) => {
  try {
    if (publicKey) localStorage.setItem(PUSH_BINDING_KEY, publicKey);
    else localStorage.removeItem(PUSH_BINDING_KEY);
  } catch {
    // Storage can be unavailable in private browsing; subscription still works.
  }
};

const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length
  && left.every((value, index) => value === right[index]);

export const pushSubscriptionMatchesKey = (subscription: PushSubscription, publicKey: string) => {
  const applicationServerKey = subscription.options?.applicationServerKey;
  if (!applicationServerKey) return storedPushBinding() === publicKey;
  return sameBytes(new Uint8Array(applicationServerKey), urlBase64ToBytes(publicKey));
};

export const syncServerPushSubscription = async (enabled: boolean) => {
  if (isPagesDemoMode() || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {supported: false, subscribed: false, endpoint: undefined};
  }

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();

  if (!enabled) {
    if (existing) {
      await request<{ok: boolean}>('/api/push/subscriptions', {
        method: 'DELETE',
        body: JSON.stringify({endpoint: existing.endpoint}),
      });
      await existing.unsubscribe();
    }
    savePushBinding();
    return {supported: true, subscribed: false, endpoint: undefined};
  }

  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return {supported: true, subscribed: false, endpoint: undefined};
  }

  const {publicKey} = await request<{publicKey: string}>('/api/push/public-key');
  let currentSubscription = existing;
  if (currentSubscription && !pushSubscriptionMatchesKey(currentSubscription, publicKey)) {
    await request<{ok: boolean}>('/api/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify({endpoint: currentSubscription.endpoint}),
    }).catch(() => undefined);
    await currentSubscription.unsubscribe().catch(() => undefined);
    currentSubscription = null;
  }
  const subscription = currentSubscription || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToBytes(publicKey),
  });
  await request<{ok: boolean}>('/api/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify(subscription.toJSON()),
  });
  savePushBinding(publicKey);
  return {supported: true, subscribed: true, endpoint: subscription.endpoint};
};

export const sendPushTest = async (subscription: PushSubscription) => {
  if (isPagesDemoMode()) return {ok: false, sent: 0};
  return request<{ok: boolean; sent: number}>('/api/push/test', {
    method: 'POST',
    body: JSON.stringify(subscription.toJSON())
  });
};

export const getClubState = async (background=false): Promise<ClubStateEnvelope> => {
  if (!isPagesDemoMode()) return request<ClubStateEnvelope>('/api/state',{},apiBase(),background?'state':undefined);
  const state = readDemoState();
  const actor = currentDemoUser();
  return actor?.role === UserRole.CALENDAR_VIEWER
    ? { ...state, payload: calendarViewerPayload(state.payload, actor.id) } : state;
};

export async function freezeMembership(memberId:string,requestId:string,month?:string) {
  if(isPagesDemoMode()) {
    const state=readDemoState();
    const {user}=await getServerSession();
    const result=freezeMember(state.payload,user.id,user.role,memberId,requestId,new Date(),month);
    await saveClubState(result.payload,state.revision);
    return {freeze:result.freeze};
  }
  return request<{freeze:NonNullable<User['membershipFreezes']>[number]}>('/api/membership/freeze',{method:'POST',body:JSON.stringify({memberId,requestId,month})});
}
export async function previewMembershipFreezeBilling(memberId:string,freezeId:string) {
  if(isPagesDemoMode())return {message:'סביבת הדגמה — לא נשלחת בקשה לרווחית.'};
  return request<{message:string;plans?:{membershipType:string;providerInstructionVerified:boolean;proposedReduction:number;proposedCombinedAmount:number}[]}>('/api/membership/freeze/billing-preview',{method:'POST',body:JSON.stringify({memberId,freezeId})});
}
export async function cancelMembershipFreeze(memberId:string,freezeId:string,requestId:string,reason:string) {
  if(isPagesDemoMode()) {
    const state=readDemoState(),{user}=await getServerSession();
    const result=cancelMemberFreeze(state.payload,user.id,user.role,memberId,freezeId,requestId,reason);
    await saveClubState(result.payload,state.revision);return {reversal:result.reversal};
  }
  return request<{reversal:NonNullable<User['membershipFreezeReversals']>[number]}>('/api/membership/freeze/cancel',{method:'POST',body:JSON.stringify({memberId,freezeId,requestId,reason})});
}
export async function cancelMembership(memberId:string,requestId:string) {
  if(isPagesDemoMode()) {
    const state=readDemoState(),{user}=await getServerSession();
    const result=requestMembershipCancellation(state.payload,user.id,user.role,memberId,requestId);
    await saveClubState(result.payload,state.revision);return {effectiveDate:result.effectiveDate};
  }
  return request<{effectiveDate:string}>('/api/membership/cancel',{method:'POST',body:JSON.stringify({memberId,requestId})});
}

// Only background polling uses this lightweight path. Initial hydration,
// post-action refreshes and conflict recovery always fetch a full snapshot.
export const getClubStateIfChanged = async (revision: number): Promise<ClubStateEnvelope | null> => {
  if (isPagesDemoMode()) {
    const state = await getClubState();
    return state.revision === revision ? null : state;
  }
  const result = await request<ClubStateEnvelope | { unchanged: true; revision: number }>(`/api/state?sinceRevision=${revision}`,{},apiBase(),'state');
  return 'unchanged' in result ? null : result;
};

export const deleteServerUser = async (userId: string, password: string, successorId: string) => {
  if (isPagesDemoMode()) {
    const manager = currentDemoUser();
    if (manager?.role !== UserRole.MANAGER) throw new Error('הפעולה מותרת למנהל בלבד.');
    const passwords = demoPasswords();
    const expected = passwords[manager.id] || (manager.id === 'user-robi' ? import.meta.env.VITE_DEMO_MANAGER_PASSWORD : '');
    if (!expected || password !== expected) throw new Error('סיסמת המנהל אינה נכונה.');
    const current = readDemoState();
    const payload = deleteClubUser(current.payload, userId, manager.id, successorId);
    writeDemoState({ payload, revision: current.revision + 1 });
    delete passwords[userId];
    localStorage.setItem(DEMO_PASSWORDS_KEY, JSON.stringify(passwords));
    return;
  }
  await request('/api/admin/delete-user', { method: 'POST', body: JSON.stringify({ userId, password, successorId, confirm: true }) });
};

export const renameTraineeUsername = async (userId: string, username: string) => {
  if (isPagesDemoMode()) {
    const state = readDemoState();
    const validated = validateUsernameChange(state.payload.users, userId, username);
    writeDemoState({ ...state, revision: state.revision + 1, payload: { ...state.payload, users: (state.payload.users as User[]).map(user => user.id === userId ? { ...user, username: validated } : user) } });
    return { username: validated };
  }
  return request<{ username: string }>('/api/admin/trainee-username', { method: 'POST', body: JSON.stringify({ userId, username }) });
};

export const saveClubState = async (payload: Record<string, unknown>, expectedRevision: number, base?: Record<string, unknown> | null) => {
  const programBaseline = await workoutProgramBaseline(base);
  if (isPagesDemoMode()) {
    const actor = currentDemoUser();
    if (actor?.role === UserRole.CALENDAR_VIEWER) throw new Error('חשבון זה מיועד לצפייה ביומן בלבד.');
    const current = readDemoState();
    if (current.revision !== expectedRevision) {
      const error = new Error('STATE_CONFLICT') as Error & { status?: number };
      error.status = 409;
      throw error;
    }
    if (['MANAGER','COACH'].includes(currentDemoUser()?.role || '')) await assertWorkoutProgramWrite(current.payload, payload, programBaseline);
    const staff = await prepareDemoStaffSave((payload.users as User[]) || [], (current.payload.users as User[]) || [], actor);
    if (readDemoState().revision !== current.revision || currentDemoUser()?.id !== actor?.id) {
      const error = new Error('STATE_CONFLICT') as Error & {status?: number}; error.status = 409; throw error;
    }
    const next = { payload: preserveCalendarBookings(current.payload, removeDeletedUserData(preserveExerciseWorkingValues(current.payload,
      preserveCoachArrivalAudit(current.payload, { ...payload, users: staff.users })), current.payload.deletedUserIds || []),
      ['MANAGER', 'COACH'].includes(actor?.role || '') ? calendarBookingBaseline(base) : undefined), revision: current.revision + 1 };
    commitDemoStaffSave(localStorage, DEMO_STATE_KEY, DEMO_PASSWORDS_KEY, next, { ...demoPasswords(), ...staff.updates });
    return { revision: next.revision };
  }
  return request<{ revision: number; generatedMessages?: import('../types').Message[] }>('/api/state', { method: 'PUT', body: JSON.stringify({ payload, expectedRevision, programBaseline, calendarBookingBaseline: calendarBookingBaseline(base) }) });
};
