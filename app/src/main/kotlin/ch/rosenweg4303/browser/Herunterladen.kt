// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import android.widget.Toast
import androidx.annotation.RequiresApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.mozilla.geckoview.WebResponse
import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * Downloads nach "Download" (ab Android 10 ueber MediaStore, ohne Recht). Auf geteilten Telefonen
 * loescht Sitzung.wischen sie beim Abmelden wieder (sie gehoeren zur Sitzung der Person).
 */
object Herunterladen {
    fun speichern(a: Activity, antwort: WebResponse) {
        val body = antwort.body ?: return
        val kopf = antwort.headers.mapKeys { it.key.lowercase() }
        val typ = kopf["content-type"]?.substringBefore(';')?.trim()
        val name = URLUtil.guessFileName(antwort.uri, kopf["content-disposition"], typ)
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
        speichern(a, body, name, typ)
    }

    fun speichern(a: Activity, body: InputStream, name: String, typ: String?) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            a.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            body.close()
            a.requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), Rechte.ANDROID_RECHTE + 1)
            return
        }
        Toast.makeText(a, a.getString(R.string.download_laeuft, name), Toast.LENGTH_SHORT).show()
        val app = a.app
        app.bereich.launch {
            val fehler = withContext(Dispatchers.IO) {
                try {
                    val mime = typ ?: MimeTypeMap.getSingleton()
                        .getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
                    val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        mediaStore(app, body, name, mime)
                    } else {
                        alt(body, name)
                    }
                    app.sitzung.downloadMerken(uri)
                    null
                } catch (e: IOException) {
                    e.message ?: e.javaClass.simpleName
                } finally {
                    body.close()
                }
            }
            Toast.makeText(
                app,
                if (fehler == null) app.getString(R.string.download_fertig, name)
                else app.getString(R.string.download_fehler, fehler),
                Toast.LENGTH_LONG,
            ).show()
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun mediaStore(app: BrowserApp, body: InputStream, name: String, mime: String?): Uri {
        val r = app.contentResolver
        val werte = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            if (mime != null) put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, werte) ?: throw IOException("MediaStore")
        try {
            (r.openOutputStream(uri) ?: throw IOException("MediaStore")).use { body.copyTo(it) }
        } catch (e: IOException) {
            r.delete(uri, null, null)
            throw e
        }
        r.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        return uri
    }

    /** Android 8/9: Datei im oeffentlichen Download-Verzeichnis (Recht oben erfragt). */
    @Suppress("DEPRECATION") // getExternalStoragePublicDirectory: bis API 28 der einzige Weg dorthin
    private fun alt(body: InputStream, name: String): Uri {
        val ordner = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        ordner.mkdirs()
        val stamm = name.substringBeforeLast('.')
        val endung = name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
        var ziel = File(ordner, name)
        var n = 1
        while (ziel.exists()) ziel = File(ordner, "$stamm (${n++})$endung")
        ziel.outputStream().use { body.copyTo(it) }
        return Uri.fromFile(ziel)
    }
}
