import { scheduleJob } from './background-jobs.js';
import { clubDate } from '../shared/membership-calendar.js';

// Persistent per-request claims bound traffic across restarts and multiple
// processes. No timer failure, timeout or absent receipt revokes access.
export async function reconcileRecurringDaily(store, env, inspect, now = new Date()) {
  if (!store || !env.PAYMENT_SIGNING_SECRET || !env.PUBLIC_APP_URL) return;
  const day = clubDate(now);
  const started = Date.now(); let checked = 0;
  for (const club of await (store.recurringClubs?.(env.CLUB_ID || 'baly-wellness') ?? store.getAllClubStates())) {
    // The process has one merchant configuration. Never use it for another club.
    if (club.club_id !== (env.CLUB_ID || 'baly-wellness')) continue;
    const checkouts = club.payload.recurringCheckouts || [];
    const offset = checkouts.length ? (Math.floor(now.getTime() / 60_000) * 20) % checkouts.length : 0;
    const members = new Set(club.payload.users?.map(user => user.id));
    const contracts = new Set((club.payload.users || []).flatMap(user =>
      Object.values(user.recurringMemberships || {}).map(item => item.orderId)));
    const priority = [], regular = [];
    for (const checkout of [...checkouts.slice(offset), ...checkouts.slice(0, offset)]) {
      if (checkout.cancelledAt || checkout.endsAt <= day || (!checkout.orderSnapshot && !checkout.recurringSaleId)
        || (checkout.stage === 'RESERVED' && !checkout.recurringSaleId)
        || !members.has(checkout.userId)) continue;
      const age = now.getTime() - Date.parse(checkout.dispatchedAt);
      const contract = contracts.has(checkout.orderId);
      const awaitingSetup = !contract && Number.isFinite(age) && age >= 0 && age < 24 * 60 * 60_000;
      const interval = age < 10 * 60_000 ? 60_000 : 15 * 60_000;
      const key = awaitingSetup ? `recurring-setup:${Math.floor(now.getTime() / interval)}:${interval}:${checkout.orderId}`
        : `recurring-check:${day}:${Math.floor(now.getTime() / (15 * 60_000))}:${checkout.orderId}`;
      (awaitingSetup ? priority : regular).push({checkout,key});
    }
    const candidates = [...priority,...regular];
    if (!candidates.length) continue;
    // Prefilter only. The atomic claim below still arbitrates concurrent workers.
    const claimed = await store.claimedDeliveries?.(club.club_id, candidates.map(item => item.key));
    const remaining = regular.filter(item => !claimed?.has(item.key));
    // Keep the same relative order across quarters under normal load. Above
    // capacity keep rotating so the tail gets a turn in the next window.
    if (claimed && regular.length <= 280) {
      remaining.sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    }
    // Reserve the last minute for catch-up. Older stores keep the previous cap.
    const minutesLeft = Math.max(1, 14 - now.getUTCMinutes() % 15);
    const quota = claimed ? Math.ceil(remaining.length / minutesLeft) : 20;
    for (const {checkout,key} of [...priority, ...remaining.slice(0, quota)]) {
      if (checked >= 20 || Date.now() - started >= 45_000) return;
      if (claimed?.has(key) || !await store.claimPushDelivery(club.club_id, key)) continue;
      checked++;
      try {
        const providerFetch = typeof env.RIVHIT_FETCH === 'function' ? env.RIVHIT_FETCH : fetch;
        await inspect({ ...env, STATE_STORE: store, CLUB_ID: club.club_id,
          RIVHIT_FETCH: (url, options) => providerFetch(url, { ...options, signal: AbortSignal.timeout(15_000) }) }, checkout);
      } catch (error) {
        // Never log provider bodies, personal details or continuation tokens.
        console.warn('RIVHIT daily reconciliation deferred', {
          operation: error?.diagnostic?.operation || 'RecurringVerification',
          code: /^[A-Z_]{3,80}$/.test(error?.code || error?.message || '') ? (error.code || error.message) : 'REVIEW_REQUIRED'
        });
      }
    }
  }
}

export function startRecurringReconciliation(store, env, inspect) {
  return scheduleJob('reconciliation', 0, () => reconcileRecurringDaily(store, env, inspect));
}
