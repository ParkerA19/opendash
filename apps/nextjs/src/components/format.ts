/**
 * Every time and date a person reads on the website is written here, so it
 * looks the same on every page.
 */

/** A moment, or an opening hour such as "21:30", as "9:30 pm". */
export function formatTime(at: Date | string | null | undefined) {
  if (!at) return "";
  const [h = 0, m = 0] =
    typeof at === "string"
      ? at.split(":").map(Number)
      : [at.getHours(), at.getMinutes()];
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** "7:05 to 7:15 pm", or "11:55 am to 12:05 pm" across noon. */
export function formatTimeRange(from: Date, to: Date) {
  const start = formatTime(from);
  const end = formatTime(to);
  return `${start.slice(-3) === end.slice(-3) ? start.slice(0, -3) : start} to ${end}`;
}

/** "Dec 24" */
export function formatDay(at: Date) {
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Dec 24, 6:15 pm" */
export function formatDayTime(at: Date) {
  return `${formatDay(at)}, ${formatTime(at)}`;
}

/** "Dec 24, 2026, 6:15 pm" */
export function formatDateTime(at: Date) {
  return `${formatDay(at)}, ${at.getFullYear()}, ${formatTime(at)}`;
}

export function minutesSince(at: Date | null | undefined) {
  if (!at) return 0;
  return Math.max(0, Math.round((Date.now() - at.getTime()) / 60000));
}

/** How long ago, as "12 min", "3 hours" or "2 days". */
export function waited(at: Date | null | undefined) {
  const min = minutesSince(at);
  if (min < 60) return `${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/** "12 min ago", or the date once it is more than a day. */
export function ago(at: Date) {
  const min = minutesSince(at);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  return formatDay(at);
}

/** About how long an order takes to arrive, from how long it takes to make. */
export function usualMinutes(prepMinutes: number) {
  return prepMinutes + 15;
}
