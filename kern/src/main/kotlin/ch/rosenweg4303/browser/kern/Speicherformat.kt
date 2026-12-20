// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Zustand als JSON fuer die App-Datei (nur Kopie; die Lesezeichen liegen in der Nextcloud).
 * Unlesbare Datei = leerer Zustand, der naechste Abgleich holt alles neu.
 */
object Speicherformat {
    private const val VERSION = 1

    fun schreiben(z: Zustand): String = buildJsonObject {
        put("v", VERSION)
        put("benutzer", z.benutzer)
        z.hash?.let { put("hash", it) }
        put("naechste", z.naechsteId)
        put("baum", knotenListe(z.baum.kinder))
        put("offen", buildJsonArray { z.offen.forEach { add(aenderung(it)) } })
    }.toString()

    fun lesen(text: String): Zustand? = try {
        val o = Json.parseToJsonElement(text) as JsonObject
        if (o.zahl("v") != VERSION.toLong()) {
            null
        } else {
            Zustand(
                benutzer = o.text("benutzer") ?: return null,
                baum = Baum(knoten(o["baum"] as? JsonArray ?: JsonArray(emptyList()))),
                hash = o.text("hash"),
                offen = (o["offen"] as? JsonArray).orEmpty().mapNotNull { aenderung(it as? JsonObject) },
                naechsteId = o.zahl("naechste") ?: (VORLAEUFIG_AB - 1),
            )
        }
    } catch (_: IllegalArgumentException) {
        null
    } catch (_: ClassCastException) {
        null
    }

    private fun knotenListe(l: List<Knoten>): JsonArray = buildJsonArray {
        for (k in l) add(
            when (k) {
                is Ordner -> buildJsonObject {
                    put("o", k.id)
                    put("t", k.titel)
                    put("k", knotenListe(k.kinder))
                }
                is Lesezeichen -> buildJsonObject {
                    put("l", k.id)
                    put("t", k.titel)
                    put("u", k.url)
                }
            },
        )
    }

    private fun knoten(a: JsonArray): List<Knoten> = a.mapNotNull { e ->
        val o = e as? JsonObject ?: return@mapNotNull null
        val t = o.text("t").orEmpty()
        o.zahl("o")?.let { return@mapNotNull Ordner(it, t, knoten(o["k"] as? JsonArray ?: JsonArray(emptyList()))) }
        val id = o.zahl("l") ?: return@mapNotNull null
        o.text("u")?.let { Lesezeichen(id, t, it) }
    }

    private fun aenderung(a: Aenderung): JsonObject = buildJsonObject {
        when (a) {
            is Aenderung.LesezeichenNeu -> {
                put("a", "lz_neu"); put("id", a.id); put("url", a.url); put("titel", a.titel); put("nach", a.ordner)
            }
            is Aenderung.LesezeichenAendern -> {
                put("a", "lz_aendern"); put("id", a.id); put("url", a.url); put("titel", a.titel)
            }
            is Aenderung.LesezeichenVerschieben -> {
                put("a", "lz_verschieben"); put("id", a.id); put("von", a.von); put("nach", a.nach)
            }
            is Aenderung.LesezeichenEntfernen -> {
                put("a", "lz_entfernen"); put("id", a.id); put("von", a.ordner)
            }
            is Aenderung.OrdnerNeu -> {
                put("a", "o_neu"); put("id", a.id); put("titel", a.titel); put("nach", a.eltern)
            }
            is Aenderung.OrdnerAendern -> {
                put("a", "o_aendern"); put("id", a.id); put("titel", a.titel); put("nach", a.eltern)
            }
            is Aenderung.OrdnerLoeschen -> {
                put("a", "o_loeschen"); put("id", a.id)
            }
        }
    }

    @Suppress("CyclomaticComplexMethod", "ReturnCount")
    private fun aenderung(o: JsonObject?): Aenderung? {
        o ?: return null
        val id = o.zahl("id") ?: return null
        return when (o.text("a")) {
            "lz_neu" -> Aenderung.LesezeichenNeu(id, o.text("url") ?: return null, o.text("titel").orEmpty(),
                o.zahl("nach") ?: return null)
            "lz_aendern" -> Aenderung.LesezeichenAendern(id, o.text("url") ?: return null, o.text("titel").orEmpty())
            "lz_verschieben" -> Aenderung.LesezeichenVerschieben(id, o.zahl("von") ?: return null,
                o.zahl("nach") ?: return null)
            "lz_entfernen" -> Aenderung.LesezeichenEntfernen(id, o.zahl("von") ?: return null)
            "o_neu" -> Aenderung.OrdnerNeu(id, o.text("titel").orEmpty(), o.zahl("nach") ?: return null)
            "o_aendern" -> Aenderung.OrdnerAendern(id, o.text("titel").orEmpty(), o.zahl("nach") ?: return null)
            "o_loeschen" -> Aenderung.OrdnerLoeschen(id)
            else -> null
        }
    }

    private fun JsonObject.text(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.zahl(k: String): Long? = (this[k] as? JsonPrimitive)?.longOrNull
}
