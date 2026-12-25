"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

// ------------------------------------------------------------------- Hooks

/**
 * Calls `onNew` once for every id that wasn't there before. What is there on
 * the first load (when `ids` stops being undefined) counts as already seen.
 */
export function useNewIds(
  ids: readonly string[] | undefined,
  onNew: (fresh: string[]) => void,
) {
  const seen = useRef<Set<string> | null>(null);
  const callback = useRef(onNew);
  useEffect(() => {
    callback.current = onNew;
  });
  // The list is a new array on every poll, so compare what is in it.
  const key = ids?.join("\n");
  useEffect(() => {
    if (key === undefined) return;
    const now = key === "" ? [] : key.split("\n");
    const known = seen.current;
    if (!known) {
      seen.current = new Set(now);
      return;
    }
    const fresh = now.filter((id) => !known.has(id));
    fresh.forEach((id) => known.add(id));
    if (fresh.length > 0) callback.current(fresh);
  }, [key]);
}

const SITE = "OpenDash";
/** Every title asked for right now. The newest one is shown. */
let titles: { text: string }[] = [];
let watch: MutationObserver | null = null;
/** The page's own title, to put back, and the last one written over it. */
let own = SITE;
let written: string | null = null;

function applyTitle() {
  // Anything not written here is the title of the page itself.
  if (document.title !== written) own = document.title;
  const top = titles.at(-1);
  written = top ? `${top.text} · ${SITE}` : null;
  const text = written ?? own;
  if (document.title !== text) document.title = text;
}

/** Names the browser tab while `title` is set, then puts the page's back. */
export function useTabTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const mine = { text: title };
    titles.push(mine);
    applyTitle();
    // Next writes its own title a moment after moving to another page. One
    // watcher is shared, so two titles can never keep overwriting each other.
    if (!watch) {
      watch = new MutationObserver(applyTitle);
      watch.observe(document.head, { childList: true, subtree: true });
    }
    return () => {
      titles = titles.filter((t) => t !== mine);
      if (titles.length === 0) {
        watch?.disconnect();
        watch = null;
      }
      applyTitle();
    };
  }, [title]);
}

// ------------------------------------------------------- The kitchen chime

/**
 * - "off": nobody turned it on in this browser.
 * - "blocked": it was turned on before, but browsers keep a page silent until
 *   someone clicks on it, so it can't be heard yet.
 * - "on": a new order will be heard.
 */
export type SoundState = "off" | "blocked" | "on";

const KEY = "opendash.kitchen.sound";
const listeners = new Set<() => void>();
let context: AudioContext | null = null;

function wanted() {
  return window.localStorage.getItem(KEY) === "on";
}

function soundState(): SoundState {
  if (!wanted()) return "off";
  return context?.state === "running" ? "on" : "blocked";
}

function notify() {
  listeners.forEach((l) => l());
}

/** Has to be called from a click or key press the first time. */
async function wake() {
  if (!context) {
    context = new AudioContext();
    context.addEventListener("statechange", notify);
  }
  if (context.state !== "running") await context.resume();
}

function wakeQuietly() {
  if (soundState() === "blocked") void wake().catch(() => undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("storage", notify);
    // Any click or key on the page is enough to bring the sound back.
    window.addEventListener("pointerdown", wakeQuietly);
    window.addEventListener("keydown", wakeQuietly);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("storage", notify);
      window.removeEventListener("pointerdown", wakeQuietly);
      window.removeEventListener("keydown", wakeQuietly);
    }
  };
}

export function useSoundState(): SoundState {
  return useSyncExternalStore(subscribe, soundState, () => "off");
}

/** Turns the chime on, and plays it once so people know what to listen for. */
export async function turnSoundOn() {
  window.localStorage.setItem(KEY, "on");
  notify();
  await wake();
  chime();
}

export function turnSoundOff() {
  window.localStorage.removeItem(KEY);
  notify();
}

/** Two soft falling notes, like a doorbell. Silent unless sound is on. */
export function chime() {
  if (!context || soundState() !== "on") return;
  const start = context.currentTime + 0.02;
  for (const [at, pitch, length] of [
    [0, 880, 0.6],
    [0.32, 659, 1],
  ] as const) {
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.type = "sine";
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start + at);
    volume.gain.exponentialRampToValueAtTime(0.5, start + at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
    tone.connect(volume).connect(context.destination);
    tone.start(start + at);
    tone.stop(start + at + length);
  }
}
