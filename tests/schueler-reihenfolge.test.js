const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
function section(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a !== -1 && b !== -1, "Funktionen nicht gefunden");
  return html.slice(a, b);
}
const code = section("function nachnameVon(", "// Zwischenablage-Format") +
  section("function schuelerVerschieben(", "let schuelerDrag = null;");

function setup() {
  const klasse = { id: "klasse", schueler: [
    { id: "a", name: "Anna A" }, { id: "b", name: "Bernd B" }, { id: "c", name: "Clara C" },
  ] };
  const noten = { tabellen: {
    "klasse|fach": { sortierung: { art: "hj1", richtung: "ab" }, werte: { a: { l: "1" }, b: { l: "2" }, c: { l: "3" } }, leistungen: [{ id: "l", ebId: "eb" }] },
    "andere|fach": { sortierung: { art: "hj1", richtung: "auf" } },
  } };
  const document = {
    getElementById() { return { hidden: true }; },
    querySelectorAll() { return []; },
  };
  let gespeichert = null;
  const context = vm.createContext({
    klasseById: (id) => id === klasse.id ? klasse : null, noten, document,
    klassenUebersicht() {}, notenAnzeigen() {}, hinweis() { context.schuelerLetzteVerschiebung = null; },
    schuelerLetzteVerschiebung: null,
    speichern: () => { gespeichert = JSON.parse(JSON.stringify(klasse)); },
  });
  vm.runInContext(code, context);
  return { klasse, noten, context, gespeichert: () => gespeichert };
}

test("Verschieben erhält Noten und Erwartungsbild-Verweise und speichert die Klassenreihenfolge", () => {
  const { klasse, noten, context, gespeichert } = setup();
  assert.equal(context.schuelerVerschieben("klasse", "a", "c", true), true);
  assert.deepEqual(klasse.schueler.map((s) => s.id), ["b", "c", "a"]);
  assert.equal(klasse.schuelerReihenfolgeManuell, true);
  assert.deepEqual(noten.tabellen["klasse|fach"].werte, { a: { l: "1" }, b: { l: "2" }, c: { l: "3" } });
  assert.equal(noten.tabellen["klasse|fach"].leistungen[0].ebId, "eb");
  assert.equal(noten.tabellen["klasse|fach"].sortierung, null);
  assert.deepEqual(noten.tabellen["andere|fach"].sortierung, { art: "hj1", richtung: "auf" });
  const geladen = gespeichert();
  context.sortiereSchueler(geladen);
  assert.deepEqual(geladen.schueler.map((s) => s.id), ["b", "c", "a"]);
  geladen.schueler.push({ id: "d", name: "Dora A" });
  context.sortiereSchueler(geladen);
  assert.deepEqual(geladen.schueler.map((s) => s.id), ["b", "c", "a", "d"]);
});

test("Verschieben vor und nach einem Ziel sowie ungültige oder unveränderte Positionen", () => {
  const { klasse, context, gespeichert } = setup();
  assert.equal(context.schuelerVerschieben("klasse", "a", "b", false), false);
  assert.equal(context.schuelerVerschieben("klasse", "a", "fehlend", true), false);
  assert.equal(context.schuelerVerschieben("andere", "a", "b", true), false);
  assert.equal(gespeichert(), null);
  assert.equal(context.schuelerVerschieben("klasse", "c", "a", false), true);
  assert.deepEqual(klasse.schueler.map((s) => s.id), ["c", "a", "b"]);
  assert.equal(context.schuelerVerschieben("klasse", "c", "a", true), true);
  assert.deepEqual(klasse.schueler.map((s) => s.id), ["a", "c", "b"]);
});

test("Unveränderte Klassen behalten die bisherige alphabetische beziehungsweise klassische Sortierung", () => {
  const { context } = setup();
  const alphabetisch = { schueler: [{ name: "Zoe Z" }, { name: "Anna A" }] };
  context.sortiereSchueler(alphabetisch);
  assert.deepEqual(alphabetisch.schueler.map((s) => s.name), ["Anna A", "Zoe Z"]);
  const klassisch = { klassisch: true, schueler: [{ name: "Zoe Z" }, { name: "Anna A" }] };
  context.sortiereSchueler(klassisch);
  assert.deepEqual(klassisch.schueler.map((s) => s.name), ["Zoe Z", "Anna A"]);
});

test("Rückgängig stellt Reihenfolge, Sortierung und manuelle Sortiermarkierung wieder her", () => {
  const { klasse, noten, context } = setup();
  assert.equal(context.schuelerVerschieben("klasse", "a", "c", true), true);
  context.schuelerVerschiebungRueckgaengig();
  assert.deepEqual(klasse.schueler.map((s) => s.id), ["a", "b", "c"]);
  assert.equal(klasse.schuelerReihenfolgeManuell, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(noten.tabellen["klasse|fach"].sortierung)), { art: "hj1", richtung: "ab" });
  assert.deepEqual(noten.tabellen["klasse|fach"].werte, { a: { l: "1" }, b: { l: "2" }, c: { l: "3" } });
});
