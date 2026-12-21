# SPDX-License-Identifier: GPL-3.0-or-later
"""Baut rosenweg-browser.ico (Windows) und rosenweg-browser.icns (macOS) aus den PNG-Dateien.
Beide Formate duerfen PNG-Daten enthalten (ICO ab Vista, ICNS ab macOS 10.7)."""
import struct
import sys
from pathlib import Path

ordner = Path(sys.argv[1])


def png(g):
    return (ordner / f"rosenweg-browser-{g}.png").read_bytes()


# ICO: Kopf, Verzeichnis, dann die PNG-Daten
groessen = [16, 24, 32, 48, 64, 128, 256]
kopf = struct.pack("<HHH", 0, 1, len(groessen))
daten = [png(g) for g in groessen]
versatz = 6 + 16 * len(groessen)
verzeichnis = b""
for g, d in zip(groessen, daten):
    verzeichnis += struct.pack("<BBBBHHII", g % 256, g % 256, 0, 0, 1, 32, len(d), versatz)
    versatz += len(d)
(ordner / "rosenweg-browser.ico").write_bytes(kopf + verzeichnis + b"".join(daten))

# ICNS: Typen mit PNG-Inhalt
typen = [(b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128), (b"ic08", 256),
         (b"ic09", 512), (b"ic10", 1024), (b"ic11", 32), (b"ic12", 64), (b"ic13", 256), (b"ic14", 512)]
bloecke = b"".join(t + struct.pack(">I", 8 + len(png(g))) + png(g) for t, g in typen)
(ordner / "rosenweg-browser.icns").write_bytes(b"icns" + struct.pack(">I", 8 + len(bloecke)) + bloecke)
