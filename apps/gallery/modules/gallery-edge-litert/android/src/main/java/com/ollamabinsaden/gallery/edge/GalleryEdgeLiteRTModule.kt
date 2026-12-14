/*
 * Copyright 2026 Gallery Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.ollamabinsaden.gallery.edge

import android.os.Build
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import com.google.ai.edge.litertlm.InputData
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Expo native Android bridge exposing LiteRT-LM EmbeddingGemma 2 inference,
 * persistent SQLite multimodal vector search, resumable SHA-256 model downloads,
 * and WorkManager background media indexing to the Gallery React Native UI.
 */
class GalleryEdgeLiteRTModule : Module() {
  private var runtime: LiteRTEmbeddingRuntime? = null
  private var vectorIndex: SqliteVectorIndex? = null

  private fun getRuntime(): LiteRTEmbeddingRuntime {
    val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
    return runtime ?: LiteRTEmbeddingRuntime(ctx).also { runtime = it }
  }

  private fun getIndex(): SqliteVectorIndex {
    val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
    return vectorIndex ?: SqliteVectorIndex(ctx).also { vectorIndex = it }
  }

  override fun definition() = ModuleDefinition {
    Name("GalleryEdgeLiteRT")

    OnDestroy {
      runtime?.close()
      runtime = null
      vectorIndex?.close()
      vectorIndex = null
    }

    AsyncFunction("getDeviceCapabilities") {
      val abis = Build.SUPPORTED_ABIS.toList()
      mapOf(
        "platform" to "android",
        "model" to Build.MODEL,
        "manufacturer" to Build.MANUFACTURER,
        "socModel" to (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MODEL else "unknown"),
        "sdkInt" to Build.VERSION.SDK_INT,
        "supportedAbis" to abis,
        "isArm64" to abis.contains("arm64-v8a"),
        "supportsNativeLiteRT" to abis.contains("arm64-v8a"),
        "recommendedBackends" to listOf("cpu", "gpu"),
        "thermallyThrottled" to getRuntime().isThermallyThrottled(),
      )
    }

    AsyncFunction("getModelStatus") {
      val rt = getRuntime()
      val file = rt.getDefaultModelFile()
      val tmpFile = File("${file.absolutePath}.tmp")
      mapOf(
        "modelId" to EmbeddingGemma2Contract.MODEL_ID,
        "modelVersion" to EmbeddingGemma2Contract.MODEL_VERSION,
        "modelPath" to file.absolutePath,
        "exists" to file.isFile,
        "sizeBytes" to (if (file.isFile) file.length() else 0L),
        "partialBytes" to (if (tmpFile.isFile) tmpFile.length() else 0L),
        "expectedBytes" to EmbeddingGemma2Contract.EXPECTED_BYTES,
        "expectedSha256" to EmbeddingGemma2Contract.EXPECTED_SHA256,
        "engineInitialized" to rt.isReady(),
        "activeBackend" to rt.getActiveBackend(),
        "dimensions" to EmbeddingGemma2Contract.DIMENSIONS,
      )
    }

    AsyncFunction("verifyModelSha256") {
      val rt = getRuntime()
      val file = rt.getDefaultModelFile()
      if (!file.isFile) {
        return@AsyncFunction mapOf("exists" to false, "verified" to false, "sha256" to null)
      }
      val actual = rt.computeFileSha256(file)
      val ok = actual.equals(EmbeddingGemma2Contract.EXPECTED_SHA256, ignoreCase = true)
      mapOf("exists" to true, "verified" to ok, "sha256" to actual, "sizeBytes" to file.length())
    }

    AsyncFunction("startModelDownload") {
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val destPath = getRuntime().getDefaultModelFile().absolutePath
      val request = OneTimeWorkRequestBuilder<ModelDownloadWorker>()
        .setInputData(
          workDataOf(
            ModelDownloadWorker.KEY_URL to EmbeddingGemma2Contract.DOWNLOAD_URL,
            ModelDownloadWorker.KEY_DEST_PATH to destPath,
            ModelDownloadWorker.KEY_EXPECTED_SHA256 to EmbeddingGemma2Contract.EXPECTED_SHA256,
            ModelDownloadWorker.KEY_EXPECTED_BYTES to EmbeddingGemma2Contract.EXPECTED_BYTES,
          )
        )
        .addTag(ModelDownloadWorker.WORK_NAME)
        .build()
      WorkManager.getInstance(ctx)
        .enqueueUniqueWork(ModelDownloadWorker.WORK_NAME, ExistingWorkPolicy.KEEP, request)
      mapOf("queued" to true, "workId" to request.id.toString(), "destPath" to destPath)
    }

    AsyncFunction("getModelDownloadProgress") {
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val infos = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork(ModelDownloadWorker.WORK_NAME).get()
      val info = infos.firstOrNull()
      if (info == null) {
        return@AsyncFunction mapOf("state" to "idle", "receivedBytes" to 0L, "totalBytes" to EmbeddingGemma2Contract.EXPECTED_BYTES)
      }
      val data = if (info.state == WorkInfo.State.RUNNING) info.progress else info.outputData
      mapOf(
        "state" to info.state.name.lowercase(),
        "phase" to (data.getString(ModelDownloadWorker.KEY_STATE) ?: info.state.name.lowercase()),
        "receivedBytes" to data.getLong(ModelDownloadWorker.KEY_RECEIVED_BYTES, 0L),
        "totalBytes" to data.getLong(ModelDownloadWorker.KEY_TOTAL_BYTES, EmbeddingGemma2Contract.EXPECTED_BYTES),
        "error" to data.getString(ModelDownloadWorker.KEY_ERROR),
      )
    }

    AsyncFunction("cancelModelDownload") {
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      WorkManager.getInstance(ctx).cancelUniqueWork(ModelDownloadWorker.WORK_NAME)
      mapOf("cancelled" to true)
    }

    AsyncFunction("deleteModel") {
      val rt = getRuntime()
      rt.close()
      val file = rt.getDefaultModelFile()
      val tmp = File("${file.absolutePath}.tmp")
      val deletedMain = if (file.exists()) file.delete() else false
      if (tmp.exists()) tmp.delete()
      mapOf("deleted" to deletedMain)
    }

    AsyncFunction("initializeEngine") { preferredBackend: String ->
      getRuntime().initialize(preferredBackend = preferredBackend, verifySha256 = false)
    }

    AsyncFunction("closeEngine") {
      getRuntime().close()
      mapOf("closed" to true)
    }

    AsyncFunction("embedText") { text: String ->
      val vec = getRuntime().embedText(text)
      vec.map { it.toDouble() }
    }

    AsyncFunction("indexMediaUri") { assetId: String, uri: String, mimeType: String ->
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val rt = getRuntime()
      val idx = getIndex()
      val lower = mimeType.lowercase()
      val startMs = System.currentTimeMillis()
      var segmentsIndexed = 0
      val modality: String

      when {
        lower.startsWith("image/") -> {
          val jpeg = ImageTgaEncoder.loadBoundedJpegBytes(ctx, uri)
          val vec = rt.embedImageBytes(jpeg)
          idx.upsertVector(NativeVectorProfile.image(), assetId, assetId, "image", vec)
          modality = "image"
        }
        lower.startsWith("audio/") -> {
          val wav = MediaAudioVideoDecoder.decodeAudioToWav16kMono(ctx, uri)
            ?: throw IllegalArgumentException("Audio track unreadable for $uri")
          val vec = rt.embedAudioWavBytes(wav)
          idx.upsertVector(NativeVectorProfile.audio(), assetId, assetId, "audio", vec)
          modality = "audio"
        }
        lower.startsWith("video/") -> {
          val segs = MediaAudioVideoDecoder.extractVideoSegments(ctx, uri, maxSegments = 6)
          require(segs.isNotEmpty()) { "No frames could be extracted from $uri" }
          val agg = FloatArray(EmbeddingGemma2Contract.DIMENSIONS)
          val segProfile = NativeVectorProfile.videoSegment()
          for (seg in segs) {
            val parts = buildList {
              add(InputData.Image(seg.frameJpegBytes))
              seg.audioWavBytes?.let { add(InputData.Audio(it)) }
            }
            val vec = rt.embedMultimodal(parts)
            for (k in agg.indices) agg[k] += vec[k]
            idx.upsertSegmentVector(
              profile = segProfile,
              assetId = assetId,
              contentHash = assetId,
              segmentId = "seg:${seg.segmentIndex}:${seg.startMs}-${seg.endMs}",
              startMs = seg.startMs,
              endMs = seg.endMs,
              modality = if (seg.audioWavBytes != null) "video_av" else "video_frame",
              vector = vec,
            )
            segmentsIndexed++
          }
          idx.upsertVector(NativeVectorProfile.video(), assetId, assetId, "video", agg)
          modality = "video"
        }
        else -> throw IllegalArgumentException("Unsupported MIME type for on-device media indexing: $mimeType")
      }

      mapOf(
        "assetId" to assetId,
        "modality" to modality,
        "dimensions" to EmbeddingGemma2Contract.DIMENSIONS,
        "segmentsIndexed" to segmentsIndexed,
        "latencyMs" to (System.currentTimeMillis() - startMs),
      )
    }

    AsyncFunction("searchNaturalLanguage") { query: String, modalities: List<String>, limit: Int ->
      val queryVec = getRuntime().embedText(query)
      val modSet = if (modalities.isEmpty()) setOf("image", "audio", "video") else modalities.toSet()
      val hits = getIndex().searchCrossModal(queryVec, modSet, limit)
      hits.map { hit ->
        buildMap<String, Any> {
          put("assetId", hit.assetId)
          put("contentHash", hit.contentHash)
          put("modality", hit.modality)
          put("score", hit.score.toDouble())
          put("indexId", hit.indexId)
          hit.segmentId?.let { put("segmentId", it) }
          hit.startMs?.let { put("startMs", it) }
          hit.endMs?.let { put("endMs", it) }
        }
      }
    }

    AsyncFunction("findVisuallySimilar") { seedAssetId: String, modality: String, limit: Int ->
      val profile = when (modality.lowercase()) {
        "audio" -> NativeVectorProfile.audio()
        "video" -> NativeVectorProfile.video()
        else -> NativeVectorProfile.image()
      }
      val hits = getIndex().findSimilarToAsset(seedAssetId, profile, limit)
      hits.map { hit ->
        mapOf(
          "assetId" to hit.assetId,
          "contentHash" to hit.contentHash,
          "modality" to hit.modality,
          "score" to hit.score.toDouble(),
          "relationshipType" to (if (hit.score >= 0.94f) "near_duplicate_candidate" else "visually_similar"),
          "indexId" to hit.indexId,
        )
      }
    }

    AsyncFunction("getIndexStats") {
      getIndex().getStats()
    }

    AsyncFunction("startBackgroundIndexing") { preferredBackend: String, maxItems: Int ->
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val request = OneTimeWorkRequestBuilder<MediaIndexingWorker>()
        .setInputData(
          workDataOf(
            MediaIndexingWorker.KEY_BACKEND to preferredBackend,
            MediaIndexingWorker.KEY_MAX_ITEMS to maxItems,
          )
        )
        .addTag(MediaIndexingWorker.WORK_NAME)
        .build()
      WorkManager.getInstance(ctx)
        .enqueueUniqueWork(MediaIndexingWorker.WORK_NAME, ExistingWorkPolicy.REPLACE, request)
      mapOf("queued" to true, "workId" to request.id.toString())
    }

    AsyncFunction("getBackgroundIndexingProgress") {
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      val infos = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork(MediaIndexingWorker.WORK_NAME).get()
      val info = infos.firstOrNull()
      if (info == null) {
        return@AsyncFunction mapOf("state" to "idle", "processed" to 0, "total" to 0, "indexed" to 0, "skipped" to 0, "failed" to 0)
      }
      val data = if (info.state == WorkInfo.State.RUNNING) info.progress else info.outputData
      mapOf(
        "state" to info.state.name.lowercase(),
        "processed" to data.getInt(MediaIndexingWorker.KEY_PROCESSED, 0),
        "total" to data.getInt(MediaIndexingWorker.KEY_TOTAL, 0),
        "indexed" to data.getInt(MediaIndexingWorker.KEY_INDEXED, 0),
        "skipped" to data.getInt(MediaIndexingWorker.KEY_SKIPPED, 0),
        "failed" to data.getInt(MediaIndexingWorker.KEY_FAILED, 0),
        "error" to data.getString(MediaIndexingWorker.KEY_ERROR),
      )
    }

    AsyncFunction("cancelBackgroundIndexing") {
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      WorkManager.getInstance(ctx).cancelUniqueWork(MediaIndexingWorker.WORK_NAME)
      mapOf("cancelled" to true)
    }
  }
}
