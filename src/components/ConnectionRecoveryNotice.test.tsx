import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {ConnectionRecoveryNotice} from './ConnectionRecoveryNotice';
import {connectionRecovery} from '../data/connectionRecovery';

test('notice is absent normally, offers an explicit update and uses CSP-compatible mobile styles',()=>{
  connectionRecovery.dismiss();assert.equal(renderToStaticMarkup(<ConnectionRecoveryNotice/>),'');
  connectionRecovery.offerUpdate();const html=renderToStaticMarkup(<ConnectionRecoveryNotice/>);
  assert.match(html,/גרסה חדשה זמינה/);assert.match(html,/טעינה מחדש בטוחה/);
  assert.match(html,/לא יתבצע רענון אוטומטי/);assert.doesNotMatch(html,/style=|onclick=/);
  const css=readFileSync(new URL('./connection-recovery.css',import.meta.url),'utf8');
  assert.match(css,/max-width:520px/);assert.match(css,/min-height:44px/);assert.match(css,/flex-wrap:wrap/);
  assert.match(css,/safe-area-inset-bottom/);connectionRecovery.dismiss();
});
