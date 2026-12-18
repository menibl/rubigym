import React, {useEffect,useState} from 'react';

export function ConnectPilot({userId}:{userId:string}) {
  const [code,setCode]=useState('');
  const [expires,setExpires]=useState<number|null>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function request(action:string) {
    setBusy(true);
    setError('');
    try {
      const response=await fetch('/api/connect-pilot/'+action,{
        method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action==='approve'?{confirmed:true,userId,code:code.trim()}:{})
      });
      if (!response.ok) throw Error();
      const data=await response.json();
      if (data.available===true) {
        setExpires(data.expires);
        setCode('');
      }
    } catch {
      setError('לא ניתן לאמת את מצב החיבור. בדקו שוב לפני פעולה נוספת.');
    } finally { setBusy(false); }
  }
  useEffect(()=>{ void request('status'); },[]);
  if (expires===undefined) return null;
  return <section className="rounded-2xl border border-amber-400 p-4 space-y-3" dir="rtl">
    <h2 className="font-bold">BALY Connect · פיילוט אישי</h2>
    <p>אישור לקריאה אחת של עד 20 הרשמות קרובות, כולל המתנה, ויתרת אימונים אישיים וזוגיים. ללא שינוי ביומן או תשלום.</p>
    {expires ? <>
      <p>האישור מסתיים אחרי קריאה אחת או בשעה {new Date(expires).toLocaleTimeString('he-IL')}, המוקדם מביניהם.</p>
      <button disabled={busy} onClick={()=>void request('status')}>בדיקת מצב</button>
      <button className="block border rounded-xl p-3" disabled={busy} onClick={()=>void request('revoke')}>ביטול ההרשאה</button>
    </> : <>
      <p>הדביקו רק קוד שהפקתם בעצמכם בסוכן המקומי. אין לאשר קוד שקיבלתם מאדם אחר.</p>
      <input className="w-full p-3 rounded-xl" dir="ltr" autoComplete="off" maxLength={64} aria-label="קוד צימוד" placeholder="קוד צימוד" value={code} onChange={e=>setCode(e.target.value)}/>
      <button className="block border rounded-xl p-3" disabled={busy||!/^[a-f0-9]{64}$/.test(code)} onClick={()=>void request('approve')}>אישור שיתוף חד־פעמי עם הסוכן</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
