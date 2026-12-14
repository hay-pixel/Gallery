import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { CatalogueAssetView } from "../../lib/catalogue/types";
import { edgeRuntime, type VisualSimilarResponse } from "../../lib/edge/edge-runtime";
import { formatBytes } from "../../lib/pixeldrive";

export type AssetDetailSheetProps = {
  view: CatalogueAssetView | null;
  onClose: () => void;
  onApproveReview?: (assetId: string) => void;
};

export function AssetDetailSheet({ view, onClose, onApproveReview }: AssetDetailSheetProps) {
  const insets = useSafeAreaInsets();
  const [similarResp, setSimilarResp] = useState<VisualSimilarResponse | null>(null);
  const [loadingSimilar, setLoadingSimilar] = useState(false);

  if (!view) return null;

  const isVideo = view.asset.mime_type.startsWith("video/");
  const isAudio = view.asset.mime_type.startsWith("audio/");
  const modality: "image" | "audio" | "video" = isVideo ? "video" : isAudio ? "audio" : "image";
  const previewUri =
    view.annotations.previewDataUri ??
    (view.asset.mime_type.startsWith("image/") &&
    (view.asset.storage_locator.startsWith("file://") ||
      view.asset.storage_locator.startsWith("content://") ||
      view.asset.storage_locator.startsWith("data:image/"))
      ? view.asset.storage_locator
      : null);

  const handleFindSimilar = async () => {
    setLoadingSimilar(true);
    try {
      const resp = await edgeRuntime.findVisuallySimilar(view.asset.asset_id, modality, 8);
      setSimilarResp(resp);
    } catch (err) {
      setSimilarResp({
        available: false,
        source: "unavailable",
        reason: err instanceof Error ? err.message : String(err),
        hits: [],
      });
    } finally {
      setLoadingSimilar(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom + 12, 28) }]}>
          <View style={styles.handle} />
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
            <View style={styles.header}>
              <View
                style={[
                  styles.visual,
                  { backgroundColor: view.annotations.previewColor ?? "#2F80ED" },
                ]}
              >
                {previewUri ? (
                  <Image
                    source={{ uri: previewUri }}
                    style={styles.previewImg}
                    resizeMode="cover"
                  />
                ) : (
                  <MaterialIcons
                    name={isVideo ? "videocam" : isAudio ? "audiotrack" : "image"}
                    size={36}
                    color="#FFFFFF"
                  />
                )}
              </View>
              <Text style={styles.title}>{view.displayName}</Text>
              <Text style={styles.subtitle}>
                {view.asset.mime_type} · {formatBytes(view.asset.size_bytes)}
              </Text>
              <Text style={styles.assetId} numberOfLines={1}>
                {view.asset.asset_id}
              </Text>
            </View>

            {view.annotations.reviewState === "NEEDS_REVIEW" && onApproveReview ? (
              <View style={styles.reviewPrompt}>
                <Text style={styles.reviewLabel}>Suggested category: {view.annotations.category}</Text>
                <Pressable
                  onPress={() => onApproveReview(view.asset.asset_id)}
                  style={styles.approveBtn}
                >
                  <MaterialIcons name="check" size={16} color="#080D18" />
                  <Text style={styles.approveText}>Approve Category</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Observation & Description</Text>
              <Text style={styles.sectionText}>
                {view.analysis?.visual_description ||
                  view.analysis?.ocr_text ||
                  view.annotations.userNotes ||
                  "No stored description available for this record."}
              </Text>
            </View>

            <View style={styles.section}>
              <View style={styles.simHeader}>
                <Text style={styles.sectionTitle}>Visual / Acoustic Similarity</Text>
                <Pressable onPress={() => void handleFindSimilar()} style={styles.simBtn}>
                  <MaterialIcons name="compare" size={14} color="#080D18" />
                  <Text style={styles.simBtnText}>Find Similar</Text>
                </Pressable>
              </View>
              {loadingSimilar ? <ActivityIndicator color="#50D4FF" /> : null}
              {similarResp && !similarResp.available ? (
                <Text style={styles.occLoc}>{similarResp.reason}</Text>
              ) : null}
              {similarResp?.available && similarResp.hits.length === 0 ? (
                <Text style={styles.occLoc}>
                  No indexed neighbors yet for this asset in the on-device SQLite vector index.
                </Text>
              ) : null}
              {similarResp?.available && similarResp.hits.length > 0 ? (
                <View style={styles.simList}>
                  {similarResp.hits.map((hit) => (
                    <View key={hit.assetId} style={styles.simRow}>
                      <Text style={styles.simAssetId} numberOfLines={1}>
                        {hit.assetId}
                      </Text>
                      <Text style={styles.simScore}>
                        {(hit.score * 100).toFixed(1)}% ·{" "}
                        {hit.relationshipType === "near_duplicate_candidate"
                          ? "Near-duplicate candidate"
                          : "Visually similar"}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {view.analysis?.tags && view.analysis.tags.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Tags (Classifier)</Text>
                <View style={styles.tagWrap}>
                  {view.analysis.tags.map((t, idx) => (
                    <View key={`${t.tag}-${idx}`} style={styles.tagChip}>
                      <Text style={styles.tagText}>{t.tag}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>
                Source Occurrences ({view.occurrences.length})
              </Text>
              {view.occurrences.map((occ) => (
                <View key={occ.source_occurrence_id} style={styles.occRow}>
                  <MaterialIcons name="folder-open" size={16} color="#50D4FF" />
                  <View style={styles.occInfo}>
                    <Text style={styles.occPath}>{occ.original_path}</Text>
                    <Text style={styles.occLoc}>
                      {occ.source_kind} · {occ.source_location}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: "#11192C",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: "#263554",
    maxHeight: "85%",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: "#263554",
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 16,
  },
  content: {
    gap: 16,
  },
  header: {
    alignItems: "center",
    gap: 6,
  },
  visual: {
    width: 88,
    height: 88,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  previewImg: {
    width: "100%",
    height: "100%",
  },
  title: {
    color: "#F4F7FB",
    fontSize: 16,
    fontWeight: "800",
    textAlign: "center",
  },
  subtitle: {
    color: "#A8B4C8",
    fontSize: 12,
  },
  assetId: {
    color: "#50D4FF",
    fontSize: 10,
    fontFamily: "monospace",
    maxWidth: "90%",
  },
  reviewPrompt: {
    backgroundColor: "#F6C75B1F",
    borderWidth: 1,
    borderColor: "#F6C75B50",
    borderRadius: 12,
    padding: 12,
    alignItems: "center",
    gap: 8,
  },
  reviewLabel: {
    color: "#F6C75B",
    fontSize: 12,
    fontWeight: "700",
  },
  approveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#56D49A",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  approveText: {
    color: "#080D18",
    fontSize: 12,
    fontWeight: "800",
  },
  section: {
    backgroundColor: "#17233B",
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  sectionTitle: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  sectionText: {
    color: "#F4F7FB",
    fontSize: 12,
    lineHeight: 18,
  },
  simHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  simBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#50D4FF",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  simBtnText: {
    color: "#080D18",
    fontSize: 11,
    fontWeight: "800",
  },
  simList: {
    gap: 6,
    marginTop: 4,
  },
  simRow: {
    backgroundColor: "#11192C",
    borderRadius: 8,
    padding: 8,
    gap: 2,
  },
  simAssetId: {
    color: "#F4F7FB",
    fontSize: 11,
    fontFamily: "monospace",
  },
  simScore: {
    color: "#56D49A",
    fontSize: 10,
    fontWeight: "700",
  },
  tagWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  tagChip: {
    backgroundColor: "#263554",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tagText: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "600",
  },
  occRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 4,
  },
  occInfo: {
    flex: 1,
    gap: 2,
  },
  occPath: {
    color: "#F4F7FB",
    fontSize: 12,
    fontWeight: "600",
  },
  occLoc: {
    color: "#A8B4C8",
    fontSize: 10,
  },
  closeBtn: {
    backgroundColor: "#263554",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 8,
  },
  closeText: {
    color: "#F4F7FB",
    fontSize: 13,
    fontWeight: "700",
  },
});
