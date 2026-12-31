// Disposable local SQL only. No production runtime, env files or schedulers.
import assert from 'node:assert/strict';
import pg from 'pg';
import {createDatabaseStore} from '../server/database.js';
import {createAuthenticatedSession} from '../server/auth.js';
import worker from '../server/index.js';

const [portArg,optIn]=process.argv.slice(2),port=Number(portArg);
assert.equal(optIn,'--isolated-postgres');assert.ok(Number.isInteger(port) && port>1024 && port<65536);
const database=`gymflow_performance_${Date.now()}`;
const config=name=>({host:'127.0.0.1',port,user:'gymflow_test',database:name,ssl:false});
const admin=new pg.Client(config('postgres'));await admin.connect();
assert.equal((await admin.query('SELECT current_user AS role')).rows[0].role,'gymflow_test');
await admin.query(`CREATE DATABASE "${database}"`);await admin.end();
const sql=new pg.Client(config(database));await sql.connect();
const url=`postgresql://gymflow_test@127.0.0.1:${port}/${database}`;
const store=await createDatabaseStore(url,'false'),other=await createDatabaseStore(url,'false');
const originalFetch=globalThis.fetch;
globalThis.fetch=()=>{throw new Error('External access forbidden in isolated performance test');};
try{
  const club='fixture-performance';
  const users=Array.from({length:60},(_,i)=>({id:`fixture-${i}`,name:`Fixture User ${i}`,username:`fixture-${i}`,role:i===0 ? 'MANAGER':'TRAINEE',
    healthDeclaration:{fixtureAttachment:'x'.repeat(32768)},healthDeclarationHistory:[],paymentReminderExempt:false,
    membershipStatus:'ACTIVE',membershipType:'OPEN_GYM',membershipExpiry:'2099-01-01',offlinePaymentApproved:true}));
  const initial={users,settings:{},sessions:[],openGymSessions:[{id:'fixture-slot',date:'2098-01-01',timeSlot:'07:00-08:00',registeredUsers:[],waitlistUsers:[],maxParticipants:10}],messages:[],payments:[],workoutPlans:[],groupWorkoutPrograms:[],
    coachPdfDocuments:[{id:'large-fixture',text:'x'.repeat(2*1024*1024)}]};
  await store.putClubState(club,initial,0);
  const tv=await store.getDisplaySchedule(club);
  assert.ok(!('users' in tv.payload) && !('payments' in tv.payload));
  assert.equal((await store.getDisplaySchedule(club,tv.revision)).unchanged,true);
  assert.ok((await store.listClubIds()).some(row=>row.club_id===club));
  assert.deepEqual((await store.pendingSmsClubs()).find(row=>row.club_id===club).ids,[]);
  const reminders=(await store.workoutReminderClubs()).find(row=>row.club_id===club).payload;
  assert.equal(reminders.users.length,60);
  assert.equal(reminders.openGymSessions[0].id,'fixture-slot');
  assert.ok(!JSON.stringify(reminders).includes('fixtureAttachment'));
  const scoped='projection-only';
  await store.putClubState(scoped,{...initial,announcements:[{id:'news'}],recurringCheckouts:[{orderId:'x',userId:'fixture-1'}],
    groupWorkoutPrograms:[{id:'published',status:'PUBLISHED'},{id:'hidden',status:'DRAFT'}],
    workoutPlans:[{id:'private'},{id:'scheduled',sessionId:'s'}],
    announcementSmsDeliveries:[{id:'sent',status:'SENT'},{id:'next',status:'PENDING'}]},0);
  assert.deepEqual((await store.pendingSmsClubs()).find(row=>row.club_id===scoped).ids,['next']);
  const startBatch = performance.now();
  await Promise.all(Array.from({length: 30}, async (_, i) => {
    const db = i % 2 ? store : other;
    assert.deepEqual((await db.pendingSmsJobs(scoped)).map(job => job.id), ['next']);
    assert.equal(await db.smsAudienceExists(scoped, 'news', 'fixture-1'), true);
    assert.equal(await db.smsAudienceExists(scoped, 'news', 'missing'), false);
    assert.equal(await db.revisionMatches(club, tv.revision), true);
    assert.equal(await db.revisionMatches(club, 0), false);
  }));
  console.log('150 isolated background reads (30 concurrent clients), ms:', Math.round(performance.now()-startBatch));
  const schedule=await store.getDisplaySchedule(scoped);
  assert.deepEqual(schedule.payload.groupWorkoutPrograms.map(p=>p.id),['published']);
  assert.deepEqual(schedule.payload.workoutPlans.map(p=>p.id),['scheduled']);
  assert.equal((await store.currentCheckout(scoped,'x')).userId,'fixture-1');
  assert.equal(await store.currentCheckout(club,'x'),undefined);
  const rows=await store.recurringClubs(scoped);
  assert.equal(rows.length,1);
  assert.equal(rows[0].payload.users[0].name,undefined);
  assert.equal(rows[0].payload.recurringCheckouts[0].orderId,'x');
  assert.equal((await store.recurringClubs(scoped,true))[0].payload.users[0].name,users[0].name);
  await store.claimPushDelivery(scoped,'job');
  assert.deepEqual(await store.claimedDeliveries(scoped,['job','other']),new Set(['job']));
  assert.equal((await store.claimedDeliveries(club,['job'])).size,0);
  for(const user of users)await store.upsertAccount({clubId:club,userId:user.id,username:user.username,role:user.role,passwordHash:'fixture-disabled',profile:user});
  await sql.query(`CREATE TABLE identity_update_probe(user_id text);
    CREATE FUNCTION log_fixture_identity() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO identity_update_probe VALUES(NEW.user_id); RETURN NEW; END $$;
    CREATE TRIGGER fixture_identity_update AFTER UPDATE ON auth_accounts FOR EACH ROW EXECUTE FUNCTION log_fixture_identity();`);
  const session=await createAuthenticatedSession(store,club,users[0].id);
  const env={STATE_STORE:store,CLUB_ID:club};
  const call=(method,body,cookie=session.cookie)=>worker.fetch(new Request('http://127.0.0.1/api/state',{
    method,headers:{Cookie:cookie,'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)}:{})}),env);
  const current=await store.getClubState(club);
  const unchangedSave=await call('PUT',{payload:{...current.payload,settings:{fixtureNote:'settings only'}},expectedRevision:current.revision});
  assert.equal(unchangedSave.status,200,await unchangedSave.clone().text());
  assert.equal((await sql.query('SELECT count(*)::int AS n FROM identity_update_probe')).rows[0].n,0);

  const base=await store.getClubState(club),renamed=structuredClone(base.payload);
  renamed.users[1].name='Changed Fixture';
  assert.equal((await call('PUT',{payload:renamed,expectedRevision:base.revision})).status,200);
  assert.deepEqual((await sql.query('SELECT user_id FROM identity_update_probe')).rows.map(r=>r.user_id),['fixture-1']);
  assert.equal((await store.getAccount(club,'fixture-1')).profile.name,'Changed Fixture');
  // Normal authorization must not transport complete profiles or password hashes.
  const account=await store.getRequestAccount(club,users[0].id);
  assert.ok(JSON.stringify(account).length<200);assert.equal(account.password_hash,undefined);
  assert.equal((await store.getRequestAccount(club,users[0].id,true)).password_hash,'fixture-disabled');

  const beforeRace=await store.getClubState(club);
  const a=structuredClone(beforeRace.payload),b=structuredClone(beforeRace.payload);
  a.users[1].name='Device A';b.users[1].name='Device B';
  const race=await Promise.all([store.putClubState(club,a,beforeRace.revision,{syncAccountIdentities:true}),
    other.putClubState(club,b,beforeRace.revision,{syncAccountIdentities:true})]);
  assert.equal(race.filter(r=>!r.conflict).length,1);assert.equal(race.filter(r=>r.conflict).length,1);
  const afterRace=await store.getClubState(club);
  assert.equal((await store.getAccount(club,'fixture-1')).profile.name,afterRace.payload.users[1].name);
  const writesBeforeConflict=(await sql.query('SELECT count(*)::int AS n FROM identity_update_probe')).rows[0].n;
  const rejected=await call('PUT',{payload:b,expectedRevision:beforeRace.revision});assert.equal(rejected.status,409);
  assert.equal((await sql.query('SELECT count(*)::int AS n FROM identity_update_probe')).rows[0].n,writesBeforeConflict);

  // A duplicate login failure must roll back state, projection AND identities.
  const invalid=structuredClone(afterRace.payload);invalid.users[1].username=users[0].username;
  await assert.rejects(store.putClubState(club,invalid,afterRace.revision,{syncAccountIdentities:true}));
  assert.equal((await store.getClubState(club)).revision,afterRace.revision);
  assert.equal((await store.getAccount(club,'fixture-1')).username_normalized,'fixture-1');
  assert.equal((await store.getClubStateAccess(club,'fixture-1')).revision,afterRace.revision);

  const projected=(await sql.query('SELECT members FROM club_state_access WHERE club_id=$1',[club])).rows[0].members;
  assert.ok(JSON.stringify(projected).length<5000);
  assert.ok(projected.every(u=>Object.keys(u).every(key=>['id','registrationIncomplete'].includes(key))));
  const measure=async()=>{const start=performance.now();for(let i=0;i<20;i++)await store.getClubStateAccess(club,'fixture-1');return Math.round(performance.now()-start);};
  const projectedPollMs=await measure();
  // An old application image does not update the projection. Its new revision
  // MUST force canonical fallback (including blocked and missing users).
  await sql.query("UPDATE club_state SET payload=jsonb_set(payload,'{users,1,registrationIncomplete}','true'),revision=revision+1 WHERE club_id=$1",[club]);
  assert.equal((await store.getClubStateAccess(club,'fixture-1')).registration_incomplete,true);
  const legacyFallbackPollMs=await measure();
  await sql.query('DELETE FROM club_state_access WHERE club_id=$1',[club]);
  assert.equal((await store.getClubStateAccess(club,'fixture-1')).registration_incomplete,true);
  assert.equal((await store.getClubStateAccess(club,'missing')).user_exists,false);
  const legacy=await store.getClubState(club);
  await store.putClubState(club,legacy.payload,legacy.revision);
  const fresh=await store.getClubStateAccess(club,'fixture-1');assert.equal(fresh.registration_incomplete,true);
  assert.equal(fresh.revision,String(Number(legacy.revision)+1));
  const trainees=await Promise.all([2,3].map(i=>createAuthenticatedSession(store,club,users[i].id)));
  const bookingBase=await store.getClubState(club);
  await store.putClubState(club,{...bookingBase.payload,users:bookingBase.payload.users.map(user=>['fixture-2','fixture-3'].includes(user.id)
    ? {...user,healthDeclarationSigned:true,healthDeclarationDate:new Date().toISOString().slice(0,10)}:user)},bookingBase.revision);
  const register=index=>worker.fetch(new Request('http://127.0.0.1/api/bookings/calendar',{method:'POST',
    headers:{Cookie:trainees[index].cookie,'Content-Type':'application/json'},
    body:JSON.stringify({kind:'OPEN_GYM',sessionId:'fixture-slot',date:'2098-01-01',action:'BOOK',operationId:`fixture-performance-${index}`})}),env);
  const registrations=await Promise.all([register(0),register(1)]);
  assert.deepEqual(registrations.map(r=>r.status),[200,200]);
  const savedRevision=(await store.getClubState(club)).revision;
  assert.equal((await register(0)).status,200);
  assert.equal((await store.getClubState(club)).revision,savedRevision);
  assert.deepEqual((await store.getClubState(club)).payload.openGymSessions[0].registeredUsers.slice().sort(),['fixture-2','fixture-3']);
  console.log(JSON.stringify({ok:true,fixtureOnly:true,users:users.length,unchangedSaveAccountUpdates:0,changedSaveAccountUpdates:1,
    unchangedBaselineAccountRoundTrips:users.length*2,payloadBytes:JSON.stringify(initial).length,
    projectionBytes:JSON.stringify(projected).length,projectedPollMs,legacyFallbackPollMs,
    checks:['HTTP saves update only changed profiles','two SQL pools preserve revision conflicts',
      'account/state/projection rollback together','legacy writer and missing projection fail safely to canonical data',
      'normal request identity excludes full profile/hash','direct SQL booking actions serialize and retries retain both registrations'],realCharges:0,realSms:0}));
}finally{
  globalThis.fetch=originalFetch;
  await store.close();await other.close();await sql.end();
  const cleanup=new pg.Client(config('postgres'));await cleanup.connect();
  assert.match(database,/^gymflow_performance_\d+$/);await cleanup.query(`DROP DATABASE "${database}"`);await cleanup.end();
}
