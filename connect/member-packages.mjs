// Private member installs only. Never use these bundles for public submission.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';
import {parse} from 'yaml';

const url='https://balywellness.com/agents/unified/mcp';
const skill='skills/baly-wellness/SKILL.md';
const guide=readFileSync('connect/'+skill,'utf8').replaceAll('\r\n','\n')+
  '\nWhen asked to purchase, use read_purchase_options for the connected member. Never infer family access. Confirm the requested selections before prepare_purchase. Return only the private BALY review link for final approval and payment on site. A draft is not a completed purchase. Never enter payment information.\n';
const common={name:'baly-connect',version:'2.1.0',description:'For BALY Wellness members: check your plan, manage training bookings and prepare membership requests for review on the club website.'};
const json=value=>strToU8(JSON.stringify(value,null,2));
const schema='https://agent-plugins.org/schemas/1.0.0/';
const logo='assets/baly.png';
const listing=JSON.parse(readFileSync('connect/review/baly-connect/plugin.json','utf8')).extensions['com.openai'].interface;
const auth={type:'oauth',client:{mode:'dcr'},baseScopes:['baly.read','baly.book']};
const openai={
  'plugin.json':json({$schema:schema+'plugin.schema.json',...common,extensions:{'com.openai':{
    interface:{...listing,longDescription:common.description,logo:'./'+logo,composerIcon:'./'+logo}
  }}}),
  'mcp.json':json({$schema:schema+'mcp.schema.json',mcpServers:{
    'baly-connect':{type:'streamable-http',url,extensions:{'com.openai':{auth}}}
  }}),
  [logo]:new Uint8Array(readFileSync('public/icons/baly-icon-512.png')),
  [skill]:strToU8(guide)
};
const claude={
  '.claude-plugin/plugin.json':json(common),
  '.mcp.json':json({mcpServers:{'baly-connect':{type:'http',url}}}),
  [skill]:strToU8(guide)
};
mkdirSync('dist/connect',{recursive:true});
for(const [filename,files] of [['baly-chatgpt.zip',openai],['baly-wellness.plugin',claude]]){
  const path='dist/connect/'+filename;
  writeFileSync(path,zipSync(files,{mtime:new Date(2020,0,1),level:6}));
  const archive=unzipSync(readFileSync(path));
  assert.deepEqual(Object.keys(archive).sort(),Object.keys(files).sort());
  for(const [name,data] of Object.entries(archive)){
    assert.deepEqual(data,files[name]);
    if(name===logo){
      const png=Buffer.from(data);
      assert.equal(png.readUInt32BE(0),0x89504e47);
      assert.equal(png.readUInt32BE(16),512);
      assert.equal(png.readUInt32BE(20),512);
      assert.ok(png.length<=5242880);
      continue;
    }
    const content=strFromU8(data);
    assert.doesNotMatch(content,/baly\.manager|preview-manager|client_secret|access_token|refresh_token|asdk_app_|Bearer /i);
    if(name===skill){
      const meta=parse(content.split('---\n')[1]);
      assert.equal(meta.name,'baly-wellness');
      assert.ok(typeof meta.description==='string'&&meta.description.length>0);
      continue;
    }
    const item=JSON.parse(content);
    if(name.endsWith('mcp.json')){
      const server=item.mcpServers['baly-connect'];
      assert.equal(server.url,url);
      assert.equal(server.type,files===openai?'streamable-http':'http');
      if(files===openai)assert.deepEqual(server.extensions['com.openai'].auth,auth);
    }else{
      assert.equal(item.name,common.name);
      if(files===openai){
        const ui=item.extensions['com.openai'].interface;
        assert.ok(ui.shortDescription.length<=30&&ui.displayName.length<=30);
        for(const key of ['logo','composerIcon'])assert.ok(archive[ui[key].slice(2)]);
      }
    }
  }
  console.log(path,Object.keys(archive));
}
