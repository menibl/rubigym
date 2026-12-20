import {createHash,randomUUID} from 'node:crypto';
import {createReadConnection} from './connect-read.js';

// Separate from the legacy /mcp worker. One authorization flow per consent.
const flows=new Map();
const digest=value=>createHash('sha256').update(value).digest('hex');
const deny=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});

export async function sharedAgent(req,env,identity,link,consent){
  const url=new URL(req.url), origin=url.origin;
  if(origin!==env.BALY_REMOTE_PILOT_ORIGIN || env.BALY_SHARED_READ_ENABLED!=='true') return deny();
  const club=env.CLUB_ID||'baly-wellness',store=env.STATE_STORE,agent=link.slice(7);
  const prefix='/agents/'+link;
  const key=(kind,value)=>JSON.stringify([origin,club,agent,kind,digest(value||'')]);
  const now=Date.now();
  for(const [k,v] of flows) if(v.until<=now) flows.delete(k);
  const authorize=url.pathname===prefix+'/connect/authorize';
  const exchange=url.pathname===prefix+'/connect/token';
  const bearer=req.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  if(authorize && req.headers.has('authorization')) return deny();
  let flow,lookup,who,body;
  if(req.method==='POST'){
    body=await req.clone().text();
    if(Buffer.byteLength(body)>16384) return deny();
  }
  if(consent){
    if(req.method!=='POST'||req.headers.get('origin')!==origin) return deny();
    who=await identity();
    if(who?.account?.role!=='TRAINEE'||who.session.club_id!==club||who.account.user_id!==who.session.user_id) return deny();
    const input=JSON.parse(body);
    if(input.userId!==who.account.user_id) return deny();
    lookup=key('pending',input.request);
    if(input.action==='revoke'||(!input.request && input.action==='status')) lookup=key('active',input.userId);
    req=new Request(origin+'/api/connect-read',{method:'POST',headers:req.headers,body});
  }else if(exchange) lookup=key('code',new URLSearchParams(body).get('code'));
  else if(bearer){
    const tokenKey=key('token',bearer);
    if(flows.has(tokenKey)) lookup=tokenKey;
  }
  if(lookup) flow=flows.get(lookup);
  if(!flow){
    if(consent||exchange) return deny();
    if(authorize && flows.size>=1000) return new Response(null,{status:429});
    flow={handle:createReadConnection(Date.now,agent),nonce:randomUUID(),until:now+300000};
  }
  if(who){
    const id=who.account.user_id;
    const grant=(await store.remotePermissions(club,id)).find(r=>r.agent===agent);
    if(!grant || (flow.id && (flow.id!==id||flow.link!==grant.link))) return deny();
    flow.id=id;
    flow.link=grant.link;
  }
  const valid=async()=>!flow.id || (await store.remotePermissions(club,flow.id)).some(r=>r.agent===agent&&r.link===flow.link);
  if(!await valid() || (lookup && flows.get(lookup)!==flow)) return deny();
  const response=await flow.handle(req,{STATE_STORE:store,CLUB_ID:club,BALY_MCP_MODE:'private-read',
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
