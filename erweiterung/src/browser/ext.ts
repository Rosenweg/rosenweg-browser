// SPDX-License-Identifier: GPL-3.0-or-later
// Gemeinsamer Zugang zu den WebExtension-Schnittstellen: Firefox bietet "browser" (mit Promises),
// Chromium "chrome" (seit MV3 ebenfalls mit Promises). Beide haben dieselbe Form fuer das, was hier
// gebraucht wird (bookmarks, storage, alarms, identity, action, runtime).
export const ext: typeof chrome = (globalThis as unknown as { browser?: typeof chrome }).browser ?? chrome;
