#!/bin/sh
# Symbole der Erweiterung aus dem Logo des Browsers (assets/logo, Baukasten von rosenweg-basis).
# Braucht rsvg-convert (librsvg). Die PNGs liegen im Repo; nur nach einem neuen Logo neu erzeugen.
set -eu
cd "$(dirname "$0")"
LOGO=../assets/logo
for g in 16 32; do rsvg-convert -w $g -h $g "$LOGO/rosenweg-browser-winzig.svg" -o symbole/symbol-$g.png; done
rsvg-convert -w 48 -h 48 "$LOGO/rosenweg-browser-klein.svg" -o symbole/symbol-48.png
for g in 96 128; do rsvg-convert -w $g -h $g "$LOGO/rosenweg-browser.svg" -o symbole/symbol-$g.png; done
