// Monday–Friday only between dateFrom/dateTo inclusive — same business-day
// rule already used by excel-service's diasHabiles for the attendance export.
export function businessDaysInRange(dateFrom: string, dateTo: string): string[] {
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  const days: string[] = [];
  for (let t = start; t <= end; t += 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d.toISOString().split('T')[0]);
  }
  return days;
}
