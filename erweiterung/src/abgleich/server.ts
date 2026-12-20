// SPDX-License-Identifier: GPL-3.0-or-later
// Server-Seite des Abgleichs: Nextcloud Bookmarks hinter der Schnittstelle Seitenzugriff.
// Ids: Ordner "o<id>", Lesezeichen "l<ordner>:<id>". Ein Lesezeichen kann in Bookmarks in mehreren
// Ordnern liegen (Plan 2.3); jedes Vorkommen ist hier ein eigener Eintrag.

import { type BookmarksApi, type ServerKnoten, WURZEL } from "../api/bookmarks.js";
import type { Seitenzugriff } from "./ausfuehren.js";
import { type Art, FESTE_ORDNER, type Knoten, type WurzelName, type Wurzeln, WURZEL_NAMEN } from "./modell.js";

const ordnerId = (id: string): number => {
  if (!id.startsWith("o")) throw new Error(`keine Ordner-Id: ${id}`);
  return Number(id.slice(1));
};

const lesezeichenId = (id: string): { ordner: number; id: number } => {
  const m = /^l(-?\d+):(\d+)$/.exec(id);
  if (!m) throw new Error(`keine Lesezeichen-Id: ${id}`);
  return { ordner: Number(m[1]), id: Number(m[2]) };
};

export class ServerSeite implements Seitenzugriff {
  private readonly ordnerEltern = new Map<number, number>();
  private readonly ordnerTitel = new Map<number, string>();
  /** Lesezeichen-Id -> Ordner, in denen es liegt */
  private readonly lzOrdner = new Map<number, Set<number>>();

  /** wurzeln: die festen Ordner (fehlende hat vorbereiten() schon angelegt) */
  readonly wurzeln: Wurzeln = {};

  private constructor(private readonly api: BookmarksApi) {}

  /**
   * Baum lesen, die festen Ordner suchen und die benoetigten, die fehlen, anlegen
   * (Plan 2.3: Lesezeichenleiste, Lesezeichen-Menue, Mobil; dazu "Andere Lesezeichen" fuer Firefox).
   */
  static async vorbereiten(api: BookmarksApi, baum: ServerKnoten[], benoetigt: WurzelName[]): Promise<ServerSeite> {
    const s = new ServerSeite(api);
    s.einlesen(baum, WURZEL);
    for (const name of WURZEL_NAMEN) {
      const titel = FESTE_ORDNER[name];
      const o = baum.find((k) => k.art === "ordner" && k.titel === titel);
      if (o?.art === "ordner") {
        s.wurzeln[name] = s.alsKnoten(o);
      } else if (benoetigt.includes(name)) {
        const id = await api.ordnerAnlegen(titel, WURZEL);
        s.ordnerEltern.set(id, WURZEL);
        s.ordnerTitel.set(id, titel);
        s.wurzeln[name] = { id: `o${id}`, art: "ordner", titel, kinder: [] };
      }
    }
    return s;
  }

  private einlesen(liste: ServerKnoten[], eltern: number): void {
    for (const k of liste) {
      if (k.art === "ordner") {
        this.ordnerEltern.set(k.id, eltern);
        this.ordnerTitel.set(k.id, k.titel);
        this.einlesen(k.kinder, k.id);
      } else {
        const menge = this.lzOrdner.get(k.id) ?? new Set<number>();
        menge.add(eltern);
        for (const o of k.ordner) menge.add(o);
        this.lzOrdner.set(k.id, menge);
      }
    }
  }

  private alsKnoten(o: ServerKnoten & { art: "ordner" }): Knoten {
    return {
      id: `o${o.id}`,
      art: "ordner",
      titel: o.titel,
      kinder: o.kinder.map((k) =>
        k.art === "ordner" ? this.alsKnoten(k) : { id: `l${o.id}:${k.id}`, art: "lesezeichen", titel: k.titel, url: k.url },
      ),
    };
  }

  async anlegen(eltern: string, art: Art, titel: string, url: string | undefined): Promise<string> {
    const p = ordnerId(eltern);
    if (art === "ordner") {
      const id = await this.api.ordnerAnlegen(titel, p);
      this.ordnerEltern.set(id, p);
      this.ordnerTitel.set(id, titel);
      return `o${id}`;
    }
    const id = await this.api.lesezeichenAnlegen(url ?? "", titel, p);
    const menge = this.lzOrdner.get(id) ?? new Set<number>();
    menge.add(p);
    this.lzOrdner.set(id, menge);
    return `l${p}:${id}`;
  }

  async aendern(id: string, art: Art, titel: string, url: string | undefined): Promise<void> {
    if (art === "ordner") {
      const o = ordnerId(id);
      await this.api.ordnerAendern(o, titel, this.ordnerEltern.get(o) ?? WURZEL);
      this.ordnerTitel.set(o, titel);
      return;
    }
    const l = lesezeichenId(id);
    await this.api.lesezeichenAendern(l.id, url ?? "", titel, [...(this.lzOrdner.get(l.id) ?? [l.ordner])]);
  }

  async verschieben(id: string, eltern: string): Promise<string> {
    const p = ordnerId(eltern);
    if (id.startsWith("o")) {
      const o = ordnerId(id);
      await this.api.ordnerAendern(o, this.ordnerTitel.get(o) ?? "", p);
      this.ordnerEltern.set(o, p);
      return id;
    }
    const l = lesezeichenId(id);
    const menge = this.lzOrdner.get(l.id) ?? new Set<number>([l.ordner]);
    if (!menge.has(p)) await this.api.inOrdnerLegen(p, l.id);
    await this.api.ausOrdnerEntfernen(l.ordner, l.id);
    menge.add(p);
    menge.delete(l.ordner);
    this.lzOrdner.set(l.id, menge);
    return `l${p}:${l.id}`;
  }

  async loeschen(id: string, art: Art): Promise<void> {
    if (art === "ordner") {
      await this.api.ordnerLoeschen(ordnerId(id));
      return;
    }
    const l = lesezeichenId(id);
    await this.api.ausOrdnerEntfernen(l.ordner, l.id);
    this.lzOrdner.get(l.id)?.delete(l.ordner);
  }

  async reihe(eltern: string, kinder: string[]): Promise<void> {
    await this.api.reihenfolge(
      ordnerId(eltern),
      kinder.map((k) => (k.startsWith("o") ? { art: "ordner", id: ordnerId(k) } : { art: "lesezeichen", id: lesezeichenId(k).id })),
    );
  }
}
