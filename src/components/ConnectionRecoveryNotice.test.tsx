import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {ConnectionRecoveryNotice} from './ConnectionRecoveryNotice';
import {connectionRecovery} from '../data/connectionRecovery';

test('release detection stays silent and retains mobile styles for uncertain writes',()=>{
  connectionRecovery.dismiss();assert.equal(renderToStaticMarkup(<ConnectionRecoveryNotice/>),'');
  connectionRecovery.offerUpdate();const html=renderToStaticMarkup(<ConnectionRecoveryNotice/>);
  assert.equal(html,'');
  const css=readFileSync(new URL('./connection-recovery.css',import.meta.url),'utf8');
  assert.match(css,/max-width:520px/);assert.match(css,/min-height:44px/);assert.match(css,/flex-wrap:wrap/);
  assert.match(css,/safe-area-inset-bottom/);connectionRecovery.dismiss();
});
