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
export async function staffConnection(request,env,identity,agent,channel){
  const {team,remotePrefix,CLUB_ID:club,BALY_CONNECT_TRAINEE_ID:id}=env;
  const db=env.STATE_STORE.staffGrants?.[team.role];
  const url=new URL(request.url);
  const resource=url.origin+remotePrefix+'/mcp';
  const client='baly-'+channel;
  const namespace=JSON.stringify([resource,id]);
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
  if(!flows.has(key))flows.set(key,{handle:fresh()});
  const flow=flows.get(key);
  const valid=row=>row?.user_id===id&&row.role===team.role&&row.client_id===client&&row.agent===agent;
  env.durableStore={issue:(_club,_origin,_client,_previous,consent)=>
    db.issue(club,namespace,client,null,consent)};
  env.privateLookup=async(operation,token,scope)=>{
    if(operation==='revoke'){
      await db.revoke(club,namespace,id,agent);
      delete flow.cache;
      return true;
    }
    if(operation==='status')return valid(await db.status(club,namespace,id,agent))?{booking:false}:null;
    if(operation==='renew'&&typeof token==='string'&&/^[\w-]{43}$/.test(token)&&
      (scope===null||scope===team.scope))return db.issue(club,namespace,client,token);
    return null;
  };
  if(url.pathname!==remotePrefix+'/mcp')return flow.handle(request,env,identity);
  const bearer=request.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  const grant=bearer&&await db.access(club,namespace,bearer);
  if(!valid(grant))return fresh()(request,env,identity);
  if(flow.cache?.digest!==grant.access_digest)flow.cache={digest:grant.access_digest,handle:fresh()};
  env.durable={...grant,booking:false};
  return flow.cache.handle(request,env,identity);
}
