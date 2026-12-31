import React, {useMemo,useState} from 'react';
import {ContractAudit,auditLabels} from './ContractAudit';
import type {Payment,User} from '../types';
import {clubDate} from '../../shared/membership-calendar.js';
import {reportRows,monthReport,receipts} from '../../shared/club-report.js';

const money = (n:number) => (n/100).toLocaleString('he-IL',{style:'currency',currency:'ILS'});
const date = (d?:string|null) => d ? d.split('-').reverse().join('/') : '—';
const labels: Record<string,string> = {ACTIVE:'פעילה',PENDING:'ממתינה לחיוב ראשון',FAILED:'כשל חיוב',NONE:'לא רשומה',ENDED:'הסתיימה',UNKNOWN:'לבירור',CANCELLED:'בוטלה'};
const panel = 'rounded-2xl bg-slate-950 text-slate-100 p-4 space-y-4 border border-slate-700';
type Props = {users:User[];payments:Payment[];plans?:{id:string;label:string}[];manager?:boolean;onEdit?:(user:User)=>void};

export function ClubReport({users,payments,plans,manager=false,onEdit,pendingMandateUsers=[]}:Props & {pendingMandateUsers?:string[]}) {
  const [filter,setFilter]=useState('all');
  const [audit,setAudit]=useState<Record<string,string[]>>({});
  const [query,setQuery]=useState('');
  const today=clubDate();
  const ledger=useMemo(()=>receipts(payments),[payments]);
  const rows=useMemo(()=>reportRows(users,ledger,today),[users,today,ledger]);
  const summary=(key:'personal'|'duo')=>{
    const buyers=rows.filter(r=>r.complete&&r[key].buyer);
    const total=buyers.reduce((n,r)=>n+r[key].quantity,0);
    const unknown=buyers.reduce((n,r)=>n+r[key].unknown,0);
    return total+' אימונים נרכשו'+(unknown?' · '+unknown+' רכישות ללא כמות':'');
  };
  const categories: [string,string,(r:typeof rows[number])=>boolean][]=[
    ['all','השלימו הרשמה',r=>r.complete],['incomplete','התחילו ולא סיימו',r=>!r.complete],
    ['open','Open Gym',r=>r.types.some(t=>['OPEN_GYM','OPEN_GYM_WITH_PLAN','OPEN_MONTHLY','OPEN_ANNUAL','OPEN_PUNCH_CARD'].includes(t))],
    ['group','קבוצתי',r=>r.types.some(t=>['CORE_GROUPS','GROUP_MONTHLY','GROUP_ANNUAL','DEDICATED_GROUP_HALF_YEAR'].includes(t))],
    ['once','נוער פעם בשבוע',r=>r.types.includes('YOUTH_ONCE_WEEKLY')],
    ['twice','נוער פעמיים בשבוע',r=>r.types.includes('YOUTH_TWICE_WEEKLY')],
    ['personal','רוכשי אימון אישי',r=>r.personal.buyer],['duo','רוכשי אימון זוגי',r=>r.duo.buyer],
    ['active','הוראת קבע פעילה',r=>r.active],
    ['unpaid','לבדיקת הסדרת תשלום',r=>r.unpaid],
    ['unverified','חסר תיעוד אישור הוראה',r=>r.unverified],
    ['requests','בקשות ללא מזהה הוראה',r=>pendingMandateUsers.includes(r.user.id)],
    ...Object.entries(auditLabels).filter(()=>Object.keys(audit).length>0).map(([key,title]):[string,string,(r:typeof rows[number])=>boolean]=>[key,title,r=>audit[r.user.id]?.includes(key)??false]),
    ['expired','פג תוקף ללא הוראה פעילה',r=>r.expired&&!r.active],
    ['failed','כשל חיוב',r=>r.failed],['pending','ממתינים לחיוב ראשון',r=>r.pending],
    ['frozen','מוקפאים',r=>r.frozen],['cancelled','בוטלו',r=>r.cancelled],
    ['review','לבירור',r=>r.review],
    ['audit','פעילים עם תאריך פרופיל שעבר',r=>r.user.membershipStatus==='ACTIVE'&&!!r.recorded&&(r.recorded<today||(r.recorded===today&&!!r.user.membershipExpiryExclusive))],
  ];
  const selected=categories.find(([key])=>key===filter)!;
  const matches=(key:string,match:typeof selected[2])=>rows.filter(r=>(key==='incomplete'||r.complete)&&match(r));
  const shown=matches(filter,selected[2]).filter(r=>String(r.user.name||'').toLowerCase().includes(query.trim().toLowerCase()));
  return <section dir="rtl" className={panel}>
    <h2 className="text-xl font-black text-amber-300">מצב המתאמנים · {date(today)}</h2>
    {manager&&<ContractAudit onResults={data=>{setAudit(data);if(!Object.keys(data).length)setFilter('all');}}/>}
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{categories.map(([key,title,match])=>
      <button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setQuery('');}}
        className={'rounded-xl p-3 text-right text-sm '+(filter===key?'bg-amber-300 text-slate-950':'bg-slate-800 text-white')}>
        <strong className="block text-2xl">{matches(key,match).length}</strong>{title}
        {(key==='personal'||key==='duo')&&<span className="block font-bold">{summary(key)}</span>}</button>)}</div>
    <p className="text-sm">לפי מסלולים משויכים, כולל משניים. רכישות אישיות וזוגיות לפי קבלות ששולמו, לא לפי יתרה. המתנה לחיוב ראשון אינה דחיית הוראה. חסר תיעוד אינו הוכחת חוב.</p>
    <p className="text-sm text-slate-300">הקטגוריות עשויות לחפוף. פג תוקף נספר כשכל המסלולים המשויכים הסתיימו. תאריך הפרופיל עשוי לציין חודש חיוב בלבד. תשלומים נספרים למשלם בלבד, ללא החזרים ובדיקות.</p>
    <input type="search" aria-label="חיפוש מתאמן" placeholder="חיפוש לפי שם" value={query} onChange={e=>setQuery(e.target.value)} className="w-full rounded-xl bg-slate-800 p-3 text-white"/>
    <h3 aria-live="polite">{selected[1]} · {shown.length}</h3>
    <div className="overflow-x-auto"><table className="w-full text-right text-sm">
      <thead className="text-amber-200"><tr>{['מתאמן וסטטוס','מסלול ותוקף','הוראת קבע וסיום','תאריך פרופיל','תשלומים ואחרון'].map(t=><th className="p-2" key={t}>{t}</th>)}</tr></thead>
      <tbody>{shown.map(r=><tr key={r.user.id} className="border-t border-slate-700 align-top">
        <td className="p-2">{manager&&onEdit?<button type="button" className="text-amber-200 underline font-bold py-2" onClick={()=>onEdit(r.user)}>{r.user.name||r.user.phone||'עריכת מתאמן'}</button>:<b>{r.user.name||'טרם הוזן שם'}</b>}
          <div>{!r.complete?'הרשמה חלקית':r.cancelled?'מבוטל':r.frozen?'מוקפא':r.failed?'כשל חיוב':r.expired?'פג תוקף':r.review?'לבירור':r.user.membershipStatus==='ACTIVE'?'פעיל':'לבדיקה'}</div>
          {(filter==='duo'||filter==='personal')&&<div>{r[filter].quantity} אימונים {r[filter].unknown>0?'· חסרה כמות ברכישה':''}</div>}</td>
        <td className="p-2">{r.plans.map(p=><div key={p.type}>{plans?.find(v=>v.id===p.type)?.label||p.type} · {date(p.expiry)}{p.exclusive?' (לא כולל)':''}</div>)}</td>
        <td className="p-2">{audit[r.user.id]?.map((s,i)=><div className="text-amber-200" key={i}>{auditLabels[s]}</div>)}{r.plans.map(p=><div key={p.type}>{labels[p.recurring]} {date(p.end)}
          {p.paidUntil&&<div>שולם עד {date(p.paidUntil)} (לא כולל)</div>}
          {p.checkBilling&&<b className="text-amber-200">נדרש בירור סנכרון חיוב</b>}</div>)}</td>
        <td className="p-2">{date(r.recorded)}</td><td className="p-2">{r.count} · {date(r.last)}{manager&&<div>{money(r.total)}</div>}</td>
      </tr>)}</tbody></table></div>
    {!shown.length&&<p>לא נמצאו מתאמנים בחתך הנבחר.</p>}
  </section>;
}

export function MonthlyReceipts({payments}:{payments:Payment[]}) {
  const [actual,setActual]=useState('');
  const rows=useMemo(()=>receipts(payments),[payments]);
  const months=monthReport(rows);
  const missing=rows.filter(p=>!p.date||(p.refunded&&!p.refundDate)).length;
  return <section className={panel} dir="rtl">
    <h2 className="text-xl font-black text-amber-300">תקבולים לפי חודש</h2>
    <div className="grid gap-3 md:grid-cols-2">{months.map((m,i)=><div key={m.period} className="rounded-xl bg-slate-800 p-4 space-y-2">
      <h3>{i?'החודש עד היום':'החודש הקודם'} · {m.period}</h3>
      <strong className="text-2xl text-amber-200">{money(m.net)} נטו</strong>
      <p>{m.count} תשלומים · {money(m.gross)} ברוטו · החזרים {money(m.refunds)}</p>
      <p>רווחית נטו {money(m.providerNet)} · יתר התקבולים נטו {money(m.net-m.providerNet)}</p>
      <details><summary className="cursor-pointer">פירוט תנועות ({m.entries.length})</summary>
        {m.entries.map((e,j)=><div className="border-t border-slate-600 py-2" key={j}>{date(e.day)} · {e.name} · {e.provider?'רווחית':'אחר'} · {money(e.value)}</div>)}</details>
    </div>)}</div>
    <label className="block">סכום שהתקבל בפועל בחודש הקודם (₪, להשוואה בלבד)
      <input type="number" step="0.01" inputMode="decimal" className="block mt-2 rounded-lg bg-slate-800 p-3 w-full" value={actual} onChange={e=>setActual(e.target.value)}/></label>
    {actual!==''&&Number.isFinite(Number(actual))&&<output className="block font-bold">הפרש בפועל פחות נטו במערכת: {money(Math.round(Number(actual)*100)-months[0].net)}</output>}
    <p className="text-sm text-slate-300">לפי מועד העסקה וההחזר בישראל, ללא בדיקות ועסקאות ממתינות. לפני עמלות והפרשי מועדי הפקדה. אין חיבור לבנק והסכום שהוזן לא נשמר.</p>
    {!!missing&&<p className="text-amber-200">בכל היומן יש {missing} עסקאות עם תאריך חסר. תנועות ללא תאריך לא נכללו בסיכום.</p>}
  </section>;
}
