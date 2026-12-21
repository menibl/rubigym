import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {agentDiagnostics} from './agent-diagnostics.js';
import {remoteAgents} from './remote-agents.js';

const origin='https://example.invalid';
const env={BALY_REMOTE_PILOT_ORIGIN:origin,BALY_SHARED_READ_ENABLED:'true',
  BALY_CONNECT_ONE:'true',BALY_CONNECT_TWO:'true',STATE_STORE:{agents:{}}};

test('unified diagnostics only emit fixed classifications and HTTP timing',async()=>{
  for(const [path,body,status,label] of [
    ['connect/register',{redirect_uris:['https://agent.meta.ai/api/hatch/oauth/callback']},201,'none'],
    ['connect/register',{redirect_uris:['https://agent.meta.ai/api/hatch/oauth/callback?next=PRIVATE']},400,'redirect_uris_invalid'],
    ['connect/register',{redirect_uris:['https://agent.meta.ai/api/hatch/oauth/callback3']},400,'meta_callback_numbered'],
    ['connect/register',{redirect_uris:['https://PRIVATE.invalid/PRIVATE']},400,'redirect_uris_invalid'],
    ['connect/register',{},400,'redirect_uris_missing'],
    ['mcp',{jsonrpc:'2.0',method:'initialize',id:1},200,'initialize']
  ]){
    const lines=[], out=new EventEmitter();
    const url='/agents/unified/'+path+'?state=PRIVATE';
    const agentTrace=agentDiagnostics(url,out,(...args)=>lines.push(args.join(' ')));
    agentTrace('PRIVATE');
    const response=await remoteAgents(new Request(origin+url,{method:'POST',
      headers:{'content-type':'application/json','user-agent':'PRIVATE'},
      body:JSON.stringify({...body,client_name:'PRIVATE',client_secret:'PRIVATE'})}),{...env,agentTrace});
    assert.equal(response.status,status);
    out.headersSent=true;
    out.statusCode=status;
    out.emit('finish');
    out.emit('close');
    assert.equal(lines.length,2);
    assert.ok(lines[1].includes('finished '+status+' '));
    assert.ok(lines[1].includes(label));
    assert.doesNotMatch(lines.join(' '),/PRIVATE|agent\.meta\.ai|https:|state=/);
  }
});

test('aborted request without headers is distinguishable from completed HTTP response',()=>{
  const out=new EventEmitter(),logs=[];
  const write=(...args)=>logs.push(args.join(' '));
  assert.equal(agentDiagnostics('/agents/PRIVATE/mcp',out,write),undefined);
  agentDiagnostics('/agents/unified/mcp',out,write);
  out.emit('close');
  assert.equal(logs.length,2);
  assert.match(logs[1],/aborted 0 /);
});
