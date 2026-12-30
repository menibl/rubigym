import React, {useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {grokAuto, museClient} from '../../shared/agent-client.js';

const labels = {
  dot: 'ChatGPT / Dot', claude: 'Claude', grok: 'Grok',
  muse: 'Muse · Meta', local: 'סוכן מקומי', other: 'סוכן אחר'
};
type Agent = keyof typeof labels;
const agents = Object.keys(labels) as Agent[];

export function connectionPrompt(agent: Agent) {
  const path = agent === 'grok' ? 'grok' : 'unified';
  const client = {
    dot: 'baly-chatgpt-pilot', claude: 'baly-claude-pilot', grok: grokAuto,
    muse: museClient.client, local: '', other: ''
  }[agent];
  return [
    'עזור לי לחבר את ' + labels[agent] + ' ל־BALY Wellness. השתמש בחיבור מתאים קיים אם יש, בלי למחוק חיבורים אחרים.',
    'Remote MCP (Streamable HTTP): https://balywellness.com/agents/' + path + '/mcp',
    'OAuth authorization code + PKCE S256. Scopes: baly.read baly.book. Use discovery and dynamic client registration (DCR) with your own registered callback.',
    client ? 'If DCR is unavailable, use public client ID ' + client + ' with token endpoint auth method none.' : 'Use only a supported callback. Do not impersonate another client.',
    'Use rotating refresh tokens securely for up to 90 days. Never expose tokens in chat.',
    'פתח לי את מסך ההזדהות והאישור באתר BALY בלבד. אל תבקש בצ׳אט סיסמה, קוד או פרטי תשלום.',
    'אם לא ניתן להוסיף חיבור מתוך השיחה, הסבר לי מה הצעד הבא בסוכן הזה. אל תציג חיבור כהצלחה ללא אימות.',
    'לאחר האישור בדוק את החיבור בקריאת המנוי שלי בלבד. אל תבצע הרשמה, ביטול, שינוי מנוי או תשלום.'
  ].join('\n');
}

type Staff='manager-edit'|'manager'|'coach'|'calendar_viewer';
const channel=(staff:Staff,agent:Agent)=>'preview-'+staff+'-'+agent;
export function staffPrompt(staff:Staff,agent:Agent,origin:string){
  const route=channel(staff,agent);
  return [
    staff==='manager-edit'?'צור חיבור BALY נפרד למנהל לקריאה והכנת שינויים. כל שינוי מחייב אישור אישי באתר. החזר קישור לאישור ואל תאשר בעצמך. אין כספים או מחיקות. אל תשנה חיבורים קיימים.':'צור חיבור צוות נפרד ל־BALY ב־'+labels[agent]+'. אל תשנה חיבורי מתאמנים. קריאה בלבד.',
    'Streamable HTTP MCP: '+origin+'/agents/'+route+'/mcp',
    'OAuth authorization code, PKCE S256, DCR or public client baly-'+route+', auth method none. Scope: baly.'+(staff==='manager-edit'?'manager.edit':staff+'.read'),
    agent==='other'||agent==='local'?'Only supported loopback callbacks are allowed. Never impersonate a different agent.':'Use only your own registered callback.',
    'Rotate refresh tokens securely for up to 90 days. Never expose secrets in chat.',
    'פתח את מסך האישור של BALY. אין לבקש סיסמאות או קודים בצ׳אט. לאחר האישור בדוק tools/list בלבד. אם אין תמיכה הסבר מה חסר.'
  ].join('\n');
}
function CopyPrompt({agent,staff}: {agent: Agent;staff?:Staff}) {
  const [status, setStatus] = useState<'idle'|'copying'|'done'|'error'>('idle');
  async function copy() {
    setStatus('copying');
    try {
      const origin=window.location.hostname==='home.balywellness.com'?'https://balywellness.com':window.location.origin;
      await navigator.clipboard.writeText(staff?staffPrompt(staff,agent,origin):connectionPrompt(agent));
      setStatus('done');
    } catch {
      setStatus('error');
    }
  }
  return <>
    <button type="button" onClick={copy} disabled={status==='copying'}
      className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-300 p-4 text-lg font-bold text-black">
      {status==='done' ? <Check aria-hidden size={20}/> : <Copy aria-hidden size={20}/>}
      <span aria-live="polite">{status==='done' ? 'הפרומפט הועתק' : 'העתק פרומפט'}</span>
    </button>
    {status==='error' && <p role="alert">ההעתקה נכשלה. אפשרו גישה ללוח בדפדפן ונסו שוב.</p>}
  </>;
}

const claudeInstall='https://claude.ai/customize/connectors?'+new URLSearchParams({
  modal:'add-custom-connector',connectorName:'BALY Wellness',connectorUrl:'https://balywellness.com/agents/unified/mcp'
});
function InstallMember({agent}:{agent:'dot'|'claude'}) {
  const claude=agent==='claude';
  const file=claude?'baly-wellness.plugin':'baly-chatgpt.zip';
  const download=(import.meta.env?.BASE_URL||'/')+'connect/'+file;
  const primary='block rounded-xl bg-amber-300 p-4 text-center font-bold text-black';
  return <>
    {claude?<a className={primary} href={claudeInstall} target="_blank" rel="noopener noreferrer">חיבור ישיר ל־Claude ↗</a>
      :<a className={primary} href={download} download={file}>הורדת תוסף ל־ChatGPT / Dot</a>}
    <ol className="list-decimal ps-5 leading-7">
      <li>{claude?'לחצו Add ואז Connect.':'במחשב פתחו Plugins ← Add ← Upload plugin ובחרו את קובץ ה־ZIP בלי לחלץ אותו.'}</li>
      <li>בחרו Connect, התחברו באתר BALY ואשרו גישה לחשבונכם בלבד.</li>
    </ol>
    <p className="text-sm">כבר מחוברים? אין צורך להתקין שוב. בדקו בשיחה חדשה: ״מה מצב המנוי שלי ב־BALY?״</p>
    <details key={agent}><summary className="cursor-pointer text-amber-200">אפשרויות נוספות ועזרה</summary>
      {claude&&<a className="block py-2 underline" href={download} download={file}>הורדת תוסף Claude להעלאה ב־Plugins ← Add ← Upload plugin</a>}
      <p className="my-3">ההתקנה תלויה בהרשאות החשבון. אם העלאה חסומה, פנו למנהל סביבת העבודה. העתקת הוראות לצ׳אט אינה מתקינה תוסף.</p>
      <CopyPrompt agent={agent}/>
    </details>
  </>;
}

function ConnectionPicker({staff}:{staff?:Staff}) {
  const [agent, choose] = useState<Agent>(() => {
    const initial = new URLSearchParams(window.location.search).get('agent');
    return agents.find(id => id===initial) ?? 'dot';
  });
  const preview = window.location.hostname==='menibl.github.io';
  return <div className="mt-4 space-y-4">
    <div role="group" aria-label="בחירת סוכן" className="grid grid-cols-2 gap-2">
      {agents.map(id => <button key={id} type="button" aria-pressed={agent===id} onClick={()=>choose(id)}
        className={'rounded-xl px-2 py-3 font-bold '+(agent===id?'bg-amber-300 text-black':'bg-slate-800 text-white')}>
        <bdi>{labels[id]}</bdi>
      </button>)}
    </div>
    {preview && <p className="text-sm text-amber-200">{staff?'הדגמה בלבד · אין שרת צוות ב־Pages.':'בדיקת ממשק בלבד · הקישורים והחבילות מתחברים לחשבון האמיתי באתר BALY.'}</p>}
    {!staff&&(agent==='dot'||agent==='claude')?<InstallMember key={agent} agent={agent}/>:<>
    <ol className="list-decimal ps-5 leading-7">
      <li>העתק את הפרומפט.</li>
      <li>הדבק אותו בשיחה עם הסוכן שבחרת.</li>
    </ol>
    <CopyPrompt key={agent} agent={agent} staff={staff}/>
    </>}
    {staff&&!preview&&<details><summary>ניהול וניתוק חיבורים</summary>
      <a href={'/?connect=agent&remote='+channel(staff,agent)}>בדיקה וניתוק · {labels[agent]}</a>
    </details>}
    {!staff&&!preview && <details key={agent+'-manage'} className="text-sm">
      <summary className="cursor-pointer text-slate-300">ניהול וניתוק חיבורים</summary>
      <div className="mt-2 grid gap-3 underline">
        {agent!=='other' && <a href={'?connect=agent&remote=two-'+agent}>בדיקה וניתוק · {labels[agent]}</a>}
        {agent==='other' && <a href="?connect=agent&remote=two-local">חיבור מקומי</a>}
        {agent==='grok' && <>
          <a href="?connect=agent&remote=two-grokbot">Grok Bot / Cursor</a>
          <a href="?connect=agent&remote=two-groklocal">Grok במחשב</a>
        </>}
        {(agent==='dot'||agent==='claude') && <>
          <a href={'?connect=agent&remote=one-'+agent}>BALY Connect 1</a>
          <a href={'?connect=agent&remote=shared-'+agent}>חיבור קודם · קריאה</a>
          <a href={'?connect=agent&remote=actions-'+agent}>חיבור קודם · הרשמה וביטול</a>
          {agent==='dot' && <a href="?connect=agent">הפיילוט המקורי</a>}
        </>}
      </div>
    </details>}
  </div>;
}

export function ConnectStart() {
  return <main dir="rtl" className="mx-auto max-w-lg space-y-5 px-5 py-10 text-white">
    <a href="./" className="text-amber-300">חזרה ל־BALY</a>
    <h1 className="text-3xl font-bold">BALY Connect</h1>
    <ConnectionPicker/>
  </main>;
}

export function AgentHub({staff}:{staff?:Staff}={}) {
  const [editing,setEditing]=useState(false);
  const available=staff==='manager';
  const selected=available&&editing?'manager-edit':staff;
  return <details dir="rtl" className="mb-4 rounded-2xl border border-amber-400/40 bg-slate-950 p-4 text-white">
    <summary className="cursor-pointer font-bold text-amber-300">חיבור לסוכן AI · BALY Connect{staff?' · '+(staff==='manager'?'מנהל':'מאמן')+(selected==='manager-edit'?' · עריכה באישור':' · קריאה בלבד'):''}</summary>
    {available&&<label><input type="checkbox" checked={editing} onChange={e=>setEditing(e.target.checked)}/> חיבור נפרד לעריכה באישור המנהל באתר · ללא כספים ומחיקות</label>}
    <ConnectionPicker key={selected} staff={selected}/>
  </details>;
}
