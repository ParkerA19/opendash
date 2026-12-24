import { TIME_ZONE } from "@opendash/validators";

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const DAY_MINUTES = 24 * 60;

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

/** What the calendar and clock on the wall say in the launch city. */
function wallClock(at: Date) {
  const parts = clock.formatToParts(at);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** How far the launch city's clock is from UTC at a moment, in milliseconds. */
function offsetAt(at: Date) {
  const w = wallClock(at);
  const asUtc = Date.UTC(
    w.year,
    w.month - 1,
    w.day,
    w.hour,
    w.minute,
    w.second,
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Midnight in the launch city, today or some days ago. */
export function startOfDay(daysAgo = 0, at: Date = new Date()): Date {
  const w = wallClock(at);
  const midnight = Date.UTC(w.year, w.month - 1, w.day - daysAgo);
  // The offset can differ between now and then when the clocks change.
  const guess = new Date(midnight - offsetAt(new Date(midnight)));
  return new Date(midnight - offsetAt(guess));
}

/** Midnight in the launch city at the start of a date such as "2026-12-24". */
export function startOfDate(date: string, daysLater = 0): Date {
  // Five in the afternoon UTC is around noon in New York all year round.
  return startOfDay(-daysLater, new Date(`${date}T17:00:00Z`));
}

/**
 * A date to label a day with. It is noon rather than midnight, so a phone set
 * to another US time zone still shows the same day.
 */
export function dayLabel(start: Date): Date {
  return new Date(start.getTime() + 12 * 60 * 60 * 1000);
}

// ---------------------------------------------------------- Opening hours

/** One entry per weekday from Sunday: ["11:00", "21:00"], or null if closed. */
export type Hours = ([string, string] | null)[] | null;

function minutesOf(time: string) {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
}

function windowOn(hours: NonNullable<Hours>, weekday: number) {
  const day = hours[(weekday + 7) % 7];
  if (!day) return null;
  const from = minutesOf(day[0]);
  const to = minutesOf(day[1]);
  // Closing at or before the opening time means after midnight, such as
  // 17:00 to 02:00. Those hours belong to the day it opened.
  return { from, to: to > from ? to : to + DAY_MINUTES };
}

function now(at: Date) {
  const w = wallClock(at);
  return {
    weekday: new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay(),
    minute: w.hour * 60 + w.minute,
  };
}

/** Whether the hours say open at this moment. Null when no hours are set. */
export function openNow(hours: Hours, at: Date = new Date()): boolean | null {
  if (hours?.length !== 7) return null;
  const { weekday, minute } = now(at);
  const today = windowOn(hours, weekday);
  if (today && minute >= today.from && minute < today.to) return true;
  // Last night's hours can still be running.
  const yesterday = windowOn(hours, weekday - 1);
  return !!yesterday && minute + DAY_MINUTES < yesterday.to;
}

function clockText(minute: number) {
  const h = Math.floor(minute / 60) % 24;
  const m = String(minute % 60).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "am" : "pm"}`;
}

/** When it next opens, ready to follow "opens": "tomorrow at 11:00 am". */
export function nextOpening(
  hours: Hours,
  at: Date = new Date(),
): string | null {
  if (hours?.length !== 7) return null;
  const { weekday, minute } = now(at);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = windowOn(hours, weekday + ahead);
    if (!day || (ahead === 0 && day.from <= minute)) continue;
    const time = clockText(day.from);
    if (ahead === 0) return `at ${time}`;
    if (ahead === 1) return `tomorrow at ${time}`;
    if (ahead === 7) return `next ${DAY_NAMES[weekday]} at ${time}`;
    return `on ${DAY_NAMES[(weekday + ahead) % 7]} at ${time}`;
  }
  return null;
}

/**
 * Whether a restaurant takes orders at this moment, and the sentence a
 * customer reads when it does not. It has to be switched on, not paused by the
 * operator and, if hours are set, inside them.
 */
export function takingOrders(
  r: {
    name: string;
    isOpen: boolean;
    hours: Hours;
    pausedAt: Date | null;
    removedAt: Date | null;
  },
  at: Date = new Date(),
): { open: true; message: null } | { open: false; message: string } {
  if (r.removedAt) {
    return { open: false, message: `${r.name} is no longer on OpenDash.` };
  }
  if (r.pausedAt) {
    return {
      open: false,
      message: `Temporarily unavailable. ${r.name} can’t take orders right now.`,
    };
  }
  if (!r.isOpen) {
    return {
      open: false,
      message: `${r.name} is not taking orders right now.`,
    };
  }
  if (openNow(r.hours, at) === false) {
    const opens = nextOpening(r.hours, at);
    return {
      open: false,
      message: `${r.name} is closed right now.${opens ? ` It opens ${opens}.` : ""}`,
    };
  }
  return { open: true, message: null };
}
