// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.core.net.toUri

/** Nextcloud-Zugang der angemeldeten Person (App-Passwort; nie speichern, nie ausgeben). */
data class Konto(val server: String, val benutzer: String, val passwort: String) {
    override fun toString(): String = "Konto($benutzer@$server)"
}

/**
 * Rosenweg Geraet (android-sip-rosenweg, AnlageProvider). Nur auf geteilten Telefonen vorhanden und
 * nur fuer Apps mit derselben Signatur (Recht ch.rosenweg4303.permission.ANLAGE). Blockiert: nie im
 * Hauptthread aufrufen.
 */
object Geraet {
    private const val TAG = "RosenwegBrowser"
    private val ANLAGE: Uri = "content://ch.rosenweg4303.telefon.anlage".toUri()

    /** null: kein Geraet oder keine Antwort; sonst ob jemand angemeldet ist. */
    fun angemeldet(c: Context): Boolean? = rufen(c, "angemeldet")?.takeIf { it.containsKey("angemeldet") }
        ?.getBoolean("angemeldet")

    fun konto(c: Context): Konto? {
        val b = rufen(c, "nextcloud_konto") ?: return null
        val server = b.getString("server").orEmpty()
        val benutzer = b.getString("benutzer").orEmpty()
        val passwort = b.getString("app_passwort").orEmpty()
        if (server.isEmpty() || benutzer.isEmpty() || passwort.isEmpty()) return null
        return Konto(server, benutzer, passwort)
    }

    /** Einstellungen der Person fuer diese App: (geaendert ms, JSON-Text) oder null. */
    fun einstellungenHolen(c: Context): Pair<Long, String>? {
        val b = rufen(c, "einstellungen_holen") ?: return null
        if (!b.containsKey("werte")) return null
        return b.getLong("geaendert") to b.getString("werte", "{}")
    }

    fun einstellungenSenden(c: Context, geaendert: Long, werte: String): Boolean {
        val extras = Bundle().apply {
            putLong("geaendert", geaendert)
            putString("werte", werte)
        }
        return rufen(c, "einstellungen_senden", extras = extras)?.getBoolean("uebernommen") == true
    }

    // arg darf nie leer sein: ohne arg antwortet Geraet (AnlageProvider.call) mit einem leeren Bundle
    private fun rufen(c: Context, methode: String, arg: String = c.packageName, extras: Bundle? = null): Bundle? = try {
        c.contentResolver.call(ANLAGE, methode, arg, extras)?.takeUnless { it.containsKey("fehler") }
    } catch (e: SecurityException) {
        // anders signiert (Debug-Bau) oder Recht fehlt: wie ohne Geraet
        Log.i(TAG, "Geraet $methode: kein Zugang (${e.javaClass.simpleName})")
        null
    } catch (e: IllegalArgumentException) {
        // Provider nicht installiert
        Log.i(TAG, "Geraet $methode: ${e.javaClass.simpleName}")
        null
    }
}
