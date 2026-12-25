import type { Metadata } from "next";

/** The browser tab title for a page and, unless they set one, those under it. */
export function pageTitle(title: string): Metadata {
  return { title: { default: title, template: "%s · OpenDash" } };
}
