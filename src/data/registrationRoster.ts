import type { GroupWorkoutParticipant, GroupWorkoutProgram, User } from '../types';

// The calendar is authoritative for registrations. Program participants contain
// saved group assignments only and must not hide later bookings or missing users.
export function registrationRoster(ids: readonly string[], users: readonly User[], saved: readonly GroupWorkoutParticipant[] = []) {
  const names = new Map(users.map(user => [user.id, user.name]));
  const assignments = new Map(saved.map(participant => [participant.id, participant]));
  const seen = new Set<string>();
  return ids.map((id, index) => {
    const previous = assignments.get(id);
    const duplicate = seen.has(id); seen.add(id);
    return { id, name: names.get(id) || previous?.name || `פרטי מתאמן ${index + 1} אינם זמינים`,
      groupIndex: previous?.groupIndex, duplicate };
  });
}

export function assignRosterGroup(program: GroupWorkoutProgram, ids: readonly string[], users: readonly User[], participantId: string, groupIndex: number) {
  const row = registrationRoster(ids, users, program.participants).find(item => item.id === participantId);
  if (!row || !Number.isInteger(groupIndex) || groupIndex < 0 || groupIndex >= (program.stations || []).length) return program;
  const existing = program.participants || [];
  const participants = existing.some(participant => participant.id === participantId)
    ? existing.map(participant => participant.id === participantId ? { ...participant, groupIndex } : participant)
    : [...existing, { id: row.id, name: row.name, groupIndex }];
  return { ...program, participants, participantCount: participants.length, updatedAt: new Date().toISOString() };
}
