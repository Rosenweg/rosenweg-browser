#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Prueft desktop/richtlinien/policies.json gegen das Richtlinien-Schema von Mozilla.

1. JSON-Schema (draft-07) aus der Firefox-Administratorreferenz
   (github.com/mozilla/enterprise-admin-reference, schema/policies-schema.json).
2. Jede verwendete Richtlinie und jeder Unterschluessel muss es in Firefox (Release) UND in
   Firefox ESR ab der Mindestversion geben (x-compatibility), darf nicht entfernt und nicht
   veraltet sein ("Deprecated", "Replaced by", version_removed).
3. Veraltetes, das im Schema keine Markierung hat, steht unten in VERALTET (aus den Seiten der
   Administratorreferenz, Stand siehe policies-schema.quelle.json).
4. "Preferences" nur mit Einstellungen, die Firefox per Richtlinie annimmt.

Aufruf:  python3 desktop/pruefen/richtlinien-pruefen.py [--schema DATEI | --aktuell] [--esr 153]
Braucht das Python-Paket jsonschema (pip install jsonschema).
"""
import argparse
import json
import re
import sys
import urllib.request
from pathlib import Path

HIER = Path(__file__).resolve().parent
STANDARD_RICHTLINIEN = HIER.parent / "richtlinien" / "policies.json"
STANDARD_SCHEMA = HIER / "policies-schema.json"
AKTUELL_URL = "https://raw.githubusercontent.com/mozilla/enterprise-admin-reference/main/schema/policies-schema.json"

# In der Referenz als veraltet beschrieben, im Schema aber ohne Markierung
VERALTET = {
    "DisablePocket",
    "UserMessaging.WhatsNew",
    "Cookies.Default",
    "Cookies.AcceptThirdParty",
    "Cookies.RejectTracker",
    "Cookies.ExpireAtSessionEnd",
    "FirefoxHome.Pocket",
    "FirefoxHome.SponsoredPocket",
    "FirefoxHome.Snippets",
    "FirefoxSuggest.ImproveSuggest",
    "Proxy.FTPProxy",
    "SanitizeOnShutdown.Downloads",
    "SanitizeOnShutdown.OfflineApps",
    "SecurityDevices",  # alte Form (Name -> Pfad); die neue hat Add/Delete
}

# Einstellungen, die "Preferences" annimmt (Referenz: Preferences, Abschnitt Values)
PREF_PRAEFIXE = (
    "accessibility.", "alerts.", "app.update.", "browser.", "datareporting.policy.", "devtools.",
    "dom.", "extensions.", "geo.", "gfx.", "intl.", "layers.", "layout.", "media.", "network.",
    "pdfjs.", "places.", "pref.", "print.", "privacy.baselineFingerprintingProtection",
    "privacy.fingerprintingProtection", "sidebar.", "signon.", "spellchecker.", "ui.", "widget.",
)
PREF_EINZELN = {
    "general.autoScroll", "general.smoothScroll", "identity.fxaccounts.toolbar", "keyword.enabled",
    "mathml.disabled", "privacy.globalprivacycontrol.enabled", "privacy.userContext.enabled",
    "privacy.userContext.ui.enabled", "svg.context-properties.content.enabled", "svg.disabled",
    "toolkit.legacyUserProfileCustomizations.stylesheets", "webgl.disabled", "webgl.force-enabled",
    "xpinstall.enabled", "xpinstall.whitelist.required",
}
PREF_SICHERHEIT = re.compile(r"^security\.(csp\.reporting\.enabled|default_personal_cert|disable_button\.|"
                             r"insecure_connection_text\.|mixed_content\.|osclientcerts\.|OCSP\.|pki\.certificate_transparency\.|"
                             r"ssl\.(enable_ocsp_stapling|errorReporting\.enabled|require_safe_negotiation)|"
                             r"tls\.(enable_0rtt_data|hello_downgrade_check|version\.enable-deprecated)|"
                             r"warn_submit_secure_to_insecure|webauthn\.always_allow_direct_attestation)")


def version(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3])


def pruefe_kompatibilitaet(name, kompat, esr_min, fehler):
    if not kompat:
        return
    for kanal, mindest in (("firefox", None), ("firefox_esr", esr_min)):
        eintrag = kompat.get(kanal)
        if eintrag is None:
            continue
        neu = eintrag.get("version_added")
        if neu is False:
            fehler.append(f"{name}: gibt es in {kanal} nicht")
        elif mindest is not None and neu and version(neu) > version(mindest):
            fehler.append(f"{name}: erst ab {kanal} {neu} (Mindestversion {mindest})")
        if eintrag.get("version_removed"):
            fehler.append(f"{name}: in {kanal} {eintrag['version_removed']} entfernt")
    notizen = kompat.get("notes", [])
    for n in [notizen] if isinstance(notizen, str) else notizen:
        if re.search(r"\b(Deprecated|Replaced by|has no effect)\b", n, re.I) and "partition-foreign" not in n:
            fehler.append(f"{name}: veraltet ({n})")


def unterschema(knoten, schluessel):
    for k in ("properties",):
        if schluessel in knoten.get(k, {}):
            return knoten[k][schluessel]
    for muster, s in knoten.get("patternProperties", {}).items():
        if re.match(muster, schluessel):
            return s
    return None


def laufe(name, wert, knoten, esr_min, fehler, nur_struktur=False):
    if name in VERALTET:
        fehler.append(f"{name}: veraltet laut Administratorreferenz")
    pruefe_kompatibilitaet(name, knoten.get("x-compatibility"), esr_min, fehler)
    # bei anyOf/oneOf (z. B. Boolean oder Text) die Variante mit passendem Typ pruefen
    for variante in knoten.get("anyOf", []) + knoten.get("oneOf", []):
        typ = variante.get("type")
        if (typ == "string" and isinstance(wert, str)) or (typ == "boolean" and isinstance(wert, bool)):
            pruefe_kompatibilitaet(f"{name} ({typ})", variante.get("x-compatibility"), esr_min, fehler)
    if isinstance(wert, dict) and not nur_struktur:
        for k, v in wert.items():
            s = unterschema(knoten, k)
            if s is not None:
                laufe(f"{name}.{k}", v, s, esr_min, fehler, nur_struktur=name.startswith("Preferences"))


def pref_erlaubt(p):
    return p in PREF_EINZELN or p.startswith(PREF_PRAEFIXE) or bool(PREF_SICHERHEIT.match(p))


def main():
    a = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    a.add_argument("richtlinien", nargs="?", default=STANDARD_RICHTLINIEN, type=Path)
    a.add_argument("--schema", type=Path, default=STANDARD_SCHEMA)
    a.add_argument("--aktuell", action="store_true", help="neuestes Schema von GitHub holen statt der Kopie im Repo")
    a.add_argument("--esr", default="153", help="kleinste unterstuetzte ESR-Version (Standard 153)")
    arg = a.parse_args()

    try:
        import jsonschema
    except ImportError:
        sys.exit("Python-Paket jsonschema fehlt: python3 -m pip install jsonschema")

    if arg.aktuell:
        with urllib.request.urlopen(AKTUELL_URL, timeout=30) as r:
            schema = json.load(r)
    else:
        schema = json.loads(arg.schema.read_text(encoding="utf-8"))
    daten = json.loads(arg.richtlinien.read_text(encoding="utf-8"))

    fehler = []
    if set(daten) != {"policies"}:
        fehler.append("oberste Ebene muss genau {\"policies\": {...}} sein")
    richtlinien = daten.get("policies", {})

    validator = jsonschema.Draft7Validator(schema)
    for f in sorted(validator.iter_errors(richtlinien), key=lambda e: list(e.absolute_path)):
        pfad = ".".join(str(p) for p in f.absolute_path) or "(oben)"
        fehler.append(f"Schema: {pfad}: {f.message}")

    for name, wert in richtlinien.items():
        knoten = schema.get("properties", {}).get(name)
        if knoten is None:
            fehler.append(f"{name}: unbekannte Richtlinie")
            continue
        laufe(name, wert, knoten, arg.esr, fehler)

    for pref in richtlinien.get("Preferences", {}):
        if not pref_erlaubt(pref):
            fehler.append(f"Preferences.{pref}: nimmt Firefox per Richtlinie nicht an")

    if fehler:
        print(f"{arg.richtlinien}: {len(fehler)} Fehler", file=sys.stderr)
        for f in fehler:
            print(f"  - {f}", file=sys.stderr)
        return 1
    print(f"{arg.richtlinien}: {len(richtlinien)} Richtlinien gueltig (Firefox und ESR ab {arg.esr})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
