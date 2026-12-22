import React from 'react';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {AgentHub, ConnectStart, connectionPrompt} from '../src/components/AgentHub';

for (const agent of ['dot','claude','muse','grok','local','other'] as const) {
  Object.defineProperty(globalThis,'window',{configurable:true,value:{
    location:{hostname:'balywellness.com',search:'?agent='+agent}
  }});
  const prompt = connectionPrompt(agent);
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
  }
}
console.log('Both connection screens passed for all six choices');
