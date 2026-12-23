// Only fixed labels. No URL, header, body, IP, session or cross-request ID.
const stages=new Map([
  ['/agents/grok/connect/token','grok_token'],
  ['/agents/preview-manager-edit-grok/connect/token','grok_staff_token'],
  ['/agents/preview-manager-grok/connect/token','grok_staff_token'],
  ['/agents/preview-coach-grok/connect/token','grok_staff_token'],
  ['/agents/preview-calendar_viewer-grok/connect/token','grok_staff_token'],
  ['/agents/unified/mcp','mcp'],
  ['/agents/unified/connect/register','register'],
  ['/agents/unified/connect/authorize','authorize'],
  ['/agents/unified/connect/token','token'],
  ['/api/remote-consent','consent'],
  ['/.well-known/oauth-authorization-server/agents/unified','metadata'],
  ['/.well-known/oauth-protected-resource/agents/unified/mcp','resource_metadata']
]);
const labels=new Set(('initialize tools/list tools/call duplicate client redirect resource response_type scope pkce_method challenge state state_size await_consent wrong_account invalid_or_expired_request pending no_pending approved_redirect cancelled cookie_or_origin content_type grant_type missing_verifier verifier_format no_live_code binding expired code_mismatch pkce_mismatch session_or_account_changed issued rpc_error redirect_uris_missing redirect_uris_count redirect_uris_invalid meta_callback_not_allowed meta_callback_numbered token_endpoint_auth_method invalid_json body_size method refresh_rejected refresh_ok').split(' '));
for(const reason of ['refresh_request','refresh_client','refresh_headers','refresh_format','refresh_resource','refresh_scope'])labels.add(reason);
let sequence=0;

export function agentDiagnostics(path,out,write=console.info){
  const stage=stages.get(path?.split('?',1)[0]);
  if(!stage)return;
  const start=Date.now(), id=++sequence;
  let reason='none',operation='none',done=false;
  function emit(event){
    const status=out.headersSent && Number.isInteger(out.statusCode)?out.statusCode:0;
    const outcome=status>=500&&operation==='refresh'?'refresh_server_error':reason;
    try{write('BALY Connect HTTP',new Date().toISOString(),id,stage,event,status,Date.now()-start,operation,outcome);}
    catch{/* A diagnostic sink must not interrupt a token rotation. */}
  }
  emit('received');
  const complete=event=>{
    if(done)return;
    done=true;
    emit(event);
  };
  out.once('finish',()=>complete('finished'));
  out.once('close',()=>complete('aborted'));
  return label=>{
    if(!labels.has(label))return;
    if(label==='refresh_request')operation='refresh';
    else if(['initialize','tools/list','tools/call'].includes(label))operation=label;
    else reason=label;
  };
}
