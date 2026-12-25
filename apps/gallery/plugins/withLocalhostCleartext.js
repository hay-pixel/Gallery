const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const production = ["production", "hosted-test"].includes(process.env.EXPO_PUBLIC_GALLERY_PROFILE);
const NETWORK_SECURITY_CONFIG = production ? `<?xml version="1.0" encoding="utf-8"?>
<network-security-config><base-config cleartextTrafficPermitted="false" /></network-security-config>
` : `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Local Docker API only (adb reverse / emulator host loopback). No global cleartext. -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="true">localhost</domain>
    <domain includeSubdomains="true">127.0.0.1</domain>
    <domain includeSubdomains="true">10.0.2.2</domain>
  </domain-config>
</network-security-config>
`;

/**
 * Allow HTTP only to local Docker endpoints. APK talks to 127.0.0.1 (via adb reverse)
 * or 10.0.2.2 (Android emulator → host). Never exposes raw Ollama.
 */
function withLocalhostCleartext(config) {
  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const xmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG);
      return cfg;
    },
  ]);

  return withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    if (production) app.$["android:usesCleartextTraffic"] = "false";
    else delete app.$["android:usesCleartextTraffic"];
    return cfg;
  });
}

module.exports = withLocalhostCleartext;
