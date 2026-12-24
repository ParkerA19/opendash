import { requireOptionalNativeModule } from "expo";

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface Route {
  meters: number;
  seconds: number;
  points: LatLng[];
}

interface Native {
  route(
    fromLat: number,
    fromLng: number,
    toLat: number,
    toLng: number,
    mode: "driving" | "walking",
  ): Promise<Route>;
}

const native = requireOptionalNativeModule<Native>("RouteDirections");

/**
 * The route Apple Maps suggests between two points, or null when the phone
 * cannot give one (no network, no route, or a platform without the module).
 * Callers fall back to a straight line.
 */
export async function getRoute(
  from: LatLng,
  to: LatLng,
  mode: "driving" | "walking" = "driving",
): Promise<Route | null> {
  if (!native) return null;
  try {
    return await native.route(
      from.latitude,
      from.longitude,
      to.latitude,
      to.longitude,
      mode,
    );
  } catch {
    return null;
  }
}
