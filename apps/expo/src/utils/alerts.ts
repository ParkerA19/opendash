import type * as ExpoAudio from "expo-audio";
import type * as ExpoHaptics from "expo-haptics";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform, Vibration } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";

/**
 * Everything the phone does to get someone's attention while the app is open:
 * a sound, a vibration, and a spoken line for screen readers.
 *
 * Sound and haptics are native modules. A build made before they were added
 * doesn't contain them, so each one is looked up first and skipped if absent.
 * The lookup has to come before the import: a module that throws while loading
 * is a fatal error in React Native even inside a try/catch.
 */
const audio = requireOptionalNativeModule("ExpoAudio")
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("expo-audio") as typeof ExpoAudio)
  : null;
const haptics = requireOptionalNativeModule("ExpoHaptics")
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("expo-haptics") as typeof ExpoHaptics)
  : null;

/** False on an app build from before sounds were added. */
export const canPlaySound = audio !== null;

// ------------------------------------------------------ The sound setting

/** Drivers and restaurants each have their own switch on this phone. */
export type SoundOwner = "driver" | "kitchen";

const soundKey = (owner: SoundOwner) => `opendash.sound.${owner}`;
const soundOn = new Map<SoundOwner, boolean>();
const listeners = new Set<() => void>();

function isSoundOn(owner: SoundOwner) {
  let on = soundOn.get(owner);
  if (on === undefined) {
    on = SecureStore.getItem(soundKey(owner)) !== "off";
    soundOn.set(owner, on);
  }
  return on;
}

export function setSoundOn(owner: SoundOwner, on: boolean) {
  soundOn.set(owner, on);
  SecureStore.setItem(soundKey(owner), on ? "on" : "off");
  listeners.forEach((l) => l());
}

export function useSoundOn(owner: SoundOwner) {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isSoundOn(owner),
  );
}

// ------------------------------------------------- Sound, vibration, voice

/* eslint-disable @typescript-eslint/no-require-imports */
const SOUNDS = {
  offer: require("../../assets/sounds/offer.wav") as number,
  order: require("../../assets/sounds/order.wav") as number,
  update: require("../../assets/sounds/update.wav") as number,
};
/* eslint-enable @typescript-eslint/no-require-imports */
export type Sound = keyof typeof SOUNDS;

const players = new Map<Sound, ExpoAudio.AudioPlayer>();
let modeSet: Promise<void> | null = null;

/** Plays a sound, unless this person switched sound off. */
export async function playSound(sound: Sound, owner: SoundOwner) {
  if (!audio || !isSoundOn(owner)) return;
  try {
    // Heard even with the ring switch on silent: missing an offer or an order
    // costs money, and there is a switch in the app. Music dips, then returns.
    modeSet ??= audio.setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: "duckOthers",
      shouldPlayInBackground: false,
    });
    await modeSet;
    let player = players.get(sound);
    if (player) await player.seekTo(0);
    else {
      player = audio.createAudioPlayer(SOUNDS[sound]);
      players.set(sound, player);
    }
    // It may have been switched off, or silenced, while this was loading.
    if (isSoundOn(owner)) player.play();
  } catch {
    // An alert that can't make a sound still vibrates and shows on screen.
    modeSet = null;
  }
}

/** Cuts a sound short, so answering is met with silence. */
export function stopSound(sound: Sound) {
  try {
    players.get(sound)?.pause();
  } catch {
    // Nothing was playing.
  }
}

/**
 * - "strong": long buzzes that can be felt through a pocket or a bike mount.
 * - "light": a short double tap.
 * - "gentle": a single soft tap.
 */
export function buzz(strength: "strong" | "light" | "gentle") {
  if (strength === "strong") {
    // Part of React Native itself, and far stronger than a haptic tap. On
    // Android the permission for it comes with the haptics module.
    if (Platform.OS === "ios") Vibration.vibrate([0, 600]);
    else if (haptics) Vibration.vibrate([0, 400, 150, 400]);
  }
  if (!haptics) return;
  void (
    strength === "gentle"
      ? haptics.impactAsync(haptics.ImpactFeedbackStyle.Light)
      : haptics.notificationAsync(
          strength === "strong"
            ? haptics.NotificationFeedbackType.Warning
            : haptics.NotificationFeedbackType.Success,
        )
  ).catch(() => undefined);
}

/** Says something out loud for people who use a screen reader. */
export function announce(text: string) {
  if (Platform.OS === "ios") {
    // Waits its turn, so it isn't lost when the screen changes with it.
    AccessibilityInfo.announceForAccessibilityWithOptions(text, {
      queue: true,
    });
  } else {
    AccessibilityInfo.announceForAccessibility(text);
  }
}

// ------------------------------------------------------------------- Hooks

function subscribeToAppState(listener: () => void) {
  const sub = AppState.addEventListener("change", listener);
  return () => sub.remove();
}

/** False while another app is in front or the phone is locked. */
export function useAppInFront() {
  return useSyncExternalStore(
    subscribeToAppState,
    () => AppState.currentState !== "background",
  );
}

/**
 * Calls `onNew` once for every id that wasn't there before. What is there on
 * the first load (when `ids` stops being undefined), or when `scope` changes,
 * counts as already seen. Anything that arrives while the app is in the
 * background is held until the person is back to notice it.
 */
export function useNewIds(
  ids: readonly string[] | undefined,
  onNew: (fresh: string[]) => void,
  scope = "",
) {
  const inFront = useAppInFront();
  const seen = useRef<{ scope: string; ids: Set<string> } | null>(null);
  const callback = useRef(onNew);
  useEffect(() => {
    callback.current = onNew;
  });
  // The list is a new array on every poll, so compare what is in it.
  const key = ids?.join("\n");
  useEffect(() => {
    if (key === undefined) return;
    const now = key === "" ? [] : key.split("\n");
    if (seen.current?.scope !== scope) {
      seen.current = { scope, ids: new Set(now) };
      return;
    }
    if (!inFront) return;
    const known = seen.current.ids;
    const fresh = now.filter((id) => !known.has(id));
    fresh.forEach((id) => known.add(id));
    if (fresh.length > 0) callback.current(fresh);
  }, [key, scope, inFront]);
}

/** Runs `alert` straight away and then again and again while `on` is true. */
export function useRepeat(on: boolean, everyMs: number, alert: () => void) {
  const inFront = useAppInFront();
  const callback = useRef(alert);
  useEffect(() => {
    callback.current = alert;
  });
  const running = on && inFront;
  useEffect(() => {
    if (!running) return;
    callback.current();
    const timer = setInterval(() => callback.current(), everyMs);
    return () => clearInterval(timer);
  }, [running, everyMs]);
}
