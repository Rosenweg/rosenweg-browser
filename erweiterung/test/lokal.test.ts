// SPDX-License-Identifier: GPL-3.0-or-later
// Wurzeln des Browsers erkennen (Firefox, Chromium mit und ohne folderType, Konto-Ordner, verwaltete Ordner).
import { describe, expect, it } from "vitest";
import { LokalSeite, wurzelnAusBaum } from "../src/browser/lokal.js";
import { FalscherBrowser } from "./falscher-browser.js";

type N = chrome.bookmarks.BookmarkTreeNode & { type?: string };
const ordner = (id: string, title: string, children: N[] = [], mehr: Partial<N> = {}): N => ({ id, title, children, syncing: false, ...mehr });
const lz = (id: string, title: string, url: string, mehr: Partial<N> = {}): N => ({ id, title, url, syncing: false, ...mehr });

describe("wurzelnAusBaum", () => {
  it("Firefox: vier Wurzeln, Trennlinien und place:-Abfragen fallen weg", () => {
    const baum: N[] = [
      ordner("root________", "", [
        ordner("menu________", "Lesezeichen-Menü", [lz("a", "Meistbesucht", "place:sort=8"), lz("t", "", "data:", { type: "separator" })], { type: "folder" }),
        ordner("toolbar_____", "Lesezeichen-Symbolleiste", [lz("b", "B", "https://b.ch/", { type: "bookmark" })], { type: "folder" }),
        ordner("unfiled_____", "Weitere Lesezeichen", [], { type: "folder" }),
        ordner("mobile______", "Mobile Lesezeichen", [], { type: "folder" }),
      ]),
    ];
    const w = wurzelnAusBaum(baum, "firefox");
    expect(Object.keys(w).sort()).toEqual(["andere", "leiste", "menue", "mobil"]);
    expect(w.menue!.kinder).toEqual([]);
    expect(w.leiste!.kinder).toEqual([{ id: "b", art: "lesezeichen", titel: "B", url: "https://b.ch/" }]);
  });

  it("Chromium: lokale Ordner vor Konto-Ordnern, verwaltete Lesezeichen aussen vor", () => {
    const baum: N[] = [
      ordner("0", "", [
        ordner("1", "Lesezeichenleiste", [], { folderType: "bookmarks-bar", syncing: true }),
        ordner("2", "Weitere Lesezeichen", [], { folderType: "other" }),
        ordner("3", "Mobile Lesezeichen", [], { folderType: "mobile" }),
        ordner("4", "Lesezeichenleiste", [lz("x", "X", "https://x.ch/")], { folderType: "bookmarks-bar", syncing: false }),
        ordner("5", "Verwaltet", [lz("m", "M", "https://m.ch/")], { folderType: "managed", unmodifiable: "managed" }),
      ]),
    ];
    const w = wurzelnAusBaum(baum, "chromium");
    expect(w.leiste!.id).toBe("4");
    expect(w.menue!.id).toBe("2");
    expect(w.mobil!.id).toBe("3");
    expect(w.andere).toBeUndefined();
  });

  it("Chromium vor 134 (ohne folderType): ueber die festen Ids", () => {
    const baum: N[] = [ordner("0", "", [ordner("1", "Bar"), ordner("2", "Other")])];
    const w = wurzelnAusBaum(baum, "chromium");
    expect(w.leiste!.id).toBe("1");
    expect(w.menue!.id).toBe("2");
    expect(w.mobil).toBeUndefined();
  });

  it("Chromium: Unterordner 'Andere Lesezeichen' wird eigene Wurzel und fehlt im Menue", async () => {
    const b = new FalscherBrowser("chromium");
    b.lz("M", "https://m.ch/", b.menue);
    const seite = new LokalSeite(b.bookmarks, "chromium");
    expect((await seite.lesen(false)).andere).toBeUndefined();
    const w = await seite.lesen(true);
    expect(w.andere!.titel).toBe("Andere Lesezeichen");
    expect(w.menue!.kinder!.map((k) => k.titel)).toEqual(["M"]);
    // beim zweiten Mal nicht nochmals anlegen
    await seite.lesen(true);
    expect(b.inhalt(b.menue)).toEqual(["M <https://m.ch/>", "Andere Lesezeichen/"]);
  });

  it("reihe() laesst Trennlinien an ihrem Platz", async () => {
    const b = new FalscherBrowser("firefox");
    const a = b.lz("A", "https://a.ch/", b.leiste);
    b.trenner(b.leiste);
    const c = b.lz("C", "https://c.ch/", b.leiste);
    const d = b.lz("D", "https://d.ch/", b.leiste);
    await new LokalSeite(b.bookmarks, "firefox").reihe(b.leiste, [d, c, a]);
    expect(b.inhalt(b.leiste)).toEqual(["D <https://d.ch/>", "---", "C <https://c.ch/>", "A <https://a.ch/>"]);
  });
});
