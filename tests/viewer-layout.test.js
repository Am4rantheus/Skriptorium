const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/eb-viewer.html"), "utf8");
function section(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, "Abschnitt nicht gefunden");
  return html.slice(a, b);
}

test("Kriterienanalyse zeigt im Viewer und in der Notentabelle Klartext statt Formatierungsmarker", () => {
  const index = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const kriterium = "**Fett** und *kursiv* sowie __unterstrichen__";
  const eb = { meta: {}, gesamtMax: 2, blocks: [{ rows: [{ id: "r", err: 2, text: kriterium }] }] };
  const eintrag = { werte: { r: 1 } };
  for (const viewer of [false, true]) {
    const elemente = {
      "auswertung-inhalt": { innerHTML: "" }, "auswertung-filter": { innerHTML: "" },
      "auswertung-titel": { textContent: "" }, "auswertung-darstellung": { value: "tabelle" }
    };
    const ctx = vm.createContext({
      EB: eb, auswertungEB: eb, auswertungKlasse: "", auswertungSichtbarSchueler: new Set(["s"]),
      document: { getElementById: (id) => elemente[id] }, esc: (x) => String(x),
      bearbeiteteEintraege: () => [eintrag], auswertungSchuelerGruppen: () => [],
      auswertungSchuelerSchluessel: () => "s", eintragProzent: () => 50, eintragErgebnisLabel: () => "Note",
      auswertungBearbeitet: () => [eintrag], auswertungProzent: () => 50, auswertungLabel: () => "Note"
    });
    const source = viewer
      ? section("function renderAuswertung()", "// CSV-Export der Auswertung") +
        section("function markupSegmente(", "// Bildschirmdarstellung:")
      : index.slice(index.indexOf("function auswertungRendern()"), index.indexOf("// CSV-Export der Overlay-Auswertung"));
    vm.runInContext(source, ctx);
    for (const modus of ["tabelle", "diagramm"]) {
      elemente["auswertung-darstellung"].value = modus;
      ctx[viewer ? "renderAuswertung" : "auswertungRendern"]();
      assert.match(elemente["auswertung-inhalt"].innerHTML, /Fett und kursiv sowie/);
      assert.match(elemente["auswertung-inhalt"].innerHTML, /unterstrichen/);
      assert.doesNotMatch(elemente["auswertung-inhalt"].innerHTML, /\*\*|__|\*kursiv/);
    }
  }
});

test("Klasse wird nur bei eindeutiger Zuordnung automatisch gewählt", () => {
  const context = vm.createContext({ ALLE_KLASSEN: [{ name: "9a", jahrgang: "9" }, { name: "8a", jahrgang: "8" }] });
  vm.runInContext(section("function jahrgangVonKlasse(", "async function ladeEBListe("), context);
  assert.equal(context.eindeutigeKlasseFuerEB({ stufe: "9" }), "9a");
  assert.equal(context.eindeutigeKlasseFuerEB({ klasse: "8a", stufe: "9" }), "8a");
  assert.equal(context.eindeutigeKlasseFuerEB({}), "");
  context.ALLE_KLASSEN.push({ name: "9b", jahrgang: "9" });
  assert.equal(context.eindeutigeKlasseFuerEB({ stufe: "9" }), "");
});

test("Öffnen eines Erwartungsbilds übernimmt die eindeutige Klasse in Auswahl und Korrekturen", async () => {
  const auswahl = { value: "" };
  let korrekturKlasse = "";
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", jahrgang: "9" }], AKTIVE_KLASSE: "", autoSpeicherTimer: null,
    offenerSchueler: null, geladenId: null, liste: [], EB: {},
    document: { getElementById: () => auswahl },
    fetch: async () => ({ ok: true, json: async () => ({ id: "eb", stufe: "9", blocks: [] }) }),
    validiereEB: () => [], normalisiereEB() {}, autoSpeichernJetzt() {}, ebSetzen() {},
    ladeKorrekturenVonServer: async () => { korrekturKlasse = context.AKTIVE_KLASSE; },
    vorlagenFuerKlasse: async () => {}, pruefeAufgabe: async () => {}, oeffneAusUrlParametern: async () => {},
    fuelleEBWahl() {}, updateHinweis() {},
  });
  vm.runInContext(section("function jahrgangVonKlasse(", "async function ladeEBListe(") +
    section("async function ladeEBVonServer(", "// Korrekturvorlagen automatisch"), context);
  await context.ladeEBVonServer("eb");
  assert.equal(context.AKTIVE_KLASSE, "9a");
  assert.equal(auswahl.value, "9a");
  assert.equal(korrekturKlasse, "9a");
});

test("Notenübersicht zeigt Fachleistungen und öffnet die gewählte Person eindeutig", async () => {
  const klasse = { id: "k", name: "9a", typ: "klasse", stufe: "sek1", schueler: [{ id: "s", name: "Anna" }, { id: "s2", name: "Anna" }], faecher: [{ id: "f", name: "Geschichte", kategorien: [{ id: "kat", gewicht: 100 }] }] };
  const noten = { tabellen: {
    "k|f": { leistungen: [{ id: "a", bezeichnung: "Arbeit 1", kategorieId: "kat", halbjahr: 1 }, { id: "b", bezeichnung: "Arbeit 2", kategorieId: "kat", halbjahr: 2, farbe: "blau" }], werte: { s: { a: "1", b: "3" } }, halbjahre: { s: { hj1: "2", hj2: "4" } } },
    "k|anderes": { leistungen: [{ bezeichnung: "Anderes Fach" }] },
  } };
  const buttons = ["s", "s2"].map((sid) => ({
    dataset: { sid },
    addEventListener(event, callback) { if (event === "click") this.onclick = callback; },
  }));
  const container = { innerHTML: "", querySelectorAll: () => buttons };
  const context = vm.createContext({
    ALLE_KLASSEN: [klasse], ALLE_EBS: [{ id: "eb", fach: "Geschichte" }], EB_ID_AKTUELL: "eb", AKTIVE_KLASSE: "9a", offenerSchueler: { id: "s" }, meta: { name: "Anna" },
    document: { getElementById: () => container },
    fetch: async () => ({ ok: true, json: async () => noten }), esc: (s) => String(s),
  });
  vm.runInContext(section("function ntsParseNote(", "// Notenübersicht aktuell halten:"), context);
  let geoeffnet;
  context.schuelerOeffnen = (s) => { geoeffnet = s; };
  await context.renderNotenSidebar();
  assert.match(container.innerHTML, /Ø HJ 1/);
  assert.match(container.innerHTML, /Ø HJ 2/);
  assert.match(container.innerHTML, /Tend\./);
  assert.match(container.innerHTML, /1,00.*3,00.*▼/s);
  assert.match(container.innerHTML, /Arbeit 1.*Arbeit 2/s);
  assert.match(container.innerHTML, /<th style="background-color:#8fb2d9">Arbeit 2<\/th>/);
  assert.match(container.innerHTML, /background-color:#dbe5f4/);
  assert.doesNotMatch(container.innerHTML, /Note HJ|Ø Jahr|Anderes Fach/);
  assert.equal((container.innerHTML.match(/class="nts-aktiv"/g) || []).length, 1);
  assert.match(container.innerHTML, /data-sid="s" aria-current="true"/);
  buttons[1].onclick();
  assert.equal(geoeffnet, klasse.schueler[1]);
});

test("PDF bricht lange Aufgabenüberschriften innerhalb der Tabellenbreite um", () => {
  const header = "Aufgabe: " + ("WWWWWW breite Aufgabenstellung für das Erwartungsbild ").repeat(5);
  const context = vm.createContext({
    EB: { gesamtMax: 1, blocks: [{ header, rows: [{ id: "r", err: 1, text: "Kriterium" }] }] },
    EB_DATEI: "Test", mode: "sek1", meta: { titel: "Test" }, werte: { r: 1 }, marks: {}, worturteil: "Urteil", schreibDatum: "",
    unit: () => "Punkte", sumAll: () => 1, sumBlock: () => 1, noteMitTendenz: () => "1",
    druckDatum: () => "", blockDisplayRows: (b) => b.rows, istZA: () => false, zeilenText: (r) => r.text,
  });
  vm.runInContext(section("function markupSegmente(", "// Guard: Aktionen"), context);
  vm.runInContext(section("function pdfEsc(", "// Baut aus Seiteninhaltsströmen"), context);
  const lines = Array.from(context.pdfUmbruch(header, Math.floor(505 / 9.5)));
  assert.ok(lines.length > 1);
  assert.equal(lines.join(" ").trim(), header.trim());
  const stream = context.korrekturPdfStrom();
  for (const line of lines) {
    assert.ok(line.length * 9.5 <= 505);
    assert.ok(stream.includes("(" + context.pdfEsc(line) + ") Tj"));
  }
  assert.match(stream, /\(Max\. Punkte\) Tj/);
  assert.doesNotMatch(stream, /Gegebene|Erreichbare/);
  context.mode = "sek2";
  context.unit = () => "BE";
  context.ergebnisAusProzent = () => 12;
  context.SCHLUESSEL_SEK2 = [];
  assert.match(context.korrekturPdfStrom(), /\(Max\. BE\) Tj/);
});

test("PDF setzt Worturteile absatzweise im Blocksatz und verbindet die Kopfzellen", () => {
  const context = vm.createContext({
    EB: { gesamtMax: 1, blocks: [] }, EB_DATEI: "Test", mode: "sek1",
    meta: { titel: "Test", name: "Anna" }, werte: {}, marks: {},
    worturteil: ("Worturteil mit breiten Wörtern und vielen weiteren Worten. ").repeat(4) + "\nLetzter Absatz.",
    schreibDatum: "2026-12-29", unit: () => "Punkte", sumAll: () => 0,
    noteMitTendenz: () => "1", druckDatum: () => "29.12.2026",
  });
  vm.runInContext(section("function pdfEsc(", "// Baut aus Seiteninhaltsströmen"), context);
  const zeilen = Array.from(context.pdfWorturteilZeilen(context.worturteil, 501, 9.5));
  assert.ok(zeilen.length > 2);
  assert.equal(zeilen.at(-2).blocksatz, false);
  assert.equal(zeilen.at(-1).inhalt, "Letzter Absatz.");
  assert.equal(zeilen.at(-1).blocksatz, false);
  assert.ok(zeilen.every((z) => context.pdfHelveticaBreite(z.inhalt, 9.5) <= 501));
  const stream = context.korrekturPdfStrom();
  for (const z of zeilen.filter((line) => line.blocksatz && line.inhalt.includes(" "))) {
    const match = stream.match(new RegExp("([\\d.]+) Tw \\(" + context.pdfEsc(z.inhalt).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\) Tj 0 Tw"));
    assert.ok(match, "Blocksatz-Abstand fehlt");
    const end = context.pdfHelveticaBreite(z.inhalt, 9.5) + Number(match[1]) * (z.inhalt.match(/ /g) || []).length;
    assert.ok(Math.abs(end - 501) < 0.02);
  }
  assert.match(stream, /40\.0 [\d.]+ 257\.5 20\.0 re S/);
  assert.match(stream, /297\.5 [\d.]+ 257\.5 20\.0 re S/);
  assert.doesNotMatch(stream, /(?:40\.0|112\.0|297\.5|369\.5) [\d.]+ (?:72\.0|185\.5) 20\.0 re S/);
  const lang = "W".repeat(150);
  const umbruch = Array.from(context.pdfWorturteilZeilen(lang, 100, 9.5));
  assert.equal(umbruch.map((z) => z.inhalt).join(""), lang);
  assert.ok(umbruch.every((z) => context.pdfHelveticaBreite(z.inhalt, 9.5) <= 100));
});
