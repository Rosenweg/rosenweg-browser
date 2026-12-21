// SPDX-License-Identifier: GPL-3.0-or-later
// Anmeldung (Plan 4.2): Authentik "rosenweg-apps" per PKCE (S256), danach mit dem Zugangs-Token ein
// Nextcloud-App-Passwort von der PBX holen (POST /api/telefon/privat/nextcloud). Gespeichert wird nur das
// App-Passwort; das Authentik-Token wird nach diesem einen Aufruf verworfen. Abmelden: das App-Passwort
// widerruft sich selbst ueber Nextcloud (OCS), dazu wenn moeglich alle Passwoerter dieser Installation
// ueber die PBX (POST /api/telefon/privat/nextcloud/widerrufen).
// Diese Datei kennt den Browser nicht (identity.launchWebAuthFlow ruft hintergrund.ts auf).

import type { Netz, Zugang } from "./bookmarks.js";

/** Feste Angaben des Hauses, nichts davon ist geheim (wie RosenwegKonfig in rosenweg-basis). */
export const KONFIG = {
  authentik: "https://authentik.rosenweg4303.ch/application/o",
  clientId: "rosenweg-apps",
  // offline_access braucht es nicht: das Token wird nur einmal gebraucht
  scope: "openid email profile",
  pbx: "https://pbx.rosenweg4303.ch",
  /** Kennung der App beim Token-Dienst (nur Protokoll der PBX) */
  app: "ch.rosenweg4303.lesezeichen",
  /** ergibt das App-Passwort "Lesezeichen auf <Geraet>" */
  appName: "Lesezeichen",
} as const;

export class AnmeldeFehler extends Error {
  constructor(
    nachricht: string,
    readonly status = 0,
  ) {
    super(nachricht);
    this.name = "AnmeldeFehler";
  }
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function zufall(n: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(n)));
}

/** Kennung dieser Installation fuer die PBX: 64 Hex-Zeichen (wie sha256 auf den Handys). */
export function neueGeraetKennung(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Pkce {
  verifier: string;
  state: string;
  url: string;
}

/**
 * Anmelde-Adresse fuer launchWebAuthFlow. ruecksprung = identity.getRedirectURL().
 * formPost: Code und State kommen als Formular statt als Weiterleitung (stiller Weg, siehe stillesToken).
 */
export async function anmeldeStart(ruecksprung: string, formPost = false): Promise<Pkce> {
  const verifier = zufall(48);
  const state = zufall(24);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const p = new URLSearchParams({
    response_type: "code",
    client_id: KONFIG.clientId,
    redirect_uri: ruecksprung,
    scope: KONFIG.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  if (formPost) p.set("response_mode", "form_post");
  return { verifier, state, url: `${KONFIG.authentik}/authorize/?${p.toString()}` };
}

/** Rueckmeldung von Authentik auswerten und den Code gegen ein Zugangs-Token tauschen. */
export async function tokenHolen(netz: Netz, antwortUrl: string, pkce: Pkce, ruecksprung: string): Promise<string> {
  const u = new URL(antwortUrl);
  if (u.searchParams.get("error")) throw new AnmeldeFehler("Anmeldung abgebrochen");
  const code = u.searchParams.get("code");
  if (!code) throw new AnmeldeFehler("Anmeldung abgebrochen");
  if (u.searchParams.get("state") !== pkce.state) throw new AnmeldeFehler("Anmeldung abgelaufen, bitte nochmals");
  const r = await sicher(() =>
    netz(`${KONFIG.authentik}/token/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: ruecksprung,
        client_id: KONFIG.clientId,
        code_verifier: pkce.verifier,
      }).toString(),
      credentials: "omit",
    }),
  );
  const j = (await json(r)) as { access_token?: unknown } | null;
  if (!r.ok || typeof j?.access_token !== "string") throw new AnmeldeFehler("Anmeldung fehlgeschlagen", r.status);
  return j.access_token;
}

/** Herkunft von Authentik (ohne /application/o) */
const AUTHENTIK = new URL(KONFIG.authentik).origin;
/** Kerberos-Quelle: holt per SPNEGO das Ticket der Stationssitzung ab (wie js/authentik-auth.js der Website) */
const KERBEROS_QUELLE = `${AUTHENTIK}/source/kerberos/ad-kerberos/`;
const KERBEROS_FLOW = `${AUTHENTIK}/api/v3/flows/executor/default-source-authentication/?query=`;

/**
 * Still anmelden, ganz ohne Fenster: zuerst die Kerberos-Quelle (meldet auf den Stationen bei Authentik an
 * und setzt das Sitzungs-Cookie), dann Authorize und den Autorisierungs-Flow ueber die Flow-API.
 * response_mode=form_post ist noetig: sonst leitet Authentik mit Sitzung sofort per 302 auf den Ruecksprung
 * weiter, fetch folgte dem bis zu *.chromiumapp.org und der Code ginge ins Netz. Mit form_post bleibt alles
 * bei Authentik, der Flow liefert Code und State als "ak-stage-autosubmit" (gemessen auf VM 117, 21.12.2026).
 * launchWebAuthFlow taugt dafuer nicht: es laeuft in einem eigenen Speicherbereich ohne die Cookies des
 * Profils und fuehrt den Kerberos-Weg nie aus, Authentik zeigt dort nur die Passwortseite.
 * Klappt etwas nicht (keine Sitzung, Zustimmung noetig), gibt es einen AnmeldeFehler und nichts geht auf.
 */
export async function stillesToken(netz: Netz, ruecksprung: string, kerberos = true): Promise<string> {
  const mitCookies: RequestInit = { credentials: "include", cache: "no-store", redirect: "follow" };
  if (kerberos) {
    // Fehler hier sind egal: ohne Ticket (kein Stationsrechner) geht es mit einer bestehenden Sitzung weiter
    try {
      await netz(KERBEROS_QUELLE, mitCookies);
      await netz(KERBEROS_FLOW, { ...mitCookies, headers: { Accept: "application/json" } });
    } catch {
      // weiter
    }
  }
  const pkce = await anmeldeStart(ruecksprung, true);
  // Authorize legt den Flow-Plan in der Sitzung ab und leitet auf /if/flow/<slug>/?<query> weiter
  const r = await sicher(() => netz(pkce.url, mitCookies));
  const ziel = new URL(r.url || pkce.url);
  const slug = /^\/if\/flow\/([\w-]+)\/?$/.exec(ziel.pathname)?.[1];
  if (!slug || slug === "default-authentication-flow") throw new AnmeldeFehler("Keine Sitzung bei Authentik");
  const api = `${AUTHENTIK}/api/v3/flows/executor/${slug}/?query=${encodeURIComponent(ziel.search.replace(/^\?/, ""))}`;
  const f = await sicher(() => netz(api, { ...mitCookies, headers: { Accept: "application/json" } }));
  const j = (await json(f)) as { component?: unknown; url?: unknown; attrs?: Record<string, unknown> } | null;
  if (!f.ok || j?.component !== "ak-stage-autosubmit" || j.url !== ruecksprung || typeof j.attrs !== "object") {
    throw new AnmeldeFehler("Stille Anmeldung nicht möglich");
  }
  const antwort = new URL(ruecksprung);
  for (const k of ["code", "state", "error"]) {
    const v = j.attrs[k];
    if (typeof v === "string") antwort.searchParams.set(k, v);
  }
  return tokenHolen(netz, antwort.toString(), pkce, ruecksprung);
}

/**
 * App-Passwort fuer diese Installation holen. geraet: Anzeigename ("Firefox unter Linux"), daraus macht
 * die PBX "g<Kennung> Lesezeichen auf Firefox unter Linux - abc123".
 */
export async function appPasswortHolen(netz: Netz, token: string, geraet: string, geraetKennung: string): Promise<Zugang> {
  const r = await sicher(() =>
    netz(`${KONFIG.pbx}/api/telefon/privat/nextcloud`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ app: KONFIG.app, app_name: KONFIG.appName, geraet, geraet_kennung: geraetKennung }),
      credentials: "omit",
      cache: "no-store",
    }),
  );
  const j = (await json(r)) as (Partial<Zugang> & { error?: unknown }) | null;
  if (!r.ok) throw new AnmeldeFehler(typeof j?.error === "string" ? j.error : `Anlage antwortet ${r.status}`, r.status);
  if (typeof j?.server !== "string" || typeof j.benutzer !== "string" || typeof j.app_passwort !== "string") {
    throw new AnmeldeFehler("Antwort der Anlage unvollständig");
  }
  return { server: j.server, benutzer: j.benutzer, app_passwort: j.app_passwort };
}

/** Alle App-Passwoerter dieser Installation ueber die PBX widerrufen (braucht ein frisches Token). */
export async function widerrufenUeberPbx(netz: Netz, token: string, geraetKennung: string): Promise<number> {
  const r = await sicher(() =>
    netz(`${KONFIG.pbx}/api/telefon/privat/nextcloud/widerrufen`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ geraet_kennung: geraetKennung }),
      credentials: "omit",
      cache: "no-store",
    }),
  );
  const j = (await json(r)) as { geloescht?: unknown; error?: unknown } | null;
  if (!r.ok) throw new AnmeldeFehler(typeof j?.error === "string" ? j.error : `Anlage antwortet ${r.status}`, r.status);
  return typeof j?.geloescht === "number" ? j.geloescht : 0;
}

/**
 * Das eigene App-Passwort bei Nextcloud loeschen (OCS, DELETE /ocs/v2.php/core/apppassword).
 * true = geloescht oder ohnehin ungueltig (401).
 */
export async function appPasswortLoeschen(netz: Netz, z: Zugang): Promise<boolean> {
  const bytes = new TextEncoder().encode(`${z.benutzer}:${z.app_passwort}`);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  try {
    const r = await netz(`${z.server.replace(/\/+$/, "")}/ocs/v2.php/core/apppassword`, {
      method: "DELETE",
      headers: { Authorization: `Basic ${btoa(bin)}`, "OCS-APIRequest": "true", Accept: "application/json" },
      credentials: "omit",
    });
    return r.ok || r.status === 401;
  } catch {
    return false;
  }
}

/** Anzeigename des Geraets aus Browser und Betriebssystem ("Firefox unter Linux"). */
export function geraetName(browser: string, os: string): string {
  const system: Record<string, string> = {
    linux: "Linux",
    win: "Windows",
    mac: "macOS",
    cros: "ChromeOS",
    openbsd: "OpenBSD",
    fuchsia: "Fuchsia",
    android: "Android",
  };
  return `${browser} unter ${system[os] ?? os}`;
}

async function sicher(f: () => Promise<Response>): Promise<Response> {
  try {
    return await f();
  } catch {
    throw new AnmeldeFehler("Keine Verbindung zur Anlage");
  }
}

async function json(r: Response): Promise<unknown> {
  try {
    return JSON.parse(await r.text());
  } catch {
    return null;
  }
}
