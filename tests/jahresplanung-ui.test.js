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

test("Jahresübersichts-PDF enthält Unterrichtsthemen", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpJahresuebersichtPdfDrucken()");
  const end = code.indexOf("\nasync function jpSequenzPdfDrucken()", start);
  assert.ok(start >= 0 && end > start);
  const texte = [];
  const plan = {
    zeiten: [{ von: "08:00" }],
    versionen: [{ abDatum: "2026-08-01", slots: [
      { id: "mo", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "f" }
    ] }],
    ausnahmen: [], ereignisse: [], aWocheStart: "2026-08-03"
  };
  const klasse = {
    id: "k", name: "8a", schuljahr: "2026/27", stufe: "sek1",
    faecher: [{ id: "f", name: "Biologie" }],
    sequenzplaene: [{ id: "s", fachId: "f", titel: "Wald", stunden: [{ id: "h", thema: "Nahrungsnetze" }] }]
  };
  const context = vm.createContext({
    jpPlan: plan, klassen: [klasse], jpFerien: [], aktivesSchuljahr: "2026/27",
    jpHeute: () => "2026-08-01",
    SkriptJahresplanung: require("../public/jahresplanung.js"),
    PDF_RAND_MM: 18, PDF_UNTEN: 270,
    pdfDokument: () => ({}), pdfSeiteNeu: () => {},
    pdfText: (_d, _x, _y, text, _size, fett) => texte.push({ text, fett }),
    pdfLinie: () => {}, pdfUmbruch: (text) => [text],
    pdfBauen: async () => "pdf", pdfOeffnen: () => {}
  });
  vm.runInContext(code.slice(start, end), context);
  await context.jpJahresuebersichtPdfDrucken();
  assert.ok(texte.some((x) => x.text.includes("Nahrungsnetze") && x.fett));
});

test("Druck ohne Sequenzauswahl fragt nach der Jahresübersicht", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpSequenzDruckAuswahl()");
  const end = code.indexOf("\nasync function jpJahresuebersichtPdfDrucken()", start);
  assert.ok(start >= 0 && end > start);
  let gedruckt = false;
  const context = vm.createContext({
    jpAuswahlKlasse: () => null, jpAuswahlSequenz: () => null,
    confirm: (text) => text.includes("gesamte Jahresübersicht"),
    jpJahresuebersichtPdfDrucken: async () => { gedruckt = true; }
  });
  vm.runInContext(code.slice(start, end), context);
  await context.jpSequenzDruckAuswahl();
  assert.equal(gedruckt, true);
});

test("Tag-Suche filtert Stundenraster, Sequenzliste und Schulwochentabelle", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStundenTagsFiltern(");
  const end = code.indexOf("\nfunction jpRasterStatusOeffnen(", start);
  assert.ok(start >= 0 && end > start);
  const zeilen = [
    { dataset: { tags: "ökologie 🌲" }, hidden: false },
    { dataset: { tags: "exkursion 🧭" }, hidden: false }
  ];
  const context = vm.createContext({
    jpTagSuche: "",
    document: { querySelectorAll: (selector) => {
      assert.match(selector, /#jp-unterrichtsraster/);
      assert.match(selector, /#jp-sequenzzeilen/);
      assert.match(selector, /#jp-wochentabelle/);
      return zeilen;
    } }
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpStundenTagsFiltern("Ökologie");
  assert.deepEqual(zeilen.map((x) => x.hidden), [false, true]);
});

test("Vergangene freie Tage können nicht nachträglich verändert werden", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const context = vm.createContext({ SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27" });
  vm.runInContext(code, context);
  context.jpHeute = () => "2026-09-10";
  const vorher = { start: "2026-09-09", ende: "2026-09-11", art: "freier-tag" };
  assert.equal(context.jpEreignisAendertVergangenheit(vorher, { ...vorher, titel: "Neuer Titel" }), false);
  assert.equal(context.jpEreignisAendertVergangenheit(vorher, { ...vorher, stufe: "sek1" }), true);
  assert.equal(context.jpEreignisAendertVergangenheit(vorher, null), true);
  assert.equal(context.jpEreignisAendertVergangenheit(null, { ...vorher, start: "2026-09-10" }), false);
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

test("Bearbeitete freie Stunde wird ohne neue Kennung einer Sequenz zugeordnet", () => {
    const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
    const planung = require("../public/jahresplanung.js");
    const klasse = { id: "k", name: "8a", schuljahr: "2026/27", stufe: "sek1",
      faecher: [{ id: "f", name: "Deutsch" }], sequenzplaene: [] };
    const fach = klasse.faecher[0];
    const plan = { zeiten: [{ von: "08:00" }], versionen: [{ abDatum: "2026-08-01",
      slots: [{ id: "slot", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "f" }] }],
      ausnahmen: [], ereignisse: [] };
    const elemente = {
      "jp-sequenz-neu-fehler": { textContent: "" },
      "jp-sequenz-neu-name": { value: "Einstieg" },
      "jp-sequenz-neu-farbe": { value: "#dbe5f4" },
      "jp-sequenz-auswahl": { value: "" }
    };
    const ctx = vm.createContext({ SkriptJahresplanung: planung, document: { getElementById: (id) => elemente[id] },
      aktivesSchuljahr: "2026/27", jpFerien: [], klassen: [klasse], speichern: () => {}, setTimeout,
      hinweis: (text) => { throw new Error(text); } });
    vm.runInContext(code, ctx);
    ctx.jpPlan = plan;
    ctx.jpHeute = () => "2026-08-01";
    ctx.jpId = (() => { let n = 0; return () => "neu-" + ++n; })();
    ctx.jpRendern = () => {};
    ctx.jpSequenzNeuSchliessen = () => {};
    ctx.jpFaecherNeuRendern = () => {};
    ctx.jpSequenzWahlGeaendert = () => {};
    ctx.jpAuswahlKlasse = () => klasse;
    ctx.jpAuswahlFach = () => fach;
    ctx.jpBerechneterPlan = planung.berechneStunden(plan, [klasse], "2026/27", [], ctx.jpHeute());
    const slot = planung.unterrichtsRaster(plan, "2026/27", [], "k", "f", ctx.jpBerechneterPlan)[0];
    ctx.jpRasterFeldAendern(klasse, fach, slot, "thema", "Gedicht");
    const id = klasse.unzugeordneteStunden[0].id;
    ctx.jpBerechneterPlan = planung.berechneStunden(plan, [klasse], "2026/27", [], ctx.jpHeute());
    ctx.jpRasterAuswahl.add("2026-08-03|1");
    ctx.jpSequenzNeuSpeichern({ preventDefault() {} });
    assert.equal(elemente["jp-sequenz-neu-fehler"].textContent, "");
    assert.equal(klasse.unzugeordneteStunden.length, 0);
    assert.equal(klasse.sequenzplaene[0].stunden[0].id, id);
    assert.equal(klasse.sequenzplaene[0].stunden[0].thema, "Gedicht");

    ctx.jpBerechneterPlan = planung.berechneStunden(plan, [klasse], "2026/27", [], ctx.jpHeute());
    const naechste = planung.unterrichtsRaster(plan, "2026/27", [], "k", "f", ctx.jpBerechneterPlan)
      .find((x) => x.datum === "2026-08-10");
    ctx.jpRasterFeldAendern(klasse, fach, naechste, "thema", "Fortsetzung");
    const weitereId = klasse.unzugeordneteStunden[0].id;
    plan.ausnahmen.push({ id: "ausfall", stundeId: weitereId, typ: "ausfall", vonDatum: "2026-08-10" });
    ctx.jpBerechneterPlan = planung.berechneStunden(plan, [klasse], "2026/27", [], ctx.jpHeute());
    ctx.jpRasterAuswahl.add("2026-08-17|1");
    elemente["jp-sequenz-neu-name"].value = "Fortsetzung";
    ctx.jpSequenzNeuSpeichern({ preventDefault() {} });
    const nachher = planung.berechneStunden(plan, [klasse], "2026/27", [], ctx.jpHeute()).stunden.find((x) => x.stundeId === weitereId);
    assert.equal(elemente["jp-sequenz-neu-fehler"].textContent, "");
    assert.equal(nachher.basisDatum, "2026-08-10");
    assert.equal(nachher.datum, "2026-08-17");
    assert.equal(nachher.konflikt, "");
});
