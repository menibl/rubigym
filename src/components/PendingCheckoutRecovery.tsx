import React, { useEffect, useRef, useState } from 'react';
import { isPagesDemoMode } from '../data/appMode';
import { onPaymentPageReturn } from '../data/paymentPageReturn';
import { continueFamilySplitPayment, listRecoverableCheckouts, checkSavedCheckout, restartUndispatchedCheckout, resumeSavedCheckout, type RecoverableCheckout, type CheckoutPreflight } from '../data/rivhitPayments';
import { checkCheckoutReturns } from '../data/checkoutReturnChecks';
import { PendingCheckoutRecoveryCard } from './PendingCheckoutRecoveryCard';

export function PendingCheckoutRecovery({ userId }: { userId: string }) {
  const [items, setItems] = useState<RecoverableCheckout[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const actionController = useRef<AbortController | null>(null);
  const autoController = useRef<AbortController | null>(null);
  const lastReturnCheck = useRef(0);
  const [checks, setChecks] = useState<Record<string, { phase: string; message?: string }>>({});
  useEffect(() => onPaymentPageReturn(() => { actionController.current?.abort(); setBusy(false); setMessage(''); setRefresh(value => value + 1); }), []);
  useEffect(() => () => actionController.current?.abort(), [userId]);
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastReturnCheck.current < 20_000 || actionController.current && !actionController.current.signal.aborted) return;
      setRefresh(value => value + 1);
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [userId]);
  useEffect(() => {
    if (isPagesDemoMode()) return;
    const controller = new AbortController();
    autoController.current = controller;
    lastReturnCheck.current = Date.now();
    setItems([]);
    setChecks({});
    listRecoverableCheckouts(controller.signal).then(async result => {
      if (controller.signal.aborted) return;
      setItems(result);
      setChecks(Object.fromEntries(result.map((item, index) => [item.id, index < 20 ? { phase: 'CHECKING' }
        : { phase: 'SAVED', message: 'הבקשה נשמרה. אפשר ללחוץ להמשך ובדיקה של הדף המקורי.' }])));
      await checkCheckoutReturns(result, controller.signal, checkSavedCheckout, (item, value, error) => {
        const checked = value as CheckoutPreflight | undefined;
        setChecks(previous => ({ ...previous, [item.id]: error ? { phase: 'REVIEW_REQUIRED', message: (error as Error).message } : checked! }));
      });
    })
      .catch(() => { if (!controller.signal.aborted) setMessage('בדיקת בקשות קודמות אינה זמינה כרגע. אם יצאת מדף תשלום, נסה שוב את בדיקת הבקשה לפני פתיחת תשלום נוסף.'); });
    return () => controller.abort();
  }, [userId, refresh]);
  if (isPagesDemoMode() || (!items.length && !message)) return null;
  const act = async (item: RecoverableCheckout, restart = false) => {
    if (busy) return;
    if (restart && !window.confirm('הפעולה תשחרר רק בקשה שהשרת אימת שלא נשלחה כלל לרווחית. לאחר מכן אפשר לבחור מסלול מחדש. להמשיך?')) return;
    autoController.current?.abort();
    const controller = new AbortController();
    actionController.current = controller;
    setBusy(true); setMessage('בודקים את הבקשה. אין לפתוח תשלום נוסף בזמן הבדיקה.');
    try {
      if (restart) setMessage(await restartUndispatchedCheckout(item.id));
      else if (item.kind === 'FAMILY') {
        await continueFamilySplitPayment(item.id, userId, undefined, { signal: controller.signal });
        if (!controller.signal.aborted) setMessage('הבחירה נשמרה. אפשר להמשיך את התשלום מאוחר יותר.');
      } else {
        await resumeSavedCheckout(item.id, userId, { signal: controller.signal,
          onRetry: attempt => setMessage(`רווחית עדיין לא זמינה. בדיקה חוזרת ${attempt}/3 — הבקשה נשמרה ולא נפתח חיוב נוסף.`) });
        if (!controller.signal.aborted) setMessage('הבקשה נשמרה להמשך. לא נפתח תשלום נוסף.');
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'לא ניתן לבדוק כרגע. הבקשה נשמרה; אין לפתוח חיוב נוסף.');
    } finally {
      if (!controller.signal.aborted) { actionController.current = null; setBusy(false); setRefresh(value => value + 1); }
    }
  };
  return <PendingCheckoutRecoveryCard items={items} checks={checks} busy={busy} message={message}
    onContinue={item => void act(item)} onRestart={item => void act(item, true)}
    onRefresh={() => { setMessage(''); setRefresh(value => value + 1); }} />;
}
