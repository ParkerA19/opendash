"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { contactText } from "@opendash/validators";

import { authClient } from "~/auth/client";
import { useTRPC } from "~/trpc/react";
import { useCart } from "./cart";
import { EXPERIENCES, setExperience, useExperience } from "./experience";
import {
  NewOrderAlerts,
  NewOrderCount,
  useKitchenBoard,
} from "./kitchen-alerts";
import { Waiting } from "./load";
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
        "flex min-h-11 items-center rounded-lg px-3 text-base font-medium md:min-h-9 md:text-sm pointer-coarse:min-h-11",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

/** What is in the cart, from any page. */
function CartLink() {
  const { cart, count } = useCart();
  if (!cart || count === 0) return null;
  return (
    <Link
      href={`/r/${cart.restaurantSlug}#cart`}
      aria-label={`Cart, ${count} ${count === 1 ? "item" : "items"} from ${cart.restaurantName}`}
      className={buttonClass("ghost", "sm")}
    >
      Cart
      <span className="bg-primary text-primary-foreground inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums">
        {count}
      </span>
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
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <header
      className="bg-background sticky top-0 z-40 border-b"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        setOpen(false);
        menuButton.current?.focus();
      }}
    >
      {experience === "restaurant" && restaurant ? (
        <NewOrderAlerts restaurantId={restaurant.id} />
      ) : null}
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6">
        <Logo href={EXPERIENCES[experience].home} />
        {me.data ? (
          // One row on a wide screen. On a phone it opens under the header.
          <div
            id="site-menu"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) setOpen(false);
            }}
            className={cn(
              "bg-background absolute inset-x-0 top-full flex-col gap-3 border-b p-4 shadow-lg md:static md:flex md:flex-1 md:flex-row md:items-center md:border-0 md:p-0 md:shadow-none",
              open ? "flex" : "hidden",
            )}
          >
            <nav
              aria-label="Main"
              className="flex flex-col gap-1 md:flex-1 md:flex-row"
            >
              {experience === "customer" ? (
                <>
                  <NavLink href="/">Restaurants</NavLink>
                  <NavLink href="/orders">Your orders</NavLink>
                  <NavLink href="/account">Account</NavLink>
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
            <div className="flex flex-wrap items-center gap-3 border-t pt-4 md:flex-nowrap md:border-0 md:pt-0">
              <p className="text-muted-foreground w-full text-xs leading-tight md:hidden md:w-auto md:max-w-40 md:text-right lg:block">
                <span className="text-foreground block truncate text-sm font-medium">
                  {experience === "restaurant" && restaurant
                    ? restaurant.name
                    : me.data.name || me.data.email}
                </span>
                {EXPERIENCES[experience].label}
              </p>
              <Link
                href="/sign-in?switch=1"
                className={buttonClass("ghost", "sm")}
              >
                Switch account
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
          </div>
        ) : (
          <nav aria-label="Main" className="hidden sm:block">
            <NavLink href="/">Restaurants</NavLink>
          </nav>
        )}
        <div className="ml-auto flex items-center gap-2">
          {experience === "customer" ? <CartLink /> : null}
          {me.data ? (
            <button
              ref={menuButton}
              type="button"
              aria-expanded={open}
              aria-controls="site-menu"
              className={buttonClass("ghost", "sm", "md:hidden")}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? "Close" : "Menu"}
              {experience === "restaurant" && restaurant && !open ? (
                <NewOrderCount restaurantId={restaurant.id} />
              ) : null}
            </button>
          ) : me.data === null ? (
            <Link href="/sign-in" className={buttonClass("primary", "sm")}>
              Sign in
            </Link>
          ) : null}
        </div>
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
      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "mx-auto max-w-6xl px-4 py-6 outline-none sm:px-6 sm:py-8",
          className,
        )}
      >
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

/** Which sign-in opens which pages. */
const SIGN_IN = {
  "signed-in": ["Sign in to continue", "customer"],
  staff: ["Sign in to your restaurant", "restaurant"],
  admin: ["Sign in to the OpenDash team pages", "admin"],
} as const;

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
  if (me.data === undefined) {
    return <Waiting query={me} what="this page" />;
  }
  if (!me.data) {
    const [title, as] = SIGN_IN[need];
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          We email you a one-time code. There is no password.
        </p>
        <Link
          href={`/sign-in?as=${as}&next=${encodeURIComponent(pathname)}`}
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
            ? "Restaurant screens open once OpenDash or the restaurant’s owner invites your email address."
            : "Only the OpenDash team can open this page."}{" "}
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
