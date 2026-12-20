import {bookingDemo,kinds,type Kind,type Request} from './bookings';
import {pilotAccess} from './access';
import { available, profiles, people, calculate, type Basket, sandbox, summary } from './demo';
const choices = document.querySelector('#choices')!;
const error = document.querySelector('#err')!;
let demo = sandbox();
function page(title: string) {
  const notice=document.querySelector('main > small');
  if(notice) notice.textContent='דמו של שיחה עם סוכן · ללא חיוב או הפעלת מנוי';
  document.querySelector('#question')!.textContent = title;
  error.textContent = '';
  choices.replaceChildren();
  window.scrollTo(0,0);
}
function text(message: string) {
  const p = document.createElement('p');
  p.textContent = message;
  choices.append(p);
}
function button(label: string, action: () => void) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => {
    try { action(); } catch (e) { error.textContent = (e as Error).message; error.scrollIntoView({block:'center'}); }
  };
  choices.append(b);
  return b;
}
const cart = new Map<string,Basket>();
let family = false;
let separate = false;
let discount = '';
function start() {
  demo = sandbox();
  cart.clear();
  family = separate = false;
  discount = '';
  page('שלום! מה תרצו לרכוש?');
  button('מנוי אישי ותוספות', () => edit(people[0]));
  button('שירותים בלבד · ללא מנוי', () => edit(people[0], true));
  button('מנוי משפחתי', () => { family = true; household(); });
  button('לתפריט הראשי', menu);
}
function household() {
  page('למי במשפחה נבחר מסלולים?');
  text('משפחת דמה · Open Gym של יובל כבר שולם החודש. אפשר לדלג על כל מי שלא רוכש.');
  for (const person of people) {
    const row = cart.get(person.id);
    button(row ? summary(calculate([row])).trim() + ' · עריכה' : person.name + ' · בחירת שירותים',
      () => edit(person));
  }
  button('סיום הבחירה וסיכום משפחתי', review).disabled = !cart.size;
  button('התחלה מחדש', start);
}
function edit(person: typeof people[number], extrasOnly = false) {
  page(person.name + ' · בחירת שירותים');
  const selected = cart.get(person.id);
  const fields: Array<{id:string; box:HTMLInputElement; qty?:HTMLInputElement}> = [];
  for (const category of ['PRIMARY','ADD_ON']) {
    if (category === 'PRIMARY' && extrasOnly) continue;
    text(category === 'PRIMARY' ? 'מנוי אחד לכל היותר · אפשר גם בלי' : 'שירותים לבחירה גם ללא מנוי');
    for (const plan of available(person).filter(p => p.category === category)) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selected?.ids.includes(plan.id) ?? false;
      const session = plan.priceUnit === 'SESSION';
      label.append(box, plan.label + ' · ₪' + plan.price +
        (session ? ' לאימון' : plan.recurring ? ' × 12' : ' חד־פעמי'));
      choices.append(label);
      const qty = session ? document.createElement('input') : undefined;
      if (qty) {
        qty.type = 'number';
        qty.min = '1';
        qty.max = '50';
        qty.value = String(selected?.quantities?.[plan.id] ?? 1);
        qty.setAttribute('aria-label', 'כמות · ' + plan.label);
        qty.hidden = !box.checked;
        choices.append(qty);
      }
      if (category === 'PRIMARY') box.name = 'primary';
      box.onchange = () => {
        if (qty) qty.hidden = !box.checked;
        if (box.name && box.checked) fields.forEach(f => {
          if (f.box !== box && f.box.name === box.name) f.box.checked = false;
        });
      };
      fields.push({ id:plan.id, box, qty });
    }
  }
  button(family ? 'שמירה וחזרה למשפחה' : 'הצגת סיכום', () => {
    const active = fields.filter(f => f.box.checked);
    if (!active.length) { error.textContent = 'בחרו לפחות שירות אחד'; return; }
    const row = {memberId:person.id, ids:active.map(f => f.id),
      quantities:Object.fromEntries(active.filter(f => f.qty).map(f => [f.id,Number(f.qty!.value)]))};
    try { calculate([row]); } catch (e) { error.textContent = (e as Error).message; return; }
    cart.set(person.id,row);
    if (family) household(); else review();
  });
  if (family && selected) button('ללא תשלום עבור ' + person.name, () => { cart.delete(person.id); household(); });
  button('חזרה', family ? household : start);
  choices.querySelector('button')!.className = 'continue';
}
function review() {
  page('סיכום לפני אישור');
  if (family) button(separate ? 'תשלום נפרד · מעבר למאוחד' : 'תשלום מאוחד · מעבר לנפרד',
    () => { separate = !separate; review(); });
  const code = document.createElement('input');
  code.value = discount;
  code.placeholder = 'קוד דמה: DEMO10';
  code.setAttribute('aria-label','קוד הנחה לדוגמה');
  code.maxLength = 12;
  const details = document.createElement('p');
  choices.append(code, details);
  let id = '';
  const proceed = button('אישור וקבלת קישור לתשלום מדומה', () => {
    demo.prepare(id, true);
    resume();
  });
  proceed.className = 'continue';
  button('שינוי בחירה', family ? household : () => edit(profiles.find(p=>cart.has(p.id))!));
  button('התחלה מחדש', start);
  function update() {
    proceed.disabled = true;
    details.textContent = error.textContent = '';
    try {
      const state = demo.preview([...cart.values()], discount = code.value, separate);
      id = state.id;
      details.textContent = summary(state.quote) + '\n\n' + state.quote.steps.map(s =>
        (s.description ? s.description + ' · ' : '') + (s.recurring ? 'חודשי × 12: ₪' : 'חד־פעמי: ₪') + s.amount).join('\n');
      proceed.disabled = !state.quote.steps.length;
      if (proceed.disabled) details.textContent += 'אין יתרה לתשלום';
    } catch { error.textContent = 'הקוד אינו תקין. נסו DEMO10 או מחקו את הקוד.'; }
  }
  code.oninput = update;
  update();
}
function resume() {
  const state = demo.status();
  if (state.status === 'DEMO_COMPLETE') {
    page('תרגול הרכישה הושלם');
    text('לא נגבה כסף ולא הופעל מנוי.');
  } else {
    page('הכנתי לכם קישור להדגמה');
    text(summary(state.quote));
    button('המשך לתשלום מדומה', () => {
      const { step, quote, id } = demo.status();
      const next = quote.steps[step];
      page('תשלום מדומה · שלב ' + (step + 1) + ' מתוך ' + quote.steps.length);
      text((next.description ? next.description + ' · ' : '') + (next.recurring ? 'הוראת קבע ל־12 חודשים · ₪' : 'תשלום חד־פעמי · ₪') + next.amount);
      button('הדמיית אישור התשלום', () => { demo.complete(id, step); resume(); });
      button('חזרה לסוכן ללא אישור', resume);
    });
  }
  button('התחלת רכישה חדשה', start);
  button('לתפריט הראשי', menu);
}

const calendar = bookingDemo();
type Booking = ReturnType<typeof calendar.view>['bookings'][number];
const members=['נועה · דמה','דניאל · דמה','גל · דמה'];
const access=pilotAccess(members);
function permissions(){
  page('הרשאות סוכנים · הדגמה מקומית');
  text('שינויים כאן מדמים הרשאת מנהל בלבד. חיבור אמיתי מחייב גם את אישור המתאמן.');
  for(const member of members){
    text(member);
    for(const agent of ['dot','claude']){
      const mode=access.get(member,agent)?.mode;
      button((agent==='dot'?'Dot':'Claude')+' · '+(mode==='book'?'קריאה והרשמה וביטול':mode==='read'?'קריאה בלבד':'מנותק'),()=>{
        page(member+' · '+agent);
        for(const [value,label] of [['read','קריאה בלבד'],['book','קריאה, הרשמה וביטול אימונים'],['off','ניתוק']]){
          button(label,()=>{access.set(member,agent,value);permissions();});
        }
        button('חזרה ללא שינוי',permissions);
      });
    }
  }
  button('ניתוק כל חיבורי הדמה',()=>{access.stop();permissions();});
  back();
}
function agents(){
  page('חיבור סוכן אישי');
  const notice=document.querySelector('main > small');
  if(notice) notice.textContent='הגדרת חיבור לחשבון האמיתי · למורשים בלבד';
  text('קריאה בלבד · המנוי שלי, ההרשמות שלי ולוח האימונים. נדרש אישור מהמועדון.');
  for(const [agent,label] of [['dot','ChatGPT / Dot'],['claude','Claude']]){
    button(label,()=>{
      page(label);
      if(notice) notice.textContent='הגדרת חיבור לחשבון האמיתי · למורשים בלבד';
      const origin=(window as Window & {balyStage?:string}).balyStage;
      const claude=agent==='claude';
      if(!origin) text('תצוגה מקדימה בלבד · שרת הבדיקות עדיין לא מחובר. אין להזין פרטי כניסה.');
      text(claude?'1. בחרו Connectors ← Add custom connector.':'1. בחרו Plugins ← Add custom MCP server. אם הותקן תוסף BALY Wellness · Staging, בחרו אותו ודלגו לשלב 3.');
      function copy(title:string,value:string){
        const field=document.createElement('input');
        field.readOnly=true;
        field.dir='ltr';
        field.value=value;
        field.setAttribute('aria-label',title);
        choices.append(field);
        const b=button('העתקת '+title,()=>{
          field.select();
          navigator.clipboard.writeText(value).then(()=>b.textContent='הועתק ✓',()=>b.textContent='העתיקו את הערך המסומן');
        });
        b.style.background='#dbb976';
        b.style.color='#161922';
      }
      if(origin) copy('כתובת השרת',origin+'/agents/shared-'+agent+'/mcp');
      text('2. בחרו OAuth ואז '+(claude?'Your own OAuth client':'User-Defined OAuth Client')+'. השאירו את הסוד ריק.');
      if(origin) copy('Client ID',claude?'baly-claude-pilot':'baly-chatgpt-pilot');
      if(!claude) text('Token endpoint auth method: none · Base scopes: baly.read');
      text('3. לאחר הפעלת השירות במועדון לחצו Connect, היכנסו לחשבון שלכם באתר BALY ואשרו קריאה בלבד ל־15 דקות.');
      if(origin){
        const a=document.createElement('a');
        a.href=claude?'https://claude.ai/':'https://chatgpt.com/';
        a.target='_blank';a.rel='noopener noreferrer';a.style.color='#dbb976';
        a.textContent='פתיחת '+label;
        choices.append(a);
      }
      text('בדיקה בשיחה חדשה: ״מה המנוי שלי ולאילו אימונים אני רשום?״');
      button('בחירת סוכן אחר',agents);
      back();
    });
  }
  back();
}
function menu() {
  page('איך אפשר לעזור?');
  button('חיבור סוכן אישי',agents);
  button('ניהול הרשאות · Dot ו־Claude',permissions);
  button('הרשמה לאימון', categories);
  button('האימונים שלי · שינוי וביטול', mine);
  button('היסטוריית הרשמות', () => {
    page('היסטוריה בסבב הזה');
    const {history}=calendar.view();
    if (!history.length) text('עדיין לא אושרו פעולות');
    history.forEach(text);
    back();
  });
  button('המנויים והכרטיסיות שלי', balances);
  button('רכישת מנוי ושירותים', start);
  button('ניהול המשפחה', () => {
    page('משפחת הדמה');
    text('אני · יובל · עומר');
    button('הרשמה משותפת', categories);
    button('הצגת הרשמות המשפחה', mine);
    button('בחירת מסלולים למשפחה', () => { start(); family=true; household(); });
    back();
  });
  button('הודעות המועדון', () => {
    page('הודעות לדוגמה');
    calendar.view().notices.forEach(text);
    back();
  });
}
function back() { button('לתפריט הראשי', menu); }
function balances() {
  page('מנויים וכרטיסיות · דמו');
  for (const m of calendar.view().members)
    text(m.name+' · '+({GROUP_MONTHLY:'קבוצתי',OPEN_GYM:'Open Gym',PERSONAL_TRAINING:'אישי'}[m.plan] || m.plan)+
      '\nתוקף: '+m.expiry+' · אישי: '+m.solo+' · זוגי: '+m.duo);
  back();
}
function categories() {
  page('עבור מי לחפש אימונים?');
  for (const person of profiles) button(person.name,()=>eligible([person.id]));
  button('בחירת שני בני משפחה · כולל זוגי',()=>{
    page('מי הראשון? באימון זוגי הכרטיסייה שלו תשמש לתשלום');
    for (const payer of people) button(payer.name,()=>{
      page('מי מצטרף ל'+payer.name+'?');
      for (const other of people.filter(p=>p.id!==payer.id))
        button(other.name,()=>eligible([payer.id,other.id]));
      button('חזרה',categories);
    });
    button('חזרה',categories);
  });
  button('כל המשפחה',()=>eligible(people.map(p=>p.id)));
  back();
}
function eligible(memberIds:string[]) {
  const result=calendar.options(memberIds);
  const names=memberIds.map(id=>profiles.find(p=>p.id===id)!.name).join(' + ');
  page('אימונים מתאימים · '+names);
  for (const kind of new Set(result.slots.map(s=>s.kind))) {
    const waitOnly=result.slots.filter(s=>s.kind===kind).every(s=>s.waitlistOnly);
    button(kinds[kind]+(waitOnly?' · המתנה בלבד':''),()=>slots(kind,memberIds));
  }
  if (!result.slots.length) text('אין כרגע אימונים מתאימים.');
  if (result.unavailable.length) {
    const explain=()=>{
      page('סיבות לאי־זכאות וזמינות');
      for (const {kind,reason,offer} of result.unavailable) {
        text(kinds[kind]+' · '+reason);
        if (offer) {
          const person=profiles.find(p=>p.id===offer.memberId)!;
          button('בדיקת מחיר לדוגמה · '+person.name+' · '+offer.label,()=>{
            start();
            cart.set(person.id,{memberId:person.id,ids:[offer.planId]});
            review();
          });
        }
      }
      text('רכישה בדמו אינה משנה את הזכאות ביומן.');
      button('חזרה',()=>eligible(memberIds));
      back();
    };
    button('חסר סוג אימון? בדיקת זכאות ואפשרויות',explain);
  }
  button('שינוי משתתפים',categories);
  back();
}
function slots(kind:Kind, memberIds:string[], old?:Booking) {
  const options=calendar.options(memberIds,old?.slotId);
  const matches=options.slots.filter(s=>s.kind===kind);
  page((old?'מעבר לשעה אחרת · ':'')+kinds[kind]);
  text('שעון ישראל · הזכאות תיבדק שוב באישור');
  if (!matches.length) text(options.unavailable.find(u=>u.kind===kind)?.reason || 'אין שעות מתאימות.');
  for (const s of matches) {
    const card = kind==='SOLO'||kind==='DUO';
    button(s.label+'\n'+(s.waitlistOnly?'רשימת המתנה בלבד':card?'פנוי':s.free+' מקומות פנויים'),
      ()=>verify(old?{action:'MOVE',memberIds,slotId:old.slotId,targetId:s.id}:
        {action:'BOOK',memberIds,slotId:s.id},()=>slots(kind,memberIds,old)));
  }
  button('חזרה',old?mine:()=>eligible(memberIds));
  back();
}
function verify(request:Request, cancel:()=>void) {
  const preview=calendar.preview(request);
  page('סיכום לפני אישור · הדמיה');
  text(preview.message);
  button('אישור הפעולה בדמו',()=>{
    const receipt=calendar.confirm(preview.id,true);
    page('הפעולה נשמרה בהדמיה בלבד');
    text(receipt.message);
    button('האימונים שלי',mine);
    button('יתרות הכרטיסיות',balances);
    back();
  });
  button('חזרה ללא שינוי',cancel);
  back();
}
function mine() {
  page('אימונים קרובים · כל פרופילי הדמה');
  const {bookings}=calendar.view();
  if (!bookings.length) text('אין הרשמות קרובות');
  for (const item of bookings) button(item.label,()=>{
    page('ניהול הרשמה');
    text(item.label);
    button('שינוי שעה',()=>slots(item.kind,item.memberIds,item));
    button('ביטול הרשמה',()=>verify({action:'CANCEL',memberIds:item.memberIds,slotId:item.slotId},mine));
    button('חזרה',mine);
  });
  button('הרשמה לאימון נוסף',categories);
  back();
}
if(location.hash==='#agents') agents(); else menu();
