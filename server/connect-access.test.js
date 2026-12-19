import test from 'node:test';
import assert from 'node:assert/strict';
import {createConnectSupervisor} from './connect-supervisor.js';

test('manager-only single trainee, concurrent edits, replacement, revoke and emergency reset',async t=>{
  const origin='https://club.test';
  let generation='switch01';
  let row={revision:0,trainee:null};
  const store={
    async getConnectAccess(){return row;},
    async setConnectAccess(club,generation,revision,trainee,manager){
      assert.equal(club,'club');
      assert.equal(manager,'mgr');
      if (revision!==row.revision || !['first','second',null].includes(trainee)) return;
      return row={generation,revision:revision+1,trainee};
    }
  };
  const supervisor=createConnectSupervisor({origin,read:async()=>JSON.stringify({
    enabled:true,version:2,generation,trainee:''
  })});
  t.after(supervisor.close);
  const call=(body,role='MANAGER',club='club',sender=origin,path='/api/admin/connect-access',id='mgr')=>
    supervisor.handle(new Request(origin+path,body===undefined?{}:{
      method:'POST',headers:{origin:sender,'content-type':'application/json'},body:JSON.stringify(body)
    }),{CLUB_ID:'club',STATE_STORE:store},async()=>({
      account:{role,user_id:id},session:{user_id:id,club_id:club}
    }));
  const metadata=()=>call(undefined,undefined,undefined,origin,'/.well-known/oauth-authorization-server');
  const change=(trainee,revision=row.revision)=>({trainee,generation,revision});
  const consent=id=>call({},'TRAINEE','club',origin,'/api/connect-read',id);
  assert.equal((await metadata()).status,404);
  assert.equal((await (await call()).json()).trainee,null);
  for (const role of ['COACH','TRAINEE']) {
    assert.equal((await call(change('first'),role)).status,403);
    assert.equal((await call(undefined,role)).status,403);
  }
  assert.equal((await call(change('first'),'MANAGER','other')).status,403);
  assert.equal((await call(change('first'),'MANAGER','club','https://other.test')).status,403);
  assert.equal((await call(change('mgr'))).status,409);
  assert.equal((await call(change('first'))).status,200);
  assert.equal((await metadata()).status,200);
  assert.equal((await consent('second')).status,404);
  assert.equal((await call(change('second',0))).status,409);
  assert.equal((await call(change('second'))).status,200);
  assert.equal(supervisor.running(),false);
  assert.equal((await consent('first')).status,404);
  assert.equal((await metadata()).status,200);
  assert.equal((await call(change(null))).status,200);
  assert.equal(supervisor.running(),false);
  assert.equal((await metadata()).status,404);
  await call(change('first'));
  generation='switch02';
  assert.equal((await metadata()).status,404);
  assert.equal((await (await call()).json()).trainee,null);
});
