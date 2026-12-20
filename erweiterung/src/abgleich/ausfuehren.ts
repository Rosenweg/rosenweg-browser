// SPDX-License-Identifier: GPL-3.0-or-later
// Plan auf beide Seiten anwenden. Die Seiten stecken hinter derselben kleinen Schnittstelle
// (Browser: browser/lokal.ts, Server: abgleich/server.ts, Tests: Attrappen).

import { NichtGefunden } from "../api/bookmarks.js";
import { type Art, type Seite, type Stand, istWurzel } from "./modell.js";
import type { Plan } from "./plan.js";

export interface Seitenzugriff {
  /** Eintrag anlegen (hinten im Ordner), liefert die neue Id */
  anlegen(eltern: string, art: Art, titel: string, url: string | undefined): Promise<string>;
  aendern(id: string, art: Art, titel: string, url: string | undefined): Promise<void>;
  /** In einen anderen Ordner haengen (hinten); liefert die Id danach (Bookmarks: Lesezeichen-Id je Ordner) */
  verschieben(id: string, eltern: string): Promise<string>;
  /** Eintrag loeschen, Ordner samt Inhalt */
  loeschen(id: string, art: Art): Promise<void>;
  /** Reihenfolge der abgeglichenen Kinder eines Ordners setzen */
  reihe(eltern: string, kinder: string[]): Promise<void>;
}

/** Abbruch mitten im Ausfuehren; stand ist der sichere Zwischenstand (siehe sichererStand). */
export class AusfuehrenFehler extends Error {
  constructor(
    readonly ursache: unknown,
    readonly stand: Stand,
  ) {
    super(ursache instanceof Error ? ursache.message : String(ursache));
    this.name = "AusfuehrenFehler";
  }
}

/**
 * Schritte der Reihe nach ausfuehren und die neuen Ids in plan.stand eintragen.
 * Fehlt ein Eintrag schon (anderswo geloescht, 404), wird der Schritt uebersprungen; der naechste
 * Abgleich sieht es dann richtig. Jeder andere Fehler bricht ab (AusfuehrenFehler mit sicherem Stand).
 */
export async function ausfuehren(plan: Plan, lokal: Seitenzugriff, server: Seitenzugriff): Promise<Stand> {
  const st = plan.stand;
  const zugriff: Record<Seite, Seitenzugriff> = { lokal, server };
  const idVon = (seite: Seite, k: string): string => {
    if (istWurzel(k)) return st.wurzeln[k.slice(2) as keyof Stand["wurzeln"]]?.[seite] ?? "";
    return st.eintraege[k]?.[seite] ?? "";
  };
  /** gleiche Id schon bei einem anderen Schluessel? (Bookmarks fuehrt gleiche Adresse je Ordner zusammen) */
  const doppelt = (seite: Seite, k: string, id: string): boolean =>
    Object.entries(st.eintraege).some(([k2, e]) => k2 !== k && e[seite] === id);

  try {
    for (const s of plan.schritte) {
      const z = zugriff[s.ziel];
      try {
        switch (s.op) {
          case "anlegen": {
            const eltern = idVon(s.ziel, s.eltern);
            const e = st.eintraege[s.k];
            if (!eltern || !e) continue;
            const id = await z.anlegen(eltern, s.art, s.titel, s.url);
            if (doppelt(s.ziel, s.k, id)) {
              // schon vorhanden: dieser Eintrag bleibt nur lokal und wird nicht weiter abgeglichen
              Reflect.deleteProperty(st.eintraege, s.k);
            } else {
              e[s.ziel] = id;
            }
            break;
          }
          case "aendern": {
            const id = idVon(s.ziel, s.k);
            if (id) await z.aendern(id, s.art, s.titel, s.url);
            break;
          }
          case "verschieben": {
            const id = idVon(s.ziel, s.k);
            const eltern = idVon(s.ziel, s.eltern);
            const e = st.eintraege[s.k];
            if (!id || !eltern || !e) continue;
            const neu = await z.verschieben(id, eltern);
            if (neu !== id && doppelt(s.ziel, s.k, neu)) Reflect.deleteProperty(st.eintraege, s.k);
            else e[s.ziel] = neu;
            break;
          }
          case "loeschen":
            // steht nicht mehr im neuen Stand; Id und Art kommen mit dem Schritt
            await z.loeschen(s.id, s.art);
            break;
          case "reihe": {
            const eltern = idVon(s.ziel, s.eltern);
            const kinder = s.kinder.map((k) => idVon(s.ziel, k)).filter((id) => id !== "");
            if (eltern && kinder.length > 1) await z.reihe(eltern, kinder);
            break;
          }
        }
      } catch (e) {
        if (!(e instanceof NichtGefunden)) throw e;
      }
    }
  } catch (e) {
    throw new AusfuehrenFehler(e, sichererStand(st));
  }
  return st;
}

/**
 * Stand nach einem Abbruch: Eintraege ohne Id auf einer Seite fallen weg. Sie gelten beim naechsten
 * Abgleich wieder als neu und werden ueber gleiche Adresse zugeordnet oder neu angelegt. Lieber taucht
 * etwas wieder auf, als dass es verschwindet.
 */
export function sichererStand(st: Stand): Stand {
  const aus = structuredClone(st);
  let weg = true;
  while (weg) {
    weg = false;
    for (const [k, e] of Object.entries(aus.eintraege)) {
      const elternFehlt = !istWurzel(e.eltern) && !(e.eltern in aus.eintraege);
      if (!e.lokal || !e.server || elternFehlt) {
        Reflect.deleteProperty(aus.eintraege, k);
        weg = true;
      }
    }
  }
  delete aus.hash;
  delete aus.lokalAbdruck;
  return aus;
}
