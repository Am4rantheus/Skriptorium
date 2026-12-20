"use strict";

const https = require("https");

const BASIS_URL = "https://www.stundenplan24.de";
const DOWNLOAD_SERVERS = Object.freeze(Object.fromEntries([
  ["www", BASIS_URL],
  ...Array.from({ length: 10 }, (_, index) => {
    const nummer = index + 1;
    return ["zusatz" + nummer, "https://z" + nummer + ".stundenplan24.de/schulen"];
  })
]));
const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_PARALLEL = 5;

function kommendePlanwoche(zeitpunkt = new Date()) {
  if (!(zeitpunkt instanceof Date) || Number.isNaN(zeitpunkt.getTime()))
    throw new Error("Der Zeitpunkt für den Stundenplan24-Abruf ist ungültig.");
  const teile = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(zeitpunkt).map((teil) => [teil.type, teil.value]));
  const montag = new Date(Date.UTC(Number(teile.year), Number(teile.month) - 1, Number(teile.day)));
  const wochentag = montag.getUTCDay() || 7;
  montag.setUTCDate(montag.getUTCDate() + ((8 - wochentag) % 7 || 7));
  return Array.from({ length: 5 }, (_, tag) => {
    const datum = new Date(montag);
    datum.setUTCDate(datum.getUTCDate() + tag);
    return datum.toISOString().slice(0, 10);
  });
}

function xmlDekodieren(text) {
  return String(text || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/<[^>]*>/g, "").trim();
}

function xmlElemente(text, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const name = "(?:[\\w.-]+:)?" + escaped;
  return Array.from(String(text || "").matchAll(new RegExp("<" + name + "\\b[^>]*>([\\s\\S]*?)</" + name + "\\s*>", "gi")),
    (match) => match[1]);
}

function xmlWert(text, tag) {
  return xmlDekodieren(xmlElemente(text, tag)[0] || "");
}

function xmlStartTag(text, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(text || "").match(new RegExp("<(?:[\\w.-]+:)?" + escaped + "\\b[^>]*>", "i"))?.[0] || "";
}

function stundenplanAenderungenParsen(xml, datum, lehrerkuerzel = "") {
  if (!/<(?:[\w.-]+:)?Kl\b/i.test(xml) || !/<(?:[\w.-]+:)?Pl\b/i.test(xml))
    throw new Error("Die Stundenplan24-Antwort enthält keinen gültigen Tagesplan.");
  const lehrerNorm = String(lehrerkuerzel).trim().toLocaleUpperCase("de");
  const aenderungen = [];
  xmlElemente(xml, "Kl").forEach((klassenBlock) => {
    const klasse = xmlWert(klassenBlock, "Kurz");
    const plan = xmlElemente(klassenBlock, "Pl")[0] || "";
    xmlElemente(plan, "Std").forEach((stunde) => {
      const fachBlock = xmlStartTag(stunde, "Fa");
      const lehrerBlock = xmlStartTag(stunde, "Le");
      const raumBlock = xmlStartTag(stunde, "Ra");
      const info = xmlWert(stunde, "If");
      const fachAenderung = /(?:FaAe|Ae)\s*=\s*["']FaGeaendert["']/i.test(fachBlock);
      const lehrerAenderung = /(?:LeAe|Ae)\s*=\s*["']LeGeaendert["']/i.test(lehrerBlock);
      const raumAenderung = /(?:RaAe|Ae)\s*=\s*["']RaGeaendert["']/i.test(raumBlock);
      if (!info && !fachAenderung && !lehrerAenderung && !raumAenderung) return;
      const fach = xmlWert(stunde, "Fa");
      const lehrer = xmlWert(stunde, "Le");
      if (lehrerNorm && lehrer.trim().toLocaleUpperCase("de") !== lehrerNorm) return;
      const leer = /^(?:-|—|–|entfällt|faellt aus|ausfall|ersatzlos)$/i.test(fach);
      aenderungen.push({
        datum,
        klasse,
        stunde: Number(xmlWert(stunde, "St")),
        fach,
        lehrer,
        raum: xmlWert(stunde, "Ra"),
        info,
        faelltAus: leer || /(?:fällt aus|faellt aus|entfällt|ersatzlos|kein unterricht)/i.test(info)
      });
    });
  });
  return aenderungen;
}

function xmlAmTagAbrufen(schulId, datum, benutzername, passwort, basisUrl) {
  return new Promise((resolve, reject) => {
    const datumDateiname = datum.replace(/-/g, "");
    const pfad = "/" + encodeURIComponent(schulId) + "/mobil/mobdaten/PlanKl" + datumDateiname + ".xml";
    const anfrage = https.get(basisUrl + pfad, {
      headers: { Authorization: "Basic " + Buffer.from(benutzername + ":" + passwort, "utf8").toString("base64") },
      timeout: 15000
    }, (antwort) => {
      if (antwort.statusCode === 404) { antwort.resume(); resolve(null); return; }
      if (antwort.statusCode === 401 || antwort.statusCode === 403) {
        antwort.resume(); reject(new Error("Stundenplan24 hat Schulnummer, Benutzername oder Passwort abgelehnt.")); return;
      }
      if (antwort.statusCode !== 200) {
        antwort.resume(); reject(new Error("Stundenplan24 antwortete mit HTTP " + antwort.statusCode + ".")); return;
      }
      const teile = [];
      let laenge = 0;
      antwort.on("data", (teil) => {
        laenge += teil.length;
        if (laenge > MAX_XML_BYTES) {
          anfrage.destroy(new Error("Der Stundenplan24-Tagesplan überschreitet 2 MB."));
          return;
        }
        teile.push(teil);
      });
      antwort.on("end", () => resolve(Buffer.concat(teile).toString("utf8")));
    });
    anfrage.on("timeout", () => anfrage.destroy(new Error("Zeitüberschreitung beim Abruf von Stundenplan24.")));
    anfrage.on("error", reject);
  });
}

async function wochenplanAbrufen(konfiguration, datumswerte) {
  const schulId = String(konfiguration?.schulId || "");
  const benutzername = String(konfiguration?.benutzername || "").trim();
  const passwort = konfiguration?.passwort;
  const lehrerkuerzel = String(konfiguration?.lehrerkuerzel || "").trim();
  const basisUrl = DOWNLOAD_SERVERS[konfiguration?.server];
  if (!/^\d{8}$/.test(schulId) || !benutzername || benutzername.length > 100 ||
      /[:\u0000-\u001f\u007f]/.test(benutzername) || !lehrerkuerzel || lehrerkuerzel.length > 30 ||
      /[\u0000-\u001f\u007f]/.test(lehrerkuerzel) ||
      !basisUrl || !Array.isArray(datumswerte) ||
      datumswerte.length !== 5 || datumswerte.some((datum) => !/^\d{4}-\d{2}-\d{2}$/.test(datum)) ||
      typeof passwort !== "string" || !passwort)
    throw new Error("Stundenplan24-Einstellungen oder Wochenzeitraum sind ungültig.");
  const tage = await Promise.all(datumswerte.slice(0, MAX_PARALLEL).map(async (datum) => {
    const xml = await xmlAmTagAbrufen(schulId, datum, benutzername, passwort, basisUrl);
    return xml === null ? { datum, aenderungen: [], verfuegbar: false }
      : { datum, aenderungen: stundenplanAenderungenParsen(xml, datum, lehrerkuerzel), verfuegbar: true };
  }));
  if (!tage.some((tag) => tag.verfuegbar))
    throw new Error("Für die kommende Woche wurden noch keine Tagespläne veröffentlicht.");
  return tage;
}

module.exports = { DOWNLOAD_SERVERS, kommendePlanwoche, stundenplanAenderungenParsen, wochenplanAbrufen };
