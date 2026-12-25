"use client";

import { AdminTabs } from "./admin-tabs";
import { Gate, Page } from "./header";

/** An operator page: the tabs, then its title, then what it is about. */
export function AdminPage({
  title,
  children,
}: {
  /** Left out by a page that shows its own title once it has loaded. */
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <Page>
      <Gate need="admin">
        <AdminTabs />
        {title ? <h1 className="mb-6 text-3xl font-bold">{title}</h1> : null}
        {children}
      </Gate>
    </Page>
  );
}
