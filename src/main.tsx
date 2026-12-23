import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ConnectStart} from './components/AgentHub';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {ConnectionRecoveryNotice} from './components/ConnectionRecoveryNotice';
import {connectionRecovery,installRecoveryDraftGuard} from './data/connectionRecovery';
import './index.css';
import './components/connection-recovery.css';
import './prototype/connected-chat.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      {new URLSearchParams(location.search).get('connect')==='start'?<ConnectStart/>:<App />}
      <ConnectionRecoveryNotice />
    </AppErrorBoundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(()=>undefined);
  });
}

const currentEntryScript = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
installRecoveryDraftGuard(document);
let releaseCheckRunning=false;

const checkForNewRelease = async () => {
  if (!currentEntryScript || document.visibilityState === 'hidden' || releaseCheckRunning) return;
  releaseCheckRunning=true;
  const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),8000);
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}index.html?_release=${Date.now()}`, { cache: 'no-store',credentials:'omit',signal:controller.signal });
    if (!response.ok) return;
    const html = await response.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const nextSource = parsed.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
    if(nextSource){
      const nextEntry=new URL(nextSource,response.url);
      if(nextEntry.origin===window.location.origin && nextEntry.href!==currentEntryScript)connectionRecovery.offerUpdate(nextEntry.pathname);
    }
  } catch {
    // An offline device will retry when it becomes visible or reconnects.
  }finally{window.clearTimeout(timer);releaseCheckRunning=false;}
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'BALY_RELEASE_AVAILABLE' || event.data?.type === 'BALY_RELEASE_UPDATED') void checkForNewRelease();
  });
}
window.addEventListener('online', () => void checkForNewRelease());
window.addEventListener('pageshow',()=>void checkForNewRelease());
void checkForNewRelease();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void checkForNewRelease();
});
window.setInterval(() => void checkForNewRelease(), 5 * 60 * 1000);
