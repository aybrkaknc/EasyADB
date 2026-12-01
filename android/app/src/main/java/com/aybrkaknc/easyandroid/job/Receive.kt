package com.aybrkaknc.easyandroid.job

import com.aybrkaknc.easyandroid.core.PcProgress

/** Where the item at one place of an incoming transfer stands. */
enum class ReceiveStep { WAITING, RUNNING, ARRIVED, CANCELLED, STOPPED }

/** Reads what the PC last said for the item at [index]. */
fun receiveStep(progress: PcProgress?, index: Int): ReceiveStep = when {
    progress == null -> ReceiveStep.WAITING
    progress.index > index || progress.state == "done" -> ReceiveStep.ARRIVED
    progress.state == "cancelled" -> ReceiveStep.CANCELLED
    progress.state == "failed" -> ReceiveStep.STOPPED
    progress.index == index -> ReceiveStep.RUNNING
    else -> ReceiveStep.WAITING
}

enum class WatchStep { WAITING, RUNNING, DONE, WARNING, SKIPPED, FAILED, CANCELLED, STOPPED }

/** What the PC's last report means for the item at [index] of a backup that it takes. */
fun watchStep(progress: PcProgress?, index: Int): WatchStep = when {
    progress == null -> WatchStep.WAITING
    index < progress.results.size -> when (progress.results[index]) {
        "done" -> WatchStep.DONE
        "warning" -> WatchStep.WARNING
        "skipped" -> WatchStep.SKIPPED
        else -> WatchStep.FAILED
    }
    progress.state == "cancelled" -> WatchStep.CANCELLED
    progress.state != "running" -> WatchStep.STOPPED
    progress.index == index -> WatchStep.RUNNING
    else -> WatchStep.WAITING
}
