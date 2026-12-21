#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Startet den eingerichteten Rosenweg Browser kopflos und prueft ueber Marionette, ob Firefox die
Richtlinien geladen hat (wie about:policies) und die wichtigsten Einstellungen greifen.

Aufruf:  python3 firefox-pruefen.py FIREFOX [--profil DIR] [--richtlinien policies.json]
         python3 firefox-pruefen.py --starter STARTER --profil PROFIL_DES_STARTERS
         [--erweiterung-pflicht]

FIREFOX ist firefox(.exe) der eingerichteten Kopie, mit --starter der Starter des Installers. Ohne
--profil nimmt das Skript ein frisches Profil in einem Temp-Ordner. Nur Python-Standardbibliothek.
"""
import argparse
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HIER = Path(__file__).resolve().parent


class Marionette:
    def __init__(self, port):
        self.s = socket.create_connection(("127.0.0.1", port), timeout=60)
        self.nr = 0
        self._lesen()  # Begruessung

    def _lesen(self):
        laenge = b""
        while not laenge.endswith(b":"):
            b = self.s.recv(1)
            if not b:
                raise ConnectionError("Marionette hat die Verbindung geschlossen")
            laenge += b
        n = int(laenge[:-1])
        daten = b""
        while len(daten) < n:
            daten += self.s.recv(n - len(daten))
        return json.loads(daten)

    def befehl(self, name, parameter=None):
        self.nr += 1
        text = json.dumps([0, self.nr, name, parameter or {}]).encode()
        self.s.sendall(str(len(text)).encode() + b":" + text)
        while True:
            antwort = self._lesen()
            if antwort[0] == 1 and antwort[1] == self.nr:
                if antwort[2]:
                    raise RuntimeError(f"{name}: {antwort[2]}")
                return antwort[3]

    def skript(self, js):
        return self.befehl("WebDriver:ExecuteAsyncScript", {"script": js, "args": [], "scriptTimeout": 60000})["value"]


PRUEFUNG_JS = r"""
const fertig = arguments[arguments.length - 1];
(async () => {
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
  // je nach Version: Services.search, oder das Modul direkt
  let suche = Services.search;
  for (const m of ["moz-src:///toolkit/components/search/SearchService.sys.mjs",
                   "resource://gre/modules/SearchService.sys.mjs"]) {
    if (suche) break;
    try { suche = ChromeUtils.importESModule(m).SearchService; } catch (e) { /* naechste */ }
  }
  await suche.init();
  const pref = (n) => {
    const t = Services.prefs.getPrefType(n);
    const w = t == Services.prefs.PREF_BOOL ? Services.prefs.getBoolPref(n)
      : t == Services.prefs.PREF_INT ? Services.prefs.getIntPref(n)
      : t == Services.prefs.PREF_STRING ? Services.prefs.getStringPref(n) : null;
    return { wert: w, gesperrt: Services.prefs.prefIsLocked(n) };
  };
  const addon = await AddonManager.getAddonByID("lesezeichen@rosenweg4303.ch");
  return {
    status: Services.policies.status,
    aktiv: Services.policies.status == Services.policies.ACTIVE,
    richtlinien: Object.keys(Services.policies.getActivePolicies() || {}),
    suche: (await suche.getDefault()).name,
    version: Services.appinfo.version,
    kanal: Services.prefs.getDefaultBranch("").getStringPref("app.update.channel", ""),
    prefs: Object.fromEntries([
      "privacy.globalprivacycontrol.enabled", "browser.contentblocking.category",
      "signon.rememberSignons", "identity.fxaccounts.enabled", "datareporting.healthreport.uploadEnabled",
      "toolkit.telemetry.enabled", "browser.startup.homepage", "browser.startup.page",
      "app.shield.optoutstudies.enabled", "browser.formfill.enable",
      "extensions.formautofill.creditCards.enabled", "browser.toolbars.bookmarks.visibility",
      "app.update.auto",
    ].map((n) => [n, pref(n)])),
    // Unter Windows steht die Einstellung nicht in den prefs, sondern je Installation in einer eigenen
    // Datei; nur UpdateUtils liest sie auf allen Systemen richtig (CI Windows, 21.12.2026)
    updates_auto: await (async () => {
      try {
        const { UpdateUtils } = ChromeUtils.importESModule("resource://gre/modules/UpdateUtils.sys.mjs");
        return await UpdateUtils.getAppUpdateAutoEnabled();
      } catch (e) {
        return pref("app.update.auto").wert;
      }
    })(),
    erweiterung: addon ? { version: addon.version, aktiv: addon.isActive } : null,
    lesezeichen_menue: (await PlacesUtils.bookmarks.fetch({ parentGuid: PlacesUtils.bookmarks.menuGuid, index: 0 })) ? "nicht leer" : "leer",
    lesezeichen_leiste: (await PlacesUtils.bookmarks.fetch({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, index: 0 })) ? "nicht leer" : "leer",
  };
})().then(fertig, (e) => fertig({ fehler: String(e) }));
"""


def main():
    a = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    a.add_argument("programm")
    a.add_argument("--profil", help="Profilordner; Pflicht mit --starter (das Profil, das der Starter nimmt)")
    a.add_argument("--starter", action="store_true", help="PROGRAMM ist der Starter, der das Profil selbst setzt")
    a.add_argument("--richtlinien", default=str(HIER.parent / "richtlinien" / "policies.json"))
    a.add_argument("--erweiterung-pflicht", action="store_true",
                   help="Fehler, wenn die Erweiterung nicht installiert ist (erst sinnvoll, sobald die signierte XPI am Release haengt)")
    a.add_argument("--zeit", type=int, default=90)
    arg = a.parse_args()

    if arg.starter and not arg.profil:
        a.error("--starter braucht --profil")
    profil = Path(arg.profil or tempfile.mkdtemp(prefix="rosenweg-profil-"))
    profil.mkdir(parents=True, exist_ok=True)
    # nur fuer den Test: Marionette auf freiem Port, Port steht danach in MarionetteActivePort
    (profil / "user.js").write_text('user_pref("marionette.port", 0);\n', encoding="utf-8")
    port_datei = profil / "MarionetteActivePort"
    port_datei.unlink(missing_ok=True)

    befehl = [arg.programm]
    if not arg.starter:
        befehl += ["--profile", str(profil)]
    befehl += ["--headless", "--marionette", "--remote-allow-system-access"]
    umgebung = dict(os.environ, MOZ_HEADLESS="1")
    print("Starte:", " ".join(befehl), flush=True)
    # Ausgabe in eine Datei: eine volle Pipe wuerde Firefox anhalten
    protokoll = tempfile.TemporaryFile()
    prozess = subprocess.Popen(befehl, env=umgebung, stdout=protokoll, stderr=subprocess.STDOUT)
    try:
        ende = time.time() + arg.zeit
        while not port_datei.exists():
            if prozess.poll() is not None or time.time() > ende:
                protokoll.seek(0)
                print(protokoll.read().decode(errors="replace")[-4000:])
                sys.exit("Firefox ist nicht hochgekommen (kein MarionetteActivePort)")
            time.sleep(0.5)
        time.sleep(1)
        m = Marionette(int(port_datei.read_text().strip()))
        m.befehl("WebDriver:NewSession", {"capabilities": {}})
        m.befehl("Marionette:SetContext", {"value": "chrome"})
        # Erweiterung: Firefox installiert sie beim Start im Hintergrund, kurz warten
        for _ in range(20):
            e = m.skript(PRUEFUNG_JS)
            if e.get("fehler") or e.get("erweiterung"):
                break
            time.sleep(1)
        try:
            m.befehl("Marionette:Quit", {"flags": ["eForceQuit"]})
        except Exception:
            pass
    finally:
        try:
            prozess.wait(timeout=30)
        except subprocess.TimeoutExpired:
            prozess.kill()
        (profil / "user.js").unlink(missing_ok=True)

    print(json.dumps(e, indent=2, ensure_ascii=False))
    if e.get("fehler"):
        sys.exit(f"Pruefskript in Firefox: {e['fehler']}")

    soll = json.loads(Path(arg.richtlinien).read_text(encoding="utf-8"))["policies"]
    p = e["prefs"]
    fehler = []

    def pruefe(bedingung, text):
        print(("ok    " if bedingung else "FEHLT ") + text)
        if not bedingung:
            fehler.append(text)

    pruefe(e["aktiv"], "Richtlinien aktiv (about:policies)")
    fehlend = sorted(set(soll) - set(e["richtlinien"]))
    pruefe(not fehlend, f"alle {len(soll)} Richtlinien aus policies.json aktiv" + (f" (fehlen: {fehlend})" if fehlend else ""))
    pruefe(e["suche"] == "DuckDuckGo", f"Standardsuche DuckDuckGo ({e['suche']})")
    pruefe(p["privacy.globalprivacycontrol.enabled"] == {"wert": True, "gesperrt": True}, "GPC an und gesperrt")
    pruefe(p["browser.contentblocking.category"]["wert"] == "strict", "Tracking-Schutz streng")
    pruefe(p["signon.rememberSignons"]["wert"] is False, "keine gespeicherten Passwoerter")
    pruefe(p["identity.fxaccounts.enabled"]["wert"] is False, "Firefox-Konto und Sync aus")
    pruefe(p["datareporting.healthreport.uploadEnabled"]["wert"] is False, "Telemetrie aus")
    pruefe("rosenweg4303.ch" in str(p["browser.startup.homepage"]["wert"]), "Startseite Rosenweg")
    pruefe(e["lesezeichen_menue"] == "leer" and e["lesezeichen_leiste"] == "leer", "keine Standard-Lesezeichen")
    if "DisableAppUpdate" not in soll:
        pruefe(e["updates_auto"] is True, "automatische Updates an")
    if e["erweiterung"]:
        pruefe(e["erweiterung"]["aktiv"], f"Rosenweg Lesezeichen {e['erweiterung']['version']} installiert und aktiv")
    elif arg.erweiterung_pflicht:
        pruefe(False, "Rosenweg Lesezeichen installiert")
    else:
        print("Hinweis: Rosenweg Lesezeichen nicht installiert (signierte XPI am Release erweiterung-aktuell fehlt noch?)")
    print(f"Firefox {e['version']} ({e['kanal']})")
    if fehler:
        sys.exit(f"{len(fehler)} Pruefung(en) fehlgeschlagen")
    print("Alles in Ordnung.")


if __name__ == "__main__":
    main()
