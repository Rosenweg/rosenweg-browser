// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import java.net.URLEncoder

/** Suchmaschinen zur Wahl; Standard DuckDuckGo (Entscheid Stefan 20.12.2026). */
enum class Suchmaschine(val kennung: String, val anzeige: String, private val vorlage: String) {
    DUCKDUCKGO("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q=%s"),
    STARTPAGE("startpage", "Startpage", "https://www.startpage.com/do/search?query=%s"),
    ECOSIA("ecosia", "Ecosia", "https://www.ecosia.org/search?q=%s"),
    GOOGLE("google", "Google", "https://www.google.com/search?q=%s"),
    ;

    fun suche(text: String): String = vorlage.replace("%s", URLEncoder.encode(text, Charsets.UTF_8))

    companion object {
        val STANDARD = DUCKDUCKGO
        fun von(kennung: String?): Suchmaschine = entries.firstOrNull { it.kennung == kennung } ?: STANDARD
    }
}

/**
 * Eingabe der Adressleiste: Adresse oder Suche. Erlaubt sind nur http/https (und about:blank);
 * alles andere (javascript:, file:, content:, intent: …) wird gesucht statt geoeffnet.
 */
object Adresse {
    private val HOST = Regex(
        "^(localhost|\\[[0-9a-fA-F:.]+]|[0-9]{1,3}(\\.[0-9]{1,3}){3}|([a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,63})" +
            "(:[0-9]{1,5})?([/?#].*)?$",
    )

    fun ausEingabe(eingabe: String, suchmaschine: Suchmaschine): String {
        val t = eingabe.trim()
        val klein = t.lowercase()
        return when {
            t.isEmpty() -> "about:blank"
            klein.startsWith("http://") || klein.startsWith("https://") -> t
            klein == "about:blank" -> klein
            // auch "rosenweg4303.ch:8443/x" (sieht aus wie ein Schema, ist Host mit Port)
            !t.contains(' ') && HOST.matches(t) -> "https://$t"
            else -> suchmaschine.suche(t)
        }
    }

    /** Darf der Browser diese Adresse selbst laden? (Rest geht an andere Apps oder wird abgelehnt) */
    fun selbstLaden(url: String): Boolean {
        val k = url.lowercase()
        return k.startsWith("http://") || k.startsWith("https://") || k == "about:blank" ||
            k.startsWith("data:") || k.startsWith("blob:") || k.startsWith("about:")
    }

    /** Schemata, die eine andere App des Telefons oeffnet (Anruf, Mail, SMS, Karte). */
    fun anAndereApp(url: String): Boolean {
        val schema = url.substringBefore(':').lowercase()
        return schema in setOf("tel", "mailto", "sms", "smsto", "geo", "market", "intent")
    }

    /** Fuer die Anzeige in der Adressleiste: ohne https:// und ohne Schluss-Schraegstrich. */
    fun kurz(url: String): String = url.removePrefix("https://").removeSuffix("/")
}
