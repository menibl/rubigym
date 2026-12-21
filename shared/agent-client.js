export const museClient=Object.freeze({
  agent:'muse',client:'baly-meta-muse',redirect:'https://agent.meta.ai/api/hatch/oauth/callback'
});

// One preconfigured public client for Grok runtimes that switch between
// registration and authorization. Never add caller-provided destinations.
export const grokAuto = 'baly-grok-auto';
export const grokClients = Object.freeze([
  {agent:'groklocal',client:'baly-grok-local',redirect:'http://localhost:8787/callback'},
  {agent:'grokbot',client:'baly-grok-bot',redirect:'https://www.cursor.com/agents/mcp/oauth/callback'},
  {agent:'grok',client:'baly-grok-web',redirect:'https://grok.com/connectors-oauth-exchange-code/'}
]);
export const grokChannel = value => grokClients.some(c=>'two-'+c.agent===value);

// Public native clients only. Never accept arbitrary origins or return paths.
export function localClient(uri){
  const match=typeof uri==='string' && /^http:\/\/(127\.0\.0\.1|localhost):(\d{4,5})\/(callback|oauth\/callback|oauth2callback)$/.exec(uri);
  if(!match||match[0]!==uri||Number(match[2])<1024||Number(match[2])>65535)return null;
  return 'baly-local-'+(match[1]==='localhost'?'host':'ip')+'-'+match[2]+'-'+match[3].replace('/','-');
}

