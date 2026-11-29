package com.aybrkaknc.easyandroid.job

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.aybrkaknc.easyandroid.core.PhoneCounts
import com.aybrkaknc.easyandroid.core.SuRoot
import kotlin.concurrent.thread

/**
 * Tells the PC how many messages and calls the phone holds, as the result of the broadcast it
 * sends with root. Not exported, so only root, the system and this app can ask.
 */
class CountReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        thread {
            pending.resultData = runCatching { PhoneCounts.report(SuRoot) }.getOrDefault("")
            pending.finish()
        }
    }
}
