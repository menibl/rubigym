// PRIVATE TEST DATABASE ONLY. Never imported by the production database factory.
import pg from 'pg';
const stores=new WeakSet();
export const isIsolatedBillingStore=store=>stores.has(store);

export async function createIsolatedBillingStore(config){
  if(config?.host!=='127.0.0.1' || config.user!=='gymflow_test'
    || !/^gymflow_billing_e2e_\d+$/.test(config.database || '') || !Number.isInteger(config.port) || config.port<=1024
    || Object.keys(config).some(key=>!['host','port','database','user'].includes(key)))throw new Error('ISOLATED_BILLING_DATABASE_REQUIRED');
  const pool=new pg.Pool({...config,ssl:false,max:8});
  try{
    const identity=(await pool.query('SELECT current_database() AS db,current_user AS role')).rows[0];
    if(identity.db!==config.database || identity.role!=='gymflow_test')throw new Error('ISOLATED_BILLING_DATABASE_REQUIRED');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS fixture_billing_state(series_id text PRIMARY KEY,payload jsonb NOT NULL,revision integer NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS fixture_billing_commands(id text PRIMARY KEY,series_id text NOT NULL,period text NOT NULL,
        stage text NOT NULL,source_revision integer NOT NULL,before_state jsonb NOT NULL,after_state jsonb NOT NULL,
        projected jsonb NOT NULL,UNIQUE(series_id,period));
      CREATE TABLE IF NOT EXISTS fixture_billing_provider(series_id text PRIMARY KEY,payload jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS fixture_billing_provider_receipts(series_id text NOT NULL,period text NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(series_id,period));
      CREATE TABLE IF NOT EXISTS fixture_billing_receipts(series_id text NOT NULL,period text NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(series_id,period));
      CREATE TABLE IF NOT EXISTS fixture_billing_outbox(series_id text NOT NULL,id text NOT NULL,payload jsonb NOT NULL,delivered boolean NOT NULL DEFAULT false,PRIMARY KEY(series_id,id));
      CREATE TABLE IF NOT EXISTS fixture_billing_messages(series_id text NOT NULL,id text NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(series_id,id));
    `);
  }catch(error){await pool.end();throw error;}
  const store={
    async transaction(work){const client=await pool.connect();try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}},
    async lock(seriesId,work){
      if(!/^fixture-[a-zA-Z0-9-]{1,70}$/.test(seriesId))throw new Error('FIXTURE_SERIES_REQUIRED');
      const client=await pool.connect();let locked=false;
      try{locked=(await client.query('SELECT pg_try_advisory_lock(hashtext($1),hashtext($2)) AS locked',['isolated-billing',seriesId])).rows[0].locked;
        if(!locked)return {busy:true};return await work();}
      finally{if(locked)await client.query('SELECT pg_advisory_unlock(hashtext($1),hashtext($2))',['isolated-billing',seriesId]);client.release();}
    },
    async query(sql,values){return pool.query(sql,values);},
    async close(){await pool.end();}
  };
  stores.add(store);return store;
}

export async function queueFixtureMessages(client,seriesId,messages){
  for(const message of messages){
    if(message.simulation!==true || !['MANAGER','TRAINEE'].includes(message.receiverRole))throw new Error('FIXTURE_MESSAGE_REQUIRED');
    await client.query('INSERT INTO fixture_billing_outbox(series_id,id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [seriesId,message.id,{...message,receiverId:message.receiverRole==='MANAGER' ? 'fixture-manager':message.receiverId}]);
  }
}

export async function deliverFixtureOutbox(store){
  if(!isIsolatedBillingStore(store))throw new Error('ISOLATED_BILLING_DATABASE_REQUIRED');
  return store.transaction(async client=>{
    const batch=await client.query('SELECT series_id,id,payload FROM fixture_billing_outbox WHERE delivered=false ORDER BY series_id,id FOR UPDATE SKIP LOCKED LIMIT 100');
    for(const row of batch.rows){
      await client.query('INSERT INTO fixture_billing_messages(series_id,id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[row.series_id,row.id,row.payload]);
      await client.query('UPDATE fixture_billing_outbox SET delivered=true WHERE series_id=$1 AND id=$2',[row.series_id,row.id]);
    }
    return batch.rowCount;
  });
}
