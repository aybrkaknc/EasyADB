package com.aybrkaknc.easyandroid.core

/** One row of a call log or an SMS table, as column to value. */
typealias Record = Map<String, Any?>

/**
 * A table whose backed up rows are added to the phone. Rows with the same [key] are the same
 * record. Only [columns] are copied: ids and threads belong to the phone that holds them.
 */
enum class RecordTable(
    val table: String,
    val uri: String,
    val key: List<String>,
    val columns: List<String>,
    val permissions: List<String>,
) {
    CALLS(
        "calls", "content://call_log/calls",
        listOf("number", "date", "type", "duration"),
        listOf(
            "number", "presentation", "date", "duration", "type", "new", "is_read", "features",
            "countryiso", "geocoded_location", "subscription_component_name", "subscription_id",
        ),
        listOf("READ_CALL_LOG", "WRITE_CALL_LOG"),
    ),
    SMS(
        "sms", "content://sms",
        listOf("address", "date", "type", "body"),
        listOf(
            "address", "date", "date_sent", "protocol", "read", "status", "type", "reply_path_present",
            "subject", "body", "service_center", "locked", "sub_id", "error_code", "seen",
        ),
        listOf("READ_SMS"),
    ),
}

/** The Android side of a merge, behind an interface so that the rules can be tested without it. */
interface Records {
    val packageName: String

    /** A new empty folder that only this app can read. */
    fun workspace(): String

    /** The rows of [table] in the backed up database file. */
    fun read(database: String, table: RecordTable): List<Record>

    /** How many picture messages the backed up database holds; they are not added. */
    fun mms(database: String): Int

    /** The rows on the phone, with the key columns of [table]. */
    fun phone(table: RecordTable): List<Record>

    fun add(table: RecordTable, record: Record)
}

class Merged(val table: RecordTable, val added: Int, val held: Int, val mms: Int)

object RecordMerge {
    private fun Record.keyOf(key: List<String>) = key.map { this[it]?.toString().orEmpty() }

    /** The records of [backup] that [phone] lacks. One that the backup holds twice has to be there twice. */
    fun missing(backup: List<Record>, phone: List<Record>, key: List<String>): List<Record> {
        val left = HashMap<List<String>, Int>()
        for (record in phone) left.merge(record.keyOf(key), 1, Int::plus)
        return backup.filter { record ->
            val name = record.keyOf(key)
            val count = left[name] ?: 0
            if (count > 0) left[name] = count - 1
            count == 0
        }
    }

    /** Adds what is missing and removes nothing. Fails when the phone did not keep what was added. */
    fun run(records: Records, database: String, table: RecordTable, task: Task): Merged {
        val backup = records.read(database, table)
        val wanted = missing(backup, records.phone(table), table.key)
        for (record in wanted) {
            task.check()
            val values = record.filterKeys { it in table.columns }
            // An old message that turns up again is not news.
            records.add(table, if (table == RecordTable.SMS) values + ("seen" to 1L) else values)
        }
        // Android can drop a write without saying so.
        val lost = missing(backup, records.phone(table), table.key).size
        if (lost > 0) throw AppException(ErrorCode.COMMAND_FAILED, "$lost/${wanted.size} records were not saved")
        val mms = if (table == RecordTable.SMS) records.mms(database) else 0
        return Merged(table, wanted.size, backup.size - wanted.size, mms)
    }
}
