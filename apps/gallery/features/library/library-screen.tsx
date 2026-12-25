import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { AssetCard } from "../../components/catalogue/asset-card";
import { browseCatalogue } from "../../lib/catalogue/browse";
import type { CatalogueAssetView } from "../../lib/catalogue/types";
import { buildSmartAlbums } from "../../lib/edge/smart-albums";

export type LibraryScreenProps = {
  views: CatalogueAssetView[];
  onSelectAsset?: (view: CatalogueAssetView) => void;
  onNavigateReviews?: () => void;
  onNavigateDuplicates?: () => void;
};

export function LibraryScreen({
  views,
  onSelectAsset,
  onNavigateReviews,
  onNavigateDuplicates,
}: LibraryScreenProps) {
  const [filter, setFilter] = useState("All");
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);

  const categories = [
    "All",
    "Photos",
    "Videos",
    "Audio",
    "Documents",
    "Writing",
    "Life Admin",
    "Needs Review",
    "Duplicates",
  ];

  const smartAlbums = useMemo(() => buildSmartAlbums(views), [views]);
  const activeAlbum = useMemo(
    () => smartAlbums.find((a) => a.id === selectedAlbumId) ?? null,
    [smartAlbums, selectedAlbumId],
  );

  const pendingCount = views.filter((v) => v.annotations.reviewState === "NEEDS_REVIEW").length;
  const duplicateCount = views.filter((v) => v.occurrences.length > 1).length;

  const filteredViews = useMemo(() => {
    if (activeAlbum) {
      return activeAlbum.assets;
    }
    if (filter === "Needs Review") {
      return views.filter((v) => v.annotations.reviewState === "NEEDS_REVIEW");
    }
    if (filter === "Duplicates") {
      return views.filter((v) => v.occurrences.length > 1);
    }
    if (filter === "Audio") {
      return views.filter((v) => v.asset.mime_type.startsWith("audio/"));
    }
    return browseCatalogue(views, "", {
      category: filter === "All" ? undefined : filter,
    });
  }, [views, filter, activeAlbum]);

  const handleReviewsClick = () => {
    setSelectedAlbumId(null);
    if (onNavigateReviews) {
      onNavigateReviews();
    } else {
      setFilter("Needs Review");
    }
  };

  const handleDuplicatesClick = () => {
    setSelectedAlbumId(null);
    if (onNavigateDuplicates) {
      onNavigateDuplicates();
    } else {
      setFilter("Duplicates");
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Library</Text>
          <Text style={styles.subtitle}>Intelligent albums & canonical catalogue</Text>
        </View>
        <View style={styles.iconCircle}>
          <MaterialIcons name="folder" size={20} color="#50D4FF" />
        </View>
      </View>

      <View style={styles.subLinks}>
        <Pressable onPress={handleReviewsClick} style={styles.subLinkCard}>
          <MaterialIcons name="pending-actions" size={16} color="#F6C75B" />
          <Text style={styles.subLinkText}>
            Reviews {pendingCount > 0 ? `(${pendingCount})` : ""}
          </Text>
          <MaterialIcons name="chevron-right" size={16} color="#A8B4C8" />
        </Pressable>
        <Pressable onPress={handleDuplicatesClick} style={styles.subLinkCard}>
          <MaterialIcons name="content-copy" size={16} color="#9A7DFF" />
          <Text style={styles.subLinkText}>
            Duplicates {duplicateCount > 0 ? `(${duplicateCount})` : ""}
          </Text>
          <MaterialIcons name="chevron-right" size={16} color="#A8B4C8" />
        </Pressable>
      </View>

      {smartAlbums.length > 0 ? (
        <View style={styles.albumSection}>
          <View style={styles.albumHeaderRow}>
            <Text style={styles.albumSectionTitle}>Intelligent Albums</Text>
            {activeAlbum ? (
              <Pressable onPress={() => setSelectedAlbumId(null)}>
                <Text style={styles.clearAlbumText}>Show All</Text>
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.albumRow}
          >
            {smartAlbums.map((album) => {
              const selected = album.id === selectedAlbumId;
              return (
                <Pressable
                  key={album.id}
                  onPress={() => setSelectedAlbumId(selected ? null : album.id)}
                  style={[styles.albumPill, selected && styles.albumPillActive]}
                >
                  <MaterialIcons
                    name={album.icon as any}
                    size={15}
                    color={selected ? "#080D18" : album.accentColor}
                  />
                  <Text
                    style={[styles.albumPillText, selected && styles.albumPillTextActive]}
                    numberOfLines={1}
                  >
                    {album.title} ({album.assets.length})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {categories.map((cat) => (
          <Pressable
            key={cat}
            onPress={() => {
              setSelectedAlbumId(null);
              setFilter(cat);
            }}
            style={[
              styles.filterChip,
              !activeAlbum && filter === cat && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterText,
                !activeAlbum && filter === cat && styles.filterTextActive,
              ]}
            >
              {cat}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {activeAlbum ? (
        <View style={styles.activeAlbumBanner}>
          <Text style={styles.activeAlbumTitle}>{activeAlbum.title}</Text>
          <Text style={styles.activeAlbumSub}>{activeAlbum.subtitle}</Text>
        </View>
      ) : null}

      <FlatList
        data={filteredViews}
        keyExtractor={(item) => item.asset.asset_id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <AssetCard view={item} onPress={() => onSelectAsset?.(item)} />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <MaterialIcons name="folder-open" size={32} color="#A8B4C8" />
            <Text style={styles.emptyTitle}>No files in this collection</Text>
            <Text style={styles.emptySub}>Select &apos;All&apos; to view your full library.</Text>
          </View>
        }
      />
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
  subLinks: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  subLinkCard: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  subLinkText: {
    color: "#F4F7FB",
    fontSize: 11,
    fontWeight: "700",
    flex: 1,
  },
  albumSection: {
    marginTop: 12,
    gap: 6,
  },
  albumHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  albumSectionTitle: {
    color: "#A8B4C8",
    fontSize: 10,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  clearAlbumText: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "700",
  },
  albumRow: {
    gap: 8,
    paddingVertical: 2,
  },
  albumPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  albumPillActive: {
    backgroundColor: "#50D4FF",
    borderColor: "#50D4FF",
  },
  albumPillText: {
    color: "#F4F7FB",
    fontSize: 11,
    fontWeight: "700",
  },
  albumPillTextActive: {
    color: "#080D18",
  },
  activeAlbumBanner: {
    backgroundColor: "#17233B",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  activeAlbumTitle: {
    color: "#50D4FF",
    fontSize: 12,
    fontWeight: "800",
  },
  activeAlbumSub: {
    color: "#A8B4C8",
    fontSize: 11,
    marginTop: 2,
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 10,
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
  list: {
    paddingBottom: 24,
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
