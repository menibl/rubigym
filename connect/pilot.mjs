import {randomBytes,createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

const base='https://balywellness.com';
const tools=['pair_account','read_my_bookings'].map((name,i)=>({name,
  description:i?'Read once only after the trainee approves in BALY. No changes.':
    'Show the pairing code to the trainee. Never approve it yourself or request passwords.',
  inputSchema:{type:'object',properties:{},additionalProperties:false}}));

export function pilotClient(send=fetch) {
  let proof;
  return async (name,args={})=>{
    if (!args || Array.isArray(args) || typeof args!=='object' || Object.keys(args).length) throw Error();
    if (name==='pair_account') {
      proof=randomBytes(32).toString('hex');
      return {url:base+'/?connect=pilot',code:createHash('sha256').update(proof).digest('hex'),
        instructions:'Only the account owner should enter this code and approve once in BALY.'};
    }
    if (!proof || name!=='read_my_bookings') throw Error();
    const token=proof;
    proof=undefined;
    const response=await send(base+'/api/connect-pilot/read',{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error();
    return response.json();
  };
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const client=pilotClient();
  let ready=false;
  for await (const line of createInterface({input:process.stdin})) {
    let id=null;
    try {
      const request=JSON.parse(line);
      id=request.id;
      if (id===undefined) continue;
      const {method,params}=request;
      let result;
      if (method==='initialize') {
        ready=true;
        result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'baly-read-once',version:'0.1.0'}};
      } else if (method==='ping') result={};
      else if (ready && method==='tools/list') result={tools};
      else if (ready && method==='tools/call') {
        try { result={content:[{type:'text',text:JSON.stringify(await client(params.name,params.arguments))}]}; }
        catch { result={isError:true,content:[{type:'text',text:'Unavailable. Start a new pairing with the owner.'}]}; }
      } else {
        console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Unavailable'}}));
        continue;
      }
      console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
    } catch { console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32700,message:'Invalid request'}})); }
  }
}
