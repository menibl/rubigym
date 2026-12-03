import {isDeepStrictEqual} from 'node:util';
import {stripCredentials} from './auth.js';

// Compare values, not object identity/key order after a JSONB round trip.
export function changedAccountUsers(before=[],after=[]){
  const persisted=user=>JSON.parse(JSON.stringify(stripCredentials(user)));
  const previous=new Map(before.map(user=>[user.id,persisted(user)]));
  return after.map(persisted).filter(user=>!isDeepStrictEqual(previous.get(user.id),user));
}

export async function persistAccountIdentity(client,clubId,user){
  const safe=stripCredentials(user);
  // UPDATE only: never provision an account, touch passwords or revive deletion.
  return client.query(`UPDATE auth_accounts SET
    username_normalized=$3,email_normalized=$4,phone_normalized=$5,role=$6,profile=$7,updated_at=now()
    WHERE club_id=$1 AND user_id=$2 AND
    (username_normalized,email_normalized,phone_normalized,role,profile) IS DISTINCT FROM ($3,$4,$5,$6,$7::jsonb)`,
  [clubId,safe.id,String(safe.username || safe.email || safe.phone || '').trim().toLowerCase(),
    String(safe.email || '').trim().toLowerCase() || null,String(safe.phone || '').replace(/\D/g,'') || null,safe.role,safe]);
}
