import React, {useState,useEffect,useRef} from 'react';

export function AgentConsent({userId,name}:{userId:string;name:string}) {
  const request=new URLSearchParams(window.location.search).get('request');
  const remote=new URLSearchParams(window.location.search).get('remote');
  const [state,setState]=useState<{agent?:string;active:boolean;pending?:boolean;booking?:boolean}>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState(false);
  const submitting=useRef(false);
  async function send(action:string) {
    const mutation=action!=='status';
    if(mutation && submitting.current) return;
    if(mutation) submitting.current=true;
    let redirecting=false;
    setBusy(true);
    try {
      const response=await fetch(remote?'/api/remote-consent?remote='+encodeURIComponent(remote):'/api/connect-read',{method:'POST',cache:'no-store',redirect:'error',
        credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,userId,request,booking:state?.booking===true})});
      if(!response.ok) throw Error();
      const data=await response.json();
      if(data.next) {
        const next=new URL(data.next);
        if(remote && state?.agent==='claude'){
          if(next.origin!=='https://claude.ai'||next.pathname!=='/api/mcp/auth_callback') throw Error();
        } else if(next.origin!=='https://chatgpt.com'||next.pathname!=='/connector_platform_oauth_redirect') throw Error();
        window.location.assign(next.href);
        redirecting=true;
        return;
      }
      if(typeof data.active!=='boolean') throw Error();
      setState(data);
    } catch { setError(true); }
    finally {
      if(mutation && !redirecting) submitting.current=false;
      if(!submitting.current) setBusy(false);
    }
  }
  useEffect(()=>{void send('status');},[]);
  return <section dir="rtl" className="rounded-2xl border border-amber-400 p-4 space-y-3">
    <h2 className="font-bold">BALY Connect · {name}</h2>
    {error ? <p role="alert">לא ניתן לאמת את החיבור. חזרו לחשבון ובדקו את מצב החיבור.</p> :
      !state ? <p>בודקים את הבקשה…</p> : <>
        {state.pending ? <>
          <p>האם לאפשר ל־{state.agent==='claude'?'Claude':'ChatGPT'} ולסוכנים המחוברים אליו לקרוא את המנוי והתוקף, ההרשמות וההמתנות הקרובות, יתרות אימונים ולוח המועדון למשך 15 דקות?</p>
          {state.booking && <p>הסוכן יוכל גם לרשום ולבטל אימונים קבוצתיים ו־Open Gym ללא אישור נוסף באתר. ייתכנו כניסה להמתנה, ניצול כרטיסייה או נקודה בביטול מאוחר.</p>}
          <p>אין הרשאה לשינוי מנוי או לתשלום.</p>
          <p>אשרו רק אם התחלתם את החיבור בעצמכם. אישור יחליף חיבור קודם. לניתוק חזרו אל <a className="underline" href={remote?'/?connect=agent&remote='+encodeURIComponent(remote):'/?connect=agent'}>ניהול החיבור</a>.</p>
          <button disabled={busy} className="rounded-xl bg-amber-300 text-black p-3" onClick={()=>send('approve')}>{state.booking?'אישור קריאה, הרשמה וביטול אימונים':'אישור קריאה בלבד'}</button>
          <button disabled={busy} className="p-3" onClick={()=>send('cancel')}>ביטול</button>
        </> : <p>{state.active?(state.booking?'חיבור פעיל עם הרשמה וביטול אימונים.':'קיים חיבור לקריאה בלבד.'):'אין חיבור פעיל.'} {request?'הבקשה אינה בתוקף.':''}</p>}
        {state.active && <button disabled={busy} className="border rounded-xl p-3" onClick={()=>send('revoke')}>ניתוק מיידי</button>}
      </>}
  </section>;
}
