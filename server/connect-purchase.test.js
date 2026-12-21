import test from 'node:test';
import assert from 'node:assert/strict';
import {createPurchasePlanner} from './connect-purchase.js';

const fixture=()=>({users:[
  {role:'TRAINEE',id:'parent',name:'Parent',familyId:'f',isFamilyPayer:true},
  {role:'TRAINEE',id:'child',name:'Child',familyId:'f',familyPayerId:'parent',phone:'PRIVATE'},
  {role:'TRAINEE',id:'other',name:'Outside',familyId:'f',familyPayerId:'elsewhere'}
],settings:{membershipPlans:[
  {id:'OPEN_GYM',active:true,category:'PRIMARY',price:200},
  {id:'PERSONAL_TRAINING',active:true,category:'ADD_ON',supportsTrainingCard:true,priceUnit:'SESSION'},
  {id:'OLD',active:false,category:'PRIMARY'}
]}});

test('payer selection skips omitted people, hides private data, rejects changed families and foreign references',()=>{
  const data=fixture(),planner=createPurchasePlanner('parent');
  const catalog=planner.options(data);
  assert.deepEqual(catalog.members.map(m=>m.name),['Parent','Child']);
  assert.ok(!JSON.stringify(catalog).includes('PRIVATE'));
  const member=catalog.members[1].member;
  const args={kind:'FAMILY',lines:[{member,plan:'OPEN_GYM'},{member,plan:'PERSONAL_TRAINING',count:4}],discountCode:'TEST'};
  const draft=planner.prepare(data,args);
  assert.equal(draft.familyMemberPlans[0].participation,'SKIP');
  assert.equal(draft.familyMemberPlans[1].additionalPlans[0].trainingSessionsCount,4);
  assert.equal(draft.discountCode,'TEST');
  assert.equal(planner.checkReview(draft,data),true);
  assert.equal(createPurchasePlanner('parent').prepare(data,args),null);
  assert.equal(createPurchasePlanner('child').options(data).members.length,1);
  assert.equal(createPurchasePlanner('child').prepare(data,args),null);
  data.users[1].familyId='other';
  assert.equal(planner.checkReview(draft,data),false);
});
test('personal draft rejects forged prices, duplicate, invalid, stale and inactive selections',()=>{
  const data=fixture(),planner=createPurchasePlanner('child');
  const line={member:'self',plan:'OPEN_GYM'};
  for(const lines of [[],[line,line],[{...line,price:1}],[{...line,count:8}],[{...line,plan:'OLD'}],[{...line,member:'parent'}]]){
    assert.equal(planner.prepare(data,{kind:'PERSONAL',lines}),null);
  }
  const draft=planner.prepare(data,{kind:'PERSONAL',lines:[line]});
  assert.equal(draft.mode,'PRIMARY');
  data.settings.membershipPlans[0].active=false;
  assert.equal(planner.checkReview(draft,data),false);
});
