// Schedule from completion so a slow network cannot accumulate requests.
export function displayPoll(task:(signal:AbortSignal)=>Promise<void>, delay:number, immediate=false) {
  let stopped=false, failures=0, active:AbortController|undefined;
  let timer:number|undefined;
  async function run() {
    const controller=active=new AbortController();
    const timeout=window.setTimeout(()=>controller.abort(),8000);
    try {
      await task(controller.signal);
      failures=0;
    } catch {
      failures=Math.min(4,failures+1);
    } finally {
      window.clearTimeout(timeout);
      if (!stopped) timer=window.setTimeout(run,delay*2**failures);
    }
  }
  if(immediate) void run(); else timer=window.setTimeout(run,delay);
  return ()=>{stopped=true;window.clearTimeout(timer);active?.abort();};
}
