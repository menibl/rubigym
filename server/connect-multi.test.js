import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stagingPilot} from '../connect/staging-pilot.js';
import {remoteAgents} from './remote-agents.js';
import {commitCalendarBooking} from './calendar-booking-store.js';

test('remote booking cannot commit after a grant or a live flow is lost while waiting for a lock',async()=>{
  for(const dbGranted of [true,false]){
    const queries=[];
    const client={release(){},async query(sql,params){
      queries.push(sql);
      if(sql.includes('FROM club_state'))return {rows:[{revision:3,payload:{}}]};
      if(sql.includes('remote_agent_access')){
        assert.deepEqual(params,['club','member','dot','grant']);
        return {rowCount:Number(dbGranted)};
      }
    }};
    const result=await commitCalendarBooking({connect:async()=>client},'club','member',{},()=>assert.fail(),3,
      {agent:'dot',link:'grant',live:()=>!dbGranted});
    assert.equal(result.rejected,true);
    assert.equal(queries.at(-1),'ROLLBACK');
  }
});

test('only the manager may enable booking; read grants cannot be upgraded implicitly',async()=>{
  const origin='https://pilot.test';
  const calls=[];
  const env={BALY_REMOTE_PILOT_ORIGIN:origin,BALY_SHARED_READ_ENABLED:'true',CLUB_ID:'fixture',
    STATE_STORE:{updateRemotePermission:(...args)=>{calls.push(args);return {link:'grant'};},remotePermissions:()=>[]}};
  const request=(role,action)=>remoteAgents(new Request(origin+'/api/admin/remote-agents',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({action,agent:'dot',trainee:'member',booking:true})}),env,
    async()=>({account:{role,user_id:'actor'},session:{club_id:'fixture',user_id:'actor'}}));
  assert.equal((await request('TRAINEE','book')).status,404);
  assert.equal((await request('MANAGER','enable')).status,200);
  assert.equal((await request('MANAGER','book')).status,200);
  assert.deepEqual(calls.map(args=>args.at(-1)),[false,true]);
});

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
    const target=remote==='one'?'one-'+agent:remote==='actions'?'actions-'+agent:remote==='shared'?'shared-'+agent:link;
    const grok=agent==='grok'||agent==='grokbot'||agent==='groklocal';
    const prefix=grok?'/agents/grok':remote==='two'?'/agents/unified':remote?'/agents/'+target:'';
    const channel=remote==='two'?'two-'+agent:target;
    const route=remote?(req,identity)=>remoteAgents(req,remoteEnv,identity):connection(id,agent);
    const call=(path,options,who=id)=>route(new Request(origin+(remote&&path==='/api/connect-read'?'/api/remote-consent?remote='+channel:prefix+path),options),async()=>({session:session(who),account:account(who)}));
    const claude=agent==='claude';
    const code_verifier='v'.repeat(64);
    const common={client_id:claude?'baly-claude-pilot':'baly-chatgpt-pilot',resource:origin+prefix+'/mcp',
      redirect_uri:claude?'https://claude.ai/api/mcp/auth_callback':'https://chatgpt.com/connector_platform_oauth_redirect'};
    if(agent==='local'||agent==='muse'||grok){
      common.redirect_uri=agent==='muse'?'https://agent.meta.ai/api/hatch/oauth/callback':agent==='groklocal'?'http://localhost:8787/callback':grok?(agent==='grok'?'https://grok.com/connectors-oauth-exchange-code/':
        'https://www.cursor.com/agents/mcp/oauth/callback'):'http://127.0.0.1:41951/callback';
      if(grok||agent==='muse')delete common.resource;
      const redirects=agent==='grokbot'?['http://localhost:8787/callback']:
        agent==='groklocal'?['https://www.cursor.com/agents/mcp/oauth/callback',common.redirect_uri]:[common.redirect_uri];
      const registration=await call('/connect/register',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({redirect_uris:redirects,token_endpoint_auth_method:'none'})});
      assert.equal(registration.status,201);
      const registered=await registration.json();
      assert.deepEqual(registered.redirect_uris,redirects);
      common.client_id=registered.client_id;
      if(agent==='muse')assert.equal(common.client_id,'baly-meta-muse');
      if(grok)assert.equal(common.client_id,'baly-grok-auto');
    }
    const params=new URLSearchParams({...common,response_type:'code',state:'fixture',scope:mode==='book'?'baly.read baly.book':'baly.read',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
    const start=await call('/connect/authorize?'+params);
    if(remote==='two')assert.equal(new URL(start.headers.get('location')).searchParams.get('remote'),channel);
    const request=new URL(start.headers.get('location')).searchParams.get('request');
    const approve=who=>call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({userId:who,request,action:'approve',booking:mode==='book'})},who);
    assert.equal((await approve('other')).status,404);
    if(remote==='one'||remote==='two'){
      assert.equal((await approve(id)).status,404);
      const status=await call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({userId:id,request,action:'status'})});
      assert.equal((await status.json()).booking,true);
      assert.equal((await approve('other')).status,404);
      const differentBrowser=await route(new Request(origin+'/api/remote-consent?remote='+channel,{
        method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({userId:id,request,action:'approve',booking:true})
      }),async()=>({account:account(id),session:{...session(id),tokenHash:'different'}}));
      assert.equal(differentBrowser.status,404);
    }
    if(remote==='actions'){
      const status=await call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({userId:id,request,action:'status'})});
      if(id==='two'){assert.equal(status.status,404);assert.equal((await status.json()).reason,'permission');return;}
      assert.equal((await status.json()).booking,true);
      assert.equal((await call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({userId:id,request,action:'approve',booking:false})})).status,404);
    }
    const callback=new URL((await (await approve(id)).json()).next);
    assert.equal(callback.origin+callback.pathname,common.redirect_uri);
    const token=await call('/connect/token',{method:'POST',body:new URLSearchParams({...common,code_verifier,
      grant_type:'authorization_code',code:callback.searchParams.get('code')})});
    const bearer=(await token.json()).access_token;
    const rpc=(method,auth=bearer,name='read_my_membership',args={})=>call('/mcp',{method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{name,arguments:args}})});
    const listed=(await (await rpc('tools/list')).json()).result.tools;
    assert.equal(listed.length,['one','two'].includes(remote)?9:mode==='book'?7:3);
    for(const tool of listed){
      assert.ok(tool.title?.trim());
      for(const hint of ['readOnlyHint','openWorldHint','destructiveHint'])assert.equal(typeof tool.annotations[hint],'boolean');
    }
    return {rpc,bearer,call};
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
  remoteEnv.STATE_STORE.remotePermissions=async(club,id)=>(await originalPermissions(club,id)).map(r=>({...r,booking:id==='one'}));
  await login('two','dot','book','actions');
  const self=await remoteAgents(new Request(origin+'/api/my-agents'),remoteEnv,async()=>({session:session('two'),account:account('two')}));
  assert.deepEqual(await self.json(),[{agent:'dot',booking:false},{agent:'claude',booking:false}]);
  const date='2099-12-15';
  const row={id:'open',date,timeSlot:'18:00-19:00',registeredUsers:[]};
  let writes=0;
  remoteEnv.STATE_STORE.getClubState=()=>({revision:1,payload:{users,openGymSessions:[row]}});
  remoteEnv.STATE_STORE.changeRemoteBooking=async(club,id,input,revision,grant)=>{
    assert.equal(id,'one');assert.equal(grant.live(),true);
    assert.equal(grant.link,'one'+grant.agent);
    writes++;
    row.registeredUsers=input.action==='BOOK'?[id]:[];
    return {receipt:{status:input.action==='BOOK'?'REGISTERED':'CANCELLED'}};
  };
  for(const agent of ['dot','claude']){
    const client=await login('one',agent,'book','actions');
    const run=async(name,args)=>JSON.parse((await (await client.rpc('tools/call',undefined,name,args)).json()).result.content[0].text);
    const slot=async()=>({slot:(await run('list_training_slots',{date})).items[0].slot});
    const selection=await slot();
    const before=writes;
    assert.equal((await run('book_training',selection)).status,'REGISTERED');
    await run('book_training',selection);
    assert.equal(writes,before+1);
    assert.equal((await run('cancel_training',await slot())).status,'CANCELLED');
    const draft=await run('prepare_membership_review',{change:'ADD_MEMBER'});
    const key=new URL(draft.url).searchParams.get('agentReview');
    const review=who=>client.call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({userId:who,action:'review',key})},who);
    assert.equal((await review('two')).status,404);
    assert.equal((await (await review('one')).json()).change,'ADD_MEMBER');
    blocked.add('one'+agent);
    assert.equal((await client.rpc('tools/call')).status,404);
    blocked.delete('one'+agent);
  }
  assert.equal(writes,4);
  remoteEnv.BALY_CONNECT_ONE='true';
  blocked.add('twodot');
  const member=await login('two','dot','book','one');
  {
  const issuer=origin+'/agents/unified';
  const discovery=()=>remoteAgents(new Request(origin+'/.well-known/oauth-authorization-server/agents/unified'),remoteEnv);
  assert.equal((await discovery()).status,404);
  remoteEnv.BALY_CONNECT_TWO='true';
  const metadata=await (await discovery()).json();
  assert.equal(metadata.registration_endpoint,issuer+'/connect/register');
  const register=redirect=>remoteAgents(new Request(metadata.registration_endpoint,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:[redirect],token_endpoint_auth_method:'none'})}),remoteEnv);
  assert.equal((await register('https://example.invalid/callback')).status,400);
  for(const uri of ['http://127.0.0.1.example.com:1234/callback','http://localhost:9000/callback?next=a','http://127.0.0.1:99999/callback']){
    assert.equal((await register(uri)).status,400);
  }
  const local=await login('two','local','book','two');
  assert.equal((await (await register('https://claude.ai/api/mcp/auth_callback')).json()).client_id,'baly-claude-pilot');
  const [dot2,claude2,other2]=await Promise.all([login('two','dot','book','two'),login('two','claude','book','two'),login('one','dot','book','two')]);
  const [web,bot,desktop]=await Promise.all(['grok','grokbot','groklocal'].map(agent=>login('two',agent,'book','two')));
  for(const uri of ['http://localhost:8787/callback?next=x','https://www.cursor.com.evil.invalid/agents/mcp/oauth/callback']){
    assert.equal((await bot.call('/connect/register',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({redirect_uris:['http://localhost:8787/callback',uri]})})).status,400);
    assert.equal((await bot.call('/connect/authorize?'+new URLSearchParams({client_id:'baly-grok-auto',redirect_uri:uri}))).status,404);
  }
  for(const method of ['initialize','tools/list']){
    const request={method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:1,jsonrpc:'2.0',method})};
    const challenge=await bot.call('/mcp',request);
    assert.equal(challenge.status,401);
    assert.ok(challenge.headers.get('www-authenticate').includes('/agents/grok/mcp'));
    assert.equal((await dot2.call('/mcp',request)).status,200);
    assert.equal((await bot.rpc(method,dot2.bearer)).status,401);
    assert.equal((await dot2.rpc(method,web.bearer)).status,401);
  }
  assert.equal((await bot.call('/connect/register',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({redirect_uris:['https://grok.com/connectors-oauth-exchange-code/?other=1']})})).status,400);
  assert.equal((await dot2.rpc('tools/list',member.bearer)).status,401);
  const muse=await login('two','muse','book','two');
  assert.equal((await muse.rpc('tools/call')).status,200);
  assert.equal((await bot.rpc('tools/list',muse.bearer)).status,401);
  assert.equal((await muse.call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({action:'revoke',userId:'two'})})).status,200);
  assert.equal((await muse.rpc('tools/call')).status,401);
  assert.equal((await claude2.rpc('tools/list')).status,200);
  assert.equal((await claude2.call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({action:'revoke',userId:'two'})})).status,200);
  assert.equal((await claude2.rpc('tools/call')).status,401);
  for(const client of [dot2,other2,member,local,web,bot,desktop])assert.equal((await client.rpc('tools/list')).status,200);
  }
  const invoke=async(name,args)=>JSON.parse((await (await member.rpc('tools/call',undefined,name,args)).json()).result.content[0].text);
  remoteEnv.STATE_STORE.getClubState=()=>({revision:1,payload:{users,settings:{membershipPlans:[{id:'OPEN_GYM',category:'PRIMARY',active:true}]}}});
  assert.equal((await invoke('read_purchase_options',{})).members.length,1);
  const offer=await invoke('prepare_purchase',{kind:'PERSONAL',lines:[{member:'self',plan:'OPEN_GYM'}]});
  const offerURL=new URL(offer.url);
  assert.equal(offerURL.searchParams.get('remote'),'one-dot');
  const readReview=who=>member.call('/api/connect-read',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({action:'review',userId:who,key:offerURL.searchParams.get('agentReview')})},who);
  assert.equal((await readReview('one')).status,404);
  assert.equal((await (await readReview('two')).json()).membershipType,'OPEN_GYM');
  assert.equal(writes,4);
  delete remoteEnv.BALY_CONNECT_ONE;
  assert.equal((await member.rpc('tools/call')).status,404);
  blocked.delete('twodot');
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
