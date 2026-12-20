// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

/**
 * Eine Aenderung, die die Person auf diesem Geraet gemacht hat und die noch zum Server muss.
 * Der Browser zeigt sie sofort ([anwenden]) und schickt sie beim naechsten Abgleich der Reihe
 * nach ([Abgleich]). Auf dem geteilten Telefon sind das wenige, kurze Sitzungen; eine Liste von
 * Aenderungen ist dort einfacher und sicherer als ein Vergleich ganzer Baeume.
 */
sealed interface Aenderung {
    data class LesezeichenNeu(val id: Long, val url: String, val titel: String, val ordner: Long) : Aenderung
    data class LesezeichenAendern(val id: Long, val url: String, val titel: String) : Aenderung
    data class LesezeichenVerschieben(val id: Long, val von: Long, val nach: Long) : Aenderung
    data class LesezeichenEntfernen(val id: Long, val ordner: Long) : Aenderung
    data class OrdnerNeu(val id: Long, val titel: String, val eltern: Long) : Aenderung
    data class OrdnerAendern(val id: Long, val titel: String, val eltern: Long) : Aenderung
    data class OrdnerLoeschen(val id: Long) : Aenderung
}

/** Aenderung auf den lokalen Baum anwenden (sofort sichtbar). Neues kommt ans Ende des Ordners. */
fun Baum.anwenden(a: Aenderung): Baum = when (a) {
    is Aenderung.LesezeichenNeu -> einfuegen(a.ordner, Lesezeichen(a.id, a.titel, a.url))
    is Aenderung.LesezeichenAendern -> abbilden { k ->
        if (k is Lesezeichen && k.id == a.id) k.copy(url = a.url, titel = a.titel) else k
    }
    is Aenderung.LesezeichenVerschieben -> {
        val lz = inhalt(a.von).firstOrNull { it is Lesezeichen && it.id == a.id }
        if (lz == null) this else entfernenAus(a.von, a.id).einfuegen(a.nach, lz)
    }
    is Aenderung.LesezeichenEntfernen -> entfernenAus(a.ordner, a.id)
    is Aenderung.OrdnerNeu -> einfuegen(a.eltern, Ordner(a.id, a.titel))
    is Aenderung.OrdnerAendern -> {
        val alt = ordnerMitId(a.id)
        if (alt == null) {
            this
        } else {
            val aktuell = pfad(a.id).dropLast(1).lastOrNull()?.id ?: WURZEL
            val neu = alt.copy(titel = a.titel)
            // nie in sich selbst oder einen eigenen Unterordner verschieben
            val zielInSich = a.eltern == a.id || pfad(a.eltern).any { it.id == a.id }
            if (aktuell == a.eltern || zielInSich) {
                abbilden { k -> if (k is Ordner && k.id == a.id) k.copy(titel = a.titel) else k }
            } else {
                entfernenAus(aktuell, a.id).einfuegen(a.eltern, neu)
            }
        }
    }
    is Aenderung.OrdnerLoeschen -> entfernenUeberall(a.id)
}

/** Id in einer Aenderung ersetzen (vorlaeufig -> Server), ueberall wo sie vorkommt. */
internal fun Aenderung.mitIds(ersetzt: Map<Long, Long>): Aenderung {
    fun m(id: Long) = ersetzt[id] ?: id
    return when (this) {
        is Aenderung.LesezeichenNeu -> copy(id = m(id), ordner = m(ordner))
        is Aenderung.LesezeichenAendern -> copy(id = m(id))
        is Aenderung.LesezeichenVerschieben -> copy(id = m(id), von = m(von), nach = m(nach))
        is Aenderung.LesezeichenEntfernen -> copy(id = m(id), ordner = m(ordner))
        is Aenderung.OrdnerNeu -> copy(id = m(id), eltern = m(eltern))
        is Aenderung.OrdnerAendern -> copy(id = m(id), eltern = m(eltern))
        is Aenderung.OrdnerLoeschen -> copy(id = m(id))
    }
}

private fun Baum.einfuegen(ordner: Long, k: Knoten): Baum =
    if (ordner == WURZEL) {
        Baum(kinder + k)
    } else if (ordnerMitId(ordner) == null) {
        Baum(kinder + k)   // Ordner fehlt (anderswo geloescht): lieber oben zeigen als verlieren
    } else {
        abbilden { x -> if (x is Ordner && x.id == ordner) x.copy(kinder = x.kinder + k) else x }
    }

private fun Baum.entfernenAus(ordner: Long, id: Long): Baum =
    if (ordner == WURZEL) {
        Baum(kinder.filterNot { it.id == id })
    } else {
        abbilden { x -> if (x is Ordner && x.id == ordner) x.copy(kinder = x.kinder.filterNot { it.id == id }) else x }
    }

private fun Baum.entfernenUeberall(ordnerId: Long): Baum {
    fun filter(l: List<Knoten>): List<Knoten> = l.filterNot { it is Ordner && it.id == ordnerId }
        .map { if (it is Ordner) it.copy(kinder = filter(it.kinder)) else it }
    return Baum(filter(kinder))
}

/** Jeden Knoten (tief) abbilden; Ordner zuerst mit ihren abgebildeten Kindern. */
private fun Baum.abbilden(f: (Knoten) -> Knoten): Baum {
    fun gehe(l: List<Knoten>): List<Knoten> = l.map { k ->
        f(if (k is Ordner) k.copy(kinder = gehe(k.kinder)) else k)
    }
    return Baum(gehe(kinder))
}
