import React from 'react';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentHub, ConnectStart, connectionPrompt, staffPrompt} from '../src/components/AgentHub';

for (const agent of ['dot','claude','muse','grok','local','other'] as const) {
  Object.defineProperty(globalThis,'window',{configurable:true,value:{
    location:{hostname:'balywellness.com',search:'?agent='+agent}
  }});
  const prompt = connectionPrompt(agent);
  const edit=staffPrompt('manager-edit',agent,'https://stage.invalid');
  assert.ok(edit.includes('/agents/preview-manager-edit-'+agent+'/mcp')&&edit.includes('baly.manager.edit'));
  assert.match(renderToStaticMarkup(<AgentHub staff="manager"/>),/חיבור נפרד לעריכה/);
  assert.doesNotMatch(renderToStaticMarkup(<AgentHub staff="coach"/>),/חיבור נפרד לעריכה/);
  for(const role of ['manager','coach','calendar_viewer'] as const){
    const value=staffPrompt(role,agent,'https://stage.invalid');
    assert.ok(value.includes('https://stage.invalid/agents/preview-'+role+'-'+agent+'/mcp'));
    assert.ok(value.includes('baly.'+role+'.read'));
    assert.doesNotMatch(value,/baly\.book|balywellness\.com/);
    assert.doesNotMatch(renderToStaticMarkup(<AgentHub staff={role}/>),/download=|claude.ai\/customize/);
    assert.equal(renderToStaticMarkup(<AgentHub staff={role}/>).match(/העתק פרומפט/g)?.length,1);
    window.location.hostname='stage.invalid';
    assert.equal(renderToStaticMarkup(<AgentHub staff={role}/>).includes('חיבור נפרד לעריכה'),role==='manager');
    assert.equal(renderToStaticMarkup(<AgentHub staff={role}/>).match(/העתק פרומפט/g)?.length,1);
    window.location.hostname='balywellness.com';
  }
  assert.ok(prompt.includes('https://balywellness.com/agents/'+(agent==='grok'?'grok':'unified')+'/mcp'));
  assert.match(prompt,/PKCE S256/);
  assert.match(prompt,/baly.read baly.book/);
  for (const Component of [AgentHub, ConnectStart]) {
    const html=renderToStaticMarkup(<Component/>);
    assert.equal(html.match(/העתק פרומפט/g)?.length,1);
    assert.equal(html.match(/<li>/g)?.length,2);
    assert.equal(html.match(/aria-pressed="true"/g)?.length,1);
    assert.doesNotMatch(html,/OAuth|SKILL.md|<input|Client ID|\/mcp|הגדרה ידנית/);
    assert.match(html,/ניהול וניתוק חיבורים/);
    if(agent==='claude'){
      assert.ok(html.includes('connectorUrl='+encodeURIComponent('https://balywellness.com/agents/unified/mcp')));
      assert.match(html,/baly-wellness\.plugin/);
    }else if(agent==='dot')assert.match(html,/baly-chatgpt\.zip/);
    else assert.doesNotMatch(html,/download=/);
  }
}
console.log('Both connection screens passed for all six choices');
