import { UserRole, type User } from '../types';

export function restrictStaffToCalendar(users: User[], manager: User, staffId: string): User[] {
  if (manager.role !== UserRole.MANAGER) throw new Error('שינוי הרשאות מאמן מותר למנהל בלבד.');
  const target = users.find(user => user.id === staffId);
  if (!target || ![UserRole.COACH, UserRole.CALENDAR_VIEWER].includes(target.role)) {
    throw new Error('יש לבחור חשבון מאמן נפרד. חשבון המתאמן לא ישתנה.');
  }
  return users.map(user => user.id === staffId ? { ...user, role: UserRole.CALENDAR_VIEWER } : user);
}
