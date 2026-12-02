import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createIsolatedBillingStore} from './isolated-billing-store.js';
import {createIsolatedMembershipBilling} from './isolated-membership-billing.js';
import {createIsolatedBillingHttp,startIsolatedBillingScheduler} from './isolated-billing-http.js';

test('test DB factory rejects every non-isolated target before attempting a connection',async()=>{
  const valid={host:'127.0.0.1',port:55439,user:'gymflow_test',database:'gymflow_billing_e2e_123'};
  for(const config of [{...valid,host:'production.invalid'},{...valid,database:'postgres'},{...valid,user:'postgres'},
    {...valid,port:543},{...valid,password:'not-a-real-password'},{...valid,connectionString:'not-allowed'}]){
    await assert.rejects(createIsolatedBillingStore(config),/ISOLATED_BILLING_DATABASE_REQUIRED/);
  }
});

test('server, HTTP layer and scheduler require private fixture capabilities, not a forged adapter',()=>{
  assert.throws(()=>createIsolatedMembershipBilling({query(){throw new Error('must not run');}}),/ISOLATED_BILLING_DATABASE_REQUIRED/);
  assert.throws(()=>createIsolatedBillingHttp({tick(){}}),/ISOLATED_BILLING_SERVICE_REQUIRED/);
  assert.throws(()=>startIsolatedBillingScheduler({runDue(){}}),/ISOLATED_BILLING_SERVICE_REQUIRED/);
});

test('production worker/startup and database factory never import isolated billing or dispatch mock updates',()=>{
  for(const path of ['index.js','node-entry.js','database.js','membership-freeze.js']){
    assert.doesNotMatch(readFileSync(new URL(path,import.meta.url),'utf8'),/isolated-(membership-billing|billing-store|billing-http)/);
  }
  const service=readFileSync(new URL('isolated-membership-billing.js',import.meta.url),'utf8');
  assert.doesNotMatch(service,/\bfetch\s*\(|process\.env|https:\/\/|sendSms|GetUrl|CreateSale|SaleChargeToken/);
  const http=readFileSync(new URL('isolated-billing-http.js',import.meta.url),'utf8');
  assert.match(http,/LOOPBACK_REQUIRED/);assert.match(http,/ORIGIN_DENIED/);
  assert.doesNotMatch(http,/process\.env|https:\/\/icredit|sendSms/);
});
