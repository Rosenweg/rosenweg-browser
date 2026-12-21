#!/bin/sh
# Symbole des Rosenweg Browsers fuer Linux (PNG + SVG), Windows (.ico) und macOS (.icns)
# aus assets/logo/ erzeugen. Braucht rsvg-convert und python3.
# Aufruf aus dem Repo: sh desktop/symbole/erzeugen.sh
set -eu
HIER=$(cd "$(dirname "$0")" && pwd)
LOGO="$HIER/../../assets/logo"
cd "$HIER"
for g in 16 24 32 48 64 128 256 512 1024; do
    if [ "$g" -le 32 ]; then quelle=rosenweg-browser-winzig.svg
    elif [ "$g" -le 64 ]; then quelle=rosenweg-browser-klein.svg
    else quelle=rosenweg-browser.svg; fi
    rsvg-convert -w "$g" -h "$g" "$LOGO/$quelle" -o "rosenweg-browser-$g.png"
done
cp "$LOGO/rosenweg-browser.svg" rosenweg-browser.svg
python3 -I "$HIER/ico_icns.py" "$HIER"
rm -f rosenweg-browser-1024.png
