// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser.kern

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AbgleichTest {
    private val server = "https://nextcloud.rosenweg4303.ch"

    private fun api(nc: FalscheNextcloud, pw: String = "pw") = BookmarksApi(nc, server, "anna", pw)

    @Test
    fun ersterAbgleichHoltDenBaum() {
        val nc = FalscheNextcloud()
        val leiste = nc.ordner(FesteOrdner.LEISTE)
        nc.lesezeichen("https://www.rosenweg4303.ch/", "Rosenweg", leiste)
        nc.lesezeichen("https://duckduckgo.com/", "Suche")
        val e = Abgleich.ausfuehren(api(nc), Zustand("anna"))
        assertNull(e.fehler)
        assertTrue(e.geaendert)
        val b = e.zustand.baum
        assertEquals(listOf(FesteOrdner.LEISTE, "Suche"), b.kinder.map { it.titel })
        assertEquals("Rosenweg", b.fester(FesteOrdner.LEISTE)!!.kinder.single().titel)
        assertNotNull(e.zustand.hash)
    }

    @Test
    fun unveraendertKostetNurDiePruefsumme() {
        val nc = FalscheNextcloud()
        nc.lesezeichen("https://a.example/", "A")
        val z = Abgleich.ausfuehren(api(nc), Zustand("anna")).zustand
        nc.aufrufe.clear()
        val e = Abgleich.ausfuehren(api(nc), z)
        assertFalse(e.geaendert)
        assertEquals(listOf("GET /folder/-1/hash"), nc.aufrufe)
    }

    @Test
    fun neuerOrdnerMitLesezeichenWirdHochgeladen() {
        val nc = FalscheNextcloud()
        var z = Abgleich.ausfuehren(api(nc), Zustand("anna")).zustand
        val (oid, z1) = z.neueId(); z = z1.mit(Aenderung.OrdnerNeu(oid, FesteOrdner.MOBIL, WURZEL))
        val (lid, z2) = z.neueId(); z = z2.mit(Aenderung.LesezeichenNeu(lid, "https://b.example/", "B", oid))
        // sofort sichtbar, mit vorlaeufigen Ids
        assertEquals("B", z.angezeigt.fester(FesteOrdner.MOBIL)!!.kinder.single().titel)
        val e = Abgleich.ausfuehren(api(nc), z)
        assertNull(e.fehler)
        assertTrue(e.zustand.offen.isEmpty())
        val mobil = e.zustand.baum.fester(FesteOrdner.MOBIL)!!
        assertTrue(mobil.id > 0)
        val lz = mobil.kinder.single() as Lesezeichen
        assertTrue(lz.id > 0)
        assertEquals(listOf(mobil.id), nc.ordnerVon(lz.id))
        assertFalse("Sperre wieder frei", nc.gesperrt)
    }

    @Test
    fun anderswoGeloeschtesWirdUebersprungen() {
        val nc = FalscheNextcloud()
        val id = nc.lesezeichen("https://c.example/", "C")
        var z = Abgleich.ausfuehren(api(nc), Zustand("anna")).zustand
        z = z.mit(Aenderung.LesezeichenEntfernen(id, WURZEL))
        // auf einem anderen Geraet schon weg
        api(nc).ausOrdnerEntfernen(WURZEL, id)
        val (nid, z1) = z.neueId()
        z = z1.mit(Aenderung.LesezeichenNeu(nid, "https://d.example/", "D", WURZEL))
        val e = Abgleich.ausfuehren(api(nc), z)
        assertNull(e.fehler)
        assertEquals(listOf("D"), e.zustand.baum.kinder.map { it.titel })
    }

    @Test
    fun gesperrtVonAnderenBehaeltAllesOffen() {
        val nc = FalscheNextcloud()
        val z = Zustand("anna").mit(Aenderung.LesezeichenNeu(VORLAEUFIG_AB - 1, "https://e.example/", "E", WURZEL))
        nc.gesperrtVonAnderen = true
        val e = Abgleich.ausfuehren(api(nc), z)
        assertTrue(e.fehler is Gesperrt)
        assertEquals(z.offen, e.zustand.offen)
        assertEquals(0, nc.anzahlLesezeichen())
    }

    @Test
    fun abbruchMittendrinBehaeltDenRestMitServerIds() {
        val nc = FalscheNextcloud()
        var z = Zustand("anna")
        val (oid, z1) = z.neueId(); z = z1.mit(Aenderung.OrdnerNeu(oid, "Reisen", WURZEL))
        val (lid, z2) = z.neueId(); z = z2.mit(Aenderung.LesezeichenNeu(lid, "https://f.example/", "F", oid))
        nc.fehlerBeiAufruf = 3   // lock, Ordner anlegen gehen; das Lesezeichen scheitert
        val e = Abgleich.ausfuehren(api(nc), z)
        assertNotNull(e.fehler)
        val rest = e.zustand.offen.single() as Aenderung.LesezeichenNeu
        assertTrue("Ordner-Id ersetzt", rest.ordner > 0)
        assertEquals("Reisen", e.zustand.angezeigt.kinder.single().titel)
        assertEquals("F", (e.zustand.angezeigt.kinder.single() as Ordner).kinder.single().titel)
        nc.fehlerBeiAufruf = null
        nc.aufrufe.clear()
        val weiter = Abgleich.ausfuehren(api(nc), e.zustand)
        assertNull(weiter.fehler)
        assertEquals(1, nc.anzahlLesezeichen())
        val lz = (weiter.zustand.baum.kinder.single() as Ordner).kinder.single()
        assertEquals(listOf(rest.ordner), nc.ordnerVon(lz.id))
    }

    @Test
    fun verschiebenUndUmbenennen() {
        val nc = FalscheNextcloud()
        val a = nc.ordner("A")
        val b = nc.ordner("B")
        val id = nc.lesezeichen("https://g.example/", "G", a)
        var z = Abgleich.ausfuehren(api(nc), Zustand("anna")).zustand
        z = z.mit(Aenderung.LesezeichenVerschieben(id, a, b))
            .mit(Aenderung.LesezeichenAendern(id, "https://g.example/neu", "G2"))
        assertEquals("G2", (z.angezeigt.inhalt(b).single() as Lesezeichen).titel)
        val e = Abgleich.ausfuehren(api(nc), z)
        assertNull(e.fehler)
        assertEquals(listOf(b), nc.ordnerVon(id))
        assertEquals("G2", nc.titelVon(id))
        assertTrue(e.zustand.baum.inhalt(a).isEmpty())
    }

    @Test
    fun falschesPasswortMeldetNichtAngemeldet() {
        val nc = FalscheNextcloud()
        val e = Abgleich.ausfuehren(api(nc, "falsch"), Zustand("anna"))
        assertTrue(e.fehler is NichtAngemeldet)
    }

    @Test
    fun ordnerNichtInSichSelbstVerschieben() {
        val b = Baum(listOf(Ordner(1, "A", listOf(Ordner(2, "B")))))
        val nachher = b.anwenden(Aenderung.OrdnerAendern(1, "A2", 2))
        assertEquals("A2", nachher.kinder.single().titel)
        assertEquals(2L, (nachher.kinder.single() as Ordner).kinder.single().id)
    }
}
