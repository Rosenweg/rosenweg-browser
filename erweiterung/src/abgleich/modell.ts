// SPDX-License-Identifier: GPL-3.0-or-later
// Gemeinsames Modell fuer den dreiseitigen Abgleich (Plan docs/plans/rosenweg-browser.md 2.2, 2.3, 4.1).
// Beide Seiten (Browser und Nextcloud Bookmarks) werden auf denselben einfachen Baum gebracht;
// die Ids sind je Seite eigene Zeichenketten (Browser: bookmarks-Id, Server: "o<id>"/"l<ordner>:<id>").

export type Art = "ordner" | "lesezeichen";
export type Seite = "lokal" | "server";

export interface Knoten {
  id: string;
  art: Art;
  titel: string;
  url?: string;
  kinder?: Knoten[];
}

/**
 * Feste Wurzeln (Plan 2.3): Lesezeichenleiste, Lesezeichen-Menue (Chromium: "Weitere Lesezeichen"),
 * Mobil. "andere" ist der vierte Firefox-Ordner "Weitere Lesezeichen" (unfiled); er liegt in
 * Bookmarks als eigener Ordner "Andere Lesezeichen", Chromium zeigt ihn als Unterordner im Menue.
 */
export type WurzelName = "leiste" | "menue" | "mobil" | "andere";
export const WURZEL_NAMEN: readonly WurzelName[] = ["leiste", "menue", "mobil", "andere"];

/** Titel der festen Ordner in Bookmarks; gleich wie im Kotlin-Modul kern (FesteOrdner). */
export const FESTE_ORDNER: Record<WurzelName, string> = {
  leiste: "Lesezeichenleiste",
  menue: "Lesezeichen-Menü",
  mobil: "Mobil",
  andere: "Andere Lesezeichen",
};

/** Wurzelordner einer Seite mit ihren Kindern; fehlt eine Wurzel, wird sie nicht abgeglichen. */
export type Wurzeln = Partial<Record<WurzelName, Knoten>>;

/** Ein Eintrag im letzten gemeinsamen Stand. eltern = Schluessel des Elternordners ("w:<wurzel>" fuer Wurzeln). */
export interface StandEintrag {
  art: Art;
  titel: string;
  url?: string;
  eltern: string;
  /** Id im Browser, "" = (noch) keine */
  lokal: string;
  /** Id auf dem Server, "" = (noch) keine */
  server: string;
}

/**
 * Letzter gemeinsamer Stand: was nach dem letzten erfolgreichen Abgleich auf beiden Seiten lag.
 * Schluessel (k) sind eigene, fortlaufende Kennungen; sie verbinden Browser-Id und Server-Id.
 */
export interface Stand {
  version: 1;
  benutzer: string;
  wurzeln: Partial<Record<WurzelName, { lokal: string; server: string }>>;
  eintraege: Record<string, StandEintrag>;
  /** Reihenfolge der Kinder je Ordner (Schluessel) */
  reihen: Record<string, string[]>;
  naechster: number;
  /** Pruefsumme des Servers nach dem letzten Abgleich */
  hash?: string;
  /** Abdruck der Browser-Lesezeichen nach dem letzten Abgleich */
  lokalAbdruck?: string;
}

export function leererStand(benutzer: string): Stand {
  return { version: 1, benutzer, wurzeln: {}, eintraege: {}, reihen: {}, naechster: 1 };
}

export const wurzelSchluessel = (w: WurzelName): string => `w:${w}`;
export const istWurzel = (k: string): boolean => k.startsWith("w:");

/**
 * Adressen vergleichen: Schema und Host klein, ohne Leerraum und ohne einzelnen Schluss-Schraegstrich.
 * Browser und Bookmarks schreiben Adressen leicht verschieden (z.B. "https://a.ch" / "https://a.ch/");
 * ohne diese Angleichung schaukelten sich die beiden Seiten gegenseitig auf.
 */
export function gleicheUrl(a: string | undefined, b: string | undefined): boolean {
  return normalisiert(a ?? "") === normalisiert(b ?? "");
}

export function normalisiert(url: string): string {
  let u = url.trim();
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)(.*)$/.exec(u);
  if (m) u = `${m[1]!.toLowerCase()}://${m[2]!.toLowerCase()}${m[3]!}`;
  return u.endsWith("/") ? u.slice(0, -1) : u;
}

/** Adressen, die Bookmarks annimmt und die sich zu teilen lohnen (keine javascript:, place: usw.). */
export function teilbareUrl(url: string): boolean {
  return /^(https?|ftp|file):/i.test(url.trim());
}
