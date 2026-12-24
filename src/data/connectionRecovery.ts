export type RecoveryDiagnostic={time:string;operation:string;method:string;release:string;browser:string;online:boolean;kind:'OFFLINE'|'CONNECTION_FAILED'};
export type RecoverySnapshot={update:boolean;problem:boolean;delayed?:boolean;diagnostic?:RecoveryDiagnostic;probe:'idle'|'checking'|'reachable'|'failed';blocked:boolean};
type Poll='state'|'calendar';
type Dependencies={fetch:typeof fetch;online:()=>boolean;release:()=>string;browser:()=>string;blocked:()=>boolean;reload:()=>void;report:(d:RecoveryDiagnostic)=>void;probeUrl:string};
const operation=(url:string)=>{
  // Never retain paths containing IDs, query strings, request bodies or tokens.
  let path='';try{path=new URL(url,'https://fixture.invalid').pathname;}catch{return 'OTHER';}
  if(path.endsWith('/api/auth/request-phone-code'))return 'SMS_CODE_REQUEST';
  if(path.includes('/api/auth/'))return 'AUTH';
  if(path.includes('/api/payments/'))return 'PAYMENT';
  if(path.endsWith('/api/state'))return 'CLUB_STATE';
  return 'OTHER';
};
export function createConnectionRecovery(deps:Dependencies){
  let snapshot:RecoverySnapshot={update:false,problem:false,probe:'idle',blocked:false},writes=0;
  const listeners=new Set<()=>void>();
  const failures={state:0,calendar:0};
  const unavailable=new Set<string>();
  let offered='',muted=false;
  const releaseKey='baly-dismissed-release';
  const publish=(patch:Partial<RecoverySnapshot>)=>{snapshot={...snapshot,...patch};listeners.forEach(listener=>listener());};
  const blocked=()=>{try{return writes>0 || deps.blocked();}catch{return true;}};
  return {
    getSnapshot:()=>snapshot,
    subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};},
    offerUpdate(version=''){
      if(version){
        if(version===offered)return;
        offered=version;
        try{if(localStorage.getItem(releaseKey)===version)return;}catch{/* in-memory fallback */}
      }
      publish({update:true});
    },
    dismiss(){
      if(snapshot.problem){publish({problem:false,diagnostic:undefined,probe:'idle',blocked:false});return;}
      if(snapshot.update&&offered)try{localStorage.setItem(releaseKey,offered);}catch{/* private browsing */}
      if(snapshot.delayed)muted=true;
      publish({update:false,delayed:false,blocked:false});
    },
    async fetch(input:RequestInfo|URL,init?:RequestInit,poll?:Poll){
      const method=(init?.method || (typeof Request!=='undefined' && input instanceof Request ? input.method:'GET')).toUpperCase();
      const mutation=!['GET','HEAD','OPTIONS'].includes(method);
      if(mutation)writes++;
      const background=method==='GET'?poll:undefined;
      const url=typeof input==='string' ? input:input instanceof URL ? input.href:input.url;
      const path=url.split(/[?#]/,1)[0];
      const read=['/api/bootstrap','/api/auth/session','/api/state','/api/bookings/calendar-view','/api/push/public-key'].find(p=>path.endsWith(p));
      const channel=background==='calendar'?'calendar':read==='/api/state'?'state':read || 'other';
      try{
        let response:Response;
        try{response=await deps.fetch(input,init);}
        catch(error){
          if(method!=='GET'||!read||background||!(error instanceof TypeError)||!deps.online()||init?.signal?.aborted)throw error;
          await new Promise(resolve=>setTimeout(resolve,600));
          if(init?.signal?.aborted)throw new DOMException('Aborted','AbortError');
          response=await deps.fetch(input,init);
        }
        if(response.ok&&method==='GET'&&unavailable.delete(channel)&&!unavailable.size&&failures.state<3&&failures.calendar<3){
          muted=false;
          publish({delayed:false});
        }
        if(background&&response.ok){
          failures[background]=0;
          if(!unavailable.size&&failures.state<3&&failures.calendar<3){
            muted=false;
            if(snapshot.delayed)publish({delayed:false});
          }
        }
        return response;
      }
      catch(error){
        if(init?.signal?.aborted || (error instanceof Error && error.name==='AbortError'))throw error;
        const diagnostic:RecoveryDiagnostic={time:new Date().toISOString(),operation:operation(url),method,
          release:deps.release(),browser:deps.browser(),online:deps.online(),kind:deps.online() ? 'CONNECTION_FAILED':'OFFLINE'};
        if(background){
          if(++failures[background]===3&&!muted&&!snapshot.delayed)publish({delayed:true});
        }else if(!mutation){
          unavailable.add(channel);
          if(!muted)publish(snapshot.problem?{delayed:true}:{delayed:true,diagnostic});
        }else if(!path.endsWith('/api/push/subscriptions'))publish({problem:true,diagnostic,probe:'idle'});
        try{deps.report(diagnostic);}catch{/* Diagnostics must never replay or mask a failed request. */}
        // A failed mutation might have reached the server. Never replay it.
        const message=mutation
          ? 'החיבור נקטע ולא התקבלה תשובה. ייתכן שהפעולה נקלטה; היא לא נשלחה שוב אוטומטית. בדקו את המצב לפני ניסיון נוסף.'
          : 'לא התקבלה תשובה מהאתר. בדקו את החיבור ונסו שוב.';
        // Existing read/verify-only approval retries classify network failures by
        // type. Preserve that contract, without introducing any mutation retry.
        const friendly=error instanceof TypeError ? new TypeError(message):new Error(message);
        if(error instanceof Error && error.name==='TimeoutError')friendly.name='TimeoutError';
        throw friendly;
      }finally{if(mutation)writes--;}
    },
    async probe(){
      if(snapshot.probe==='checking')return;
      publish({probe:'checking'});
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
      try{
        const response=await deps.fetch(deps.probeUrl,{method:'GET',credentials:'omit',cache:'no-store',signal:controller.signal});
        await response.body?.cancel();publish({probe:response.ok ? 'reachable':'failed'});
      }catch{publish({probe:'failed'});}finally{clearTimeout(timer);}
    },
    reload(){if(blocked()){publish({blocked:true});return false;}deps.reload();return true;},
  };
}

const guards=new Set<()=>boolean>();
export const registerRecoveryGuard=(guard:()=>boolean)=>{guards.add(guard);return()=>{guards.delete(guard);};};
const inputDrafts=new Set<Element>();
const values=new WeakMap<Element,string>();
const valueOf=(el:Element)=>el instanceof HTMLInputElement && ['checkbox','radio'].includes(el.type)
  ? String(el.checked):'value' in el ? String(el.value):el.textContent || '';
export function installRecoveryDraftGuard(doc:Document){
  const editable=(target:EventTarget|null)=>target instanceof Element
    && target.matches('input:not([type="hidden"]):not([type="button"]):not([type="submit"]),textarea,select,[contenteditable="true"]')
    && !target.closest('[data-recovery-disposable="true"],.connection-recovery');
  const focus=(event:Event)=>{if(editable(event.target)){const el=event.target as Element;if(!values.has(el))values.set(el,valueOf(el));}};
  const edit=(event:Event)=>{if(editable(event.target)){const el=event.target as Element;
    if(values.has(el) && values.get(el)===valueOf(el))inputDrafts.delete(el);else inputDrafts.add(el);}};
  doc.addEventListener('focusin',focus);doc.addEventListener('input',edit);doc.addEventListener('change',edit);
  return()=>{doc.removeEventListener('focusin',focus);doc.removeEventListener('input',edit);doc.removeEventListener('change',edit);inputDrafts.clear();};
}
function reloadBlocked(){
  if([...guards].some(guard=>{try{return guard();}catch{return true;}}))return true;
  for(const el of inputDrafts){if(!el.isConnected)inputDrafts.delete(el);else return true;}
  try{if(typeof sessionStorage!=='undefined' && sessionStorage.getItem('baly_rivhit_pending_payment_v1'))return true;}catch{return true;}
  return typeof document!=='undefined' && Boolean(document.querySelector(
    '[data-recovery-protected="true"],[role="dialog"],[aria-label="סיכום מהשרת המקורי לפני אישור"]'));
}
const release=()=>{
  if(typeof document==='undefined')return 'unknown';
  const src=document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src || '';
  const name=src.split('/').pop()?.split('?')[0] || '';
  return /^[\w.-]{1,100}$/.test(name) ? name:'unknown';
};
const browser=()=>{
  const ua=typeof navigator==='undefined' ? '':navigator.userAgent;
  return /SamsungBrowser/.test(ua) ? 'Samsung Internet':/Edg/.test(ua) ? 'Edge':/Firefox/.test(ua) ? 'Firefox':/Chrome|CriOS/.test(ua) ? 'Chrome':/Safari/.test(ua) ? 'Safari':'Other';
};
export const connectionRecovery=createConnectionRecovery({
  fetch:(input,init)=>globalThis.fetch(input,init),online:()=>typeof navigator==='undefined' || navigator.onLine!==false,
  release,browser,blocked:reloadBlocked,reload:()=>window.location.reload(),
  report:diagnostic=>console.warn('BALY connection diagnostic',diagnostic),
  probeUrl:typeof window==='undefined' ? '/index.html':new URL(`${import.meta.env.BASE_URL || '/'}index.html`,window.location.origin).href,
});
export const recoveryFetch=(input:RequestInfo|URL,init?:RequestInit,poll?:Poll)=>connectionRecovery.fetch(input,init,poll);
