import {mkdir,copyFile,writeFile} from 'node:fs/promises';
const origin=process.argv[2]||'https://pilot.test';
const url=new URL(origin);
if(url.protocol!=='https:'||url.origin!==origin||/(^|\.)balywellness\.com$/.test(url.hostname)) throw Error('Staging origin required');
const root='dist/connect/baly-staging';
const skill='skills/baly-wellness/SKILL.md';
await mkdir(root+'/skills/baly-wellness',{recursive:true});
await copyFile('connect/'+skill,root+'/'+skill);
await copyFile('connect/baly-staging/plugin.json',root+'/plugin.json');
const auth={type:'oauth',client:{mode:'provided',clientId:'baly-chatgpt-pilot',tokenEndpointAuthMethod:'none'},baseScopes:['baly.read']};
await writeFile(root+'/mcp.json',JSON.stringify({
  $schema:'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
  mcpServers:{'baly-staging':{type:'streamable-http',url:origin+'/agents/shared-dot/mcp',extensions:{'com.openai':{auth}}}}
},null,2));
await writeFile('dist/connect/origin.js','window.balyStage='+JSON.stringify(url.hostname.endsWith('.test')?'':origin)+';');
