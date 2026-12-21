#!/bin/sh
# Release-Dateien des Rosenweg Browsers fuer den Desktop bauen: die Installer mit eingesetzter
# Version und ein ZIP mit allem, was sie brauchen. Ergebnis in desktop/dist/.
# Aufruf aus dem Repo: sh desktop/paket.sh
set -eu
HIER=$(cd "$(dirname "$0")" && pwd)
VERSION=$(cat "$HIER/VERSION")
case "$VERSION" in *[!0-9.]*|"") echo "VERSION ungueltig: $VERSION" >&2; exit 1 ;; esac
NAME="rosenweg-browser-desktop-$VERSION"
DIST="$HIER/dist"
rm -rf "$DIST"
mkdir -p "$DIST/$NAME/richtlinien" "$DIST/$NAME/symbole"

for f in rosenweg-browser-installieren.sh rosenweg-browser-installieren-macos.sh rosenweg-browser-installieren.ps1; do
    sed -e "s/^ROSENWEG_DESKTOP_VERSION=\"entwicklung\"/ROSENWEG_DESKTOP_VERSION=\"$VERSION\"/" \
        -e "s/^\\\$DesktopVersion = 'entwicklung'/\$DesktopVersion = '$VERSION'/" "$HIER/$f" > "$DIST/$NAME/$f"
    grep -q "$VERSION" "$DIST/$NAME/$f" || { echo "Version nicht eingesetzt: $f" >&2; exit 1; }
done
chmod 755 "$DIST/$NAME"/*.sh
cp "$HIER"/rosenweg-browser-installieren.cmd "$HIER"/rosenweg-browser-deinstallieren.cmd "$HIER/README.md" "$DIST/$NAME/"
cp "$HIER/../LICENSE" "$DIST/$NAME/LICENSE"
cp "$HIER/richtlinien/policies.json" "$DIST/$NAME/richtlinien/"
cp "$HIER"/symbole/rosenweg-browser-*.png "$HIER"/symbole/rosenweg-browser.svg \
   "$HIER"/symbole/rosenweg-browser.ico "$HIER"/symbole/rosenweg-browser.icns "$DIST/$NAME/symbole/"

# feste Zeit und sortierte Reihenfolge: gleiche Quelle ergibt gleiches ZIP
python3 -I - "$DIST" "$NAME" <<'PY'
import sys, zipfile
from pathlib import Path
dist, name = Path(sys.argv[1]), sys.argv[2]
with zipfile.ZipFile(dist / f"{name}.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for p in sorted((dist / name).rglob("*")):
        if p.is_file():
            info = zipfile.ZipInfo(str(p.relative_to(dist)), (2026, 1, 1, 0, 0, 0))
            info.external_attr = (0o755 if p.suffix == ".sh" else 0o644) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, p.read_bytes())
PY
cp "$DIST/$NAME"/rosenweg-browser-installieren.sh "$DIST/$NAME"/rosenweg-browser-installieren-macos.sh \
   "$DIST/$NAME"/rosenweg-browser-installieren.ps1 "$DIST/"
(cd "$DIST" && sha256sum "$NAME.zip" rosenweg-browser-installieren* > SHA256SUMS)
echo "$DIST:"; ls -1 "$DIST"
