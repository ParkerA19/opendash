"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { contactText } from "@opendash/validators";

import { authClient } from "~/auth/client";
import { useTRPC } from "~/trpc/react";
import { EXPERIENCES, setExperience, useExperience } from "./experience";
import {
  NewOrderAlerts,
  NewOrderCount,
  useKitchenBoard,
} from "./kitchen-alerts";
import { buttonClass, Notice } from "./ui";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="font-display text-xl font-bold tracking-tight">
      Open<span className="text-primary">Dash</span>
    </Link>
  );
}

function NavLink({
  href,
  exact,
  children,
}: {
  href: string;
  exact?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const active =
    href === "/" || exact ? pathname === href : pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-lg px-3 py-1.5 text-sm font-medium",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

export function Header() {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useQuery(trpc.me.get.queryOptions());
  // Signed out, the site is the customer experience: anyone can browse.
  const stored = useExperience();
  const experience = me.data ? stored : "customer";
  const restaurant = me.data?.roles.restaurants[0];

  return (
    <header className="bg-background sticky top-0 z-40 border-b">
      {experience === "restaurant" && restaurant ? (
        <NewOrderAlerts restaurantId={restaurant.id} />
      ) : null}
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6">
        <Logo href={EXPERIENCES[experience].home} />
        <nav className="flex flex-1 items-center gap-1 overflow-x-auto">
          {experience === "customer" ? (
            <>
              <NavLink href="/">Restaurants</NavLink>
              {me.data ? <NavLink href="/orders">Your orders</NavLink> : null}
              {me.data ? <NavLink href="/account">Account</NavLink> : null}
            </>
          ) : experience === "restaurant" ? (
            <>
              <NavLink href="/kitchen" exact>
                Orders
                {restaurant ? (
                  <NewOrderCount restaurantId={restaurant.id} />
                ) : null}
              </NavLink>
              <NavLink href="/kitchen/menu">Menu</NavLink>
              <NavLink href="/kitchen/sales">Sales</NavLink>
              <NavLink href="/kitchen/restaurant">Restaurant</NavLink>
            </>
          ) : (
            <NavLink href="/admin">Operator</NavLink>
          )}
        </nav>
        {me.isLoading ? null : me.data ? (
          <div className="flex items-center gap-3">
            <span className="text-muted-foreground hidden text-right text-xs leading-tight md:block">
              <span className="text-foreground block text-sm font-medium">
                {experience === "restaurant" && restaurant
                  ? restaurant.name
                  : me.data.name || me.data.email}
              </span>
              {EXPERIENCES[experience].label}
            </span>
            <Link
              href="/sign-in?switch=1"
              className={buttonClass("ghost", "sm")}
            >
              Switch
            </Link>
            <button
              type="button"
              className={buttonClass("ghost", "sm")}
              onClick={() => {
                void authClient.signOut().then(async () => {
                  setExperience(null);
                  await queryClient.invalidateQueries();
                  router.push("/");
                });
              }}
            >
              Sign out
            </button>
          </div>
        ) : (
          <Link href="/sign-in" className={buttonClass("primary", "sm")}>
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}

export function Page({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <>
      <Header />
      <main className={cn("mx-auto max-w-6xl px-4 py-8 sm:px-6", className)}>
        {children}
      </main>
    </>
  );
}

/** On every restaurant page while the operator has paused the restaurant. */
function PausedByOperator({ restaurantId }: { restaurantId: string }) {
  const paused = useKitchenBoard(restaurantId).data?.restaurant.paused;
  if (!paused) return null;
  return (
    <div className="mb-6">
      <Notice tone="amber">
        <p className="font-semibold">
          OpenDash has paused your restaurant. {contactText(paused)}
        </p>
        <p className="mt-1">
          Customers can’t place new orders. Please finish the ones you already
          have.
        </p>
      </Notice>
    </div>
  );
}

/** Shown in place of a page that needs a sign-in or a role the person lacks. */
export function Gate({
  need,
  children,
}: {
  need: "signed-in" | "staff" | "admin";
  children: React.ReactNode;
}) {
  const trpc = useTRPC();
  const pathname = usePathname();
  const me = useQuery(trpc.me.get.queryOptions());
  if (me.isLoading) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  if (!me.data) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-2xl font-bold">Sign in to continue</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          We email you a one-time code. There is no password.
        </p>
        <Link
          href={`/sign-in?next=${encodeURIComponent(pathname)}`}
          className={buttonClass("primary", "lg", "mt-6")}
        >
          Sign in
        </Link>
      </div>
    );
  }
  const ok =
    need === "signed-in" ||
    (need === "staff" && me.data.roles.restaurants.length > 0) ||
    (need === "admin" && me.data.roles.adminOf.length > 0);
  if (!ok) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-2xl font-bold">This page isn’t for your account</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {need === "staff"
            ? "Restaurant screens open once the operator invites your email address to a restaurant."
            : "Only the operator can open this page."}{" "}
          You are signed in as {me.data.email}.
        </p>
        <Link href="/" className={buttonClass("ghost", "md", "mt-6")}>
          Back to restaurants
        </Link>
      </div>
    );
  }
  const mine = me.data.roles.restaurants[0];
  return (
    <>
      {need === "staff" && mine ? (
        <PausedByOperator restaurantId={mine.id} />
      ) : null}
      {children}
    </>
  );
}
