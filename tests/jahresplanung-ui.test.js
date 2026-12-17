const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("ICS-Import speichert Ereignisse im Format der Jahresplanung", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpIcsImportieren(event)");
  const end = code.indexOf("\nfunction jpEreignisseRendern()", start);
  assert.ok(start >= 0 && end > start);
  let gespeichert = false;
  const plan = { ereignisse: [] };
  class FileReader {
    readAsText(file) { this.result = file.text; this.onload(); }
  }
  const context = vm.createContext({
    FileReader, jpPlan: plan, jpId: () => "event",
    jpPlanSpeichern: () => { gespeichert = true; }, hinweis: () => {},
    aktivesSchuljahr: "2026/27",
    SkriptJahresplanung: require("../public/jahresplanung.js")
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpIcsImportieren({ target: { value: "kalender.ics", files: [{
    size: 100, text: "BEGIN:VEVENT\nDTSTART;VALUE=DATE:20260909\nDTEND;VALUE=DATE:20260911\nSUMMARY:Zeugnistage\nEND:VEVENT"
  }] } });
  assert.equal(gespeichert, true);
  assert.equal(plan.ereignisse[0].ende, "2026-09-10");
  assert.deepEqual(require("../public/jahresplanung.js").planValidieren({
    zeiten: [], versionen: [], ausnahmen: [], ereignisse: plan.ereignisse
  }, "2026/27"), []);
});

test("Sequenzplan-PDF initialisiert die erste Seite vor der Ausgabe", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpSequenzPdfDrucken()");
  const end = code.indexOf("\nfunction jpRenderKalender()", start);
  assert.ok(start >= 0 && end > start);
  let ausgegeben = false;
  const context = vm.createContext({
    jpAuswahlKlasse: () => ({ name: "8a" }),
    jpAuswahlFach: () => ({ name: "Geschichte" }),
    jpAuswahlSequenz: () => ({ id: "s", titel: "Europa", stunden: [] }),
    jpBerechneterPlan: { stunden: [] },
    aktivesSchuljahr: "2026/27",
    pdfDokument: () => ({ ops: null }),
    pdfSeiteNeu: (d) => { d.ops = []; },
    pdfText: (d, ...args) => { d.ops.push(args); },
    pdfLinie: (d) => { d.ops.push("linie"); },
    pdfBauen: async (d) => d.ops,
    pdfOeffnen: (ops) => { assert.ok(ops.length); ausgegeben = true; }
  });
  vm.runInContext(code.slice(start, end), context);
  await context.jpSequenzPdfDrucken();
  assert.equal(ausgegeben, true);
});

test("Neue Zeitfenster verändern alte Versionen ohne eigene Zeiten nicht", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpPlanVersionSpeichern()");
  const end = code.indexOf("\nasync function jpPlanSofortSpeichern()", start);
  assert.ok(start >= 0 && end > start);
  const context = vm.createContext({
    document: { getElementById: () => ({ value: "2026-09-10" }) },
    jpHeute: () => "2026-09-01",
    jpPlan: { zeiten: [{ von: "08:00", bis: "08:45" }], versionen: [{ abDatum: "2026-08-01", slots: [] }] },
    jpPlanEntwurf: { zeiten: [{ von: "09:00", bis: "09:45" }], slots: [] },
    aktivesSchuljahr: "2026/27",
    SkriptJahresplanung: { planValidieren: () => [] },
    jpPlanSofortSpeichern: async () => true,
    jpZeitenSchliessen: () => {},
    hinweis: (message) => { throw new Error(message); }
  });
  vm.runInContext(code.slice(start, end), context);
  await context.jpPlanVersionSpeichern();
  assert.equal(context.jpPlan.versionen[0].zeiten[0].von, "08:00");
  assert.equal(context.jpPlan.versionen[1].zeiten[0].von, "09:00");
});
