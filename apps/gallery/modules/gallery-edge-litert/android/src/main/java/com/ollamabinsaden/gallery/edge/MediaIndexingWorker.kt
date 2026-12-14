/*
 * Copyright 2026 Gallery Contributors
 * Portions adapted from Google AI Edge Gallery SmartAlbumIndexingWorker.kt (Copyright 2026 Google LLC)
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

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentUris
import android.content.Context
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.ai.edge.litertlm.InputData
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Background WorkManager indexer that discovers device MediaStore images, audio, and videos,
 * computes canonical SHA-256 content hashes, extracts EmbeddingGemma 2 vectors, and persists
 * them into the versioned on-device SQLite vector store.
 */
class MediaIndexingWorker(
  appContext: Context,
  params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

  companion object {
    const val WORK_NAME = "gallery_edge_media_indexing"
    const val KEY_BACKEND = "backend"
    const val KEY_MAX_ITEMS = "max_items"
    const val KEY_PROCESSED = "processed"
    const val KEY_TOTAL = "total"
    const val KEY_INDEXED = "indexed"
    const val KEY_SKIPPED = "skipped"
    const val KEY_FAILED = "failed"
    const val KEY_ERROR = "error"
    private const val CHANNEL_ID = "gallery_media_indexing"
    private const val NOTIFICATION_ID = 4103
  }

  private data class DiscoveredMedia(val uri: Uri, val mimeType: String, val modality: String)

  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    val preferredBackend = inputData.getString(KEY_BACKEND) ?: "cpu"
    val maxItems = inputData.getInt(KEY_MAX_ITEMS, 250)
    val runtime = LiteRTEmbeddingRuntime(applicationContext)
    val index = SqliteVectorIndex(applicationContext)

    try {
      setForeground(buildForegroundInfo("Preparing offline AI media index", 0, 0))
    } catch (_: Throwable) {}

    try {
      runtime.initialize(preferredBackend = preferredBackend, verifySha256 = false)
      val existingAssets = index.listIndexedAssetIds().toHashSet()
      val items = discoverDeviceMedia(maxItems)
      var processed = 0
      var indexed = 0
      var skipped = 0
      var failed = 0

      for (item in items) {
        if (isStopped) break
        if (runtime.isThermallyThrottled()) {
          // Pause briefly under severe thermal load (Galaxy S23 Ultra thermal protection)
          delay(1_500L)
        }
        processed++
        try {
          val assetId = hashUriSha256(item.uri)
          if (assetId in existingAssets) {
            skipped++
          } else {
            when (item.modality) {
              "image" -> {
                val jpeg = ImageTgaEncoder.loadBoundedJpegBytes(applicationContext, item.uri.toString())
                val vec = runtime.embedImageBytes(jpeg)
                index.upsertVector(NativeVectorProfile.image(), assetId, assetId, "image", vec)
                indexed++
              }
              "audio" -> {
                val wav = MediaAudioVideoDecoder.decodeAudioToWav16kMono(applicationContext, item.uri.toString())
                if (wav != null) {
                  val vec = runtime.embedAudioWavBytes(wav)
                  index.upsertVector(NativeVectorProfile.audio(), assetId, assetId, "audio", vec)
                  indexed++
                } else {
                  failed++
                }
              }
              "video" -> {
                val segs = MediaAudioVideoDecoder.extractVideoSegments(applicationContext, item.uri.toString(), maxSegments = 6)
                if (segs.isNotEmpty()) {
                  val agg = FloatArray(EmbeddingGemma2Contract.DIMENSIONS)
                  val segProfile = NativeVectorProfile.videoSegment()
                  for (seg in segs) {
                    val parts = buildList {
                      add(InputData.Image(seg.frameJpegBytes))
                      seg.audioWavBytes?.let { add(InputData.Audio(it)) }
                    }
                    val vec = runtime.embedMultimodal(parts)
                    for (k in agg.indices) agg[k] += vec[k]
                    index.upsertSegmentVector(
                      profile = segProfile,
                      assetId = assetId,
                      contentHash = assetId,
                      segmentId = "seg:${seg.segmentIndex}:${seg.startMs}-${seg.endMs}",
                      startMs = seg.startMs,
                      endMs = seg.endMs,
                      modality = if (seg.audioWavBytes != null) "video_av" else "video_frame",
                      vector = vec,
                    )
                  }
                  index.upsertVector(NativeVectorProfile.video(), assetId, assetId, "video", agg)
                  indexed++
                } else {
                  failed++
                }
              }
            }
            existingAssets.add(assetId)
          }
        } catch (_: Throwable) {
          failed++
        }

        if (processed % 3 == 0 || processed == items.size) {
          setProgress(
            workDataOf(
              KEY_PROCESSED to processed,
              KEY_TOTAL to items.size,
              KEY_INDEXED to indexed,
              KEY_SKIPPED to skipped,
              KEY_FAILED to failed,
            )
          )
        }
      }

      Result.success(
        workDataOf(
          KEY_PROCESSED to processed,
          KEY_TOTAL to items.size,
          KEY_INDEXED to indexed,
          KEY_SKIPPED to skipped,
          KEY_FAILED to failed,
        )
      )
    } catch (e: Throwable) {
      Result.failure(workDataOf(KEY_ERROR to (e.message ?: "Background indexing failed")))
    } finally {
      runtime.close()
      index.close()
    }
  }

  private fun discoverDeviceMedia(limit: Int): List<DiscoveredMedia> {
    val results = mutableListOf<DiscoveredMedia>()
    val queries = listOf(
      Triple(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/jpeg", "image"),
      Triple(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video/mp4", "video"),
      Triple(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio/mpeg", "audio"),
    )
    for ((collection, fallbackMime, modality) in queries) {
      if (results.size >= limit) break
      val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.MIME_TYPE)
      try {
        applicationContext.contentResolver.query(
          collection,
          projection,
          null,
          null,
          "${MediaStore.MediaColumns.DATE_MODIFIED} DESC",
        )?.use { cursor ->
          val idCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
          val mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
          while (cursor.moveToNext() && results.size < limit) {
            val id = cursor.getLong(idCol)
            val mime = if (mimeCol >= 0) cursor.getString(mimeCol) ?: fallbackMime else fallbackMime
            results.add(DiscoveredMedia(ContentUris.withAppendedId(collection, id), mime, modality))
          }
        }
      } catch (_: SecurityException) {
        // Permission not granted for this specific media collection; continue with granted collections.
      }
    }
    return results
  }

  private fun hashUriSha256(uri: Uri): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buf = ByteArray(128 * 1024)
    applicationContext.contentResolver.openInputStream(uri)?.use { stream ->
      while (true) {
        val n = stream.read(buf)
        if (n <= 0) break
        digest.update(buf, 0, n)
      }
    } ?: throw IllegalArgumentException("Unreadable URI: $uri")
    return "sha256:" + digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun buildForegroundInfo(text: String, done: Int, total: Int): ForegroundInfo {
    val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Media Indexing", NotificationManager.IMPORTANCE_LOW)
      nm.createNotificationChannel(channel)
    }
    val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
      .setContentTitle("Gallery Offline AI Indexing")
      .setContentText(text)
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setOngoing(true)
      .setProgress(total, done, total == 0)
      .build()
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      ForegroundInfo(NOTIFICATION_ID, notification)
    }
  }
}
