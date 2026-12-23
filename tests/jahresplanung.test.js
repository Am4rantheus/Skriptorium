const test = require("node:test");
const assert = require("node:assert/strict");
const { berechneStunden, unterrichtsRaster, icsEintraege, planValidieren, schuljahrBereich, kalenderAktualisieren, unterrichtsfrei, zeitfensterEnde, slotZeitraum, aOderBWoche, ersterMontagNachSommerferien, stundenplan24SlotTreffer, stundenplan24GleicheGruppe, stundenplan24GruppenTreffer } = require("../public/jahresplanung.js");

function basisPlan() {
  return {
    zeiten: [
      { von: "08:00", bis: "08:45" },
      { von: "08:50", bis: "09:35" },
      { von: "09:55", bis: "10:40" }
    ],
    versionen: [{
      abDatum: "2026-08-01",
      slots: [
        { id: "mo-1", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" },
        { id: "di-1", tag: 2, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" },
        { id: "mi-1", tag: 3, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
      ]
    }],
    ausnahmen: [],
    ereignisse: []
  };
}

function klassenMitStunden(anzahl = 3) {
  return [{
    id: "k", name: "8a", schuljahr: "2026/27",
    sequenzplaene: [{
      id: "seq", fachId: "g", titel: "Europa", lernbereich: "Geschichte",
      stunden: Array.from({ length: anzahl }, (_, index) => ({ id: "h" + (index + 1), thema: "Thema " + (index + 1), tags: ["🧭"] }))
    }]
  }];
}

test("Kursgruppierung verlangt gleiche Unterrichtsnummer und widerspruchsfreie Quelldaten", () => {
  const a = { datum: "2026-08-03", klasse: "5a", nr: "123", stunde: 3, fach: "GEWI", lehrer: "AB", beginn: "10:00", ende: "10:45", raum: "101" };
  const b = { ...a, klasse: "5b" };
  assert.equal(stundenplan24GleicheGruppe(a, b), true);
  assert.equal(stundenplan24GleicheGruppe(a, { ...b, nr: "124" }), false);
  assert.equal(stundenplan24GleicheGruppe(a, { ...b, raum: "102" }), false);
  assert.equal(stundenplan24GleicheGruppe(a, { ...b, datum: "2026-08-04" }), false);
  assert.equal(stundenplan24GleicheGruppe(a, { ...b, fachGeaendert: true }), false);
  assert.equal(stundenplan24GleicheGruppe({ ...a, lehrer: "" }, { ...b, lehrer: "" }), false);
  assert.equal(stundenplan24GleicheGruppe({ ...a, nr: "" }, { ...b, nr: "" }), false);
});

test("Eine bestätigte Zuordnung gilt für gleiche Kurszeilen, widersprüchliche Zuordnungen bleiben mehrdeutig", () => {
  const plan = basisPlan();
  const kurs = { datum: "2026-08-03", klasse: "5a", nr: "123", stunde: 1, fach: "GEWI",
    kurs: "GEWI", lehrer: "AB", beginn: "08:00", ende: "08:45", raum: "101" };
  const zeilen = [kurs, { ...kurs, klasse: "5b" }];
  const klassen = [{ id: "k", name: "Kurs", faecher: [{ id: "g", name: "Geschichte" }] },
    { id: "k2", name: "Anderer Kurs", faecher: [{ id: "g", name: "Geschichte" }] }];
  plan.stundenplan24Zuordnungen = [{ klasse: "5a", kurs: "GEWI", fach: "GEWI", klasseId: "k", fachId: "g" }];
  assert.deepEqual(stundenplan24GruppenTreffer(plan, klassen, zeilen[1], kurs.datum, zeilen).map((x) => x.id), ["mo-1"]);
  plan.versionen[0].slots.push({ ...plan.versionen[0].slots[0], id: "parallel", klasseId: "k2" });
  plan.stundenplan24Zuordnungen.push({ klasse: "5b", kurs: "GEWI", fach: "GEWI", klasseId: "k2", fachId: "g" });
  assert.equal(stundenplan24GruppenTreffer(plan, klassen, kurs, kurs.datum, zeilen).length, 2);
});
test("Bestätigte Stundenplan24-Zuordnung berücksichtigt Klasse, Kurs, Fach, A/B-Woche und Doppelstunden", () => {
  const plan = basisPlan();
  plan.aWocheStart = "2026-08-03";
  plan.versionen[0].slots = [{ ...plan.versionen[0].slots[0], woche: "A", modus: "doppel" }];
  const klassen = [{ id: "k", name: "5a", faecher: [{ id: "g", name: "Geschichte" }] }];
  const extern = { klasse: "05A", kurs: "Gruppe 1", fach: "GE", stunde: 2 };
  assert.equal(stundenplan24SlotTreffer(plan, klassen, extern, "2026-08-03").length, 0);
  plan.stundenplan24Zuordnungen = [{ klasse: "05A", kurs: "Gruppe 1", fach: "GE", klasseId: "k", fachId: "g" }];
  assert.deepEqual(stundenplan24SlotTreffer(plan, klassen, extern, "2026-08-03").map((x) => x.id), ["mo-1"]);
  assert.equal(stundenplan24SlotTreffer(plan, klassen, { ...extern, kurs: "Gruppe 2" }, "2026-08-03").length, 0);
  assert.equal(stundenplan24SlotTreffer(plan, klassen, extern, "2026-08-10").length, 0);
  assert.equal(stundenplan24SlotTreffer(plan, klassen, { ...extern, fach: "DE" }, "2026-08-03").length, 0);
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.stundenplan24Zuordnungen.push({ ...plan.stundenplan24Zuordnungen[0], fach: "ge" });
  assert.ok(planValidieren(plan, "2026/27").some((x) => /mehrfach/.test(x)));
});

test("A- und B-Wochen wechseln über Ferien und den Jahreswechsel fortlaufend", () => {
  const plan = basisPlan();
  plan.aWocheStart = "2026-08-03";
  plan.versionen[0].slots = [
    { id: "a", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g", woche: "A" },
    { id: "b", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g", woche: "B" }
  ];
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  const ferien = [{ art: "ferien", start: "2026-08-10", ende: "2026-08-16", name: "Ferien" }];
  const stunden = berechneStunden(plan, klassenMitStunden(3), "2026/27", ferien, "2026-08-01").stunden;
  assert.deepEqual(stunden.map((x) => [x.datum, x.slot.id]), [["2026-08-03", "a"], ["2026-08-17", "a"], ["2026-08-24", "b"]]);
  assert.notEqual(aOderBWoche(plan, "2026-12-28"), aOderBWoche(plan, "2027-01-04"));
  plan.versionen[0].slots.push({ ...plan.versionen[0].slots[0], id: "konflikt", woche: "beide" });
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
});

test("Erste A-Woche beginnt am Montag nach dem Ende der Sommerferien", () => {
  const ferien = [
    { art: "ferien", name: "Sommerferien", start: "2026-07-20", ende: "2026-08-16" },
    { art: "ferien", name: "Herbstferien", start: "2026-10-12", ende: "2026-10-23" }
  ];
  assert.equal(ersterMontagNachSommerferien(ferien, "2026/27"), "2026-08-17");
  assert.equal(ersterMontagNachSommerferien([], "2026/27"), null);
});

test("Unterrichtsraster nummeriert Unterrichtsstunden je Fach chronologisch", () => {
  const plan = basisPlan();
  const berechnet = berechneStunden(plan, klassenMitStunden(3), "2026/27", [], "2026-08-01");
  const raster = unterrichtsRaster(plan, "2026/27", [], "k", "g", berechnet);
  assert.deepEqual(raster.filter((x) => x.slot).slice(0, 9).map((x) => [x.datum, x.laufendeNummer]), [
    ["2026-08-03", 1], ["2026-08-04", 2], ["2026-08-05", 3],
    ["2026-08-10", 4], ["2026-08-11", 5], ["2026-08-12", 6],
    ["2026-08-17", 7], ["2026-08-18", 8], ["2026-08-19", 9]
  ]);
});

test("Jahresbereich und Planvalidierung prüfen Zeitfenster und Überschneidungen", () => {
  assert.deepEqual(schuljahrBereich("2026/27"), { start: "2026-08-01", ende: "2027-07-31" });
  assert.equal(schuljahrBereich("2026/29"), null);
  const plan = basisPlan();
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.versionen[0].slots.push({ id: "mo-2", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" });
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
  const historisch = basisPlan();
  historisch.zeiten = [{ von: "09:00", bis: "09:45" }];
  historisch.versionen.push({ abDatum: "2027-01-01", zeiten: historisch.zeiten, slots: [] });
  assert.deepEqual(planValidieren(historisch, "2026/27"), []);
});

test("Stundenlänge wird aus der Startzeit berechnet und Pausen entstehen durch Zeitlücken", () => {
  const plan = {
    zeiten: [{ von: "08:00" }, { von: "09:00" }],
    dauerMinuten: 45,
    versionen: [{ abDatum: "2026-08-01", dauerMinuten: 45, zeiten: [{ von: "08:00" }, { von: "09:00" }],
      slots: [
        { id: "mo-1", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" },
        { id: "mo-2", tag: 1, slot: 2, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
      ] }],
    ausnahmen: [], ereignisse: []
  };
  assert.equal(zeitfensterEnde(plan.zeiten, 0, 45), "08:45");
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.zeiten[1].von = "08:40";
  plan.versionen[0].zeiten[1].von = "08:40";
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
});

test("Doppelstunden dauern ohne Zwischenpause genau zwei Stundeneinheiten", () => {
  const plan = basisPlan();
  plan.zeiten = [{ von: "09:10" }, { von: "10:00" }, { von: "10:50" }];
  plan.dauerMinuten = 45;
  plan.versionen[0].doppelOhnePause = true;
  const slot = plan.versionen[0].slots[0];
  slot.modus = "doppel";
  assert.deepEqual(slotZeitraum(slot, plan.zeiten, 45), { von: "09:10", bis: "10:40" });
  assert.deepEqual(slotZeitraum(slot, plan.zeiten, 45, false), { von: "09:10", bis: "10:45" });
  assert.deepEqual(slotZeitraum({ ...slot, von: "09:15" }, plan.zeiten, 45), { von: "09:15", bis: "10:45" });
  plan.versionen[0].slots.push({ id: "aufsicht", tag: 1, slot: 0, modus: "einzel", art: "aufsicht", von: "10:40", bis: "10:50", ort: "Hof" });
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.versionen[0].slots.at(-1).von = "10:35";
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
});

test("Jahresraster berücksichtigt Versionen, Ferien, belegte und ausgefallene Stunden", () => {
  const plan = basisPlan();
  plan.versionen.push({ abDatum: "2026-08-10", name: "Nach den Ferien", slots: [
    { id: "do", tag: 4, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
  ] });
  plan.ausnahmen.push({ stundeId: "h1", typ: "ausfall", vonDatum: "2026-08-03" });
  const ferien = [{ art: "ferien", start: "2026-08-05", ende: "2026-08-07", name: "Ferien" }];
  const berechnet = berechneStunden(plan, klassenMitStunden(2), "2026/27", ferien, "2026-08-01");
  const raster = unterrichtsRaster(plan, "2026/27", ferien, "k", "g", berechnet);
  assert.equal(raster.find((x) => x.datum === "2026-08-03").art, "ausfall");
  assert.equal(raster.find((x) => x.datum === "2026-08-04").stunde.stundeId, "h1");
  assert.equal(raster.find((x) => x.datum === "2026-08-05").art, "unterrichtsfrei");
  assert.equal(raster.some((x) => x.datum === "2026-08-11"), false);
  assert.equal(raster.find((x) => x.datum === "2026-08-13").stunde.stundeId, "h2");
  assert.equal(raster.find((x) => x.datum === "2026-08-20").stunde, null);
});

test("Zukünftige Stundenplanversionen verschieben Sequenztermine, erhalten aber Inhalte", () => {
  const plan = basisPlan();
  const klassen = klassenMitStunden(3);
  const vorher = berechneStunden(plan, klassen, "2026/27", [], "2026-08-03");
  plan.versionen.push({ abDatum: "2026-08-04", name: "Neuer Plan", slots: [
    { id: "do", tag: 4, slot: 2, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
  ] });
  const nachher = berechneStunden(plan, klassen, "2026/27", [], "2026-08-03");
  assert.deepEqual(nachher.stunden.map((x) => x.datum), ["2026-08-03", "2026-08-06", "2026-08-13"]);
  assert.deepEqual(nachher.stunden.map((x) => [x.stundeId, x.thema]), vorher.stunden.map((x) => [x.stundeId, x.thema]));
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
});

test("Nicht zugeordnete Stunden behalten Inhalt und Kennung bei Stundenplanänderung", () => {
  const plan = basisPlan();
  const klassen = klassenMitStunden(0);
  klassen[0].unzugeordneteStunden = [{ id: "offen", fachId: "g", startDatum: "2026-08-04",
    startPosition: 1, thema: "Einführung", material: "Karte", tags: ["🧭"] }];
  const vorher = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01").stunden[0];
  assert.equal(vorher.datum, "2026-08-04");
  assert.equal(vorher.sequenzOffen, true);
  plan.versionen.push({ abDatum: "2026-08-04", slots: [
    { id: "do", tag: 4, slot: 2, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
  ] });
  const nachher = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01").stunden[0];
  assert.equal(nachher.datum, "2026-08-06");
  assert.equal(nachher.stundeId, vorher.stundeId);
  assert.equal(nachher.thema, "Einführung");
  assert.equal(nachher.material, "Karte");
});

test("Ausgewählte Startposition folgt auch früheren Stundenplanterminen ohne Vergangenes zu ändern", () => {
  const plan = basisPlan();
  const klassen = klassenMitStunden(1);
  klassen[0].sequenzplaene[0].startDatum = "2026-08-10";
  klassen[0].sequenzplaene[0].startPosition = 3;
  assert.equal(berechneStunden(plan, klassen, "2026/27", [], "2026-08-06").stunden[0].datum, "2026-08-10");
  plan.versionen.push({ abDatum: "2026-08-06", slots: [
    { id: "do", tag: 4, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" },
    ...plan.versionen[0].slots
  ] });
  const ergebnis = berechneStunden(plan, klassen, "2026/27", [], "2026-08-06");
  assert.equal(ergebnis.stunden[0].datum, "2026-08-06");
  assert.equal(ergebnis.stunden[0].stundeId, "h1");
});

test("Schulinterne freie Tage verschieben Sequenztermine und sperren den Stundenplan", () => {
  const plan = basisPlan();
  plan.ereignisse.push({ id: "frei", start: "2026-08-03", ende: "2026-08-03", titel: "Beweglicher Ferientag", art: "freier-tag" });
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03"), true);
  assert.equal(berechneStunden(plan, klassenMitStunden(1), "2026/27", [], "2026-08-01").stunden[0].datum, "2026-08-04");
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
});

test("Schulfreie Ereignisse blockieren nur die gewählte Stufe und alte freie Tage bleiben global", () => {
  const plan = basisPlan();
  plan.ereignisse.push({ id: "termin", start: "2026-08-03", ende: "2026-08-03",
    titel: "Notenstopp", art: "notenstopp", stufe: "sek2", schulfrei: true });
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03", "sek1"), false);
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03", "sek2"), true);
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03"), false);
  const klassen = klassenMitStunden(1);
  klassen[0].stufe = "sek2";
  assert.equal(berechneStunden(plan, klassen, "2026/27", [], "2026-08-01").stunden[0].datum, "2026-08-04");
  klassen[0].stufe = "sek1";
  assert.equal(berechneStunden(plan, klassen, "2026/27", [], "2026-08-01").stunden[0].datum, "2026-08-03");
  plan.ereignisse[0] = { id: "alt", start: "2026-08-03", ende: "2026-08-03", titel: "Frei", art: "freier-tag" };
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03"), true);
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03", "sek1"), true);
});

test("Parallelklassen führen dieselbe Fachsequenz unabhängig nach ihren eigenen Wochen-Slots fort", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.push({ id: "fr-k2", tag: 5, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k2", fachId: "g" });
  plan.ausnahmen.push({ stundeId: "h1", typ: "ausfall", vonDatum: "2026-08-03" });
  const klassen = klassenMitStunden(2);
  klassen.push({
    id: "k2", name: "8b", schuljahr: "2026/27",
    sequenzplaene: [{ id: "seq2", fachId: "g", titel: "Europa", startDatum: "2026-08-01",
      stunden: [{ id: "k2-h1" }, { id: "k2-h2" }] }]
  });
  const { stunden } = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01");
  assert.deepEqual(stunden.filter((x) => x.klasseId === "k").map((x) => x.datum), ["2026-08-04", "2026-08-05"]);
  assert.deepEqual(stunden.filter((x) => x.klasseId === "k2").map((x) => x.datum), ["2026-08-07", "2026-08-14"]);
});

test("Schulinterne Ereignisse lassen sich ohne Stundenplan speichern", () => {
  assert.deepEqual(planValidieren({
    zeiten: [], versionen: [], ausnahmen: [],
    ereignisse: [{ start: "2026-09-10", ende: "2026-09-10", titel: "Zeugnisausgabe" }]
  }, "2026/27"), []);
});

test("Geplante Leistungsbewertung bleibt beim Ausfall an der Sequenzstunde", () => {
  const plan = basisPlan();
  const klassen = klassenMitStunden(2);
  klassen[0].sequenzplaene[0].stunden[0].leistungsbewertung = { bezeichnung: "Test", ebId: "eb1" };
  plan.ausnahmen.push({ stundeId: "h1", typ: "ausfall", vonDatum: "2026-08-03" });
  const ergebnis = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01");
  assert.equal(ergebnis.stunden[0].datum, "2026-08-04");
  assert.deepEqual(ergebnis.stunden[0].leistungsbewertung, { bezeichnung: "Test", ebId: "eb1" });
});

test("Ausfall verschiebt die betroffene Sequenzstunde und alle folgenden passenden Stunden", () => {
  const plan = basisPlan();
  plan.ausnahmen.push({ stundeId: "h1", typ: "ausfall", vonDatum: "2026-08-03" });
  const { stunden, ausfaelle } = berechneStunden(plan, klassenMitStunden(), "2026/27", [], "2026-08-01");
  assert.deepEqual(stunden.map((x) => x.datum), ["2026-08-04", "2026-08-05", "2026-08-10"]);
  assert.equal(ausfaelle[0].datum, "2026-08-03");
});

test("Mehrere Fachstunden am selben Tag werden chronologisch vorgeschlagen", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.unshift({ id: "mo-3", tag: 1, slot: 3, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" });
  let result = berechneStunden(plan, klassenMitStunden(3), "2026/27", [], "2026-08-01");
  assert.deepEqual(result.stunden.map((x) => [x.datum, x.slot.slot]), [["2026-08-03", 1], ["2026-08-03", 3], ["2026-08-04", 1]]);
  plan.ausnahmen.push({ stundeId: "h1", typ: "ausfall", vonDatum: "2026-08-03" });
  result = berechneStunden(plan, klassenMitStunden(2), "2026/27", [], "2026-08-01");
  assert.deepEqual(result.stunden.map((x) => [x.datum, x.slot.slot]), [["2026-08-03", 3], ["2026-08-04", 1]]);
});

test("Verlegung innerhalb derselben Woche ändert nicht den Vorschlag der folgenden Stunde", () => {
  const plan = basisPlan();
  plan.ausnahmen.push({ stundeId: "h1", typ: "verlegung", vonDatum: "2026-08-03", zielDatum: "2026-08-04", zielSlot: 1 });
  const { stunden } = berechneStunden(plan, klassenMitStunden(), "2026/27", [], "2026-08-01");
  assert.deepEqual(stunden.map((x) => x.datum), ["2026-08-04", "2026-08-05", "2026-08-10"]);
});

test("Vorgezogene Stunde behält ihr Thema und erscheint im Raster am zusätzlichen Ziel", () => {
  const plan = basisPlan();
  const klassen = klassenMitStunden(3);
  plan.ausnahmen.push({ stundeId: "h3", typ: "verlegung", vonDatum: "2026-08-05",
    zielDatum: "2026-08-04", zielSlot: 2, quelle: "stundenplan24", flexiblesZiel: true });
  const result = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01");
  assert.deepEqual(result.stunden.map((x) => [x.stundeId, x.datum, x.slot.slot]), [
    ["h1", "2026-08-03", 1], ["h2", "2026-08-04", 1], ["h3", "2026-08-04", 2]
  ]);
  const raster = unterrichtsRaster(plan, "2026/27", [], "k", "g", result);
  assert.equal(raster.find((x) => x.datum === "2026-08-04" && x.slot?.slot === 2).stunde.stundeId, "h3");
  assert.equal(raster.find((x) => x.datum === "2026-08-05").art, "verlegt");
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.versionen[0].slots.push({ id: "besetzt", tag: 2, slot: 2, modus: "einzel", art: "frei", name: "Konferenz" });
  const konflikt = berechneStunden(plan, klassen, "2026/27", [], "2026-08-01");
  assert.equal(konflikt.stunden[2].datum, "2026-08-05");
  assert.equal(konflikt.konflikte.length, 1);
});

test("Verlegung in eine spätere Woche verschiebt nachfolgende Sequenzstunden", () => {
  const plan = basisPlan();
  plan.ausnahmen.push({ stundeId: "h1", typ: "verlegung", vonDatum: "2026-08-03", zielDatum: "2026-08-10", zielSlot: 1 });
  const { stunden } = berechneStunden(plan, klassenMitStunden(), "2026/27", [], "2026-08-01");
  assert.deepEqual(stunden.map((x) => x.datum), ["2026-08-10", "2026-08-11", "2026-08-12"]);
});

test("Bei Verlegung in eine spätere Woche beginnen Folgestunden nach dem Zielslot", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.push({ id: "mo-3", tag: 1, slot: 3, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" });
  plan.ausnahmen.push({ stundeId: "h1", typ: "verlegung", vonDatum: "2026-08-03", zielDatum: "2026-08-10", zielSlot: 3 });
  const result = berechneStunden(plan, klassenMitStunden(2), "2026/27", [], "2026-08-01");
  assert.deepEqual(result.stunden.map((x) => [x.datum, x.slot.slot]), [["2026-08-10", 3], ["2026-08-11", 1]]);
});

test("Ferien und Feiertage werden bei automatisch vorgeschlagenen Terminen übersprungen", () => {
  const { stunden } = berechneStunden(basisPlan(), klassenMitStunden(1), "2026/27", [
    { art: "ferien", start: "2026-08-03", ende: "2026-08-07" }
  ], "2026-08-01");
  assert.equal(stunden[0].datum, "2026-08-10");
});

test("Gespeicherte Ferientage ändern Vorschläge nicht beim Verstreichen der Zeit", () => {
  const plan = basisPlan();
  const ferien = [{ art: "ferien", start: "2026-08-03", ende: "2026-08-07", name: "Sommerferien" }];
  plan.kalenderVersionen = kalenderAktualisieren(plan, ferien, "2026/27", "2026-08-01");
  const vorher = berechneStunden(plan, klassenMitStunden(1), "2026/27", [], "2026-08-01");
  const spaeter = berechneStunden(JSON.parse(JSON.stringify(plan)), klassenMitStunden(1), "2026/27", [], "2026-08-08");
  assert.equal(vorher.stunden[0].datum, "2026-08-10");
  assert.equal(spaeter.stunden[0].datum, "2026-08-10");
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03"), true);
});

test("Kalenderwechsel betrifft nur Termine ab dem Änderungsdatum", () => {
  const plan = basisPlan();
  const alt = [{ art: "feiertag", start: "2026-08-03", ende: "2026-08-03", name: "Feiertag" }];
  plan.kalenderVersionen = kalenderAktualisieren(plan, alt, "2026/27", "2026-08-01");
  const vorher = berechneStunden(plan, klassenMitStunden(3), "2026/27", [], "2026-08-04");
  const neu = [{ art: "ferien", start: "2026-08-10", ende: "2026-08-10", name: "Ferien" }];
  plan.kalenderVersionen = kalenderAktualisieren(plan, neu, "2026/27", "2026-08-05");
  const nachher = berechneStunden(plan, klassenMitStunden(3), "2026/27", [], "2026-08-06");
  assert.equal(vorher.stunden[0].datum, "2026-08-04");
  assert.equal(nachher.stunden[0].datum, "2026-08-04");
  assert.equal(nachher.stunden[2].datum, "2026-08-11");
  assert.equal(unterrichtsfrei(plan, [], "2026-08-03"), true);
  assert.equal(unterrichtsfrei(plan, [], "2026-08-10"), true);
  assert.deepEqual(kalenderAktualisieren(plan, neu, "2026/27", "2026-08-06"), plan.kalenderVersionen);
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
});

test("Nachträglich geladene Ferien überschreiben keine vergangenen Vorschläge", () => {
  const plan = basisPlan();
  plan.kalenderVersionen = kalenderAktualisieren(plan, [
    { art: "ferien", start: "2026-08-03", ende: "2026-08-05", name: "Ferien" }
  ], "2026/27", "2026-08-04");
  const result = berechneStunden(plan, klassenMitStunden(2), "2026/27", [], "2026-08-04");
  assert.deepEqual(result.stunden.map((x) => x.datum), ["2026-08-03", "2026-08-10"]);
});

test("Aufsichtsslots werden nicht als Fachtermine für Sequenzstunden verwendet", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.unshift({ id: "mo-aufsicht", tag: 1, slot: 2, modus: "einzel", art: "aufsicht", ort: "Pausenhof" });
  const { stunden } = berechneStunden(plan, klassenMitStunden(1), "2026/27", [], "2026-08-01");
  assert.equal(stunden[0].slot.art, "unterricht");
  assert.equal(stunden[0].slot.slot, 1);
});

test("Pausenaufsichten besitzen eigene Zeiten und dürfen Unterricht nicht überschneiden", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.push({ id: "pause", tag: 1, slot: 0, modus: "einzel", art: "aufsicht", ort: "Hof", von: "09:35", bis: "09:55" });
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.versionen[0].slots[3].von = "08:40";
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
  plan.versionen[0].slots[3].bis = "08:30";
  assert.ok(planValidieren(plan, "2026/27").some((x) => /Beginn- und Endzeiten/.test(x)));
});

test("Freie Stunden blockieren Zeitfenster und benötigen einen Namen", () => {
  const plan = basisPlan();
  plan.versionen[0].slots.push({ id: "frei", tag: 1, slot: 2, modus: "doppel", art: "frei", name: "Konferenz", ort: "A1" });
  assert.deepEqual(planValidieren(plan, "2026/27"), []);
  plan.versionen[0].slots.push({ id: "belegt", tag: 1, slot: 3, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" });
  assert.ok(planValidieren(plan, "2026/27").some((x) => /überschneiden/.test(x)));
  plan.versionen[0].slots[3].name = " ";
  assert.ok(planValidieren(plan, "2026/27").some((x) => /Bezeichnung/.test(x)));
});

test("Ungültige Sammlungstypen werden abgelehnt statt eine Ausnahme auszulösen", () => {
  const plan = { zeiten: {}, versionen: {}, ausnahmen: {}, ereignisse: {}, kalenderVersionen: {} };
  assert.ok(planValidieren(plan, "2026/27").length >= 5);
});

test("ICS-Import übernimmt ganztägige und mehrtägige Termine mit RFC-Text-Escapes", () => {
  const events = icsEintraege([
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20260909",
    "DTEND;VALUE=DATE:20260911",
    "SUMMARY:Zeugnis\\, Ausgabe",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "DTSTART;TZID=Europe/Berlin:20261012T080000",
    "SUMMARY:Elternabend",
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n"));
  assert.deepEqual(events, [
    { start: "2026-09-09", end: "2026-09-10", titel: "Zeugnis, Ausgabe" },
    { start: "2026-10-12", end: "2026-10-12", titel: "Elternabend" }
  ]);
});

test("ICS-Import lehnt wiederkehrende Termine und fehlerhafte Datumsbereiche klar ab", () => {
  assert.throws(() => icsEintraege("BEGIN:VEVENT\nDTSTART;VALUE=DATE:20260909\nRRULE:FREQ=YEARLY\nEND:VEVENT"), /Wiederkehrende Termine/);
  assert.throws(() => icsEintraege("BEGIN:VEVENT\nDTSTART;VALUE=DATE:20260231\nEND:VEVENT"), /gültiges DTSTART/);
});
