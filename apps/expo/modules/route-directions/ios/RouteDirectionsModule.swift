import ExpoModulesCore
import MapKit

/// Asks Apple Maps for a route between two points. The app draws the line on
/// its own map; turn-by-turn guidance is left to the Maps app.
public class RouteDirectionsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RouteDirections")

    AsyncFunction("route") {
      (fromLat: Double, fromLng: Double, toLat: Double, toLng: Double, mode: String) async throws -> [String: Any] in
      let request = MKDirections.Request()
      request.source = MKMapItem(
        placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: fromLat, longitude: fromLng)))
      request.destination = MKMapItem(
        placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: toLat, longitude: toLng)))
      request.transportType = mode == "walking" ? .walking : .automobile

      let response = try await MKDirections(request: request).calculate()
      guard let route = response.routes.first else {
        throw Exception(name: "NoRoute", description: "Apple Maps found no route.")
      }

      var coordinates = [CLLocationCoordinate2D](
        repeating: kCLLocationCoordinate2DInvalid, count: route.polyline.pointCount)
      route.polyline.getCoordinates(&coordinates, range: NSRange(location: 0, length: route.polyline.pointCount))

      return [
        "meters": route.distance,
        "seconds": route.expectedTravelTime,
        "points": coordinates.map { ["latitude": $0.latitude, "longitude": $0.longitude] },
      ]
    }
  }
}
