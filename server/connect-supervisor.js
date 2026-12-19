import {fork} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readTool} from './connect-read.js';

const unavailable=(status=503)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const control=()=>readFile('/run/gymflow-controls/connect.json','utf8');

export function parseSwitch(raw) {
  try {
    const cfg=JSON.parse(raw);
    if (raw.length<=512 && cfg?.version===1 && cfg.enabled===true &&
        typeof cfg.trainee==='string' && /^[\w-]{1,120}$/.test(cfg.trainee) &&
        typeof cfg.generation==='string' && /^[\w-]{6,64}$/.test(cfg.generation)) return cfg;
  } catch { /* absent or malformed means disabled */ }
  return null;
}

export function createConnectSupervisor({read=control,spawn=fork,interval=1000,timeout=8000,
  origin='https://balywellness.com'}={}) {
  let active, failed, polling, sequence=0;
  const pending=new Map();

  function stop(instance, crash=false) {
    if (!instance || active!==instance) return;
    active=undefined;
    if (crash) {
      failed=instance.generation;
      console.warn('BALY Connect worker stopped. Operator re-enable required.');
    }
    clearInterval(instance.timer);
    for (const finish of pending.values()) finish(unavailable());
    if (!instance.child.killed) instance.child.kill('SIGKILL');
  }

  function refresh() {
    if (!polling) polling=(async()=>{
      let cfg;
      try { cfg=parseSwitch(await read()); } catch { cfg=null; }
      if (active && (active.generation!==cfg?.generation || active.id!==cfg?.trainee)) stop(active);
      return cfg;
    })().finally(()=>{polling=undefined;});
    return polling;
  }

  function send(instance,message) {
    if (instance!==active) return;
    try { instance.child.send(message,error=>{if(error) stop(instance,true);}); }
    catch { stop(instance,true); }
  }

  function start(cfg,store,club) {
    const child=spawn(new URL('./connect-child.js',import.meta.url),[],{
      env:{NODE_ENV:'production'},execArgv:['--max-old-space-size=64'],stdio:['ignore','ignore','ignore','ipc']
    });
    const id=cfg.trainee;
    const worker={child,id,club,generation:cfg.generation,timer:setInterval(refresh,interval)};
    worker.timer.unref();
    active=worker;
    for (const event of ['error','exit','disconnect']) child.once(event,()=>stop(worker,true));

    // Only narrow, fixed operations for the configured club and trainee.
    async function lookup({operation,session,name}) {
      if (operation==='account') {
        const account=await store.getAccount(club,id);
        return account?.user_id===id && account.role==='TRAINEE'?{user_id:id,role:'TRAINEE'}:null;
      }
      if (typeof session!=='string' || !/^[a-f0-9]{64}$/.test(session)) return null;
      const row=await store.getSession(session);
      if (row?.club_id!==club || row.user_id!==id || worker!==active) return null;
      if (operation==='session') return {club_id:club,user_id:id};
      if (operation==='projection') return readTool(store,club,id,name,Date.now());
      return null;
    }

    child.on('message',async message=>{
      if (active!==worker) return;
      try {
        if (message.query) {
          const value=await lookup(message);
          send(worker,{query:message.query,value});
          return;
        }
        await refresh();
        if (active!==worker) return;
        const {ticket,status,body,headers}=message;
        pending.get(ticket)?.(new Response(body||null,{status,headers}));
      } catch { stop(worker,true); }
    });
    return worker;
  }

  async function handle(req,env,getIdentity) {
    try {
      const url=new URL(req.url);
      if (url.origin!==origin || !['GET','POST'].includes(req.method)) return unavailable(404);
      const cfg=await refresh();
      if (!cfg) return unavailable(404);
      if (failed===cfg.generation || pending.size>=8) return unavailable();
      const club=env.CLUB_ID||'baly-wellness';
      if (active && active.club!==club) return unavailable();
      const body=req.method==='POST'?await req.text():undefined;
      if (body && Buffer.byteLength(body)>16384) return unavailable(413);
      const headers={};
      for (const key of ['origin','content-type','authorization']) {
        if (req.headers.has(key)) headers[key]=req.headers.get(key);
      }
      let identity;
      if (url.pathname==='/api/connect-read') {
        if (headers.origin!==origin || req.method!=='POST') return unavailable(404);
        const who=await getIdentity();
        if (who?.account?.role!=='TRAINEE' || who.account.user_id!==cfg.trainee ||
            who.session.club_id!==club || who.session.user_id!==cfg.trainee) return unavailable(404);
        identity={account:{role:'TRAINEE',user_id:cfg.trainee},
          session:{club_id:club,user_id:cfg.trainee,tokenHash:who.session.tokenHash}};
      } else if (req.headers.has('cookie')) headers.cookie='present';
      const latest=await refresh();
      if (latest?.generation!==cfg.generation || latest.trainee!==cfg.trainee ||
          failed===cfg.generation || pending.size>=8) return unavailable();
      const worker=active||start(cfg,env.STATE_STORE,club);
      const ticket=++sequence;
      return new Promise(resolve=>{
        const timer=setTimeout(()=>stop(worker,true),timeout);
        pending.set(ticket,response=>{
          pending.delete(ticket);
          clearTimeout(timer);
          resolve(response);
        });
        send(worker,{ticket,url:req.url,method:req.method,headers,body,identity,club,id:cfg.trainee,origin});
      });
    } catch { return unavailable(); }
  }
  return {handle,close:()=>stop(active),running:()=>!!active};
}
