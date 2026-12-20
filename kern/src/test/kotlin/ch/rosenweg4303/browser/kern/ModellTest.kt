// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ModellTest {
    private val baum = Baum(
        listOf(
            Ordner(10, FesteOrdner.LEISTE, listOf(Lesezeichen(11, "Rosenweg", "https://www.rosenweg4303.ch/"))),
            Ordner(
                20,
                FesteOrdner.MOBIL,
                listOf(Ordner(21, "Reisen", listOf(Lesezeichen(22, "SBB", "https://sbb.ch")))),
            ),
            Lesezeichen(30, "Suche", "https://duckduckgo.com/"),
        ),
    )

    @Test
    fun findetAdresseUnabhaengigVonSchreibweise() {
        assertEquals(11L, baum.finde("HTTPS://WWW.Rosenweg4303.ch")!!.second.id)
        assertEquals(22L, baum.finde("https://sbb.ch/#oben")!!.second.id)
        assertEquals(21L, baum.finde("https://sbb.ch/")!!.first)
        assertNull(baum.finde("https://sbb.ch/fahrplan"))
    }

    @Test
    fun pfadUndInhalt() {
        assertEquals(listOf("Mobil", "Reisen"), baum.pfad(21).map { it.titel })
        assertEquals(listOf("SBB"), baum.inhalt(21).map { it.titel })
        assertEquals(3, baum.inhalt(WURZEL).size)
        assertNotNull(baum.fester(FesteOrdner.MOBIL))
    }

    @Test
    fun speicherformatHinUndZurueck() {
        val z = Zustand("anna", baum, "abc", listOf(
            Aenderung.LesezeichenNeu(-1001, "https://x.example", "X", 20),
            Aenderung.LesezeichenAendern(11, "https://www.rosenweg4303.ch/", "Rosenweg 4303"),
            Aenderung.LesezeichenVerschieben(22, 21, 20),
            Aenderung.LesezeichenEntfernen(30, WURZEL),
            Aenderung.OrdnerNeu(-1002, "Neu", WURZEL),
            Aenderung.OrdnerAendern(21, "Ferien", 20),
            Aenderung.OrdnerLoeschen(21),
        ), -1003)
        assertEquals(z, Speicherformat.lesen(Speicherformat.schreiben(z)))
    }

    @Test
    fun kaputteDateiGibtNichts() {
        assertNull(Speicherformat.lesen("{"))
        assertNull(Speicherformat.lesen("""{"v":99,"benutzer":"anna"}"""))
        assertNull(Speicherformat.lesen("[]"))
    }

    @Test
    fun bookmarksAntwortLesen() {
        val json = kotlinx.serialization.json.Json.parseToJsonElement(
            """[{"type":"folder","id":5,"title":"A","children":[{"type":"bookmark","id":6,"url":"https://a","title":""}]},
               {"type":"bookmark","id":7,"url":"https://b","title":"B"},{"type":"unbekannt","id":8}]""",
        ) as kotlinx.serialization.json.JsonArray
        val k = BookmarksApi.knoten(json)
        assertEquals(2, k.size)
        assertEquals("https://a", ((k[0] as Ordner).kinder.single() as Lesezeichen).titel)   // leerer Titel -> Adresse
    }
}
