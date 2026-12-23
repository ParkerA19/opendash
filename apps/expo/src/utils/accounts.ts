import { useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";

/**
 * The accounts signed in on this phone. Each one is a sign-in for a single
 * experience: ordering food, delivering, or running a restaurant. A person
 * can hold several, with the same email or different ones, and switch
 * between them. Each account keeps its own session in its own storage slot.
 */
export type AccountKind = "customer" | "courier" | "restaurant";

export interface Account {
  slot: string;
  kind: AccountKind;
  email: string;
  /** What to call it in the switcher, such as a name or a restaurant. */
  title: string;
}

interface State {
  accounts: Account[];
  activeSlot: string | null;
  /** Set while someone is choosing an experience or signing in to it. */
  flow: { step: "choose" } | { step: "sign-in"; kind: AccountKind } | null;
}

export const KIND_LABEL: Record<AccountKind, string> = {
  customer: "Customer",
  courier: "Courier",
  restaurant: "Restaurant",
};

const LIST_KEY = "opendash.accounts";
const ACTIVE_KEY = "opendash.active";

function load(): State {
  let accounts: Account[] = [];
  try {
    accounts = JSON.parse(SecureStore.getItem(LIST_KEY) ?? "[]") as Account[];
  } catch {
    accounts = [];
  }
  const saved = SecureStore.getItem(ACTIVE_KEY);
  const activeSlot =
    accounts.find((a) => a.slot === saved)?.slot ?? accounts[0]?.slot ?? null;
  return { accounts, activeSlot, flow: null };
}

let state = load();
/** The slot the auth client reads and writes right now. */
let storageSlot = state.activeSlot ?? newSlot();
const listeners = new Set<() => void>();

function newSlot() {
  return `acct${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function set(next: Partial<State>) {
  state = { ...state, ...next };
  SecureStore.setItem(LIST_KEY, JSON.stringify(state.accounts));
  if (state.activeSlot) SecureStore.setItem(ACTIVE_KEY, state.activeSlot);
  listeners.forEach((l) => l());
}

/** Storage for the auth client. Every key lands in the current slot. */
export const slotStorage = {
  getItem: (key: string) => SecureStore.getItem(`${storageSlot}.${key}`),
  setItem: (key: string, value: string) =>
    SecureStore.setItem(`${storageSlot}.${key}`, value),
};

function forgetSlot(slot: string) {
  for (const key of ["opendash_cookie", "opendash_session_data"]) {
    void SecureStore.deleteItemAsync(`${slot}.${key}`);
  }
}

export const accounts = {
  /** Opens the "what are you signing in as?" screen. */
  startAdding() {
    set({ flow: { step: "choose" } });
  },
  /** Picks an experience and gets a fresh slot ready for its session. */
  choose(kind: AccountKind) {
    storageSlot = newSlot();
    set({ flow: { step: "sign-in", kind } });
  },
  backToChoices() {
    forgetSlot(storageSlot);
    storageSlot = state.activeSlot ?? storageSlot;
    set({ flow: { step: "choose" } });
  },
  cancel() {
    if (state.flow?.step === "sign-in") forgetSlot(storageSlot);
    storageSlot = state.activeSlot ?? storageSlot;
    set({ flow: null });
  },
  /** Called once the code is accepted: the new slot becomes an account. */
  finishSignIn(email: string) {
    if (state.flow?.step !== "sign-in") return;
    const kind = state.flow.kind;
    // Signing in again as the same person and experience replaces the old one.
    const replaced = state.accounts.filter(
      (a) => a.kind === kind && a.email.toLowerCase() === email.toLowerCase(),
    );
    replaced.forEach((a) => forgetSlot(a.slot));
    set({
      accounts: [
        ...state.accounts.filter((a) => !replaced.includes(a)),
        { slot: storageSlot, kind, email, title: email },
      ],
      activeSlot: storageSlot,
      flow: null,
    });
  },
  switchTo(slot: string) {
    if (!state.accounts.some((a) => a.slot === slot)) return;
    storageSlot = slot;
    set({ activeSlot: slot, flow: null });
  },
  setTitle(slot: string, title: string) {
    if (state.accounts.find((a) => a.slot === slot)?.title === title) return;
    set({
      accounts: state.accounts.map((a) =>
        a.slot === slot ? { ...a, title } : a,
      ),
    });
  },
  /** Drops an account from this phone and moves to another, if there is one. */
  remove(slot: string) {
    forgetSlot(slot);
    const rest = state.accounts.filter((a) => a.slot !== slot);
    const activeSlot =
      state.activeSlot === slot ? (rest[0]?.slot ?? null) : state.activeSlot;
    storageSlot = activeSlot ?? newSlot();
    if (!activeSlot) void SecureStore.deleteItemAsync(ACTIVE_KEY);
    set({ accounts: rest, activeSlot });
  },
  get active() {
    return state.accounts.find((a) => a.slot === state.activeSlot) ?? null;
  },
};

export function useAccounts() {
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  return {
    ...snapshot,
    active:
      snapshot.accounts.find((a) => a.slot === snapshot.activeSlot) ?? null,
  };
}
