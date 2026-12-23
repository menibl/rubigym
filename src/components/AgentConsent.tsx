import {localClient,grokClients,museClient} from '../../shared/agent-client.js';
import React, {useState,useEffect,useRef} from 'react';

type PersonalDay={title:string;exercises:{name:string;sets:number;reps:string;rest_seconds:number}[]};
function PersonalReview({details}:{details:Record<string,unknown>}){
  return <section className="space-y-3 break-words">
    <p>מזהה מתאמן: <bdi>{String(details.member_id)}</bdi></p>
    <h3 className="font-bold">{String(details.title)}</h3>
    <p>מטרה: {String(details.goal)}</p>
    <p>{String(details.weeks)} שבועות · {String(details.sessions_per_week)} אימונים בשבוע</p>
    {(details.workouts as PersonalDay[]).map((day,i)=><section key={i} className="rounded-xl border border-slate-600 p-3">
      <h4 className="text-amber-300">אימון {i+1} · {day.title}</h4>
      <ol>{day.exercises.map((e,j)=><li className="py-2" key={j}>
        <bdi>{e.name}</bdi> · {e.sets} סטים · <bdi>{e.reps}</bdi> חזרות · {e.rest_seconds} שניות מנוחה
      </li>)}</ol>
    </section>)}
  </section>;
}

function ManagerReview({userId,remote,review}:{userId:string;remote:string;review:string}){
  const [data,setData]=useState<{label:string;summary:string;details:Record<string,unknown>;confirm:string}>();
  const [message,setMessage]=useState('בודקים את הבקשה…');
  const busy=useRef(false);
  async function send(confirm?:string){
    if(confirm&&busy.current)return;
    if(confirm){busy.current=true;setData(undefined);setMessage('שומרים…');}
    try{
      const response=await fetch('/api/team-consent?remote='+encodeURIComponent(remote),{
        method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({userId,review,confirm,action:confirm?'applyEdit':'inspectEdit'})});
      if(!response.ok)throw Error();
      const result=await response.json();
      if(confirm){
        if(!result.saved)throw Error();
        setMessage('השינוי נשמר במערכת. '+(result.status||''));
      }else if(!busy.current&&result.confirm)setData(result);
    }catch{setMessage('לא ניתן לאמת את השמירה. בדקו את הנתונים לפני הכנת בקשה חדשה.');}
  }
  useEffect(()=>{void send();},[]);
  const labels:Record<string,string>={member:'מתאמן',date:'תאריך',time:'שעה',kind:'סוג',action:'פעולה',newTime:'שעה חדשה',capacity:'תפוסה',title:'כותרת',content:'הודעה',exercises:'תרגילים',meals:'ארוחות',calories:'קלוריות',protein:'חלבון',carbs:'פחמימות',fat:'שומן'};
  return <section dir="rtl" className="space-y-3 rounded-xl border border-amber-400 p-4 text-white bg-slate-950">
    <h2>אישור מנהל · {window.location.hostname==='balywellness.com'?'שינוי בנתוני המועדון בפועל':'סביבת בדיקה'}</h2>
    <p>בדקו את הפרטים לפני האישור. הקישור תקף לחמש דקות בלבד. יציאה ללא אישור אינה מבצעת שינוי.</p>
    {!data?<p role="status">{message}</p>:<>
      <strong>{data.label}</strong><p>{data.summary}</p>
      {Array.isArray(data.details.workouts)?<PersonalReview details={data.details}/>:
        Object.entries(data.details).map(([k,v])=><p className="whitespace-pre-wrap break-words" key={k}>{labels[k]||k}: <bdi>{Array.isArray(v)?v.join(' · '):k==='action'&&v==='CANCEL'?'ביטול הרשמה':k==='action'&&v==='BOOK'?'הרשמה':String(v)}</bdi></p>)}
      <button className="bg-amber-300 text-black rounded-xl p-3" onClick={()=>send(data.confirm)}>אישור וביצוע השינוי</button>
    </>}
    <a href="/" className="block underline">חזרה ללא פעולה נוספת</a>
  </section>;
}

export function AgentConsent({userId,name}:{userId:string;name:string}) {
  const request=new URLSearchParams(window.location.search).get('request');
  const remote=new URLSearchParams(window.location.search).get('remote');
  const editing=remote?.startsWith('preview-manager-edit-');
  const review=new URLSearchParams(window.location.search).get('review');
  const staffAgent=/^preview-(manager-edit|manager|coach|calendar_viewer)-(dot|claude|muse|grok|local|other)$/.exec(remote||'')?.[2];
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
        credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,userId,request,managerEdit:editing,renewable:state?.renewable===true,booking:state?.booking===true})});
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
  useEffect(()=>{if(!editing||!review)void send('status');},[]);
  if(editing&&review&&remote)return <ManagerReview userId={userId} review={review} remote={remote}/>;
  return <section dir="rtl" className="rounded-2xl border border-amber-400 p-4 space-y-3">
    <h2 className="font-bold">BALY Connect · {name}</h2>
    {error ? <div role="alert">{error} <a href="/" className="underline">חזרה לדף הבית</a>
      <button type="button" className="p-3" disabled={busy} onClick={()=>send('status')}>בדיקת מצב בלבד</button></div> :
      !state ? <p>בודקים את הבקשה…</p> : <>
        {state.pending ? <>
          {remote?.startsWith('preview-')?<p>האם לאפשר ל־{staffAgent==='dot'||!staffAgent?'ChatGPT':staffAgent} {editing?'קריאה והכנת עריכות באישור נפרד באתר: הרשמות וביטולים, לוח, תוכניות אימון ותזונה והודעות מועדון. ללא כספים או מחיקות':'קריאה בלבד'} {state.renewable?'עד 90 יום, גם אחרי יציאה מהאתר, עם חידוש אוטומטי בסוכן תומך':'למשך 15 דקות'}? {remote==='preview-trainee'?'תוכניות האימון המאושרות שלך':remote.startsWith('preview-manager')?'לוח, רשימות נרשמים וממתינים, מנויים ומשפחות':'לוח ורשימות נרשמים וממתינים'}</p>:<p>האם לאפשר ל־{state.agent==='muse'?'Muse של Meta':state.agent==='groklocal'?'Grok במחשב זה':state.agent==='grokbot'?'Grok Bot / Cursor':state.agent==='grok'?'Grok Web':state.agent==='local'?'סוכן מקומי במחשב זה':state.agent==='claude'?'Claude':'ChatGPT'} לקרוא את המנוי והתוקף, ההרשמות וההמתנות הקרובות, יתרות אימונים ולוח המועדון {state.renewable||remote?.startsWith('two-')?'עד 90 יום, גם לאחר יציאה מהאתר, בחידוש אוטומטי בסוכן תומך':'למשך 15 דקות'}?</p>}
          {(state.agent==='local'||state.agent==='other')&&<p>זהות היישום המקומי אינה מאומתת. אשרו רק אם הפעלתם אותו בעצמכם במחשב הזה. חיבור חדש מחליף את הסוכן המקומי הקודם.</p>}
          {state.booking && <p>הסוכן יוכל גם לרשום ולבטל אימונים קבוצתיים ו־Open Gym ללא אישור נוסף באתר. ייתכנו כניסה להמתנה, ניצול כרטיסייה או נקודה בביטול מאוחר.</p>}
          {(remote?.startsWith('one-')||remote?.startsWith('two-'))&&<p>הסוכן יוכל לקרוא את קטלוג המסלולים ולהכין טיוטות רכישה והקפאה. בחשבון ראש משפחה הוא יראה גם שמות בני משפחה משויכים, מסלולים ותוקף.</p>}
          <p>אין הרשאה לשינוי מנוי או לתשלום ללא אישור באתר.</p>
          <p>אשרו רק אם התחלתם את החיבור בעצמכם. אישור יחליף חיבור קודם. לניתוק חזרו אל <a className="underline" href={remote?'/?connect=agent&remote='+encodeURIComponent(remote):'/?connect=agent'}>ניהול החיבור</a>.</p>
          <button disabled={busy} className="rounded-xl bg-amber-300 text-black p-3" onClick={()=>send('approve')}>{editing?'אישור חיבור מנהל לעריכה':state.booking?'אישור קריאה, הרשמה וביטול אימונים':'אישור קריאה בלבד'}</button>
          <button disabled={busy} className="p-3" onClick={()=>send('cancel')}>ביטול</button>
        </> : <p>{state.active?(editing?'חיבור מנהל לעריכה פעיל.':state.booking?'חיבור פעיל עם הרשמה וביטול אימונים.':'קיים חיבור לקריאה בלבד.'):'אין חיבור פעיל.'} {request?'הבקשה אינה בתוקף.':''}</p>}
        {state.active && <button disabled={busy} className="border rounded-xl p-3" onClick={()=>send('revoke')}>ניתוק מיידי</button>}
      </>}
  </section>;
}
