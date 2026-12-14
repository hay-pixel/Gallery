import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useMemo, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { CatalogueAssetView } from "../../lib/catalogue/types";

export type ImagesScreenProps = {
  views: CatalogueAssetView[];
  onSelectAsset?: (view: CatalogueAssetView) => void;
};

function resolvePreviewUri(view: CatalogueAssetView): string | null {
  if (view.annotations.previewDataUri) return view.annotations.previewDataUri;
  const loc = view.asset.storage_locator;
  if (
    view.asset.mime_type.startsWith("image/") &&
    (loc.startsWith("file://") || loc.startsWith("content://") || loc.startsWith("data:image/"))
  ) {
    return loc;
  }
  return null;
}

export function ImagesScreen({ views, onSelectAsset }: ImagesScreenProps) {
  const [filter, setFilter] = useState<string>("All");

  const mediaItems = useMemo(() => {
    return views.filter((view) => {
      const mime = view.asset.mime_type;
      const isImg = mime.startsWith("image/");
      const isVid = mime.startsWith("video/");
      const isAud = mime.startsWith("audio/");
      if (!isImg && !isVid && !isAud) return false;

      if (filter === "All") return true;
      if (filter === "Photos") return isImg && view.annotations.kind !== "Meme";
      if (filter === "Videos") return isVid;
      if (filter === "Audio") return isAud;
      if (filter === "Memes") return view.annotations.kind === "Meme";
      if (filter === "Screenshots") {
        return (
          isImg &&
          (view.occurrences.some((occ) => occ.original_path.toLowerCase().includes("screenshot")) ||
            view.displayName.toLowerCase().includes("screenshot"))
        );
      }
      return true;
    });
  }, [views, filter]);

  const categories = ["All", "Photos", "Videos", "Audio", "Screenshots", "Memes"];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Images & Media</Text>
          <Text style={styles.subtitle}>Canonical photos, videos, and audio without altering originals</Text>
        </View>
        <View style={styles.iconCircle}>
          <MaterialIcons name="perm-media" size={20} color="#50D4FF" />
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        {categories.map((cat) => (
          <Pressable
            key={cat}
            onPress={() => setFilter(cat)}
            style={[styles.filterChip, filter === cat && styles.filterChipActive]}
          >
            <Text style={[styles.filterText, filter === cat && styles.filterTextActive]}>
              {cat}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.grid}>
        {mediaItems.length > 0 ? (
          <View style={styles.tileWrap}>
            {mediaItems.map((item) => {
              const previewUri = resolvePreviewUri(item);
              const isVideo = item.asset.mime_type.startsWith("video/");
              const isAudio = item.asset.mime_type.startsWith("audio/");
              const fallbackIcon = isVideo ? "videocam" : isAudio ? "audiotrack" : "image";
              return (
                <Pressable
                  key={item.asset.asset_id}
                  onPress={() => onSelectAsset?.(item)}
                  style={styles.imageTile}
                >
                  <View
                    style={[
                      styles.visual,
                      {
                        backgroundColor:
                          item.annotations.previewColor ??
                          (isVideo ? "#4C1D95" : isAudio ? "#065F46" : "#2F80ED"),
                      },
                    ]}
                  >
                    {previewUri ? (
                      <Image
                        source={{ uri: previewUri }}
                        style={styles.thumbnail}
                        resizeMode="cover"
                      />
                    ) : (
                      <MaterialIcons name={fallbackIcon} size={32} color="#FFFFFF" />
                    )}
                    {isVideo || isAudio ? (
                      <View style={styles.mediaBadge}>
                        <Text style={styles.mediaBadgeText}>{isVideo ? "VIDEO" : "AUDIO"}</Text>
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.tileInfo}>
                    <Text style={styles.tileName} numberOfLines={1}>
                      {item.displayName}
                    </Text>
                    <Text style={styles.tileMeta}>
                      {item.annotations.category ?? (isVideo ? "Videos" : isAudio ? "Audio" : "Photos")}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={styles.empty}>
            <MaterialIcons name="image-not-supported" size={32} color="#A8B4C8" />
            <Text style={styles.emptyTitle}>No media matches this filter</Text>
            <Text style={styles.emptySub}>Discover local device media or connect a source.</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    backgroundColor: "#080D18",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: {
    color: "#F4F7FB",
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  subtitle: {
    color: "#A8B4C8",
    fontSize: 12,
    marginTop: 2,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#50D4FF17",
    alignItems: "center",
    justifyContent: "center",
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 14,
  },
  filterChip: {
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterChipActive: {
    backgroundColor: "#2F80ED",
    borderColor: "#2F80ED",
  },
  filterText: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "700",
  },
  filterTextActive: {
    color: "#FFFFFF",
  },
  grid: {
    paddingBottom: 24,
  },
  tileWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  imageTile: {
    width: "48%",
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
    padding: 8,
  },
  visual: {
    width: "100%",
    height: 120,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  thumbnail: {
    width: "100%",
    height: "100%",
  },
  mediaBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    backgroundColor: "rgba(8, 13, 24, 0.8)",
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  mediaBadgeText: {
    color: "#50D4FF",
    fontSize: 9,
    fontWeight: "800",
  },
  tileInfo: {
    marginTop: 6,
    gap: 2,
  },
  tileName: {
    color: "#F4F7FB",
    fontSize: 11,
    fontWeight: "700",
  },
  tileMeta: {
    color: "#A8B4C8",
    fontSize: 10,
  },
  empty: {
    paddingTop: 64,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: {
    color: "#F4F7FB",
    fontSize: 14,
    fontWeight: "700",
  },
  emptySub: {
    color: "#A8B4C8",
    fontSize: 12,
  },
});
