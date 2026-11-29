package com.aybrkaknc.easyandroid.core

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import androidx.core.net.toUri
import java.io.File
import java.util.UUID

/** Reads a backed up database with SQLite and writes to the phone through its providers. */
class AndroidRecords(private val context: Context) : Records {
    override val packageName: String get() = context.packageName

    override fun workspace(): String {
        val folder = File(context.cacheDir, "merge-${UUID.randomUUID()}")
        if (!folder.mkdirs()) throw AppException(ErrorCode.COMMAND_FAILED, folder.path)
        return folder.path
    }

    // Writable, so that SQLite can take in a write-ahead log; the file is a temporary copy.
    private fun <T> open(database: String, block: (SQLiteDatabase) -> T): T = SQLiteDatabase.openDatabase(
        database, null, SQLiteDatabase.OPEN_READWRITE or SQLiteDatabase.NO_LOCALIZED_COLLATORS,
    ).use(block)

    override fun read(database: String, table: RecordTable): List<Record> =
        open(database) { db -> db.query(table.table, null, null, null, null, null, null).use { rows(it, table.columns) } }

    override fun mms(database: String): Int = open(database) { db ->
        db.rawQuery("SELECT COUNT(*) FROM pdu", null).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

    override fun phone(table: RecordTable): List<Record> {
        val cursor = context.contentResolver.query(table.uri.toUri(), table.key.toTypedArray(), null, null, null)
            ?: throw AppException(ErrorCode.COMMAND_FAILED, table.uri)
        return cursor.use { rows(it, table.key) }
    }

    override fun add(table: RecordTable, record: Record) {
        val values = ContentValues()
        for ((column, value) in record) {
            when (value) {
                null -> values.putNull(column)
                is Long -> values.put(column, value)
                is Double -> values.put(column, value)
                is ByteArray -> values.put(column, value)
                else -> values.put(column, value.toString())
            }
        }
        context.contentResolver.insert(table.uri.toUri(), values)
            ?: throw AppException(ErrorCode.COMMAND_FAILED, table.uri)
    }

    private fun rows(cursor: Cursor, columns: List<String>): List<Record> {
        val found = columns.map { it to cursor.getColumnIndex(it) }.filter { it.second >= 0 }
        val rows = ArrayList<Record>(cursor.count)
        while (cursor.moveToNext()) {
            rows += found.associate { (column, index) ->
                column to when (cursor.getType(index)) {
                    Cursor.FIELD_TYPE_NULL -> null
                    Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(index)
                    Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(index)
                    Cursor.FIELD_TYPE_BLOB -> cursor.getBlob(index)
                    else -> cursor.getString(index)
                }
            }
        }
        return rows
    }
}
