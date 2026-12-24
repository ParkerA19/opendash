Pod::Spec.new do |s|
  s.name           = 'RouteDirections'
  s.version        = '1.0.0'
  s.summary        = 'Asks Apple Maps for a route between two points.'
  s.description    = 'Returns the route line, distance and travel time from MapKit.'
  s.author         = 'OpenDash'
  s.homepage       = 'https://github.com/ParkerA19/opendash'
  s.license        = 'AGPL-3.0-only'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
