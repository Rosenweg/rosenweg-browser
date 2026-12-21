# Rosenweg Lesezeichen (Browser-Erweiterung)

Gleicht **alle Lesezeichen** eines Browsers mit dem eigenen Rosenweg-Konto ab (Nextcloud Bookmarks).
Dieselben Lesezeichen erscheinen so im Rosenweg Browser auf den geteilten Telefonen, in der
Nextcloud-Oberfläche und in jedem anderen Browser mit der Erweiterung. Eine Quelle für
**Firefox (ab 128 ESR)** und **Chromium, Chrome, Edge** (Manifest V3).

Plan und Entscheide: Rosenweg/Website, `docs/plans/rosenweg-browser.md`, Abschnitt 4.

## Was abgeglichen wird

| Browser | Nextcloud Bookmarks |
|---|---|
| Lesezeichenleiste / Lesezeichen-Symbolleiste | `Lesezeichenleiste` |
| Firefox: Lesezeichen-Menü · Chromium: Weitere Lesezeichen | `Lesezeichen-Menü` |
| Mobile Lesezeichen (wenn der Browser sie hat) | `Mobil` |
| Firefox: Weitere Lesezeichen | `Andere Lesezeichen` (in Chromium als Unterordner in „Weitere Lesezeichen“) |

- Ordner, Titel, Adressen und Reihenfolge. Tags und Notizen aus Nextcloud bleiben erhalten.
- Nicht abgeglichen: Trennlinien, Bookmarklets (`javascript:`), Firefox-Abfragen (`place:`),
  von einer Richtlinie verwaltete Lesezeichen, doppelte Adressen im selben Ordner. Sie bleiben im
  Browser unberührt.
- Was im Konto direkt unter der obersten Ebene liegt (ausserhalb der festen Ordner), sieht der
  Browser nicht.

**Wann:** beim Start des Browsers, alle 5 Minuten und 10 Sekunden nach einer Änderung im Browser.
Ein Abgleich ohne Änderungen kostet eine kleine Anfrage (Prüfsumme). Während eines Abgleichs sperrt
die Erweiterung die Lesezeichen in Nextcloud (`POST/DELETE …/public/rest/v2/lock`), damit nicht zwei
Geräte gleichzeitig schreiben.

**Regeln (dreiseitig: Browser, Konto, letzter gemeinsamer Stand):**

- Neues auf einer Seite kommt auf die andere. Gleiche Adresse im gleichen Ordner wird nie doppelt.
- Geändert oder verschoben auf einer Seite: wird nachgezogen. Auf beiden Seiten zugleich: das Konto gewinnt.
- Gelöscht auf einer Seite und auf der anderen unverändert: wird dort auch gelöscht. Wurde es auf der
  anderen Seite inzwischen geändert, gewinnt die Änderung und der Eintrag kommt zurück.
- **Erster Abgleich:** zusammenführen, nichts löschen. Vorher fragt die Erweiterung mit Zahlen
  („32 Lesezeichen in diesem Browser, 18 im Konto, 9 davon gleich“).
- **Schutz gegen Massenlöschung:** würden auf einer Seite mehr als 50 Einträge oder mehr als die
  Hälfte (ab 5 Einträgen) verschwinden, hält die Erweiterung an (Symbol zeigt „?“) und fragt:
  „Ja, löschen“ oder „Nein, wiederherstellen“.
- Hat der Browser seine Lesezeichen neu aufgebaut (z. B. Sicherung zurückgespielt, neue Ids), ordnet
  die Erweiterung sie über Adresse und Ordner wieder zu, statt zu löschen und neu anzulegen.

## Anmeldung

„Mit Rosenweg anmelden“ öffnet die Rosenweg-Anmeldung (Authentik, Anwendung `rosenweg-apps`, PKCE).
Danach holt die Erweiterung mit diesem einmaligen Zugang ein **Nextcloud-App-Passwort**
„Lesezeichen auf ‹Browser› unter ‹System›“ von der Anlage (`POST /api/telefon/privat/nextcloud`).
Gespeichert wird nur dieses App-Passwort (im Erweiterungsspeicher des Browserprofils); das Token der
Anmeldung wird gleich verworfen. Es gibt kein neues Passwort und keine PIN.

Im Portal steht das App-Passwort bei den Nextcloud-Geräten der Person und lässt sich dort einzeln
entziehen; die Erweiterung meldet sich dann ab und bittet um eine neue Anmeldung. Den Namen des
Rechners kann man in den Einstellungen der Erweiterung setzen (gilt ab der nächsten Anmeldung).

**Abmelden** widerruft das App-Passwort in Nextcloud. Die Lesezeichen bleiben im Browser.

## Installation auf privaten Rechnern

### Firefox

1. Auf https://github.com/Rosenweg/rosenweg-browser/releases beim neuesten Release „Rosenweg Lesezeichen“
   die Datei `rosenweg-lesezeichen-<version>-firefox-signiert.xpi` anklicken. Firefox fragt nach:
   **Hinzufügen**. (Vorerst ohne Store: Mozilla signiert die Erweiterung, sie erscheint aber nicht auf
   addons.mozilla.org. Entscheid 20.12.2026. Updates: neue Datei auf dieselbe Weise.)
2. Die Berechtigungen bestätigen (Lesezeichen, Speicher, Zugriff auf die Rosenweg-Server).
3. Es öffnet sich die Seite der Erweiterung: **Mit Rosenweg anmelden**, mit dem Rosenweg-Konto anmelden.
4. Beim ersten Abgleich die Rückfrage mit **Zusammenführen** bestätigen.

Später: auf das Rosenweg-Symbol in der Symbolleiste klicken (Status, „Jetzt abgleichen“, Abmelden).
Fehlt das Symbol: Erweiterungen-Knopf (Puzzleteil) → bei „Rosenweg Lesezeichen“ **An Symbolleiste anheften**.

Einfacher: der **Rosenweg Browser** für Windows, macOS und Linux (`desktop/README.md`) bringt die
Erweiterung schon mit und hält sie aktuell. Dafür hängt jedes Release die signierte XPI zusätzlich
unter festem Namen an das Vorab-Release `erweiterung-aktuell`
(`rosenweg-lesezeichen-firefox-signiert.xpi` und das Update-Manifest `updates.json`).

### Chrome

Vorerst nicht verfügbar: Chrome und Edge brauchen für die Anmeldung die feste Kennung aus dem Store,
die Store-Einträge folgen später.

1. „Rosenweg Lesezeichen“ im Chrome Web Store öffnen und **Hinzufügen** → **Erweiterung hinzufügen**.
2. Puzzleteil-Symbol rechts oben → Stecknadel bei „Rosenweg Lesezeichen“ (Symbol anheften).
3. Auf das Rosenweg-Symbol klicken → **Mit Rosenweg anmelden**.
4. Beim ersten Abgleich **Zusammenführen** bestätigen.

Hinweis: Wer in Chrome mit einem Google-Konto synchronisiert, hat dieselben Lesezeichen danach auch
bei Google. Das ist eine Einstellung von Chrome, nicht der Erweiterung.

### Microsoft Edge

1. „Rosenweg Lesezeichen“ in den Edge-Add-ons öffnen und **Abrufen** → **Erweiterung hinzufügen**.
2. Weiter wie bei Chrome (Symbol anheften, anmelden, Zusammenführen).

Edge nennt die Lesezeichen „Favoriten“; die Favoritenleiste entspricht der Lesezeichenleiste,
„Andere Favoriten“ dem Lesezeichen-Menü.

### Ohne Store (Test)

`npm ci && npm run bauen`, dann

- Firefox: `about:debugging#/runtime/this-firefox` → **Temporäres Add-on laden** → `dist/firefox/manifest.json`
  (bleibt bis zum Neustart; Firefox verlangt für dauerhafte Installation eine Signatur von Mozilla),
- Chromium/Chrome/Edge: `chrome://extensions` → Entwicklermodus → **Entpackte Erweiterung laden** → `dist/chromium`.

Die Anmeldung geht bei entpackten Chromium-Erweiterungen nur, wenn ihre Rücksprung-Adresse in
Authentik eingetragen ist (siehe unten); die Id hängt vom Ordner ab, ausser man baut mit
`CHROMIUM_KEY=<öffentlicher Schlüssel> npm run bauen` (feste Id).

## Stationen und Domänen-PCs

Auf den Linux-Stationen und den Windows-Rechnern der Domäne wird die Erweiterung zwangsweise
installiert, als eigene CRX ohne Store (Entscheid 20.12.2026):

- feste Kennung `ceamikadobonmcbmnaooobmbabghnkkc` (Schlüssel: Repo-Geheimnis `ERWEITERUNG_CRX_SCHLUESSEL`,
  der öffentliche Teil steht in `.github/workflows/erweiterung.yml`),
- Richtlinie `ExtensionInstallForcelist`:
  `ceamikadobonmcbmnaooobmbabghnkkc;https://github.com/Rosenweg/rosenweg-browser/releases/download/erweiterung-aktuell/update.xml`
- jedes Release `erweiterung-v*` hängt die CRX an und erneuert `update.xml` am Vorab-Release
  `erweiterung-aktuell`; Chromium holt Updates von selbst.

Die Richtlinie setzt `os-stationen` (`roles/desktop/parts/65-browser.sh`) bzw. die GPO. Damit die Anmeldung dort ohne Klick geht, muss Chromium
Kerberos für `authentik.rosenweg4303.ch` erlauben (`AuthServerAllowlist`, bei den Stationen schon
gesetzt). Ohne Zugang meldet sich die Erweiterung still an, beim Start und danach höchstens alle
15 Minuten: zuerst die Kerberos-Quelle von Authentik (wie die Website), dann Authorize und der
Autorisierungs-Flow über die Flow-API (`response_mode=form_post`, Code kommt als `ak-stage-autosubmit`), alles per `fetch` mit den Cookies des Profils. Ein Fenster geht
dabei nie auf; `launchWebAuthFlow` taugt dafür nicht, weil es einen eigenen Speicherbereich ohne die
Authentik-Sitzung hat und dort nur die Passwortseite erscheint. Erst wenn die stille Anmeldung nach der
Installation scheitert, öffnen sich die Einstellungen. Wer sich selbst abmeldet, wird nicht mehr still
angemeldet. Per Richtlinie installiert (`installType` „admin“) fragt der erste Abgleich nicht nach,
sondern führt zusammen (dabei geht nichts verloren); Massenlöschungen fragen weiterhin.

Jedes Linux-Konto hat sein eigenes Browserprofil; die Erweiterung hält nur die Daten dieses Kontos.

## Was auf der Server-Seite nötig ist

- Authentik, Anwendung `rosenweg-apps`, Weiterleitungen (strikt):
  - Firefox: `https://82c2c245558048646ebe1932b613821578dc6b61.extensions.allizom.org/`
    (SHA-1 der Erweiterungs-Id `lesezeichen@rosenweg4303.ch`, bleibt fest),
  - Stationen/Domäne (eigene CRX): `https://ceamikadobonmcbmnaooobmbabghnkkc.chromiumapp.org/`,
  - Chrome Web Store: `https://<id>.chromiumapp.org/` mit der Id, die der Store vergibt,
  - Edge Add-ons: `https://<id>.chromiumapp.org/` mit der Id von Edge (eine andere als bei Chrome).
- Die PBX nimmt die Authentik-Tokens von `rosenweg-apps` schon an; kein neuer Server-Code.

## Entwicklung

Node 24 oder neuer.

```sh
npm ci
npm run lint          # ESLint mit Typprüfung
npm run typpruefung   # tsc --noEmit
npm test              # vitest: Abgleich, REST-Client, Anmeldung gegen Attrappen
npm run bauen         # dist/firefox, dist/chromium, .xpi und .zip
```

| Datei | Inhalt |
|---|---|
| `src/api/bookmarks.ts` | REST-Client für Nextcloud Bookmarks (wie `kern/…/BookmarksApi.kt`) |
| `src/api/anmeldung.ts` | PKCE, Token, App-Passwort und Widerruf |
| `src/abgleich/plan.ts` | dreiseitiger Abgleich als reine Funktion (liefert Schritte) |
| `src/abgleich/ausfuehren.ts` | Schritte auf Browser und Server anwenden |
| `src/abgleich/ablauf.ts` | ein Abgleich mit Sperre, Prüfsumme und Rückfragen |
| `src/abgleich/server.ts`, `src/browser/lokal.ts` | die beiden Seiten |
| `src/hintergrund.ts` | Takt, Ereignisse, Anmelden/Abmelden |
| `src/seite/` | Popup und Einstellungsseite (dieselbe Seite) |
| `test/` | Attrappen von Nextcloud Bookmarks und `browser.bookmarks`, Tests |

Symbole: `sh symbole.sh` aus dem Logo des Browsers (`../assets/logo`, braucht `rsvg-convert`).

Release: `version` in `package.json` hochzählen, mergen, Tag `erweiterung-v<version>` setzen;
`.github/workflows/erweiterung.yml` baut XPI und ZIP und hängt sie an das Release. Die Uploads zu
AMO, Chrome Web Store und Edge Add-ons sind dort vorbereitet und werden eingeschaltet, sobald die
Schlüssel als Repo-Geheimnisse angelegt sind.

## Datenschutz

Lesezeichen (Titel, Adresse, Ordner) gehen nur an die eigene Rosenweg-Nextcloud, gespeichert im Konto
der Person. Keine Weitergabe, keine Statistik, kein Verlauf, keine Tabs. Im Browser liegen das
App-Passwort und der letzte gemeinsame Stand (zum Erkennen von Änderungen).

## Lizenz

GPL-3.0-or-later, wie das ganze Repo.
