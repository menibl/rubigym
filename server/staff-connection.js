import {createHash} from 'node:crypto';
import {createReadConnection} from './connect-read.js';
import {grokClients,localClient,museClient} from '../shared/agent-client.js';

const fixed={
  dot:'https://chatgpt.com/connector_platform_oauth_redirect',
  claude:'https://claude.ai/api/mcp/auth_callback',
  muse:museClient.redirect
};
function allowed(agent,uri){
  if(typeof uri!=='string')return false;
  if(agent==='local'||agent==='other')return !!localClient(uri);
  if(agent==='grok')return grokClients.some(c=>c.redirect===uri);
  return fixed[agent]===uri;
}

// Only the active access-token digest is cached. Every use still checks DB.
const flows=new Map();
const digest=value=>createHash('sha256').update(value).digest('hex');

// Public discovery carries no staff identity. Bind each PKCE exchange to
// the signing-in coach, never to an identifier supplied by the agent.
async function coachFlow(flow,fresh,request,env,identity,url){
  const now=Date.now();
  const entries=flow.entries;
  for(const [k,v] of entries)if(v.until<=now)entries.delete(k);
  const deny=()=>new Response(null,{status:404});
  env.sharedFlow='staff';
  if(url.pathname.endsWith('/connect/authorize')){
    if(entries.size>=100)return new Response(null,{status:429});
    const handle=fresh();
    const response=await handle(request,env,identity);
    if(response.status===303){
      const key=new URL(response.headers.get('location')).searchParams.get('request');
      entries.set('request:'+key,{handle,until:now+300000});
    }
    return response;
  }
  if(url.pathname==='/api/connect-read'){
    if(request.method!=='POST'||request.headers.get('origin')!==url.origin||
      request.headers.get('content-type')?.split(';')[0]!=='application/json')return deny();
    const who=await identity();
    const id=who?.account?.user_id;
    if(!id||who.account.role!==env.team.role||who.session?.user_id!==id||who.session.club_id!==env.CLUB_ID)return deny();
    env.BALY_CONNECT_TRAINEE_ID=id;
    const input=await request.clone().json().catch(()=>null);
    if(!who.session.tokenHash||input?.userId!==id||!['status','approve','cancel','revoke'].includes(input.action))return deny();
    const key='request:'+input?.request;
    const entry=entries.get(key);
    if(entry?.id&&entry.id!==id)return deny();
    if(entry)entry.id=id;
    const response=await (entry?.handle??fresh())(request,env,async()=>who);
    if(!response.ok)return response;
    if(input.action==='revoke'){
      for(const [k,v] of entries)if(v.id===id)entries.delete(k);
    }else if(entry && ['approve','cancel'].includes(input.action)){
      entries.delete(key);
      const code=new URL((await response.clone().json()).next).searchParams.get('code');
      if(code)entries.set('code:'+digest(code),{...entry,until:now+60000});
    }
    return response;
  }
  if(url.pathname.endsWith('/connect/token')&&request.method==='POST'){
    const form=new URLSearchParams(await request.clone().text());
    const key='code:'+digest(form.get('code')||'');
    const entry=entries.get(key);
    if(entry&&form.get('grant_type')==='authorization_code'){
      env.BALY_CONNECT_TRAINEE_ID=entry.id;
      const response=await entry.handle(request,env,identity);
      if(response.ok)entries.delete(key);
      return response;
    }
  }
  return fresh()(request,env,identity);
}
export async function staffConnection(request,env,identity,agent,channel){
  const {team,remotePrefix,CLUB_ID:club,BALY_CONNECT_TRAINEE_ID:id}=env;
  const db=env.STATE_STORE.staffGrants?.[team.role];
  const url=new URL(request.url);
  const resource=url.origin+remotePrefix+'/mcp';
  const client='baly-'+channel;
  const namespace=JSON.stringify([resource,team.accountBound?null:id]);
  const deny=()=>new Response(null,{status:404});
  if(!db)return deny();
  if(request.method==='POST' && Buffer.byteLength(await request.clone().text())>16384)return deny();
  if(url.pathname===remotePrefix+'/connect/register'){
    if(request.method!=='POST'||request.headers.get('content-type')?.split(';')[0]!=='application/json')return deny();
    const data=await request.json().catch(()=>null);
    const uris=data?.redirect_uris;
    if(!Array.isArray(uris)||!uris.length||uris.length>(agent==='grok'?3:1)||
      !uris.every(u=>allowed(agent,u))||new Set(uris).size!==uris.length||
      (data.token_endpoint_auth_method!==undefined&&data.token_endpoint_auth_method!=='none'))
      return Response.json({error:'invalid_client_metadata'},{status:400});
    return Response.json({client_id:client,redirect_uris:uris,token_endpoint_auth_method:'none',
      response_types:['code'],grant_types:['authorization_code','refresh_token'],scope:team.scope},
      {status:201,headers:{'Cache-Control':'no-store'}});
  }
  if(url.pathname===remotePrefix+'/connect/authorize'){
    const callback=url.searchParams.get('redirect_uri');
    if(!allowed(agent,callback)||request.headers.has('authorization'))return deny();
    team.callback=callback;
  }
  const key=JSON.stringify([club,namespace]);
  const fresh=()=>createReadConnection(Date.now,agent,{client,redirect:fixed[agent]});
  if(!flows.has(key))flows.set(key,{handle:fresh(),entries:new Map(),cache:new Map()});
  const flow=flows.get(key);
  const valid=row=>row?.user_id===env.BALY_CONNECT_TRAINEE_ID&&row.role===team.role&&row.client_id===client&&row.agent===agent;
  env.durableStore={issue:(_club,_origin,_client,_previous,consent)=>
    db.issue(club,namespace,client,null,consent)};
  env.privateLookup=async(operation,token,scope)=>{
    const id=env.BALY_CONNECT_TRAINEE_ID;
    if(operation==='revoke'){
      await db.revoke(club,namespace,id,agent);
      flow.cache.delete(id);
      return true;
    }
    if(operation==='status')return valid(await db.status(club,namespace,id,agent))?{booking:false}:null;
    if(operation==='renew'&&typeof token==='string'&&/^[\w-]{43}$/.test(token)&&
      (scope===null||scope===team.scope))return db.issue(club,namespace,client,token);
    return null;
  };
  if(url.pathname!==remotePrefix+'/mcp')return team.accountBound?
    coachFlow(flow,fresh,request,env,identity,url):flow.handle(request,env,identity);
  const bearer=request.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  const grant=bearer&&await db.access(club,namespace,bearer);
  if(team.accountBound&&grant)env.BALY_CONNECT_TRAINEE_ID=grant.user_id;
  if(!valid(grant))return fresh()(request,env,identity);
  if(flow.cache.get(grant.user_id)?.digest!==grant.access_digest)
    flow.cache.set(grant.user_id,{digest:grant.access_digest,handle:fresh()});
  env.durable={...grant,booking:false};
  return flow.cache.get(grant.user_id).handle(request,env,identity);
}
