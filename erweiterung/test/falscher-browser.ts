// SPDX-License-Identifier: GPL-3.0-or-later
// Lesezeichen eines Browsers im Speicher, mit den Wurzeln von Firefox bzw. Chromium und der Teilmenge
// von browser.bookmarks, die LokalSeite braucht. Chromium-Eigenheit beim Verschieben innerhalb desselben
// Ordners nach hinten (Index zaehlt vor dem Herausnehmen) ist nachgebildet.

import type { Ziel } from "../src/browser/lokal.js";

interface N {
  id: string;
  parentId?: string;
  title: string;
  url?: string;
  type?: string;
  folderType?: string;
  syncing?: boolean;
  unmodifiable?: "managed";
  kinder: string[];
}

type Baumknoten = chrome.bookmarks.BookmarkTreeNode & { type?: string };

export class FalscherBrowser {
  private readonly n = new Map<string, N>();
  private zaehler = 10;
  readonly wurzel: string;
  readonly leiste: string;
  readonly menue: string;
  readonly mobil: string;
  readonly andere?: string;

  constructor(readonly ziel: Ziel) {
    if (ziel === "firefox") {
      this.wurzel = "root________";
      this.anlegenRoh({ id: this.wurzel, title: "", type: "folder", kinder: [] });
      this.leiste = this.anlegenRoh({ id: "toolbar_____", parentId: this.wurzel, title: "Lesezeichen-Symbolleiste", type: "folder", kinder: [] });
      this.menue = this.anlegenRoh({ id: "menu________", parentId: this.wurzel, title: "Lesezeichen-Menü", type: "folder", kinder: [] });
      this.andere = this.anlegenRoh({ id: "unfiled_____", parentId: this.wurzel, title: "Weitere Lesezeichen", type: "folder", kinder: [] });
      this.mobil = this.anlegenRoh({ id: "mobile______", parentId: this.wurzel, title: "Mobile Lesezeichen", type: "folder", kinder: [] });
    } else {
      this.wurzel = "0";
      this.anlegenRoh({ id: "0", title: "", kinder: [] });
      this.leiste = this.anlegenRoh({ id: "1", parentId: "0", title: "Lesezeichenleiste", folderType: "bookmarks-bar", syncing: false, kinder: [] });
      this.menue = this.anlegenRoh({ id: "2", parentId: "0", title: "Weitere Lesezeichen", folderType: "other", syncing: false, kinder: [] });
      this.mobil = this.anlegenRoh({ id: "3", parentId: "0", title: "Mobile Lesezeichen", folderType: "mobile", syncing: false, kinder: [] });
    }
  }

  private anlegenRoh(n: N): string {
    this.n.set(n.id, n);
    if (n.parentId) this.n.get(n.parentId)!.kinder.push(n.id);
    return n.id;
  }

  private neueId(): string {
    const z = this.zaehler++;
    return this.ziel === "firefox" ? `ff${String(z).padStart(10, "0")}` : String(z);
  }

  // ----- Hilfen fuer die Tests -----

  ordner(titel: string, eltern: string): string {
    return this.anlegenRoh({ id: this.neueId(), parentId: eltern, title: titel, ...(this.ziel === "firefox" ? { type: "folder" } : {}), kinder: [] });
  }

  lz(titel: string, url: string, eltern: string): string {
    return this.anlegenRoh({ id: this.neueId(), parentId: eltern, title: titel, url, ...(this.ziel === "firefox" ? { type: "bookmark" } : {}), kinder: [] });
  }

  trenner(eltern: string): string {
    return this.anlegenRoh({ id: this.neueId(), parentId: eltern, title: "", url: "data:", type: "separator", kinder: [] });
  }

  inhalt(id: string): string[] {
    return this.n.get(id)!.kinder.map((k) => {
      const c = this.n.get(k)!;
      if (c.type === "separator") return "---";
      return c.url === undefined ? `${c.title}/` : `${c.title} <${c.url}>`;
    });
  }

  findeTitel(titel: string): string | undefined {
    return [...this.n.values()].find((x) => x.title === titel)?.id;
  }

  anzahlLesezeichen(): number {
    return [...this.n.values()].filter((x) => x.url !== undefined && x.type !== "separator").length;
  }

  /** wie nach dem Wiederherstellen einer Sicherung: alle Ids ausser den Wurzeln neu */
  idsNeuVergeben(): void {
    const feste = new Set([this.wurzel, this.leiste, this.menue, this.mobil, this.andere]);
    const neu = new Map<string, string>();
    for (const id of this.n.keys()) neu.set(id, feste.has(id) ? id : this.neueId());
    const alt = [...this.n.values()];
    this.n.clear();
    for (const x of alt) {
      this.n.set(neu.get(x.id)!, {
        ...x,
        id: neu.get(x.id)!,
        ...(x.parentId ? { parentId: neu.get(x.parentId)! } : {}),
        kinder: x.kinder.map((k) => neu.get(k)!),
      });
    }
  }

  // ----- browser.bookmarks -----

  private baum(id: string): Baumknoten {
    const x = this.n.get(id)!;
    const k: Baumknoten = { id: x.id, title: x.title, syncing: x.syncing ?? false };
    if (x.parentId) {
      k.parentId = x.parentId;
      k.index = this.n.get(x.parentId)!.kinder.indexOf(x.id);
    }
    if (x.url !== undefined) k.url = x.url;
    if (x.type) k.type = x.type;
    if (x.folderType) k.folderType = x.folderType as chrome.bookmarks.BookmarkTreeNode["folderType"];
    if (x.unmodifiable) k.unmodifiable = x.unmodifiable;
    if (x.url === undefined) k.children = x.kinder.map((c) => this.baum(c));
    return k;
  }

  readonly bookmarks = {
    getTree: () => Promise.resolve([this.baum(this.wurzel)]),
    getChildren: (id: string) => Promise.resolve(this.n.get(id)!.kinder.map((c) => this.baum(c))),
    create: (d: { parentId?: string; title?: string; url?: string; index?: number }) => {
      const eltern = this.n.get(d.parentId!);
      if (!eltern || eltern.url !== undefined) return Promise.reject(new Error("Ordner fehlt"));
      const id = d.url === undefined ? this.ordner(d.title ?? "", d.parentId!) : this.lz(d.title ?? "", d.url, d.parentId!);
      return Promise.resolve(this.baum(id));
    },
    update: (id: string, d: { title?: string; url?: string }) => {
      const x = this.n.get(id);
      if (!x) return Promise.reject(new Error("fehlt"));
      if (d.title !== undefined) x.title = d.title;
      if (d.url !== undefined) x.url = d.url;
      return Promise.resolve(this.baum(id));
    },
    move: (id: string, d: { parentId?: string; index?: number }) => {
      const x = this.n.get(id);
      if (!x?.parentId) return Promise.reject(new Error("fehlt"));
      const alt = this.n.get(x.parentId)!;
      const ziel = this.n.get(d.parentId ?? x.parentId)!;
      let index = d.index ?? ziel.kinder.length;
      const vorher = alt.kinder.indexOf(id);
      if (this.ziel === "chromium" && alt === ziel && d.index !== undefined && index > vorher) index--;
      alt.kinder.splice(vorher, 1);
      if (d.index === undefined) index = ziel.kinder.length;
      ziel.kinder.splice(Math.min(index, ziel.kinder.length), 0, id);
      x.parentId = ziel.id;
      return Promise.resolve(this.baum(id));
    },
    remove: (id: string) => {
      const x = this.n.get(id);
      if (!x?.parentId) return Promise.reject(new Error("fehlt"));
      if (x.kinder.length > 0) return Promise.reject(new Error("Ordner nicht leer"));
      this.entfernen(id);
      return Promise.resolve();
    },
    removeTree: (id: string) => {
      if (!this.n.get(id)?.parentId) return Promise.reject(new Error("fehlt"));
      this.entfernen(id);
      return Promise.resolve();
    },
  } as unknown as typeof chrome.bookmarks;

  private entfernen(id: string): void {
    const x = this.n.get(id)!;
    for (const k of [...x.kinder]) this.entfernen(k);
    const p = this.n.get(x.parentId!)!;
    p.kinder.splice(p.kinder.indexOf(id), 1);
    this.n.delete(id);
  }
}
