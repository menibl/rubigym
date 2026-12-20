import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stagingPilot} from '../connect/staging-pilot.js';
import {remoteAgents} from './remote-agents.js';

test('parallel fixture grants, client redirects, account boundaries and selective revoke',async()=>{
  const origin='https://pilot.test';
  const users=['one','two'].map((id,i)=>({id,role:'TRAINEE',membershipType:i?'GROUP_MONTHLY':'OPEN_GYM'}));
  const session=id=>({club_id:'fixture',user_id:id,tokenHash:id});
  const account=id=>({user_id:id,role:'TRAINEE'});
  const store={
    getSession:session,getAccount:(_,id)=>account(id),getClubState:()=>({payload:{users}})
  };
  const {access,connection}=stagingPilot(['one','two'],store);
  const link='aaaaaaaa-bbbb-cccc-dddd-123456789012';
  let enabled=true;
  const blocked=new Set();
  const remoteEnv={BALY_REMOTE_PILOT_ORIGIN:origin,BALY_SHARED_READ_ENABLED:'true',CLUB_ID:'fixture',STATE_STORE:{...store,
    remotePermissions:async(_,id)=>users.some(u=>u.id===id)?['dot','claude'].filter(a=>!blocked.has(id+a)).map(agent=>({agent,link:id+agent})):[],
    remoteLink:async(_,key)=>enabled&&key===link?{agent:'claude',trainee:'two'}:null}};
  async function login(id,agent,mode,remote=false){
    if(!remote) access.set(id,agent,mode);
    const target=remote==='shared'?'shared-'+agent:link;
    const prefix=remote?'/agents/'+target:'';
    const route=remote?(req,identity)=>remoteAgents(req,remoteEnv,identity):connection(id,agent);
    const call=(path,options,who=id)=>route(new Request(origin+(remote&&path==='/api/connect-read'?'/api/remote-consent?remote='+target:prefix+path),options),async()=>({session:session(who),account:account(who)}));
    const claude=agent==='claude';
    const code_verifier='v'.repeat(64);
    const common={client_id:claude?'baly-claude-pilot':'baly-chatgpt-pilot',resource:origin+prefix+'/mcp',
      redirect_uri:claude?'https://claude.ai/api/mcp/auth_callback':'https://chatgpt.com/connector_platform_oauth_redirect'};
    const params=new URLSearchParams({...common,response_type:'code',state:'fixture',scope:mode==='book'?'baly.read baly.book':'baly.read',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
    const start=await call('/connect/authorize?'+params);
    const request=new URL(start.headers.get('location')).searchParams.get('request');
    const approve=who=>call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({userId:who,request,action:'approve',booking:mode==='book'})},who);
    assert.equal((await approve('other')).status,404);
    const callback=new URL((await (await approve(id)).json()).next);
    assert.equal(callback.origin+callback.pathname,common.redirect_uri);
    const token=await call('/connect/token',{method:'POST',body:new URLSearchParams({...common,code_verifier,
      grant_type:'authorization_code',code:callback.searchParams.get('code')})});
    const bearer=(await token.json()).access_token;
    const rpc=(method,auth=bearer)=>call('/mcp',{method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{name:'read_my_membership',arguments:{}}})});
    assert.equal((await (await rpc('tools/list')).json()).result.tools.length,mode==='book'?7:3);
    return {rpc,bearer};
  }
  const [a,b,c]=await Promise.all([login('one','dot','book'),login('one','claude','read'),login('two','claude','book')]);
  assert.equal((await b.rpc('tools/call',a.bearer)).status,401);
  assert.equal((await c.rpc('tools/call',b.bearer)).status,401);
  access.set('one','dot','off');
  assert.equal((await a.rpc('tools/call')).status,403);
  for(const [x,expected] of [[b,'OPEN_GYM'],[c,'GROUP_MONTHLY']]){
    const result=await (await x.rpc('tools/call')).json();
    assert.equal(JSON.parse(result.result.content[0].text).primary,expected);
  }
  const discovery=await remoteAgents(new Request(origin+'/.well-known/oauth-authorization-server/agents/'+link),remoteEnv);
  assert.equal((await discovery.json()).issuer,origin+'/agents/'+link);
  const remote=await login('two','claude','read',true);
  assert.equal((await remote.rpc('tools/call')).status,200);
  enabled=false;
  assert.equal((await remote.rpc('tools/call')).status,404);
  const [first,second,third]=await Promise.all([login('one','dot','read','shared'),login('two','dot','read','shared'),login('one','claude','read','shared')]);
  for(const [x,expected] of [[first,'OPEN_GYM'],[second,'GROUP_MONTHLY'],[third,'OPEN_GYM']]){
    const result=await (await x.rpc('tools/call')).json();
    assert.equal(JSON.parse(result.result.content[0].text).primary,expected);
  }
  assert.equal((await third.rpc('tools/call',first.bearer)).status,401);
  blocked.add('onedot');
  assert.equal((await first.rpc('tools/call')).status,404);
  assert.equal((await second.rpc('tools/call')).status,200);
  assert.equal((await third.rpc('tools/call')).status,200);
  blocked.delete('onedot');
  const originalPermissions=remoteEnv.STATE_STORE.remotePermissions;
  remoteEnv.STATE_STORE.remotePermissions=async(club,id)=>(await originalPermissions(club,id)).map(r=>
    id==='one'&&r.agent==='dot'?{...r,link:'replacement'}:r);
  assert.equal((await first.rpc('tools/call')).status,404);
  delete remoteEnv.BALY_SHARED_READ_ENABLED;
  assert.equal((await third.rpc('tools/list')).status,404);
  enabled=true;
  assert.equal((await remote.rpc('tools/call')).status,200);
  access.stop();
  assert.equal((await c.rpc('tools/call')).status,403);
});
