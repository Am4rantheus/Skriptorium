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

function kommendePlanwoche(zeitpunkt = new Date()) {
  if (!(zeitpunkt instanceof Date) || Number.isNaN(zeitpunkt.getTime()))
    throw new Error("Der Zeitpunkt für den Stundenplan24-Abruf ist ungültig.");
  const teile = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(zeitpunkt).map((teil) => [teil.type, teil.value]));
  const montag = new Date(Date.UTC(Number(teile.year), Number(teile.month) - 1, Number(teile.day)));
  const wochentag = montag.getUTCDay() || 7;
  montag.setUTCDate(montag.getUTCDate() + ((8 - wochentag) % 7 || 7));
  return planwocheAbStart(montag.toISOString().slice(0, 10));
}

function planwocheAbStart(startDatum) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDatum || "")) throw new Error("Wochenbeginn muss ein gültiges Datum sein.");
  const montag = new Date(startDatum + "T00:00:00Z");
  if (Number.isNaN(montag.getTime()) || montag.toISOString().slice(0, 10) !== startDatum || montag.getUTCDay() !== 1)
    throw new Error("Die gewählte Planwoche muss an einem Montag beginnen.");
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

function xmlElementeMitStartTag(text, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const name = "(?:[\\w.-]+:)?" + escaped;
  return Array.from(String(text || "").matchAll(new RegExp("(<" + name + "\\b[^>]*>)([\\s\\S]*?)</" + name + "\\s*>", "gi")),
    (match) => ({ startTag: match[1], inhalt: match[2] }));
}

function xmlWert(text, tag) {
  return xmlDekodieren(xmlElemente(text, tag)[0] || "");
}

function xmlStartTag(text, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(text || "").match(new RegExp("<(?:[\\w.-]+:)?" + escaped + "\\b[^>]*>", "i"))?.[0] || "";
}

function xmlAttribut(startTag, attribut) {
  const escaped = attribut.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(startTag || "").match(new RegExp("\\b" + escaped + "\\s*=\\s*([\"'])(.*?)\\1", "i"))?.[2] || "";
}

function lehrerSchluessel(wert) {
  return String(wert || "").trim().toLocaleUpperCase("de");
}

function lehrerIst(wert, kuerzel) {
  const ziel = lehrerSchluessel(kuerzel);
  return String(wert || "").split(/[,;/|]+/).some((teil) => lehrerSchluessel(teil) === ziel);
}

function verlegungshinweiseParsen(info, datum) {
  const anker = new Date(datum + "T00:00:00Z");
  if (Number.isNaN(anker.getTime())) return [];
  const regex = /\b(verlegt\s+nach|verlegt\s+von|gehalten\s+am|statt)\s+(?:(Mo|Di|Mi|Do|Fr)\s*\((\d{1,2})\.(\d{1,2})\.\)\s*)?St\.\s*(\d{1,2})\b/gi;
  const tage = { mo: 1, di: 2, mi: 3, do: 4, fr: 5 };
  const ergebnis = [];
  for (const treffer of String(info || "").matchAll(regex)) {
    const [, art, tag, tagNummer, monat, stundeText] = treffer;
    const stunde = Number(stundeText);
    if (stunde < 1 || stunde > 30) continue;
    let ziel = datum;
    if (tag) {
      const kandidaten = [anker.getUTCFullYear() - 1, anker.getUTCFullYear(), anker.getUTCFullYear() + 1]
        .map((jahr) => new Date(Date.UTC(jahr, Number(monat) - 1, Number(tagNummer))))
        .filter((d) => d.getUTCMonth() === Number(monat) - 1 && d.getUTCDate() === Number(tagNummer) &&
          d.getUTCDay() === tage[tag.toLowerCase()])
        .sort((a, b) => Math.abs(a - anker) - Math.abs(b - anker));
      if (!kandidaten.length || Math.abs(kandidaten[0] - anker) > 183 * 86400000) continue;
      ziel = kandidaten[0].toISOString().slice(0, 10);
    }
    ergebnis.push({ art: art.toLowerCase().replace(/\s+/g, " "), datum: ziel, stunde });
  }
  return ergebnis;
}

function stundenplan24LehrerIndexParsen(xml) {
  if (!/<(?:[\w.-]+:)?Kl\b/i.test(xml))
    throw new Error("Der Stundenplan24-Klassenkatalog enthält keine Klassen.");
  const index = new Map();
  xmlElemente(xml, "Kl").forEach((klassenBlock) => {
    const klasse = xmlWert(klassenBlock, "Kurz");
    xmlElementeMitStartTag(klassenBlock, "UeNr").forEach(({ startTag, inhalt }) => {
      const nr = xmlDekodieren(inhalt);
      const lehrer = xmlAttribut(startTag, "UeLe");
      if (klasse && nr && lehrer)
        index.set(lehrerSchluessel(klasse) + "|" + nr.trim(), lehrer.trim());
    });
  });
  return index;
}

function stundenplanTagParsen(xml, datum, lehrerkuerzel = "", lehrerIndex = new Map()) {
  if (!/<(?:[\w.-]+:)?Kl\b/i.test(xml) || !/<(?:[\w.-]+:)?Pl\b/i.test(xml))
    throw new Error("Die Stundenplan24-Antwort enthält keinen gültigen Tagesplan.");
  const lehrerNorm = lehrerSchluessel(lehrerkuerzel);
  const stunden = [];
  const perioden = new Map();
  xmlElemente(xml, "Kl").forEach((klassenBlock) => {
    const klasse = xmlWert(klassenBlock, "Kurz");
    const plan = xmlElemente(klassenBlock, "Pl")[0] || "";
    xmlElemente(plan, "Std").forEach((stunde) => {
      const fachBlock = xmlStartTag(stunde, "Fa");
      const lehrerBlock = xmlStartTag(stunde, "Le");
      const raumBlock = xmlStartTag(stunde, "Ra");
      const info = xmlWert(stunde, "If");
      const verlegungen = verlegungshinweiseParsen(info, datum);
      const fachAenderung = /(?:FaAe|Ae)\s*=\s*["']FaGeaendert["']/i.test(fachBlock);
      const lehrerAenderung = /(?:LeAe|Ae)\s*=\s*["']LeGeaendert["']/i.test(lehrerBlock);
      const raumAenderung = /(?:RaAe|Ae)\s*=\s*["']RaGeaendert["']/i.test(raumBlock);
      const fach = xmlWert(stunde, "Fa");
      const lehrer = xmlWert(stunde, "Le");
      const raum = xmlWert(stunde, "Ra");
      const kurs = xmlWert(stunde, "Ku2");
      const nr = xmlWert(stunde, "Nr").trim();
      const stundenText = xmlWert(stunde, "St");
      const stundenNummer = /^\d+$/.test(stundenText) ? Number(stundenText) : null;
      const beginn = xmlWert(stunde, "Beginn");
      const ende = xmlWert(stunde, "Ende");
      const originalLehrer = lehrerIndex.get(lehrerSchluessel(klasse) + "|" + nr) || "";
      const istEigeneStunde = !lehrerNorm ||
        lehrerIst(lehrer, lehrerNorm) || lehrerIst(originalLehrer, lehrerNorm);
      const leer = /^(?:-+|—|–|entfällt|faellt aus|ausfall|ersatzlos)$/i.test(fach);
      const aufsicht = /^(?:au|aufsicht|pausenaufsicht)$/i.test(fach.trim()) ||
        (leer && /^(?:pausenaufsicht|aufsicht)\b/i.test(info.trim()));
      const gueltigeZeit = (zeit) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(zeit);
      if (!aufsicht && Number.isInteger(stundenNummer) && stundenNummer >= 0 &&
          gueltigeZeit(beginn) && gueltigeZeit(ende) && beginn < ende) {
        if (!perioden.has(stundenNummer)) perioden.set(stundenNummer, new Set());
        perioden.get(stundenNummer).add(beginn + "|" + ende);
      }
      if (!istEigeneStunde) return;
      const verlegungshinweis = /(?:verlegt\s+(?:nach|von)|gehalten\s+am|statt\s+(?:(?:Mo|Di|Mi|Do|Fr)\s*\([^)]*\)\s*)?St\.)/i.test(info);
      const ausfallText = /^(?:fällt aus|faellt aus|entfällt|ersatzlos|kein unterricht)[.!]?$/.test(info.trim().toLocaleLowerCase("de"));
      const faelltAus = aufsicht
        ? /\b(?:fällt aus|faellt aus|entfällt|ersatzlos)\b/i.test(info)
        : leer ? !verlegungshinweis : ausfallText;
      stunden.push({
        datum,
        klasse,
        kurs,
        stunde: stundenNummer,
        beginn,
        ende,
        fach,
        lehrer,
        originalLehrer,
        raum,
        info,
        verlegungen,
        nr,
        faelltAus,
        aufsicht,
        geaendert: fachAenderung || lehrerAenderung || raumAenderung || !!info || faelltAus,
        fachGeaendert: fachAenderung,
        lehrerGeaendert: lehrerAenderung,
        raumGeaendert: raumAenderung
      });
    });
  });
  const periodenListe = Array.from(perioden, ([stunde, zeiten]) => {
    const werte = Array.from(zeiten, (wert) => wert.split("|"));
    return {
      stunde,
      beginn: werte.length === 1 ? werte[0][0] : "",
      ende: werte.length === 1 ? werte[0][1] : "",
      uneinheitlich: werte.length > 1
    };
  }).sort((a, b) => a.stunde - b.stunde);
  const pausen = [];
  for (let i = 0; i < periodenListe.length - 1; i++) {
    const vorher = periodenListe[i];
    const nachher = periodenListe[i + 1];
    if (nachher.stunde === vorher.stunde + 1 && vorher.ende && nachher.beginn && vorher.ende < nachher.beginn)
      pausen.push({ nachStunde: vorher.stunde, beginn: vorher.ende, ende: nachher.beginn });
  }
  const schultermine = xmlElemente(xml, "ZusatzInfo").flatMap((zusatz) =>
    xmlElemente(zusatz, "ZiZeile").map(xmlDekodieren).filter(Boolean));
  const aenderungen = stunden.filter((stunde) => stunde.geaendert);
  return {
    datum, verfuegbar: true, stunden, aenderungen, perioden: periodenListe, pausen, schultermine,
    lehrerIndexVerfuegbar: lehrerIndex.size > 0
  };
}

function stundenplanAenderungenParsen(xml, datum, lehrerkuerzel = "") {
  return stundenplanTagParsen(xml, datum, lehrerkuerzel).aenderungen.map((stunde) => ({
    datum: stunde.datum,
    klasse: stunde.klasse,
    stunde: stunde.stunde,
    fach: stunde.fach,
    lehrer: stunde.lehrer,
    raum: stunde.raum,
    info: stunde.info,
    faelltAus: stunde.faelltAus
  }));
}

function xmlDateiAbrufen(schulId, dateiname, benutzername, passwort, basisUrl) {
  return new Promise((resolve, reject) => {
    const pfad = "/" + encodeURIComponent(schulId) + "/mobil/mobdaten/" + dateiname;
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
  let erwarteteTage;
  try { erwarteteTage = planwocheAbStart(datumswerte[0]); }
  catch { throw new Error("Stundenplan24 benötigt fünf aufeinanderfolgende Werktage ab Montag."); }
  if (datumswerte.some((datum, index) => erwarteteTage[index] !== datum))
    throw new Error("Stundenplan24 benötigt fünf aufeinanderfolgende Werktage ab Montag.");
  const [rohdaten, katalogXml] = await Promise.all([
    Promise.all(datumswerte.map(async (datum) => {
      const dateiname = "PlanKl" + datum.replace(/-/g, "") + ".xml";
      return xmlDateiAbrufen(schulId, dateiname, benutzername, passwort, basisUrl);
    })),
    xmlDateiAbrufen(schulId, "Klassen.xml", benutzername, passwort, basisUrl)
  ]);
  const lehrerIndex = katalogXml ? stundenplan24LehrerIndexParsen(katalogXml) : new Map();
  const geparsteTage = rohdaten.map((xml, index) => xml === null
    ? {
      datum: datumswerte[index], stunden: [], aenderungen: [], perioden: [], pausen: [],
      schultermine: [], verfuegbar: false, lehrerIndexVerfuegbar: lehrerIndex.size > 0
    }
    : stundenplanTagParsen(xml, datumswerte[index], lehrerkuerzel, lehrerIndex));
  if (!geparsteTage.some((tag) => tag.verfuegbar))
    throw new Error("Für die kommende Woche wurden noch keine Tagespläne veröffentlicht.");
  return geparsteTage;
}

module.exports = {
  DOWNLOAD_SERVERS, kommendePlanwoche, planwocheAbStart, stundenplan24LehrerIndexParsen, stundenplanAenderungenParsen,
  stundenplanTagParsen, wochenplanAbrufen, verlegungshinweiseParsen
};
