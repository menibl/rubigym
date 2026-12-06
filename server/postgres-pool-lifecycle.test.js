import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPostgresPoolLifecycle} from './postgres-pool-lifecycle.js';

class Pool extends EventEmitter{
  calls=0;
  end(){this.calls++;return new Promise((resolve,reject)=>{this.finish=resolve;this.fail=reject;});}
}
test('close waits for pool.end AND all physical disconnect callbacks, and is idempotent',async()=>{
  const pool=new Pool(),lifecycle=createPostgresPoolLifecycle(pool),a=new EventEmitter(),b=new EventEmitter();
  pool.emit('connect',a);pool.emit('connect',b);
  let closed=false;
  const close=lifecycle.close();close.then(()=>{closed=true;});
  assert.equal(lifecycle.close(),close);assert.equal(pool.calls,1);
  pool.finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  pool.emit('remove',a);pool.emit('remove',b);await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  a.emit('end');await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  b.emit('end');await close;assert.equal(closed,true);
});
test('clients removed before shutdown do not leave a pending wait',async()=>{
  const pool=new Pool(),lifecycle=createPostgresPoolLifecycle(pool),client=new EventEmitter();
  pool.emit('connect',client);client.emit('end');
  const close=lifecycle.close();pool.finish();await close;
});
test('a connection completing during shutdown is also awaited',async()=>{
  const pool=new Pool(),lifecycle=createPostgresPoolLifecycle(pool),client=new EventEmitter();
  let closed=false;const close=lifecycle.close();close.then(()=>{closed=true;});
  pool.emit('connect',client);pool.finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  client.emit('end');await close;assert.equal(closed,true);
});
test('only 57P01 after cleanup starts is ignored; runtime and other cleanup errors still fail',async()=>{
  const pool=new Pool(),lifecycle=createPostgresPoolLifecycle(pool);
  assert.throws(()=>pool.emit('error',{code:'57P01',message:'fixture-private',client:{password:'fixture-only'}}),error=>{
    assert.equal(error.code,'57P01');assert.doesNotMatch(error.message,/private|password|fixture-only/);return true;
  });
  const close=lifecycle.close();
  assert.doesNotThrow(()=>pool.emit('error',{code:'57P01'}));
  assert.throws(()=>pool.emit('error',{code:'08006'}),error=>error.code==='08006');
  assert.throws(()=>pool.emit('error',new Error('unexpected')),error=>error.code==='UNKNOWN');
  pool.finish();await close;
});
test('pool shutdown rejection is propagated instead of reporting successful cleanup',async()=>{
  const pool=new Pool(),lifecycle=createPostgresPoolLifecycle(pool);
  const close=lifecycle.close();pool.fail(new Error('fixture close failure'));
  await assert.rejects(close,/fixture close failure/);assert.equal(lifecycle.close(),close);
});
