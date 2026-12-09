export function calendarOccurrencesForDate(items, date) {
  const explicit = (items || []).filter(item => item.date === date);
  const known = new Set(explicit.map(item => item.seriesId || item.id));
  const result = [...explicit];
  for (const item of [...(items || [])].sort((a,b) => b.date.localeCompare(a.date))) {
    const series = item.seriesId || item.id;
    if (known.has(series) || !['WEEKLY_UNLIMITED','WEEKLY_UNTIL_DATE'].includes(item.recurringType) || item.date > date
      || item.excludedDates?.includes(date) || (item.recurringType === 'WEEKLY_UNTIL_DATE' && item.recurringUntilDate < date)
      || new Date(`${item.date}T12:00Z`).getUTCDay() !== new Date(`${date}T12:00Z`).getUTCDay()) continue;
    known.add(series);
    result.push({ ...item, id: `${series}-${date}`, seriesId: series, date, registeredUsers: [], waitlistUsers: [], bookingOperations: [] });
  }
  return result;
}
