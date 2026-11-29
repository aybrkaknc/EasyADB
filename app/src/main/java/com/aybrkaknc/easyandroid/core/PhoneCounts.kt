package com.aybrkaknc.easyandroid.core

/** How many messages and calls the phone holds, counted through the providers with root. */
object PhoneCounts {
    private val URIS = mapOf(
        FileSetKind.MESSAGES to listOf("content://sms", "content://mms"),
        FileSetKind.CALLS to listOf("content://call_log/calls"),
    )

    /** Null for a kind that holds no records, or when a provider could not be read. */
    fun of(shell: Root, kind: FileSetKind): Int? {
        val uris = URIS[kind] ?: return null
        var total = 0
        for (uri in uris) total += rows(shell, uri) ?: return null
        return total
    }

    /** `messages=100 calls=74`, which the PC reads; a kind that could not be counted is left out. */
    fun report(shell: Root): String = URIS.keys.mapNotNull { kind ->
        of(shell, kind)?.let { "${kind.prefix}=$it" }
    }.joinToString(" ")

    private fun rows(shell: Root, uri: String): Int? {
        val result = shell.run("content query --user 0 --uri $uri --projection _id")
        if (!result.ok) return null
        val lines = result.out.trim().lines()
        // `content` also exits with 0 when it fails, so only its two known answers count.
        return when {
            lines.first().startsWith("No result found") -> 0
            lines.first().startsWith("Row:") -> lines.count { it.startsWith("Row:") }
            else -> null
        }
    }
}
