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

function CopyPrompt({agent}: {agent: Agent}) {
  const [status, setStatus] = useState<'idle'|'copying'|'done'|'error'>('idle');
  async function copy() {
    setStatus('copying');
    try {
      await navigator.clipboard.writeText(connectionPrompt(agent));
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

function ConnectionPicker() {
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
    <ol className="list-decimal ps-5 leading-7">
      <li>העתק את הפרומפט.</li>
      <li>הדבק אותו בשיחה עם הסוכן שבחרת.</li>
    </ol>
    {preview && <p className="text-sm text-amber-200">תצוגה מקדימה · הפרומפט מפנה לאתר הפעיל.</p>}
    <CopyPrompt key={agent} agent={agent}/>
    {!preview && <details key={agent+'-manage'} className="text-sm">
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

export function AgentHub() {
  return <details dir="rtl" className="mb-4 rounded-2xl border border-amber-400/40 bg-slate-950 p-4 text-white">
    <summary className="cursor-pointer font-bold text-amber-300">חיבור לסוכן AI · BALY Connect</summary>
    <ConnectionPicker/>
  </details>;
}
