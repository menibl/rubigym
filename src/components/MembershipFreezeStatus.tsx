import React,{useRef,useState} from 'react';
import {User,MembershipType,MEMBERSHIP_TYPE_LABELS} from '../types';
import {freezeMembership,previewMembershipFreezeBilling} from '../data/clubServer';
import {clubDate} from '../../shared/membership-calendar.js';

export function MembershipFreezeStatus({user,manager=false}:{user:User;manager?:boolean}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const requestId=useRef<string>('');
  const [month,setMonth]=useState(clubDate().slice(0,7));
  const freeze=user.membershipFreezes?.at(-1);
  if(!freeze && !user.membershipFreezeRequestedAt)return null;
  return <section className="my-2 w-full rounded-xl border border-sky-500 p-3 text-right text-sm" aria-label={`הקפאה והתאמת גבייה של ${user.name}`}>
    <strong>{freeze ? freeze.startedAt>clubDate() ? 'הקפאת המנוי תוזמנה — ללא אישור מאמן':freeze.endsAtExclusive<=clubDate() ? 'תקופת ההקפאה הסתיימה':'הקפאת המנוי הופעלה — ללא אישור מאמן':'בקשת הקפאה ישנה — טרם הופעלה'}</strong>
    {freeze && <><p>מ־<bdi>{freeze.startedAt}</bdi> ועד <bdi>{freeze.endsAtExclusive}</bdi> (לא כולל יום הסיום).</p><p>{freeze.billingReason}</p>
      <p>נרשמה בקשה להארכת התקופה בחודש תוך שמירת מספר התשלומים המקורי; ההארכה טרם יושמה.</p>
      {freeze.plans.map(plan=><p key={plan.membershipType}>{MEMBERSHIP_TYPE_LABELS[plan.membershipType as MembershipType]?.label || plan.membershipType} — חלק המתאמן לאחר ההנחה: ₪{plan.monthlyAmount.toFixed(2)} לחודש.{plan.shared ? ` הוראה משותפת: ₪${plan.combinedAmount.toFixed(2)}; יתר בני המשפחה אינם מוקפאים.`:''}</p>)}
      <p>לא בוצע קיזוז או החזר. חיוב ששולם ייבדק לקיזוז הבא; חיוב שלא נגבה ייבדק לדחייה. אין שינוי בחשבוניות קודמות.</p>
    </>}
    {manager && !freeze && <label className="block">חודש ההקפאה<input type="month" min={clubDate().slice(0,7)} value={month} onChange={e=>{setMonth(e.target.value);requestId.current='';}} className="min-h-11 w-full rounded-lg border bg-slate-950 p-2 text-white"/></label>}
    {manager && <button type="button" disabled={busy} className="mt-2 min-h-11 w-full rounded-lg border border-amber-400 p-2 font-bold disabled:opacity-50" onClick={async()=>{
      if(!freeze && !confirm(`להפעיל הקפאה לחודש ${month}, בזכאות להתאמה לחודש מלא? הגבייה לא משתנה אוטומטית.`))return;
      setBusy(true);setMessage('');
      try {
        if(freeze){const result=await previewMembershipFreezeBilling(user.id,freeze.id);setMessage(result.message+(result.plans || []).map(plan=>` ${plan.membershipType}: ${plan.providerInstructionVerified ? 'הוראה פעילה אומתה — לא אישור חיוב':'לא אומתה הוראה פעילה'}.`).join(''));}
        else {requestId.current ||= crypto.randomUUID();await freezeMembership(user.id,requestId.current,month);window.dispatchEvent(new Event('baly:refresh-billing'));setMessage('ההקפאה נשמרה לחודש שנבחר. הגבייה טרם שונתה.');}
      }catch(error){setMessage(error instanceof Error ? error.message:'הפעולה נכשלה.');}finally{setBusy(false);}
    }}>{busy ? 'בודק…':freeze ? 'בדיקת הוראה ברווחית — ללא שינוי או חיוב':'הפעלת בקשה ישנה לחודש הנבחר'}</button>}
    {message && <p role="status" className="mt-2">{message}</p>}
  </section>;
}
