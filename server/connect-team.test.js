import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {teamRead,project} from './team-read.js';

const date='2027-01-03', time='19:00';
const data={
  users:[{id:'m',role:'MANAGER'},{id:'c',role:'COACH'},{id:'v',role:'CALENDAR_VIEWER'},
    {id:'t',role:'TRAINEE',name:'A',familyId:'f',membershipStatus:'EXPIRED',phone:'secret'},
    {id:'b',role:'TRAINEE',name:'B',familyId:'f'}],
  sessions:[{date,time,registeredUsers:['t','t'],waitlistUsers:['t','b']}],
  openGymSessions:[{date,timeSlot:'19:00 - 20:00',registeredUsers:['b']}],
  workoutPlans:['t','b'].map(traineeId=>({traineeId,status:'APPROVED_ASSIGNED',title:traineeId,exercises:[]}))
};
test('separate rosters, statuses, family and personal plans',()=>{
  const rows=project(data,'coach','c','read_roster',{date,time}).slots;
  assert.deepEqual(rows.map(s=>[s.kind,s.names,s.waitlist]),[['GROUP',['A'],['B']],['OPEN_GYM',['B'],[]]]);
  assert.equal(rows[0].assigned,false);
  assert.equal(project(data,'manager','m','read_family',{name:'A'}).members.length,2);
  const list=project(data,'manager','m','read_members',{status:'EXPIRED'});
  assert.equal(list.total,1);
  assert.ok(!JSON.stringify(list).includes('secret'));
  assert.equal(project(data,'coach','c','read_members',{}),null);
  assert.equal(project(data,'trainee','t','read_my_programs',{id:'b'}),null);
  assert.deepEqual(project(data,'trainee','t','read_my_programs',{}).plans.map(p=>p.title),['t']);
});
for(const [profile,id,count,live] of [['manager','m',5],['coach','c',3],['calendar_viewer','v',2],['trainee','t',1],['manager','user-robi',5,true]]){
  test('PKCE read only '+profile+(live?' production routing with fake data':''),async()=>{
    const origin=live?'https://balywellness.com':'https://test.invalid', channel='preview-'+profile,base=origin+'/agents/'+channel;
    const session={user_id:id,club_id:live?'baly-wellness':'club',tokenHash:'fake'};
    const account={user_id:id,role:profile.toUpperCase()};
    const env={CLUB_ID:'club',BALY_TEAM_ORIGIN:origin,BALY_TEAM_PREVIEW:'true',['BALY_TEAM_'+account.role+'_ID']:id,
      STATE_STORE:{getSession:async()=>session,getAccount:async()=>account,getClubState:async()=>({payload:data})}};
    const call=(url,options,who=account)=>teamRead(new Request(url,options),env,async()=>({session,account:who}));
    if(live){
      delete env.CLUB_ID;
      env.BALY_REMOTE_PILOT_ORIGIN=origin;
      env.BALY_SHARED_READ_ENABLED='true';
      env.STATE_STORE.getClubState=async()=>({payload:{...data,users:[...data.users,{id,role:'MANAGER'}]}});
      assert.equal((await call(base+'/mcp')).status,404);
      env.BALY_MANAGER_READ_PILOT='true';
      for(const other of ['coach','trainee','calendar_viewer']){
        env['BALY_TEAM_'+other.toUpperCase()+'_ID']='fake';
        assert.equal((await call(origin+'/agents/preview-'+other+'/mcp')).status,404);
      }
    }
    const post=(body,headers={})=>({method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers}});
    const verifier='x'.repeat(48);
    const client={client_id:'baly-'+channel,redirect_uri:'https://chatgpt.com/connector_platform_oauth_redirect',resource:base+'/mcp'};
    const start=await call(base+'/connect/authorize?'+new URLSearchParams({...client,response_type:'code',state:'test',scope:'baly.'+profile+'.read',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}));
    assert.equal(start.status,303);
    const request=new URL(start.headers.get('location')).searchParams.get('request');
    const consent=origin+'/api/team-consent?remote='+channel;
    const approve=()=>post({request,action:'approve',userId:id},{origin});
    if(live){
      session.user_id='another';
      assert.equal((await call(consent,approve(),{role:'MANAGER',user_id:'another'})).status,404);
      session.user_id=id;
      for(const role of ['TRAINEE','COACH','CALENDAR_VIEWER'])
        assert.equal((await call(consent,approve(),{...account,role})).status,404);
    }
    assert.equal((await call(consent,approve(),{...account,role:'OTHER'})).status,404);
    const next=(await (await call(consent,approve())).json()).next;
    const token=await (await call(base+'/connect/token',{method:'POST',body:new URLSearchParams({...client,
      grant_type:'authorization_code',code_verifier:verifier,code:new URL(next).searchParams.get('code')})})).json();
    const rpc=name=>call(base+'/mcp',post({jsonrpc:'2.0',id:1,method:name?'tools/call':'tools/list',params:{name}},
      {authorization:'Bearer '+token.access_token}));
    const tools=(await (await rpc()).json()).result.tools;
    assert.equal(tools.length,count);
    assert.equal(Boolean((await (await rpc('read_club_report')).json()).result),['coach','manager'].includes(profile));
    assert.ok(tools.every(t=>t.annotations.readOnlyHint));
    assert.ok((await (await rpc(profile==='trainee'?'read_my_programs':'read_members')).json())[profile==='coach'||profile==='calendar_viewer'?'error':'result']);
    assert.ok((await (await rpc('book_training')).json()).error);
    if(live){
      for(const action of ['cancel_training','send_message','edit_schedule','read_my_programs'])
        assert.ok((await (await rpc(action)).json()).error);
      assert.equal(token.expires_in,900);
      assert.equal(token.scope,'baly.manager.read');
      assert.equal(token.refresh_token,undefined);
    }
    if(profile!=='manager')assert.ok((await (await rpc('read_members')).json()).error);
    account.role='OTHER';
    assert.equal((await rpc()).status,401);
  });
}
