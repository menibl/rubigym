import test from 'node:test';
import assert from 'node:assert/strict';
import {changedAccountUsers,persistAccountIdentity} from './account-identity-sync.js';

test('identity delta ignores JSONB key order and credentials but preserves profile changes',()=>{
  const user={id:'one',name:'Fixture User',role:'TRAINEE',nested:{a:1,b:2}};
  assert.deepEqual(changedAccountUsers([user],[{nested:{b:2,a:1},role:'TRAINEE',name:user.name,id:'one',password:'fixture-only',optional:undefined}]),[]);
  assert.deepEqual(changedAccountUsers([user],[user,{id:'two',role:'TRAINEE'}]).map(u=>u.id),['two']);
  assert.deepEqual(changedAccountUsers([user],[{...user,name:'Changed Fixture'}]).map(u=>u.id),['one']);
  assert.deepEqual(changedAccountUsers([user],[]),[]);
});

test('identity persistence only updates an existing changed row and never includes credentials',async()=>{
  let query,params;
  await persistAccountIdentity({query:async(sql,values)=>{query=sql;params=values;}},'fixture-club',
    {id:'one',role:'TRAINEE',name:'Fixture User',password:'fixture-only',passwordHash:'fixture-only'});
  assert.match(query,/IS DISTINCT FROM/);assert.doesNotMatch(query,/INSERT|password_hash/);
  assert.equal(params[6].password,undefined);assert.equal(params[6].passwordHash,undefined);
});

test('viewer shares trainee contacts in profile but identity sync never indexes them for login',async()=>{
  const contacts={email:'same@example.test',phone:'0501234567'};
  for(const role of ['TRAINEE','CALENDAR_VIEWER']){
    let params;
    await persistAccountIdentity({query:async(_sql,values)=>{params=values;}},'fixture-club',
      {id:role,role,username:role==='TRAINEE'?'or-eitan':'אור איתן מאמן',...contacts});
    assert.equal(params[3],role==='TRAINEE'?contacts.email:null);
    assert.equal(params[4],role==='TRAINEE'?contacts.phone:null);
    assert.equal(params[6].email,contacts.email);
    assert.equal(params[6].phone,contacts.phone);
  }
});
