// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.content.Context
import androidx.core.content.edit
import ch.rosenweg4303.browser.kern.Suchmaschine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Einstellungen der Person (Suchmaschine). Auf geteilten Telefonen liegen sie ueber Rosenweg Geraet
 * auf der Anlage (einstellungen_holen/senden, je App und Person) und folgen der Person auf jedes
 * Telefon; hier nur eine Kopie bis zum Abmelden.
 */
class Einstellungen(private val ctx: Context) {
    private val prefs = ctx.getSharedPreferences("einstellungen", Context.MODE_PRIVATE)

    var suchmaschine: Suchmaschine
        get() = Suchmaschine.von(prefs.getString(SUCHE, null))
        set(w) {
            val jetzt = System.currentTimeMillis()
            prefs.edit {
                putString(SUCHE, w.kennung)
                putLong(GEAENDERT, jetzt)
            }
            ctx.app.bereich.launch(Dispatchers.IO) {
                Geraet.einstellungenSenden(ctx, jetzt, JSONObject().put(SUCHE, w.kennung).toString())
            }
        }

    /** Stand der Anlage holen; neuer als die Kopie: uebernehmen. */
    suspend fun holen() {
        val (geaendert, werte) = withContext(Dispatchers.IO) { Geraet.einstellungenHolen(ctx) } ?: return
        if (geaendert <= prefs.getLong(GEAENDERT, 0)) return
        val o = try {
            JSONObject(werte)
        } catch (_: org.json.JSONException) {
            return
        }
        prefs.edit {
            putString(SUCHE, o.optString(SUCHE, Suchmaschine.STANDARD.kennung))
            putLong(GEAENDERT, geaendert)
        }
    }

    fun vergessen() = prefs.edit { clear() }

    private companion object {
        const val SUCHE = "suchmaschine"
        const val GEAENDERT = "geaendert"
    }
}
