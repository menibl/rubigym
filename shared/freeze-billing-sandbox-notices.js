// Display-only notifications for fictional recipients. No real chat or SMS API.
const money=value=>`₪${(value/100).toFixed(2)}`;
const date=value=>value?.split('-').reverse().join('/');
const period=value=>value?.split('-').reverse().join('/');
const append=(state,id,receiverRole,receiverId,content,metadata)=>{
  if(!state.messages.some(message=>message.id===id))state.messages.push({id,receiverRole,receiverId,simulation:true,
    content:`הדמיה בלבד — ${content}`, ...metadata});
};

export function appendPendingFreezeBillingNotices(state,reason='AWAITING_PROVIDER_CONFIRMATION'){
  for(const freeze of state.freezes.filter(item=>!item.cancelled && !item.consumedBy)){
    for(const receiverId of new Set([freeze.memberId,state.payerId].filter(Boolean))){
      if(!state.members.some(member=>member.id===receiverId))continue;
      append(state,`freeze-billing-pending:${freeze.id}:${reason}:${receiverId}`,'TRAINEE',receiverId,
        `הקפאת חודש ${period(freeze.month)} נרשמה. התאמת הגבייה עדיין לא אושרה; אין עדיין אישור לדילוג או להפחתת התשלום. ${reason==='AWAITING_PROVIDER_CONFIRMATION' ? 'תישלח הודעה לאחר אימות העדכון.':'נשלחה הודעה למנהל לבדיקה, ללא ניסיון חיוב נוסף.'}`,
        {kind:'FREEZE_BILLING_PENDING',freezeIds:[freeze.id],reason});
    }
  }
  return state;
}

export function appendConfirmedFreezeBillingNotices(state,command,nextPlan){
  const plan=command.plan;
  const freezes=state.freezes.filter(freeze=>plan.appliedCredits.includes(freeze.id));
  if(!freezes.length)return;
  const nextDate=command.returnChargeDate;
  const canReturn=nextPlan?.operation==='MOCK_SET_INSTALLMENT' && nextPlan.amountCents>0;
  const names=freezes.map(freeze=>state.members.find(member=>member.id===freeze.memberId)?.name).filter(Boolean).join(', ');
  const returnText=canReturn
    ? `החזרה לתשלומי הוראת הקבע מתוכננת לתאריך ${date(nextDate)} בסכום ${money(nextPlan.amountCents)}, לפי המנויים הפעילים כעת.`
    : 'אין עדיין מועד מאומת לחזרה לחיוב רגיל; המשך הגבייה דורש בדיקת מנהל.';
  const shared=state.members.length>1;
  const full=plan.operation==='MOCK_SKIP_INSTALLMENT'
    ? `התשלום המתוכנן לתאריך ${date(command.beforeNextChargeDate)} לא יתקיים. ${returnText}`
    : `התשלום ${shared ? 'המשפחתי ':''}הבא יהיה בסך ${money(plan.amountCents)} בתאריך ${date(command.beforeNextChargeDate)}, במקום ${money(command.beforeAmountCents)}. ${returnText}`;
  const content=`בעקבות הקפאת המנוי של ${names}: ${full} העדכון הנוכחי אומת מול הספק המדומה; אין בכך אישור לתשלום שבוצע.`;
  const metadata={kind:'FREEZE_BILLING_CONFIRMED',freezeIds:freezes.map(freeze=>freeze.id),
    paymentDate:command.beforeNextChargeDate,amountCents:plan.amountCents,
    returnDate:canReturn ? nextDate:null,returnAmountCents:canReturn ? nextPlan.amountCents:null};
  append(state,`freeze-billing-confirmed:${plan.id}:manager`,'MANAGER',null,content,metadata);
  if(state.members.some(member=>member.id===state.payerId))append(state,`freeze-billing-confirmed:${plan.id}:${state.payerId}`,'TRAINEE',state.payerId,content,metadata);
  // A dependent sees only their own allocation, never the other family's totals.
  for(const freeze of freezes.filter(item=>item.memberId!==state.payerId)){
    const own=plan.allocations.find(part=>part.memberId===freeze.memberId);
    const later=nextPlan?.allocations.find(part=>part.memberId===freeze.memberId);
    const ownReturn=canReturn && later && !later.cancelled && later.amountCents>0;
    append(state,`freeze-billing-confirmed:${plan.id}:${freeze.memberId}`,'TRAINEE',freeze.memberId,
      `בעקבות הקפאת חודש ${period(freeze.month)}, חלקך בתשלום בתאריך ${date(command.beforeNextChargeDate)} יהיה ${money(own.amountCents)}. ${ownReturn
        ? `החזרה לתשלום חלקך הרגיל, ${money(later.amountCents)}, מתוכננת לתאריך ${date(nextDate)}.`:'המשך התשלום עבור חלקך דורש בדיקת מנהל.'} פירוט ההוראה המשפחתית נשלח למשלם הראשי ולמנהל.`,
      {...metadata,freezeIds:[freeze.id],amountCents:own.amountCents,returnDate:ownReturn ? nextDate:null,returnAmountCents:ownReturn ? later.amountCents:null});
  }
}
