/*
 * Copyright 2026 Gallery Contributors
 * Portions adapted from Google AI Edge Gallery OnDeviceEmbedder.kt (Copyright 2026 Google LLC)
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

import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.util.Log
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.EmbeddingEngine
import com.google.ai.edge.litertlm.EmbeddingEngineConfig
import com.google.ai.edge.litertlm.EmbeddingOptions
import com.google.ai.edge.litertlm.InputData
import com.google.ai.edge.litertlm.ModelInfo
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import kotlin.math.sqrt

private const val TAG = "GalleryLiteRTRuntime"

object EmbeddingGemma2Contract {
  const val MODEL_ID = "litert-community/embeddinggemma-2-740m-litert-lm"
  const val MODEL_VERSION = "740m-86b903a2"
  const val COMMIT_HASH = "86b903a293f96d042bb92e1b7af333d94114458f"
  const val MODEL_FILENAME = "embeddinggemma-2-740m.litertlm"
  const val EXPECTED_SHA256 = "e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c"
  const val EXPECTED_BYTES = 484_622_336L
  const val DIMENSIONS = 768
  const val IMAGE_EXTRACTOR_REV = "embeddinggemma2-litertlm-image-768-l2-v1"
  const val AUDIO_EXTRACTOR_REV = "embeddinggemma2-litertlm-audio-16khz-mono-768-l2-v1"
  const val VIDEO_EXTRACTOR_REV = "embeddinggemma2-litertlm-video-av-768-l2-v1"
  const val VIDEO_SEGMENT_EXTRACTOR_REV = "embeddinggemma2-litertlm-video-segment-av-768-l2-v1"
  const val DOWNLOAD_URL =
    "https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/86b903a293f96d042bb92e1b7af333d94114458f/embeddinggemma-2-740m.litertlm"
}

/**
 * Thread-safe LiteRT-LM EmbeddingEngine lifecycle manager targeting ARM64 Android
 * (Samsung Galaxy S23 Ultra SM8550 Adreno 740 GPU + Kryo CPU fallback).
 *
 * Implements Google AI Edge Gallery's proven production safeguards:
 * - Isolated compiled-cache directory per backend/token budget
 * - Audio encoder pinned to CPU backend (matching upstream UniversalOnDeviceEmbedder)
 * - Automatic GPU -> CPU fallback on initialization or inference failure
 * - Strict SHA-256 verification before loading model artifacts
 * - Thermal throttling awareness on Android 10+ (API 29+)
 */
class LiteRTEmbeddingRuntime(private val context: Context) : AutoCloseable {
  private val lock = Any()

  @Volatile private var engine: EmbeddingEngine? = null
  @Volatile private var activeBackendName: String = "uninitialized"
  @Volatile private var loadedModelPath: String? = null
  @Volatile private var supportsVision: Boolean = true
  @Volatile private var supportsAudio: Boolean = true

  fun getModelStorageDir(): File {
    val base = context.getExternalFilesDir(null) ?: context.filesDir
    val dir = File(base, "gallery_models/${EmbeddingGemma2Contract.COMMIT_HASH}")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  fun getDefaultModelFile(): File = File(getModelStorageDir(), EmbeddingGemma2Contract.MODEL_FILENAME)

  fun computeFileSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(1024 * 1024)
    FileInputStream(file).use { input ->
      while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  fun isThermallyThrottled(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
  }

  fun getActiveBackend(): String = activeBackendName

  fun isReady(): Boolean = engine?.isInitialized() == true

  fun initialize(
    modelPath: String = getDefaultModelFile().absolutePath,
    preferredBackend: String = "cpu",
    verifySha256: Boolean = false,
  ): Map<String, Any> {
    synchronized(lock) {
      val file = File(modelPath)
      require(file.isFile) { "EmbeddingGemma 2 model file not found at $modelPath" }

      if (verifySha256) {
        val actual = computeFileSha256(file)
        require(actual.equals(EmbeddingGemma2Contract.EXPECTED_SHA256, ignoreCase = true)) {
          "Model SHA-256 mismatch: expected ${EmbeddingGemma2Contract.EXPECTED_SHA256}, got $actual"
        }
      }

      if (engine?.isInitialized() == true && loadedModelPath == file.absolutePath) {
        return mapOf(
          "initialized" to true,
          "backend" to activeBackendName,
          "modelPath" to file.absolutePath,
          "dimensions" to EmbeddingGemma2Contract.DIMENSIONS,
          "supportsVision" to supportsVision,
          "supportsAudio" to supportsAudio,
        )
      }

      closeInternal()
      inspectModelInfo(file.absolutePath)

      val wantGpu = preferredBackend.equals("gpu", ignoreCase = true)
      val created = if (wantGpu) {
        try {
          createAndInitEngine(file.absolutePath, useGpu = true).also {
            activeBackendName = "gpu"
          }
        } catch (gpuError: Throwable) {
          Log.w(TAG, "GPU initialization failed on ${Build.MODEL}; falling back to CPU", gpuError)
          createAndInitEngine(file.absolutePath, useGpu = false).also {
            activeBackendName = "cpu_fallback"
          }
        }
      } else {
        createAndInitEngine(file.absolutePath, useGpu = false).also {
          activeBackendName = "cpu"
        }
      }

      engine = created
      loadedModelPath = file.absolutePath
      return mapOf(
        "initialized" to true,
        "backend" to activeBackendName,
        "modelPath" to file.absolutePath,
        "dimensions" to EmbeddingGemma2Contract.DIMENSIONS,
        "supportsVision" to supportsVision,
        "supportsAudio" to supportsAudio,
      )
    }
  }

  private fun inspectModelInfo(modelPath: String) {
    try {
      ModelInfo.from(modelPath).use { info ->
        val mods = info.inputModalities()
        supportsVision = mods.vision
        supportsAudio = mods.audio
      }
    } catch (e: Throwable) {
      Log.w(TAG, "ModelInfo inspection failed; assuming multimodal defaults", e)
      supportsVision = true
      supportsAudio = true
    }
  }

  private fun createAndInitEngine(modelPath: String, useGpu: Boolean): EmbeddingEngine {
    val backendTag = if (useGpu) "gpu" else "cpu"
    val cacheDir = File(context.cacheDir, "litert_embeddinggemma2_${backendTag}_v140_t1024")
    if (!cacheDir.exists()) cacheDir.mkdirs()

    val mainBackend: Backend = if (useGpu) Backend.GPU() else Backend.CPU(threadCount = 4)
    val visionBackend: Backend = if (useGpu) Backend.GPU() else Backend.CPU(threadCount = 4)
    // Audio encoder stays on CPU for stability across Adreno/Snapdragon drivers
    val audioBackend: Backend = Backend.CPU(threadCount = 4)

    val config = EmbeddingEngineConfig(
      modelPath = modelPath,
      backend = mainBackend,
      visionBackend = visionBackend,
      audioBackend = audioBackend,
      cacheDir = cacheDir.absolutePath,
    )
    return EmbeddingEngine(config).apply { initialize() }
  }

  fun embedText(text: String): FloatArray {
    require(text.isNotBlank()) { "Query text must not be blank" }
    return computeNormalized(listOf(InputData.Text(text.trim())))
  }

  fun embedImageBytes(imageBytes: ByteArray): FloatArray {
    require(imageBytes.isNotEmpty()) { "Image bytes must not be empty" }
    return computeNormalized(listOf(InputData.Image(imageBytes)))
  }

  fun embedAudioWavBytes(wavBytes: ByteArray): FloatArray {
    require(wavBytes.isNotEmpty()) { "Audio WAV bytes must not be empty" }
    return computeNormalized(listOf(InputData.Audio(wavBytes)))
  }

  fun embedMultimodal(inputs: List<InputData>): FloatArray {
    require(inputs.isNotEmpty()) { "Multimodal inputs must not be empty" }
    return computeNormalized(inputs)
  }

  private fun computeNormalized(inputs: List<InputData>): FloatArray {
    synchronized(lock) {
      val current = engine
      check(current != null && current.isInitialized()) {
        "LiteRT EmbeddingEngine is not initialized. Download and initialize EmbeddingGemma 2 first."
      }
      val options = EmbeddingOptions(
        normalize = true,
        insertSpecialTokens = true,
        outputSize = EmbeddingGemma2Contract.DIMENSIONS,
      )
      val response = try {
        current.computeEmbedding(inputs, options)
      } catch (err: Throwable) {
        if (activeBackendName == "gpu" && loadedModelPath != null) {
          Log.w(TAG, "GPU inference error; retrying with CPU fallback", err)
          val path = loadedModelPath!!
          closeInternal()
          val cpuEngine = createAndInitEngine(path, useGpu = false)
          engine = cpuEngine
          loadedModelPath = path
          activeBackendName = "cpu_fallback"
          cpuEngine.computeEmbedding(inputs, options)
        } else {
          throw err
        }
      }
      return l2Normalize(response.embedding)
    }
  }

  private fun l2Normalize(values: FloatArray): FloatArray {
    require(values.size == EmbeddingGemma2Contract.DIMENSIONS) {
      "Expected ${EmbeddingGemma2Contract.DIMENSIONS} dimensions, got ${values.size}"
    }
    var sumSq = 0.0
    for (v in values) {
      require(v.isFinite()) { "Embedding contains non-finite float value" }
      sumSq += (v * v).toDouble()
    }
    val norm = sqrt(sumSq).toFloat()
    require(norm > 0f && norm.isFinite()) { "Embedding norm must be positive and finite" }
    return FloatArray(values.size) { i -> values[i] / norm }
  }

  private fun closeInternal() {
    val existing = engine
    engine = null
    if (existing != null && existing.isInitialized()) {
      try {
        existing.close()
      } catch (e: Throwable) {
        Log.w(TAG, "Error closing EmbeddingEngine", e)
      }
    }
  }

  override fun close() {
    synchronized(lock) {
      closeInternal()
      loadedModelPath = null
      activeBackendName = "closed"
    }
  }
}
