import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useEffect, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { getApiBaseUrl } from "../../constants/oauth";
import { isHostedTestGallery, isProductionGallery, isRemoteInferenceGallery } from "../../lib/deployment-profile";
import { enrollGalleryOperator } from "../../lib/gallery-session";
import {
  getRuntimeApiBaseOverride,
  setApiBaseUrlOverride,
} from "../../lib/api-base";
import { COMPANION_TARGETS, deriveCompanionState } from "../../lib/launcher/companion";
import type { GalleryCatalogueSnapshotV1 } from "../../lib/catalogue/types";
import { ModelManagerCard } from "./model-manager-card";
import { OllamaSettingsScreen } from "./ollama-settings-screen";

export type SettingsScreenProps = {
  snapshot: GalleryCatalogueSnapshotV1;
};

export function SettingsScreen({ snapshot }: SettingsScreenProps) {
  const [showOllamaDetails, setShowOllamaDetails] = useState(false);
  const [apiBaseDraft, setApiBaseDraft] = useState(
    () => getRuntimeApiBaseOverride() ?? getApiBaseUrl(),
  );
  const [apiProbe, setApiProbe] = useState<string | null>(null);
  const [enrollmentCode, setEnrollmentCode] = useState("");

  useEffect(() => {
    setApiBaseDraft(getRuntimeApiBaseOverride() ?? getApiBaseUrl());
  }, []);

  const extractCompanion = deriveCompanionState({
    target: COMPANION_TARGETS.extract,
    installed: false,
  });

  const assistCompanion = deriveCompanionState({
    target: COMPANION_TARGETS.assist,
    installed: false,
  });

  if (showOllamaDetails) {
    return (
      <View style={styles.subScreen}>
        <Pressable onPress={() => setShowOllamaDetails(false)} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={20} color="#50D4FF" />
          <Text style={styles.backText}>Back to Settings</Text>
        </Pressable>
        <OllamaSettingsScreen
          health={{
            state: snapshot.capability_state.ollama === "ready" ? "ready" : "unavailable",
            defaultModel: null,
            detail: "Private Ollama reasoning daemon is managed server-side.",
          }}
          models={[]}
        />
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.subtitle}>{isRemoteInferenceGallery ? "Server-side AI and managed services" : "Offline AI model, vector index, and optional services"}</Text>
        </View>
        <View style={styles.iconCircle}>
          <MaterialIcons name="settings" size={20} color="#50D4FF" />
        </View>
      </View>

      {isRemoteInferenceGallery ? <View style={styles.infoCard}><Text style={styles.infoLine}>AI analysis and search run on your server. Local model downloads and inference are disabled in this build.</Text></View> : <><Text style={styles.sectionTitle}>On-Device AI Model & Index</Text><ModelManagerCard /></>}

      {isHostedTestGallery ? <View style={styles.infoCard}>
        <Text style={styles.sectionTitle}>Test server HTTPS origin</Text>
        <TextInput value={apiBaseDraft} onChangeText={setApiBaseDraft} autoCapitalize="none" autoCorrect={false} placeholder="https://gallery-test.example.com" placeholderTextColor="#6B7C94" style={styles.apiInput} />
        <Pressable style={styles.apiButton} onPress={() => { void (async () => { try { await setApiBaseUrlOverride(apiBaseDraft); Alert.alert("Saved", "Test server configured. Enter its enrollment code below."); } catch { Alert.alert("Invalid address", "Enter the verified public HTTPS origin without a path or port."); } })(); }}><Text style={[styles.apiButtonText, styles.apiButtonTextOnPrimary]}>Save server</Text></Pressable>
      </View> : null}

      <Text style={styles.sectionTitle}>Companions</Text>
      <View style={styles.companionCard}>
        <MaterialIcons name="extension" size={20} color="#50D4FF" />
        <View style={styles.companionInfo}>
          <Text style={styles.companionName}>{extractCompanion.displayName}</Text>
          <Text style={styles.companionStatus}>State: {extractCompanion.state}</Text>
          <Text style={styles.companionDetail}>{extractCompanion.detail}</Text>
        </View>
      </View>

      <View style={styles.companionCard}>
        <MaterialIcons name="support-agent" size={20} color="#9A7DFF" />
        <View style={styles.companionInfo}>
          <Text style={styles.companionName}>{assistCompanion.displayName}</Text>
          <Text style={styles.companionStatus}>State: {assistCompanion.state}</Text>
          <Text style={styles.companionDetail}>{assistCompanion.detail}</Text>
        </View>
      </View>

      {isProductionGallery ? (
        <View style={styles.infoCard}>
          <Text style={styles.sectionTitle}>Connect managed services</Text>
          <Text style={styles.infoLine}>Enter the operator enrollment code for your configured HTTPS server to enable hosted AI and Google Drive. Offline browsing remains available.</Text>
          <TextInput value={enrollmentCode} onChangeText={setEnrollmentCode} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Enrollment code" placeholderTextColor="#6B7C94" style={styles.apiInput} />
          <Pressable style={styles.apiButton} onPress={() => { void (async () => {
            try {
              if (await enrollGalleryOperator(enrollmentCode)) { setEnrollmentCode(""); Alert.alert("Connected", "Hosted services are ready to use."); }
              else Alert.alert("Not connected", "Check your enrollment code and connection.");
            } catch { Alert.alert("Not connected", "Server unavailable. Offline Gallery still works."); }
          })(); }}><Text style={[styles.apiButtonText, styles.apiButtonTextOnPrimary]}>Connect</Text></Pressable>
        </View>
      ) : (<>
      <Text style={styles.sectionTitle}>Optional Self-Hosted API Server</Text>
      <View style={styles.infoCard}>
        <Text style={styles.infoLine}>
          No remote server is required for offline browsing, media discovery, or on-device
          EmbeddingGemma 2 search. Configure an optional self-hosted host only if you want
          Google Drive OAuth or private Ollama reasoning.
        </Text>
        <TextInput
          value={apiBaseDraft}
          onChangeText={setApiBaseDraft}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="http://100.x.x.x:3001"
          placeholderTextColor="#6B7C94"
          style={styles.apiInput}
        />
        <View style={styles.apiActions}>
          <Pressable
            style={styles.apiButton}
            onPress={() => {
              void (async () => {
                await setApiBaseUrlOverride(apiBaseDraft.trim() || null);
                setApiProbe(null);
                Alert.alert("Saved", `API base set to ${getApiBaseUrl()}`);
              })();
            }}
          >
            <Text style={[styles.apiButtonText, styles.apiButtonTextOnPrimary]}>Save</Text>
          </Pressable>
          <Pressable
            style={styles.apiButtonSecondary}
            onPress={() => {
              void (async () => {
                const base = getApiBaseUrl();
                try {
                  const response = await fetch(`${base}/api/health`);
                  const body = await response.text();
                  setApiProbe(
                    response.ok
                      ? `Reachable: ${base}`
                      : `HTTP ${response.status} from ${base}: ${body.slice(0, 120)}`,
                  );
                } catch (error) {
                  setApiProbe(
                    `Unreachable: ${base} (${error instanceof Error ? error.message : String(error)})`,
                  );
                }
              })();
            }}
          >
            <Text style={styles.apiButtonText}>Test</Text>
          </Pressable>
          <Pressable
            style={styles.apiButtonSecondary}
            onPress={() => {
              void (async () => {
                await setApiBaseUrlOverride(null);
                setApiBaseDraft(getApiBaseUrl());
                setApiProbe(null);
              })();
            }}
          >
            <Text style={styles.apiButtonText}>Reset</Text>
          </Pressable>
        </View>
        {apiProbe ? <Text style={styles.infoLine}>{apiProbe}</Text> : null}
      </View>

      </>)}
      <Text style={styles.sectionTitle}>Private AI & Reasoning</Text>
      <Pressable onPress={() => setShowOllamaDetails(true)} style={styles.menuRow}>
        <MaterialIcons name="psychology" size={22} color="#50D4FF" />
        <View style={styles.menuInfo}>
          <Text style={styles.menuTitle}>Private Ollama Status</Text>
          <Text style={styles.menuSub}>State: {snapshot.capability_state.ollama}</Text>
        </View>
        <MaterialIcons name="chevron-right" size={20} color="#A8B4C8" />
      </Pressable>

      <Text style={styles.sectionTitle}>Catalogue Status</Text>
      <View style={styles.infoCard}>
        <Text style={styles.infoLine}>Schema: {snapshot.schema} (v{snapshot.schema_version})</Text>
        <Text style={styles.infoLine}>Saved at: {snapshot.saved_at}</Text>
        <Text style={styles.infoLine}>Canonical assets: {snapshot.canonical_assets.length}</Text>
        <Text style={styles.infoLine}>Source occurrences: {snapshot.source_occurrences.length}</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    gap: 16,
    paddingBottom: 32,
    backgroundColor: "#080D18",
  },
  subScreen: {
    flex: 1,
    backgroundColor: "#080D18",
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
  },
  backText: {
    color: "#50D4FF",
    fontSize: 13,
    fontWeight: "700",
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
  sectionTitle: {
    color: "#F4F7FB",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 4,
  },
  companionCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  companionInfo: {
    flex: 1,
    gap: 3,
  },
  companionName: {
    color: "#F4F7FB",
    fontSize: 13,
    fontWeight: "700",
  },
  companionStatus: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  companionDetail: {
    color: "#A8B4C8",
    fontSize: 11,
    lineHeight: 15,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  menuInfo: {
    flex: 1,
    gap: 2,
  },
  menuTitle: {
    color: "#F4F7FB",
    fontSize: 13,
    fontWeight: "700",
  },
  menuSub: {
    color: "#A8B4C8",
    fontSize: 11,
    textTransform: "capitalize",
  },
  infoCard: {
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  apiInput: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: "#2A3A55",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#F4F7FB",
    backgroundColor: "#0B1220",
  },
  apiActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  apiButton: {
    backgroundColor: "#50D4FF",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  apiButtonSecondary: {
    backgroundColor: "#1A2438",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: "#2A3A55",
  },
  apiButtonText: {
    color: "#F4F7FB",
    fontWeight: "700",
    fontSize: 13,
  },
  apiButtonTextOnPrimary: {
    color: "#080D18",
  },
  infoLine: {
    color: "#A8B4C8",
    fontSize: 11,
  },
});

