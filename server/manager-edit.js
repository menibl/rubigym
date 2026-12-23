import {randomUUID} from 'node:crypto';
import {changeCalendarBooking} from '../shared/calendar-booking.js';
import {isCancelledOccurrence} from '../shared/scheduled-occurrence.js';

const text={type:'string',minLength:1,maxLength:120};
const long={...text,maxLength:3000};
const number=maximum=>({type:'integer',minimum:1,maximum});
const record=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const exercise=record({name:text,sets:number(30),reps:text,rest_seconds:{type:'integer',minimum:0,maximum:900}});
const workout=record({title:text,exercises:list(exercise,30)});
const slot={date:{...text,pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'},time:{...text,pattern:'^([01][0-9]|2[0-3]):[0-5][0-9]$'}};
const definitions={
  prepare_personal_workout:['הכנת תוכנית אישית. יש לאתר מתאמן יחיד לפי שם מלא ב־read_members ולהשתמש רק ב־member_id שהוחזר. יש לספק אימון אחד לכל יום אימון שבועי',
    {member_id:text,title:text,goal:text,weeks:number(52),sessions_per_week:number(7),workouts:list(workout,7)}],
  prepare_booking:['הרשמה או ביטול לפי כללי המועדון, כולל המתנה, כרטיסייה ונקודות ביטול מאוחר',
    {...slot,kind:{enum:['GROUP','OPEN_GYM']},member:text,action:{enum:['BOOK','CANCEL']}}],
  prepare_schedule:['עדכון כותרת, שעה ותפוסה לשיעור קבוצתי חד פעמי פנוי',
    {...slot,newTime:slot.time,title:text,capacity:number(200)}],
  prepare_workout:['יצירה ושיבוץ תוכנית קבוצתית חדשה לאימון ללא תוכנית',
    {...slot,title:text,exercises:{type:'array',minItems:1,maxItems:30,items:text}}],
  prepare_nutrition:['עדכון תוכן תוכנית פעילה או יצירת טיוטה לא פעילה ללא שינוי זכאות',
    {member:text,meals:long,calories:number(10000),protein:number(1000),carbs:number(2000),fat:number(1000)}],
  prepare_announcement:['פרסום הודעה לכל המועדון באפליקציה בלבד, ללא SMS',{title:text,content:long}]
};
export const editCatalog=Object.entries(definitions).map(([name,[label,properties]])=>({
  name,description:label+'. טיוטה בלבד. יש למסור את הקישור למנהל לאישור אישי באתר. אין לאשר בשמו.',
  inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
  securitySchemes:[{type:'oauth2',scopes:['baly.manager.edit']}],annotations:{readOnlyHint:false,destructiveHint:false}
}));
function valid(s,v){
  if(s.enum)return s.enum.includes(v);
  if(s.type==='integer')return Number.isSafeInteger(v)&&v>=s.minimum&&v<=s.maximum;
  if(s.type==='array')return Array.isArray(v)&&v.length>=s.minItems&&v.length<=s.maxItems&&v.every(x=>valid(s.items,x));
  if(s.type==='object')return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===s.required.length&&
    s.required.every(k=>Object.hasOwn(v,k)&&valid(s.properties[k],v[k]));
  return typeof v==='string'&&!!v.trim()&&v.length<=s.maxLength&&!/[\u202a-\u202e\u2066-\u2069]/.test(v)&&(!s.pattern||new RegExp(s.pattern).test(v));
}
const drafts=new Map();
const unique=rows=>rows.length===1?rows[0]:null;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(new Date());
function plan(data,id,name,a,key){
  const users=data.users.filter(u=>!u.registrationIncomplete&&!data.deletedUserIds?.includes(u.id));
  const manager=users.find(u=>u.id===id&&u.role==='MANAGER');
  if(!manager)return null;
  const member=a.member&&unique(users.filter(u=>u.role==='TRAINEE'&&u.name===a.member.trim()));
  if(a.member&&!member)return null;
  const gym=a.kind==='OPEN_GYM';
  const rows=(gym?data.openGymSessions:data.sessions)||[];
  const row=a.date&&unique(rows.filter(r=>r.date===a.date&&!isCancelledOccurrence(r)&&!r.excludedDates?.includes(a.date)&&
    !r.isPersonalTraining&&!r.personalBooking&&(gym?r.timeSlot.split('-')[0].trim():r.time)===a.time));
  if(a.date&&(!row||a.date<today()||(a.date===today()&&[a.time,a.newTime||a.time].some(t=>t<=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit'}).format(new Date())))))return null;
  const coach={coachId:id,coachName:manager.name};
  const now=new Date().toISOString();
  switch(name){
    case 'prepare_personal_workout':{
      const target=unique(users.filter(u=>u.role==='TRAINEE'&&u.id===a.member_id));
      if(!target||!target.name||a.workouts.length!==a.sessions_per_week)return null;
      const plans=data.workoutPlans??=[];
      const previous=plans.filter(p=>p.traineeId===target.id&&!p.sessionId&&!p.libraryEntry);
      if(previous.length>1)return null;
      const current=previous[0];
      if(current){
        current.libraryEntry=true;
        current.libraryCreatedAt=now;
      }
      const exercises=a.workouts.flatMap((day,i)=>day.exercises.map((e,j)=>({
        id:key+'-'+i+'-'+j,name:e.name,sets:e.sets,reps:e.reps,dayNumber:i+1,
        category:'כללי',muscleGroup:'FUNCTIONAL',restDuration:e.rest_seconds+' שניות',
        workingValues:{weightKg:'',restSeconds:String(e.rest_seconds),revision:0}
      })));
      plans.unshift({id:key,...coach,traineeId:target.id,title:a.title,goal:a.goal,weeks:a.weeks,
        trainingDaysPerWeek:a.sessions_per_week,dayLabels:a.workouts.map(day=>day.title),exercises,
        exerciseCount:exercises.length,mode:'LINEAR',effortMetric:'REPS',lastUpdated:today(),
        status:'APPROVED_ASSIGNED',libraryEntry:false});
      return {summary:'שיוך תוכנית אישית ל־'+target.name+(current?
        ' · התוכנית הקודמת ״'+(current.title||'ללא כותרת')+'״ תישמר בספרייה ותוחלף בתוכנית זו.':'')};
    }
    case 'prepare_booking':{
      const input={action:a.action,kind:gym?'OPEN_GYM':'SESSION',date:a.date,sessionId:row.id,operationId:key,
        expectedOperationId:row.bookingOperations?.filter(op=>op.actorId===member.id).at(-1)?.id,
        confirmCancellation:a.action==='CANCEL'};
      const joined=row.registeredUsers?.includes(member.id)||row.waitlistUsers?.includes(member.id);
      if(!!joined===(a.action==='BOOK'))return null;
      try{
        const result=changeCalendarBooking(data,member.id,input);
        return {booking:input,actor:member.id,summary:result.receipt.status};
      }catch{return null;}
    }
    case 'prepare_schedule':
      if(row.seriesId||(row.recurringType&&row.recurringType!=='NONE')||row.registeredUsers?.length||row.waitlistUsers?.length||
        row.bookingOperations?.length||row.assignedGroupWorkoutProgramId||
        rows.some(r=>r!==row&&r.date===a.date&&r.time===a.newTime))return null;
      Object.assign(row,{time:a.newTime,title:a.title,maxParticipants:a.capacity});
      return {summary:'עדכון שיעור פנוי'};
    case 'prepare_workout':
      if(row.assignedGroupWorkoutProgramId)return null;
      (data.groupWorkoutPrograms??=[]).push({id:key,...coach,sessionId:row.id,sessionDate:a.date,sessionTime:a.time,
        title:a.title,description:'',groupName:row.title||a.title,mode:'LINEAR',defaultWorkSeconds:40,defaultRestSeconds:20,
        preparationSeconds:10,status:'PUBLISHED',publishedAt:now,createdAt:now,updatedAt:now,
        exercises:a.exercises.map((name,i)=>({id:key+'-'+i,name,category:'כללי',muscleGroup:'FUNCTIONAL',
          sets:1,reps:'40s',workSeconds:40,restSeconds:20,rounds:1}))});
      row.assignedGroupWorkoutProgramId=key;
      return {summary:'שיבוץ קבוצתי · 40 שניות עבודה ו־20 מנוחה לכל תרגיל'};
    case 'prepare_nutrition':{
      const plans=data.nutritionPlans??=[];
      const matches=plans.filter(p=>p.traineeId===member.id&&!p.libraryEntry&&p.active);
      if(matches.length>1)return null;
      const target=matches[0]??{id:key,traineeId:member.id,active:false};
      Object.assign(target,coach,{lastUpdated:today(),dailyCalories:a.calories,proteinGrams:a.protein,
        carbsGrams:a.carbs,fatGrams:a.fat,mealsDescription:a.meals});
      if(!matches.length)plans.push(target);
      return {summary:target.active?'עדכון תוכנית תזונה פעילה':'שמירת טיוטה לא פעילה'};
    }
    case 'prepare_announcement':
      (data.announcements??=[]).unshift({id:key,title:a.title,content:a.content,createdBy:manager.name,
        creatorRole:'MANAGER',date:today(),targetGender:'ALL',smsRequested:false});
      return {summary:'כל המועדון · ללא SMS'};
  }
}

export function prepareEdit(state,ctx,channel,name,args){
  const {durable,CLUB_ID:club,BALY_CONNECT_TRAINEE_ID:id,BALY_MCP_ORIGIN:origin}=ctx;
  const schema=editCatalog.find(t=>t.name===name)?.inputSchema;
  if(!schema||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length!==schema.required.length||
    !schema.required.every(k=>Object.hasOwn(args,k)&&valid(schema.properties[k],args[k]))||
    !durable?.grant_id||durable.role!=='MANAGER'||durable.user_id!==id||durable.client_id!=='baly-'+channel||
    !Number.isSafeInteger(Number(state.revision)))return null;
  for(const [k,v] of drafts)if(v.until<=Date.now())drafts.delete(k);
  if(drafts.size>=100)return null;
  const key=randomUUID();
  const result=plan(structuredClone(state.payload),id,name,args,key);
  if(!result)return null;
  drafts.set(key,{club,id,origin,channel,name,args:structuredClone(args),grant:durable.grant_id,
    summary:result.summary,revision:state.revision,until:Date.now()+300000});
  const reviewUrl=origin+'/?connect=agent&remote='+channel+'&review='+key;
  return {status:'PENDING_MANAGER_APPROVAL',reviewUrl,...(name==='prepare_personal_workout'?
    {draft_id:key,approval_url:reviewUrl}:{})};
}

export async function reviewEdit(ctx,channel,agent,body,who){
  const {STATE_STORE:store,CLUB_ID:club,BALY_CONNECT_TRAINEE_ID:id,BALY_MCP_ORIGIN:origin}=ctx;
  const deny=()=>new Response(null,{status:403});
  const json=value=>Response.json(value,{headers:{'Cache-Control':'no-store'}});
  const key=body.review,d=drafts.get(key);
  if(!d||d.club!==club||d.id!==id||d.origin!==origin||d.channel!==channel||body.userId!==id||
    who?.account?.role!=='MANAGER'||who.account.user_id!==id||who.session?.club_id!==club||
    who.session.user_id!==id||!who.session.tokenHash)return deny();
  const namespace=JSON.stringify([origin+ctx.remotePrefix+'/mcp',id]);
  const grant=await store.staffGrants.MANAGER.status(club,namespace,id,agent);
  if(grant?.grant_id!==d.grant||grant.role!=='MANAGER'||grant.client_id!=='baly-'+channel||
    grant.user_id!==id||d.until<=Date.now()||drafts.get(key)!==d)return deny();
  if(body.action==='inspectEdit'){
    if(d.session&&d.session!==who.session.tokenHash)return deny();
    d.session=who.session.tokenHash;
    d.confirm??=randomUUID();
    return json({label:definitions[d.name][0],details:d.args,summary:d.summary,confirm:d.confirm});
  }
  if(body.action!=='applyEdit'||!d.confirm||body.confirm!==d.confirm||d.session!==who.session.tokenHash)return deny();
  const managerApproval={id,grantId:d.grant,namespace,clientId:grant.client_id,session:d.session,until:d.until};
  drafts.delete(key);
  const state=await store.getClubState(club);
  if(state.revision!==d.revision)return deny();
  const data=structuredClone(state.payload);
  const change=plan(data,id,d.name,d.args,key);
  if(!change||change.summary!==d.summary)return deny();
  if(change.booking){
    const result=await store.changeCalendarBooking(club,change.actor,change.booking,d.revision,managerApproval);
    return result?.receipt?json({saved:true,status:result.receipt.status}):deny();
  }
  const result=await store.putClubState(club,data,d.revision,{managerApproval});
  return result?.conflict===false?json({saved:true}):deny();
}
