import type {
  CanonicalImportPicker,
  PickedImportDocument,
} from "../catalogue/pick-import";
import type {
  DocumentPickerAdapter,
  MediaLibraryAdapter,
} from "./types";

/**
 * Lazy Expo adapters so unit tests can run without native modules installed.
 */
export async function createExpoDocumentPickerAdapter(): Promise<DocumentPickerAdapter> {
  const DocumentPicker = await import("expo-document-picker");
  return {
    async getDocumentAsync(options) {
      const result = await DocumentPicker.getDocumentAsync({
        type: options?.type,
        copyToCacheDirectory: options?.copyToCacheDirectory ?? true,
        multiple: options?.multiple ?? false,
      });
      if (result.canceled) {
        return { canceled: true, assets: null };
      }
      return {
        canceled: false,
        assets: (result.assets ?? []).map((asset) => ({
          name: asset.name,
          uri: asset.uri,
          mimeType: asset.mimeType ?? null,
          size: asset.size ?? null,
        })),
      };
    },
  };
}

export async function createExpoCanonicalImportPicker(): Promise<CanonicalImportPicker> {
  const DocumentPicker = await import("expo-document-picker");
  // Expo SDK 54 keeps string helpers on the legacy entry while the new API migrates.
  const FileSystem = await import("expo-file-system/legacy");
  return {
    async pickDocument(): Promise<PickedImportDocument> {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "public.json", "text/json"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) {
        return { canceled: true };
      }
      const asset = result.assets[0];
      return {
        canceled: false,
        name: asset.name,
        mimeType: asset.mimeType ?? null,
        sizeBytes: asset.size ?? null,
        uri: asset.uri,
      };
    },
    async readText(uri: string) {
      return FileSystem.readAsStringAsync(uri);
    },
  };
}

export async function createExpoMediaLibraryAdapter(): Promise<MediaLibraryAdapter> {
  const MediaLibrary = await import("expo-media-library");
  return {
    async getPermissionsAsync() {
      const perm = await MediaLibrary.getPermissionsAsync();
      return {
        status: perm.status,
        accessPrivileges: perm.accessPrivileges,
        canAskAgain: perm.canAskAgain,
      };
    },
    async requestPermissionsAsync() {
      const perm = await MediaLibrary.requestPermissionsAsync();
      return {
        status: perm.status,
        accessPrivileges: perm.accessPrivileges,
        canAskAgain: perm.canAskAgain,
      };
    },
    async getAssetsAsync({ first, after }) {
      const page = await MediaLibrary.getAssetsAsync({
        first,
        after,
        mediaType: [
          MediaLibrary.MediaType.photo,
          MediaLibrary.MediaType.video,
          MediaLibrary.MediaType.audio,
        ],
        sortBy: [[MediaLibrary.SortBy.modificationTime, false]],
      });
      return {
        assets: page.assets.map((asset) => ({
          id: asset.id,
          filename: asset.filename,
          uri: asset.uri,
          mediaType: asset.mediaType,
          modificationTime: asset.modificationTime,
        })),
        hasNextPage: page.hasNextPage,
        endCursor: page.endCursor,
      };
    },
  };
}
