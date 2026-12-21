import {createHash,randomUUID} from 'node:crypto';
import {createReadConnection} from './connect-read.js';
import {actionPilot} from './connect-actions.js';

// Separate from the legacy /mcp worker. One authorization flow per consent.
const statusError=reason=>Response.json({reason},{status:404,headers:{'Cache-Control':'no-store'}});
const flows=new Map();
const digest=value=>createHash('sha256').update(value).digest('hex');
const deny=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});

export async function sharedAgent(req,env,identity,link,consent){
  const url=new URL(req.url), origin=url.origin;
  if(origin!==env.BALY_REMOTE_PILOT_ORIGIN || env.BALY_SHARED_READ_ENABLED!=='true') return deny();
  const club=env.CLUB_ID||'baly-wellness',store=env.STATE_STORE;
  const unified=link==='unified'||link.startsWith('two-');
  let agent=link.split('-')[1];
  if(unified&&!consent)agent=url.searchParams.get('client_id')==='baly-claude-pilot'?'claude':'dot';
  const one=(unified||link.startsWith('one-')) && env.BALY_CONNECT_ONE==='true';
  const actions=one||link.startsWith('actions-');
  const prefix='/agents/'+(unified?'unified':link);
  const channel=()=>unified?'two-'+agent:link;
  // Only opaque codes and bearer tokens share an index. Consent and
  // revocation remain scoped to the individual platform and trainee.
  const key=(kind,value)=>JSON.stringify([origin,club,
    unified && (kind==='code'||kind==='token')?'unified':channel(),kind,digest(value||'')]);
  const now=Date.now();
  for(const [k,v] of flows) if(v.until<=now) flows.delete(k);
  const authorize=url.pathname===prefix+'/connect/authorize';
  const exchange=url.pathname===prefix+'/connect/token';
  const bearer=req.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  if(authorize && req.headers.has('authorization')) return deny();
  let flow,lookup,who,body,input;
  if(req.method==='POST'){
    body=await req.clone().text();
    if(Buffer.byteLength(body)>16384) return deny();
  }
  if(consent){
    if(req.method!=='POST'||req.headers.get('origin')!==origin) return deny();
    who=await identity();
    if(who?.account?.role!=='TRAINEE'||who.session.club_id!==club||who.account.user_id!==who.session.user_id) return deny();
    input=JSON.parse(body);
    if(input.userId!==who.account.user_id) return deny();
    lookup=key('pending',input.request);
    if(input.action==='review'||input.action==='revoke'||(!input.request && input.action==='status')) lookup=key('active',input.userId);
    req=new Request(origin+'/api/connect-read',{method:'POST',headers:req.headers,body});
  }else if(exchange) lookup=key('code',new URLSearchParams(body).get('code'));
  else if(bearer){
    const tokenKey=key('token',bearer);
    if(flows.has(tokenKey)) lookup=tokenKey;
  }
  if(lookup) flow=flows.get(lookup);
  if(unified && flow)agent=flow.agent;
  if(!flow){
    if(input?.action==='status'&&!input.request) return Response.json({active:false},{headers:{'Cache-Control':'no-store'}});
    if(input?.action==='status') return statusError('restart');
    if(consent||exchange) return deny();
    if(authorize && flows.size>=1000) return new Response(null,{status:429});
    flow={agent,handle:createReadConnection(Date.now,agent),nonce:randomUUID(),until:now+300000};
  }
  if(who){
    const id=who.account.user_id;
    if(one && input.request && ['status','approve','cancel'].includes(input.action)){
      if(!who.session.tokenHash || who.stateAccess?.user_exists===false)return deny();
      if(!flow.consentSession){
        if(input.action!=='status')return deny();
        flow.consentSession=who.session.tokenHash;
      }
      if(flow.consentSession!==who.session.tokenHash)return deny();
    }
    const grant=one?{booking:true,link:flow.nonce}:(await store.remotePermissions(club,id)).find(r=>r.agent===agent);
    if(input.action==='status' && (!grant || (actions && grant.booking!==true))) return statusError('permission');
    if(!grant || (actions && grant.booking!==true) || (flow.id && (flow.id!==id||flow.link!==grant.link))) return deny();
    flow.id=id;
    flow.link=grant.link;
  }
  const valid=async()=>!flow.id || one || (await store.remotePermissions(club,flow.id)).some(r=>r.agent===agent&&r.link===flow.link&&(!actions||r.booking===true));
  if(!await valid() || (lookup && flows.get(lookup)!==flow)) return deny();
  if(actions && authorize && !url.searchParams.get('scope')?.split(' ').includes('baly.book'))
    return Response.json({error:'invalid_scope',error_description:'Request baly.read and baly.book or use the read-only connector.'},{status:400});
  const live=()=>flow.until>Date.now() && flows.get(key('active',flow.id))===flow;
  if(input?.action==='review'){
    const summary=live() && who.session.tokenHash && flow.pilot?.review(input.key,who.session.tokenHash);
    if(summary?.change==='PURCHASE'){
      const state=await store.getClubState(club);
      if(!live()||!flow.pilot.checkReview(summary,state.payload))return deny();
    }
    return summary?Response.json(summary,{headers:{'Cache-Control':'private, no-store'}}):deny();
  }
  async function agentAction(name,session,args){
    if(!flow.id || !session || !live() || !await valid()) return null;
    flow.pilot??=actionPilot({club,id:flow.id,origin,live,one,store:{
      getClubState:()=>store.getClubState(club),
      changeCalendarBooking:(_,id,operation,revision)=>store.changeRemoteBooking(club,id,operation,revision,
        {agent,link:flow.link,live,...(one?{selfSession:session}:{})})
    }});
    const value=await flow.pilot.run(name,args,session);
    if(value?.status==='DRAFT_ONLY') return {...value,url:value.url+'&remote='+channel()};
    return value;
  }
  const response=await flow.handle(req,{STATE_STORE:store,CLUB_ID:club,BALY_MCP_MODE:'private-read',
    ...(unified?{consentChannel:channel()}:{}),
    ...(actions?{agentAction,one}:{}),
    BALY_CONNECT_TRAINEE_ID:flow.id||'pending',BALY_MCP_ORIGIN:origin,remotePrefix:prefix,sharedFlow:flow.nonce},async()=>who);
  if(!await valid() || (lookup && flows.get(lookup)!==flow)) return deny();
  if(authorize && !lookup && response.status===303){
    flows.set(key('pending',new URL(response.headers.get('location')).searchParams.get('request')),flow);
  }else if(consent && response.ok){
    const {next}=await response.clone().json();
    if(next){
      flows.delete(lookup);
      const code=new URL(next).searchParams.get('code');
      if(code){
        flow.until=now+60000;
        flows.set(key('code',code),flow);
      }
    }else if(JSON.parse(body).action==='revoke'){
      for(const [k,v] of flows) if(v===flow) flows.delete(k);
    }
  }else if(exchange && response.ok){
    const active=key('active',flow.id),previous=flows.get(active);
    if(previous) for(const [k,v] of flows) if(v===previous) flows.delete(k);
    flows.delete(lookup);
    flow.until=now+900000;
    flows.set(active,flow);
    flows.set(key('token',(await response.clone().json()).access_token),flow);
  }
  return response;
}
