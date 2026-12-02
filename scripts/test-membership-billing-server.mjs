// Real SQL + loopback HTTP + persisted fake provider. No production env is read.
import assert from 'node:assert/strict';
import pg from 'pg';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createIsolatedBillingStore} from '../server/isolated-billing-store.js';
import {createIsolatedMembershipBilling} from '../server/isolated-membership-billing.js';
import {createIsolatedBillingHttp,startIsolatedBillingScheduler} from '../server/isolated-billing-http.js';

const [portArg,optIn,mode,workerDatabase,workerSeries,workerFault]=process.argv.slice(2);
assert.equal(optIn,'--isolated-postgres');
const port=Number(portArg);assert.ok(Number.isInteger(port) && port>1024);
const config=database=>({host:'127.0.0.1',port,user:'gymflow_test',database});
if(mode==='--worker'){
  const store=await createIsolatedBillingStore(config(workerDatabase));
  try{await createIsolatedMembershipBilling(store).tick(workerSeries,{crashAt:workerFault});}
  catch(error){if(error.message!=='SIMULATED_PROCESS_STOP')throw error;process.exitCode=73;}
  finally{await store.close();}
}else{
  assert.equal(mode,undefined);
  const database=`gymflow_billing_e2e_${Date.now()}${process.pid}`;
  assert.match(database,/^gymflow_billing_e2e_\d+$/);
  const admin=new pg.Client({...config('postgres'),ssl:false});await admin.connect();
  const identity=(await admin.query('SELECT current_user AS role,version()')).rows[0];
  assert.equal(identity.role,'gymflow_test');assert.match(identity.version,/PostgreSQL 17\./);
  await admin.query(`CREATE DATABASE "${database}"`);await admin.end();
  const contexts=[];let stopScheduler;let externalAttempts=0,requests=0;
  const nativeFetch=globalThis.fetch;
  globalThis.fetch=(url,options)=>{
    if(!contexts.some(context=>new URL(url).origin===context.origin)){externalAttempts++;throw new Error('NON_LOOPBACK_HTTP_FORBIDDEN');}
    return nativeFetch(url,options);
  };
  const open=async()=>{
    const store=await createIsolatedBillingStore(config(database)),faults=[];
    const service=createIsolatedMembershipBilling(store,{takeFault:()=>faults.shift() || {}}),server=createIsolatedBillingHttp(service);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const context={store,service,server,faults,origin:`http://127.0.0.1:${server.address().port}`,cookies:new Map()};contexts.push(context);return context;
  };
  const close=async context=>{
    if(context.server.listening)await new Promise(resolve=>context.server.close(resolve));
    if(!context.closed){await context.store.close();context.closed=true;}
  };
  const request=async(context,path,body,who='manager',seriesId='fixture-family',expected=200)=>{
    const url=new URL(path,context.origin);if(url.origin!==context.origin){externalAttempts++;throw new Error('LOOPBACK_REQUIRED');}
    const sessionKey=`${who}:${seriesId}`;
    if(who && !context.cookies.has(sessionKey)){
      const login=await fetch(context.origin+'/fixture-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({actor:who,seriesId})});
      assert.equal(login.status,200);context.cookies.set(sessionKey,login.headers.get('set-cookie').split(';')[0]);
    }
    requests++;
    const response=await fetch(url,{method:body ? 'POST':'GET',headers:{...(body ? {'Content-Type':'application/json'}:{}),...(who ? {Cookie:context.cookies.get(sessionKey)}:{})},...(body ? {body:JSON.stringify(body)}:{})});
    const result=await response.json();assert.equal(response.status,expected,`${path}: ${result.code || 'unexpected status'}`);return result;
  };
  const post=(context,action,body,who='manager',expected=200)=>request(context,`/api/isolated-billing/${action}`,body,who,body.seriesId,expected);
  const view=(context,seriesId,who='manager',expected=200)=>request(context,`/api/isolated-billing/state?seriesId=${seriesId}`,null,who,seriesId,expected);
  const seed=(context,seriesId,kind='family',alreadyPaid=true)=>post(context,'seed',{seriesId,kind,alreadyPaid});
  const freeze=(context,seriesId,memberId='fixture-a')=>post(context,'freeze',{seriesId,memberId,month:'2026-12',requestId:`request-${seriesId}-${memberId}`},'payer');
  const tick=(context,seriesId)=>post(context,'tick',{seriesId});
  const deliver=(context,seriesId)=>post(context,'deliver',{seriesId});
  const instruction=async(context,seriesId)=>(await context.store.query('SELECT payload FROM fixture_billing_provider WHERE series_id=$1',[seriesId])).rows[0].payload;
  const confirmedMessages=state=>state.messages.filter(message=>message.kind==='FREEZE_BILLING_CONFIRMED');
  const childStop=(seriesId,fault)=>{
    const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),String(port),'--isolated-postgres','--worker',database,seriesId,fault],{encoding:'utf8',timeout:20000});
    assert.equal(result.status,73,`worker must stop at ${fault}; no provider/credential dump`);
  };
  try{
    let first=await open();const second=await open();
    await seed(first,'fixture-family');await seed(first,'fixture-other');
    await request(first,'/api/isolated-billing/state?seriesId=fixture-family',null,null,'fixture-family',401);
    await post(first,'freeze',{seriesId:'fixture-family',memberId:'fixture-c',month:'2026-12',requestId:'fixture-forged-request'},'child',403);
    await post(first,'tick',{seriesId:'fixture-family'},'payer',403);
    await view(first,'fixture-family','payer');const payerCookie=first.cookies.get('payer:fixture-family');
    const cross=await fetch(first.origin+'/api/isolated-billing/state?seriesId=fixture-other',{headers:{Cookie:payerCookie}});assert.equal(cross.status,403);
    const csrf=await fetch(first.origin+'/api/isolated-billing/tick',{method:'POST',headers:{Origin:'https://outside.invalid','Content-Type':'application/json',Cookie:first.cookies.get('manager:fixture-family')},body:JSON.stringify({seriesId:'fixture-family'})});assert.equal(csrf.status,403);
    const forbidden=await post(first,'freeze',{seriesId:'fixture-family',memberId:'fixture-a',month:'2026-12',requestId:'request-forged',role:'MANAGER'},'payer',400);assert.equal(forbidden.code,'INVALID_BODY');

    await freeze(first,'fixture-family');await freeze(first,'fixture-family');await deliver(first,'fixture-family');
    assert.equal(confirmedMessages(await view(first,'fixture-family','payer')).length,0);
    await Promise.all([tick(first,'fixture-family'),tick(second,'fixture-family')]);await tick(first,'fixture-family');
    let state=await view(first,'fixture-family','payer');assert.equal(state.instruction.amountCents,70200);
    assert.equal(confirmedMessages(state).length,1);assert.equal(confirmedMessages(await view(first,'fixture-family')).length,1);
    assert.equal((await instruction(first,'fixture-family')).writes,1);
    const child=await view(first,'fixture-family','child');assert.equal(child.instruction,undefined);assert.equal(child.members,undefined);assert.equal(child.messages.length,0);
    await post(first,'mock-cycle',{seriesId:'fixture-family'});
    await post(first,'mock-cycle',{seriesId:'fixture-family'},'manager',409);
    await tick(first,'fixture-family');state=await view(first,'fixture-family');assert.equal(state.instruction.amountCents,115200);
    assert.deepEqual(state.debits[0].allocations.map(part=>part.amountCents),[0,28000,42200]);
    const receipt=(await first.store.query("SELECT payload FROM fixture_billing_receipts WHERE series_id='fixture-family' AND period='2027-01'")).rows[0].payload;
    assert.equal(receipt.amountCents,70200);assert.equal(receipt.verified,true);
    assert.equal((await instruction(first,'fixture-other')).writes,0);

    await seed(first,'fixture-overlap');await freeze(first,'fixture-overlap');
    await post(first,'cancel',{seriesId:'fixture-overlap',memberId:'fixture-b',effectiveDate:'2027-01-01',requestId:'fixture-overlap-cancel'},'payer');
    await tick(first,'fixture-overlap');assert.equal((await view(first,'fixture-overlap')).instruction.amountCents,42200);
    await post(first,'mock-cycle',{seriesId:'fixture-overlap'});await tick(first,'fixture-overlap');
    assert.equal((await view(first,'fixture-overlap')).instruction.amountCents,87200,'restoration cannot bring a cancelled sibling back');
    await seed(first,'fixture-child');await post(first,'freeze',{seriesId:'fixture-child',memberId:'fixture-b',month:'2026-12',requestId:'fixture-child-freeze'},'child');
    await tick(first,'fixture-child');const privateChild=await view(first,'fixture-child','child');
    assert.equal(confirmedMessages(privateChild).length,1);assert.doesNotMatch(confirmedMessages(privateChild)[0].content,/1152|872|450|422/);
    assert.equal(privateChild.instruction,undefined);

    await seed(first,'fixture-zero','individual');await freeze(first,'fixture-zero');await tick(first,'fixture-zero');
    state=await view(first,'fixture-zero','payer');assert.equal(state.instruction.amountCents,45000);assert.equal(state.instruction.nextChargeDate,'2027-02-01');
    assert.match(confirmedMessages(state)[0].content,/01\/01\/2027 לא יתקיים/);
    await post(first,'mock-cycle',{seriesId:'fixture-zero'});await tick(first,'fixture-zero');await post(first,'mock-cycle',{seriesId:'fixture-zero'});
    state=await view(first,'fixture-zero');assert.deepEqual(state.debits.map(item=>item.status),['SKIPPED','MOCK_PAID']);assert.equal(state.instruction.chargeNumber,2);

    await seed(first,'fixture-cancel');await post(first,'cancel',{seriesId:'fixture-cancel',memberId:'fixture-b',effectiveDate:'2027-01-01',requestId:'fixture-cancel-request'},'payer');
    await tick(first,'fixture-cancel');state=await view(first,'fixture-cancel');assert.equal(state.instruction.amountCents,87200);assert.equal(state.instruction.active,true);
    assert.equal(state.messages.filter(message=>message.kind==='CANCELLATION_BILLING_CONFIRMED').length,1);
    assert.equal((await view(first,'fixture-cancel','child')).messages.some(message=>message.kind==='CANCELLATION_BILLING_CONFIRMED'),true);
    await seed(first,'fixture-cancel-one','individual');await post(first,'cancel',{seriesId:'fixture-cancel-one',memberId:'fixture-a',effectiveDate:'2027-01-01',requestId:'fixture-cancel-one-request'},'payer');
    await tick(first,'fixture-cancel-one');assert.equal((await view(first,'fixture-cancel-one')).instruction.active,false);
    await post(first,'cancel',{seriesId:'fixture-other',memberId:'fixture-a',effectiveDate:'2026-12-01',requestId:'fixture-too-early'},'payer',409);

    for(const [suffix,fault] of [['prepare','afterPrepare'],['dispatch','afterDispatch'],['write','afterProviderWrite'],['outbox','afterConfirmation']]){
      const seriesId=`fixture-crash-${suffix}`;await seed(first,seriesId);await freeze(first,seriesId);
      childStop(seriesId,fault);
      await close(first);first=await open();
      await tick(first,seriesId);await tick(first,seriesId);state=await view(first,seriesId,'payer');
      if(fault==='afterDispatch'){
        assert.equal(state.review,'PROVIDER_READBACK_REQUIRED');assert.equal((await instruction(first,seriesId)).writes,0);assert.equal(confirmedMessages(state).length,0);
      }else{
        assert.equal(state.instruction.amountCents,70200);assert.equal((await instruction(first,seriesId)).writes,1);assert.equal(confirmedMessages(state).length,1);
        assert.equal(confirmedMessages(await view(first,seriesId)).length,1);
      }
    }

    await seed(first,'fixture-rejected');await freeze(first,'fixture-rejected');first.faults.push({reject:true});await tick(first,'fixture-rejected');await tick(first,'fixture-rejected');
    assert.equal((await instruction(first,'fixture-rejected')).writes,0);assert.equal(confirmedMessages(await view(first,'fixture-rejected','payer')).length,0);
    await seed(first,'fixture-proof');await freeze(first,'fixture-proof');
    await first.store.query("UPDATE fixture_billing_provider_receipts SET payload=jsonb_set(payload,'{refunded}','true') WHERE series_id='fixture-proof'");
    await tick(first,'fixture-proof');assert.equal((await instruction(first,'fixture-proof')).writes,0);
    assert.equal((await view(first,'fixture-proof')).review,'PAID_EVIDENCE_REQUIRED');

    await seed(first,'fixture-bank-crash');await freeze(first,'fixture-bank-crash');await tick(first,'fixture-bank-crash');
    await assert.rejects(first.service.completeMockPeriod('fixture-bank-crash',{crashAfterBank:true}),/SIMULATED_PROCESS_STOP/);
    await close(first);first=await open();await post(first,'mock-cycle',{seriesId:'fixture-bank-crash'});
    state=await view(first,'fixture-bank-crash');assert.equal(state.debits.length,1);assert.equal(state.instruction.chargeNumber,2);
    const banks=await first.store.query("SELECT count(*)::integer AS n FROM fixture_billing_provider_receipts WHERE series_id='fixture-bank-crash' AND period='2027-01'");assert.equal(banks.rows[0].n,1);

    await seed(first,'fixture-amended');await freeze(first,'fixture-amended');await tick(first,'fixture-amended');
    await assert.rejects(first.service.completeMockPeriod('fixture-amended',{crashAfterBank:true}),/SIMULATED_PROCESS_STOP/);
    await first.store.query("UPDATE fixture_billing_provider_receipts SET payload=jsonb_set(payload,'{amountCents}','115200') WHERE series_id='fixture-amended' AND period='2027-01'");
    await post(first,'mock-cycle',{seriesId:'fixture-amended'});state=await view(first,'fixture-amended');
    assert.equal(state.review,'AMENDED_RECEIPT_REVIEW_REQUIRED');assert.equal(state.debits.length,0);
    for(const [suffix,field,value] of [['month','month','2027-02'],['status','status','J5'],['counter','chargeNumber',12],['refund','refunded',true],
      ['allocation','allocations',[{memberId:'fixture-b',amountCents:70200}]]]){
      const seriesId=`fixture-receipt-${suffix}`;await seed(first,seriesId);await freeze(first,seriesId);await tick(first,seriesId);
      await assert.rejects(first.service.completeMockPeriod(seriesId,{crashAfterBank:true}),/SIMULATED_PROCESS_STOP/);
      await first.store.query('UPDATE fixture_billing_provider_receipts SET payload=jsonb_set(payload,$2::text[],$3::jsonb) WHERE series_id=$1 AND period=$4',[seriesId,[field],JSON.stringify(value),'2027-01']);
      await post(first,'mock-cycle',{seriesId});const denied=await view(first,seriesId);
      assert.equal(denied.review,'AMENDED_RECEIPT_REVIEW_REQUIRED');assert.equal(denied.debits.length,0);
    }

    await seed(first,'fixture-scheduled','individual');await freeze(first,'fixture-scheduled');
    stopScheduler=startIsolatedBillingScheduler(first.service,30);
    for(let attempt=0;attempt<50;attempt++){
      if((await instruction(first,'fixture-scheduled')).writes===1)break;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    await stopScheduler();stopScheduler=null;await first.service.deliver();
    assert.equal((await instruction(first,'fixture-scheduled')).writes,1);
    assert.equal((await view(first,'fixture-scheduled')).debits.length,0);
    assert.equal(externalAttempts,0);
    console.log(JSON.stringify({ok:true,fixtureOnly:true,database,requests,externalAttempts,
      checks:['SQL journal and per-series locks','HTTP auth/role/origin and family isolation','family reduced January and full February',
        'individual zero skip without amount-zero update','member cancellation leaves siblings running','real child-process restart at four durable phases',
        'no replay after ambiguous dispatch','transactional deduplicated message outbox','approved reduced receipt verification',
        'bank completion crash recovery without another collection','rejected/refunded/tampered evidence fails closed','isolated scheduler updates without charging']},null,2));
  }finally{
    await stopScheduler?.();
    for(const context of contexts)await close(context);
    globalThis.fetch=nativeFetch;
    const cleanup=new pg.Client({...config('postgres'),ssl:false});await cleanup.connect();
    await cleanup.query(`DROP DATABASE "${database}"`);await cleanup.end();
  }
}
