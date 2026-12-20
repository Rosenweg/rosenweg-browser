// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

/**
 * Lesezeichen einer Person, wie sie in Nextcloud Bookmarks liegen (Plan docs/plans/rosenweg-browser.md 2.3).
 * Ordner und Lesezeichen in der Reihenfolge des Servers. Ein Lesezeichen kann dort in mehreren Ordnern
 * liegen; hier erscheint es dann in jedem davon (gleiche [id]).
 *
 * Ids: positive Zahlen kommen vom Server. Noch nicht hochgeladene Eintraege bekommen vorlaeufige Ids
 * unter [VORLAEUFIG_AB] (negativ), die beim Abgleich durch die Server-Id ersetzt werden.
 */
sealed interface Knoten {
    val id: Long
    val titel: String
}

data class Ordner(
    override val id: Long,
    override val titel: String,
    val kinder: List<Knoten> = emptyList(),
) : Knoten

data class Lesezeichen(
    override val id: Long,
    override val titel: String,
    val url: String,
) : Knoten

/** Wurzel der Person in Bookmarks (Ordner -1 in der REST-Schnittstelle). */
const val WURZEL = -1L

/** Vorlaeufige Ids liegen darunter; -1 ist die Wurzel. */
const val VORLAEUFIG_AB = -1000L

/** Feste Unterordner wie bei Firefox: so ordnet auch die Erweiterung die Wurzeln des Browsers zu. */
object FesteOrdner {
    const val LEISTE = "Lesezeichenleiste"
    const val MENUE = "Lesezeichen-Menü"
    const val MOBIL = "Mobil"
}

/** Ganzer Baum: die Kinder der Wurzel. */
data class Baum(val kinder: List<Knoten> = emptyList()) {
    /** Alle Lesezeichen mit dem Ordner, in dem sie liegen (Tiefensuche, Reihenfolge wie angezeigt). */
    fun alleLesezeichen(): List<Pair<Long, Lesezeichen>> {
        val aus = mutableListOf<Pair<Long, Lesezeichen>>()
        fun gehe(ordner: Long, liste: List<Knoten>) {
            for (k in liste) when (k) {
                is Lesezeichen -> aus += ordner to k
                is Ordner -> gehe(k.id, k.kinder)
            }
        }
        gehe(WURZEL, kinder)
        return aus
    }

    /** Erstes Lesezeichen mit dieser Adresse (Stern in der Adressleiste), sonst null. */
    fun finde(url: String): Pair<Long, Lesezeichen>? {
        val soll = normalisiert(url)
        return alleLesezeichen().firstOrNull { normalisiert(it.second.url) == soll }
    }

    /** Kinder eines Ordners; [WURZEL] = oberste Ebene. Unbekannter Ordner: leer. */
    fun inhalt(ordner: Long): List<Knoten> =
        if (ordner == WURZEL) kinder else ordnerMitId(ordner)?.kinder.orEmpty()

    fun ordnerMitId(id: Long): Ordner? {
        fun suche(liste: List<Knoten>): Ordner? {
            for (k in liste) if (k is Ordner) {
                if (k.id == id) return k
                suche(k.kinder)?.let { return it }
            }
            return null
        }
        return suche(kinder)
    }

    /** Fester Ordner auf oberster Ebene nach Titel (z.B. [FesteOrdner.MOBIL]), sonst null. */
    fun fester(titel: String): Ordner? = kinder.firstOrNull { it is Ordner && it.titel == titel } as Ordner?

    /** Pfad von der Wurzel bis zum Ordner (fuer die Anzeige „Lesezeichen › Mobil › Reisen“). */
    fun pfad(ordner: Long): List<Ordner> {
        fun suche(liste: List<Knoten>, bisher: List<Ordner>): List<Ordner>? {
            for (k in liste) if (k is Ordner) {
                val hier = bisher + k
                if (k.id == ordner) return hier
                suche(k.kinder, hier)?.let { return it }
            }
            return null
        }
        return suche(kinder, emptyList()).orEmpty()
    }

    companion object {
        /** Vergleich von Adressen: ohne Schluss-Schraegstrich und Anker, Schema und Host klein. */
        fun normalisiert(url: String): String {
            var u = url.trim().substringBefore('#')
            val schema = u.substringBefore("://", "")
            if (schema.isNotEmpty()) {
                val rest = u.substringAfter("://")
                val host = rest.substringBefore('/')
                u = schema.lowercase() + "://" + host.lowercase() + rest.removePrefix(host)
            }
            return u.trimEnd('/')
        }
    }
}
