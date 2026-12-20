// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.content.BroadcastReceiver
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.core.content.edit
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.StorageController
import kotlin.coroutines.resume

/**
 * Wem gehoeren die Sitzungsdaten? Auf geteilten Telefonen meldet Rosenweg Geraet An- und Abmelden
 * (Broadcasts ch.rosenweg4303.ANGEMELDET/ABGEMELDET). Beim Abmelden loescht der Browser selbst:
 * Tabs, Verlauf, Cookies, Website-Daten und -Rechte, Cache, Downloads der Sitzung, die Kopie der
 * Lesezeichen und die Einstellungen. Die Lesezeichen selbst bleiben in Nextcloud, die
 * Sonderrechte der App (Standardbrowser) bleiben auch (Plan 4: LOESCHT_SELBST statt
 * clearApplicationUserData).
 */
class Sitzung(private val app: BrowserApp) {
    private val prefs = app.getSharedPreferences("sitzung", Context.MODE_PRIVATE)

    /** Die Activity schliesst damit ihre Tabs (vor dem Loeschen der Gecko-Daten). */
    var beimWischen: (() -> Unit)? = null

    /** Zeitpunkt des letzten abgeschlossenen Loeschens (Antwort auf call("gewischt")). */
    val gewischtUm: Long get() = prefs.getLong(GEWISCHT, 0)

    /** Download dieser Sitzung merken (beim Abmelden geloescht). */
    fun downloadMerken(uri: Uri) = prefs.edit {
        putStringSet(DOWNLOADS, prefs.getStringSet(DOWNLOADS, emptySet()).orEmpty() + uri.toString())
    }

    /**
     * Beim Oeffnen und nach dem Anmelden: Konto holen, bei fremden Daten zuerst loeschen, dann
     * Lesezeichen und Einstellungen abgleichen. Ohne Rosenweg Geraet (privates Telefon): nichts.
     */
    suspend fun pruefen() {
        val (konto, angemeldet) = withContext(Dispatchers.IO) { Geraet.konto(app) to Geraet.angemeldet(app) }
        val bisher = prefs.getString(BENUTZER, null)
        if (konto == null) {
            // Geraet sagt "niemand angemeldet", aber hier liegen noch Daten: Abmelden verpasst
            if (angemeldet == false && bisher != null) wischen()
            return
        }
        if (bisher != null && bisher != konto.benutzer) wischen()
        prefs.edit { putString(BENUTZER, konto.benutzer) }
        app.lesezeichen.start(konto)
        app.einstellungen.holen()
        app.lesezeichen.abgleichen()
    }

    /** Alles der Sitzung loeschen. Hauptthread. */
    suspend fun wischen() {
        Log.i(TAG, "Abmelden: Sitzungsdaten loeschen")
        // Activity offen: sie schliesst ihre Tabs; sonst (nur Prozess) hier
        beimWischen?.invoke() ?: app.tabs.alleSchliessen()
        app.lesezeichen.abmelden(frist = 5_000)
        app.einstellungen.vergessen()
        val ok = withTimeoutOrNull(GECKO_LEEREN_MS) {
            warten(app.runtime.storageController.clearData(StorageController.ClearFlags.ALL))
        } ?: false
        withContext(Dispatchers.IO) {
            prefs.getStringSet(DOWNLOADS, emptySet()).orEmpty().forEach { u ->
                try {
                    val uri = u.toUri()
                    if (uri.scheme == "file") uri.path?.let { java.io.File(it).delete() }
                    else app.contentResolver.delete(uri, null, null)
                } catch (e: SecurityException) {
                    Log.w(TAG, "Download nicht geloescht: ${e.javaClass.simpleName}")
                } catch (e: IllegalArgumentException) {
                    Log.w(TAG, "Download nicht geloescht: ${e.javaClass.simpleName}")
                }
            }
            app.cacheDir.listFiles()?.forEach { it.deleteRecursively() }
        }
        prefs.edit {
            remove(BENUTZER)
            remove(DOWNLOADS)
            // nur ein vollstaendiges Loeschen bestaetigen; sonst loescht Geraet die ganzen App-Daten
            if (ok) putLong(GEWISCHT, System.currentTimeMillis())
        }
        Log.i(TAG, "Abmelden: fertig (Gecko ${if (ok) "geleert" else "FEHLER"})")
    }

    private suspend fun warten(r: GeckoResult<Void>): Boolean = suspendCancellableCoroutine { k ->
        r.accept({ if (k.isActive) k.resume(true) }, { e ->
            Log.w(TAG, "clearData: $e")
            if (k.isActive) k.resume(false)
        })
    }

    private companion object {
        const val TAG = "RosenwegBrowser"
        const val BENUTZER = "benutzer"
        const val GEWISCHT = "gewischt"
        const val DOWNLOADS = "downloads"
        /** Geraet wartet hoechstens 10 s auf call("gewischt") */
        const val GECKO_LEEREN_MS = 8_000L
    }
}

/** Broadcasts von Rosenweg Geraet (nur gleiche Signatur, siehe Manifest). */
class SitzungEmpfaenger : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.app
        val warten = goAsync()
        app.bereich.launch {
            try {
                when (intent.action) {
                    "ch.rosenweg4303.ABGEMELDET" -> app.sitzung.wischen()
                    "ch.rosenweg4303.ANGEMELDET" -> app.sitzung.pruefen()
                }
            } finally {
                warten.finish()
            }
        }
    }
}

/**
 * content://ch.rosenweg4303.browser.rosenweg.loeschen — call("gewischt") -> {ok, zeit}.
 * Rosenweg Geraet fragt das nach dem Abmelden bis 10 s lang ab; nur eine Zeit nach seinem
 * Broadcast gilt (Katalog.bestaetigt).
 */
class LoeschenProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        if (method != "gewischt") return null
        val zeit = context?.app?.sitzung?.gewischtUm ?: 0L
        return Bundle().apply {
            putBoolean("ok", zeit > 0)
            putLong("zeit", zeit)
        }
    }

    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?): Int = 0
}
