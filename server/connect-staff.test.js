import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {teamRead} from './team-read.js';
import {grokClients,museClient} from '../shared/agent-client.js';

const redirects={dot:'https://chatgpt.com/connector_platform_oauth_redirect',
  claude:'https://claude.ai/api/mcp/auth_callback',muse:museClient.redirect,
  other:'http://127.0.0.1:9191/callback',local:'http://localhost:8888/callback',grok:grokClients[0].redirect};
for(const live of [false,true])
for(const profile of ['manager','coach','calendar_viewer','manager-edit']){
  const edit=profile==='manager-edit';
  const origin=live?'https://balywellness.com':'https://stage.invalid',club=live?'baly-wellness':'demo';
  test('staff access, rotation, isolation and revocation: '+profile+' '+club,async()=>{
    const role=edit?'MANAGER':profile.toUpperCase(),id=live&&role==='MANAGER'?'user-robi':'fixture',rows=new Map();
    const token=()=>randomBytes(32).toString('base64url');
    const session={user_id:id,club_id:club,tokenHash:'fixture'};
    const account={user_id:id,role};
    const db={
      async issue(c,key,client,previous,consent){
        const old=rows.get(key);
        if(!consent&&(!old||old.refresh_token!==previous||old.client_id!==client||account.role!==role))return null;
        const pair={access_token:token(),refresh_token:token(),expires_in:900};
        rows.set(key,{...pair,agent:consent?.agent??old.agent,club_id:c,user_id:id,role,client_id:client,
          access_until:new Date(Date.now()+900000),grant_id:'fixture',access_digest:token()});
        return pair;
      },
      status:async(c,key)=>rows.get(key),
      revoke:async(c,key)=>rows.delete(key),
      access:async(c,key,value)=>rows.get(key)?.access_token===value&&account.role===role?rows.get(key):null
    };
    const state={revision:1,payload:{users:[{id,role,name:'Test'}]}};
    const store={staffGrants:{[role]:db},getAccount:async()=>account,getSession:async()=>session,
      getClubState:async()=>state,putClubState:async(c,data,rev)=>{
        assert.equal(state.revision,rev);
        state.payload=data;
        state.revision++;
        return {conflict:false};
      }};
    const env={CLUB_ID:club,BALY_TEAM_PREVIEW:'true',BALY_TEAM_ORIGIN:origin,['BALY_TEAM_'+role+'_ID']:id,STATE_STORE:store};
    if(live)Object.assign(env,{BALY_TEAM_PREVIEW:'false',BALY_STAFF_READ_ENABLED:'true',BALY_SHARED_READ_ENABLED:'true',BALY_MANAGER_READ_PILOT:'true',BALY_REMOTE_PILOT_ORIGIN:origin});
    const call=(url,init)=>teamRead(new Request(url,init),env,async()=>({account,session}));
    const json=(value,headers={})=>({method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});
    let previous;
    for(const [agent,redirect_uri] of Object.entries(redirects)){
      const channel='preview-'+profile+'-'+agent,base=origin+'/agents/'+channel;
      const register=uri=>call(base+'/connect/register',json({redirect_uris:[uri]}));
      if(edit){
        env.BALY_MANAGER_EDIT_ENABLED='false';
        env.BALY_TEAM_MANAGER_EDIT='false';
        assert.equal((await register(redirect_uri)).status,404);
        env.BALY_TEAM_MANAGER_EDIT='true';
        if(live){
          assert.equal((await register(redirect_uri)).status,404);
          env.BALY_MANAGER_EDIT_ENABLED='true';
        }
      }
      assert.equal((await register('https://not-allowed.invalid/')).status,400);
      const {client_id,scope}=await (await register(redirect_uri)).json();
      assert.equal(client_id,'baly-'+channel);
      assert.equal(scope,edit?'baly.manager.edit':'baly.'+profile+'.read');
      const verifier=token();
      const client={client_id,redirect_uri,resource:base+'/mcp'};
      const start=await call(base+'/connect/authorize?'+new URLSearchParams({...client,scope,state:'test',
        response_type:'code',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}));
      assert.equal(start.status,303);
      const request=new URL(start.headers.get('location')).searchParams.get('request');
      const consent=(action,renewable=true)=>call(origin+'/api/team-consent?remote='+channel,json({action,userId:id,request,renewable,managerEdit:edit},{origin}));
      assert.equal((await (await consent('status')).json()).renewable,true);
      if(live){
        const other={...account,user_id:'other'};
        const alternate=()=>teamRead(new Request(origin+'/api/team-consent?remote='+channel,
          json({action:'approve',userId:other.user_id,request,renewable:true,managerEdit:edit},{origin})),env,
          async()=>({account:other,session:{...session,user_id:other.user_id}}));
        assert.equal((await alternate()).status,404);
        other.role='TRAINEE';
        assert.equal((await alternate()).status,404);
      }
      assert.equal((await consent('approve',false)).status,404);
      const next=new URL((await (await consent('approve')).json()).next);
      assert.equal(next.origin+next.pathname,redirect_uri);
      const exchange=params=>call(base+'/connect/token',{method:'POST',body:new URLSearchParams({client_id,...params})});
      const issued=await (await exchange({...client,grant_type:'authorization_code',code_verifier:verifier,code:next.searchParams.get('code')})).json();
      const renew=(refresh_token,scopeOverride=scope)=>exchange({grant_type:'refresh_token',refresh_token,scope:scopeOverride});
      const rpc=(access,method='tools/list',params={})=>call(base+'/mcp',json({jsonrpc:'2.0',id:1,method,params},{authorization:'Bearer '+access}));
      assert.equal((await rpc(issued.access_token)).status,200);
      if(previous){
        assert.equal((await rpc(previous.access_token)).status,401);
        assert.equal((await renew(previous.refresh_token)).status,400);
        assert.equal((await previous.read()).status,200);
      }
      assert.equal((await renew(issued.refresh_token,'baly.book')).status,400);
      const renewed=await (await renew(issued.refresh_token)).json();
      assert.equal((await rpc(issued.access_token)).status,401);
      const list=(await (await rpc(renewed.access_token)).json()).result.tools;
      assert.equal(list.length,edit?11:profile==='manager'?5:profile==='coach'?3:2);
      assert.equal(list.find(t=>t.name==='read_club_report')?.annotations.readOnlyHint,profile==='calendar_viewer'?undefined:true);
      assert.equal(list.filter(t=>!t.annotations.readOnlyHint).length,edit?6:0);
      assert.equal(list.some(t=>t.name==='prepare_personal_workout'),edit);
      const propose=async(args)=> (await (await rpc(renewed.access_token,'tools/call',{name:'prepare_announcement',arguments:args})).json());
      const message={title:'test',content:'fixture'};
      assert.ok((await propose({...message,smsRequested:true})).error);
      const proposal=await propose(message);
      if(!edit)assert.ok(proposal.error);
      else{
        const review=new URL(JSON.parse(proposal.result.content[0].text).reviewUrl).searchParams.get('review');
        const check=(action,confirm)=>call(origin+'/api/team-consent?remote='+channel,json({action,userId:id,review,confirm},{origin}));
        const before=state.revision;
        assert.equal((await check('applyEdit')).status,403);
        const {confirm}=await (await check('inspectEdit')).json();
        assert.equal(state.revision,before);
        session.tokenHash='different-session';
        assert.equal((await check('applyEdit',confirm)).status,403);
        session.tokenHash='fixture';
        account.role='COACH';
        assert.equal((await check('applyEdit',confirm)).status,403);
        account.role=role;
        const results=await Promise.all([check('applyEdit',confirm),check('applyEdit',confirm)]);
        assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
        assert.equal(state.revision,before+1);
        assert.equal(state.payload.announcements[0].smsRequested,false);
      }
      const read=()=>rpc(renewed.access_token,'tools/call',{name:'read_day',arguments:{date:'2027-01-04'}});
      assert.ok((await (await read()).json()).result);
      account.role='TRAINEE';
      assert.equal((await read()).status,401);
      assert.equal((await renew(renewed.refresh_token)).status,400);
      account.role=role;
      if(previous){
        await previous.revoke();
        assert.equal((await previous.read()).status,401);
        assert.equal((await read()).status,200);
      }
      previous={...renewed,read,revoke:()=>consent('revoke')};
    }
  });
}
