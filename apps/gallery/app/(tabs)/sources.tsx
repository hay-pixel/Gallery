import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { getApiBaseUrl } from "../../constants/oauth";
import { useCatalogue } from "../../features/catalogue/catalogue-provider";
import { SourcesScreen } from "../../features/sources/sources-screen";
import { pickCanonicalImport } from "../../lib/catalogue/pick-import";
import type { DiscoveredSourceItem, SourceAccessState } from "../../lib/catalogue/types";
import { edgeRuntime } from "../../lib/edge/edge-runtime";
import {
  canonicalizeDiscoveredLocalMedia,
  createExpoLocalFileByteReader,
} from "../../lib/edge/media-discovery";
import { getGallerySessionToken } from "../../lib/gallery-session";
import {
  createExpoCanonicalImportPicker,
  createExpoMediaLibraryAdapter,
} from "../../lib/sources/expo-adapters";
import { discoverLocalMediaSources } from "../../lib/sources/native";
import { trpc } from "../../lib/trpc";

WebBrowser.maybeCompleteAuthSession();

export default function SourcesRoute() {
  const { snapshot, reloadFromCache, importCanonicalBatch } = useCatalogue();
  const beginConnect = trpc.googleDrive.beginConnect.useMutation();
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [discoveredItems, setDiscoveredItems] = useState<DiscoveredSourceItem[]>([]);
  const [discoveryAccess, setDiscoveryAccess] = useState<SourceAccessState>("granted");

  const ensureApiSession = useCallback(async () => {
    const token = await getGallerySessionToken();
    if (token) return true;
    Alert.alert(
      "Gallery API unreachable",
      `This phone cannot reach ${getApiBaseUrl()}.\n\n` +
        "1. Start Docker Compose on your computer\n" +
        "2. Run: adb reverse tcp:3001 tcp:3001\n" +
        "   or set your computer's Tailscale/LAN URL in Settings → API server",
    );
    return false;
  }, []);

  const handleConnectDrive = useCallback(async () => {
    try {
      setBusyMessage("Opening Google Drive consent…");
      setStatusMessage(null);
      if (!(await ensureApiSession())) return;

      const returnUri = Linking.createURL("/oauth/drive");
      const { authorizationUrl } = await beginConnect.mutateAsync({ returnUri });
      const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, returnUri);
      if (result.type === "success") {
        setStatusMessage("Google Drive connected. Pull to refresh Sources after indexing.");
      } else if (result.type === "cancel" || result.type === "dismiss") {
        setStatusMessage("Google Drive connection cancelled.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Alert.alert(
        "Drive connection failed",
        `${message}\n\nServer needs GOOGLE_DRIVE_OAUTH_CLIENT_ID/SECRET and a reachable API.`,
      );
    } finally {
      setBusyMessage(null);
    }
  }, [beginConnect, ensureApiSession]);

  const handleBrowseLocal = useCallback(async () => {
    try {
      setBusyMessage("Scanning device media…");
      setStatusMessage(null);
      const adapter = await createExpoMediaLibraryAdapter();
      const page = await discoverLocalMediaSources(adapter);
      setDiscoveryAccess(page.accessState);
      setDiscoveredItems(page.items);
      if (page.accessState === "denied") {
        setStatusMessage("Media permission denied. Enable Photos access to browse local files.");
      } else if (page.items.length === 0) {
        setStatusMessage("No local media found yet. Try Import canonical JSON for Extract exports.");
      } else {
        setStatusMessage(`Found ${page.items.length} local item(s) on this device.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Alert.alert("Local browse failed", message);
    } finally {
      setBusyMessage(null);
    }
  }, []);

  const handleAutoIndexLocal = useCallback(async () => {
    try {
      setBusyMessage("Discovering local media for canonical ingest…");
      setStatusMessage(null);
      const adapter = await createExpoMediaLibraryAdapter();
      const page = await discoverLocalMediaSources(adapter, undefined, 60);
      setDiscoveryAccess(page.accessState);
      setDiscoveredItems(page.items);

      if (page.accessState === "denied") {
        setStatusMessage("Media permission denied. Enable Photos/Media access in Android Settings.");
        return;
      }
      if (page.items.length === 0) {
        setStatusMessage("No local media files discovered on this device.");
        return;
      }

      setBusyMessage(`Hashing ${page.items.length} file(s) with SHA-256…`);
      const reader = createExpoLocalFileByteReader();
      const { batch, failed } = await canonicalizeDiscoveredLocalMedia(page.items, reader, {
        onProgress: (p) => {
          setBusyMessage(`Canonicalizing ${p.processed}/${p.total} media files…`);
        },
      });
      if (batch.assets.length > 0) {
        await importCanonicalBatch(batch);
        await reloadFromCache();
      }

      const bgStarted = await edgeRuntime.startBackgroundIndexing("gpu", 250);
      setStatusMessage(
        `Catalogued ${batch.assets.length} canonical asset(s)` +
          (failed > 0 ? ` (${failed} unreadable)` : "") +
          (bgStarted
            ? ". Background EmbeddingGemma 2 indexing queued."
            : ". Native Android build enables background EmbeddingGemma 2 indexing."),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Alert.alert("Local discovery failed", message);
    } finally {
      setBusyMessage(null);
    }
  }, [importCanonicalBatch, reloadFromCache]);

  const handleImportCanonical = useCallback(async () => {
    try {
      setBusyMessage("Opening file picker…");
      setStatusMessage(null);
      const picker = await createExpoCanonicalImportPicker();
      const batch = await pickCanonicalImport(picker);
      if (!batch) {
        setStatusMessage("Import cancelled.");
        return;
      }
      setBusyMessage("Merging canonical import…");
      await importCanonicalBatch(batch);
      await reloadFromCache();
      setStatusMessage(
        `Imported ${batch.assets.length} asset(s) into the on-device catalogue cache.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      Alert.alert("Canonical import failed", message);
    } finally {
      setBusyMessage(null);
    }
  }, [importCanonicalBatch, reloadFromCache]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={styles.root}>
        <SourcesScreen
          snapshot={snapshot}
          onImportSuccess={() => {
            void reloadFromCache();
          }}
          onTriggerPicker={handleImportCanonical}
          onConnectDrive={handleConnectDrive}
          onBrowseLocal={handleBrowseLocal}
          onAutoIndexLocal={handleAutoIndexLocal}
          discoveredItems={discoveredItems}
          discoveryAccess={discoveryAccess}
          busyMessage={busyMessage}
          statusMessage={statusMessage}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#080D18" },
  root: { flex: 1, backgroundColor: "#080D18" },
});
