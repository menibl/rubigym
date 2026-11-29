import React, {useEffect, useRef, useState} from 'react';

export function ProgramSaveConflict({message,getDraft,onReload}:{message:string;getDraft:()=>Record<string,unknown>|null;onReload:()=>Promise<void>}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{if(dialog.current && !dialog.current.open)dialog.current.showModal();},[]);
  const download=()=>{
    const draft=getDraft();
    const url=URL.createObjectURL(new Blob([JSON.stringify({exportedAt:new Date().toISOString(),
      workoutPlans:draft?.workoutPlans || [],groupWorkoutPrograms:draft?.groupWorkoutPrograms || []},null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='baly-workout-unsaved-draft.json';link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <dialog ref={dialog} aria-label="השמירה נעצרה למניעת דריסת תוכניות" onCancel={event=>event.preventDefault()}
    className="max-w-lg rounded-2xl border border-amber-400 bg-slate-900 p-6 text-white backdrop:bg-black/70" dir="rtl">
    <h2 className="text-xl font-bold">השמירה נעצרה — תוכנית עודכנה במכשיר אחר</h2>
    <p className="my-4">{message}</p>
    <p>נתוני השרת לא נדרסו. הטיוטה המקומית נשארה במכשיר אך השינויים שטרם נשמרו אינם שמורים בשרת. מומלץ להוריד אותה לפני טעינה מחדש.</p>
    <div className="mt-5 flex flex-wrap gap-3">
      <button type="button" onClick={download} className="rounded-xl bg-amber-300 px-4 py-3 font-bold text-slate-950">הורדת טיוטת התוכניות</button>
      <button type="button" disabled={busy} onClick={async()=>{
        if(!window.confirm('לטעון את נתוני השרת במקום השינויים המקומיים שלא נשמרו? מומלץ להוריד קודם את הטיוטה.'))return;
        setBusy(true);setError('');try{await onReload();}catch{setError('לא ניתן לרענן כרגע. הטיוטה לא נמחקה. נסו שוב.');}finally{setBusy(false);}
      }} className="rounded-xl border border-slate-400 px-4 py-3">{busy ? 'טוען…':'טעינת הנתונים העדכניים מהשרת'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </dialog>;
}
