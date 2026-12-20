// SPDX-License-Identifier: GPL-3.0-or-later
// REST-Client gegen die Bookmarks-Attrappe (wie BookmarksApi-Tests im Kotlin-Modul kern).
import { describe, expect, it } from "vitest";
import { BookmarksApi, BookmarksFehler, Gesperrt, NichtAngemeldet, NichtGefunden, WURZEL, knoten } from "../src/api/bookmarks.js";
import { FalscheNextcloud } from "./falsche-nextcloud.js";

function mit(nc = new FalscheNextcloud()) {
  return { nc, api: new BookmarksApi(nc.netz, nc.zugang()) };
}

describe("BookmarksApi", () => {
  it("liest den Baum mit Ordnern, Reihenfolge und Mehrfach-Ordnern", async () => {
    const { nc, api } = mit();
    const leiste = nc.ordnerNeu("Lesezeichenleiste");
    const reisen = nc.ordnerNeu("Reisen", leiste);
    nc.lesezeichenNeu("https://sbb.ch/", "SBB", reisen);
    nc.lesezeichenNeu("https://sbb.ch/", "SBB", leiste);
    const baum = await api.baum();
    expect(baum).toEqual([
      {
        art: "ordner",
        id: leiste,
        titel: "Lesezeichenleiste",
        kinder: [
          { art: "ordner", id: reisen, titel: "Reisen", kinder: [{ art: "lesezeichen", id: 102, titel: "SBB", url: "https://sbb.ch/", ordner: [reisen, leiste] }] },
          { art: "lesezeichen", id: 102, titel: "SBB", url: "https://sbb.ch/", ordner: [reisen, leiste] },
        ],
      },
    ]);
    expect(nc.aufrufe).toEqual([`GET /folder/${WURZEL}/children`]);
  });

  it("Pruefsumme aendert sich mit dem Inhalt", async () => {
    const { nc, api } = mit();
    const h1 = await api.hash();
    expect(await api.hash()).toBe(h1);
    nc.lesezeichenNeu("https://a.ch/", "A");
    expect(await api.hash()).not.toBe(h1);
  });

  it("legt an, aendert, verschiebt und loescht", async () => {
    const { nc, api } = mit();
    const o = await api.ordnerAnlegen("Ordner", WURZEL);
    const p = await api.ordnerAnlegen("Zweiter", WURZEL);
    const l = await api.lesezeichenAnlegen("https://a.ch/", "A", o);
    await api.lesezeichenAendern(l, "https://a.ch/neu", "A neu", [o]);
    expect(nc.inhalt(o)).toEqual(["A neu <https://a.ch/neu>"]);
    await api.inOrdnerLegen(p, l);
    await api.ausOrdnerEntfernen(o, l);
    expect(nc.inhalt(o)).toEqual([]);
    expect(nc.inhalt(p)).toEqual(["A neu <https://a.ch/neu>"]);
    await api.ordnerAendern(p, "Umbenannt", o);
    expect(nc.inhalt(o)).toEqual(["Umbenannt/"]);
    await api.ordnerLoeschen(o);
    expect(nc.anzahlLesezeichen()).toBe(0);
  });

  it("setzt die Reihenfolge (childorder)", async () => {
    const { nc, api } = mit();
    const o = nc.ordnerNeu("O");
    const a = nc.lesezeichenNeu("https://a.ch/", "A", o);
    const u = nc.ordnerNeu("U", o);
    await api.reihenfolge(o, [
      { art: "ordner", id: u },
      { art: "lesezeichen", id: a },
    ]);
    expect(nc.inhalt(o)).toEqual(["U/", "A <https://a.ch/>"]);
    await expect(api.reihenfolge(o, [{ art: "ordner", id: u }])).rejects.toBeInstanceOf(BookmarksFehler);
  });

  it("Sperre: setzen, loesen, 423 von anderen", async () => {
    const { nc, api } = mit();
    await api.sperren();
    expect(nc.gesperrt).toBe(true);
    await api.entsperren();
    expect(nc.gesperrt).toBe(false);
    nc.gesperrtVonAnderen = true;
    await expect(api.sperren()).rejects.toBeInstanceOf(Gesperrt);
  });

  it("entsperren schluckt Fehler", async () => {
    const { nc, api } = mit();
    nc.fehlerAbAufruf = 1;
    await expect(api.entsperren()).resolves.toBeUndefined();
  });

  it("Fehlerarten: 401, 404, 500, kein Netz, unlesbare Antwort", async () => {
    const nc = new FalscheNextcloud();
    const falsch = new BookmarksApi(nc.netz, { ...nc.zugang(), app_passwort: "x" });
    await expect(falsch.hash()).rejects.toBeInstanceOf(NichtAngemeldet);

    const { api } = mit(nc);
    await expect(api.ordnerLoeschen(999)).rejects.toBeInstanceOf(NichtGefunden);
    nc.fehlerAbAufruf = 1;
    await expect(api.hash()).rejects.toMatchObject({ status: 500 });

    const ohneNetz = new BookmarksApi(() => Promise.reject(new TypeError("offline")), nc.zugang());
    await expect(ohneNetz.hash()).rejects.toMatchObject({ status: 0, message: "Nextcloud nicht erreichbar" });

    const html = new BookmarksApi(() => Promise.resolve(new Response("<html>", { status: 200 })), nc.zugang());
    await expect(html.baum()).rejects.toMatchObject({ status: 200 });
  });

  it("status error mit 'not found' gilt als NichtGefunden", async () => {
    const api = new BookmarksApi(
      () => Promise.resolve(new Response(JSON.stringify({ status: "error", data: ["Bookmark not found"] }), { status: 200 })),
      { server: "https://x", benutzer: "a", app_passwort: "b" },
    );
    await expect(api.lesezeichenAendern(1, "u", "t", [1])).rejects.toBeInstanceOf(NichtGefunden);
  });

  it("schickt Basic-Auth mit Umlauten (UTF-8) und die richtige Adresse", async () => {
    let gesehen: { url: string; init: RequestInit } | undefined;
    const api = new BookmarksApi(
      (url, init) => {
        gesehen = { url, init };
        return Promise.resolve(new Response(JSON.stringify({ status: "success", data: "abc" })));
      },
      { server: "https://nextcloud.rosenweg4303.ch/", benutzer: "jürg", app_passwort: "geheim" },
    );
    expect(await api.hash()).toBe("abc");
    expect(gesehen!.url).toBe("https://nextcloud.rosenweg4303.ch/index.php/apps/bookmarks/public/rest/v2/folder/-1/hash");
    const kopf = gesehen!.init.headers as Record<string, string>;
    expect(kopf.Authorization).toBe("Basic " + Buffer.from("jürg:geheim", "utf8").toString("base64"));
    expect(gesehen!.init.credentials).toBe("omit");
  });

  it("knoten() ueberspringt Unbekanntes und liest Ids als Text", () => {
    expect(
      knoten([
        null,
        { type: "folder", id: "7", title: "O" },
        { type: "bookmark", id: 8, title: "", url: "https://a.ch/", folders: ["7"] },
        { type: "bookmark", id: 9 },
        { type: "separator", id: 10 },
      ]),
    ).toEqual([
      { art: "ordner", id: 7, titel: "O", kinder: [] },
      { art: "lesezeichen", id: 8, titel: "", url: "https://a.ch/", ordner: [7] },
    ]);
  });
});
