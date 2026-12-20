// SPDX-License-Identifier: GPL-3.0-or-later
// Hintergrund der Erweiterung (Chromium: Service Worker, Firefox: Event-Seite).
// Abgleich beim Start, alle 5 min (alarms) und 10 s nach lokalen Aenderungen (Plan 4.1).
// Anmelden/Abmelden laeuft hier, nicht in der Seite: das Anmeldefenster schliesst sonst das Popup.

import { abgleichen } from "./abgleich/ablauf.js";
import type { Antworten } from "./abgleich/ablauf.js";
import type { Stand } from "./abgleich/modell.js";
import {
  AnmeldeFehler,
  anmeldeStart,
  appPasswortHolen,
  appPasswortLoeschen,
  geraetName,
  neueGeraetKennung,
  tokenHolen,
  widerrufenUeberPbx,
} from "./api/anmeldung.js";
import { BookmarksApi, BookmarksFehler, Gesperrt, NichtAngemeldet, type Zugang } from "./api/bookmarks.js";
import { ext } from "./browser/ext.js";
import { LokalSeite } from "./browser/lokal.js";
import { type Nachricht, type NachrichtAntwort, SCHLUESSEL, type Status } from "./zustand.js";

const ALARM = "abgleich";
const TAKT_MINUTEN = 5;
const BUENDELN_MS = 10_000;
const ROT = "#D62828"; // Gruppenfarbe Bewohner

const netz = (url: string, init: RequestInit): Promise<Response> => fetch(url, init);
const lokal = new LokalSeite(ext.bookmarks, ZIEL);

async function lesen<T>(schluessel: string): Promise<T | undefined> {
  const r = await ext.storage.local.get(schluessel);
  return r[schluessel] as T | undefined;
}

async function schreiben(werte: Record<string, unknown>): Promise<void> {
  await ext.storage.local.set(werte);
}

async function statusSetzen(s: Status): Promise<void> {
  await schreiben({ [SCHLUESSEL.status]: s });
  const zeichen = s.zustand === "frage" ? "?" : s.zustand === "fehler" ? "!" : s.zustand === "abgemeldet" ? "…" : "";
  await ext.action.setBadgeText({ text: zeichen });
  if (zeichen) await ext.action.setBadgeBackgroundColor({ color: ROT });
}

// ---------- Abgleich ----------

let laeuft: Promise<void> | null = null;
let buendel: ReturnType<typeof setTimeout> | undefined;
/** eigene Aenderungen am Browser loesen keine neue Runde aus */
let eigeneAenderungen = false;

/** Abgleich starten; laeuft schon einer, wird auf ihn gewartet. automatisch = Takt oder lokale Aenderung. */
function abgleich(antworten: Antworten = {}, automatisch = false): Promise<void> {
  laeuft ??= abgleichAusfuehren(antworten, automatisch).finally(() => {
    laeuft = null;
  });
  return laeuft;
}

async function abgleichAusfuehren(antworten: Antworten, automatisch: boolean): Promise<void> {
  const zugang = await lesen<Zugang>(SCHLUESSEL.zugang);
  const vorher = await lesen<Status>(SCHLUESSEL.status);
  if (!zugang) {
    await statusSetzen({ zustand: "abgemeldet" });
    return;
  }
  // offene Rueckfrage: nicht von selbst weitermachen (Plan 4.1: "haelt an und fragt")
  if (automatisch && vorher?.zustand === "frage") return;
  const basis: Status = { zustand: "laeuft", benutzer: zugang.benutzer, ...(vorher?.letzter ? { letzter: vorher.letzter } : {}) };
  await statusSetzen(basis);
  eigeneAenderungen = true;
  try {
    const ergebnis = await abgleichen(
      {
        api: new BookmarksApi(netz, zugang),
        lokal,
        andereAlsUnterordner: ZIEL === "chromium",
        benutzer: zugang.benutzer,
        speichern: (stand: Stand) => schreiben({ [SCHLUESSEL.stand]: stand }),
      },
      (await lesen<Stand>(SCHLUESSEL.stand)) ?? null,
      antworten,
    );
    if (ergebnis.art === "rueckfrage") {
      await statusSetzen({ ...basis, zustand: "frage", frage: ergebnis.frage });
    } else {
      await statusSetzen({ ...basis, zustand: "bereit", letzter: Date.now() });
    }
  } catch (e) {
    if (e instanceof NichtAngemeldet) {
      // App-Passwort widerrufen (Portal) oder Konto weg: neu anmelden; der Stand bleibt fuer dieselbe Person
      await ext.storage.local.remove(SCHLUESSEL.zugang);
      await statusSetzen({ zustand: "abgemeldet", meldung: "Der Zugang wurde widerrufen. Bitte neu anmelden." });
    } else if (e instanceof Gesperrt) {
      await statusSetzen({ ...basis, zustand: "bereit", meldung: e.message + ", neuer Versuch in 5 Minuten." });
    } else {
      const meldung = e instanceof BookmarksFehler || e instanceof Error ? e.message : String(e);
      await statusSetzen({ ...basis, zustand: "fehler", meldung });
    }
  } finally {
    // Ereignisse der eigenen Schritte kommen verzoegert an
    setTimeout(() => {
      eigeneAenderungen = false;
    }, 1000);
  }
}

function baldAbgleichen(): void {
  if (eigeneAenderungen || laeuft) return;
  clearTimeout(buendel);
  buendel = setTimeout(() => void abgleich({}, true), BUENDELN_MS);
}

// ---------- Anmeldung ----------

async function kennung(): Promise<string> {
  let k = await lesen<string>(SCHLUESSEL.geraetKennung);
  if (!k) {
    k = neueGeraetKennung();
    await schreiben({ [SCHLUESSEL.geraetKennung]: k });
  }
  return k;
}

async function browserName(): Promise<string> {
  const firefox = (ext.runtime as { getBrowserInfo?: () => Promise<{ name: string }> }).getBrowserInfo;
  if (firefox) return (await firefox()).name;
  const marken = (navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands ?? [];
  for (const [marke, name] of [
    ["Microsoft Edge", "Edge"],
    ["Google Chrome", "Chrome"],
    ["Brave", "Brave"],
    ["Opera", "Opera"],
    ["Vivaldi", "Vivaldi"],
  ] as const) {
    if (marken.some((m) => m.brand === marke)) return name;
  }
  return / Edg\//.test(navigator.userAgent) ? "Edge" : "Chromium";
}

async function geraet(): Promise<string> {
  const eigen = (await lesen<string>(SCHLUESSEL.geraetName))?.trim();
  if (eigen) return eigen;
  const p = await ext.runtime.getPlatformInfo();
  return geraetName(await browserName(), p.os);
}

/** Authentik-Token holen. interaktiv=false: still (Stationen mit Kerberos), sonst Fehler. */
async function authentikToken(interaktiv: boolean): Promise<string> {
  const ruecksprung = ext.identity.getRedirectURL();
  const pkce = await anmeldeStart(ruecksprung);
  const details: chrome.identity.WebAuthFlowDetails = { url: pkce.url, interactive: interaktiv };
  if (ZIEL === "chromium" && !interaktiv) {
    // Authentik leitet per JavaScript weiter: dem stillen Fenster Zeit lassen (Chromium 113+)
    details.abortOnLoadForNonInteractive = false;
    details.timeoutMsForNonInteractive = 15_000;
  }
  const antwort = await ext.identity.launchWebAuthFlow(details);
  if (!antwort) throw new AnmeldeFehler("Anmeldung abgebrochen");
  return tokenHolen(netz, antwort, pkce, ruecksprung);
}

async function anmelden(interaktiv: boolean): Promise<void> {
  const token = await authentikToken(interaktiv);
  const zugang = await appPasswortHolen(netz, token, await geraet(), await kennung());
  // Token verwerfen: es bleibt in keiner Variable und in keinem Speicher
  const stand = await lesen<Stand>(SCHLUESSEL.stand);
  if (stand && stand.benutzer !== zugang.benutzer) await ext.storage.local.remove(SCHLUESSEL.stand);
  await schreiben({ [SCHLUESSEL.zugang]: zugang, [SCHLUESSEL.bewusstAbgemeldet]: false });
  await statusSetzen({ zustand: "bereit", benutzer: zugang.benutzer });
  void abgleich();
}

async function abmelden(): Promise<void> {
  await laeuft;
  const zugang = await lesen<Zugang>(SCHLUESSEL.zugang);
  if (zugang) await appPasswortLoeschen(netz, zugang);
  // Aeltere Passwoerter dieser Installation (z.B. nach Neuinstallation) raeumt die PBX weg, wenn
  // sich still ein Token holen laesst (Stationen); sonst genuegt der Widerruf oben.
  if (ZIEL === "chromium") {
    try {
      await widerrufenUeberPbx(netz, await authentikToken(false), await kennung());
    } catch {
      // still nicht moeglich: kein Fenster aufmachen
    }
  }
  // Lesezeichen bleiben im Browser (Plan 4.2), nur Zugang und Stand gehen
  await ext.storage.local.remove([SCHLUESSEL.zugang, SCHLUESSEL.stand]);
  await schreiben({ [SCHLUESSEL.bewusstAbgemeldet]: true });
  await statusSetzen({ zustand: "abgemeldet" });
}

/** Beim Start ohne Zugang: auf Chromium still versuchen (Stationen melden sich ueber Kerberos an). */
async function stillAnmelden(): Promise<void> {
  if (ZIEL !== "chromium") return;
  if (await lesen<Zugang>(SCHLUESSEL.zugang)) return;
  if (await lesen<boolean>(SCHLUESSEL.bewusstAbgemeldet)) return;
  try {
    await anmelden(false);
  } catch {
    await statusSetzen({ zustand: "abgemeldet" });
  }
}

// ---------- Ereignisse ----------

async function behandeln(n: Nachricht): Promise<NachrichtAntwort> {
  try {
    switch (n.typ) {
      case "anmelden":
        await anmelden(true);
        break;
      case "abmelden":
        await abmelden();
        break;
      case "abgleichen":
        await abgleich();
        break;
      case "antwort":
        await laeuft;
        await abgleich(n.antworten);
        break;
      case "name":
        await schreiben({ [SCHLUESSEL.geraetName]: n.name.slice(0, 40) });
        break;
    }
    return { ok: true };
  } catch (e) {
    const meldung = e instanceof Error ? e.message : String(e);
    if (n.typ === "anmelden") await statusSetzen({ zustand: "abgemeldet", meldung });
    return { ok: false, meldung };
  }
}

ext.runtime.onMessage.addListener((n: Nachricht, absender, antworten: (a: NachrichtAntwort) => void) => {
  if (absender.id !== ext.runtime.id) return false;
  void behandeln(n).then(antworten);
  return true;
});

ext.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void abgleich({}, true);
});

async function start(): Promise<void> {
  if (!(await ext.alarms.get(ALARM))) await ext.alarms.create(ALARM, { periodInMinutes: TAKT_MINUTEN });
  await stillAnmelden();
  await abgleich({}, true);
}

ext.runtime.onStartup.addListener(() => void start());
ext.runtime.onInstalled.addListener((d) => {
  void start();
  if (d.reason === "install") void ext.runtime.openOptionsPage();
});

ext.bookmarks.onCreated.addListener(baldAbgleichen);
ext.bookmarks.onChanged.addListener(baldAbgleichen);
ext.bookmarks.onMoved.addListener(baldAbgleichen);
ext.bookmarks.onRemoved.addListener(baldAbgleichen);
// gibt es in Firefox nicht
(ext.bookmarks as Partial<typeof chrome.bookmarks>).onChildrenReordered?.addListener(baldAbgleichen);
