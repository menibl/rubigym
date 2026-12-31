import {staffConnection} from './staff-connection.js';
import {memberReport,reportRows,reportCategories,receipts,unresolvedOrders} from '../shared/club-report.js';
import {clubDate} from '../shared/membership-calendar.js';
import {editCatalog, prepareEdit, reviewEdit} from './manager-edit.js';
import {createReadConnection} from './connect-read.js';
import {isCancelledOccurrence} from '../shared/scheduled-occurrence.js';

const profiles = {
  manager:['read_day','read_roster','read_members','read_family','read_club_report'],
  coach:['read_day','read_roster','read_club_report'],
  calendar_viewer:['read_day','read_roster'],
  trainee:['read_my_programs']
};
const descriptions={
  read_club_report:'Club dashboard: no arguments returns counts and personal/duo session totals. Pass category for names in pages of 30. open=Open Gym, once/twice=youth, pending=awaiting first charge, unverified=missing approval evidence, requests=no series ID. Local records only, never infer rejection or debt. No live billing actions.',
  read_day:'Daily timetable and registration counts, including Open Gym. Missing assignment does not imply no draft.',
  read_roster:'Registered and waiting names for one date and time. Return simultaneous classes separately.',
  read_members:'Recorded status, primary contract-aware expiry and per-plan recurring status. Use expired_without_active_contract for expired memberships, not profile_expiry. Filter by exact name or recorded status; offset pages of 30.',
  read_family:'Family names and payer flag by unique exact member name.',
  read_my_programs:'My approved assigned training plans only.'
};
const string={type:'string'};
function schema(name){
  const date={...string,format:'date'}, time={...string,pattern:'^([01]\\d|2[0-3]):[0-5]\\d$'};
  const properties={
    read_day:{date},read_roster:{date,time},read_family:{name:string},
    read_club_report:{category:{type:'string',enum:reportCategories().map(([key])=>key)},offset:{type:'integer',minimum:0}},
    read_members:{name:string,status:{enum:['ACTIVE','EXPIRED','DEBT']},offset:{type:'integer',minimum:0}},
    read_my_programs:{}
  }[name];
  return {type:'object',properties,required:['read_members','read_club_report'].includes(name)?[]:Object.keys(properties),additionalProperties:false};
}
const text=v=>typeof v==='string'?v.slice(0,120):null;
const dateOk=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
export function project(data,profile,id,name,args,editing=false){
  if(!Object.hasOwn(profiles,profile)||!profiles[profile].includes(name)||!args||typeof args!=='object'||Array.isArray(args))return null;
  const {properties,required}=schema(name);
  if(Object.keys(args).some(k=>!Object.hasOwn(properties,k))||required.some(k=>!Object.hasOwn(args,k)))return null;
  const users=data.users.filter(u=>!u.registrationIncomplete&&!data.deletedUserIds?.includes(u.id));
  if(!users.some(u=>u.id===id&&u.role===profile.toUpperCase()))return null;
  const members=users.filter(u=>u.role==='TRAINEE');
  if(name==='read_club_report'){
    const {category,offset=0}=args;
    if(!Number.isSafeInteger(offset)||offset<0||('category' in args&&!properties.category.enum.includes(category)))return null;
    const today=clubDate();
    const records=data.users.filter(u=>!data.deletedUserIds?.includes(u.id));
    const rows=reportRows(records,receipts(data.payments||[]),today);
    const categories=reportCategories(unresolvedOrders(records,data.recurringCheckouts||[],today),today);
    const counts={};
    let selected=[];
    for(const [key,label,match] of categories){
      const list=rows.filter(r=>(key==='incomplete'||r.complete)&&match(r));
      counts[key]={label,count:list.length};
      if(key==='personal'||key==='duo'){
        counts[key].sessions=list.reduce((sum,r)=>sum+r[key].quantity,0);
        counts[key].missing_quantity=list.reduce((sum,r)=>sum+r[key].unknown,0);
      }
      if(category===key)selected=list;
    }
    if(!category)return {today,counts};
    return {today,category,...counts[category],members:selected.slice(offset,offset+30).map(r=>({
      name:text(r.user.name),...(r.complete?{plans:r.types.map(text),expiry:r.expiry,exclusive:r.exclusive,
        active_mandate:r.active,awaiting_first_charge:r.pending,needs_review:r.review,
        personal:r.personal,duo:r.duo,payment_count:r.count,last_payment_date:r.last}:{}),
    }))};
  }
  if(name==='read_my_programs'){
    return {plans:(data.workoutPlans||[]).filter(p=>p.traineeId===id&&!p.libraryEntry&&p.status==='APPROVED_ASSIGNED')
      .map(p=>({title:text(p.title),exercises:p.exercises.map(e=>({name:text(e.name),sets:Number.isInteger(e.sets)?e.sets:null,reps:text(e.reps)}))}))};
  }
  if(name==='read_members'||name==='read_family'){
    const {offset=0,status}=args;
    if(!Number.isSafeInteger(offset)||offset<0||('status' in args&&!properties.status.enum.includes(status)))return null;
    if('name' in args&&(!text(args.name)?.trim()||args.name.length>120))return null;
    const found=members.filter(u=>(!args.name||u.name===args.name.trim())&&(!status||u.membershipStatus===status));
    if(name==='read_family'){
      if(found.length!==1)return {matches:found.length};
      const family=found[0].familyId;
      return {members:typeof family==='string'&&family.trim()?members.filter(u=>u.familyId===family)
        .map(u=>({name:text(u.name),payer:u.isFamilyPayer===true})):[]};
    }
    return {total:found.length,members:found.slice(offset,offset+30).map(u=>{
      const report=memberReport(u);
      return {name:text(u.name),
      ...(editing&&profile==='manager'&&args.name&&found.length===1?{member_id:u.id}:{}),
      primary:text(u.membershipType),secondary:(u.secondaryMemberships||[]).map(text),
      status:text(u.membershipStatus),expiry:report.expiry,exclusive:report.exclusive,profile_expiry:report.recorded,
      expired_without_active_contract:report.expired&&!report.active,plans:report.plans.map(p=>({...p,type:text(p.type)}))};})};
  }
  if(!dateOk(args.date)||('time' in args&&(typeof args.time!=='string'||!new RegExp(properties.time.pattern).test(args.time))))return null;
  const names=new Map(members.map(u=>[u.id,text(u.name)]));
  const slots=[];
  for(const [rows,gym] of [[data.sessions,false],[data.openGymSessions,true]]){
    for(const row of rows||[]){
      if(row.date!==args.date||isCancelledOccurrence(row)||row.excludedDates?.includes(args.date))continue;
      const time=gym?row.timeSlot.split('-')[0].trim():row.time;
      if(args.time&&args.time!==time)continue;
      const registered=new Set(row.registeredUsers);
      const waiting=[...new Set(row.waitlistUsers)].filter(key=>!registered.has(key));
      const kind=gym?'OPEN_GYM':row.isPersonalTraining?'PERSONAL':'GROUP';
      const assigned=gym||profile==='calendar_viewer'?null:row.isPersonalTraining?
        !!row.assignedWorkoutPlanId&&!!data.workoutPlans?.some(p=>p.id===row.assignedWorkoutPlanId):
        !!row.assignedGroupWorkoutProgramId&&!!data.groupWorkoutPrograms?.some(p=>p.id===row.assignedGroupWorkoutProgramId);
      const lookup=key=>names.get(key)??null;
      slots.push({kind,time,title:kind==='GROUP'?text(row.title):null,registered:registered.size,waiting:waiting.length,assigned,
        ...(name==='read_roster'?{names:[...registered].map(lookup),waitlist:waiting.map(lookup)}:{})});
    }
  }
  return {date:args.date,zone:'Asia/Jerusalem',slots:slots.sort((a,b)=>a.time.localeCompare(b.time))};
}

// One explicit account per role. No persistence or reuse of member grants.
const handlers=new Map();
export async function teamRead(request,env,identity){
  const url=new URL(request.url);
  const deny=()=>new Response(null,{status:404});
  const production=url.origin==='https://balywellness.com';
  if(!production && (env.BALY_TEAM_PREVIEW!=='true'||url.origin!==env.BALY_TEAM_ORIGIN||url.protocol!=='https:'||
    /(^|\.)balywellness\.com$/.test(url.hostname)||!env.CLUB_ID))return deny();
  const consent=url.pathname==='/api/team-consent';
  const channel=consent?url.searchParams.get('remote'):url.pathname.split('/agents/')[1]?.split('/')[0];
  const editing=/^preview-manager-edit-(dot|claude|grok|muse|local|other)$/.test(channel);
  if(editing && (production ? env.BALY_MANAGER_EDIT_ENABLED!=='true'
    : env.NODE_ENV==='production'||env.BALY_TEAM_MANAGER_EDIT!=='true'))return deny();
  const staff=/^preview-(manager|coach|calendar_viewer)-(dot|claude|grok|muse|local|other)$/.exec(editing?channel.replace('-edit-','-'):channel);
  const profile=staff?.[1]??/^preview-(manager|coach|calendar_viewer|trainee)$/.exec(channel)?.[1];
  if(!profile)return deny();
  if(production){
    if(env.BALY_REMOTE_PILOT_ORIGIN!==url.origin||env.BALY_SHARED_READ_ENABLED!=='true')return deny();
    if(staff ? env.BALY_STAFF_READ_ENABLED!=='true' : profile!=='manager')return deny();
    if(profile==='manager'&&env.BALY_MANAGER_READ_PILOT!=='true')return deny();
  }
  const club=env.CLUB_ID||'baly-wellness';
  if(production && club!=='baly-wellness')return deny();
  // Pin to the original club manager from ensureInitialManager. Never infer
  // access from a name, shared phone number or a client-supplied identifier.
  const accountBound=production&&profile!=='manager';
  const role=profile.toUpperCase(),id=production?(accountBound?'pending':'user-robi'):env['BALY_TEAM_'+role+'_ID'];
  const prefix='/agents/'+channel;
  if(!id||(!consent&&![prefix+'/mcp',prefix+'/connect/token',prefix+'/connect/authorize',...(staff?[prefix+'/connect/register']:[]),
    '/.well-known/oauth-protected-resource'+prefix+'/mcp','/.well-known/oauth-authorization-server'+prefix].includes(url.pathname)))return deny();
  if(consent)url.pathname='/api/connect-read';
  const scope=editing?'baly.manager.edit':'baly.'+profile+'.read';
  const key=(production?'live:':'test:')+profile;
  const catalog=profiles[profile].map(name=>({name,description:descriptions[name],inputSchema:schema(name),
    annotations:{readOnlyHint:true},securitySchemes:[{type:'oauth2',scopes:[scope]}]}));
  if(editing)catalog.push(...editCatalog);
  const team={role,scope,catalog,async run(name,args){
    const state=await env.STATE_STORE.getClubState(club);
    if(editing && editCatalog.some(t=>t.name===name))
      return prepareEdit(state,ctx,channel,name,args);
    return project(state.payload,profile,ctx.BALY_CONNECT_TRAINEE_ID,name,args,editing);
  }};
  const ctx={
    team,remotePrefix:prefix,STATE_STORE:env.STATE_STORE,CLUB_ID:club,traceReason:env.agentTrace,
    BALY_MCP_MODE:'private-read',BALY_MCP_ORIGIN:url.origin,BALY_CONNECT_TRAINEE_ID:id
  };
  const req=consent?new Request(url,request):request;
  if(staff){
    if(editing&&consent){
      if(request.method!=='POST'||request.headers.get('origin')!==url.origin||
        !request.headers.get('content-type')?.startsWith('application/json'))return deny();
      const body=await req.clone().json().catch(()=>null);
      if(body?.action==='approve'&&body.managerEdit!==true)return deny();
      if(['inspectEdit','applyEdit'].includes(body?.action))
        return reviewEdit(ctx,channel,staff[2],body,await identity());
    }
    team.renewable=true;
    team.accountBound=accountBound;
    return staffConnection(req,ctx,identity,staff[2],channel);
  }
  if(!handlers.has(key))handlers.set(key,createReadConnection(Date.now,'dot',{client:'baly-'+channel}));
  return handlers.get(key)(req,ctx,identity);
}
