import React, { useEffect, useState } from 'react';
import { getBookingHistory, type BookingHistoryEvent } from '../data/clubServer';
import { readBookingAttempts } from '../data/bookingAttempt';
const labels: Record<string, string> = { REGISTERED: 'נרשם — אושר בשרת', WAITLISTED: 'ברשימת המתנה', CANCELLED: 'בוטלה הרשמה', CANCELLED_LATE: 'בוטלה הרשמה באיחור', REJECTED: 'ההרשמה לא אושרה', PENDING: 'ממתין לאישור שרת — עדיין אין אישור הרשמה', UNCONFIRMED: 'לא התקבל אישור שרת — אין אישור הרשמה', ACKNOWLEDGED: 'התקבלה תשובת שרת — יש לאמת ביומן השרת' };
export function BookingHistoryPanel({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false), [date, setDate] = useState('');
  const [events, setEvents] = useState<BookingHistoryEvent[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [next, setNext] = useState<{ at: string; id: string } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const known = new Set(events.map(event => event.requestId).filter(Boolean));
  const attempts = readBookingAttempts(undefined, userId).filter(event => !known.has(event.requestId) && (!date || event.date === date));
  const displayed = [...events, ...attempts].sort((a,b) => `${b.date} ${b.at || ''}`.localeCompare(`${a.date} ${a.at || ''}`));
  useEffect(() => { const refresh = () => setRefreshKey(value => value + 1); window.addEventListener('baly:booking-history', refresh); return () => window.removeEventListener('baly:booking-history', refresh); }, []);
  useEffect(() => {
    if (!open) return;
    let cancelled = false; setBusy(true); setError('');
    getBookingHistory({ userId, date }).then(result => { if (!cancelled) { setEvents(result.events); setNext(result.next); } })
      .catch(reason => { if (!cancelled) setError(reason.message); }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [open, userId, date, refreshKey]);
  const more = async () => {
    if (!next || busy) return; setBusy(true);
    try { const result = await getBookingHistory({ userId, date, before: next }); setEvents(current => [...new Map([...current, ...result.events].map(event => [event.id, event])).values()]); setNext(result.next); }
    catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  };
  return <section className="rounded-2xl border border-amber-400/40 bg-zinc-900 p-4 text-zinc-100" dir="rtl" aria-label="היסטוריית הרשמות">
    <button type="button" className="min-h-11 w-full text-right font-bold text-amber-300" aria-expanded={open} onClick={() => setOpen(value => !value)}>ההרשמות והביטולים שלי — כולל אימונים שהסתיימו {open ? '−' : '+'}</button>
    {open && <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2"><label>תאריך האימון<input aria-label="תאריך בהיסטוריית הרשמות" type="date" value={date} onChange={event => setDate(event.target.value)} className="ms-2 min-h-10 rounded-lg border border-zinc-600 bg-zinc-950 px-2" /></label><button type="button" className="rounded-lg border px-3" onClick={() => { setDate(''); setRefreshKey(v => v + 1); }}>רענון / כל התאריכים</button></div>
      <p className="text-xs text-zinc-400">ההיסטוריה אינה נעלמת לאחר שעת האימון. תיעוד ישן ללא שעת הרשמה מקורית מסומן במפורש.</p>
      {busy && <p role="status">טוען תיעוד מהשרת…</p>}{error && <p role="alert" className="text-red-300">{error} אין בכך אישור שההרשמה נשמרה.</p>}
      {!busy && !error && !displayed.length && <p>לא נמצא תיעוד הרשמה בתאריכים שנבחרו.</p>}
      <ol className="space-y-2">{displayed.map(event => <li key={event.id} className="rounded-xl border border-zinc-700 p-3">
        <strong>{event.title}</strong><p>מועד האימון: {event.date} · <span dir="ltr">{event.time}</span></p>
        <p className={event.status === 'REJECTED' ? 'text-red-300' : ['REGISTERED','WAITLISTED'].includes(event.status) ? 'text-emerald-300' : 'text-amber-300'}>{event.source === 'EXISTING_SNAPSHOT' && event.status === 'REGISTERED' ? 'רישום קיים בנתוני המועדון' : labels[event.status] || event.status}</p>
        {event.source === 'CLIENT_ATTEMPT' && <p className="text-xs text-amber-300">תיעוד מהמכשיר בלבד — אינו אסמכתה לרישום ב־DB.</p>}
        <p className="text-xs text-zinc-300">{event.at ? `מועד הפעולה: ${new Date(event.at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })}` : 'רישום קיים מתיעוד קודם — שעת ההרשמה המקורית אינה ידועה'}</p>
        {event.reason && <p className="text-sm">{event.reason}</p>}<p className="mt-1 break-all text-[10px] text-zinc-500">אסמכתה: {event.id}</p>
      </li>)}</ol>{next && <button type="button" disabled={busy} onClick={() => void more()} className="min-h-11 rounded-lg border px-4">תיעוד קודם</button>}
    </div>}
  </section>;
}
