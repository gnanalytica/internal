// The palette member avatars use (pickColor in data.ts), safe to import from client components.
const COLORS = ["#6366f1", "#ec4899", "#10b981", "#f59e0b", "#3b82f6", "#a855f7", "#ef4444", "#14b8a6", "#f97316", "#8b5cf6"];

/** One colour per person, the same everywhere, from their name. Case and spacing don't change it. */
export function colorForName(name: string): string {
  const seed = name.trim().toLowerCase();
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}
