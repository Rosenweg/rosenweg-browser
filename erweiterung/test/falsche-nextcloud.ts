// SPDX-License-Identifier: GPL-3.0-or-later
// Nextcloud Bookmarks im Speicher, so weit Erweiterung und Abgleich es brauchen (wie
// kern/src/test/.../FalscheNextcloud.kt, dazu childorder): Ordner mit Reihenfolge, Lesezeichen in einem
// oder mehreren Ordnern, gleiche Adresse = gleiches Lesezeichen, Sperre, Pruefsumme.
// Antworten wie die echte App (status/data/item).

import { WURZEL } from "../src/api/bookmarks.js";

interface O {
  id: number;
  titel: string;
  eltern: number;
}
interface L {
  id: number;
  url: string;
  titel: string;
  ordner: number[];
  tags: string[];
}
type Glied = ["folder" | "bookmark", number];

export class FalscheNextcloud {
  readonly server = "https://nextcloud.test";
  private readonly ordner = new Map<number, O>();
  private readonly lesezeichen = new Map<number, L>();
  private readonly reihe = new Map<number, Glied[]>([[WURZEL, []]]);
  private naechste = 100;
  gesperrtVonAnderen = false;
  gesperrt = false;
  /** ab dem n-ten Aufruf (1-basiert) mit 500 antworten */
  fehlerAbAufruf: number | null = null;
  readonly aufrufe: string[] = [];
  /** wie die echte App: blosse Adressen bekommen einen Schluss-Schraegstrich */
  urlAngleichen = false;

  constructor(
    readonly benutzer = "anna",
    readonly passwort = "pw",
  ) {}

  zugang() {
    return { server: this.server, benutzer: this.benutzer, app_passwort: this.passwort };
  }

  ordnerNeu(titel: string, eltern: number = WURZEL): number {
    const id = this.naechste++;
    this.ordner.set(id, { id, titel, eltern });
    this.reihe.set(id, []);
    this.reihe.get(eltern)!.push(["folder", id]);
    return id;
  }

  lesezeichenNeu(roh: string, titel: string, ordnerId: number = WURZEL): number {
    const url = this.angleichen(roh);
    for (const l of this.lesezeichen.values()) {
      if (l.url === url) {
        if (!l.ordner.includes(ordnerId)) {
          l.ordner.push(ordnerId);
          this.reihe.get(ordnerId)!.push(["bookmark", l.id]);
        }
        return l.id;
      }
    }
    const id = this.naechste++;
    this.lesezeichen.set(id, { id, url, titel, ordner: [ordnerId], tags: [] });
    this.reihe.get(ordnerId)!.push(["bookmark", id]);
    return id;
  }

  fester(titel: string): number | undefined {
    return [...this.ordner.values()].find((o) => o.eltern === WURZEL && o.titel === titel)?.id;
  }

  /** Inhalt eines Ordners als lesbare Liste ("Titel" bzw. "Titel <url>" bzw. "Ordner/") */
  inhalt(ordnerId: number): string[] {
    return (this.reihe.get(ordnerId) ?? []).map(([art, id]) => {
      if (art === "folder") return `${this.ordner.get(id)!.titel}/`;
      const l = this.lesezeichen.get(id)!;
      return `${l.titel} <${l.url}>`;
    });
  }

  ordnerMitTitel(titel: string): number | undefined {
    return [...this.ordner.values()].find((o) => o.titel === titel)?.id;
  }

  lesezeichenMitUrl(url: string): L | undefined {
    return [...this.lesezeichen.values()].find((l) => l.url === url);
  }

  anzahlLesezeichen(): number {
    return this.lesezeichen.size;
  }

  aendernDirekt(id: number, titel: string): void {
    const l = this.lesezeichen.get(id);
    if (l) l.titel = titel;
    const o = this.ordner.get(id);
    if (o) o.titel = titel;
  }

  loeschenDirekt(ordnerId: number, id: number): void {
    const l = this.lesezeichen.get(id)!;
    l.ordner = l.ordner.filter((o) => o !== ordnerId);
    this.reihe.set(ordnerId, this.reihe.get(ordnerId)!.filter(([a, i]) => !(a === "bookmark" && i === id)));
    if (l.ordner.length === 0) this.lesezeichen.delete(id);
  }

  ordnerLoeschenDirekt(id: number): void {
    this.ordnerWeg(id);
  }

  readonly netz = (url: string, init: RequestInit): Promise<Response> => Promise.resolve(this.anfrage(url, init));

  private anfrage(url: string, init: RequestInit): Response {
    const methode = init.method ?? "GET";
    const pfad = url.slice(url.indexOf("/public/rest/v2") + "/public/rest/v2".length);
    const ohneSuche = pfad.split("?")[0]!;
    this.aufrufe.push(`${methode} ${ohneSuche}`);
    const kopf = init.headers as Record<string, string>;
    const erwartet = "Basic " + btoa(`${this.benutzer}:${this.passwort}`);
    if (kopf.Authorization !== erwartet) return new Response("", { status: 401 });
    if (this.fehlerAbAufruf !== null && this.aufrufe.length >= this.fehlerAbAufruf) return new Response("{}", { status: 500 });
    const k = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const t = ohneSuche.replace(/^\/|\/$/g, "").split("/");

    if (ohneSuche === "/lock") {
      if (methode === "POST") {
        if (this.gesperrtVonAnderen) return new Response("{}", { status: 423 });
        this.gesperrt = true;
        return ok();
      }
      this.gesperrt = false;
      return ok();
    }
    if (methode === "GET" && t[0] === "folder" && t[2] === "hash") return ok({ data: this.pruefsumme() });
    if (methode === "GET" && t[0] === "folder" && t[2] === "children") return ok({ data: this.kinder(Number(t[1])) });
    if (methode === "POST" && ohneSuche === "/bookmark") {
      const ziel = (k.folders as number[])[0]!;
      if (ziel !== WURZEL && !this.ordner.has(ziel)) return nichtDa();
      return ok({ item: { id: this.lesezeichenNeu(String(k.url), String(k.title), ziel) } });
    }
    if (methode === "PUT" && t[0] === "bookmark") {
      const l = this.lesezeichen.get(Number(t[1]));
      if (!l) return nichtDa();
      l.url = this.angleichen(String(k.url));
      l.titel = String(k.title);
      const soll = k.folders as number[];
      for (const o of l.ordner.filter((o) => !soll.includes(o))) this.loeschenDirekt(o, l.id);
      for (const o of soll.filter((o) => !l.ordner.includes(o))) this.lesezeichenNeu(l.url, l.titel, o);
      return ok();
    }
    if (methode === "POST" && ohneSuche === "/folder") {
      const eltern = Number(k.parent_folder);
      if (eltern !== WURZEL && !this.ordner.has(eltern)) return nichtDa();
      return ok({ item: { id: this.ordnerNeu(String(k.title), eltern) } });
    }
    if (methode === "PUT" && t[0] === "folder" && t.length === 2) {
      const o = this.ordner.get(Number(t[1]));
      if (!o) return nichtDa();
      const neu = Number(k.parent_folder);
      o.titel = String(k.title);
      if (neu !== o.eltern) {
        this.reihe.set(o.eltern, this.reihe.get(o.eltern)!.filter(([a, i]) => !(a === "folder" && i === o.id)));
        this.reihe.get(neu)!.push(["folder", o.id]);
        o.eltern = neu;
      }
      return ok();
    }
    if (methode === "DELETE" && t[0] === "folder" && t.length === 2) {
      if (!this.ordner.has(Number(t[1]))) return nichtDa();
      this.ordnerWeg(Number(t[1]));
      return ok();
    }
    if (methode === "PATCH" && t[0] === "folder" && t[2] === "childorder") {
      const oid = Number(t[1]);
      const jetzt = this.reihe.get(oid);
      if (!jetzt) return nichtDa();
      const neu = (k.data as { type: "folder" | "bookmark"; id: number }[]).map((g): Glied => [g.type, g.id]);
      const schl = (g: Glied) => `${g[0]}:${g[1]}`;
      const a = new Set(jetzt.map(schl));
      if (neu.length !== jetzt.length || !neu.every((g) => a.has(schl(g)))) {
        return new Response(JSON.stringify({ status: "error", data: ["childorder unvollstaendig"] }), { status: 400 });
      }
      this.reihe.set(oid, neu);
      return ok();
    }
    if (t.length === 4 && t[0] === "folder" && t[2] === "bookmarks") {
      const oid = Number(t[1]);
      const l = this.lesezeichen.get(Number(t[3]));
      if (!l || (oid !== WURZEL && !this.ordner.has(oid))) return nichtDa();
      if (methode === "POST") {
        if (!l.ordner.includes(oid)) {
          l.ordner.push(oid);
          this.reihe.get(oid)!.push(["bookmark", l.id]);
        }
      } else {
        this.loeschenDirekt(oid, l.id);
      }
      return ok();
    }
    return new Response("{}", { status: 404 });
  }

  private angleichen(url: string): string {
    return this.urlAngleichen && /^https?:\/\/[^/]+$/.test(url) ? url + "/" : url;
  }

  private ordnerWeg(id: number): void {
    const o = this.ordner.get(id);
    if (!o) return;
    this.ordner.delete(id);
    this.reihe.set(o.eltern, this.reihe.get(o.eltern)!.filter(([a, i]) => !(a === "folder" && i === id)));
    for (const [art, kid] of this.reihe.get(id) ?? []) {
      if (art === "folder") this.ordnerWeg(kid);
      else {
        const l = this.lesezeichen.get(kid);
        if (l) {
          l.ordner = l.ordner.filter((x) => x !== id);
          if (l.ordner.length === 0) this.lesezeichen.delete(kid);
        }
      }
    }
    this.reihe.delete(id);
  }

  private kinder(id: number): unknown[] {
    return (this.reihe.get(id) ?? []).map(([art, kid]) => {
      if (art === "folder") {
        const o = this.ordner.get(kid)!;
        return { type: "folder", id: kid, title: o.titel, userId: this.benutzer, children: this.kinder(kid) };
      }
      const l = this.lesezeichen.get(kid)!;
      return { type: "bookmark", id: kid, url: l.url, title: l.titel, description: "", tags: l.tags, folders: l.ordner };
    });
  }

  private pruefsumme(): string {
    const s = JSON.stringify(this.kinder(WURZEL));
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16);
  }
}

function ok(felder: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ status: "success", ...felder }), { status: 200 });
}

function nichtDa(): Response {
  return new Response(JSON.stringify({ status: "error", data: ["Not found"] }), { status: 404 });
}
