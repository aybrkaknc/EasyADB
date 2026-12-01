package com.aybrkaknc.easyandroid.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FileSetsTest {
    private fun set(kind: String, parent: String, vararg names: String, stored: String = "0.tar") = """
        {"format":"easyandroid-files","version":1,"kind":"$kind","appVersion":"1","createdAt":"2026-01-01T00:00:00+03:00",
        "device":{},"items":[{"parent":"$parent","names":[${names.joinToString(",") { "\"$it\"" }}],"stored":"$stored","size":3,"sha256":"ab"}]}
    """.trimIndent()

    @Test
    fun readsEveryKind() {
        val log = FileSet.parse(set("calls", "/data/data/com.android.providers.contacts/databases", "calllog.db", "calllog.db-wal"))
        assertEquals(FileSetKind.CALLS, log.kind)
        assertEquals(3, log.totalBytes)
        assertEquals(log, FileSet.parse(log.encode()))
        FileSet.parse(set("wallpaper", "/data/system/users/0", "wallpaper", "wallpaper_lock"))
        FileSet.parse(set("messages", "/data/user_de/0/com.android.providers.telephony/databases", "mmssms.db"))
    }

    @Test
    fun readsTheCountOfRecordsWhenThereIsOne() {
        val without = set("calls", "/data/data/com.android.providers.contacts/databases", "calllog.db")
        assertNull(FileSet.parse(without).count)
        val with = FileSet.parse(without.replace("\"version\":1,", "\"version\":1,\"count\":74,"))
        assertEquals(74, with.count)
        assertEquals(with, FileSet.parse(with.encode()))
    }

    @Test
    fun refusesPlacesThatAreNotTheirs() {
        val good = set("calls", "/data/data/com.android.providers.contacts/databases", "calllog.db")
        val bad = listOf(
            // Folder backups are gone, so their kinds are unknown now.
            set("media", "/storage/emulated/0", "DCIM"),
            set("folders", "/storage/emulated/0", "Download"),
            set("wallpaper", "/data/system/users/0", "packages.xml"),
            set("wallpaper", "/data/system/users/10", "wallpaper"),
            set("calls", "/data/user_de/0/com.android.providers.telephony/databases", "calllog.db"),
            set("calls", "/data/data/com.android.providers.contacts/databases", "contacts2.db"),
            set("calls", "/data/data/com.android.providers.contacts/databases"),
            set("messages", "/data/user_de/0/com.android.providers.telephony/databases", "../mmssms.db"),
            set("calls", "/data/data/com.android.providers.contacts/databases", "calllog.db", stored = "../x.tar"),
            good.replace("easyandroid-files", "other"),
            good.replace("\"version\":1", "\"version\":2"),
            good.replace(Regex("\"items\":.*"), "\"items\":[]}"),
            "[]",
        )
        for (text in bad) failsWith(ErrorCode.BACKUP_INVALID) { FileSet.parse(text) }
    }

    @Test
    fun checksArchivesOfSeveralRoots() {
        val head = "-rw-rw-rw- shell/shell 2 2026-11-23 05:05"
        val roots = setOf("calllog.db", "calllog.db-wal")
        checkArchive("$head calllog.db\n$head calllog.db-wal", roots)
        checkArchive("drwxrwxrwx shell/shell 0 2026-11-23 05:05 DCIM/\n$head DCIM/a.jpg", setOf("DCIM"))
        for (bad in listOf("$head other.db", "$head calllog.db\n$head ../calllog.db-wal", "$head calllog.db-wal2", "")) {
            failsWith(ErrorCode.BACKUP_INVALID) { checkArchive(bad, roots) }
        }
        failsWith(ErrorCode.BACKUP_INVALID) {
            checkArchive("lrwxrwxrwx shell/shell 0 2026-11-23 05:05 calllog.db -> /data/system", roots)
        }
    }

    @Test
    fun listsFileSets() {
        val good = set("calls", "/data/data/com.android.providers.contacts/databases", "calllog.db")
        val out = "@@EA F calls_20260101-000000\n$good\n\n@@EA F calls_20260101-000001\nnot json\n\n@@EA F other\nnot json\n"
        val list = BackupStore(FakeRoot("cd " to RootResult(0, out)), DEFAULT_ROOT).list()
        assertEquals("calls_20260101-000000", list.fileSets.single().id)
        assertEquals(FileSetKind.CALLS, list.fileSets.single().set.kind)
        assertEquals(listOf("calls_20260101-000001"), list.broken)
    }

    @Test
    fun backupsNeedFilesOnThePhone() {
        val root = FakeRoot("[ -e" to RootResult(1, ""))
        val engine = FileSetEngine(root, BackupStore(root, DEFAULT_ROOT), "1")
        failsWith(ErrorCode.NOT_FOUND) { engine.backup(FileSetKind.CALLS, DeviceSnapshot(), Task()) }
    }

    @Test
    fun findsTheNewestFileBackupOfAKind() {
        fun block(id: String, kind: String, parent: String, name: String, at: String) =
            "@@EA F $id\n" + set(kind, parent, name).replace("2026-01-01T00:00:00+03:00", at) + "\n\n"
        val db = "/data/data/com.android.providers.contacts/databases"
        val out = block("calls_old", "calls", db, "calllog.db", "2026-01-01T00:00:00+03:00") +
            block("calls_new", "calls", db, "calllog.db", "2026-03-01T00:00:00+03:00")
        val list = BackupStore(FakeRoot("cd " to RootResult(0, out)), DEFAULT_ROOT).list()
        assertEquals("calls_new", list.newestFileSet(FileSetKind.CALLS)?.id)
        assertNull(list.newestFileSet(FileSetKind.WALLPAPER))
    }
}
