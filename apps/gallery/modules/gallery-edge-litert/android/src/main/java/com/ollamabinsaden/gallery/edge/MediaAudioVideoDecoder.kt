/*
 * Copyright 2026 Gallery Contributors
 * Portions adapted from Google AI Edge Gallery VideoAudioExtractor.kt and MediaPipe UniversalEmbedder.java
 * (Copyright 2026 Google LLC)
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
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min

data class ExtractedVideoSegment(
  val segmentIndex: Int,
  val startMs: Long,
  val endMs: Long,
  val frameJpegBytes: ByteArray,
  val audioWavBytes: ByteArray?,
)

object MediaAudioVideoDecoder {
  const val TARGET_SAMPLE_RATE = 16_000
  const val TARGET_CHANNELS = 1
  private const val MAX_AUDIO_SECONDS = 30.0

  /**
   * Decodes any Android-supported audio or video URI's audio track into 16 kHz mono 16-bit PCM WAV bytes.
   */
  fun decodeAudioToWav16kMono(
    context: Context,
    uriString: String,
    startMs: Long = 0L,
    endMs: Long? = null,
  ): ByteArray? {
    val pcm = decodePcm16kMono(context, uriString, startMs, endMs) ?: return null
    if (pcm.isEmpty()) return null
    return wrapPcm16AsWav(pcm, TARGET_SAMPLE_RATE, TARGET_CHANNELS)
  }

  /**
   * Extracts evenly spaced keyframes and optional aligned 16 kHz mono WAV audio windows from a video URI.
   */
  fun extractVideoSegments(
    context: Context,
    uriString: String,
    segmentDurationMs: Long = 4_000L,
    maxSegments: Int = 8,
    maxFrameSide: Int = 768,
  ): List<ExtractedVideoSegment> {
    val uri = Uri.parse(uriString)
    val retriever = MediaMetadataRetriever()
    try {
      if (uri.scheme == "file" || uri.scheme.isNullOrEmpty()) {
        retriever.setDataSource(uri.path ?: uriString)
      } else {
        retriever.setDataSource(context, uri)
      }
      val durationMs =
        retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
          ?: segmentDurationMs
      val safeDuration = max(durationMs, 1_000L)
      val rawCount = max(1, ((safeDuration + segmentDurationMs - 1) / segmentDurationMs).toInt())
      val segCount = min(maxSegments, rawCount)
      val windowMs = safeDuration / segCount

      val segments = mutableListOf<ExtractedVideoSegment>()
      for (i in 0 until segCount) {
        val start = i * windowMs
        val end = if (i == segCount - 1) safeDuration else (i + 1) * windowMs
        val sampleUs = ((start + end) / 2L) * 1_000L
        val rawFrame =
          retriever.getFrameAtTime(sampleUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            ?: retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            ?: continue
        val scaled = ImageTgaEncoder.scaleIfNeeded(rawFrame, maxFrameSide)
        val jpegBytes = try {
          ImageTgaEncoder.encodeJpeg(scaled, quality = 88)
        } finally {
          if (scaled !== rawFrame) scaled.recycle()
          rawFrame.recycle()
        }
        val audioWav = try {
          decodeAudioToWav16kMono(context, uriString, startMs = start, endMs = end)
        } catch (_: Throwable) {
          null
        }
        segments.add(
          ExtractedVideoSegment(
            segmentIndex = i,
            startMs = start,
            endMs = end,
            frameJpegBytes = jpegBytes,
            audioWavBytes = audioWav,
          )
        )
      }
      return segments
    } finally {
      retriever.release()
    }
  }

  private fun decodePcm16kMono(
    context: Context,
    uriString: String,
    startMs: Long,
    endMs: Long?,
  ): ShortArray? {
    val uri = Uri.parse(uriString)
    val extractor = MediaExtractor()
    try {
      if (uri.scheme == "file" || uri.scheme.isNullOrEmpty()) {
        extractor.setDataSource(uri.path ?: uriString)
      } else {
        extractor.setDataSource(context, uri, null)
      }
      var audioTrack = -1
      var format: MediaFormat? = null
      for (i in 0 until extractor.trackCount) {
        val f = extractor.getTrackFormat(i)
        val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
        if (mime.startsWith("audio/")) {
          audioTrack = i
          format = f
          break
        }
      }
      if (audioTrack < 0 || format == null) return null

      extractor.selectTrack(audioTrack)
      if (startMs > 0L) {
        extractor.seekTo(startMs * 1_000L, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
      }

      val mime = format.getString(MediaFormat.KEY_MIME) ?: return null
      var inputSampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var inputChannels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)

      val maxEndUs = ((endMs ?: ((startMs + (MAX_AUDIO_SECONDS * 1000).toLong()))) * 1_000L)
      val codec = MediaCodec.createDecoderByType(mime)
      val monoAccumulator = ShortList()
      try {
        codec.configure(format, null, null, 0)
        codec.start()
        val info = MediaCodec.BufferInfo()
        var sawInputEOS = false
        var sawOutputEOS = false

        while (!sawOutputEOS) {
          if (!sawInputEOS) {
            val inIdx = codec.dequeueInputBuffer(10_000)
            if (inIdx >= 0) {
              val inBuf = codec.getInputBuffer(inIdx)
              val sampleSize = if (inBuf != null) extractor.readSampleData(inBuf, 0) else -1
              val sampleTime = extractor.sampleTime
              if (sampleSize < 0 || sampleTime > maxEndUs) {
                codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                sawInputEOS = true
              } else {
                codec.queueInputBuffer(inIdx, 0, sampleSize, sampleTime, 0)
                extractor.advance()
              }
            }
          }
          val outIdx = codec.dequeueOutputBuffer(info, 10_000)
          when {
            outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
              val outFmt = codec.outputFormat
              if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                inputSampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
              }
              if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                inputChannels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
              }
            }
            outIdx >= 0 -> {
              val outBuf = codec.getOutputBuffer(outIdx)
              if (outBuf != null && info.size > 0 && info.presentationTimeUs >= startMs * 1_000L) {
                outBuf.position(info.offset)
                outBuf.limit(info.offset + info.size)
                val shortBuf = outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                val rawShorts = ShortArray(shortBuf.remaining())
                shortBuf.get(rawShorts)
                val frames = rawShorts.size / max(1, inputChannels)
                for (f in 0 until frames) {
                  var sum = 0
                  for (c in 0 until inputChannels) {
                    sum += rawShorts[f * inputChannels + c].toInt()
                  }
                  monoAccumulator.add((sum / max(1, inputChannels)).toShort())
                }
              }
              codec.releaseOutputBuffer(outIdx, false)
              if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                sawOutputEOS = true
              }
            }
          }
        }
      } finally {
        codec.stop()
        codec.release()
      }

      val mono = monoAccumulator.toShortArray()
      if (mono.isEmpty()) return null
      return linearResample(mono, inputSampleRate, TARGET_SAMPLE_RATE)
    } finally {
      extractor.release()
    }
  }

  private fun linearResample(input: ShortArray, srcRate: Int, dstRate: Int): ShortArray {
    if (srcRate <= 0 || srcRate == dstRate || input.size < 2) return input
    val ratio = srcRate.toDouble() / dstRate.toDouble()
    val outLen = max(1, (input.size / ratio).toInt())
    val out = ShortArray(outLen)
    for (i in 0 until outLen) {
      val srcPos = i * ratio
      val idx = srcPos.toInt()
      val frac = srcPos - idx
      val s0 = input[min(idx, input.size - 1)].toDouble()
      val s1 = input[min(idx + 1, input.size - 1)].toDouble()
      out[i] = (s0 + (s1 - s0) * frac).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
    }
    return out
  }

  /** Wraps 16-bit signed PCM samples in a standard 44-byte RIFF WAV header. */
  fun wrapPcm16AsWav(samples: ShortArray, sampleRate: Int, channels: Int): ByteArray {
    val dataSize = samples.size * 2
    val out = ByteArrayOutputStream(44 + dataSize)
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
    header.put("RIFF".toByteArray(Charsets.US_ASCII))
    header.putInt(36 + dataSize)
    header.put("WAVE".toByteArray(Charsets.US_ASCII))
    header.put("fmt ".toByteArray(Charsets.US_ASCII))
    header.putInt(16) // PCM fmt chunk size
    header.putShort(1) // AudioFormat = 1 (PCM)
    header.putShort(channels.toShort())
    header.putInt(sampleRate)
    header.putInt(sampleRate * channels * 2)
    header.putShort((channels * 2).toShort())
    header.putShort(16) // BitsPerSample
    header.put("data".toByteArray(Charsets.US_ASCII))
    header.putInt(dataSize)
    out.write(header.array())

    val pcmBuf = ByteBuffer.allocate(dataSize).order(ByteOrder.LITTLE_ENDIAN)
    for (s in samples) {
      pcmBuf.putShort(s)
    }
    out.write(pcmBuf.array())
    return out.toByteArray()
  }

  private class ShortList {
    private var data = ShortArray(4096)
    private var size = 0

    fun add(value: Short) {
      if (size == data.size) {
        data = data.copyOf(data.size * 2)
      }
      data[size++] = value
    }

    fun toShortArray(): ShortArray = data.copyOf(size)
  }
}
