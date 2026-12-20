// SPDX-License-Identifier: GPL-3.0-or-later
// Anmeldung: PKCE-Adresse, Token-Tausch bei Authentik, App-Passwort und Widerruf bei der PBX (Attrappen).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AnmeldeFehler,
  KONFIG,
  anmeldeStart,
  appPasswortHolen,
  appPasswortLoeschen,
  geraetName,
  neueGeraetKennung,
  tokenHolen,
  widerrufenUeberPbx,
} from "../src/api/anmeldung.js";

const RUECK = "https://0123456789abcdef.extensions.allizom.org/";

interface Aufruf {
  url: string;
  init: RequestInit;
}

function attrappe(antwort: (a: Aufruf) => Response) {
  const aufrufe: Aufruf[] = [];
  const netz = (url: string, init: RequestInit) => {
    const a = { url, init };
    aufrufe.push(a);
    return Promise.resolve(antwort(a));
  };
  return { netz, aufrufe };
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

describe("Anmeldung", () => {
  it("baut die Authentik-Adresse mit PKCE S256", async () => {
    const p = await anmeldeStart(RUECK);
    const u = new URL(p.url);
    expect(`${u.origin}${u.pathname}`).toBe("https://authentik.rosenweg4303.ch/application/o/authorize/");
    expect(u.searchParams.get("client_id")).toBe("rosenweg-apps");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("redirect_uri")).toBe(RUECK);
    expect(u.searchParams.get("scope")).toBe("openid email profile");
    expect(u.searchParams.get("state")).toBe(p.state);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    const erwartet = createHash("sha256").update(p.verifier).digest("base64url");
    expect(u.searchParams.get("code_challenge")).toBe(erwartet);
    expect(p.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
  });

  it("tauscht den Code gegen das Token", async () => {
    const p = await anmeldeStart(RUECK);
    const { netz, aufrufe } = attrappe(() => json({ access_token: "tok", token_type: "Bearer" }));
    const token = await tokenHolen(netz, `${RUECK}?code=abc&state=${p.state}`, p, RUECK);
    expect(token).toBe("tok");
    expect(aufrufe[0]!.url).toBe("https://authentik.rosenweg4303.ch/application/o/token/");
    const body = new URLSearchParams(aufrufe[0]!.init.body as string);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "authorization_code",
      code: "abc",
      redirect_uri: RUECK,
      client_id: "rosenweg-apps",
      code_verifier: p.verifier,
    });
  });

  it("lehnt falschen state, Fehler und fehlendes Token ab", async () => {
    const p = await anmeldeStart(RUECK);
    const { netz } = attrappe(() => json({ error: "invalid_grant" }, 400));
    await expect(tokenHolen(netz, `${RUECK}?code=abc&state=falsch`, p, RUECK)).rejects.toThrow("abgelaufen");
    await expect(tokenHolen(netz, `${RUECK}?error=access_denied&state=${p.state}`, p, RUECK)).rejects.toThrow("abgebrochen");
    await expect(tokenHolen(netz, `${RUECK}?code=abc&state=${p.state}`, p, RUECK)).rejects.toMatchObject({ status: 400 });
  });

  it("holt das App-Passwort mit Bearer-Token und den Feldern der PBX", async () => {
    const { netz, aufrufe } = attrappe(() =>
      json({ server: "https://nextcloud.rosenweg4303.ch", benutzer: "anna", app_passwort: "xyz" }),
    );
    const kennung = neueGeraetKennung();
    const z = await appPasswortHolen(netz, "tok", "Firefox unter Linux", kennung);
    expect(z).toEqual({ server: "https://nextcloud.rosenweg4303.ch", benutzer: "anna", app_passwort: "xyz" });
    expect(aufrufe[0]!.url).toBe("https://pbx.rosenweg4303.ch/api/telefon/privat/nextcloud");
    expect((aufrufe[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(aufrufe[0]!.init.body as string)).toEqual({
      app: KONFIG.app,
      app_name: "Lesezeichen",
      geraet: "Firefox unter Linux",
      geraet_kennung: kennung,
    });
    // die PBX nimmt nur 64 Hex-Zeichen an (GERAET_KENNUNG_RE)
    expect(kennung).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gibt die Meldung der PBX weiter", async () => {
    const { netz } = attrappe(() => json({ error: "Kein Nextcloud-Konto mit dieser E-Mail" }, 404));
    const f = appPasswortHolen(netz, "tok", "x", neueGeraetKennung());
    await expect(f).rejects.toBeInstanceOf(AnmeldeFehler);
    await expect(f).rejects.toMatchObject({ status: 404, message: "Kein Nextcloud-Konto mit dieser E-Mail" });
    const { netz: leer } = attrappe(() => json({ server: "x" }));
    await expect(appPasswortHolen(leer, "tok", "x", "k")).rejects.toThrow("unvollständig");
    const offline = () => Promise.reject(new TypeError("offline"));
    await expect(appPasswortHolen(offline, "tok", "x", "k")).rejects.toThrow("Keine Verbindung");
  });

  it("widerruft ueber die PBX", async () => {
    const { netz, aufrufe } = attrappe(() => json({ ok: true, geloescht: 2 }));
    expect(await widerrufenUeberPbx(netz, "tok", "ab".repeat(32))).toBe(2);
    expect(aufrufe[0]!.url).toBe("https://pbx.rosenweg4303.ch/api/telefon/privat/nextcloud/widerrufen");
    expect(JSON.parse(aufrufe[0]!.init.body as string)).toEqual({ geraet_kennung: "ab".repeat(32) });
  });

  it("loescht das eigene App-Passwort ueber OCS", async () => {
    const { netz, aufrufe } = attrappe(() => new Response("", { status: 200 }));
    const z = { server: "https://nextcloud.rosenweg4303.ch/", benutzer: "anna", app_passwort: "xyz" };
    expect(await appPasswortLoeschen(netz, z)).toBe(true);
    expect(aufrufe[0]!.url).toBe("https://nextcloud.rosenweg4303.ch/ocs/v2.php/core/apppassword");
    expect(aufrufe[0]!.init.method).toBe("DELETE");
    expect((aufrufe[0]!.init.headers as Record<string, string>)["OCS-APIRequest"]).toBe("true");
    const { netz: weg } = attrappe(() => new Response("", { status: 401 }));
    expect(await appPasswortLoeschen(weg, z)).toBe(true);
    expect(await appPasswortLoeschen(() => Promise.reject(new TypeError("x")), z)).toBe(false);
  });

  it("Geraetename", () => {
    expect(geraetName("Firefox", "linux")).toBe("Firefox unter Linux");
    expect(geraetName("Edge", "win")).toBe("Edge unter Windows");
    expect(geraetName("Chrome", "neu")).toBe("Chrome unter neu");
  });
});
