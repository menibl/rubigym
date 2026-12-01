import { randomUUID } from 'node:crypto';
import { recurringId } from './recurring-id-sync.js';
import { recurringCustomerTarget, readRecurringCustomerDetails } from './recurring-customer-sync.js';
import { readRecurringContinuation, saveRecurringContinuation } from './recurring-checkout.js';
import { authorizedCardProof, cardWorkflowKey, cardSettingsProof, recurringBillingProof, hashCardValue } from './recurring-card-proof.js';

const fail = code => { throw new Error(`CARD_UPDATE_${code}`); };
const phone = value => String(value || '').replace(/\D/g, '').replace(/^00972/, '0').replace(/^972/, '0');
const zero = value => value !== null && value !== '' && typeof value !== 'boolean' && Number(value) === 0;
const uuid = value => Boolean(recurringId(value) && value !== '00000000-0000-0000-0000-000000000000');
const pilotPayers = env => String(env.RIVHIT_CARD_UPDATE_PILOT_PAYER_IDS || '').split(',').map(value => value.trim()).filter(Boolean);
export const cardUpdateRequiresRetryConsent = env => env.RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED !== 'true';
export const cardUpdateEnabled = (env, payerId) => env.RIVHIT_ENABLE_CARD_UPDATE === 'true'
  && (!cardUpdateRequiresRetryConsent(env) || env.RIVHIT_CARD_UPDATE_ALLOW_ALL_WITH_RETRY_CONSENT === 'true'
    || (typeof payerId === 'string' && pilotPayers(env).includes(payerId))) && Boolean(env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN
  && env.PAYMENT_SIGNING_SECRET && env.PUBLIC_APP_URL && env.STATE_STORE?.withRecurringSeriesLock
  && env.STATE_STORE?.getRecurringContinuation && env.STATE_STORE?.saveRecurringContinuation);

function context(payload, seriesId, payerId) {
  if (!uuid(seriesId)) fail('INVALID_SERIES');
  const target = recurringCustomerTarget(payload, seriesId);
  if (target.invoicePayerId !== payerId) fail('NOT_PAYER');
  const members = (payload.users || []).flatMap(user => Object.entries(user.recurringMemberships || {})
    .filter(([, contract]) => contract.seriesId === seriesId && !contract.cancelledAt)
    .map(([type, contract]) => ({ userId: user.id, name: user.name, type, amount: contract.amount, orderId: contract.orderId, endsAt: contract.endsAt })));
  if (!members.length || members.some(item => typeof item.amount !== 'number' || !Number.isFinite(item.amount) || !(item.amount > 0))) fail('BINDING_REVIEW');
  const orders = (payload.recurringCheckouts || []).filter(item => item.recurringSaleId === seriesId && !item.cancelledAt)
    .map(item => ({ orderId: item.orderId, snapshot: item.orderSnapshot }));
  return { target, members, fingerprint: hashCardValue({ target, members, orders }) };
}

export function cardUpdateOptions(payload, payerId) {
  const ids = [...new Set((payload.recurringCheckouts || []).filter(item => !item.cancelledAt).map(item => item.recurringSaleId).filter(Boolean))];
  return ids.flatMap(seriesId => {
    try { const { members } = context(payload, seriesId, payerId); return [{ seriesId, members, amount: members.reduce((sum, item) => sum + item.amount, 0) }]; }
    catch { return []; }
  });
}

const unwrap = result => {
  if (!result || (result.Status !== undefined && !zero(result.Status)) || (result.error_code !== undefined && !zero(result.error_code))) fail('PROVIDER_RESPONSE');
  const value = result.data || result.Data || result;
  const data = Array.isArray(value) ? value.length === 1 ? value[0] : null : value;
  if (!data || typeof data !== 'object') fail('PROVIDER_RESPONSE');
  return data;
};

// The only provider writes allowed by this adapter are a zero-charge hosted
// token page and a token replacement on the selected EXISTING instruction.
export function assertCardUpdateOperation(path, body) {
  const fields = { '/RecurringSaleDetails': ['RecurringSaleId'], '/SaleDetails': ['SalePrivateToken'],
    '/Verify': ['GroupPrivateToken', 'SaleId', 'TotalAmount'], '/RecurringSaleUpdateToken': ['RecurringSaleId', 'Token'] };
  if (path === '/GetUrl') {
    const allowed = ['GroupPrivateToken', 'SaleType', 'CreateRecurringSale', 'Items', 'Custom1', 'RedirectURL', 'FailRedirectURL',
      'CustomerFirstName', 'CustomerLastName', 'PhoneNumber', 'Currency', 'NumberOfPayments', 'DocumentLanguage'];
    if (Object.keys(body).some(key => !allowed.includes(key)) || body.SaleType !== 3 || body.CreateRecurringSale !== false
      || body.Currency !== 1 || body.NumberOfPayments !== 1 || body.Items?.length !== 1
      || JSON.stringify(body.Items[0]) !== JSON.stringify({ UnitPrice: 1, Quantity: 1, Description: 'עדכון כרטיס להוראת קבע קיימת — ללא חיוב' })) fail('OPERATION_NOT_ALLOWED');
    return;
  }
  if (!fields[path] || Object.keys(body).length !== fields[path].length || Object.keys(body).some(key => !fields[path].includes(key))) fail('OPERATION_NOT_ALLOWED');
  if (path === '/Verify' && body.TotalAmount !== 0) fail('OPERATION_NOT_ALLOWED');
  if (path === '/RecurringSaleUpdateToken' && (!uuid(body.RecurringSaleId) || !uuid(body.Token))) fail('OPERATION_NOT_ALLOWED');
}

export async function updateRecurringCard({ store, env, clubId, payerId, seriesId, action, workflowId, confirmed, acceptProviderRetryRisk, post, now = new Date() }) {
  if (!cardUpdateEnabled({ ...env, STATE_STORE: store }, payerId)) fail('NOT_CONFIGURED');
  if (!['start', 'complete'].includes(action)) fail('INVALID_ACTION');
  const requiresRetryConsent = cardUpdateRequiresRetryConsent(env);
  if (action === 'start' && requiresRetryConsent && acceptProviderRetryRisk !== true) fail('RETRY_CONSENT_REQUIRED');
  let response;
  const locked = await store.withRecurringSeriesLock(clubId, seriesId, async () => {
    const load = async () => context((await store.getClubState(clubId))?.payload || {}, seriesId, payerId);
    const current = await load();
    const key = cardWorkflowKey(seriesId, payerId), secret = env.PAYMENT_SIGNING_SECRET;
    let journal = await readRecurringContinuation(store, secret, clubId, key, payerId);
    const save = async patch => { journal = { ...journal, ...patch }; await saveRecurringContinuation(store, secret, clubId, key, payerId, journal); };
    const send = async (path, body) => { assertCardUpdateOperation(path, body); return post(path, body); };
    const details = async () => readRecurringCustomerDetails(await send('/RecurringSaleDetails', { RecurringSaleId: seriesId }));
    const validate = value => {
      if (!uuid(value.Token) || value.IsActive !== true || value.AutoCharge !== true || Number(value.Currency) !== 1
        || value.IpnUrl !== new URL('/api/payments/rivhit/webhook', env.PUBLIC_APP_URL).href
        || phone(value.PhoneNumber) !== current.target.ownerPhone
        || Number(value.Amount) !== Math.round(current.members.reduce((sum, item) => sum + item.amount, 0) * 100) / 100
        || !Number.isInteger(Number(value.ChargeCount)) || value.ChargeCount === null || value.ChargeCount === ''
        || !value.EndDate || !value.StartDate || !value.RecurringCycle || !value.RecurringSaleCount) fail('BINDING_REVIEW');
    };
    const publicResult = () => ({ stage: journal.stage, workflowId: journal.id,
      ...(journal.stage === 'PAGE_CREATED' ? { url: journal.url } : {}),
      ...(journal.stage === 'CONFIRMED' ? { last4: journal.last4 } : {}) });
    if (action === 'start') {
      if (confirmed !== true) fail('CONFIRM_REQUIRED');
      // Once dispatched, resume only. Neither expiry nor a lost response permits
      // another page or mutation. Completed flows require a new explicit start.
      if (journal && journal.stage !== 'CONFIRMED') {
        if (journal.fingerprint !== current.fingerprint) fail('PROFILE_CHANGED');
        if (now.getTime() > Date.parse(journal.expiresAt)) fail('EXPIRED_REVIEW');
        if (requiresRetryConsent && !journal.providerRetryConsent) await save({ providerRetryConsent: {version: 1, payerId, acceptedAt: now.toISOString()} });
        response = publicResult(); return;
      }
      const before = await details(); validate(before);
      const proof = recurringBillingProof(before);
      if (!await authorizedCardProof(store, secret, clubId, seriesId, current.target, proof)) fail('BILLING_CHANGED_REVIEW');
      const priorRoot = journal?.fullProof === proof ? journal.rootProof : proof;
      journal = { id: randomUUID(), nonce: `card:${randomUUID()}`, payerId, seriesId, stage: 'PAGE_REQUEST_SENT',
        ...(requiresRetryConsent ? { providerRetryConsent: {version: 1, payerId, acceptedAt: now.toISOString()} } : {}),
        fingerprint: current.fingerprint, settingsProof: cardSettingsProof(before), beforeProof: proof,
        rootProof: current.target.providerProof || priorRoot, oldTokenHash: hashCardValue(before.Token),
        groupProof: hashCardValue(env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN),
        createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 24 * 3600_000).toISOString() };
      if ((await load()).fingerprint !== current.fingerprint) fail('PROFILE_CHANGED');
      await save({});
      const redirect = new URL(env.PUBLIC_APP_URL);
      redirect.search = new URLSearchParams({ workspace: 'my_membership', card_update: journal.id, card_series: seriesId }).toString();
      const pageResponse = await send('/GetUrl', { GroupPrivateToken: env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN,
        SaleType: 3, CreateRecurringSale: false, Items: [{ UnitPrice: 1, Quantity: 1, Description: 'עדכון כרטיס להוראת קבע קיימת — ללא חיוב' }],
        Custom1: journal.nonce, RedirectURL: redirect.href, FailRedirectURL: redirect.href,
        CustomerFirstName: current.target.customer.firstName, CustomerLastName: current.target.customer.lastName,
        PhoneNumber: current.target.ownerPhone, Currency: 1, NumberOfPayments: 1, DocumentLanguage: 'he' });
      if (!zero(pageResponse?.Status)) fail('PAGE_UNCONFIRMED');
      const result = unwrap(pageResponse);
      let url;
      try { url = new URL(result.URL || result.Url); } catch { fail('PAGE_UNCONFIRMED'); }
      if (url.origin !== env.CARD_UPDATE_PROVIDER_ORIGIN || !uuid(result.PrivateSaleToken) || url.username || url.password) fail('PAGE_UNCONFIRMED');
      await save({ stage: 'PAGE_CREATED', url: url.href, privateSaleToken: result.PrivateSaleToken });
      response = publicResult(); return;
    }
    if (!journal || journal.id !== workflowId || journal.seriesId !== seriesId || journal.payerId !== payerId) fail('WORKFLOW_MISMATCH');
    if (journal.stage === 'CONFIRMED') { response = publicResult(); return; }
    if (requiresRetryConsent && (journal.providerRetryConsent?.version !== 1 || journal.providerRetryConsent?.payerId !== payerId
      || !Number.isFinite(Date.parse(journal.providerRetryConsent?.acceptedAt)))) fail('RETRY_CONSENT_REQUIRED');
    if (journal.fingerprint !== current.fingerprint || journal.groupProof !== hashCardValue(env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN)) fail('PROFILE_CHANGED');
    // Resolve an uncertain mutation by READ-BACK ONLY, including after expiry.
    if (journal.stage !== 'UPDATE_SENT' && now.getTime() > Date.parse(journal.expiresAt)) fail('EXPIRED_REVIEW');
    if (journal.stage === 'PAGE_CREATED') {
      const saleResponse = await send('/SaleDetails', { SalePrivateToken: journal.privateSaleToken });
      if (!zero(saleResponse?.Status)) fail('TOKEN_NOT_VERIFIED');
      const sale = unwrap(saleResponse);
      // SaleDetails does not document SaleType. The immutable request journal
      // proves SaleType=3; zero amount + Verify + nonce prove its completion.
      if (sale.Custom1 !== journal.nonce || !zero(sale.TransactionAmount ?? sale.Amount)
        || !uuid(sale.SaleId) || !uuid(sale.Token) || (sale.RecurringId && sale.RecurringId !== '00000000-0000-0000-0000-000000000000')
        || (sale.SalePrivateToken && sale.SalePrivateToken !== journal.privateSaleToken)) fail('TOKEN_NOT_VERIFIED');
      const verified = await send('/Verify', { GroupPrivateToken: env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN, SaleId: sale.SaleId, TotalAmount: 0 });
      if (verified?.Status !== 'VERIFIED') fail('TOKEN_NOT_VERIFIED');
      await save({ stage: 'TOKEN_VERIFIED', newToken: sale.Token });
    }
    if (journal.stage === 'TOKEN_VERIFIED') {
      const before = await details(); validate(before);
      if (recurringBillingProof(before) !== journal.beforeProof || cardSettingsProof(before) !== journal.settingsProof
        || hashCardValue(before.Token) !== journal.oldTokenHash || (await load()).fingerprint !== journal.fingerprint) fail('BILLING_CHANGED_REVIEW');
      await save({ stage: 'UPDATE_SENT', dispatchedAt: now.toISOString() });
      try { await send('/RecurringSaleUpdateToken', { RecurringSaleId: seriesId, Token: journal.newToken }); }
      catch { /* Unknown write outcome: read back; never retry this mutation. */ }
    }
    if (journal.stage !== 'UPDATE_SENT') fail('OUTCOME_REVIEW');
    const after = await details(); validate(after);
    if (after.Token !== journal.newToken || cardSettingsProof(after) !== journal.settingsProof
      || (await load()).fingerprint !== journal.fingerprint) fail('UPDATE_UNCONFIRMED');
    const last4 = String(after.CardNum || '').replace(/\D/g, '').slice(-4);
    await save({ stage: 'CONFIRMED', confirmedAt: now.toISOString(), fullProof: recurringBillingProof(after),
      last4: /^\d{4}$/.test(last4) ? last4 : undefined, newToken: undefined, privateSaleToken: undefined, url: undefined });
    // Intentionally NO club-state/payment/access mutation and NO debt retry.
    response = publicResult();
  });
  if (!locked) fail('BUSY');
  return response;
}
