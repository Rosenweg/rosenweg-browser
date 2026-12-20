// SPDX-License-Identifier: GPL-3.0-or-later
// Bau der Erweiterung fuer beide Browserfamilien aus derselben Quelle:
//   dist/firefox/   + dist/rosenweg-lesezeichen-<version>-firefox.xpi   (Firefox ab 128 ESR)
//   dist/chromium/  + dist/rosenweg-lesezeichen-<version>-chromium.zip  (Chromium, Chrome, Edge)
// Unterschiede nur im Manifest (Hintergrund als Event-Seite bzw. Service Worker, Gecko-Angaben) und in
// der Konstante ZIEL. Umgebung: CHROMIUM_KEY = oeffentlicher Schluessel (Base64) fuer eine feste
// Erweiterungs-Id bei selbst verteilten Paketen; fuer den Chrome Web Store leer lassen.
import { build } from "esbuild";
import { zipSync } from "fflate";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const paket = JSON.parse(readFileSync("package.json", "utf8"));
const version = paket.version;
const ZIELE = ["firefox", "chromium"];
const MOZILLA_ID = "lesezeichen@rosenweg4303.ch";

function manifest(ziel) {
  const m = {
    manifest_version: 3,
    name: "Rosenweg Lesezeichen",
    short_name: "Lesezeichen",
    version,
    description: "Gleicht die Lesezeichen dieses Browsers mit dem eigenen Rosenweg-Konto ab (Nextcloud Bookmarks).",
    homepage_url: "https://github.com/Rosenweg/rosenweg-browser",
    icons: { 16: "symbole/symbol-16.png", 32: "symbole/symbol-32.png", 48: "symbole/symbol-48.png", 96: "symbole/symbol-96.png", 128: "symbole/symbol-128.png" },
    permissions: ["bookmarks", "storage", "alarms", "identity"],
    host_permissions: [
      "https://nextcloud.rosenweg4303.ch/*",
      "https://pbx.rosenweg4303.ch/*",
      "https://authentik.rosenweg4303.ch/*",
    ],
    action: {
      default_title: "Rosenweg Lesezeichen",
      default_popup: "seite.html",
      default_icon: { 16: "symbole/symbol-16.png", 32: "symbole/symbol-32.png" },
    },
    options_ui: { page: "seite.html", open_in_tab: true },
  };
  if (ziel === "firefox") {
    m.background = { scripts: ["hintergrund.js"] };
    m.browser_specific_settings = {
      gecko: {
        id: MOZILLA_ID,
        strict_min_version: "128.0",
        // Angaben fuer AMO: Lesezeichen und der Zugang gehen an die eigene Nextcloud (Plan 5)
        data_collection_permissions: { required: ["bookmarksInfo", "authenticationInfo"] },
      },
    };
  } else {
    m.background = { service_worker: "hintergrund.js" };
    m.minimum_chrome_version = "120";
    if (process.env.CHROMIUM_KEY) m.key = process.env.CHROMIUM_KEY;
  }
  return m;
}

function dateien(ordner) {
  const aus = [];
  for (const n of readdirSync(ordner)) {
    const p = join(ordner, n);
    if (statSync(p).isDirectory()) aus.push(...dateien(p));
    else aus.push(p);
  }
  return aus.sort();
}

function packen(ordner, ziel) {
  const inhalt = {};
  // feste Zeit: gleiche Quelle ergibt gleiches Paket
  const mtime = new Date("2026-01-01T00:00:00Z");
  for (const p of dateien(ordner)) inhalt[relative(ordner, p).split("\\").join("/")] = [readFileSync(p), { mtime }];
  writeFileSync(ziel, zipSync(inhalt, { level: 9 }));
}

rmSync("dist", { recursive: true, force: true });
for (const ziel of ZIELE) {
  const aus = join("dist", ziel);
  mkdirSync(aus, { recursive: true });
  await build({
    entryPoints: { hintergrund: "src/hintergrund.ts", seite: "src/seite/seite.ts" },
    outdir: aus,
    bundle: true,
    format: "iife",
    target: ziel === "firefox" ? "firefox128" : "chrome120",
    define: { ZIEL: JSON.stringify(ziel) },
    minify: false,
    legalComments: "inline",
    logLevel: "warning",
  });
  cpSync("src/seite/seite.html", join(aus, "seite.html"));
  cpSync("src/seite/seite.css", join(aus, "seite.css"));
  cpSync("symbole", join(aus, "symbole"), { recursive: true });
  writeFileSync(join(aus, "manifest.json"), JSON.stringify(manifest(ziel), null, 2) + "\n");
  const datei = join("dist", `rosenweg-lesezeichen-${version}-${ziel}.${ziel === "firefox" ? "xpi" : "zip"}`);
  packen(aus, datei);
  console.log(`${datei} (${statSync(datei).size} Bytes)`);
}
