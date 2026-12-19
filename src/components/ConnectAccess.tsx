import React, { useState } from 'react';
import { User, UserRole } from '../types';

type Access = {managed:boolean; generation:string; revision:number; trainee:string|null; booking:boolean};
const label = (u:User) => u.name + ' · ' + (u.username || u.id);

export function ConnectAccess({users}:{users:User[]}) {
  const [access,setAccess] = useState<Access>();
  const [choice,choose] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const candidates = users.filter(u=>u.role===UserRole.TRAINEE && !u.registrationIncomplete);
  const current = candidates.find(u=>u.id===access?.trainee);
  const selected = candidates.find(u=>u.id===choice);

  async function sync(trainee?:string|null,booking=false) {
    if (busy) return;
    if (trainee!==undefined && (!access?.managed || !window.confirm(trainee
      ? 'לאפשר רק לחשבון '+label(selected!)+' לחבר סוכן '+(booking?'לרישום וביטול אימונים ולהכנת טיוטות מנוי':'לקריאה בלבד')+'? כל חיבור קודם ינותק.'
      : 'להשבית את החיבור ולנתק גישה קיימת?'))) return;
    setBusy(true);
    setError('');
    try {
      const response=await fetch('/api/admin/connect-access',{
        cache:'no-store',redirect:'error',
        ...(trainee===undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({trainee,booking,revision:access!.revision,generation:access!.generation})})
      });
      if (!response.ok) throw new Error();
      const data=await response.json();
      if (typeof data?.managed!=='boolean') throw new Error();
      setAccess(data);
      choose(data.trainee || '');
    } catch {
      setAccess(undefined);
      setError('לא ניתן לאמת את ההרשאה. יש לרענן ולבדוק מחדש.');
    } finally { setBusy(false); }
  }

  return <details className="rounded-2xl border border-slate-600 bg-slate-900 p-4 text-white"
    onToggle={event=>{if(event.currentTarget.open) void sync();}}>
    <summary className="cursor-pointer font-bold text-amber-300">BALY Connect · הרשאת AI</summary>
    <div className="mt-3 grid gap-3 text-sm">
      <p role="status">{busy?'בודק הרשאה…':error || (access && (!access.managed
        ? 'ניהול החיבור לא הופעל בשרת.'
        : access.trainee ? 'הרשאה לחשבון: '+(current?label(current):'לא נמצא ברשימה') : 'כבוי לכל המתאמנים'))}</p>
      {access?.managed && <>
        <p>חשבון אחד בלבד, בכפוף לאישור המתאמן. החלפת חשבון מחזירה לקריאה בלבד.</p>
        {current && choice===current.id && <>
          <p>{access.booking?'רישום וביטול אימונים פעילים. שינויים במנוי דורשים אישור באתר.':'קריאה בלבד'}</p>
          <button type="button" disabled={busy} onClick={()=>sync(choice,!access.booking)}
            className="rounded-xl border border-amber-300 p-3 text-amber-200">
            {access.booking?'חזרה לקריאה בלבד':'הפעלת רישום וביטול אימונים'}</button>
        </>}
        <select aria-label="בחירת חשבון מתאמן לחיבור AI" disabled={busy} value={choice}
          onChange={e=>choose(e.target.value)} className="w-full min-w-0 rounded-xl bg-slate-800 p-3 text-white">
          <option value="">בחירת מתאמן</option>
          {candidates.map(u=><option key={u.id} value={u.id}>{label(u)}</option>)}
        </select>
        <button type="button" disabled={busy || !selected || choice===access.trainee}
          onClick={()=>sync(choice)} className="rounded-xl bg-amber-300 p-3 font-bold text-slate-950 disabled:opacity-50">
          {access.trainee?'החלפת מתאמן מורשה':'הפעלת הרשאה'}</button>
        {access.trainee && <button type="button" disabled={busy} onClick={()=>sync(null)}
          className="rounded-xl border border-red-400 p-3 text-red-200">השבתה וניתוק</button>}
      </>}
      <button type="button" disabled={busy} onClick={()=>sync()} className="underline">רענון מצב</button>
    </div>
  </details>;
}
