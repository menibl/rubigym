import React, {useEffect, useRef, useState} from 'react';
import {recurringCardUpdateOptions, recurringCardUpdate, type CardUpdateInstruction, type CardUpdateResult} from '../data/rivhitPayments';
import {MEMBERSHIP_TYPE_LABELS, type MembershipType} from '../types';

export function CardUpdateScope({instruction}: {instruction: CardUpdateInstruction}) {
  return <>
    <strong>הכרטיס החדש יחול על כל המסלולים בהוראה זו:</strong>
    <ul>{instruction.members.map((member, index) => <li key={`${member.userId}-${index}`}>{member.name} — {MEMBERSHIP_TYPE_LABELS[member.type as MembershipType]?.label || member.type} · ₪{member.amount.toFixed(2)}</li>)}</ul>
    <p>הסכום, מועדי החיוב והמנויים לא ישתנו. חיוב שנכשל לא מסומן כשולם עקב החלפת הכרטיס.</p>
  </>;
}

// No card input, PAN, expiry or token ever enters the application. This control
// is for the authenticated payer only; the server independently reauthorizes.
export function RecurringCardUpdate({userId}: {userId: string}) {
  const [instructions, setInstructions] = useState<CardUpdateInstruction[]>([]);
  const [selected, setSelected] = useState<CardUpdateInstruction | null>(null);
  const [pending, setPending] = useState<{seriesId: string; workflowId: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const submitted = useRef(false);
  const storageKey = `baly_card_update:${userId}`;
  const complete = async (item: {seriesId: string; workflowId: string}) => {
    if (submitted.current) return;
    submitted.current = true; setBusy(true); setMessage('בודק את עדכון הכרטיס מול רווחית — ללא חיוב…');
    try {
      const result = await recurringCardUpdate('complete', item);
      if (result.stage !== 'CONFIRMED') throw new Error('עדכון הכרטיס עדיין בבדיקה. לא נשלח חיוב חוזר.');
      setMessage(`הכרטיס עודכן בהוראה הקיימת${result.last4 ? ` (מסתיים ב־${result.last4})` : ''}. חיובים שנכשלו לא שולמו בפעולה זו; הסדרתם נבדקת בנפרד.`);
      setPending(null); setSelected(null);
      try { sessionStorage.removeItem(storageKey); } catch { /* storage is optional */ }
      const url = new URL(window.location.href);
      url.searchParams.delete('card_update'); url.searchParams.delete('card_series');
      window.history.replaceState(null, '', url.href);
    } catch (error) { setMessage((error as Error).message); }
    finally { submitted.current = false; setBusy(false); }
  };
  useEffect(() => {
    let cancelled = false;
    recurringCardUpdateOptions().then(options => {
      if (cancelled || !options.enabled) return;
      setInstructions(options.instructions);
      const url = new URL(window.location.href);
      let saved: {seriesId: string; workflowId: string} | null = null;
      try { saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { /* no resume pointer */ }
      const seriesId = url.searchParams.get('card_series'), workflowId = url.searchParams.get('card_update');
      const pointer = seriesId && workflowId ? {seriesId, workflowId} : saved;
      if (pointer && options.instructions.some(item => item.seriesId === pointer.seriesId)) {
        setPending(pointer);
        if (seriesId && workflowId) void complete(pointer);
      }
    }).catch(() => { /* do not interrupt membership/payment rendering */ });
    return () => { cancelled = true; };
    // This effect belongs to the authenticated payer, not the selected plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);
  const start = async () => {
    if (!selected || submitted.current) return;
    submitted.current = true; setBusy(true); setMessage('פותח דף מאובטח לעדכון הכרטיס בלבד…');
    try {
      const result: CardUpdateResult = await recurringCardUpdate('start', {seriesId: selected.seriesId, confirmed: true});
      const pointer = {seriesId: selected.seriesId, workflowId: result.workflowId};
      setPending(pointer);
      try { sessionStorage.setItem(storageKey, JSON.stringify(pointer)); } catch { /* redirect also includes the opaque ids */ }
      if (result.stage !== 'PAGE_CREATED' || !result.url) throw new Error('בקשת העדכון כבר בבדיקה. אין לפתוח בקשה נוספת; יש לבדוק את ההשלמה או לפנות למנהל.');
      const target = new URL(result.url);
      if (target.protocol !== 'https:' || target.username || target.password) throw new Error('לא התקבל דף מאובטח מאומת.');
      window.location.assign(target.href);
    } catch (error) { setMessage((error as Error).message); }
    finally { submitted.current = false; setBusy(false); }
  };
  if (!instructions.length) return null;
  return <section dir="rtl" className="my-3 rounded-xl border border-amber-500/40 bg-slate-950 p-4 text-sm text-amber-100" aria-label="החלפת כרטיס להוראת קבע קיימת">
    <h3 className="font-bold">עדכון כרטיס להוראת קבע</h3>
    <p>החלפת כרטיס בלבד, באותה הוראה. אין חיוב כעת, אין הוראה נוספת ואין תשלום חוזר על חוב.</p>
    <div className="mt-2 flex flex-col gap-2">{instructions.map(item => <button key={item.seriesId} disabled={busy} onClick={() => {setSelected(item); setMessage('');}}
      className="rounded-lg border border-amber-400/50 p-3 text-right disabled:opacity-50">עדכון כרטיס — {Array.from(new Set(item.members.map(member => member.name))).join(', ')} · ₪{item.amount.toFixed(2)} להוראה</button>)}</div>
    {selected && <div className="mt-3 space-y-2 rounded-lg border border-amber-400 p-3">
      <CardUpdateScope instruction={selected} />
      <button disabled={busy} onClick={() => void start()} className="rounded-lg bg-amber-400 px-4 py-3 font-bold text-slate-950 disabled:opacity-50">מאשר/ת — מעבר לרווחית לעדכון כרטיס ללא חיוב</button>
      <button disabled={busy} onClick={() => setSelected(null)} className="mr-3 underline">ביטול</button>
    </div>}
    {pending && <button disabled={busy} className="mt-3 rounded-lg border border-amber-300 p-3 disabled:opacity-50" onClick={() => void complete(pending)}>בדיקת השלמת עדכון הכרטיס — ללא חיוב</button>}
    {message && <p role="status" className="mt-3">{message}</p>}
  </section>;
}
