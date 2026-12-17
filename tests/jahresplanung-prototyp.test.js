const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const start = html.indexOf("let jpWochenStart =");
const end = html.indexOf("</script>", start);
assert.ok(start !== -1 && end !== -1);
const script = html.slice(start, end).replace(/jpSequenzRendern\(\);\s*$/, "");

function setup() {
  function element() {
    return {
      children: [], events: {}, value: "", textContent: "",
      appendChild(child) { this.children.push(child); },
      insertRow() { const row = element(); this.children.push(row); return row; },
      insertCell() { const cell = element(); this.children.push(cell); return cell; },
      setAttribute() {},
      addEventListener(name, callback) { this.events[name] = callback; },
      add(option) { this.children.push(option); },
      set innerHTML(value) { if (!value) this.children = []; },
    };
  }
  const rows = element();
  const status = element();
  const document = {
    getElementById(id) { return { "jp-sequenzzeilen": rows, "jp-sequenzmeldung": status }[id]; },
    createElement: element,
  };
  const context = vm.createContext({ document, Option: function (text, value) { this.text = text; this.value = value; } });
  vm.runInContext(script, context);
  vm.runInContext("jpStundenplanRendern = () => { renderCount++; };", context);
  context.renderCount = 0;
  context.jpSequenzRendern();
  return { context, rows, status };
}

test("Sequenzstunden übernehmen Eingaben und verhindern doppelte Termine", () => {
  const { context, rows, status } = setup();
  const auswahl = rows.children[0].children[1].children[0];
  auswahl.value = "di2";
  auswahl.events.change();
  assert.equal(auswahl.value, "mo1");
  assert.match(status.textContent, /bereits belegt/);
  auswahl.value = "";
  auswahl.events.change();
  assert.equal(vm.runInContext("jpStunden[0].termin", context), "");
  const thema = rows.children[0].children[2].children[0];
  thema.value = "Neue Stunde";
  thema.events.input();
  assert.equal(vm.runInContext("jpStunden[0].thema", context), "Neue Stunde");
  assert.equal(context.renderCount, 2);
});

test("Ungeplante Beispielstunden werden ergänzt und ISO-Kalenderwochen korrekt ermittelt", () => {
  const { context, rows } = setup();
  context.jpStundeHinzufuegen();
  assert.equal(rows.children.length, 4);
  assert.equal(vm.runInContext("jpStunden[3].termin", context), "");
  assert.equal(context.jpKalenderwoche(new Date(Date.UTC(2026, 11, 28))), 53);
  assert.equal(context.jpKalenderwoche(new Date(Date.UTC(2027, 0, 4))), 1);
});

test("Nur gültige Schuljahre bestimmen den Kalenderzeitraum", () => {
  const { context } = setup();
  context.aktivesSchuljahr = "2026/27";
  assert.equal(context.jpAnfangsjahr(), 2026);
  context.aktivesSchuljahr = "2026/2027";
  assert.equal(context.jpAnfangsjahr(), 2026);
  context.aktivesSchuljahr = "2026/30";
  assert.equal(context.jpAnfangsjahr(), null);
});
