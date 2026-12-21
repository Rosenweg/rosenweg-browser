#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Rosenweg Browser fuer macOS einrichten (ohne Adminrechte): eine eigene Kopie des offiziellen
# Firefox (DMG von Mozilla, Pruefsumme und Code-Signatur von Mozilla geprueft) mit den
# Rosenweg-Richtlinien (Contents/Resources/distribution/policies.json), eigenem Profil und dem
# Programm "Rosenweg Browser" mit Rosenweg-Logo in ~/Applications.
# Ein vorhandener Firefox bleibt unberuehrt. Grenzen (Code-Signatur!): desktop/README.md.
#
#   sh rosenweg-browser-installieren-macos.sh
#   sh rosenweg-browser-installieren-macos.sh --deinstallieren [--profil-loeschen]
#
# Weitere Schalter: --kanal esr|release, --sprache de, --neu (Firefox neu laden), --hilfe
set -eu

ROSENWEG_DESKTOP_VERSION="entwicklung"   # setzt desktop/paket.sh beim Release
REPO="Rosenweg/rosenweg-browser"
MOZILLA_FPR="14F26682D0916CDD81E37B6D61B7B526D98F0353"   # nur genutzt, wenn gpg vorhanden ist
MOZILLA_TEAM="43AQ936H96"                                 # Apple-Team-ID der Mozilla Corporation

aktion=installieren
kanal=esr
sprache=de
neu=0
profil_loeschen=0

meldung() { printf '%s\n' "$*"; }
fehler() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --deinstallieren) aktion=deinstallieren ;;
        --profil-loeschen) profil_loeschen=1 ;;
        --neu) neu=1 ;;
        --kanal) shift; kanal="${1:-}" ;;
        --kanal=*) kanal="${1#*=}" ;;
        --sprache) shift; sprache="${1:-}" ;;
        --sprache=*) sprache="${1#*=}" ;;
        -h|--hilfe|--help) sed -n '3,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) fehler "unbekannter Schalter: $1 (--hilfe zeigt alle)" ;;
    esac
    shift
done

[ "$(uname -s)" = Darwin ] || fehler "dieses Skript ist fuer macOS; Linux: rosenweg-browser-installieren.sh"
[ "$(id -u)" -ne 0 ] || fehler "bitte nicht mit sudo: der Rosenweg Browser gehoert dem eigenen Konto"
case "$kanal" in
    esr) produkt=firefox-esr-latest-ssl ;;
    release) produkt=firefox-latest-ssl ;;
    *) fehler "--kanal muss esr oder release sein" ;;
esac
case "$sprache" in *[!A-Za-z-]*|"") fehler "--sprache ungueltig: $sprache" ;; esac

# Programm mit Rosenweg-Logo (eigener kleiner Starter), darin die unveraenderte Firefox-Kopie
app="$HOME/Applications/Rosenweg Browser.app"
firefox_app="$app/Contents/Helpers/Firefox.app"
daten="$HOME/Library/Application Support/Rosenweg Browser"
profil="$daten/Profil"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/rosenweg-browser.XXXXXX")
einhaengepunkt=""
aufraeumen() {
    if [ -n "$einhaengepunkt" ]; then hdiutil detach -quiet "$einhaengepunkt" 2>/dev/null || true; fi
    rm -rf "$tmp"
}
trap aufraeumen EXIT INT TERM

holen() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$2" "$1"; }

firefox_laeuft() { pgrep -f "^$firefox_app/" >/dev/null 2>&1; }

installierte_version() {
    /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$firefox_app/Contents/Info.plist" 2>/dev/null || true
}

quelle=$(cd "$(dirname "$0")" && pwd)
daten_finden() {
    if [ -f "$quelle/richtlinien/policies.json" ] && [ -f "$quelle/symbole/rosenweg-browser.icns" ]; then
        return
    fi
    [ "$ROSENWEG_DESKTOP_VERSION" != entwicklung ] || fehler "richtlinien/ und symbole/ fehlen neben dem Skript (ZIP vollstaendig entpacken)"
    meldung "Lade die Dateien zu Rosenweg Browser $ROSENWEG_DESKTOP_VERSION ..."
    zip="rosenweg-browser-desktop-$ROSENWEG_DESKTOP_VERSION.zip"
    holen "https://github.com/$REPO/releases/download/desktop-v$ROSENWEG_DESKTOP_VERSION/$zip" "$tmp/$zip"
    ditto -x -k "$tmp/$zip" "$tmp/zip"
    quelle="$tmp/zip/rosenweg-browser-desktop-$ROSENWEG_DESKTOP_VERSION"
    [ -f "$quelle/richtlinien/policies.json" ] || fehler "ZIP unvollstaendig"
}

firefox_laden() {
    url=$(curl -fsSI --proto '=https' --retry 3 "https://download.mozilla.org/?product=$produkt&os=osx&lang=$sprache" \
        | tr -d '\r' | sed -n 's/^[Ll]ocation: //p' | head -n 1)
    case "$url" in
        https://download-installer.cdn.mozilla.net/pub/firefox/releases/*|https://archive.mozilla.org/pub/firefox/releases/*) ;;
        *) fehler "unerwartete Download-Adresse von Mozilla: ${url:-keine}" ;;
    esac
    rest=${url#*/pub/firefox/releases/}
    version=${rest%%/*}; rest=${rest#*/}
    plattform=${rest%%/*}; rest=${rest#*/}
    lang=${rest%%/*}; datei_url=${rest#*/}
    datei=$(printf '%s' "$datei_url" | sed 's/%20/ /g')
    [ "$lang" = "$sprache" ] || fehler "Sprache $sprache gibt es bei Mozilla nicht"

    meldung "Lade Firefox $version ($sprache) von Mozilla ..."
    holen "$url" "$tmp/firefox.dmg"
    basis="https://archive.mozilla.org/pub/firefox/releases/$version"
    holen "$basis/SHA512SUMS" "$tmp/SHA512SUMS"
    if command -v gpg >/dev/null 2>&1; then
        holen "$basis/SHA512SUMS.asc" "$tmp/SHA512SUMS.asc"
        holen "$basis/KEY" "$tmp/KEY"
        GNUPGHOME="$tmp/gnupg"; export GNUPGHOME
        mkdir -m 700 "$GNUPGHOME"
        gpg --batch -q --import "$tmp/KEY" 2>/dev/null || fehler "Mozilla-Schluessel nicht lesbar"
        gpg --batch --status-fd 1 --verify "$tmp/SHA512SUMS.asc" "$tmp/SHA512SUMS" 2>/dev/null \
            | grep -q "^\[GNUPG:\] VALIDSIG .* $MOZILLA_FPR\$" || fehler "GPG-Signatur von SHA512SUMS ungueltig"
        meldung "GPG-Signatur von Mozilla geprueft"
    fi
    soll=$(awk -v f="$plattform/$lang/$datei" 'substr($0, 131) == f { print $1 }' "$tmp/SHA512SUMS")
    [ -n "$soll" ] || fehler "$plattform/$lang/$datei steht nicht in SHA512SUMS"
    [ "$(shasum -a 512 "$tmp/firefox.dmg" | cut -d ' ' -f 1)" = "$soll" ] || fehler "Pruefsumme stimmt nicht: Download beschaedigt oder veraendert"
    meldung "Pruefsumme (SHA-512) stimmt"

    einhaengepunkt="$tmp/dmg"
    mkdir -p "$einhaengepunkt"
    hdiutil attach -quiet -nobrowse -readonly -noautoopen -mountpoint "$einhaengepunkt" "$tmp/firefox.dmg" \
        || { einhaengepunkt=""; fehler "DMG laesst sich nicht oeffnen"; }
    quelle_app=$(find "$einhaengepunkt" -maxdepth 1 -name '*.app' | head -n 1)
    [ -n "$quelle_app" ] || fehler "keine App im DMG"
    # Code-Signatur von Mozilla pruefen, bevor etwas kopiert wird
    codesign --verify --deep --strict "$quelle_app" || fehler "Code-Signatur von Firefox ungueltig"
    codesign -dv --verbose=2 "$quelle_app" 2>&1 | grep -q "^TeamIdentifier=$MOZILLA_TEAM\$" \
        || fehler "Firefox ist nicht von Mozilla signiert"
    meldung "Code-Signatur von Mozilla geprueft"

    firefox_laeuft && fehler "Rosenweg Browser laeuft noch: bitte zuerst beenden"
    mkdir -p "$app/Contents/Helpers"
    rm -rf "$firefox_app.neu"
    ditto "$quelle_app" "$firefox_app.neu"
    rm -rf "$firefox_app"
    mv "$firefox_app.neu" "$firefox_app"
    hdiutil detach -quiet "$einhaengepunkt" || true
    einhaengepunkt=""
}

starter_schreiben() {
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$app/Contents/Werkzeug/richtlinien"
    cp "$quelle/symbole/rosenweg-browser.icns" "$app/Contents/Resources/rosenweg-browser.icns"
    cp "$0" "$app/Contents/Werkzeug/rosenweg-browser-installieren-macos.sh"
    cp "$quelle/richtlinien/policies.json" "$app/Contents/Werkzeug/richtlinien/policies.json"
    mkdir -p "$app/Contents/Werkzeug/symbole"
    cp "$quelle/symbole/rosenweg-browser.icns" "$app/Contents/Werkzeug/symbole/"
    cat > "$app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Rosenweg Browser</string>
  <key>CFBundleDisplayName</key><string>Rosenweg Browser</string>
  <key>CFBundleIdentifier</key><string>ch.rosenweg4303.browser.desktop</string>
  <key>CFBundleExecutable</key><string>rosenweg-browser</string>
  <key>CFBundleIconFile</key><string>rosenweg-browser</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSUIElement</key><true/>
  <key>LSMinimumSystemVersion</key><string>10.15</string>
</dict>
</plist>
EOF
    cat > "$app/Contents/MacOS/rosenweg-browser" <<'EOF'
#!/bin/sh
# Rosenweg Browser: startet die Firefox-Kopie in diesem Programm mit eigenem Profil.
# Erzeugt von rosenweg-browser-installieren-macos.sh.
inhalt=$(cd "$(dirname "$0")/.." && pwd)
profil="$HOME/Library/Application Support/Rosenweg Browser/Profil"
mkdir -p "$profil"
exec open -n -a "$inhalt/Helpers/Firefox.app" --args --profile "$profil"
EOF
    chmod 755 "$app/Contents/MacOS/rosenweg-browser"
    # Finder und Launchpad zeigen das neue Symbol erst nach dem Neuregistrieren
    touch "$app"
    lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
    [ ! -x "$lsregister" ] || "$lsregister" -f "$app" >/dev/null 2>&1 || true
}

richtlinien_schreiben() {
    # Hinweis: das veraendert den versiegelten Inhalt des App-Bundles (siehe README, Grenzen).
    if ! { mkdir -p "$firefox_app/Contents/Resources/distribution" 2>/dev/null \
        && cp "$quelle/richtlinien/policies.json" "$firefox_app/Contents/Resources/distribution/policies.json"; }; then
        fehler "policies.json nicht schreibbar. macOS schuetzt Apps: Systemeinstellungen > Datenschutz & Sicherheit > App-Verwaltung > Terminal erlauben, dann nochmals ausfuehren"
    fi
}

installieren() {
    daten_finden
    if [ "$neu" = 1 ] || [ ! -d "$firefox_app" ]; then
        firefox_laden
    else
        meldung "Firefox $(installierte_version) ist schon da (neu laden mit --neu); erneuere die Einrichtung"
    fi
    richtlinien_schreiben
    starter_schreiben
    mkdir -p "$profil"
    meldung ""
    meldung "Rosenweg Browser ist eingerichtet (Firefox $(installierte_version), Kanal $kanal)."
    meldung "Starten: Programme (im eigenen Ordner) > Rosenweg Browser, oder im Launchpad."
}

deinstallieren() {
    firefox_laeuft && fehler "Rosenweg Browser laeuft noch: bitte zuerst beenden"
    rm -rf "$app"
    if [ "$profil_loeschen" = 1 ]; then
        rm -rf "$daten"
        meldung "Profil geloescht: $profil"
    elif [ -d "$profil" ]; then
        meldung "Profil bleibt (Lesezeichen liegen ohnehin im Rosenweg-Konto): $profil"
        meldung "Ganz entfernen: nochmals mit --deinstallieren --profil-loeschen"
    fi
    meldung "Rosenweg Browser ist entfernt."
}

case "$aktion" in
    installieren) installieren ;;
    deinstallieren) deinstallieren ;;
esac
