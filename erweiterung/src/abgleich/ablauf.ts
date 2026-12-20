// SPDX-License-Identifier: GPL-3.0-or-later
// Ein Abgleich von Anfang bis Ende (Plan 4.1):
//  1. Browser lesen; Pruefsumme des Servers holen. Beides wie beim letzten Mal -> fertig (ein kleiner Aufruf).
//  2. Sperre von Bookmarks setzen (POST /lock), Baum holen, feste Ordner sicherstellen, planen.
//  3. Erster Abgleich oder Massenloeschung -> anhalten und fragen (nichts geaendert, Stand bleibt).
//  4. Ausfuehren, neue Pruefsumme und Abdruck merken, Stand speichern, Sperre loesen.

import { type BookmarksApi, BookmarksFehler, NichtAngemeldet } from "../api/bookmarks.js";
import type { Seitenzugriff } from "./ausfuehren.js";
import { AusfuehrenFehler, ausfuehren } from "./ausfuehren.js";
import { type Knoten, type Seite, type Stand, type WurzelName, type Wurzeln, WURZEL_NAMEN } from "./modell.js";
import { type Zahlen, planen } from "./plan.js";
import { ServerSeite } from "./server.js";

export interface LokaleSeite extends Seitenzugriff {
  lesen(mitAndere: boolean): Promise<Wurzeln>;
}

export interface Antworten {
  /** Rueckfrage zum ersten Abgleich bejaht */
  erster?: boolean;
  /** Antwort auf die Massenloeschung */
  loeschen?: "ausfuehren" | "wiederherstellen";
}

export type Rueckfrage =
  | { art: "erster"; zahlen: Zahlen }
  | { art: "loeschen"; seite: Seite; anzahl: number; bestand: number };

export type AblaufErgebnis =
  | { art: "unveraendert" }
  | { art: "fertig"; schritte: number }
  | { art: "rueckfrage"; frage: Rueckfrage };

export interface Ablauf {
  api: BookmarksApi;
  lokal: LokaleSeite;
  /** Chromium: "Andere Lesezeichen" als Unterordner (Firefox hat dafuer eine eigene Wurzel) */
  andereAlsUnterordner: boolean;
  benutzer: string;
  speichern(stand: Stand): Promise<void>;
}

/** Abdruck der Browser-Lesezeichen: aendert sich bei jeder Aenderung an Titel, Adresse, Ordner oder Reihenfolge. */
export async function abdruck(w: Wurzeln): Promise<string> {
  const teile: string[] = [];
  const gehe = (k: Knoten, tiefe: number): void => {
    teile.push(`${tiefe}\u0001${k.id}\u0001${k.art}\u0001${k.titel}\u0001${k.url ?? ""}`);
    for (const c of k.kinder ?? []) gehe(c, tiefe + 1);
  };
  for (const name of WURZEL_NAMEN) {
    const k = w[name];
    if (k) {
      teile.push(`#${name}`);
      gehe(k, 0);
    }
  }
  const daten = new TextEncoder().encode(teile.join("\n"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", daten));
  return [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Pruefsumme des Servers; undefined, wenn Bookmarks sie gerade nicht liefert (bei grossen Baeumen
 * rechnet es sie im Hintergrund). Dann gleicht der naechste Lauf eben ganz ab.
 */
async function pruefsumme(api: BookmarksApi): Promise<string | undefined> {
  try {
    return await api.hash();
  } catch (e) {
    if (e instanceof NichtAngemeldet || !(e instanceof BookmarksFehler) || e.status === 0) throw e;
    return undefined;
  }
}

export async function abgleichen(a: Ablauf, alt: Stand | null, antworten: Antworten = {}): Promise<AblaufErgebnis> {
  const stand = alt && alt.benutzer === a.benutzer ? alt : null;
  let mitAndere = a.andereAlsUnterordner && stand?.wurzeln.andere !== undefined;
  let lokal = await a.lokal.lesen(mitAndere);
  const ohneFrage = antworten.erster !== true && antworten.loeschen === undefined;
  if (stand?.hash && ohneFrage && stand.lokalAbdruck === (await abdruck(lokal))) {
    if ((await pruefsumme(a.api)) === stand.hash) return { art: "unveraendert" };
  }

  await a.api.sperren();
  try {
    const baum = await a.api.baum();
    const benoetigt: WurzelName[] = (["leiste", "menue", "mobil"] as const).filter((w) => lokal[w] !== undefined);
    // Firefox: "Andere Lesezeichen" erst anlegen, wenn dort etwas liegt
    if (!a.andereAlsUnterordner && (lokal.andere?.kinder?.length ?? 0) > 0) benoetigt.push("andere");
    const server = await ServerSeite.vorbereiten(a.api, baum, benoetigt);
    const serverHatAndere = server.wurzeln.andere !== undefined;
    if (a.andereAlsUnterordner && serverHatAndere !== mitAndere) {
      mitAndere = serverHatAndere;
      lokal = await a.lokal.lesen(mitAndere);
    }

    const plan = planen(lokal, server.wurzeln, stand, a.benutzer, {
      keineLoeschungen: antworten.loeschen === "wiederherstellen",
    });
    if (plan.erster && antworten.erster !== true && plan.schritte.length > 0) {
      return { art: "rueckfrage", frage: { art: "erster", zahlen: plan.zahlen } };
    }
    if (plan.massenloeschung && antworten.loeschen === undefined) {
      const seite = plan.massenloeschung;
      return { art: "rueckfrage", frage: { art: "loeschen", seite, anzahl: plan.loeschen[seite], bestand: plan.bestand } };
    }

    let neu: Stand;
    try {
      neu = await ausfuehren(plan, a.lokal, server);
    } catch (e) {
      if (e instanceof AusfuehrenFehler) {
        await a.speichern(e.stand);
        throw e.ursache;
      }
      throw e;
    }
    const h = await pruefsumme(a.api);
    if (h !== undefined) neu.hash = h;
    neu.lokalAbdruck = await abdruck(await a.lokal.lesen(neu.wurzeln.andere !== undefined && a.andereAlsUnterordner));
    await a.speichern(neu);
    return { art: "fertig", schritte: plan.schritte.length };
  } finally {
    await a.api.entsperren();
  }
}
