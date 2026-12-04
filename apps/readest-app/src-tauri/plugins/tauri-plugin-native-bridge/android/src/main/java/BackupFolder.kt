package com.readest.native_bridge

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import java.io.File

/**
 * Backups in a folder the person picked, reached through the access Android
 * granted for that folder. File paths do not work there: they need storage
 * permissions this app may not have, and some pickers have no path at all.
 * Only files with a backup's name can be written, listed or removed.
 */
object BackupFolder {
    private val NAME = Regex("^bookcubby-backup-\\d{4}-\\d{2}-\\d{2}-\\d{4}\\.zip$")
    private const val PARTIAL = ".partial"

    fun run(context: Context, treeUri: String, action: String, name: String?, sourcePath: String?): List<String> {
        val tree = Uri.parse(treeUri)
        val root = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        return when (action) {
            "list" -> children(context, tree).keys.filter { NAME.matches(it) }
            "write" -> {
                write(context, tree, root, backupName(name), source(context, sourcePath))
                emptyList()
            }
            "delete" -> {
                val wanted = backupName(name)
                children(context, tree)[wanted]?.let {
                    if (!DocumentsContract.deleteDocument(context.contentResolver, it)) {
                        throw IllegalStateException("could not remove $wanted")
                    }
                }
                emptyList()
            }
            else -> throw IllegalArgumentException("unknown action")
        }
    }

    private fun backupName(name: String?): String {
        require(name != null && NAME.matches(name)) { "not a backup name" }
        return name
    }

    /** Only a file this app made in its own cache may be copied out. */
    private fun source(context: Context, path: String?): File {
        require(path != null) { "no source" }
        val file = File(path).canonicalFile
        val allowed = listOfNotNull(context.cacheDir, context.externalCacheDir)
            .any { file.path.startsWith(it.canonicalPath + File.separator) }
        require(allowed && file.isFile) { "source is not in the cache" }
        return file
    }

    private fun children(context: Context, tree: Uri): Map<String, Uri> {
        val list = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val found = LinkedHashMap<String, Uri>()
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        )
        val cursor = context.contentResolver.query(list, columns, null, null, null)
            ?: throw IllegalStateException("folder is not available")
        cursor.use {
            while (it.moveToNext()) {
                val display = it.getString(1) ?: continue
                found[display] = DocumentsContract.buildDocumentUriUsingTree(tree, it.getString(0))
            }
        }
        return found
    }

    /** Written under a temporary name, so only a finished file carries a backup's name. */
    private fun write(context: Context, tree: Uri, root: Uri, name: String, file: File) {
        val resolver = context.contentResolver
        val existing = children(context, tree)
        existing[name + PARTIAL]?.let { DocumentsContract.deleteDocument(resolver, it) }
        val partial = DocumentsContract.createDocument(resolver, root, "application/octet-stream", name + PARTIAL)
            ?: throw IllegalStateException("could not create the file")
        try {
            val output = resolver.openOutputStream(partial, "w")
                ?: throw IllegalStateException("could not open the file")
            output.use { out -> file.inputStream().use { it.copyTo(out) } }
            existing[name]?.let { DocumentsContract.deleteDocument(resolver, it) }
            DocumentsContract.renameDocument(resolver, partial, name)
                ?: throw IllegalStateException("could not name the file")
        } catch (e: Exception) {
            try {
                DocumentsContract.deleteDocument(resolver, partial)
            } catch (ignored: Exception) {
                // The first failure is the one to report.
            }
            throw e
        }
    }
}
