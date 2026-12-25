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

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.time.Instant
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

data class NativeVectorProfile(
  val featureType: String,
  val modelId: String = EmbeddingGemma2Contract.MODEL_ID,
  val modelVersion: String = EmbeddingGemma2Contract.MODEL_VERSION,
  val extractorRevision: String,
  val dimensions: Int = EmbeddingGemma2Contract.DIMENSIONS,
) {
  val partitionKey: String by lazy {
    val canonical = "$featureType|$modelId|$modelVersion|$extractorRevision|$dimensions|cosine|l2:true"
    val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
    digest.joinToString("") { "%02x".format(it) }
  }

  val indexId: String get() = "visual-index:sha256:$partitionKey"

  companion object {
    fun image() = NativeVectorProfile(
      featureType = "image_embedding",
      extractorRevision = EmbeddingGemma2Contract.IMAGE_EXTRACTOR_REV,
    )

    fun audio() = NativeVectorProfile(
      featureType = "audio_embedding",
      extractorRevision = EmbeddingGemma2Contract.AUDIO_EXTRACTOR_REV,
    )

    fun video() = NativeVectorProfile(
      featureType = "video_embedding",
      extractorRevision = EmbeddingGemma2Contract.VIDEO_EXTRACTOR_REV,
    )

    fun videoSegment() = NativeVectorProfile(
      featureType = "frame_embedding",
      extractorRevision = EmbeddingGemma2Contract.VIDEO_SEGMENT_EXTRACTOR_REV,
    )
  }
}

data class VectorHit(
  val assetId: String,
  val contentHash: String,
  val modality: String,
  val score: Float,
  val indexId: String,
  val segmentId: String? = null,
  val startMs: Long? = null,
  val endMs: Long? = null,
)

/**
 * Persistent on-device SQLite vector index storing version-partitioned float32
 * embeddings anchored to canonical SHA-256 asset identities.
 */
class SqliteVectorIndex(context: Context, dbName: String = "gallery_edge_vectors_v1.sqlite3") :
  SQLiteOpenHelper(context.applicationContext, dbName, null, SCHEMA_VERSION) {

  companion object {
    private const val SCHEMA_VERSION = 1
  }

  override fun onConfigure(db: SQLiteDatabase) {
    super.onConfigure(db)
    db.setForeignKeyConstraintsEnabled(true)
    db.enableWriteAheadLogging()
  }

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS profiles (
        partition_key TEXT PRIMARY KEY,
        feature_type TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        extractor_revision TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )
      """.trimIndent()
    )
    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS vectors (
        partition_key TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        modality TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        vector_blob BLOB NOT NULL,
        vector_norm REAL NOT NULL,
        stale INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (partition_key, asset_id),
        FOREIGN KEY (partition_key) REFERENCES profiles(partition_key) ON DELETE CASCADE
      )
      """.trimIndent()
    )
    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS segment_vectors (
        partition_key TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        modality TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        vector_blob BLOB NOT NULL,
        vector_norm REAL NOT NULL,
        stale INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (partition_key, asset_id, segment_id),
        FOREIGN KEY (partition_key) REFERENCES profiles(partition_key) ON DELETE CASCADE
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_vectors_active ON vectors(partition_key, stale)")
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_segments_active ON segment_vectors(partition_key, stale)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    onCreate(db)
  }

  private fun ensureProfile(db: SQLiteDatabase, profile: NativeVectorProfile) {
    val now = Instant.now().toString()
    val values = ContentValues().apply {
      put("partition_key", profile.partitionKey)
      put("feature_type", profile.featureType)
      put("model_id", profile.modelId)
      put("model_version", profile.modelVersion)
      put("extractor_revision", profile.extractorRevision)
      put("dimensions", profile.dimensions)
      put("updated_at", now)
    }
    db.insertWithOnConflict("profiles", null, values, SQLiteDatabase.CONFLICT_IGNORE)
  }

  fun upsertVector(
    profile: NativeVectorProfile,
    assetId: String,
    contentHash: String,
    modality: String,
    vector: FloatArray,
  ) {
    require(assetId == contentHash && assetId.startsWith("sha256:")) {
      "Canonical asset_id must equal sha256 content_hash"
    }
    require(vector.size == profile.dimensions) { "Vector dimension mismatch" }
    val blob = encodeFloat32(vector)
    val norm = computeNorm(vector)
    val db = writableDatabase
    db.beginTransaction()
    try {
      ensureProfile(db, profile)
      val values = ContentValues().apply {
        put("partition_key", profile.partitionKey)
        put("asset_id", assetId)
        put("content_hash", contentHash)
        put("modality", modality)
        put("indexed_at", Instant.now().toString())
        put("vector_blob", blob)
        put("vector_norm", norm)
        put("stale", 0)
      }
      db.insertWithOnConflict("vectors", null, values, SQLiteDatabase.CONFLICT_REPLACE)
      db.execSQL(
        "UPDATE profiles SET revision = revision + 1, updated_at = ? WHERE partition_key = ?",
        arrayOf(Instant.now().toString(), profile.partitionKey),
      )
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun upsertSegmentVector(
    profile: NativeVectorProfile,
    assetId: String,
    contentHash: String,
    segmentId: String,
    startMs: Long,
    endMs: Long,
    modality: String,
    vector: FloatArray,
  ) {
    require(assetId == contentHash && assetId.startsWith("sha256:"))
    val blob = encodeFloat32(vector)
    val norm = computeNorm(vector)
    val db = writableDatabase
    db.beginTransaction()
    try {
      ensureProfile(db, profile)
      val values = ContentValues().apply {
        put("partition_key", profile.partitionKey)
        put("asset_id", assetId)
        put("segment_id", segmentId)
        put("content_hash", contentHash)
        put("start_ms", startMs)
        put("end_ms", endMs)
        put("modality", modality)
        put("indexed_at", Instant.now().toString())
        put("vector_blob", blob)
        put("vector_norm", norm)
        put("stale", 0)
      }
      db.insertWithOnConflict("segment_vectors", null, values, SQLiteDatabase.CONFLICT_REPLACE)
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  fun searchCrossModal(
    queryVector: FloatArray,
    modalities: Set<String> = setOf("image", "audio", "video"),
    limit: Int = 20,
  ): List<VectorHit> {
    val normQ = l2Unit(queryVector)
    val bestByAsset = LinkedHashMap<String, VectorHit>()

    val profiles = buildList {
      if ("image" in modalities) add(NativeVectorProfile.image())
      if ("audio" in modalities) add(NativeVectorProfile.audio())
      if ("video" in modalities) add(NativeVectorProfile.video())
    }

    val db = readableDatabase
    for (profile in profiles) {
      db.rawQuery(
        "SELECT asset_id, content_hash, modality, vector_blob, vector_norm FROM vectors WHERE partition_key = ? AND stale = 0",
        arrayOf(profile.partitionKey),
      ).use { cursor ->
        while (cursor.moveToNext()) {
          val aid = cursor.getString(0)
          val hash = cursor.getString(1)
          val mod = cursor.getString(2)
          val vec = decodeFloat32(cursor.getBlob(3), profile.dimensions)
          val vNorm = cursor.getDouble(4).toFloat()
          val score = dotCosine(normQ, vec, vNorm)
          val candidate = VectorHit(aid, hash, mod, score, profile.indexId)
          val prev = bestByAsset[aid]
          if (prev == null || candidate.score > prev.score) {
            bestByAsset[aid] = candidate
          }
        }
      }
    }

    if ("video" in modalities) {
      val segProfile = NativeVectorProfile.videoSegment()
      db.rawQuery(
        "SELECT asset_id, content_hash, segment_id, start_ms, end_ms, modality, vector_blob, vector_norm FROM segment_vectors WHERE partition_key = ? AND stale = 0",
        arrayOf(segProfile.partitionKey),
      ).use { cursor ->
        while (cursor.moveToNext()) {
          val aid = cursor.getString(0)
          val hash = cursor.getString(1)
          val segId = cursor.getString(2)
          val startMs = cursor.getLong(3)
          val endMs = cursor.getLong(4)
          val vec = decodeFloat32(cursor.getBlob(6), segProfile.dimensions)
          val vNorm = cursor.getDouble(7).toFloat()
          val score = dotCosine(normQ, vec, vNorm)
          val candidate = VectorHit(aid, hash, "video", score, segProfile.indexId, segId, startMs, endMs)
          val prev = bestByAsset[aid]
          if (prev == null || candidate.score > prev.score || (prev.startMs == null && candidate.score >= prev.score - 1e-5f)) {
            bestByAsset[aid] = candidate
          }
        }
      }
    }

    return bestByAsset.values
      .sortedWith(compareByDescending<VectorHit> { it.score }.thenBy { it.assetId })
      .take(max(1, limit))
  }

  fun findSimilarToAsset(
    seedAssetId: String,
    profile: NativeVectorProfile = NativeVectorProfile.image(),
    limit: Int = 20,
  ): List<VectorHit> {
    val db = readableDatabase
    var seedVec: FloatArray? = null
    db.rawQuery(
      "SELECT vector_blob FROM vectors WHERE partition_key = ? AND asset_id = ? AND stale = 0",
      arrayOf(profile.partitionKey, seedAssetId),
    ).use { cursor ->
      if (cursor.moveToFirst()) {
        seedVec = decodeFloat32(cursor.getBlob(0), profile.dimensions)
      }
    }
    val query = seedVec ?: return emptyList()
    val unitQuery = l2Unit(query)
    val hits = mutableListOf<VectorHit>()
    db.rawQuery(
      "SELECT asset_id, content_hash, modality, vector_blob, vector_norm FROM vectors WHERE partition_key = ? AND stale = 0 AND asset_id != ?",
      arrayOf(profile.partitionKey, seedAssetId),
    ).use { cursor ->
      while (cursor.moveToNext()) {
        val aid = cursor.getString(0)
        val hash = cursor.getString(1)
        val mod = cursor.getString(2)
        val vec = decodeFloat32(cursor.getBlob(3), profile.dimensions)
        val vNorm = cursor.getDouble(4).toFloat()
        val score = dotCosine(unitQuery, vec, vNorm)
        hits.add(VectorHit(aid, hash, mod, score, profile.indexId))
      }
    }
    return hits.sortedWith(compareByDescending<VectorHit> { it.score }.thenBy { it.assetId }).take(limit)
  }

  fun getStats(): Map<String, Any> {
    val db = readableDatabase
    fun count(table: String, where: String = "stale = 0"): Int {
      db.rawQuery("SELECT COUNT(*) FROM $table WHERE $where", null).use { c ->
        return if (c.moveToFirst()) c.getInt(0) else 0
      }
    }
    val imageCount = count("vectors", "stale = 0 AND modality = 'image'")
    val audioCount = count("vectors", "stale = 0 AND modality = 'audio'")
    val videoCount = count("vectors", "stale = 0 AND modality = 'video'")
    val segmentCount = count("segment_vectors", "stale = 0")
    val staleCount = count("vectors", "stale = 1")
    return mapOf(
      "imageVectors" to imageCount,
      "audioVectors" to audioCount,
      "videoVectors" to videoCount,
      "videoSegments" to segmentCount,
      "totalVectors" to (imageCount + audioCount + videoCount),
      "staleVectors" to staleCount,
      "modelId" to EmbeddingGemma2Contract.MODEL_ID,
      "modelVersion" to EmbeddingGemma2Contract.MODEL_VERSION,
      "dimensions" to EmbeddingGemma2Contract.DIMENSIONS,
    )
  }

  fun listIndexedAssetIds(): List<String> {
    val ids = mutableListOf<String>()
    readableDatabase.rawQuery("SELECT DISTINCT asset_id FROM vectors WHERE stale = 0 ORDER BY asset_id", null).use { c ->
      while (c.moveToNext()) ids.add(c.getString(0))
    }
    return ids
  }

  private fun encodeFloat32(vec: FloatArray): ByteArray {
    val buf = ByteBuffer.allocate(vec.size * 4).order(ByteOrder.LITTLE_ENDIAN)
    for (v in vec) buf.putFloat(v)
    return buf.array()
  }

  private fun decodeFloat32(bytes: ByteArray, dims: Int): FloatArray {
    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    return FloatArray(dims) { buf.float }
  }

  private fun computeNorm(vec: FloatArray): Double {
    var sum = 0.0
    for (v in vec) sum += (v * v).toDouble()
    return sqrt(sum)
  }

  private fun l2Unit(vec: FloatArray): FloatArray {
    val n = computeNorm(vec).toFloat()
    return if (n > 0f) FloatArray(vec.size) { vec[it] / n } else vec
  }

  private fun dotCosine(unitA: FloatArray, b: FloatArray, normB: Float): Float {
    if (normB <= 0f) return 0f
    var dot = 0.0
    for (i in unitA.indices) dot += (unitA[i] * b[i]).toDouble()
    val cos = (dot / normB.toDouble()).toFloat()
    return min(1f, max(-1f, cos))
  }
}
