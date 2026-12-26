import { MembershipPlanConfig } from '../types';
import { isPagesDemoMode } from './appMode';
import { BALY_APP_ORIGIN, isBalyLandingLocation } from './publicSiteRouting';

export type PublicLandingConfig = {
  surface: 'app' | 'landing';
  appUrl: string;
  landingUrl: string;
  plans: MembershipPlanConfig[];
  businessDetails?: import('../types').SystemSettings['businessDetails'];
  images: {
    hero: string | null;
    coaching: string | null;
    heroMobile?: string | null;
    coachingMobile?: string | null;
    frames?: Partial<Record<LandingImageSlot,Frame>>;
  };
};

export type LandingImageSlot = 'hero' | 'coaching' | 'heroMobile' | 'coachingMobile';
export type Frame={fit:'cover'|'contain';x:number;y:number;zoom:number};
const demoKey='baly-demo-frames-v1';
function demoImages():PublicLandingConfig['images'] {
  try{return JSON.parse(localStorage.getItem(demoKey)||'null')||{hero:null,coaching:null};}
  catch{return {hero:null,coaching:null};}
}

const apiBase = () => (import.meta.env.VITE_API_URL || import.meta.env.VITE_AI_API_URL || import.meta.env.VITE_PAYMENT_API_URL || '').replace(/\/$/, '');

const localConfig = (): PublicLandingConfig => {
  const url = new URL(window.location.href);
  const explicitSurface = url.searchParams.get('surface');
  const surface = isBalyLandingLocation(url.href) || explicitSurface === 'landing' || (explicitSurface !== 'app' && /\/landing\/?$/.test(url.pathname))
    ? 'landing'
    : 'app';
  const appUrl = new URL(import.meta.env.BASE_URL, isBalyLandingLocation(url.href) ? BALY_APP_ORIGIN : window.location.origin);
  appUrl.searchParams.set('surface', 'app');
  return {
    surface,
    appUrl: appUrl.toString(),
    landingUrl: surface === 'landing' ? window.location.href : '',
    plans: [],
    businessDetails: { legalName: 'BALY WELLNESS', managerName: 'רובי באלי', phone: '054-6995885', address: 'מושב שילת' },
    images: isPagesDemoMode()?demoImages():{ hero: null, coaching: null }
  };
};

const readJson = async <T>(response: Response): Promise<T> => {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((result as { message?: string }).message || 'שירות דף הנחיתה אינו זמין כרגע.');
  return result as T;
};

export const getPublicLandingConfig = async (): Promise<PublicLandingConfig> => {
  if (isPagesDemoMode()) return localConfig();
  const preview = /\/landing\/?$/.test(window.location.pathname) ? '?surface=landing' : '';
  try {
    const response = await fetch(`${window.location.origin}/api/public/landing${preview}`, { credentials: 'include' });
    const config = await readJson<PublicLandingConfig>(response);
    if (!['app', 'landing'].includes(config.surface) || !config.images || !Array.isArray(config.plans)) {
      throw new Error('Invalid public landing configuration');
    }
    return config;
  } catch {
    return localConfig();
  }
};

export const uploadLandingImage = async (slot: LandingImageSlot, image: Blob, frame:Frame) => {
  if(isPagesDemoMode()){
    const src=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=()=>reject(new Error('שגיאה בקריאת קובץ'));
      reader.readAsDataURL(image);
    });
    const images=demoImages();
    localStorage.setItem(demoKey,JSON.stringify({...images,[slot]:src,frames:{...images.frames,[slot]:frame}}));
    return;
  }
  const params=new URLSearchParams({fit:frame.fit,x:String(frame.x),y:String(frame.y),zoom:String(frame.zoom)});
  const response = await fetch(`${apiBase()}/api/landing-media/${slot}?${params}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': image.type },
    body: image
  });
  return readJson<{ ok: true; slot: LandingImageSlot; size: number; updatedAt: string }>(response);
};

export const resetLandingImage = async (slot: LandingImageSlot) => {
  if(isPagesDemoMode()){
    const images=demoImages();
    images[slot]=null;
    if(images.frames)delete images.frames[slot];
    localStorage.setItem(demoKey,JSON.stringify(images));
    return;
  }
  const response = await fetch(`${apiBase()}/api/landing-media/${slot}`, {
    method: 'DELETE',
    credentials: 'include'
  });
  return readJson<{ ok: true; slot: LandingImageSlot }>(response);
};
