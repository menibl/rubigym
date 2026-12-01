import React from 'react';
import { clubDate } from '../../shared/membership-calendar.js';
import { type User, type MembershipPlanConfig, MembershipType, MEMBERSHIP_TYPE_LABELS } from '../types';

export function RecurringMembershipNotice({ user, plans = [] }: { user: User; plans?: MembershipPlanConfig[] }) {
  return <span className="block space-y-2 text-right text-xs leading-5" aria-label="מצב הוראות הקבע">
    {Object.entries(user.recurringMemberships || {}).map(([type, contract]) => <span key={type} className={`block rounded-lg border p-2 ${contract.status === 'PAYMENT_FAILED' ? 'border-rose-500 bg-rose-950 text-rose-100' : 'border-amber-600 bg-slate-950 text-amber-100'}`}>
      <strong className="block">{plans.find(plan => plan.id === type)?.label || MEMBERSHIP_TYPE_LABELS[type as MembershipType]?.label || type}</strong>
      {contract.billingIssue && <span role="status" className="block rounded-lg border border-rose-500 bg-rose-950 p-2 text-rose-100">דווח ניסיון חיוב שלא אושר ברווחית: <bdi>{contract.billingIssue.attemptedAt}</bdi> · קוד {contract.billingIssue.code}. סכום ההוראה כולה: ₪{contract.billingIssue.seriesAmount}. יש להסדיר אמצעי תשלום מול המועדון. זה אינו אישור לתשלום או לחיוב נוסף; סיבת ״כרטיס חסום״ אינה מוסקת ללא אימות.</span>}
      <span className="block">{contract.status === 'PAYMENT_FAILED' ? 'תשלום נדחה — המסלול הושהה בעקבות כשל חיוב מאומת ברווחית. יש לפנות למנהל להסדרת התשלום.' : contract.endsAt <= clubDate() ? 'תקופת הוראת הקבע הסתיימה — יש להסדיר חידוש באישור המשתמש.' : contract.status === 'PENDING_FIRST_CHARGE' ? 'המנוי פעיל — ממתין לאישור רווחית לחיוב הראשון. טרם נרשם תשלום שהושלם.' : 'הוראת קבע פעילה — חיוב אומת ברווחית.'}</span>
      <span className="block">סכום קבוע לכל חיוב: ₪{contract.amount} · 12 חיובים · ללא חידוש אוטומטי לשנה נוספת</span>
      {contract.groupSize && <span className="block">הסכום לעיל הוא החלק המשויך למסלול זה. הוראה משפחתית מאוחדת: ₪{contract.groupAmount} לכל חודש בסך הכול. הקפאה באפליקציה אינה מפחיתה את החיוב; שינוי מחייב טיפול מנהל מול רווחית. ביטול ההוראה מבטל אותה לכל המשתתפים.</span>}
      {contract.discountCode && <span className="block">קוד הנחה: {contract.discountCode} — ההנחה כלולה בסכום לכל תקופת הסדרה.</span>}
      {contract.recoveryDiscountUnknown && <span className="block">הסכום אומת מול רווחית; קוד ההנחה המקורי לא תועד בבקשת ההקמה הישנה.</span>}
      <span className="block">תוקף ההתקשרות: <bdi>{contract.endsAt}</bdi></span>
      {contract.paidUntil && <span className="block">תשלום מאומת לתקופה עד <bdi>{contract.paidUntil}</bdi> (לא כולל)</span>}
    </span>)}
  </span>;
}
