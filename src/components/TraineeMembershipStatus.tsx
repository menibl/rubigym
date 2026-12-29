import React from 'react';
import {membershipFrozenOn} from '../../shared/freeze-access.js';
import { clubDate, membershipExpired } from '../../shared/membership-calendar.js';
import { validReminderDate } from '../../shared/payment-reminder-policy.js';
import { type User, MembershipStatus } from '../types';

export function membershipStatusLabel(user: User, today = clubDate()) {
  if (user.cancellationEffectiveDate && user.cancellationEffectiveDate <= today) return 'המנוי בוטל';
  if (membershipFrozenOn(user,today)) return 'המנוי מוקפא';
  if (user.registrationIncomplete) return 'בתהליך הרשמה — חסרים פרטים';
  const recurring = user.recurringMemberships?.[user.membershipType];
  if (recurring?.status === 'PAYMENT_FAILED') return 'המסלול הראשי הושהה — כשל חיוב מאומת';
  if (recurring?.status === 'PENDING_FIRST_CHARGE' && recurring.endsAt > today) return 'מנוי פעיל — ממתין לאישור החיוב הראשון';
  if (!validReminderDate(user.membershipExpiry) && !(recurring?.status==='ACTIVE' && validReminderDate(recurring.endsAt) && recurring.endsAt>today)) return 'תוקף מנוי לא הוגדר';
  if (membershipExpired(user, today) || user.membershipStatus === MembershipStatus.EXPIRED) return 'תוקף המנוי פג';
  if (user.offlinePaymentApproved) return 'אישור חריג מנהל — בתוקף';
  if (user.registrationPaymentPending || user.familyPaymentPending || user.membershipStatus === MembershipStatus.DEBT) return 'ממתין להסדרת תשלום';
  return user.membershipStatus === MembershipStatus.ACTIVE ? 'מנוי פעיל לפי הגדרת המערכת' : 'סטטוס מנוי לא הוגדר';
}

export function MembershipDates({user}:{user:User}) {
  const contract=user.recurringMemberships?.[user.membershipType];
  if(!contract)return <span>תוקף המנוי: <bdi>{validReminderDate(user.membershipExpiry)?user.membershipExpiry:'לא הוגדר'}</bdi>{user.membershipExpiryExclusive && validReminderDate(user.membershipExpiry) ? ' (מסתיים בתחילת התאריך)' : ''}</span>;
  return <span className="block">
    <strong className="block">{contract.cancelledAt || contract.status==='PAYMENT_FAILED' ? 'סיום התקשרות' : 'תוקף המנוי לפי הוראת הקבע'}: <bdi>{validReminderDate(contract.endsAt)?contract.endsAt.split('-').reverse().join('/'):'לא הוגדר'}</bdi>{validReminderDate(contract.endsAt)&&' (לא כולל)'}</strong>
    {validReminderDate(contract.paidUntil) && <span className="block">תשלום מאומת עד <bdi>{contract.paidUntil}</bdi> (לא כולל)</span>}
    {contract.cancelledAt ? 'הוראת הקבע בוטלה' : contract.status==='PAYMENT_FAILED' ? 'החיוב נכשל' :
      contract.status==='PENDING_FIRST_CHARGE' && <span className="block">ממתין לאימות החיוב הראשון ברווחית</span>}
  </span>;
}

export function TraineeMembershipStatus({ user }: { user: User }) {
  const label = membershipStatusLabel(user);
  return <div className="space-y-1 text-xs leading-5" aria-label={`מצב המנוי של ${user.name}`}>
    <p className="font-bold">{label}</p>
    <MembershipDates user={user}/>
    {user.membershipExpiryManualOverride && <p>התוקף נערך ידנית על ידי המנהל — אינו הוכחת תשלום.</p>}
    {user.offlinePaymentApproved && <p className="font-bold text-amber-200">אישור חריג מנהל — אינו מעיד כשלעצמו על תשלום במזומן או באשראי.</p>}
    {(user.registrationPaymentPending || user.familyPaymentPending) && !user.offlinePaymentApproved && <p>ממתין להשלמת תשלום</p>}
    {membershipFrozenOn(user,clubDate()) && <p>הקפאה עד: {user.membershipFrozenUntil || 'ללא תאריך סיום מוגדר'}</p>}
    {user.paymentReminderExempt && <p>לא משלם — תזכורות תשלום כבויות (לא מעניק גישה למועדון)</p>}
  </div>;
}
