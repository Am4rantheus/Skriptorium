const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("Jahresplanung speichert erfolgreich und meldet Darstellungsfehler getrennt", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const status = { textContent: "" };
  const meldungen = [];
  const requests = [];
  const context = vm.createContext({
    aktivesSchuljahr: "2026/27", speicherAusstehend: false,
    document: { getElementById: () => status },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => ({ ok: true }) };
    },
    hinweis: (text) => meldungen.push(text)
  });
  vm.runInContext(code, context);
  context.jpPlan = { versionen: [], kalenderVersionen: [{ abDatum: "2026-08-01", eintraege: [] }] };
  context.jpGeladenesSchuljahr = "2026/27";
  context.jpAusgewaehlteWoche = 1;
  context.jpWochenRendern = () => {};
  context.jahresplanungWocheWaehlen = () => {};
  assert.equal(await context.jpPlanSpeichern(), true);
  assert.match(status.textContent, /^Jahresplanung gespeichert:/);
  assert.deepEqual(JSON.parse(requests[0].options.body), context.jpPlan);
  context.jpWochenRendern = () => { throw new Error("Ansicht defekt"); };
  assert.equal(await context.jpPlanSpeichern(), true);
  assert.match(meldungen.at(-1), /gespeichert, aber die Anzeige.*Ansicht defekt/);
  assert.equal(requests.length, 2);
});

test("Abgerufener Ferienkalender wird gespeichert und in der Jahresplanung übernommen", async () => {
  const ui = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const start = html.indexOf("async function jahresplanungKalenderLaden()");
  const end = html.indexOf("\n</script>", start);
  assert.ok(start >= 0 && end > start);
  const kalender = [{ art: "ferien", name: "Sommerferien", start: "2026-07-20", ende: "2026-08-16" }];
  const elements = {
    "jp-bundesland": { value: "BY" }, "status": { textContent: "" },
    "jp-kalenderstatus": { textContent: "" }, "einstellungen-kalenderstatus": { textContent: "" }
  };
  let gespeichert;
  const context = vm.createContext({
    aktivesSchuljahr: "2026/27", jpFerien: [], jpKalenderGeneration: 0, jpAusgewaehlteWoche: 1, speicherAusstehend: false,
    SkriptJahresplanung: require("../public/jahresplanung.js"),
    document: { getElementById: (id) => elements[id] },
    fetch: async (url, options) => {
      if (url.startsWith("/api/ferien?")) return { ok: true, json: async () => ({ bundesland: "BY", jahr: 2026, eintraege: kalender }) };
      gespeichert = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true }) };
    },
    hinweis: (message) => { throw new Error(message); },
    jpAnfangsjahr: () => 2026,
    jpWochenAnkerAktualisieren: () => {}, jahresplanungWochenRendern: () => {},
    jahresplanungWocheWaehlen: () => {}, jpRendern: () => {},
    jpKalenderStatus: (text) => { elements["jp-kalenderstatus"].textContent = text; }
  });
  vm.runInContext(ui, context);
  vm.runInContext(html.slice(start, end), context);
  context.jpPlan = { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [], kalenderVersionen: [] };
  context.jpGeladenesSchuljahr = "2026/27";
  context.jpHeute = () => "2026-09-10";
  context.jpWochenRendern = () => {};
  context.jahresplanungWocheWaehlen = () => {};
  context.jahresplanungWochenRendern = () => {};
  context.jpRendern = () => {};
  await context.jahresplanungKalenderLaden();
  assert.equal(gespeichert.aWocheStart, "2026-08-17");
  assert.deepEqual(gespeichert.kalenderVersionen[0].eintraege, kalender);
  assert.equal(context.jpPlan.aWocheStart, "2026-08-17");
  assert.match(elements["jp-kalenderstatus"].textContent, /Ferienkalender gespeichert/);
});

test("Wochenübersicht übernimmt Tags aus allen Unterrichtsstunden in die Suche", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpWochenTabelleStundeAnhaengen(");
  const end = code.indexOf("\nfunction jpVerlegungsSlotsLaden(", start);
  assert.ok(start >= 0 && end > start);
  const row = { dataset: { tags: "" } };
  const zelle = { closest: () => row, appendChild() {} };
  const context = vm.createContext({
    document: { createElement: () => ({ appendChild() {} }) }
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpWochenTabelleStundeAnhaengen(zelle, { art: "unterricht", laufendeNummer: 1, stunde: { tags: ["Ökologie"] } });
  context.jpWochenTabelleStundeAnhaengen(zelle, { art: "unterricht", laufendeNummer: 2, stunde: { tags: ["🌲 Wald"] } });
  assert.match(row.dataset.tags, /ökologie/);
  assert.match(row.dataset.tags, /🌲 wald/);
});

test("Wochenstunde öffnet den Dialog, speichert Inhalte und schützt vergangene Stunden", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const elements = Object.fromEntries(["info", "thema", "lernziel", "material", "tags", "felder", "speichern", "freigeben", "termin", "overlay"]
    .map((name) => ["jp-wochenstunde-" + name, { value: "", classList: { add() {}, remove() {} } }]));
  const updates = [];
  const ctx = vm.createContext({ document: { getElementById: (id) => elements[id] } });
  vm.runInContext(code, ctx);
  ctx.jpHeute = () => "2026-10-10";
  ctx.jpRasterFeldAendern = (klasse, fach, eintrag, feld, wert) => {
    updates.push({ feld, wert, id: eintrag.stunde?.stundeId });
    return "neue-id";
  };
  const klasse = { id: "k" }, fach = { id: "f" };
  ctx.jpWochenstundeOeffnen(klasse, fach, { datum: "2026-10-12", slot: { slot: 1 }, stunde: null });
  elements["jp-wochenstunde-thema"].value = "Europa";
  elements["jp-wochenstunde-material"].value = "Karte";
  ctx.jpWochenstundeSpeichern({ preventDefault() {} });
  assert.deepEqual(updates.map((x) => [x.feld, x.wert, x.id]), [
    ["thema", "Europa", undefined], ["material", "Karte", "neue-id"]
  ]);
  ctx.jpWochenstundeOeffnen(klasse, fach, { datum: "2026-10-01", stunde: { stundeId: "h", thema: "Alt" } });
  assert.equal(elements["jp-wochenstunde-felder"].disabled, true);
  assert.equal(elements["jp-wochenstunde-termin"].hidden, true);
  ctx.jpWochenstundeSpeichern({ preventDefault() {} });
  assert.equal(updates.length, 2);
  ctx.jpWochenstundeFreigeben();
  elements["jp-wochenstunde-thema"].value = "Korrigiert";
  ctx.jpWochenstundeSpeichern({ preventDefault() {} });
  assert.equal(updates.at(-1).wert, "Korrigiert");
});

test("Die Wochenübersicht öffnet Unterrichtsinhalte und bestehende Terminausnahmen", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpWochenTabelleStundeAnhaengen(");
  const end = code.indexOf("\nfunction jpVerlegungsSlotsLaden(", start);
  const buttons = [];
  const ctx = vm.createContext({
    document: { createElement: () => {
      const el = { appendChild() {}, setAttribute() {}, addEventListener(type, cb) { this[type] = cb; } };
      buttons.push(el);
      return el;
    } },
    jpHeute: () => "2026-10-01",
    jpBerechneterPlan: { stunden: [{ klasseId: "k", fachId: "f", basisSlot: { slot: 1 }, ausnahme: { vonDatum: "2026-10-12" } }] }
  });
  vm.runInContext(code.slice(start, end), ctx);
  let geoeffnet;
  ctx.jpWochenstundeOeffnen = (k, f, eintrag) => { geoeffnet = eintrag; };
  ctx.jpStatusOeffnen = (termin) => { geoeffnet = termin; };
  const zelle = { closest: () => null, appendChild() {} };
  const k = { id: "k" }, f = { id: "f" };
  const termin = { datum: "2026-10-12", slot: { slot: 1 }, art: "unterricht" };
  ctx.jpWochenTabelleStundeAnhaengen(zelle, termin, false, k, f);
  buttons[0].click();
  assert.equal(geoeffnet, termin);
  buttons.length = 0;
  ctx.jpWochenTabelleStundeAnhaengen(zelle, { ...termin, art: "ausfall" }, false, k, f);
  buttons[0].click();
  assert.equal(geoeffnet, ctx.jpBerechneterPlan.stunden[0]);
});

test("Wochenübersicht zeigt den vollständigen Namen von Ferienzeiten", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpWochenTabelleRendern(");
  const end = code.indexOf("\nfunction jpWochenTabelleStundeAnhaengen(", start);
  assert.ok(start >= 0 && end > start);
  const rows = [];
  const tbody = {
    set innerHTML(value) { if (!value) rows.length = 0; },
    insertRow() {
      const row = { dataset: {}, cells: [], insertCell() {
        const cell = { children: [], classList: { add() {} }, appendChild(child) { this.children.push(child); } };
        this.cells.push(cell);
        return cell;
      } };
      rows.push(row);
      return row;
    }
  };
  const context = vm.createContext({
    document: { getElementById: () => tbody, createElement: () => ({}) },
    jpPlan: { ereignisse: [] }, jpFerien: [], aktivesSchuljahr: "2026/27",
    jpWochenAnzahl: 1, jpWochenStart: Date.UTC(2026, 7, 3), jpBerechneterPlan: { stunden: [] },
    jpDatumsbereich: () => ({ start: new Date(Date.UTC(2026, 7, 3)), text: "03.08.–09.08." }),
    jpKalenderwoche: () => 32, jpKalenderInWoche: () => [{ art: "ferien", name: "Weihnachtsferien" }],
    jpNaechsteUnterrichtsstunde: () => null, jpHeute: () => "2026-08-03", jpTagesfreiText: () => "Ferien",
    SkriptJahresplanung: {
      schuljahrBereich: () => ({ start: "2026-08-01", ende: "2027-07-31" }),
      aOderBWoche: () => null, unterrichtsfrei: () => false, ereignisGiltFuerStufe: () => true,
      unterrichtsRaster: () => []
    }
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpWochenTabelleRendern({ id: "k", stufe: "sek1" }, { id: "f" });
  assert.equal(rows[0].cells[3].textContent, "Weihnachtsferien");
});

test("Unterrichtsraster fasst Ferien je Zeitraum zusammen und markiert die nächste Stunde", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpNaechsteUnterrichtsstunde(");
  const end = code.indexOf("\nfunction jpUnterrichtsRasterRendern(", start);
  const weekStart = code.indexOf("function jpWochenTabelleStundeAnhaengen(");
  const weekEnd = code.indexOf("\nfunction jpVerlegungsSlotsLaden(", weekStart);
  assert.ok(start >= 0 && end > start && weekStart >= 0 && weekEnd > weekStart);
  const ferien = { art: "ferien", name: "Herbstferien", start: "2026-10-12", ende: "2026-10-16" };
  const erstellteElemente = [];
  const ctx = vm.createContext({
    jpKalenderInWoche: (datum) => datum === "2026-10-13" ? [] : [ferien],
    document: { createElement: () => {
      const element = { appendChild() {}, className: "", title: "" };
      erstellteElemente.push(element);
      return element;
    } }
  });
  vm.runInContext(code.slice(start, end) + code.slice(weekStart, weekEnd), ctx);
  const zeilen = ctx.jpUnterrichtsRasterZeilen([
    { datum: "2026-10-12", slot: null },
    { datum: "2026-10-13", slot: null },
    { datum: "2026-10-14", slot: null }
  ]);
  assert.deepEqual(Array.from(zeilen, (x) => x.art), ["ferien", "unterricht"]);
  assert.equal(Array.from(zeilen).filter((x) => x.art === "ferien").length, 1);
  const zelle = { closest: () => null, appendChild() {} };
  const eintrag = { laufendeNummer: 1, art: "unterricht" };
  ctx.jpWochenTabelleStundeAnhaengen(zelle, eintrag, true);
  assert.match(erstellteElemente[0].className, /jp-next-lesson/);
  assert.match(erstellteElemente[0].title, /bevorstehende Unterrichtsstunde/);
});

test("Ferien werden als DD.MM.YYYY formatiert", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpDatumDeutsch(");
  const end = code.indexOf("\nfunction jpEscText(", start);
  const context = vm.createContext({});
  vm.runInContext(code.slice(start, end), context);
  assert.equal(context.jpDatumDeutsch("2026-12-23"), "23.12.2026");
  assert.equal(context.jpDatumDeutsch("2027-01-02"), "02.01.2027");
});

test("Stundenplan24 aktualisiert nur eindeutig gematchte Ausfälle und entfernt aufgehobene Importmarken", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStundenplan24AusnahmenSynchronisieren(");
  const end = code.indexOf("\nasync function jpStundenplan24Abrufen()", start);
  const context = vm.createContext({ jpHeute: () => "2026-12-28", jpId: (() => { let n = 0; return () => "s24-" + ++n; })() });
  vm.runInContext(code.slice(start, end), context);
  const plan = { ausnahmen: [
    { id: "old", stundeId: "h-old", typ: "ausfall", vonDatum: "2026-12-28", quelle: "stundenplan24", quelleId: "old-key" },
    { id: "manual", stundeId: "h-manual", typ: "ausfall", vonDatum: "2026-12-28" },
    { id: "later", stundeId: "h-later", typ: "ausfall", vonDatum: "2027-01-04", quelle: "stundenplan24", quelleId: "later-key" }
  ] };
  const daten = {
    tage: [{ datum: "2026-12-28", verfuegbar: true }, { datum: "2026-12-29", verfuegbar: false }],
    aenderungen: [{ id: "8a|28|2", datum: "2026-12-28", typ: "ausfall", stundeId: "h1", automatischAnwendbar: true }]
  };
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 1);
  assert.deepEqual(plan.ausnahmen.map((x) => x.quelleId || x.id), ["manual", "later-key", "8a|28|2"]);
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 0);
  assert.equal(plan.ausnahmen.filter((x) => x.quelleId === "8a|28|2").length, 1);
  plan.ausnahmen = plan.ausnahmen.filter((x) => x.quelleId !== "8a|28|2");
  plan.stundenplan24Ignoriert = ["8a|28|2"];
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 0);
  assert.equal(plan.ausnahmen.some((x) => x.quelleId === "8a|28|2"), false);
  plan.stundenplan24Ignoriert = [];
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 1);
  context.jpStundenplan24AusnahmenSynchronisieren(plan, {
    tage: [{ datum: "2026-12-28", verfuegbar: true }],
    aenderungen: [{ datum: "2026-12-28", zuordnungFehlt: true, typ: "ausfall", id: "unklar" }]
  });
  assert.equal(plan.ausnahmen.some((x) => x.quelleId === "8a|28|2"), true);
});

test("Stundenplan24 verändert vergangene Ausfälle nicht automatisch", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStundenplan24AusnahmenSynchronisieren(");
  const end = code.indexOf("\nasync function jpStundenplan24AutomatischAbrufen(", start);
  const context = vm.createContext({ jpHeute: () => "2026-12-29", jpId: () => "neu" });
  vm.runInContext(code.slice(start, end), context);
  const alteAusnahme = { id: "alt", stundeId: "h-alt", typ: "ausfall", vonDatum: "2026-12-28",
    quelle: "stundenplan24", quelleId: "alt-key" };
  const plan = { ausnahmen: [alteAusnahme] };
  const daten = {
    tage: [{ datum: "2026-12-28", verfuegbar: true }],
    aenderungen: [{ id: "neu-key", datum: "2026-12-28", typ: "ausfall", stundeId: "h-neu", automatischAnwendbar: true }]
  };
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 0);
  assert.deepEqual(plan.ausnahmen, [alteAusnahme]);
});

test("Eindeutige künftige Verlegung wird einmal gespeichert und ein vergangenes Ziel nicht automatisch übernommen", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStundenplan24AusnahmenSynchronisieren(");
  const end = code.indexOf("\nasync function jpStundenplan24AutomatischAbrufen(", start);
  const context = vm.createContext({ jpHeute: () => "2026-12-10", jpId: () => "neu" });
  vm.runInContext(code.slice(start, end), context);
  const plan = { ausnahmen: [] };
  const daten = { tage: [{ datum: "2026-12-17", verfuegbar: true }], aenderungen: [{
    id: "move", datum: "2026-12-18", stundeId: "h", typ: "verlegung",
    zielDatum: "2026-12-17", zielSlot: 4, automatischAnwendbar: true
  }] };
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 1);
  assert.equal(plan.ausnahmen[0].flexiblesZiel, true);
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 0);
  plan.ausnahmen = [];
  context.jpHeute = () => "2026-12-18";
  assert.equal(context.jpStundenplan24AusnahmenSynchronisieren(plan, daten), 0);
});

test("Fehlgeschlagene Speicherung verwirft automatisch erkannte Änderungen im Speicher", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStundenplan24AusnahmenSynchronisieren(");
  const end = code.indexOf("\nfunction jpPlanSpeichern(", start);
  const status = { textContent: "" };
  const context = vm.createContext({
    jpHeute: () => "2026-12-10", jpId: () => "neu", aktivesSchuljahr: "2026/27",
    document: { getElementById: (id) => id === "jp-stundenplan24-status" ? status : {} },
    fetch: async () => ({ ok: true, json: async () => ({
      tage: [{ datum: "2026-12-14", verfuegbar: true }],
      aenderungen: [{ id: "x", datum: "2026-12-14", typ: "ausfall", stundeId: "h", automatischAnwendbar: true }]
    }) })
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpPlan = { ausnahmen: [{ id: "manuell", stundeId: "alt" }] };
  context.jpWocheGrenzen = () => ({ start: "2026-12-14" });
  context.jpPlanSpeichern = async () => false;
  assert.equal(await context.jpStundenplan24Abrufen(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(context.jpPlan.ausnahmen)), [{ id: "manuell", stundeId: "alt" }]);
  assert.match(status.textContent, /nicht dauerhaft gespeichert/);
});

test("Vergangener Ausfall wird nur nach Bestätigung dauerhaft übernommen", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpStundenplan24VergangenenAusfallUebernehmen(");
  const end = code.indexOf("\nfunction jpStundenplan24ZuordnungOeffnen(", start);
  const context = vm.createContext({
    jpHeute: () => "2026-12-29", jpId: () => "neu", jpDatumDeutsch: (datum) => datum,
    klassen: [], aktivesSchuljahr: "2026/27", jpFerien: [], hinweis() {}, jpRendern() {},
    SkriptJahresplanung: { berechneStunden(plan) {
      return { konflikte: [], stunden: [{ stundeId: "h", datum: plan.ausnahmen.length ? "2026-12-30" : "2026-12-28", slot: { slot: 1 } }] };
    } }
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpPlan = { ausnahmen: [] };
  let gespeichert = false;
  context.jpPlanSpeichern = async () => { gespeichert = true; return true; };
  const eintrag = { id: "key", typ: "ausfall", datum: "2026-12-28", stunde: 1, stundeId: "h", automatischAnwendbar: true };
  context.confirm = () => false;
  await context.jpStundenplan24VergangenenAusfallUebernehmen(eintrag);
  assert.equal(gespeichert, false);
  assert.equal(context.jpPlan.ausnahmen.length, 0);
  context.confirm = (text) => { assert.match(text, /1 bereits vergangene/); return true; };
  await context.jpStundenplan24VergangenenAusfallUebernehmen(eintrag);
  assert.equal(gespeichert, true);
  assert.equal(context.jpPlan.ausnahmen[0].stundeId, "h");
});

test("Zuordnungsdialog schlägt Fachkürzel vor und speichert oder entfernt bestätigte Zuordnungen", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element() {
    return {
      children: [], value: "", classList: { add() {}, remove() {} },
      setAttribute() {}, focus() {}, replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); return child; },
      insertRow() { return this.appendChild(element()); },
      insertCell() { return this.appendChild(element()); }
    };
  }
  const elements = Object.fromEntries(["jp-sp24-zuordnung-zeilen", "jp-sp24-zuordnung-status",
    "jp-sp24-zuordnung-overlay"].map((id) => [id, element()]));
  const context = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element },
    SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27",
    klassen: [{ id: "k", name: "5a", schuljahr: "2026/27", faecher: [{ id: "g", name: "Geschichte" }] }]
  });
  vm.runInContext(code, context);
  context.jpPlan = {};
  context.jpStundenplan24Woche = { "2026-08-03": { stunden: [{ klasse: "5a", kurs: "", fach: "GE" }] } };
  let gespeicherteDaten;
  context.jpPlanSpeichern = async () => { gespeicherteDaten = JSON.parse(JSON.stringify(context.jpPlan)); return true; };
  context.jpStundenplanRendern = () => {};
  context.jpStundenplan24ZuordnungOeffnen();
  assert.equal(elements["jp-sp24-zuordnung-zeilen"].children[0].jpSelect.value, "0");
  assert.equal(context.jpPlan.stundenplan24Zuordnungen, undefined);
  await context.jpStundenplan24ZuordnungSpeichern();
  assert.deepEqual(gespeicherteDaten.stundenplan24Zuordnungen,
    [{ klasse: "5a", kurs: "", fach: "GE", klasseId: "k", fachId: "g" }]);
  context.jpStundenplan24ZuordnungOeffnen();
  elements["jp-sp24-zuordnung-zeilen"].children[0].jpSelect.value = "";
  await context.jpStundenplan24ZuordnungSpeichern();
  assert.deepEqual(gespeicherteDaten.stundenplan24Zuordnungen, []);
});

test("Klassenübergreifender Kurs benötigt nur eine bestätigte Zuordnung", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element() {
    return {
      children: [], value: "", classList: { add() {}, remove() {} },
      setAttribute() {}, focus() {}, replaceChildren() { this.children = []; },
      appendChild(child) { this.children.push(child); return child; },
      insertRow() { return this.appendChild(element()); },
      insertCell() { return this.appendChild(element()); }
    };
  }
  const elements = Object.fromEntries(["jp-sp24-zuordnung-zeilen", "jp-sp24-zuordnung-status",
    "jp-sp24-zuordnung-overlay"].map((id) => [id, element()]));
  const context = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element },
    SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27",
    klassen: [{ id: "kurs", name: "Wahlkurs", schuljahr: "2026/27", faecher: [{ id: "g", name: "Geschichte" }] }]
  });
  vm.runInContext(code, context);
  context.jpPlan = {};
  const zeilen = Array.from({ length: 5 }, (_, i) => ({
    datum: "2026-12-16", klasse: "6" + (i + 1), kurs: "GEWI", fach: "GEWI",
    nr: "123", stunde: 6, lehrer: "AB", raum: "101", beginn: "13:10", ende: "13:55"
  }));
  context.jpStundenplan24Woche = { "2026-12-16": { stunden: zeilen } };
  context.jpPlanSpeichern = async () => true;
  context.jpStundenplanRendern = () => {};
  context.jpStundenplan24ZuordnungOeffnen(zeilen[0]);
  const rows = elements["jp-sp24-zuordnung-zeilen"].children;
  assert.equal(rows.length, 1);
  assert.match(rows[0].children[0].textContent, /61, 62, 63, 64, 65/);
  rows[0].jpSelect.value = "0";
  await context.jpStundenplan24ZuordnungSpeichern();
  assert.deepEqual(Array.from(context.jpPlan.stundenplan24Zuordnungen, (x) => x.klasse), ["61", "62", "63", "64", "65"]);
  context.jpPlan.stundenplan24Zuordnungen[1].klasseId = "anderer-kurs";
  context.jpStundenplan24ZuordnungOeffnen();
  assert.equal(elements["jp-sp24-zuordnung-zeilen"].children[0].jpSelect.value, "ungueltig");
});

test("Sequenz löschen entfernt künftige Stunden und schützt bereits gehaltene Sequenzen", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpSequenzLoeschen()");
  const end = code.indexOf("\nfunction jpSequenzMetadatenAendern()", start);
  const context = vm.createContext({});
  vm.runInContext(code.slice(start, end), context);
  const klasse = { sequenzplaene: [{ id: "s", titel: "Wald", stunden: [{ id: "h1" }] }] };
  let gespeichert = false, neuGerendert = false;
  let hinweistext = "";
  context.jpAuswahlKlasse = () => klasse;
  context.jpAuswahlSequenz = () => klasse.sequenzplaene[0];
  context.jpBerechneterPlan = { stunden: [{ sequenzId: "s", stundeId: "h1", vergangen: false }] };
  context.jpPlan = { ausnahmen: [{ stundeId: "h1" }, { stundeId: "h2" }] };
  context.confirm = () => true;
  context.speichern = () => { gespeichert = true; };
  context.jpFaecherNeuRendern = () => {};
  context.jpRendern = () => { neuGerendert = true; };
  context.hinweis = (message) => { hinweistext = message; };
  context.jpSequenzLoeschen();
  assert.equal(klasse.sequenzplaene.length, 0);
  assert.deepEqual(context.jpPlan.ausnahmen.map((x) => x.stundeId), ["h2"]);
  assert.equal(gespeichert && neuGerendert, true);

  klasse.sequenzplaene = [{ id: "s", stunden: [{ id: "h1" }] }];
  context.jpBerechneterPlan.stunden[0].vergangen = true;
  context.confirm = () => { throw new Error("Vergangene Sequenz darf keine Rückfrage zum Löschen erreichen"); };
  context.jpSequenzLoeschen();
  assert.equal(klasse.sequenzplaene.length, 1);
  assert.match(hinweistext, /vergangene Stunden/);
});

test("Stundenplan fasst unterrichtsfreie Tage zusammen und zeigt ganztägige Termine im Kopf", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element(tag = "") {
    const node = {
      tag, children: [], dataset: {}, style: {}, textContent: "", hidden: false,
      classList: { add(name) { node.className = (node.className || "") + " " + name; } },
      appendChild(child) { this.children.push(child); return child; },
      append(...children) { this.children.push(...children); },
      insertRow() { return this.appendChild(element("tr")); },
      insertCell() { return this.appendChild(element("td")); },
      addEventListener() {}, setAttribute() {}
    };
    Object.defineProperty(node, "innerHTML", { set() { node.children = []; } });
    Object.defineProperty(node, "childNodes", { get() { return node.children; } });
    return node;
  }
  const elements = Object.fromEntries(["jp-stundenplan-zeilen", "jp-stundenplan-ereignisse", "jp-aufsichten",
    "jp-versionen", "jp-stundenplan-hinweis"].map((id) => [id, element()]));
  const planung = require("../public/jahresplanung.js");
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element, createTextNode: (text) => ({ textContent: text }) },
    SkriptJahresplanung: planung, aktivesSchuljahr: "2026/27", klassen: [],
    jpWochenAnzahl: 1, jpFerien: []
  });
  vm.runInContext(code, ctx);
  ctx.jpPlan = {
    zeiten: [{ von: "08:00" }, { von: "09:00" }], versionen: [], ausnahmen: [],
    ereignisse: [{ start: "2026-08-03", ende: "2026-08-03", titel: "Schulfest", art: "freier-tag" },
      { start: "2026-08-04", ende: "2026-08-04", titel: "Noten", art: "notenstopp", stufe: "sek2" }]
  };
  ctx.jpWocheGrenzen = () => ({ start: "2026-08-03", ende: "2026-08-09" });
  ctx.jpHeute = () => "2026-08-01";
  ctx.jpPlanVersion = () => null;
  ctx.jpSequenzRendern = () => {};
  ctx.jpEreignisseRendern = () => {};
  ctx.jpStundenplanRendern();
  const rows = elements["jp-stundenplan-zeilen"].children;
  const freizelle = rows[0].children[1];
  assert.match(freizelle.className, /jp-stundenplan-frei/);
  assert.equal(freizelle.rowSpan, 3);
  assert.match(freizelle.textContent, /Schulfest/);
  assert.equal(rows[1].children.length, 5);
  assert.equal(rows[2].children.length, 5);
  const termine = elements["jp-stundenplan-ereignisse"];
  assert.equal(termine.hidden, false);
  assert.match(termine.children[2].children[0].textContent, /Notenstopp.*Sek II/);
});

test("Stundenplan zeigt nicht sequenzierte Stundenplan24-Stunden, Pausen und Tageshinweise", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element(tag = "") {
    const node = {
      tag, children: [], dataset: {}, style: {}, textContent: "", hidden: false,
      classList: { add(name) { node.className = (node.className || "") + " " + name; } },
      appendChild(child) { this.children.push(child); return child; },
      append(...children) { this.children.push(...children); },
      insertRow() { return this.appendChild(element("tr")); },
      insertCell() { return this.appendChild(element("td")); },
      addEventListener() {}, setAttribute() {}
    };
    Object.defineProperty(node, "innerHTML", { set() { node.children = []; } });
    Object.defineProperty(node, "childNodes", { get() { return node.children; } });
    return node;
  }
  const elements = Object.fromEntries(["jp-stundenplan-zeilen", "jp-stundenplan-ereignisse", "jp-aufsichten",
    "jp-versionen", "jp-stundenplan-hinweis"].map((id) => [id, element()]));
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element, createTextNode: (text) => ({ textContent: text }) },
    SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27", klassen: [],
    jpWochenAnzahl: 1, jpFerien: [], jpStundenplan24Woche: {
      "2026-08-03": {
        verfuegbar: true,
        perioden: [{ stunde: 1, beginn: "08:00", ende: "08:45" }, { stunde: 2, beginn: "09:00", ende: "09:45" }],
        pausen: [{ nachStunde: 1, beginn: "08:45", ende: "09:00" }],
        schultermine: ["Schulfest ab 12 Uhr"],
        stunden: [{
          stunde: 1, beginn: "08:00", ende: "08:45", klasse: "8a", kurs: "8a-DE",
          fach: "Deutsch", lehrer: "AB", raum: "101", info: "Vertretung", nr: "300", geaendert: true
        }]
      }
    }
  });
  vm.runInContext(code, ctx);
  ctx.jpStundenplan24Woche = {
    "2026-08-03": {
      verfuegbar: true,
      perioden: [{ stunde: 1, beginn: "08:00", ende: "08:45" }, { stunde: 2, beginn: "09:00", ende: "09:45" }],
      pausen: [{ nachStunde: 1, beginn: "08:45", ende: "09:00" }],
      schultermine: ["Schulfest ab 12 Uhr"],
      stunden: [{
        stunde: 1, beginn: "08:00", ende: "08:45", klasse: "8a", kurs: "8a-DE",
        fach: "Deutsch", lehrer: "AB", raum: "101", info: "Vertretung", nr: "300", geaendert: true
      }]
    }
  };
  ctx.jpPlan = { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [] };
  ctx.jpWocheGrenzen = () => ({ start: "2026-08-03", ende: "2026-08-09" });
  ctx.jpHeute = () => "2026-08-01";
  ctx.jpPlanVersion = () => null;
  ctx.jpSequenzRendern = () => {};
  ctx.jpEreignisseRendern = () => {};
  ctx.jpStundenplanRendern();
  const rows = elements["jp-stundenplan-zeilen"].children;
  const stundenkarte = rows[0].children[1].children.find((x) => /jp-sp24-stundenkarte/.test(x.className || ""));
  assert.match(stundenkarte.children[0].textContent, /Deutsch · 8a · Kurs 8a-DE/);
  assert.match(stundenkarte.children[1].textContent, /Lehrkraft AB.*Raum 101.*Nr 300.*Vertretung/);
  assert.match(rows[1].children[1].textContent, /08:45–09:00/);
  assert.match(elements["jp-stundenplan-ereignisse"].children[1].children[0].textContent, /Schulfest ab 12 Uhr/);

  const gruppenStunde = { datum: "2026-08-03", stunde: 1, kurs: "GEWI", fach: "GEWI", nr: "123",
    lehrer: "AB", raum: "101", beginn: "08:00", ende: "08:45" };
  ctx.jpStundenplan24Woche["2026-08-03"].stunden = [
    ...Array.from({ length: 5 }, (_, i) => ({ ...gruppenStunde, klasse: "6" + (i + 1) })),
    { ...gruppenStunde, klasse: "61", nr: "124", fach: "GEO", kurs: "GEO" }
  ];
  ctx.jpStundenplanRendern();
  const externeKarten = elements["jp-stundenplan-zeilen"].children[0].children[1].children
    .filter((x) => /jp-sp24-stundenkarte/.test(x.className || ""));
  assert.equal(externeKarten.length, 2);
  assert.match(externeKarten[0].children[0].textContent, /GEWI · 61, 62, 63, 64, 65/);

  ctx.klassen = [{ id: "k", name: "8a", schuljahr: "2026/27",
    faecher: [{ id: "g", name: "Geschichte" }],
    sequenzplaene: [{ id: "s", fachId: "g", stunden: [{ id: "h", thema: "Ägypten", material: "Karte" }] }] }];
  const slot = { id: "mo", tag: 1, slot: 1, modus: "doppel", art: "unterricht", klasseId: "k", fachId: "g" };
  ctx.jpPlan = {
    zeiten: [{ von: "08:00" }, { von: "09:00" }],
    versionen: [{ abDatum: "2026-08-01", slots: [slot] }], ausnahmen: [], ereignisse: [],
    stundenplan24Zuordnungen: [
      { klasse: "8a", kurs: "", fach: "GE", klasseId: "k", fachId: "g" },
      { klasse: "8b", kurs: "", fach: "GE", klasseId: "k", fachId: "g" }
    ]
  };
  ctx.jpPlanVersion = () => ctx.jpPlan.versionen[0];
  ctx.jpStundenplan24Woche = { "2026-08-03": {
    verfuegbar: true, perioden: [], pausen: [], schultermine: [],
    stunden: [
      { datum: "2026-08-03", stunde: 1, klasse: "8a", nr: "123", fach: "GE", lehrer: "AB", raum: "204", beginn: "08:00", ende: "08:45" },
      { datum: "2026-08-03", stunde: 1, klasse: "8b", nr: "123", fach: "GE", lehrer: "AB", raum: "204", beginn: "08:00", ende: "08:45" },
      { stunde: 2, klasse: "8a", fach: "GE", lehrer: "AB", raum: "205", beginn: "09:00", ende: "09:45" },
      { stunde: 2, klasse: "9b", fach: "DE", lehrer: "AB", raum: "300" }
    ]
  } };
  ctx.jpStundenplanRendern();
  const zelle = elements["jp-stundenplan-zeilen"].children[0].children[1];
  const karte = zelle.children.find((x) => x.className === "jp-stundenkarte");
  assert.match(karte.children[0].textContent, /Geschichte · 8a/);
  assert.match(karte.children[1].textContent, /08:00–08:45 · Raum 204.*09:00–09:45 · Raum 205/);
  assert.match(karte.children[2].textContent, /Ägypten · Karte/);
  assert.equal(karte.children.filter((x) => /Mit Stundenplan24 abgeglichen/.test(x.textContent)).length, 0);
  assert.equal(zelle.children.filter((x) => /jp-sp24-stundenkarte/.test(x.className || "")).length, 1);
});

test("Wochenplan kennzeichnet den Ursprung und zeigt das Thema am Verlegungsziel", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element() {
    const node = {
      children: [], dataset: {}, style: {}, textContent: "", hidden: false,
      classList: { add() {} }, appendChild(child) { this.children.push(child); return child; },
      append(...children) { this.children.push(...children); },
      insertRow() { return this.appendChild(element()); }, insertCell() { return this.appendChild(element()); },
      addEventListener() {}, setAttribute() {}
    };
    Object.defineProperty(node, "innerHTML", { set() { node.children = []; } });
    Object.defineProperty(node, "childNodes", { get() { return node.children; } });
    return node;
  }
  const elements = Object.fromEntries(["jp-stundenplan-zeilen", "jp-stundenplan-ereignisse", "jp-aufsichten",
    "jp-versionen", "jp-stundenplan-hinweis"].map((id) => [id, element()]));
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element, createTextNode: (text) => ({ textContent: text }) },
    SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27",
    klassen: [{ id: "k", name: "Kurs", schuljahr: "2026/27", faecher: [{ id: "f", name: "Geschichte" }],
      sequenzplaene: [{ id: "s", fachId: "f", stunden: [{ id: "h", thema: "Ägypten", material: "Karte" }] }] }],
    jpWochenAnzahl: 1, jpFerien: []
  });
  vm.runInContext(code, ctx);
  const slot = { id: "mo", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "f" };
  ctx.jpPlan = {
    zeiten: [{ von: "08:00" }, { von: "09:00" }],
    versionen: [{ abDatum: "2026-08-01", slots: [slot] }], ereignisse: [],
    ausnahmen: [{ id: "move", stundeId: "h", typ: "verlegung", vonDatum: "2026-08-03",
      zielDatum: "2026-08-04", zielSlot: 2, flexiblesZiel: true, quelle: "stundenplan24" }]
  };
  ctx.jpWocheGrenzen = () => ({ start: "2026-08-03", ende: "2026-08-09" });
  ctx.jpHeute = () => "2026-08-01";
  ctx.jpPlanVersion = () => ctx.jpPlan.versionen[0];
  ctx.jpEreignisseRendern = () => {};
  ctx.jpSequenzRendern = () => {};
  ctx.jpStundenplanRendern();
  const rows = elements["jp-stundenplan-zeilen"].children;
  assert.match(rows[0].children[1].children[0].children[1].textContent, /Verlegt auf 04.08.2026 · 2. Std./);
  assert.match(rows[2].children[2].children[0].children[1].textContent, /Ägypten · Karte/);
});

test("Pausenaufsichten aus Stundenplan und Stundenplan24 erscheinen im Pausenslot", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element() {
    const node = {
      children: [], dataset: {}, style: {}, textContent: "", hidden: false,
      classList: { add() {} }, appendChild(child) { this.children.push(child); return child; },
      append(...children) { this.children.push(...children); },
      insertRow() { return this.appendChild(element()); }, insertCell() { return this.appendChild(element()); },
      addEventListener() {}, setAttribute() {}
    };
    Object.defineProperty(node, "innerHTML", { set() { node.children = []; } });
    Object.defineProperty(node, "childNodes", { get() { return node.children; } });
    return node;
  }
  const elements = Object.fromEntries(["jp-stundenplan-zeilen", "jp-stundenplan-ereignisse", "jp-aufsichten",
    "jp-versionen", "jp-stundenplan-hinweis"].map((id) => [id, element()]));
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element, createTextNode: (text) => ({ textContent: text }) },
    SkriptJahresplanung: require("../public/jahresplanung.js"), aktivesSchuljahr: "2026/27",
    klassen: [], jpWochenAnzahl: 1, jpFerien: []
  });
  vm.runInContext(code, ctx);
  ctx.jpPlan = {
    zeiten: [{ von: "08:00", bis: "08:45" }, { von: "09:00", bis: "09:45" }],
    versionen: [{ abDatum: "2026-08-01", slots: [
      { id: "p", tag: 1, slot: 0, modus: "einzel", art: "aufsicht", von: "08:45", bis: "08:50", ort: "Hof" }
    ] }], ereignisse: [], ausnahmen: []
  };
  ctx.jpStundenplan24Woche = { "2026-08-03": { datum: "2026-08-03", perioden: [
    { stunde: 1, beginn: "08:00", ende: "08:45" }, { stunde: 2, beginn: "09:00", ende: "09:45" }
  ], pausen: [{ nachStunde: 1, beginn: "08:45", ende: "09:00" }], stunden: [{
    stunde: 1, aufsicht: true, beginn: "08:50", ende: "09:00", raum: "Flur", fach: "AU", klasse: "8a"
  }] } };
  ctx.jpWocheGrenzen = () => ({ start: "2026-08-03", ende: "2026-08-09" });
  ctx.jpHeute = () => "2026-08-04";
  ctx.jpPlanVersion = () => ctx.jpPlan.versionen[0];
  ctx.jpEreignisseRendern = () => {};
  ctx.jpSequenzRendern = () => {};
  ctx.jpStundenplanRendern();
  const pause = elements["jp-stundenplan-zeilen"].children[1].children[1];
  assert.equal(pause.children.length, 2);
  assert.match(pause.children[0].children[1].textContent, /08:45–08:50 · Hof/);
  assert.match(pause.children[1].children[1].textContent, /08:50–09:00 · Flur/);
  assert.match(pause.children[0].className, /jp-vergangen/);
  assert.equal(elements["jp-aufsichten"].children.length, 0);
});

test("Leistungsbewertung wird mit optionalem Erwartungsbild an der Stunde gespeichert und entfernt", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpStatusLeistungsstunde(");
  const end = code.indexOf("\nfunction jpStatusAusfall(", start);
  const stunde = { id: "h", thema: "Teststunde" };
  const elements = { "jp-status-leistung": { value: "  Test  " }, "jp-status-eb": { value: "eb1" } };
  let gespeichert = 0;
  const ctx = vm.createContext({
    klassen: [{ id: "k", sequenzplaene: [{ stunden: [stunde] }] }],
    jpStatusStunde: { klasseId: "k", stundeId: "h" }, document: { getElementById: (id) => elements[id] },
    jpStatusStundeAnlegen: () => true, speichern: () => gespeichert++,
    jpStatusSchliessen() {}, jpRendern() {}, hinweis: (text) => { throw new Error(text); }
  });
  vm.runInContext(code.slice(start, end), ctx);
  ctx.jpStatusLeistungSpeichern();
  assert.deepEqual(JSON.parse(JSON.stringify(stunde.leistungsbewertung)), { bezeichnung: "Test", ebId: "eb1" });
  ctx.jpStatusLeistungEntfernen();
  assert.equal(stunde.leistungsbewertung, undefined);
  assert.equal(gespeichert, 2);
});

test("Vergangene Sequenzstunde ist erst nach ausdrücklicher Freigabe bearbeitbar", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  function element() {
    const node = {
      children: [], dataset: {}, textContent: "", value: "", classList: { add() {} },
      appendChild(child) { this.children.push(child); return child; },
      append(...children) { this.children.push(...children); },
      insertRow() { return this.appendChild(element()); }, insertCell() { return this.appendChild(element()); },
      addEventListener(event, callback) { this[event] = callback; }, setAttribute() {}
    };
    Object.defineProperty(node, "innerHTML", { set() { node.children = []; } });
    return node;
  }
  const elements = Object.fromEntries(["jp-sequenzzeilen", "jp-notentermine", "jp-sequenzmeldung"].map((id) => [id, element()]));
  const stunde = { id: "h", thema: "Alt", tags: [] };
  const sequenz = { id: "s", stunden: [stunde] };
  let gespeichert = false;
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id], createElement: element, createTextNode: (text) => ({ textContent: text }), querySelectorAll: () => [] },
    SkriptJahresplanung: { unterrichtsRaster: () => [], ereignisGiltFuerStufe: () => true },
    aktivesSchuljahr: "2026/27", jpFerien: [], speichern: () => { gespeichert = true; }, setTimeout() {}
  });
  vm.runInContext(code, ctx);
  ctx.jpPlan = { ereignisse: [] };
  ctx.jpBerechneterPlan = { stunden: [{ stundeId: "h", datum: "2026-08-03", slot: { slot: 1 }, vergangen: true }], konflikte: [] };
  ctx.jpAuswahlKlasse = () => ({ id: "k" });
  ctx.jpAuswahlFach = () => ({ id: "f" });
  ctx.jpAuswahlSequenz = () => sequenz;
  ctx.jpUnterrichtsRasterRendern = () => {};
  ctx.jpWochenTabelleRendern = () => {};
  ctx.jpSequenzRendern();
  let row = elements["jp-sequenzzeilen"].children[0];
  assert.equal(row.children[2].children[0].disabled, true);
  row.children[6].children[0].click();
  row = elements["jp-sequenzzeilen"].children[0];
  const eingabe = row.children[2].children[0];
  assert.equal(eingabe.disabled, false);
  eingabe.value = "Korrigiert";
  eingabe.change();
  assert.equal(stunde.thema, "Korrigiert");
  assert.equal(gespeichert, true);
  row.children[6].children[0].click();
  assert.equal(elements["jp-sequenzzeilen"].children[0].children[2].children[0].disabled, true);
});

test("Lernbereich und Sequenzfarbe werden bei Metadatenänderung mitgespeichert", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpSequenzMetadatenAendern()");
  const end = code.indexOf("\nfunction jpFarbeAendern()", start);
  const sequenz = { titel: "Alt", lernbereich: "", farbe: "#ffffff" };
  const elements = {
    "jp-sequenz-titel": { value: "Medea" }, "jp-lernbereich": { value: "Stoffe und Motive" },
    "jp-sequenz-farbe": { value: "#aabbcc" }, "jp-sequenz-auswahl": { selectedOptions: [{}] },
    "jp-sequenz-summary": {}, "jp-sequenzmeldung": { textContent: "" }
  };
  let gespeichert;
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id] },
    jpAuswahlKlasse: () => ({}), jpAuswahlSequenz: () => sequenz,
    speichern: () => { gespeichert = { ...sequenz }; }, jpRendern() {}
  });
  vm.runInContext(code.slice(start, end), ctx);
  ctx.jpSequenzMetadatenAendern();
  assert.deepEqual(gespeichert, { titel: "Medea", lernbereich: "Stoffe und Motive", farbe: "#aabbcc" });
  assert.match(elements["jp-sequenzmeldung"].textContent, /vorgemerkt/);
});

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
  const helperStart = code.indexOf("function jpPdfTabelle(");
  const start = code.indexOf("async function jpSequenzPdfDrucken()");
  const end = code.indexOf("\nfunction jpRenderKalender()", start);
  assert.ok(helperStart >= 0 && start >= 0 && end > start);
  let ausgegeben = false;
  const context = vm.createContext({
    jpAuswahlKlasse: () => ({ name: "8a" }),
    jpAuswahlFach: () => ({ name: "Geschichte" }),
    jpAuswahlSequenz: () => ({ id: "s", titel: "Europa", stunden: [] }),
    jpBerechneterPlan: { stunden: [] },
    aktivesSchuljahr: "2026/27",
    pdfDokument: (format) => { assert.equal(format.b, 297); assert.equal(format.h, 210); return { ops: null }; },
    pdfSeiteNeu: (d) => { d.ops = []; },
    pdfText: (d, ...args) => { d.ops.push(args); },
    pdfLinie: (d) => { d.ops.push("linie"); },
    pdfUmbruch: (text) => [text],
    pdfBauen: async (d) => d.ops,
    pdfOeffnen: (ops) => { assert.ok(ops.length); ausgegeben = true; }
  });
  vm.runInContext(code.slice(helperStart, code.indexOf("\nasync function jpJahresuebersichtPdfDrucken()", helperStart)) + code.slice(start, end), context);
  await context.jpSequenzPdfDrucken();
  assert.equal(ausgegeben, true);
});

test("Querformat-Tabelle wiederholt den Tabellenkopf auf jeder Seite", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpPdfTabelle(");
  const end = code.indexOf("\nasync function jpJahresuebersichtPdfDrucken()", start);
  const seiten = [];
  const context = vm.createContext({
    pdfSeiteNeu: () => { seiten.push([]); },
    pdfText: (_d, _x, _y, text) => { seiten.at(-1).push(text); },
    pdfLinie: () => {},
    pdfUmbruch: (text) => [text]
  });
  vm.runInContext(code.slice(start, end), context);
  context.jpPdfTabelle({}, "Jahresübersicht", "Klasse", Array.from({ length: 60 },
    (_, n) => [n + 1, "10.09.2026", "1", "Sequenz", "Thema " + n, "", "", ""]));
  assert.ok(seiten.length > 1);
  assert.ok(seiten.every((seite) => seite.includes("Thema") && seite.includes("Datum")));
  assert.ok(seiten.flat().includes("Thema 59"));
});

test("Jahresübersichts-PDF enthält Unterrichtsthemen", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const helperStart = code.indexOf("function jpPdfTabelle(");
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
    pdfDokument: (format) => { assert.equal(format.b, 297); assert.equal(format.h, 210); return { ops: null }; },
    pdfSeiteNeu: (d) => { d.ops = []; },
    pdfText: (_d, _x, _y, text, _size, fett) => texte.push({ text, fett }),
    pdfLinie: () => {}, pdfUmbruch: (text) => [text],
    jpUnterrichtsRasterZeilen: (raster) => raster.map((eintrag) => ({ art: "unterricht", eintrag })),
    jpDatumDeutsch: (datum) => datum, jpTagesfreiText: () => "Frei",
    pdfBauen: async () => "pdf", pdfOeffnen: () => {}
  });
  vm.runInContext(code.slice(helperStart, start) + code.slice(start, end), context);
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

test("Jahresstatistik zählt alle Fächer und ordnet Änderungen ursprünglichen Wochentagen zu", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const planung = require("../public/jahresplanung.js");
  const klassen = [{
    id: "k", name: "8a", schuljahr: "2026/27", stufe: "sek1",
    faecher: [{ id: "g", name: "Geschichte" }, { id: "m", name: "Mathematik" }],
    sequenzplaene: [
      { id: "sg", fachId: "g", stunden: [{ id: "hg" }] },
      { id: "sm", fachId: "m", stunden: [{ id: "hm" }] }
    ]
  }];
  const plan = {
    zeiten: [{ von: "08:00" }, { von: "09:00" }],
    versionen: [{ abDatum: "2026-08-01", slots: [
      { id: "g", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" },
      { id: "m", tag: 2, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "m" },
      { id: "m2", tag: 3, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "m" }
    ] }],
    ausnahmen: [
      { stundeId: "hg", typ: "ausfall", vonDatum: "2026-08-03" },
      { stundeId: "hm", typ: "verlegung", vonDatum: "2026-08-04", zielDatum: "2026-08-05", zielSlot: 1 }
    ], ereignisse: []
  };
  const ctx = vm.createContext({ SkriptJahresplanung: planung, aktivesSchuljahr: "2026/27", jpFerien: [], klassen });
  vm.runInContext(code, ctx);
  ctx.jpPlan = plan;
  ctx.jpHeute = () => "2026-08-06";
  const berechnet = planung.berechneStunden(plan, klassen, "2026/27", [], ctx.jpHeute());
  const statistik = ctx.jpJahresstatistikBerechnen(berechnet);
  assert.equal(statistik.gehalten, 1);
  assert.ok(statistik.zukuenftig > 0);
  assert.equal(statistik.ausgefallen, 1);
  assert.equal(statistik.verschoben, 1);
  assert.equal(statistik.faecher.get("Geschichte").ausfall, 1);
  assert.equal(statistik.faecher.get("Mathematik").verlegung, 1);
  assert.equal(statistik.tage.get("Montag").ausfall, 1);
  assert.equal(statistik.tage.get("Dienstag").verlegung, 1);
});

test("Erster Stundenplan darf rückwirkend beginnen, spätere Änderungen nicht", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("async function jpPlanVersionSpeichern()");
  const end = code.indexOf("\nasync function jpPlanSofortSpeichern()", start);
  const values = { "jp-plan-abdatum": "2026-08-01", "jp-a-woche-start": "2026-08-03", "jp-plan-name": "Ausgangsplan" };
  let meldung = "";
  const ctx = vm.createContext({
    document: { getElementById: (id) => ({ value: values[id] }) },
    jpHeute: () => "2026-09-10", aktivesSchuljahr: "2026/27",
    jpPlan: { zeiten: [{ von: "08:00" }], versionen: [], ausnahmen: [], ereignisse: [] },
    jpPlanEntwurf: { zeiten: [{ von: "08:00" }], dauerMinuten: 45, slots: [] },
    SkriptJahresplanung: require("../public/jahresplanung.js"),
    jpPlanSofortSpeichern: async () => true, jpZeitenSchliessen: () => {},
    hinweis: (text) => { meldung = text; }
  });
  vm.runInContext(code.slice(start, end), ctx);
  await ctx.jpPlanVersionSpeichern();
  assert.equal(ctx.jpPlan.versionen[0].abDatum, "2026-08-01");
  values["jp-plan-abdatum"] = "2026-09-01";
  await ctx.jpPlanVersionSpeichern();
  assert.equal(ctx.jpPlan.versionen.length, 1);
  assert.match(meldung, /Nur der erste Stundenplan/);
});

test("Datum des ersten Stundenplans ändern erhält bereits entworfene Slots", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/jahresplanung-ui.js"), "utf8");
  const start = code.indexOf("function jpPlanDatumGeaendert()");
  const end = code.indexOf("\nfunction jpZeitdialogOeffnen()", start);
  const ctx = vm.createContext({
    jpPlan: { versionen: [] },
    jpPlanEntwurf: { abDatum: "2026-08-01", slots: [{ id: "slot" }] },
    document: { getElementById: () => ({ value: "2026-08-10" }) },
    confirm: () => { throw new Error("Unnötige Rückfrage beim ersten Plan"); }
  });
  vm.runInContext(code.slice(start, end), ctx);
  ctx.jpPlanDatumGeaendert();
  assert.equal(ctx.jpPlanEntwurf.abDatum, "2026-08-10");
  assert.equal(ctx.jpPlanEntwurf.slots[0].id, "slot");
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
