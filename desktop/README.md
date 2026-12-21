# Rosenweg Browser für Windows, macOS und Linux

Der Rosenweg Browser am Computer ist das **offizielle Firefox von Mozilla** mit den Einstellungen
der Siedlung Rosenweg. Wir bauen keinen eigenen Browser und verteilen keine veränderten
Firefox-Dateien (Entscheid Stefan, 21.12.2026). Die Installer hier laden Firefox direkt bei
Mozilla, prüfen die Echtheit und richten eine **eigene Kopie** ein:

- eigenes Programm „Rosenweg Browser“ mit Rosenweg-Logo, eigenes Profil,
- die Rosenweg-Einstellungen als Unternehmensrichtlinien (`distribution/policies.json` in der Kopie),
- die Erweiterung **Rosenweg Lesezeichen** ist fest dabei: dieselben Lesezeichen wie im Rosenweg
  Browser auf den Telefonen und in Nextcloud.

Ein Firefox, den die Person schon hat, bleibt unberührt: andere Programmdateien, anderes Profil,
die Richtlinien gelten nur für die Kopie.

## Installation

Herunterladen: https://github.com/Rosenweg/rosenweg-browser/releases → neuestes Release
„Rosenweg Browser Desktop“ → `rosenweg-browser-desktop-<version>.zip`, entpacken.
Es braucht eine Internetverbindung (Firefox kommt von Mozilla, rund 80 MB). Adminrechte braucht es
nirgends.

### Windows (10 und 11)

1. Im entpackten Ordner **`rosenweg-browser-installieren.cmd`** doppelklicken.
   Meldet Windows „Der Computer wurde durch Windows geschützt“: **Weitere Informationen** →
   **Trotzdem ausführen** (das Skript ist nicht signiert).
2. Warten, bis „Rosenweg Browser ist eingerichtet“ steht, Taste drücken.
3. Starten über das **Startmenü** oder das Symbol auf dem Desktop: „Rosenweg Browser“.

Eingerichtet wird nach `%LOCALAPPDATA%\Rosenweg Browser` (Firefox, Profil, Werkzeug).
Ohne Desktop-Symbol: `powershell -ExecutionPolicy Bypass -File .\rosenweg-browser-installieren.ps1 -OhneDesktop`.

### macOS (ab 10.15)

1. Programm **Terminal** öffnen (Launchpad → „Terminal“).
2. `sh ` (mit Leerschlag) eintippen, die Datei **`rosenweg-browser-installieren-macos.sh`** aus dem
   entpackten Ordner ins Terminal-Fenster ziehen, Eingabetaste.
3. Starten: Finder → Benutzerordner → **Programme** → „Rosenweg Browser“ (oder Launchpad).
   Für den Schnellzugriff „Rosenweg Browser“ aus diesem Ordner ins Dock ziehen (nicht das
   Firefox-Symbol, das während der Nutzung im Dock erscheint).

### Linux

```sh
sh rosenweg-browser-installieren.sh            # für das eigene Konto
sudo sh rosenweg-browser-installieren.sh --system   # für alle Konten des Rechners (/opt)
```

Danach im Anwendungsmenü „Rosenweg Browser“. Für das eigene Konto landet alles unter
`~/.local/share/rosenweg-browser` (Starter `~/.local/bin/rosenweg-browser`, Menüeintrag und
Symbole unter `~/.local/share`). Systemweit: `/opt/rosenweg-browser`, `/usr/local/bin`,
`/usr/local/share`, Profil je Konto unter `~/.local/share/rosenweg-browser/profil`.
Braucht `curl` oder `wget`, `tar` mit xz, und `gpg` oder `gpgv` (bei Debian, Ubuntu, Fedora dabei).

### Danach (alle Systeme)

Beim ersten Start installiert Firefox die Erweiterung „Rosenweg Lesezeichen“ von selbst (Symbol
oben rechts). Darauf klicken → **Mit Rosenweg anmelden** → beim ersten Abgleich **Zusammenführen**.
Die Lesezeichenleiste zeigt dieselben Lesezeichen wie die Kacheln auf dem Telefon.

## Was eingerichtet wird

Grundlage ist **Firefox ESR** (Extended Support Release), Sprache Deutsch.

| Bereich | Einstellung | Richtlinie |
|---|---|---|
| Suche | DuckDuckGo als Standard (änderbar) | `SearchEngines.Default` |
| Tracking-Schutz | streng (enthält vollständigen Cookie-Schutz, Fingerprinting-, Krypto-Mining- und Social-Tracker-Sperre, Entfernen von Tracking-Parametern) | `EnableTrackingProtection.Category = strict` |
| Global Privacy Control | an, gesperrt | `Preferences: privacy.globalprivacycontrol.enabled` |
| Safe Browsing | an (Schutz vor Phishing und Schadsoftware, wie auf dem Telefon) | `Preferences: browser.safebrowsing.*` |
| Telemetrie, Studien | aus | `DisableTelemetry`, `DisableFirefoxStudies`, `DisableDefaultBrowserAgent` |
| Firefox-Konto und Sync | aus (Lesezeichen laufen über die Erweiterung, siehe unten) | `DisableAccounts` |
| Passwörter | Firefox speichert keine (siehe Abwägung) | `PasswordManagerEnabled = false` |
| Formulare | kein Formularverlauf, keine Adressen und Karten | `DisableFormHistory`, `AutofillAddressEnabled`, `AutofillCreditCardEnabled` |
| Lesezeichen | keine Standard-Lesezeichen von Mozilla, Lesezeichenleiste immer sichtbar | `NoDefaultBookmarks`, `DisplayBookmarksToolbar` |
| Erweiterung | „Rosenweg Lesezeichen“ fest installiert, Symbol in der Symbolleiste, Updates über das Update-Manifest | `ExtensionSettings` |
| Startseite | https://www.rosenweg4303.ch/ (änderbar); neue Tabs: Firefox-Startseite ohne Gesponsertes und ohne Stories | `Homepage`, `FirefoxHome` |
| Ruhe | keine Willkommens- und Neuigkeiten-Seiten, keine Empfehlungen, keine Standardbrowser-Frage, keine gesponserten Vorschläge in der Adressleiste | `OverrideFirstRunPage`, `OverridePostUpdatePage`, `UserMessaging`, `DontCheckDefaultBrowser`, `FirefoxSuggest` |
| KI-Chatbot | in der Seitenleiste gesperrt (schickt Seiteninhalte an fremde Anbieter); Übersetzen läuft lokal und bleibt | `AIControls.SidebarChatbot` |
| Benachrichtigungen | Websites fragen nicht nach (einzeln in den Einstellungen erlaubbar) | `Permissions.Notifications` |
| about:config | gesperrt (wie auf dem Telefon) | `BlockAboutConfig` |
| Updates | Firefox und Erweiterung aktualisieren sich selbst | `AppAutoUpdate`, `ExtensionUpdate` |

Kontrolle im Browser: Adresse **`about:policies`** zeigt die aktiven Richtlinien.

Alle Richtlinien gibt es in Firefox **und** Firefox ESR ab 153 und keine ist veraltet; das prüft
`pruefen/richtlinien-pruefen.py` gegen das Schema aus Mozillas Administratorreferenz
(https://firefox-admin-docs.mozilla.org/, Quelle github.com/mozilla/enterprise-admin-reference).

### Warum ESR und nicht die normale Firefox-Version

- Firefox erscheint seit Herbst 2026 **alle zwei Wochen** neu, mit neuen Funktionen und geänderter
  Oberfläche. ESR bekommt dieselben Sicherheits-Updates, ändert Oberfläche und Funktionen aber nur
  einmal im Jahr. Für die Leute in der Siedlung heisst das: weniger Überraschungen, eine Anleitung
  bleibt ein Jahr lang richtig.
- Mozilla empfiehlt ESR für verwaltete Umgebungen; die Richtlinien sind dort über das ganze Jahr
  stabil. Läuft eine ESR-Reihe aus, zieht der Updater von selbst auf die nächste.
- Nachteil: neue Web-Funktionen kommen bis zu einem Jahr später. Für Websites der Siedlung,
  Banken, Behörden und Nextcloud spielt das keine Rolle.
- Wer die normale Version will: Installer mit `--kanal release` (Linux, macOS) bzw.
  `-Kanal release` (Windows). Die Richtlinien sind für beide geprüft.

### Passwörter: warum Firefox keine speichert

Abgewogen wurde: bequem im Browser speichern gegen die Regel „keine Passwörter im Browser“ vom
Telefon (Plan `rosenweg-browser.md`, 3.2 und 5).

- Ohne Hauptpasswort liegen in Firefox gespeicherte Passwörter für jeden lesbar, der an das Konto
  bzw. die Dateien kommt; viele private Rechner werden in der Familie geteilt.
- Firefox-Konto und Sync sind aus: Passwörter blieben in dieser einen Kopie gefangen, nicht auf dem
  Telefon und nicht auf den Stationen.
- Dafür gibt es **Rosenweg Passwort** (Desktop-App für Windows, macOS und Linux mit Schnellsuche),
  dort sind die Zugänge geschützt und auf allen Geräten.

Darum `PasswordManagerEnabled = false`: Firefox bietet das Speichern nicht an und `about:logins`
ist gesperrt. Passkeys und Anmeldungen über Rosenweg (authentik) gehen normal.

### Lesezeichen und Erweiterung

Die Erweiterung (Gecko-Id `lesezeichen@rosenweg4303.ch`) kommt von festen Adressen am Vorab-Release
`erweiterung-aktuell`:

- `install_url`: `…/releases/download/erweiterung-aktuell/rosenweg-lesezeichen-firefox-signiert.xpi`
  (erste Installation; Firefox lädt sie nur, solange sie fehlt),
- `update_url`: `…/releases/download/erweiterung-aktuell/updates.json` (neue Fassungen; AMO
  verteilt bei „unlisted“ keine Updates).

Beides legt `.github/workflows/erweiterung.yml` bei jedem Release `erweiterung-v*` ab, **sobald die
Erweiterung von AMO signiert wird** (Repo-Geheimnisse `AMO_JWT_ISSUER`, `AMO_JWT_SECRET`). Firefox
installiert nur signierte Erweiterungen; bis dahin läuft der Rosenweg Browser ohne Erweiterung und
`about:policies` meldet unter „Fehler“ den fehlgeschlagenen Download.

## Updates

- **Firefox:** der Updater der Kopie selbst (`AppAutoUpdate`), wie bei jedem Firefox. Das geht, weil
  die Kopie im Konto der Person liegt. Unter Windows lädt Firefox auch im Hintergrund.
  Ausnahme Linux `--system`: `/opt` gehört root, darum ist der Updater dort aus (`DisableAppUpdate`
  wird beim Einrichten ergänzt) und ein systemd-Timer `rosenweg-browser-aktualisieren.timer` holt
  täglich die neue Fassung (mit Prüfung) und ersetzt sie, sobald der Browser zu ist.
- **Richtlinien:** ändern sich nur mit einem neuen Desktop-Release; dann den Installer nochmals
  ausführen. Firefox bleibt dabei stehen, nur die Einrichtung wird erneuert (`--neu`/`-Neu` lädt
  Firefox frisch).
- **Erweiterung:** über `updates.json` (siehe oben).

## Deinstallation

- **Windows:** Einstellungen → Apps → „Rosenweg Browser“ → Deinstallieren, oder
  `rosenweg-browser-deinstallieren.cmd`. Entfernt Firefox-Kopie (über Mozillas Deinstallation),
  Verknüpfungen und Eintrag. Das Profil bleibt; ganz weg:
  `powershell -ExecutionPolicy Bypass -File .\rosenweg-browser-installieren.ps1 -Deinstallieren -ProfilLoeschen`.
- **macOS:** `sh rosenweg-browser-installieren-macos.sh --deinstallieren --profil-loeschen`, oder
  „Rosenweg Browser“ aus Programme in den Papierkorb und den Ordner
  `~/Library/Application Support/Rosenweg Browser` löschen.
- **Linux:** `sh rosenweg-browser-installieren.sh --deinstallieren [--profil-loeschen]`
  (systemweit mit `sudo … --system --deinstallieren`).

Die Lesezeichen liegen im Rosenweg-Konto und bleiben dort.

## Grenzen

- **macOS und die Code-Signatur:** `policies.json` liegt in `Firefox.app/Contents/Resources/distribution/`.
  Das Bundle ist versiegelt; eine zusätzliche Datei bricht das Siegel (`codesign --verify` meldet
  sie). Mozilla rät deshalb auf macOS zu einem **Konfigurationsprofil** und warnt, macOS könne die
  App irgendwann als „beschädigt“ ablehnen (z. B. nach einem macOS-Update). Abwägung:
  - Ein Konfigurationsprofil gilt für die Programmkennung `org.mozilla.firefox`, also auch für den
    **normalen Firefox** der Person (Sync und Konto wären dort ebenfalls aus, die Erweiterung
    erzwungen). Ausserdem muss die Person es von Hand in den Systemeinstellungen bestätigen.
    Das widerspricht „getrennt vom normalen Firefox“.
  - Gewählt: `policies.json` im Bundle, sonst unverändert (keine Binärdatei angefasst), Code-Signatur
    und Team-ID von Mozilla werden **vor** dem Kopieren geprüft. Das Programm lädt der Installer mit
    `curl`, also ohne Quarantäne-Merkmal; Gatekeeper prüft es darum nicht beim Start. Lehnt macOS
    die Kopie später ab: `sh rosenweg-browser-installieren-macos.sh --neu` holt eine frische.
  - Seit macOS 13 schützt „App-Verwaltung“ installierte Apps: wird der Installer später nochmals
    ausgeführt, muss Terminal dort evtl. erlaubt werden (der Installer sagt es).
  - Im Dock erscheint während der Nutzung das Firefox-Symbol (Name „Firefox“); das Rosenweg-Logo
    trägt das Startprogramm in Programme/Launchpad.
- **Windows:** Der Installer von Mozilla trägt die Kopie als zusätzlichen Browser „Firefox“ in die
  Standard-Apps ein und legt einen eigenen Eintrag unter Apps an (wird mit entfernt). Die
  Taskleiste zeigt das Firefox-Symbol. Links aus anderen Programmen öffnen im Standardbrowser.
- **Linux:** Fensterklasse `RosenwegBrowser` (`StartupWMClass`), darum eigenes Symbol in Dock und
  Taskleiste; links aus anderen Programmen öffnen im Standardbrowser, ausser man wählt den
  Rosenweg Browser dafür.
- **Profil:** Der Starter öffnet immer das Profil des Rosenweg Browsers. Wer die Firefox-Kopie direkt
  startet (ohne Starter), bekommt ein anderes, leeres Firefox-Profil.
- Richtlinien des Betriebssystems (Windows-GPO, macOS-Profile einer Firma) haben Vorrang vor
  `policies.json`.
- Die Person kann alles, was nicht gesperrt ist, selbst ändern (Suchmaschine, Startseite, weitere
  Erweiterungen). Gesperrt sind GPC, Tracking-Kategorie, Konto/Sync, Passwörter, Telemetrie.
- Keine automatische Ablehnung von Cookie-Bannern: die Einstellung dazu lässt Firefox per Richtlinie
  nicht zu.

## Aufbau und Prüfung

| Datei | Inhalt |
|---|---|
| `richtlinien/policies.json` | die Richtlinien |
| `rosenweg-browser-installieren.sh` | Linux (Konto oder `--system`, Timer, Deinstallation) |
| `rosenweg-browser-installieren.ps1`, `*.cmd` | Windows (PowerShell 5.1 und 7) |
| `rosenweg-browser-installieren-macos.sh` | macOS |
| `symbole/` | Logo als PNG, SVG, ICO, ICNS; `sh symbole/erzeugen.sh` erzeugt sie aus `assets/logo/` |
| `pruefen/richtlinien-pruefen.py` | Schema, Kanäle (Firefox und ESR ab 153), Veraltetes, erlaubte Einstellungen; `--aktuell` mit dem neuesten Schema von Mozilla |
| `pruefen/policies-schema.json` | Kopie des Schemas (Quelle und Stand in `policies-schema.quelle.json`) |
| `pruefen/firefox-pruefen.py` | startet die Kopie kopflos und prüft über Marionette Richtlinien, Suche, GPC, Tracking-Schutz usw. |
| `pruefen/linux-test.sh` | Linux: einrichten, prüfen, systemweit, entfernen |
| `pruefen/powershell-pruefen.ps1` | PowerShell-Parser und PSScriptAnalyzer |
| `paket.sh`, `VERSION` | Release-Dateien in `dist/` |

Herkunft und Echtheit von Firefox: Download nur über `download.mozilla.org` (Weiterleitung auf
Mozillas CDN), Prüfsumme aus `SHA512SUMS` von `archive.mozilla.org`; Linux prüft zusätzlich die
GPG-Signatur von `SHA512SUMS` gegen den Hauptschlüssel „Mozilla Software Releases“
(`14F2 6682 D091 6CDD 81E3 7B6D 61B7 B526 D98F 0353`), Windows die Authenticode-Signatur der
Mozilla Corporation, macOS die Code-Signatur mit Team-ID `43AQ936H96`.

CI (`.github/workflows/ci.yml`, bei Änderungen unter `desktop/`): shellcheck, Richtlinien,
PowerShell, Paket, und je ein echter Installationstest unter Linux, Windows und macOS.

Release: `desktop/VERSION` hochzählen, auf `main` mergen, Tag `desktop-v<version>` setzen.
`.github/workflows/desktop.yml` hängt Installer, ZIP und `SHA256SUMS` an (nie als „Latest“).
