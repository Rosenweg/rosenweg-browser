// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.app.Activity
import android.app.AlertDialog
import android.content.pm.PackageManager
import androidx.core.net.toUri
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PermissionDelegate
import org.mozilla.geckoview.GeckoSession.PermissionDelegate.ContentPermission
import org.mozilla.geckoview.GeckoSession.PermissionDelegate.MediaSource

/**
 * Rechte fuer Websites. Gecko merkt sich die Antworten; beim Abmelden loescht Sitzung.wischen sie
 * (ClearFlags.ALL). Benachrichtigungen von Websites gibt es nicht (geteiltes Telefon).
 */
class Rechte(private val a: Activity) : PermissionDelegate {
    private var android: PermissionDelegate.Callback? = null

    override fun onAndroidPermissionsRequest(
        s: GeckoSession,
        rechte: Array<out String>?,
        cb: PermissionDelegate.Callback,
    ) {
        val fehlend = rechte.orEmpty().filter { a.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (fehlend.isEmpty()) {
            cb.grant()
            return
        }
        android?.reject()
        android = cb
        a.requestPermissions(fehlend.toTypedArray(), ANDROID_RECHTE)
    }

    /** Von HauptActivity.onRequestPermissionsResult. */
    fun androidErgebnis(ergebnisse: IntArray) {
        val cb = android ?: return
        android = null
        if (ergebnisse.isNotEmpty() && ergebnisse.all { it == PackageManager.PERMISSION_GRANTED }) cb.grant()
        else cb.reject()
    }

    override fun onContentPermissionRequest(s: GeckoSession, p: ContentPermission): GeckoResult<Int> {
        val wer = p.uri.toUri().host ?: p.uri
        val frage = when (p.permission) {
            PermissionDelegate.PERMISSION_GEOLOCATION -> a.getString(R.string.frage_ort, wer)
            PermissionDelegate.PERMISSION_MEDIA_KEY_SYSTEM_ACCESS -> a.getString(R.string.frage_drm, wer)
            PermissionDelegate.PERMISSION_STORAGE_ACCESS -> a.getString(R.string.frage_speicher, wer)
            PermissionDelegate.PERMISSION_LOCAL_DEVICE_ACCESS,
            PermissionDelegate.PERMISSION_LOCAL_NETWORK_ACCESS,
            -> a.getString(R.string.frage_netz, wer)
            // stumm abspielen und Speicher (wie Firefox) ja; Rest nein
            PermissionDelegate.PERMISSION_AUTOPLAY_INAUDIBLE,
            PermissionDelegate.PERMISSION_PERSISTENT_STORAGE,
            -> return GeckoResult.fromValue(ContentPermission.VALUE_ALLOW)
            else -> return GeckoResult.fromValue(ContentPermission.VALUE_DENY)
        }
        val r = GeckoResult<Int>()
        var fertig = false
        fun antwort(w: Int) {
            if (!fertig) {
                fertig = true
                r.complete(w)
            }
        }
        AlertDialog.Builder(a).setMessage(frage + "\n\n" + a.getString(R.string.rechte_hinweis))
            .setPositiveButton(R.string.erlauben) { _, _ -> antwort(ContentPermission.VALUE_ALLOW) }
            .setNegativeButton(R.string.ablehnen) { _, _ -> antwort(ContentPermission.VALUE_DENY) }
            // Wegtippen: nicht merken, beim naechsten Mal wieder fragen
            .setOnDismissListener { antwort(ContentPermission.VALUE_PROMPT) }
            .show()
        return r
    }

    override fun onMediaPermissionRequest(
        s: GeckoSession,
        uri: String,
        video: Array<out MediaSource>?,
        audio: Array<out MediaSource>?,
        cb: PermissionDelegate.MediaCallback,
    ) {
        val wer = uri.toUri().host ?: uri
        // Rueckkamera bevorzugt nur, wenn die Seite nichts anderes waehlt: erste Quelle nehmen
        val v = video?.firstOrNull { it.source == MediaSource.SOURCE_CAMERA }
        val m = audio?.firstOrNull { it.source == MediaSource.SOURCE_MICROPHONE }
        if (v == null && m == null) {
            cb.reject()
            return
        }
        val frage = when {
            v != null && m != null -> R.string.frage_kamera_mikrofon
            v != null -> R.string.frage_kamera
            else -> R.string.frage_mikrofon
        }
        var fertig = false
        AlertDialog.Builder(a).setMessage(a.getString(frage, wer) + "\n\n" + a.getString(R.string.rechte_hinweis))
            .setPositiveButton(R.string.erlauben) { _, _ ->
                fertig = true
                cb.grant(v, m)
            }
            .setNegativeButton(R.string.ablehnen, null)
            .setOnDismissListener { if (!fertig) cb.reject() }
            .show()
    }

    companion object {
        const val ANDROID_RECHTE = 42
    }
}
