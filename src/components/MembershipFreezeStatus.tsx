import React,{useRef,useState} from 'react';
import {User,MembershipType,MEMBERSHIP_TYPE_LABELS} from '../types';
import {freezeMembership,previewMembershipFreezeBilling} from '../data/clubServer';

export function MembershipFreezeStatus({user,manager=false}:{user:User;manager?:boolean}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const requestId=useRef<string>('');
  const freeze=user.membershipFreezes?.at(-1);
  if(!freeze && !user.membershipFreezeRequestedAt)return null;
  return <section className="my-2 w-full rounded-xl border border-sky-500 p-3 text-right text-sm" aria-label={`הקפאה והתאמת גבייה של ${user.name}`}>
    <strong>{freeze ? 'הקפאת המנוי הופעלה — ללא אישור מאמן':'בקשת הקפאה ישנה — טרם הופעלה'}</strong>
    {freeze && <><p>מ־<bdi>{freeze.startedAt}</bdi> ועד <bdi>{freeze.endsAtExclusive}</bdi> (לא כולל יום הסיום).</p><p>{freeze.billingReason}</p>
      <p>נרשמה בקשה להארכת התקופה בחודש תוך שמירת מספר התשלומים המקורי; ההארכה טרם יושמה.</p>
      {freeze.plans.map(plan=><p key={plan.membershipType}>{MEMBERSHIP_TYPE_LABELS[plan.membershipType as MembershipType]?.label || plan.membershipType} — חלק המתאמן לאחר ההנחה: ₪{plan.monthlyAmount.toFixed(2)} לחודש.{plan.shared ? ` הוראה משותפת: ₪${plan.combinedAmount.toFixed(2)}; יתר בני המשפחה אינם מוקפאים.`:''}</p>)}
      <p>לא בוצע קיזוז או החזר. חיוב ששולם ייבדק לקיזוז הבא; חיוב שלא נגבה ייבדק לדחייה. אין שינוי בחשבוניות קודמות.</p>
    </>}
    {manager && <button type="button" disabled={busy} className="mt-2 min-h-11 w-full rounded-lg border border-amber-400 p-2 font-bold disabled:opacity-50" onClick={async()=>{
      if(!freeze && !confirm('להפעיל חודש הקפאה החל מהיום? התאמת הגבייה תטופל בנפרד ולא תשנה אוטומטית את הוראת הקבע.'))return;
      setBusy(true);setMessage('');
      try {
        if(freeze){const result=await previewMembershipFreezeBilling(user.id,freeze.id);setMessage(result.message+(result.plans || []).map(plan=>` ${plan.membershipType}: ${plan.providerInstructionVerified ? 'הוראה פעילה אומתה — לא אישור חיוב':'לא אומתה הוראה פעילה'}.`).join(''));}
        else {requestId.current ||= crypto.randomUUID();await freezeMembership(user.id,requestId.current);window.dispatchEvent(new Event('baly:refresh-billing'));setMessage('ההקפאה הופעלה. הגבייה טרם שונתה.');}
      }catch(error){setMessage(error instanceof Error ? error.message:'הפעולה נכשלה.');}finally{setBusy(false);}
    }}>{busy ? 'בודק…':freeze ? 'בדיקת הוראה ברווחית — ללא שינוי או חיוב':'הפעלת בקשה ישנה לחודש החל מהיום'}</button>}
    {message && <p role="status" className="mt-2">{message}</p>}
  </section>;
}
