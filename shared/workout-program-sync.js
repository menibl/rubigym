import { preserveExerciseWorkingValues } from './exercise-working-values.js';

export const workoutProgramCollections = ['workoutPlans', 'groupWorkoutPrograms'];
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const array = value => Array.isArray(value) ? value : [];
const canonical = (value,includeWorkingValues=false) => Array.isArray(value) ? value.map(item=>canonical(item,includeWorkingValues))
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort()
    .filter(key => (includeWorkingValues || key !== 'workingValues') && value[key] !== undefined).map(key => [key, canonical(value[key],includeWorkingValues)])) : value;
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const sameComplete = (a,b) => JSON.stringify(canonical(a,true)) === JSON.stringify(canonical(b,true));
const conflict = () => { throw new Error('WORKOUT_PROGRAM_CONFLICT'); };
const indexPrograms = value => {
  const indexed = new Map();
  for (const plan of array(value)) {
    if (typeof plan?.id !== 'string' || !plan.id || indexed.has(plan.id)) conflict();
    indexed.set(plan.id, plan);
  }
  return indexed;
};

// Exercise/station arrays are atomic: conflicting edits must be reviewed, not
// silently flattened or reordered. Independent plans and fields merge safely.
export function mergeWorkoutProgramCollection(baseValue, localValue, remoteValue) {
  const base = indexPrograms(baseValue);
  const local = indexPrograms(localValue);
  const remote = indexPrograms(remoteValue);
  const result = [];
  for (const id of new Set([...local.keys(), ...remote.keys(), ...base.keys()])) {
    const before = base.get(id), here = local.get(id), there = remote.get(id);
    if (!id) conflict();
    if (!before) {
      if (here && there && !same(here, there)) conflict();
      if (here || there) result.push(there || here);
      continue;
    }
    if (!here || !there) {
      // A deletion wins only against an unchanged copy, never against an edit.
      if ((here && !sameComplete(here, before)) || (there && !sameComplete(there, before))) conflict();
      continue;
    }
    const merged = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(here), ...Object.keys(there)])) {
      const localChanged = own(here, key) !== own(before, key) || !same(here[key], before[key]);
      const remoteChanged = own(there, key) !== own(before, key) || !same(there[key], before[key]);
      if (localChanged && remoteChanged && !same(here[key], there[key])) {
        if (['lastUpdated', 'updatedAt'].includes(key) && typeof here[key] === 'string' && typeof there[key] === 'string') {
          merged[key] = [here[key], there[key]].sort().pop();
          continue;
        }
        conflict();
      }
      const source = localChanged ? here : there;
      if (own(source, key)) merged[key] = source[key];
    }
    result.push(merged);
  }
  return result;
}

export function mergeWorkoutPrograms(base, local, remote) {
  return preserveExerciseWorkingValues(remote, { ...local, ...Object.fromEntries(workoutProgramCollections.map(key =>
    [key, mergeWorkoutProgramCollection(base?.[key], local?.[key], remote?.[key])])) });
}

const fingerprint = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(canonical(value,true)))))].map(byte => byte.toString(16).padStart(2, '0')).join('');

// Small hashes, not a duplicate of every exercise/photo in each save request.
export async function workoutProgramBaseline(payload) {
  return Object.fromEntries(await Promise.all(workoutProgramCollections.map(async key => [key,
    Object.fromEntries(await Promise.all(array(payload?.[key]).map(async plan => [plan.id, await fingerprint(plan)])))])));
}

// Protect even a browser still running the pre-fix client. New entities can be
// appended, but changing/removing existing entities requires their actual base.
export async function assertWorkoutProgramWrite(current, incoming, baseline) {
  for (const key of workoutProgramCollections) {
    if (!own(incoming || {}, key)) continue;
    const next = new Map(array(incoming?.[key]).map(plan => [plan.id, plan]));
    for (const plan of array(current?.[key])) {
      if (next.has(plan.id) && same(plan, next.get(plan.id))) continue;
      if (baseline?.[key]?.[plan.id] !== await fingerprint(plan)) {
        throw Object.assign(new Error('תוכניות האימון השתנו או שדף זה משתמש בגרסה ישנה. השמירה נעצרה כדי למנוע דריסה. שמרו טיוטה ורעננו את הנתונים לפני ניסיון נוסף.'), { status: 428 });
      }
    }
  }
}
