package com.readest.native_bridge

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Process

/**
 * Starts the app again in a fresh process. It runs in its own small process, so
 * the old one can end before the new window is asked for.
 */
class RestartActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        val next = intent.getParcelableExtra<Intent>(EXTRA_NEXT)
        if (next != null) {
            try {
                startActivity(next)
            } catch (e: SecurityException) {
                // Access to a file another app handed over was lost: open without it.
                packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
            }
        }
        finish()
        Process.killProcess(Process.myPid())
    }

    companion object {
        private const val EXTRA_NEXT = "next"

        /** Replace the calling process with a new one that opens [activity] again. */
        fun restart(activity: Activity) {
            val original = activity.intent
            val next = Intent(original)
                .setClass(activity, activity.javaClass)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val trampoline = Intent(activity as Context, RestartActivity::class.java)
                .putExtra(EXTRA_NEXT, next)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            // A file opened or shared from another app is readable only while a
            // window of ours holds that access, so the trampoline takes it over
            // before this process ends.
            val grant = original.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION
            if (grant != 0) {
                trampoline.clipData =
                    original.clipData ?: original.data?.let { ClipData.newRawUri(null, it) }
                trampoline.addFlags(grant)
            }
            activity.startActivity(trampoline)
            Process.killProcess(Process.myPid())
        }
    }
}
