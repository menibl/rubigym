import type { User } from '../types';
import { RegistrationNames } from './RegistrationNames';

export function RegistrationRosterPanel({ registeredIds, waitlistIds, users }: {
  registeredIds: string[]; waitlistIds: string[]; users: User[];
}) {
  return <section className="staff-booking-roster" aria-label="רשימת נרשמים מהשרת">
    <strong className="staff-booking-roster-title text-sm">נרשמים מהשרת</strong>
    <RegistrationNames ids={registeredIds} users={users} />
    {waitlistIds.length > 0 && <div className="mt-2">
      <strong className="staff-booking-roster-title text-sm">רשימת המתנה</strong>
      <RegistrationNames ids={waitlistIds} users={users} />
    </div>}
  </section>;
}
