package com.aybrkaknc.easyandroid.ui

import com.aybrkaknc.easyandroid.job.UiText
import com.aybrkaknc.easyandroid.job.ItemInfo
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aybrkaknc.easyandroid.Env
import com.aybrkaknc.easyandroid.MainViewModel
import com.aybrkaknc.easyandroid.R
import com.aybrkaknc.easyandroid.core.FileSetKind
import com.aybrkaknc.easyandroid.core.Folder
import com.aybrkaknc.easyandroid.core.Merged
import com.aybrkaknc.easyandroid.core.PhoneCounts
import com.aybrkaknc.easyandroid.core.RecordTable
import com.aybrkaknc.easyandroid.core.SuRoot
import com.aybrkaknc.easyandroid.core.StoredFileSet
import com.aybrkaknc.easyandroid.core.PcLink
import com.aybrkaknc.easyandroid.core.PcRequest
import com.aybrkaknc.easyandroid.job.Jobs
import com.aybrkaknc.easyandroid.job.pcNoteText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun FileSetKind.title(): String = stringResource(titleOf(this))

/** Folders of shared storage to pick from. Listing them takes a moment, so a spinner shows first. */
@Composable
fun FolderPickerDialog(initial: Set<String>, onDismiss: () -> Unit, onConfirm: (List<String>, Target, Boolean) -> Unit) {
    val folders by produceState<List<Folder>?>(null) {
        value = withContext(Dispatchers.IO) { runCatching { Env.files().folders() }.getOrDefault(emptyList()) }
    }
    var selected by remember { mutableStateOf(initial) }
    var target by remember { mutableStateOf(Target.PHONE) }
    var direct by remember { mutableStateOf(true) }
    ConfirmDialog(
        title = stringResource(R.string.folder_picker_title),
        confirm = stringResource(R.string.folder_picker_confirm),
        onConfirm = { onConfirm(selected.toList(), target, direct) },
        onDismiss = onDismiss,
        enabled = selected.isNotEmpty(),
    ) {
        TargetChips(target, { target = it }, Modifier.padding(bottom = 12.dp), direct = direct, onDirect = { direct = it })
        Hint(stringResource(R.string.folder_picker_hint))
        val list = folders
        when {
            list == null -> Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { CircularProgressIndicator() }
            list.isEmpty() -> Text(stringResource(R.string.folder_picker_empty))
            else -> list.forEach { folder ->
                CheckRow(folder.name, folder.name in selected, hint = formatSize(folder.bytes)) { selected = selected.toggle(folder.name) }
            }
        }
    }
}

@Composable
private fun StoredFileSet.summary(): String {
    val parts = ArrayList<String>()
    parts += formatDate(set.createdAt)
    if (set.kind == FileSetKind.MEDIA || set.kind == FileSetKind.FOLDERS) {
        parts += stringResource(R.string.fileset_folders_count, set.items.sumOf { it.names.size })
    }
    set.count?.let { parts += pluralStringResource(R.plurals.record_count, it, it) }
    parts += formatSize(set.totalBytes)
    return parts.joinToString("  ")
}

/** How many calls or messages the phone holds now; null for other kinds and while it is counted. */
@Composable
fun phoneCount(kind: FileSetKind?, key: Any?): Int? {
    val count by produceState<Int?>(null, kind, key) {
        value = kind?.let { withContext(Dispatchers.IO) { runCatching { PhoneCounts.of(SuRoot, it) }.getOrNull() } }
    }
    return count
}

/** The saved backups of [kinds] and the button that makes a new one. The first kind is the one the button backs up. */
@Composable
fun FileSetBackups(model: MainViewModel, kinds: List<FileSetKind>) {
    val stored by model.backups.collectAsStateWithLifecycle()
    var picking by remember { mutableStateOf(false) }
    var backing by remember { mutableStateOf(false) }
    var restoring by remember { mutableStateOf<StoredFileSet?>(null) }
    var deleting by remember { mutableStateOf<StoredFileSet?>(null) }
    val list = stored ?: return Loading()
    val sets = list.fileSets.filter { it.set.kind in kinds }
    val kind = kinds.first()

    val current = phoneCount(kind, stored)

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f)) {
            if (sets.isEmpty()) {
                Empty(stringResource(R.string.fileset_empty))
            } else {
                LazyColumn {
                    items(sets, key = { it.id }) { item ->
                        SettingRow(item.set.kind.title(), item.summary()) {
                            Row {
                                TextButton({ restoring = item }) { Text(stringResource(R.string.restore)) }
                                TextButton({ deleting = item }) { Text(stringResource(R.string.delete)) }
                            }
                        }
                    }
                }
            }
        }
        current?.let {
            Box(Modifier.padding(horizontal = 16.dp)) { Hint(pluralStringResource(R.plurals.record_count, it, it)) }
        }
        Button(
            { if (kind.fixed) backing = true else picking = true },
            Modifier.fillMaxWidth().padding(16.dp),
        ) { Text(stringResource(if (kind.fixed) R.string.fileset_backup else R.string.fileset_pick)) }
    }

    if (picking) {
        FolderPickerDialog(emptySet(), onDismiss = { picking = false }) { names, target, direct ->
            picking = false
            startFileBackup(model, kind, names, target, direct)
        }
    }

    if (backing) {
        FileSetBackupDialog(kind, onDismiss = { backing = false }) { target ->
            backing = false
            startFileBackup(model, kind, emptyList(), target)
        }
    }

    restoring?.let { item ->
        FileSetRestoreDialog(item, onDismiss = { restoring = null }) {
            restoring = null
            startFileRestore(model, item)
        }
    }

    deleting?.let { item ->
        ConfirmDialog(
            title = stringResource(R.string.delete_title, 1),
            confirm = stringResource(R.string.delete),
            onConfirm = {
                deleting = null
                model.run {
                    Env.store().delete(item.id)
                    model.refreshBackups()
                }
            },
            onDismiss = { deleting = null },
        ) {
            Text(stringResource(R.string.delete_warning), color = MaterialTheme.colorScheme.error)
            Hint(item.id)
        }
    }
}

/** Asks before a backup of a fixed kind starts, because a stray tap would make an empty-handed copy. */
@Composable
fun FileSetBackupDialog(kind: FileSetKind, onDismiss: () -> Unit, onConfirm: (Target) -> Unit) {
    var target by remember { mutableStateOf(Target.PHONE) }
    ConfirmDialog(
        title = stringResource(R.string.fileset_backup_title, kind.title()),
        confirm = stringResource(R.string.fileset_backup_confirm),
        onConfirm = { onConfirm(target) },
        onDismiss = onDismiss,
    ) {
        Text(stringResource(R.string.fileset_backup_text))
        TargetChips(target, { target = it }, Modifier.padding(top = 12.dp))
    }
}

@Composable
fun FileSetRestoreDialog(item: StoredFileSet, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val title = item.set.kind.title()
    val merges = item.set.kind == FileSetKind.CALLS || item.set.kind == FileSetKind.MESSAGES
    ConfirmDialog(
        title = stringResource(R.string.fileset_restore_title, title),
        confirm = stringResource(R.string.restore),
        onConfirm = onConfirm,
        onDismiss = onDismiss,
    ) {
        if (merges) {
            Text(stringResource(R.string.fileset_restore_merge))
        } else {
            Text(
                stringResource(if (item.set.kind.fixed) R.string.fileset_restore_replace else R.string.fileset_restore_files, title),
                color = MaterialTheme.colorScheme.error,
            )
        }
        when (item.set.kind) {
            FileSetKind.WALLPAPER -> Hint(stringResource(R.string.fileset_hint_wallpaper))
            FileSetKind.MESSAGES -> Hint(stringResource(R.string.fileset_hint_mms))
            else -> {}
        }
        Hint(item.id)
    }
}

/**
 * [folders] only matter for media and folder backups. On the PC, [direct] folders are streamed
 * there as they are read; anything else is backed up on the phone first and then copied.
 */
fun startFileBackup(model: MainViewModel, kind: FileSetKind, folders: List<String>, target: Target = Target.PHONE, direct: Boolean = false) {
    val engine = Env.files()
    val to = UiText(if (target == Target.PC) R.string.job_to_pc else R.string.job_to_phone)
    Jobs.start(
        Env.app, R.string.job_backup, listOf(kind), { Env.app.getString(titleOf(it)) }, after = { model.refreshBackups() },
        info = { ItemInfo(detail = to) },
        retry = { startFileBackup(model, kind, folders, target, direct) },
    ) { item, task ->
        val pc = Env.pc()
        if (target == Target.PC && direct && !kind.fixed) {
            val request = PcRequest(id = PcLink.newId(), created = 0, type = "folders", names = folders)
            pc.send(request, task).notes.map(::pcNoteText)
        } else {
            val id = engine.backup(item, folders, Env.backups().snapshot(), task)
            if (target == Target.PC) {
                pc.send(PcRequest(id = PcLink.newId(), created = 0, type = "pull", ids = listOf(id)), task)
                model.deleteOffer.value = listOf(id)
            }
            emptyList()
        }
    }
}

fun startFileRestore(model: MainViewModel, item: StoredFileSet) {
    val engine = Env.files()
    Jobs.start(
        Env.app, R.string.job_restore, listOf(item), { Env.app.getString(titleOf(it.set.kind)) },
        after = { model.refreshBackups() },
        info = { ItemInfo(createdAt = it.set.createdAt) },
        retry = { startFileRestore(model, item) },
    ) { stored, task ->
        listOfNotNull(engine.restore(stored.id, task)?.let(::mergeLine))
    }
}

private fun mergeLine(merged: Merged): UiText {
    val counts = listOf(merged.added.toString(), merged.held.toString())
    return if (merged.table == RecordTable.SMS) {
        UiText(R.string.merge_result_messages, counts + merged.mms.toString())
    } else {
        UiText(R.string.merge_result_calls, counts)
    }
}

private fun titleOf(kind: FileSetKind): Int = when (kind) {
    FileSetKind.MEDIA -> R.string.kind_media
    FileSetKind.FOLDERS -> R.string.chip_folders
    FileSetKind.WALLPAPER -> R.string.chip_wallpapers
    FileSetKind.CALLS -> R.string.chip_calls
    FileSetKind.MESSAGES -> R.string.chip_messages
}
