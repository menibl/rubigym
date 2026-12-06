import React,{useState} from 'react';
import {createRecurringScheduleSandbox,updateSandboxRecurringSchedule} from '../../shared/recurring-schedule-sandbox.js';

const key='baly-fictional-relative-schedule-v1';
const load=()=>{
  try{
    const state=JSON.parse(sessionStorage.getItem(key) || 'null');
    if(state?.version==='recurring-schedule-sandbox-v1' && state.fixtureOnly===true && state.provider?.kind==='IN_MEMORY_MOCK')return state as ReturnType<typeof createRecurringScheduleSandbox>;
  }catch{/* Fixture state only; never read application checkout storage. */}
  return createRecurringScheduleSandbox();
};

export function RecurringScheduleSandbox(){
  const [state,setState]=useState(load);
  const resume=state.journal.find(command=>command.stage==='DISPATCHED') || state.journal.at(-1);
  const [day,setDay]=useState(()=>resume?.intent.day ?? state.provider.day),[offset,setOffset]=useState(()=>resume?.intent.offsetMonths ?? 1);
  const [endDate,setEndDate]=useState(()=>resume?.intent.endDate || state.provider.endDate),[changeEnd,setChangeEnd]=useState(()=>Boolean(resume?.intent.endDate));
  const [requestId,setRequestId]=useState(()=>resume?.id || 'fixture-schedule-1'),[error,setError]=useState('');
  const save=(next:ReturnType<typeof createRecurringScheduleSandbox>)=>{
    setState(next);setError('');try{sessionStorage.setItem(key,JSON.stringify(next));}catch{/* Keep the fixture in memory. */}
  };
  const run=(loseResponse=false)=>{
    try{save(updateSandboxRecurringSchedule(state,{day,offsetMonths:offset,...(changeEnd ? {endDate}:{})},requestId,{loseResponse}));}
    catch(cause){setError(cause instanceof Error ? cause.message:'בדיקת המועד לא הושלמה.');}
  };
  return <section aria-label="מועד חיוב יחסי מדומה">
    <h2>הקדמה ודחייה ביחס למועד הבא אצל הספק</h2>
    <p>בדיקה נפרדת עם הוראת דמה בלבד. ההזזה מחושבת ממועד החיוב הבא הקיים, לא מהיום. שינוי כאן אינו מזיז את תרחיש הקיזוז למעלה או מנוי אמיתי.</p>
    <p><strong>מועד החיוב הבא אצל ספק הדמה: {state.provider.nextChargeDate}</strong><br/>סיום הוראת הדמה: {state.provider.endDate}. מספר תשלומים מוגדר: {state.provider.chargeCount} — אינו משתנה אוטומטית.</p>
    <div className="sandbox-controls">
      <label>יום בחודש (1–28)<input type="number" min={1} max={28} value={day} onChange={event=>setDay(Number(event.target.value))}/></label>
      <label>הזזה בחודשים (פלוס לדחייה, מינוס להקדמה)<input type="number" min={-999} max={999} value={offset} onChange={event=>setOffset(Number(event.target.value))}/></label>
      <label><input type="checkbox" checked={changeEnd} onChange={event=>setChangeEnd(event.target.checked)}/>עדכון תאריך סיום בדמה בלבד</label>
      {changeEnd && <label>תאריך סיום חדש<input type="date" value={endDate} onChange={event=>setEndDate(event.target.value)}/></label>}
      <label>מזהה פעולת הדמה<input value={requestId} onChange={event=>setRequestId(event.target.value)}/></label>
      <button type="button" onClick={()=>run()}>עדכון מועד ואימות מדומים</button>
      <button type="button" onClick={()=>run(true)}>דימוי אובדן תשובת שינוי המועד</button>
      <button type="button" onClick={()=>{if(state.journal.some(command=>command.stage==='DISPATCHED')){setError('יש לאמת קודם את הפעולה הממתינה.');return;}setRequestId(`fixture-schedule-${state.journal.length+1}`);setError('');}}>הכנת מזהה לפעולת דמה חדשה</button>
      <button type="button" onClick={()=>{save(createRecurringScheduleSandbox());setDay(1);setOffset(1);setEndDate('2027-10-01');setChangeEnd(false);setRequestId('fixture-schedule-1');}}>איפוס בדיקת המועדים ל־1/1/2027</button>
    </div>
    <p>דוגמאות מנקודת מוצא של 1/1/2027: יום 1 ודחייה של חודש נותנים 1/2/2027; יום 14 והקדמה של חודש נותנים 14/12/2026.</p>
    <p>מספר עדכוני מועד מדומים: {state.provider.writes}. חזרה עם אותו מזהה לא מפעילה שוב את ההזזה. לאחר אובדן תשובה יש להשאיר את אותם פרטים וללחוץ על אימות.</p>
    {state.review && <p role="status" className="sandbox-warning">מצב בדיקת המועד: {state.review}</p>}
    {error && <p role="alert" className="sandbox-warning">{error}</p>}
    {state.journal.map(command=><article key={command.id}><strong>{command.before.nextChargeDate} ← {command.after.nextChargeDate}</strong><p>מועד בסיס: {command.before.nextChargeDate}; יום {command.intent.day}; הזזה {command.intent.offsetMonths} חודשים; {command.stage==='CONFIRMED' ? 'אומת בדמה':command.stage==='REJECTED' ? 'נדחה בדמה':'ממתין לאימות בדמה'}.</p></article>)}
    <h3>צ׳אט מנהל — שינוי מועד מדומה</h3><div role="log" aria-label="הודעות שינוי מועד מדומות">{state.messages.map(message=><article key={message.id}>{message.content}</article>)}</div>
  </section>;
}
