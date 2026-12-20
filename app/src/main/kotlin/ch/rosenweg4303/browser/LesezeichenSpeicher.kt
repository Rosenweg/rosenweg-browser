// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.content.Context
import android.util.Log
import ch.rosenweg4303.browser.kern.Abgleich
import ch.rosenweg4303.browser.kern.Aenderung
import ch.rosenweg4303.browser.kern.BookmarksApi
import ch.rosenweg4303.browser.kern.BookmarksFehler
import ch.rosenweg4303.browser.kern.Baum
import ch.rosenweg4303.browser.kern.FesteOrdner
import ch.rosenweg4303.browser.kern.Lesezeichen
import ch.rosenweg4303.browser.kern.NichtAngemeldet
import ch.rosenweg4303.browser.kern.Speicherformat
import ch.rosenweg4303.browser.kern.WURZEL
import ch.rosenweg4303.browser.kern.Zustand
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

/** Stand des Abgleichs fuer die Anzeige. */
sealed interface AbgleichStatus {
    data object OhneKonto : AbgleichStatus
    data object Nie : AbgleichStatus
    data object Laeuft : AbgleichStatus
    data class Ok(val zeit: Long, val offen: Int) : AbgleichStatus
    data class Fehler(val text: String, val offen: Int) : AbgleichStatus
}

/**
 * Lesezeichen der angemeldeten Person: Kopie aus Nextcloud Bookmarks plus offene Aenderungen
 * (kern, Plan 3.3). Eine Datei je Geraet, beim Abmelden geloescht. Alle oeffentlichen Methoden im
 * Hauptthread.
 */
class LesezeichenSpeicher(private val ctx: Context) {
    private val datei = File(ctx.filesDir, "lesezeichen.json")
    private val sperre = Mutex()
    private var konto: Konto? = null
    private var laeuft = false
    /** Aenderungen waehrend eines Abgleichs: danach auf den neuen Stand nochmals anwenden. */
    private val nachher = mutableListOf<(Zustand) -> Zustand>()
    private var spaeter: Job? = null

    private val _zustand = MutableStateFlow<Zustand?>(null)
    val zustand: StateFlow<Zustand?> = _zustand

    private val _status = MutableStateFlow<AbgleichStatus>(AbgleichStatus.OhneKonto)
    val status: StateFlow<AbgleichStatus> = _status

    /** Konto der Sitzung uebernehmen; anderer Benutzer als in der Datei: Datei verwerfen. */
    suspend fun start(k: Konto) {
        konto = k
        if (_zustand.value?.benutzer == k.benutzer) return
        val gelesen = withContext(Dispatchers.IO) {
            if (datei.exists()) Speicherformat.lesen(datei.readText()) else null
        }
        _zustand.value = gelesen?.takeIf { it.benutzer == k.benutzer } ?: Zustand(k.benutzer)
        if (gelesen != null && gelesen.benutzer != k.benutzer) withContext(Dispatchers.IO) { datei.delete() }
        _status.value = AbgleichStatus.Nie
    }

    val hatKonto: Boolean get() = konto != null

    fun istGemerkt(url: String): Boolean = _zustand.value?.angezeigt?.finde(url) != null

    /** Neues Lesezeichen in "Mobil" (wie Firefox auf dem Handy); Ordner bei Bedarf anlegen. */
    fun merken(url: String, titel: String) = aendern { z0 ->
        var z = z0
        val mobil = z.angezeigt.fester(FesteOrdner.MOBIL)
        val ordner = if (mobil != null) {
            mobil.id
        } else {
            val (id, z1) = z.neueId()
            z = z1.mit(Aenderung.OrdnerNeu(id, FesteOrdner.MOBIL, WURZEL))
            id
        }
        val (id, z2) = z.neueId()
        z2.mit(Aenderung.LesezeichenNeu(id, url, titel.ifBlank { url }, ordner))
    }

    /** Alle Lesezeichen mit dieser Adresse entfernen (Stern aus). */
    fun vergessen(url: String) = aendern { z ->
        val soll = Baum.normalisiert(url)
        z.angezeigt.alleLesezeichen()
            .filter { Baum.normalisiert(it.second.url) == soll }
            .fold(z) { acc, (ordner, lz) -> acc.mit(Aenderung.LesezeichenEntfernen(lz.id, ordner)) }
    }

    fun entfernen(ordner: Long, lz: Lesezeichen) = aendern { it.mit(Aenderung.LesezeichenEntfernen(lz.id, ordner)) }

    fun bearbeiten(lz: Lesezeichen, url: String, titel: String) =
        aendern { it.mit(Aenderung.LesezeichenAendern(lz.id, url, titel)) }

    fun ordnerNeu(titel: String, eltern: Long) = aendern { z ->
        val (id, z1) = z.neueId()
        z1.mit(Aenderung.OrdnerNeu(id, titel, eltern))
    }

    fun ordnerUmbenennen(id: Long, titel: String, eltern: Long) =
        aendern { it.mit(Aenderung.OrdnerAendern(id, titel, eltern)) }

    fun ordnerLoeschen(id: Long) = aendern { it.mit(Aenderung.OrdnerLoeschen(id)) }

    private fun aendern(f: (Zustand) -> Zustand) {
        val z = _zustand.value ?: return
        _zustand.value = f(z)
        if (laeuft) nachher += f
        sichern()
        // kurz warten: mehrere Aenderungen in einem Abgleich
        spaeter?.cancel()
        spaeter = ctx.app.bereich.launch {
            delay(SAMMELN_MS)
            abgleichen()
        }
    }

    private fun sichern() {
        val z = _zustand.value ?: return
        val text = Speicherformat.schreiben(z)
        ctx.app.bereich.launch(Dispatchers.IO) {
            sperre.withLock {
                val neu = File(datei.path + ".neu")
                neu.writeText(text)
                neu.renameTo(datei)
            }
        }
    }

    /** Mit Nextcloud abgleichen (beim Oeffnen, alle 5 min im Vordergrund, nach Aenderungen). */
    suspend fun abgleichen() {
        val k = konto ?: return
        val z = _zustand.value ?: return
        if (laeuft) return
        laeuft = true
        _status.value = AbgleichStatus.Laeuft
        try {
            val api = BookmarksApi(HttpNetz(), k.server, k.benutzer, k.passwort)
            val e = withContext(Dispatchers.IO) { Abgleich.ausfuehren(api, z) }
            if (_zustand.value?.benutzer != z.benutzer) return  // inzwischen abgemeldet
            val neu = nachher.fold(e.zustand) { acc, f -> f(acc) }
            nachher.clear()
            _zustand.value = neu
            sichern()
            _status.value = when (val f = e.fehler) {
                null -> AbgleichStatus.Ok(System.currentTimeMillis(), neu.offen.size)
                else -> AbgleichStatus.Fehler(text(f), neu.offen.size)
            }
        } finally {
            laeuft = false
            nachher.clear()
        }
    }

    /**
     * Abmelden: offene Aenderungen noch hochladen (hoechstens [frist] ms, mit dem Zugang der zu Ende
     * gehenden Sitzung), dann alles vergessen.
     */
    suspend fun abmelden(frist: Long) {
        spaeter?.cancel()
        if (konto != null && !_zustand.value?.offen.isNullOrEmpty()) {
            // Das Netz blockiert ohne Abbruch: nur hoechstens [frist] warten, der Rest laeuft
            // ins Leere (sein Ergebnis wird verworfen, weil der Zustand danach weg ist)
            val hoch = ctx.app.bereich.launch { abgleichen() }
            withTimeoutOrNull(frist) { hoch.join() }
        }
        konto = null
        _zustand.value = null
        _status.value = AbgleichStatus.OhneKonto
        nachher.clear()
        withContext(Dispatchers.IO) {
            sperre.withLock {
                datei.delete()
                File(datei.path + ".neu").delete()
            }
        }
    }

    private companion object {
        /** Aenderungen kurz sammeln: mehrere in einem Abgleich */
        const val SAMMELN_MS = 1500L
    }

    private fun text(f: BookmarksFehler): String {
        Log.w("RosenwegBrowser", "Abgleich: ${f.status} ${f.message}")
        return when {
            f is NichtAngemeldet -> "Nextcloud lehnt den Zugang ab"
            f.status == 0 -> "keine Verbindung"
            else -> f.message ?: "HTTP ${f.status}"
        }
    }
}
