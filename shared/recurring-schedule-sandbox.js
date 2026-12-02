// Fictional provider only. Offsets are relative to its EXISTING next debit date,
// as clarified by the operator. This is not a live Rivhit request adapter.
const clone = value => structuredClone(value);
const dateOnly = value => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
    || new Date(`${value}T12:00:00Z`).toISOString().slice(0,10) !== value) throw new Error('INVALID_PROVIDER_DATE');
  return value;
};

export function relativeSandboxChargeDate(nextChargeDate, day, offsetMonths) {
  dateOnly(nextChargeDate);
  if (!Number.isInteger(day) || day < 1 || day > 28) throw new Error('INVALID_RECURRING_DAY');
  if (!Number.isInteger(offsetMonths) || offsetMonths < -999 || offsetMonths > 999) throw new Error('INVALID_RECURRING_OFFSET');
  const [year,month] = nextChargeDate.split('-').map(Number);
  const result = new Date(Date.UTC(year,month-1+offsetMonths,day)).toISOString().slice(0,10);
  return dateOnly(result);
}

export function createRecurringScheduleSandbox() {
  return {version:'recurring-schedule-sandbox-v1',fixtureOnly:true,seriesId:'fixture-schedule-series',
    provider:{kind:'IN_MEMORY_MOCK',nextChargeDate:'2027-01-01',day:1,endDate:'2027-10-01',chargeCount:12,revision:1,writes:0,commands:[]},
    journal:[],messages:[],review:null};
}
const requireMock = state => {
  if (state?.version !== 'recurring-schedule-sandbox-v1' || state.fixtureOnly !== true || state.provider?.kind !== 'IN_MEMORY_MOCK') throw new Error('MOCK_ONLY');
};
const note = (state,id,content) => {
  if (!state.messages.some(message=>message.id===id)) state.messages.push({id,simulation:true,receiverRole:'MANAGER',content:`הדמיה בלבד — ${content}`});
};
const snapshot = provider => ({nextChargeDate:provider.nextChargeDate,day:provider.day,endDate:provider.endDate,chargeCount:provider.chargeCount,revision:provider.revision});

export function updateSandboxRecurringSchedule(input, fields, requestId, {loseResponse=false,loseBeforeWrite=false,reject=false}={}) {
  requireMock(input);
  if (typeof requestId!=='string' || !/^[a-zA-Z0-9-]{8,100}$/.test(requestId)) throw new Error('INVALID_SCHEDULE_REQUEST_ID');
  const state=clone(input);
  const intent={day:fields.day,offsetMonths:fields.offsetMonths,endDate:fields.endDate || null};
  // Validate input even on a retry; never reinterpret a relative command against
  // the already-moved date. Old confirmed requests remain immutable no-ops.
  relativeSandboxChargeDate('2027-01-01',intent.day,intent.offsetMonths);
  if (intent.endDate) dateOnly(intent.endDate);
  let command=state.journal.find(item=>item.id===requestId);
  if(command && JSON.stringify(command.intent)!==JSON.stringify(intent)) throw new Error('SCHEDULE_REQUEST_CONFLICT');
  if(command?.stage==='CONFIRMED' || command?.stage==='REJECTED') return state;
  if(!command) {
    if(state.review || state.journal.some(item=>item.stage==='DISPATCHED')) throw new Error('UNRESOLVED_SCHEDULE_COMMAND');
    const before=snapshot(state.provider);
    dateOnly(before.endDate);
    const nextChargeDate=relativeSandboxChargeDate(before.nextChargeDate,intent.day,intent.offsetMonths);
    const endDate=intent.endDate || before.endDate;
    if(nextChargeDate>endDate) throw new Error('NEXT_CHARGE_AFTER_END_DATE');
    const after={...before,nextChargeDate,day:intent.day,endDate,revision:before.revision+1};
    command={id:requestId,intent,before,after,stage:'DISPATCHED',operation:'MOCK_RECURRING_SALE_UPDATE',
      fields:{RecurringDay:intent.day,RecurringOffset:intent.offsetMonths,...(intent.endDate ? {EndDate:intent.endDate}:{})}};
    state.journal.push(command);
    if(reject){
      command.stage='REJECTED';state.review='MOCK_SCHEDULE_REJECTED';
      note(state,`rejected:${requestId}`,'הספק המדומה דחה את שינוי המועד. התאריך לא השתנה.');
      return state;
    }
    if(!loseBeforeWrite){
      Object.assign(state.provider,after);
      state.provider.writes++;
      state.provider.commands.push({id:requestId,before:clone(before),after:clone(after)});
    }
    if(loseResponse || loseBeforeWrite){
      state.review='SCHEDULE_AWAITING_READBACK';
      note(state,`pending:${requestId}`,'תשובת שינוי המועד אבדה. ההזזה היחסית לא תישלח שוב; ממתינים לאימות.');
      return state;
    }
  }
  const proof=state.provider.commands.find(item=>item.id===requestId);
  if(!proof || JSON.stringify(proof.before)!==JSON.stringify(command.before)
    || JSON.stringify(proof.after)!==JSON.stringify(command.after)
    || JSON.stringify(snapshot(state.provider))!==JSON.stringify(command.after)){
    state.review='SCHEDULE_READBACK_REVIEW_REQUIRED';
    note(state,`review:${requestId}`,'לא ניתן לאמת את מועד החיוב החדש. לא נשלחה הזזה נוספת; נדרשת בדיקת מנהל.');
    return state;
  }
  command.stage='CONFIRMED';state.review=null;
  note(state,`confirmed:${requestId}`,`מועד הדמה הבא עודכן מ־${command.before.nextChargeDate} ל־${command.after.nextChargeDate}, יום ${intent.day}, הזזה ${intent.offsetMonths} חודשים ביחס למועד הקיים. סוף ההוראה: ${command.after.endDate}. מספר התשלומים לא שונה; אין חיוב או עדכון ברווחית.`);
  return state;
}
