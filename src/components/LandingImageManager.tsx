import React, { useEffect, useState } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';
import defaultHero from '../assets/baly-club-hero.png';
import defaultCoaching from '../assets/baly-personal-coaching.png';
import {
  getPublicLandingConfig,
  LandingImageSlot,
  PublicLandingConfig,
  resetLandingImage,
  uploadLandingImage
} from '../data/publicLanding';

const maxUploadBytes = 780_000;

const loadImage = (file: File) => new Promise<HTMLImageElement>((resolve, reject) => {
  const source = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(source);
    resolve(image);
  };
  image.onerror = () => {
    URL.revokeObjectURL(source);
    reject(new Error('לא ניתן לקרוא את התמונה שנבחרה.'));
  };
  image.src = source;
});

const canvasBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('לא ניתן לכווץ את התמונה.')), 'image/jpeg', quality);
});

const prepareLandingImage = async (file: File, slot: LandingImageSlot) => {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('יש לבחור תמונת JPG, PNG או WebP.');
  }
  const image = await loadImage(file);
  const maxWidth = slot === 'hero' ? 1920 : 1500;
  const maxHeight = slot === 'heroMobile' ? 1920 : slot === 'hero' ? 1200 : 1500;
  let scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);

  for (const quality of [0.84, 0.72, 0.6, 0.5]) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('הדפדפן לא הצליח לעבד את התמונה.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasBlob(canvas, quality);
    if (blob.size <= maxUploadBytes) return blob;
    scale *= 0.82;
  }
  throw new Error('התמונה גדולה מדי גם לאחר כיווץ. נסו תמונה קטנה יותר.');
};

import {centered,frameStyle} from './frameStyle';
import type {Frame} from '../data/publicLanding';
import {isPagesDemoMode} from '../data/appMode';

type Draft={src:string;frame:Frame;blob?:Blob};
const clamp=(n:number)=>Math.max(0,Math.min(100,n));
function Editor({slot,images,refresh}:{slot:'hero'|'coaching';images:PublicLandingConfig['images'];refresh:()=>Promise<void>}) {
  const [mobile,setMobile]=useState(false);
  const [drafts,setDrafts]=useState<Partial<Record<LandingImageSlot,Draft>>>({});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const urls=React.useRef(new Set<string>());
  useEffect(()=>()=>urls.current.forEach(url=>URL.revokeObjectURL(url)),[]);
  const drag=React.useRef<{x:number;y:number;frame:Frame;dx:number;dy:number}|null>(null);
  const key:LandingImageSlot=mobile?`${slot}Mobile`:slot;
  const hero=slot==='hero';
  const inherited=mobile&&!images[key]&&!drafts[key];
  const current=drafts[key]|| (inherited?drafts[slot]:undefined) || {
    src:images[key]||images[slot]||(hero?defaultHero:defaultCoaching),
    frame:images.frames?.[inherited?slot:key]||{...centered,x:mobile?(hero?39:58):50}
  };
  const {frame}=current;
  function setDraft(draft?:Draft){
    const previous=drafts[key];
    if(previous?.blob&&previous.src!==draft?.src&&!Object.values(drafts).some(d=>d!==previous&&d?.src===previous.src)){
      URL.revokeObjectURL(previous.src);
      urls.current.delete(previous.src);
    }
    setDrafts(old=>({...old,[key]:draft}));
    setMessage('');
  }
  function edit(change:Partial<Frame>){
    setDraft({...current,frame:{...frame,...change}});
  }
  async function run(action:()=>Promise<void>){
    setBusy(true);setMessage('');
    try{await action();}catch(e){setMessage(e instanceof Error?e.message:'הפעולה נכשלה');}
    finally{setBusy(false);}
  }
  function choose(file:File){
    void run(async()=>{
      const blob=await prepareLandingImage(file,key);
      const src=URL.createObjectURL(blob);
      urls.current.add(src);
      setDraft({blob,src,frame:centered});
    });
  }
  function save(reset=false){
    if(reset&&!window.confirm('לאפס את התמונה לתצוגה זו בלבד?'))return;
    void run(async()=>{
      if(reset)await resetLandingImage(key);
      else{
        let blob=current.blob;
        if(!blob){
          const res=await fetch(current.src);
          if(!res.ok)throw new Error('התמונה לא זמינה');
          const original=await res.blob();
          blob=original.size<=maxUploadBytes?original:await prepareLandingImage(new File([original],'photo',{type:original.type}),key);
        }
        await uploadLandingImage(key,blob,frame);
      }
      await refresh();
      setDraft();
      setMessage(reset?'התמונה אופסה':mobile?'תמונת הנייד נשמרה':'תמונת המחשב נשמרה');
    });
  }
  return <fieldset disabled={busy} className="landing-image-admin-card min-w-0">
    <div>
      <strong>{hero?'תמונת פתיחה ראשית':'תמונת הליווי האישי'}</strong>
      <div className="landing-image-admin-actions">
        {[false,true].map(m=><button key={String(m)} type="button" aria-pressed={m===mobile} onClick={()=>{setMobile(m);setMessage('');}}>
          {m?'נייד':'מחשב'}{drafts[m?`${slot}Mobile`:slot]?' •':''}</button>)}
      </div>
      <p>מידה מומלצת: <bdi>{hero?(mobile?'1080×1920 · 9:16':'1920×960 · 2:1'):'1200×1500 · 4:5'}</bdi> פיקסלים
      {inherited?' · מוצגת תמונת המחשב':''}</p>
      <div className={'frame-preview '+(hero?(mobile?'frame-phone':'frame-wide'):'frame-portrait')}>
        <img src={current.src} alt="תצוגה מקדימה" draggable={false} style={frameStyle(frame)}
          onPointerDown={e=>{
            if(busy||!e.isPrimary)return;
            const img=e.currentTarget,w=img.clientWidth,h=img.clientHeight;
            if(!img.naturalWidth)return;
            const scale=(frame.fit==='cover'?Math.max:Math.min)(w/img.naturalWidth,h/img.naturalHeight)*frame.zoom;
            drag.current={frame,x:e.clientX,y:e.clientY,dx:w-scale*img.naturalWidth,dy:h-scale*img.naturalHeight};
            img.setPointerCapture(e.pointerId);
          }}
          onLostPointerCapture={()=>{drag.current=null;}}
          onPointerMove={e=>{
            const d=drag.current;
            if(!d||busy||!e.currentTarget.hasPointerCapture(e.pointerId))return;
            edit({x:Math.abs(d.dx)<1?d.frame.x:clamp(d.frame.x+100*(e.clientX-d.x)/d.dx),
              y:Math.abs(d.dy)<1?d.frame.y:clamp(d.frame.y+100*(e.clientY-d.y)/d.dy)});
          }}/>
      </div>
      <p>גררו למיקום התמונה. החיתוך משתנה לפי גודל המסך.</p>
      <div className="landing-image-admin-actions">
        <label><ImagePlus size={16}/>בחירת תמונה<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)choose(file);
        }}/></label>
        <button type="button" aria-pressed={frame.fit==='contain'} onClick={()=>edit({...centered,fit:'contain'})}>תמונה מלאה</button>
        <button type="button" aria-pressed={frame.fit==='cover'} onClick={()=>edit(centered)}>מילוי המסגרת</button>
      </div>
      <label className="frame-scale">זום · {Math.round(frame.zoom*100)}%
        <input dir="ltr" type="range" min="1" max="3" step="0.01" value={frame.zoom} onChange={e=>edit({zoom:Number(e.target.value)})}/>
      </label>
      <div className="landing-image-admin-actions">
        <button type="button" disabled={!drafts[key]} onClick={()=>save()}>שמירה ל{mobile?'נייד':'מחשב'}</button>
        <button type="button" disabled={!drafts[key]} onClick={()=>setDraft()}>ביטול עריכה</button>
        <button type="button" disabled={!images[key]} onClick={()=>save(true)}><RotateCcw size={14}/>{mobile?'חזרה לתמונת המחשב':'ברירת מחדל'}</button>
      </div>
      <div role="status" className="text-xs mt-2">{busy?'מעבד תמונה…':message}</div>
    </div>
  </fieldset>;
}

export function LandingImageManager(){
  const [config,setConfig]=useState<PublicLandingConfig>();
  async function refresh(){setConfig(await getPublicLandingConfig());}
  useEffect(()=>{void refresh();},[]);
  return <section className="landing-image-admin">
    <div className="landing-image-admin-heading"><div><h4>תמונות דף הנחיתה</h4>
      <p>{isPagesDemoMode()?'הדגמה בלבד — השינויים נשמרים בדפדפן זה.':'שמרו כל תצוגה בנפרד כדי לפרסם באתר.'}</p>
    </div><span>מנהל בלבד</span></div>
    <div className="landing-image-admin-grid">{config&&(['hero','coaching'] as const).map(slot=>
      <Editor key={slot} slot={slot} images={config.images} refresh={refresh}/>)}</div>
  </section>;
}
