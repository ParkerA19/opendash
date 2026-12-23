"use client";

import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";

/** The restaurant the signed-in staff member manages (the first, for now). */
export function useMyRestaurant() {
  const trpc = useTRPC();
  const me = useQuery(trpc.me.get.queryOptions());
  return me.data?.roles.restaurants[0] ?? null;
}
