#!/bin/sh
# Logo aus dem Baukasten von rosenweg-basis (Zeichen browser, Gruppe bewohner).
# Aufruf aus dem Repo: sh assets/logo/erzeugen.sh [pfad-zu-rosenweg-basis]
set -eu
BASIS="${1:-../rosenweg-basis}"
exec sh "$BASIS/werkzeug/logo/android-apps.sh" . rosenweg-browser
