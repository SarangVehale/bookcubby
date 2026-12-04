package com.readest.native_bridge

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor

/**
 * Takes over files that are already open from the app's main process, which is
 * about to end. An open file stays readable here after that process, and the
 * permission it was given for the file, are gone. Lives in the restart process.
 */
class RestartHandoff : ContentProvider() {
    class Incoming(val name: String, val file: ParcelFileDescriptor)

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        if (method != HOLD || extras == null) return null
        val held = (0 until extras.getInt(COUNT)).mapNotNull { i ->
            @Suppress("DEPRECATION")
            val file = extras.getParcelable<ParcelFileDescriptor>(FILE + i) ?: return@mapNotNull null
            Incoming(extras.getString(NAME + i) ?: "book", file)
        }
        synchronized(files) {
            files.clear()
            files.addAll(held)
        }
        return Bundle().apply { putInt(COUNT, held.size) }
    }

    override fun onCreate() = true
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0

    companion object {
        const val HOLD = "hold"
        const val COUNT = "count"
        const val NAME = "name"
        const val FILE = "file"
        private val files = mutableListOf<Incoming>()

        fun take(): List<Incoming> = synchronized(files) { files.toList().also { files.clear() } }
    }
}
