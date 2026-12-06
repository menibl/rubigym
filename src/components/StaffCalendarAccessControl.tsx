import { User, UserRole } from '../types';
import { restrictStaffToCalendar } from '../data/staffPermissions';

export function StaffCalendarAccessControl({ staff, manager, users, onUpdateUsers }: {
  staff: User; manager: User; users: User[]; onUpdateUsers: (users: User[]) => void;
}) {
  if (manager.role !== UserRole.MANAGER || staff.role !== UserRole.COACH) return null;
  return <button type="button" className="min-h-11 rounded-xl border border-amber-500 px-3 text-xs font-bold text-amber-700"
    onClick={() => {
      if (!window.confirm(`להגביל את החשבון ${staff.username || staff.name} לצפייה ביומן ובנרשמים בלבד? לא ישונו הסיסמה, פרטי הקשר או חשבון המתאמן הנפרד.`)) return;
      onUpdateUsers(restrictStaffToCalendar(users, manager, staff.id));
    }}>הגבל לצפייה ביומן ובנרשמים בלבד</button>;
}
