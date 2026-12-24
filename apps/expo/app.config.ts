import type { ConfigContext, ExpoConfig } from "expo/config";
import { withPodfile } from "expo/config-plugins";

// Some pods (react-native-maps' privacy bundle, for one) still declare an iOS
// deployment target older than current Xcode accepts. This raises any such
// target to the app's own minimum when pods are installed.
const POD_TARGET_MARKER = "# opendash: raise old pod deployment targets";
const POD_TARGET_HOOK = `
    ${POD_TARGET_MARKER}
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build|
        if build.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < 15.1
          build.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1'
        end
      end
    end
`;

function withPodDeploymentTarget(config: ExpoConfig): ExpoConfig {
  return withPodfile(config, (mod) => {
    if (!mod.modResults.contents.includes(POD_TARGET_MARKER)) {
      mod.modResults.contents = mod.modResults.contents.replace(
        /post_install do \|installer\|\n/,
        (match) => match + POD_TARGET_HOOK,
      );
    }
    return mod;
  });
}

export default ({ config }: ConfigContext): ExpoConfig =>
  withPodDeploymentTarget({
    ...config,
    name: "OpenDash",
    slug: "opendash",
    scheme: "opendash",
    version: "0.1.0",
    orientation: "portrait",
    icon: "./assets/icon-light.png",
    userInterfaceStyle: "light",
    updates: {
      fallbackToCacheTimeout: 0,
    },
    newArchEnabled: true,
    assetBundlePatterns: ["**/*"],
    ios: {
      bundleIdentifier: "com.opendash.app",
      supportsTablet: true,
      icon: {
        light: "./assets/icon-light.png",
        dark: "./assets/icon-dark.png",
      },
    },
    android: {
      package: "com.opendash.app",
      adaptiveIcon: {
        foregroundImage: "./assets/icon-light.png",
        backgroundColor: "#1F104A",
      },
      edgeToEdgeEnabled: true,
    },
    // extra: {
    //   eas: {
    //     projectId: "your-eas-project-id",
    //   },
    // },
    experiments: {
      tsconfigPaths: true,
      typedRoutes: true,
      reactCanary: true,
      reactCompiler: true,
    },
    plugins: [
      "expo-router",
      "expo-secure-store",
      "expo-web-browser",
      // Only plays the alert sounds, so it never asks for the microphone.
      [
        "expo-audio",
        { microphonePermission: false, recordAudioAndroid: false },
      ],
      [
        "expo-location",
        {
          locationWhenInUsePermission:
            "When you drive for OpenDash, your location is used to offer you nearby deliveries and to show your route.",
          locationAlwaysAndWhenInUsePermission:
            "While you are on a delivery, OpenDash shares your location with the customer so they can see their order arriving, even when another app such as Maps is open. It stops when the delivery ends.",
          locationAlwaysPermission:
            "While you are on a delivery, OpenDash shares your location with the customer so they can see their order arriving. It stops when the delivery ends.",
          isIosBackgroundLocationEnabled: true,
          isAndroidBackgroundLocationEnabled: true,
          isAndroidForegroundServiceEnabled: true,
        },
      ],
      [
        "expo-splash-screen",
        {
          backgroundColor: "#E4E4E7",
          image: "./assets/icon-light.png",
          dark: {
            backgroundColor: "#18181B",
            image: "./assets/icon-dark.png",
          },
        },
      ],
    ],
  });
