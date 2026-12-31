import pg from 'pg';
import {changedAccountUsers,persistAccountIdentity} from './account-identity-sync.js';
import {accountLoginContacts} from './calendar-viewer.js';
import {agentSchema,agentStore,lockManagerApproval} from './agent-store.js';
import {createPostgresPoolLifecycle} from './postgres-pool-lifecycle.js';
import { deleteClubUser, removeDeletedUserData } from '../shared/user-deletion.js';
import { validateUsernameChange } from '../shared/username-change.js';
import { persistFamilyPayerTransfer } from './family-payer-transfer.js';
import { hydrateFamilyTransferAudit, preserveTransferredFamilyHeads } from '../shared/family-payer-transfer.js';
import { bookingLedgerSchema, commitCalendarBooking, protectAndJournalBookingWrite } from './calendar-booking-store.js';
import { hydrateBookingLedger } from '../shared/booking-ledger.js';

const { Pool } = pg;

const disabledSslModes = new Set(['0', 'disable', 'false', 'no']);
const enabledSslModes = new Set(['1', 'require', 'true', 'yes']);
const localDatabaseHosts = new Set(['127.0.0.1', '::1', 'localhost', 'postgres']);

export const resolveDatabaseSsl = (databaseUrl, configuredMode) => {
  const mode = configuredMode?.trim().toLowerCase();
  if (disabledSslModes.has(mode)) return false;
  if (enabledSslModes.has(mode)) return { rejectUnauthorized: false };
  if (mode) throw new Error('DATABASE_SSL must be true/require or false/disable.');

  const hostname = new URL(databaseUrl).hostname.toLowerCase();
  return localDatabaseHosts.has(hostname) ? false : { rejectUnauthorized: false };
};

// Keep the login index and canonical profile together; never touch passwords,
// sessions, payment records, or the provider's already-issued documents.
export async function persistTraineeUsername(pool, clubId, userId, value) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT payload FROM club_state WHERE club_id=$1 FOR UPDATE', [clubId]);
    const payload = current.rows[0]?.payload;
    const username = validateUsernameChange(payload?.users || [], userId, value);
    const conflict = await client.query(`SELECT user_id FROM auth_accounts WHERE club_id=$1 AND user_id<>$2
      AND (username_normalized=$3 OR email_normalized=$3 OR phone_normalized=$3)`, [clubId, userId, username.toLowerCase()]);
    if (conflict.rowCount) throw new Error('שם המשתמש שייך לפרטי הכניסה של משתמש אחר.');
    const account = await client.query(`UPDATE auth_accounts SET username_normalized=$3,
      profile=jsonb_set(COALESCE(profile,'{}'::jsonb),'{username}',to_jsonb($4::text)),updated_at=now()
      WHERE club_id=$1 AND user_id=$2 RETURNING user_id`, [clubId, userId, username.toLowerCase(), username]);
    if (!account.rowCount) throw new Error('חשבון הכניסה של המתאמן לא נמצא.');
    const updated = { ...payload, users: payload.users.map(user => user.id === userId ? { ...user, username } : user) };
    await client.query('UPDATE club_state SET payload=$2,revision=revision+1,updated_at=now() WHERE club_id=$1', [clubId, updated]);
    await client.query('COMMIT');
    return { username };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export const createDatabaseStore = async (databaseUrl, databaseSsl) => {
  if (!databaseUrl) return null;
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    ssl: resolveDatabaseSsl(databaseUrl, databaseSsl),
  });
  const lifecycle=createPostgresPoolLifecycle(pool);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS remote_agent_access (
      club_id text NOT NULL, trainee text NOT NULL,
      agent text NOT NULL CHECK(agent IN ('claude','dot')),
      link uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), changed_by text NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(club_id,trainee,agent)
    );
    ALTER TABLE remote_agent_access ADD COLUMN IF NOT EXISTS booking boolean NOT NULL DEFAULT false;
    CREATE TABLE IF NOT EXISTS connect_access (
      club_id text PRIMARY KEY,
      generation text NOT NULL,
      trainee text,
      revision integer NOT NULL,
      changed_by text NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE connect_access ADD COLUMN IF NOT EXISTS booking_revision integer;
    CREATE TABLE IF NOT EXISTS club_state (
      club_id text PRIMARY KEY,
      payload jsonb NOT NULL,
      revision bigint NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS club_state_access (
      club_id text PRIMARY KEY,
      revision bigint NOT NULL,
      members jsonb NOT NULL
    );
    CREATE TABLE IF NOT EXISTS family_payer_transfer_audit (
      club_id text NOT NULL,
      transfer_id text NOT NULL,
      record jsonb NOT NULL,
      approved_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id,transfer_id)
    );
    CREATE TABLE IF NOT EXISTS family_credit_claims (
      club_id text NOT NULL,
      source_payment_id text NOT NULL,
      claim_id text NOT NULL,
      fingerprint text NOT NULL,
      checkout jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id, source_payment_id)
    );
    CREATE TABLE IF NOT EXISTS club_state_backups (
      id bigserial PRIMARY KEY,
      club_id text NOT NULL,
      payload jsonb NOT NULL,
      revision bigint NOT NULL,
      reason text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE family_credit_claims ADD COLUMN IF NOT EXISTS recovery_stage text;
    CREATE TABLE IF NOT EXISTS family_credit_recovery_audit (
      id bigserial PRIMARY KEY,
      club_id text NOT NULL,
      source_payment_id text NOT NULL,
      claim_id text NOT NULL,
      manager_id text NOT NULL,
      reason text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS live_display (
      club_id text PRIMARY KEY,
      program jsonb,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS live_display_commands (
      program_id text PRIMARY KEY,
      command jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS live_display_status (
      program_id text PRIMARY KEY,
      status jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS auth_accounts (
      club_id text NOT NULL,
      user_id text NOT NULL,
      username_normalized text NOT NULL,
      email_normalized text,
      phone_normalized text,
      password_hash text NOT NULL,
      role text NOT NULL,
      profile jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id, user_id),
      UNIQUE (club_id, username_normalized)
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash text PRIMARY KEY,
      club_id text NOT NULL,
      user_id text NOT NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions (expires_at);
    CREATE TABLE IF NOT EXISTS sms_otp_challenges (
      id text PRIMARY KEY,
      club_id text NOT NULL,
      phone_normalized text NOT NULL,
      purpose text NOT NULL,
      code_hash text NOT NULL,
      expires_at timestamptz NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 5,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS sms_otp_lookup_idx ON sms_otp_challenges (club_id, phone_normalized, purpose, created_at DESC);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      club_id text NOT NULL,
      user_id text NOT NULL,
      endpoint text NOT NULL,
      p256dh text NOT NULL,
      auth text NOT NULL,
      user_agent text,
      failure_count integer NOT NULL DEFAULT 0,
      last_success_at timestamptz,
      last_failure_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id, user_id, endpoint)
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (club_id, user_id);
    CREATE TABLE IF NOT EXISTS push_deliveries (
      club_id text NOT NULL,
      delivery_key text NOT NULL,
      delivered_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id, delivery_key)
    );
    CREATE INDEX IF NOT EXISTS push_deliveries_time_idx ON push_deliveries (delivered_at);
    CREATE TABLE IF NOT EXISTS landing_media (
      club_id text NOT NULL,
      slot text NOT NULL CHECK (slot IN ('hero', 'coaching')),
      mime_type text NOT NULL,
      body bytea NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (club_id, slot)
    );
    ALTER TABLE landing_media ADD COLUMN IF NOT EXISTS framing jsonb;
    DO $media$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='landing_media'::regclass AND conname='landing_media_slot_check') THEN
        ALTER TABLE landing_media DROP CONSTRAINT landing_media_slot_check,
          ADD CONSTRAINT landing_media_device_slot_check CHECK (slot IN ('hero','coaching','heroMobile','coachingMobile'));
      END IF;
    END $media$;
    CREATE TABLE IF NOT EXISTS family_split_checkouts (
      club_id text NOT NULL, payer_id text NOT NULL, revision bigint NOT NULL DEFAULT 1,
      payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (club_id,payer_id)
    );
    CREATE TABLE IF NOT EXISTS recurring_checkout_continuations (
      club_id text NOT NULL, order_id text NOT NULL, user_id text NOT NULL,
      encrypted_checkout text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (club_id,order_id)
    );
    ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS profile jsonb;
    ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0;
    ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_success_at timestamptz;
    ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_failure_at timestamptz;
    ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_error text;
  `);
  await pool.query(bookingLedgerSchema);
  await pool.query(agentSchema);
  const writeBookingState = async (client, clubId, payload, revision, previous) => {
    await client.query('UPDATE club_state SET payload=$2,revision=$3,updated_at=now() WHERE club_id=$1', [clubId, payload, revision]);
    const members = (payload.users || []).map(user => ({ id: user.id, registrationIncomplete: user.registrationIncomplete ?? null }));
    await client.query(`INSERT INTO club_state_access(club_id,revision,members) VALUES($1,$2,$3)
      ON CONFLICT(club_id) DO UPDATE SET revision=EXCLUDED.revision,members=EXCLUDED.members`, [clubId, revision, JSON.stringify(members)]);
    for (const user of changedAccountUsers(previous.users, payload.users)) await persistAccountIdentity(client, clubId, user);
  };
  return {
    supportsAtomicAccountIdentitySync: true,
    poolStats: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
    agents:agentStore(pool),
    staffGrants:Object.fromEntries(['MANAGER','COACH','CALENDAR_VIEWER'].map(role=>[role,agentStore(pool,role)])),
    async changeRemoteBooking(clubId, actorId, input, expectedRevision, grant) {
      if (!grant?.link || !grant.agent || !grant.live()) return {rejected:true};
      return commitCalendarBooking(pool, clubId, actorId, input, writeBookingState, expectedRevision, grant);
    },
    async changeCalendarBooking(clubId, actorId, input, expectedRevision, managerApproval) {
      return commitCalendarBooking(pool, clubId, actorId, input, writeBookingState, expectedRevision, undefined, managerApproval);
    },
    async getCalendarSnapshot(clubId, sinceRevision) {
      const result = await pool.query(`SELECT state.revision,
        CASE WHEN state.revision=$2 THEN NULL ELSE jsonb_build_object('sessions',state.payload->'sessions','openGymSessions',state.payload->'openGymSessions',
          'deletedUserIds',state.payload->'deletedUserIds','users',(SELECT jsonb_agg(jsonb_build_object('id',u->>'id','name',u->>'name','role',u->>'role'))
            FROM jsonb_array_elements(state.payload->'users') u)) END AS payload,
        CASE WHEN state.revision=$2 THEN NULL ELSE (SELECT jsonb_agg(jsonb_build_object('kind',kind,'snapshot',snapshot)) FROM calendar_booking_occurrences WHERE club_id=$1) END AS booking_rows
        FROM club_state state WHERE state.club_id=$1`, [clubId, /^\d+$/.test(String(sinceRevision)) ? Number(sinceRevision) : null]);
      const state = result.rows[0];
      return state ? { revision: Number(state.revision), ...(state.payload ? { payload: hydrateBookingLedger(state.payload, state.booking_rows || []) } : { unchanged: true }) } : null;
    },
    async getBookingHistory(clubId, actorId, { date, beforeAt, beforeId, limit = 100 } = {}) {
      const result = await pool.query(`SELECT event_id,recorded_at,event,
        to_char(recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM calendar_booking_events
        WHERE club_id=$1 AND actor_id=$2 AND ($3::text IS NULL OR event->>'date'=$3)
          AND ($4::timestamptz IS NULL OR (recorded_at,event_id)<($4::timestamptz,$5::text))
        ORDER BY recorded_at DESC,event_id DESC LIMIT $6`, [clubId, actorId, date || null, beforeAt || null, beforeId || null, limit + 1]);
      const rows = result.rows.slice(0, limit), last = rows.at(-1);
      const archived = await pool.query('SELECT kind,session_id FROM calendar_booking_occurrences WHERE club_id=$1', [clubId]);
      return { events: rows.map(row => ({ ...row.event, recordedAt: row.recorded_at.toISOString() })),
        archived: archived.rows.map(row => `${row.kind}:${row.session_id}`),
        next: result.rows.length > limit && last ? { at: last.cursor_at, id: last.event_id } : null };
    },
    async getRecurringContinuation(clubId, orderId) {
      const result = await pool.query('SELECT user_id,encrypted_checkout FROM recurring_checkout_continuations WHERE club_id=$1 AND order_id=$2', [clubId, orderId]);
      return result.rows[0] || null;
    },
    async saveRecurringContinuation(clubId, orderId, userId, encrypted) {
      const result = await pool.query(`INSERT INTO recurring_checkout_continuations (club_id,order_id,user_id,encrypted_checkout) VALUES ($1,$2,$3,$4)
        ON CONFLICT (club_id,order_id) DO UPDATE SET encrypted_checkout=EXCLUDED.encrypted_checkout,updated_at=now()
        WHERE recurring_checkout_continuations.user_id=EXCLUDED.user_id`, [clubId, orderId, userId, encrypted]);
      if (result.rowCount !== 1) throw new Error('RECURRING_CONTINUATION_OWNER_MISMATCH');
    },
    async getFamilySplitCheckout(clubId, payerId) {
      const result = await pool.query('SELECT payload,revision FROM family_split_checkouts WHERE club_id=$1 AND payer_id=$2', [clubId, payerId]);
      return result.rows[0] || { payload: null, revision: 0 };
    },
    async putFamilySplitCheckout(clubId, payerId, payload, revision) {
      const result = Number(revision) === 0
        ? await pool.query('INSERT INTO family_split_checkouts (club_id,payer_id,payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING revision', [clubId, payerId, payload])
        : await pool.query('UPDATE family_split_checkouts SET payload=$3,revision=revision+1,updated_at=now() WHERE club_id=$1 AND payer_id=$2 AND revision=$4 RETURNING revision', [clubId, payerId, payload, revision]);
      return result.rowCount === 1;
    },
    async reserveFamilyCredit(clubId, sourcePaymentId, claimId, fingerprint) {
      const inserted = await pool.query("INSERT INTO family_credit_claims (club_id,source_payment_id,claim_id,fingerprint,recovery_stage) VALUES ($1,$2,$3,$4,'RESERVED') ON CONFLICT DO NOTHING RETURNING *", [clubId, sourcePaymentId, claimId, fingerprint]);
      if (inserted.rows[0]) return { ...inserted.rows[0], created: true };
      const existing = await pool.query('SELECT * FROM family_credit_claims WHERE club_id=$1 AND source_payment_id=$2', [clubId, sourcePaymentId]);
      return { ...existing.rows[0], created: false };
    },
    async getFamilyCreditClaim(clubId, sourcePaymentId) {
      const result = await pool.query('SELECT * FROM family_credit_claims WHERE club_id=$1 AND source_payment_id=$2', [clubId, sourcePaymentId]);
      return result.rows[0] || null;
    },
    async saveFamilyCreditCheckout(clubId, sourcePaymentId, claimId, checkout) {
      await pool.query('UPDATE family_credit_claims SET checkout=$4 WHERE club_id=$1 AND source_payment_id=$2 AND claim_id=$3', [clubId, sourcePaymentId, claimId, checkout]);
    },
    async markFamilyCreditDispatched(clubId, sourcePaymentId, claimId) {
      const result = await pool.query("UPDATE family_credit_claims SET recovery_stage='DISPATCHED' WHERE club_id=$1 AND source_payment_id=$2 AND claim_id=$3 AND recovery_stage='RESERVED' RETURNING claim_id", [clubId, sourcePaymentId, claimId]);
      return result.rowCount === 1;
    },
    async releaseUndispatchedFamilyCredit(clubId, sourcePaymentId, claimId, managerId, reason) {
      // Compare-and-delete and audit are one SQL statement. A concurrent dispatch
      // wins or loses the same row lock; it cannot proceed after a release.
      const result = await pool.query(`WITH released AS (
        DELETE FROM family_credit_claims WHERE club_id=$1 AND source_payment_id=$2 AND claim_id=$3
          AND recovery_stage='RESERVED' AND checkout IS NULL AND created_at < now() - interval '5 minutes'
        RETURNING club_id, source_payment_id, claim_id
      ) INSERT INTO family_credit_recovery_audit (club_id,source_payment_id,claim_id,manager_id,reason)
        SELECT club_id,source_payment_id,claim_id,$4,$5 FROM released RETURNING id`, [clubId, sourcePaymentId, claimId, managerId, reason]);
      return result.rowCount === 1;
    },
    // Read paths must not transfer/parse the entire club (including attachments)
    // merely to check a revision or registration access. No shared snapshot cache:
    // every check still sees a committed database revision.
    async getClubStateAccess(clubId, userId) {
      const result = await pool.query(`SELECT state.revision,
        member.value IS NOT NULL AS user_exists,
        member.value->'registrationIncomplete' AS registration_incomplete
        FROM club_state state LEFT JOIN club_state_access access ON access.club_id=state.club_id
        LEFT JOIN LATERAL (
          SELECT value FROM jsonb_array_elements(CASE WHEN access.revision=state.revision
            THEN access.members ELSE state.payload->'users' END) WHERE value->>'id'=$2 LIMIT 1
        ) member ON true WHERE state.club_id=$1`, [clubId, userId]);
      return result.rows[0] || null;
    },
    async getClubSettings(clubId) {
      const result = await pool.query("SELECT payload->'settings' AS settings FROM club_state WHERE club_id=$1", [clubId]);
      return result.rows[0]?.settings || null;
    },
    async revisionMatches(clubId, revision) {
      return (await pool.query('SELECT 1 FROM club_state WHERE club_id=$1 AND revision=$2', [clubId, revision])).rowCount === 1;
    },
    async getClubState(clubId) {
      const result = await pool.query(`SELECT payload,revision,updated_at,
        (SELECT jsonb_agg(jsonb_build_object('kind',kind,'snapshot',snapshot)) FROM calendar_booking_occurrences WHERE club_id=$1) AS booking_rows
        FROM club_state WHERE club_id=$1`, [clubId]);
      const state = result.rows[0];
      if (!state) return null;
      const audit = await pool.query('SELECT record FROM family_payer_transfer_audit WHERE club_id=$1 ORDER BY approved_at,transfer_id', [clubId]);
      const { booking_rows, ...envelope } = state;
      return { ...envelope, payload: hydrateBookingLedger(hydrateFamilyTransferAudit(state.payload, audit.rows.map(row => row.record)), booking_rows || []) };
    },
    async putClubState(clubId, payload, expectedRevision, {syncAccountIdentities=false, managerApproval, ...bookingOptions}={}) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const current = await client.query('SELECT revision, payload FROM club_state WHERE club_id=$1 FOR UPDATE', [clubId]);
        if(managerApproval&&!await lockManagerApproval(client,clubId,managerApproval)){
          await client.query('ROLLBACK');
          return {conflict:true};
        }
        const revision = Number(current.rows[0]?.revision || 0);
        if (expectedRevision !== undefined && revision !== Number(expectedRevision)) {
          await client.query('ROLLBACK');
          return { conflict: true, revision };
        }
        const nextRevision = revision + 1;
        if (current.rows[0]?.payload?.deletedUserIds?.length) payload = removeDeletedUserData(payload, current.rows[0].payload.deletedUserIds);
        if (current.rows[0]?.payload) {
          const audit = await client.query('SELECT record FROM family_payer_transfer_audit WHERE club_id=$1 ORDER BY approved_at,transfer_id', [clubId]);
          const authoritative = hydrateFamilyTransferAudit(current.rows[0].payload, audit.rows.map(row => row.record));
          if (authoritative.familyPayerTransfers?.length) payload = preserveTransferredFamilyHeads(authoritative, { ...payload,
            familyPayerTransfers: authoritative.familyPayerTransfers, recurringInvoicePayers: authoritative.recurringInvoicePayers });
        }
        payload = await protectAndJournalBookingWrite(client, clubId, current.rows[0]?.payload || {}, payload, bookingOptions);
        await client.query(`INSERT INTO club_state (club_id,payload,revision) VALUES ($1,$2,$3)
          ON CONFLICT (club_id) DO UPDATE SET payload=EXCLUDED.payload,revision=EXCLUDED.revision,updated_at=now()`, [clubId, payload, nextRevision]);
        // Revision and access projection are committed together. Old images and
        // direct legacy writes remain safe: a mismatched revision falls back.
        const members=(payload.users || []).map(user=>({id:user.id,registrationIncomplete:user.registrationIncomplete ?? null}));
        await client.query(`INSERT INTO club_state_access(club_id,revision,members) VALUES($1,$2,$3)
          ON CONFLICT(club_id) DO UPDATE SET revision=EXCLUDED.revision,members=EXCLUDED.members`,[clubId,nextRevision,JSON.stringify(members)]);
        if(syncAccountIdentities)for(const user of changedAccountUsers(current.rows[0]?.payload?.users,payload.users)){
          await persistAccountIdentity(client,clubId,user);
        }
        await client.query('COMMIT');
        return { conflict: false, revision: nextRevision };
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    },
    async getLandingMedia(clubId, slot) {
      const result = await pool.query(
        'SELECT mime_type, body, updated_at FROM landing_media WHERE club_id=$1 AND slot=$2',
        [clubId, slot]
      );
      return result.rows[0] || null;
    },
    async deleteClubUser(clubId, targetId, managerId, successorId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const current = await client.query('SELECT payload FROM club_state WHERE club_id=$1 FOR UPDATE', [clubId]);
        if (!current.rows[0]) throw new Error('המועדון לא נמצא.');
        const payload = deleteClubUser(current.rows[0].payload, targetId, managerId, successorId);
        const account = await client.query('SELECT phone_normalized FROM auth_accounts WHERE club_id=$1 AND user_id=$2', [clubId, targetId]);
        await client.query('UPDATE club_state SET payload=$2, revision=revision+1, updated_at=now() WHERE club_id=$1', [clubId, payload]);
        await client.query('DELETE FROM auth_sessions WHERE club_id=$1 AND user_id=$2', [clubId, targetId]);
        await client.query('DELETE FROM recurring_checkout_continuations WHERE club_id=$1 AND user_id=$2', [clubId, targetId]);
        await client.query('DELETE FROM push_subscriptions WHERE club_id=$1 AND user_id=$2', [clubId, targetId]);
        await client.query('DELETE FROM sms_otp_challenges WHERE club_id=$1 AND phone_normalized=$2', [clubId, account.rows[0]?.phone_normalized || '']);
        await client.query('DELETE FROM auth_accounts WHERE club_id=$1 AND user_id=$2', [clubId, targetId]);
        for (const user of payload.users) {
          await client.query('UPDATE auth_accounts SET profile=$3, updated_at=now() WHERE club_id=$1 AND user_id=$2', [clubId, user.id, user]);
        }
        const display = await client.query('SELECT program FROM live_display WHERE club_id=$1 FOR UPDATE', [clubId]);
        if (display.rows[0]?.program) {
          const program = display.rows[0].program;
          const deletedPlans = (current.rows[0].payload.workoutPlans || []).filter(plan => plan.traineeId === targetId);
          const privateDisplay = deletedPlans.some(plan => program.id === plan.id || program.id === `personal-display-${plan.id}`);
          const cleaned = privateDisplay ? null : removeDeletedUserData({ groupWorkoutPrograms: [program] }, [targetId]).groupWorkoutPrograms[0] || null;
          await client.query('UPDATE live_display SET program=$2, updated_at=now() WHERE club_id=$1', [clubId, cleaned]);
          if (privateDisplay) {
            await client.query('DELETE FROM live_display_commands WHERE program_id=$1', [program.id]);
            await client.query('DELETE FROM live_display_status WHERE program_id=$1', [program.id]);
          }
        }
        await client.query('COMMIT');
        return { ok: true };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    },
    async listLandingMedia(clubId) {
      const result = await pool.query(
        'SELECT slot, framing, mime_type, octet_length(body) AS size, updated_at FROM landing_media WHERE club_id=$1',
        [clubId]
      );
      return result.rows;
    },
    async putLandingMedia(clubId, slot, mimeType, body, framing = null) {
      const result = await pool.query(`INSERT INTO landing_media (club_id,slot,mime_type,body,framing)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (club_id,slot) DO UPDATE SET mime_type=EXCLUDED.mime_type,body=EXCLUDED.body,framing=EXCLUDED.framing,updated_at=now()
        RETURNING mime_type,octet_length(body) AS size,updated_at`, [clubId, slot, mimeType, body, framing]);
      return result.rows[0];
    },
    async deleteLandingMedia(clubId, slot) {
      await pool.query('DELETE FROM landing_media WHERE club_id=$1 AND slot=$2', [clubId, slot]);
    },
    async getDisplaySchedule(clubId, revision) {
      const {rows:[row]} = await pool.query(`SELECT revision,
        CASE WHEN revision=$2 THEN NULL ELSE jsonb_build_object(
          'sessions', payload->'sessions',
          'groupWorkoutPrograms', (SELECT jsonb_agg(g) FROM jsonb_array_elements(NULLIF(payload->'groupWorkoutPrograms','null')) g WHERE g->>'status'='PUBLISHED'),
          'workoutPlans', (SELECT jsonb_agg(p) FROM jsonb_array_elements(NULLIF(payload->'workoutPlans','null')) p WHERE p->>'sessionId' IS NOT NULL)
        ) END AS schedule,
        CASE WHEN revision=$2 THEN NULL ELSE (SELECT jsonb_agg(jsonb_build_object('kind',kind,'snapshot',snapshot))
          FROM calendar_booking_occurrences WHERE club_id=$1 AND kind='SESSION') END AS ledger
        FROM club_state WHERE club_id=$1`, [clubId, revision ?? null]);
      if (!row) return {payload:{}};
      if (!row.schedule) return {revision:row.revision, unchanged:true};
      const {sessions,groupWorkoutPrograms,workoutPlans} = hydrateBookingLedger(row.schedule,row.ledger || []);
      return {revision:row.revision,payload:{groupWorkoutPrograms,workoutPlans,
        sessions:sessions.map(({id,date,time,durationMinutes,isPersonalTraining,demoTraineeName,title,coachId,coachName}) =>
          ({id,date,time,durationMinutes,isPersonalTraining,demoTraineeName,title,coachId,coachName}))}};
    },
    async getActiveProgram(clubId) {
      const result = await pool.query('SELECT program FROM live_display WHERE club_id=$1', [clubId]);
      return result.rows[0]?.program || null;
    },
    async setActiveProgram(clubId, program) {
      await pool.query(`INSERT INTO live_display (club_id,program) VALUES ($1,$2)
        ON CONFLICT (club_id) DO UPDATE SET program=EXCLUDED.program,updated_at=now()`, [clubId, program]);
    },
    async getCommand(programId) {
      const result = await pool.query('SELECT command FROM live_display_commands WHERE program_id=$1', [programId]);
      return result.rows[0]?.command || null;
    },
    async setCommand(programId, command) {
      await pool.query(`INSERT INTO live_display_commands (program_id,command) VALUES ($1,$2)
        ON CONFLICT (program_id) DO UPDATE SET command=EXCLUDED.command,updated_at=now()`, [programId, command]);
    },
    async getStatus(programId) {
      const result = await pool.query('SELECT status FROM live_display_status WHERE program_id=$1', [programId]);
      return result.rows[0]?.status || null;
    },
    async setStatus(programId, status) {
      await pool.query(`INSERT INTO live_display_status (program_id,status) VALUES ($1,$2)
        ON CONFLICT (program_id) DO UPDATE SET status=EXCLUDED.status,updated_at=now()`, [programId, status]);
    },
    async getAccountByLogin(clubId, login) {
      const normalized = String(login || '').trim().toLowerCase();
      const phone = normalized.replace(/\D/g, '');
      const result = await pool.query(`SELECT * FROM auth_accounts
        WHERE club_id=$1 AND (username_normalized=$2 OR email_normalized=$2 OR ($3 <> '' AND phone_normalized=$3))
        LIMIT 1`, [clubId, normalized, phone]);
      return result.rows[0] || null;
    },
    async getAccountsByLogin(clubId, login) {
      const normalized = String(login || '').trim().toLowerCase();
      const phone = normalized.replace(/\D/g, '');
      const result = await pool.query(`SELECT * FROM auth_accounts
        WHERE club_id=$1 AND (username_normalized=$2 OR email_normalized=$2 OR ($3 <> '' AND phone_normalized=$3))
        ORDER BY updated_at DESC`, [clubId, normalized, phone]);
      return result.rows;
    },
    async remoteLink(club,link){
      const {rows}=await pool.query(`SELECT r.trainee,r.agent FROM remote_agent_access r
        JOIN auth_accounts a ON a.club_id=r.club_id AND a.user_id=r.trainee
        WHERE r.club_id=$1 AND r.link=$2 AND a.role='TRAINEE'`,[club,link]);
      return rows[0];
    },
    async remotePermissions(club,trainee){
      const {rows}=await pool.query('SELECT agent,link,booking FROM remote_agent_access WHERE club_id=$1 AND trainee=$2',[club,trainee]);
      return rows;
    },
    async updateRemotePermission(club,trainee,agent,manager,remove,booking=false){
      const {rows}=await pool.query(remove
        ? `DELETE FROM remote_agent_access WHERE club_id=$1 AND trainee=$2 AND agent=$3
          AND EXISTS(SELECT 1 FROM auth_accounts WHERE club_id=$1 AND user_id=$4 AND role='MANAGER') RETURNING link`
        : `INSERT INTO remote_agent_access(club_id,trainee,agent,changed_by,booking)
          SELECT $1,$2,$3,$4,$5
          WHERE EXISTS(SELECT 1 FROM auth_accounts WHERE club_id=$1 AND user_id=$4 AND role='MANAGER')
          AND EXISTS(SELECT 1 FROM auth_accounts WHERE club_id=$1 AND user_id=$2 AND role='TRAINEE')
          ON CONFLICT DO NOTHING RETURNING link`,[club,trainee,agent,manager,...(remove?[]:[booking])]);
      return rows[0];
    },
    async getConnectAccess(club) {
      const {rows} = await pool.query(`SELECT c.generation,c.revision,a.user_id AS trainee,
        c.booking_revision=c.revision AS booking
        FROM connect_access c LEFT JOIN auth_accounts a ON a.club_id=c.club_id
        AND a.user_id=c.trainee AND a.role='TRAINEE' WHERE c.club_id=$1`, [club]);
      return rows[0] || {revision:0,trainee:null};
    },
    async setConnectAccess(club,generation,revision,trainee,manager,booking=false) {
      const {rows} = await pool.query(`INSERT INTO connect_access
        (club_id,generation,revision,trainee,changed_by)
        SELECT $1,$2,1,$4,$5 WHERE
          EXISTS (SELECT 1 FROM auth_accounts WHERE club_id=$1 AND user_id=$5 AND role='MANAGER')
          AND ($4::text IS NULL OR EXISTS (
            SELECT 1 FROM auth_accounts a JOIN club_state s USING(club_id),
              jsonb_array_elements(s.payload->'users') u
            WHERE a.club_id=$1 AND a.user_id=$4 AND a.role='TRAINEE'
              AND u->>'id'=$4 AND u->>'role'='TRAINEE'
              AND COALESCE(u->>'registrationIncomplete','false')='false'))
          AND ($3::integer=0 OR EXISTS (SELECT 1 FROM connect_access WHERE club_id=$1 AND revision=$3))
        ON CONFLICT (club_id) DO UPDATE SET generation=$2,revision=connect_access.revision+1,
          trainee=$4,changed_by=$5,changed_at=now(),
          booking_revision=CASE WHEN $6 THEN connect_access.revision+1 END
        WHERE connect_access.revision=$3 AND (NOT $6 OR connect_access.trainee=$4 AND connect_access.generation=$2)
        RETURNING revision,trainee,generation,booking_revision=revision AS booking`,
        [club,generation,revision,trainee,manager,booking]);
      return rows[0];
    },
    async getAccount(clubId, userId) {
      const result = await pool.query('SELECT * FROM auth_accounts WHERE club_id=$1 AND user_id=$2', [clubId, userId]);
      return result.rows[0] || null;
    },
    async getRequestAccount(clubId,userId,includePasswordHash=false){
      const result=await pool.query(`SELECT user_id,role,
        jsonb_build_object('registrationIncomplete',profile->'registrationIncomplete') AS profile
        ${includePasswordHash ? ',password_hash':''} FROM auth_accounts WHERE club_id=$1 AND user_id=$2`,[clubId,userId]);
      return result.rows[0] || null;
    },
    async listAccounts(clubId) {
      const result = await pool.query(`SELECT club_id,user_id,username_normalized,email_normalized,
        phone_normalized,role,profile,updated_at FROM auth_accounts WHERE club_id=$1 ORDER BY updated_at ASC`, [clubId]);
      return result.rows;
    },
    async upsertAccount(account) {
      const client = await pool.connect();
      try {
      await client.query('BEGIN');
      const state = await client.query('SELECT payload FROM club_state WHERE club_id=$1 FOR UPDATE', [account.clubId]);
      if (state.rows[0]?.payload?.deletedUserIds?.includes(account.userId)) throw new Error('Account was deleted; register again.');
      await client.query(`INSERT INTO auth_accounts
        (club_id,user_id,username_normalized,email_normalized,phone_normalized,password_hash,role,profile)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (club_id,user_id) DO UPDATE SET
          username_normalized=EXCLUDED.username_normalized,
          email_normalized=EXCLUDED.email_normalized,
          phone_normalized=EXCLUDED.phone_normalized,
          password_hash=EXCLUDED.password_hash,
          role=EXCLUDED.role,
          profile=EXCLUDED.profile,
          updated_at=now()`, [account.clubId, account.userId, account.username, account.email || null, account.phone || null, account.passwordHash, account.role, account.profile || null]);
      await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    },
    async transferFamilyPayer(clubId, command) {
      return persistFamilyPayerTransfer(pool, clubId, command);
    },
    async withRecurringSeriesLocks(clubId, seriesIds, operation) {
      const client = await pool.connect();
      const locked = []; let discard = false;
      try {
        for (const id of [...new Set(seriesIds)].sort()) {
          const result = await client.query('SELECT pg_try_advisory_lock(hashtext($1),hashtext($2)) AS locked', [`recurring-customer:${clubId}`, id]);
          if (result.rows[0]?.locked !== true) return { locked: false };
          locked.push(id);
        }
        return { locked: true, result: await operation() };
      } finally {
        for (const id of locked.reverse()) {
          try { await client.query('SELECT pg_advisory_unlock(hashtext($1),hashtext($2))', [`recurring-customer:${clubId}`, id]); }
          catch { discard = true; }
        }
        client.release(discard);
      }
    },
    async withRecurringSeriesLock(clubId, seriesId, operation) {
      const client = await pool.connect();
      let locked = false, discard = false;
      try {
        const result = await client.query('SELECT pg_try_advisory_lock(hashtext($1),hashtext($2)) AS locked', [`recurring-customer:${clubId}`, seriesId]);
        locked = result.rows[0]?.locked === true;
        if (!locked) return false;
        await operation();
        return true;
      } finally {
        if (locked) {
          try { await client.query('SELECT pg_advisory_unlock(hashtext($1),hashtext($2))', [`recurring-customer:${clubId}`, seriesId]); }
          catch { discard = true; }
        }
        client.release(discard);
      }
    },
    async renameTraineeUsername(clubId, userId, value) {
      return persistTraineeUsername(pool, clubId, userId, value);
    },
    async updateAccountIdentity(clubId, user) {
      const contacts = accountLoginContacts(user);
      await pool.query(`UPDATE auth_accounts SET
        username_normalized=$3,email_normalized=$4,phone_normalized=$5,role=$6,profile=$7,updated_at=now()
        WHERE club_id=$1 AND user_id=$2`, [clubId, user.id, String(user.username || user.email || user.phone || '').trim().toLowerCase(), contacts.email, contacts.phone, user.role, user]);
    },
    async updatePassword(clubId, userId, passwordHash) {
      await pool.query('UPDATE auth_accounts SET password_hash=$3,updated_at=now() WHERE club_id=$1 AND user_id=$2', [clubId, userId, passwordHash]);
    },
    async createSession(tokenHash, clubId, userId, expiresAt) {
      await pool.query('DELETE FROM auth_sessions WHERE expires_at <= now()');
      await pool.query('INSERT INTO auth_sessions (token_hash,club_id,user_id,expires_at) VALUES ($1,$2,$3,$4)', [tokenHash, clubId, userId, expiresAt]);
    },
    async getSession(tokenHash) {
      const result = await pool.query(`SELECT club_id,user_id,expires_at FROM auth_sessions
        WHERE token_hash=$1 AND expires_at > now()`, [tokenHash]);
      return result.rows[0] || null;
    },
    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM auth_sessions WHERE token_hash=$1', [tokenHash]);
    },
    async getOtpRequestStats(clubId, phone, purpose) {
      const result = await pool.query(`SELECT
        count(*) FILTER (WHERE created_at > now() - interval '1 hour')::integer AS requests_last_hour,
        max(created_at) AS last_requested_at
        FROM sms_otp_challenges WHERE club_id=$1 AND phone_normalized=$2 AND purpose=$3`, [clubId, phone, purpose]);
      return {
        requestsLastHour: Number(result.rows[0]?.requests_last_hour || 0),
        lastRequestedAt: result.rows[0]?.last_requested_at || null
      };
    },
    async createOtpChallenge(challenge) {
      await pool.query("DELETE FROM sms_otp_challenges WHERE created_at < now() - interval '24 hours'");
      await pool.query(`INSERT INTO sms_otp_challenges
        (id,club_id,phone_normalized,purpose,code_hash,expires_at,max_attempts)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [challenge.id, challenge.clubId, challenge.phone, challenge.purpose, challenge.codeHash, challenge.expiresAt, challenge.maxAttempts]);
    },
    async getLatestOtpChallenge(clubId, phone, purpose) {
      const result = await pool.query(`SELECT id,code_hash,expires_at,attempts,max_attempts,consumed_at
        FROM sms_otp_challenges WHERE club_id=$1 AND phone_normalized=$2 AND purpose=$3
        ORDER BY created_at DESC LIMIT 1`, [clubId, phone, purpose]);
      return result.rows[0] || null;
    },
    async consumeOtpChallenge(id, expectedHash) {
      const result = await pool.query(`UPDATE sms_otp_challenges SET
        attempts=attempts+1,
        consumed_at=CASE WHEN code_hash=$2 THEN now() ELSE consumed_at END
        WHERE id=$1 AND consumed_at IS NULL AND expires_at > now() AND attempts < max_attempts
        RETURNING code_hash=$2 AS verified`, [id, expectedHash]);
      return result.rows[0]?.verified === true;
    },
    async invalidateOtpChallenge(id) {
      await pool.query('UPDATE sms_otp_challenges SET consumed_at=now() WHERE id=$1', [id]);
    },
    async upsertPushSubscription(clubId, userId, subscription, userAgent) {
      await pool.query(`WITH reassigned AS (
          DELETE FROM push_subscriptions
          WHERE club_id=$1 AND endpoint=$3 AND user_id<>$2
        )
        INSERT INTO push_subscriptions (club_id,user_id,endpoint,p256dh,auth,user_agent)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (club_id,user_id,endpoint) DO UPDATE SET
          p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,user_agent=EXCLUDED.user_agent,
          failure_count=0,last_error=NULL,updated_at=now()`,
      [clubId, userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, userAgent || null]);
    },
    async deletePushSubscription(clubId, userId, endpoint) {
      await pool.query('DELETE FROM push_subscriptions WHERE club_id=$1 AND user_id=$2 AND ($3::text IS NULL OR endpoint=$3)', [clubId, userId, endpoint || null]);
    },
    async getPushSubscriptions(clubId, userIds) {
      if (!userIds.length) return [];
      const result = await pool.query(`SELECT user_id,endpoint,p256dh,auth FROM push_subscriptions
        WHERE club_id=$1 AND user_id = ANY($2::text[])`, [clubId, userIds]);
      return result.rows;
    },
    async recordPushSubscriptionSuccess(clubId, userId, endpoint) {
      await pool.query(`UPDATE push_subscriptions SET
        failure_count=0,last_success_at=now(),last_error=NULL,updated_at=now()
        WHERE club_id=$1 AND user_id=$2 AND endpoint=$3`, [clubId, userId, endpoint]);
    },
    async recordPushSubscriptionFailure(clubId, userId, endpoint, errorCode) {
      await pool.query(`UPDATE push_subscriptions SET
        failure_count=failure_count+1,last_failure_at=now(),last_error=$4,updated_at=now()
        WHERE club_id=$1 AND user_id=$2 AND endpoint=$3`, [clubId, userId, endpoint, String(errorCode).slice(0, 120)]);
    },
    async claimPushDelivery(clubId, deliveryKey) {
      const result = await pool.query(`INSERT INTO push_deliveries (club_id,delivery_key) VALUES ($1,$2)
        ON CONFLICT DO NOTHING RETURNING delivery_key`, [clubId, deliveryKey]);
      return result.rowCount === 1;
    },
    async releasePushDelivery(clubId, deliveryKey) {
      await pool.query('DELETE FROM push_deliveries WHERE club_id=$1 AND delivery_key=$2', [clubId, deliveryKey]);
    },
    // Read-only projections for scheduling. Never pass them to putClubState.
    async listClubIds() {
      return (await pool.query('SELECT club_id FROM club_state')).rows;
    },
    async pendingSmsClubs() {
      return (await pool.query(`SELECT club_id, ARRAY(
        SELECT job->>'id' FROM jsonb_array_elements(NULLIF(payload->'announcementSmsDeliveries','null')) job
        WHERE job->>'status'='PENDING' LIMIT 20) AS ids FROM club_state`)).rows;
    },
    async pendingSmsJobs(clubId) {
      const result = await pool.query(`SELECT job FROM club_state,
        LATERAL jsonb_array_elements(NULLIF(payload->'announcementSmsDeliveries','null')) job
        WHERE club_id=$1 AND job->>'status'='PENDING' LIMIT 20`, [clubId]);
      return result.rows.map(row => row.job);
    },
    async smsAudienceExists(clubId, announcementId, userId) {
      const result = await pool.query(`SELECT 1 FROM club_state WHERE club_id=$1
        AND (payload->'announcements') @> jsonb_build_array(jsonb_build_object('id',$2::text))
        AND (payload->'users') @> jsonb_build_array(jsonb_build_object('id',$3::text))`, [clubId, announcementId, userId]);
      return result.rowCount === 1;
    },
    async workoutReminderClubs() {
      return (await pool.query(`SELECT club_id, jsonb_build_object(
        'sessions',payload->'sessions','openGymSessions',payload->'openGymSessions',
        'users',(SELECT jsonb_agg(jsonb_build_object('id',u->'id',
          'pushNotificationsEnabled',u->'pushNotificationsEnabled','workoutRemindersEnabled',u->'workoutRemindersEnabled'))
          FROM jsonb_array_elements(NULLIF(payload->'users','null')) u)) AS payload FROM club_state`)).rows;
    },
    async recurringClubs(clubId, names = false) {
      const {rows} = await pool.query(`SELECT club_id, jsonb_build_object(
        'recurringCheckouts',payload->'recurringCheckouts',
        'users',(SELECT jsonb_agg(jsonb_build_object('id',u->'id','recurringMemberships',u->'recurringMemberships')
          || CASE WHEN $2 THEN jsonb_build_object('name',u->'name','phone',u->'phone',
             'familyId',u->'familyId','isFamilyPayer',u->'isFamilyPayer','familyPayerId',u->'familyPayerId',
             'role',u->'role','registrationIncomplete',u->'registrationIncomplete') ELSE '{}'::jsonb END)
          FROM jsonb_array_elements(NULLIF(payload->'users','null')) u))
        || CASE WHEN $2 THEN jsonb_build_object('familyPayerTransfers',payload->'familyPayerTransfers',
          'recurringInvoicePayers',payload->'recurringInvoicePayers','deletedUserIds',payload->'deletedUserIds') ELSE '{}'::jsonb END AS payload
        FROM club_state WHERE club_id=$1`, [clubId,names]);
      if (names && rows.length) {
        const audit = await pool.query('SELECT record FROM family_payer_transfer_audit WHERE club_id=$1 ORDER BY approved_at,transfer_id', [clubId]);
        rows[0].payload = hydrateFamilyTransferAudit(rows[0].payload, audit.rows.map(row => row.record));
      }
      return rows;
    },
    async currentCheckout(clubId, orderId) {
      const result = await pool.query(`SELECT item FROM club_state,
        LATERAL jsonb_array_elements(NULLIF(payload->'recurringCheckouts','null')) item
        WHERE club_id=$1 AND item->'orderId'=$2::jsonb LIMIT 1`, [clubId, JSON.stringify(orderId)]);
      return result.rows[0]?.item;
    },
    async claimedDeliveries(clubId, keys) {
      const result = await pool.query('SELECT delivery_key FROM push_deliveries WHERE club_id=$1 AND delivery_key=ANY($2::text[])', [clubId,keys]);
      return new Set(result.rows.map(row => row.delivery_key));
    },
    async getAllClubStates() {
      const result = await pool.query('SELECT club_id,payload FROM club_state');
      const audit = await pool.query('SELECT club_id,record FROM family_payer_transfer_audit ORDER BY approved_at,transfer_id');
      return result.rows.map(row => ({ ...row, payload: hydrateFamilyTransferAudit(row.payload, audit.rows.filter(item => item.club_id === row.club_id).map(item => item.record)) }));
    },
    close() { return lifecycle.close(); }
  };
};
