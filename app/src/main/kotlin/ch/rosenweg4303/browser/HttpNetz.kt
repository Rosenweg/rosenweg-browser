// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import ch.rosenweg4303.browser.kern.Antwort
import ch.rosenweg4303.browser.kern.Netz
import java.net.HttpURLConnection
import java.net.URI

/** Netz fuer den Lesezeichen-Abgleich (nur HTTPS zur Nextcloud des Rosenwegs). */
class HttpNetz : Netz {
    override fun anfrage(methode: String, url: String, koerper: String?, kopf: Map<String, String>): Antwort {
        val v = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            v.requestMethod = methode
            v.connectTimeout = VERBINDEN_MS
            v.readTimeout = LESEN_MS
            v.useCaches = false
            v.instanceFollowRedirects = false
            kopf.forEach { (k, w) -> v.setRequestProperty(k, w) }
            if (koerper != null) {
                v.doOutput = true
                v.outputStream.use { it.write(koerper.toByteArray(Charsets.UTF_8)) }
            }
            val status = v.responseCode
            val strom = if (status in 200..399) v.inputStream else v.errorStream
            val text = strom?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
            return Antwort(status, text)
        } finally {
            v.disconnect()
        }
    }

    private companion object {
        const val VERBINDEN_MS = 15_000
        const val LESEN_MS = 30_000
    }
}
