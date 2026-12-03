// Server settlement preparation with REAL isolated SQL and a SQL-backed FAKE
// provider. No network transport, credentials, live worker imports or SMS code.
import {createMembershipBillingSandbox,requestSandboxFreeze,requestSandboxCancellation,runSandboxBilling,advanceSandboxInstallment} from '../shared/membership-billing-sandbox.js';
import {appendPendingFreezeBillingNotices} from '../shared/freeze-billing-sandbox-notices.js';
import {isIsolatedBillingStore,queueFixtureMessages,deliverFixtureOutbox} from './isolated-billing-store.js';

const clone=value=>structuredClone(value);
const services=new WeakSet();
export const isIsolatedBillingService=service=>services.has(service);
const canonical=value=>value && typeof value==='object' ? Array.isArray(value) ? value.map(canonical)
  : Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const domain=state=>canonical({members:state.members,payerId:state.payerId,baseAmountCents:state.baseAmountCents,
  freezes:state.freezes,cancellations:state.cancellations,evidence:state.evidence,nextMonth:state.nextMonth,termEndMonth:state.termEndMonth,
  provider:state.provider,commands:state.commands,debits:state.debits});
// Explicit stable snapshot, including counters and date. No provider operation
// ID or fabricated request-id echo is needed to reconcile a lost response.
const snapshot=provider=>({amountCents:provider.amountCents,nextChargeDate:provider.nextChargeDate,
  recurringDay:provider.recurringDay,active:provider.active,chargeNumber:provider.chargeNumber,configuredCount:provider.configuredCount,endDate:provider.endDate});
const cancellationNotices=state=>{
  const add=(id,receiverRole,receiverId,content,requestId)=>{
    if(!state.messages.some(message=>message.id===id))state.messages.push({id,receiverRole,receiverId,simulation:true,kind:'CANCELLATION_BILLING_CONFIRMED',requestId,content:`הדמיה בלבד — ${content}`});
  };
  for(const cancelled of state.cancellations.filter(item=>item.effectiveMonth<=state.nextMonth)){
    const member=state.members.find(item=>item.id===cancelled.memberId);
    const content=`ביטול המנוי של ${member.name} החל מ־${cancelled.effectiveMonth}-01 אומת מול ספק הדמה. ${state.provider.active
      ? `ההוראה המשפחתית נשארה פעילה; סכום החיוב הקרוב הוא ₪${(state.provider.amountCents/100).toFixed(2)} בתאריך ${state.provider.nextChargeDate}.`
      : 'הוראת הדמה הופסקה ולא יתבצעו בה חיובים נוספים.'} לא בוצע החזר או חיוב אמיתי.`;
    add(`cancel-confirmed:${cancelled.requestId}:manager`,'MANAGER',null,content,cancelled.requestId);
    add(`cancel-confirmed:${cancelled.requestId}:payer`,'TRAINEE',state.payerId,content,cancelled.requestId);
    if(cancelled.memberId!==state.payerId)add(`cancel-confirmed:${cancelled.requestId}:member`,'TRAINEE',cancelled.memberId,
      `ביטול הגבייה עבור חלקך במנוי החל מ־${cancelled.effectiveMonth}-01 אומת בספק המדומה. פרטי ההוראה המשפחתית נשלחו למשלם הראשי ולמנהל.`,cancelled.requestId);
  }
};
const checkActor=(state,actor,memberId,seriesId)=>{
  if(!actor || !['MANAGER','TRAINEE'].includes(actor.role))throw new Error('AUTH_REQUIRED');
  if(!state.members.some(member=>member.id===memberId))throw new Error('MEMBER_NOT_FOUND');
  if(actor.role!=='MANAGER' && (actor.seriesId!==seriesId || actor.id!==memberId && actor.id!==state.payerId))throw new Error('FORBIDDEN');
};

export function createIsolatedMembershipBilling(store,{takeFault=()=>({})}={}){
  if(!isIsolatedBillingStore(store))throw new Error('ISOLATED_BILLING_DATABASE_REQUIRED');
  const read=async seriesId=>(await store.query('SELECT payload,revision FROM fixture_billing_state WHERE series_id=$1',[seriesId])).rows[0];
  const provider=async seriesId=>(await store.query('SELECT payload FROM fixture_billing_provider WHERE series_id=$1',[seriesId])).rows[0]?.payload;
  const save=async(client,seriesId,state,revision)=>{
    const result=await client.query('UPDATE fixture_billing_state SET payload=$2,revision=revision+1 WHERE series_id=$1 AND revision=$3',[seriesId,state,revision]);
    if(result.rowCount!==1)throw new Error('STATE_CONFLICT');
    await queueFixtureMessages(client,seriesId,state.messages);
  };
  const review=async(seriesId,code)=>store.transaction(async client=>{
    const row=(await client.query('SELECT payload,revision FROM fixture_billing_state WHERE series_id=$1 FOR UPDATE',[seriesId])).rows[0];
    const state=row.payload;
    if(state.review===code && state.messages.some(message=>message.id===`server-review:${seriesId}:${state.nextMonth}:${code}`))return {review:code};
    state.review=code;
    const id=`server-review:${seriesId}:${state.nextMonth}:${code}`;
    if(!state.messages.some(message=>message.id===id))state.messages.push({id,receiverRole:'MANAGER',simulation:true,
      content:`הדמיה בלבד — התאמת הגבייה לא אושרה (${code}). נדרשת בדיקת מנהל; לא נשלחה פעולה נוספת.`});
    appendPendingFreezeBillingNotices(state,code);
    await save(client,seriesId,state,row.revision);return {review:code};
  });

  const service={
    async seed(seriesId,kind='family',alreadyPaid=true){
      return store.lock(seriesId,()=>store.transaction(async client=>{
        const state=createMembershipBillingSandbox(kind,alreadyPaid);state.seriesId=seriesId;
        // Fixture participants and December evidence are fixed; real profiles or
        // receipts cannot be supplied to this initializer.
        const remote={...snapshot({...state.provider,chargeNumber:alreadyPaid ? 1:0,configuredCount:12,endDate:'2027-10-01'}),writes:0};
        await client.query('INSERT INTO fixture_billing_state(series_id,payload) VALUES($1,$2)',[seriesId,state]);
        await client.query('INSERT INTO fixture_billing_provider(series_id,payload) VALUES($1,$2)',[seriesId,remote]);
        if(alreadyPaid){const receipt={
          id:`fixture-receipt:${seriesId}:2026-12`,period:'2026-12',amountCents:state.baseAmountCents,
          allocations:state.members.map(member=>({memberId:member.id,amountCents:member.amountCents})),isMock:true,verified:true,status:'MOCK_PAID',refunded:false};
          await client.query('INSERT INTO fixture_billing_receipts(series_id,period,payload) VALUES($1,$2,$3)',[seriesId,'2026-12',receipt]);
          await client.query('INSERT INTO fixture_billing_provider_receipts(series_id,period,payload) VALUES($1,$2,$3)',[seriesId,'2026-12',receipt]);}
        return {ok:true};
      }));
    },
    async request(seriesId,actor,kind,body){
      return store.lock(seriesId,async()=>{
        const row=await read(seriesId);if(!row)throw new Error('SERIES_NOT_FOUND');
        checkActor(row.payload,actor,body.memberId,seriesId);
        // Requests cannot change an already prepared/dispatched installment.
        const outstanding=await store.query('SELECT stage FROM fixture_billing_commands WHERE series_id=$1 AND period=$2',[seriesId,row.payload.nextMonth]);
        if(outstanding.rowCount)throw new Error('SETTLEMENT_ALREADY_PREPARED');
        let updated;
        if(kind==='freeze')updated=requestSandboxFreeze(row.payload,body.memberId,body.month,body.requestId);
        else if(kind==='cancel'){
          // Fixed test clock: notice given 1 Dec, effective 1 Jan. No client can
          // silently bypass notice or invent an earlier effective date.
          if(body.effectiveDate!=='2027-01-01')throw new Error('NOTICE_PERIOD_REQUIRED');
          updated=requestSandboxCancellation(row.payload,body.memberId,body.effectiveDate,body.requestId);
          const id=`cancel-pending:${body.requestId}:${body.memberId}`;
          for(const receiverId of new Set([body.memberId,updated.payerId]))if(!updated.messages.some(message=>message.id===`${id}:${receiverId}`))updated.messages.push({id:`${id}:${receiverId}`,receiverRole:'TRAINEE',receiverId,simulation:true,
            content:'הדמיה בלבד — בקשת הביטול נרשמה לתאריך 01/01/2027. עדכון הגבייה טרם אושר.'});
        }else throw new Error('INVALID_ACTION');
        await store.transaction(client=>save(client,seriesId,updated,row.revision));return {ok:true};
      });
    },
    async tick(seriesId,options){
      const {crashAt,reject=false}=options || takeFault();
      const result=await store.lock(seriesId,async()=>{
        const row=await read(seriesId);if(!row)throw new Error('SERIES_NOT_FOUND');
        if(row.payload.stopped)return {stopped:true};
        let command=(await store.query('SELECT * FROM fixture_billing_commands WHERE series_id=$1 AND period=$2',[seriesId,row.payload.nextMonth])).rows[0];
        if(command?.stage==='CONFIRMED')return {confirmed:true,...(row.payload.review ? {review:row.payload.review}:{})};
        if(command?.stage==='REJECTED')return {review:'MOCK_PROVIDER_REJECTED'};
        if(!command){
          // December credit is backed by a persisted, mock paid receipt with
          // exact beneficiary amounts. A setup, failed or refunded entry fails.
          for(const freeze of row.payload.freezes.filter(item=>!item.cancelled && !item.consumedBy)){
            const evidence=row.payload.evidence.find(item=>item.id===freeze.evidenceId);
            const paid=(await store.query('SELECT payload FROM fixture_billing_provider_receipts WHERE series_id=$1 AND period=$2',[seriesId,freeze.month])).rows[0]?.payload;
            if(evidence?.status==='PAID' && (!paid?.verified || !paid.isMock || paid.status!=='MOCK_PAID' || paid.refunded
              || (paid.period || paid.month)!==freeze.month
              || paid.amountCents!==row.payload.baseAmountCents || paid.allocations.reduce((sum,part)=>sum+part.amountCents,0)!==paid.amountCents
              || paid.allocations.find(part=>part.memberId===freeze.memberId)?.amountCents!==freeze.amountCents))return review(seriesId,'PAID_EVIDENCE_REQUIRED');
            if(evidence?.status==='NOT_COLLECTED' && paid)return review(seriesId,'PAID_EVIDENCE_CONFLICT');
          }
          const before=await provider(seriesId);
          if(!before || before.amountCents!==row.payload.provider.amountCents || before.nextChargeDate!==row.payload.provider.nextChargeDate
            || before.recurringDay!==row.payload.provider.recurringDay || before.active!==row.payload.provider.active)return review(seriesId,'PROVIDER_CHANGED_REVIEW_REQUIRED');
          const projected=runSandboxBilling(row.payload);
          if(projected.review)return review(seriesId,projected.review);
          const after={...snapshot(before),amountCents:projected.provider.amountCents,nextChargeDate:projected.provider.nextChargeDate,active:projected.provider.active};
          if(after.nextChargeDate>after.endDate || after.chargeNumber>=after.configuredCount && after.active)return review(seriesId,'PROVIDER_TERM_REVIEW_REQUIRED');
          cancellationNotices(projected);
          projected.serverSourceDomain=domain(row.payload);
          const id=`fixture-command:${seriesId}:${row.payload.nextMonth}`;
          await store.query(`INSERT INTO fixture_billing_commands(id,series_id,period,stage,source_revision,before_state,after_state,projected)
            VALUES($1,$2,$3,'PREPARED',$4,$5,$6,$7)`,[id,seriesId,row.payload.nextMonth,row.revision,snapshot(before),after,projected]);
          command=(await store.query('SELECT * FROM fixture_billing_commands WHERE id=$1',[id])).rows[0];
          if(crashAt==='afterPrepare')throw new Error('SIMULATED_PROCESS_STOP');
        }
        if(command.stage==='PREPARED'){
          const latest=await read(seriesId);
          if(latest.revision!==command.source_revision || !equal(snapshot(await provider(seriesId)),command.before_state))return review(seriesId,'PRE_DISPATCH_CONFLICT');
          await store.query("UPDATE fixture_billing_commands SET stage='DISPATCHED' WHERE id=$1 AND stage='PREPARED'",[command.id]);
          if(crashAt==='afterDispatch')throw new Error('SIMULATED_PROCESS_STOP');
          if(reject){await store.query("UPDATE fixture_billing_commands SET stage='REJECTED' WHERE id=$1",[command.id]);return review(seriesId,'MOCK_PROVIDER_REJECTED');}
          // The only provider implementation is a private SQL-backed fake. No
          // HTTP client, charge API, new mandate or retry operation exists here.
          const changed=await store.query(`UPDATE fixture_billing_provider SET payload=$2 WHERE series_id=$1 AND payload - 'writes' = $3::jsonb`,
            [seriesId,{...command.after_state,writes:(await provider(seriesId)).writes+1},command.before_state]);
          if(changed.rowCount!==1)return review(seriesId,'PROVIDER_WRITE_CONFLICT');
          if(crashAt==='afterProviderWrite')throw new Error('SIMULATED_PROCESS_STOP');
        }
        // DISPATCHED resumes here without ever sending a second relative write.
        const remote=await provider(seriesId),latest=await read(seriesId);
        if(!equal(snapshot(remote),command.after_state))return review(seriesId,'PROVIDER_READBACK_REQUIRED');
        if(!equal(domain(latest.payload),command.projected.serverSourceDomain))return review(seriesId,'SOURCE_CHANGED_REVIEW_REQUIRED');
        await store.transaction(async client=>{
          await save(client,seriesId,command.projected,latest.revision);
          await client.query("UPDATE fixture_billing_commands SET stage='CONFIRMED' WHERE id=$1",[command.id]);
        });
        if(crashAt==='afterConfirmation')throw new Error('SIMULATED_PROCESS_STOP');
        return {confirmed:true};
      });
      await deliverFixtureOutbox(store);return result;
    },
    async completeMockPeriod(seriesId,{crashAfterBank=false}={}){
      return store.lock(seriesId,async()=>{
        const row=await read(seriesId);if(!row)throw new Error('SERIES_NOT_FOUND');
        const command=(await store.query("SELECT * FROM fixture_billing_commands WHERE series_id=$1 AND period=$2 AND stage='CONFIRMED'",[seriesId,row.payload.nextMonth])).rows[0];
        if(!command || row.payload.review)throw new Error('CONFIRMED_ADJUSTMENT_REQUIRED');
        const next=advanceSandboxInstallment(row.payload);
        const debit=next.debits.at(-1);
        const expected={...command.after_state,amountCents:next.provider.amountCents,nextChargeDate:next.provider.nextChargeDate,active:next.provider.active,
          chargeNumber:command.after_state.chargeNumber+(debit.status==='MOCK_PAID' ? 1:0)};
        if(expected.chargeNumber>expected.configuredCount)return review(seriesId,'PROVIDER_TERM_REVIEW_REQUIRED');
        let bank=(await store.query('SELECT payload FROM fixture_billing_provider_receipts WHERE series_id=$1 AND period=$2',[seriesId,debit.month])).rows[0]?.payload;
        // This explicit test-clock action is the ONLY place a mock bank receipt
        // is created. The scheduler itself never collects or retries money.
        if(!bank){
          const remote=await provider(seriesId);
          if(!equal(snapshot(remote),command.after_state))throw new Error('PROVIDER_CHANGED_REVIEW_REQUIRED');
          bank={...debit,chargeNumber:expected.chargeNumber,verified:true,refunded:false};
          await store.transaction(async client=>{
            const updated=await client.query("UPDATE fixture_billing_provider SET payload=$2 WHERE series_id=$1 AND payload - 'writes' = $3::jsonb",[seriesId,{...expected,writes:remote.writes},command.after_state]);
            if(updated.rowCount!==1)throw new Error('PROVIDER_CHANGED_REVIEW_REQUIRED');
            await client.query('INSERT INTO fixture_billing_provider_receipts(series_id,period,payload) VALUES($1,$2,$3)',[seriesId,debit.month,bank]);
          });
          if(crashAfterBank)throw new Error('SIMULATED_PROCESS_STOP');
        }
        // Receipt acceptance is bound to this approved period/amendment and each
        // beneficiary, not just the original total, nor client-provided PAID.
        if(bank.isMock!==true || bank.verified!==true || bank.refunded || bank.amountCents!==debit.amountCents
          || bank.month!==debit.month || bank.chargeNumber!==expected.chargeNumber || bank.status!==debit.status
          || !equal(bank.allocations,debit.allocations) || !equal(snapshot(await provider(seriesId)),expected))return review(seriesId,'AMENDED_RECEIPT_REVIEW_REQUIRED');
        await store.transaction(async client=>{
          await client.query('INSERT INTO fixture_billing_receipts(series_id,period,payload) VALUES($1,$2,$3)',[seriesId,debit.month,bank]);
          await save(client,seriesId,next,row.revision);
        });
        await deliverFixtureOutbox(store);return {isMock:true,receipt:debit};
      });
    },
    async view(seriesId,actor){
      const row=await read(seriesId);if(!row)throw new Error('SERIES_NOT_FOUND');
      if(!actor || !['TRAINEE','MANAGER'].includes(actor.role))throw new Error('AUTH_REQUIRED');
      if(actor.role!=='MANAGER' && (actor.seriesId!==seriesId || !row.payload.members.some(member=>member.id===actor.id)))throw new Error('FORBIDDEN');
      const messages=(await store.query('SELECT payload FROM fixture_billing_messages WHERE series_id=$1',[seriesId])).rows.map(item=>item.payload)
        .filter(message=>actor.role==='MANAGER' ? message.receiverRole==='MANAGER':message.receiverRole==='TRAINEE' && message.receiverId===actor.id);
      const full=actor.role==='MANAGER' || row.payload.payerId===actor.id;
      return {fixtureOnly:true,messages,...(full ? {members:row.payload.members,nextMonth:row.payload.nextMonth,review:row.payload.review,
        instruction:snapshot(await provider(seriesId)),debits:row.payload.debits}: {member:row.payload.members.find(member=>member.id===actor.id)})};
    },
    async deliver(){return deliverFixtureOutbox(store);},
    async runDue(){
      const rows=await store.query(`SELECT series_id FROM fixture_billing_state WHERE jsonb_array_length(payload->'freezes')>0
        OR jsonb_array_length(payload->'cancellations')>0 ORDER BY series_id`);
      const results=[];for(const row of rows.rows)results.push(await this.tick(row.series_id));
      await deliverFixtureOutbox(store);return results;
    }
  };
  services.add(service);return service;
}
