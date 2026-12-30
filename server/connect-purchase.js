import {randomUUID} from 'node:crypto';
import {canPurchasePlan} from '../shared/youth-plan.js';

const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const str={type:'string'};
const counts=[1,4,8,12];
const securitySchemes=[{type:'oauth2',scopes:['baly.read','baly.book']}];
const fields={member:str,plan:str,count:{type:'integer',enum:counts}};
export const purchaseTools=[
  ['read_purchase_options','Read own plans and, for a family payer only, linked member names and plans. Prices before discounts. Never guess member references.',object({})],
  ['prepare_purchase','Draft only. Use references from read_purchase_options. One line per plan or add-on. Omitted family members are skipped. Return the private link for site confirmation within five minutes; never open it or ask for payment data.',object({
    kind:{type:'string',enum:['PERSONAL','FAMILY']},lines:{type:'array',minItems:1,maxItems:30,items:object(fields,['member','plan'])},
    grouping:{type:'string',enum:['COMBINED','SEPARATE']},discountCode:str
  },['kind','lines'])]
].map(([name,description,inputSchema])=>({name,title:name==='read_purchase_options'?'My purchase options':'Prepare purchase for review',description,inputSchema,securitySchemes,_meta:{securitySchemes},
  annotations:{readOnlyHint:name==='read_purchase_options',destructiveHint:false,openWorldHint:false}}));

const validKeys=(value,keys)=>value && typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
const card=p=>p.supportsTrainingCard && (p.billingPeriod?p.billingPeriod==='SESSION_PACK':p.priceUnit==='SESSION');
export function createPurchasePlanner(id){
  const refs=new Map([[id,'self']]);
  function context(data){
    const eligible=u=>u.role==='TRAINEE'&&!u.registrationIncomplete&&!data.deletedUserIds?.includes(u.id);
    const owner=data?.users?.find(u=>u.id===id&&eligible(u));
    if(!owner)return null;
    const family=owner.isFamilyPayer && owner.familyId && (!owner.familyPayerId||owner.familyPayerId===id)
      ?data.users.filter(u=>eligible(u)&&!u.isFamilyPayer&&u.id!==id&&u.familyId===owner.familyId&&u.familyPayerId===id):[];
    const plans=(data.settings?.membershipPlans||[]).filter(p=>p.active&&p.id!=='FAMILY_MEMBERSHIP'&&['PRIMARY','ADD_ON'].includes(p.category));
    return {owner,members:[owner,...family],plans};
  }
  function options(data){
    const ctx=context(data);
    if(!ctx)return null;
    return {members:ctx.members.map(u=>{
      if(!refs.has(u.id))refs.set(u.id,randomUUID());
      return {member:refs.get(u.id),name:u.name,currentPlan:u.membershipType,expiry:u.membershipExpiry,
        allowedPlans:ctx.plans.filter(p=>canPurchasePlan(p,u)).map(p=>p.id)};
    }),plans:ctx.plans.map(p=>({id:p.id,label:p.label,category:p.category,basePrice:p.price,period:p.billingPeriod,
      paymentMode:p.paymentMode,counts:card(p)?counts:undefined}))};
  }
  function prepare(data,args){
    const ctx=context(data);
    if(!ctx||!validKeys(args,['kind','lines','grouping','discountCode'])||!['PERSONAL','FAMILY'].includes(args.kind)||
      !Array.isArray(args.lines)||!args.lines.length||args.lines.length>30)return null;
    const family=args.kind==='FAMILY';
    if(family?(ctx.members.length<2||ctx.members.length>6||!['SEPARATE','COMBINED',undefined].includes(args.grouping)):args.grouping!==undefined)return null;
    if(args.discountCode!==undefined && (typeof args.discountCode!=='string'||!args.discountCode.trim()||args.discountCode.length>64))return null;
    const chosen=new Map();
    for(const line of args.lines){
      if(!validKeys(line,Object.keys(fields))||typeof line.member!=='string'||typeof line.plan!=='string')return null;
      const person=ctx.members.find(u=>refs.get(u.id)===line.member);
      const plan=ctx.plans.find(p=>p.id===line.plan);
      if(!person||(!family&&person.id!==id)||!plan||!canPurchasePlan(plan,person)||
        (card(plan)?!counts.includes(line.count):line.count!==undefined))return null;
      const rows=chosen.get(person.id)||[];
      if(rows.some(r=>r.membershipType===plan.id))return null;
      const selection={membershipType:plan.id,...(line.count?{trainingSessionsCount:line.count}:{})};
      if(plan.category==='PRIMARY')rows.unshift(selection);else rows.push(selection);
      chosen.set(person.id,rows);
    }
    const common={change:'PURCHASE',discountCode:args.discountCode?.trim()};
    if(!family){
      const selections=chosen.get(id);
      const first=ctx.plans.find(p=>p.id===selections[0].membershipType);
      return {...common,membershipType:first.id,individualSelections:selections,mode:first.category==='PRIMARY'?'PRIMARY':'ADDON'};
    }
    const familyMemberPlans=ctx.members.map(u=>{
      const [first,...additionalPlans]=chosen.get(u.id)||[];
      return {memberId:u.id,memberName:u.name,...(first?{...first,additionalPlans,participation:'INCLUDED'}:
        {membershipType:u.membershipType||'OPEN_GYM',participation:'SKIP'})};
    });
    return {...common,mode:'PRIMARY',membershipType:'FAMILY_MEMBERSHIP',familyMemberPlans,
      familyMembersCount:familyMemberPlans.length,familyName:ctx.owner.familyName||ctx.owner.name,
      familyBillingMode:'CUSTOM_COMBINED',familyPaymentGrouping:args.grouping||'COMBINED'};
  }
  function checkReview(summary,data){
    const ctx=context(data);
    const members=summary.familyMemberPlans;
    if(!ctx||members&&members.length!==ctx.members.length)return false;
    return (members||[{memberId:id}]).every(row=>{
      const u=ctx.members.find(m=>m.id===row.memberId);
      return u&&(!members||u.name===row.memberName)&&(row.participation==='SKIP'||
        (summary.individualSelections||[row,...row.additionalPlans]).every(s=>ctx.plans.some(p=>p.id===s.membershipType&&canPurchasePlan(p,u))));
    });
  }
  return {options,prepare,checkReview};
}
