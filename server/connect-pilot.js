import { createHash } from 'node:crypto';
import { personalStart } from '../shared/personal-booking.js';
import { isCancelledOccurrence } from '../shared/scheduled-occurrence.js';

const origin = 'https://balywellness.com';
const reply = (body, status=200) => Response.json(body, {status, headers:{'Cache-Control':'private, no-store'}});
const deny = () => reply({available:false},404);
const count = value => Number.isSafeInteger(value) && value>=0 ? value : null;

// No titles, notes, arbitrary profile fields, participant IDs or checkout data.
export function snapshot(payload, id, now) {
  const user = payload.users?.find(u=>u.id===id);
  if (user?.role!=='TRAINEE' || user.registrationIncomplete || payload.deletedUserIds?.includes(id)) return deny();
  const bookings = [];
  for (const [rows,gym] of [[payload.sessions,false],[payload.openGymSessions,true]]) {
    for (const row of rows || []) {
      const registered = Array.isArray(row.registeredUsers) && row.registeredUsers.includes(id);
      if (!registered && !(Array.isArray(row.waitlistUsers) && row.waitlistUsers.includes(id))) continue;
      const time = gym ? row.timeSlot?.split('-')[0].trim() : row.time;
      if (isCancelledOccurrence(row) || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
          !/^\d{2}:\d{2}$/.test(time) || !(personalStart({date:row.date,time})>now)) continue;
      const kind = gym ? 'OPEN_GYM' : !row.isPersonalTraining ? 'GROUP' :
        row.personalBooking?.type==='DUO' ? 'DUO' : 'SOLO';
      bookings.push({date:row.date,time,kind,status:registered?'REGISTERED':'WAITLISTED'});
    }
  }
  bookings.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  return reply({readOnly:true, zone:'Asia/Jerusalem', bookings:bookings.slice(0,20),
    more:bookings.length>20, personalRemaining:count(user.personalTrainingRemaining),
    duoRemaining:count(user.duoTrainingRemaining)});
}

// One process, one allowed trainee, one outstanding consent. Restart clears it.
export function createConnectPilot(clock=Date.now) {
  let grant;
  return async function handle(request,env,getIdentity) {
    const url=new URL(request.url);
    const id=env.BALY_CONNECT_TRAINEE_ID;
    const club=env.CLUB_ID || 'baly-wellness';
    if (env.BALY_CONNECT_PILOT!=='read-once' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id || '') ||
        url.origin!==origin || url.search || request.method!=='POST' ||
        request.headers.get('content-type')!=='application/json') return deny();
    const op=url.pathname.slice('/api/connect-pilot/'.length);
    const store=env.STATE_STORE;
    if (grant && (grant.expires<=clock() || grant.id!==id || grant.club!==club)) grant=undefined;
    if (op==='read') {
      if (request.headers.has('origin') || request.headers.has('cookie') || !grant) return deny();
      const proof=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!proof || createHash('sha256').update(proof).digest('hex')!==grant.code) return deny();
      const used=grant;
      grant=undefined; // consume synchronously before the first await, even on failure
      const session=await store.getSession(used.session);
      if (session?.club_id!==club || session.user_id!==id) return deny();
      const account=await store.getAccount(club,id);
      if (account?.role!=='TRAINEE' || account.user_id!==id) return deny();
      const data=await store.getClubState(club);
      if (!data?.payload || used.expires<=clock()) return deny();
      return snapshot(data.payload,id,clock());
    }
    if (request.headers.get('origin')!==origin || !['status','approve','revoke'].includes(op)) return deny();
    const identity=await getIdentity();
    if (identity?.account.role!=='TRAINEE' || identity.account.user_id!==id ||
        identity.session.club_id!==club || identity.session.user_id!==id) return deny();
    if (op==='approve') {
      const body=await request.json();
      if (body?.confirmed!==true || body.userId!==id || typeof body.code!=='string' ||
          !/^[a-f0-9]{64}$/.test(body.code)) return deny();
      grant={id,club,code:body.code,session:identity.session.tokenHash,expires:clock()+120000};
    } else if (op==='revoke') grant=undefined;
    return reply({available:true,expires:grant?.expires || null});
  };
}
export const connectPilot=createConnectPilot();
