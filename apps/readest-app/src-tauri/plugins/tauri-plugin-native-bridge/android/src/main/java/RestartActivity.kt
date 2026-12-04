package com.readest.native_bridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.Process
import android.provider.OpenableColumns
import android.util.Log
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.ProgressBar
import androidx.core.content.FileProvider
import java.io.File
import kotlin.concurrent.thread

/** The app's own provider for files carried over a restart. */
class RestartFileProvider : FileProvider()

/**
 * Starts the app again in a fresh process. It runs in its own small process, so
 * the old one can end before the new window is asked for.
 *
 * A file another app opened or shared with us is readable only by the window
 * that received it, which ends with the old process. So that process opens the
 * file, hands the open file to [RestartHandoff], and this screen copies it in
 * the background before starting the app with the copy.
 */
class RestartActivity : Activity() {
    private var next: Intent? = null
    private var ready = false
    private var visible = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        val wanted = intent.getParcelableExtra<Intent>(EXTRA_NEXT)
        if (wanted == null) {
            end()
            return
        }
        next = wanted
        val incoming = RestartHandoff.take()
        if (incoming.isEmpty()) {
            ready = true
            return
        }
        setContentView(FrameLayout(this).apply {
            addView(ProgressBar(context), FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        })
        val app = applicationContext
        val single = intent.getStringExtra(EXTRA_TARGET)
        thread {
            val copies = incoming.mapIndexed { i, item -> copy(app, item, i) }
            runOnUiThread {
                attach(wanted, single, copies.filterNotNull())
                ready = true
                launchWhenVisible()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        launchWhenVisible()
    }

    override fun onPause() {
        visible = false
        super.onPause()
    }

    // Android lets only a visible screen start another one.
    private fun launchWhenVisible() {
        val wanted = next ?: return
        if (!ready || !visible) return
        next = null
        startActivity(wanted)
        end()
    }

    private fun end() {
        finish()
        Process.killProcess(Process.myPid())
    }

    private fun attach(target: Intent, kind: String?, copies: List<Uri>) {
        if (copies.isEmpty()) return
        when (kind) {
            TARGET_DATA -> target.setDataAndType(copies.first(), target.type)
            TARGET_STREAM -> target.putExtra(Intent.EXTRA_STREAM, copies.first())
            TARGET_STREAMS -> target.putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(copies))
        }
    }

    companion object {
        private const val TAG = "RestartActivity"
        private const val EXTRA_NEXT = "next"
        private const val EXTRA_TARGET = "target"
        private const val TARGET_DATA = "data"
        private const val TARGET_STREAM = "stream"
        private const val TARGET_STREAMS = "streams"
        private const val FOLDER = "restart-incoming"

        /**
         * Remove the copies an earlier restart left behind, unless [intent] is the
         * one that brought them. A book is imported from its copy, so the copy
         * is not needed once the app has started again.
         */
        fun discardCopies(context: Context, intent: Intent?) {
            val authority = "${context.packageName}.restartfiles"
            @Suppress("DEPRECATION")
            val uris = listOfNotNull(intent?.data, intent?.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)) +
                (runCatching { intent?.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) }.getOrNull().orEmpty())
            if (uris.any { it.authority == authority }) return
            val folder = File(context.cacheDir, FOLDER)
            if (folder.exists()) thread { folder.deleteRecursively() }
        }

        /** Replace the calling process with a new one that opens [activity] again. */
        fun restart(activity: Activity) {
            val original = activity.intent
            val next = Intent(original)
                .setClass(activity, activity.javaClass)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val trampoline = Intent(activity as Context, RestartActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            if (original.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0) {
                handOver(activity, original, next)?.let { trampoline.putExtra(EXTRA_TARGET, it) }
            }
            activity.startActivity(trampoline.putExtra(EXTRA_NEXT, next))
            Process.killProcess(Process.myPid())
        }

        /**
         * Open the files [original] brought and give them to the restart process,
         * taking the now useless addresses out of [next]. Returns where the copies
         * belong, or null when there is nothing to carry.
         */
        @Suppress("DEPRECATION")
        private fun handOver(context: Context, original: Intent, next: Intent): String? {
            val (kind, uris) = when {
                original.action == Intent.ACTION_SEND ->
                    TARGET_STREAM to listOfNotNull(original.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
                original.action == Intent.ACTION_SEND_MULTIPLE ->
                    TARGET_STREAMS to original.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
                else -> TARGET_DATA to listOfNotNull(original.data)
            }
            val content = uris.filter { it.scheme == "content" }
            if (content.isEmpty()) return null
            next.removeFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            next.clipData = null
            next.removeExtra(Intent.EXTRA_STREAM)
            if (kind == TARGET_DATA) next.setDataAndType(null, original.type)

            val opened = mutableListOf<ParcelFileDescriptor>()
            return try {
                val extras = Bundle()
                for (uri in content) {
                    val file = context.contentResolver.openFileDescriptor(uri, "r") ?: continue
                    extras.putParcelable(RestartHandoff.FILE + opened.size, file)
                    extras.putString(RestartHandoff.NAME + opened.size, displayName(context, uri))
                    opened.add(file)
                }
                extras.putInt(RestartHandoff.COUNT, opened.size)
                val authority = Uri.parse("content://${context.packageName}.restarthandoff")
                context.contentResolver.call(authority, RestartHandoff.HOLD, null, extras)
                kind
            } catch (e: Exception) {
                Log.w(TAG, "could not carry a file over the restart", e)
                null
            } finally {
                opened.forEach { runCatching { it.close() } }
            }
        }

        private fun displayName(context: Context, uri: Uri): String =
            runCatching {
                context.contentResolver
                    .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { if (it.moveToFirst()) it.getString(0) else null }
            }.getOrNull()
                ?.let { File(it).name }
                ?.takeIf { it.isNotBlank() && it != ".." && it != "." }
                ?: "book"

        /** A copy of [item] that the app can always read, or null when it cannot be read. */
        private fun copy(context: Context, item: RestartHandoff.Incoming, index: Int): Uri? =
            try {
                val folder = File(context.cacheDir, FOLDER)
                if (index == 0) folder.deleteRecursively()
                val target = File(folder, "$index/${File(item.name).name}")
                target.parentFile?.mkdirs()
                ParcelFileDescriptor.AutoCloseInputStream(item.file).use { input ->
                    target.outputStream().use { input.copyTo(it) }
                }
                FileProvider.getUriForFile(context, "${context.packageName}.restartfiles", target)
            } catch (e: Exception) {
                Log.w(TAG, "could not copy a file over the restart", e)
                null
            }
    }
}
