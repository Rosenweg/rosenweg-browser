#!/bin/sh
# Installationstest unter Linux: richtet den Rosenweg Browser in einem Temp-HOME ein, startet ihn
# kopflos und prueft ueber Marionette die Richtlinien (firefox-pruefen.py), richtet nochmals ein,
# prueft die Systemvariante (in ein Verzeichnis statt nach /) und entfernt alles wieder.
# Braucht Netz (Mozilla), python3, gpg oder gpgv. Aufruf: sh desktop/pruefen/linux-test.sh
set -eu
HIER=$(cd "$(dirname "$0")" && pwd)
INSTALLER="$HIER/../rosenweg-browser-installieren.sh"
TEST=$(mktemp -d "${TMPDIR:-/tmp}/rosenweg-linux-test.XXXXXX")
trap 'rm -rf "$TEST"' EXIT
HOME="$TEST/home"; export HOME
unset XDG_DATA_HOME
mkdir -p "$HOME"
daten="$HOME/.local/share/rosenweg-browser"

echo "== Einrichten (Benutzer)"
sh "$INSTALLER"
[ -x "$HOME/.local/bin/rosenweg-browser" ] || { echo "Starter fehlt"; exit 1; }
grep -q '^StartupWMClass=RosenwegBrowser$' "$HOME/.local/share/applications/rosenweg-browser.desktop"
[ -f "$HOME/.local/share/icons/hicolor/256x256/apps/rosenweg-browser.png" ]
cmp "$HIER/../richtlinien/policies.json" "$daten/firefox/distribution/policies.json"
if command -v desktop-file-validate >/dev/null 2>&1; then
    desktop-file-validate "$HOME/.local/share/applications/rosenweg-browser.desktop"
fi

echo "== Starten und Richtlinien pruefen"
# lokal (ohne Systembibliotheken) kann LD_LIBRARY_PATH gesetzt sein: Firefox' eigene zuerst
if [ -n "${LD_LIBRARY_PATH:-}" ]; then LD_LIBRARY_PATH="$daten/firefox:$LD_LIBRARY_PATH"; export LD_LIBRARY_PATH; fi
python3 "$HIER/firefox-pruefen.py" --starter "$HOME/.local/bin/rosenweg-browser" --profil "$daten/profil" \
    ${ROSENWEG_ERWEITERUNG_PFLICHT:+--erweiterung-pflicht}

echo "== Nochmals einrichten (ohne neuen Download)"
sh "$INSTALLER" | grep -q "ist schon da"

echo "== Systemvariante (in ein Verzeichnis)"
ROSENWEG_PRAEFIX="$TEST/sys" sh "$INSTALLER" --system
python3 "$HIER/richtlinien-pruefen.py" "$TEST/sys/opt/rosenweg-browser/firefox/distribution/policies.json"
grep -q '"DisableAppUpdate": true' "$TEST/sys/opt/rosenweg-browser/firefox/distribution/policies.json"
[ -f "$TEST/sys/etc/systemd/system/rosenweg-browser-aktualisieren.timer" ]
ROSENWEG_PRAEFIX="$TEST/sys" sh "$INSTALLER" --system --deinstallieren
[ -z "$(find "$TEST/sys" -type f)" ] || { echo "Systemvariante: Reste"; find "$TEST/sys" -type f; exit 1; }

echo "== Entfernen"
sh "$INSTALLER" --deinstallieren --profil-loeschen
for f in "$HOME/.local/bin/rosenweg-browser" "$HOME/.local/share/applications/rosenweg-browser.desktop" "$daten"; do
    [ ! -e "$f" ] || { echo "Rest: $f"; exit 1; }
done
echo "Linux-Installationstest bestanden."
