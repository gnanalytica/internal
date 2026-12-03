/** Is a running cycle on pace? Same rule as the web: time elapsed against work done. */
export function cycleWarning(c: { state: string; startDate: string; endDate: string; points: { total: number; done: number }; progress: { pct: number } }, now = new Date()): { text: string; late: boolean } | null {
  if (c.state !== "active") return null;
  const start = new Date(c.startDate).getTime();
  const end = new Date(c.endDate).getTime();
  const elapsed = Math.min(Math.max((now.getTime() - start) / Math.max(end - start, 1), 0), 1);
  const share = c.points.total > 0 ? c.points.done / c.points.total : c.progress.pct / 100;
  const daysLeft = Math.max(Math.ceil((end - now.getTime()) / 86_400_000), 0);
  if (elapsed >= 1) return null;
  if (daysLeft <= 2 && share < 0.6) return { text: `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}, ${Math.round(share * 100)}% done`, late: true };
  if (share < elapsed - 0.25) return { text: `Behind pace: ${Math.round(share * 100)}% done, ${Math.round(elapsed * 100)}% of the time gone`, late: true };
  if (share < elapsed - 0.1) return { text: `Slightly behind: ${Math.round(share * 100)}% done, ${Math.round(elapsed * 100)}% of the time gone`, late: false };
  return null;
}
