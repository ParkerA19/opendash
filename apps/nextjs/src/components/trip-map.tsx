"use client";

import type * as Leaflet from "leaflet";
import { useEffect, useRef, useState } from "react";

import { cn } from "@opendash/ui";

import { env } from "~/env";

import "leaflet/dist/leaflet.css";

/** A development default. See "Maps and tracking" in the README. */
const TILES =
  env.NEXT_PUBLIC_MAP_TILES_URL ??
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const GLIDE_MS = 1500;

interface Point {
  lat: number;
  lng: number;
}

interface Live {
  L: typeof Leaflet;
  map: Leaflet.Map;
  /** Whether things may glide, or the person asked for less motion. */
  moves: boolean;
}

/** A round marker with one letter, the same as in the phone app. */
function pin(L: typeof Leaflet, letter: string, solid: boolean) {
  const el = document.createElement("div");
  el.className = cn(
    "flex size-[30px] items-center justify-center rounded-full border-2 font-sans text-[13px] font-bold shadow",
    solid
      ? "bg-primary text-primary-foreground border-white"
      : "border-primary text-primary bg-white",
  );
  el.textContent = letter;
  return L.divIcon({ html: el, className: "", iconSize: [30, 30] });
}

/**
 * A map of one delivery: lettered pins for the stops and, when there is one,
 * the driver with a dashed straight line to where they are heading. The line
 * is not a route. To a screen reader the whole map is one picture described
 * by `label`, so nothing inside it takes keyboard focus.
 */
export function TripMap({
  stops,
  driver,
  toward,
  label,
  approximate = false,
}: {
  stops: (Point & { letter: string })[];
  driver?: (Point & { letter: string }) | null;
  /** Where the driver is heading. */
  toward?: Point | null;
  label: string;
  /** A pin only marks the ZIP code, so say so under the map. */
  approximate?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Live | null>(null);
  const marker = useRef<Leaflet.Marker | null>(null);
  const line = useRef<Leaflet.Polyline | null>(null);

  // Leaflet needs a real page, so it only loads in the browser.
  useEffect(() => {
    let gone = false;
    let map: Leaflet.Map | null = null;
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      const moves = !window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches;
      map = L.map(box.current, {
        // The credit is a link, so it is drawn outside the picture below.
        attributionControl: false,
        zoomControl: false,
        keyboard: false,
        scrollWheelZoom: false,
        // On a phone, a finger on the map should still scroll the page.
        dragging: !L.Browser.mobile,
        zoomAnimation: moves,
        fadeAnimation: moves,
        markerZoomAnimation: moves,
      });
      L.tileLayer(TILES, { maxZoom: 19 }).addTo(map);
      setLive({ L, map, moves });
    });
    return () => {
      gone = true;
      map?.remove();
      marker.current = null;
      line.current = null;
      setLive(null);
    };
  }, []);

  const stopsKey = JSON.stringify(stops);
  const hasDriver = !!driver;
  useEffect(() => {
    if (!live) return;
    const { L, map, moves } = live;
    const all = JSON.parse(stopsKey) as typeof stops;
    const pins = all.map((s) =>
      L.marker(s, {
        icon: pin(L, s.letter, false),
        keyboard: false,
        interactive: false,
      }).addTo(map),
    );
    const points: Point[] = driver ? [...all, driver] : all;
    if (points.length > 0) {
      map.fitBounds(L.latLngBounds(points), {
        padding: [40, 40],
        maxZoom: 16,
        animate: moves,
      });
    }
    return () => pins.forEach((p) => p.remove());
    // Fits again when the stops change or the driver appears, not every time
    // the driver moves, so the map stays calm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, stopsKey, hasDriver]);

  const lat = driver?.lat;
  const lng = driver?.lng;
  const letter = driver?.letter ?? "";
  const endLat = toward?.lat;
  const endLng = toward?.lng;
  useEffect(() => {
    if (!live) return;
    const { L, map, moves } = live;
    if (lat == null || lng == null) {
      marker.current?.remove();
      line.current?.remove();
      marker.current = null;
      line.current = null;
      return;
    }
    const target = L.latLng(lat, lng);
    const end =
      endLat != null && endLng != null ? L.latLng(endLat, endLng) : null;
    const dot = (marker.current ??= L.marker(target, {
      icon: pin(L, letter, true),
      keyboard: false,
      interactive: false,
      zIndexOffset: 1000,
    }).addTo(map));
    const path = (line.current ??= L.polyline([], {
      className: "stroke-primary",
      weight: 4,
      dashArray: "8 8",
      interactive: false,
    }).addTo(map));
    const put = (at: Leaflet.LatLng) => {
      dot.setLatLng(at);
      path.setLatLngs(end ? [at, end] : []);
    };

    // Only move the map when the driver is about to leave it.
    if (!map.getBounds().pad(-0.05).contains(target)) {
      map.fitBounds(L.latLngBounds(end ? [target, end] : [target]), {
        padding: [40, 40],
        maxZoom: 16,
        animate: moves,
      });
    }

    const from = dot.getLatLng();
    if (!moves || from.equals(target)) {
      put(target);
      return;
    }
    const started = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - started) / GLIDE_MS));
      put(
        L.latLng(
          from.lat + (target.lat - from.lat) * t,
          from.lng + (target.lng - from.lng) * t,
        ),
      );
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [live, lat, lng, letter, endLat, endLng]);

  return (
    <div>
      {/* Isolated, so Leaflet's layers stay under the page header. */}
      <div className="bg-muted relative isolate h-64 overflow-hidden rounded-lg border">
        <div
          ref={box}
          role="img"
          aria-label={label}
          className="absolute inset-0"
        />
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="absolute right-0 bottom-0 z-[1000] rounded-tl bg-white/85 px-1.5 py-0.5 text-[11px] text-black underline-offset-2 hover:underline"
        >
          © OpenStreetMap contributors
        </a>
      </div>
      {approximate ? (
        <p className="text-muted-foreground mt-1.5 text-xs">
          Approximate location. A pin shows the middle of the ZIP code, not the
          exact address.
        </p>
      ) : null}
    </div>
  );
}
