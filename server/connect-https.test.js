import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:https';
import { randomBytes, createHash } from 'node:crypto';
import selfsigned from 'selfsigned';
import worker from './index.js';
import {createConnectSupervisor} from './connect-supervisor.js';

// Local transport only: generated certificate, no external providers, no persistent store.
async function loopback(t, env) {
  const tls = await selfsigned.generate([{name:'commonName',value:'localhost'}], {
    algorithm:'sha256', keySize:2048,
    extensions:[{name:'subjectAltName',altNames:[{type:7,ip:'127.0.0.1'}]}]
  });
  const server = createServer({key:tls.private,cert:tls.cert},async (incoming,outgoing)=>{
    try {
      const chunks=[];
      for await (const data of incoming) chunks.push(data);
      const res=await worker.fetch(new Request(env.BALY_MCP_ORIGIN+incoming.url,{
        method:incoming.method,headers:incoming.headers,body:chunks.length?Buffer.concat(chunks):undefined
      }),env);
      outgoing.writeHead(res.status,Object.fromEntries(res.headers));
      outgoing.end(Buffer.from(await res.arrayBuffer()));
    } catch { outgoing.writeHead(500).end(); }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const port=server.address().port;
  env.BALY_MCP_ORIGIN='https://127.0.0.1:'+port;
  return (path,body,headers={})=>new Promise((resolve,reject)=>{
    const form=body instanceof URLSearchParams;
    const req=request({hostname:'127.0.0.1',port,path,agent:false,ca:tls.cert,rejectUnauthorized:true,
      method:body?'POST':'GET',headers:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json',...headers},
      timeout:5000},res=>{
        let raw='';
        res.setEncoding('utf8');
        res.on('data',data=>{raw+=data;});
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,json:()=>JSON.parse(raw)}));
      });
    req.on('error',reject);
    req.on('timeout',()=>req.destroy(new Error('Loopback timeout')));
    req.end(form?body.toString():JSON.stringify(body));
  });
}

for(const renewable of [false,true])
for(const actions of [false,true]) test('HTTPS loopback: login, consent, PKCE, MCP actions='+actions+' renewable='+renewable,async t=>{
  const phone='0500000000',id='synthetic';
  const user={id,role:'TRAINEE',phone,name:'Fixture',membershipType:'OPEN_GYM',personalTrainingRemaining:3};
  const payload={users:[user],sessions:[],openGymSessions:[
    {date:'2099-01-05',timeSlot:'18:00-19:00',registeredUsers:[id,'unrelated']},
    {date:'2099-01-06',timeSlot:'18:00-19:00',registeredUsers:['unrelated']}]};
  payload.openGymSessions[1].id='open';
  const writes=[];
  const original=structuredClone(payload);
  let otp;
  const sessions=new Map();
  const account={role:'TRAINEE',user_id:id};
  const store={
    getClubState:async()=>({payload,revision:1+writes.length}),
    async changeCalendarBooking(_,who,input,revision){
      writes.push([who,input.sessionId,input.action,revision]);
      const row=payload.openGymSessions[1];
      if(input.action==='BOOK') row.registeredUsers.push(who);
      else row.registeredUsers=row.registeredUsers.filter(x=>x!==who);
      return {receipt:{status:input.action==='BOOK'?'REGISTERED':'CANCELLED'}};
    },
    getAccountByLogin:async(_,login)=>login===phone?account:null,
    getAccount:async(_,key)=>key===id?account:null,
    createSession:async(key,club_id,user_id)=>sessions.set(key,{club_id,user_id}),
    getSession:async key=>sessions.get(key),deleteSession:async key=>sessions.delete(key),
    getOtpRequestStats:async()=>({requestsLastHour:0}),
    createOtpChallenge:async v=>{otp={...v,expires_at:v.expiresAt,attempts:0,max_attempts:v.maxAttempts};},
    getLatestOtpChallenge:async()=>otp,
    consumeOtpChallenge:async(key,digest)=>{
      if (!otp || otp.id!==key || digest!==otp.codeHash) return false;
      otp=null;
      return true;
    }
  };
  const env={CLUB_ID:'local',STATE_STORE:store,BALY_MCP_MODE:'private-read',BALY_CONNECT_TRAINEE_ID:id,
    SMS_TEST_MODE:'true',SMS_OTP_SIGNING_SECRET:randomBytes(32).toString('hex')};
  const call=await loopback(t,env);
  const origin=env.BALY_MCP_ORIGIN;
  let saved;
  store.changeRemoteBooking=(club,user,input,revision,grant)=>{
    assert.equal(grant.durable.grant_id,saved.grant_id);
    assert.equal(grant.live(),true);
    return store.changeCalendarBooking(club,user,input,revision);
  };
  if(renewable)store.agents={
    async issue(club,resource,client_id,previous,consent){
      if(!consent && (!saved || saved.refresh_token!==previous || saved.client_id!==client_id))return null;
      const pair={access_token:randomBytes(32).toString('base64url'),refresh_token:randomBytes(32).toString('base64url'),expires_in:900};
      saved={...pair,client_id,agent:consent?.agent??saved.agent,user_id:id,grant_id:'fixture',access_until:new Date(Date.now()+900000)};
      return pair;
    },
    status:async()=>saved,
    access:async(c,r,key)=>saved?.access_token===key && saved.access_until>Date.now()?saved:null,
    revoke:async()=>{saved=null;}
  };
  let config;
  store.getConnectAccess=async()=>({generation:'fixture1',trainee:id,revision:1,booking:actions});
  const supervisor=createConnectSupervisor({origin,read:async()=>JSON.stringify(config)});
  t.after(supervisor.close);
  env.connectHandler=supervisor.handle;
  assert.equal((await call('/mcp',{})).status,404);
  assert.equal(supervisor.running(),false);
  config={version:2,enabled:true,trainee:'',generation:'fixture1'};
  const discovery=await call('/mcp',{jsonrpc:'2.0',method:'initialize',id:1});
  assert.equal(discovery.status,200);
  for (const [method,key] of [['resources/list','resources'],['resources/templates/list','resourceTemplates'],['prompts/list','prompts']]) {
    const probe=await call('/mcp',{jsonrpc:'2.0',method,id:4});
    assert.deepEqual(probe.json().result,{[key]:[]});
  }
  const catalog=await call('/mcp',{jsonrpc:'2.0',method:'tools/list',id:2});
  const definitions=(await catalog.json()).result.tools;
  assert.equal(definitions.length,actions?7:3);
  for (const tool of definitions) {
    assert.ok(tool.title);
    assert.deepEqual(tool.securitySchemes,[{type:'oauth2',scopes:tool.name.startsWith('read_')?['baly.read']:['baly.read','baly.book']}]);
    const denied=await call('/mcp',{jsonrpc:'2.0',method:'tools/call',id:3,params:{name:tool.name,arguments:{}}});
    assert.equal(denied.status,401);
    assert.ok(denied.headers['www-authenticate'].includes(origin+'/.well-known/oauth-protected-resource/mcp'));
  }
  const meta=(await call('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(meta.resource,origin+'/mcp');
  const issuer=(await call('/.well-known/oauth-authorization-server')).json();
  assert.equal(issuer.issuer,origin);
  const verifier=randomBytes(32).toString('base64url');
  const client={client_id:'baly-chatgpt-pilot',resource:meta.resource,
    redirect_uri:'https://chatgpt.com/connector_platform_oauth_redirect'};
  const params=new URLSearchParams({...client,response_type:'code',state:'test-state',scope:'baly.read',
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  if(actions) params.set('scope','baly.read baly.book');
  const begin=await call(new URL(issuer.authorization_endpoint).pathname+'?'+params);
  assert.equal(begin.status,303);
  const target=new URL(begin.headers.location);
  assert.equal(target.origin,origin);
  const consent={request:target.searchParams.get('request'),userId:id,action:'approve'};
  assert.equal((await call('/api/connect-read',consent,{origin})).status,404);
  const sms=await call('/api/auth/request-phone-code',{phone,purpose:'LOGIN'},{origin});
  assert.equal(sms.status,202);
  assert.equal(sms.json().testMode,true);
  const login=await call('/api/auth/phone-login',{phone,otp:'1111'},{origin});
  assert.equal(login.status,200);
  const browser={origin,cookie:login.headers['set-cookie'][0].split(';')[0]};
  if(renewable){
    assert.equal((await call('/api/connect-read',{...consent,action:'status'},browser)).json().renewable,true);
    assert.equal((await call('/api/connect-read',consent,browser)).status,404);
    consent.renewable=true;
  }
  if(actions){
    assert.equal((await call('/api/connect-read',consent,browser)).status,404);
    consent.booking=true;
  }
  const approve=await call('/api/connect-read',consent,browser);
  assert.equal(approve.status,200);
  const next=new URL(approve.json().next);
  assert.ok(next.origin+next.pathname===client.redirect_uri);
  assert.equal(next.searchParams.get('iss'),origin);
  assert.equal(next.searchParams.get('state'),'test-state');
  const form=new URLSearchParams({...client,code:next.searchParams.get('code'),code_verifier:verifier,grant_type:'authorization_code'});
  const tokenPath=new URL(issuer.token_endpoint).pathname;
  const exchanges=await Promise.all([call(tokenPath,form),call(tokenPath,form)]);
  assert.deepEqual(exchanges.map(r=>r.status).sort(),[200,400]);
  const token=exchanges.find(r=>r.status===200).json();
  const rpc=(method,params={},id=1)=>call('/mcp',{jsonrpc:'2.0',method,params,id},
    {Authorization:'Bearer '+token.access_token,Accept:'application/json, text/event-stream'});
  assert.equal((await rpc('initialize',{protocolVersion:'2025-06-18'})).status,200);
  assert.equal((await call('/mcp',{jsonrpc:'2.0',method:'notifications/initialized'},
    {Authorization:'Bearer '+token.access_token})).status,202);
  assert.equal((await rpc('tools/list')).json().result.tools.length,actions?7:3);
  const draft=(await rpc('tools/call',{name:'prepare_membership_review',arguments:{change:'ADD_MEMBER'}})).json();
  if(actions){
    const link=new URL(JSON.parse(draft.result.content[0].text).url);
    const review={action:'review',key:link.searchParams.get('agentReview')};
    assert.equal((await call('/api/connect-read',review,{origin})).status,404);
    assert.equal((await call('/api/connect-read',review,browser)).json().change,'ADD_MEMBER');
  } else assert.ok(draft.error);
  const read=()=>rpc('tools/call',{name:'read_my_bookings',arguments:{}});
  const result=JSON.parse((await read()).json().result.content[0].text);
  assert.deepEqual(result.bookings,[{date:'2099-01-05',time:'18:00',kind:'OPEN_GYM',status:'REGISTERED'}]);
  assert.equal(result.personalRemaining,3);
  assert.deepEqual(writes,[]);
  if(actions){
    const invoke=async(name,args)=>JSON.parse((await rpc('tools/call',{name,arguments:args})).json().result.content[0].text);
    for(const [name,status] of [['book_training','REGISTERED'],['cancel_training','CANCELLED']]){
      const {slot}=(await invoke('list_training_slots',{date:'2099-01-06'})).items[0];
      assert.equal((await invoke(name,{slot})).status,status);
      assert.equal((await invoke(name,{slot})).status,status);
    }
    assert.deepEqual(writes,[[id,'open','BOOK',1],[id,'open','CANCEL',2]]);
  }
  if(renewable){
    const renew=(extra={})=>call(tokenPath,new URLSearchParams({client_id:client.client_id,
      grant_type:'refresh_token',refresh_token:token.refresh_token,...extra}));
    saved.access_until=new Date(0);
    assert.equal((await read()).status,401);
    assert.equal((await renew({client_id:'other'})).status,400);
    if(!actions)assert.equal((await renew({scope:'baly.read baly.book'})).status,400);
    const nextPair=(await renew()).json();
    assert.equal(nextPair.scope,actions?'baly.read baly.book':'baly.read');
    assert.notEqual(nextPair.refresh_token,token.refresh_token);
    Object.assign(token,nextPair);
    assert.equal((await read()).status,200);
    assert.equal((await call('/api/connect-read',{userId:id,action:'revoke'},browser)).status,200);
    assert.equal((await read()).status,401);
    assert.equal((await renew()).status,400);
  }
  assert.equal((await call('/api/auth/logout',{},browser)).status,200);
  assert.equal((await read()).status,401);
  config={version:1,enabled:false};
  assert.equal((await call('/mcp',{})).status,404);
  assert.equal(supervisor.running(),false);
  assert.equal((await call('/api/auth/session')).status,401);
  assert.deepEqual(payload,original);
});
