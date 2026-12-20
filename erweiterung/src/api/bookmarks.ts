// SPDX-License-Identifier: GPL-3.0-or-later
// REST-Client fuer Nextcloud Bookmarks (v2), nur was die Erweiterung braucht. Vorbild:
// kern/src/main/kotlin/ch/rosenweg4303/browser/kern/BookmarksApi.kt (gleiche Fehlerarten, gleiche Pfade).
// https://nextcloud-bookmarks.readthedocs.io/en/latest/ - Antworten {status: "success"|"error", ...}.

/** HTTP-Zugang; die Erweiterung nimmt fetch, die Tests eine Attrappe. */
export type Netz = (url: string, init: RequestInit) => Promise<Response>;

/** Fehler der Schnittstelle. status ist der HTTP-Status (0 = kein Netz oder unlesbare Antwort). */
export class BookmarksFehler extends Error {
  constructor(
    readonly status: number,
    nachricht: string,
  ) {
    super(nachricht);
    this.name = "BookmarksFehler";
  }
}

/** Eintrag gibt es auf dem Server nicht (mehr), z.B. anderswo geloescht. */
export class NichtGefunden extends BookmarksFehler {
  constructor(nachricht: string) {
    super(404, nachricht);
    this.name = "NichtGefunden";
  }
}

/** Ein anderer Client gleicht gerade ab (Sperre von Bookmarks, 423). */
export class Gesperrt extends BookmarksFehler {
  constructor() {
    super(423, "Lesezeichen werden gerade auf einem anderen Gerät abgeglichen");
    this.name = "Gesperrt";
  }
}

/** Zugang abgelehnt (App-Passwort widerrufen). */
export class NichtAngemeldet extends BookmarksFehler {
  constructor() {
    super(401, "Nextcloud lehnt den Zugang ab");
    this.name = "NichtAngemeldet";
  }
}

/** Wurzel der Person in Bookmarks. */
export const WURZEL = -1;

export interface ServerOrdner {
  art: "ordner";
  id: number;
  titel: string;
  kinder: ServerKnoten[];
}

export interface ServerLesezeichen {
  art: "lesezeichen";
  id: number;
  titel: string;
  url: string;
  /** alle Ordner, in denen das Lesezeichen liegt (Bookmarks erlaubt mehrere) */
  ordner: number[];
}

export type ServerKnoten = ServerOrdner | ServerLesezeichen;

export interface Zugang {
  server: string;
  benutzer: string;
  app_passwort: string;
}

type Json = Record<string, unknown>;

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export class BookmarksApi {
  private readonly basis: string;
  private readonly kopf: Record<string, string>;

  constructor(
    private readonly netz: Netz,
    zugang: Zugang,
  ) {
    this.basis = zugang.server.replace(/\/+$/, "") + "/index.php/apps/bookmarks/public/rest/v2";
    this.kopf = {
      Authorization: "Basic " + base64(`${zugang.benutzer}:${zugang.app_passwort}`),
      Accept: "application/json",
      "Content-Type": "application/json",
    };
  }

  /** Pruefsumme des ganzen Baums: gleich = nichts geaendert (billiger als den Baum zu holen). */
  async hash(): Promise<string> {
    const a = await this.anfrage("GET", `/folder/${WURZEL}/hash`);
    if (typeof a.data !== "string") throw new BookmarksFehler(0, "Antwort ohne Prüfsumme");
    return a.data;
  }

  /** Ganzer Baum der Person (Kinder der Wurzel) in der Reihenfolge des Servers. */
  async baum(): Promise<ServerKnoten[]> {
    const a = await this.anfrage("GET", `/folder/${WURZEL}/children?layers=-1`);
    if (!Array.isArray(a.data)) throw new BookmarksFehler(0, "Antwort ohne Daten");
    return knoten(a.data);
  }

  async lesezeichenAnlegen(url: string, titel: string, ordner: number): Promise<number> {
    return idAus(await this.anfrage("POST", "/bookmark", { url, title: titel, folders: [ordner] }));
  }

  /**
   * Titel und Adresse aendern. ordner = alle Ordner, in denen es liegt: Bookmarks ersetzt die Liste.
   * Tags und Beschreibung schickt die Erweiterung nicht mit, Bookmarks laesst sie dann stehen.
   */
  async lesezeichenAendern(id: number, url: string, titel: string, ordner: number[]): Promise<void> {
    await this.anfrage("PUT", `/bookmark/${id}`, { url, title: titel, folders: ordner });
  }

  /** Lesezeichen aus einem Ordner nehmen; liegt es in keinem mehr, loescht Bookmarks es ganz. */
  async ausOrdnerEntfernen(ordner: number, id: number): Promise<void> {
    await this.anfrage("DELETE", `/folder/${ordner}/bookmarks/${id}`);
  }

  async inOrdnerLegen(ordner: number, id: number): Promise<void> {
    await this.anfrage("POST", `/folder/${ordner}/bookmarks/${id}`);
  }

  async ordnerAnlegen(titel: string, eltern: number): Promise<number> {
    return idAus(await this.anfrage("POST", "/folder", { title: titel, parent_folder: eltern }));
  }

  async ordnerAendern(id: number, titel: string, eltern: number): Promise<void> {
    await this.anfrage("PUT", `/folder/${id}`, { title: titel, parent_folder: eltern });
  }

  /** Ordner samt Inhalt loeschen (Lesezeichen, die noch anderswo liegen, bleiben dort). */
  async ordnerLoeschen(id: number): Promise<void> {
    await this.anfrage("DELETE", `/folder/${id}`);
  }

  /** Reihenfolge der Kinder eines Ordners setzen (vollstaendige Liste). */
  async reihenfolge(ordner: number, kinder: { art: "ordner" | "lesezeichen"; id: number }[]): Promise<void> {
    const data = kinder.map((k) => ({ type: k.art === "ordner" ? "folder" : "bookmark", id: k.id }));
    await this.anfrage("PATCH", `/folder/${ordner}/childorder`, { data });
  }

  /** Sperre fuer die Dauer eines Abgleichs (Bookmarks gibt sie nach 30 min selbst frei). */
  async sperren(): Promise<void> {
    await this.anfrage("POST", "/lock");
  }

  async entsperren(): Promise<void> {
    try {
      await this.anfrage("DELETE", "/lock");
    } catch (e) {
      // laeuft ohnehin ab; ein Fehler hier darf den Abgleich nicht verderben
      if (!(e instanceof BookmarksFehler)) throw e;
    }
  }

  private async anfrage(methode: string, pfad: string, koerper?: Json): Promise<Json> {
    const was = `${methode} ${pfad.split("?")[0] ?? pfad}`;
    let antwort: Response;
    try {
      antwort = await this.netz(this.basis + pfad, {
        method: methode,
        headers: this.kopf,
        body: koerper === undefined ? null : JSON.stringify(koerper),
        credentials: "omit",
        cache: "no-store",
      });
    } catch {
      throw new BookmarksFehler(0, "Nextcloud nicht erreichbar");
    }
    switch (antwort.status) {
      case 401:
      case 403:
        throw new NichtAngemeldet();
      case 404:
        throw new NichtGefunden(was);
      case 423:
        throw new Gesperrt();
    }
    let json: unknown;
    try {
      json = JSON.parse(await antwort.text());
    } catch {
      json = null;
    }
    if (!antwort.ok || json === null || typeof json !== "object" || Array.isArray(json)) {
      throw new BookmarksFehler(antwort.status, `${was}: HTTP ${antwort.status}`);
    }
    const o = json as Json;
    if (o.status !== "success") {
      const text = meldung(o.data) || "unbekannter Fehler";
      // Bookmarks meldet fehlende Eintraege teils mit 200/"error" statt 404
      if (/not found/i.test(text)) throw new NichtGefunden(`${was}: ${text}`);
      throw new BookmarksFehler(antwort.status, `${was}: ${text}`);
    }
    return o;
  }
}

function meldung(e: unknown): string {
  if (Array.isArray(e)) return e.map(meldung).join("; ");
  if (typeof e === "string") return e;
  if (e === undefined || e === null) return "";
  return JSON.stringify(e);
}

function idAus(antwort: Json): number {
  const item = antwort.item as Json | undefined;
  const id = item?.id;
  const n = typeof id === "string" ? Number(id) : id;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new BookmarksFehler(0, "Antwort ohne neue Id");
  return n;
}

function zahl(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Kinder-Liste von /folder/:id/children in Knoten umwandeln (rekursiv). */
export function knoten(liste: unknown[]): ServerKnoten[] {
  const aus: ServerKnoten[] = [];
  for (const e of liste) {
    if (e === null || typeof e !== "object") continue;
    const o = e as Json;
    const id = zahl(o.id);
    if (id === null) continue;
    const titel = typeof o.title === "string" ? o.title : "";
    if (o.type === "folder") {
      aus.push({ art: "ordner", id, titel, kinder: Array.isArray(o.children) ? knoten(o.children) : [] });
    } else if (o.type === "bookmark" && typeof o.url === "string") {
      const ordner = Array.isArray(o.folders) ? o.folders.map(zahl).filter((x): x is number => x !== null) : [];
      aus.push({ art: "lesezeichen", id, titel, url: o.url, ordner });
    }
  }
  return aus;
}
