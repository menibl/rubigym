import test from 'node:test';
import assert from 'node:assert/strict';
import {withRequestTiming,measureRequestStage} from './request-timing.js';

test('diagnostic sink failure cannot change a completed payment response',async()=>{
  const response=await withRequestTiming(new Request('https://fixture.test/api/payments/rivhit/create'),{
    REQUEST_TIMING_LOG(){throw new Error('diagnostic failure');}
  },async()=>Response.json({ok:true},{status:201}));
  assert.equal(response.status,201);
  assert.deepEqual(await response.json(),{ok:true});
});

test('timing observes the original calls exactly once and records redacted numeric diagnostics only',async()=>{
  const records=[]; let reads=0,writes=0,providers=0;
  const env={PAYMENT_SIGNING_SECRET:'never-log-secret',REQUEST_TIMING_LOG:r=>records.push(r),STATE_STORE:{
    async getClubState(id){reads++;assert.equal(id,'private-club');return {revision:7,payload:{private:'never-log-profile'}};},
    async putClubState(id,payload,revision){writes++;assert.equal(revision,7);return {revision:8};}
  }};
  const response=await withRequestTiming(new Request('https://fixture.test/api/payments/rivhit/create?secret=never-log-query',{method:'POST',body:'never-log-body'}),env,async scoped=>{
    const state=await scoped.STATE_STORE.getClubState('private-club');
    await scoped.STATE_STORE.putClubState('private-club',state.payload,state.revision);
    await measureRequestStage(scoped,'provider',async()=>{providers++;return 'never-log-provider';});
    return Response.json({ok:true},{status:201});
  });
  assert.deepEqual([reads,writes,providers],[1,1,1]); assert.equal(response.status,201);
  assert.deepEqual(await response.json(),{ok:true}); assert.match(response.headers.get('Server-Timing'),/db;dur=[\d.]+, provider;dur=[\d.]+, total;dur=[\d.]+/);
  assert.equal(records.length,1); assert.equal(records[0].dbReads,1); assert.equal(records[0].dbWrites,1); assert.equal(records[0].providerRequests,1);
  assert.equal(records[0].requestId,response.headers.get('X-Request-Id'));
  assert.doesNotMatch(JSON.stringify(records),/never-log|private-club|query|body|SECRET/);
});

test('request diagnostics never reuse state between requests and preserve thrown errors',async()=>{
  const records=[];let count=0;
  const env={REQUEST_TIMING_LOG:r=>records.push(r),STATE_STORE:{getClubState:async()=>({revision:++count})}};
  for(let i=0;i<2;i++) await withRequestTiming(new Request('https://fixture.test/api/bootstrap'),env,async scoped=>Response.json(await scoped.STATE_STORE.getClubState()));
  assert.equal(count,2);assert.notEqual(records[0].requestId,records[1].requestId);
  await assert.rejects(withRequestTiming(new Request('https://fixture.test/api/bootstrap'),env,async()=>{throw new Error('fixture-failure');}),/fixture-failure/);
  assert.equal(records.at(-1).status,500);
});
