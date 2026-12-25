import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";

import type { Route } from "~/utils/route";
import type { Position } from "~/utils/tracking";
import { getRoute } from "~/utils/route";
import { colors } from "./ui";

export interface Place {
  latitude: number;
  longitude: number;
  label: string;
}

/** Turns a server point into a map position. */
export function place(
  point: { lat: number | null; lng: number | null } | null | undefined,
  label: string,
): Place | null {
  return point?.lat != null && point.lng != null
    ? { latitude: point.lat, longitude: point.lng, label }
    : null;
}

export function metersBetween(a: Position, b: Position) {
  const rad = Math.PI / 180;
  const x =
    (b.longitude - a.longitude) *
    rad *
    Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** "6 min · 1.2 mi", for a line under the map. */
export function routeSummary(route: Route) {
  const minutes = Math.max(1, Math.round(route.seconds / 60));
  const miles = route.meters / 1609.34;
  return `${minutes} min · ${miles < 0.1 ? "under 0.1" : miles.toFixed(1)} mi`;
}

/**
 * Asks Apple Maps for the route from a moving start to a fixed end. It asks
 * again only when the start has moved a fair way, so a driver on the road
 * does not trigger a request on every position update.
 */
export function useRoute(
  from: Position | null,
  to: Position | null,
  mode: "driving" | "walking",
) {
  const [found, setFound] = useState<{ key: string; route: Route } | null>(
    null,
  );
  const asked = useRef<{ from: Position; to: Position } | null>(null);

  const fromLat = from?.latitude;
  const fromLng = from?.longitude;
  const toLat = to?.latitude;
  const toLng = to?.longitude;

  useEffect(() => {
    if (fromLat == null || fromLng == null || toLat == null || toLng == null) {
      asked.current = null;
      return;
    }
    const start = { latitude: fromLat, longitude: fromLng };
    const end = { latitude: toLat, longitude: toLng };
    const last = asked.current;
    if (
      last &&
      metersBetween(last.to, end) < 5 &&
      metersBetween(last.from, start) < 120
    ) {
      return;
    }
    asked.current = { from: start, to: end };
    let stale = false;
    void getRoute(start, end, mode).then((r) => {
      if (!stale && r) setFound({ key: `${toLat},${toLng}`, route: r });
    });
    return () => {
      stale = true;
    };
  }, [fromLat, fromLng, toLat, toLng, mode]);

  // A route to an earlier destination is never shown for the new one.
  return from && found?.key === `${toLat},${toLng}` ? found.route : null;
}

function Pin({ letter, solid }: { letter: string; solid: boolean }) {
  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: solid ? colors.green : "#ffffff",
        borderWidth: 2,
        borderColor: solid ? "#ffffff" : colors.green,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          color: solid ? "#ffffff" : colors.green,
          fontWeight: "700",
          fontSize: 13,
        }}
      >
        {letter}
      </Text>
    </View>
  );
}

/**
 * A map of one delivery: the stops, the route to the next one, and either
 * the phone's own blue dot (driver) or a marker for the driver (customer).
 */
export function TripMap({
  stops,
  route,
  from,
  to,
  driver,
  showsMe = false,
  still = false,
  height = 220,
}: {
  /** The places to pin, such as the restaurant and the customer. */
  stops: (Place & { letter: string })[];
  route: Route | null;
  /** Ends of the line to draw when Apple Maps gave no route. */
  from: Position | null;
  to: Position | null;
  /** The driver's position, drawn as a marker. Leave out on the driver's phone. */
  driver?: (Position & { label: string }) | null;
  showsMe?: boolean;
  /** Only a picture: touches go to the screen around it. */
  still?: boolean;
  height?: number;
}) {
  const map = useRef<MapView>(null);
  const line = route?.points ?? (from && to ? [from, to] : []);

  // Everything worth keeping in view. Re-fit when the set changes or a new
  // route arrives, not on every position tick, so the map stays calm.
  const fitKey = [
    ...stops.map((s) => `${s.latitude},${s.longitude}`),
    route ? `${route.meters}` : "none",
    from ? "from" : "nofrom",
  ].join("|");
  useEffect(() => {
    const points = [...stops, ...line, ...(from ? [from] : [])];
    if (points.length === 0) return;
    const timer = setTimeout(() => {
      map.current?.fitToCoordinates(points, {
        edgePadding: { top: 50, right: 50, bottom: 50, left: 50 },
        animated: !still,
      });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitKey stands in for the points
  }, [fitKey]);

  const first = stops[0] ?? from;
  if (!first) return null;

  return (
    // The line of text under every map says the same thing in words.
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents={still ? "none" : "auto"}
      style={{
        height,
        borderRadius: 16,
        overflow: "hidden",
        borderWidth: 1,
        borderColor: colors.line,
      }}
    >
      <MapView
        ref={map}
        style={{ flex: 1 }}
        showsUserLocation={showsMe}
        showsCompass={false}
        pitchEnabled={false}
        rotateEnabled={false}
        toolbarEnabled={false}
        initialRegion={{
          latitude: first.latitude,
          longitude: first.longitude,
          latitudeDelta: 0.03,
          longitudeDelta: 0.03,
        }}
      >
        {line.length > 1 ? (
          <Polyline
            coordinates={line}
            strokeWidth={5}
            strokeColor={colors.green}
            lineDashPattern={route ? undefined : [8, 8]}
          />
        ) : null}
        {stops.map((s) => (
          <Marker
            key={s.letter}
            coordinate={s}
            title={s.label}
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <Pin letter={s.letter} solid={false} />
          </Marker>
        ))}
        {driver ? (
          <Marker
            coordinate={driver}
            title={driver.label}
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <Pin letter={driver.label.charAt(0).toUpperCase()} solid />
          </Marker>
        ) : null}
      </MapView>
    </View>
  );
}
