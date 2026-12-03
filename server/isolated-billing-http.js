// Loopback-only fixture HTTP host. No registration/OTP or real user session.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {isIsolatedBillingService} from './isolated-membership-billing.js';

export function createIsolatedBillingHttp(service){
  if(!isIsolatedBillingService(service))throw new Error('ISOLATED_BILLING_SERVICE_REQUIRED');
  const sessions=new Map();
  return createServer(async(req,res)=>{
    const send=(status,body,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",...headers});res.end(JSON.stringify(body));};
    try{
      if(!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
        || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || ''))return send(403,{code:'LOOPBACK_REQUIRED'});
      const origin=`http://${req.headers.host}`,url=new URL(req.url,origin);
      if(req.headers.origin && req.headers.origin!==origin)return send(403,{code:'ORIGIN_DENIED'});
      if(req.method==='GET' && url.pathname==='/healthz')return send(200,{ok:true,fixtureOnly:true,realProvider:false});
      let body={};
      if(req.method==='POST'){
        if(!req.headers['content-type']?.startsWith('application/json'))return send(415,{code:'JSON_REQUIRED'});
        let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>16384)return send(413,{code:'REQUEST_TOO_LARGE'});chunks.push(chunk);}
        body=JSON.parse(Buffer.concat(chunks).toString());
        if(!body || Array.isArray(body) || typeof body!=='object')return send(400,{code:'INVALID_BODY'});
      }
      if(req.method==='POST' && url.pathname==='/fixture-login'){
        // Deliberately labeled fixture identities, never production accounts.
        if(Object.keys(body).some(key=>!['actor','seriesId'].includes(key)))return send(400,{code:'INVALID_BODY'});
        const roles={manager:{id:'fixture-manager',role:'MANAGER'},payer:{id:'fixture-a',role:'TRAINEE'},
          child:{id:'fixture-b',role:'TRAINEE'},outsider:{id:'fixture-outsider',role:'TRAINEE'}};
        if(!Object.hasOwn(roles,body.actor))return send(403,{code:'FIXTURE_ACTOR_REQUIRED'});
        const token=randomBytes(24).toString('hex');sessions.set(token,{...roles[body.actor],seriesId:body.seriesId,expires:Date.now()+3600000});
        return send(200,{fixtureOnly:true},{'Set-Cookie':`isolated_billing_session=${token}; HttpOnly; SameSite=Strict; Path=/`});
      }
      const token=req.headers.cookie?.match(/(?:^|;\s*)isolated_billing_session=([a-f0-9]+)/)?.[1],actor=sessions.get(token);
      if(!actor || actor.expires<Date.now())return send(401,{code:'AUTH_REQUIRED'});
      const seriesId=req.method==='GET' ? url.searchParams.get('seriesId'):body.seriesId;
      if(req.method==='GET' && url.pathname==='/api/isolated-billing/state')return send(200,await service.view(seriesId,actor));
      if(req.method!=='POST')return send(404,{code:'NOT_FOUND'});
      if(url.pathname==='/api/isolated-billing/freeze' || url.pathname==='/api/isolated-billing/cancel'){
        if(Object.keys(body).some(key=>!['seriesId','memberId','month','effectiveDate','requestId'].includes(key)))return send(400,{code:'INVALID_BODY'});
        return send(200,await service.request(seriesId,actor,url.pathname.endsWith('freeze') ? 'freeze':'cancel',body));
      }
      if(actor.role!=='MANAGER')return send(403,{code:'FORBIDDEN'});
      if(url.pathname==='/api/isolated-billing/seed'){
        if(Object.keys(body).some(key=>!['seriesId','kind','alreadyPaid'].includes(key)))return send(400,{code:'INVALID_BODY'});
        if(body.alreadyPaid!==undefined && typeof body.alreadyPaid!=='boolean')return send(400,{code:'INVALID_BODY'});
        return send(200,await service.seed(seriesId,body.kind,body.alreadyPaid));
      }
      if(Object.keys(body).some(key=>key!=='seriesId'))return send(400,{code:'INVALID_BODY'});
      if(url.pathname==='/api/isolated-billing/tick')return send(200,await service.tick(seriesId));
      if(url.pathname==='/api/isolated-billing/mock-cycle')return send(200,await service.completeMockPeriod(seriesId));
      if(url.pathname==='/api/isolated-billing/deliver')return send(200,{delivered:await service.deliver()});
      return send(404,{code:'NOT_FOUND'});
    }catch(error){
      const code=/^[A-Z_]{3,80}$/.test(error.message || '') ? error.message:'ISOLATED_BILLING_TEST_FAILED';
      return send(code==='AUTH_REQUIRED' ? 401:code==='FORBIDDEN' ? 403:code==='SIMULATED_PROCESS_STOP' ? 503:409,{code,fixtureOnly:true});
    }
  });
}

export function startIsolatedBillingScheduler(service,intervalMs=1000){
  if(!isIsolatedBillingService(service) || !Number.isInteger(intervalMs) || intervalMs<20)throw new Error('ISOLATED_BILLING_SERVICE_REQUIRED');
  let pending=null,stopped=false;
  const run=()=>{
    if(stopped || pending)return;
    pending=service.runDue().catch(()=>{/* The durable journal is reconciled by the next fixture tick. */}).finally(()=>{pending=null;});
  };
  const timer=setInterval(run,intervalMs);timer.unref?.();
  return async()=>{stopped=true;clearInterval(timer);await pending;};
}
