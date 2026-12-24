"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@opendash/ui";

export function AdminTabs() {
  const pathname = usePathname();
  return (
    <nav className="mb-6 flex gap-1 border-b">
      {[
        { href: "/admin", label: "Live orders" },
        { href: "/admin/problems", label: "Problems" },
        { href: "/admin/money", label: "Money" },
        { href: "/admin/setup", label: "Setup" },
      ].map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={pathname === t.href ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-4 py-2 text-sm font-semibold",
            pathname === t.href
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
