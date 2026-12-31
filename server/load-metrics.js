import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

// Aggregate only: no request paths, headers, bodies, identities or error text.
export function startLoadMetrics(store) {
  const lag = monitorEventLoopDelay({resolution: 50});
  lag.enable();
  let cpu = process.cpuUsage(), start = performance.now(), buckets = {};
  let peakWaiting = 0;
  setInterval(() => {
    const next = process.cpuUsage(), now = performance.now();
    console.info(JSON.stringify({
      metric: 'runtime-minute', at: new Date().toISOString(),
      cpuCorePercent: Math.round((next.user + next.system - cpu.user - cpu.system) / (10 * (now - start))),
      loopMaxMs: Math.round(lag.max / 1e6), pool: store.poolStats(), peakWaiting, buckets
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
      : route === '/healthz' ? 'health' : 'other';
    res.once('close', () => {
      const b = buckets[key] ??= {count:0, slow:0, maxMs:0, serverErrors:0, aborted:0};
      const ms = Math.round(performance.now() - at);
      b.count++;
      if (!res.writableFinished) b.aborted++;
      if (res.statusCode >= 500) b.serverErrors++;
      if (ms >= 1000) b.slow++;
      b.maxMs = Math.max(b.maxMs, ms);
      peakWaiting = Math.max(peakWaiting, store.poolStats().waiting);
    });
  };
}
