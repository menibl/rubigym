import { createHash } from 'node:crypto';
import { readRecurringContinuation } from './recurring-checkout.js';

export const cardWorkflowKey = (seriesId, payerId) => `card-update:${seriesId}:${payerId}`;
export const hashCardValue = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const billingFields = ['Amount', 'Currency', 'Discount', 'AutoCharge', 'IsActive', 'RecurringCycle', 'RecurringDay',
  'RecurringStep', 'RecurringSaleCount', 'RecurringOffset', 'StartDate', 'EndDate'];
// Identical to the invoice-payer transfer proof. Do not change its field order.
export const recurringBillingProof = details => hashCardValue([...billingFields, 'Token'].map(key => [key, details[key] ?? null]));
// Includes ownership, item allocation and charge counters for compare-before-write.
export const cardSettingsProof = details => hashCardValue([...billingFields, 'ChargeCount', 'ChargeDate', 'PhoneNumber',
  'CustomerFirstName', 'CustomerLastName', 'GroupId', 'IpnUrl', 'Items', 'ProRata'].map(key => [key, details[key] ?? null]));

// An audited token replacement can extend, but never rewrite, an invoice-payer
// transfer's immutable proof. The journal is authenticated encrypted SQL only.
export async function authorizedCardProof(store, secret, clubId, seriesId, target, currentProof) {
  if (!target.providerProof || target.providerProof === currentProof) return true;
  if (!secret || !store.getRecurringContinuation) return false;
  const journal = await readRecurringContinuation(store, secret, clubId, cardWorkflowKey(seriesId, target.invoicePayerId), target.invoicePayerId);
  return journal?.stage === 'CONFIRMED' && journal.seriesId === seriesId && journal.payerId === target.invoicePayerId
    && journal.rootProof === target.providerProof && journal.fullProof === currentProof;
}
