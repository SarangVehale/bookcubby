package com.readest.native_bridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Process
import android.provider.OpenableColumns
import android.util.Log
import androidx.core.content.FileProvider
import java.io.File

/** The app's own provider for files carried over a restart. */
class RestartFileProvider : FileProvider()

/**
 * Starts the app again in a fresh process. It runs in its own small process, so
 * the old one can end before the new window is asked for.
 */
class RestartActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        val next = intent.getParcelableExtra<Intent>(EXTRA_NEXT)
        if (next != null) startActivity(next)
        finish()
        Process.killProcess(Process.myPid())
    }

    companion object {
        private const val EXTRA_NEXT = "next"
        private const val FOLDER = "restart-incoming"

        /** Replace the calling process with a new one that opens [activity] again. */
        fun restart(activity: Activity) {
            val next = carryOver(activity, activity.intent)
                .setClass(activity, activity.javaClass)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val trampoline = Intent(activity as Context, RestartActivity::class.java)
                .putExtra(EXTRA_NEXT, next)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            activity.startActivity(trampoline)
            Process.killProcess(Process.myPid())
        }

        /**
         * A file another app opens or shares with us is readable only by the
         * window that received it, and that window is about to end with its
         * process. So copy such files now and hand the new process the copies.
         */
        private fun carryOver(context: Context, original: Intent): Intent {
            val next = Intent(original)
            if (original.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION == 0) return next
            File(context.cacheDir, FOLDER).deleteRecursively()
            next.removeFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            next.clipData = null
            original.data?.let { next.setDataAndType(copy(context, it, 0), original.type) }
            @Suppress("DEPRECATION")
            when (original.action) {
                Intent.ACTION_SEND ->
                    original.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let {
                        next.putExtra(Intent.EXTRA_STREAM, copy(context, it, 0))
                    }
                Intent.ACTION_SEND_MULTIPLE ->
                    original.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris ->
                        next.putParcelableArrayListExtra(
                            Intent.EXTRA_STREAM,
                            ArrayList(uris.mapIndexedNotNull { i, uri -> copy(context, uri, i) }),
                        )
                    }
            }
            return next
        }

        /** A copy of [uri] that the app can always read, or null when it cannot be read now. */
        private fun copy(context: Context, uri: Uri, index: Int): Uri? {
            if (uri.scheme != "content") return uri
            return try {
                val name = context.contentResolver
                    .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { if (it.moveToFirst()) it.getString(0) else null }
                    ?.let { File(it).name }
                    ?.takeIf { it.isNotBlank() && it != ".." && it != "." }
                    ?: "book"
                val target = File(context.cacheDir, "$FOLDER/$index/$name")
                target.parentFile?.mkdirs()
                context.contentResolver.openInputStream(uri)!!.use { input ->
                    target.outputStream().use { input.copyTo(it) }
                }
                FileProvider.getUriForFile(context, "${context.packageName}.restartfiles", target)
            } catch (e: Exception) {
                Log.w("RestartActivity", "could not carry a file over the restart", e)
                null
            }
        }
    }
}
