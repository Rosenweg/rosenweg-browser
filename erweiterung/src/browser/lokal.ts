// SPDX-License-Identifier: GPL-3.0-or-later
// Browser-Seite des Abgleichs: browser.bookmarks (Firefox) bzw. chrome.bookmarks (Chromium, Chrome, Edge).
//
// Zuordnung der Wurzeln (Plan 4.1):
//   Firefox:  Lesezeichen-Symbolleiste -> Lesezeichenleiste, Lesezeichen-Menue -> Lesezeichen-Menue,
//             Mobile Lesezeichen -> Mobil, Weitere Lesezeichen -> Andere Lesezeichen.
//   Chromium: Lesezeichenleiste -> Lesezeichenleiste, Weitere Lesezeichen -> Lesezeichen-Menue,
//             Mobile Lesezeichen -> Mobil; "Andere Lesezeichen" (von Firefox) erscheint als Unterordner
//             in "Weitere Lesezeichen", sobald es ihn in Nextcloud gibt.
// Trennlinien, verwaltete Ordner (Richtlinie) und Adressen wie javascript: oder place: bleiben aussen vor.

import type { Seitenzugriff } from "../abgleich/ausfuehren.js";
import { type Art, FESTE_ORDNER, type Knoten, type WurzelName, type Wurzeln, teilbareUrl } from "../abgleich/modell.js";

export type Ziel = "firefox" | "chromium";

/** Firefox kennt zusaetzlich type ("bookmark" | "folder" | "separator"). */
type BrowserKnoten = chrome.bookmarks.BookmarkTreeNode & { type?: string };

const FIREFOX_WURZELN: Record<string, WurzelName> = {
  toolbar_____: "leiste",
  menu________: "menue",
  mobile______: "mobil",
  unfiled_____: "andere",
};

const CHROMIUM_TYP: Record<string, WurzelName> = { "bookmarks-bar": "leiste", other: "menue", mobile: "mobil" };
/** aeltere Chromium-Fassungen ohne folderType (vor 134) */
const CHROMIUM_ID: Record<string, WurzelName> = { "1": "leiste", "2": "menue", "3": "mobil" };

function istOrdner(n: BrowserKnoten): boolean {
  return n.type ? n.type === "folder" : n.url === undefined;
}

function umwandeln(n: BrowserKnoten, auslassen: Set<string>): Knoten | null {
  if (n.unmodifiable || auslassen.has(n.id) || n.type === "separator") return null;
  if (istOrdner(n)) {
    const kinder = (n.children ?? []).map((c) => umwandeln(c, auslassen)).filter((c): c is Knoten => c !== null);
    return { id: n.id, art: "ordner", titel: n.title, kinder };
  }
  if (!n.url || !teilbareUrl(n.url)) return null;
  return { id: n.id, art: "lesezeichen", titel: n.title, url: n.url };
}

/**
 * Wurzeln aus getTree(). andereId: Chromium-Unterordner, der als Wurzel "andere" gilt (oder undefined).
 * Reine Funktion (Tests mit Baeumen beider Browser).
 */
export function wurzelnAusBaum(baum: BrowserKnoten[], ziel: Ziel, andereId?: string): Wurzeln {
  const oben = baum[0]?.children ?? [];
  const gefunden: Partial<Record<WurzelName, BrowserKnoten>> = {};
  if (ziel === "firefox") {
    for (const n of oben) {
      const w = FIREFOX_WURZELN[n.id];
      if (w) gefunden[w] = n;
    }
  } else {
    for (const n of oben) {
      const w = n.folderType ? CHROMIUM_TYP[n.folderType] : CHROMIUM_ID[n.id];
      if (!w || n.unmodifiable) continue;
      // Chrome mit Google-Konto fuehrt lokale und Konto-Ordner nebeneinander: der lokale hat Vorrang
      const bisher = gefunden[w];
      if (!bisher || (bisher.syncing && !n.syncing)) gefunden[w] = n;
    }
  }
  const auslassen = new Set<string>(andereId ? [andereId] : []);
  const w: Wurzeln = {};
  for (const [name, n] of Object.entries(gefunden) as [WurzelName, BrowserKnoten][]) {
    const k = umwandeln(n, auslassen);
    if (k) w[name] = k;
  }
  if (ziel === "chromium" && andereId) {
    const n = finde(baum, andereId);
    const k = n ? umwandeln(n, new Set()) : null;
    if (k) w.andere = k;
  }
  return w;
}

function finde(liste: BrowserKnoten[], id: string): BrowserKnoten | undefined {
  for (const n of liste) {
    if (n.id === id) return n;
    const t = finde(n.children ?? [], id);
    if (t) return t;
  }
  return undefined;
}

export class LokalSeite implements Seitenzugriff {
  constructor(
    private readonly bm: typeof chrome.bookmarks,
    private readonly ziel: Ziel,
  ) {}

  /**
   * Wurzeln lesen. mitAndere (nur Chromium): Unterordner "Andere Lesezeichen" in "Weitere Lesezeichen"
   * als eigene Wurzel fuehren, wenn noetig anlegen.
   */
  async lesen(mitAndere: boolean): Promise<Wurzeln> {
    let baum = (await this.bm.getTree()) as BrowserKnoten[];
    if (this.ziel === "firefox" || !mitAndere) return wurzelnAusBaum(baum, this.ziel);
    const menue = wurzelnAusBaum(baum, this.ziel).menue;
    if (!menue) return wurzelnAusBaum(baum, this.ziel);
    const titel = FESTE_ORDNER.andere;
    let andere = (finde(baum, menue.id)?.children ?? []).find((c) => istOrdner(c) && c.title === titel);
    if (!andere) {
      andere = await this.bm.create({ parentId: menue.id, title: titel });
      baum = await this.bm.getTree();
    }
    return wurzelnAusBaum(baum, this.ziel, andere.id);
  }

  async anlegen(eltern: string, art: Art, titel: string, url: string | undefined): Promise<string> {
    const n = await this.bm.create(art === "ordner" ? { parentId: eltern, title: titel } : { parentId: eltern, title: titel, url: url ?? "" });
    return n.id;
  }

  async aendern(id: string, art: Art, titel: string, url: string | undefined): Promise<void> {
    await this.bm.update(id, art === "ordner" ? { title: titel } : { title: titel, url: url ?? "" });
  }

  async verschieben(id: string, eltern: string): Promise<string> {
    await this.bm.move(id, { parentId: eltern });
    return id;
  }

  async loeschen(id: string, art: Art): Promise<void> {
    if (art === "ordner") await this.bm.removeTree(id);
    else await this.bm.remove(id);
  }

  /**
   * Reihenfolge der abgeglichenen Kinder setzen. Nicht abgeglichene (Trennlinien, javascript:-Lesezeichen)
   * behalten ihre Plaetze; die abgeglichenen werden auf ihre Plaetze verteilt.
   */
  async reihe(eltern: string, kinder: string[]): Promise<void> {
    const jetzt = (await this.bm.getChildren(eltern)).map((c) => c.id);
    const menge = new Set(kinder.filter((k) => jetzt.includes(k)));
    const soll = [...jetzt];
    const reihe = kinder.filter((k) => menge.has(k));
    let i = 0;
    for (let pos = 0; pos < soll.length; pos++) if (menge.has(soll[pos]!)) soll[pos] = reihe[i++]!;
    for (let pos = 0; pos < soll.length; pos++) {
      const id = soll[pos]!;
      if (jetzt[pos] === id) continue;
      // nach vorne holen: liegt immer hinter pos, darum ohne die Chromium-Eigenheit beim Verschieben nach hinten
      await this.bm.move(id, { parentId: eltern, index: pos });
      jetzt.splice(jetzt.indexOf(id), 1);
      jetzt.splice(pos, 0, id);
    }
  }
}
