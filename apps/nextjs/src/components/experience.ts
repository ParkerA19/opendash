"use client";

import { useSyncExternalStore } from "react";

/**
 * What this browser is signed in as. Like the app, a sign-in is for one
 * experience at a time, and the header only shows that experience.
 * Delivering happens in the phone app, so it has no web experience.
 */
export type Experience = "customer" | "restaurant" | "admin";

export const EXPERIENCES: Record<Experience, { label: string; home: string }> =
  {
    customer: { label: "Customer", home: "/" },
    restaurant: { label: "Restaurant", home: "/kitchen" },
    admin: { label: "Co-op admin", home: "/admin" },
  };

const KEY = "opendash.experience";
const listeners = new Set<() => void>();

function read(): Experience {
  const raw = window.localStorage.getItem(KEY);
  return raw === "restaurant" || raw === "admin" ? raw : "customer";
}

export function setExperience(next: Experience | null) {
  if (next) window.localStorage.setItem(KEY, next);
  else window.localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

export function useExperience(): Experience {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    read,
    () => "customer",
  );
}
