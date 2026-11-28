package com.aybrkaknc.easyandroid.core

import android.content.Context
import android.graphics.Bitmap
import androidx.core.graphics.drawable.toBitmap
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File

/** The icon of one app: its package, the version it belongs to and the file that holds it. */
@Serializable
data class IconEntry(
    @SerialName("package") val packageName: String,
    val version: String,
    val file: String,
    /** The name the app shows on the phone. */
    val label: String = "",
)

/**
 * Renders the launcher icon of every installed app to PNG in the mailbox folder, so that EasyADB
 * copies them instead of pulling the APKs. The folder is replaced in full each time.
 */
object IconExport {
    private const val SIZE = 96

    fun run(context: Context, shell: Root) {
        val pm = context.packageManager
        val dir = File(context.filesDir, "icons").apply { mkdirs() }
        val entries = pm.getInstalledPackages(0).mapNotNull { info ->
            runCatching {
                val file = "${info.packageName}.png"
                val icon = pm.getApplicationIcon(info.packageName).toBitmap(SIZE, SIZE)
                File(dir, file).outputStream().use { icon.compress(Bitmap.CompressFormat.PNG, 100, it) }
                val label = info.applicationInfo?.loadLabel(pm)?.toString().orEmpty()
                IconEntry(info.packageName, "${info.versionName}/${info.lastUpdateTime}", file, label)
            }.getOrNull()
        }
        File(dir, "index.json").writeText(JSON.encodeToString(ListSerializer(IconEntry.serializer()), entries))
        // Root makes the copy, so that the shell can read it. The new folder replaces the old one at once.
        val box = PcLink.BOX
        val target = Sh.quote("$box/icons")
        shell.run(
            "mkdir -p ${Sh.quote(box)} && chmod 0770 ${Sh.quote(box)} && rm -rf $target.tmp && " +
                "cp -r ${Sh.quote(dir.absolutePath)} $target.tmp && chown -R shell:shell $target.tmp && " +
                "rm -rf $target && mv $target.tmp $target",
        ).orThrow()
    }
}
