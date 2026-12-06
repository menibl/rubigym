import { UserRole, type User } from '../types';
import { createDemoVerifier } from '../prototype/demoAccount';

export const isStaffAccount = (user: User) => [UserRole.COACH, UserRole.CALENDAR_VIEWER].includes(user.role);
export const withoutDemoCredentials = (user: User): User => {
  const { password: _password, passwordHash: _hash, ...safe } = user as User & { passwordHash?: string };
  return safe as User;
};

export function findDemoLoginUser(users: User[], login: string) {
  const exact = (value: unknown) => String(value || '').trim().toLowerCase();
  const legacy = (value: unknown) => exact(value).replace(/[^\p{L}\p{N}@.+]/gu, '');
  // Username wins over names and shared contact details. Viewer contacts must
  // never select the staff identity when the trainee signs in by phone/email.
  return users.find(user => user.username && exact(user.username) === exact(login))
    || users.find(user => user.role !== UserRole.CALENDAR_VIEWER
      && [user.name, user.username, user.email, user.phone].filter(Boolean).some(value => legacy(value) === legacy(login)));
}

export async function prepareDemoStaffSave(users: User[], previous: User[], actor: User | undefined) {
  const updates: Record<string, string> = {};
  for (const user of users) {
    if (!isStaffAccount(user) || !user.password || previous.some(existing => existing.id === user.id)) continue;
    if (actor?.role !== UserRole.MANAGER) throw new Error('יצירת חשבון מאמן מותרת למנהל בלבד.');
    if (!user.username?.trim()) throw new Error('יש להזין שם משתמש נפרד למאמן.');
    updates[user.id] = await createDemoVerifier(user.password);
  }
  return { users: users.map(withoutDemoCredentials), updates };
}

export function assertDemoStaffReset(actor: User | undefined, target: User | undefined) {
  if (actor?.role !== UserRole.MANAGER) throw new Error('הגדרת סיסמת מאמן מותרת למנהל בלבד.');
  if (!target || !isStaffAccount(target)) throw new Error('ניתן להגדיר כאן סיסמה לחשבון מאמן בלבד, לא לחשבון מתאמן.');
}

export function commitDemoStaffSave(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  stateKey: string, passwordsKey: string, state: unknown, passwords: Record<string, string>) {
  const previous = storage.getItem(passwordsKey);
  storage.setItem(passwordsKey, JSON.stringify(passwords));
  try { storage.setItem(stateKey, JSON.stringify(state)); }
  catch (error) {
    if (previous === null) storage.removeItem(passwordsKey);
    else storage.setItem(passwordsKey, previous);
    throw error;
  }
}
