import {randomBytes,createHash,randomUUID} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const fresh=()=>randomBytes(32).toString('base64url');
export const agentSchema=`
CREATE TABLE IF NOT EXISTS baly_agent_grants (
 club_id text NOT NULL, user_id text NOT NULL, origin text NOT NULL, agent text NOT NULL,
 grant_id uuid UNIQUE NOT NULL, client_id text NOT NULL, redirect text NOT NULL,
 access_digest text UNIQUE NOT NULL, refresh_digest text UNIQUE NOT NULL,
 access_until timestamptz NOT NULL, expires timestamptz NOT NULL,
 PRIMARY KEY(club_id,user_id,origin,agent),
 FOREIGN KEY(club_id,user_id) REFERENCES auth_accounts(club_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS baly_used_refresh (
 digest text PRIMARY KEY, grant_id uuid NOT NULL REFERENCES baly_agent_grants(grant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS baly_used_grant ON baly_used_refresh(grant_id);
CREATE INDEX IF NOT EXISTS baly_expiry ON baly_agent_grants(expires);`;

// Run after taking the club-state lock, so revocation while waiting for
// another writer cannot leave a stale approval usable.
export async function lockManagerApproval(db,club,approval){
  const {id,grantId,namespace,clientId,session,until}=approval;
  const result=await db.query(`SELECT 1 FROM baly_agent_grants g
    JOIN auth_accounts a USING(club_id,user_id)
    JOIN auth_sessions s USING(club_id,user_id)
    WHERE g.club_id=$1 AND g.user_id=$2 AND g.grant_id=$3 AND g.origin=$4 AND g.client_id=$5
      AND s.token_hash=$6 AND a.role='MANAGER' AND s.expires_at>clock_timestamp()
      AND g.expires>clock_timestamp() AND to_timestamp($7::double precision/1000)>clock_timestamp()
    FOR SHARE OF g,a,s`,[club,id,grantId,namespace,clientId,session,until]);
  return result.rowCount===1;
}

export function agentStore(pool,role='TRAINEE'){
  if(!['TRAINEE','MANAGER','COACH','CALENDAR_VIEWER'].includes(role))throw Error('Invalid grant role');
  const scope=role==='TRAINEE'?'baly.read baly.book':'baly.'+role.toLowerCase()+'.read';
  const select=`SELECT g.*,a.role FROM baly_agent_grants g JOIN auth_accounts a USING(club_id,user_id)
    WHERE g.club_id=$1 AND g.origin=$2 AND g.expires>clock_timestamp() AND a.role='${role}'`;
  async function issue(club,origin,client,previous,consent){
    const grantedScope=role==='MANAGER'&&client.startsWith('baly-preview-manager-edit-')?'baly.manager.edit':scope;
    const access_token=fresh(),refresh_token=fresh();
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      let result;
      if(consent){
        const {id,agent,redirect,session}=consent;
        const valid=await db.query(`SELECT 1 FROM auth_sessions s JOIN auth_accounts a USING(club_id,user_id)
          WHERE s.club_id=$1 AND s.user_id=$2 AND s.token_hash=$3 AND s.expires_at>clock_timestamp()
          AND a.role='${role}' FOR SHARE OF s,a`,[club,id,session]);
        if(!valid.rowCount){await db.query('ROLLBACK');return null;}
        await db.query('DELETE FROM baly_agent_grants WHERE expires<=now() OR (club_id=$1 AND origin=$2 AND user_id=$3 AND agent=$4)',[club,origin,id,agent]);
        result=await db.query(`INSERT INTO baly_agent_grants
          (club_id,user_id,origin,agent,grant_id,client_id,redirect,access_digest,refresh_digest,access_until,expires)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '15 minutes',now()+interval '2160 hours') RETURNING 900 AS ttl`,
          [club,id,origin,agent,randomUUID(),client,redirect,hash(access_token),hash(refresh_token)]);
      }else{
        const digest=hash(previous);
        const row=(await db.query(select+' AND g.refresh_digest=$3 AND g.client_id=$4 FOR UPDATE OF g',[club,origin,digest,client])).rows[0];
        if(!row){
          // A consumed refresh token used again invalidates only its own family.
          await db.query(`DELETE FROM baly_agent_grants g USING baly_used_refresh u
            WHERE u.grant_id=g.grant_id AND u.digest=$1 AND g.club_id=$2 AND g.origin=$3 AND g.client_id=$4`,[digest,club,origin,client]);
        }else{
          await db.query('INSERT INTO baly_used_refresh(digest,grant_id) VALUES($1,$2)',[digest,row.grant_id]);
          result=await db.query(`UPDATE baly_agent_grants SET access_digest=$1,refresh_digest=$2,
            access_until=least(expires,clock_timestamp()+interval '15 minutes')
            WHERE grant_id=$3 AND expires>clock_timestamp()
            RETURNING floor(extract(epoch FROM access_until-clock_timestamp()))::int AS ttl`,[hash(access_token),hash(refresh_token),row.grant_id]);
        }
      }
      await db.query('COMMIT');
      const ttl=result?.rows[0]?.ttl;
      return ttl>0?{access_token,refresh_token,token_type:'Bearer',expires_in:ttl,scope:grantedScope}:null;
    }catch(error){await db.query('ROLLBACK');throw error;}
    finally{db.release();}
  }
  return {issue,
    async access(club,origin,token){
      return (await pool.query(select+' AND g.access_digest=$3 AND g.access_until>clock_timestamp()',[club,origin,hash(token)])).rows[0];
    },
    async status(club,origin,id,agent){
      return (await pool.query(select+' AND g.user_id=$3 AND g.agent=$4',[club,origin,id,agent])).rows[0];
    },
    async revoke(club,origin,id,agent){
      await pool.query('DELETE FROM baly_agent_grants WHERE club_id=$1 AND origin=$2 AND user_id=$3 AND agent=$4',[club,origin,id,agent]);
    }
  };
}
