// Request-local diagnostics only: no user IDs, URLs/queries, bodies, credentials,
// payment references, provider responses or cross-request caches.
const watched = new Set(['/api/bootstrap','/api/auth/session','/api/state','/api/bookings/calendar',
  '/api/payments/rivhit/create','/api/payments/rivhit/family-split/create',
  '/api/payments/rivhit/family-split/status','/api/payments/rivhit/checkout-recovery']);
const now = () => performance.now();
export async function measureRequestStage(env, stage, operation) {
  const metrics = env.REQUEST_TIMING;
  if (!metrics) return operation();
  const start = now();
  metrics[stage === 'provider' ? 'providerRequests' : stage === 'read' ? 'dbReads' : 'dbWrites']++;
  try { return await operation(); }
  finally { metrics[stage === 'provider' ? 'providerMs' : 'dbMs'] += now() - start; }
}
export async function withRequestTiming(request, env, operation) {
  const path = new URL(request.url).pathname;
  if (!watched.has(path)) return operation(env);
  const start = now();
  const metrics = {requestId:crypto.randomUUID(),recordedAt:new Date().toISOString(),operation:path,method:request.method,
    dbReads:0,dbWrites:0,dbMs:0,providerRequests:0,providerMs:0};
  const scoped = {...env,REQUEST_TIMING:metrics};
  if (env.STATE_STORE) scoped.STATE_STORE = new Proxy(env.STATE_STORE, {
    get(target, key) {
      const value = Reflect.get(target,key);
      if (typeof value !== 'function') return value;
      const stage = /^(get|list)/.test(String(key)) ? 'read' : /^(put|save|update|create|upsert|delete|reserve|claim|release|mark|consume|rename)/.test(String(key)) ? 'write' : null;
      return (...args) => stage ? measureRequestStage(scoped,stage,()=>Reflect.apply(value,target,args)) : Reflect.apply(value,target,args);
    }
  });
  let status = 500;
  try {
    const response = await operation(scoped);
    status = response.status;
    const headers = new Headers(response.headers);
    headers.set('X-Request-Id',metrics.requestId);
    headers.set('Server-Timing',`db;dur=${metrics.dbMs.toFixed(1)}, provider;dur=${metrics.providerMs.toFixed(1)}, total;dur=${(now()-start).toFixed(1)}`);
    return new Response(response.body,{status,statusText:response.statusText,headers});
  } finally {
    const record = {...metrics,dbMs:Math.round(metrics.dbMs),providerMs:Math.round(metrics.providerMs),durationMs:Math.round(now()-start),status};
    // Diagnostics must never turn a completed payment operation into a failed response.
    try {
      if (typeof env.REQUEST_TIMING_LOG === 'function') env.REQUEST_TIMING_LOG(record);
      else if (record.durationMs >= 1000 || path.startsWith('/api/payments/')) console.info('Application request timing',JSON.stringify(record));
    } catch { /* Observability is best-effort. */ }
  }
}
