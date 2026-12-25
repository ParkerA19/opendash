import type { Metadata } from "next";

import { createQueryClient } from "~/trpc/query-client";
import { trpc } from "~/trpc/server";

export async function generateMetadata(props: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await props.params;
  // The page itself says what is wrong when this can't be loaded.
  const r = await createQueryClient()
    .fetchQuery(trpc.restaurant.bySlug.queryOptions({ slug }))
    .catch(() => null);
  return r
    ? { title: r.name, description: r.description ?? undefined }
    : { title: "Restaurant" };
}

export default function Layout(props: { children: React.ReactNode }) {
  return props.children;
}
