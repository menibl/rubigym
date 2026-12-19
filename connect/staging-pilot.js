import {pilotAccess} from './access.js';
import {createReadConnection} from '../server/connect-read.js';
import {actionPilot} from '../server/connect-actions.js';

// Test harness only. Trusted fixture chooses the member; never take it from MCP arguments.
export function stagingPilot(members,store){
  const access=pilotAccess(members);
  const handlers=new WeakMap();
  function connection(id,agent){
    const entry=access.get(id,agent);
    if(!entry) throw Error('Not enabled');
    if(handlers.has(entry)) return handlers.get(entry);
    const live=()=>access.get(id,agent)===entry;
    const origin='https://pilot.test',club='fixture';
    const handle=createReadConnection(Date.now,agent);
    const env={BALY_CONNECT_TRAINEE_ID:id,CLUB_ID:club,BALY_MCP_ORIGIN:origin,
      BALY_MCP_MODE:'private-read',STATE_STORE:store};
    if(entry.mode==='book'){
      const actions=actionPilot({store,club,id,origin,live});
      env.agentAction=(name,session,args)=>actions.run(name,args,session);
    }
    const route=async(req,identity)=>{
      const response=live() && await handle(req,env,identity);
      return response && live()?response:new Response(null,{status:403});
    };
    handlers.set(entry,route);
    return route;
  }
  return {access,connection};
}
