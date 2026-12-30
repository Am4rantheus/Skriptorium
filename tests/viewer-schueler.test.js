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

const korrKeyCode = section("function korrKey() {", "function speicherGeplant()");
const klasseCode = section("function schuelerNameAktuell(", "function klasseLabelFuerEB(");
const ladeCode = section("function lade(id) {", "// Versionsverlauf");
const vorlagenCode = section("async function vorlagenFuerKlasse(", "async function ladeKorrekturenVonServer(");
const korrekturCode = section("async function ladeKorrekturenVonServer(", "// Öffnet die Korrektur der Schülerin");

test("EB-Korrekturen zeigen den aktuellen Klassennamen zur Schüler-ID", () => {
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", schueler: [{ id: "s1", name: "Anna Neu" }] }],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "eb", basisEbId: () => "eb",
  });
  vm.runInContext(klasseCode, context);
  assert.equal(context.korrekturName({ schuelerId: "s1", meta: { name: "Anna Alt" } }), "Anna Neu");
  assert.equal(context.korrekturName({ schuelerId: "fremd", meta: { name: "Bernd" } }), "Bernd");
});

test("Ohne eindeutigen Klassenkontext werden keine Schülerkorrekturen einer fremden Klasse angezeigt", () => {
  const context = vm.createContext({
    ALLE_KLASSEN: [], AKTIVE_KLASSE: "", EB_ID_AKTUELL: "eb", basisEbId: () => "eb",
  });
  vm.runInContext(klasseCode, context);
  const eintraege = [{ schuelerId: "s1" }, { meta: { name: "Manuell" } }];
  assert.deepEqual(Array.from(context.korrekturenFuerAktiveKlasse(eintraege)), [eintraege[1]]);
});

test("Beim Öffnen einer Korrektur wird der aktuelle Name in den EB-Kontext übernommen", () => {
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", schueler: [{ id: "s1", name: "Anna Neu" }] }],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "eb", basisEbId: () => "eb",
    META_DEFAULT: {}, geladenId: "x", autoSpeicherTimer: null,
    liste: [{ id: "x", schuelerId: "s1", meta: { name: "Anna Alt" }, werte: {} }],
    document: { getElementById: () => ({ value: "", classList: { contains: () => false } }) },
    renderMain() {}, renderSidebar() {}, saveDraft() {}, toggleSidebar() {}, updateHinweis() {},
  });
  vm.runInContext(klasseCode + ladeCode, context);
  context.lade("x");
  assert.equal(context.meta.name, "Anna Neu");
  assert.equal(context.offenerSchueler.name, "Anna Neu");
});

test("EB-Korrekturen einer Klasse blenden Schüler anderer Klassen aus", async () => {
  const korr = { liste: [
    { id: "passend", schuelerId: "s1", meta: { name: "Anna Alt" } },
    { id: "fremd", schuelerId: "s2", meta: { name: "Bernd" } },
    { id: "ohne-id", meta: { name: "Manuell" } },
  ] };
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", schueler: [{ id: "s1", name: "Anna Neu" }] }],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "eb", basisEbId: () => "eb",
    korrKey: () => "eb__9a",
    fetch: async () => ({ ok: true, json: async () => korr }),
    document: { getElementById: () => ({ value: "" }) },
    liste: [], geladenId: null, werte: {}, marks: {}, kommentare: {}, worturteil: "",
    renderMain() {}, renderSidebar() {}, updateHinweis() {},
  });
  vm.runInContext(klasseCode + korrekturCode, context);
  await context.ladeKorrekturenVonServer("eb");
  assert.deepEqual(Array.from(context.liste, (e) => e.id), ["passend", "ohne-id"]);
});

test("Bei Migration aus der EB-weiten Liste bleiben nur Einträge der gewählten Klasse", async () => {
  const requests = [];
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", schueler: [{ id: "s1", name: "Anna" }] }],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "eb", basisEbId: () => "eb",
    korrKey: () => "eb__9a",
    fetch: async (url) => {
      requests.push(url);
      return { ok: true, json: async () => requests.length === 1 ? {} : {
        liste: [
          { id: "passend", schuelerId: "s1" },
          { id: "fremd", schuelerId: "s2" },
        ],
      } };
    },
    document: { getElementById: () => ({ value: "" }) },
    liste: [], geladenId: null, werte: {}, marks: {}, kommentare: {}, worturteil: "",
    renderMain() {}, renderSidebar() {}, updateHinweis() {},
  });
  vm.runInContext(klasseCode + korrekturCode, context);
  await context.ladeKorrekturenVonServer("eb");
  assert.equal(requests.length, 2);
  assert.deepEqual(Array.from(context.liste, (e) => e.id), ["passend"]);
});

test("Ein alternatives EB zeigt für die Klasse nur die zugewiesene Schüler-ID", () => {
  const context = vm.createContext({
    ALLE_KLASSEN: [{ name: "9a", schueler: [{ id: "s1" }, { id: "s2" }] }],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "alt",
    location: { search: "?eb=alt&basis=basis&klasse=9a&schueler=s1" },
    URLSearchParams,
  });
  vm.runInContext(korrKeyCode + klasseCode, context);
  const eintraege = [
    { id: "s1", schuelerId: "s1" },
    { id: "s2", schuelerId: "s2" },
  ];
  assert.deepEqual(Array.from(context.korrekturenFuerAktiveKlasse(eintraege), (e) => e.id), ["s1"]);
  assert.equal(context.korrKey(), "alt__9a");
});

test("Vorlage für ein alternatives EB wird nur für die gewählte Schüler-ID angelegt", async () => {
  const context = vm.createContext({
    ALLE_KLASSEN: [],
    AKTIVE_KLASSE: "9a", EB_ID_AKTUELL: "alt", basisEbId: () => "basis",
    alternativerSchuelerId: () => "s1",
    mode: "sek1", meta: { titel: "Ersatzarbeit" }, korrDatum: "", liste: [],
    fetch: async () => ({ ok: true, json: async () => ({ klassen: [{
      name: "9a", schueler: [{ id: "s1", name: "Anna" }, { id: "s2", name: "Bernd" }],
    }] }) }),
    neueId: () => "neue-korrektur", saveListe() {}, renderSidebar() {}, updateHinweis() {},
  });
  vm.runInContext(vorlagenCode, context);
  await context.vorlagenFuerKlasse({ klasse: "9a" });
  assert.deepEqual(Array.from(context.liste, (e) => e.schuelerId), ["s1"]);
});
