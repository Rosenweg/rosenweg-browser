// SPDX-License-Identifier: GPL-3.0-or-later
// Was Hintergrund und Seite gemeinsam kennen: Schluessel in storage.local, Status, Nachrichten.

import type { Antworten, Rueckfrage } from "./abgleich/ablauf.js";

export const SCHLUESSEL = {
  /** Nextcloud-Zugang (App-Passwort) samt Geraetename */
  zugang: "zugang",
  /** Zufallskennung dieser Installation (64 Hex), bleibt auch nach dem Abmelden */
  geraetKennung: "geraetKennung",
  /** selbst gewaehlter Geraetename, sonst "Firefox unter Linux" usw. */
  geraetName: "geraetName",
  /** letzter gemeinsamer Stand (abgleich/modell.ts) */
  stand: "stand",
  status: "status",
  /** Person hat sich selbst abgemeldet: keine stille Anmeldung mehr versuchen */
  bewusstAbgemeldet: "bewusstAbgemeldet",
} as const;

export interface Status {
  zustand: "abgemeldet" | "bereit" | "laeuft" | "frage" | "fehler";
  benutzer?: string;
  /** Zeitpunkt des letzten erfolgreichen Abgleichs (ms) */
  letzter?: number;
  meldung?: string;
  frage?: Rueckfrage;
}

export type Nachricht =
  | { typ: "anmelden" }
  | { typ: "abmelden" }
  | { typ: "abgleichen" }
  | { typ: "antwort"; antworten: Antworten }
  | { typ: "name"; name: string };

export interface NachrichtAntwort {
  ok: boolean;
  meldung?: string;
}
