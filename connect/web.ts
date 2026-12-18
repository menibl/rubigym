import { available, people, calculate, type Basket, sandbox, summary } from './demo';
const choices = document.querySelector('#choices')!;
const error = document.querySelector('#err')!;
let demo = sandbox();
function page(title: string) {
  document.querySelector('#question')!.textContent = title;
  error.textContent = '';
  choices.replaceChildren();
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
    try { action(); } catch { error.textContent = 'ההצעה אינה זמינה. התחילו הדגמה חדשה.'; }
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
  button('שינוי בחירה', family ? household : () => edit(people[0]));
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
  button('התחלת הדגמה חדשה', start);
}
start();
