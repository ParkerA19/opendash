"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@opendash/ui";

export function AdminTabs() {
  const pathname = usePathname();
  // One order in full still belongs to "All orders".
  const isHere = (href: string) =>
    pathname === href ||
    (href === "/admin/orders" && pathname.startsWith("/admin/orders/"));
  return (
    <nav
      aria-label="Operator pages"
      className="-mx-4 mb-6 flex overflow-x-auto border-b px-2 sm:mx-0 sm:gap-1 sm:px-0"
    >
      {[
        { href: "/admin", label: "Live orders" },
        { href: "/admin/orders", label: "All orders" },
        { href: "/admin/problems", label: "Problems" },
        { href: "/admin/money", label: "Money" },
        { href: "/admin/setup", label: "Setup" },
      ].map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={isHere(t.href) ? "page" : undefined}
          className={cn(
            "flex min-h-11 items-center border-b-2 px-2.5 text-sm font-semibold whitespace-nowrap focus-visible:-outline-offset-2 sm:px-4",
            isHere(t.href)
              ? "border-primary text-primary"
              : "text-muted-foreground hover:text-foreground border-transparent",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
