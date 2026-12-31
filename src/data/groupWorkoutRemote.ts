import { isPagesDemoMode } from './appMode';
import { displayPoll } from './displayPoll';

export type GroupWorkoutRemoteAction = 'PAUSE' | 'RESUME' | 'ADD_REST' | 'NEXT_STEP' | 'RESET';

export interface GroupWorkoutRemoteCommand {
  id: string;
  action: GroupWorkoutRemoteAction;
  seconds?: number;
  createdAt: string;
}

export interface GroupWorkoutLiveStatus {
  programId: string;
  phase: string;
  isRunning: boolean;
  secondsLeft: number;
  rotationIndex: number;
  chainRound: number;
  exerciseSlot: number;
  updatedAt: string;
}

const commandKey = (programId: string) => `gym_group_workout_remote_command_v1_${programId}`;
const statusKey = (programId: string) => `gym_group_workout_live_status_v1_${programId}`;
const apiBase = () => (
  import.meta.env.VITE_LIVE_DISPLAY_API_URL
  || import.meta.env.VITE_PAYMENT_API_URL
  || (isPagesDemoMode() ? 'https://balywellness.com' : '')
).replace(/\/$/, '');
const apiPath = () => isPagesDemoMode() ? '/api/demo/live-display' : '/api/live-display';

export const sendGroupWorkoutCommand = (programId: string, action: GroupWorkoutRemoteAction, seconds?: number) => {
  const command: GroupWorkoutRemoteCommand = {
    id: `remote-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    action,
    seconds,
    createdAt: new Date().toISOString()
  };
  localStorage.setItem(commandKey(programId), JSON.stringify(command));
  const base = apiBase();
  if (base) void fetch(`${base}${apiPath()}/${encodeURIComponent(programId)}/commands`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  }).catch(() => undefined);
};

export const subscribeToGroupWorkoutCommands = (programId: string, callback: (command: GroupWorkoutRemoteCommand) => void) => {
  let lastRemoteId = '';
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== commandKey(programId) || !event.newValue) return;
    try { callback(JSON.parse(event.newValue)); } catch { /* Ignore malformed commands. */ }
  };
  window.addEventListener('storage', handleStorage);
  const base = apiBase();
  const poll = base ? displayPoll(async signal => {
      const response = await fetch(`${base}${apiPath()}/${encodeURIComponent(programId)}/commands`, { cache: 'no-store',signal });
      if (!response.ok) throw Error('commands');
      const command = await response.json() as GroupWorkoutRemoteCommand | null;
      if (!signal.aborted && command?.id && command.id !== lastRemoteId) {
        lastRemoteId = command.id;
        callback(command);
      }
  }, 700) : undefined;
  return () => { window.removeEventListener('storage', handleStorage); poll?.(); };
};

const sending = new Map<string,GroupWorkoutLiveStatus>();
async function sendLatest(base:string, status:GroupWorkoutLiveStatus) {
  const id=status.programId;
  const controller=new AbortController();
  const timer=window.setTimeout(()=>controller.abort(),8000);
  let failed=false;
  try {
    const result=await fetch(`${base}${apiPath()}/${encodeURIComponent(id)}/status`, {
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(status),signal:controller.signal
    });
    failed=!result.ok;
  } catch { failed=true; }
  finally { window.clearTimeout(timer); }
  if(failed) await new Promise(resolve=>window.setTimeout(resolve,3000));
  const latest=sending.get(id);
  if(latest && latest!==status) void sendLatest(base,latest);
  else sending.delete(id);
}

export const publishGroupWorkoutStatus = (status: GroupWorkoutLiveStatus) => {
  localStorage.setItem(statusKey(status.programId), JSON.stringify(status));
  const base = apiBase();
  if (!base) return;
  const busy=sending.has(status.programId);
  sending.set(status.programId,status);
  if(!busy) void sendLatest(base,status);
};

export const getGroupWorkoutStatus = (programId: string): GroupWorkoutLiveStatus | undefined => {
  try {
    const value = localStorage.getItem(statusKey(programId));
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
};

export const subscribeToGroupWorkoutStatus = (programId: string, callback: (status: GroupWorkoutLiveStatus) => void) => {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== statusKey(programId) || !event.newValue) return;
    try { callback(JSON.parse(event.newValue)); } catch { /* Ignore malformed status. */ }
  };
  window.addEventListener('storage', handleStorage);
  const base = apiBase();
  const poll = base ? displayPoll(async signal => {
    const response = await fetch(`${base}${apiPath()}/${encodeURIComponent(programId)}/status`, { cache:'no-store',signal });
    if(!response.ok) throw Error('status');
    if(response.status===204) return;
    const data=await response.json();
    if(!signal.aborted) callback(data);
  }, 1000) : undefined;
  return () => { window.removeEventListener('storage', handleStorage); poll?.(); };
};
