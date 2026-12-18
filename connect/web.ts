import { plans, sandbox, summary } from './demo';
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
function start() {
  demo = sandbox();
  page('שלום! איזה מנוי תרצו לרכוש?');
  for (const plan of plans.filter(p => p.category === 'PRIMARY'))
    button(plan.label + ' · ₪' + plan.price + (plan.recurring ? ' × 12' : ' לחודש אחד'), () => {
      page('להוסיף תוכנית אימונים?');
      const extra = plans.find(p => p.category === 'ADD_ON')!;
      button('כן · ₪' + extra.price + ' חד־פעמי', () => review([plan.id, extra.id]));
      button('רק מנוי', () => review([plan.id]));
      button('חזרה', start);
    });
}
function review(ids: string[]) {
  page('זו הבחירה שלכם. להמשיך?');
  const code = document.createElement('input');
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
  button('שינוי בחירה', start);
  function update() {
    proceed.disabled = true;
    details.textContent = error.textContent = '';
    try {
      const state = demo.preview(ids, code.value);
      id = state.id;
      details.textContent = summary(state.quote) + '\n\n' + state.quote.steps.map(s =>
        (s.recurring ? 'חודשי × 12: ₪' : 'חד־פעמי: ₪') + s.amount).join('\n');
      proceed.disabled = false;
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
      text((next.recurring ? 'הוראת קבע ל־12 חודשים · ₪' : 'תשלום חד־פעמי · ₪') + next.amount);
      button('הדמיית אישור התשלום', () => { demo.complete(id, step); resume(); });
      button('חזרה לסוכן ללא אישור', resume);
    });
  }
  button('התחלת הדגמה חדשה', start);
}
start();
