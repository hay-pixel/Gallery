/*
 * Copyright 2026 Gallery Contributors
 * Portions adapted from Google AI Edge Gallery ImageUtils.kt (Copyright 2026 Google LLC)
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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.roundToInt

object ImageTgaEncoder {
  /**
   * Decodes a content/file URI into a bounded software Bitmap and encodes it as
   * JPEG bytes suitable for LiteRT-LM InputData.Image.
   */
  fun loadBoundedJpegBytes(context: Context, uriString: String, maxSide: Int = 768): ByteArray {
    val uri = Uri.parse(uriString)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    openInputStream(context, uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }

    var sampleSize = 1
    val longest = max(bounds.outWidth, bounds.outHeight)
    while (longest / sampleSize > maxSide * 2) {
      sampleSize *= 2
    }

    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val bitmap = openInputStream(context, uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: throw IllegalArgumentException("Unable to decode image from URI: $uriString")

    val scaled = scaleIfNeeded(bitmap, maxSide)
    try {
      return encodeJpeg(scaled, quality = 90)
    } finally {
      if (scaled !== bitmap) {
        scaled.recycle()
      }
      bitmap.recycle()
    }
  }

  /**
   * Encodes a Bitmap as uncompressed 32-bit BGRA top-down TGA bytes (fast path
   * adapted from Google AI Edge Gallery ImageUtils.kt).
   */
  fun encodeTga(bitmap: Bitmap): ByteArray {
    val width = bitmap.width
    val height = bitmap.height
    val pixels = IntArray(width * height)
    val isHardware =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && bitmap.config == Bitmap.Config.HARDWARE
    if (isHardware) {
      val software = bitmap.copy(Bitmap.Config.ARGB_8888, false)
        ?: throw IllegalStateException("Failed to copy hardware bitmap")
      try {
        software.getPixels(pixels, 0, width, 0, 0, width, height)
      } finally {
        software.recycle()
      }
    } else {
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
    }

    val tgaData = ByteArray(20 + width * height * 4)
    val buffer = ByteBuffer.wrap(tgaData).order(ByteOrder.LITTLE_ENDIAN)
    tgaData[0] = 2 // 2-byte alignment padding
    tgaData[2] = 2 // Uncompressed true-color
    tgaData[12] = (width and 0xFF).toByte()
    tgaData[13] = ((width shr 8) and 0xFF).toByte()
    tgaData[14] = (height and 0xFF).toByte()
    tgaData[15] = ((height shr 8) and 0xFF).toByte()
    tgaData[16] = 32
    tgaData[17] = 0x28 // Top-down, 8 alpha bits
    buffer.position(20)
    buffer.asIntBuffer().put(pixels)
    return tgaData
  }

  fun encodeJpeg(bitmap: Bitmap, quality: Int = 90): ByteArray {
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
    return out.toByteArray()
  }

  fun scaleIfNeeded(bitmap: Bitmap, maxSide: Int): Bitmap {
    val longest = max(bitmap.width, bitmap.height)
    if (longest <= maxSide) return bitmap
    val scale = maxSide.toFloat() / longest.toFloat()
    val w = max(1, (bitmap.width * scale).roundToInt())
    val h = max(1, (bitmap.height * scale).roundToInt())
    return Bitmap.createScaledBitmap(bitmap, w, h, true)
  }

  private fun openInputStream(context: Context, uri: Uri) =
    if (uri.scheme == "file" || uri.scheme.isNullOrEmpty()) {
      java.io.File(uri.path ?: uri.toString()).inputStream()
    } else {
      context.contentResolver.openInputStream(uri)
    }
}
