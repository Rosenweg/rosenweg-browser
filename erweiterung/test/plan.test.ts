// SPDX-License-Identifier: GPL-3.0-or-later
// Der reine Planer: Regeln des dreiseitigen Abgleichs ohne Zugriffe.
import { describe, expect, it } from "vitest";
import { type Knoten, type Stand, type Wurzeln, gleicheUrl } from "../src/abgleich/modell.js";
import { type Plan, planen } from "../src/abgleich/plan.js";

const o = (id: string, titel: string, kinder: Knoten[] = []): Knoten => ({ id, art: "ordner", titel, kinder });
const l = (id: string, titel: string, url: string): Knoten => ({ id, art: "lesezeichen", titel, url });
const lokal = (...kinder: Knoten[]): Wurzeln => ({ leiste: o("L", "Leiste", kinder) });
const server = (...kinder: Knoten[]): Wurzeln => ({ leiste: o("o1", "Lesezeichenleiste", kinder) });

/** Stand nach einem ersten Abgleich, bei dem beide Seiten schon gleich waren */
function gemeinsam(lw: Wurzeln, sw: Wurzeln): Stand {
  return planen(lw, sw, null, "anna").stand;
}

const ops = (p: Plan) => p.schritte.map((s) => `${s.op}:${s.ziel}${"k" in s ? ":" + (s.k) : ""}`);

describe("planen", () => {
  it("erster Abgleich: gleiche Adresse im gleichen Ordner wird ein Eintrag", () => {
    const p = planen(lokal(l("1", "A", "https://a.ch"), l("2", "B", "https://b.ch/")), server(l("l1:5", "A", "https://A.ch/")), null, "anna");
    expect(p.erster).toBe(true);
    expect(p.zahlen).toEqual({ lokal: 2, konto: 1, gleich: 1 });
    expect(ops(p)).toEqual(["anlegen:server:k2"]);
    expect(p.loeschen).toEqual({ lokal: 0, server: 0 });
  });

  it("nichts geaendert: keine Schritte", () => {
    const lw = lokal(o("10", "O", [l("11", "A", "https://a.ch/")]));
    const sw = server(o("o2", "O", [l("l2:5", "A", "https://a.ch/")]));
    const st = gemeinsam(lw, sw);
    expect(planen(lw, sw, st, "anna").schritte).toEqual([]);
  });

  it("geloescht auf einer Seite, unveraendert auf der anderen: dort loeschen (Ordner samt Inhalt in einem Schritt)", () => {
    const lw = lokal(o("10", "O", [l("11", "A", "https://a.ch/"), l("12", "B", "https://b.ch/")]), l("13", "C", "https://c.ch/"));
    const sw = server(o("o2", "O", [l("l2:5", "A", "https://a.ch/"), l("l2:6", "B", "https://b.ch/")]), l("l1:7", "C", "https://c.ch/"));
    const st = gemeinsam(lw, sw);
    const p = planen(lokal(l("13", "C", "https://c.ch/")), sw, st, "anna");
    expect(p.schritte).toEqual([{ op: "loeschen", ziel: "server", k: "k1", id: "o2", art: "ordner" }]);
    expect(p.loeschen.server).toBe(3);
    expect(p.massenloeschung).toBeNull(); // 3 von 4: unter der Mindestzahl 5
  });

  it("Massenloeschung: mehr als die Haelfte (ab 5) oder mehr als 50", () => {
    const viele = (n: number, praefix: string, ids: (i: number) => string) =>
      Array.from({ length: n }, (_, i) => l(ids(i), `${praefix}${i}`, `https://x${i}.ch/`));
    const lw = lokal(...viele(10, "L", (i) => `${i + 100}`));
    const sw = server(...viele(10, "L", (i) => `l1:${i + 100}`));
    const st = gemeinsam(lw, sw);
    expect(planen(lokal(...viele(10, "L", (i) => `${i + 100}`).slice(0, 4)), sw, st, "anna").massenloeschung).toBe("server");
    expect(planen(lokal(...viele(10, "L", (i) => `${i + 100}`).slice(0, 5)), sw, st, "anna").massenloeschung).toBeNull();

    const lw2 = lokal(...viele(200, "L", (i) => `${i + 1000}`));
    const sw2 = server(...viele(200, "L", (i) => `l1:${i + 1000}`));
    const st2 = gemeinsam(lw2, sw2);
    expect(planen(lw2, server(...viele(200, "L", (i) => `l1:${i + 1000}`).slice(51)), st2, "anna").massenloeschung).toBe("lokal");
    expect(planen(lw2, server(...viele(200, "L", (i) => `l1:${i + 1000}`).slice(50)), st2, "anna").massenloeschung).toBeNull();
  });

  it("keineLoeschungen holt Fehlendes zurueck statt zu loeschen", () => {
    const lw = lokal(l("1", "A", "https://a.ch/"));
    const sw = server(l("l1:5", "A", "https://a.ch/"));
    const st = gemeinsam(lw, sw);
    const p = planen(lokal(), sw, st, "anna", { keineLoeschungen: true });
    expect(p.schritte).toEqual([{ op: "anlegen", ziel: "lokal", k: "k1", art: "lesezeichen", titel: "A", url: "https://a.ch/", eltern: "w:leiste" }]);
  });

  it("Wurzel fehlt auf einer Seite: ihr Inhalt bleibt im Stand und wird nicht geloescht", () => {
    const lw: Wurzeln = { ...lokal(l("1", "A", "https://a.ch/")), mobil: o("M", "Mobil", [l("2", "M", "https://m.ch/")]) };
    const sw: Wurzeln = { ...server(l("l1:5", "A", "https://a.ch/")), mobil: o("o9", "Mobil", [l("l9:6", "M", "https://m.ch/")]) };
    const st = gemeinsam(lw, sw);
    const p = planen(lokal(l("1", "A", "https://a.ch/")), server(l("l1:5", "A", "https://a.ch/")), st, "anna");
    expect(p.schritte).toEqual([]);
    expect(Object.values(p.stand.eintraege).map((e) => e.titel).sort()).toEqual(["A", "M"]);
  });

  it("neue Eintraege werden nach ihrem Vorgaenger einsortiert", () => {
    const lw = lokal(l("1", "A", "https://a.ch/"), l("2", "C", "https://c.ch/"));
    const sw = server(l("l1:5", "A", "https://a.ch/"), l("l1:6", "C", "https://c.ch/"));
    const st = gemeinsam(lw, sw);
    const p = planen(lokal(l("1", "A", "https://a.ch/"), l("3", "B", "https://b.ch/"), l("2", "C", "https://c.ch/")), sw, st, "anna");
    const reihe = p.schritte.find((s) => s.op === "reihe" && s.ziel === "server");
    expect(reihe).toMatchObject({ kinder: ["k1", "k3", "k2"] });
    expect(p.schritte.some((s) => s.op === "reihe" && s.ziel === "lokal")).toBe(false);
  });

  it("gleicheUrl: Schema/Host gross-klein und Schluss-Schraegstrich egal, Pfad nicht", () => {
    expect(gleicheUrl("HTTPS://Rosenweg4303.ch", "https://rosenweg4303.ch/")).toBe(true);
    expect(gleicheUrl("https://a.ch/Pfad", "https://a.ch/pfad")).toBe(false);
    expect(gleicheUrl("https://a.ch/#x", "https://a.ch/#y")).toBe(false);
  });
});
