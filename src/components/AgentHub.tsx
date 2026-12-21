import React,{useState} from 'react';

type Grant={agent:'dot'|'claude';booking:boolean;one?:boolean};
const labels={dot:'ChatGPT / Dot',claude:'Claude',grok:'Grok',other:'סוכן אחר'};
type Agent=keyof typeof labels;
export function setup({agent,booking,one}:Grant){
  const url='https://balywellness.com/agents/'+(one?'one-':booking?'actions-':'shared-')+agent+'/mcp';
  return {url,client:agent==='claude'?'baly-claude-pilot':'baly-chatgpt-pilot',scopes:booking?'baly.read baly.book':'baly.read'};
}

function CopyField({title,value}:{title:string;value:string}){
  const [message,set]=useState('');
  return <div><label>{title}
    <input className="block w-full rounded-lg bg-slate-800 p-3 text-white" readOnly dir="ltr" value={value} onFocus={e=>e.target.select()}/>
    </label><button type="button" className="p-2 text-amber-300" onClick={async()=>{
      try{await navigator.clipboard.writeText(value);set('הועתק');}catch{set('יש להעתיק מהשדה');}
    }}>{message||'העתקה'}</button>
  </div>;
}

export function AgentHub(){
  const [agent,choose]=useState<Agent>('dot');
  const [rows,setRows]=useState<Grant[]>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const preview=window.location.hostname==='menibl.github.io';
  async function refresh(){
    if(busy)return;
    setBusy(true);setError('');setRows(undefined);
    try{
      if(preview){setRows([{agent:'dot',booking:true,one:true},{agent:'claude',booking:true,one:true}]);return;}
      const res=await fetch('/api/my-agents',{cache:'no-store',redirect:'error'});
      const result=res.ok?await res.json():null;
      if(!Array.isArray(result))throw Error();
      setRows(result);
    }catch{setError('לא ניתן לבדוק הרשאות כרגע. נסו לרענן או פנו למועדון.');}
    finally{setBusy(false);}
  }
  const grant=rows?.find(r=>r.agent===agent);
  const config=grant && setup(grant);
  async function download(){
    try{
      const response=await fetch('./connect/baly-wellness/SKILL.md',{redirect:'error'});
      const skill=await response.text();
      if(!response.ok||!skill.startsWith('---'))throw Error();
      const instructions=config&&!preview?'\n\n## '+labels[agent]+'\nRemote MCP: '+config.url+'\nOAuth client ID: '+config.client+
        '\nScopes: '+config.scopes+'\nToken endpoint authentication: none. Sign in only on the BALY website.':'';
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([skill+instructions],{type:'text/markdown'}));
      a.download='SKILL.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }catch{setError('הורדת ההוראות נכשלה. נסו שוב.');}
  }
  return <details dir="rtl" className="mb-4 rounded-2xl border border-amber-400/40 bg-slate-950 p-4 text-white"
    onToggle={e=>{if(e.currentTarget.open)void refresh();}}>
    <summary className="cursor-pointer font-bold text-amber-300">חיבור לסוכן AI · BALY Connect 1</summary>
    <div className="mt-3 grid grid-cols-2 gap-2">{(Object.keys(labels) as Agent[]).map(id=>
      <button key={id} type="button" aria-pressed={agent===id} onClick={()=>choose(id)}
        className={'rounded-xl p-3 font-bold '+(agent===id?'bg-amber-300 text-black':'bg-slate-800 text-white')}>{labels[id]}</button>)}</div>
    <div key={agent} className="mt-4 space-y-3 text-sm">
      {preview&&<p>הדגמה בלבד · הרשאות לדוגמה, ללא חיבור לחשבון אמיתי.</p>}
      {agent==='grok'||agent==='other'?<p>חיבור ישיר ל־{labels[agent]} עדיין לא אומת. ההוראות לא מחברות את הסוכן לחשבון. אין להשתמש בהגדרות של סוכן אחר.</p>:
        busy?<p>בודקים הרשאות…</p>:!grant?rows&&<p>אין עדיין אישור ל־{labels[agent]}. בקשו ממנהל המועדון לאפשר חיבור לחשבון שלכם.</p>:<>
          <p>הרשאת המועדון: {grant.booking?'קריאה, הרשמה וביטול אימונים והכנת טיוטות':'קריאה בלבד'} · החיבור תקף ל־15 דקות לאחר אישור אישי. שינוי מנוי ותשלום באתר בלבד.</p>
          {grant.one&&<p>חיבור אישי ללא אישור מנהל. ראש משפחה יכול לבחור מסלולים גם לבני משפחה קיימים.</p>}
          {config&&<>
            {grant.one && !preview && <CopyField title="לסוכן שתומך בהגדרת MCP משיחה · העתקת כל ההגדרות יחד" value={'Connect BALY Connect 1 via Streamable HTTP MCP '+config.url+' using OAuth PKCE S256. Public client ID: '+config.client+'. Token auth: none. Scopes: '+config.scopes+'. Ask me to sign in on BALY. Never ask for codes or passwords in chat. If setup is unavailable, show manual steps.'}/>}
            <details><summary className="cursor-pointer font-bold text-amber-300">הגדרה ידנית</summary>
            <p>1. ב־{agent==='dot'?'ChatGPT פתחו Plugins ובחרו הוספת שרת MCP, אם זמינה בחשבון':'Claude פתחו Customize ← Connectors ← Add ← Custom ← Web'}. הזינו BALY Wellness והעתיקו את הכתובת.</p>
            {!preview&&<CopyField title="כתובת השרת" value={config.url}/>}
            <p>2. בחרו OAuth עם לקוח משלכם. השאירו את הסוד ריק ובחרו none אם נדרש.</p>
            <CopyField title="Client ID" value={config.client}/>
            <CopyField title="Scopes" value={config.scopes}/>
            <p>3. לחצו Connect, היכנסו לחשבון שלכם באתר BALY ואשרו את ההרשאות. אם הבקשה פגה, התחילו שוב מהסוכן.</p>
            </details>
            {!preview&&<><a className="inline-block rounded-xl bg-amber-300 p-3 font-bold text-black" target="_blank" rel="noopener noreferrer"
              href={agent==='dot'?'https://chatgpt.com/':'https://claude.ai/'}>פתיחת {labels[agent]}</a>
            {grant.one&&<a className="block underline" href={'/?connect=agent&remote=one-'+agent}>בדיקה וניתוק · BALY Connect 1</a>}
            <details><summary>ניהול חיבורים קודמים</summary>
            {['shared',...(grant.booking?['actions']:[])].map(mode=><a key={mode} className="block underline" href={'/?connect=agent&remote='+mode+'-'+agent}>בדיקה וניתוק · {mode==='shared'?'קריאה':'הרשמה וביטול'}</a>)}
            {agent==='dot'&&<a className="block underline" href="/?connect=agent">הפיילוט המקורי</a>}</details></>}
          </>}
        </>}
      {error&&<p role="alert">{error}</p>}
      <button type="button" className="rounded-xl border p-3" disabled={busy} onClick={download}>הורדת הוראות לסוכן (SKILL.md)</button>
      <button type="button" className="p-3 underline" disabled={busy} onClick={refresh}>רענון הרשאות</button>
    </div>
  </details>;
}
