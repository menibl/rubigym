import {privateRenewal} from './private-renewal.js';
import {actionPilot} from './connect-actions.js';
import {fork} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readTool} from './connect-read.js';

const unavailable=(status=503)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const control=()=>readFile('/run/gymflow-controls/connect.json','utf8');

const reasons=new Set(('duplicate client redirect resource response_type scope pkce_method challenge state state_size '+
  'grant_type missing_verifier verifier_format no_live_code binding expired code_mismatch pkce_mismatch '+
  'await_consent revoked pending no_pending invalid_or_expired_request cancelled approved_redirect issued '+
  'refresh_ok refresh_rejected session_or_account_changed content_type cookie_or_origin wrong_account no_session unavailable').split(' '));
const stages=new Map([['/connect/authorize','authorize'],['/api/connect-read','consent'],['/connect/token','token']]);

export function parseSwitch(raw) {
  try {
    const cfg=JSON.parse(raw);
    if (raw.length<=512 && cfg?.version===2 && cfg.enabled===true && cfg.trainee==='' &&
        typeof cfg.generation==='string' && /^[\w-]{6,64}$/.test(cfg.generation)) return cfg;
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

  async function manage(req,store,club,getIdentity) {
    const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
    const who=await getIdentity();
    if (who?.account?.role!=='MANAGER' || who.session.club_id!==club ||
        who.session.user_id!==who.account.user_id) return unavailable(403);
    let cfg;
    try { cfg=parseSwitch(await read()); } catch { cfg=null; }
    if (cfg?.version!==2) return reply({managed:false});
    const generation=cfg.generation;
    let row;
    if (req.method==='POST') {
      if (req.headers.get('origin')!==origin || req.headers.get('content-type')!=='application/json')
        return unavailable(403);
      const input=await req.json().catch(()=>null);
      if (!Number.isSafeInteger(input?.revision) || input.revision<0 || input.generation!==generation ||
          (input.trainee!==null && (typeof input.trainee!=='string'|| !/^[\w-]{1,120}$/.test(input.trainee))))
        return unavailable(400);
      const booking=input.booking===true;
      if(booking && (!input.trainee || !input.revision)) return unavailable(400);
      row=await store.setConnectAccess(club,generation,input.revision,input.trainee,who.account.user_id,booking);
      if (!row) return unavailable(409);
      stop(active);
      await polling;
      if (parseSwitch(await read())?.generation!==generation) return unavailable(409);
    } else row=await store.getConnectAccess(club);
    return reply({managed:true,generation,revision:row.revision,booking:row.generation===generation && row.booking===true,
      trainee:row.generation===generation?row.trainee:null});
  }

  function refresh(store,club) {
    if (!polling) polling=(async()=>{
      let cfg;
      try {
        cfg=parseSwitch(await read());
        if (cfg?.version===2) {
          const row=await store.getConnectAccess(club);
          cfg=row.generation===cfg.generation && row.trainee
            ? {trainee:row.trainee,generation:cfg.generation+':'+row.revision,booking:row.booking===true} : null;
        }
      } catch { cfg=null; }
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
    const worker={child,id,club,generation:cfg.generation,timer:setInterval(refresh,interval,store,club)};
    worker.timer.unref();
    active=worker;
    const renewal=store?.agents && privateRenewal(store.agents,club,origin,cfg);
    if(cfg.booking) worker.pilot=actionPilot({store,club,id,origin,live:()=>active===worker});
    for (const event of ['error','exit','disconnect']) child.once(event,()=>stop(worker,true));

    // Only narrow, fixed operations for the configured club and trainee.
    async function lookup({operation,session,name,args}) {
      if(renewal && operation==='renew')return renewal.renew(session,name);
      if(renewal && session?.startsWith?.('access:')){
        const grant=await renewal.access(session.slice(7));
        if(!grant || active!==worker)return null;
        if(operation==='access')return {booking:grant.booking,access_until:grant.access_until};
        if(operation==='projection')return readTool(store,club,id,name,Date.now());
        if(operation==='action' && grant.booking && worker.pilot){
          await refresh(store,club);
          if(active===worker)return worker.pilot.run(name,args,grant.grant_id,grant);
        }
        return null;
      }
      if (operation==='account') {
        const account=await store.getAccount(club,id);
        return account?.user_id===id && account.role==='TRAINEE'?{user_id:id,role:'TRAINEE'}:null;
      }
      if (typeof session!=='string' || !/^[a-f0-9]{64}$/.test(session)) return null;
      const row=await store.getSession(session);
      if (row?.club_id!==club || row.user_id!==id || worker!==active) return null;
      if (operation==='session') return {club_id:club,user_id:id};
      if(renewal && operation==='issue')return renewal.approve(session,name);
      if(renewal && operation==='status')return {booking:(await renewal.status())?.booking};
      if(renewal && operation==='revoke'){await renewal.revoke();return true;}
      if (operation==='action' && worker.pilot) {
        await refresh(store,club);
        if (active!==worker) return null;
        return worker.pilot.run(name,args,session);
      }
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
        await refresh(store,club);
        if (active!==worker) return;
        const {ticket,status,body,headers}=message;
        pending.get(ticket)?.(new Response(body||null,{status,headers}),message.reason);
      } catch { stop(worker,true); }
    });
    return worker;
  }

  async function handle(req,env,getIdentity) {
    const stage=stages.get(new URL(req.url).pathname);
    let operation='other';
    let reason;
    const response=await dispatch(req,env,getIdentity,value=>{reason=value;},value=>{operation=value;});
    if(stage==='authorize'){
      const requested=new URL(req.url).searchParams.get('scope');
      console.info('BALY Connect requested scope',requested==='baly.read'?'baly.read':
        ['baly.read baly.book','baly.book baly.read'].includes(requested)?'baly.read baly.book':'missing_or_other');
    }
    if(operation==='tools/list' && response.ok){
      const catalog=await response.clone().json().catch(()=>null);
      if(Array.isArray(catalog?.result?.tools)) console.info('BALY Connect tools returned',catalog.result.tools.length);
    }
    if (new URL(req.url).pathname==='/mcp') {
      const outcome=reason==='rpc_error'?'rpc_error':response.ok?'success':'failure';
      console.info('BALY Connect MCP',outcome,new Date().toISOString(),operation,response.status,
        req.headers.has('authorization')?'with_auth':'anonymous');
    }
    if (stage) console.info('BALY Connect auth',new Date().toISOString(),stage,response.status,
      reasons.has(reason)?reason:'unclassified');
    return response;
  }

  async function dispatch(req,env,getIdentity,trace,setOperation) {
    try {
      const url=new URL(req.url);
      if (url.origin!==origin || !['GET','POST'].includes(req.method)) return unavailable(404);
      const club=env.CLUB_ID||'baly-wellness';
      if (url.pathname==='/api/admin/connect-access') return await manage(req,env.STATE_STORE,club,getIdentity);
      const cfg=await refresh(env.STATE_STORE,club);
      if (!cfg) { trace('unavailable'); return unavailable(404); }
      if (failed===cfg.generation || pending.size>=8) return unavailable();
      if (active && active.club!==club) return unavailable();
      const body=req.method==='POST'?await req.text():undefined;
      if (body && Buffer.byteLength(body)>16384) return unavailable(413);
      if (url.pathname==='/mcp') {
        if (req.method==='GET') setOperation('stream_probe');
        else try {
          const method=JSON.parse(body)?.method;
          if (['initialize','notifications/initialized','tools/list','tools/call','ping',
            'resources/list','resources/templates/list','prompts/list'].includes(method)) setOperation(method);
        } catch { /* never log input */ }
      }
      const headers={};
      for (const key of ['origin','content-type','authorization']) {
        if (req.headers.has(key)) headers[key]=req.headers.get(key);
      }
      let identity;
      if (url.pathname==='/api/connect-read') {
        if (headers.origin!==origin || req.method!=='POST') return unavailable(404);
        const who=await getIdentity();
        if (who?.account?.role!=='TRAINEE' || who.account.user_id!==cfg.trainee ||
            who.session.club_id!==club || who.session.user_id!==cfg.trainee) {
          trace(who?'wrong_account':'no_session');
          return unavailable(404);
        }
        identity={account:{role:'TRAINEE',user_id:cfg.trainee},
          session:{club_id:club,user_id:cfg.trainee,tokenHash:who.session.tokenHash}};
        if (cfg.booking && headers['content-type']==='application/json') {
          const review=JSON.parse(body);
          if (review?.action==='review') {
            const grant=env.STATE_STORE.agents && await privateRenewal(env.STATE_STORE.agents,club,origin,cfg).status();
            const summary=active?.pilot?.review(review.key,grant?.grant_id??who.session.tokenHash);
            return summary?Response.json(summary,{headers:{'Cache-Control':'private, no-store'}}):unavailable(404);
          }
        }
      } else if (req.headers.has('cookie')) headers.cookie='present';
      const latest=await refresh(env.STATE_STORE,club);
      if (latest?.generation!==cfg.generation || latest.trainee!==cfg.trainee ||
          failed===cfg.generation || pending.size>=8) return unavailable();
      const worker=active||start(cfg,env.STATE_STORE,club);
      const ticket=++sequence;
      return new Promise(resolve=>{
        const timer=setTimeout(()=>stop(worker,true),timeout);
        pending.set(ticket,(response,reason)=>{
          trace(reason);
          pending.delete(ticket);
          clearTimeout(timer);
          resolve(response);
        });
        send(worker,{ticket,url:req.url,method:req.method,headers,body,identity,club,id:cfg.trainee,origin,actions:Boolean(worker.pilot),renewable:Boolean(env.STATE_STORE?.agents)});
      });
    } catch { return unavailable(); }
  }
  return {handle,close:()=>stop(active),running:()=>!!active};
}
