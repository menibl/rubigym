import {isCalendarMembership} from '../shared/membership-calendar.js';
const money=value=>`₪${Number(value).toFixed(2)}`;
const monthName=date=>new Intl.DateTimeFormat('he-IL',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${date.slice(0,7)}-01T12:00:00Z`));

// An actionable estimate, never a provider write or a claim that money was paid.
export function membershipBillingMessage(payload,user,event) {
  const freeze=event.kind==='FREEZE';
  const date=freeze ? event.record.startedAt:user.cancellationEffectiveDate;
  const label=freeze ? `הקפיא/ה את המנוי לחודש ${monthName(date)}. הזכאות להתאמה היא לחודש מלא, גם כשהחודש כבר התחיל.`
    : `ביקש/ה ביטול מנוי. תום ההודעה המוקדמת וכניסת הביטול לתוקף: ${date}. עד אז אין לעצור גבייה או גישה מכוח הודעה זו.`;
  const lines=[`${user.name} — ${label}`];
  const contracts=Object.entries(user.recurringMemberships || {}).filter(([type,c])=>isCalendarMembership(type) && !c.cancelledAt && ['ACTIVE','PENDING_FIRST_CHARGE'].includes(c.status) && c.endsAt>date);
  const bySeries=new Map();
  for(const [type,c] of contracts) {
    if(!Number.isFinite(c.amount) || c.amount<=0 || !c.seriesId)continue;
    const group=bySeries.get(c.seriesId) || {base:c.groupAmount || c.amount,own:0,types:[]};
    group.own+=c.amount;group.types.push(type);bySeries.set(c.seriesId,group);
  }
  for(const [seriesId,group] of bySeries) {
    const allocations=(payload.users || []).flatMap(member=>Object.entries(member.recurringMemberships || {})
      .filter(([,c])=>c.seriesId===seriesId && !c.cancelledAt).map(([type,c])=>({member,type,amount:c.amount,base:c.groupAmount || c.amount})));
    const cents=value=>Math.round(Number(value)*100);
    const matched=allocations.length && allocations.every(a=>Number.isFinite(a.amount) && a.amount>0 && cents(a.base)===cents(group.base))
      && allocations.reduce((sum,a)=>sum+cents(a.amount),0)===cents(group.base);
    const names={OPEN_GYM:'Open Gym',GROUP_ANNUAL:'קבוצתי שנתי',GROUP_MONTHLY:'קבוצתי חודשי',CORE_GROUPS:'קבוצות',FAMILY_MEMBERSHIP:'משפחתי'};
    lines.push(`הוראה ${seriesId}; מסלולים: ${group.types.map(type=>names[type] || type).join(', ')}. חלק המתאמן לאחר הנחות: ${money(group.own)} לחודש; סכום ההוראה הקיים: ${money(group.base)}.`);
    if(!matched){lines.push('לא ניתן לחשב סכום חדש מאומת: חסר או לא תואם פירוט המשתתפים בהוראה. נדרשת בדיקת מנהל; אין להניח שכל החיוב שייך למתאמן.');continue;}
    const affected=allocations.filter(a=>a.member.id===user.id || a.member.cancellationEffectiveDate && a.member.cancellationEffectiveDate<=date
      || (a.member.membershipFreezes || []).some(f=>!f.cancelledAt && f.startedAt<=date && date<f.endsAtExclusive));
    const remaining=Math.max(0,cents(group.base)-affected.reduce((sum,a)=>sum+cents(a.amount),0))/100;
    lines.push(`נדרש טיפול מנהל מול רווחית: סכום חודשי מוצע ${money(remaining)} במקום ${money(group.base)}, לפי תמונת המצב במועד הבקשה (כולל הקפאות וביטולים חופפים; כל חלק נספר פעם אחת).`);
    if(remaining===0)lines.push('סכום מוצע 0 פירושו דחיית/הפסקת גבייה לתקופה הרלוונטית — לא יצירת עסקת אפס או ביטול אוטומטי של הוראה משותפת.');
    if(freeze)lines.push(`מתום ההקפאה (${event.record.endsAtExclusive}) יש לבדוק ולהחזיר את הסכום בהתאם למנויים הפעילים אז; אין להחזיר חיוב של בן משפחה שביטל או עדיין מוקפא.`);
  }
  if(!bySeries.size)lines.push('לא תועדה הוראת קבע פעילה וסכום הניתנים לשיוך ודאי. יש לבדוק תשלום מראש/ידני ואת ההחזר או הארכת התוקף; אין להמציא סכום הוראה.');
  if(freeze)lines.push('אם חודש ההקפאה כבר שולם ואומת: נדרש קיזוז מלא של חלק המתאמן מחיוב עתידי, ולא הפחתה של תשלום שכבר נגבה. אם לא נגבה: נדרשת דחיית החיוב, ללא זיכוי על כסף שלא נגבה. אין לתת גם החזר וגם קיזוז לאותה תקופה.');
  else lines.push('הסכום המוצע הוא לחודש מלא לאחר כניסת הביטול לתוקף. אם התוקף מסתיים באמצע מחזור חיוב, יש לבדוק את התקופה והחיובים בפועל לפני שינוי; לא חושב כאן זיכוי יחסי אוטומטי.');
  lines.push('לא שונתה הוראת הקבע ולא בוצעו זיכוי/החזר/חיוב. לפני ביצוע יש לבדוק מצב עדכני ורווחית. שינוי סכום דורש התאמה גם באימות הקבלות באפליקציה; אין לבטל את ההוראה המשפחתית כולה.');
  return lines.join('\n');
}
