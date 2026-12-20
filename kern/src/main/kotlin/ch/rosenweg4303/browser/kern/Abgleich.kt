// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

/** Stand auf dem Geraet: zuletzt geholter Baum, seine Pruefsumme und was noch hoch muss. */
data class Zustand(
    val benutzer: String,
    val baum: Baum = Baum(),
    val hash: String? = null,
    val offen: List<Aenderung> = emptyList(),
    /** naechste vorlaeufige Id (zaehlt nach unten) */
    val naechsteId: Long = VORLAEUFIG_AB - 1,
) {
    /** Was die Person sieht: Server-Stand plus ihre noch offenen Aenderungen. */
    val angezeigt: Baum get() = offen.fold(baum) { b, a -> b.anwenden(a) }

    /** Aenderung aufnehmen (sofort sichtbar, beim naechsten Abgleich hoch). */
    fun mit(a: Aenderung): Zustand = copy(offen = offen + a)

    /** Vorlaeufige Id fuer einen neuen Eintrag. */
    fun neueId(): Pair<Long, Zustand> = naechsteId to copy(naechsteId = naechsteId - 1)
}

/** Ergebnis eines Abgleichs; [fehler] gesetzt: Zustand wie bisher bzw. teilweise hochgeladen. */
data class Ergebnis(val zustand: Zustand, val geaendert: Boolean, val fehler: BookmarksFehler? = null)

/**
 * Abgleich mit Nextcloud Bookmarks (Plan 2.2/3.3):
 *  1. Nichts offen: Pruefsumme holen; gleich wie zuletzt -> fertig (ein kleiner Aufruf).
 *  2. Offene Aenderungen der Reihe nach hochladen, unter der Sperre von Bookmarks. Was es auf dem
 *     Server nicht mehr gibt (anderswo geloescht), wird uebersprungen. Bei einem anderen Fehler
 *     bleibt der Rest offen fuer den naechsten Versuch.
 *  3. Baum und Pruefsumme neu holen.
 */
object Abgleich {
    fun ausfuehren(api: BookmarksApi, z: Zustand): Ergebnis {
        if (z.offen.isEmpty()) {
            return try {
                val h = api.hash()
                if (h == z.hash) Ergebnis(z, geaendert = false) else neuHolen(api, z, h)
            } catch (e: BookmarksFehler) {
                Ergebnis(z, geaendert = false, fehler = e)
            }
        }
        try {
            api.sperren()
        } catch (e: BookmarksFehler) {
            return Ergebnis(z, geaendert = false, fehler = e)
        }
        var rest = z.offen
        val erledigt = mutableListOf<Aenderung>()
        val ersetzt = mutableMapOf<Long, Long>()
        try {
            while (rest.isNotEmpty()) {
                val a = rest.first().mitIds(ersetzt)
                try {
                    hochladen(api, a, ersetzt)
                    erledigt += a
                } catch (_: NichtGefunden) {
                    // anderswo geloescht: diese Aenderung ist hinfaellig
                }
                rest = rest.drop(1)
            }
        } catch (e: BookmarksFehler) {
            api.entsperren()
            // Hochgeladenes bleibt sichtbar (mit Server-Ids), der Rest wartet auf den naechsten Versuch
            val baum = erledigt.fold(z.baum) { b, a -> b.anwenden(a.mitIds(ersetzt)) }
            val offen = rest.map { it.mitIds(ersetzt) }
            return Ergebnis(z.copy(baum = baum, hash = null, offen = offen),
                geaendert = offen.size != z.offen.size, fehler = e)
        }
        api.entsperren()
        return try {
            neuHolen(api, z.copy(offen = emptyList()), api.hash())
        } catch (e: BookmarksFehler) {
            // hochgeladen, aber den neuen Stand nicht bekommen: lokal zeigen, was wir wissen
            val lokal = z.offen.fold(z.baum) { b, a -> b.anwenden(a.mitIds(ersetzt)) }
            Ergebnis(z.copy(baum = lokal, hash = null, offen = emptyList()), geaendert = true, fehler = e)
        }
    }

    private fun neuHolen(api: BookmarksApi, z: Zustand, hash: String): Ergebnis =
        Ergebnis(z.copy(baum = api.baum(), hash = hash), geaendert = true)

    private fun hochladen(api: BookmarksApi, a: Aenderung, ersetzt: MutableMap<Long, Long>) {
        when (a) {
            is Aenderung.LesezeichenNeu -> ersetzt[a.id] = api.lesezeichenAnlegen(a.url, a.titel, a.ordner)
            is Aenderung.LesezeichenAendern -> if (a.id > 0) {
                // Ordner unveraendert lassen: Bookmarks ersetzt sonst die Liste
                api.lesezeichenAendern(a.id, a.url, a.titel, ordnerVon(api, a.id))
            }
            is Aenderung.LesezeichenVerschieben -> if (a.id > 0) {
                api.inOrdnerLegen(a.nach, a.id)
                api.ausOrdnerEntfernen(a.von, a.id)
            }
            is Aenderung.LesezeichenEntfernen -> if (a.id > 0) api.ausOrdnerEntfernen(a.ordner, a.id)
            is Aenderung.OrdnerNeu -> ersetzt[a.id] = api.ordnerAnlegen(a.titel, a.eltern)
            is Aenderung.OrdnerAendern -> if (a.id > 0) api.ordnerAendern(a.id, a.titel, a.eltern)
            is Aenderung.OrdnerLoeschen -> if (a.id > 0) api.ordnerLoeschen(a.id)
        }
    }

    /** Ordner, in denen das Lesezeichen auf dem Server liegt (frisch geholt, nicht aus dem Speicher). */
    private fun ordnerVon(api: BookmarksApi, id: Long): List<Long> {
        val liste = api.baum().alleLesezeichen().filter { it.second.id == id }.map { it.first }.distinct()
        if (liste.isEmpty()) throw NichtGefunden("Lesezeichen $id")
        return liste
    }
}
