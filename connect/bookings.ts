import { changeCalendarBooking } from '../shared/calendar-booking.js';
import { changePersonalBooking, personalStart } from '../shared/personal-booking.js';
import { clubDate } from '../shared/membership-calendar.js';
import { people, profiles, plans } from './demo';

export const kinds = { OPEN_GYM:'Open Gym', GROUP:'קבוצתי', SOLO:'אישי', DUO:'זוגי' };
export type Kind = keyof typeof kinds;
const name = (id:string) => profiles.find(p => p.id === id)!.name;
const personal = (kind:Kind) => kind === 'SOLO' || kind === 'DUO';
export const notices = ['ברוכים הבאים למועדון ההדגמה. שעות האימון לפי שעון ישראל.',
  'זמן הביטול בדמו הוא שעתיים לפני אימון קבוצתי, אישי או זוגי.'];
function fixtures(now:number) {
  const date = (offset:number) => clubDate(new Date(now + offset*86400000));
  const users = profiles.map(p => ({...p,role:'TRAINEE',familyId:people.some(x=>x.id===p.id)?'family':undefined,
    membershipStatus:'ACTIVE',membershipExpiry:date(p.id==='expired'?-3:90),isMembershipFrozen:p.id==='frozen',
    membershipType:p.id==='empty'?'PERSONAL_TRAINING':p.id==='partner'?'OPEN_GYM':'GROUP_MONTHLY',
    secondaryMemberships:['PERSONAL_TRAINING','DUO_TRAINING'],personalTrainingRemaining:p.id==='empty'?0:4,
    duoTrainingRemaining:p.id==='empty'?0:3,healthDeclarationDate:date(-7),healthDeclarationSigned:true}));
  const slot = (day:number,hour:number,kind:Kind,capacity=4,taken=0) => ({
    id:kind+'-'+day+'-'+hour,kind,title:kinds[kind],date:date(day),time:hour+':00',durationMinutes:60,
    isPersonalTraining:personal(kind),coachId:'coach',maxParticipants:capacity,
    registeredUsers:Array.from({length:taken},(_,i)=>'guest'+i),waitlistUsers:[] as string[],
    bookingOperations:[] as {id:string;actorId:string}[],personalBooking:undefined as undefined |
      {id:string;status:string;participantIds:string[];payerId:string},
    timeSlot:kind==='OPEN_GYM'?hour+':00-'+(hour+1)+':00':undefined
  });
  const slots = [0,1,2].flatMap(d=>[slot(d,17,'GROUP'),slot(d,18,'GROUP',1,1),
    slot(d,18,'OPEN_GYM'),slot(d,19,'OPEN_GYM'),slot(d,20,'OPEN_GYM',1),slot(d,21,'OPEN_GYM',1,1),
    slot(d,16,'SOLO',1),slot(d,19,'SOLO',1),slot(d,17,'DUO',2),slot(d,20,'DUO',2)]);
  return {users,settings:{cancellationWindowHours:2},blackPoints:[],attendanceLogs:[],messages:[],
    sessions:slots.filter(s=>s.kind!=='OPEN_GYM'),openGymSessions:slots.filter(s=>s.kind==='OPEN_GYM')};
}
type State = ReturnType<typeof fixtures>;
const all = (s:State) => [...s.sessions,...s.openGymSessions];
type Slot = ReturnType<typeof all>[number];
const label = (s:Slot) => s.title+' · '+s.date+' · '+s.time;
const active = (s:Slot,id:string) => s.registeredUsers.includes(id) || s.waitlistUsers.includes(id);
export type Request = {action:'BOOK'|'MOVE'|'CANCEL'; memberIds:string[]; slotId:string; targetId?:string};

export function bookingDemo(clock = Date.now) {
  let state = fixtures(clock());
  const history: string[] = [];
  let pending: {id:string; request:Request; message:string; expires:number} | undefined;
  let last: {id:string; message:string} | undefined;
  function view() {
    const now = clock();
    const slots = all(state).filter(s=>personalStart(s)>now).sort((a,b)=>personalStart(a)-personalStart(b));
    return {demo:true, notices, history:[...history],
      members:state.users.map(u=>({id:u.id,name:u.name,plan:u.membershipType,expiry:u.membershipExpiry,
        frozen:u.isMembershipFrozen,solo:u.personalTrainingRemaining,duo:u.duoTrainingRemaining,family:!!u.familyId})),
      bookings:slots.flatMap(s=>profiles.filter(p=>active(s,p.id) &&
        (!s.isPersonalTraining || s.personalBooking?.payerId===p.id)).map(p=>{
        const memberIds = s.personalBooking?.participantIds.slice() ?? [p.id];
        return {slotId:s.id,kind:s.kind,memberIds,label:memberIds.map(name).join(' + ')+' · '+label(s)+
          (s.waitlistUsers.includes(p.id)?' · בהמתנה':' · רשום')};
      }))};
  }

  // All changes (including cancellations/refunds) are evaluated on a private copy.
  function simulate(req:Request, now = clock(), onActor?: (actor:string)=>void) {
    let draft = structuredClone(state);
    const {action,memberIds:ids,slotId,targetId} = req;
    const source = all(draft).find(s=>s.id===slotId);
    const target = action==='MOVE'?all(draft).find(s=>s.id===targetId):source;
    if (!source || !target || target.kind!==source.kind || !['BOOK','MOVE','CANCEL'].includes(action) ||
        (action==='MOVE' && slotId===targetId) || (action!=='MOVE' && targetId!==undefined))
      throw Error('בחירת אימון אינה תקינה');
    const kind=source.kind;
    if (!Array.isArray(ids) || !ids.length || ids.length>people.length || new Set(ids).size!==ids.length ||
        ids.some(id=>!profiles.some(p=>p.id===id) || (ids.length>1 && !people.some(p=>p.id===id))) ||
        (kind==='SOLO' && ids.length!==1) || (kind==='DUO' && ids.length!==2))
      throw Error('בחירת משתתפים אינה תקינה');
    const notes:string[]=[];
    function apply(slot:Slot, cancel:boolean) {
      const verb = cancel?'CANCEL':'BOOK';
      const late = cancel && personalStart(slot)-now<7200000;
      if (personal(kind)) {
        const old=slot.personalBooking;
        if (cancel && (old?.status!=='BOOKED' || old.participantIds.join()!==ids.join()))
          throw Error('אין הרשמה כזאת');
        draft = changePersonalBooking(draft,ids[0],{action:verb,type:kind,sessionId:slot.id,
          partnerId:ids[1],bookingId:cancel?old?.id:crypto.randomUUID(),acknowledgeLate:late},now);
        notes.push(cancel?(late?'ביטול מאוחר ללא החזר קרדיט':'החזר קרדיט אחד'):'ניכוי קרדיט אחד מהכרטיסייה של '+name(ids[0]));
        return;
      }
      for (const id of ids) {
        onActor?.(id);
        if (active(slot,id)!==cancel) throw Error(cancel?'אין הרשמה כזאת':'כבר רשום או בהמתנה');
        const result=changeCalendarBooking(draft,id,{action:verb,sessionId:slot.id,date:slot.date,
          kind:kind==='GROUP'?'SESSION':'OPEN_GYM',operationId:crypto.randomUUID(),confirmCancellation:cancel,
          expectedOperationId:slot.bookingOperations.filter(op=>op.actorId===id).at(-1)?.id},now);
        draft=result.payload;
        const status=result.receipt.status;
        if (status==='WAITLISTED' && (action==='MOVE' || ids.length>1))
          throw Error('אין מספיק מקומות פנויים. ההרשמות הקיימות לא השתנו.');
        notes.push(name(id)+' · '+(status==='WAITLISTED'?'רשימת המתנה בלבד':status==='CANCELLED_LATE'?
          'ביטול מאוחר עם נקודה שחורה':cancel?'ביטול':'מקום מאושר'));
      }
    }
    if (action!=='BOOK') apply(source,true);
    if (action!=='CANCEL') apply(target,false);
    const message = (action==='BOOK'?'הרשמה':action==='MOVE'?'שינוי':'ביטול')+' · '+ids.map(name).join(' + ')+
      '\n'+label(source)+(action==='MOVE'?' ← '+label(target):'')+'\n'+notes.join('\n');
    return {draft,message};
  }
  // Run the same rules in isolation for each candidate. In particular a move
  // must include its provisional refund and must never end on a waitlist.
  function options(memberIds:string[] = ['demo'], from?:string) {
    if (!Array.isArray(memberIds) || !memberIds.length || memberIds.length > people.length ||
        new Set(memberIds).size !== memberIds.length || memberIds.some(id =>
          !(memberIds.length > 1 ? people : profiles).some(p=>p.id===id)))
      throw Error('בחירת משתתפים אינה תקינה');
    const now = clock();
    const future = all(state).filter(s=>personalStart(s)>now).sort((a,b)=>personalStart(a)-personalStart(b));
    const old = future.find(s=>s.id===from);
    if (from!==undefined && (!old || !memberIds.every(id=>active(old,id)))) throw Error('אין הרשמה לשינוי');
    const unavailable: {kind:Kind; reason:string; offer?:{memberId:string; planId:string; label:string}}[]=[];
    const slots = future.flatMap(s=>{
      if ((old && (s.kind!==old.kind || s.id===old.id)) ||
          (s.kind==='DUO' && memberIds.length!==2) || (s.kind==='SOLO' && memberIds.length!==1)) return [];
      let actor = memberIds[0];
      try {
        simulate(old ? {action:'MOVE',slotId:old.id,targetId:s.id,memberIds} :
          {action:'BOOK',slotId:s.id,memberIds},now,id=>{actor=id;});
        const free=s.maxParticipants-s.registeredUsers.length;
        return [{id:s.id,label:label(s),kind:s.kind,free,waitlistOnly:free===0}];
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        const reason = e.message;
        // Only explicit missing entitlement/credit messages may suggest a
        // purchase. Unknown reasons fail closed. Never sell during a move.
        const planId = old ? undefined :
          reason==='המסלול אינו כולל Open Gym.' ? 'OPEN_GYM' :
          reason==='האימון מצריך מנוי קבוצתי פעיל.' ? 'GROUP_MONTHLY' :
          reason==='אין יתרה בכרטיסייה שנבחרה.' ? (s.kind==='DUO'?'DUO_TRAINING':'PERSONAL_TRAINING') : undefined;
        const plan = plans.find(p=>p.id===planId);
        const item = {kind:s.kind,reason,offer:plan && {memberId:actor,planId:plan.id,label:plan.label}};
        const previous = unavailable.findIndex(u=>u.kind===s.kind);
        if (previous<0) unavailable.push(item);
        else if (plan) unavailable[previous]=item;
        return [];
      }
    });
    return { slots, unavailable:unavailable.filter(u=>!slots.some(s=>s.kind===u.kind)) };
  }
  function preview(req:Request) {
    pending=undefined;
    const {message}=simulate(req);
    pending={id:crypto.randomUUID(),request:structuredClone(req),message,expires:clock()+120000};
    return {demo:true,id:pending.id,message,expires:pending.expires};
  }
  function confirm(id:string,confirmed:boolean) {
    if (confirmed!==true) throw Error('נדרש אישור מפורש');
    if (last && last.id===id) return {...last,demo:true};
    if (!pending || pending.id!==id || pending.expires<=clock()) throw Error('יש לפתוח סיכום חדש');
    const {draft,message}=simulate(pending.request);
    if (message!==pending.message) throw Error('התנאים השתנו. יש לפתוח סיכום חדש');
    state=draft;
    pending=undefined;
    history.unshift(message);
    last={id,message};
    return {...last,demo:true};
  }
  return {view,options,preview,confirm};
}
