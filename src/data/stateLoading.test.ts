import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

test('only background refresh is conditional; hydration and save conflict recovery remain full reads', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const refresh = app.slice(app.indexOf('const refreshClubState ='), app.indexOf('// In-app notification delivery'));
  assert.match(refresh, /requireFullState \? await getClubState\(!force\) : await getClubStateIfChanged\(revisionRef.current\)/);
  assert.match(refresh, /force \|\| Date.now\(\) - lastFullStateRefreshRef.current >= 5 \* 60 \* 1000/);
  for (const ref of ['programSaveBlockedRef', 'savingClubStateRef', 'pendingClubStateRef', 'localEditsPendingRef']) {
    assert.match(refresh, new RegExp(`&& !${ref}\\.current`));
  }
  assert.match(refresh, /latest && !cancelled/);
  assert.match(refresh, /latest.revision > revisionRef.current/);
  assert.match(refresh, /workspaceView === 'CHAT' \? 4000 : activeUser\.role === UserRole\.TRAINEE \? 15000 : 10000/);
  assert.match(refresh, /if \(!force && Date\.now\(\) < retryAfter\) return/);
  const hydration = app.slice(app.indexOf('const loadAuthenticatedState'), app.indexOf('const flushPendingClubState'));
  assert.match(hydration, /await getClubState\(\)/);
  assert.match(hydration, /initialState \|\| await getClubState\(\)/);
  assert.match(app,/getAppBootstrap\(\)[\s\S]*loadAuthenticatedState\(user,state\)/);
  const saving = app.slice(app.indexOf('const flushPendingClubState'), app.indexOf('getAppBootstrap()'));
  assert.match(saving, /saveError.status === 409[\s\S]*await getClubState\(\)/);
  assert.match(saving, /saveClubState\(payload, revisionRef.current, lastSyncedClubStateRef.current\)/);
});
