// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.util.Base64

/** Eine HTTP-Anfrage; die App setzt sie mit HttpURLConnection um, die Tests mit einer Attrappe. */
fun interface Netz {
    fun anfrage(methode: String, url: String, koerper: String?, kopf: Map<String, String>): Antwort
}

data class Antwort(val status: Int, val text: String)

/** Fehler der Schnittstelle. [status] ist der HTTP-Status (0 = kein Netz). */
open class BookmarksFehler(val status: Int, nachricht: String, ursache: Throwable? = null) :
    Exception(nachricht, ursache)

/** Eintrag gibt es auf dem Server nicht (mehr), z.B. auf einem anderen Geraet geloescht. */
class NichtGefunden(nachricht: String) : BookmarksFehler(404, nachricht)

/** Ein anderer Client gleicht gerade ab (Sperre von Bookmarks, 423). */
class Gesperrt : BookmarksFehler(423, "Lesezeichen werden gerade auf einem anderen Geraet abgeglichen")

/** Zugang abgelehnt (App-Passwort widerrufen, Person abgemeldet). */
class NichtAngemeldet : BookmarksFehler(401, "Nextcloud lehnt den Zugang ab")

/**
 * REST-Schnittstelle von Nextcloud Bookmarks (v2), nur was Browser und Erweiterung brauchen.
 * https://nextcloud-bookmarks.readthedocs.io/en/latest/ — Antworten {status: "success"|"error", ...}.
 */
class BookmarksApi(
    private val netz: Netz,
    server: String,
    benutzer: String,
    passwort: String,
) {
    private val basis = server.trimEnd('/') + "/index.php/apps/bookmarks/public/rest/v2"
    private val kopf = mapOf(
        "Authorization" to "Basic " + Base64.getEncoder()
            .encodeToString("$benutzer:$passwort".toByteArray(Charsets.UTF_8)),
        "Accept" to "application/json",
        "Content-Type" to "application/json",
    )

    /** Pruefsumme des ganzen Baums: gleich = nichts geaendert (billiger als den Baum zu holen). */
    fun hash(): String = anfrage("GET", "/folder/$WURZEL/hash")["data"]?.jsonPrimitive?.contentOrNull
        ?: throw BookmarksFehler(0, "Antwort ohne Pruefsumme")

    /** Ganzer Baum der Person in der Reihenfolge des Servers. */
    fun baum(): Baum {
        val daten = anfrage("GET", "/folder/$WURZEL/children?layers=-1")["data"]?.jsonArray
            ?: throw BookmarksFehler(0, "Antwort ohne Daten")
        return Baum(knoten(daten))
    }

    fun lesezeichenAnlegen(url: String, titel: String, ordner: Long): Long {
        val koerper = buildJsonObject {
            put("url", url)
            put("title", titel)
            put("folders", buildJsonArray { add(JsonPrimitive(ordner)) })
        }
        return idAus(anfrage("POST", "/bookmark", koerper))
    }

    /** Titel und Adresse aendern; die Ordner bleiben (nur mit [ordner] gesetzt). */
    fun lesezeichenAendern(id: Long, url: String, titel: String, ordner: List<Long>) {
        val koerper = buildJsonObject {
            put("url", url)
            put("title", titel)
            put("folders", buildJsonArray { ordner.forEach { add(JsonPrimitive(it)) } })
        }
        anfrage("PUT", "/bookmark/$id", koerper)
    }

    /** Lesezeichen aus einem Ordner nehmen; liegt es in keinem mehr, loescht Bookmarks es ganz. */
    fun ausOrdnerEntfernen(ordner: Long, id: Long) {
        anfrage("DELETE", "/folder/$ordner/bookmarks/$id")
    }

    fun inOrdnerLegen(ordner: Long, id: Long) {
        anfrage("POST", "/folder/$ordner/bookmarks/$id")
    }

    fun ordnerAnlegen(titel: String, eltern: Long): Long {
        val koerper = buildJsonObject {
            put("title", titel)
            put("parent_folder", eltern)
        }
        return idAus(anfrage("POST", "/folder", koerper))
    }

    fun ordnerAendern(id: Long, titel: String, eltern: Long) {
        val koerper = buildJsonObject {
            put("title", titel)
            put("parent_folder", eltern)
        }
        anfrage("PUT", "/folder/$id", koerper)
    }

    fun ordnerLoeschen(id: Long) {
        anfrage("DELETE", "/folder/$id")
    }

    /** Sperre fuer die Dauer eines Abgleichs (Bookmarks gibt sie nach 30 min selbst frei). */
    fun sperren() {
        anfrage("POST", "/lock")
    }

    fun entsperren() {
        try {
            anfrage("DELETE", "/lock")
        } catch (_: BookmarksFehler) {
            // laeuft ohnehin ab; ein Fehler hier darf den Abgleich nicht verderben
        }
    }

    private fun anfrage(methode: String, pfad: String, koerper: JsonObject? = null): JsonObject {
        val a = try {
            netz.anfrage(methode, basis + pfad, koerper?.toString(), kopf)
        } catch (e: java.io.IOException) {
            throw BookmarksFehler(0, "Nextcloud nicht erreichbar: ${e.javaClass.simpleName}", e)
        }
        statusPruefen(a.status, "$methode $pfad")
        val json = try {
            Json.parseToJsonElement(a.text) as? JsonObject
        } catch (_: IllegalArgumentException) {
            null
        }
        if (a.status !in 200..299 || json == null) throw BookmarksFehler(a.status, "$methode $pfad: HTTP ${a.status}")
        if (json["status"]?.jsonPrimitive?.contentOrNull != "success") {
            val text = json["data"]?.let { meldung(it) } ?: "unbekannter Fehler"
            // Bookmarks meldet fehlende Eintraege teils mit 200/„error“ statt 404
            if (text.contains("not found", ignoreCase = true)) throw NichtGefunden("$methode $pfad: $text")
            throw BookmarksFehler(a.status, "$methode $pfad: $text")
        }
        return json
    }

    /** HTTP-Status mit eigener Bedeutung als eigener Fehler. */
    private fun statusPruefen(status: Int, was: String) {
        when (status) {
            401, 403 -> throw NichtAngemeldet()
            404 -> throw NichtGefunden(was)
            423 -> throw Gesperrt()
        }
    }

    private fun meldung(e: JsonElement): String = when (e) {
        is JsonArray -> e.joinToString("; ") { meldung(it) }
        is JsonPrimitive -> e.contentOrNull.orEmpty()
        else -> e.toString()
    }

    private fun idAus(antwort: JsonObject): Long =
        antwort["item"]?.jsonObject?.get("id")?.jsonPrimitive?.longOrNull
            ?: throw BookmarksFehler(0, "Antwort ohne neue Id")

    companion object {
        /** Kinder-Liste von /folder/:id/children in Knoten umwandeln (rekursiv). */
        internal fun knoten(liste: JsonArray): List<Knoten> = liste.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            val id = o["id"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null
            val titel = o["title"]?.jsonPrimitive?.contentOrNull.orEmpty()
            when (o["type"]?.jsonPrimitive?.contentOrNull) {
                "folder" -> Ordner(id, titel, (o["children"] as? JsonArray)?.let { knoten(it) }.orEmpty())
                "bookmark" -> o["url"]?.jsonPrimitive?.contentOrNull?.let { Lesezeichen(id, titel.ifEmpty { it }, it) }
                else -> null
            }
        }
    }
}
