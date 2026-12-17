const test = require("node:test");
const assert = require("node:assert/strict");
const { ferienAbrufen } = require("../ferien");

test("Lädt Ferien und Feiertage für Bundesland und beide Kalenderjahre", async () => {
  const urls = [];
  const result = await ferienAbrufen("BY", 2026, async (url) => {
    urls.push(new URL(url));
    const type = url.includes("SchoolHolidays") ? "School" : "Public";
    return { ok: true, json: async () => [{ type, startDate: "2026-12-24", endDate: "2027-01-05", name: [{ language: "DE", text: "Beispiel" }] }] };
  });
  assert.equal(urls.length, 2);
  for (const url of urls) {
    assert.equal(url.searchParams.get("subdivisionCode"), "DE-BY");
    assert.equal(url.searchParams.get("validFrom"), "2026-01-01");
    assert.equal(url.searchParams.get("validTo"), "2027-12-31");
  }
  assert.deepEqual(result.map((x) => x.art).sort(), ["feiertag", "ferien"]);
  assert.equal(result[0].ende, "2027-01-05");
});

test("Ignoriert Schuljahresmarkierungen, die keine Ferien sind", async () => {
  const data = await ferienAbrufen("BE", 2026, async (url) => ({
    ok: true,
    json: async () => url.includes("SchoolHolidays") ? [
      { type: "BackToSchool", startDate: "2026-09-01", endDate: "2026-09-01", name: [{ language: "DE", text: "Schulbeginn" }] }
    ] : []
  }));
  assert.deepEqual(data, []);
});

test("Bank- und optionale Feiertage werden nicht als gesetzliche Feiertage markiert", async () => {
  const result = await ferienAbrufen("BW", 2026, async (url) => ({
    ok: true,
    json: async () => url.includes("PublicHolidays") ? [
      { type: "Bank", startDate: "2026-12-24", endDate: "2026-12-24", name: [{ language: "DE", text: "Bankfeiertag" }] },
      { type: "Optional", startDate: "2026-12-31", endDate: "2026-12-31", name: [{ language: "DE", text: "Optional" }] }
    ] : []
  }));
  assert.deepEqual(result, []);
});

test("Lehnt ungültige Auswahl, fehlgeschlagene und fehlerhafte Antworten ab", async () => {
  await assert.rejects(ferienAbrufen("XX", 2026), /Ungültiges Bundesland/);
  await assert.rejects(ferienAbrufen("BY", 2026, async () => ({ ok: false, status: 503 })), /HTTP 503/);
  await assert.rejects(ferienAbrufen("BY", 2026, async () => ({ ok: true, json: async () => ({}) })), /Ungültige Antwort/);
  await assert.rejects(ferienAbrufen("BY", 2026, async () => ({ ok: true, json: async () => [{ type: "School", startDate: "2026-01-01" }] })), /Kalendereintrag/);
});
