import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { changeCalendarBooking, preserveCalendarBookings } from '../shared/calendar-booking.js';
import { bookingRows, hasBookingEvidence, hydrateBookingLedger, protectBookingLedgerWrite, bookingHistoryFromPayload } from '../shared/booking-ledger.js';
import { hydrateFamilyTransferAudit } from '../shared/family-payer-transfer.js';

export const bookingLedgerSchema = `
  CREATE TABLE IF NOT EXISTS calendar_booking_occurrences (
    club_id text NOT NULL, kind text NOT NULL, session_id text NOT NULL, snapshot jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(club_id,kind,session_id)
  );
  CREATE TABLE IF NOT EXISTS calendar_booking_events (
    club_id text NOT NULL, event_id text NOT NULL, actor_id text NOT NULL,
    kind text NOT NULL, session_id text NOT NULL, event jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(club_id,event_id)
  );
  CREATE INDEX IF NOT EXISTS calendar_booking_events_actor_idx ON calendar_booking_events(club_id,actor_id,recorded_at DESC);
`;
const digest = value => createHash('sha256').update(value).digest('hex');
export async function readBookingRows(client, clubId) {
  return (await client.query('SELECT kind,snapshot FROM calendar_booking_occurrences WHERE club_id=$1', [clubId])).rows;
}
async function saveSnapshots(client, clubId, rows) {
  if (!rows.length) return;
  await client.query(`INSERT INTO calendar_booking_occurrences(club_id,kind,session_id,snapshot)
    SELECT $1,value->>'kind',value->'snapshot'->>'id',value->'snapshot' FROM jsonb_array_elements($2::jsonb)
    ON CONFLICT(club_id,kind,session_id) DO UPDATE SET snapshot=EXCLUDED.snapshot,updated_at=now()`, [clubId, JSON.stringify(rows)]);
}
async function appendEvents(client, clubId, events) {
  if (!events.length) return;
  await client.query(`INSERT INTO calendar_booking_events(club_id,event_id,actor_id,kind,session_id,event)
    SELECT $1,value->>'id',value->>'actorId',value->>'kind',value->>'sessionId',value
    FROM jsonb_array_elements($2::jsonb) ON CONFLICT(club_id,event_id) DO NOTHING`, [clubId, JSON.stringify(events)]);
}
function eventsForRow(kind, item, source, recordedAt) {
  const people = new Set([...(item.registeredUsers || []), ...(item.waitlistUsers || []), ...(item.bookingOperations || []).map(op => op.actorId)]);
  return [...people].flatMap(actorId => bookingHistoryFromPayload({ [kind === 'OPEN_GYM' ? 'openGymSessions' : 'sessions']: [item] }, actorId))
    .map(event => ({ ...event, id: digest(event.id), recordedAt, source: event.source === 'EXISTING_SNAPSHOT' ? event.source : source }));
}

// Called under the club row lock by EVERY full-state write, not only /api/state.
// Importing existing evidence is additive; it does not alter a registration or
// fabricate an original click time. No UPDATE/DELETE of event rows exists.
export async function protectAndJournalBookingWrite(client, clubId, previous, incoming, options = {}) {
  let rows = await readBookingRows(client, clubId);
  const known = new Set(rows.map(row => `${row.kind}:${row.snapshot.id}`));
  const baseline = bookingRows(previous).filter(row => hasBookingEvidence(row.snapshot) && !known.has(`${row.kind}:${row.snapshot.id}`));
  const recordedAt = new Date().toISOString();
  await saveSnapshots(client, clubId, baseline);
  await appendEvents(client, clubId, baseline.flatMap(row => eventsForRow(row.kind, row.snapshot, 'LEGACY_RECEIPT', recordedAt)));
  rows = [...rows, ...baseline];
  const payload = protectBookingLedgerWrite(previous, incoming, rows, options);
  if (!options.bookingMutation) payload.users = preserveCalendarBookings(previous, incoming).users;
  const oldById = new Map(rows.map(row => [`${row.kind}:${row.snapshot.id}`, row.snapshot]));
  const changed = bookingRows(payload).filter(row => hasBookingEvidence(row.snapshot) && !isDeepStrictEqual(oldById.get(`${row.kind}:${row.snapshot.id}`), JSON.parse(JSON.stringify(row.snapshot))));
  await saveSnapshots(client, clubId, changed);
  const events = changed.flatMap(row => {
    const old = oldById.get(`${row.kind}:${row.snapshot.id}`);
    const result = eventsForRow(row.kind, row.snapshot, 'SERVER_RECEIPT', recordedAt);
    if (old && !(old.excludedDates || []).includes(old.date) && row.snapshot.excludedDates?.includes(row.snapshot.date)) {
      for (const actorId of new Set([...(old.registeredUsers || []), ...(old.waitlistUsers || [])])) result.push({
        id: digest(`${row.kind}:${row.snapshot.id}:${actorId}:occurrence-cancel`), actorId, kind: row.kind, sessionId: row.snapshot.id,
        title: row.snapshot.title || 'Open Gym', date: row.snapshot.date, time: row.snapshot.timeSlot || row.snapshot.time,
        action: 'CANCEL_OCCURRENCE', status: 'CANCELLED', at: recordedAt, recordedAt, source: 'STAFF_CANCELLATION'
      });
    }
    // Personal bookings have their own receipt and debit engine; journal their
    // transitions without replacing it or inferring a card refund.
    if (options.bookingMutation && old) {
      for (const actorId of new Set([...(old.registeredUsers || []), ...(old.waitlistUsers || []), ...(row.snapshot.registeredUsers || []), ...(row.snapshot.waitlistUsers || [])])) {
        const statusOf = item => item.registeredUsers?.includes(actorId) ? 'REGISTERED' : item.waitlistUsers?.includes(actorId) ? 'WAITLISTED' : 'CANCELLED';
        const status = statusOf(row.snapshot);
        if (status === statusOf(old) || result.some(event => event.actorId === actorId && event.status === status && event.at === recordedAt)) continue;
        // Explicit arrival/legacy server actions without calendar receipts still
        // get a real action time, not an invented original registration time.
        if ((row.snapshot.bookingOperations || []).some(op => op.actorId === actorId && !(old.bookingOperations || []).some(before => before.id === op.id))) continue;
        result.push({ id: digest(`${row.kind}:${row.snapshot.id}:${actorId}:${status}:${recordedAt}`), actorId, kind: row.kind,
          sessionId: row.snapshot.id, title: row.snapshot.title || 'Open Gym', date: row.snapshot.date, time: row.snapshot.timeSlot || row.snapshot.time,
          action: options.bookingMutation.action, status, at: recordedAt, recordedAt, source: 'SERVER_ACTION' });
      }
    }
    return result;
  });
  await appendEvents(client, clubId, events);
  return payload;
}

import {lockManagerApproval} from './agent-store.js';
export async function commitCalendarBooking(pool, clubId, actorId, input, saveState, expectedRevision, remoteGrant, managerApproval) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = (await client.query('SELECT payload,revision FROM club_state WHERE club_id=$1 FOR UPDATE', [clubId])).rows[0];
    if(managerApproval&&!await lockManagerApproval(client,clubId,managerApproval)){
      await client.query('ROLLBACK');
      return {rejected:true};
    }
    if (remoteGrant) {
      const allowed = remoteGrant.durable ? await client.query(`SELECT 1 FROM baly_agent_grants g
        JOIN auth_accounts a USING(club_id,user_id)
        WHERE g.club_id=$1 AND g.user_id=$2 AND g.grant_id=$3 AND g.access_digest=$4
          AND g.access_until>clock_timestamp() AND g.expires>clock_timestamp() AND a.role='TRAINEE'
          FOR SHARE OF g,a`,[clubId,actorId,remoteGrant.durable.grant_id,remoteGrant.durable.access_digest])
        : remoteGrant.selfSession ? await client.query(`SELECT 1 FROM auth_sessions s
        JOIN auth_accounts a USING(club_id,user_id)
        WHERE s.club_id=$1 AND s.user_id=$2 AND s.token_hash=$3 AND s.expires_at>clock_timestamp()
          AND a.role='TRAINEE' FOR SHARE OF s`,[clubId,actorId,remoteGrant.selfSession])
        : await client.query(`SELECT 1 FROM remote_agent_access
        WHERE club_id=$1 AND trainee=$2 AND agent=$3 AND link=$4 AND booking FOR SHARE`,
        [clubId,actorId,remoteGrant.agent,remoteGrant.link]);
      if (!allowed.rowCount || !remoteGrant.live()) {
        await client.query('ROLLBACK');
        return {rejected:true};
      }
    }
    if (!current) throw new Error('נתוני המועדון אינם זמינים.');
    if (expectedRevision!==undefined && Number(current.revision)!==Number(expectedRevision)) {
      await client.query('ROLLBACK');
      return {rejected:true};
    }
    const transfers = await client.query('SELECT record FROM family_payer_transfer_audit WHERE club_id=$1 ORDER BY approved_at,transfer_id', [clubId]);
    const before = hydrateBookingLedger(hydrateFamilyTransferAudit(current.payload, transfers.rows.map(row => row.record)), await readBookingRows(client, clubId));
    let changed;
    try { changed = changeCalendarBooking(before, actorId, input); }
    catch (error) {
      // Denied attempts are evidence too. No roster/debit changes are committed.
      if (/^[\w-]{8,100}$/.test(input?.operationId || '') && typeof input.sessionId === 'string' && input.sessionId.length <= 200) {
        const item = (input.kind === 'OPEN_GYM' ? before.openGymSessions : before.sessions)?.find(s => s.id === input.sessionId);
        await appendEvents(client, clubId, [{ id: digest(`${actorId}:${input.kind}:${input.sessionId}:${input.operationId}:REJECTED`),
          actorId, requestId: input.operationId, kind: input.kind === 'OPEN_GYM' ? 'OPEN_GYM' : 'SESSION', sessionId: input.sessionId,
          title: item?.title || (input.kind === 'OPEN_GYM' ? 'Open Gym' : 'אימון'), date: item?.date || input.date,
          time: item?.timeSlot || item?.time, action: ['BOOK','CANCEL'].includes(input.action) ? input.action : 'INVALID', status: 'REJECTED', reason: error.message,
          at: new Date().toISOString(), source: 'SERVER_REJECTION' }]);
      }
      await client.query('COMMIT');
      return { rejected: true, message: error.message, state: { payload: before, revision: Number(current.revision) } };
    }
    if (changed.payload === before) { await client.query('COMMIT'); return { receipt: changed.receipt, state: { payload: before, revision: Number(current.revision) } }; }
    const mutation = { actorId, action: input.action, targets: [{ kind: input.kind, id: input.sessionId }] };
    const payload = await protectAndJournalBookingWrite(client, clubId, before, changed.payload, { bookingMutation: mutation });
    const revision = Number(current.revision) + 1;
    await saveState(client, clubId, payload, revision, before);
    await client.query('COMMIT');
    return { receipt: changed.receipt, state: { payload, revision }, previous: before };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
