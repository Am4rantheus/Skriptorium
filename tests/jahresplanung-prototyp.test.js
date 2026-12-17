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
