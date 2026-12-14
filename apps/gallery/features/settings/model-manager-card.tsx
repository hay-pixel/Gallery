import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import React, { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  edgeRuntime,
  type EdgeRuntimeSnapshot,
  createDefaultIndexStats,
  createDefaultIndexingProgress,
} from "../../lib/edge/edge-runtime";
import {
  createInitialModelState,
  formatBytes,
  type EdgeAccelerator,
} from "../../lib/edge/model-catalog";

export function ModelManagerCard() {
  const [state, setState] = useState<EdgeRuntimeSnapshot>(() => ({
    nativeAvailable: false,
    device: null,
    model: createInitialModelState(false),
    indexStats: createDefaultIndexStats(),
    indexing: createDefaultIndexingProgress(),
  }));
  const [accelerator, setAccelerator] = useState<EdgeAccelerator>("gpu");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await edgeRuntime.inspectState();
      setState(next);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const activeDownload =
      state.model.downloadState === "running" || state.model.downloadState === "enqueued";
    const activeIndex =
      state.indexing.state === "running" || state.indexing.state === "enqueued";
    if (!activeDownload && !activeIndex) return;
    const timer = setInterval(() => {
      void refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [state.model.downloadState, state.indexing.state, refresh]);

  const handleDownload = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const started = await edgeRuntime.startModelDownload();
      setStatusMessage(
        started
          ? "Resumable SHA-256 verified download queued via WorkManager."
          : "Native Android build required to download on-device model.",
      );
      await refresh();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    setBusy(true);
    setStatusMessage("Computing SHA-256 checksum…");
    try {
      const res = await edgeRuntime.verifyModel();
      setStatusMessage(
        res.verified
          ? `SHA-256 verified (${res.sha256?.slice(0, 16)}…).`
          : "Checksum mismatch or model file missing.",
      );
      await refresh();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInitialize = async () => {
    setBusy(true);
    setStatusMessage(`Initializing EmbeddingGemma 2 (${accelerator.toUpperCase()})…`);
    try {
      const backend = await edgeRuntime.initializeEngine(accelerator);
      setStatusMessage(`On-device LiteRT-LM ready on ${backend.toUpperCase()} backend.`);
      await refresh();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartIndexing = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const queued = await edgeRuntime.startBackgroundIndexing(accelerator, 250);
      setStatusMessage(
        queued
          ? "Background indexing started for device photos, videos, and audio."
          : "Native Android build required for WorkManager background indexing.",
      );
      await refresh();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await edgeRuntime.deleteModel();
      setStatusMessage("Local model weights removed. Existing canonical catalogue preserved.");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const { model, indexStats, indexing, device, nativeAvailable } = state;
  const downloadPct =
    model.downloadTotalBytes > 0
      ? Math.min(100, Math.round((model.downloadReceivedBytes / model.downloadTotalBytes) * 100))
      : 0;
  const indexPct =
    indexing.total > 0 ? Math.min(100, Math.round((indexing.processed / indexing.total) * 100)) : 0;

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.iconBox}>
          <MaterialIcons name="memory" size={20} color="#50D4FF" />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title}>{model.manifest.displayName}</Text>
          <Text style={styles.meta}>
            {formatBytes(model.manifest.expectedBytes)} · {model.manifest.dimensions}D · Text / Image / Audio / Video
          </Text>
        </View>
        <View
          style={[
            styles.badge,
            model.engineInitialized
              ? styles.badgeReady
              : model.installed
                ? styles.badgeInstalled
                : styles.badgeIdle,
          ]}
        >
          <Text style={styles.badgeText}>
            {model.engineInitialized
              ? model.activeBackend.toUpperCase()
              : model.installed
                ? "Installed"
                : nativeAvailable
                  ? "Not Downloaded"
                  : "Android Build"}
          </Text>
        </View>
      </View>

      <Text style={styles.shaLine} numberOfLines={1}>
        SHA-256: {model.manifest.expectedSha256.slice(0, 24)}…
      </Text>

      {device ? (
        <Text style={styles.deviceLine}>
          Device: {device.manufacturer} {device.model} · SoC {device.socModel} ·{" "}
          {device.isArm64 ? "ARM64" : device.supportedAbis.join(", ")}
          {device.thermallyThrottled ? " · Thermal throttle active" : ""}
        </Text>
      ) : (
        <Text style={styles.deviceLine}>
          On-device LiteRT-LM runs natively on ARM64 Android (Samsung Galaxy S23 Ultra target).
          Desktop/web preview uses deterministic offline catalogue browse.
        </Text>
      )}

      <View style={styles.accelRow}>
        <Text style={styles.accelLabel}>Preferred backend:</Text>
        {(["gpu", "cpu"] as EdgeAccelerator[]).map((opt) => (
          <Pressable
            key={opt}
            onPress={() => setAccelerator(opt)}
            style={[styles.accelChip, accelerator === opt && styles.accelChipActive]}
          >
            <Text style={[styles.accelChipText, accelerator === opt && styles.accelChipTextActive]}>
              {opt === "gpu" ? "GPU (Auto CPU Fallback)" : "CPU Only"}
            </Text>
          </Pressable>
        ))}
      </View>

      {model.downloadState === "running" || model.downloadState === "enqueued" ? (
        <View style={styles.progressBox}>
          <Text style={styles.progressText}>
            {model.downloadPhase === "verifying"
              ? "Verifying SHA-256 checksum…"
              : `Downloading ${formatBytes(model.downloadReceivedBytes)} / ${formatBytes(model.downloadTotalBytes)} (${downloadPct}%)`}
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${downloadPct}%` }]} />
          </View>
        </View>
      ) : null}

      <View style={styles.actionRow}>
        {!model.installed ? (
          <Pressable
            disabled={busy || !nativeAvailable}
            onPress={() => void handleDownload()}
            style={[styles.primaryBtn, (!nativeAvailable || busy) && styles.btnDisabled]}
          >
            <MaterialIcons name="download" size={16} color="#080D18" />
            <Text style={styles.primaryBtnText}>Download Model</Text>
          </Pressable>
        ) : (
          <>
            <Pressable
              disabled={busy}
              onPress={() => void handleInitialize()}
              style={[styles.primaryBtn, busy && styles.btnDisabled]}
            >
              <MaterialIcons name="play-arrow" size={16} color="#080D18" />
              <Text style={styles.primaryBtnText}>
                {model.engineInitialized ? "Reload Engine" : "Load Engine"}
              </Text>
            </Pressable>
            <Pressable
              disabled={busy}
              onPress={() => void handleVerify()}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>Verify SHA-256</Text>
            </Pressable>
            <Pressable
              disabled={busy}
              onPress={() => void handleDelete()}
              style={styles.dangerBtn}
            >
              <Text style={styles.dangerBtnText}>Remove</Text>
            </Pressable>
          </>
        )}
        {model.downloadState === "running" ? (
          <Pressable
            onPress={() => void edgeRuntime.cancelModelDownload().then(refresh)}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>Cancel</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.divider} />

      <View style={styles.statsHeader}>
        <Text style={styles.subTitle}>Persistent SQLite Vector Index</Text>
        <Text style={styles.statsSummary}>{indexStats.totalVectors} vectors</Text>
      </View>
      <View style={styles.statsGrid}>
        <View style={styles.statPill}>
          <Text style={styles.statVal}>{indexStats.imageVectors}</Text>
          <Text style={styles.statLbl}>Images</Text>
        </View>
        <View style={styles.statPill}>
          <Text style={styles.statVal}>{indexStats.videoVectors}</Text>
          <Text style={styles.statLbl}>Videos</Text>
        </View>
        <View style={styles.statPill}>
          <Text style={styles.statVal}>{indexStats.videoSegments}</Text>
          <Text style={styles.statLbl}>Moments</Text>
        </View>
        <View style={styles.statPill}>
          <Text style={styles.statVal}>{indexStats.audioVectors}</Text>
          <Text style={styles.statLbl}>Audio</Text>
        </View>
      </View>

      {indexing.state === "running" || indexing.state === "enqueued" ? (
        <View style={styles.progressBox}>
          <Text style={styles.progressText}>
            Indexing device media: {indexing.processed}/{indexing.total} ({indexing.indexed} new,{" "}
            {indexing.skipped} cached)
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${indexPct}%` }]} />
          </View>
        </View>
      ) : null}

      <View style={styles.actionRow}>
        <Pressable
          disabled={busy || !nativeAvailable || !model.installed}
          onPress={() => void handleStartIndexing()}
          style={[
            styles.secondaryBtn,
            (!nativeAvailable || !model.installed || busy) && styles.btnDisabled,
          ]}
        >
          <Text style={styles.secondaryBtnText}>Index Device Media</Text>
        </Pressable>
        {indexing.state === "running" ? (
          <Pressable
            onPress={() => void edgeRuntime.cancelBackgroundIndexing().then(refresh)}
            style={styles.dangerBtn}
          >
            <Text style={styles.dangerBtnText}>Stop Indexing</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => void refresh()} style={styles.secondaryBtn}>
          <Text style={styles.secondaryBtnText}>Refresh</Text>
        </Pressable>
      </View>

      {statusMessage || model.error ? (
        <Text style={styles.statusNote}>{statusMessage ?? model.error}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#11192C",
    borderColor: "#263554",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#50D4FF17",
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: "#F4F7FB",
    fontSize: 14,
    fontWeight: "800",
  },
  meta: {
    color: "#A8B4C8",
    fontSize: 11,
  },
  badge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeReady: {
    backgroundColor: "#56D49A22",
  },
  badgeInstalled: {
    backgroundColor: "#50D4FF22",
  },
  badgeIdle: {
    backgroundColor: "#263554",
  },
  badgeText: {
    color: "#F4F7FB",
    fontSize: 10,
    fontWeight: "700",
  },
  shaLine: {
    color: "#50D4FF",
    fontSize: 10,
    fontFamily: "monospace",
  },
  deviceLine: {
    color: "#A8B4C8",
    fontSize: 11,
    lineHeight: 16,
  },
  accelRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  accelLabel: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "600",
  },
  accelChip: {
    borderWidth: 1,
    borderColor: "#263554",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: "#0B1220",
  },
  accelChipActive: {
    borderColor: "#50D4FF",
    backgroundColor: "#50D4FF1C",
  },
  accelChipText: {
    color: "#A8B4C8",
    fontSize: 11,
    fontWeight: "600",
  },
  accelChipTextActive: {
    color: "#50D4FF",
  },
  progressBox: {
    gap: 5,
  },
  progressText: {
    color: "#D7E0EF",
    fontSize: 11,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: "#1E2A40",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: "#50D4FF",
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#50D4FF",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  primaryBtnText: {
    color: "#080D18",
    fontSize: 12,
    fontWeight: "800",
  },
  secondaryBtn: {
    backgroundColor: "#1A2438",
    borderColor: "#2A3A55",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  secondaryBtnText: {
    color: "#F4F7FB",
    fontSize: 12,
    fontWeight: "700",
  },
  dangerBtn: {
    backgroundColor: "#F871711E",
    borderColor: "#F8717155",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dangerBtnText: {
    color: "#F87171",
    fontSize: 12,
    fontWeight: "700",
  },
  btnDisabled: {
    opacity: 0.45,
  },
  divider: {
    height: 1,
    backgroundColor: "#1E2A40",
    marginVertical: 2,
  },
  statsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  subTitle: {
    color: "#F4F7FB",
    fontSize: 12,
    fontWeight: "700",
  },
  statsSummary: {
    color: "#50D4FF",
    fontSize: 11,
    fontWeight: "700",
  },
  statsGrid: {
    flexDirection: "row",
    gap: 8,
  },
  statPill: {
    flex: 1,
    backgroundColor: "#0B1220",
    borderColor: "#1E2A40",
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: "center",
  },
  statVal: {
    color: "#F4F7FB",
    fontSize: 14,
    fontWeight: "800",
  },
  statLbl: {
    color: "#A8B4C8",
    fontSize: 10,
  },
  statusNote: {
    color: "#50D4FF",
    fontSize: 11,
    lineHeight: 16,
  },
});
