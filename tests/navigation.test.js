const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("Browser-Verlauf und eingeklappte Schuljahre bleiben je Ansicht erhalten", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/navigation.js"), "utf8");
  const elements = {
    "jp-wochenansicht": { hidden: true },
    "sj-details": { open: true },
    "jp-schuljahr-details": { open: true },
    "jp-klasse-auswahl": { value: "", options: [] },
    "jp-fach-auswahl": { value: "", options: [] },
    "jp-sequenz-auswahl": { value: "", options: [] }
  };
  const store = new Map(), states = [];
  let listener;
  const ctx = vm.createContext({
    aktiverTab: "klassen", jpAktuelleAnsicht: "jahr", jpAusgewaehlteWoche: 1, jpWochenAnzahl: 0,
    document: {
      getElementById: (id) => elements[id],
      querySelectorAll: () => [elements["sj-details"], elements["jp-schuljahr-details"]],
      addEventListener() {}
    },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    history: {
      state: null,
      replaceState(state) { this.state = state; if (states.length) states[states.length - 1] = state; else states.push(state); },
      pushState(state) { this.state = state; states.push(state); }
    },
    window: { addEventListener: (type, cb) => { if (type === "popstate") listener = cb; } }
  });
  ctx.tabWechseln = (tab) => { ctx.aktiverTab = tab; ctx.navigationMerken(); };
  ctx.jahresplanungAnsicht = (ansicht) => { ctx.jpAktuelleAnsicht = ansicht; ctx.navigationMerken(); };
  ctx.jpTabellenAnsicht = (ansicht) => { elements["jp-wochenansicht"].hidden = ansicht !== "wochen"; ctx.navigationMerken(); };
  vm.runInContext(code, ctx);
  ctx.jpSchuljahrDetailsMerken(elements["sj-details"]);
  assert.equal(elements["jp-schuljahr-details"].open, false);
  elements["sj-details"].open = false;
  ctx.jpNavigationWechseln("sequenz");
  assert.equal(states.length, 2);
  assert.equal(elements["jp-schuljahr-details"].open, false);
  ctx.jpSchuljahrDetailsMerken(elements["jp-schuljahr-details"]);
  elements["jp-schuljahr-details"].open = true;
  ctx.jpSchuljahrDetailsMerken(elements["jp-schuljahr-details"]);
  elements["jp-schuljahr-details"].open = false;
  ctx.jpTabellenAnsicht("wochen");
  ctx.jahresplanungAnsicht("stundenplan");
  assert.equal(elements["jp-schuljahr-details"].open, false);
  listener({ state: states[2] });
  assert.equal(ctx.jpAktuelleAnsicht, "sequenz");
  assert.equal(elements["jp-wochenansicht"].hidden, false);
  assert.equal(elements["jp-schuljahr-details"].open, false);
  listener({ state: states[0] });
  assert.equal(ctx.aktiverTab, "klassen");
  assert.equal(elements["sj-details"].open, false);
  assert.equal(states.length, 4);
});
