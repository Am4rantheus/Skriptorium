const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/eb-viewer.html"), "utf8");
function section(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return html.slice(a, b);
}
const code = section("function aktuellesFach(", "let alternativeNoten") +
  section("function notizSchueler(", "// als Base64");

function setup(fach = "Geschichte") {
  const felder = {};
  const element = (id) => felder[id] || (felder[id] = { value: "", checked: false, textContent: "", classList: { add() {}, remove() {} } });
  let request, meldung = "";
  const context = vm.createContext({
    ALLE_KLASSEN: [{ id: "klasse", name: "9a", faecher: [{ id: "mathe", name: "Mathe" }, { id: "geschichte", name: "Geschichte" }] }],
    ALLE_EBS: [{ id: "arbeit", fach }], EB_ID_AKTUELL: "arbeit", AKTIVE_KLASSE: "9a",
    EB_DATEI: "Arbeit", meta: { titel: "Arbeit" }, worturteil: "",
    geladenId: "eintrag", liste: [{ id: "eintrag", schuelerId: "s1", meta: { name: "Anna" } }],
    offenerSchueler: { id: "s1", name: "Anna" },
    schuelerNameAktuell: (sid, fallback) => fallback,
    document: { getElementById: element }, ebGeladen: () => false,
    updateHinweis: (m) => { meldung = m; },
    fetch: async (url, opts) => { request = { url, body: JSON.parse(opts.body) }; return { ok: true, json: async () => ({ ok: true }) }; },
  });
  vm.runInContext(code, context);
  return { context, element, request: () => request, meldung: () => meldung };
}

test("Epochalnotiz verwendet das Fach des aktuellen Erwartungsbilds statt des ersten Klassenfachs", async () => {
  const { context, element, request } = setup();
  context.notizDialogOeffnen();
  assert.equal(element("notiz-fach").textContent, "Geschichte");
  element("notiz-text").value = "Beobachtung";
  element("notiz-pdf").checked = false;
  await context.notizSpeichern();
  assert.equal(request().url, "/api/epochalnotiz");
  assert.equal(request().body.fachId, "geschichte");
  assert.equal(request().body.schuelerId, "s1");
});

test("Epochalnotiz ohne passendes Fach wird nicht gespeichert", async () => {
  const { context, element, request, meldung } = setup("Biologie");
  context.notizDialogOeffnen();
  assert.match(meldung(), /nicht zugeordnet/);
  element("notiz-text").value = "Beobachtung";
  await context.notizSpeichern();
  assert.equal(request(), undefined);
  assert.match(meldung(), /nicht gespeichert/);
});

test("Notenverwaltung öffnet für zugeordnete Personen die alternative Arbeit mit ursprünglicher Leistung", () => {
  const index = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const start = index.indexOf("function ebFuerSchueler("), end = index.indexOf("// Auswertung (Klassenübersicht", start);
  assert.ok(start >= 0 && end > start);
  const klasse = { id: "klasse", name: "9a", schueler: [{ id: "s1", name: "Anna" }, { id: "s2", name: "Bernd" }] };
  const context = vm.createContext({
    klasseById: () => klasse,
    document: { getElementById: (id) => ({ value: id === "no-fach" ? "fach" : "klasse" }) },
    noten: { tabellen: { "klasse|fach": { leistungen: [{ ebId: "basis", ebAlternativen: { s1: "alternative" } }] } } },
    window: { location: {} },
  });
  vm.runInContext(index.slice(start, end), context);
  context.ebFuerSchueler("basis", "s1");
  const alternative = new URL(context.window.location.href, "http://localhost");
  assert.equal(alternative.searchParams.get("eb"), "alternative");
  assert.equal(alternative.searchParams.get("basis"), "basis");
  context.ebFuerSchueler("basis", "s2");
  const original = new URL(context.window.location.href, "http://localhost");
  assert.equal(original.searchParams.get("eb"), "basis");
  assert.equal(original.searchParams.has("basis"), false);
});
