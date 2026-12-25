import path from "path";
import { defineConfig } from "vitest/config";

const mock = (name: string) => path.resolve(__dirname, "tests/mocks", name);

export default defineConfig({
  define: {
    __DEV__: true,
    "process.env.EXPO_OS": JSON.stringify("web"),
  },
  esbuild: {
    jsx: "automatic",
  },
  test: {
    environment: "node",
    setupFiles: [path.resolve(__dirname, "tests/setup.ts")],
  },
  resolve: {
    alias: {
      "@expo/vector-icons/MaterialIcons": mock("expo-vector-icons.tsx"),
      "@expo/vector-icons": mock("expo-vector-icons.tsx"),
      "react-native": mock("react-native.ts"),
      "react-native-safe-area-context": mock("safe-area-context.tsx"),
      "@react-native-async-storage/async-storage": mock("async-storage.ts"),
      "expo-linking": mock("expo-linking.ts"),
      "expo-secure-store": mock("expo-secure-store.ts"),
      "expo-modules-core": mock("expo-modules-core.ts"),
      "expo-document-picker": mock("expo-document-picker.ts"),
      "expo-file-system/legacy": mock("expo-file-system.ts"),
      "expo-file-system": mock("expo-file-system.ts"),
      "expo-media-library": mock("expo-media-library.ts"),
      "@": path.resolve(__dirname, "."),
    },
  },
});
