import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";

import { authClient } from "./auth";
import { getBaseUrl } from "./base-url";

/**
 * Sends a driver's position to the server.
 *
 * - "online": the driver is waiting for offers. The position is only read
 *   while the app is open, so nearby deliveries can be offered closest first.
 * - "delivery": the driver is on a delivery. The position keeps flowing while
 *   another app (such as Maps) is in front, so the customer can follow the
 *   order. It stops the moment the delivery ends.
 */
export type TrackingMode = "off" | "online" | "delivery";

export interface Position {
  latitude: number;
  longitude: number;
}

const TASK = "opendash-driver-location";
const COOKIE_KEY = "opendash.tracking.cookie";
const SEND_EVERY_MS = 5000;

let position: Position | null = null;
/** Whether the phone lets us see where it is. Null until we have asked. */
let allowed: boolean | null = null;
let lastSent = 0;
const listeners = new Set<() => void>();

async function report(coords: Position) {
  position = { latitude: coords.latitude, longitude: coords.longitude };
  listeners.forEach((l) => l());

  const now = Date.now();
  if (running === "delivery" && now - backgroundCheckedAt > 10_000) {
    void ensureBackground();
  }
  if (now - lastSent < SEND_EVERY_MS) return;
  // The background task can run while another account is on screen, so it
  // uses the driver's session saved when tracking started.
  const cookie = SecureStore.getItem(COOKIE_KEY);
  if (!cookie) return;
  lastSent = now;
  try {
    const res = await fetch(`${getBaseUrl()}/api/trpc/courier.setLocation`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-trpc-source": "expo-location",
        Cookie: cookie,
      },
      body: JSON.stringify({
        json: { lat: coords.latitude, lng: coords.longitude },
      }),
    });
    // The session ended, so there is nobody to report for.
    if (res.status === 401) return setTracking("off");
    const body = (await res.json()) as {
      result?: { data?: { json?: { onDelivery?: boolean } } };
    };
    // The delivery ended while another account or app was in front.
    if (
      running === "delivery" &&
      body.result?.data?.json?.onDelivery === false
    ) {
      setTracking("off");
    }
  } catch {
    // Offline for a moment. The next position tries again.
  }
}

// Must be defined at module scope so iOS can wake the task in the background.
TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
  TASK,
  async ({ data, error }) => {
    const latest = data.locations?.at(-1);
    if (error || !latest) return;
    await report(latest.coords);
  },
);

let watcher: Location.LocationSubscription | null = null;

/** Checks whether location is on for the app and for the phone. */
async function checkAllowed() {
  const [app, phone] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.hasServicesEnabledAsync(),
  ]);
  allowed = app.granted && phone;
  // An old position says nothing about where they are now.
  if (!allowed) position = null;
  listeners.forEach((l) => l());
  return allowed;
}

/** What the driver's screen asks for, and what is actually running. */
let wanted: TrackingMode = "off";
let running: TrackingMode = "off";
let working: Promise<void> = Promise.resolve();

async function stop() {
  running = "off";
  watcher?.remove();
  watcher = null;
  if (await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(TASK).catch(() => undefined);
  }
  await SecureStore.deleteItemAsync(COOKIE_KEY).catch(() => undefined);
}

let backgroundCheckedAt = 0;

/**
 * Starts background updates if the driver allows them and they are not
 * running yet. iOS can report the "Always" answer a moment after the prompt
 * closes, and a driver can change it in Settings mid-delivery, so this is
 * also called now and then while a delivery is tracked.
 */
async function ensureBackground() {
  backgroundCheckedAt = Date.now();
  if (running !== "delivery") return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) return;
    const { granted } = await Location.getBackgroundPermissionsAsync();
    if (!granted) return;
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.High,
      distanceInterval: 10,
      timeInterval: SEND_EVERY_MS,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "On a delivery",
        notificationBody: "Sharing your location with the customer.",
      },
    });
  } catch {
    // Tracking while the app is open still works.
  }
}

async function watchWhileOpen(accuracy: Location.Accuracy, meters: number) {
  watcher = await Location.watchPositionAsync(
    { accuracy, distanceInterval: meters, timeInterval: SEND_EVERY_MS },
    (l) => void report(l.coords),
  );
}

async function start(mode: Exclude<TrackingMode, "off">) {
  const cookie = authClient.getCookie();
  if (cookie) SecureStore.setItem(COOKIE_KEY, cookie);

  await Location.requestForegroundPermissionsAsync();
  if (!(await checkAllowed())) return;
  running = mode;

  if (mode === "online") {
    await watchWhileOpen(Location.Accuracy.Balanced, 50);
    return;
  }

  // On a delivery. Ask for "Always" so tracking survives the hand-off to
  // Maps. Without it, tracking still works while OpenDash is open.
  await Location.requestBackgroundPermissionsAsync().catch(() => null);
  await ensureBackground();
  for (const wait of [2000, 6000, 15000]) {
    setTimeout(() => void ensureBackground(), wait);
  }
  // Also watch while the app is open: it gives the map a position straight
  // away and covers a driver who chose "While Using".
  await watchWhileOpen(Location.Accuracy.High, 10);
}

// Leaving for Maps is the moment background tracking matters most.
AppState.addEventListener("change", (state) => {
  void ensureBackground();
  // They may be back from switching location on, or off, in Settings.
  if (state !== "active" || wanted === "off" || allowed === null) return;
  void checkAllowed()
    .then((on) => {
      if (on && running === "off") setTracking(wanted);
    })
    .catch(() => undefined);
});

/**
 * Moves tracking to the mode asked for. Changes run one after another, so a
 * permission prompt left open by one change cannot tangle with the next.
 */
function setTracking(mode: TrackingMode) {
  wanted = mode;
  working = working
    .then(async () => {
      if (running === wanted) return;
      await stop();
      if (wanted !== "off") await start(wanted);
    })
    .catch(() => undefined);
}

/** Keeps tracking in step with what the driver is doing. */
export function useDriverTracking(mode: TrackingMode) {
  useEffect(() => setTracking(mode), [mode]);
  // Leaving the driver account (switching or signing out) ends tracking
  // unless a delivery is under way.
  useEffect(
    () => () => {
      if (wanted !== "delivery") setTracking("off");
    },
    [],
  );
}

/** True once we know the phone doesn't let us see where it is. */
export function useLocationOff() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => allowed === false,
  );
}

/** The phone's latest known position, once tracking has produced one. */
export function useMyPosition() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => position,
  );
}
