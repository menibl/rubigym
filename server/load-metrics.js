import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

// Aggregate only: no request paths, headers, bodies, identities or error text.
export function authBucket(url) {
  const [path, query] = (url || '').split('?', 2);
  const action = path === '/api/auth/request-phone-code' ? 'sms'
    : path === '/api/auth/phone-login' || path === '/api/auth/login' ? 'login'
    : path === '/api/auth/session' ? 'session' : null;
  return action && action + (new URLSearchParams(query).get('display') === 'installed' ? 'Installed' : 'Default');
}

export function startLoadMetrics(store) {
  const lag = monitorEventLoopDelay({resolution: 50});
  lag.enable();
  let cpu = process.cpuUsage(), start = performance.now(), buckets = {};
  let peakWaiting = 0;
  setInterval(() => {
    const next = process.cpuUsage(), now = performance.now();
    const pool = store.poolStats();
    const loopMaxMs = Math.round(lag.max / 1e6);
    if (Math.max(pool.waiting, peakWaiting) >= 5 || loopMaxMs >= 2000)
      console.warn(JSON.stringify({metric:'runtime-pressure', loopMaxMs, waiting:pool.waiting, peakWaiting}));
    console.info(JSON.stringify({
      metric: 'runtime-minute', at: new Date().toISOString(),
      cpuCorePercent: Math.round((next.user + next.system - cpu.user - cpu.system) / (10 * (now - start))),
      loopMaxMs, pool, peakWaiting, buckets
    }));
    lag.reset();
    cpu = next; start = now; buckets = {}; peakWaiting = 0;
  }, 60000).unref();
  return (url, res) => {
    const at = performance.now();
    const route = url?.split('?', 1)[0];
    const key = route === '/api/state' ? 'state' : route === '/api/bookings/calendar-view' ? 'calendar'
      : route === '/api/live-display/active' ? 'tvActive'
      : route?.startsWith('/api/live-display/') ? 'tvRemote'
      : route === '/healthz' ? 'health' : authBucket(url) || 'other';
    res.once('close', () => {
      const b = buckets[key] ??= {count:0, slow:0, maxMs:0, serverErrors:0, clientErrors:0, aborted:0};
      const ms = Math.round(performance.now() - at);
      b.count++;
      if (!res.writableFinished) b.aborted++;
      if (res.statusCode >= 500) b.serverErrors++;
      else if (res.statusCode >= 400) b.clientErrors++;
      if (ms >= 1000) b.slow++;
      b.maxMs = Math.max(b.maxMs, ms);
      peakWaiting = Math.max(peakWaiting, store.poolStats().waiting);
    });
  };
}
