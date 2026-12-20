// SPDX-License-Identifier: GPL-3.0-or-later
// Dreiseitiger Abgleich (Plan 2.2, 4.1): Browser, Server und letzter gemeinsamer Stand.
//
// Der Browser meldet Aenderungen nicht einzeln (anders als der Rosenweg Browser auf dem Telefon mit
// seiner Liste offener Aenderungen). Darum vergleicht die Erweiterung beide Seiten mit dem Stand nach
// dem letzten Abgleich und leitet daraus ab, was wo geschah. Reine Funktion ohne Zugriffe: sie liefert
// einen Plan (Liste von Schritten), den ausfuehren.ts auf beide Seiten anwendet.
//
// Regeln:
//  - Neu auf einer Seite -> auf der anderen anlegen. Gleiche Adresse (Ordner: gleicher Titel) im
//    gleichen Ordner auf beiden Seiten -> ein Eintrag, kein Doppel. So laeuft auch der erste Abgleich:
//    zusammenfuehren, nichts loeschen.
//  - Geaendert/verschoben auf einer Seite -> auf der anderen nachziehen. Auf beiden Seiten -> Server gewinnt.
//  - Geloescht auf einer Seite und auf der anderen unveraendert -> dort auch loeschen.
//    Geloescht auf einer Seite, auf der anderen geaendert oder verschoben -> Aenderung gewinnt, der
//    Eintrag kommt zurueck. Ein geloeschter Ordner kommt zurueck, wenn darin etwas Neues oder
//    Geaendertes liegt (nur mit diesem Inhalt; Unveraendertes bleibt geloescht).
//  - Verschwundene Ids (z.B. Browser hat Lesezeichen aus einer Sicherung neu aufgebaut) werden ueber
//    gleiche Adresse im gleichen Ordner wieder zugeordnet, statt alles zu loeschen und neu anzulegen.
//  - Reihenfolge: hat nur eine Seite umsortiert, gilt ihre; sonst die des Servers (erster Abgleich:
//    die des Browsers). Neue Eintraege bleiben nach ihrem Vorgaenger einsortiert.
//  - Schutz gegen Massenloeschung (Plan 4.1): mehr als 50 Eintraege oder mehr als die Haelfte (ab 5)
//    auf einer Seite -> der Plan wird markiert, der Ablauf haelt an und fragt.

import {
  type Art,
  type Knoten,
  type Seite,
  type Stand,
  type StandEintrag,
  type WurzelName,
  type Wurzeln,
  WURZEL_NAMEN,
  gleicheUrl,
  istWurzel,
  leererStand,
  normalisiert,
  wurzelSchluessel,
} from "./modell.js";

export type Schritt =
  | { op: "anlegen"; ziel: Seite; k: string; art: Art; titel: string; url?: string; eltern: string }
  | { op: "aendern"; ziel: Seite; k: string; art: Art; titel: string; url?: string }
  | { op: "verschieben"; ziel: Seite; k: string; eltern: string }
  | { op: "loeschen"; ziel: Seite; k: string; id: string; art: Art }
  | { op: "reihe"; ziel: Seite; eltern: string; kinder: string[] };

/** Zahlen fuer die Rueckfrage vor dem ersten Abgleich ("32 lokal, 18 im Konto, 9 gleich"). */
export interface Zahlen {
  lokal: number;
  konto: number;
  gleich: number;
}

export interface Plan {
  schritte: Schritt[];
  /** Stand nach dem Ausfuehren; Ids neuer Eintraege sind "" bis ausfuehren.ts sie setzt */
  stand: Stand;
  erster: boolean;
  zahlen: Zahlen;
  /** Eintraege, die auf der jeweiligen Seite geloescht wuerden */
  loeschen: Record<Seite, number>;
  /** Eintraege im letzten Stand (Bezug fuer "mehr als die Haelfte") */
  bestand: number;
  /** Seite, auf der zu viel verschwinden wuerde, sonst null */
  massenloeschung: Seite | null;
}

export interface Optionen {
  /** Nichts loeschen: was auf einer Seite fehlt, kommt dort wieder (Antwort "Wiederherstellen") */
  keineLoeschungen?: boolean;
}

export const MASSEN_GRENZE = 50;
export const MASSEN_MINDESTENS = 5;

interface Flach {
  id: string;
  art: Art;
  titel: string;
  url?: string | undefined;
  /** Id des Elternordners auf derselben Seite */
  eltern: string;
  wurzel: WurzelName;
}

interface Seitenbild {
  knoten: Map<string, Flach>;
  /** Kinder je Ordner-Id (inkl. Wurzeln), in Reihenfolge */
  kinder: Map<string, string[]>;
  /** alle Ids, Eltern vor Kindern */
  vorordnung: string[];
}

function abflachen(w: Wurzeln, aktiv: WurzelName[]): Seitenbild {
  const bild: Seitenbild = { knoten: new Map(), kinder: new Map(), vorordnung: [] };
  const gehe = (ordner: Knoten, wurzel: WurzelName): void => {
    const ids: string[] = [];
    for (const k of ordner.kinder ?? []) {
      if (bild.knoten.has(k.id)) continue; // doppelte Id: ignorieren statt durcheinanderbringen
      ids.push(k.id);
      bild.knoten.set(k.id, { id: k.id, art: k.art, titel: k.titel, url: k.url, eltern: ordner.id, wurzel });
      bild.vorordnung.push(k.id);
      if (k.art === "ordner") gehe(k, wurzel);
    }
    bild.kinder.set(ordner.id, ids);
  };
  for (const name of aktiv) gehe(w[name]!, name);
  return bild;
}

const kennung = (art: Art, titel: string, url: string | undefined): string =>
  art === "lesezeichen" ? `l|${normalisiert(url ?? "")}` : `o|${titel.trim()}`;

interface Sicht {
  titel: string;
  url?: string | undefined;
  eltern: string;
  wurzel: WurzelName;
}

interface Ergebnis {
  art: Art;
  titel: string;
  url?: string | undefined;
  eltern: string;
}

/**
 * Plan erstellen. lokal/server: Wurzeln beider Seiten; alt: letzter Stand (null = erster Abgleich
 * mit diesem Konto). benutzer: Nextcloud-Benutzer (gehoert zum Stand).
 */
export function planen(
  lokal: Wurzeln,
  server: Wurzeln,
  alt: Stand | null,
  benutzer: string,
  optionen: Optionen = {},
): Plan {
  const erster = alt === null;
  const st: Stand = alt ? structuredClone(alt) : leererStand(benutzer);
  st.benutzer = benutzer;
  const aktiv = WURZEL_NAMEN.filter((w) => lokal[w] && server[w]);
  const bildL = abflachen(lokal, aktiv);
  const bildS = abflachen(server, aktiv);

  // Zuordnung Seiten-Id <-> Schluessel
  const kVon: Record<Seite, Map<string, string>> = { lokal: new Map(), server: new Map() };
  const idVon: Record<Seite, Map<string, string>> = { lokal: new Map(), server: new Map() };
  const bild: Record<Seite, Seitenbild> = { lokal: bildL, server: bildS };
  const verbinden = (seite: Seite, id: string, k: string): void => {
    kVon[seite].set(id, k);
    idVon[seite].set(k, id);
  };
  for (const w of aktiv) {
    // Wurzel neu angelegt (z.B. fester Ordner in Nextcloud geloescht): ihr alter Inhalt gilt dort als geloescht
    const k = wurzelSchluessel(w);
    st.wurzeln[w] = { lokal: lokal[w]!.id, server: server[w]!.id };
    verbinden("lokal", lokal[w]!.id, k);
    verbinden("server", server[w]!.id, k);
  }

  // Wurzel jedes Stand-Eintrags (fuer inaktive Wurzeln bleibt alles unberuehrt)
  const wurzelCache = new Map<string, WurzelName | null>();
  const wurzelVon = (k: string): WurzelName | null => {
    const bekannt = wurzelCache.get(k);
    if (bekannt !== undefined) return bekannt;
    const gesehen = new Set<string>();
    let p = k;
    let ergebnis: WurzelName | null = null;
    while (!gesehen.has(p)) {
      gesehen.add(p);
      if (istWurzel(p)) {
        ergebnis = p.slice(2) as WurzelName;
        break;
      }
      const e = st.eintraege[p];
      if (!e) break;
      p = e.eltern;
    }
    wurzelCache.set(k, ergebnis);
    return ergebnis;
  };
  const aktiveEintraege: [string, StandEintrag][] = Object.entries(st.eintraege).filter(([k]) => {
    const w = wurzelVon(k);
    return w !== null && aktiv.includes(w);
  });

  // 1. Bekannte Ids zuordnen
  for (const [k, e] of aktiveEintraege) {
    for (const seite of ["lokal", "server"] as const) {
      const id = e[seite];
      if (id && bild[seite].knoten.get(id)?.art === e.art && !kVon[seite].has(id)) verbinden(seite, id, k);
    }
  }

  // 2. Verschwundene Ids ueber gleiche Adresse/gleichen Titel im gleichen Ordner wieder zuordnen
  for (const seite of ["lokal", "server"] as const) {
    const frei = new Map<string, string[]>();
    for (const [k, e] of aktiveEintraege) {
      if (idVon[seite].has(k)) continue;
      const schl = `${e.eltern}|${kennung(e.art, e.titel, e.url)}`;
      frei.set(schl, [...(frei.get(schl) ?? []), k]);
    }
    if (frei.size === 0) continue;
    for (const id of bild[seite].vorordnung) {
      if (kVon[seite].has(id)) continue;
      const n = bild[seite].knoten.get(id)!;
      const pk = kVon[seite].get(n.eltern);
      if (!pk) continue;
      const liste = frei.get(`${pk}|${kennung(n.art, n.titel, n.url)}`);
      const k = liste?.shift();
      if (k) verbinden(seite, id, k);
    }
  }

  const neuerSchluessel = (): string => `k${st.naechster++}`;
  let gleich = 0;

  // 3. Neu auf beiden Seiten mit gleicher Kennung im gleichen Ordner -> ein Eintrag (erster Abgleich!)
  for (const id of bildL.vorordnung) {
    if (kVon.lokal.has(id)) continue;
    const n = bildL.knoten.get(id)!;
    const pk = kVon.lokal.get(n.eltern);
    const sEltern = pk ? idVon.server.get(pk) : undefined;
    if (!pk || !sEltern) continue;
    const soll = kennung(n.art, n.titel, n.url);
    const partner = (bildS.kinder.get(sEltern) ?? []).find((sid) => {
      const s = bildS.knoten.get(sid)!;
      return !kVon.server.has(sid) && s.art === n.art && kennung(s.art, s.titel, s.url) === soll;
    });
    if (!partner) continue;
    const k = neuerSchluessel();
    verbinden("lokal", id, k);
    verbinden("server", partner, k);
    if (n.art === "lesezeichen") gleich++;
  }

  // 4. Uebrige neue Eintraege bekommen einen Schluessel (Eltern zuerst). Doppelte Lesezeichen im
  //    selben Browser-Ordner (gleiche Adresse) bleiben lokal: Bookmarks kennt je Ordner nur eines.
  for (const seite of ["lokal", "server"] as const) {
    const belegt = new Set<string>();
    for (const id of kVon[seite].keys()) {
      const n = bild[seite].knoten.get(id);
      if (n?.art === "lesezeichen") belegt.add(`${kVon[seite].get(n.eltern) ?? ""}|${kennung(n.art, n.titel, n.url)}`);
    }
    for (const id of bild[seite].vorordnung) {
      if (kVon[seite].has(id)) continue;
      const n = bild[seite].knoten.get(id)!;
      const pk = kVon[seite].get(n.eltern);
      if (!pk) continue;
      if (n.art === "lesezeichen") {
        const schl = `${pk}|${kennung(n.art, n.titel, n.url)}`;
        if (belegt.has(schl)) continue;
        belegt.add(schl);
      }
      verbinden(seite, id, neuerSchluessel());
    }
  }

  const sicht = (seite: Seite, k: string): Sicht | undefined => {
    const id = idVon[seite].get(k);
    const n = id === undefined ? undefined : bild[seite].knoten.get(id);
    if (!n) return undefined;
    return { titel: n.titel, url: n.url, eltern: kVon[seite].get(n.eltern)!, wurzel: n.wurzel };
  };

  // 5. Jeden Schluessel entscheiden
  const alle = new Set<string>([
    ...aktiveEintraege.map(([k]) => k),
    ...[...kVon.lokal.values()].filter((k) => !istWurzel(k)),
    ...[...kVon.server.values()].filter((k) => !istWurzel(k)),
  ]);
  const artVon = new Map<string, Art>();
  const ergebnis = new Map<string, Ergebnis>();
  const kandidat = new Map<string, Seite>(); // Schluessel -> Seite, auf der geloescht wuerde
  const geaendert = (s: Sicht, e: StandEintrag): boolean =>
    s.titel !== e.titel || (e.art === "lesezeichen" && !gleicheUrl(s.url, e.url));

  for (const k of alle) {
    const e = st.eintraege[k];
    const l = sicht("lokal", k);
    const s = sicht("server", k);
    const art = e?.art ?? bild.lokal.knoten.get(idVon.lokal.get(k) ?? "")?.art ?? bild.server.knoten.get(idVon.server.get(k) ?? "")!.art;
    artVon.set(k, art);
    if (!e) {
      const v = s ?? l!;
      ergebnis.set(k, { art, titel: v.titel, url: v.url, eltern: v.eltern });
      continue;
    }
    if (l && s) {
      const lG = geaendert(l, e);
      const sG = geaendert(s, e);
      const werte = sG ? s : lG ? l : e;
      const eltern = s.eltern !== e.eltern ? s.eltern : l.eltern !== e.eltern ? l.eltern : e.eltern;
      ergebnis.set(k, { art, titel: werte.titel, url: werte.url, eltern });
    } else if (l || s) {
      const v = (l ?? s)!;
      const bleibt = optionen.keineLoeschungen === true || geaendert(v, e) || v.eltern !== e.eltern;
      if (bleibt) ergebnis.set(k, { art, titel: v.titel, url: v.url, eltern: v.eltern });
      else kandidat.set(k, l ? "lokal" : "server");
    }
    // auf beiden Seiten weg: faellt aus dem Stand
  }

  // 6. Was bleibt, braucht seine Elternordner: geloeschte Ordner mit neuem/geaendertem Inhalt kommen zurueck
  const zurueckholen = (k: string): void => {
    const seite = kandidat.get(k)!;
    kandidat.delete(k);
    const v = sicht(seite, k)!;
    ergebnis.set(k, { art: artVon.get(k)!, titel: v.titel, url: v.url, eltern: v.eltern });
  };
  const offen = [...ergebnis.keys()];
  while (offen.length > 0) {
    const k = offen.pop()!;
    const p = ergebnis.get(k)!.eltern;
    if (istWurzel(p) || ergebnis.has(p)) continue;
    if (kandidat.has(p)) {
      zurueckholen(p);
      offen.push(p);
    } else {
      // Elternordner auf beiden Seiten weg: in die Wurzel der Seite, auf der der Eintrag liegt
      const v = sicht("server", k) ?? sicht("lokal", k);
      ergebnis.get(k)!.eltern = wurzelSchluessel(v?.wurzel ?? wurzelVon(k) ?? "menue");
    }
  }

  // Ringe (lokal A in B verschoben, auf dem Server B in A): dort gilt der Elternordner des Servers
  for (const k of ergebnis.keys()) {
    for (let versuch = 0; versuch < 2; versuch++) {
      if (!imRing(k, ergebnis)) break;
      const e = ergebnis.get(k)!;
      const s = sicht("server", k);
      e.eltern = versuch === 0 && s ? s.eltern : wurzelSchluessel(s?.wurzel ?? sicht("lokal", k)?.wurzel ?? "menue");
    }
  }

  // 7. Schutz gegen Massenloeschung
  const loeschen: Record<Seite, number> = { lokal: 0, server: 0 };
  for (const seite of kandidat.values()) loeschen[seite]++;
  const bestand = aktiveEintraege.length;
  const zuViel = (n: number): boolean =>
    n > MASSEN_GRENZE || (n >= MASSEN_MINDESTENS && n * 2 > bestand);
  const massenloeschung: Seite | null = zuViel(loeschen.server) ? "server" : zuViel(loeschen.lokal) ? "lokal" : null;

  // 8. Schritte
  const tiefe = (k: string): number => {
    let t = 0;
    let p = k;
    while (!istWurzel(p) && t < 10_000) {
      p = ergebnis.get(p)!.eltern;
      t++;
    }
    return t;
  };
  const nachTiefe = [...ergebnis.keys()].sort((a, b) => tiefe(a) - tiefe(b));
  const schritte: Schritt[] = [];
  const seiten = ["server", "lokal"] as const;
  for (const ziel of seiten) {
    for (const k of nachTiefe) {
      if (idVon[ziel].has(k)) continue;
      const e = ergebnis.get(k)!;
      schritte.push({ op: "anlegen", ziel, k, art: e.art, titel: e.titel, ...(e.url !== undefined ? { url: e.url } : {}), eltern: e.eltern });
    }
  }
  for (const ziel of seiten) {
    for (const k of nachTiefe) {
      const v = sicht(ziel, k);
      const e = ergebnis.get(k)!;
      if (v && (v.titel !== e.titel || (e.art === "lesezeichen" && !gleicheUrl(v.url, e.url)))) {
        schritte.push({ op: "aendern", ziel, k, art: e.art, titel: e.titel, ...(e.url !== undefined ? { url: e.url } : {}) });
      }
    }
  }
  for (const ziel of seiten) {
    for (const k of nachTiefe) {
      const v = sicht(ziel, k);
      if (v && v.eltern !== ergebnis.get(k)!.eltern) schritte.push({ op: "verschieben", ziel, k, eltern: ergebnis.get(k)!.eltern });
    }
  }
  for (const [k, ziel] of kandidat) {
    const v = sicht(ziel, k)!;
    if (kandidat.get(v.eltern) === ziel) continue; // der Elternordner geht ohnehin samt Inhalt
    schritte.push({ op: "loeschen", ziel, k, id: idVon[ziel].get(k)!, art: artVon.get(k)! });
  }

  // 9. Reihenfolge je Ordner
  const kinderNeu = new Map<string, string[]>();
  for (const w of aktiv) kinderNeu.set(wurzelSchluessel(w), []);
  for (const [k, e] of ergebnis) {
    if (e.art === "ordner" && !kinderNeu.has(k)) kinderNeu.set(k, []);
  }
  for (const [k, e] of ergebnis) kinderNeu.get(e.eltern)?.push(k);
  const reiheVon = (seite: Seite, ordner: string): string[] => {
    const id = idVon[seite].get(ordner);
    if (id === undefined) return [];
    return (bild[seite].kinder.get(id) ?? []).map((c) => kVon[seite].get(c)).filter((c): c is string => c !== undefined);
  };
  const reihen: Record<string, string[]> = {};
  for (const [ordner, mitglieder] of kinderNeu) {
    const menge = new Set(mitglieder);
    const rL = reiheVon("lokal", ordner).filter((k) => menge.has(k));
    const rS = reiheVon("server", ordner).filter((k) => menge.has(k));
    const rAlt = st.reihen[ordner] ?? [];
    let sieger: Seite;
    if (erster) sieger = "lokal";
    else if (umsortiert(rS, rAlt)) sieger = "server";
    else if (umsortiert(rL, rAlt)) sieger = "lokal";
    else sieger = "server";
    const endgueltig = zusammenfuegen(sieger === "lokal" ? rL : rS, sieger === "lokal" ? rS : rL, mitglieder);
    reihen[ordner] = endgueltig;
    if (endgueltig.length < 2) continue;
    for (const ziel of seiten) {
      const r = ziel === "lokal" ? rL : rS;
      // so liegt es nach Anlegen/Verschieben (Neues haengt hinten an)
      const erwartet = [...r, ...endgueltig.filter((k) => !r.includes(k))];
      if (!gleicheListe(erwartet, endgueltig)) schritte.push({ op: "reihe", ziel, eltern: ordner, kinder: endgueltig });
    }
  }

  // 10. Neuer Stand: aktive Eintraege neu, inaktive (Wurzel fehlt gerade auf einer Seite) unveraendert
  const eintraege: Record<string, StandEintrag> = {};
  for (const [k, e] of Object.entries(st.eintraege)) {
    const w = wurzelVon(k);
    if (w === null || !aktiv.includes(w)) eintraege[k] = e;
  }
  for (const [k, e] of ergebnis) {
    eintraege[k] = {
      art: e.art,
      titel: e.titel,
      ...(e.url !== undefined ? { url: e.url } : {}),
      eltern: e.eltern,
      lokal: idVon.lokal.get(k) ?? "",
      server: idVon.server.get(k) ?? "",
    };
  }
  for (const [ordner, r] of Object.entries(st.reihen)) {
    if (!(ordner in reihen) && ordner in eintraege) reihen[ordner] = r;
  }
  for (const w of WURZEL_NAMEN) {
    const k = wurzelSchluessel(w);
    if (!aktiv.includes(w) && st.reihen[k]) reihen[k] = st.reihen[k];
  }
  st.eintraege = eintraege;
  st.reihen = reihen;
  delete st.hash;
  delete st.lokalAbdruck;

  let lokalAnzahl = 0;
  let kontoAnzahl = 0;
  for (const n of bildL.knoten.values()) if (n.art === "lesezeichen") lokalAnzahl++;
  for (const n of bildS.knoten.values()) if (n.art === "lesezeichen") kontoAnzahl++;

  return {
    schritte,
    stand: st,
    erster,
    zahlen: { lokal: lokalAnzahl, konto: kontoAnzahl, gleich },
    loeschen,
    bestand,
    massenloeschung,
  };
}

function imRing(k: string, ergebnis: Map<string, Ergebnis>): boolean {
  const gesehen = new Set<string>();
  let p = k;
  while (!istWurzel(p)) {
    if (gesehen.has(p)) return true;
    gesehen.add(p);
    const e = ergebnis.get(p);
    if (!e) return false;
    p = e.eltern;
  }
  return false;
}

/** Hat diese Seite gegenueber dem letzten Stand umsortiert? (nur gemeinsame Eintraege zaehlen) */
function umsortiert(reihe: string[], alt: string[]): boolean {
  const inAlt = new Set(alt);
  const inReihe = new Set(reihe);
  return !gleicheListe(
    reihe.filter((k) => inAlt.has(k)),
    alt.filter((k) => inReihe.has(k)),
  );
}

/**
 * Reihenfolge des Siegers, Eintraege nur der anderen Seite nach ihrem dortigen Vorgaenger
 * eingereiht; was in keiner Reihe steht (zurueckgeholt, umgehaengt), kommt ans Ende.
 */
function zusammenfuegen(sieger: string[], andere: string[], mitglieder: string[]): string[] {
  const aus = [...sieger];
  const drin = new Set(aus);
  let vorgaenger: string | null = null;
  for (const k of andere) {
    if (drin.has(k)) {
      vorgaenger = k;
      continue;
    }
    const pos = vorgaenger === null ? 0 : aus.indexOf(vorgaenger) + 1;
    aus.splice(pos, 0, k);
    drin.add(k);
    vorgaenger = k;
  }
  for (const k of mitglieder) if (!drin.has(k)) aus.push(k);
  return aus;
}

function gleicheListe(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
