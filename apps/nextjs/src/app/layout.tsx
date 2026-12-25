import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";

import { cn } from "@opendash/ui";

import { env } from "~/env";
import { TRPCReactProvider } from "~/trpc/react";

import "~/app/styles.css";

export const metadata: Metadata = {
  metadataBase: new URL(
    env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000",
  ),
  title: {
    default: "Order food in New York City · OpenDash",
    template: "%s · OpenDash",
  },
  description: "Food delivery where the only fee is the card fee.",
  openGraph: {
    title: "OpenDash",
    description: "Food delivery where the only fee is the card fee.",
    siteName: "OpenDash",
  },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const display = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
});

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        className={cn(
          "bg-background text-foreground min-h-screen font-sans antialiased",
          inter.variable,
          display.variable,
        )}
      >
        {/* Here and not in each page, because Next moves the focus to the first
            thing in a page after every link. */}
        <a
          href="#main"
          className="bg-primary text-primary-foreground fixed top-2 left-2 z-50 -translate-y-20 rounded-lg px-4 py-2.5 text-sm font-semibold focus:translate-y-0"
        >
          Skip to content
        </a>
        <TRPCReactProvider>{props.children}</TRPCReactProvider>
      </body>
    </html>
  );
}
