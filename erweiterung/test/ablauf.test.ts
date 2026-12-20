// SPDX-License-Identifier: GPL-3.0-or-later
// Abgleich von Anfang bis Ende: falscher Browser (Firefox/Chromium) <-> falsche Nextcloud.
import { describe, expect, it } from "vitest";
import { type Antworten, abgleichen } from "../src/abgleich/ablauf.js";
import type { Stand } from "../src/abgleich/modell.js";
import { BookmarksApi, Gesperrt } from "../src/api/bookmarks.js";
import { LokalSeite, type Ziel } from "../src/browser/lokal.js";
import { FalscheNextcloud } from "./falsche-nextcloud.js";
import { FalscherBrowser } from "./falscher-browser.js";

function geraet(ziel: Ziel, nc: FalscheNextcloud) {
  const b = new FalscherBrowser(ziel);
  const lokal = new LokalSeite(b.bookmarks, ziel);
  const g = {
    b,
    stand: null as Stand | null,
    lauf: (antworten: Antworten = {}) =>
      abgleichen(
        {
          api: new BookmarksApi(nc.netz, nc.zugang()),
          lokal,
          andereAlsUnterordner: ziel === "chromium",
          benutzer: nc.benutzer,
          speichern: (s) => {
            g.stand = s;
            return Promise.resolve();
          },
        },
        g.stand,
        antworten,
      ),
    /** erster Abgleich mit Zustimmung */
    einrichten: async () => {
      const r = await g.lauf();
      if (r.art === "rueckfrage") return g.lauf({ erster: true });
      return r;
    },
  };
  return g;
}

const LEISTE = "Lesezeichenleiste";
const MENUE = "Lesezeichen-Menü";

describe("erster Abgleich", () => {
  it("fragt mit Zahlen und fuehrt dann zusammen, ohne Doppel und ohne zu loeschen", async () => {
    const nc = new FalscheNextcloud();
    const l = nc.ordnerNeu(LEISTE);
    nc.lesezeichenNeu("https://rosenweg4303.ch/", "Rosenweg", l);
    nc.lesezeichenNeu("https://srf.ch/", "SRF", l);
    const g = geraet("firefox", nc);
    g.b.lz("Rosenweg Startseite", "https://rosenweg4303.ch", g.b.leiste);
    g.b.lz("Wetter", "https://meteoschweiz.admin.ch/", g.b.leiste);
    const reisen = g.b.ordner("Reisen", g.b.menue);
    g.b.lz("SBB", "https://sbb.ch/", reisen);

    const frage = await g.lauf();
    expect(frage).toEqual({ art: "rueckfrage", frage: { art: "erster", zahlen: { lokal: 3, konto: 2, gleich: 1 } } });
    expect(nc.inhalt(l)).toHaveLength(2);
    expect(g.stand).toBeNull();

    expect((await g.lauf({ erster: true })).art).toBe("fertig");
    // Reihenfolge des Browsers, Neues vom Server nach seinem Vorgaenger eingereiht; Titel des Servers
    expect(g.b.inhalt(g.b.leiste)).toEqual([
      "Rosenweg <https://rosenweg4303.ch/>",
      "SRF <https://srf.ch/>",
      "Wetter <https://meteoschweiz.admin.ch/>",
    ]);
    expect(nc.inhalt(l)).toEqual(g.b.inhalt(g.b.leiste));
    expect(nc.inhalt(nc.fester(MENUE)!)).toEqual(["Reisen/"]);
    expect(nc.inhalt(nc.ordnerMitTitel("Reisen")!)).toEqual(["SBB <https://sbb.ch/>"]);
    expect(nc.fester("Mobil")).toBeDefined();
    expect(nc.fester("Andere Lesezeichen")).toBeUndefined(); // Firefox: erst wenn dort etwas liegt
    expect(nc.gesperrt).toBe(false);

    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("fragt nicht, wenn es nichts abzugleichen gibt", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    expect((await g.lauf()).art).toBe("fertig");
  });

  it("anderer Nextcloud-Benutzer gilt als erster Abgleich", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    await g.einrichten();
    g.stand = { ...g.stand!, benutzer: "bert" };
    g.b.lz("B", "https://b.ch/", g.b.leiste);
    expect(await g.lauf()).toMatchObject({ art: "rueckfrage", frage: { art: "erster", zahlen: { lokal: 2, konto: 1, gleich: 1 } } });
  });
});

describe("laufender Abgleich", () => {
  it("traegt Aenderungen in beide Richtungen ein", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const a = g.b.lz("A", "https://a.ch/", g.b.leiste);
    g.b.lz("B", "https://b.ch/", g.b.leiste);
    await g.einrichten();
    const leiste = nc.fester(LEISTE)!;

    await g.b.bookmarks.update(a, { title: "A neu" });
    nc.lesezeichenNeu("https://c.ch/", "C", leiste);
    await g.lauf();
    expect(g.b.inhalt(g.b.leiste)).toEqual(["A neu <https://a.ch/>", "B <https://b.ch/>", "C <https://c.ch/>"]);
    expect(nc.inhalt(leiste)).toEqual(g.b.inhalt(g.b.leiste));
  });

  it("verschiebt Lesezeichen und Ordner", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    const a = g.b.lz("A", "https://a.ch/", g.b.leiste);
    const o = g.b.ordner("Ordner", g.b.leiste);
    await g.einrichten();
    await g.b.bookmarks.move(a, { parentId: o });
    await g.b.bookmarks.move(o, { parentId: g.b.menue });
    await g.lauf();
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual([]);
    expect(nc.inhalt(nc.fester(MENUE)!)).toEqual(["Ordner/"]);
    expect(nc.inhalt(nc.ordnerMitTitel("Ordner")!)).toEqual(["A <https://a.ch/>"]);
    expect(nc.lesezeichenMitUrl("https://a.ch/")!.ordner).toHaveLength(1);
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("loescht auf beiden Seiten", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const a = g.b.lz("A", "https://a.ch/", g.b.leiste);
    for (const x of ["b", "c", "d", "e", "f", "g"]) g.b.lz(x, `https://${x}.ch/`, g.b.leiste);
    const o = g.b.ordner("Alt", g.b.menue);
    g.b.lz("X", "https://x.ch/", o);
    await g.einrichten();

    await g.b.bookmarks.remove(a);
    nc.ordnerLoeschenDirekt(nc.ordnerMitTitel("Alt")!);
    await g.lauf();
    expect(nc.lesezeichenMitUrl("https://a.ch/")).toBeUndefined();
    expect(g.b.findeTitel("Alt")).toBeUndefined();
    expect(g.b.inhalt(g.b.menue)).toEqual([]);
  });

  it("Aenderung schlaegt Loeschung: geloeschter Ordner kommt mit dem Geaenderten zurueck", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    for (let i = 0; i < 10; i++) g.b.lz(`L${i}`, `https://l${i}.ch/`, g.b.leiste);
    const o = g.b.ordner("Projekt", g.b.menue);
    g.b.lz("Alt", "https://alt.ch/", o);
    g.b.lz("Wichtig", "https://wichtig.ch/", o);
    await g.einrichten();

    await g.b.bookmarks.removeTree(o);
    const wichtig = nc.lesezeichenMitUrl("https://wichtig.ch/")!;
    nc.aendernDirekt(wichtig.id, "Sehr wichtig");
    nc.lesezeichenNeu("https://neu.ch/", "Neu", nc.ordnerMitTitel("Projekt"));
    await g.lauf();

    const p = g.b.findeTitel("Projekt")!;
    expect(g.b.inhalt(p)).toEqual(["Sehr wichtig <https://wichtig.ch/>", "Neu <https://neu.ch/>"]);
    expect(nc.inhalt(nc.ordnerMitTitel("Projekt")!)).toEqual(g.b.inhalt(p));
    expect(nc.lesezeichenMitUrl("https://alt.ch/")).toBeUndefined();
  });

  it("gleichzeitig umbenannt: der Server gewinnt", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const a = g.b.lz("A", "https://a.ch/", g.b.leiste);
    await g.einrichten();
    await g.b.bookmarks.update(a, { title: "Browser" });
    nc.aendernDirekt(nc.lesezeichenMitUrl("https://a.ch/")!.id, "Server");
    await g.lauf();
    expect(g.b.inhalt(g.b.leiste)).toEqual(["Server <https://a.ch/>"]);
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual(["Server <https://a.ch/>"]);
  });

  it("uebernimmt die Reihenfolge der Seite, die umsortiert hat", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const ids = ["a", "b", "c", "d"].map((x) => g.b.lz(x, `https://${x}.ch/`, g.b.leiste));
    await g.einrichten();
    await g.b.bookmarks.move(ids[3]!, { parentId: g.b.leiste, index: 0 });
    await g.b.bookmarks.move(ids[0]!, { parentId: g.b.leiste, index: 4 }); // Chromium: hinter das Ende
    await g.lauf();
    const soll = ["d <https://d.ch/>", "b <https://b.ch/>", "c <https://c.ch/>", "a <https://a.ch/>"];
    expect(g.b.inhalt(g.b.leiste)).toEqual(soll);
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual(soll);

    // jetzt sortiert der Server um
    const leiste = nc.fester(LEISTE)!;
    const reihe = ["c", "a", "d", "b"].map((x) => ({ type: "bookmark", id: nc.lesezeichenMitUrl(`https://${x}.ch/`)!.id }));
    await nc.netz(`${nc.server}/index.php/apps/bookmarks/public/rest/v2/folder/${leiste}/childorder`, {
      method: "PATCH",
      headers: { Authorization: "Basic " + btoa("anna:pw") },
      body: JSON.stringify({ data: reihe }),
    });
    await g.lauf();
    expect(g.b.inhalt(g.b.leiste)).toEqual(["c <https://c.ch/>", "a <https://a.ch/>", "d <https://d.ch/>", "b <https://b.ch/>"]);
  });

  it("neu vergebene Ids im Browser (Sicherung zurueckgespielt): nichts loeschen, nichts doppelt", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    for (let i = 0; i < 20; i++) g.b.lz(`L${i}`, `https://l${i}.ch/`, g.b.leiste);
    const o = g.b.ordner("Ordner", g.b.menue);
    g.b.lz("X", "https://x.ch/", o);
    await g.einrichten();
    g.b.idsNeuVergeben();
    nc.aufrufe.length = 0;
    expect((await g.lauf()).art).toBe("fertig");
    expect(nc.aufrufe.filter((a) => !a.startsWith("GET") && !a.endsWith("/lock"))).toEqual([]);
    expect(nc.anzahlLesezeichen()).toBe(21);
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("Trennlinien, javascript:-Lesezeichen und Doppel im selben Ordner bleiben nur im Browser", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    g.b.trenner(g.b.leiste);
    g.b.lz("Bookmarklet", "javascript:alert(1)", g.b.leiste);
    g.b.lz("A doppelt", "https://a.ch/", g.b.leiste);
    await g.einrichten();
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual(["A <https://a.ch/>"]);
    expect(g.b.inhalt(g.b.leiste)).toHaveLength(4);
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
    expect(g.b.inhalt(g.b.leiste)).toHaveLength(4);
  });

  it("Server gleicht Adressen an (Schluss-Schraegstrich): kein Hin und Her", async () => {
    const nc = new FalscheNextcloud();
    nc.urlAngleichen = true;
    const g = geraet("firefox", nc);
    g.b.lz("A", "https://a.ch", g.b.leiste);
    await g.einrichten();
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual(["A <https://a.ch/>"]);
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("Ring (lokal A in B, auf dem Server B in A) endet ohne Verlust", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const a = g.b.ordner("A", g.b.leiste);
    const b = g.b.ordner("B", g.b.leiste);
    g.b.lz("in A", "https://in-a.ch/", a);
    g.b.lz("in B", "https://in-b.ch/", b);
    await g.einrichten();
    await g.b.bookmarks.move(a, { parentId: b });
    const sA = nc.ordnerMitTitel("A")!;
    const sB = nc.ordnerMitTitel("B")!;
    await nc.netz(`${nc.server}/index.php/apps/bookmarks/public/rest/v2/folder/${sB}`, {
      method: "PUT",
      headers: { Authorization: "Basic " + btoa("anna:pw") },
      body: JSON.stringify({ title: "B", parent_folder: sA }),
    });
    await g.lauf();
    // Server gewinnt: B liegt in A
    expect(g.b.inhalt(g.b.leiste)).toEqual(["A/"]);
    expect(g.b.inhalt(a)).toEqual(["in A <https://in-a.ch/>", "B/"]);
    expect(g.b.inhalt(b)).toEqual(["in B <https://in-b.ch/>"]);
    expect(nc.anzahlLesezeichen()).toBe(2);
  });
});

describe("Schutz gegen Massenloeschung", () => {
  async function eingerichtet() {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    const o = g.b.ordner("Viele", g.b.menue);
    for (let i = 0; i < 60; i++) g.b.lz(`L${i}`, `https://l${i}.ch/`, o);
    await g.einrichten();
    return { nc, g, o };
  }

  it("haelt an und fragt, wenn im Browser fast alles verschwindet", async () => {
    const { nc, g, o } = await eingerichtet();
    await g.b.bookmarks.removeTree(o);
    const r = await g.lauf();
    expect(r).toEqual({ art: "rueckfrage", frage: { art: "loeschen", seite: "server", anzahl: 61, bestand: 61 } });
    expect(nc.anzahlLesezeichen()).toBe(60);
    expect(nc.gesperrt).toBe(false);
  });

  it("Wiederherstellen holt alles zurueck", async () => {
    const { nc, g, o } = await eingerichtet();
    await g.b.bookmarks.removeTree(o);
    await g.lauf();
    expect((await g.lauf({ loeschen: "wiederherstellen" })).art).toBe("fertig");
    expect(g.b.anzahlLesezeichen()).toBe(60);
    expect(nc.anzahlLesezeichen()).toBe(60);
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("Ausfuehren loescht", async () => {
    const { nc, g, o } = await eingerichtet();
    await g.b.bookmarks.removeTree(o);
    expect((await g.lauf({ loeschen: "ausfuehren" })).art).toBe("fertig");
    expect(nc.anzahlLesezeichen()).toBe(0);
  });

  it("gilt auch in die andere Richtung (Ordner im Konto geloescht)", async () => {
    const { nc, g } = await eingerichtet();
    nc.ordnerLoeschenDirekt(nc.fester(MENUE)!);
    const r = await g.lauf();
    expect(r).toMatchObject({ art: "rueckfrage", frage: { art: "loeschen", seite: "lokal", anzahl: 61 } });
    expect(g.b.anzahlLesezeichen()).toBe(60);
  });
});

describe("Firefox und Chromium am selben Konto", () => {
  it("Weitere Lesezeichen von Firefox erscheinen in Chromium als Unterordner und gehen zurueck", async () => {
    const nc = new FalscheNextcloud();
    const ff = geraet("firefox", nc);
    const cr = geraet("chromium", nc);
    ff.b.lz("Leiste FF", "https://ff.ch/", ff.b.leiste);
    ff.b.lz("Unsortiert", "https://unsortiert.ch/", ff.b.andere!);
    cr.b.lz("Menue CR", "https://cr.ch/", cr.b.menue);
    await ff.einrichten();
    await cr.einrichten();
    await ff.lauf();

    const andere = cr.b.findeTitel("Andere Lesezeichen")!;
    expect(cr.b.inhalt(cr.b.menue)).toEqual(["Menue CR <https://cr.ch/>", "Andere Lesezeichen/"]);
    expect(cr.b.inhalt(andere)).toEqual(["Unsortiert <https://unsortiert.ch/>"]);
    expect(nc.inhalt(nc.fester(MENUE)!)).toEqual(["Menue CR <https://cr.ch/>"]);
    expect(ff.b.inhalt(ff.b.menue)).toEqual(["Menue CR <https://cr.ch/>"]);
    expect(ff.b.inhalt(ff.b.leiste)).toEqual(cr.b.inhalt(cr.b.leiste));

    cr.b.lz("Von Chromium", "https://von-cr.ch/", andere);
    await cr.lauf();
    await ff.lauf();
    expect(ff.b.inhalt(ff.b.andere!)).toEqual(["Unsortiert <https://unsortiert.ch/>", "Von Chromium <https://von-cr.ch/>"]);
    expect(await cr.lauf()).toEqual({ art: "unveraendert" });
    expect(await ff.lauf()).toEqual({ art: "unveraendert" });
  });
});

describe("Fehler", () => {
  it("anderes Geraet gleicht ab (423): nichts geaendert", async () => {
    const nc = new FalscheNextcloud();
    nc.gesperrtVonAnderen = true;
    const g = geraet("firefox", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    await expect(g.lauf()).rejects.toBeInstanceOf(Gesperrt);
    expect(nc.anzahlLesezeichen()).toBe(0);
  });

  it("Abbruch mitten im Hochladen: naechster Abgleich ohne Doppel und ohne Verlust", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("chromium", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    await g.einrichten();
    for (let i = 0; i < 8; i++) g.b.lz(`N${i}`, `https://n${i}.ch/`, g.b.leiste);
    nc.fehlerAbAufruf = nc.aufrufe.length + 8; // einige Anlegen gehen durch, dann 500
    await expect(g.lauf()).rejects.toThrow();
    expect(nc.gesperrt).toBe(true); // entsperren ging auch schief; Bookmarks gibt nach 30 min frei
    nc.gesperrt = false;
    nc.fehlerAbAufruf = null;
    expect((await g.lauf()).art).toBe("fertig");
    expect(nc.anzahlLesezeichen()).toBe(9);
    expect(g.b.anzahlLesezeichen()).toBe(9);
    expect(nc.inhalt(nc.fester(LEISTE)!)).toEqual(g.b.inhalt(g.b.leiste));
  });

  it("Pruefsumme gerade nicht verfuegbar: gleicht ganz ab statt abzubrechen", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    await g.einrichten();
    const echt = nc.netz;
    const mitFehler = (url: string, init: RequestInit) =>
      url.endsWith("/hash") ? Promise.resolve(new Response("{}", { status: 504 })) : echt(url, init);
    const lauf = () =>
      abgleichen(
        { api: new BookmarksApi(mitFehler, nc.zugang()), lokal: new LokalSeite(g.b.bookmarks, "firefox"), andereAlsUnterordner: false, benutzer: "anna", speichern: (s) => { g.stand = s; return Promise.resolve(); } },
        g.stand,
      );
    nc.lesezeichenNeu("https://b.ch/", "B", nc.fester(LEISTE));
    expect((await lauf()).art).toBe("fertig");
    expect(g.b.inhalt(g.b.leiste)).toEqual(["A <https://a.ch/>", "B <https://b.ch/>"]);
    expect(g.stand!.hash).toBeUndefined();
    expect((await g.lauf()).art).toBe("fertig"); // ohne gemerkte Pruefsumme einmal ganz, dann wieder kurz
    expect(await g.lauf()).toEqual({ art: "unveraendert" });
  });

  it("falsches App-Passwort: kein Abgleich", async () => {
    const nc = new FalscheNextcloud();
    const g = geraet("firefox", nc);
    g.b.lz("A", "https://a.ch/", g.b.leiste);
    const falsch = new FalscheNextcloud("anna", "anders");
    const r = abgleichen(
      { api: new BookmarksApi(nc.netz, falsch.zugang()), lokal: new LokalSeite(g.b.bookmarks, "firefox"), andereAlsUnterordner: false, benutzer: "anna", speichern: () => Promise.resolve() },
      null,
    );
    await expect(r).rejects.toMatchObject({ status: 401 });
  });
});
