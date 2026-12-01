package com.aybrkaknc.easyandroid.core

/** Device locations, replaced by tests that run without root. */
class Paths(
    val data: String = "/data/data",
    val deviceData: String = "/data/user_de/0",
    val externalData: String = "/data/media/0/Android/data",
    val obb: String = "/data/media/0/Android/obb",
    val media: String = "/data/media/0/Android/media",
)

class StoredBackup(val id: String, val manifest: Manifest)

class StoredFileSet(val id: String, val set: FileSet)

class StoredBackups(
    val backups: List<StoredBackup>,
    /** Folders that look like backups but have no valid manifest, e.g. after a crash. */
    val broken: List<String>,
    val systemSnapshots: List<String>,
    val fileSets: List<StoredFileSet> = emptyList(),
)

/** The newest saved file backup of any of [kinds], if there is one. */
fun StoredBackups.newestFileSet(vararg kinds: FileSetKind): StoredFileSet? = fileSets.firstOrNull { it.set.kind in kinds }

const val DEFAULT_ROOT = "/storage/emulated/0/EasyAndroid/Backups"

class BackupStore(private val shell: Root, root: String) {
    val root = Sh.checkPath(root)

    fun dir(id: String) = root + "/" + Sh.checkId(id)

    /** [id], or with a number added to its name when that is taken. */
    fun freeId(id: String): String {
        var free = id
        var n = 2
        while (shell.run("[ -e ${Sh.quote(dir(free))} ]").ok) free = "$id (${n++})"
        return free
    }

    fun list(): StoredBackups {
        val script = """
            cd ${Sh.quote(root)} 2>/dev/null || exit 0
            for f in * */* */apps/* */system*/system.json; do
              case "${'$'}f" in
                system_*.json|*/system.json) [ -f "${'$'}f" ] && echo "$MARK S ${'$'}f";;
                *) if [ -f "${'$'}f/$FILES_MANIFEST" ]; then echo "$MARK F ${'$'}f"; cat "${'$'}f/$FILES_MANIFEST"; echo
                   elif [ -d "${'$'}f" ]; then echo "$MARK D ${'$'}f"; cat "${'$'}f/$MANIFEST" 2>/dev/null; echo; fi;;
              esac
            done
        """.trimIndent()
        val out = shell.run(script).orThrow()
        val backups = ArrayList<StoredBackup>()
        val broken = ArrayList<String>()
        val system = ArrayList<String>()
        val fileSets = ArrayList<StoredFileSet>()
        for (block in "\n$out".split("\n$MARK ").drop(1)) {
            val name = block.substringBefore('\n').drop(2)
            if (runCatching { Sh.checkId(name) }.isFailure) continue
            if (block.startsWith("S ")) {
                system += name
                continue
            }
            if (block.startsWith("F ")) {
                // Folder backups are gone: old ones stay on the phone and are not shown.
                if (FOLDER_SET.containsMatchIn(block)) continue
                val set = runCatching { FileSet.parse(block.substringAfter('\n', "")) }.getOrNull()
                if (set != null) fileSets += StoredFileSet(name, set) else if (looksLikeBackup(name)) broken += name
                continue
            }
            val manifest = runCatching { Manifest.parse(block.substringAfter('\n', "")) }.getOrNull()
            if (manifest != null) backups += StoredBackup(name, manifest)
            else if (looksLikeBackup(name)) broken += name
        }
        backups.sortByDescending { parseTimestamp(it.manifest.createdAt)?.toInstant()?.toEpochMilli() ?: 0 }
        fileSets.sortByDescending { parseTimestamp(it.set.createdAt)?.toInstant()?.toEpochMilli() ?: 0 }
        // By the time in the name, which both kinds of names carry as digits.
        return StoredBackups(backups, broken, system.sortedByDescending { it.filter(Char::isDigit) }, fileSets)
    }

    fun readFileSet(id: String): FileSet {
        val out = shell.run("cat ${Sh.quote(dir(id) + "/" + FILES_MANIFEST)}").orThrow(ErrorCode.BACKUP_INVALID)
        return FileSet.parse(out)
    }

    fun read(id: String): Manifest {
        val out = shell.run("cat ${Sh.quote(dir(id) + "/" + MANIFEST)}").orThrow(ErrorCode.BACKUP_INVALID)
        return Manifest.parse(out)
    }

    fun readText(name: String): String = shell.run("cat ${Sh.quote(dir(name))}").orThrow(ErrorCode.NOT_FOUND)

    fun writeText(path: String, text: String) {
        shell.open("cat > ${Sh.quote(path)}").use { stream ->
            stream.stdin.use { it.write(text.toByteArray()) }
            stream.finish().orThrow()
        }
    }

    fun ensureRoot() {
        shell.run("mkdir -p ${Sh.quote(root)}").orThrow()
    }

    /** Deletes one backup folder or snapshot file. Callers must have asked the user first. */
    fun delete(id: String) {
        shell.run("rm -rf ${Sh.quote(dir(id))}").orThrow()
        // The folders above go with their last backup; rmdir keeps one that is not empty.
        var parent = id.substringBeforeLast('/', "")
        while (parent.isNotEmpty() && shell.run("rmdir ${Sh.quote(dir(parent))} 2>/dev/null").ok) {
            parent = parent.substringBeforeLast('/', "")
        }
    }

    /** Free bytes where backups are stored. */
    fun freeBytes(): Long {
        val out = shell.run("df -k ${Sh.quote(root)} | tail -n 1").orThrow()
        return parseDf(out) ?: throw AppException(ErrorCode.COMMAND_FAILED, out)
    }

    companion object {
        private const val MARK = "@@EA"
        private val FOLDER = Regex("_\\d{8}-\\d{6}(-\\d+)?$")
        private val BATCH = Regex("\\d{4}-\\d\\d-\\d\\d_\\d\\d-\\d\\d-\\d\\d( \\(\\d+\\))?")

        private val SYSTEM_FOLDER = Regex("system( \\(\\d+\\))?")
        private val FOLDER_SET = Regex("\"kind\"\\s*:\\s*\"(folders|media)\"")

        /** A folder without a manifest that a backup left behind, and not any other folder. */
        private fun looksLikeBackup(id: String): Boolean {
            val parts = id.split('/')
            if (parts.size == 1) return FOLDER.containsMatchIn(id)
            if (!BATCH.matches(parts[0])) return false
            // `apps` and `system` only hold other folders.
            return if (parts.size == 2) parts[1] != "apps" && !SYSTEM_FOLDER.matches(parts[1]) else parts[1] == "apps"
        }

        /** `Filesystem 1K-blocks Used Available Use% Mounted`; counted around the percentage column. */
        fun parseDf(line: String): Long? {
            val columns = line.trim().split(Regex("\\s+"))
            val percent = columns.indexOfFirst { it.matches(Regex("\\d+%")) }
            return columns.getOrNull(percent - 1)?.toLongOrNull()?.times(1024)
        }
    }
}
