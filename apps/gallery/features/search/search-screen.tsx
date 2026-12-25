import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { AssetCard } from "../../components/catalogue/asset-card";
import { browseCatalogue } from "../../lib/catalogue/browse";
import type { CatalogueAssetView } from "../../lib/catalogue/types";
import { edgeRuntime, type NaturalSearchResponse } from "../../lib/edge/edge-runtime";
import { FIXTURE_FILES, askArchive as localAskArchive } from "../../lib/pixeldrive";
import { trpc } from "../../lib/trpc";
import { isRemoteInferenceGallery } from "../../lib/deployment-profile";

export type SearchScreenProps = {
  views: CatalogueAssetView[];
  onSelectAsset?: (view: CatalogueAssetView) => void;
};

type AIResult = {
  answer: string;
  supporting_assets?: { asset_id: string }[];
  limitations?: string[];
};

const SUGGESTED_PROMPTS = [
  "Where are my speaker wires?",
  "Find duplicate files in the archive",
  "Show project brief and documents",
  "Find weekend memes",
];

function formatMomentMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function SearchScreen({ views, onSelectAsset }: SearchScreenProps) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"Smart" | "Browse" | "Ask">("Browse");
  const [filter, setFilter] = useState("All");
  const [aiResult, setAiResult] = useState<AIResult | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [semanticResponse, setSemanticResponse] = useState<NaturalSearchResponse | null>(null);
  const [isSearchingSemantic, setIsSearchingSemantic] = useState(false);

  let askMutation: any = null;
  try {
    askMutation = trpc.ai.askArchive.useMutation();
  } catch {
    askMutation = null;
  }

  const categories = ["All", "Photos", "Videos", "Audio", "Documents", "Writing", "Memes"];
  const viewsById = useMemo(() => new Map(views.map((v) => [v.asset.asset_id, v])), [views]);

  const results = useMemo(() => {
    if (filter === "Audio") {
      return browseCatalogue(
        views.filter((v) => v.asset.mime_type.startsWith("audio/")),
        query,
      );
    }
    return browseCatalogue(views, query, {
      category: filter === "All" ? undefined : filter,
    });
  }, [views, query, filter]);

  const supportingViews = useMemo(() => {
    if (!aiResult?.supporting_assets?.length) return [];
    const idSet = new Set(aiResult.supporting_assets.map((a) => a.asset_id));
    return views.filter((v) => idSet.has(v.asset.asset_id));
  }, [views, aiResult]);

  const handleSmartSearch = async (textOverride?: string) => {
    const q = (textOverride ?? query).trim();
    if (!q) return;
    if (textOverride) setQuery(textOverride);
    setIsSearchingSemantic(true);
    try {
      const resp = await edgeRuntime.searchNaturalLanguage(q, ["image", "audio", "video"], 20);
      setSemanticResponse(resp);
    } catch (err) {
      setSemanticResponse({
        available: false,
        source: "unavailable",
        reason: err instanceof Error ? err.message : String(err),
        hits: [],
      });
    } finally {
      setIsSearchingSemantic(false);
    }
  };

  const handleAsk = async (questionText?: string) => {
    const q = (questionText ?? query).trim();
    if (!q) return;

    if (questionText) {
      setQuery(questionText);
    }

    setIsAsking(true);
    setAiResult(null);

    try {
      if (askMutation) {
        const response = await askMutation.mutateAsync({ question: q });
        setAiResult({
          answer: response.answer,
          supporting_assets: response.supporting_assets?.map((c: any) => ({
            asset_id: c.asset_id,
          })),
          limitations: response.limitations,
        });
        return;
      }
      throw new Error("Optional Ollama server not connected");
    } catch (error) {
      if (isRemoteInferenceGallery) {
        setAiResult({ answer: "Server AI is unavailable. Browse your cached catalogue while it reconnects.", limitations: ["No local or fixture AI results were generated."] });
        return;
      }
      try {
        const local = localAskArchive(FIXTURE_FILES, q);
        setAiResult({
          answer: local.answer,
          supporting_assets: local.citations.map((id) => ({ asset_id: id })),
          limitations: [
            "Optional Ollama reasoning is offline; showing local deterministic synthesis.",
            "On-device EmbeddingGemma 2 search and catalogue browse work without any server.",
            error instanceof Error ? error.message : String(error),
          ],
        });
      } catch {
        setAiResult({
          answer: "Optional Ollama reasoning is offline. Deterministic browse remains active.",
          limitations: ["Configure an optional self-hosted server in Settings for Ollama chat."],
        });
      }
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Search</Text>
      <Text style={styles.subtitle}>
        {isRemoteInferenceGallery ? "Server-side media search and Ollama reasoning; browse cached files offline." : "Offline natural-language media search, deterministic browse, and optional Ollama reasoning."}
      </Text>

      <View style={styles.modeToggle}>
        <Pressable
          onPress={() => setMode("Smart")}
          style={[styles.toggleBtn, mode === "Smart" && styles.toggleBtnActive]}
        >
          <MaterialIcons
            name="memory"
            size={15}
            color={mode === "Smart" ? "#50D4FF" : "#A8B4C8"}
          />
          <Text style={[styles.toggleText, mode === "Smart" && styles.toggleTextActive]}>
            {isRemoteInferenceGallery ? "Server AI" : "Offline AI"}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setMode("Browse")}
          style={[styles.toggleBtn, mode === "Browse" && styles.toggleBtnActive]}
        >
          <MaterialIcons
            name="list"
            size={16}
            color={mode === "Browse" ? "#50D4FF" : "#A8B4C8"}
          />
          <Text style={[styles.toggleText, mode === "Browse" && styles.toggleTextActive]}>
            Browse
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setMode("Ask")}
          style={[styles.toggleBtn, mode === "Ask" && styles.toggleBtnActive]}
        >
          <MaterialIcons
            name="auto-awesome"
            size={15}
            color={mode === "Ask" ? "#50D4FF" : "#A8B4C8"}
          />
          <Text style={[styles.toggleText, mode === "Ask" && styles.toggleTextActive]}>
            Ask (Optional)
          </Text>
        </Pressable>
      </View>

      <View style={styles.inputWrap}>
        <MaterialIcons
          name={mode === "Smart" ? "memory" : mode === "Browse" ? "search" : "auto-awesome"}
          size={20}
          color="#50D4FF"
        />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => {
            if (mode === "Smart") void handleSmartSearch();
            if (mode === "Ask") void handleAsk();
          }}
          returnKeyType={mode === "Browse" ? "search" : "send"}
          placeholder={
            mode === "Smart"
              ? "Describe a photo, sound, or video moment…"
              : mode === "Browse"
                ? "Filter by name, tag, category..."
                : "Ask optional Ollama about your archive..."
          }
          placeholderTextColor="#A8B4C8"
          style={styles.input}
        />
        {query ? (
          <Pressable
            onPress={() => {
              setQuery("");
              if (mode === "Ask") setAiResult(null);
              if (mode === "Smart") setSemanticResponse(null);
            }}
            style={styles.inputAction}
          >
            <MaterialIcons name="close" size={18} color="#A8B4C8" />
          </Pressable>
        ) : null}
        {(mode === "Ask" || mode === "Smart") && (
          <Pressable
            onPress={() => {
              if (mode === "Smart") void handleSmartSearch();
              else void handleAsk();
            }}
            disabled={!query.trim() || isAsking || isSearchingSemantic}
            style={[
              styles.sendBtn,
              (!query.trim() || isAsking || isSearchingSemantic) && styles.sendBtnDisabled,
            ]}
          >
            <MaterialIcons name="arrow-upward" size={18} color="#080D18" />
          </Pressable>
        )}
      </View>

      {mode === "Smart" ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.aiScroll}>
          {isSearchingSemantic ? (
            <View style={styles.thinkingCard}>
              <ActivityIndicator size="large" color="#50D4FF" />
              <Text style={styles.thinkingTitle}>{isRemoteInferenceGallery ? "Searching the server index" : "Running EmbeddingGemma 2 On-Device"}</Text>
              <Text style={styles.thinkingSub}>
                {isRemoteInferenceGallery ? "The remote worker processes this query." : "Comparing 768-dimensional query vector against your local SQLite media index…"}
              </Text>
            </View>
          ) : null}

          {semanticResponse && !semanticResponse.available ? (
            <View style={styles.limitationsBox}>
              <MaterialIcons name="info-outline" size={16} color="#50D4FF" />
              <Text style={styles.limitationsText}>
                {semanticResponse.reason ??
                  "Semantic index is not ready yet. Showing deterministic catalogue matches below."}
              </Text>
            </View>
          ) : null}

          {semanticResponse?.available && semanticResponse.hits.length > 0 ? (
            <View style={styles.supportingSection}>
              <Text style={styles.supportingTitle}>
                {isRemoteInferenceGallery ? "Server matches" : "On-Device EmbeddingGemma 2 Matches"} ({semanticResponse.hits.length})
              </Text>
              {semanticResponse.hits.map((hit) => {
                const view = viewsById.get(hit.assetId);
                return (
                  <View key={`${hit.assetId}-${hit.segmentId ?? "whole"}`} style={styles.hitWrap}>
                    <View style={styles.hitMetaRow}>
                      <Text style={styles.hitBadge}>{hit.modality.toUpperCase()}</Text>
                      <Text style={styles.hitScore}>
                        Cosine {(hit.score * 100).toFixed(1)}%
                      </Text>
                      {hit.startMs != null && hit.endMs != null ? (
                        <Text style={styles.hitMoment}>
                          Moment {formatMomentMs(hit.startMs)}–{formatMomentMs(hit.endMs)}
                        </Text>
                      ) : null}
                    </View>
                    {view ? (
                      <AssetCard view={view} onPress={() => onSelectAsset?.(view)} />
                    ) : (
                      <Text style={styles.assetFallbackId} numberOfLines={1}>
                        {hit.assetId}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          ) : null}

          {query.trim().length > 0 && !isSearchingSemantic ? (
            <View style={styles.matchingSection}>
              <Text style={styles.sectionTitle}>Deterministic Catalogue Matches ({results.length})</Text>
              {results.slice(0, 8).map((item) => (
                <AssetCard
                  key={item.asset.asset_id}
                  view={item}
                  onPress={() => onSelectAsset?.(item)}
                />
              ))}
            </View>
          ) : (
            <View style={styles.promptSection}>
              <Text style={styles.promptHeader}>{isRemoteInferenceGallery ? "Natural-language search examples" : "Natural-Language Offline Examples"}</Text>
              <View style={styles.promptList}>
                {[
                  "sunset over the ocean",
                  "acoustic guitar audio recording",
                  "red car parked near beach",
                  "printed fuel receipt",
                ].map((prompt) => (
                  <Pressable
                    key={prompt}
                    onPress={() => void handleSmartSearch(prompt)}
                    style={styles.promptChip}
                  >
                    <MaterialIcons name="memory" size={14} color="#50D4FF" />
                    <Text style={styles.promptText}>{prompt}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      ) : mode === "Browse" ? (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {categories.map((cat) => (
              <Pressable
                key={cat}
                onPress={() => setFilter(cat)}
                style={[styles.filterChip, filter === cat && styles.filterChipActive]}
              >
                <Text
                  style={[
                    styles.filterText,
                    filter === cat && styles.filterTextActive,
                  ]}
                >
                  {cat}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <FlatList
            data={results}
            keyExtractor={(item) => item.asset.asset_id}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <AssetCard view={item} onPress={() => onSelectAsset?.(item)} />
            )}
            ListEmptyComponent={
              <View style={styles.empty}>
                <MaterialIcons name="search-off" size={32} color="#A8B4C8" />
                <Text style={styles.emptyTitle}>No matching assets</Text>
                <Text style={styles.emptySub}>
                  {query
                    ? "Try a different term or check your filters."
                    : "Enter keywords above to browse the catalogue."}
                </Text>
              </View>
            }
          />
        </>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.aiScroll}
        >
          {!aiResult && !isAsking ? (
            <View style={styles.promptSection}>
              <Text style={styles.promptHeader}>Suggested Questions (Optional Ollama)</Text>
              <View style={styles.promptList}>
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <Pressable
                    key={prompt}
                    onPress={() => void handleAsk(prompt)}
                    style={styles.promptChip}
                  >
                    <MaterialIcons name="chat-bubble-outline" size={14} color="#50D4FF" />
                    <Text style={styles.promptText}>{prompt}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {isAsking ? (
            <View style={styles.thinkingCard}>
              <ActivityIndicator size="large" color="#50D4FF" />
              <Text style={styles.thinkingTitle}>Consulting Optional Ollama Assistant</Text>
              <Text style={styles.thinkingSub}>
                Reasoning over local catalogue metadata, OCR transcripts, and visual descriptions...
              </Text>
            </View>
          ) : null}

          {aiResult ? (
            <View style={styles.aiResultCard}>
              <View style={styles.aiCardHeader}>
                <View style={styles.aiBadge}>
                  <MaterialIcons name="auto-awesome" size={16} color="#50D4FF" />
                  <Text style={styles.aiBadgeText}>Archive Synthesis</Text>
                </View>
                <Pressable
                  onPress={() => {
                    setAiResult(null);
                    setQuery("");
                  }}
                  style={styles.clearBtn}
                >
                  <Text style={styles.clearBtnText}>Ask Another</Text>
                </Pressable>
              </View>

              <Text style={styles.aiAnswerText}>{aiResult.answer}</Text>

              {aiResult.limitations && aiResult.limitations.length > 0 ? (
                <View style={styles.limitationsBox}>
                  <MaterialIcons name="info-outline" size={14} color="#A8B4C8" />
                  <Text style={styles.limitationsText}>
                    {aiResult.limitations.join("; ")}
                  </Text>
                </View>
              ) : null}

              {supportingViews.length > 0 ? (
                <View style={styles.supportingSection}>
                  <Text style={styles.supportingTitle}>
                    Cited Supporting Records ({supportingViews.length})
                  </Text>
                  {supportingViews.map((item) => (
                    <AssetCard
                      key={item.asset.asset_id}
                      view={item}
                      onPress={() => onSelectAsset?.(item)}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {query.trim().length > 0 && !isAsking ? (
            <View style={styles.matchingSection}>
              <Text style={styles.sectionTitle}>Catalogue Matches</Text>
              {results.slice(0, 5).map((item) => (
                <AssetCard
                  key={item.asset.asset_id}
                  view={item}
                  onPress={() => onSelectAsset?.(item)}
                />
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}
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
  modeToggle: {
    flexDirection: "row",
    backgroundColor: "#11192C",
    borderRadius: 10,
    padding: 3,
    marginTop: 14,
  },
  toggleBtn: {
    flex: 1,
    flexDirection: "row",
    gap: 5,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  toggleBtnActive: {
    backgroundColor: "#17233B",
  },
  toggleText: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "700",
  },
  toggleTextActive: {
    color: "#50D4FF",
  },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
  },
  input: {
    flex: 1,
    color: "#F4F7FB",
    fontSize: 13,
  },
  inputAction: {
    padding: 4,
  },
  sendBtn: {
    backgroundColor: "#50D4FF",
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: {
    backgroundColor: "#263554",
    opacity: 0.6,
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
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterChipActive: {
    backgroundColor: "#50D4FF22",
    borderColor: "#50D4FF",
  },
  filterText: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "700",
  },
  filterTextActive: {
    color: "#50D4FF",
  },
  list: {
    paddingVertical: 10,
  },
  aiScroll: {
    paddingVertical: 14,
    gap: 16,
  },
  hitWrap: {
    gap: 4,
  },
  hitMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
  },
  hitBadge: {
    color: "#080D18",
    backgroundColor: "#50D4FF",
    fontSize: 9,
    fontWeight: "800",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  hitScore: {
    color: "#56D49A",
    fontSize: 11,
    fontWeight: "700",
  },
  hitMoment: {
    color: "#A78BFA",
    fontSize: 11,
    fontWeight: "700",
  },
  assetFallbackId: {
    color: "#A8B4C8",
    fontSize: 11,
    fontFamily: "monospace",
    paddingHorizontal: 4,
  },
  promptSection: {
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  promptHeader: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  promptList: {
    gap: 8,
  },
  promptChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#17233B",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  promptText: {
    color: "#F4F7FB",
    fontSize: 12,
    fontWeight: "600",
  },
  thinkingCard: {
    backgroundColor: "#11192C",
    borderColor: "#50D4FF44",
    borderWidth: 1,
    borderRadius: 14,
    padding: 24,
    alignItems: "center",
    gap: 10,
  },
  thinkingTitle: {
    color: "#F4F7FB",
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
  },
  thinkingSub: {
    color: "#A8B4C8",
    fontSize: 11,
    textAlign: "center",
    lineHeight: 16,
  },
  aiResultCard: {
    backgroundColor: "#11192C",
    borderColor: "#50D4FF55",
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  aiCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  aiBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#50D4FF17",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  aiBadgeText: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "700",
  },
  clearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  clearBtnText: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "600",
  },
  aiAnswerText: {
    color: "#F4F7FB",
    fontSize: 13,
    lineHeight: 20,
  },
  limitationsBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#17233B",
    padding: 10,
    borderRadius: 8,
  },
  limitationsText: {
    color: "#A8B4C8",
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
  supportingSection: {
    marginTop: 6,
    gap: 8,
  },
  supportingTitle: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  matchingSection: {
    gap: 10,
    marginTop: 8,
  },
  sectionTitle: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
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
    textAlign: "center",
  },
});
