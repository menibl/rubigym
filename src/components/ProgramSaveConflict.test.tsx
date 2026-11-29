import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ProgramSaveConflict} from './ProgramSaveConflict';

test('program conflict dialog explains unsaved state and offers draft download before explicit reload',()=>{
  let reloads=0,draftReads=0;
  const markup=renderToStaticMarkup(<ProgramSaveConflict message="Conflict fixture" getDraft={()=>{draftReads++;return {};}} onReload={async()=>{reloads++;}}/>);
  assert.match(markup,/<dialog/);assert.match(markup,/dir="rtl"/);
  assert.match(markup,/Conflict fixture/);assert.match(markup,/הורדת טיוטת התוכניות/);
  assert.match(markup,/טעינת הנתונים העדכניים מהשרת/);assert.match(markup,/אינם שמורים בשרת/);
  assert.equal(reloads,0);assert.equal(draftReads,0);
  const source=readFileSync(new URL('ProgramSaveConflict.tsx',import.meta.url),'utf8');
  assert.match(source,/showModal\(\)/);assert.match(source,/onCancel=\{event=>event.preventDefault\(\)\}/);
  assert.match(source,/window.confirm/);assert.match(source,/workoutPlans:draft\?\.workoutPlans/);
  assert.match(source,/groupWorkoutPrograms:draft\?\.groupWorkoutPrograms/);
  assert.doesNotMatch(source,/fetch\(|\.users|healthDeclaration|password|phone/);
});
