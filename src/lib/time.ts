/** TIME-01: store UTC, display IST (Asia/Kolkata). OUT-09 format: "Tue 1 Dec 2026, 4:30 PM IST". */
const TZ = "Asia/Kolkata";

function parts(d: Date): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) out[p.type] = p.value;
  return out;
}

export function formatIST(d: Date): string {
  const p = parts(d);
  const period = (p.dayPeriod ?? "").toUpperCase();
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${period} IST`;
}

export function formatISTTime(d: Date): string {
  const p = parts(d);
  return `${p.hour}:${p.minute} ${(p.dayPeriod ?? "").toUpperCase()} IST`;
}

export function formatISTShort(d: Date): string {
  const p = parts(d);
  return `${p.day} ${p.month}, ${p.hour}:${p.minute} ${(p.dayPeriod ?? "").toUpperCase()}`;
}
