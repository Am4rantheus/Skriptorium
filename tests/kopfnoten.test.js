const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const start = html.indexOf("// Kopfnoten (Sek I):");
const end = html.indexOf("// Kopfnoten als Gesamt-PDF", start);
assert.ok(start !== -1 && end !== -1, "Kopfnoten-Funktionen nicht gefunden");
const code = html.slice(start, end);

function setup(fetch) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        value: "", checked: false, innerHTML: "", textContent: "", style: {},
        classList: { add() {}, remove() {} },
      });
      return elements.get(id);
    },
    querySelectorAll() { return []; },
  };
  const klasse = { id: "klasse", name: "Klasse", typ: "klasse", schueler: [{ id: "s", name: "Test" }], faecher: [{ id: "fach", name: "Deutsch" }] };
  const saved = [];
  const messages = [];
  const context = vm.createContext({
    document, fetch, klasseById: () => klasse, neueId: () => "notiz-id",
    epWertungFarbe: () => "", epDatumText: (x) => x, esc: (x) => x,
    speichern: () => saved.push(structuredClone(klasse)),
    hinweis: (message) => messages.push(message),
    epochalNotizenLaden: async () => {}, epochalPanel: () => {},
  });
  vm.runInContext(code, context);
  const run = (expression) => vm.runInContext(expression, context);
  document.getElementById("no-klasse").value = "klasse";
  run('kopfnoteOeffnen("s")');
  document.getElementById("kopfnote-fach").value = "fach";
  return { document, klasse, saved, messages, run };
}

test("Speichern übernimmt eine ausstehende Notiz mit Datum und Wertung genau einmal", () => {
  const { document, klasse, saved, run } = setup();
  run('kopfnoteReiterWechseln("ordnung"); kopfnoteArtWaehlen("Gut")');
  document.getElementById("kopfnote-datum").value = "2026-12-04";
  document.getElementById("kopfnote-text").value = "  Beobachtung  ";
  run("kopfnoteSpeichern()");

  assert.deepEqual(JSON.parse(JSON.stringify(klasse.kopfnoten.s.ordnung)), [
    { id: "notiz-id", datum: "2026-12-04", art: "Gut", text: "Beobachtung" },
  ]);
  assert.equal(saved.at(-1).kopfnoten.s.ordnung.length, 1);
});

test("Eine bereits hinzugefügte oder leere Notiz wird beim Speichern nicht dupliziert", async () => {
  const { document, klasse, run } = setup();
  document.getElementById("kopfnote-text").value = "Bereits hinzugefügt";
  await run("kopfnoteNotizHinzufuegen()");
  run("kopfnoteSpeichern()");
  assert.equal(klasse.kopfnoten.s.mitarbeit.length, 1);
  run('kopfnoteOeffnen("s"); kopfnoteSpeichern()');
  assert.equal(klasse.kopfnoten.s.mitarbeit.length, 1);
});

test("Speichern übernimmt die Epochalnotiz-Option und meldet deren Fehler", async () => {
  let request;
  const { document, klasse, messages, run } = setup(async (url, options) => {
    request = { url, body: JSON.parse(options.body) };
    return { ok: false, json: async () => ({ fehler: "Testfehler" }) };
  });
  run('kopfnoteArtWaehlen("Sehr gut")');
  document.getElementById("kopfnote-text").value = "Epochal übernehmen";
  document.getElementById("kopfnote-epochal").checked = true;
  run("kopfnoteSpeichern()");
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(klasse.kopfnoten.s.mitarbeit[0].text, "Epochal übernehmen");
  assert.equal(request.url, "/api/epochalnotiz");
  assert.equal(request.body.notiz, "Epochal übernehmen");
  assert.equal(request.body.tag, "Mitarbeit");
  assert.equal(request.body.wertung, "Sehr gut");
  assert.equal(request.body.fachId, "fach");
  assert.match(messages.at(-1), /Epochalnotiz konnte nicht festgehalten werden: Testfehler/);
});
