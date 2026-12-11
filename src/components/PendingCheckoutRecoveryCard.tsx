import React from 'react';
import type { RecoverableCheckout } from '../data/rivhitPayments';

export function PendingCheckoutRecoveryCard({ items, checks, busy, message, onContinue, onRestart, onRefresh }: {
  items: RecoverableCheckout[];
  checks: Record<string, { phase: string; message?: string }>;
  busy: boolean;
  message: string;
  onContinue: (item: RecoverableCheckout) => void;
  onRestart: (item: RecoverableCheckout) => void;
  onRefresh: () => void;
}) {
  return <section className="space-y-3 rounded-2xl border border-amber-400/50 bg-slate-950 p-3 text-slate-100" dir="rtl" aria-label="המשך תשלום שלא הושלם">
    {items.map(item => <div key={`${item.kind}-${item.id}`} className="min-w-0 space-y-2">
      {checks[item.id]?.phase !== 'COMPLETED'
        ? <button type="button" disabled={busy} aria-label={`השלמת תשלום — ${item.label}`} className="min-h-14 w-full rounded-xl bg-amber-300 px-4 py-3 text-lg font-bold text-slate-950 disabled:opacity-50" onClick={() => onContinue(item)}>{busy ? 'בודקים…' : 'השלמת תשלום'}</button>
        : <p role="status" className="font-bold text-amber-200">התשלום אושר — אין צורך לשלם שוב</p>}
      <details className="rounded-xl border border-slate-600 p-3">
        <summary className="min-h-6 cursor-pointer text-sm text-amber-200">פרטים נוספים{items.length > 1 ? ` — ${item.label}` : ''}</summary>
        <div className="mt-3 space-y-3 text-sm leading-6">
          <strong className="block">{item.label}</strong>
          {item.amount !== undefined && <p>סכום הבקשה המקורית: ₪{item.amount} לחודש</p>}
          <p>אפשר להמשיך את הבקשה שנשמרה בחשבון, גם ממכשיר אחר. פתיחת הדף אינה אישור תשלום. לא ניצור הוראת קבע נוספת במקום בקשה שעדיין נבדקת.</p>
          <p>נבדוק אוטומטית מול רווחית. אין צורך בסנכרון ידני של המאמן. המעבר לדף הסליקה יתבצע רק בלחיצה שלך.</p>
          <p>{checks[item.id]?.message || ({ CHECKING: 'בודקים אוטומטית את הבקשה מול רווחית…', READY: 'אפשר להמשיך בדף המקורי. טרם אושר תשלום.', COMPLETED: 'הבקשה כבר אושרה וסונכרנה. לא נדרש תשלום נוסף לבקשה זו.', NOT_SENT: 'הבחירה נשמרה; טרם נשלחה בקשת תשלום.', SAVED: 'דף התשלום הקיים נשמר. אין בכך אישור שהתשלום הושלם.', REVIEW_REQUIRED: 'הבדיקה טרם הושלמה. הבקשה נשמרה; אפשר לנסות שוב ללא פתיחת חיוב נוסף.' }[checks[item.id]?.phase || 'CHECKING'])}</p>
          {item.canRestart && checks[item.id]?.phase !== 'COMPLETED' && <button type="button" disabled={busy} className="min-h-11 rounded-xl border border-slate-400 px-4 py-2 disabled:opacity-50" onClick={() => onRestart(item)}>שחרור בקשה שלא נשלחה ובחירה מחדש</button>}
          <button type="button" disabled={busy} className="min-h-11 underline underline-offset-4 disabled:opacity-50" onClick={onRefresh}>רענון בדיקת בקשות</button>
        </div>
      </details>
    </div>)}
    {message && <p role="status" className="text-sm leading-6 text-amber-100">{message}</p>}
    {!items.length && <button type="button" disabled={busy} className="min-h-11 underline underline-offset-4 disabled:opacity-50" onClick={onRefresh}>רענון בדיקת בקשות</button>}
  </section>;
}
