# Rosenweg Browser

Browser für die geteilten Telefone der Siedlung Rosenweg (Android 8 und neuer), gebaut auf
[GeckoView](https://firefox-source-docs.mozilla.org/mobile/android/geckoview/) von Mozilla.

- **Ohne Ersteinrichtung und ohne fremdes Konto:** die Anmeldung kommt von Rosenweg Gerät.
- **Lesezeichen je Person:** liegen in Nextcloud Bookmarks des Rosenweg-Kontos und folgen der
  Person auf jedes Telefon. Neue Lesezeichen landen in „Mobil“, die „Lesezeichenleiste“ erscheint
  als Kacheln auf der Startseite. Desktop und Stationen gleichen über die Erweiterung
  „Rosenweg Lesezeichen“ ab (Firefox, Chromium).
- **Beim Abmelden** löscht der Browser selbst Tabs, Verlauf, Cookies, Website-Daten und -Rechte,
  Cache und die Downloads der Sitzung (Rosenweg Gerät fragt danach `call("gewischt")` ab).
- **Datenschutz:** strenger Tracking-Schutz, Global Privacy Control, keine Telemetrie, keine
  gespeicherten Passwörter (dafür gibt es Rosenweg Passwort). Suche standardmäßig DuckDuckGo.

Ohne Rosenweg Gerät (z. B. auf einem privaten Telefon) läuft der Browser auch, nur ohne
Lesezeichen.

## Aufbau

| Modul | Inhalt |
|---|---|
| `kern/` | reines Kotlin (JVM): Modell, REST-Client für Nextcloud Bookmarks, Abgleich mit Liste offener Änderungen, Speicherformat, Adressleiste. Tests gegen eine Bookmarks-Attrappe |
| `app/` | Android-App: GeckoView, Tabs, Dialoge der Websites, Rechte, Downloads, Anbindung an Rosenweg Gerät (`Geraet.kt`, `Sitzung.kt`) |
| `desktop/` | Rosenweg Browser für Windows, macOS und Linux: richtet das offizielle Firefox ESR mit Rosenweg-Richtlinien und der Erweiterung ein (Installer, `policies.json`), siehe `desktop/README.md` |
| `erweiterung/` | Browser-Erweiterung „Rosenweg Lesezeichen“ für Firefox und Chromium/Chrome/Edge (TypeScript, Manifest V3): gleicht die Lesezeichen am Desktop und auf den Stationen ab, siehe `erweiterung/README.md` |

Schnittstelle zu Rosenweg Gerät (`content://ch.rosenweg4303.telefon.anlage`, nur gleiche
Signatur): `nextcloud_konto`, `angemeldet`, `einstellungen_holen`/`einstellungen_senden`;
Broadcasts `ch.rosenweg4303.ANGEMELDET`/`ABGEMELDET`; eigener Provider
`ch.rosenweg4303.browser.rosenweg.loeschen` mit `call("gewischt")` → `{ok, zeit}`.

Plan und Entscheide: Rosenweg/Website, `docs/plans/rosenweg-browser.md`.

## Bauen

```sh
./gradlew :kern:test :app:assembleDebug
```

JDK 25, Android-SDK mit Plattform 37.2. Es entsteht je Prozessor-Typ eine APK
(`arm64-v8a`, `armeabi-v7a`), weil GeckoView pro Typ rund 90 MB mitbringt. Der Debug-Bau heißt
`ch.rosenweg4303.browser.debug` und bekommt von Rosenweg Gerät nie einen Zugang.

Releases: `VERSION_NAME`/`VERSION_CODE` in `gradle.properties` hochzählen und auf `main` mergen;
`release.yml` baut, signiert und schickt beide APKs an den Katalog der Telefone, das AAB an
Google Play. GeckoView-Punktversionen kommen täglich über Dependabot und werden nach grüner CI
automatisch gemergt.

Logo: `sh assets/logo/erzeugen.sh ../rosenweg-basis` (Baukasten in rosenweg-basis).

## Lizenz

GPL-3.0-or-later. GeckoView steht unter der Mozilla Public License 2.0.
