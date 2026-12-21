import { DiscountCode, FamilyBillingMode, FamilyMemberPlanSelection, MembershipType, Payment, PaymentPurchaseVariant } from '../types';
import { retryPaymentApproval, approvalFetchSignal } from './paymentApprovalRetry';
import {STAGING_CONVERSATION_ENABLED,ORIGINAL_CHAT_TEST_ENABLED,CONNECTED_CHAT_ENABLED,assertOriginalTestUrl} from '../prototype/integration';

import {recoveryFetch} from './connectionRecovery';
const PENDING_PAYMENT_KEY = 'baly_rivhit_pending_payment_v1';
const PROCESSED_TRANSACTIONS_KEY = 'baly_rivhit_processed_transactions_v1';
// Defense in depth: no reconciliation, provider, admin or checkout request can
// escape the Pages chat experiment, even through a less visible legacy control.
const fetch:typeof globalThis.fetch=(input,init)=>{
  if(STAGING_CONVERSATION_ENABLED) throw new Error('רווחית חסומה בסביבת הבדיקות — לא בוצע חיוב או סנכרון אמיתי.');
  assertOriginalTestUrl(typeof input==='string' ? input:input instanceof URL ? input.href:input.url);
  return recoveryFetch(input,init);
};

export interface PendingRivhitPayment {
  resumedAuthenticatedRegistration?: boolean;
  paymentReference: string;
  userId: string;
  membershipType: MembershipType;
  mode: 'PRIMARY' | 'ADDON' | 'REGISTRATION';
  purchaseVariant?: PaymentPurchaseVariant;
  createdAt: string;
  registrationDraft?: Record<string, unknown>;
  familyMembersCount?: number;
  familyName?: string;
  familyBillingMode?: FamilyBillingMode;
  familyMemberPlans?: FamilyMemberPlanSelection[];
  discountCode?: string;
  familySplitBatchId?: string;
  familySplitItemId?: string;
}

export interface CreatePaymentRequest {
  individualSelections?: { membershipType: MembershipType; trainingSessionsCount?: number }[];
  familyPaymentGrouping?: 'COMBINED' | 'SEPARATE';
  userId: string;
  userName: string;
  email: string;
  phone: string;
  membershipType: MembershipType;
  mode: PendingRivhitPayment['mode'];
  purchaseVariant?: PendingRivhitPayment['purchaseVariant'];
  registrationDraft?: Record<string, unknown>;
  familyMembersCount?: number;
  familyName?: string;
  familyBillingMode?: FamilyBillingMode;
  familyMemberPlans?: FamilyMemberPlanSelection[];
  discountCode?: string;
  planAmount?: number;
  planLabel?: string;
}

export interface OriginalQuoteLine {id:string;memberId:string;memberName:string;membershipType:string;label:string;baseAmount:number;amount:number;discountAmount?:number;status:string;includedSessions?:number;groupLines?:OriginalQuoteLine[]}
export interface OriginalCheckoutQuote {batchId:string;items:OriginalQuoteLine[];split:true;message?:string;discountCode?:string|null;grouping?:string;previewOnly?:boolean;blockedByPreviousCheckout?:boolean;previousCheckout?:{batchId:string;message:string}}
export function originalQuoteLines(quote:OriginalCheckoutQuote):OriginalQuoteLine[]{
  const completed=['PAID','SETUP','ALREADY_PAID','EXISTING_RECURRING','CANCELLED'];
  return quote.items.flatMap(item=>item.groupLines
    ? item.groupLines.map(line=>completed.includes(item.status) ? {...line,status:item.status}:line)
    : [item]);
}
// Only the connected isolated runtime uses this adapter. The original server
// owns authorization, quotes, existing orders and all monetary calculations.
export async function requestOriginalCheckoutQuote(request:CreatePaymentRequest,signal?:AbortSignal):Promise<OriginalCheckoutQuote>{
  if(!CONNECTED_CHAT_ENABLED)throw new Error('Connected checkout review requires an enabled connected chat build.');
  if(!['PRIMARY','ADDON'].includes(request.mode))throw new Error('Complete registration before reviewing a purchase.');
  const individualSelections=request.membershipType===MembershipType.FAMILY_MEMBERSHIP ? undefined:request.individualSelections?.length ? request.individualSelections:
    [{membershipType:request.membershipType,trainingSessionsCount:request.purchaseVariant ? Number(request.purchaseVariant.split('_').pop()):undefined}];
  const response=await fetch(`${paymentApiBase()}/api/payments/rivhit/create`,{method:'POST',credentials:'include',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...request,registrationDraft:undefined,individualSelections,quoteOnly:true,unifiedCheckout:true,reviewCurrentSelection:true})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok || !result.split || !result.batchId || !Array.isArray(result.items))throw new Error(result.message || 'לא ניתן לקבל סיכום מאומת מהשרת. נסו שוב או פנו למנהל.');
  return result;
}

export async function refreshOriginalCheckoutQuote(request:CreatePaymentRequest,batchId:string,signal?:AbortSignal){
  if(!CONNECTED_CHAT_ENABLED)throw new Error('Connected chat build required.');
  const cancelled=await familySplitAction('cancel',batchId,{},signal);
  if(!cancelled.cancelled)throw new Error('הבקשה כבר נשלחה או השתנתה. יש להמשיך בבקשה המקורית — לא נוצר חיוב נוסף.');
  return requestOriginalCheckoutQuote(request,signal);
}

export function originalQuoteMatchesSelections(request:CreatePaymentRequest,quote:OriginalCheckoutQuote){
  const normalized=(code:string|null|undefined)=>(code || '').trim().toUpperCase();
  if(normalized(request.discountCode)!==normalized(quote.discountCode))return false;
  if(quote.grouping && request.familyMemberPlans && quote.grouping!==(request.familyPaymentGrouping || 'COMBINED'))return false;
  const members=request.familyMemberPlans || [{memberId:request.userId,participation:'INCLUDED',membershipType:request.membershipType,
    trainingSessionsCount:request.individualSelections?.[0]?.trainingSessionsCount,additionalPlans:request.individualSelections?.slice(1)}];
  const expected=new Map<string,number>(members.filter(member=>!member.participation || member.participation==='INCLUDED').flatMap(member=>[member,...(member.additionalPlans || [])].map(plan=>[`${member.memberId}:${plan.membershipType}`,plan.trainingSessionsCount || 1] as const)));
  const lines=originalQuoteLines(quote);
  lines.filter(line=>line.status!=='READY').forEach(line=>expected.delete(line.id));
  const ready=lines.filter(line=>line.status==='READY');
  return ready.length===expected.size && ready.every(line=>expected.get(line.id)===(line.includedSessions || 1));
}

export interface VerifiedRivhitPayment {
  recurringPending?: boolean;
  openGroupUpgrade?: boolean;
  discountCode?: string | null;
  success: true;
  paymentReference: string;
  userId?: string;
  membershipType: MembershipType;
  amount: number;
  packageAmount?: number;
  billingPeriod?: import('../types').MembershipPlanConfig['billingPeriod'];
  termMonths?: number;
  recurringMonths?: number;
  recurringContractEndsAt?: string;
  membershipExpiry?: string;
  recurringSaleId?: string;
  recurringChargeNumber?: number;
  includedSessions?: number;
  transactionId: string;
  saleId?: string;
  isMock?: boolean;
  last4Digits?: string;
  mode: PendingRivhitPayment['mode'];
  purchaseVariant?: PendingRivhitPayment['purchaseVariant'];
  familyMembersCount?: number;
  familyBillingMode?: FamilyBillingMode;
  familyMemberPlans?: FamilyMemberPlanSelection[];
}

const paymentApiBase = () => (import.meta.env.VITE_PAYMENT_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/$/, '');

export const isRivhitConfigured = () => Boolean(paymentApiBase());

export interface CardUpdateInstruction { seriesId: string; amount: number; members: {userId: string; name: string; type: string; amount: number}[] }
export interface CardUpdateResult {stage: string; workflowId: string; url?: string; last4?: string}
export async function recurringCardUpdateOptions(): Promise<{enabled: boolean; requiresRetryConsent?: boolean; instructions: CardUpdateInstruction[]}> {
  if (STAGING_CONVERSATION_ENABLED) return {enabled: false, instructions: []};
  const response = await fetch(`${paymentApiBase()}/api/payments/rivhit/card-update/options`, {credentials: 'include'});
  if (!response.ok) throw new Error('לא ניתן לקרוא את אפשרויות עדכון הכרטיס.');
  return response.json();
}
export async function recurringCardUpdate(action: 'start' | 'complete', body: {seriesId: string; workflowId?: string; confirmed?: boolean; acceptProviderRetryRisk?: boolean}): Promise<CardUpdateResult> {
  const response = await fetch(`${paymentApiBase()}/api/payments/rivhit/card-update/${action}`, {method: 'POST', credentials: 'include',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || 'עדכון הכרטיס לא אומת. לא נוצר חיוב נוסף.');
  return result;
}

const navigateCheckout=(url:string)=>{
  if(ORIGINAL_CHAT_TEST_ENABLED){
    const gateway=new URL(url);
    if(gateway.origin!=='https://testicredit.rivhit.co.il')throw new Error('Isolated chat checkout rejected a non-test provider URL.');
    // Never navigate to any external payment page from the connected fixture UI.
    window.location.assign(`${window.location.origin}/__mock_checkout?reference=${encodeURIComponent(gateway.href)}`);
  }else window.location.assign(url);
};

export const validateRivhitDiscountCode = async (code: string): Promise<DiscountCode> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות קודי ההנחה אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/discount/validate`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim().toUpperCase() })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.valid || !result.discount) {
    throw new Error(result.message || 'קוד ההנחה אינו תקין או שכבר נוצל.');
  }
  return result.discount as DiscountCode;
};

export const startRivhitPayment = async (request: CreatePaymentRequest, reviewedQuote?:OriginalCheckoutQuote) => {
  if(STAGING_CONVERSATION_ENABLED){await (await import('../prototype/stagingCheckout')).previewStagingCheckout(request);return;}
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום עדיין לא הוגדר בשרת.');
  if (CONNECTED_CHAT_ENABLED && reviewedQuote) {
    if (!reviewedQuote.batchId || reviewedQuote.previewOnly || reviewedQuote.blockedByPreviousCheckout
      || !originalQuoteMatchesSelections(request,reviewedQuote)) throw new Error('הבחירה או קוד ההנחה השתנו. יש לאשר סיכום מעודכן לפני מעבר לתשלום.');
    // Reuse only the reviewed batch ID, never a cached price or hosted URL.
    // Continuation still reads current status and performs the original locked
    // server-side ownership/duplicate checks immediately before dispatch.
    await continueFamilySplitPayment(reviewedQuote.batchId,request.userId);
    return;
  }
  let quoteKey: string | undefined;
  let upgradeQuoteKey: string | undefined;
  if ((request.membershipType === 'FAMILY_MEMBERSHIP' && request.mode === 'PRIMARY') || (request.individualSelections?.length && ['PRIMARY', 'ADDON'].includes(request.mode))) {
    const quoteResponse = await fetch(`${apiBase}/api/payments/rivhit/create`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, registrationDraft: undefined, quoteOnly: true, unifiedCheckout: true })
    });
    const quote = await quoteResponse.json().catch(() => ({}));
    if (quoteResponse.ok && quote.split && quote.batchId) {
      await continueFamilySplitPayment(quote.batchId, request.userId);
      return;
    }
    if (!quoteResponse.ok || !quote.quoteKey) throw new Error(quote.message || 'לא ניתן לחשב את הקיזוז.');
    if (!window.confirm(`מחיר המסלולים: ₪${quote.packageAmount}\nקיזוז תשלום קודם: ₪${quote.creditAmount}\nלתשלום חד־פעמי עכשיו: ₪${quote.amountDue}\nבחידוש הבא נדרש תשלום ידני. להמשיך?`)) throw new Error('המעבר לתשלום בוטל. לא בוצע חיוב.');
    quoteKey = quote.quoteKey;
  }
  let recurringAcknowledged = false;
  const create = (repeatPaymentAcknowledged = false) => fetch(`${apiBase}/api/payments/rivhit/create`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: request.userId,
      repeatPaymentAcknowledged,
      recurringAcknowledged,
      quoteKey,
      upgradeQuoteKey,
      userName: request.userName,
      email: request.email,
      phone: request.phone,
      membershipType: request.membershipType,
      mode: request.mode,
      purchaseVariant: request.purchaseVariant,
      familyMembersCount: request.familyMembersCount,
      familyName: request.familyName,
      familyBillingMode: request.familyBillingMode,
      familyPaymentGrouping: request.familyPaymentGrouping,
      familyMemberPlans: request.familyMemberPlans,
      discountCode: request.discountCode,
      planAmount: request.planAmount,
      planLabel: request.planLabel,
      pendingPaymentReference: getPendingRivhitPayment()?.userId === request.userId ? getPendingRivhitPayment()?.paymentReference : undefined
    })
  });
  let response = await create();
  let result = await response.json().catch(() => ({}));
  if (response.status === 409 && result.code === 'OPEN_GROUP_UPGRADE_CONFIRMATION') {
    if (!window.confirm(result.message)) throw new Error('השדרוג בוטל. לא בוצע חיוב.');
    upgradeQuoteKey = result.upgradeQuoteKey;
    response = await create();
    result = await response.json().catch(() => ({}));
  }
  if (response.status === 409 && result.code === 'RECURRING_CONSENT_REQUIRED') {
    if (!window.confirm(result.message)) throw new Error('המעבר להוראת קבע בוטל. לא נוצר חיוב.');
    recurringAcknowledged = true;
    response = await create();
    result = await response.json().catch(() => ({}));
  }
  if (response.status === 409 && result.code === 'REPEAT_MONTHLY_PAYMENT') {
    if (!window.confirm(result.message)) throw new Error('התשלום הנוסף בוטל. לא בוצע חיוב.');
    response = await create(true);
    result = await response.json().catch(() => ({}));
  }
  if (response.ok && result.completed) { clearPendingRivhitPayment(); clearRivhitReturnParams(); window.alert(result.message || 'הבקשה הקיימת סונכרנה. לא נוצר חיוב נוסף.'); window.location.reload(); return; }
  if (!response.ok || !result.url || !result.paymentReference) {
    throw new Error(result.message || 'לא ניתן לפתוח את דף התשלום של RIVHIT.');
  }
  if (result.resumed && !window.confirm(`כבר קיימת בקשת תשלום עבור ${result.resumeSummary.label}, בסכום ₪${result.resumeSummary.amount} לכל חודש, ל־12 חיובים. תוקף ההתקשרות עד ${result.resumeSummary.endsAt}.\nזו אותה בקשה — לא נפתחת הוראת קבע נוספת. המחיר וקוד ההנחה נשארים לפי הבקשה המקורית. להמשיך?`)) return;
  const pending: PendingRivhitPayment = {
    paymentReference: result.paymentReference,
    userId: request.userId,
    membershipType: result.resumeSummary?.membershipType || request.membershipType,
    mode: result.resumeSummary?.mode || request.mode,
    purchaseVariant: request.purchaseVariant,
    createdAt: new Date().toISOString(),
    registrationDraft: request.registrationDraft,
    familyMembersCount: request.familyMembersCount,
    familyName: request.familyName,
    familyBillingMode: request.familyBillingMode,
    familyMemberPlans: result.familyMemberPlans || request.familyMemberPlans,
    discountCode: result.resumeSummary ? result.resumeSummary.discountCode : request.discountCode
  };
  sessionStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(pending));
  navigateCheckout(result.url);
};

interface FamilySplitItem {
  id: string; memberName: string; label: string; amount: number; recurring: boolean; status: string;
  groupLines?: { memberName: string; label: string; amount: number }[];
}
const familySplitAction = async (action: string, batchId: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) => {
  const response = await fetch(`${paymentApiBase()}/api/payments/rivhit/family-split/${action}`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batchId, ...extra }), signal: action === 'verify' ? approvalFetchSignal(signal) : undefined
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.message || 'התשלום המשפחתי דורש בירור. אין לבצע חיוב נוסף.'), { code: result.code, status: response.status });
  return result;
};

function reloadCompletedBatch(batchId:string,userId:string){
  try{
    const marker='baly.agent.return.'+userId+'.'+batchId;
    const target=sessionStorage.getItem(marker);
    sessionStorage.removeItem(marker);
    if(target==='one-dot'||target==='one-claude'||target==='two-dot'||target==='two-claude'||target==='two-grok'||target==='two-grokbot'||target==='two-groklocal'||target==='two-muse'||target==='two-local'){
      window.location.replace('/?workspace=my_membership&returnAgent='+target);
      return;
    }
  }catch{ /* preserve the original reload when storage is unavailable */ }
  window.location.reload();
}

export const continueFamilySplitPayment = async (batchId: string, userId: string, returnedItemId?: string, options: { signal?: AbortSignal; onRetry?: (attempt: number) => void } = {}) => {
  if (returnedItemId) {
    try { await retryPaymentApproval(() => familySplitAction('verify', batchId, { itemId: returnedItemId }, options.signal), options); }
    catch (error) {
      if ((error as Error & { code?: string }).code !== 'SPLIT_ITEM_CANCELLED') throw error;
      clearPendingRivhitPayment(); clearRivhitReturnParams();
      window.dispatchEvent(new Event('baly:refresh-billing'));
      window.alert('בקשת התשלום הזאת שוחררה על ידי המנהל. יש לבחור מסלולים מחדש, ולא להמשיך בדף הישן.');
      return;
    }
  }
  if (options.signal?.aborted) return;
  if (returnedItemId) window.dispatchEvent(new Event('baly:refresh-billing'));
  clearRivhitReturnParams();
  const batch = await familySplitAction('status', batchId);
  if (batch.completed) {
    clearPendingRivhitPayment();
    window.alert('בקשות התשלום הושלמו. הוראות קבע שהקמתן אושרה ברווחית מאפשרות גישה בהמתנה לחיוב הראשון; אישור הקמה אינו קבלה על תשלום. כשל חיוב מאומת ישהה רק את המסלול הרלוונטי.');
    reloadCompletedBatch(batchId,userId);
    return;
  }
  const items: FamilySplitItem[] = batch.items;
  const next = items.find(item => !['PAID', 'SETUP', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status));
  if (!next) throw new Error('לא נמצא מסלול להשלמת התשלום.');
  const summary = items.map(item => item.status === 'CANCELLED' ? `${item.memberName} — ${item.label}: הבקשה בוטלה באישור מנהל, ללא חיוב`
    : ['PAID', 'SETUP', 'EXISTING_RECURRING', 'ALREADY_PAID'].includes(item.status)
    ? `${item.memberName} — ${item.label}: כבר טופל, ללא חיוב נוסף כעת`
    : `${item.memberName} — ${item.label}: ₪${item.amount} ${item.recurring ? 'לכל חודש, 12 חיובים; המחיר לאחר ההנחה קבוע לכל הסדרה' : 'חד־פעמי'}${item.groupLines ? '\n' + item.groupLines.map(line => `  ${line.memberName} — ${line.label}: ₪${line.amount}${item.recurring ? ' לחודש' : ' חד־פעמי'}`).join('\n') : ''}`).join('\n');
  if (!window.confirm(`${batch.message}\n\n${summary}\n\nלהמשיך למסלול של ${next.memberName}: ${next.label}, ₪${next.amount}?`)) {
    // Only an entirely undispatched quote can be discarded. Already created
    // orders remain resumable; cancellation here never cancels Rivhit contracts.
    if (items.every(item => ['READY', 'EXISTING_RECURRING', 'ALREADY_PAID', 'CANCELLED'].includes(item.status))) await familySplitAction('cancel', batchId);
    return;
  }
  const checkout = await familySplitAction('create', batchId, { itemId: next.id, acknowledged: true });
  if (checkout.completed) { clearPendingRivhitPayment(); clearRivhitReturnParams(); reloadCompletedBatch(batchId,userId); return; }
  const pending: PendingRivhitPayment = { paymentReference: checkout.paymentReference, userId,
    membershipType: MembershipType.FAMILY_MEMBERSHIP, mode: 'PRIMARY', createdAt: new Date().toISOString(),
    familySplitBatchId: batchId, familySplitItemId: next.id };
  sessionStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(pending));
  navigateCheckout(checkout.url);
};

export const getPendingRivhitPayment = (): PendingRivhitPayment | null => {
  try {
    const raw = sessionStorage.getItem(PENDING_PAYMENT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const clearPendingRivhitPayment = () => sessionStorage.removeItem(PENDING_PAYMENT_KEY);

export interface RecoverableCheckout {
  id: string;
  kind: 'RECURRING' | 'FAMILY';
  label: string;
  amount?: number;
  createdAt?: string;
  pendingCount?: number;
  canRestart: boolean;
}

const checkoutRecovery = async (action: 'status' | 'check' | 'resume' | 'restart', orderId?: string, signal?: AbortSignal) => {
  if(STAGING_CONVERSATION_ENABLED) throw new Error('בדיקות ספק וסליקה חסומות בסביבת הצ׳אט. לא נוצר חיוב.');
  const response = await fetch(`${paymentApiBase()}/api/payments/rivhit/checkout-recovery`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, orderId, confirmUndispatched: action === 'restart' }), signal: approvalFetchSignal(signal)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const temporary = ['resume', 'check'].includes(action) && ['CONTINUATION_LIST_UNAVAILABLE', 'CONTINUATION_PROVIDER_UNAVAILABLE',
      'CONTINUATION_PROVIDER_STATUS', 'CONTINUATION_ACTIVE_SERIES', 'RIVHIT_UNAVAILABLE', 'RIVHIT_RECURRING_PENDING'].includes(result.reasonCode);
    throw Object.assign(new Error(result.message || 'בדיקת בקשת התשלום אינה זמינה כרגע. הבקשה נשמרה; לא נפתח חיוב נוסף.'),
      { code: temporary ? 'CHECKOUT_VERIFICATION_PENDING' : result.code, reasonCode: result.reasonCode, status: response.status });
  }
  return result;
};

export const listRecoverableCheckouts = async (signal?: AbortSignal): Promise<RecoverableCheckout[]> => {
  const result = await checkoutRecovery('status', undefined, signal);
  if (!Array.isArray(result.items) || result.items.some(item => !item || typeof item.id !== 'string'
    || !['RECURRING', 'FAMILY'].includes(item.kind) || typeof item.label !== 'string')) {
    throw new Error('לא התקבלה רשימת בקשות תקינה. אין לפתוח חיוב נוסף לפני בדיקה.');
  }
  return result.items;
};

export type CheckoutPreflight = { phase: 'READY' | 'COMPLETED' | 'NOT_SENT' | 'SAVED' | 'REVIEW_REQUIRED'; message?: string; synced?: boolean };
export const checkSavedCheckout = async (orderId: string, signal?: AbortSignal): Promise<CheckoutPreflight> => {
  const result = await retryPaymentApproval(() => checkoutRecovery('check', orderId, signal), { signal, delays: [2000, 5000] });
  if (!['READY', 'COMPLETED', 'NOT_SENT', 'SAVED', 'REVIEW_REQUIRED'].includes(result.phase)) throw new Error('לא התקבלה תשובה תקינה לבדיקת הבקשה. לא נפתח חיוב נוסף.');
  if (result.synced || result.phase === 'COMPLETED') window.dispatchEvent(new Event('baly:refresh-billing'));
  return result;
};

export const restartUndispatchedCheckout = async (orderId: string) => {
  const result = await checkoutRecovery('restart', orderId);
  window.dispatchEvent(new Event('baly:refresh-billing'));
  return result.message as string;
};

export const resumeSavedCheckout = async (orderId: string, userId: string, options: {
  signal?: AbortSignal; onRetry?: (attempt: number) => void;
} = {}) => {
  // This endpoint cannot create/GetUrl, even on retry or after a lost response.
  const result = await retryPaymentApproval(() => checkoutRecovery('resume', orderId, options.signal),
    { ...options, delays: [3000, 5000, 10000] });
  if (options.signal?.aborted) return;
  if (result.completed || result.released) {
    clearPendingRivhitPayment(); clearRivhitReturnParams();
    window.dispatchEvent(new Event('baly:refresh-billing'));
    window.alert(result.message || 'הבקשה סונכרנה. לא נפתח חיוב נוסף.');
    window.location.reload(); return;
  }
  const summary = result.resumeSummary;
  if (!result.resumed || !result.url || !result.paymentReference || !summary) throw new Error('לא התקבל קישור מאומת לבקשה המקורית. לא נפתח חיוב נוסף.');
  if (!window.confirm(`המשך הבקשה המקורית: ${summary.label}, ₪${summary.amount} לכל חודש, 12 חיובים. תוקף ההתקשרות עד ${summary.endsAt}.\nלא נפתחת הוראת קבע נוספת. המחיר וההנחה נשארים כפי שאושרו בבקשה המקורית. להמשיך?`)) return;
  const pending: PendingRivhitPayment = { paymentReference: result.paymentReference, userId,
    resumedAuthenticatedRegistration: summary.mode === 'REGISTRATION',
    membershipType: summary.membershipType, mode: summary.mode, createdAt: new Date().toISOString(),
    purchaseVariant: summary.purchaseVariant, familyMembersCount: summary.familyMembersCount,
    familyName: summary.familyName, familyBillingMode: summary.familyBillingMode,
    familyMemberPlans: result.familyMemberPlans, discountCode: summary.discountCode };
  sessionStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(pending));
  navigateCheckout(result.url);
};

export const verifyPendingRivhitPayment = async (pending: PendingRivhitPayment, signal?: AbortSignal): Promise<VerifiedRivhitPayment> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/verify`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentReference: pending.paymentReference }), signal: approvalFetchSignal(signal)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw Object.assign(new Error(result.message || 'לא ניתן לאמת את העסקה מול RIVHIT.'), { code: result.code, status: response.status });
  if (result.userId && result.userId !== pending.userId) throw new Error('התשלום אינו משויך למשתמש המחובר.');
  if (result.membershipType !== pending.membershipType) throw new Error('פרטי העסקה אינם תואמים למסלול שנבחר.');
  if (result.mode !== pending.mode) throw new Error('סוג העסקה אינו תואם לפעולה שנבחרה.');
  if ((result.purchaseVariant || undefined) !== pending.purchaseVariant) throw new Error('חבילת התשלום אינה תואמת לחבילה שנבחרה.');
  if ((result.familyMembersCount || undefined) !== pending.familyMembersCount) throw new Error('פרטי החבילה המשפחתית אינם תואמים לעסקה.');
  if ((result.familyBillingMode || undefined) !== pending.familyBillingMode) throw new Error('סוג החבילה המשפחתית אינו תואם לעסקה.');
  if (JSON.stringify(result.familyMemberPlans || undefined) !== JSON.stringify(pending.familyMemberPlans || undefined)) throw new Error('הרכב המסלולים המשפחתי אינו תואם לעסקה.');
  return result as VerifiedRivhitPayment;
};

export const wasTransactionProcessed = (transactionId: string) => {
  try {
    const processed: string[] = JSON.parse(localStorage.getItem(PROCESSED_TRANSACTIONS_KEY) || '[]');
    return processed.includes(transactionId);
  } catch {
    return false;
  }
};

export const markTransactionProcessed = (transactionId: string) => {
  let processed: string[] = [];
  try { processed = JSON.parse(localStorage.getItem(PROCESSED_TRANSACTIONS_KEY) || '[]'); } catch { /* empty */ }
  localStorage.setItem(PROCESSED_TRANSACTIONS_KEY, JSON.stringify([...new Set([transactionId, ...processed])].slice(0, 100)));
};

export const clearRivhitReturnParams = () => {
  const url = new URL(window.location.href);
  url.searchParams.delete('rivhit');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
};

const runAdminPaymentAction = async (path: string, body: Record<string, unknown>): Promise<Payment> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok || !result.payment) throw new Error(result.message || 'הפעולה מול רווחית נכשלה.');
  return result.payment as Payment;
};

export const refundRivhitPayment = (paymentId: string, reason: string) =>
  runAdminPaymentAction('refund', { paymentId, reason });
export const reconcileRivhitPayment = (paymentId: string) =>
  runAdminPaymentAction('reconcile', { paymentId });

export const syncRivhitRecurring = async (userId: string, saleId: string): Promise<string> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/recurring-sync`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, saleId })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || 'לא ניתן לאמת את ההוראה ברווחית. אין לבצע תשלום נוסף.');
  return result.message;
};

export interface RecurringSyncPreview {
  seriesId: string; userName: string; membershipType: string; planLabel: string; amount: number;
  successfulCharges: number; endsAt: string; lastChargeDate?: string; discountRecorded: boolean; discountCode: string | null; nextChargeDate: string | null;
}
export interface RecurringCheckoutItem {
  orderId: string; label: string; amount?: number; createdAt: string; stage: string; canRelease: boolean;
}
export const adminRecurringCheckout = async (userId: string, action: 'list' | 'inspect' | 'release' = 'list', orderId?: string, reason?: string): Promise<{ items?: RecurringCheckoutItem[]; message?: string }> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/recurring-checkouts`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, action, orderId, reason, confirmUndispatched: action === 'release' })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || 'הבקשה לא שוחררה. יש לבדוק מול רווחית לפני תשלום נוסף.');
  return result;
};
export const syncRivhitRecurringId = async (userId: string, recurringSaleId: string, confirmationKey?: string): Promise<{ message?: string; preview?: RecurringSyncPreview; confirmationKey?: string }> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/recurring-sync`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, recurringSaleId, action: confirmationKey ? 'confirm' : 'preview', confirmationKey })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || 'לא ניתן לאמת את הוראת הקבע. לא נוצר חיוב נוסף.');
  return result;
};

export interface StuckReleaseInput {
  action: 'preview' | 'confirm'; userId: string; orderId: string; checkedAt?: number; confirmationKey?: string;
  password?: string; reason?: string; providerReference?: string; oldPageUnusable?: boolean; noChargeOrInstruction?: boolean;
}
export const releaseStuckRecurringCheckout = async (input: StuckReleaseInput): Promise<{ message: string; checkedAt: number; confirmationKey: string }> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/stuck-checkout-release`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || 'הבקשה לא שוחררה; יש לבצע בירור מול רווחית.');
  return result;
};

export interface FamilyCreditRecoveryResult {
  diagnostic?: { code: string; stage: string };
  ok: boolean;
  state: 'NONE' | 'USED' | 'BLOCKED' | 'RELEASED' | 'RELEASABLE' | 'REVIEW_REQUIRED' | 'SYNCED' | 'EXISTING_PAGE';
  message: string;
  url?: string;
}

export const recoverFamilyPaymentCredit = async (paymentId: string, action: 'check' | 'release', reason: string): Promise<FamilyCreditRecoveryResult> => {
  const apiBase = paymentApiBase();
  if (!apiBase) throw new Error('שירות התשלום אינו זמין.');
  const response = await fetch(`${apiBase}/api/payments/rivhit/admin/family-credit-recovery`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentId, action, reason })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.message || 'לא ניתן לברר את מצב הקיזוז. אין לבצע תשלום נוסף.');
  return result;
};

export const cancelRivhitRecurring = (paymentId: string, reason: string, confirmFamilySeries = false) =>
  runAdminPaymentAction('cancel-recurring', { paymentId, reason, confirmFamilySeries });

export const updateRivhitRecurringAmount = (paymentId: string, amount: number, reason: string) =>
  runAdminPaymentAction('update-recurring', { paymentId, amount, reason });
