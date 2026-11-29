package com.aybrkaknc.easyandroid.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RecordsTest {
    private fun call(number: String, date: Long) =
        mapOf<String, Any?>("_id" to date, "number" to number, "date" to date, "type" to 1L, "duration" to 5L)

    /** A phone that keeps what is added, or drops it silently when [keeps] is false. */
    private class FakeRecords(
        val backup: List<Record>,
        phone: List<Record> = emptyList(),
        private val keeps: Boolean = true,
    ) : Records {
        val rows = ArrayList(phone)
        val added = ArrayList<Record>()
        override val packageName = "app"
        override fun workspace() = "/cache/merge"
        override fun read(database: String, table: RecordTable) = backup
        override fun mms(database: String) = 2
        override fun phone(table: RecordTable): List<Record> = rows.toList()
        override fun add(table: RecordTable, record: Record) {
            added += record
            if (keeps) rows += record
        }
    }

    @Test
    fun addsOnlyWhatThePhoneLacks() {
        val records = FakeRecords(listOf(call("1", 10), call("2", 20), call("2", 20)), listOf(call("2", 20), call("3", 30)))
        val merged = RecordMerge.run(records, "db", RecordTable.CALLS, Task())
        assertEquals(2, merged.added)
        assertEquals(1, merged.held)
        assertEquals(0, merged.mms)
        // The id of the backup stays behind, and the phone keeps the call only it had.
        assertTrue(records.added.none { "_id" in it })
        assertEquals(4, records.rows.size)
    }

    @Test
    fun handlesEmptySides() {
        assertEquals(0, RecordMerge.run(FakeRecords(emptyList(), listOf(call("1", 1))), "db", RecordTable.CALLS, Task()).added)
        assertEquals(1, RecordMerge.run(FakeRecords(listOf(call("1", 1))), "db", RecordTable.CALLS, Task()).added)
    }

    @Test
    fun marksMessagesSeenAndCountsPictureMessages() {
        val message = mapOf<String, Any?>("address" to "1", "date" to 1L, "type" to 1L, "body" to "hi", "seen" to 0L)
        val records = FakeRecords(listOf(message))
        val merged = RecordMerge.run(records, "db", RecordTable.SMS, Task())
        assertEquals(1L, records.added.single()["seen"])
        assertEquals(2, merged.mms)
    }

    @Test
    fun failsWhenThePhoneDropsTheWrite() {
        val records = FakeRecords(listOf(call("1", 1)), keeps = false)
        failsWith(ErrorCode.COMMAND_FAILED) { RecordMerge.run(records, "db", RecordTable.CALLS, Task()) }
    }

    @Test
    fun countsRecordsFromTheKnownAnswersOnly() {
        val root = FakeRoot(
            "content://sms" to RootResult(0, "Row: 0 _id=2\nRow: 1 _id=1"),
            "content://mms" to RootResult(0, "No result found."),
            "content://call_log" to RootResult(0, "[ERROR] no such provider"),
        )
        assertEquals(2, PhoneCounts.of(root, FileSetKind.MESSAGES))
        assertNull(PhoneCounts.of(root, FileSetKind.CALLS))
        assertNull(PhoneCounts.of(root, FileSetKind.WALLPAPER))
        assertEquals("messages=2", PhoneCounts.report(root))
    }
}
