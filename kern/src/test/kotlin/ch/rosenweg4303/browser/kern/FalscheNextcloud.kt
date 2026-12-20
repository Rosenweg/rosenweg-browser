// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Nextcloud Bookmarks im Speicher, so weit Browser und Abgleich es brauchen: Ordner mit
 * Reihenfolge, Lesezeichen in einem oder mehreren Ordnern, gleiche Adresse = gleiches Lesezeichen,
 * Sperre, Pruefsumme. Antworten wie die echte App (status/data/item).
 */
class FalscheNextcloud(private val passwort: String = "pw") : Netz {
    private class O(val id: Long, var titel: String, var eltern: Long)
    private class L(val id: Long, var url: String, var titel: String, val ordner: MutableList<Long>)

    private val ordner = mutableMapOf<Long, O>()
    private val lesezeichen = mutableMapOf<Long, L>()
    /** Reihenfolge je Ordner: ("folder"|"bookmark", id) */
    private val reihe = mutableMapOf<Long, MutableList<Pair<String, Long>>>(WURZEL to mutableListOf())
    private var naechste = 100L
    var gesperrtVonAnderen = false
    var gesperrt = false
    var fehlerBeiAufruf: Int? = null
    val aufrufe = mutableListOf<String>()

    fun ordner(titel: String, eltern: Long = WURZEL): Long {
        val id = naechste++
        ordner[id] = O(id, titel, eltern)
        reihe[id] = mutableListOf()
        reihe.getValue(eltern) += "folder" to id
        return id
    }

    fun lesezeichen(url: String, titel: String, ordnerId: Long = WURZEL): Long {
        lesezeichen.values.firstOrNull { it.url == url }?.let { l ->
            if (ordnerId !in l.ordner) {
                l.ordner += ordnerId
                reihe.getValue(ordnerId) += "bookmark" to l.id
            }
            return l.id
        }
        val id = naechste++
        lesezeichen[id] = L(id, url, titel, mutableListOf(ordnerId))
        reihe.getValue(ordnerId) += "bookmark" to id
        return id
    }

    fun titelVon(id: Long) = lesezeichen[id]?.titel ?: ordner[id]?.titel
    fun ordnerVon(id: Long) = lesezeichen[id]?.ordner?.toList()
    fun anzahlLesezeichen() = lesezeichen.size

    override fun anfrage(methode: String, url: String, koerper: String?, kopf: Map<String, String>): Antwort {
        val pfad = url.substringAfter("/public/rest/v2")
        aufrufe += "$methode ${pfad.substringBefore('?')}"
        val erwartet = "Basic " + java.util.Base64.getEncoder().encodeToString("anna:$passwort".toByteArray())
        if (kopf["Authorization"] != erwartet) return Antwort(401, "")
        fehlerBeiAufruf?.let { if (aufrufe.size >= it) return Antwort(500, "{}") }
        val k = koerper?.let { Json.parseToJsonElement(it) as JsonObject }
        val teile = pfad.substringBefore('?').trim('/').split('/')
        return when {
            methode == "POST" && pfad == "/lock" ->
                if (gesperrtVonAnderen) Antwort(423, "{}") else { gesperrt = true; ok() }
            methode == "DELETE" && pfad == "/lock" -> { gesperrt = false; ok() }
            methode == "GET" && teile.size == 3 && teile[2] == "hash" -> ok("data", JsonPrimitive(pruefsumme()))
            methode == "GET" && teile.size == 3 && teile[2] == "children" -> ok("data", kinder(teile[1].toLong()))
            methode == "POST" && pfad == "/bookmark" -> {
                val ziel = (k!!["folders"] as JsonArray).first().jsonPrimitive.longOrNull!!
                if (ziel != WURZEL && ziel !in ordner) return nichtDa()
                ok("item", buildJsonObject { put("id", lesezeichen(k.s("url"), k.s("title"), ziel)) })
            }
            methode == "PUT" && teile[0] == "bookmark" -> {
                val l = lesezeichen[teile[1].toLong()] ?: return nichtDa()
                l.url = k!!.s("url"); l.titel = k.s("title")
                ok()
            }
            methode == "POST" && teile[0] == "folder" && teile.size == 1 -> {
                val eltern = k!!["parent_folder"]!!.jsonPrimitive.longOrNull!!
                if (eltern != WURZEL && eltern !in ordner) return nichtDa()
                ok("item", buildJsonObject { put("id", ordner(k.s("title"), eltern)) })
            }
            methode == "PUT" && teile[0] == "folder" && teile.size == 2 -> {
                val o = ordner[teile[1].toLong()] ?: return nichtDa()
                val neu = k!!["parent_folder"]!!.jsonPrimitive.longOrNull!!
                o.titel = k.s("title")
                if (neu != o.eltern) {
                    reihe.getValue(o.eltern).remove("folder" to o.id)
                    reihe.getValue(neu) += "folder" to o.id
                    o.eltern = neu
                }
                ok()
            }
            methode == "DELETE" && teile[0] == "folder" && teile.size == 2 -> {
                val o = ordner[teile[1].toLong()] ?: return nichtDa()
                ordnerWeg(o.id)
                ok()
            }
            teile.size == 4 && teile[0] == "folder" && teile[2] == "bookmarks" -> {
                val oid = teile[1].toLong()
                val l = lesezeichen[teile[3].toLong()] ?: return nichtDa()
                if (oid != WURZEL && oid !in ordner) return nichtDa()
                if (methode == "POST") {
                    if (oid !in l.ordner) { l.ordner += oid; reihe.getValue(oid) += "bookmark" to l.id }
                } else {
                    l.ordner.remove(oid); reihe.getValue(oid).remove("bookmark" to l.id)
                    if (l.ordner.isEmpty()) lesezeichen.remove(l.id)
                }
                ok()
            }
            else -> Antwort(404, "{}")
        }
    }

    private fun ordnerWeg(id: Long) {
        val o = ordner.remove(id) ?: return
        reihe.getValue(o.eltern).remove("folder" to id)
        for ((art, kid) in reihe.remove(id).orEmpty()) {
            if (art == "folder") ordnerWeg(kid) else lesezeichen[kid]?.let { l ->
                l.ordner.remove(id)
                if (l.ordner.isEmpty()) lesezeichen.remove(kid)
            }
        }
    }

    private fun kinder(id: Long): JsonArray = buildJsonArray {
        for ((art, kid) in reihe[id].orEmpty()) add(
            if (art == "folder") buildJsonObject {
                put("type", "folder"); put("id", kid); put("title", ordner.getValue(kid).titel)
                put("userId", "anna"); put("children", kinder(kid))
            } else buildJsonObject {
                val l = lesezeichen.getValue(kid)
                put("type", "bookmark"); put("id", kid); put("url", l.url); put("title", l.titel)
                put("description", ""); put("folders", buildJsonArray { l.ordner.forEach { add(JsonPrimitive(it)) } })
            },
        )
    }

    private fun pruefsumme() = kinder(WURZEL).toString().hashCode().toString(16)

    private fun ok(feld: String? = null, wert: kotlinx.serialization.json.JsonElement? = null) =
        Antwort(200, buildJsonObject { put("status", "success"); if (feld != null) put(feld, wert!!) }.toString())

    private fun nichtDa() = Antwort(404, """{"status":"error","data":["Not found"]}""")

    private fun JsonObject.s(f: String) = (this[f] as JsonPrimitive).contentOrNull.orEmpty()
}
