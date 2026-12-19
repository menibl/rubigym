import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadConnection} from './connect-read.js';
import worker from './index.js';
import {createAuthenticatedSession} from './auth.js';

test('private MCP: real session route and PKCE with synthetic data only',async()=>{
  const origin='https://club.test', client_id='baly-chatgpt-pilot';
  const redirect_uri='https://chatgpt.com/connector_platform_oauth_redirect';
  const resource=origin+'/mcp', sessions=new Map();
  const person={id:'one',role:'TRAINEE',name:'private',membershipType:'OPEN_GYM',membershipExpiry:'2099-02-01'};
  const payload={users:[person],sessions:[{date:'2099-01-01',time:'12:00',registeredUsers:['one','other'],title:'private'},
    {date:'2099-01-01',time:'15:00',isPersonalTraining:true,registeredUsers:['other']}],openGymSessions:[]};
  const before=structuredClone(payload);
  const store={createSession:async(key,club_id,user_id)=>sessions.set(key,{club_id,user_id}),
    getSession:async key=>sessions.get(key),getClubState:async()=>({payload}),
    getAccount:async(_,id)=>({user_id:id,role:id==='manager'?'MANAGER':'TRAINEE'})};
  const env={connectHandler:createReadConnection(),CLUB_ID:'test',STATE_STORE:store,BALY_MCP_MODE:'private-read',BALY_MCP_ORIGIN:origin,BALY_CONNECT_TRAINEE_ID:'one'};
  const call=(path,options={})=>worker.fetch(new Request(origin+path,options),env);
  const verifier='v'.repeat(64);
  const params={client_id,redirect_uri,resource,scope:'baly.read',response_type:'code',state:'random',
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')};
  const auth=(extra={})=>call('/connect/authorize?'+new URLSearchParams({...params,...extra}));
  assert.equal((await auth({redirect_uri:'https://other.test'})).status,400);
  assert.equal((await auth({resource:origin})).status,400);
  assert.equal((await auth({code_challenge_method:'plain'})).status,400);
  const start=await auth();
  let request=new URL(start.headers.get('location')).searchParams.get('request');
  const consent=async(action,id='one',source=origin)=>call('/api/connect-read',{method:'POST',
    headers:{origin:source,'Content-Type':'application/json',Cookie:(await createAuthenticatedSession(store,'test',id)).cookie},
    body:JSON.stringify({action,request,userId:id})});
  for(const id of ['other','manager']) assert.equal((await consent('approve',id)).status,404);
  assert.equal((await consent('approve','one','https://foreign.test')).status,404);
  let next=new URL((await (await consent('approve')).json()).next);
  assert.equal(next.searchParams.get('iss'),origin);
  assert.equal(next.searchParams.get('state'),'random');
  assert.equal((await consent('approve')).status,400);
  const token=(code_verifier=verifier)=>call('/connect/token',{method:'POST',body:new URLSearchParams({
    code_verifier,client_id,resource,redirect_uri,grant_type:'authorization_code',code:next.searchParams.get('code')})});
  assert.equal((await token('z'.repeat(64))).status,400);
  let bearer=(await (await token()).json()).access_token;
  assert.equal((await token()).status,400);
  const rpc=(method,name,args={})=>call('/mcp',{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},
    body:JSON.stringify({id:1,jsonrpc:'2.0',method,params:{name,arguments:args}})});
  const list=(await (await rpc('tools/list')).json()).result.tools;
  assert.deepEqual(list.map(t=>t.name),['read_my_bookings','read_my_membership','read_club_schedule']);
  for(const {name} of list) {
    const data=(await (await rpc('tools/call',name)).json()).result.content[0].text;
    assert.doesNotMatch(data,/private|other|15:00/);
    assert.match(data,name==='read_my_membership'?/2099-02-01/:/12:00/);
  }
  for(const [name,args] of [['pay',{}],['register',{}],['read_my_bookings',{id:'other'}]])
    assert.equal((await (await rpc('tools/call',name,args)).json()).error.code,-32602);
  await consent('revoke');
  assert.equal((await rpc('tools/list')).status,401);
  request=new URL((await auth()).headers.get('location')).searchParams.get('request');
  next=new URL((await (await consent('approve')).json()).next);
  bearer=(await (await token()).json()).access_token;
  assert.equal((await rpc('initialize')).status,200);
  sessions.clear();
  assert.equal((await rpc('tools/call','read_my_bookings')).status,401);
  request=new URL((await auth()).headers.get('location')).searchParams.get('request');
  next=new URL((await (await consent('approve')).json()).next);
  sessions.clear();
  assert.equal((await token()).status,400);
  assert.deepEqual(payload,before);
});

test('default off; metadata and bearer challenge when enabled',async()=>{
  const issuer='https://club.test',handle=createReadConnection();
  const env={BALY_MCP_ORIGIN:issuer,BALY_CONNECT_TRAINEE_ID:'one',BALY_MCP_MODE:'private-read'};
  const req=new Request(issuer+'/mcp',{method:'POST'});
  assert.equal((await handle(req,{})).status,404);
  const challenge=await handle(req,env);
  assert.equal(challenge.status,401);
  assert.match(challenge.headers.get('WWW-Authenticate'),/oauth-protected-resource/);
  const metadata=await handle(new Request(issuer+'/.well-known/oauth-protected-resource/mcp'),env);
  assert.equal((await metadata.json()).resource,issuer+'/mcp');
});
