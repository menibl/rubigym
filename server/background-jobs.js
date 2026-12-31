// Independent single-flight timers. Log only fixed labels and elapsed time.
export function scheduleJob(name, delay, task, log = console.info) {
  let running = false;
  const run = async () => {
    if (running) {
      log(JSON.stringify({metric:'background-job',name,status:'busy'}));
      return;
    }
    running = true;
    const started = performance.now();
    let status = 'ok';
    try { await task(); }
    catch { status = 'failed'; }
    finally {
      running = false;
      log(JSON.stringify({metric:'background-job',name,status,ms:Math.round(performance.now()-started)}));
    }
  };
  let interval;
  const start = () => {
    interval = setInterval(run, 60000);
    interval.unref?.();
    void run();
  };
  const timer = delay ? setTimeout(start, delay) : undefined;
  timer?.unref?.();
  if (!delay) start();
  return () => { clearTimeout(timer); clearInterval(interval); };
}
