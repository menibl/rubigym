// Full client-adapter -> HTTP -> original worker -> PostgreSQL -> fake-provider flow.
// No production configuration, scheduler, network service or environment file is used.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import pg from 'pg';
import {createDatabaseStore} from '../server/database.js';
import worker from '../server/index.js';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {extname,sep} from 'node:path';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const [portArg,optIn]=process.argv.slice(2);
const serve=process.argv.includes('--serve');
const strict=process.argv.includes('--strict-provider');
const individual=process.argv.includes('--individual');
const unified=process.argv.includes('--connect-two');
const connectOne=unified||process.argv.includes('--connect-one');
const grok=unified&&process.argv.includes('--grok');
const desktop=grok&&process.argv.includes('--desktop');
const muse=unified&&process.argv.includes('--muse');
const channel=muse?'two-muse':desktop?'two-groklocal':grok?'two-grokbot':unified?'two-dot':'one-dot';
const productionClient=process.argv.includes('--production-client');
const productionChat=process.argv.includes('--production-chat');
const productionCsp=process.argv.includes('--production-csp');
const recoveryFault=process.argv.includes('--recovery-network');
assert.ok(!recoveryFault || strict,'Network recovery fixture requires explicit pending/completion evidence');
// Reuse the exact production policy, including its prohibition on inline CSS.
// This affects only the isolated fixture server, never production configuration.
const caddySource=await readFile(resolve(root,'deploy/Caddyfile'),'utf8');
const csp=caddySource.match(/Content-Security-Policy "([^"]+)"/)[1];
assert.ok(!productionChat || productionClient,'Production chat matrix must use production client flags');
assert.ok(!serve || !strict,'Strict matrix is automated and cannot serve a browser');
assert.equal(optIn,'--isolated-postgres');
const dbPort=Number(portArg);assert.ok(Number.isInteger(dbPort) && dbPort>1024);
const database=`gymflow_chat_e2e_${Date.now()}`;
assert.match(database,/^gymflow_chat_e2e_\d+$/);
const admin=new pg.Client({host:'127.0.0.1',port:dbPort,user:'gymflow_test',database:'postgres',ssl:false});
await admin.connect();
try{
  // The client always connects to loopback. In CI Docker's published-loopback
  // port legitimately reports a private container inet_server_addr() in SQL.
  assert.equal(admin.connectionParameters.host,'127.0.0.1');
  const identity=(await admin.query('SELECT current_database() AS db,current_user AS role,version()')).rows[0];
  assert.equal(identity.db,'postgres');assert.equal(identity.role,'gymflow_test');assert.match(identity.version,/PostgreSQL 17\./);
  await admin.query(`CREATE DATABASE "${database}"`);
}finally{await admin.end();}
const dbUrl=`postgresql://gymflow_test@127.0.0.1:${dbPort}/${database}`;
const store=await createDatabaseStore(dbUrl,'false');
const catalog=[{id:'OPEN_GYM',label:'Fixture Open',price:281,active:true,category:'PRIMARY',paymentMode:'RECURRING',billingPeriod:'MONTHLY_ANNUAL_COMMITMENT'},
  {id:'WORKOUT_COACHING',label:'Fixture Program',price:300,active:true,category:'ADD_ON',paymentMode:'ONE_TIME',billingPeriod:'THREE_MONTHS'},
  {id:'PERSONAL_TRAINING',label:'Fixture Personal',price:173,active:true,category:'ADD_ON',paymentMode:'ONE_TIME',billingPeriod:'SESSION_PACK',supportsTrainingCard:true},
  {id:'DUO_TRAINING',label:'Fixture Duo',price:141,active:true,category:'ADD_ON',paymentMode:'ONE_TIME',billingPeriod:'SESSION_PACK',supportsTrainingCard:true}];
await store.putClubState('isolated-chat',{users:[],payments:[],messages:[],settings:{membershipPlans:catalog},discountCodes:[{id:'fixture-discount',code:'SAVE13',discountPercent:13,isSingleUse:true,isUsed:false}]},0);
let origin,providerCreates=0,providerReads=0,externalAttempts=0,httpRequests=0,quoteRequests=0,cookie='',assigned='';
let dropNextCreateResponse=false,reloads=0;
// Even the auto-completing fixture must stay unpaid while the test is checking
// simultaneous page creation/back navigation. Otherwise one caller can observe
// a fictitious completed sale before the first caller even records its page.
let autoComplete=false;
const signed=new Map(),redirects=new Map(),finished=new Set(),timingRecords=[];
const env={STATE_STORE:store,CLUB_ID:'isolated-chat',REQUEST_TIMING_LOG:record=>timingRecords.push(record),SMS_TEST_MODE:'true',SMS_OTP_SIGNING_SECRET:'isolated-fixture-only-signing-value',
  RIVHIT_ENVIRONMENT:'test',RIVHIT_GROUP_PRIVATE_TOKEN:'isolated-fixture-only',RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN:'isolated-fixture-only',
  PAYMENT_SIGNING_SECRET:'isolated-fixture-payment-only',RIVHIT_ENABLE_RECURRING:'true',RIVHIT_ENABLE_FAMILY_SPLIT_RECURRING:'true',RIVHIT_RECURRING_CALENDAR_VERIFIED:'true',
  RIVHIT_FETCH:async(url,init)=>{
    const body=JSON.parse(init.body);
    if(url.endsWith('/GetUrl')){
      const id=`fixture-sale-${++providerCreates}`;
      signed.set(id,{SaleId:id,Custom1:body.Custom1,Amount:body.Items[0].UnitPrice,TransactionAmount:body.Items[0].UnitPrice,
        CustomerTransactionId:`fixture-tx-${providerCreates}`,...(body.CreateRecurringSale ? {RecurringId:`fixture-series-${providerCreates}`,RecurringSaleChargeNumber:0,TransactionStatus:0,TransactionParamJ:5}:{})});
      redirects.set(id,body.RedirectURL);
      return Response.json({Status:0,URL:`https://testicredit.rivhit.co.il/payment/${id}`,PrivateSaleToken:id});
    }
    providerReads++;
    if(url.endsWith('/RecurringSaleList'))return Response.json({RecurringSales:[]});
    if(url.endsWith('/SaleDetails')){const id=body.SalePrivateToken || body.SaleId;return Response.json({Status:0,data:(serve || strict || !autoComplete) && !finished.has(id) ? []:[signed.get(id)]});}
    if(url.endsWith('/Verify'))return Response.json({Status:'VERIFIED'});
    throw new Error('Unrecognized fake-provider operation');
  }};
const originalFetch=globalThis.fetch;
const server=createServer(async(req,res)=>{
  if(productionCsp)res.setHeader('Content-Security-Policy',csp);
  try{
    const url=new URL(req.url,origin);
    if(!serve && url.pathname==='/index.html'){
      res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end('<!doctype html><title>Isolated fixture</title>');return;
    }
    if(serve && url.pathname==='/__mock_checkout'){
      const reference=new URL(url.searchParams.get('reference') || 'https://invalid.test/');
      const id=reference.pathname.split('/').pop();
      if(reference.origin!=='https://testicredit.rivhit.co.il' || !signed.has(id)){res.writeHead(404);res.end('Unknown fixture');return;}
      if(url.searchParams.get('complete')==='1'){finished.add(id);res.writeHead(302,{Location:redirects.get(id)});res.end();return;}
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end(`<html dir="rtl"><meta name="viewport" content="width=device-width"><h1>ספק תשלום מדומה בלבד</h1><p>אין להזין פרטי אשראי. אפשר לחזור לאפליקציה בלי להשלים, או להשלים את עסקת הדמה.</p><a href="${url.pathname+url.search}&complete=1">השלמת תשלום דמה וחזרה לאפליקציה</a></html>`);return;
    }
    if(serve && !url.pathname.startsWith('/api/')){
      const dist=resolve(root,'dist');const target=resolve(dist,'.'+decodeURIComponent(url.pathname==='/' ? '/index.html':url.pathname));
      if(!target.startsWith(dist+sep)){res.writeHead(403);res.end();return;}
      let content;try{content=await readFile(target);}catch{res.writeHead(404);res.end('Not found');return;}
      const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.mjs':'text/javascript'};
      res.writeHead(200,{'Content-Type':mime[extname(target)] || 'application/octet-stream','Cache-Control':'no-store'});res.end(content);return;
    }
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const result=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,
      ...(['GET','HEAD'].includes(req.method) ? {}:{body:Buffer.concat(chunks),duplex:'half'})}),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  }catch{res.writeHead(500);res.end(JSON.stringify({message:'Isolated test request failed'}));}
});
await new Promise(resolve=>server.listen(serve ? 55440:0,'127.0.0.1',resolve));
origin=`http://127.0.0.1:${server.address().port}`;env.PUBLIC_APP_URL=origin+'/';
if(productionCsp)assert.equal((await originalFetch(origin+'/healthz')).headers.get('Content-Security-Policy'),csp);
if(serve){
  globalThis.fetch=async()=>{externalAttempts++;throw new Error('External HTTP forbidden in the fixture server');};
  console.log(`Isolated chat UI: ${origin}/?screen=register — fictional data only; OTP 1111; no real provider/SMS.`);
  await new Promise(done=>process.once('SIGINT',done));
  await new Promise(done=>server.close(done));await store.close();process.exit(0);
}
const fakeStorage=()=>{const values=new Map();return{getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
globalThis.localStorage=fakeStorage();globalThis.sessionStorage=fakeStorage();
globalThis.window={location:{origin,hostname:'127.0.0.1',href:origin+'/',assign(url){assert.equal(new URL(url).origin,productionClient ? 'https://testicredit.rivhit.co.il':origin);assigned=url;},reload(){reloads++;}},
  history:{replaceState(_state,_title,url){window.location.href=new URL(url,origin).href;}},confirm:()=>true,alert:()=>{},dispatchEvent:()=>{}};
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string' ? input:input.url || input.href);
  if(url.origin!==origin){externalAttempts++;throw new Error('Non-loopback HTTP forbidden');}
  httpRequests++;
  if(url.pathname==='/api/payments/rivhit/create' && init.body && JSON.parse(init.body).quoteOnly)quoteRequests++;
  const response=await originalFetch(url,{...init,headers:{...Object.fromEntries(new Headers(init.headers)),...(cookie ? {Cookie:cookie}:{})}});
  const set=response.headers.get('Set-Cookie');if(set)cookie=set.split(';')[0];
  if(dropNextCreateResponse && url.pathname==='/api/payments/rivhit/family-split/create' && response.ok){
    dropNextCreateResponse=false;await response.body?.cancel();throw new TypeError('Fixture response lost after server commit');
  }
  return response;
};
try{
  const bundle=await build({stdin:{contents:`export {requestPhoneCode,verifyRegistrationPhone,registerServerUser,registerFamilyMember,getClubState,loginWithPassword} from './src/data/clubServer.ts'; export {requestOriginalCheckoutQuote,refreshOriginalCheckoutQuote,originalQuoteMatchesSelections,startRivhitPayment,continueFamilySplitPayment,getPendingRivhitPayment,clearPendingRivhitPayment} from './src/data/rivhitPayments.ts'; export {chatUiEnabled,chatUiAvailable} from './src/prototype/integration.ts'; export {connectionRecovery} from './src/data/connectionRecovery.ts';`,resolveDir:root},bundle:true,write:false,format:'esm',platform:'browser',
    define:{'__CONVERSATION_PROTOTYPE__':'false','__CHAT_ORIGINAL_TEST__':String(!productionClient),'__PRODUCTION_CHAT__':String(productionChat),'import.meta.env':JSON.stringify({VITE_APP_MODE:'server',VITE_API_URL:origin,VITE_PAYMENT_API_URL:origin})}});
  if(!strict){
    for(const role of ['MANAGER','COACH','CALENDAR_VIEWER']){
      const club='staff-fixture',id='fixture-'+role,session='session-'+role;
      const entry={clubId:club,userId:id,role,username:id,passwordHash:'not-a-valid-hash'};
      await store.upsertAccount(entry);
      await store.createSession(session,club,id,new Date(Date.now()+60000));
      const db=store.staffGrants[role],resource='fixture-'+role,clientId='sample',agent='dot';
      const original=await db.issue(club,resource,clientId,null,{id,session,agent,redirect:'https://example.invalid'});
      assert.equal(original.scope,'baly.'+role.toLowerCase()+'.read');
      const row=await db.access(club,resource,original.access_token);
      assert.equal(row.club_id,club);
      assert.ok(Math.abs(row.expires.getTime()-Date.now()-90*86400000)<60000);
      assert.ok(!await store.agents.access(club,resource,original.access_token));
      if(role==='MANAGER'){
        const namespace='fixture-edit',editClient='baly-preview-manager-edit-dot';
        const edit=await db.issue(club,namespace,editClient,null,{id,session,agent,redirect:'https://example.invalid'});
        assert.equal(edit.scope,'baly.manager.edit');
        const grant=await db.access(club,namespace,edit.access_token);
        const managerApproval={id,grantId:grant.grant_id,namespace,clientId:editClient,session,until:Date.now()+60000};
        const payload={users:[{id,role}],sessions:[],openGymSessions:[]};
        const saved=await store.putClubState(club,payload,0,{managerApproval});
        assert.equal(saved.conflict,false);
        await db.revoke(club,namespace,id,agent);
        assert.equal((await store.putClubState(club,payload,saved.revision,{managerApproval})).conflict,true);
        assert.equal((await store.changeCalendarBooking(club,'member',{},saved.revision,managerApproval)).rejected,true);
        assert.ok(await db.access(club,resource,original.access_token));
      }
      assert.ok(!await db.issue(club,resource+'-other',clientId,original.refresh_token));
      const rotated=await db.issue(club,resource,clientId,original.refresh_token);
      assert.deepEqual((await db.access(club,resource,rotated.access_token)).expires,row.expires);
      assert.ok(!await db.issue(club,resource,clientId,original.refresh_token));
      assert.ok(!await db.access(club,resource,rotated.access_token));
    }
  }
  const client=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  assert.equal(client.chatUiEnabled(),!productionClient || productionChat);
  window.location.href=origin+'/?ui=legacy';window.location.search='?ui=legacy';assert.equal(client.chatUiEnabled(),productionChat);
  window.location.search='?ui=chat';assert.equal(client.chatUiEnabled(),!productionClient || productionChat);
  await client.requestPhoneCode('0500000201','REGISTER');
  const phone=await client.verifyRegistrationPhone('0500000201','1111');
  const payer={id:phone.registrationUserId,name:'Fixture Parent',username:'fixture-parent',email:'parent@example.invalid',phone:'0500000201',password:'Fixture-Password-123!',role:'TRAINEE',birthDate:'1990-01-01',gender:'FEMALE',
    healthDeclarationSigned:true,healthDeclarationAnswers:{heart:'NO'},healthDeclarationSignatureName:'Fixture Parent',clubAgreementSigned:true,clubAgreementDate:'2026-11-26'};
  await client.registerServerUser(payer,undefined,[],phone.phoneVerificationToken);
  await client.loginWithPassword('fixture-parent',payer.password);
  const child={id:'fixture-child',name:'Fixture Child',username:'fixture-child',email:payer.email,phone:'',password:'Fixture-Child-123!',role:'TRAINEE',birthDate:'2012-01-01',gender:'FEMALE',healthDeclarationSigned:true,clubAgreementSigned:true,
    familyId:`fam-${payer.id}`,familyName:'Fixture Family',familyPayerId:payer.id,healthDeclarationParentConsent:true,healthDeclarationParentName:payer.name};
  if(!individual)await client.registerFamilyMember(child);
  const loaded=await client.getClubState();assert.equal(loaded.payload.users.length,individual ? 1:2);
  if(!individual)assert.equal(loaded.payload.users.find(user=>user.id===child.id).familyPayerId,payer.id);
  assert.equal(loaded.payload.users.find(user=>user.id===payer.id).birthDate,payer.birthDate);
  if(!individual)assert.equal(loaded.payload.users.find(user=>user.id===child.id).birthDate,child.birthDate);
  const selection=[{memberId:payer.id,memberName:payer.name,participation:'INCLUDED',membershipType:'OPEN_GYM'},
    {memberId:child.id,memberName:child.name,participation:'INCLUDED',membershipType:'PERSONAL_TRAINING',trainingSessionsCount:2,additionalPlans:[{membershipType:'DUO_TRAINING',trainingSessionsCount:1}]}];
  const request={userId:payer.id,userName:payer.name,email:payer.email,phone:payer.phone,membershipType:'FAMILY_MEMBERSHIP',mode:'PRIMARY',familyBillingMode:'CUSTOM_COMBINED',familyMembersCount:2,familyMemberPlans:selection,discountCode:'SAVE13'};
  if(individual){
    request.membershipType='OPEN_GYM';delete request.familyBillingMode;delete request.familyMembersCount;delete request.familyMemberPlans;
    request.individualSelections=[{membershipType:'OPEN_GYM'},{membershipType:'PERSONAL_TRAINING',trainingSessionsCount:2},{membershipType:'DUO_TRAINING',trainingSessionsCount:1}];
  }
  if(connectOne){
    assert.ok(productionChat && strict);
    const {createHash}=await import('node:crypto');
    const base='https://club.invalid',prefix=grok?'/agents/grok':unified?'/agents/unified':'/agents/one-dot',resource=base+prefix+'/mcp';
    const config={...env,BALY_REMOTE_PILOT_ORIGIN:base,BALY_SHARED_READ_ENABLED:'true',BALY_CONNECT_ONE:'true',BALY_CONNECT_TWO:String(unified)};
    const call=(path,init)=>worker.fetch(new Request(base+path,init),config);
    const web=(path,body)=>call(path,{headers:{cookie,origin:base,'content-type':'application/json'},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    assert.equal((await store.remotePermissions('isolated-chat',payer.id)).length,0);
    const agents=await web('/api/my-agents');
    assert.equal(agents.status,200,'self service');
    assert.ok((await agents.json()).some(g=>g.agent==='dot'&&g.one&&g.booking));
    const common=muse?{client_id:'baly-meta-muse',resource,redirect_uri:'https://agent.meta.ai/api/hatch/oauth/callback'}:
      desktop?{client_id:'baly-grok-auto',resource,redirect_uri:'http://localhost:8787/callback'}:
      grok?{client_id:'baly-grok-bot',resource,redirect_uri:'https://www.cursor.com/agents/mcp/oauth/callback'}:
      {client_id:'baly-chatgpt-pilot',resource,redirect_uri:'https://chatgpt.com/connector_platform_oauth_redirect'};
    const verifier='v'.repeat(64);
    const start=await call(prefix+'/connect/authorize?'+new URLSearchParams({...common,scope:'baly.read baly.book',
      response_type:'code',state:'local',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}));
    assert.equal(start.status,303);
    const link=new URL(start.headers.get('location'));
    assert.equal(link.searchParams.get('remote'),channel);
    const consent=(action,extra={})=>web('/api/remote-consent?remote='+channel,
      {action,userId:payer.id,request:link.searchParams.get('request'),...extra});
    assert.equal((await (await consent('status')).json()).booking,true);
    const callback=new URL((await (await consent('approve',{booking:true})).json()).next);
    assert.equal(callback.origin+callback.pathname,common.redirect_uri);
    const exchange=await call(prefix+'/connect/token',{method:'POST',body:new URLSearchParams({...common,
      code_verifier:verifier,grant_type:'authorization_code',code:callback.searchParams.get('code')})});
    assert.equal(exchange.status,200);
    const issued=await exchange.json();
    let bearer=issued.access_token;
    const refresh=(token,client=common.client_id)=>call(prefix+'/connect/token',{method:'POST',
      body:new URLSearchParams({client_id:client,resource,grant_type:'refresh_token',refresh_token:token})});
    let renewed;
    if(unified){
      assert.ok(issued.refresh_token);
      const check=await createDatabaseStore(dbUrl,'false');
      try{
        const grant=await check.agents.access('isolated-chat',base,bearer);
        assert.equal(grant.user_id,payer.id);
        assert.ok(Math.abs(Date.parse(grant.expires)-Date.now()-90*86400000)<60000);
        assert.equal((await refresh(issued.refresh_token,'baly-claude-pilot')).status,400);
        renewed=await (await refresh(issued.refresh_token)).json();
        assert.ok(renewed.refresh_token && renewed.refresh_token!==issued.refresh_token);
        assert.ok(!await check.agents.access('isolated-chat',base,bearer));
        bearer=renewed.access_token;
        assert.deepEqual((await check.agents.access('isolated-chat',base,bearer)).expires,grant.expires);
        const {sharedAgent:freshWorker}=await import('../server/shared-agent.js?empty-cache');
        const freshRead=()=>freshWorker(new Request(resource,{method:'POST',
          headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),
          {...config,STATE_STORE:check},null,grok?'grok':'unified',false);
        const listing=await freshRead();
        assert.equal(listing.status,200);
        assert.equal((await listing.json()).result.tools.length,9);
        const expired=new pg.Client({connectionString:dbUrl,ssl:false});
        await expired.connect();
        try{
          await expired.query("UPDATE baly_agent_grants SET access_until=now()-interval '1 second' WHERE grant_id=$1",[grant.grant_id]);
          assert.equal((await freshRead()).status,401);
          renewed=await (await refresh(renewed.refresh_token)).json();
          bearer=renewed.access_token;
          assert.equal((await freshRead()).status,200);
        }finally{await expired.end();}
      }finally{await check.close();}
    }
    const invoke=async(name,args={})=>{
      const response=await call(prefix+'/mcp',{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
      assert.equal(response.status,200,name);
      const result=await response.json();
      assert.ok(result.result,name);
      return JSON.parse(result.result.content[0].text);
    };
    const options=await invoke('read_purchase_options');
    assert.equal(options.members.length,individual?1:2);
    const member=individual?'self':options.members.find(m=>m.name===child.name).member;
    const draft=await invoke('prepare_purchase',{kind:individual?'PERSONAL':'FAMILY',discountCode:'SAVE13',
      lines:[{member:'self',plan:'OPEN_GYM'},{member,plan:'PERSONAL_TRAINING',count:1},{member,plan:'DUO_TRAINING',count:1}]});
    assert.equal(draft.status,'DRAFT_ONLY');
    const reviewUrl=new URL(draft.url);
    assert.equal(reviewUrl.searchParams.get('remote'),channel);
    const response=await consent('review',{request:null,key:reviewUrl.searchParams.get('agentReview')});
    assert.equal(response.status,200,'retrieve draft');
    if(unified){
      if(individual){
        assert.equal((await consent('revoke',{request:null})).status,200);
      }else{
        assert.equal((await refresh(issued.refresh_token)).status,400);
      }
      assert.equal((await refresh(renewed.refresh_token)).status,400);
      assert.ok(!await store.agents.access('isolated-chat',base,bearer));
    }
    const {change,...selection}=await response.json();
    assert.equal(change,'PURCHASE');
    for(const key of Object.keys(request))delete request[key];
    Object.assign(request,selection,{userId:payer.id,userName:payer.name,email:payer.email,phone:payer.phone});
    assert.equal(providerCreates,0);
    console.log(channel+': no manager grant, simulated consent, catalog, draft and review passed');
  }
  // Production intentionally excludes the connected-test review helper. Exercise
  // its original public quote API and real startRivhitPayment path instead.
  const review=async request=>{
    if(!productionClient || productionChat)return client.requestOriginalCheckoutQuote(request);
    const response=await fetch(origin+'/api/payments/rivhit/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...request,quoteOnly:true,unifiedCheckout:true})});
    const result=await response.json();assert.equal(response.ok,true);assert.equal(result.split,true);return result;
  };
  if(productionClient && !productionChat)await assert.rejects(client.requestOriginalCheckoutQuote(request),/connected chat build/);
  let quote=await review(request);assert.equal(providerCreates,0);
  assert.equal(quote.items.filter(item=>item.recurring).length,1);assert.equal(quote.items.filter(item=>!item.recurring).length,1);
  assert.equal(quote.items.reduce((sum,item)=>sum+Math.round(item.amount*100),0),connectOne?51765:66816);
  assert.equal(client.originalQuoteMatchesSelections(request,quote),true);
  const changed=structuredClone(request);if(individual)changed.individualSelections[1].trainingSessionsCount=3;else changed.familyMemberPlans[1].trainingSessionsCount=3;
  assert.equal(client.originalQuoteMatchesSelections(changed,quote),false);
  if(!productionClient || productionChat){
    const revised=await client.refreshOriginalCheckoutQuote(changed,quote.batchId);
    assert.equal(client.originalQuoteMatchesSelections(changed,revised),true);assert.equal(providerCreates,0);
    quote=await client.refreshOriginalCheckoutQuote(request,revised.batchId);
  }
  const useReviewedQuote=!productionClient || productionChat;
  let returnPath='';
  if(connectOne){
    sessionStorage.setItem('baly.agent.return.'+payer.id+'.'+quote.batchId,channel);
    window.location.replace=path=>{returnPath=path;reloads++;};
  }
  const beforeReviewedStart={httpRequests,quoteRequests};
  if(useReviewedQuote){
    await assert.rejects(client.startRivhitPayment(changed,quote),/הבחירה או קוד ההנחה השתנו/);
    await assert.rejects(client.startRivhitPayment(request,{...quote,previewOnly:true}),/הבחירה או קוד ההנחה השתנו/);
    assert.equal(httpRequests,beforeReviewedStart.httpRequests); assert.equal(providerCreates,0);
    await assert.rejects(client.startRivhitPayment(request,{...quote,batchId:'missing-fixture-batch'}));
    assert.equal(providerCreates,0,'a retired/replaced batch cannot dispatch');
  }
  if(recoveryFault){
    dropNextCreateResponse=true;
    await assert.rejects(client.startRivhitPayment(request,quote),/לא נשלחה שוב/);
    assert.equal(providerCreates,1);assert.equal(client.getPendingRivhitPayment(),null);
    assert.equal(client.connectionRecovery.getSnapshot().diagnostic.operation,'PAYMENT');
    await client.connectionRecovery.probe();assert.equal(client.connectionRecovery.getSnapshot().probe,'reachable');
    client.connectionRecovery.offerUpdate();assert.equal(reloads,0);assert.equal(providerCreates,1);
    // Explicit user continuation, not a transport retry. Reuse server evidence.
    await client.startRivhitPayment(request,quote);assert.equal(providerCreates,1);
  }else if(useReviewedQuote){
    const parallel=await Promise.allSettled([client.startRivhitPayment(request,quote),client.startRivhitPayment(request,quote)]);
    assert.ok(parallel.some(result=>result.status==='fulfilled'));
  }else await client.startRivhitPayment(request);
  assert.equal(providerCreates,1,'simultaneous reviewed confirmations must create exactly one provider page');assert.match(assigned,productionClient ? /^https:\/\/testicredit\.rivhit\.co\.il\//:/__mock_checkout/);
  if(useReviewedQuote)assert.equal(quoteRequests,beforeReviewedStart.quoteRequests,'reviewed checkout must not re-quote before dispatch');
  const pending=client.getPendingRivhitPayment();assert.ok(pending.familySplitBatchId);
  const originalAssigned=assigned;
  const beforeCompletion=await store.getClubState('isolated-chat');
  assert.equal(beforeCompletion.payload.payments.length,0);
  // Back/resume the original saved page: no duplicate provider dispatch.
  await client.startRivhitPayment(request);assert.equal(providerCreates,1);
  assert.equal(assigned,originalAssigned,'Back/resume must navigate to the identical saved page');
  if(strict){
    const abandoned=await store.getClubState('isolated-chat');
    assert.deepEqual(abandoned.payload.users,beforeCompletion.payload.users,'An abandoned page must not grant benefits');
    assert.equal(abandoned.payload.payments.length,0);
    // Also resume after losing the browser's pending reference: persisted server
    // state, rather than a sessionStorage lock, must recover the same checkout.
    const savedPending=JSON.parse(JSON.stringify(client.getPendingRivhitPayment()));
    client.clearPendingRivhitPayment();assert.equal(client.getPendingRivhitPayment(),null);
    await client.startRivhitPayment(request);assert.equal(providerCreates,1);assert.equal(assigned,originalAssigned);
    assert.equal(client.getPendingRivhitPayment().familySplitBatchId,savedPending.familySplitBatchId);
    finished.add('fixture-sale-1'); // Explicit simulated provider completion, not creation of its page.
  }
  autoComplete=true;
  await client.continueFamilySplitPayment(pending.familySplitBatchId,payer.id,pending.familySplitItemId);
  assert.equal(providerCreates,2); // the distinct one-time group, not a duplicate series
  const second=client.getPendingRivhitPayment();assert.notEqual(second.familySplitItemId,pending.familySplitItemId);
  if(strict){
    const secondAssigned=assigned;
    await client.startRivhitPayment(request);assert.equal(providerCreates,2);assert.equal(assigned,secondAssigned);
    finished.add('fixture-sale-2');
  }
  await client.continueFamilySplitPayment(second.familySplitBatchId,payer.id,second.familySplitItemId);
  const complete=await store.getClubState('isolated-chat');
  if(connectOne)assert.equal(returnPath,'/?workspace=my_membership&returnAgent='+channel);
  const beneficiary=individual ? payer:child;
  assert.equal(complete.payload.users.find(user=>user.id===beneficiary.id).personalTrainingRemaining,connectOne?1:2);
  assert.equal(complete.payload.users.find(user=>user.id===beneficiary.id).duoTrainingRemaining,1);
  if(!individual)assert.equal(complete.payload.users.find(user=>user.id===payer.id).personalTrainingRemaining || 0,0);
  assert.equal(complete.payload.users.find(user=>user.id===payer.id).recurringMemberships.OPEN_GYM.status,'PENDING_FIRST_CHARGE');
  assert.ok(complete.payload.payments.every(payment=>payment.isMock));
  const paymentCount=complete.payload.payments.length;
  await client.continueFamilySplitPayment(second.familySplitBatchId,payer.id,second.familySplitItemId);
  assert.equal((await store.getClubState('isolated-chat')).payload.payments.length,paymentCount);
  assert.equal(providerCreates,2);assert.equal(externalAttempts,0);
  const nextReview=await review({...request,discountCode:undefined});
  assert.equal(nextReview.items.find(item=>item.recurring).status,'EXISTING_RECURRING');
  assert.equal(providerCreates,2);assert.equal(externalAttempts,0);
  console.log(JSON.stringify({ok:true,database,scenario:individual ? 'individual mixed':'family mixed',strictProvider:strict,clientBuild:productionClient ? 'production flags':'isolated chat',productionChatEnabled:productionClient ? client.chatUiEnabled():undefined,httpRequests,fakeProviderCreates:providerCreates,fakeProviderReads:providerReads,externalAttempts,
    checks:['client registration and fake OTP over HTTP',individual ? 'individual account and birth date persisted in PostgreSQL':'birth dates and family addition persisted in PostgreSQL',productionClient ? 'production demo fences off; external URL recorded only, never visited':'old/chat interface flags','original server cents and discounts','mixed recurring/one-off continuation','abandoned checkout resumes the identical URL without duplicate',...(strict ? ['no benefits before explicit fake completion','resume after lost pending reference']:[]),...(recoveryFault ? ['lost committed response is not replayed; probe/update never refresh or create another page']:[]),'pending-first-charge vs paid semantics','personal/duo beneficiary balances','duplicate verification idempotent']},null,2));
}catch(error){console.error('Connected runtime test failed:',error.message);process.exitCode=1;}finally{
  globalThis.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));await store.close();
}
