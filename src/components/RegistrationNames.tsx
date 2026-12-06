import type { User } from '../types';
import { registrationRoster } from '../data/registrationRoster';

export function RegistrationNames({ ids, users }: { ids: string[]; users: User[] }) {
  return <ul aria-label="שמות הנרשמים" className="mt-2 space-y-1 text-xs text-slate-700">
    {registrationRoster(ids, users).map((row, index) => <li key={`${row.id}-${index}`}>{row.name}{row.duplicate && <span> · רישום כפול לבדיקה</span>}</li>)}
    {ids.length === 0 && <li>אין נרשמים</li>}
  </ul>;
}
