#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Rosenweg Browser fuer Linux einrichten: eine eigene Kopie des offiziellen Firefox (von Mozilla
# geladen, Pruefsumme und GPG-Signatur geprueft) mit den Rosenweg-Richtlinien
# (distribution/policies.json), eigenem Profil, Starter und Eintrag im Anwendungsmenue.
# Ein vorhandener Firefox der Person bleibt unberuehrt. Siehe desktop/README.md.
#
#   sh rosenweg-browser-installieren.sh                 fuer das eigene Konto (ohne root)
#   sudo sh rosenweg-browser-installieren.sh --system   fuer alle Konten (/opt, mit Update-Timer)
#   sh rosenweg-browser-installieren.sh --deinstallieren [--profil-loeschen]
#
# Weitere Schalter: --kanal esr|release, --sprache de, --neu (Firefox neu laden),
# --aktualisieren (nur wenn Mozilla eine neuere Version hat; fuer den Timer), --ohne-gpg, --hilfe
set -eu

ROSENWEG_DESKTOP_VERSION="entwicklung"   # setzt desktop/paket.sh beim Release
REPO="Rosenweg/rosenweg-browser"
# Hauptschluessel "Mozilla Software Releases <release@mozilla.com>"; die Unterschluessel wechseln,
# darum wird KEY jedes Mal frisch geladen und nur dieser Fingerabdruck als Anker genommen.
MOZILLA_FPR="14F26682D0916CDD81E37B6D61B7B526D98F0353"
NAME="rosenweg-browser"
WMKLASSE="RosenwegBrowser"

modus=benutzer
aktion=installieren
kanal=esr
sprache=de
neu=0
profil_loeschen=0
ohne_gpg=0

meldung() { printf '%s\n' "$*"; }
fehler() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }

hilfe() {
    sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
}

while [ $# -gt 0 ]; do
    case "$1" in
        --system) modus=system ;;
        --benutzer) modus=benutzer ;;
        --deinstallieren) aktion=deinstallieren ;;
        --aktualisieren) aktion=aktualisieren ;;
        --profil-loeschen) profil_loeschen=1 ;;
        --neu) neu=1 ;;
        --ohne-gpg) ohne_gpg=1 ;;
        --kanal) shift; kanal="${1:-}" ;;
        --kanal=*) kanal="${1#*=}" ;;
        --sprache) shift; sprache="${1:-}" ;;
        --sprache=*) sprache="${1#*=}" ;;
        -h|--hilfe|--help) hilfe ;;
        *) fehler "unbekannter Schalter: $1 (--hilfe zeigt alle)" ;;
    esac
    shift
done

case "$kanal" in
    esr) produkt=firefox-esr-latest-ssl ;;
    release) produkt=firefox-latest-ssl ;;
    *) fehler "--kanal muss esr oder release sein" ;;
esac
case "$sprache" in
    *[!A-Za-z-]*|"") fehler "--sprache ungueltig: $sprache" ;;
esac

case "$(uname -m)" in
    x86_64|amd64) mozos=linux64 ;;
    aarch64|arm64) mozos=linux64-aarch64 ;;
    *) fehler "Prozessor $(uname -m) wird von Mozilla nicht unterstuetzt" ;;
esac

# ---------- Orte ----------
daten_benutzer="${XDG_DATA_HOME:-$HOME/.local/share}"
profil="$daten_benutzer/$NAME/profil"
if [ "$modus" = system ]; then
    # ROSENWEG_PRAEFIX nur fuer Tests (Systeminstallation in ein Verzeichnis statt nach /)
    p="${ROSENWEG_PRAEFIX:-}"
    if [ -z "$p" ] && [ "$(id -u)" -ne 0 ]; then
        fehler "--system braucht root (sudo), oder ohne --system fuer das eigene Konto"
    fi
    ziel="$p/opt/$NAME"
    bin="$p/usr/local/bin"
    apps="$p/usr/local/share/applications"
    symbole="$p/usr/local/share/icons/hicolor"
    systemd="$p/etc/systemd/system"
else
    [ "$(id -u)" -ne 0 ] || fehler "nicht als root: fuer alle Konten --system verwenden"
    ziel="$daten_benutzer/$NAME"
    bin="$HOME/.local/bin"
    apps="$daten_benutzer/applications"
    symbole="$daten_benutzer/icons/hicolor"
    systemd=""
fi
starter="$bin/$NAME"
desktopdatei="$apps/$NAME.desktop"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/rosenweg-browser.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM

# ---------- Hilfen ----------
holen() {  # holen URL DATEI
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$2" "$1"
    elif command -v wget >/dev/null 2>&1; then
        wget -q --https-only -O "$2" "$1"
    else
        fehler "curl oder wget fehlt"
    fi
}

weiterleitung() {  # Ziel der Weiterleitung von download.mozilla.org
    if command -v curl >/dev/null 2>&1; then
        curl -fsSI --proto '=https' --retry 3 "$1" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p' | head -n 1
    else
        wget -S --spider --max-redirect=0 "$1" 2>&1 | tr -d '\r' | sed -n 's/^ *[Ll]ocation: //p' | head -n 1
    fi
}

sha512() {
    if command -v sha512sum >/dev/null 2>&1; then sha512sum "$1" | cut -d ' ' -f 1
    else shasum -a 512 "$1" | cut -d ' ' -f 1; fi
}

firefox_laeuft() {
    command -v pgrep >/dev/null 2>&1 && pgrep -f "^$ziel/firefox/" >/dev/null 2>&1
}

installierte_version() {
    sed -n 's/^Version=//p' "$ziel/firefox/application.ini" 2>/dev/null | head -n 1
}

# Daten (Richtlinien, Symbole) neben dem Skript, sonst das ZIP dieser Version vom Release holen
quelle=$(cd "$(dirname "$0")" && pwd)
daten_finden() {
    if [ -f "$quelle/richtlinien/policies.json" ] && [ -f "$quelle/symbole/rosenweg-browser-256.png" ]; then
        return
    fi
    [ "$ROSENWEG_DESKTOP_VERSION" != entwicklung ] || fehler "richtlinien/ und symbole/ fehlen neben dem Skript (ZIP vollstaendig entpacken)"
    meldung "Lade die Dateien zu Rosenweg Browser $ROSENWEG_DESKTOP_VERSION ..."
    zip="rosenweg-browser-desktop-$ROSENWEG_DESKTOP_VERSION.zip"
    holen "https://github.com/$REPO/releases/download/desktop-v$ROSENWEG_DESKTOP_VERSION/$zip" "$tmp/$zip"
    command -v unzip >/dev/null 2>&1 || fehler "unzip fehlt"
    unzip -q "$tmp/$zip" -d "$tmp/zip"
    quelle="$tmp/zip/rosenweg-browser-desktop-$ROSENWEG_DESKTOP_VERSION"
    [ -f "$quelle/richtlinien/policies.json" ] || fehler "ZIP unvollstaendig"
}

# ---------- Firefox laden und pruefen ----------
signatur_pruefen() {  # signatur_pruefen SHA512SUMS SHA512SUMS.asc KEY
    if [ "$ohne_gpg" = 1 ]; then
        meldung "Warnung: GPG-Signatur nicht geprueft (--ohne-gpg)"
        return
    fi
    if command -v gpg >/dev/null 2>&1; then
        GNUPGHOME="$tmp/gnupg"; export GNUPGHOME
        mkdir -m 700 "$GNUPGHOME"
        gpg --batch -q --import "$3" 2>/dev/null || fehler "Mozilla-Schluessel nicht lesbar"
        status=$(gpg --batch --status-fd 1 --verify "$2" "$1" 2>/dev/null || true)
    elif command -v gpgv >/dev/null 2>&1; then
        # KEY ist ASCII-armored; gpgv nimmt nur Binaerdaten
        sed -n '/^-----BEGIN PGP PUBLIC KEY BLOCK-----/,/^-----END PGP PUBLIC KEY BLOCK-----/p' "$3" \
            | sed '1d;$d' | sed '/^[A-Za-z]*: /d;/^=/d;/^$/d' | base64 -d > "$tmp/mozilla.gpg" \
            || fehler "Mozilla-Schluessel nicht lesbar"
        status=$(gpgv --status-fd 1 --keyring "$tmp/mozilla.gpg" "$2" "$1" 2>/dev/null || true)
    else
        fehler "gpg/gpgv fehlt: bitte gnupg installieren (oder --ohne-gpg, dann nur Pruefsumme)"
    fi
    printf '%s\n' "$status" | grep -q "^\[GNUPG:\] VALIDSIG .* $MOZILLA_FPR\$" \
        || fehler "GPG-Signatur von SHA512SUMS ungueltig oder nicht von Mozilla"
    meldung "GPG-Signatur von Mozilla geprueft"
}

firefox_aufloesen() {  # setzt url, version, plattform, datei
    url=$(weiterleitung "https://download.mozilla.org/?product=$produkt&os=$mozos&lang=$sprache")
    case "$url" in
        https://download-installer.cdn.mozilla.net/pub/firefox/releases/*|https://archive.mozilla.org/pub/firefox/releases/*) ;;
        *) fehler "unerwartete Download-Adresse von Mozilla: ${url:-keine}" ;;
    esac
    rest=${url#*/pub/firefox/releases/}
    version=${rest%%/*}; rest=${rest#*/}
    plattform=${rest%%/*}; rest=${rest#*/}
    lang=${rest%%/*}; datei=${rest#*/}
    case "$datei" in */*|"") fehler "Download-Adresse nicht verstanden: $url" ;; esac
    [ "$lang" = "$sprache" ] || fehler "Sprache $sprache gibt es bei Mozilla nicht"
}

firefox_laden() {
    firefox_aufloesen
    meldung "Lade Firefox $version ($plattform, $sprache) von Mozilla ..."
    holen "$url" "$tmp/$datei"
    basis="https://archive.mozilla.org/pub/firefox/releases/$version"
    holen "$basis/SHA512SUMS" "$tmp/SHA512SUMS"
    if [ "$ohne_gpg" = 0 ]; then
        holen "$basis/SHA512SUMS.asc" "$tmp/SHA512SUMS.asc"
        holen "$basis/KEY" "$tmp/KEY"
    fi
    signatur_pruefen "$tmp/SHA512SUMS" "$tmp/SHA512SUMS.asc" "$tmp/KEY"
    soll=$(awk -v f="$plattform/$lang/$datei" '$2 == f { print $1 }' "$tmp/SHA512SUMS")
    [ -n "$soll" ] || fehler "$plattform/$lang/$datei steht nicht in SHA512SUMS"
    [ "$(sha512 "$tmp/$datei")" = "$soll" ] || fehler "Pruefsumme stimmt nicht: Download beschaedigt oder veraendert"
    meldung "Pruefsumme (SHA-512) stimmt"

    mkdir -p "$tmp/entpackt"
    case "$datei" in
        *.tar.xz) tar -xJf "$tmp/$datei" -C "$tmp/entpackt" ;;
        *.tar.bz2) tar -xjf "$tmp/$datei" -C "$tmp/entpackt" ;;
        *) fehler "unbekanntes Paketformat: $datei" ;;
    esac
    [ -x "$tmp/entpackt/firefox/firefox" ] || fehler "Paket enthaelt kein firefox/firefox"

    if firefox_laeuft; then
        fehler "Rosenweg Browser laeuft noch: bitte zuerst schliessen"
    fi
    mkdir -p "$ziel"
    rm -rf "$ziel/firefox.alt"
    [ ! -d "$ziel/firefox" ] || mv "$ziel/firefox" "$ziel/firefox.alt"
    mv "$tmp/entpackt/firefox" "$ziel/firefox"
    rm -rf "$ziel/firefox.alt"
}

# ---------- Einrichten ----------
richtlinien_schreiben() {
    mkdir -p "$ziel/firefox/distribution"
    if [ "$modus" = system ]; then
        # /opt gehoert root: der Firefox-Updater kann dort nicht schreiben. Updates macht der
        # Timer (rosenweg-browser-aktualisieren.timer); der Updater in Firefox wird abgeschaltet.
        sed 's/^  "policies": {$/  "policies": {\n    "DisableAppUpdate": true,/' "$quelle/richtlinien/policies.json" \
            > "$ziel/firefox/distribution/policies.json"
        grep -q '"DisableAppUpdate": true' "$ziel/firefox/distribution/policies.json" || fehler "policies.json nicht anpassbar"
    else
        cp "$quelle/richtlinien/policies.json" "$ziel/firefox/distribution/policies.json"
    fi
    chmod 644 "$ziel/firefox/distribution/policies.json"
}

werkzeug_ablegen() {  # Kopie von Skript und Daten fuer Timer und Deinstallation
    rm -rf "$ziel/werkzeug.neu"
    mkdir -p "$ziel/werkzeug.neu/richtlinien" "$ziel/werkzeug.neu/symbole"
    cp "$0" "$ziel/werkzeug.neu/rosenweg-browser-installieren.sh"
    chmod 755 "$ziel/werkzeug.neu/rosenweg-browser-installieren.sh"
    cp "$quelle/richtlinien/policies.json" "$ziel/werkzeug.neu/richtlinien/"
    cp "$quelle"/symbole/rosenweg-browser-*.png "$quelle/symbole/rosenweg-browser.svg" "$ziel/werkzeug.neu/symbole/"
    rm -rf "$ziel/werkzeug"
    mv "$ziel/werkzeug.neu" "$ziel/werkzeug"
}

starter_schreiben() {
    mkdir -p "$bin"
    cat > "$starter.neu" <<EOF
#!/bin/sh
# Rosenweg Browser: Firefox-Kopie in $ziel mit eigenem Profil.
# Erzeugt von rosenweg-browser-installieren.sh, wird beim naechsten Einrichten ueberschrieben.
PROFIL="\${XDG_DATA_HOME:-\$HOME/.local/share}/$NAME/profil"
mkdir -p "\$PROFIL"
# eigener Name fuer Fensterklasse (StartupWMClass) und Fernsteuerung: getrennt vom normalen Firefox
MOZ_APP_REMOTINGNAME=$WMKLASSE
export MOZ_APP_REMOTINGNAME
exec "$ziel/firefox/firefox" --profile "\$PROFIL" --class $WMKLASSE --name $WMKLASSE "\$@"
EOF
    chmod 755 "$starter.neu"
    mv "$starter.neu" "$starter"
}

symbole_ablegen() {
    for g in 16 24 32 48 64 128 256 512; do
        mkdir -p "$symbole/${g}x$g/apps"
        cp "$quelle/symbole/rosenweg-browser-$g.png" "$symbole/${g}x$g/apps/$NAME.png"
    done
    mkdir -p "$symbole/scalable/apps"
    cp "$quelle/symbole/rosenweg-browser.svg" "$symbole/scalable/apps/$NAME.svg"
    if command -v gtk-update-icon-cache >/dev/null 2>&1 && [ -f "$symbole/index.theme" ]; then
        gtk-update-icon-cache -q "$symbole" 2>/dev/null || true
    fi
}

desktop_schreiben() {
    mkdir -p "$apps"
    cat > "$desktopdatei" <<EOF
[Desktop Entry]
Type=Application
Version=1.5
Name=Rosenweg Browser
GenericName=Webbrowser
Comment=Firefox mit den Einstellungen der Siedlung Rosenweg und den Rosenweg-Lesezeichen
Keywords=Internet;Web;Browser;Firefox;Rosenweg;
Exec=$starter %u
Icon=$NAME
Terminal=false
StartupNotify=true
StartupWMClass=$WMKLASSE
Categories=Network;WebBrowser;
MimeType=text/html;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;
Actions=neues-fenster;privates-fenster;

[Desktop Action neues-fenster]
Name=Neues Fenster
Exec=$starter --new-window

[Desktop Action privates-fenster]
Name=Neues privates Fenster
Exec=$starter --private-window
EOF
    chmod 644 "$desktopdatei"
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database -q "$apps" 2>/dev/null || true
    fi
}

timer_schreiben() {
    [ "$modus" = system ] || return 0
    mkdir -p "$systemd"
    cat > "$systemd/$NAME-aktualisieren.service" <<EOF
[Unit]
Description=Rosenweg Browser: Firefox von Mozilla aktualisieren
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=$ziel/werkzeug/rosenweg-browser-installieren.sh --system --aktualisieren --kanal $kanal --sprache $sprache
EOF
    cat > "$systemd/$NAME-aktualisieren.timer" <<EOF
[Unit]
Description=Rosenweg Browser taeglich aktualisieren

[Timer]
OnCalendar=daily
RandomizedDelaySec=4h
Persistent=true

[Install]
WantedBy=timers.target
EOF
    if [ -z "${ROSENWEG_PRAEFIX:-}" ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
        systemctl daemon-reload
        systemctl enable --now "$NAME-aktualisieren.timer" >/dev/null 2>&1 || meldung "Warnung: Timer nicht aktiviert"
    elif [ -z "${ROSENWEG_PRAEFIX:-}" ]; then
        meldung "Warnung: kein systemd - Firefox wird nicht automatisch aktualisiert (Skript mit --aktualisieren regelmaessig laufen lassen)"
    fi
}

installieren() {
    daten_finden
    if [ ! -x "$ziel/firefox/firefox" ] || [ "$neu" = 1 ]; then
        firefox_laden
    else
        meldung "Firefox $(installierte_version) ist schon da (neu laden mit --neu); erneuere die Einrichtung"
    fi
    richtlinien_schreiben
    werkzeug_ablegen
    starter_schreiben
    symbole_ablegen
    desktop_schreiben
    timer_schreiben
    if [ "$modus" = system ]; then
        chmod -R go+rX "$ziel"
    fi
    meldung ""
    meldung "Rosenweg Browser ist eingerichtet (Firefox $(installierte_version), Kanal $kanal)."
    meldung "Starten: im Anwendungsmenue \"Rosenweg Browser\" oder $starter"
    case ":$PATH:" in *":$bin:"*) ;; *) [ "$modus" = system ] || meldung "Hinweis: $bin ist nicht im PATH; das Menue funktioniert trotzdem." ;; esac
}

aktualisieren() {
    [ -x "$ziel/firefox/firefox" ] || { installieren; return; }
    firefox_aufloesen
    jetzt=$(installierte_version)
    if [ "$jetzt" = "${version%esr}" ] || [ "$jetzt" = "$version" ]; then
        meldung "Firefox $jetzt ist aktuell"
        daten_finden
        richtlinien_schreiben
        return
    fi
    if firefox_laeuft; then
        meldung "Firefox $version ist da, Rosenweg Browser laeuft aber noch: naechstes Mal"
        return
    fi
    neu=1
    installieren
}

deinstallieren() {
    if firefox_laeuft; then
        fehler "Rosenweg Browser laeuft noch: bitte zuerst schliessen"
    fi
    if [ "$modus" = system ] && [ -n "$systemd" ]; then
        if [ -z "${ROSENWEG_PRAEFIX:-}" ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
            systemctl disable --now "$NAME-aktualisieren.timer" >/dev/null 2>&1 || true
        fi
        rm -f "$systemd/$NAME-aktualisieren.service" "$systemd/$NAME-aktualisieren.timer"
        if [ -z "${ROSENWEG_PRAEFIX:-}" ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
            systemctl daemon-reload || true
        fi
    fi
    rm -f "$starter" "$desktopdatei"
    for g in 16 24 32 48 64 128 256 512; do rm -f "$symbole/${g}x$g/apps/$NAME.png"; done
    rm -f "$symbole/scalable/apps/$NAME.svg"
    rm -rf "$ziel/firefox" "$ziel/firefox.alt" "$ziel/werkzeug" "$ziel/werkzeug.neu"
    if [ "$profil_loeschen" = 1 ]; then
        rm -rf "$profil"
        rmdir "$daten_benutzer/$NAME" 2>/dev/null || true
        meldung "Profil geloescht: $profil"
    elif [ -d "$profil" ]; then
        meldung "Profil bleibt (Lesezeichen liegen ohnehin im Rosenweg-Konto): $profil"
        meldung "Ganz entfernen: nochmals mit --deinstallieren --profil-loeschen"
    fi
    rmdir "$ziel" 2>/dev/null || true
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database -q "$apps" 2>/dev/null || true
    fi
    meldung "Rosenweg Browser ist entfernt."
}

case "$aktion" in
    installieren) installieren ;;
    aktualisieren) aktualisieren ;;
    deinstallieren) deinstallieren ;;
esac
