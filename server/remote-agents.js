import {localClient,grokClients,grokChannel,grokAuto,museClient} from '../shared/agent-client.js';
import {createReadConnection} from './connect-read.js';
import {sharedAgent} from './shared-agent.js';

const handlers=new Map();
const denied=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
export async function remoteAgents(req,env,identity){
  try {
    const url=new URL(req.url), origin=env.BALY_REMOTE_PILOT_ORIGIN;
    if(url.origin!==origin || url.protocol!=='https:' || !['GET','POST'].includes(req.method)) return denied();
    const store=env.STATE_STORE,club=env.CLUB_ID||'baly-wellness';
    const sharedEnabled=env.BALY_SHARED_READ_ENABLED==='true';
    if(url.pathname==='/api/my-agents'){
      const who=await identity();
      if(req.method!=='GET'||who?.account?.role!=='TRAINEE'||who.session.club_id!==club||
        who.account.user_id!==who.session.user_id||!sharedEnabled) return denied();
      if(env.BALY_CONNECT_ONE==='true')return Response.json(['dot','claude'].map(agent=>({agent,booking:true,one:true})),
        {headers:{'Cache-Control':'private, no-store'}});
      const grants=await store.remotePermissions(club,who.account.user_id);
      return Response.json(grants.map(({agent,booking})=>({agent,booking:booking===true})),
        {headers:{'Cache-Control':'private, no-store'}});
    }
    if(url.pathname==='/api/admin/remote-agents'){
      const who=await identity();
      if(who?.account?.role!=='MANAGER'||who.session.club_id!==club||who.session.user_id!==who.account.user_id||
        req.method!=='POST'||req.headers.get('origin')!==origin||req.headers.get('content-type')!=='application/json') return denied();
      const {trainee,agent,action}=await req.json();
      if(typeof trainee!=='string'||!/^[-\w]{1,120}$/.test(trainee)) return denied();
      if(action!=='list'){
        if(!['dot','claude'].includes(agent)||!['enable','book','remove'].includes(action)||
          (action==='book'&&!sharedEnabled)) return denied();
        const row=await store.updateRemotePermission(club,trainee,agent,who.account.user_id,action==='remove',action==='book');
        if(!row) return new Response(null,{status:409});
        handlers.delete(row.link);
      }
      const rows=await store.remotePermissions(club,trainee);
      return Response.json(rows.map(row=>({...row,shared:env.BALY_SHARED_READ_ENABLED==='true'})),{headers:{'Cache-Control':'no-store'}});
    }
    const consent=url.pathname==='/api/remote-consent';
    const link=consent?url.searchParams.get('remote'):url.pathname.split('/agents/')[1]?.split('/')[0];
    const grok=consent?grokChannel(link):link==='grok';
    const unified=env.BALY_CONNECT_TWO==='true' && env.BALY_CONNECT_ONE==='true' && sharedEnabled &&
      (grok || (consent ? /^two-(dot|claude|local|muse)$/.test(link) : link==='unified'));
    const shared=unified || /^(shared|actions)-(dot|claude)$/.test(link) ||
      (env.BALY_CONNECT_ONE==='true' && /^one-(dot|claude)$/.test(link));
    if(!shared && (!link||!/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(link))) return denied();
    const prefix='/agents/'+link;
    if(unified && !consent && url.pathname===prefix+'/connect/register'){
      const reject=reason=>{env.agentTrace?.(reason);return denied();};
      if(req.method!=='POST')return reject('method');
      if(req.headers.get('content-type')?.split(';')[0]!=='application/json')return reject('content_type');
      if(Number(req.headers.get('content-length'))>8192)return reject('body_size');
      const body=await req.text();
      if(Buffer.byteLength(body)>8192)return reject('body_size');
      let data;
      try{data=JSON.parse(body);}catch{return reject('invalid_json');}
      // Known cloud clients or native MCP loopback callbacks with PKCE.
      // No caller-supplied callback, secret, display name or scope is persisted.
      const redirect=Array.isArray(data?.redirect_uris)&&data.redirect_uris.length===1&&data.redirect_uris[0];
      const requested=data?.redirect_uris;
      const allowed=grokClients.map(c=>c.redirect);
      const validGrok=grok && Array.isArray(requested) && requested.length>0 &&
        requested.length<=allowed.length && new Set(requested).size===requested.length &&
        requested.every(uri=>allowed.includes(uri));
      const client=grok?(validGrok?grokAuto:null):
        redirect===museClient.redirect?museClient.client:
        redirect==='https://claude.ai/api/mcp/auth_callback'?'baly-claude-pilot':
        redirect==='https://chatgpt.com/connector_platform_oauth_redirect'?'baly-chatgpt-pilot':localClient(redirect);
      if(!client){
        env.agentTrace?.(!Array.isArray(requested)||!requested.length?'redirect_uris_missing':
          requested.length!==1?'redirect_uris_count':
          redirect==='https://agent.meta.ai/api/hatch/oauth/callback'?'meta_callback_not_allowed':
          redirect==='https://agent.meta.ai/api/hatch/oauth/callback3'?'meta_callback_numbered':'redirect_uris_invalid');
        return Response.json({error:'invalid_redirect_uri'},{status:400});
      }
      if(data.token_endpoint_auth_method!==undefined && data.token_endpoint_auth_method!=='none'){
        env.agentTrace?.('token_endpoint_auth_method');
        return Response.json({error:'invalid_client_metadata'},{status:400});
      }
      return Response.json({client_id:client,redirect_uris:requested,token_endpoint_auth_method:'none',
        response_types:['code'],grant_types:store.agents?['authorization_code','refresh_token']:['authorization_code'],scope:'baly.read baly.book'},
        {status:201,headers:{'Cache-Control':'no-store'}});
    }
    if(!consent && ![prefix+'/mcp',prefix+'/connect/authorize',prefix+'/connect/token',
      '/.well-known/oauth-protected-resource'+prefix+'/mcp','/.well-known/oauth-authorization-server'+prefix].includes(url.pathname)) return denied();
    if(shared) return await sharedAgent(req,env,identity,link,consent);
    const row=await store.remoteLink(club,link);
    if(!row) return denied();
    if(!handlers.has(link)){
      if(handlers.size>=500) handlers.delete(handlers.keys().next().value);
      handlers.set(link,createReadConnection(Date.now,row.agent));
    }
    if(consent){
      if(req.method!=='POST') return denied();
      req=new Request(origin+'/api/connect-read',{method:'POST',headers:req.headers,body:await req.text()});
    }
    const response=await handlers.get(link)(req,{STATE_STORE:store,CLUB_ID:club,BALY_MCP_MODE:'private-read',
      BALY_CONNECT_TRAINEE_ID:row.trainee,BALY_MCP_ORIGIN:origin,remotePrefix:prefix},identity);
    return await store.remoteLink(club,link)?response:denied();
  } catch { return denied(); }
}
