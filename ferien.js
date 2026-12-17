"use strict";

const BUNDESLAENDER = new Set(["BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV", "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH"]);

async function ferienAbrufen(bundesland, jahr, abruf = fetch) {
  if (!BUNDESLAENDER.has(bundesland) || !Number.isInteger(jahr) || jahr < 1900 || jahr > 9998)
    throw new Error("Ungültiges Bundesland oder Schuljahr.");

  const query = new URLSearchParams({
    countryIsoCode: "DE",
    subdivisionCode: "DE-" + bundesland,
    languageIsoCode: "DE",
    validFrom: jahr + "-01-01",
    validTo: (jahr + 1) + "-12-31"
  });
  const teile = await Promise.all(["SchoolHolidays", "PublicHolidays"].map(async (typ) => {
    const antwort = await abruf("https://openholidaysapi.org/" + typ + "?" + query, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
      redirect: "error"
    });
    if (!antwort.ok) throw new Error("Kalenderdienst meldet HTTP " + antwort.status + ".");
    const daten = await antwort.json();
    if (!Array.isArray(daten)) throw new Error("Ungültige Antwort des Kalenderdienstes.");
    const erlaubteTypen = typ === "SchoolHolidays" ? ["School", "BackToSchool", "EndOfLessons"] : ["Public", "Bank", "Optional"];
    if (daten.some((e) => !e || !erlaubteTypen.includes(e.type)))
      throw new Error("Unbekannter Kalendereintrag.");
    return daten.filter((e) => e.type === (typ === "SchoolHolidays" ? "School" : "Public")).map((eintrag) => {
      if (!eintrag || !/^\d{4}-\d{2}-\d{2}$/.test(eintrag.startDate || "") ||
          !/^\d{4}-\d{2}-\d{2}$/.test(eintrag.endDate || "") ||
          eintrag.startDate > eintrag.endDate || !Array.isArray(eintrag.name))
        throw new Error("Ungültiger Kalendereintrag.");
      const name = eintrag.name.find((n) => n.language === "DE") || eintrag.name[0];
      if (!name || typeof name.text !== "string" || !name.text.trim())
        throw new Error("Kalendereintrag ohne Bezeichnung.");
      return { start: eintrag.startDate, ende: eintrag.endDate, name: name.text, art: typ === "SchoolHolidays" ? "ferien" : "feiertag" };
    });
  }));
  return teile.flat().sort((a, b) => a.start.localeCompare(b.start));
}

module.exports = { BUNDESLAENDER, ferienAbrufen };
