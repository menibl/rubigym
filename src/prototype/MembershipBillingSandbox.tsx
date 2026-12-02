import React, {useState} from 'react';
import {createMembershipBillingSandbox, requestSandboxFreeze, requestSandboxCancellation, runSandboxBilling, advanceSandboxInstallment} from '../../shared/membership-billing-sandbox.js';
import {RecurringScheduleSandbox} from './RecurringScheduleSandbox';

const money = (amount:number) => `₪${(amount/100).toFixed(2)}`;
const storageKey = 'baly-fictional-billing-sandbox-v1';
const fresh = () => createMembershipBillingSandbox('family',true);
const load = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if(saved?.version==='membership-billing-sandbox-v1' && saved.fixtureOnly===true && saved.payerId && saved.provider?.kind==='IN_MEMORY_MOCK' && saved.provider.nextChargeDate && saved.provider.recurringDay)return saved as ReturnType<typeof fresh>;
  }catch{/* Damaged fictional storage never falls back to application data. */}
  return fresh();
};

export function MembershipBillingSandbox(){
  const [state,setState]=useState(load);
  const [memberId,setMemberId]=useState('fixture-a');
  const [kind,setKind]=useState(()=>state.members.length>1 ? 'family':'individual');
  const [paid,setPaid]=useState(()=>state.evidence[0]?.status==='PAID');
  const [error,setError]=useState('');
  const [noticeMemberId,setNoticeMemberId]=useState('fixture-a');
  const noticeMember=state.members.find(member=>member.id===noticeMemberId) || state.members[0];
  const memberMessages=state.messages.filter(message=>message.receiverRole==='TRAINEE' && message.receiverId===noticeMember.id);
  const managerMessages=state.messages.filter(message=>message.receiverRole==='MANAGER');
  const change=(action:()=>ReturnType<typeof fresh>)=>{
    try{
      const next=action();setState(next);setError('');
      try{sessionStorage.setItem(storageKey,JSON.stringify(next));}catch{/* In-memory demonstration still works. */}
    }catch(cause){setError(cause instanceof Error ? cause.message:'פעולת הדמה לא הושלמה.');}
  };
  return <main className="billing-sandbox" dir="rtl">
    <header><h1>בדיקת קיזוז, הקפאה וביטול</h1><p className="sandbox-warning">ספק מדומה ונתונים בדיוניים בלבד. אין חיבור לרווחית, אין חיובים ואין SMS.</p>
      <p>זו הכנה לבדיקת המנגנון — לא הפעלה בחשבונות המועדון. הפעלה אמיתית חסומה עד לאישור התנהגות ה־API מרווחית.</p></header>
    <section aria-label="הגדרת תרחיש"><h2>תרחיש חדש</h2><div className="sandbox-controls">
      <label>סוג הוראה<select value={kind} onChange={event=>setKind(event.target.value)}><option value="family">משפחתית — 3 מתאמנים</option><option value="individual">אישית</option></select></label>
      <label><input type="checkbox" checked={paid} onChange={event=>setPaid(event.target.checked)}/>דצמבר כבר שולם ואומת בהדמיה</label>
      <button type="button" onClick={()=>{setMemberId('fixture-a');change(()=>createMembershipBillingSandbox(kind,paid));}}>איפוס נתוני הדמה ופתיחת תרחיש</button>
    </div><p>בהוראה אישית: ₪450. במשפחתית: ₪1,152 — חלקים של ₪450, ₪280 ו־₪422.</p></section>
    <section aria-label="פעולות הקפאה וביטול"><h2>בחירת פעולות</h2><div className="sandbox-controls">
      <label>מתאמן<select value={memberId} onChange={event=>setMemberId(event.target.value)}>{state.members.map(member=><option key={member.id} value={member.id}>{member.name} — {money(member.amountCents)}</option>)}</select></label>
      <button type="button" onClick={()=>change(()=>requestSandboxFreeze(state,memberId,'2026-12',`freeze-${memberId}-december`))}>הקפאה לחודש דצמבר 2026</button>
      <button type="button" onClick={()=>change(()=>requestSandboxCancellation(state,memberId,'2027-01-01',`cancel-${memberId}-january`))}>ביטול מ־1/1/2027 לאחר הודעה מוקדמת</button>
    </div><p>אם דצמבר שולם — הקיזוז בינואר; אם אומת שלא נגבה — ההפחתה בדצמבר. אפשר להוסיף פעולות לכמה בני משפחה לפני הרצת ההתאמה.</p></section>
    <section aria-label="הפעלת שעון הבדיקה"><h2>מחזור הבא לבדיקה: {state.nextMonth}</h2><strong>סכום הוראת הדמה כעת: {money(state.provider.amountCents)}</strong>
      <p>מועד החיוב הבא אצל ספק הדמה: {state.provider.nextChargeDate}. כשכל החיוב מקוזז, מזיזים את המועד בחודש ולא שולחים סכום אפס.</p>
      <div className="sandbox-controls">
        <button type="button" onClick={()=>change(()=>runSandboxBilling(state))}>הרצת התאמה ואימות מול ספק מדומה</button>
        <button type="button" onClick={()=>change(()=>runSandboxBilling(state,{loseResponse:true}))}>דימוי עדכון שנקלט אך תשובתו אבדה</button>
        <button type="button" onClick={()=>change(()=>runSandboxBilling(state,{reject:true}))}>דימוי דחיית עדכון</button>
        <button type="button" className="sandbox-complete" onClick={()=>change(()=>advanceSandboxInstallment(state))}>השלמת מחזור מדומה והתקדמות לחודש הבא</button>
        <button type="button" onClick={()=>change(()=>JSON.parse(JSON.stringify(state)))}>טעינה מחדש מיומן הדמה</button>
      </div><p>הסכום הבא מוחזר רק לאחר השלמת המחזור המדומה והרצת ההתאמה לחודש הבא. אין תזמון או פעולה ברקע מול ספק אמיתי.</p>
      {state.review && <p role="status" className="sandbox-warning">מצב לבדיקת מנהל: {state.review}</p>}
      {error && <p role="alert" className="sandbox-warning">{error}</p>}
      <p>עדכוני ספק מדומים: {state.provider.writeCount}. בלחיצה חוזרת על אותה התאמה לא נוצר עדכון נוסף.</p>
    </section>
    <section aria-label="פירוט מחזורים"><h2>היסטוריית דמה ופירוט לכל בן משפחה</h2>{state.debits.length===0 ? <p>טרם הושלם מחזור מדומה.</p>:state.debits.map(debit=><article key={debit.id}>
      <h3>{debit.month} — {money(debit.amountCents)} — {debit.status==='MOCK_PAID' ? 'תשלום מדומה':debit.status==='SKIPPED' ? 'דילוג מדומה ללא חיוב':'הוראת דמה מבוטלת'}</h3>
      {debit.allocations.map(part=><p key={part.memberId}>{state.members.find(member=>member.id===part.memberId)?.name}: {money(part.amountCents)}</p>)}
    </article>)}</section>
    <section aria-label="הודעות למתאמן מדומה"><h2>הודעות למתאמן — הדמיה</h2>
      <div className="sandbox-controls"><label>צפייה בהודעות מתאמן<select value={noticeMember.id} onChange={event=>setNoticeMemberId(event.target.value)}>{state.members.map(member=><option key={member.id} value={member.id}>{member.name}{member.id===state.payerId ? ' — משלם ראשי':''}</option>)}</select></label></div>
      <p>היסטוריית הודעות דמה בלבד. אישור דילוג או הפחתה מופיע רק אחרי אימות עדכון הספק; סכום משפחתי מלא מוצג רק למשלם הראשי ולמנהל.</p>
      <div role="log" aria-label="הודעות מתאמן מדומות" aria-live="polite">{memberMessages.length===0 ? <p>אין הודעות למתאמן בבחירה זו.</p>:memberMessages.map(message=><article key={message.id}>{message.content}</article>)}</div>
    </section>
    <section aria-label="צ׳אט מנהל מדומה"><h2>צ׳אט מנהל — הדמיה</h2><p>ההודעות מופיעות כאן בלבד, לא בצ׳אט האמיתי ולא ב־SMS.</p>
      <div role="log" aria-label="הודעות מנהל מדומות" aria-live="polite">{managerMessages.length===0 ? <p>הודעות יוצגו לאחר בחירת הקפאה או ביטול.</p>:managerMessages.map(message=><article key={message.id}>{message.content}</article>)}</div>
    </section>
    <RecurringScheduleSandbox/>
  </main>;
}
