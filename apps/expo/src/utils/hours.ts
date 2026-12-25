/**
 * Reads a time the way people type it: "5pm", "5:30 pm", "17:30". Gives back
 * "17:30", the way it is stored, or null when it isn't clear. A plain "5"
 * isn't: it could be morning or evening.
 */
export function readTime(text: string): string | null {
  const typed = text.trim().toLowerCase();
  if (typed === "noon") return "12:00";
  if (typed === "midnight") return "00:00";
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(?:([ap])\.?\s*(?:m\.?)?)?$/.exec(
    typed,
  );
  if (!m) return null;
  const [, h = "", min, half] = m;
  let hour = Number(h);
  if (Number(min ?? 0) > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (!min || hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${min ?? "00"}`;
}

/** "17:30" as people say it: "5:30 pm". */
export function sayTime(time: string) {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}
