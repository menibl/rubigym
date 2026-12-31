import {useEffect, useState, useSyncExternalStore} from 'react';
import {connectionRecovery} from '../data/connectionRecovery';

export function ConnectionRecoveryNotice(){
  const state=useSyncExternalStore(connectionRecovery.subscribe,connectionRecovery.getSnapshot,connectionRecovery.getSnapshot);
  const [persistent,setPersistent]=useState(false);
  useEffect(()=>{
    if(!state.delayed || state.problem){setPersistent(false);return;}
    const timer=window.setTimeout(()=>setPersistent(true),5000);
    return ()=>window.clearTimeout(timer);
  },[state.delayed,state.problem]);
  if(!state.problem)return state.delayed && persistent?
    <aside className="sync-status" dir="rtl">
      <span role="status">הסנכרון מתעכב. הנתונים עשויים להיות לא מעודכנים.</span>
      <button type="button" onClick={()=>connectionRecovery.dismiss()}>סגירה</button>
    </aside>:null;
  return <aside className="connection-recovery" dir="rtl" aria-label="עדכון וחיבור לאפליקציה">
    <strong>לא התקבלה תשובה מהאתר</strong>
    <p role="status">ייתכן שהפעולה נקלטה. בדקו את מצב השמירה או התשלום לפני ניסיון נוסף.</p>
    {state.diagnostic?.operation==='SMS_CODE_REQUEST' && <p>ייתכן שקוד כבר נשלח. בדיקת החיבור והרענון לא ישלחו SMS נוסף.</p>}
    {state.probe==='reachable' && <p role="status">האתר נגיש כעת. הפעולה שנכשלה לא נשלחה שוב; זו אינה בדיקת אישור תשלום או כניסה.</p>}
    {state.probe==='failed' && <p role="status">בדיקת החיבור לא הצליחה. נסו רשת אחרת או פנו למנהל עם פרטי התקלה.</p>}
    {state.blocked && <p role="alert">הרענון נחסם כדי לשמור על העריכה או בקשת התשלום. השלימו או סגרו את המסך הנוכחי ובדקו את מצב התשלום לפני רענון.</p>}
    <div className="connection-recovery-actions">
      {state.problem && <button type="button" disabled={state.probe==='checking'} onClick={()=>void connectionRecovery.probe()}>{state.probe==='checking' ? 'בודק חיבור…':'בדיקת חיבור בלבד'}</button>}
      <button type="button" onClick={()=>connectionRecovery.reload()}>טעינה מחדש בטוחה</button>
      <button type="button" onClick={()=>connectionRecovery.dismiss()}>סגירה</button>
    </div>
    {state.diagnostic && <details><summary>פרטי תקלה למנהל — ללא פרטים אישיים</summary><pre>{JSON.stringify(state.diagnostic,null,2)}</pre></details>}
  </aside>;
}
