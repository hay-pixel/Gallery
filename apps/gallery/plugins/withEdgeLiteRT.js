/**
 * Expo Config Plugin configuring Android native library hints, WorkManager
 * dataSync foreground service, and JNI packaging for LiteRT-LM on ARM64 Android
 * (targeting Samsung Galaxy S23 Ultra / Snapdragon 8 Gen 2 SM8550).
 *
 * Preserves read-only media permissions and never enables global cleartext traffic.
 */
const { withAndroidManifest, withAppBuildGradle } = require("@expo/config-plugins");

const NATIVE_LIBS = [
  "libvndksupport.so",
  "libOpenCL.so",
  "libcdsprpc.so",
];

function withEdgeLiteRT(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    if (!manifest.$) manifest.$ = {};
    if (!manifest.$["xmlns:tools"]) {
      manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    }

    const app = manifest.application && manifest.application[0];
    if (app) {
      // Optional GPU/Qualcomm native libraries for Adreno 740 / Snapdragon 8 Gen 2
      const existingLibs = Array.isArray(app["uses-native-library"])
        ? app["uses-native-library"]
        : [];
      for (const libName of NATIVE_LIBS) {
        const already = existingLibs.some((item) => item?.$?.["android:name"] === libName);
        if (!already) {
          existingLibs.push({
            $: {
              "android:name": libName,
              "android:required": "false",
            },
          });
        }
      }
      app["uses-native-library"] = existingLibs;

      // Android 14+ WorkManager ForegroundService type for resumable model download & indexing
      const services = Array.isArray(app.service) ? app.service : [];
      const wmServiceName = "androidx.work.impl.foreground.SystemForegroundService";
      const hasWm = services.some((s) => s?.$?.["android:name"] === wmServiceName);
      if (!hasWm) {
        services.push({
          $: {
            "android:name": wmServiceName,
            "android:foregroundServiceType": "dataSync",
            "tools:node": "merge",
          },
        });
      }
      app.service = services;
    }

    return cfg;
  });

  config = withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes("liblitertlm_jni.so")) {
      contents = contents.replace(
        /packagingOptions\s*\{/,
        `packagingOptions {\n        jniLibs {\n            pickFirsts += ['**/liblitertlm_jni.so']\n        }`,
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  return config;
}

module.exports = withEdgeLiteRT;
