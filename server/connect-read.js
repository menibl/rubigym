import { createHash, randomBytes } from 'node:crypto';
import {actionTools,bookingScope} from './connect-actions.js';
import {purchaseTools} from './connect-purchase.js';
import { snapshot } from './connect-pilot.js';
import { personalStart } from '../shared/personal-booking.js';
import { isCancelledOccurrence } from '../shared/scheduled-occurrence.js';

const protectedPath = '/.well-known/oauth-protected-resource';
const issuerPath = '/.well-known/oauth-authorization-server';
export const connectRoute = path => [protectedPath, protectedPath+'/mcp',issuerPath,'/mcp','/connect/authorize','/connect/token'].includes(path);
const scope = 'baly.read';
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
  title:['My bookings','My membership','Club schedule'][i],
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
export function createReadConnection(clock=Date.now,agent='dot',native) {
  const client=native?.client??(agent==='claude'?'baly-claude-pilot':'baly-chatgpt-pilot');
  const defaultRedirect=native?.redirect??(agent==='claude'?'https://claude.ai/api/mcp/auth_callback':'https://chatgpt.com/connector_platform_oauth_redirect');
  const pending=new Map();
  let grant, binding;
  return async function handle(req,env,identity) {
    try {
      const url=new URL(req.url), prefix=env.remotePrefix||'';
      const path=prefix?url.pathname.replace(prefix,''):url.pathname;
      const report=(reason,response)=>{ env.traceReason?.(reason); return response; };
      const id=env.BALY_CONNECT_TRAINEE_ID, club=env.CLUB_ID || 'baly-wellness';
      const issuer=env.BALY_MCP_ORIGIN+prefix;
      if (env.BALY_MCP_MODE!=='private-read' || !validId(id) ||
          !issuer || env.BALY_MCP_ORIGIN!==url.origin || url.protocol!=='https:') return denied();
      const resource=issuer+'/mcp';
      const grok=prefix==='/agents/grok';
      const optionalResource=grok || (prefix==='/agents/unified' && agent==='muse') || (env.team?.renewable && ['grok','muse'].includes(agent));
      const redirect=env.team?.renewable?(env.team.callback||grant?.redirect||defaultRedirect):defaultRedirect;
      const role=env.team?.role??'TRAINEE', scope=env.team?.scope??'baly.read';
      const pilot=typeof env.agentAction==='function';
      const scopes=pilot?[scope,bookingScope]:[scope];
      const context=JSON.stringify([issuer,club,env.sharedFlow||id]);
      if (binding!==context) { pending.clear(); grant=undefined; binding=context; }
      const now=clock();
      for (const [key,v] of pending) if (v.until<=now) pending.delete(key);
      if (grant?.until<=now) grant=undefined;
      const type=req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (req.method==='GET' && path.startsWith(protectedPath))
        return json({resource,authorization_servers:[issuer],scopes_supported:scopes,bearer_methods_supported:['header']});
      if (req.method==='GET' && path===issuerPath)
        return json({issuer,authorization_endpoint:issuer+'/connect/authorize',token_endpoint:issuer+'/connect/token',
          ...(env.consentChannel||env.team?.renewable?{registration_endpoint:issuer+'/connect/register'}:{}),
          authorization_response_iss_parameter_supported:true,scopes_supported:scopes,response_types_supported:['code'],
          grant_types_supported:env.durableStore?['authorization_code','refresh_token']:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
      if (req.method==='GET' && path==='/connect/authorize') {
        const p=url.searchParams, challenge=p.get('code_challenge'), state=p.get('state');
        if (!unique(p)) return report('duplicate',invalid());
        if (p.get('client_id')!==client) return report('client',invalid());
        if (p.get('redirect_uri')!==redirect) return report('redirect',invalid());
        if ((!optionalResource||p.has('resource')) && p.get('resource')!==resource) return report('resource',invalid());
        if (p.get('response_type')!=='code') return report('response_type',invalid());
        const booking=pilot && [scope+' '+bookingScope,bookingScope+' '+scope].includes(p.get('scope'));
        if (!booking && p.get('scope')!==scope) return report('scope',invalid());
        if (p.get('code_challenge_method')!=='S256') return report('pkce_method',invalid());
        if (!/^[\w-]{43}$/.test(challenge)) return report('challenge',invalid());
        if (!state) return report('state',invalid());
        if (state.length>1024) return report('state_size',invalid());
        if (pending.size>=100) return json({error:'temporarily_unavailable'},429);
        const key=nonce();
        pending.set(key,{challenge,state,booking,redirect,until:now+300000});
        return report('await_consent',move(url.origin+'/?connect=agent&request='+key+(prefix?'&remote='+(env.consentChannel||prefix.split('/').pop()):'')));
      }
      if (req.method!=='POST') return json({},405,{Allow:'POST'});
      if (Number(req.headers.get('content-length'))>16384) return json({},413);
      if (path==='/api/connect-read') {
        if (req.headers.get('origin')!==url.origin || type!=='application/json') return denied();
        const who=await identity();
        if (who?.account?.role!==role || who.account.user_id!==id ||
            who.session.club_id!==club || who.session.user_id!==id || !who.session.tokenHash) return denied();
        const body=await req.json();
        if (body.userId!==id || binding!==context) return report('wrong_account',denied());
        const item=pending.get(body.request);
        if(env.privateLookup){
          if(body.action==='approve' && body.renewable!==true)return denied();
          if(body.action==='revoke' && !await env.privateLookup('revoke',who.session.tokenHash))return denied();
          if(body.action==='status'){
            const saved=await env.privateLookup('status',who.session.tokenHash);
            return report(item?'pending':'no_pending',json({renewable:true,pending:!!item,...(env.team?{agent}:{}),
              active:typeof saved?.booking==='boolean',booking:item?!!item.booking:!!saved?.booking}));
          }
        }
        if (body.action==='revoke') { grant=undefined; pending.clear(); return report('revoked',json({active:false})); }
        if (body.action==='status') return report(item?'pending':'no_pending',json({active:!!grant,pending:!!item,
          ...(prefix?{agent}:{}),...(item?.booking||(!item&&grant?.booking)?{booking:true}:{})}));
        if (item?.booking && body.action==='approve' && body.booking!==true) return denied();
        if (!item || item.until<=clock() || !['approve','cancel'].includes(body.action)) return report('invalid_or_expired_request',invalid());
        pending.delete(body.request);
        const next=new URL(item.redirect);
        next.searchParams.set('state',item.state);
        next.searchParams.set('iss',issuer);
        if (body.action==='cancel') next.searchParams.set('error','access_denied');
        else {
          const code=nonce();
          grant={booking:item.booking,redirect:item.redirect,session:who.session.tokenHash,challenge:item.challenge,code:hash(code),until:clock()+60000};
          next.searchParams.set('code',code);
        }
        return report(body.action==='cancel'?'cancelled':'approved_redirect',json({next:next.href}));
      }
      if (req.headers.has('cookie') || (req.headers.has('origin') && req.headers.get('origin')!==new URL(redirect).origin)) return report('cookie_or_origin',denied());
      if (path==='/connect/token') {
        if (type!=='application/x-www-form-urlencoded') return report('content_type',invalid());
        const p=new URLSearchParams(await req.text()), verifier=p.get('code_verifier');
        if (!unique(p)) return report('duplicate',json({error:'invalid_grant'},400));
        if (p.get('client_id')!==client) return report('client',json({error:'invalid_grant'},400));
        if(env.privateLookup && p.get('grant_type')==='refresh_token'){
          if(env.team&&agent==='grok')env.traceReason?.('refresh_request');
          if(req.headers.has('authorization') || (p.has('resource')&&p.get('resource')!==resource))return invalid();
          const renewed=await env.privateLookup('renew',p.get('refresh_token'),p.get('scope'));
          return renewed?report('refresh_ok',json(renewed,200,{'Cache-Control':'no-store',Pragma:'no-cache'})):report('refresh_rejected',json({error:'invalid_grant'},400));
        }
        if (p.get('grant_type')!=='authorization_code') return report('grant_type',json({error:'invalid_grant'},400));
        if ((!optionalResource||p.has('resource')) && p.get('resource')!==resource) return report('resource',json({error:'invalid_grant'},400));
        if (p.get('redirect_uri')!==redirect) return report('redirect',json({error:'invalid_grant'},400));
        if (!verifier) return report('missing_verifier',json({error:'invalid_grant'},400));
        if (!/^[\w.~\-]{43,128}$/.test(verifier)) return report('verifier_format',json({error:'invalid_grant'},400));
        if (!grant?.code) return report('no_live_code',json({error:'invalid_grant'},400));
        if (binding!==context) return report('binding',json({error:'invalid_grant'},400));
        if (clock()>=grant.until) return report('expired',json({error:'invalid_grant'},400));
        if (grant.code!==hash(p.get('code')||'')) return report('code_mismatch',json({error:'invalid_grant'},400));
        if (grant.challenge!==hash(verifier)) return report('pkce_mismatch',json({error:'invalid_grant'},400));
        // Check the original session again after the browser redirect. A second
        // exchange, disconnect or new consent may win while these reads await.
        const authorized=grant;
        const session=await env.STATE_STORE.getSession(authorized.session);
        const account=await env.STATE_STORE.getAccount(club,id);
        if (grant!==authorized || clock()>=authorized.until || session?.club_id!==club ||
            session.user_id!==id || account?.role!==role || account.user_id!==id) {
          if (grant===authorized) grant=undefined;
          return report('session_or_account_changed',json({error:'invalid_grant'},400));
        }
        if(env.durableStore){
          grant=undefined;
          const issued=await env.durableStore.issue(club,url.origin,client,null,{id,agent,redirect,session:authorized.session,booking:authorized.booking});
          return issued?report('issued',json(issued,200,{'Cache-Control':'no-store',Pragma:'no-cache'})):json({error:'invalid_grant'},400);
        }
        const token=nonce();
        grant={booking:authorized.booking,session:authorized.session,token:hash(token),until:clock()+900000,calls:0,reset:0};
        return report('issued',json({access_token:token,token_type:'Bearer',expires_in:900,scope:grant.booking?scopes.join(' '):scope},200,
          {'Cache-Control':'no-store',Pragma:'no-cache'}));
      }
      if (path!=='/mcp') return denied();
      const challenge=()=>json({error:'invalid_token'},401,{
        'WWW-Authenticate':'Bearer resource_metadata="'+url.origin+protectedPath+prefix+'/mcp", scope="'+(env.consentChannel?scopes.join(' '):scope)+'"'});
      if(env.durable && !grant){
        const token=req.headers.get('authorization')?.slice(7);
        if(!token)return challenge();
        grant={session:env.durable.grant_id,token:hash(token),booking:env.durable.booking!==false,calls:0,reset:0,
          until:new Date(env.durable.access_until).getTime()};
      }
      const current=grant;
      const rpc=type==='application/json'?await req.json().catch(()=>null):null;
      if(['initialize','tools/list','tools/call'].includes(rpc?.method))env.agentTrace?.(rpc.method);
      const discovery=rpc?.jsonrpc==='2.0' && ['initialize','ping','tools/list','notifications/initialized',
        'resources/list','resources/templates/list','prompts/list'].includes(rpc.method);
      if (env.team || grok || !discovery || req.headers.has('authorization')) {
        const bearer=req.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
        if (!bearer || current?.token!==hash(bearer)) return challenge();
        if (current.reset<=now) { current.calls=0; current.reset=now+60000; }
        if (++current.calls>60) return json({error:'rate_limit'},429);
        if (type!=='application/json') return invalid();
        const session=env.durable||await env.STATE_STORE.getSession(current.session);
        if (!live() || session?.club_id!==club || session.user_id!==id) return challenge();
        const account=await env.STATE_STORE.getAccount(club,id);
        if (!live() || account?.role!==role || account.user_id!==id) return challenge();
      }
      function live() { return !!current && current===grant && clock()<current.until; }
      const store=env.STATE_STORE;
      if (rpc?.jsonrpc!=='2.0' || typeof rpc.method!=='string') return invalid();
      if (rpc.id===undefined) return new Response(null,{status:202,headers});
      const envelope={jsonrpc:'2.0',id:rpc.id};
      const result=value=>json({...envelope,result:value});
      const error=code=>report('rpc_error',json({...envelope,error:{code,message:'Unavailable'}}));
      if (rpc.method==='initialize') return result({protocolVersion:['2025-11-25','2025-06-18','2025-03-26'].includes(rpc.params?.protocolVersion)
        ? rpc.params.protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}},
        serverInfo:{name:'baly-read',title:'BALY Wellness',version:'1.0.1'}});
      // Some clients enumerate optional catalogs even for tools-only servers.
      if (rpc.method==='resources/list') return result({resources:[]});
      if (rpc.method==='resources/templates/list') return result({resourceTemplates:[]});
      if (rpc.method==='prompts/list') return result({prompts:[]});
      if (rpc.method==='ping') return result({});
      const enabledActions=env.one?[...actionTools,...purchaseTools]:actionTools;
      if(rpc.method==='tools/list' && env.consentChannel){
        const securitySchemes=[{type:'oauth2',scopes}];
        return result({tools:[...tools,...enabledActions].map(tool=>({...tool,securitySchemes,
          _meta:{...tool._meta,securitySchemes}}))});
      }
      if(env.team){
        if(rpc.method==='tools/list')return result({tools:env.team.catalog});
        if(rpc.method!=='tools/call')return error(-32601);
        const value=await env.team.run(rpc.params?.name,rpc.params?.arguments??{});
        return live()&&value?result({content:[{type:'text',text:JSON.stringify(value)}]}):error(-32602);
      }
      if (rpc.method==='tools/list') return result({tools:pilot?[...tools,...enabledActions]:tools});
      if (rpc.method!=='tools/call') return error(-32601);
      const {name,arguments:args={}}=rpc.params||{};
      if (pilot && enabledActions.some(t=>t.name===name)) {
        if (!current.booking || !live()) return error(-32601);
        const value=await env.agentAction(name,current.session,args);
        if (!live()) return challenge();
        return value?result({content:[{type:'text',text:JSON.stringify(value)}]}):error(-32602);
      }
      if (!tools.some(t=>t.name===name) || !args || typeof args!=='object' || Array.isArray(args) || Object.keys(args).length) return error(-32602);
      const data=env.readProjection ? await env.readProjection(name,current.session) : await readTool(store,club,id,name,clock());
      return live() && data?result({content:[{type:'text',text:JSON.stringify(data)}]}):challenge();
    } catch { return invalid(); }
  };
}
export const connectRequest=createReadConnection();
