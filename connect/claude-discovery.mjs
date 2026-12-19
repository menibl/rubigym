// Local Claude Code handshake only. No accounts, external calls or tool execution.
import {createInterface} from 'node:readline';
import {stagingPilot} from './staging-pilot.js';
const pilot=stagingPilot(['demo'],{});
pilot.access.set('demo','claude','book');
const route=pilot.connection('demo','claude');
for await(const line of createInterface({input:process.stdin})){
  const rpc=JSON.parse(line);
  if(!['initialize','notifications/initialized','tools/list','ping'].includes(rpc.method)){
    if(rpc.id!==undefined) console.log(JSON.stringify({jsonrpc:'2.0',id:rpc.id,error:{code:-32601,message:'Discovery only'}}));
    continue;
  }
  const response=await route(new Request('https://pilot.test/mcp',{method:'POST',headers:{'content-type':'application/json'},body:line}));
  if(response.status===200) console.log(await response.text());
}
