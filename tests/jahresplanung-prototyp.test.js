const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const ui = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
const start = html.indexOf("let jpWochenStart =");
const end = html.indexOf("</script>", start);
assert.ok(start !== -1 && end !== -1);
const context = vm.createContext({});
vm.runInContext(html.slice(start, end), context);

test("Die Jahresplanung verwendet ausschließlich die produktiven Renderer", () => {
  assert.match(ui, /^function jpSequenzRendern\(\)/m);
  assert.match(ui, /^function jpStundenplanRendern\(\)/m);
  assert.doesNotMatch(html, /^function jpSequenzRendern\(\)/m);
  assert.doesNotMatch(html, /^function jpStundenplanRendern\(\)/m);
  assert.doesNotMatch(html, /^function jpLegacy/m);
  assert.doesNotMatch(html, /const jpStunden = \[/);
  const uiContext = vm.createContext({});
  vm.runInContext(ui, uiContext);
  assert.equal(typeof uiContext.jpUnterrichtsRasterRendern, "function");
  assert.equal(typeof uiContext.jpSequenzNeuSpeichern, "function");
});

test("Schuljahrbeginn und ISO-Kalenderwochen werden korrekt berechnet", () => {
  context.aktivesSchuljahr = "2026/27";
  assert.equal(context.jpAnfangsjahr(), 2026);
  context.aktivesSchuljahr = "2026/2027";
  assert.equal(context.jpAnfangsjahr(), 2026);
  context.aktivesSchuljahr = "2026/30";
  assert.equal(context.jpAnfangsjahr(), null);
  assert.equal(context.jpKalenderwoche(new Date(Date.UTC(2026, 11, 28))), 53);
  assert.equal(context.jpKalenderwoche(new Date(Date.UTC(2027, 0, 4))), 1);
});

test("Der ICS-Import ist nur in der Jahresübersicht sichtbar", () => {
  const elemente = new Map();
  for (const id of ["jp-ics-import", "jp-nav-jahr", "jp-nav-sequenz", "jp-nav-stundenplan",
    "jp-inhalt-jahr", "jp-inhalt-sequenz", "jp-inhalt-stundenplan"]) {
    elemente.set(id, { hidden: false, classList: { toggle() {} }, setAttribute() {} });
  }
  context.document = { getElementById: (id) => elemente.get(id) };
  context.jahresplanungAnsicht("sequenz");
  assert.equal(elemente.get("jp-ics-import").hidden, true);
  context.jahresplanungAnsicht("stundenplan");
  assert.equal(elemente.get("jp-ics-import").hidden, true);
  context.jahresplanungAnsicht("jahr");
  assert.equal(elemente.get("jp-ics-import").hidden, false);
});

test("Wochenstundendialog und Termindialog sind getrennte Overlays", () => {
  assert.match(html, /<button[^>]*id="jp-status-zurueck"[^>]*>[^<]*<\/button>\s*<\/div>\s*<\/div>\s*<div class="modal-overlay" id="jp-wochenstunde-overlay"/);
  assert.match(html, /<div class="jp-status-verlegung">[\s\S]*?<\/div>\s*<\/fieldset>\s*<button[^>]*id="jp-status-zurueck"/);
});

test("Sequenzbearbeitung ist nur in der Unterrichtsstundenansicht sichtbar", () => {
  const elemente = Object.fromEntries(["jp-stundenansicht", "jp-wochenansicht", "jp-sequenz-aktionen", "jp-sequenz-details"]
    .map((id) => [id, { hidden: false }]));
  const sandbox = vm.createContext({ document: { getElementById: (id) => elemente[id] } });
  vm.runInContext(ui, sandbox);
  sandbox.jpTabellenAnsicht("wochen");
  assert.equal(elemente["jp-stundenansicht"].hidden, true);
  assert.equal(elemente["jp-wochenansicht"].hidden, false);
  assert.equal(elemente["jp-sequenz-details"].hidden, true);
  assert.equal(elemente["jp-sequenz-aktionen"].hidden, true);
  sandbox.jpTabellenAnsicht("stunden");
  assert.equal(elemente["jp-sequenz-details"].hidden, false);
  assert.equal(elemente["jp-sequenz-aktionen"].hidden, false);
});

test("Unterrichtskarte öffnet die Sequenz auch nach der Wochenansicht", () => {
  const elemente = Object.fromEntries(["jp-klasse-auswahl", "jp-fach-auswahl", "jp-sequenz-auswahl"]
    .map((id) => [id, { value: "" }]));
  const aufrufe = [];
  const sandbox = vm.createContext({
    document: { getElementById: (id) => elemente[id], querySelectorAll: () => [] },
    jahresplanungAnsicht: (ansicht) => aufrufe.push(ansicht)
  });
  vm.runInContext(ui, sandbox);
  sandbox.jpTabellenAnsicht = (ansicht) => aufrufe.push(ansicht);
  sandbox.jpAuswahlGeaendert = () => {};
  sandbox.jpFaecherNeuRendern = () => {};
  sandbox.jpSequenzWahlGeaendert = () => {};
  sandbox.jpUnterrichtOeffnen({ klasseId: "k", fachId: "f" }, { sequenzId: "s", stundeId: "h" });
  assert.deepEqual(aufrufe, ["stunden", "sequenz"]);
  assert.equal(elemente["jp-sequenz-auswahl"].value, "s");
});

test("Vorlagenimport erhält Terminanker und Stunden-IDs und lehnt andere Stundenzahlen ab", () => {
  const sequenz = { id: "s", fachId: "f", startPosition: 7, startDatum: "2027-01-21", stunden: [{ id: "h1" }, { id: "h2" }] };
  const meldungen = [];
  const sandbox = vm.createContext({
    confirm: () => true, speichern: () => {}, hinweis: (text) => meldungen.push(text),
    FileReader: class {
      readAsText(file) { this.result = file.text; this.onload(); }
    }
  });
  vm.runInContext(ui, sandbox);
  sandbox.jpAuswahlKlasse = () => ({ id: "k" });
  sandbox.jpAuswahlFach = () => ({ id: "f" });
  sandbox.jpAuswahlSequenz = () => sequenz;
  sandbox.jpFaecherNeuRendern = () => {};
  sandbox.jpRendern = () => {};
  const vorlage = (anzahl) => JSON.stringify({ typ: "skriptorium-sequenzvorlage", version: 1,
    sequenz: { titel: "Europa", lernbereich: "Geschichte", stunden: Array.from({ length: anzahl }, () => ({ thema: "Thema", tags: [] })) } });
  sandbox.jpSequenzVorlageImportieren({ target: { files: [{ text: vorlage(2) }], value: "x" } });
  assert.equal(sequenz.startPosition, 7);
  assert.deepEqual(Array.from(sequenz.stunden, (x) => x.id), ["h1", "h2"]);
  assert.equal(sequenz.stunden[0].thema, "Thema");
  sandbox.jpSequenzVorlageImportieren({ target: { files: [{ text: vorlage(1) }], value: "x" } });
  assert.match(meldungen[0], /gleich viele Stunden/);
  assert.equal(sequenz.stunden.length, 2);
});
