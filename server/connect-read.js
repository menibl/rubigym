import { createHash, randomBytes } from 'node:crypto';
import { snapshot } from './connect-pilot.js';
import { personalStart } from '../shared/personal-booking.js';
import { isCancelledOccurrence } from '../shared/scheduled-occurrence.js';

const protectedPath = '/.well-known/oauth-protected-resource';
const issuerPath = '/.well-known/oauth-authorization-server';
export const connectRoute = path => [protectedPath, protectedPath+'/mcp',issuerPath,'/mcp','/connect/authorize','/connect/token'].includes(path);
const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
const scope = 'baly.read';
const client = 'baly-chatgpt-pilot';
const hash = s => createHash('sha256').update(s).digest('base64url');
const nonce = () => randomBytes(32).toString('base64url');
const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const json = (data,status=200,extra={}) => Response.json(data,{status,headers:{...headers,...extra}});
const denied = () => json({available:false},404);
const invalid = () => json({error:'invalid_request'},400);
const move = location => new Response(null,{status:303,headers:{...headers,Location:location}});
const validId = s => typeof s==='string' && /^[A-Za-z0-9_-]{1,120}$/.test(s);
const unique = p => new Set(p.keys()).size===p.size;
const tools = ['read_my_bookings','read_my_membership','read_club_schedule'].map((name,i)=>({
  name, description:['My next 20 bookings and waitlist entries, personal and duo balances.',
    'My recorded primary membership and expiry, without billing details.',
    'Next 40 scheduled group and Open Gym starts, not a guarantee of eligibility or availability.'][i],
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  securitySchemes:[{type:'oauth2',scopes:[scope]}],
  _meta:{securitySchemes:[{type:'oauth2',scopes:[scope]}]},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
}));

function schedule(payload,now) {
  const slots=[];
  for (const [rows,gym] of [[payload.sessions,false],[payload.openGymSessions,true]]) {
    for (const row of rows || []) {
      if (row.isPersonalTraining || isCancelledOccurrence(row)) continue;
      const time=gym ? row.timeSlot?.split('-')[0].trim() : row.time;
      if (!/^\d{4}-\d\d-\d\d$/.test(row.date) || !/^\d\d:\d\d$/.test(time) ||
          !(personalStart({date:row.date,time})>now)) continue;
      slots.push({date:row.date,time,kind:gym?'OPEN_GYM':'GROUP'});
    }
  }
  slots.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  return {zone:'Asia/Jerusalem',slots:slots.slice(0,40),more:slots.length>40};
}

// Project in the parent. Never send raw club records, sessions or accounts over IPC.
export async function readTool(store,club,id,name,now) {
  if (!tools.some(tool=>tool.name===name)) return null;
  const payload=(await store.getClubState(club))?.payload;
  const user=payload?.users?.find(u=>u.id===id);
  if (user?.role!=='TRAINEE' || user.registrationIncomplete || payload.deletedUserIds?.includes(id)) return null;
  if (name==='read_my_bookings') return snapshot(payload,id,now).json();
  if (name==='read_club_schedule') return schedule(payload,now);
  return {
    primary:typeof user.membershipType==='string' && /^[A-Z_]{2,50}$/.test(user.membershipType)?user.membershipType:null,
    expiry:typeof user.membershipExpiry==='string' && /^\d{4}-\d\d-\d\d$/.test(user.membershipExpiry)?user.membershipExpiry:null,
    exclusive:user.membershipExpiryExclusive===true};
}

// Single-process pilot. No database writes; logout, restart and revocation invalidate access.
export function createReadConnection(clock=Date.now) {
  const pending=new Map();
  let grant, binding;
  return async function handle(req,env,identity) {
    try {
      const url=new URL(req.url), path=url.pathname;
      const id=env.BALY_CONNECT_TRAINEE_ID, club=env.CLUB_ID || 'baly-wellness';
      const issuer=env.BALY_MCP_ORIGIN;
      if (env.BALY_MCP_MODE!=='private-read' || !validId(id) ||
          !issuer || issuer!==url.origin || url.protocol!=='https:') return denied();
      const resource=issuer+'/mcp';
      const context=JSON.stringify([issuer,club,id]);
      if (binding!==context) { pending.clear(); grant=undefined; binding=context; }
      const now=clock();
      for (const [key,v] of pending) if (v.until<=now) pending.delete(key);
      if (grant?.until<=now) grant=undefined;
      const type=req.headers.get('content-type')?.split(';')[0].trim();
      if (req.method==='GET' && path.startsWith(protectedPath))
        return json({resource,authorization_servers:[issuer],scopes_supported:[scope],bearer_methods_supported:['header']});
      if (req.method==='GET' && path===issuerPath)
        return json({issuer,authorization_endpoint:issuer+'/connect/authorize',token_endpoint:issuer+'/connect/token',
          authorization_response_iss_parameter_supported:true,scopes_supported:[scope],response_types_supported:['code'],
          grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
      if (req.method==='GET' && path==='/connect/authorize') {
        const p=url.searchParams, challenge=p.get('code_challenge'), state=p.get('state');
        if (!unique(p) || p.get('client_id')!==client || p.get('redirect_uri')!==redirect ||
            p.get('resource')!==resource || p.get('response_type')!=='code' || p.get('scope')!==scope ||
            p.get('code_challenge_method')!=='S256' || !/^[\w-]{43}$/.test(challenge) ||
            !state || state.length>1024) return invalid();
        if (pending.size>=100) return json({error:'temporarily_unavailable'},429);
        const key=nonce();
        pending.set(key,{challenge,state,until:now+300000});
        return move(issuer+'/?connect=agent&request='+key);
      }
      if (req.method!=='POST') return json({},405,{Allow:'POST'});
      if (Number(req.headers.get('content-length'))>16384) return json({},413);
      if (path==='/api/connect-read') {
        if (req.headers.get('origin')!==issuer || type!=='application/json') return denied();
        const who=await identity();
        if (who?.account?.role!=='TRAINEE' || who.account.user_id!==id ||
            who.session.club_id!==club || who.session.user_id!==id || !who.session.tokenHash) return denied();
        const body=await req.json();
        if (body.userId!==id || binding!==context) return denied();
        const item=pending.get(body.request);
        if (body.action==='revoke') { grant=undefined; pending.clear(); return json({active:false}); }
        if (body.action==='status') return json({active:!!grant,pending:!!item});
        if (!item || item.until<=clock() || !['approve','cancel'].includes(body.action)) return invalid();
        pending.delete(body.request);
        const next=new URL(redirect);
        next.searchParams.set('state',item.state);
        next.searchParams.set('iss',issuer);
        if (body.action==='cancel') next.searchParams.set('error','access_denied');
        else {
          const code=nonce();
          grant={session:who.session.tokenHash,challenge:item.challenge,code:hash(code),until:clock()+60000};
          next.searchParams.set('code',code);
        }
        return json({next:next.href});
      }
      if (req.headers.has('cookie') || (req.headers.has('origin') && req.headers.get('origin')!=='https://chatgpt.com')) return denied();
      if (path==='/connect/token') {
        if (type!=='application/x-www-form-urlencoded') return invalid();
        const p=new URLSearchParams(await req.text()), verifier=p.get('code_verifier');
        if (!unique(p) || p.get('client_id')!==client || p.get('grant_type')!=='authorization_code' ||
            p.get('resource')!==resource || p.get('redirect_uri')!==redirect ||
            !verifier || !/^[\w.~\-]{43,128}$/.test(verifier) || !grant?.code ||
            binding!==context || clock()>=grant.until || grant.code!==hash(p.get('code')||'') ||
            grant.challenge!==hash(verifier)) return json({error:'invalid_grant'},400);
        // Check the original session again after the browser redirect. A second
        // exchange, disconnect or new consent may win while these reads await.
        const authorized=grant;
        const session=await env.STATE_STORE.getSession(authorized.session);
        const account=await env.STATE_STORE.getAccount(club,id);
        if (grant!==authorized || clock()>=authorized.until || session?.club_id!==club ||
            session.user_id!==id || account?.role!=='TRAINEE' || account.user_id!==id) {
          if (grant===authorized) grant=undefined;
          return json({error:'invalid_grant'},400);
        }
        const token=nonce();
        grant={session:authorized.session,token:hash(token),until:clock()+900000,calls:0,reset:0};
        return json({access_token:token,token_type:'Bearer',expires_in:900,scope});
      }
      if (path!=='/mcp') return denied();
      const challenge=()=>json({error:'invalid_token'},401,{
        'WWW-Authenticate':'Bearer resource_metadata="'+issuer+protectedPath+'/mcp", scope="'+scope+'"'});
      const current=grant;
      const rpc=type==='application/json'?await req.json().catch(()=>null):null;
      const discovery=rpc?.jsonrpc==='2.0' && ['initialize','ping','tools/list','notifications/initialized'].includes(rpc.method);
      if (!discovery || req.headers.has('authorization')) {
        const bearer=req.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
        if (!bearer || current?.token!==hash(bearer)) return challenge();
        if (current.reset<=now) { current.calls=0; current.reset=now+60000; }
        if (++current.calls>60) return json({error:'rate_limit'},429);
        if (type!=='application/json') return invalid();
        const session=await env.STATE_STORE.getSession(current.session);
        if (!live() || session?.club_id!==club || session.user_id!==id) return challenge();
        const account=await env.STATE_STORE.getAccount(club,id);
        if (!live() || account?.role!=='TRAINEE' || account.user_id!==id) return challenge();
      }
      function live() { return !!current && current===grant && clock()<current.until; }
      const store=env.STATE_STORE;
      if (rpc?.jsonrpc!=='2.0' || typeof rpc.method!=='string') return invalid();
      if (rpc.id===undefined) return new Response(null,{status:202,headers});
      const envelope={jsonrpc:'2.0',id:rpc.id};
      const result=value=>json({...envelope,result:value});
      const error=code=>json({...envelope,error:{code,message:'Unavailable'}});
      if (rpc.method==='initialize') return result({protocolVersion:['2025-11-25','2025-06-18','2025-03-26'].includes(rpc.params?.protocolVersion)
        ? rpc.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'baly-read',version:'1.0.0'}});
      if (rpc.method==='ping') return result({});
      if (rpc.method==='tools/list') return result({tools});
      if (rpc.method!=='tools/call') return error(-32601);
      const {name,arguments:args={}}=rpc.params||{};
      if (!tools.some(t=>t.name===name) || !args || typeof args!=='object' || Array.isArray(args) || Object.keys(args).length) return error(-32602);
      const data=env.readProjection ? await env.readProjection(name,current.session) : await readTool(store,club,id,name,clock());
      return live() && data?result({content:[{type:'text',text:JSON.stringify(data)}]}):challenge();
    } catch { return invalid(); }
  };
}
export const connectRequest=createReadConnection();
