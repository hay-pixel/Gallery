/*
 * Copyright 2026 Gallery Contributors
 * Portions adapted from Google AI Edge Gallery DownloadWorker.kt (Copyright 2026 Google LLC)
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
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Resumable WorkManager downloader with strict SHA-256 verification and atomic commit.
 */
class ModelDownloadWorker(
  appContext: Context,
  params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

  companion object {
    const val WORK_NAME = "gallery_edge_model_download"
    const val KEY_URL = "url"
    const val KEY_DEST_PATH = "dest_path"
    const val KEY_EXPECTED_SHA256 = "expected_sha256"
    const val KEY_EXPECTED_BYTES = "expected_bytes"
    const val KEY_RECEIVED_BYTES = "received_bytes"
    const val KEY_TOTAL_BYTES = "total_bytes"
    const val KEY_STATE = "state"
    const val KEY_ERROR = "error"
    private const val CHANNEL_ID = "gallery_model_download"
    private const val NOTIFICATION_ID = 4102
  }

  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    val urlStr = inputData.getString(KEY_URL) ?: EmbeddingGemma2Contract.DOWNLOAD_URL
    val destPath = inputData.getString(KEY_DEST_PATH)
      ?: LiteRTEmbeddingRuntime(applicationContext).getDefaultModelFile().absolutePath
    val expectedSha = inputData.getString(KEY_EXPECTED_SHA256) ?: EmbeddingGemma2Contract.EXPECTED_SHA256
    val expectedBytes = inputData.getLong(KEY_EXPECTED_BYTES, EmbeddingGemma2Contract.EXPECTED_BYTES)

    val destFile = File(destPath)
    destFile.parentFile?.mkdirs()
    val tmpFile = File("$destPath.tmp")

    try {
      setForeground(buildForegroundInfo("Downloading EmbeddingGemma 2 (485 MB)", 0))
    } catch (_: Throwable) {
      // Foreground promotion may be restricted on some API levels; continue gracefully.
    }

    var connection: HttpURLConnection? = null
    try {
      val existingBytes = if (tmpFile.exists()) tmpFile.length() else 0L
      connection = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        connectTimeout = 20_000
        readTimeout = 30_000
        if (existingBytes > 0L) {
          setRequestProperty("Range", "bytes=$existingBytes-")
        }
      }
      val code = connection.responseCode
      val resuming = code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0L
      if (!resuming && code != HttpURLConnection.HTTP_OK) {
        return@withContext Result.failure(workDataOf(KEY_ERROR to "HTTP $code downloading model"))
      }

      val contentLength = connection.contentLengthLong
      val totalBytes = when {
        resuming && contentLength > 0 -> existingBytes + contentLength
        contentLength > 0 -> contentLength
        else -> expectedBytes
      }

      var received = if (resuming) existingBytes else 0L
      var lastEmitMs = 0L
      connection.inputStream.use { input ->
        FileOutputStream(tmpFile, resuming).use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            if (isStopped) {
              return@withContext Result.failure(workDataOf(KEY_ERROR to "Download cancelled"))
            }
            val read = input.read(buffer)
            if (read == -1) break
            output.write(buffer, 0, read)
            received += read
            val now = System.currentTimeMillis()
            if (now - lastEmitMs >= 250L) {
              lastEmitMs = now
              setProgress(
                workDataOf(
                  KEY_STATE to "downloading",
                  KEY_RECEIVED_BYTES to received,
                  KEY_TOTAL_BYTES to totalBytes,
                )
              )
            }
          }
        }
      }

      setProgress(
        workDataOf(
          KEY_STATE to "verifying",
          KEY_RECEIVED_BYTES to received,
          KEY_TOTAL_BYTES to totalBytes,
        )
      )

      val actualSha = computeSha256(tmpFile)
      if (!actualSha.equals(expectedSha, ignoreCase = true)) {
        tmpFile.delete()
        return@withContext Result.failure(
          workDataOf(KEY_ERROR to "SHA-256 verification failed: got $actualSha")
        )
      }

      if (destFile.exists()) destFile.delete()
      check(tmpFile.renameTo(destFile)) { "Failed to commit verified model file" }

      Result.success(
        workDataOf(
          KEY_STATE to "verified",
          KEY_DEST_PATH to destFile.absolutePath,
          KEY_RECEIVED_BYTES to destFile.length(),
          KEY_TOTAL_BYTES to destFile.length(),
        )
      )
    } catch (e: Throwable) {
      Result.failure(workDataOf(KEY_ERROR to (e.message ?: "Model download failed")))
    } finally {
      connection?.disconnect()
    }
  }

  private fun computeSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buf = ByteArray(1024 * 1024)
    FileInputStream(file).use { input ->
      while (true) {
        val n = input.read(buf)
        if (n <= 0) break
        digest.update(buf, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun buildForegroundInfo(text: String, progressPct: Int): ForegroundInfo {
    val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Model Downloads", NotificationManager.IMPORTANCE_LOW)
      nm.createNotificationChannel(channel)
    }
    val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
      .setContentTitle("Gallery AI Model")
      .setContentText(text)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setOngoing(true)
      .setProgress(100, progressPct, progressPct == 0)
      .build()
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      ForegroundInfo(NOTIFICATION_ID, notification)
    }
  }
}
