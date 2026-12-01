package com.aybrkaknc.easyandroid.job

import android.content.Context
import android.os.SystemClock
import com.aybrkaknc.easyandroid.Env
import com.aybrkaknc.easyandroid.R
import com.aybrkaknc.easyandroid.TrustedPc
import com.aybrkaknc.easyandroid.core.AppException
import com.aybrkaknc.easyandroid.core.ErrorCode
import com.aybrkaknc.easyandroid.core.FileSetKind
import com.aybrkaknc.easyandroid.core.PcJob
import com.aybrkaknc.easyandroid.core.PcLink
import com.aybrkaknc.easyandroid.core.PcStatus
import com.aybrkaknc.easyandroid.core.Stage
import com.aybrkaknc.easyandroid.core.batchName
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.OffsetDateTime

/**
 * Backups that the PC asks the phone for: messages, call logs, wallpapers and system settings.
 * EasyADB leaves a job file in the shared folder and starts the app; the work is the same as when
 * the user starts it here, and how it goes is written back for the PC.
 */
object PcJobs {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** What a job of `files` may ask for. */
    private val KINDS = mapOf(
        "messages" to FileSetKind.MESSAGES,
        "calls" to FileSetKind.CALLS,
        "wallpaper" to FileSetKind.WALLPAPER,
    )

    private val lock = Mutex()

    /** [com.aybrkaknc.easyandroid.core.BATCH_PATTERN]; anything else never becomes a folder name. */
    private val BATCH = Regex("\\d{4}-\\d\\d-\\d\\d_\\d\\d-\\d\\d-\\d\\d")

    /** A PC that says nothing for this long is gone. */
    private const val SILENCE_MS = 20_000L

    /**
     * Runs the job that the PC left, if any. Returns when the job was started or refused, which is
     * after the user answered when the PC is not trusted.
     */
    suspend fun runPending(context: Context) {
        // In a scope of its own, so that closing the screen does not take the question back.
        scope.launch { lock.withLock { takePending(context) } }.join()
    }

    private suspend fun takePending(context: Context) {
        val link = Env.pc()
        val job = runCatching { link.pendingJob() }.getOrNull() ?: return
        link.takeJob()
        if (isBusy(context, job)) return
        // A backup that the PC takes by itself is only shown here, so there is nothing to allow.
        if (job.type != "watch" && Env.prefs.trustedPcs().none { it.id == job.pc && job.pc.isNotEmpty() }) {
            val stage = if (PcApproval.canNotify(context)) "approval" else "open"
            link.reportJob(PcStatus(job.id, "waiting", stage = stage))
            val answer = PcApproval.ask(context, job) { runCatching { link.cancelRequested(job.id) }.getOrDefault(false) }
            when (answer) {
                PcAnswer.REJECT -> return link.reportJob(PcStatus(job.id, "rejected"))
                PcAnswer.EXPIRED -> return link.reportJob(PcStatus(job.id, "expired"))
                PcAnswer.CANCELLED -> return link.reportJob(PcStatus(job.id, "cancelled"))
                PcAnswer.TRUST -> if (job.pc.isNotEmpty()) Env.prefs.trustPc(TrustedPc(job.pc, PcApproval.pcName(context, job)))
                PcAnswer.ONCE -> {}
            }
            // Another job may have started while the question was open.
            if (isBusy(context, job)) return
        }
        run(context, job)
    }

    /** One job at a time: the PC is told when this phone is busy. */
    private fun isBusy(context: Context, job: PcJob): Boolean {
        if (Jobs.state.value?.finished != false) return false
        Env.pc().reportJob(PcStatus(job.id, "failed", error = context.getString(R.string.pc_job_busy)))
        return true
    }

    /**
     * Follows files that the PC sends. The PC copies them itself; this only shows how far it is and
     * lets the user stop it.
     */
    private fun receive(context: Context, job: PcJob) {
        val link = Env.pc()
        if (job.names.isEmpty()) return refuse(job, job.type)
        link.reportJob(PcStatus(job.id, "running"))
        var beat = -1L
        var heard = SystemClock.elapsedRealtime()
        val from = UiText(R.string.receive_target, listOf(job.target, PcApproval.pcName(context, job)))
        Jobs.start(
            context, R.string.job_receive, job.names.indices.toList(), { job.names[it] },
            info = { ItemInfo(detail = from, remote = true, folder = job.target) },
            after = {
                val state = Jobs.state.value
                val status = when {
                    state?.cancelled == true -> "cancelled"
                    state?.results.orEmpty().any { it.kind == ResultKind.FAILED } -> "failed"
                    else -> "done"
                }
                runCatching { link.reportJob(PcStatus(job.id, status)) }
            },
        ) { index, task ->
            while (true) {
                task.check()
                val progress = link.progress(job.id)
                val now = SystemClock.elapsedRealtime()
                if (progress != null && progress.beat != beat) {
                    beat = progress.beat
                    heard = now
                }
                when (receiveStep(progress, index)) {
                    ReceiveStep.ARRIVED -> break
                    ReceiveStep.CANCELLED -> throw AppException(ErrorCode.CANCELLED)
                    ReceiveStep.STOPPED -> throw AppException(ErrorCode.PC_STOPPED)
                    ReceiveStep.RUNNING -> progress?.let { task.progress(Stage.TRANSFER, it.done, it.total) }
                    ReceiveStep.WAITING -> Unit
                }
                if (now - heard > SILENCE_MS) throw AppException(ErrorCode.PC_LOST)
                Thread.sleep(500)
            }
            emptyList()
        }
    }

    /**
     * Shows a backup that the PC takes. The PC does the work; this only follows it and lets the
     * user leave an app out or stop it.
     */
    private fun watch(context: Context, job: PcJob) {
        val link = Env.pc()
        if (job.names.isEmpty()) return refuse(job, job.type)
        val parts = job.parts.map(PcLink::stageOf)
        val apps = job.packages.size == job.names.size
        val names = job.names.indices.map { if (apps) appLabel(context, job.packages[it]) else job.names[it] }
        link.reportJob(PcStatus(job.id, "running"))
        var beat = -1L
        var heard = SystemClock.elapsedRealtime()
        Jobs.start(
            context, R.string.job_backup, names.indices.toList(), { names[it] },
            info = {
                ItemInfo(
                    detail = UiText(R.string.job_to_pc), packageName = job.packages.getOrNull(it), parts = parts,
                    remote = true, skippable = apps,
                )
            },
            after = {
                val status = if (Jobs.state.value?.cancelled == true) "cancelled" else "done"
                runCatching { link.reportJob(PcStatus(job.id, status)) }
            },
        ) { index, task ->
            var skipAsked = false
            var notes = emptyList<UiText>()
            while (true) {
                if (task.cancelled()) throw AppException(ErrorCode.CANCELLED)
                if (apps && task.skipRequested() && !skipAsked) {
                    link.skip(job.id, job.packages[index])
                    skipAsked = true
                }
                val progress = link.progress(job.id)
                val now = SystemClock.elapsedRealtime()
                if (progress != null && progress.beat != beat) {
                    beat = progress.beat
                    heard = now
                }
                when (watchStep(progress, index)) {
                    WatchStep.DONE -> break
                    WatchStep.WARNING -> {
                        notes = listOf(pcNoteText("data_skipped"))
                        break
                    }
                    WatchStep.SKIPPED -> throw AppException(ErrorCode.SKIPPED)
                    WatchStep.FAILED -> throw AppException(ErrorCode.PC_FAILED)
                    WatchStep.CANCELLED -> throw AppException(ErrorCode.CANCELLED)
                    WatchStep.STOPPED -> throw AppException(ErrorCode.PC_STOPPED)
                    WatchStep.RUNNING -> progress?.takeIf { it.stage.isNotEmpty() }
                        ?.let { task.progress(PcLink.stageOf(it.stage), it.done, it.total) }
                    WatchStep.WAITING -> Unit
                }
                if (now - heard > SILENCE_MS) throw AppException(ErrorCode.PC_LOST)
                Thread.sleep(500)
            }
            notes
        }
    }

    private fun appLabel(context: Context, packageName: String): String = runCatching {
        val manager = context.packageManager
        manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString()
    }.getOrDefault(packageName)

    private fun run(context: Context, job: PcJob) {
        if (job.type == "receive") return receive(context, job)
        if (job.type == "watch") return watch(context, job)
        val link = Env.pc()
        val items: List<Item> = when (job.type) {
            "files" -> job.kinds.map { name -> KINDS[name]?.let(Item::Files) ?: return refuse(job, name) }
            "system" -> listOf(Item.System)
            else -> return refuse(job, job.type)
        }
        if (items.isEmpty()) return refuse(job, "")
        // The ids of the backups made, which the PC copies when this job is done.
        val made = ArrayList<String>()
        // Both jobs of one press on the PC go into the folder it names.
        val folder = job.batch.takeIf(BATCH::matches) ?: batchName(OffsetDateTime.now())
        link.reportJob(PcStatus(job.id, "running", stage = "prepare"))
        Jobs.start(
            context, R.string.job_backup, items, { it.label(context) },
            info = { ItemInfo(detail = UiText(R.string.job_to_pc)) },
            after = {
                val state = Jobs.state.value
                val failed = state?.results.orEmpty().filter { it.kind == ResultKind.FAILED }
                val status = if (state?.cancelling == true) {
                    PcStatus(job.id, "cancelled")
                } else if (failed.isEmpty() && made.size == items.size) {
                    PcStatus(job.id, "done", notes = made.toList())
                } else {
                    val cause = failed.firstOrNull()?.lines?.firstOrNull()?.resolve(context)
                    PcStatus(job.id, "failed", error = cause ?: errorTextFor(ErrorCode.CANCELLED, context))
                }
                runCatching { link.reportJob(status) }
            },
        ) { item, task ->
            when (item) {
                is Item.Files -> made += "id:" + Env.files().backup(item.kind, Env.backups().snapshot(), task, batch = folder)
                Item.System -> {
                    task.progress(Stage.SETTINGS)
                    val system = Env.system()
                    made += "system:" + system.save(system.available(wifi = false), Env.backups().snapshot(), batch = folder)
                }
            }
            emptyList()
        }
        // Keeps the PC informed, and lets it cancel.
        scope.launch {
            while (true) {
                val state = Jobs.state.value ?: break
                if (state.finished) break
                runCatching {
                    link.reportJob(
                        PcStatus(job.id, "running", stage = state.stage.name.lowercase(), item = state.item, done = state.done, total = state.size),
                    )
                    if (link.cancelRequested(job.id)) Jobs.cancel()
                }
                delay(1000)
            }
        }
    }

    private fun refuse(job: PcJob, what: String) {
        Env.pc().reportJob(PcStatus(job.id, "failed", error = "unsupported: $what"))
    }

    private fun errorTextFor(code: ErrorCode, context: Context): String =
        errorText(AppException(code)).resolve(context)

    private sealed interface Item {
        fun label(context: Context): String

        class Files(val kind: FileSetKind) : Item {
            override fun label(context: Context) = context.getString(
                when (kind) {
                    FileSetKind.MESSAGES -> R.string.chip_messages
                    FileSetKind.CALLS -> R.string.chip_calls
                    FileSetKind.WALLPAPER -> R.string.chip_wallpapers
                },
            )
        }

        data object System : Item {
            override fun label(context: Context) = context.getString(R.string.tab_system)
        }
    }
}
