// Private IPC only. No listening socket, database client, billing or SMS jobs.
import { connectRequest, createReadConnection } from './connect-read.js';
let cached;

const waiting = new Map();
let sequence = 0;
function lookup(operation, session, name, args) {
  return new Promise(resolve => {
    const query = ++sequence;
    waiting.set(query,resolve);
    process.send({query,operation,session,name,args});
  });
}

process.on('disconnect',()=>process.exit(0));
process.on('message', async message => {
  if (message.query) {
    waiting.get(message.query)?.(message.value);
    waiting.delete(message.query);
    return;
  }
  const {ticket,url,method,headers,body,identity,club,id,origin}=message;
  let reason;
  const env = {
    ...(message.actions?{agentAction:(name,key,args)=>lookup('action',key,name,args)}:{}),
    traceReason:value=>{reason=value;},
    BALY_MCP_MODE:'private-read', BALY_MCP_ORIGIN:origin, BALY_CONNECT_TRAINEE_ID:id, CLUB_ID:club,
    STATE_STORE:{
      getSession:key=>lookup('session',key),
      getAccount:()=>lookup('account')
    },
    readProjection:(name,key)=>lookup('projection',key,name)
  };
  const request=new Request(url,{method,headers,body});
  let handle=connectRequest;
  if(message.renewable){
    env.privateLookup=lookup;
    env.durableStore={issue:(_club,_origin,_client,_previous,c)=>lookup('issue',c.session,c.booking)};
    if(new URL(url).pathname==='/mcp'){
      // A cached handler preserves rate limits, never authorization.
      const token=request.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
      const key='access:'+token;
      const access=token && await lookup('access',key);
      if(access){
        env.durable={...access,grant_id:key,user_id:id,club_id:club};
        if(cached?.key!==key)cached={key,handle:createReadConnection()};
        handle=cached.handle;
      }else handle=createReadConnection();
    }
  }
  const response=await handle(request,env,async()=>identity);
  process.send({ticket,reason,status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
});
