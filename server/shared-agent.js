import {localClient,grokClients,grokChannel,grokAuto,museClient} from '../shared/agent-client.js';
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
  const grok=link==='grok'||grokChannel(link);
  const unified=grok||link==='unified'||link.startsWith('two-');
  const durableStore=unified && store.agents;
  let durable,native;
  let agent=link.split('-')[1];
  if(unified&&!consent)agent=url.searchParams.get('client_id')==='baly-claude-pilot'?'claude':'dot';
  const one=(unified||link.startsWith('one-')) && env.BALY_CONNECT_ONE==='true';
  const actions=one||link.startsWith('actions-');
  const prefix='/agents/'+(grok?'grok':unified?'unified':link);
  const channel=()=>unified?'two-'+agent:link;
  // Only opaque codes and bearer tokens share an index. Consent and
  // revocation remain scoped to the individual platform and trainee.
  const key=(kind,value)=>JSON.stringify([origin,club,
    unified && (kind==='code'||kind==='token')?prefix:channel(),kind,digest(value||'')]);
  const now=Date.now();
  for(const [k,v] of flows) if(v.until<=now) flows.delete(k);
  const authorize=url.pathname===prefix+'/connect/authorize';
  const exchange=url.pathname===prefix+'/connect/token';
  const bearer=req.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  if(authorize && req.headers.has('authorization')) return deny();
  if(grok && authorize){
    const client=url.searchParams.get('client_id');
    const target=grokClients.find(c=>c.redirect===url.searchParams.get('redirect_uri'));
    if(!target || (client!==grokAuto && client!==target.client))return deny();
    // Bind code exchange to the exact client and redirect chosen here.
    native={...target,client};
    agent=native.agent;
  }else if(unified && authorize){
    const redirect=url.searchParams.get('redirect_uri'),client=localClient(redirect);
    if(url.searchParams.get('client_id')===museClient.client){
      native=museClient;
      agent=museClient.agent;
    }else if(client && client===url.searchParams.get('client_id')){
      native={client,redirect};
      agent='local';
    }
  }
  let flow,lookup,who,body,input;
  if(req.method==='POST'){
    body=await req.clone().text();
    if(Buffer.byteLength(body)>16384) return deny();
  }
  if(exchange && durableStore && req.method==='POST'){
    const p=new URLSearchParams(body);
    if(p.get('grant_type')==='refresh_token'){
      const json=(data,status)=>Response.json(data,{status,headers:{'Cache-Control':'no-store',Pragma:'no-cache'}});
      if(grok)env.agentTrace?.('refresh_request');
      const invalid=(label='refresh_rejected')=>{env.agentTrace?.(grok?label:'refresh_rejected');return json({error:'invalid_grant'},400);};
      const token=p.get('refresh_token'),client=p.get('client_id');
      if(grok!==(client===grokAuto||grokClients.some(c=>c.client===client)))return invalid('refresh_client');
      if(req.headers.has('cookie')||req.headers.has('authorization')||
        req.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded')return invalid('refresh_headers');
      if(new Set(p.keys()).size!==[...p.keys()].length||!client||!token||!/^[-\w]{43}$/.test(token))return invalid('refresh_format');
      if(p.has('resource')&&p.get('resource')!==origin+prefix+'/mcp')return invalid('refresh_resource');
      if(p.has('scope')&&!['baly.read baly.book','baly.book baly.read'].includes(p.get('scope')))return invalid('refresh_scope');
      const result=await durableStore.issue(club,origin,client,token);
      if(result)env.agentTrace?.('refresh_ok');
      return result?json(result,200):invalid();
    }
  }
  if(consent){
    if(req.method!=='POST'||req.headers.get('origin')!==origin) return deny();
    who=await identity();
    if(who?.account?.role!=='TRAINEE'||who.session.club_id!==club||who.account.user_id!==who.session.user_id) return deny();
    input=JSON.parse(body);
    if(input.userId!==who.account.user_id) return deny();
    if(durableStore && (input.action==='revoke'||(!input.request && input.action==='status')||input.action==='review')){
      if(!who.session.tokenHash || req.headers.get('content-type')?.split(';')[0]!=='application/json')return deny();
      const current=key('active',input.userId);
      if(input.action==='revoke'){
        await durableStore.revoke(club,origin,input.userId,agent);
        flows.delete(current);
        return Response.json({active:false},{headers:{'Cache-Control':'no-store'}});
      }
      durable=await durableStore.status(club,origin,input.userId,agent);
      if(input.action==='status')return Response.json({active:!!durable,booking:!!durable,agent,expires:durable?.expires},
        {headers:{'Cache-Control':'no-store'}});
      if(!durable||flows.get(current)?.nonce!==durable.grant_id)return deny();
    }
    lookup=key('pending',input.request);
    if(input.action==='review'||input.action==='revoke'||(!input.request && input.action==='status')) lookup=key('active',input.userId);
    req=new Request(origin+'/api/connect-read',{method:'POST',headers:req.headers,body});
  }else if(exchange) lookup=key('code',new URLSearchParams(body).get('code'));
  else if(bearer && durableStore && url.pathname===prefix+'/mcp'){
    durable=await durableStore.access(club,origin,bearer);
    if(durable && grok!==grokChannel('two-'+durable.agent))durable=undefined;
    if(durable){
      agent=durable.agent;
      lookup=key('active',durable.user_id);
      const cached=flows.get(lookup);
      if(cached?.access!==durable.access_digest){
        const id=durable.user_id,nonce=durable.grant_id;
        flows.set(lookup,{agent,id,nonce,link:nonce,access:durable.access_digest,
          until:new Date(durable.access_until).getTime(),handle:createReadConnection(Date.now,agent)});
      }
    }
  }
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
    flow={agent,handle:createReadConnection(Date.now,agent,native),nonce:randomUUID(),until:now+300000};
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
  if(actions && authorize && !url.searchParams.get('scope')?.split(' ').includes('baly.book')){
    env.agentTrace?.('scope');
    return Response.json({error:'invalid_scope',error_description:'Request baly.read and baly.book or use the read-only connector.'},{status:400});
  }
  const live=()=>flow.until>Date.now() && flows.get(key('active',flow.id))===flow;
  if(input?.action==='review'){
    const summary=live() && who.session.tokenHash && flow.pilot?.review(input.key,durable?.grant_id||who.session.tokenHash);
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
        {agent,link:flow.link,live,...(durable?{durable}:one?{selfSession:session}:{})})
    }});
    const value=await flow.pilot.run(name,args,session);
    if(value?.status==='DRAFT_ONLY') return {...value,url:value.url+'&remote='+channel()};
    return value;
  }
  const response=await flow.handle(req,{STATE_STORE:store,CLUB_ID:club,BALY_MCP_MODE:'private-read',
    traceReason:env.agentTrace,agentTrace:env.agentTrace,
    ...(unified?{consentChannel:channel(),durableStore,durable}:{}),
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
    if(durableStore){flows.delete(lookup);return response;}
    const active=key('active',flow.id),previous=flows.get(active);
    if(previous) for(const [k,v] of flows) if(v===previous) flows.delete(k);
    flows.delete(lookup);
    flow.until=now+900000;
    flows.set(active,flow);
    flows.set(key('token',(await response.clone().json()).access_token),flow);
  }
  return response;
}
