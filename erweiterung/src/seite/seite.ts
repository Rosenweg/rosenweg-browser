// SPDX-License-Identifier: GPL-3.0-or-later
// Popup und Einstellungsseite (dieselbe Seite): Status, Anmelden/Abmelden, Jetzt abgleichen, Rueckfragen.
// Die Arbeit macht der Hintergrund; die Seite zeigt nur den Status aus storage.local.

import type { Antworten, Rueckfrage } from "../abgleich/ablauf.js";
import { ext } from "../browser/ext.js";
import { type Nachricht, type NachrichtAntwort, SCHLUESSEL, type Status } from "../zustand.js";

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const knopf = (id: string): HTMLButtonElement => document.getElementById(id) as HTMLButtonElement;

const el = {
  status: $("status"),
  letzter: $("letzter"),
  meldung: $("meldung"),
  frage: $("frage"),
  frageText: $("frage-text"),
  frageJa: knopf("frage-ja"),
  frageNein: knopf("frage-nein"),
  anmelden: knopf("anmelden"),
  abgleichen: knopf("abgleichen"),
  abmelden: knopf("abmelden"),
  name: document.getElementById("name") as HTMLInputElement,
  nameSpeichern: knopf("name-speichern"),
};

let aktuelleFrage: Rueckfrage | undefined;

async function senden(n: Nachricht): Promise<void> {
  const knoepfe = [el.anmelden, el.abgleichen, el.abmelden, el.frageJa, el.frageNein];
  for (const k of knoepfe) k.disabled = true;
  try {
    const a: NachrichtAntwort | undefined = await ext.runtime.sendMessage(n);
    if (a && !a.ok && a.meldung) zeigeMeldung(a.meldung);
  } finally {
    for (const k of knoepfe) k.disabled = false;
  }
}

function zeigeMeldung(text: string | undefined): void {
  el.meldung.hidden = !text;
  el.meldung.textContent = text ?? "";
}

const zahl = (n: number, eins: string, mehr: string): string => `${n} ${n === 1 ? eins : mehr}`;

function frageZeigen(f: Rueckfrage | undefined): void {
  aktuelleFrage = f;
  el.frage.hidden = !f;
  if (!f) return;
  if (f.art === "erster") {
    const z = f.zahlen;
    el.frageText.textContent =
      `Erster Abgleich: ${zahl(z.lokal, "Lesezeichen", "Lesezeichen")} in diesem Browser, ${z.konto} im Konto, ` +
      `${z.gleich} davon gleich. Beides wird zusammengeführt, es wird nichts gelöscht.`;
    el.frageJa.textContent = "Zusammenführen";
    el.frageNein.textContent = "Später";
  } else {
    const wo = f.seite === "server" ? "im Konto (Nextcloud)" : "in diesem Browser";
    el.frageText.textContent =
      `Achtung: Beim Abgleich würden ${zahl(f.anzahl, "Eintrag", "Einträge")} von ${f.bestand} ${wo} gelöscht, ` +
      `weil sie auf der anderen Seite fehlen. Ist das gewollt?`;
    el.frageJa.textContent = "Ja, löschen";
    el.frageNein.textContent = "Nein, wiederherstellen";
  }
}

function zeigen(s: Status | undefined): void {
  const st: Status = s ?? { zustand: "abgemeldet" };
  const angemeldet = st.zustand !== "abgemeldet";
  el.status.textContent = !angemeldet
    ? "Nicht angemeldet. Die Lesezeichen dieses Browsers werden nicht abgeglichen."
    : st.zustand === "laeuft"
      ? `Angemeldet als ${st.benutzer ?? "?"}. Abgleich läuft …`
      : st.zustand === "frage"
        ? `Angemeldet als ${st.benutzer ?? "?"}. Abgleich wartet auf deine Antwort.`
        : `Angemeldet als ${st.benutzer ?? "?"}.`;
  el.letzter.hidden = !st.letzter;
  if (st.letzter) {
    const wann = new Date(st.letzter).toLocaleString("de-CH", { dateStyle: "medium", timeStyle: "short" });
    el.letzter.textContent = `Zuletzt abgeglichen: ${wann}`;
  }
  zeigeMeldung(st.meldung);
  frageZeigen(st.zustand === "frage" ? st.frage : undefined);
  el.anmelden.hidden = angemeldet;
  el.abgleichen.hidden = !angemeldet;
  el.abmelden.hidden = !angemeldet;
  el.abgleichen.disabled = st.zustand === "laeuft";
}

el.anmelden.addEventListener("click", () => void senden({ typ: "anmelden" }));
el.abgleichen.addEventListener("click", () => void senden({ typ: "abgleichen" }));
el.abmelden.addEventListener("click", () => {
  if (confirm("Abmelden? Die Lesezeichen bleiben in diesem Browser, werden aber nicht mehr abgeglichen.")) {
    void senden({ typ: "abmelden" });
  }
});
el.frageJa.addEventListener("click", () => {
  if (!aktuelleFrage) return;
  const a: Antworten = aktuelleFrage.art === "erster" ? { erster: true } : { loeschen: "ausfuehren" };
  void senden({ typ: "antwort", antworten: a });
});
el.frageNein.addEventListener("click", () => {
  if (aktuelleFrage?.art === "loeschen") void senden({ typ: "antwort", antworten: { loeschen: "wiederherstellen" } });
  else window.close();
});
el.nameSpeichern.addEventListener("click", () => {
  void senden({ typ: "name", name: el.name.value.trim() }).then(() => {
    zeigeMeldung("Gespeichert. Der Name gilt ab der nächsten Anmeldung.");
  });
});

ext.storage.onChanged.addListener((aenderungen, bereich) => {
  const s = aenderungen[SCHLUESSEL.status];
  if (bereich === "local" && s) zeigen(s.newValue as Status | undefined);
});

void (async () => {
  const r = await ext.storage.local.get([SCHLUESSEL.status, SCHLUESSEL.geraetName]);
  zeigen(r[SCHLUESSEL.status] as Status | undefined);
  el.name.value = (r[SCHLUESSEL.geraetName] as string | undefined) ?? "";
})();
