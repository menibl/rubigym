import React, { useState } from 'react';
import { isPagesDemoMode } from '../data/appMode';
import { resetDemoStaffPassword } from '../data/clubServer';
import type { User } from '../types';

export function DemoStaffPasswordReset({ staff }: { staff: User }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  if (!isPagesDemoMode()) return null;
  const close = () => { setOpen(false); setPassword(''); setConfirmation(''); };
  return <div className="w-full text-xs">
    <button type="button" onClick={() => { setOpen(true); setMessage(''); }} className="min-h-11 rounded-xl border border-amber-500 px-3 font-bold text-amber-700">הגדרת סיסמה מחדש — staging</button>
    {open && <form className="mt-3 space-y-3" onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      if (password !== confirmation) { setMessage('הסיסמאות אינן תואמות.'); return; }
      setSaving(true); setMessage('');
      try {
        await resetDemoStaffPassword(staff.id, password);
        window.dispatchEvent(new Event('baly:refresh-billing'));
        close(); setMessage('הסיסמה עודכנה לחשבון המאמן בלבד. ניתן להיכנס בשם המשתמש שלו באותו דפדפן ומכשיר.');
      } catch (error) { setMessage(error instanceof Error ? error.message : 'לא ניתן להגדיר סיסמה.'); }
      finally { setSaving(false); }
    }}>
      <p>חשבון: {staff.name} · שם משתמש: {staff.username}. שינוי מקומי ב־staging בלבד, לא סיסמת המתאמן.</p>
      <label className="block">סיסמה חדשה<input required type="password" minLength={8} maxLength={80} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900" /></label>
      <label className="block">אימות סיסמה<input required type="password" minLength={8} maxLength={80} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900" /></label>
      <div className="flex gap-2"><button disabled={saving} type="submit" className="min-h-11 rounded-lg bg-amber-400 px-3 font-bold text-zinc-950">{saving ? 'שומר...' : 'שמירת סיסמה למאמן'}</button><button disabled={saving} type="button" onClick={close} className="min-h-11 px-3">ביטול</button></div>
    </form>}
    {message && <p role="status" className="mt-2 text-slate-700">{message}</p>}
  </div>;
}
