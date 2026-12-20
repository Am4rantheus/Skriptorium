"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const https = require("node:https");
const {
  kommendePlanwoche, planwocheAbStart, stundenplan24LehrerIndexParsen,
  stundenplanAenderungenParsen, stundenplanTagParsen, wochenplanAbrufen
} = require("../stundenplan24");

test("Stundenplan24 berechnet die kommende Woche anhand der deutschen Ortszeit", () => {
  assert.deepEqual(kommendePlanwoche(new Date("2026-03-29T22:30:00Z")), [
    "2026-04-06", "2026-04-07", "2026-04-08", "2026-04-09", "2026-04-10"
  ]);
});

test("Stundenplan24 liefert Datumswerte für eine gewählte Montag-bis-Freitag-Woche", () => {
  assert.deepEqual(planwocheAbStart("2026-12-21"), [
    "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"
  ]);
  assert.throws(() => planwocheAbStart("2026-12-20"), /Montag/);
});

test("Stundenplan24 erfasst Lehrerstunden, Vertretungen, Zeiten, Pausen und Tageshinweise", () => {
  const katalog = `<VpMobil><Kl><Kurz>8a</Kurz><Unterricht>
    <Ue><UeNr UeFa="MA" UeLe="AB">300</UeNr></Ue>
    <Ue><UeNr UeFa="DE" UeLe="AB">301</UeNr></Ue>
  </Unterricht></Kl></VpMobil>`;
  const index = stundenplan24LehrerIndexParsen(katalog);
  const xml = `<VpMobil><Kl><Kurz>8a</Kurz><Pl>
    <Std><St>1</St><Beginn>08:00</Beginn><Ende>08:45</Ende><Fa FaAe="FaGeaendert">EN</Fa><Le LeAe="LeGeaendert">CD</Le><Ra RaAe="RaGeaendert">101</Ra><Nr>300</Nr><If>Vertretung</If></Std>
    <Std><St>2</St><Beginn>09:00</Beginn><Ende>09:45</Ende><Fa>Deutsch</Fa><Ku2>8a-DE</Ku2><Le>AB</Le><Ra>202</Ra><Nr>301</Nr></Std>
    <Std><St>3</St><Beginn>10:00</Beginn><Ende>10:45</Ende><Fa>Mathe</Fa><Le>EF</Le><Ra>303</Ra><Nr>302</Nr></Std>
  </Pl></Kl><ZusatzInfo><ZiZeile>Projektwoche startet heute</ZiZeile></ZusatzInfo></VpMobil>`;
  const tag = stundenplanTagParsen(xml, "2026-12-21", "AB", index);
  assert.equal(tag.stunden.length, 2);
  assert.equal(tag.stunden[0].lehrer, "CD");
  assert.equal(tag.stunden[0].originalLehrer, "AB");
  assert.equal(tag.stunden[0].raum, "101");
  assert.equal(tag.stunden[1].kurs, "8a-DE");
  assert.deepEqual(tag.perioden.slice(0, 2), [
    { stunde: 1, beginn: "08:00", ende: "08:45", uneinheitlich: false },
    { stunde: 2, beginn: "09:00", ende: "09:45", uneinheitlich: false }
  ]);
  assert.deepEqual(tag.pausen, [
    { nachStunde: 1, beginn: "08:45", ende: "09:00" },
    { nachStunde: 2, beginn: "09:45", ende: "10:00" }
  ]);
  assert.deepEqual(tag.schultermine, ["Projektwoche startet heute"]);
});

test("Stundenplan24-Parser erkennt Fächer-, Raum- und Ausfalländerungen pro Klasse", () => {
  const xml = `<?xml version="1.0"?>
    <VpMobil><Kl><Kurz>8a</Kurz><Pl>
      <Std><St>2</St><Fa FaAe="FaGeaendert">Vertretung</Fa><Le>AB</Le><Ra RaAe="RaGeaendert">R 12</Ra><If>Raumänderung</If></Std>
      <Std><St>3</St><Fa></Fa><Le>AB</Le><If>fällt aus</If></Std>
      <Std><St>4</St><Le>AB</Le><If>Klassenleiterstunde</If></Std>
      <Std><St>5</St><Fa>Sport</Fa><Le>CD</Le><Ra>Halle</Ra></Std>
    </Pl></Kl></VpMobil>`;
  const aenderungen = stundenplanAenderungenParsen(xml, "2026-12-28");
  assert.equal(aenderungen.length, 3);
  assert.deepEqual(aenderungen[0], {
    datum: "2026-12-28", klasse: "8a", stunde: 2, fach: "Vertretung", lehrer: "AB",
    raum: "R 12", info: "Raumänderung", faelltAus: false
  });
  assert.equal(aenderungen[1].faelltAus, true);
  assert.equal(aenderungen[2].faelltAus, false);
});

test("Stundenplan24-Parser dekodiert XML-Text und weist ungültige Antworten zurück", () => {
  const xml = "<VpMobil><Kl><Kurz>8a &amp; 8b</Kurz><Pl><Std><St>1</St><Fa FaAe=\"FaGeaendert\"><![CDATA[Deutsch & Englisch]]></Fa><If>Vertretung</If></Std></Pl></Kl></VpMobil>";
  assert.equal(stundenplanAenderungenParsen(xml, "2026-12-28")[0].klasse, "8a & 8b");
  assert.equal(stundenplanAenderungenParsen(xml, "2026-12-28")[0].fach, "Deutsch & Englisch");
  assert.throws(() => stundenplanAenderungenParsen("<html>login</html>", "2026-12-28"), /keinen gültigen Tagesplan/);
});

test("Stundenplan24-Parser akzeptiert XML-Namespace-Präfixe", () => {
  const xml = "<v:VpMobil><v:Kl><v:Kurz>8a</v:Kurz><v:Pl><v:Std><v:St>1</v:St><v:Fa FaAe=\"FaGeaendert\">Deutsch</v:Fa></v:Std></v:Pl></v:Kl></v:VpMobil>";
  assert.equal(stundenplanAenderungenParsen(xml, "2026-12-28")[0].fach, "Deutsch");
});

test("Stundenplan24 filtert Änderungen nach Lehrerkürzel", () => {
  const xml = `<VpMobil><Kl><Kurz>8a</Kurz><Pl>
    <Std><St>1</St><Fa FaAe="FaGeaendert">Deutsch</Fa><Le>AB</Le></Std>
    <Std><St>2</St><Fa FaAe="FaGeaendert">Mathe</Fa><Le>CD</Le></Std>
  </Pl></Kl></VpMobil>`;
  const aenderungen = stundenplanAenderungenParsen(xml, "2026-12-28", "ab");
  assert.equal(aenderungen.length, 1);
  assert.equal(aenderungen[0].lehrer, "AB");
});

test("Stundenplan24 nutzt Benutzernamen und ausgewählten Downloadserver", async () => {
  const originalGet = https.get;
  const anfragen = [];
  const xml = `<VpMobil><Kl><Kurz>8a</Kurz><Pl>
    <Std><St>1</St><Fa FaAe="FaGeaendert">Deutsch</Fa><Le>AB</Le><If>Vertretung</If></Std>
    <Std><St>2</St><Fa FaAe="FaGeaendert">Mathe</Fa><Le>CD</Le><If>Vertretung</If></Std>
  </Pl></Kl></VpMobil>`;
  https.get = (url, options, callback) => {
    anfragen.push({ url, options });
    const request = new EventEmitter();
    request.destroy = (error) => request.emit("error", error);
    process.nextTick(() => {
      const response = new EventEmitter();
      response.statusCode = 200;
      callback(response);
      response.emit("data", Buffer.from(xml));
      response.emit("end");
    });
    return request;
  };
  try {
    const tage = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
    const daten = await wochenplanAbrufen({
      schulId: "12345678", benutzername: "eigener.login", passwort: "Prüf-Passwort",
      lehrerkuerzel: "AB", server: "zusatz2"
    }, tage);
    assert.equal(daten.length, 5);
    assert.equal(daten.every((tag) => tag.aenderungen.length === 1 && tag.aenderungen[0].lehrer === "AB"), true);
    assert.deepEqual(anfragen.map((anfrage) => anfrage.url).sort(), [
      ...tage.map((datum) =>
        "https://z2.stundenplan24.de/schulen/12345678/mobil/mobdaten/PlanKl" + datum.replace(/-/g, "") + ".xml"),
      "https://z2.stundenplan24.de/schulen/12345678/mobil/mobdaten/Klassen.xml"
    ].sort());
    assert.equal(anfragen.every((anfrage) => anfrage.options.headers.Authorization ===
      "Basic " + Buffer.from("eigener.login:Prüf-Passwort", "utf8").toString("base64")), true);
  } finally {
    https.get = originalGet;
  }
});

test("Stundenplan24-Abruf lehnt fehlende Zugangsdaten und ungültige Wochen ab", async () => {
  await assert.rejects(wochenplanAbrufen({}, []), /ungültig/);
});
