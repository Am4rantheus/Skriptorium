// Skriptorium: lokaler Server für Erwartungsbilder, Klassen- und Notenverwaltung.
// Keine Abhängigkeiten und keine Datenbank: Alle Daten liegen
// als JSON-Dateien im Ordner data/ und sind manuell editierbar.
// Start: node server.js  (optional: PORT=8080 HOST=127.0.0.1)

"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "127.0.0.1"; // im Docker-Container: HOST=0.0.0.0
const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
const PUBLIC = path.join(ROOT, "public");
const EB_DIR = path.join(DATA, "eb");
const KORR_DIR = path.join(DATA, "korrekturen");
const EPOCHAL_DIR = path.join(DATA, "epochalnotizen");
const EPOCHAL_META = path.join(DATA, "epochalnotizen.json");
const PROZESS_DIR = path.join(DATA, "prozessnoten");
const PROZESS_META = path.join(DATA, "prozessnoten.json");
const EPOCHALNOTE_META = path.join(DATA, "epochalnoten.json"); // vergebene Epochalnoten (Bögen, Noten, Worturteile)
const EPOCHALNOTE_ARBEIT = path.join(DATA, "epochalnoten-arbeit.json"); // Arbeitstabelle: Note und Worturteil je Schüler/in je Klasse
const BENUTZER_FILE = path.join(DATA, "benutzer.json");
const ERSTZUGANG_FILE = path.join(DATA, "erstzugang.json");
const pdfMini = require("./pdf-mini");
const { BUNDESLAENDER, ferienAbrufen } = require("./ferien");
const { planValidieren, schuljahrBereich, slotGiltAmDatum, berechneStunden, stundenplan24SlotTreffer, stundenplan24GleicheGruppe, stundenplan24GruppenTreffer } = require("./public/jahresplanung");
const { DOWNLOAD_SERVERS, kommendePlanwoche, planwocheAbStart, wochenplanAbrufen } = require("./stundenplan24");

for (const dir of [DATA, EB_DIR, KORR_DIR, EPOCHAL_DIR, PROZESS_DIR]) fs.mkdirSync(dir, { recursive: true });

// ---------- Hilfsfunktionen ----------
function safeId(id) {
  return String(id || "").trim().replace(/[^A-Za-z0-9_\-]/g, "_").slice(0, 120);
}
// Erstes eingebettetes JPEG in einer PDF suchen (Beginn FF D8 FF, Ende FF D9):
// Eingescannte Seiten liegen meist als JPEG (DCTDecode) in der Datei und
// lassen sich so direkt als Miniaturbild ausgeben; Vektor-PDFs (etwa die
// Exporte der Notiz-Seiten) enthalten kein JPEG, dann gibt es keine Miniatur.
function erstesJpeg(buf) {
  let pos = 0;
  for (;;) {
    const anfang = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), pos);
    if (anfang === -1) return null;
    const ende = buf.indexOf(Buffer.from([0xff, 0xd9]), anfang + 3);
    if (ende === -1) return null;
    if (ende - anfang >= 2048) return buf.slice(anfang, ende + 2);
    pos = anfang + 3; // zu klein (etwa eingebettete Vorschau): weitersuchen
  }
}
function leseJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return fallback; }
}
function schreibeJson(file, obj) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), {
    encoding: "utf8",
    ...(file === BENUTZER_FILE ? { mode: 0o600 } : {})
  });
  if (file === BENUTZER_FILE) fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file); // atomares Ersetzen
}
function istZA(r) { return !!(r && r.zusatzaufgabe === true); }

// ---------- Validierung (gleiche Regeln wie der Viewer) ----------
function validiereEB(d) {
  const fehler = [];
  if (!d || typeof d !== "object" || Array.isArray(d)) return ["Die Datei enthält kein JSON-Objekt."];
  if (!Array.isArray(d.blocks) || !d.blocks.length) fehler.push("Das Feld „blocks“ fehlt oder enthält keine Aufgabe.");
  const ids = new Set();
  (d.blocks || []).forEach((b, bi) => {
    const nr = "Aufgabe " + (bi + 1);
    if (!b || typeof b !== "object") { fehler.push(nr + ": Block ist kein Objekt."); return; }
    if (!String(b.header || "").trim()) fehler.push(nr + ": „header“ (Aufgabenstellung) fehlt.");
    if (!Array.isArray(b.rows) || !b.rows.length) { fehler.push(nr + ": „rows“ fehlt oder ist leer."); return; }
    b.rows.forEach((r, ri) => {
      if (!r || typeof r !== "object") { fehler.push(nr + ", Zeile " + (ri + 1) + ": kein Objekt."); return; }
      if (!String(r.text || "").trim()) fehler.push(nr + ", Zeile " + (ri + 1) + ": „text“ fehlt.");
      if (r.err !== undefined && (!isFinite(Number(r.err)) || Number(r.err) < 0))
        fehler.push(nr + ", Zeile " + (ri + 1) + ": „err“ muss eine Zahl größer oder gleich 0 sein.");
      if (r.id !== undefined) {
        const id = String(r.id);
        if (!/^[A-Za-z0-9_\-]+$/.test(id)) fehler.push(nr + ", Zeile " + (ri + 1) + ": „id“ enthält ungültige Zeichen.");
        else if (ids.has(id)) fehler.push(nr + ", Zeile " + (ri + 1) + ": „id“ „" + id + "“ ist doppelt vergeben.");
        else ids.add(id);
      }
    });
  });
  return fehler;
}
function normalisiereEB(d) {
  const benutzt = new Set();
  (d.blocks || []).forEach((b, bi) => {
    (b.rows || []).forEach((r, ri) => {
      if (r.err === undefined) return;
      if (r.id === undefined || r.id === null || String(r.id).trim() === "") {
        let v = "b" + (bi + 1) + "_r" + (ri + 1);
        while (benutzt.has(v)) v += "x";
        r.id = v;
      }
      benutzt.add(String(r.id));
    });
  });
  d.gesamtMax = (d.blocks || []).reduce((s, b) => s + (b.rows || []).reduce((t, r) => t + (istZA(r) ? 0 : (Number(r.err) || 0)), 0), 0);
}

// ---------- EB-Bestand ----------
function ebDateien() {
  return fs.readdirSync(EB_DIR).filter((f) => f.endsWith(".json")).sort();
}
function ebMetadaten() {
  return ebDateien().map((f) => {
    const d = leseJson(path.join(EB_DIR, f), null);
    if (!d) return null;
    return {
      id: d.id || f.replace(/\.json$/, ""),
      datei: f,
      fach: d.fach || "",
      klasse: d.klasse || "",
      stufe: String(d.stufe ?? d.jahrgang ?? "") || "",
      mode: d.mode || "sek2",
      titel: (d.anzeigeTitel && String(d.anzeigeTitel).trim()) || (d.meta && d.meta.titel) || d.titel || f.replace(/\.json$/, ""),
      druckTitel: (d.meta && d.meta.titel) || d.titel || "",
      thema: (d.meta && d.meta.thema) || "",
      gesamtMax: d.gesamtMax || 0,
      aufgaben: (d.blocks || []).length,
      // Vorschau der Aufgabenblock-Titel für das Thumbnail in der EB-Verwaltung
      // Vorschau für die Miniatur-A4: Block-Titel und Zahl der Kriteriumszeilen
      vorschau: (d.blocks || []).map((b) => ({ h: String((b && b.header) || "").trim(), z: (b && Array.isArray(b.rows)) ? b.rows.length : 0 })).filter((x) => x.h || x.z).slice(0, 10),
      // Hinterlegte Aufgabenstellung (PDF der Arbeit)?
      aufgabe: fs.existsSync(path.join(EB_DIR, (d.id || f.replace(/\.json$/, "")) + ".pdf"))
    };
  }).filter(Boolean);
}

// ---------- Prozessnoten: Struktur für die Speicherung kürzen und prüfen ----------
function prozessEintragSauber(e) {
  if (!e || typeof e !== "object") return null;
  const eid = safeId(e.id);
  if (!eid) return null;
  // BE (Notenpunkte) der Sek II: 0 bis 15, sonst leer
  const beZahl = parseInt(String(e.be === undefined || e.be === null ? "" : e.be).trim(), 10);
  return {
    id: eid,
    datum: String(e.datum || "").slice(0, 10),
    text: String(e.text || "").slice(0, 5000),
    kriterium: Array.from(String(e.kriterium || "").trim()).slice(0, 40).join(""),
    be: (beZahl === 0 || (beZahl >= 1 && beZahl <= 15)) ? String(beZahl) : "",
    // Anhänge: nur harmlose Dateinamen der Form <Kennung>.pdf
    pdf: /\.pdf$/i.test(String(e.pdf || "")) ? safeId(String(e.pdf).slice(0, -4)) + ".pdf" : ""
  };
}
function prozessSauber(p) {
  if (!p || typeof p !== "object") return null;
  const id = safeId(p.id);
  if (!id) return null;
  const schueler = {};
  if (p.schueler && typeof p.schueler === "object") {
    Object.keys(p.schueler).forEach((sid) => {
      const s = p.schueler[sid];
      const eintraege = Array.isArray(s && s.eintraege) ? s.eintraege.map(prozessEintragSauber).filter(Boolean) : [];
      schueler[safeId(sid)] = {
        name: String((s && s.name) || "").slice(0, 120),
        note: String((s && s.note) || "").slice(0, 8),
        urteil: String((s && s.urteil) || "").slice(0, 5000),
        eintraege
      };
    });
  }
  return {
    id,
    titel: String(p.titel || "").slice(0, 200),
    klasseId: safeId(p.klasseId),
    klasseName: String(p.klasseName || "").slice(0, 120),
    // Fachzuweisung (Fassung 1.6.3): Klasse – Fach – Prozess; ältere Prozesse
    // ohne Fach bleiben als Altbestand lesbar (fachId leer)
    fachId: safeId(p.fachId),
    fachName: String(p.fachName || "").slice(0, 120),
    angelegtAm: String(p.angelegtAm || "").slice(0, 30),
    status: p.status === "abgeschlossen" ? "abgeschlossen" : "laufend",
    abgeschlossenAm: String(p.abgeschlossenAm || "").slice(0, 30),
    schueler
  };
}
// Vergebene Epochalnote: Bezeichnung, Fach, Halbjahr, Farbe sowie je Schülerin
// und Schüler Note und Worturteil (Grundlage der Druckbögen)
function epochalnoteSauber(n) {
  if (!n || typeof n !== "object") return null;
  const id = safeId(n.id);
  if (!id) return null;
  const schueler = {};
  if (n.schueler && typeof n.schueler === "object") {
    Object.keys(n.schueler).forEach((sid) => {
      const e = n.schueler[sid];
      schueler[safeId(sid)] = {
        name: String((e && e.name) || "").slice(0, 120),
        note: String((e && e.note) || "").slice(0, 8),
        urteil: String((e && e.urteil) || "").slice(0, 5000)
      };
    });
  }
  return {
    id,
    bezeichnung: String(n.bezeichnung || "").slice(0, 60),
    klasseId: safeId(n.klasseId),
    klasseName: String(n.klasseName || "").slice(0, 120),
    fachId: safeId(n.fachId),
    fachName: String(n.fachName || "").slice(0, 120),
    halbjahr: n.halbjahr === 2 ? 2 : 1,
    kategorieId: safeId(n.kategorieId),
    farbe: ["", "blau", "gruen", "gelb", "rosa", "lila", "orange"].indexOf(String(n.farbe || "")) !== -1 ? String(n.farbe || "") : "",
    angelegtAm: String(n.angelegtAm || "").slice(0, 30),
    vergebenAm: String(n.vergebenAm || "").slice(0, 30),
    schueler
  };
}

// Arbeitstabelle der Epochalnoten: klasseId -> schuelerId -> { note, urteil }
function epArbeitSauber(a) {
  const arbeit = {};
  if (!a || typeof a !== "object" || Array.isArray(a)) return arbeit;
  Object.keys(a).forEach((kid) => {
    const kl = a[kid];
    const kidS = safeId(kid);
    if (!kidS || !kl || typeof kl !== "object" || Array.isArray(kl)) return;
    const sch = {};
    Object.keys(kl).forEach((sid) => {
      const e = kl[sid];
      const sidS = safeId(sid);
      if (!sidS) return;
      sch[sidS] = {
        note: String((e && e.note) || "").slice(0, 8),
        urteil: String((e && e.urteil) || "").slice(0, 5000)
      };
    });
    arbeit[kidS] = sch;
  });
  return arbeit;
}

// ---------- Anmeldung (sensible Daten: Zugriff nur nach Login) ----------
const SITZUNG_DAUER = 15 * 60 * 1000; // 15 Minuten Inaktivität, wird bei Aktivität verlängert
const sitzungen = new Map(); // Token -> { nutzer, bis }
const stundenplan24Abrufe = new Map();
function hashKennwort(kennwort, salz) {
  return crypto.scryptSync(String(kennwort), String(salz), 32).toString("hex");
}
function leseBenutzer() { return leseJson(BENUTZER_FILE, null); }
function erstzugangLoeschen() {
  if (fs.existsSync(ERSTZUGANG_FILE)) fs.unlinkSync(ERSTZUGANG_FILE);
}

// ---------- Härtung der Anmeldung (Fassung 1.1) ----------
// Raten-Limit: fehlgeschlagene Anmeldeversuche je Client-Adresse begrenzen,
// zusätzlich ein globales Limit je Minute (begrenzt die CPU-Last durch scrypt)
const LOGIN_FEHLER_LIMIT = 10;           // Fehlversuche je Adresse im Fenster
const LOGIN_FENSTER_MS = 15 * 60 * 1000;  // Beobachtungsfenster
const LOGIN_SPERRE_MS = 15 * 60 * 1000;   // Sperrdauer nach Überschreiten
const LOGIN_GLOBAL_LIMIT = 200;           // Fehlversuche je Minute insgesamt
const SITZUNG_LIMIT = 4;                 // Obergrenze gleichzeitiger Sitzungen (kleines Projekt: nie mehr als 4 nötig)
const LOGIN_DUMMY_SALZ = "0".repeat(32);  // gleiche Rechenzeit bei unbekanntem Namen
const loginFehler = new Map(); // ip -> { zeiten: [], bis: 0 }
const loginGlobal = []; // Zeitstempel aller Fehlversuche (letzte Minute)

function clientIp(req) {
  // Hinter einem Reverse-Proxy (DSM) steht die echte Client-Adresse
  // ganz rechts in X-Forwarded-For (links ließe sich vom Client fälschen)
  const xff = req.headers["x-forwarded-for"];
  if (xff) {
    const letzte = String(xff).split(",").pop().trim();
    if (letzte) return letzte;
  }
  return (req.socket && req.socket.remoteAddress) || "unbekannt";
}
function loginSperrePruefen(ip) {
  const jetzt = Date.now();
  while (loginGlobal.length && jetzt - loginGlobal[0] > 60000) loginGlobal.shift();
  if (loginGlobal.length >= LOGIN_GLOBAL_LIMIT)
    return { gesperrt: true, sekunden: Math.max(1, Math.ceil((60000 - (jetzt - loginGlobal[0])) / 1000)) };
  if (loginFehler.size > 2000) { // Speicher begrenzen: veraltete Einträge entfernen
    for (const [k, v] of loginFehler)
      if (v.bis <= jetzt && (!v.zeiten.length || jetzt - v.zeiten[v.zeiten.length - 1] > LOGIN_FENSTER_MS)) loginFehler.delete(k);
  }
  const e = loginFehler.get(ip);
  if (e && e.bis > jetzt) return { gesperrt: true, sekunden: Math.ceil((e.bis - jetzt) / 1000) };
  return { gesperrt: false };
}
function loginFehlerVermerken(ip) {
  const jetzt = Date.now();
  loginGlobal.push(jetzt);
  let e = loginFehler.get(ip);
  if (!e) { e = { zeiten: [], bis: 0 }; loginFehler.set(ip, e); }
  e.zeiten = e.zeiten.filter((t) => jetzt - t < LOGIN_FENSTER_MS);
  e.zeiten.push(jetzt);
  if (e.zeiten.length >= LOGIN_FEHLER_LIMIT && e.bis < jetzt) {
    e.bis = jetzt + LOGIN_SPERRE_MS;
    console.warn("Anmeldung: Adresse " + ip + " für 15 Minuten gesperrt (zu viele Fehlversuche).");
  }
}
function sitzungenBegrenzen() {
  const jetzt = Date.now();
  for (const [t, s] of sitzungen) if (jetzt > s.bis) sitzungen.delete(t);
  if (sitzungen.size >= SITZUNG_LIMIT) {
    const ueber = sitzungen.size - SITZUNG_LIMIT + 1;
    const aelteste = [...sitzungen.entries()].sort((a, b) => a[1].bis - b[1].bis).slice(0, ueber);
    for (const [t] of aelteste) sitzungen.delete(t);
  }
}
function istHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https";
}
function sitzungenInvalidieren(aktuellToken) {
  for (const [t] of sitzungen) if (t !== aktuellToken) sitzungen.delete(t);
}
function hostIstLokal(host) {
  const name = String(host || "").split(":")[0].toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  if (!name || name === "localhost" || name === "::1") return true;
  const teile = name.split(".");
  if (teile[0] === "127") return true;
  if (teile.length === 4 && teile.every((t) => /^\d+$/.test(t))) {
    const a = Number(teile[0]), b = Number(teile[1]);
    if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return true;
  }
  return /\.local$/.test(name);
}

// Bewertungsraster (Notenschlüssel) je Bildungsstufe: Standard-Raster, fest
// implementiert; ein eigenes Raster (je Schule) überlagert es global.
const BEWERTUNG_STANDARD = {
  sek1: [
    { ergebnis: "1", abProzent: 95 }, { ergebnis: "2", abProzent: 80 },
    { ergebnis: "3", abProzent: 60 }, { ergebnis: "4", abProzent: 45 },
    { ergebnis: "5", abProzent: 26 }, { ergebnis: "6", abProzent: 0 }
  ],
  sek2: [
    { ergebnis: "15", abProzent: 95 }, { ergebnis: "14", abProzent: 90 },
    { ergebnis: "13", abProzent: 85 }, { ergebnis: "12", abProzent: 80 },
    { ergebnis: "11", abProzent: 75 }, { ergebnis: "10", abProzent: 70 },
    { ergebnis: "9", abProzent: 65 }, { ergebnis: "8", abProzent: 60 },
    { ergebnis: "7", abProzent: 55 }, { ergebnis: "6", abProzent: 50 },
    { ergebnis: "5", abProzent: 45 }, { ergebnis: "4", abProzent: 40 },
    { ergebnis: "3", abProzent: 33 }, { ergebnis: "2", abProzent: 28 },
    { ergebnis: "1", abProzent: 20 }, { ergebnis: "0", abProzent: 0 }
  ]
};

// Eigenes Bewertungsraster prüfen und säubern: je Stufe eine Liste von
// { ergebnis, abProzent }, absteigend, 0 bis 100 Prozent, nicht leere Ergebnisse
function bewertungPruefen(bw) {
  if (!bw || typeof bw !== "object") return null;
  const pruef = (liste) => {
    if (!Array.isArray(liste) || liste.length < 2) return null;
    const sauber = [];
    let vorige = 101;
    for (const eintrag of liste) {
      const ergebnis = String((eintrag && eintrag.ergebnis) || "").trim();
      const ab = Number(eintrag && eintrag.abProzent);
      if (!ergebnis || ergebnis.length > 8 || !Number.isFinite(ab) || ab < 0 || ab > 100 || ab >= vorige) return null;
      vorige = ab;
      sauber.push({ ergebnis, abProzent: ab });
    }
    return sauber;
  };
  const sek1 = pruef(bw.sek1), sek2 = pruef(bw.sek2);
  return sek1 && sek2 ? { sek1, sek2 } : null;
}
function erstelleStandardBenutzer() {
  const salz = crypto.randomBytes(16).toString("hex");
  const kennwort = crypto.randomBytes(24).toString("hex");
  const b = { nutzer: "lehrkraft", salz, hash: hashKennwort(kennwort, salz) };
  const tmp = ERSTZUGANG_FILE + "." + crypto.randomBytes(8).toString("hex") + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ nutzer: b.nutzer, kennwort }), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, ERSTZUGANG_FILE);
  schreibeJson(BENUTZER_FILE, b);
  return b;
}
if (!fs.existsSync(BENUTZER_FILE)) erstelleStandardBenutzer();
function cookieToken(req) {
  const roh = req.headers.cookie || "";
  const m = roh.match(/(?:^|;\s*)eb_sitzung=([A-Za-z0-9_\-]+)/);
  return m ? m[1] : null;
}
function angemeldet(req) {
  const t = cookieToken(req);
  if (!t) return null;
  const s = sitzungen.get(t);
  if (!s) return null;
  if (Date.now() > s.bis) { sitzungen.delete(t); return null; }
  s.bis = Date.now() + SITZUNG_DAUER;
  return s.nutzer;
}

// ---------- HTTP-Basis ----------
function sendeJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}
function leseBody(req) {
  return new Promise((resolve, reject) => {
    let daten = "";
    let zuGross = false;
    req.on("data", (c) => {
      if (zuGross) return; // Restdaten verwerfen, damit die Fehlerantwort den Client erreicht
      daten += c;
      // 22 MB: lässt eine 15-MB-PDF als Base64 (20 MB) samt JSON-Rand zu,
      // damit die PDF-Prüfung ihre eigene Meldung ausgeben kann.
      if (daten.length > 22 * 1024 * 1024) { zuGross = true; daten = ""; reject(new Error("Datei zu groß")); }
    });
    req.on("end", () => resolve(daten));
    req.on("error", reject);
  });
}
// Binärdaten (z. B. PDF-Upload) als Buffer lesen
function leseRoheBody(req, limit) {
  limit = limit || 30 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const stuecke = [];
    let n = 0;
    let zuGross = false;
    req.on("data", (c) => {
      if (zuGross) return; // Restdaten verwerfen, damit die Fehlerantwort den Client erreicht
      stuecke.push(c); n += c.length;
      if (n > limit) { zuGross = true; reject(new Error("Datei zu groß")); }
    });
    req.on("end", () => resolve(Buffer.concat(stuecke)));
    req.on("error", reject);
  });
}
async function leseJsonBody(req) {
  const roh = await leseBody(req);
  if (!roh) return {};
  return JSON.parse(roh);
}

const TYPEN = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2"
};

const statischCache = new Map(); // Dateien aus public/ einmal lesen und im Speicher halten
function statisch(req, res, pfad) {
  let name = pfad === "/" ? "index.html" : decodeURIComponent(pfad.slice(1)).replace(/\.\./g, "");
  const datei = path.join(PUBLIC, name);
  if (!datei.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return true; }
  let inhalt = statischCache.get(datei);
  if (inhalt === undefined) {
    try { inhalt = fs.readFileSync(datei); } catch (e) { return false; }
    statischCache.set(datei, inhalt);
  }
  res.writeHead(200, { "Content-Type": TYPEN[path.extname(datei)] || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(inhalt);
  return true;
}

// ---------- API ----------
async function api(req, res, url) {
  const teile = url.pathname.split("/").filter(Boolean); // ["api", ...]

  // Status (öffentlich; meldet, ob eine Anmeldung besteht)
  if (req.method === "GET" && url.pathname === "/api/status") {
    const b = angemeldet(req) ? leseBenutzer() : null;
    return sendeJson(res, 200, { server: "skriptorium", version: 1, nutzer: angemeldet(req) || null, theme: (b && b.einstellungen && b.einstellungen.theme) || "supernote", erstzugangVerfuegbar: fs.existsSync(ERSTZUGANG_FILE) });
  }

  // Das zufällige Erstkennwort lässt sich einmalig über die Anmeldeseite
  // abrufen; der temporäre Klartext wird dabei sofort aus dem Datenordner entfernt.
  if (req.method === "POST" && url.pathname === "/api/erstzugang") {
    let originHost = "";
    try { originHost = new URL(req.headers.origin || "").host.toLowerCase(); } catch (e) {}
    if (!originHost || originHost !== String(req.headers.host || "").toLowerCase())
      return sendeJson(res, 403, { fehler: "Der Erstzugang kann nur direkt über diese Anmeldeseite abgerufen werden." });
    if (!fs.existsSync(ERSTZUGANG_FILE))
      return sendeJson(res, 404, { fehler: "Der Erstzugang wurde bereits abgerufen oder ist nicht verfügbar." });
    let erstzugang;
    try {
      erstzugang = JSON.parse(fs.readFileSync(ERSTZUGANG_FILE, "utf8"));
      if (!erstzugang || typeof erstzugang.nutzer !== "string" || typeof erstzugang.kennwort !== "string")
        throw new Error("Ungültige Erstzugangsdaten.");
      erstzugangLoeschen();
    } catch (e) {
      console.error("Erstzugang konnte nicht sicher gelesen oder entfernt werden:", e.message);
      return sendeJson(res, 500, { fehler: "Der Erstzugang konnte nicht sicher ausgegeben werden. Bitte Datenordner und Berechtigungen prüfen." });
    }
    return sendeJson(res, 200, erstzugang);
  }

  // Farbwelt (Einstellung je Benutzerkonto; gilt global für den gesamten Nutzer)
  if (url.pathname === "/api/einstellungen" && req.method === "PUT") {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Nicht angemeldet." });
    const d = await leseJsonBody(req);
    const erlaubt = ["supernote", "sepia", "dunkel"];
    if (erlaubt.indexOf(String(d.theme || "")) === -1)
      return sendeJson(res, 400, { fehler: "Unbekannte Farbwelt." });
    const b = leseBenutzer();
    if (!b) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    if (!b.einstellungen) b.einstellungen = {};
    b.einstellungen.theme = String(d.theme);
    schreibeJson(BENUTZER_FILE, b);
    return sendeJson(res, 200, { ok: true, theme: b.einstellungen.theme });
  }

  if (url.pathname === "/api/ferien-einstellung" && req.method === "GET") {
    const b = leseBenutzer();
    return sendeJson(res, 200, { bundesland: (b && b.einstellungen && b.einstellungen.bundesland) || "" });
  }
  if (url.pathname === "/api/ferien-einstellung" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    if (!d || !BUNDESLAENDER.has(d.bundesland)) return sendeJson(res, 400, { fehler: "Bitte ein gültiges Bundesland wählen." });
    const b = leseBenutzer();
    if (!b) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    if (!b.einstellungen) b.einstellungen = {};
    b.einstellungen.bundesland = d.bundesland;
    schreibeJson(BENUTZER_FILE, b);
    return sendeJson(res, 200, { bundesland: d.bundesland });
  }
  if (url.pathname === "/api/ferien" && req.method === "GET") {
    const b = leseBenutzer();
    const bundesland = b && b.einstellungen && b.einstellungen.bundesland;
    const text = url.searchParams.get("jahr") || "";
    if (!BUNDESLAENDER.has(bundesland) || !/^\d{4}$/.test(text) || Number(text) < 1900 || Number(text) > 9998)
      return sendeJson(res, 400, { fehler: "Bundesland oder Anfangsjahr fehlt." });
    try {
      const eintraege = await ferienAbrufen(bundesland, Number(text));
      return sendeJson(res, 200, { bundesland, jahr: Number(text), eintraege });
    } catch (e) {
      console.error("Ferienabruf fehlgeschlagen:", e.message);
      return sendeJson(res, 502, { fehler: "Ferien und Feiertage konnten nicht geladen werden. Internetverbindung und Verfügbarkeit des Kalenderdienstes prüfen." });
    }
  }

  if (url.pathname.startsWith("/api/stundenplan24")) {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Bitte zuerst anmelden." });
    const originHost = (() => {
      try { return new URL(req.headers.origin || "").host.toLowerCase(); } catch (e) { return ""; }
    })();
    if (req.method !== "GET" && (!originHost || originHost !== String(req.headers.host || "").toLowerCase()))
      return sendeJson(res, 403, { fehler: "Die Stundenplan24-Einstellungen dürfen nur über diese Anwendung geändert werden." });
    const benutzer = leseBenutzer();
    if (!benutzer) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    const einstellungen = benutzer.einstellungen || {};
    const konfiguration = {
      ...(einstellungen.stundenplan24 || {}),
      benutzername: einstellungen.stundenplan24?.benutzername || "lehrer",
      server: einstellungen.stundenplan24?.server || "www"
    };
    if (url.pathname === "/api/stundenplan24/einstellung" && req.method === "GET")
      return sendeJson(res, 200, {
        schulId: konfiguration.schulId || "",
        benutzername: konfiguration.benutzername || "lehrer",
        lehrerkuerzel: konfiguration.lehrerkuerzel || "",
        server: konfiguration.server || "www",
        passwortKonfiguriert: !!(konfiguration.passwort || process.env.STUNDENPLAN24_PASSWORT)
      });
    if (url.pathname === "/api/stundenplan24/einstellung" && req.method === "PUT") {
      const eingabe = await leseJsonBody(req);
      const schulId = String(eingabe?.schulId || "").trim();
      const benutzername = String(eingabe?.benutzername || "").trim();
      const lehrerkuerzel = String(eingabe?.lehrerkuerzel || "").trim().toUpperCase();
      const server = String(eingabe?.server || "");
      const passwort = eingabe?.passwort === undefined ? "" : eingabe.passwort;
      const passwortLoeschen = eingabe?.passwortLoeschen === true;
      if (!/^\d{8}$/.test(schulId) || !benutzername || benutzername.length > 100 ||
          /[:\u0000-\u001f\u007f]/.test(benutzername) ||
          !lehrerkuerzel || lehrerkuerzel.length > 30 || /[\u0000-\u001f\u007f]/.test(lehrerkuerzel) ||
          !DOWNLOAD_SERVERS[server])
        return sendeJson(res, 400, { fehler: "Bitte Schulnummer (8 Ziffern), Benutzernamen, Lehrerkürzel und Downloadserver prüfen." });
      if (typeof passwort !== "string" || passwort.length > 1024 ||
          /[\u0000-\u001f\u007f]/.test(passwort) || (passwortLoeschen && passwort))
        return sendeJson(res, 400, { fehler: "Das Lehrerpasswort ist ungültig oder zu lang." });
      if (!benutzer.einstellungen) benutzer.einstellungen = {};
      const neueKonfiguration = { ...konfiguration, schulId, benutzername, lehrerkuerzel, server };
      if (passwortLoeschen) delete neueKonfiguration.passwort;
      else if (passwort) neueKonfiguration.passwort = passwort;
      benutzer.einstellungen.stundenplan24 = neueKonfiguration;
      schreibeJson(BENUTZER_FILE, benutzer);
      return sendeJson(res, 200, {
        schulId, benutzername, lehrerkuerzel, server,
        passwortKonfiguriert: !!(neueKonfiguration.passwort || process.env.STUNDENPLAN24_PASSWORT)
      });
    }
    if (url.pathname === "/api/stundenplan24/abrufen" && req.method === "POST") {
      const sitzung = cookieToken(req);
      const jetzt = Date.now();
      for (const [token, zeit] of stundenplan24Abrufe) if (jetzt - zeit > 60000) stundenplan24Abrufe.delete(token);
      if (sitzung && jetzt - (stundenplan24Abrufe.get(sitzung) || 0) < 15000)
        return sendeJson(res, 429, { fehler: "Der Stundenplan24-Abruf ist kurzzeitig begrenzt. Bitte in einigen Sekunden erneut versuchen." });
      if (sitzung) stundenplan24Abrufe.set(sitzung, jetzt);
      const passwort = konfiguration.passwort || process.env.STUNDENPLAN24_PASSWORT;
      if (!passwort)
        return sendeJson(res, 503, { fehler: "Bitte das Lehrerpasswort in den Einstellungen speichern oder STUNDENPLAN24_PASSWORT am Server konfigurieren." });
      if (!konfiguration.schulId || !konfiguration.benutzername || !konfiguration.lehrerkuerzel || !konfiguration.server)
        return sendeJson(res, 400, { fehler: "Bitte zuerst Schulnummer, Benutzernamen, Lehrerkürzel und Downloadserver in den Einstellungen speichern." });
      const schuljahr = String(url.searchParams.get("schuljahr") || "");
      const bereich = schuljahrBereich(schuljahr);
      if (!bereich) return sendeJson(res, 400, { fehler: "Ungültiges Schuljahr." });
      let datumswerte;
      try {
        const wochenstart = url.searchParams.get("start");
        datumswerte = wochenstart ? planwocheAbStart(wochenstart) : kommendePlanwoche();
      } catch (e) {
        return sendeJson(res, 400, { fehler: e.message });
      }
      try {
        const tage = await wochenplanAbrufen({
          ...konfiguration, passwort
        }, datumswerte);
        const allePlaene = leseJson(path.join(DATA, "jahresplanung.json"), { schuljahre: {} });
        const plan = allePlaene?.schuljahre?.[schuljahr] || {};
        const klassen = (leseJson(path.join(DATA, "klassen.json"), { klassen: [] }).klassen || [])
          .filter((klasse) => klasse.schuljahr === schuljahr);
        const berechnet = berechneStunden(plan, klassen, schuljahr, [], new Date().toISOString().slice(0, 10));
        const norm = (wert) => String(wert || "").trim().toLocaleLowerCase("de").replace(/[\s._-]+/g, "");
        const aenderungen = [];
        let nichtZuordenbar = 0;
        tage.forEach((tag) => {
          if (!tag.verfuegbar) return;
          tag.aenderungen.forEach((eintrag, index) => {
            if (eintrag.aufsicht) return;
            if (tag.aenderungen.slice(0, index).some((anderer) => stundenplan24GleicheGruppe(anderer, eintrag))) return;
            const quellen = (eintrag.verlegungen || []).filter((x) => ["statt", "verlegt von"].includes(x.art));
            if (!eintrag.faelltAus && eintrag.fach && !/^-+$/.test(eintrag.fach) && quellen.length === 1 &&
                Number.isInteger(eintrag.stunde) && eintrag.stunde >= 1 && eintrag.stunde <= 30) {
              const quelle = quellen[0];
              const quellSlots = stundenplan24GruppenTreffer(plan, klassen, eintrag, tag.datum, tag.stunden, quelle)
                .filter((slot) => slot.slot === quelle.stunde && slot.modus === "einzel");
              if (quellSlots.length === 1 && quelle.datum >= bereich.start && quelle.datum <= bereich.ende &&
                  tag.datum >= bereich.start && tag.datum <= bereich.ende) {
                const slot = quellSlots[0];
                const klasse = klassen.find((x) => x.id === slot.klasseId);
                const basisPlan = { ...plan, ausnahmen: (plan.ausnahmen || []).filter((x) => !x.flexiblesZiel) };
                const basis = berechneStunden(basisPlan, klassen, schuljahr, [], new Date().toISOString().slice(0, 10));
                const stunden = basis.stunden.filter((x) => x.datum === quelle.datum && x.slot?.id === slot.id &&
                  x.klasseId === slot.klasseId && x.fachId === slot.fachId && !x.ausnahme);
                if (stunden.length === 1 && klasse) {
                  const stunde = stunden[0];
                  const id = ["sp24-verlegung", quelle.datum, slot.id, quelle.stunde, tag.datum, eintrag.stunde].join("|");
                  const alteAusnahme = (plan.ausnahmen || []).find((x) => x.stundeId === stunde.stundeId);
                  const vorschlag = { id: "vorschlag", stundeId: stunde.stundeId, typ: "verlegung",
                    vonDatum: quelle.datum, zielDatum: tag.datum, zielSlot: eintrag.stunde,
                    quelle: "stundenplan24", quelleId: id, flexiblesZiel: true };
                  const probe = berechneStunden({ ...plan, ausnahmen: (plan.ausnahmen || [])
                    .filter((x) => x.quelleId !== id).concat(vorschlag) }, klassen, schuljahr, [], new Date().toISOString().slice(0, 10));
                  const moeglich = !probe.konflikte.some((x) => x.stundeId === stunde.stundeId) &&
                    (!alteAusnahme || alteAusnahme.quelleId === id);
                  aenderungen.push({
                    id, datum: quelle.datum, zielDatum: tag.datum, zielSlot: eintrag.stunde,
                    klasse: klasse.name, fach: (klasse.faecher || []).find((x) => x.id === slot.fachId)?.name || "",
                    stunde: quelle.stunde, vertretungsfach: eintrag.fach, lehrkraft: eintrag.lehrer,
                    raum: eintrag.raum, info: eintrag.info, typ: "verlegung",
                    stundeId: stunde.stundeId, automatischAnwendbar: moeglich
                  });
                  return;
                }
              }
            }
            const wochentag = (new Date(tag.datum + "T00:00:00Z").getUTCDay() + 6) % 7 + 1;
            const version = (plan.versionen || []).filter((x) => x.abDatum <= tag.datum)
              .sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
            const klassenTreffer = klassen.filter((klasse) =>
              norm(klasse.name) === norm(eintrag.klasse) || norm(klasse.kuerzel) === norm(eintrag.klasse));
            const positionSlots = klassenTreffer.flatMap((klasse) => (version?.slots || [])
              .filter((slot) => slot.art === "unterricht" && slot.tag === wochentag && slot.slot === eintrag.stunde &&
                slot.klasseId === klasse.id && slotGiltAmDatum(plan, slot, tag.datum))
              .map((slot) => ({ klasse, slot })));
            const stundenplan24Nr = String(eintrag.nr || "").trim();
            const treffer = stundenplan24GruppenTreffer(plan, klassen, eintrag, tag.datum, tag.stunden);
            const passendeSlots = treffer.map((slot) => ({ slot, klasse: klassen.find((x) => x.id === slot.klasseId) }));
            const mehrfach = passendeSlots.length === 1 && (tag.stunden || []).some((anderer) =>
              anderer !== eintrag && anderer.stunde === eintrag.stunde &&
              !stundenplan24GleicheGruppe(anderer, eintrag) &&
              stundenplan24SlotTreffer(plan, klassen, anderer, tag.datum).some((slot) => slot.id === passendeSlots[0].slot.id)
            );
            if (passendeSlots.length !== 1 || mehrfach) {
              nichtZuordenbar++;
              const kandidat = positionSlots.length === 1 ? positionSlots[0] : null;
              const fach = kandidat?.klasse.faecher?.find((x) => x.id === kandidat.slot.fachId);
              aenderungen.push({
                id: ["nicht-zugeordnet", tag.datum, eintrag.klasse, eintrag.stunde, stundenplan24Nr].join("|"),
                datum: tag.datum, klasse: kandidat?.klasse.name || eintrag.klasse,
                fach: fach?.name || "Stundenplan24-Eintrag", stunde: eintrag.stunde,
                vertretungsfach: eintrag.fach, lehrkraft: eintrag.lehrer, raum: eintrag.raum, info: eintrag.info,
                typ: eintrag.faelltAus ? "ausfall" : eintrag.fachGeaendert ? "pruefen" : "hinweis",
                stundeId: "", automatischAnwendbar: false, zuordnungFehlt: true
              });
              return;
            }
            const { klasse, slot } = passendeSlots[0];
            const fach = (klasse.faecher || []).find((x) => x.id === slot.fachId);
            if (!fach) { nichtZuordenbar++; return; }
            const geplant = berechnet.stunden.filter((x) => x.datum === tag.datum &&
              x.klasseId === klasse.id && x.fachId === slot.fachId && x.slot?.slot === slot.slot);
            const fachGeaendert = !!eintrag.fachGeaendert || !!eintrag.verlegungen?.length;
            const uebernommen = !!eintrag.faelltAus;
            const eindeutigeStunde = geplant.length === 1 ? geplant[0] : null;
            const id = [tag.datum, klasse.id, slot.slot].join("|");
            aenderungen.push({
              id, datum: tag.datum, klasse: klasse.name,
              fach: fach.name, stunde: slot.slot, vertretungsfach: eintrag.fach, lehrkraft: eintrag.lehrer,
              raum: eintrag.raum, info: eintrag.info,
              typ: uebernommen ? "ausfall" : fachGeaendert ? "pruefen" : "hinweis",
              stundeId: eindeutigeStunde?.stundeId || "",
              zuordnungsart: slot.stundenplan24Nr === stundenplan24Nr && stundenplan24Nr ? "stundenplan24Nr" : "bestaetigt",
              automatischAnwendbar: uebernommen && slot.modus !== "doppel" && !!eindeutigeStunde &&
                (!eindeutigeStunde.ausnahme || eindeutigeStunde.ausnahme.quelleId === id)
            });
          });
        });
        return sendeJson(res, 200, {
          tage: tage.map(({ datum, verfuegbar, stunden, perioden, pausen, schultermine, lehrerIndexVerfuegbar }) => ({
            datum, verfuegbar, stunden, perioden, pausen, schultermine, lehrerIndexVerfuegbar
          })),
          aenderungen, nichtZuordenbar
        });
      } catch (e) {
        console.error("Stundenplan24-Abruf fehlgeschlagen:", e.message);
        return sendeJson(res, 502, { fehler: e.message });
      }
    }
  }

  // Benutzername ändern (nur angemeldet; das Kennwort bestätigt die Änderung)
  if (url.pathname === "/api/benutzername" && req.method === "PUT") {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Nicht angemeldet." });
    const d = await leseJsonBody(req);
    const b = leseBenutzer();
    if (!b) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    if (hashKennwort(String(d.kennwort || ""), b.salz) !== b.hash)
      return sendeJson(res, 400, { fehler: "Das Kennwort ist falsch." });
    const name = String(d.nutzerNeu || "").trim();
    if (name.length < 3 || name.length > 30 || !/^[A-Za-z0-9ÄÖÜäöüß .\-]+$/.test(name))
      return sendeJson(res, 400, { fehler: "Der Name muss 3 bis 30 Zeichen lang sein (Buchstaben, Zahlen, Leerzeichen)." });
    b.nutzer = name;
    schreibeJson(BENUTZER_FILE, b);
    // Alle übrigen Sitzungen verwerfen (alter Name, alte Tokens ungültig);
    // die aktuelle Sitzung bleibt bestehen und trägt fortan den neuen Namen
    const aktuell = cookieToken(req);
    sitzungenInvalidieren(aktuell);
    const s = sitzungen.get(aktuell);
    if (s) s.nutzer = b.nutzer;
    return sendeJson(res, 200, { ok: true, nutzer: b.nutzer });
  }

  // Bewertungsraster (Notenschlüssel) je Schule: Standard ist fest implementiert;
  // ein importiertes Raster wird mit dem Benutzerkonto gespeichert und gilt global
  if (url.pathname === "/api/bewertung" && req.method === "GET") {
    const b = angemeldet(req) ? leseBenutzer() : null;
    const raster = (b && b.einstellungen && b.einstellungen.bewertung) || null;
    return sendeJson(res, 200, raster ? { bewertung: raster, standard: false } : { bewertung: BEWERTUNG_STANDARD, standard: true });
  }
  if (url.pathname === "/api/bewertung" && req.method === "PUT") {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Nicht angemeldet." });
    const d = await leseJsonBody(req);
    const raster = bewertungPruefen(d && d.bewertung);
    if (!raster) return sendeJson(res, 400, { fehler: "Das Bewertungsraster ist ungültig: Je Stufe werden mindestens zwei Stufen mit Ergebnis (Text) und abProzent (0 bis 100, absteigend) erwartet." });
    const b = leseBenutzer();
    if (!b) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    if (!b.einstellungen) b.einstellungen = {};
    b.einstellungen.bewertung = raster;
    schreibeJson(BENUTZER_FILE, b);
    return sendeJson(res, 200, { ok: true, bewertung: raster, standard: false });
  }
  if (url.pathname === "/api/bewertung" && req.method === "DELETE") {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Nicht angemeldet." });
    const b = leseBenutzer();
    if (!b) return sendeJson(res, 404, { fehler: "Benutzer nicht gefunden." });
    if (b.einstellungen) delete b.einstellungen.bewertung;
    schreibeJson(BENUTZER_FILE, b);
    return sendeJson(res, 200, { ok: true, bewertung: BEWERTUNG_STANDARD, standard: true });
  }

  // Anmeldung (öffentlich)
  if (url.pathname === "/api/login" && req.method === "POST") {
    const ip = clientIp(req);
    const sperre = loginSperrePruefen(ip);
    if (sperre.gesperrt) {
      res.setHeader("Retry-After", sperre.sekunden);
      return sendeJson(res, 429, { fehler: "Zu viele fehlgeschlagene Anmeldeversuche. Bitte in " + sperre.sekunden + " Sekunden erneut versuchen." });
    }
    const d = await leseJsonBody(req);
    const b = leseBenutzer();
    // Fail-Closed: Ist die Benutzerdatei unlesbar oder beschädigt, wird der
    // Zugang gesperrt statt stillschweigend ein Standardzugang neu anzulegen.
    if (!b)
      return sendeJson(res, 500, { fehler: "Die Benutzerdatei ist nicht lesbar. Der Zugang ist aus Sicherheitsgründen gesperrt; bitte die Datensicherung prüfen und den Container neu starten." });
    // Immer genau ein Kennwort-Abgleich (scrypt), auch bei unbekanntem
    // Nutzernamen: gleiche Antwortzeit, kein Erraten des Namens über die Zeit
    const nutzerOk = String(d.nutzer || "").trim() === b.nutzer;
    const hash = hashKennwort(String(d.kennwort || ""), nutzerOk ? b.salz : LOGIN_DUMMY_SALZ);
    if (!nutzerOk || hash !== b.hash) {
      loginFehlerVermerken(ip);
      return sendeJson(res, 401, { fehler: "Nutzer oder Kennwort ist falsch." });
    }
    loginFehler.delete(ip);
    erstzugangLoeschen();
    sitzungenBegrenzen();
    const token = crypto.randomBytes(24).toString("hex");
    sitzungen.set(token, { nutzer: b.nutzer, bis: Date.now() + SITZUNG_DAUER });
    res.setHeader("Set-Cookie", "eb_sitzung=" + token + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + Math.floor(SITZUNG_DAUER / 1000) + (istHttps(req) ? "; Secure" : ""));
    return sendeJson(res, 200, { ok: true, nutzer: b.nutzer });
  }

  // Abmeldung
  if (url.pathname === "/api/logout" && req.method === "POST") {
    const t = cookieToken(req);
    if (t) sitzungen.delete(t);
    res.setHeader("Set-Cookie", "eb_sitzung=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" + (istHttps(req) ? "; Secure" : ""));
    return sendeJson(res, 200, { ok: true });
  }

  // Kennwort ändern (nur angemeldet)
  if (url.pathname === "/api/passwort" && req.method === "POST") {
    if (!angemeldet(req)) return sendeJson(res, 401, { fehler: "Nicht angemeldet." });
    const d = await leseJsonBody(req);
    const b = leseBenutzer();
    if (!b || hashKennwort(String(d.alt || ""), b.salz) !== b.hash)
      return sendeJson(res, 400, { fehler: "Das alte Kennwort ist falsch." });
    const neu = String(d.neu || "");
    if (neu.length < 6) return sendeJson(res, 400, { fehler: "Das neue Kennwort muss mindestens 6 Zeichen haben." });
    const salz = crypto.randomBytes(16).toString("hex");
    b.salz = salz;
    b.hash = hashKennwort(neu, salz);
    schreibeJson(BENUTZER_FILE, b);
    erstzugangLoeschen();
    // Alle übrigen Sitzungen verwerfen: nach einer Kennwortänderung sind
    // ältere Anmeldungen nicht mehr gültig (die aktuelle bleibt bestehen)
    sitzungenInvalidieren(cookieToken(req));
    return sendeJson(res, 200, { ok: true });
  }

  // Alternative Arbeiten gehören zur Leistungsspalte des ursprünglichen Erwartungsbilds.
  if (url.pathname === "/api/noten/alternative" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const ebId = safeId(d && d.ebId), sid = safeId(d && d.schuelerId), alternativeId = safeId(d && d.alternativeId);
    const klassen = leseJson(path.join(DATA, "klassen.json"), { klassen: [] }).klassen || [];
    const k = klassen.find((x) => x.name === String(d && d.klasse || ""));
    const eb = leseJson(path.join(EB_DIR, ebId + ".json"), null);
    const alternative = alternativeId ? leseJson(path.join(EB_DIR, alternativeId + ".json"), null) : null;
    if (!k || !ebId || !sid || !eb || !(k.schueler || []).some((s) => s.id === sid))
      return sendeJson(res, 400, { fehler: "Klasse, Schülerin oder Schüler und Erwartungsbild müssen gültig sein." });
    const fachName = String(eb.fach || "").trim().toLocaleLowerCase("de");
    const faecher = (k.faecher || []).filter((x) => String(x.name || "").trim().toLocaleLowerCase("de") === fachName);
    if (!fachName || faecher.length !== 1) return sendeJson(res, 400, { fehler: "Das Fach des Erwartungsbilds ist der Klasse nicht eindeutig zugeordnet." });
    const f = faecher[0];
    if (alternativeId && (!alternative || alternativeId === ebId || String(alternative.fach || "").trim().toLocaleLowerCase("de") !== fachName))
      return sendeJson(res, 400, { fehler: "Bitte ein anderes Erwartungsbild desselben Fachs wählen." });
    const datei = path.join(DATA, "noten.json");
    const noten = leseJson(datei, { tabellen: {} });
    if (!noten.tabellen) noten.tabellen = {};
    const key = k.id + "|" + f.id;
    if (!noten.tabellen[key]) noten.tabellen[key] = { leistungen: [], werte: {} };
    const t = noten.tabellen[key];
    if (!Array.isArray(t.leistungen)) t.leistungen = [];
    const passendeLeistungen = t.leistungen.filter((x) => x.ebId === ebId);
    if (passendeLeistungen.length > 1)
      return sendeJson(res, 409, { fehler: "Das Erwartungsbild ist mit mehreren Leistungen verknüpft. Bitte die Zuordnung in der Notenverwaltung zuerst eindeutig machen." });
    let l = passendeLeistungen[0];
    if (!l && !alternativeId) return sendeJson(res, 200, { ok: true });
    if (!l) {
      l = { id: "L" + crypto.randomBytes(6).toString("hex"), bezeichnung: (eb.anzeigeTitel && String(eb.anzeigeTitel).trim()) || (eb.meta && eb.meta.titel) || ebId, kategorieId: ((f.kategorien || [])[0] || {}).id || "", ebId, halbjahr: 1 };
      t.leistungen.push(l);
    }
    if (!l.ebAlternativen || typeof l.ebAlternativen !== "object") l.ebAlternativen = {};
    if (alternativeId) l.ebAlternativen[sid] = alternativeId;
    else delete l.ebAlternativen[sid];
    schreibeJson(datei, noten);
    return sendeJson(res, 200, { ok: true });
  }

  // Notenübernahme aus dem EB-Viewer: Ergebnis einer Korrektur in die Notentabelle schreiben.
  // Gesucht wird zuerst eine Leistungsspalte mit genau diesem Erwartungsbild; gibt es keine,
  // wird in der zum Erwartungsbild passenden Klasse/Fach-Tabelle eine neue Leistung angelegt.
  if (url.pathname === "/api/noten/ergebnis" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const ebId = safeId(d.ebId);
    const sid = safeId(d.schuelerId);
    if (!ebId || !sid) return sendeJson(res, 400, { fehler: "ebId und schuelerId sind erforderlich." });
    const wert = typeof d.wert === "number" ? d.wert : String(d.wert ?? "").trim();
    if (typeof wert !== "number" && !(wert && wert.length <= 8))
      return sendeJson(res, 400, { fehler: "Ungültiger Notenwert." });
    const eb = leseJson(path.join(EB_DIR, ebId + ".json"), null);
    if (!eb) return sendeJson(res, 404, { fehler: "Erwartungsbild nicht gefunden." });
    const klassen = leseJson(path.join(DATA, "klassen.json"), { klassen: [] }).klassen || [];
    const notenDatei = path.join(DATA, "noten.json");
    const notenDaten = leseJson(notenDatei, { tabellen: {} });
    if (!notenDaten.tabellen) notenDaten.tabellen = {};
    // Zielklasse: bevorzugt aus dem Aufruf (Klassenkontext des Viewers), sonst
    // die im Erwartungsbild hinterlegte Klasse. Ohne Angabe wird die erste
    // passende Tabelle verwendet (Abwärtskompatibilität).
    const klassenName = String(d.klasse || "").trim() || String(eb.klasse || "").trim();
    const ziel = klassenName ? klassen.find((x) => String(x.name || "").trim() === klassenName) : null;
    if (klassenName && !ziel) return sendeJson(res, 404, { fehler: "Die ausgewählte Klasse wurde nicht gefunden." });
    const basisEbId = safeId(d.basisEbId) || ebId;
    const basisEb = basisEbId === ebId ? eb : leseJson(path.join(EB_DIR, basisEbId + ".json"), null);
    if (!basisEb) return sendeJson(res, 404, { fehler: "Das ursprüngliche Erwartungsbild wurde nicht gefunden." });
    const fachName = String(basisEb.fach || "").trim().toLocaleLowerCase("de");
    const zielFaecher = ziel && fachName ? (ziel.faecher || []).filter((x) => String(x.name || "").trim().toLocaleLowerCase("de") === fachName) : [];
    if (basisEbId !== ebId && zielFaecher.length !== 1)
      return sendeJson(res, 400, { fehler: "Das Fach des ursprünglichen Erwartungsbilds ist der Klasse nicht eindeutig zugeordnet." });
    const tabellen = Object.entries(notenDaten.tabellen)
      .filter(([schluessel]) => (!ziel || schluessel.split("|")[0] === ziel.id) &&
        (zielFaecher.length !== 1 || schluessel.split("|")[1] === zielFaecher[0].id));
    if (basisEbId === ebId && tabellen.some(([, t]) => (t.leistungen || []).some((l) => l.ebId !== ebId && l.ebAlternativen && l.ebAlternativen[sid] === ebId)))
      return sendeJson(res, 409, { fehler: "Dieses Erwartungsbild ist als Alternative zugeordnet. Bitte über die ursprüngliche Leistung öffnen." });
    for (const [schluessel, t] of tabellen) {
      const passendeLeistungen = (t.leistungen || []).filter((x) => x.ebId === basisEbId);
      if (basisEbId !== ebId && passendeLeistungen.length > 1)
        return sendeJson(res, 409, { fehler: "Das ursprüngliche Erwartungsbild ist mit mehreren Leistungen verknüpft. Die Note wurde nicht geändert." });
      const l = passendeLeistungen[0];
      if (!l) continue;
      const erwartet = (l.ebAlternativen && l.ebAlternativen[sid]) || l.ebId;
      if (erwartet !== ebId) return sendeJson(res, 409, { fehler: "Für diese Person ist ein anderes Erwartungsbild zugeordnet. Die Note wurde nicht geändert." });
      if (!t.werte) t.werte = {};
      if (!t.werte[sid]) t.werte[sid] = {};
      t.werte[sid][l.id] = wert;
      schreibeJson(notenDatei, notenDaten);
      const [kid, fid] = schluessel.split("|");
      const k = klassen.find((x) => x.id === kid) || null;
      const f = k && (k.faecher || []).find((x) => x.id === fid);
      return sendeJson(res, 200, { ok: true, klasse: k ? k.name : "", fach: f ? f.name : "", leistung: l.bezeichnung, neu: false });
    }
    if (basisEbId !== ebId) return sendeJson(res, 404, { fehler: "Die Leistung für das ursprüngliche Erwartungsbild wurde nicht gefunden." });
    const k = ziel || klassen.find((x) => String(x.name || "").trim() === String(eb.klasse || "").trim());
    const f = k && (k.faecher || []).find((x) => String(x.name || "").trim().toLowerCase() === String(eb.fach || "").trim().toLowerCase());
    if (!k || !f)
      return sendeJson(res, 404, { fehler: "Keine passende Notentabelle gefunden. Bitte in der Notenverwaltung eine Leistung mit diesem Erwartungsbild verknüpfen." });
    const schluessel = k.id + "|" + f.id;
    if (!notenDaten.tabellen[schluessel]) notenDaten.tabellen[schluessel] = { leistungen: [], werte: {} };
    const t = notenDaten.tabellen[schluessel];
    if (!Array.isArray(t.leistungen)) t.leistungen = [];
    if (!t.werte) t.werte = {};
    const l = { id: "L" + crypto.randomBytes(6).toString("hex"), bezeichnung: (eb.anzeigeTitel && String(eb.anzeigeTitel).trim()) || (eb.meta && eb.meta.titel) || ebId, kategorieId: ((f.kategorien || [])[0] || {}).id || "", ebId, halbjahr: 1 };
    t.leistungen.push(l);
    if (!t.werte[sid]) t.werte[sid] = {};
    t.werte[sid][l.id] = wert;
    schreibeJson(notenDatei, notenDaten);
    return sendeJson(res, 200, { ok: true, klasse: k.name, fach: f.name, leistung: l.bezeichnung, neu: true });
  }

  // Klassen
  if (url.pathname === "/api/klassen") {
    if (req.method === "GET") return sendeJson(res, 200, leseJson(path.join(DATA, "klassen.json"), { klassen: [] }));
    if (req.method === "PUT") {
      const d = await leseJsonBody(req);
      if (!d || !Array.isArray(d.klassen)) return sendeJson(res, 400, { fehler: "Erwartet wird ein Objekt mit dem Feld „klassen“ (Array)." });
      schreibeJson(path.join(DATA, "klassen.json"), d);
      return sendeJson(res, 200, { ok: true });
    }
  }

  // Stundenplan und Ausnahmen je Schuljahr
  if (url.pathname === "/api/jahresplanung") {
    const schuljahr = String(url.searchParams.get("schuljahr") || "");
    if (!schuljahrBereich(schuljahr)) return sendeJson(res, 400, { fehler: "Ungültiges Schuljahr." });
    const datei = path.join(DATA, "jahresplanung.json");
    let allePlaene = leseJson(datei, { schuljahre: {} });
    if (!allePlaene || typeof allePlaene !== "object" || Array.isArray(allePlaene)) allePlaene = { schuljahre: {} };
    if (!allePlaene.schuljahre || typeof allePlaene.schuljahre !== "object" || Array.isArray(allePlaene.schuljahre)) allePlaene.schuljahre = {};
    if (req.method === "GET") return sendeJson(res, 200, allePlaene.schuljahre[schuljahr] || { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [] });
    if (req.method === "DELETE") {
      delete allePlaene.schuljahre[schuljahr];
      schreibeJson(datei, allePlaene);
      return sendeJson(res, 200, { ok: true });
    }
    if (req.method === "PUT") {
      const d = await leseJsonBody(req);
      const fehler = planValidieren(d, schuljahr);
      if (fehler.length) return sendeJson(res, 400, { fehler: fehler[0], details: fehler });
      allePlaene = leseJson(datei, { schuljahre: {} });
      if (!allePlaene || typeof allePlaene !== "object" || Array.isArray(allePlaene)) allePlaene = { schuljahre: {} };
      if (!allePlaene.schuljahre || typeof allePlaene.schuljahre !== "object" || Array.isArray(allePlaene.schuljahre)) allePlaene.schuljahre = {};
      const klassendaten = leseJson(path.join(DATA, "klassen.json"), { klassen: [] });
      const klassenMap = new Map((klassendaten.klassen || []).map((k) => [k.id, k]));
      for (const zuordnung of d.stundenplan24Zuordnungen || []) {
        const klasse = klassenMap.get(zuordnung.klasseId);
        const bisher = (allePlaene.schuljahre[schuljahr]?.stundenplan24Zuordnungen || [])
          .some((x) => ["klasse", "kurs", "fach", "klasseId", "fachId"].every((key) => x[key] === zuordnung[key]));
        if (!bisher && (!klasse || klasse.schuljahr !== schuljahr || !(klasse.faecher || []).some((fach) => fach.id === zuordnung.fachId)))
          return sendeJson(res, 400, { fehler: "Eine Stundenplan24-Zuordnung verweist auf eine nicht vorhandene Klasse oder ein nicht vorhandenes Fach dieses Schuljahrs." });
      }
      const stundenMap = new Map();
      const heute = new Date().toISOString().slice(0, 10);
      const ersteVersion = !(allePlaene.schuljahre[schuljahr]?.versionen || []).length;
      for (const version of d.versionen) {
        if (version.abDatum < heute && !ersteVersion) continue;
        for (const slot of version.slots) {
          if (slot.art !== "unterricht") continue;
          const klasse = klassenMap.get(slot.klasseId);
          if (!klasse || klasse.schuljahr !== schuljahr || !(klasse.faecher || []).some((fach) => fach.id === slot.fachId))
            return sendeJson(res, 400, { fehler: "Ein Unterrichtsslot verweist auf eine nicht vorhandene Klasse oder ein nicht vorhandenes Fach dieses Schuljahrs." });
        }
      }
      for (const klasse of klassendaten.klassen || []) {
        if (klasse.schuljahr !== schuljahr) continue;
        for (const sequenz of klasse.sequenzplaene || []) {
          for (const stunde of sequenz.stunden || []) stundenMap.set(stunde.id, { klasseId: klasse.id, fachId: sequenz.fachId });
        }
        for (const stunde of klasse.unzugeordneteStunden || [])
          stundenMap.set(stunde.id, { klasseId: klasse.id, fachId: stunde.fachId });
      }
      for (const ausnahme of d.ausnahmen) {
        if (ausnahme.vonDatum < heute) continue;
        const zuordnung = stundenMap.get(ausnahme.stundeId);
        if (!zuordnung) return sendeJson(res, 400, { fehler: "Eine Ausnahme verweist auf keine Sequenzstunde dieses Schuljahrs." });
        if (ausnahme.typ !== "verlegung") continue;
        if (ausnahme.flexiblesZiel) continue;
        const tag = new Date(ausnahme.zielDatum + "T00:00:00Z").getUTCDay() || 7;
        const version = d.versionen.filter((v) => v.abDatum <= ausnahme.zielDatum).sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
        const slotVorhanden = version && version.slots.some((slot) =>
          slot.tag === tag && slot.slot === ausnahme.zielSlot && slot.art === "unterricht" && slotGiltAmDatum(d, slot, ausnahme.zielDatum) &&
          slot.klasseId === zuordnung.klasseId && slot.fachId === zuordnung.fachId);
        if (!slotVorhanden) return sendeJson(res, 400, { fehler: "Der Verlegungsslot ist an diesem Datum nicht im passenden Fachstundenplan vorhanden." });
      }
      allePlaene.schuljahre[schuljahr] = d;
      schreibeJson(datei, allePlaene);
      return sendeJson(res, 200, { ok: true });
    }
  }

  // Noten
  if (url.pathname === "/api/noten") {
    if (req.method === "GET") return sendeJson(res, 200, leseJson(path.join(DATA, "noten.json"), { tabellen: {} }));
    if (req.method === "PUT") {
      const d = await leseJsonBody(req);
      if (!d || typeof d !== "object" || Array.isArray(d)) return sendeJson(res, 400, { fehler: "Ungültiges Noten-Objekt." });
      schreibeJson(path.join(DATA, "noten.json"), d);
      return sendeJson(res, 200, { ok: true });
    }
  }

  // Erwartungsbilder: Liste
  if (req.method === "GET" && url.pathname === "/api/ebs")
    return sendeJson(res, 200, { ebs: ebMetadaten() });

  // Schreibdatum eines Erwartungsbilds (Datum, an dem die Arbeit geschrieben
  // wurde; getrennt vom Korrekturdatum) im EB-Dokument speichern
  if (teile[0] === "api" && teile[1] === "ebs" && teile[2] === "schreibdatum" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const id = safeId(d && d.id);
    const datum = String((d && d.datum) || "").trim().slice(0, 10);
    if (!id) return sendeJson(res, 400, { fehler: "Kennung des Erwartungsbilds fehlt." });
    const datei = path.join(EB_DIR, id + ".json");
    const eb = leseJson(datei, null);
    if (!eb) return sendeJson(res, 404, { fehler: "Erwartungsbild nicht gefunden." });
    if (!eb.meta || typeof eb.meta !== "object") eb.meta = {};
    eb.meta.schreibdatum = datum;
    schreibeJson(datei, eb);
    return sendeJson(res, 200, { ok: true });
  }

  // Epochalnotizen: Liste der gespeicherten Notizen (PDF je Schülerin/Schüler)
  if (url.pathname === "/api/epochalnotizen" && req.method === "GET") {
    const metas = leseJson(EPOCHAL_META, []);
    return sendeJson(res, 200, { notizen: Array.isArray(metas) ? metas : [] });
  }
  // Wertung einer Epochalnotiz (Fassung 1.6): Skala Sehr gut bis Ungenuegend,
  // zusaetzlich der Altbestand positiv/negativ; BE (Notenpunkte) 0 bis 15 fuer
  // die Sek II
  const EPO_WERTUNGEN_GUELTIG = ["Sehr gut", "Gut", "Befriedigend", "Ausreichend", "Mangelhaft", "Ungenügend", "positiv", "negativ"];
  const epoWertungSauber = (w) => { const s = String(w || "").trim(); return EPO_WERTUNGEN_GUELTIG.indexOf(s) >= 0 ? s : ""; };
  const epoBeSauber = (b) => { const n = parseInt(String(b === undefined || b === null ? "" : b).trim(), 10); return (n === 0 || (n >= 1 && n <= 15)) ? String(n) : ""; };
  // Epochalnotiz speichern: beschriftete Notiz-Seite (PDF) und/oder eigene
  // Notiz mit Datum; die PDF ist optional (reine Textnotiz ohne Datei möglich)
  if (url.pathname === "/api/epochalnotiz" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const klasseId = safeId(d && d.klasseId);
    const schuelerId = safeId(d && d.schuelerId);
    const data = String((d && d.dataBase64) || "");
    const notiz = String((d && d.notiz) || "").slice(0, 5000);
    // Freie Tags je Notiz, durch Komma getrennt (mehrere Tags möglich, Emojis
    // erlaubt): nach Zeichen (nicht Bytes) kürzen
    const tagFeld = (wert) => Array.from(String(wert || "").trim()).slice(0, 120).join("");
    const tag = tagFeld(d && d.tag);
    const metas = leseJson(EPOCHAL_META, []);
    const liste = Array.isArray(metas) ? metas : [];
    // Vorhandene Notiz bearbeiten: eigene Notiz, Tag und Datum aktualisieren,
    // ohne eine neue ID anzulegen; ein PDF-Anhang lässt sich nachträglich
    // anhängen, ersetzen (dataBase64) oder entfernen (pdfLoeschen)
    if (d && d.id) {
      const id = safeId(d.id);
      const eintrag = liste.find((x) => x && x.id === id);
      if (!eintrag) return sendeJson(res, 404, { fehler: "Notiz nicht gefunden." });
      let dateiNeu = eintrag.datei || "";
      if (data) {
        let buf;
        try { buf = Buffer.from(data, "base64"); } catch (e) { buf = null; }
        if (!buf || !buf.length) return sendeJson(res, 400, { fehler: "Die Datei konnte nicht gelesen werden." });
        if (buf.length > 15 * 1024 * 1024) return sendeJson(res, 413, { fehler: "Die PDF ist größer als 15 MB." });
        if (buf.slice(0, 4).toString("latin1") !== "%PDF") return sendeJson(res, 400, { fehler: "Die Datei ist keine gültige PDF." });
        fs.writeFileSync(path.join(EPOCHAL_DIR, id + ".pdf"), buf);
        dateiNeu = id + ".pdf";
      } else if (d.pdfLoeschen && eintrag.datei) {
        try { fs.unlinkSync(path.join(EPOCHAL_DIR, eintrag.datei)); } catch (e) {}
        dateiNeu = "";
      }
      if (!dateiNeu && !notiz.trim()) return sendeJson(res, 400, { fehler: "Bitte eine PDF anhängen oder eine eigene Notiz festhalten." });
      eintrag.notiz = notiz;
      eintrag.tag = tag;
      eintrag.datei = dateiNeu;
      // Wertung (Skala Sehr gut bis Ungenuegend, Altbestand positiv/negativ):
      // steuert die Pastellunterlegung der Notiz; Fach und BE (Sek II) sind
      // seit Fassung 1.6 ebenfalls Teil der Notiz
      if (d.wertung !== undefined) eintrag.wertung = epoWertungSauber(d.wertung);
      if (d.fachId !== undefined) {
        // Fachzuweisung ist erforderlich (Fassung 1.6.2): ein Leeren des
        // Fachs wird abgewiesen
        if (!safeId(d.fachId)) return sendeJson(res, 400, { fehler: "Epochalnotizen erfordern eine Fachzuweisung: Bitte ein Fach wählen." });
        eintrag.fachId = safeId(d.fachId); eintrag.fachName = String(d.fachName || "").slice(0, 120);
      }
      if (d.be !== undefined) eintrag.be = epoBeSauber(d.be);
      if (d.datum !== undefined) eintrag.datum = String(d.datum || "").slice(0, 10);
      eintrag.bearbeitetAm = new Date().toISOString();
      schreibeJson(EPOCHAL_META, liste);
      return sendeJson(res, 200, { ok: true, id });
    }
    if (!klasseId || !schuelerId) return sendeJson(res, 400, { fehler: "klasseId und schuelerId sind erforderlich." });
    // Fachzuweisung ist erforderlich (Fassung 1.6.2): Epochalnotizen ohne
    // Fach werden abgewiesen
    if (!safeId(d && d.fachId)) return sendeJson(res, 400, { fehler: "Epochalnotizen erfordern eine Fachzuweisung: Bitte ein Fach wählen." });
    if (!data && !notiz.trim()) return sendeJson(res, 400, { fehler: "Bitte eine PDF anhängen oder eine eigene Notiz festhalten." });
    const id = "EN" + crypto.randomBytes(6).toString("hex");
    let datei = "";
    if (data) {
      let buf;
      try { buf = Buffer.from(data, "base64"); } catch (e) { buf = null; }
      if (!buf || !buf.length) return sendeJson(res, 400, { fehler: "Die Datei konnte nicht gelesen werden." });
      if (buf.length > 15 * 1024 * 1024) return sendeJson(res, 413, { fehler: "Die PDF ist größer als 15 MB." });
      if (buf.slice(0, 4).toString("latin1") !== "%PDF") return sendeJson(res, 400, { fehler: "Die Datei ist keine gültige PDF." });
      fs.writeFileSync(path.join(EPOCHAL_DIR, id + ".pdf"), buf);
      datei = id + ".pdf";
    }
    const metasNeu = leseJson(EPOCHAL_META, []);
    const listeNeu = Array.isArray(metasNeu) ? metasNeu : [];
    listeNeu.push({
      id,
      klasseId,
      klasseName: String((d && d.klasseName) || "").slice(0, 120),
      schuelerId,
      schuelerName: String((d && d.schuelerName) || "").slice(0, 120),
      datum: String((d && d.datum) || "").slice(0, 10),
      notiz,
      tag,
      wertung: epoWertungSauber(d && d.wertung),
      fachId: safeId(d && d.fachId),
      fachName: String((d && d.fachName) || "").slice(0, 120),
      be: epoBeSauber(d && d.be),
      datei,
      gespeichertAm: new Date().toISOString()
    });
    schreibeJson(EPOCHAL_META, listeNeu);
    return sendeJson(res, 200, { ok: true, id });
  }
  // Epochalnotizen aus einer Schuljahr-Sicherung wiederherstellen: Textnotizen
  // und Tags werden übernommen (je nach Kennung neu angelegt oder aktualisiert),
  // angehängte PDF-Seiten werden bewusst NICHT importiert (nicht Teil des Exports)
  if (url.pathname === "/api/epochalnotizen/import" && req.method === "POST") {
    const d = await leseJsonBody(req);
    const liste = d && Array.isArray(d.notizen) ? d.notizen : [];
    const metas = leseJson(EPOCHAL_META, []);
    const arr = Array.isArray(metas) ? metas : [];
    let hinzu = 0, aktualisiert = 0;
    for (const n of liste) {
      if (!n || !n.klasseId || !n.schuelerId) continue;
      const eintrag = n.id ? arr.find((x) => x && x.id === String(n.id)) : null;
      if (eintrag) {
        // Bestehende Notiz aktualisieren; eine angehängte PDF (datei) bleibt unberührt
        if (n.datum !== undefined) eintrag.datum = String(n.datum || "").slice(0, 10);
        eintrag.notiz = String(n.notiz || "").slice(0, 5000);
        eintrag.tag = String(n.tag || "").slice(0, 120);
        if (n.wertung !== undefined) eintrag.wertung = epoWertungSauber(n.wertung);
        if (n.fachId !== undefined) { eintrag.fachId = safeId(n.fachId); eintrag.fachName = String(n.fachName || "").slice(0, 120); }
        if (n.be !== undefined) eintrag.be = epoBeSauber(n.be);
        eintrag.bearbeitetAm = new Date().toISOString();
        aktualisiert++;
      } else {
        arr.push({
          id: (n.id && safeId(n.id)) || "EN" + crypto.randomBytes(6).toString("hex"),
          klasseId: safeId(n.klasseId),
          klasseName: String(n.klasseName || "").slice(0, 120),
          schuelerId: safeId(n.schuelerId),
          schuelerName: String(n.schuelerName || "").slice(0, 120),
          datum: String(n.datum || "").slice(0, 10),
          notiz: String(n.notiz || "").slice(0, 5000),
          tag: String(n.tag || "").slice(0, 120),
          wertung: epoWertungSauber(n.wertung),
          fachId: safeId(n.fachId),
          fachName: String(n.fachName || "").slice(0, 120),
          be: epoBeSauber(n.be),
          datei: "", // PDFs sind nicht Teil der Sicherung
          gespeichertAm: n.gespeichertAm || new Date().toISOString()
        });
        hinzu++;
      }
    }
    schreibeJson(EPOCHAL_META, arr);
    return sendeJson(res, 200, { ok: true, hinzu, aktualisiert });
  }
  // Epochalnotiz einzeln: öffnen (inline) oder entfernen
  if (teile[0] === "api" && teile[1] === "epochalnotiz" && teile[2]) {
    const id = safeId(decodeURIComponent(teile[2]));
    const datei = path.join(EPOCHAL_DIR, id + ".pdf");
    // Miniatur der Seite: echtes Bild, wenn die PDF ein eingescanntes
    // Seitenbild (JPEG) enthält; sonst 404 und der Client zeigt ein Icon
    if (teile[3] === "thumb" && req.method === "GET") {
      if (!fs.existsSync(datei)) return sendeJson(res, 404, { fehler: "Notiz nicht gefunden." });
      const roh = fs.readFileSync(datei);
      const jpg = erstesJpeg(roh);
      if (jpg) {
        res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400", "Content-Length": jpg.length });
        res.end(jpg);
        return;
      }
      // Vektor-PDF (etwa Exporte der Notiz-Seiten): erste Seite mit dem
      // Miniatur-Renderer als Graustufen-PNG zeichnen
      let png = null;
      try { png = pdfMini.renderErsteSeite(roh, 150, 200); } catch (e) { png = null; }
      if (png) {
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400", "Content-Length": png.length });
        res.end(png);
        return;
      }
      return sendeJson(res, 404, { fehler: "Keine Miniatur verfügbar." });
    }
    if (req.method === "GET") {
      if (!fs.existsSync(datei)) return sendeJson(res, 404, { fehler: "Notiz nicht gefunden." });
      const roh = fs.readFileSync(datei);
      res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=" + id + ".pdf", "Content-Length": roh.length });
      res.end(roh);
      return;
    }
    if (req.method === "DELETE") {
      try { fs.unlinkSync(datei); } catch (e) { /* Datei existiert nicht: ebenfalls Erfolg */ }
      const metas = leseJson(EPOCHAL_META, []);
      if (Array.isArray(metas)) schreibeJson(EPOCHAL_META, metas.filter((m) => m && m.id !== id));
      return sendeJson(res, 200, { ok: true });
    }
  }

  // ---------- Vergebene Epochalnoten: Bögen, Noten, Worturteile ----------
  if (url.pathname === "/api/epochalnoten" && req.method === "GET") {
    const liste = leseJson(EPOCHALNOTE_META, []);
    return sendeJson(res, 200, { epochalnoten: Array.isArray(liste) ? liste : [] });
  }
  if (url.pathname === "/api/epochalnoten" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const roh = d && Array.isArray(d.epochalnoten) ? d.epochalnoten : [];
    const liste = roh.map(epochalnoteSauber).filter(Boolean);
    schreibeJson(EPOCHALNOTE_META, liste);
    return sendeJson(res, 200, { ok: true, anzahl: liste.length });
  }
  if (teile[0] === "api" && teile[1] === "epochalnoten" && teile[2] && !teile[3] && req.method === "DELETE") {
    const id = safeId(decodeURIComponent(teile[2]));
    const metas = leseJson(EPOCHALNOTE_META, []);
    const liste = Array.isArray(metas) ? metas : [];
    if (!liste.some((x) => x && x.id === id)) return sendeJson(res, 404, { fehler: "Epochalnote nicht gefunden." });
    schreibeJson(EPOCHALNOTE_META, liste.filter((x) => x && x.id !== id));
    return sendeJson(res, 200, { ok: true });
  }
  // Vergebene Epochalnoten aus einer Schuljahr-Sicherung wiederherstellen
  if (url.pathname === "/api/epochalnoten/import" && req.method === "POST") {
    const d = await leseJsonBody(req);
    const roh = d && Array.isArray(d.epochalnoten) ? d.epochalnoten : [];
    const metas = leseJson(EPOCHALNOTE_META, []);
    const liste = Array.isArray(metas) ? metas : [];
    let hinzu = 0, aktualisiert = 0;
    for (const r of roh) {
      const n = epochalnoteSauber(r);
      if (!n) continue;
      const vorhanden = liste.find((x) => x && x.id === n.id);
      if (vorhanden) { Object.assign(vorhanden, n); aktualisiert++; }
      else { liste.push(n); hinzu++; }
    }
    schreibeJson(EPOCHALNOTE_META, liste);
    return sendeJson(res, 200, { ok: true, hinzu, aktualisiert });
  }

  // ---------- Arbeitstabelle der Epochalnoten (Note und Worturteil je Klasse) ----------
  if (url.pathname === "/api/epochalnote-arbeit" && req.method === "GET") {
    return sendeJson(res, 200, { arbeit: epArbeitSauber(leseJson(EPOCHALNOTE_ARBEIT, {})) });
  }
  if (url.pathname === "/api/epochalnote-arbeit" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const arbeit = epArbeitSauber(d && d.arbeit);
    schreibeJson(EPOCHALNOTE_ARBEIT, arbeit);
    return sendeJson(res, 200, { ok: true, klassen: Object.keys(arbeit).length });
  }
  // Sitzungs-Ping: verlängert die Sitzung bei Aktivität (15 Minuten gleitend)
  if (url.pathname === "/api/ping" && req.method === "GET") {
    return sendeJson(res, 200, { ok: true });
  }

  // ---------- Prozessnoten: Beobachtungsprozesse je Klasse ----------
  // Liste der Prozesse (Einträge mit Datum, Kriterium, Text und PDF-Verweis)
  if (url.pathname === "/api/prozessnoten" && req.method === "GET") {
    const liste = leseJson(PROZESS_META, []);
    return sendeJson(res, 200, { prozesse: Array.isArray(liste) ? liste : [] });
  }
  // Gesamte Prozessliste speichern (Zwischenspeicherung nach jeder Änderung);
  // dabei verwaiste PDF-Anhänge entfernen, auf die kein Eintrag mehr verweist.
  // Fachpflicht (Fassung 1.6.3): Neu angelegte Prozesse ohne Fachzuweisung
  // werden abgelehnt; der bereits bestehende Altbestand ohne Fach bleibt
  // unberührt speicherbar, damit laufende Arbeiten nicht blockiert werden
  if (url.pathname === "/api/prozessnoten" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const roh = d && Array.isArray(d.prozesse) ? d.prozesse : [];
    const alt = leseJson(PROZESS_META, []);
    const altIds = new Set((Array.isArray(alt) ? alt : []).map((p) => p && p.id).filter(Boolean));
    const neuOhneFach = roh.find((p) => p && p.id && !altIds.has(String(p.id)) && !String(p.fachId || "").trim());
    if (neuOhneFach) {
      return sendeJson(res, 400, { fehler: "Prozessnoten erfordern eine Fachzuweisung: „" + String(neuOhneFach.titel || "ohne Titel") + "“ wurde ohne Fach angelegt. Bitte das Fach ergänzen oder den Prozess in der Verwaltung neu anlegen." });
    }
    const liste = roh.map(prozessSauber).filter(Boolean);
    schreibeJson(PROZESS_META, liste);
    const verweise = new Set();
    liste.forEach((p) => Object.keys(p.schueler).forEach((sid) => p.schueler[sid].eintraege.forEach((e) => { if (e.pdf) verweise.add(e.pdf); })));
    try {
      fs.readdirSync(PROZESS_DIR).forEach((f) => { if (f.endsWith(".pdf") && !verweise.has(f)) { try { fs.unlinkSync(path.join(PROZESS_DIR, f)); } catch (e) {} } });
    } catch (e) {}
    return sendeJson(res, 200, { ok: true, anzahl: liste.length });
  }
  // PDF-Anhang eines Eintrags hochladen (liegt als <Kennung>.pdf im Datenordner)
  if (url.pathname === "/api/prozessnoten/pdf" && req.method === "PUT") {
    const d = await leseJsonBody(req);
    const eid = safeId(d && d.eintragId);
    const data = String((d && d.dataBase64) || "");
    if (!eid) return sendeJson(res, 400, { fehler: "Kennung des Eintrags fehlt." });
    if (!data) return sendeJson(res, 400, { fehler: "Keine Datei übermittelt." });
    let buf;
    try { buf = Buffer.from(data, "base64"); } catch (e) { buf = null; }
    if (!buf || !buf.length) return sendeJson(res, 400, { fehler: "Die Datei konnte nicht gelesen werden." });
    if (buf.length > 15 * 1024 * 1024) return sendeJson(res, 413, { fehler: "Die PDF ist größer als 15 MB." });
    if (buf.slice(0, 4).toString("latin1") !== "%PDF") return sendeJson(res, 400, { fehler: "Die Datei ist keine gültige PDF." });
    fs.writeFileSync(path.join(PROZESS_DIR, eid + ".pdf"), buf);
    return sendeJson(res, 200, { ok: true, datei: eid + ".pdf" });
  }
  // PDF-Anhang anzeigen (inline)
  if (teile[0] === "api" && teile[1] === "prozessnoten" && teile[2] === "pdf" && teile[3] && req.method === "GET") {
    const eid = safeId(decodeURIComponent(teile[3]));
    const datei = path.join(PROZESS_DIR, eid + ".pdf");
    if (!fs.existsSync(datei)) return sendeJson(res, 404, { fehler: "Anhang nicht gefunden." });
    const roh = fs.readFileSync(datei);
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=" + eid + ".pdf", "Content-Length": roh.length });
    res.end(roh);
    return;
  }
  // Prozess mit samt seiner Anhänge entfernen
  if (teile[0] === "api" && teile[1] === "prozessnoten" && teile[2] && teile[2] !== "pdf" && !teile[3] && req.method === "DELETE") {
    const id = safeId(decodeURIComponent(teile[2]));
    const metas = leseJson(PROZESS_META, []);
    const liste = Array.isArray(metas) ? metas : [];
    const p = liste.find((x) => x && x.id === id);
    if (!p) return sendeJson(res, 404, { fehler: "Prozess nicht gefunden." });
    Object.keys(p.schueler || {}).forEach((sid) => (p.schueler[sid].eintraege || []).forEach((e) => { if (e && e.pdf) { try { fs.unlinkSync(path.join(PROZESS_DIR, e.pdf)); } catch (err) {} } }));
    schreibeJson(PROZESS_META, liste.filter((x) => x && x.id !== id));
    return sendeJson(res, 200, { ok: true });
  }
  // Prozesse aus einer Schuljahr-Sicherung wiederherstellen (Texte und Noten,
  // ohne PDF-Anhänge; vorhandene Anhänge gleicher Einträge bleiben unberührt)
  if (url.pathname === "/api/prozessnoten/import" && req.method === "POST") {
    const d = await leseJsonBody(req);
    const roh = d && Array.isArray(d.prozesse) ? d.prozesse : [];
    const metas = leseJson(PROZESS_META, []);
    const liste = Array.isArray(metas) ? metas : [];
    let hinzu = 0, aktualisiert = 0;
    for (const r of roh) {
      const p = prozessSauber(r);
      if (!p) continue;
      const vorhanden = liste.find((x) => x && x.id === p.id);
      if (vorhanden) {
        Object.keys(p.schueler).forEach((sid) => {
          const alt = vorhanden.schueler && vorhanden.schueler[sid];
          (p.schueler[sid].eintraege || []).forEach((e) => {
            const a = alt && (alt.eintraege || []).find((x) => x.id === e.id);
            if (a && a.pdf && !e.pdf) e.pdf = a.pdf;
          });
        });
        Object.assign(vorhanden, p);
        aktualisiert++;
      } else {
        liste.push(p);
        hinzu++;
      }
    }
    schreibeJson(PROZESS_META, liste);
    return sendeJson(res, 200, { ok: true, hinzu, aktualisiert });
  }

  // Aufgabenstellung (PDF der Arbeit) zu einem Erwartungsbild:
  // hochladen, anzeigen (inline) und entfernen; liegt neben der EB-JSON
  if (teile[0] === "api" && teile[1] === "eb" && teile[2] === "aufgabe" && teile[3]) {
    const id = safeId(decodeURIComponent(teile[3]));
    const datei = path.join(EB_DIR, id + ".pdf");
    if (req.method === "PUT") {
      if (!id) return sendeJson(res, 400, { fehler: "Ungültige Kennung." });
      const roh = await leseRoheBody(req);
      if (!roh || !roh.length) return sendeJson(res, 400, { fehler: "Keine Daten empfangen." });
      if (roh.length > 30 * 1024 * 1024) return sendeJson(res, 413, { fehler: "Die PDF ist größer als 30 MB." });
      fs.writeFileSync(datei, roh);
      return sendeJson(res, 200, { ok: true });
    }
    if (req.method === "GET") {
      if (!fs.existsSync(datei)) return sendeJson(res, 404, { fehler: "Keine Aufgabenstellung hinterlegt." });
      const roh = fs.readFileSync(datei);
      res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=" + id + "-aufgabe.pdf", "Content-Length": roh.length });
      res.end(roh);
      return;
    }
    if (req.method === "DELETE") {
      try { fs.unlinkSync(datei); } catch (e) { /* Datei existiert nicht: ebenfalls Erfolg */ }
      return sendeJson(res, 200, { ok: true });
    }
  }

  // Erwartungsbild: einzeln (GET/PUT/DELETE)
  if (teile[0] === "api" && teile[1] === "eb" && teile[2]) {
    const id = safeId(decodeURIComponent(teile[2]));
    const datei = path.join(EB_DIR, id + ".json");
    if (req.method === "GET") {
      const d = leseJson(datei, null);
      if (!d) return sendeJson(res, 404, { fehler: "Erwartungsbild nicht gefunden." });
      return sendeJson(res, 200, d);
    }
    if (req.method === "PUT") {
      const d = await leseJsonBody(req);
      const fehler = validiereEB(d);
      if (fehler.length) return sendeJson(res, 400, { fehler });
      normalisiereEB(d);
      if (!d.id) d.id = id;
      schreibeJson(datei, d);
      return sendeJson(res, 200, { ok: true, gesamtMax: d.gesamtMax });
    }
    if (req.method === "DELETE") {
      try { fs.unlinkSync(datei); return sendeJson(res, 200, { ok: true }); }
      catch (e) { return sendeJson(res, 404, { fehler: "Erwartungsbild nicht gefunden." }); }
    }
  }

  // Liste aller gespeicherten Korrektur-Sätze (Dateinamen ohne .json)
  if (url.pathname === "/api/korrekturen" && req.method === "GET") {
    let liste = [];
    try { liste = fs.readdirSync(KORR_DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch (e) {}
    return sendeJson(res, 200, { liste });
  }
  // Korrekturen je Erwartungsbild: ein Datenblob pro EB
  // (gleiche Struktur wie der JSON-Datenexport des Viewers)
  if (teile[0] === "api" && teile[1] === "korrekturen" && teile[2]) {
    const id = safeId(decodeURIComponent(teile[2]));
    const datei = path.join(KORR_DIR, id + ".json");
    if (req.method === "GET") {
      return sendeJson(res, 200, leseJson(datei, { version: 1, korrDatum: null, liste: [], entwurf: null }));
    }
    if (req.method === "PUT") {
      const d = await leseJsonBody(req);
      if (!d || !Array.isArray(d.liste)) return sendeJson(res, 400, { fehler: "Ungültiges Korrektur-Objekt („liste“ fehlt)." });
      schreibeJson(datei, d);
      return sendeJson(res, 200, { ok: true });
    }
    if (req.method === "DELETE") {
      try { fs.unlinkSync(datei); return sendeJson(res, 200, { ok: true }); }
      catch (e) { return sendeJson(res, 200, { ok: true }); }
    }
  }

  // Sämtliche Daten löschen: Klassen, Schuljahre, Noten, Korrekturen und
  // Epochalnotizen samt PDF-Seiten; Erwartungsbilder optional behalten
  if (url.pathname === "/api/allesloeschen" && req.method === "POST") {
    const d = await leseJsonBody(req);
    const ebsBehalten = !!(d && d.ebsBehalten);
    const ordnerLeeren = (ordner, endung) => {
      try {
        fs.readdirSync(ordner).forEach((f) => { if (f.endsWith(endung)) { try { fs.unlinkSync(path.join(ordner, f)); } catch (e) {} } });
      } catch (e) {}
    };
    ordnerLeeren(EPOCHAL_DIR, ".pdf");
    try { fs.unlinkSync(EPOCHAL_META); } catch (e) {}
    ordnerLeeren(PROZESS_DIR, ".pdf");
    try { fs.unlinkSync(PROZESS_META); } catch (e) {}
    try { fs.unlinkSync(EPOCHALNOTE_META); } catch (e) {}
    try { fs.unlinkSync(EPOCHALNOTE_ARBEIT); } catch (e) {}
    ordnerLeeren(KORR_DIR, ".json");
    schreibeJson(path.join(DATA, "klassen.json"), { klassen: [], schuljahre: [] });
    schreibeJson(path.join(DATA, "noten.json"), { tabellen: {} });
    if (!ebsBehalten) { ordnerLeeren(EB_DIR, ".json"); ordnerLeeren(EB_DIR, ".pdf"); }
    return sendeJson(res, 200, { ok: true, ebsBehalten });
  }
  return sendeJson(res, 404, { fehler: "Unbekannter API-Aufruf." });
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch (e) { res.writeHead(400); res.end(); return; }
  // Sicherheits-Header für jede Antwort (MIME-Schnüffel- und Einbettungsschutz)
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  // HSTS nur bei verschlüsseltem Zugriff (direkt oder über den Reverse-Proxy)
  if (istHttps(req)) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  try {
    // CSRF-Zusatzschutz: ändernde Aufrufe mit fremdem Origin ablehnen
    // (SameSite=Lax schützt im Browser; dies prüft zusätzlich serverseitig).
    // Ein lokaler Host im Host-Feld wird toleriert, damit ein Reverse-Proxy,
    // der den Host umschreibt, den Betrieb nicht sperrt.
    if (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin) {
      let originHost = "";
      try { originHost = new URL(req.headers.origin).host; } catch (e) {}
      if (originHost && originHost !== req.headers.host && !hostIstLokal(req.headers.host))
        return sendeJson(res, 403, { fehler: "Unerlaubter Ursprung." });
    }
    const frei = url.pathname === "/login.html" || url.pathname === "/api/login" || url.pathname === "/api/status" || url.pathname === "/api/erstzugang";
    if (!frei && !angemeldet(req)) {
      if (url.pathname.startsWith("/api/")) return sendeJson(res, 401, { fehler: "Nicht angemeldet. Bitte anmelden." });
      res.writeHead(302, { Location: "/login.html" });
      res.end();
      return;
    }
    // Gleitende Sitzung: Cookie-Lebensdauer mit jeder authentifizierten Anfrage
    // erneuern, damit der Browser-Cookie nicht hart 15 Minuten nach der
    // Anmeldung abläuft, obwohl die Serversitzung durch Aktivität verlängert wird.
    if (!frei) {
      const t = cookieToken(req);
      if (t) res.setHeader("Set-Cookie", "eb_sitzung=" + t + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + Math.floor(SITZUNG_DAUER / 1000) + (istHttps(req) ? "; Secure" : ""));
    }
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" || statisch(req, res, url.pathname)) return;
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Nicht gefunden.");
  } catch (e) {
    // Übergroße Anfragen (Body-Limit) sauber abweisen, statt einen Serverfehler zu melden
    if (e && e.message === "Datei zu groß") {
      try { sendeJson(res, 413, { fehler: "Die Anfrage ist zu groß." }); } catch (e2) {}
      return;
    }
    // Keine internen Fehlermeldungen nach außen; Details nur im Server-Log
    console.error("Serverfehler:", (e && e.stack) || e);
    sendeJson(res, 500, { fehler: "Serverfehler." });
  }
});

server.listen(PORT, HOST, () => {
  console.log("Skriptorium läuft: http://" + (HOST === "0.0.0.0" ? "localhost" : HOST) + ":" + PORT);
  console.log("Datenordner: " + DATA);
});
