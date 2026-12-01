import React,{useRef,useState} from 'react';
import {User,MembershipType,MEMBERSHIP_TYPE_LABELS} from '../types';
import {freezeMembership,previewMembershipFreezeBilling,cancelMembershipFreeze} from '../data/clubServer';
import {clubDate} from '../../shared/membership-calendar.js';
import {freezeCancellationTarget} from '../../shared/membership-freeze.js';

export function MembershipFreezeStatus({user,manager=false}:{user:User;manager?:boolean}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const requestId=useRef<string>('');
  const [month,setMonth]=useState(clubDate().slice(0,7));
  const [reason,setReason]=useState(''),[locallyCancelled,setLocallyCancelled]=useState('');
  const cancelRequest=useRef<{target:string;reason:string;id:string} | null>(null);
  const target=freezeCancellationTarget(user);
  const freeze=target?.record || (!target ? user.membershipFreezes?.at(-1):undefined);
  const reversal=user.membershipFreezeReversals?.at(-1);
  const reversalIsLatest=Boolean(reversal && (!freeze || reversal.freezeId===freeze.id || !target && reversal.kind==='LEGACY' && reversal.cancelledAt>=freeze.createdAt));
  const cancelled=Boolean(freeze?.cancelledAt || !target && reversalIsLatest || target?.id===locallyCancelled);
  if(!freeze && !user.membershipFreezeRequestedAt && !target && !reversal)return null;
  return <section className="my-2 w-full rounded-xl border border-sky-500 p-3 text-right text-sm" aria-label={`הקפאה והתאמת גבייה של ${user.name}`}>
    <strong>{cancelled ? 'ההקפאה בוטלה על ידי מנהל':freeze ? freeze.startedAt>clubDate() ? 'הקפאת המנוי תוזמנה — ללא אישור מאמן':freeze.endsAtExclusive<=clubDate() ? 'תקופת ההקפאה הסתיימה':'הקפאת המנוי הופעלה — ללא אישור מאמן':user.isMembershipFrozen ? 'הקפאת מנוי קיימת':'בקשת הקפאה ישנה — טרם הופעלה'}</strong>
    {cancelled && <><p>ההרשמה כפופה למנוי בתוקף וליתר תנאי הזכאות. ניצול ההקפאה השנתית לא אופס.</p>
      <p>לא שונו חיובים ברווחית. אם כבר בוצע קיזוז או שינוי גבייה, נדרשת בדיקת מנהל להתאמה מחדש; אין להחיל אוטומטית את בקשת הקיזוז המקורית.</p>
      {reversal && <p>תאריך הביטול: <bdi>{reversal.cancelledOn}</bdi> · סיבה: {reversal.reason}</p>}</>}
    {freeze && !cancelled && <><p>מ־<bdi>{freeze.startedAt}</bdi> ועד <bdi>{freeze.endsAtExclusive}</bdi> (לא כולל יום הסיום).</p><p>{freeze.billingReason}</p>
      <p>נרשמה בקשה להארכת התקופה בחודש תוך שמירת מספר התשלומים המקורי; ההארכה טרם יושמה.</p>
      {freeze.plans.map(plan=><p key={plan.membershipType}>{MEMBERSHIP_TYPE_LABELS[plan.membershipType as MembershipType]?.label || plan.membershipType} — חלק המתאמן לאחר ההנחה: ₪{plan.monthlyAmount.toFixed(2)} לחודש.{plan.shared ? ` הוראה משותפת: ₪${plan.combinedAmount.toFixed(2)}; יתר בני המשפחה אינם מוקפאים.`:''}</p>)}
      <p>לא בוצע קיזוז או החזר. חיוב ששולם ייבדק לקיזוז הבא; חיוב שלא נגבה ייבדק לדחייה. אין שינוי בחשבוניות קודמות.</p>
    </>}
    {manager && !freeze && user.membershipFreezeRequestedAt && !cancelled && <label className="block">חודש ההקפאה<input type="month" min={clubDate().slice(0,7)} value={month} onChange={e=>{setMonth(e.target.value);requestId.current='';}} className="min-h-11 w-full rounded-lg border bg-slate-950 p-2 text-white"/></label>}
    {manager && !cancelled && (freeze || user.membershipFreezeRequestedAt) && <button type="button" disabled={busy} className="mt-2 min-h-11 w-full rounded-lg border border-amber-400 p-2 font-bold disabled:opacity-50" onClick={async()=>{
      if(!freeze && !confirm(`להפעיל הקפאה לחודש ${month}, בזכאות להתאמה לחודש מלא? הגבייה לא משתנה אוטומטית.`))return;
      setBusy(true);setMessage('');
      try {
        if(freeze){const result=await previewMembershipFreezeBilling(user.id,freeze.id);setMessage(result.message+(result.plans || []).map(plan=>` ${plan.membershipType}: ${plan.providerInstructionVerified ? 'הוראה פעילה אומתה — לא אישור חיוב':'לא אומתה הוראה פעילה'}.`).join(''));}
        else {requestId.current ||= crypto.randomUUID();await freezeMembership(user.id,requestId.current,month);window.dispatchEvent(new Event('baly:refresh-billing'));setMessage('ההקפאה נשמרה לחודש שנבחר. הגבייה טרם שונתה.');}
      }catch(error){setMessage(error instanceof Error ? error.message:'הפעולה נכשלה.');}finally{setBusy(false);}
    }}>{busy ? 'בודק…':freeze ? 'בדיקת הוראה ברווחית — ללא שינוי או חיוב':'הפעלת בקשה ישנה לחודש הנבחר'}</button>}
    {manager && target && !cancelled && <div className="mt-3 space-y-2 border-t border-slate-500 pt-3">
      <label className="block">סיבה לביטול ההקפאה<textarea aria-label="סיבה לביטול ההקפאה" maxLength={500} value={reason} onChange={event=>setReason(event.target.value)} className="mt-1 min-h-20 w-full rounded-lg border border-slate-500 bg-slate-950 p-2 text-white"/></label>
      <p>ביטול החסימה בלבד — ללא שינוי תוקף או גבייה וללא איפוס הניצול השנתי.</p>
      <button type="button" disabled={busy || reason.trim().length<3} className="min-h-11 w-full rounded-lg bg-amber-400 p-3 font-bold text-slate-950 disabled:opacity-50" onClick={async()=>{
        if(!confirm(`לבטל את ההקפאה של ${user.name}? הגישה תחזור רק בהתאם לזכאות המנוי. אין שינוי אוטומטי בחיובים או בניצול השנתי.`))return;
        setBusy(true);setMessage('');
        try {
          if(cancelRequest.current?.target!==target.id || cancelRequest.current?.reason!==reason.trim())cancelRequest.current={target:target.id,reason:reason.trim(),id:crypto.randomUUID()};
          await cancelMembershipFreeze(user.id,target.id,cancelRequest.current.id,reason.trim());
          setLocallyCancelled(target.id);window.dispatchEvent(new Event('baly:refresh-billing'));
          setMessage('ההקפאה בוטלה ונשלחה למנהל הודעת בדיקת התאמת גבייה. לא בוצע שינוי ברווחית.');
        }catch(error){setMessage(error instanceof Error ? error.message:'ביטול ההקפאה נכשל. יש לרענן ולנסות שוב.');}finally{setBusy(false);}
      }}>{busy ? 'שומר…':'ביטול הקפאה — מנהל בלבד'}</button>
    </div>}
    {message && <p role="status" className="mt-2">{message}</p>}
  </section>;
}
