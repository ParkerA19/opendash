"use client";

import type { UseQueryResult } from "@tanstack/react-query";

import { errorText } from "@opendash/validators";

import { Button } from "./ui";

type Query = Pick<
  UseQueryResult<unknown, unknown>,
  "isError" | "error" | "fetchStatus" | "refetch"
>;

/** Failed, or waiting for the internet to come back. */
function failed(query: Query) {
  return query.isError || query.fetchStatus === "paused";
}

/** Says that something could not be loaded, and offers to try again. */
export function LoadError({ query, what }: { query: Query; what: string }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-dashed px-6 py-10 text-center"
    >
      <p className="font-semibold">We couldn’t load {what}</p>
      <p className="text-muted-foreground mx-auto mt-1 max-w-md text-sm">
        {query.isError
          ? errorText(query.error)
          : "You seem to be offline. Check your connection and try again."}
      </p>
      <Button
        variant="ghost"
        className="mt-4"
        disabled={query.fetchStatus === "fetching"}
        onClick={() => void query.refetch()}
      >
        {query.fetchStatus === "fetching" ? "Trying again…" : "Try again"}
      </Button>
    </div>
  );
}

/** Stands in for something that has no data yet: loading, or it failed. */
export function Waiting({ query, what }: { query: Query; what: string }) {
  return failed(query) ? (
    <LoadError query={query} what={what} />
  ) : (
    <p role="status" className="text-muted-foreground text-sm">
      Loading {what}…
    </p>
  );
}

/** On a page that keeps itself up to date, when it no longer can. */
export function ConnectionLost({ query }: { query: Query }) {
  return (
    <div role="status">
      {failed(query) ? (
        <p className="bg-warn text-warn-foreground mb-4 rounded-lg px-4 py-3 text-sm font-semibold">
          Connection lost. This may be out of date. Retrying.
        </p>
      ) : null}
    </div>
  );
}
