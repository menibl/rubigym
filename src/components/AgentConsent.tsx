import {localClient,grokClients,museClient} from '../../shared/agent-client.js';
import React, {useState,useEffect,useRef} from 'react';

export function AgentConsent({userId,name}:{userId:string;name:string}) {
  const request=new URLSearchParams(window.location.search).get('request');
  const remote=new URLSearchParams(window.location.search).get('remote');
  const staffAgent=/^preview-(manager|coach|calendar_viewer)-(dot|claude|muse|grok|local|other)$/.exec(remote||'')?.[2];
  const [state,setState]=useState<{renewable?:boolean;agent?:string;active:boolean;pending?:boolean;booking?:boolean}>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const submitting=useRef(false);
  async function send(action:string) {
    const mutation=action!=='status';
    if(mutation && submitting.current) return;
    if(mutation) submitting.current=true;
    let redirecting=false;
    setError('');
    setBusy(true);
    try {
      const response=await fetch(remote?.startsWith('preview-')?'/api/team-consent?remote='+encodeURIComponent(remote):remote?'/api/remote-consent?remote='+encodeURIComponent(remote):'/api/connect-read',{method:'POST',cache:'no-store',redirect:'error',
        credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,userId,request,renewable:state?.renewable===true,booking:state?.booking===true})});
      if(!response.ok){
        const reason=(await response.json().catch(()=>null))?.reason;
        if(reason==='restart')return setError('בקשת החיבור פגה או לא נמצאה. פתחו בקשה חדשה מהסוכן ואשרו בתוך חמש דקות.');
        if(reason==='permission')return setError('אין לחשבון זה הרשאה מתאימה לסוכן שנבחר. בדקו את סוג החיבור מול מנהל המועדון.');
        throw Error();
      }
      const data=await response.json();
      if(data.next) {
        const next=new URL(data.next);
        if(staffAgent){
          if(state?.agent!==staffAgent||next.username||next.password||next.hash)throw Error();
          const callback=next.origin+next.pathname;
          const valid=(staffAgent==='local'||staffAgent==='other')?localClient(callback):staffAgent==='grok'?grokClients.some(c=>c.redirect===callback):
            callback===(staffAgent==='muse'?museClient.redirect:staffAgent==='claude'?'https://claude.ai/api/mcp/auth_callback':'https://chatgpt.com/connector_platform_oauth_redirect');
          if(!valid)throw Error();
        }else if(state?.agent==='muse'){
          if(remote!=='two-muse'||next.origin+next.pathname!==museClient.redirect||next.username||next.password||next.hash)throw Error();
        }else if(state && grokClients.some(c=>c.agent===state.agent)){
          const expected=grokClients.find(c=>c.agent===state.agent)?.redirect;
          if(remote!=='two-'+state.agent||next.origin+next.pathname!==expected||next.username||next.password||next.hash)throw Error();
        }else if(remote==='two-local' && state?.agent==='local'){
          if(!localClient(next.origin+next.pathname)||next.username||next.password||next.hash)throw Error();
        }else if(remote && state?.agent==='claude'){
          if(next.origin!=='https://claude.ai'||next.pathname!=='/api/mcp/auth_callback') throw Error();
        } else if(next.origin!=='https://chatgpt.com'||next.pathname!=='/connector_platform_oauth_redirect') throw Error();
        window.location.assign(next.href);
        redirecting=true;
        return;
      }
      if(typeof data.active!=='boolean') throw Error();
      setState(data);
    } catch { setError('לא ניתן לאמת את החיבור. בדקו את החשבון ואת כתובת השרת במסך BALY Connect.'); }
    finally {
      if(mutation && !redirecting) submitting.current=false;
      if(!submitting.current) setBusy(false);
    }
  }
  useEffect(()=>{void send('status');},[]);
  return <section dir="rtl" className="rounded-2xl border border-amber-400 p-4 space-y-3">
    <h2 className="font-bold">BALY Connect · {name}</h2>
    {error ? <div role="alert">{error} <a href="/" className="underline">חזרה לדף הבית</a>
      <button type="button" className="p-3" disabled={busy} onClick={()=>send('status')}>בדיקת מצב בלבד</button></div> :
      !state ? <p>בודקים את הבקשה…</p> : <>
        {state.pending ? <>
          {remote?.startsWith('preview-')?<p>האם לאפשר ל־{staffAgent==='dot'||!staffAgent?'ChatGPT':staffAgent} קריאה בלבד {state.renewable?'עד 90 יום, גם אחרי יציאה מהאתר, עם חידוש אוטומטי בסוכן תומך':'למשך 15 דקות'}? {remote==='preview-trainee'?'תוכניות האימון המאושרות שלך':remote.startsWith('preview-manager')?'לוח, רשימות נרשמים וממתינים, מנויים ומשפחות':'לוח ורשימות נרשמים וממתינים'}</p>:<p>האם לאפשר ל־{state.agent==='muse'?'Muse של Meta':state.agent==='groklocal'?'Grok במחשב זה':state.agent==='grokbot'?'Grok Bot / Cursor':state.agent==='grok'?'Grok Web':state.agent==='local'?'סוכן מקומי במחשב זה':state.agent==='claude'?'Claude':'ChatGPT'} לקרוא את המנוי והתוקף, ההרשמות וההמתנות הקרובות, יתרות אימונים ולוח המועדון {state.renewable||remote?.startsWith('two-')?'עד 90 יום, גם לאחר יציאה מהאתר, בחידוש אוטומטי בסוכן תומך':'למשך 15 דקות'}?</p>}
          {(state.agent==='local'||state.agent==='other')&&<p>זהות היישום המקומי אינה מאומתת. אשרו רק אם הפעלתם אותו בעצמכם במחשב הזה. חיבור חדש מחליף את הסוכן המקומי הקודם.</p>}
          {state.booking && <p>הסוכן יוכל גם לרשום ולבטל אימונים קבוצתיים ו־Open Gym ללא אישור נוסף באתר. ייתכנו כניסה להמתנה, ניצול כרטיסייה או נקודה בביטול מאוחר.</p>}
          {(remote?.startsWith('one-')||remote?.startsWith('two-'))&&<p>הסוכן יוכל לקרוא את קטלוג המסלולים ולהכין טיוטות רכישה והקפאה. בחשבון ראש משפחה הוא יראה גם שמות בני משפחה משויכים, מסלולים ותוקף.</p>}
          <p>אין הרשאה לשינוי מנוי או לתשלום ללא אישור באתר.</p>
          <p>אשרו רק אם התחלתם את החיבור בעצמכם. אישור יחליף חיבור קודם. לניתוק חזרו אל <a className="underline" href={remote?'/?connect=agent&remote='+encodeURIComponent(remote):'/?connect=agent'}>ניהול החיבור</a>.</p>
          <button disabled={busy} className="rounded-xl bg-amber-300 text-black p-3" onClick={()=>send('approve')}>{state.booking?'אישור קריאה, הרשמה וביטול אימונים':'אישור קריאה בלבד'}</button>
          <button disabled={busy} className="p-3" onClick={()=>send('cancel')}>ביטול</button>
        </> : <p>{state.active?(state.booking?'חיבור פעיל עם הרשמה וביטול אימונים.':'קיים חיבור לקריאה בלבד.'):'אין חיבור פעיל.'} {request?'הבקשה אינה בתוקף.':''}</p>}
        {state.active && <button disabled={busy} className="border rounded-xl p-3" onClick={()=>send('revoke')}>ניתוק מיידי</button>}
      </>}
  </section>;
}
