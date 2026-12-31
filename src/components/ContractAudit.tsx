import React, {useEffect,useRef,useState} from 'react';
import {isPagesDemoMode} from '../data/appMode';

const labels:Record<string,string>={
  MATCH:'הוראה פעילה ומספר החיובים תואם',NO_CHARGES:'הוראה פעילה, אין חיובים ברווחית',
  DIFFERENCE:'חיובים ברווחית שאינם תואמים לרישום',REVIEW:'פרטי ההוראה לא אומתו',
  HISTORY_REVIEW:'הוראה פעילה, היסטוריית החיוב דורשת בירור',UNAVAILABLE:'אין תשובה'
};
type Task={seriesId:string;ids:string[]};
async function audit(body:object,signal:AbortSignal){
  const base=(import.meta.env.VITE_PAYMENT_API_URL||window.location.origin).replace(/\/$/,'');
  const res=await fetch(base+'/api/payments/rivhit/admin/contract-audit',{method:'POST',credentials:'include',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  if(!res.ok)throw new Error();
  return res.json();
}
export function ContractAudit({onResults}:{onResults:(data:Record<string,string[]>)=>void}){
  const controller=useRef<AbortController|null>(null);
  const [progress,setProgress]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function run(){
    if(controller.current||isPagesDemoMode())return;
    const current=new AbortController();
    controller.current=current;setBusy(true);onResults({});setProgress('טוען הוראות…');
    const results:Record<string,string[]>={};
    try{
      const {tasks}:{tasks:Task[]}=await audit({action:'list'},current.signal);
      let n=0;
      for(const task of tasks){
        const result=await audit({action:'inspect',seriesId:task.seriesId},current.signal);
        if(!Object.hasOwn(labels,result.status))throw new Error();
        for(const id of result.ids)results[id]=[...(results[id]||[]),result.status];
        onResults({...results});setProgress('נבדקו '+(++n)+' מתוך '+tasks.length+' הוראות');
        await new Promise(resolve=>setTimeout(resolve,400));
      }
      setProgress('הבדיקה הסתיימה · '+n+' הוראות · '+new Date().toLocaleTimeString('he-IL'));
    }catch{setProgress('הבדיקה נעצרה. מוצגות תוצאות חלקיות בלבד.');}
    finally{controller.current=null;setBusy(false);}
  }
  return <div className="space-y-2">
    <button type="button" className="rounded-xl bg-amber-300 text-slate-950 font-bold p-3" disabled={isPagesDemoMode()}
      onClick={()=>busy?controller.current?.abort():run()}>{busy?'עצירת בדיקה':'בדיקת הוראות מול רווחית · קריאה בלבד'}</button>
    <p role="status">{isPagesDemoMode()?'בסביבת הדגמה אין פנייה לרווחית':progress}</p>
  </div>;
}
export const auditLabels=labels;
