// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings

/** Ein Tab: Gecko-Sitzung plus was die Leiste anzeigt. Nur im Speicher (Sitzungsdaten). */
class Tab(val session: GeckoSession) {
    var titel = ""
    var url = ""
    var laedt = false
    var fortschritt = 0
    var zurueck = false
    var vor = false
    var desktop = false
    var zustand: GeckoSession.SessionState? = null

    /** Von diesem Tab geoeffnet (window.open, Link in neuem Tab): Zurueck schliesst und kehrt dorthin. */
    var eltern: Tab? = null

    val leer: Boolean get() = url.isEmpty() || url == "about:blank"

    companion object {
        fun neu(): Tab = Tab(
            GeckoSession(
                GeckoSessionSettings.Builder()
                    .useTrackingProtection(true)
                    .suspendMediaWhenInactive(true)
                    .build(),
            ),
        )
    }
}

/** Offene Tabs des Prozesses (ueberleben eine neu erzeugte Activity). */
class Tabs {
    val liste = mutableListOf<Tab>()
    var aktiv: Tab? = null

    fun alleSchliessen() {
        liste.forEach { it.session.close() }
        liste.clear()
        aktiv = null
    }
}
