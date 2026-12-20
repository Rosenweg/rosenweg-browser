// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdresseTest {
    private val ddg = Suchmaschine.DUCKDUCKGO

    @Test
    fun adressenWerdenGeoeffnet() {
        assertEquals("https://rosenweg4303.ch", Adresse.ausEingabe("rosenweg4303.ch", ddg))
        assertEquals("https://www.sbb.ch/fahrplan?x=1", Adresse.ausEingabe(" www.sbb.ch/fahrplan?x=1 ", ddg))
        assertEquals("http://192.168.1.1", Adresse.ausEingabe("http://192.168.1.1", ddg))
        assertEquals(
            "https://nextcloud.rosenweg4303.ch:8443/x",
            Adresse.ausEingabe("nextcloud.rosenweg4303.ch:8443/x", ddg),
        )
        assertEquals("https://[2001:db8::1]:8080/", Adresse.ausEingabe("[2001:db8::1]:8080/", ddg))
        assertEquals("about:blank", Adresse.ausEingabe("", ddg))
    }

    @Test
    fun allesAndereWirdGesucht() {
        assertEquals("https://duckduckgo.com/?q=wetter+kaiseraugst", Adresse.ausEingabe("wetter kaiseraugst", ddg))
        assertEquals(
            "https://duckduckgo.com/?q=javascript%3Aalert%281%29",
            Adresse.ausEingabe("javascript:alert(1)", ddg),
        )
        assertEquals("https://duckduckgo.com/?q=file%3A%2F%2F%2Fsdcard", Adresse.ausEingabe("file:///sdcard", ddg))
        assertEquals("https://www.google.com/search?q=%C3%A4pfel", Adresse.ausEingabe("äpfel", Suchmaschine.GOOGLE))
        assertEquals("https://duckduckgo.com/?q=hallo", Adresse.ausEingabe("hallo", ddg))
    }

    @Test
    fun suchmaschineNachKennung() {
        assertEquals(Suchmaschine.ECOSIA, Suchmaschine.von("ecosia"))
        assertEquals(Suchmaschine.DUCKDUCKGO, Suchmaschine.von(null))
        assertEquals(Suchmaschine.DUCKDUCKGO, Suchmaschine.von("bing"))
    }

    @Test
    fun wasDerBrowserSelbstLaedt() {
        assertTrue(Adresse.selbstLaden("https://a.ch"))
        assertFalse(Adresse.selbstLaden("tel:+41611234567"))
        assertTrue(Adresse.anAndereApp("tel:+41611234567"))
        assertTrue(Adresse.anAndereApp("MAILTO:a@b.ch"))
        assertFalse(Adresse.anAndereApp("file:///etc/passwd"))
        assertEquals("rosenweg4303.ch/apps", Adresse.kurz("https://rosenweg4303.ch/apps/"))
    }
}
