// pdf-mini.js — Minimaler Renderer für die erste Seite einer PDF.
// Zeichnet Vektorgrafik (Pfade, Flächen, Farben) ohne Text und ohne externe
// Abhängigkeiten (nur zlib) und erzeugt eine Graustufen-PNG-Vorschau.
// Für beschriftete Notiz-Seiten genügt das: Die Handschrift liegt als
// Strichpfade vor. Kein vollständiger PDF-Interpreter — unbekannte Operatoren
// werden ignoriert; scheitert das Rendern, liefert die Funktion null zurück
// und der Aufrufer zeigt stattdessen ein Datei-Icon an.
"use strict";
const zlib = require("zlib");

// ---------- PNG-Kodierung (Graustufen, 8 Bit) ----------
const CRC_TABELLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABELLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(typ, daten) {
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(daten.length, 0);
  const koerper = Buffer.concat([Buffer.from(typ, "latin1"), daten]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(koerper), 0);
  return Buffer.concat([laenge, koerper, crc]);
}
function pngGray(breite, hoehe, pixel) {
  const roh = Buffer.alloc((breite + 1) * hoehe);
  for (let y = 0; y < hoehe; y++) {
    roh[y * (breite + 1)] = 0; // Filterart 0 (None) je Zeile
    pixel.copy(roh, y * (breite + 1) + 1, y * breite, (y + 1) * breite);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(breite, 0);
  ihdr.writeUInt32BE(hoehe, 4);
  ihdr[8] = 8;  // Bit-Tiefe
  ihdr[9] = 0;  // Graustufen
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(roh, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

// ---------- PDF-Objekte lesen ----------
function objekteLesen(buf) {
  const s = buf.toString("latin1"); // 1 Byte = 1 Zeichen, Offsets bleiben stabil
  const map = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const ende = s.indexOf("endobj", start);
    if (ende === -1) break;
    const koerper = s.slice(start, ende);
    const st = koerper.search(/>>\s*stream\b/);
    let dict = koerper, strom = null;
    if (st !== -1) {
      dict = koerper.slice(0, st + 2);
      const kw = koerper.slice(st).search(/stream\b/) + st + "stream".length;
      let datenStart = kw;
      if (koerper[datenStart] === "\r") datenStart++;
      if (koerper[datenStart] === "\n") datenStart++;
      const es = koerper.indexOf("endstream", datenStart);
      if (es !== -1) {
        let datenEnde = es;
        while (datenEnde > datenStart && (koerper[datenEnde - 1] === "\n" || koerper[datenEnde - 1] === "\r")) datenEnde--;
        strom = buf.slice(start + datenStart, start + datenEnde);
      }
    }
    map.set(Number(m[1]), { dict, strom });
    re.lastIndex = ende;
  }
  return { map };
}
function verweis(dict, schluessel) {
  const m = dict.match(new RegExp("/" + schluessel + "\\s+(\\d+)\\s+\\d+\\s+R", "i"));
  return m ? Number(m[1]) : null;
}
function stromDekodieren(obj) {
  if (!obj || !obj.strom) return null;
  if (/\/FlateDecode/.test(obj.dict)) {
    try { return zlib.inflateSync(obj.strom); } catch (e) {
      try { return zlib.inflateRawSync(obj.strom); } catch (e2) { return null; }
    }
  }
  return obj.strom;
}
function ersteSeite(objs) {
  for (const o of objs.map.values()) {
    if (/\/Type\s*\/Catalog\b/.test(o.dict)) {
      const pagesNr = verweis(o.dict, "Pages");
      const pages = pagesNr !== null ? objs.map.get(pagesNr) : null;
      if (pages) {
        const kids = pages.dict.match(/\/Kids\s*\[([^\]]*)\]/);
        const km = kids && kids[1].match(/(\d+)\s+\d+\s+R/);
        if (km && objs.map.get(Number(km[1]))) return objs.map.get(Number(km[1]));
      }
    }
  }
  for (const o of objs.map.values()) if (/\/Type\s*\/Page\b/.test(o.dict)) return o;
  return null;
}
function inhaltsStrom(objs, seite) {
  const teile = [];
  const cm = seite.dict.match(/\/Contents\s*(?:\[([^\]]*)\]|(\d+)\s+\d+\s+R)/);
  if (!cm) return null;
  const nummern = [];
  if (cm[1]) { let k; const kre = /(\d+)\s+\d+\s+R/g; while ((k = kre.exec(cm[1]))) nummern.push(Number(k[1])); }
  else nummern.push(Number(cm[2]));
  nummern.forEach((nr) => {
    const daten = stromDekodieren(objs.map.get(nr));
    if (daten) teile.push(daten.toString("latin1"));
  });
  return teile.length ? teile.join("\n") : null;
}

// ---------- Inhalt-Interpreter ----------
function tokenisieren(s) {
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\n" || c === "\r" || c === " " || c === "\t" || c === "\f" || c === "\0") { i++; continue; }
    if (c === "%") { const j = s.indexOf("\n", i); i = j === -1 ? s.length : j + 1; continue; }
    if (c === "(") {
      let tiefe = 1, j = i + 1;
      while (j < s.length && tiefe > 0) {
        if (s[j] === "\\") j += 2;
        else { if (s[j] === "(") tiefe++; else if (s[j] === ")") tiefe--; j++; }
      }
      tokens.push({ t: "s", v: "" }); i = j; continue;
    }
    if (c === "<" && s[i + 1] === "<") { i += 2; continue; } // Dictionary überspringen
    if (c === ">" && s[i + 1] === ">") { i += 2; continue; }
    if (c === "<") { const j = s.indexOf(">", i); i = j === -1 ? s.length : j + 1; tokens.push({ t: "s", v: "" }); continue; }
    if (c === "[") {
      let tiefe = 1, j = i + 1;
      while (j < s.length && tiefe > 0) {
        if (s[j] === "[") tiefe++;
        else if (s[j] === "]") tiefe--;
        j++;
      }
      tokens.push({ t: "a", v: s.slice(i + 1, j - 1).trim().split(/\s+/).filter((x) => x !== "").map(Number) });
      i = j; continue;
    }
    if (c === "]") { i++; continue; }
    if (c === "/") {
      let j = i + 1;
      while (j < s.length && !/[\s/()[\]<>]/.test(s[j])) j++;
      tokens.push({ t: "n", v: s.slice(i + 1, j) });
      i = j; continue;
    }
    const nm = s.slice(i).match(/^[-+]?[\d.]+[\d.]/) || (/^[-+]?\d/.test(s.slice(i)) ? s.slice(i).match(/^[-+]?[\d.]+/) : null);
    if (nm) { tokens.push({ t: "z", v: parseFloat(nm[0]) || 0 }); i += nm[0].length; continue; }
    const om = s.slice(i).match(/^[A-Za-z'"*]+/);
    if (om) { tokens.push({ t: "o", v: om[0] }); i += om[0].length; continue; }
    i++;
  }
  return tokens;
}

// ---------- Renderer ----------
function renderErsteSeite(buf, breite, hoehe) {
  const SS = 2; // Supersampling für weiche Kanten
  const B = breite * SS, H = hoehe * SS;
  let seite, inhalt;
  try {
    const objs = objekteLesen(buf);
    seite = ersteSeite(objs);
    if (!seite) return null;
    inhalt = inhaltsStrom(objs, seite);
    if (!inhalt || !inhalt.length || inhalt.length > 8 * 1024 * 1024) return null;
  } catch (e) { return null; }

  const mb = (seite.dict.match(/\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/) || []).slice(1).map(Number);
  const mbx0 = mb.length === 4 ? mb[0] : 0, mby1 = mb.length === 4 ? mb[3] : 841.89;
  const mbw = Math.max(1, (mb.length === 4 ? mb[2] : 595.28) - mbx0);
  const mbh = Math.max(1, mby1 - (mb.length === 4 ? mb[1] : 0));
  const skala = Math.min(B / mbw, H / mbh);
  const offX = (B - mbw * skala) / 2, offY = (H - mbh * skala) / 2;

  const leinwand = Buffer.alloc(B * H).fill(255);
  let gemalt = false;
  let wert = 0; // aktueller Grauwert beim Zeichnen (0 = schwarz)

  const nachDevice = (x, y, m) => [
    (m[0] * x + m[2] * y + m[4] - mbx0) * skala + offX,
    (mby1 - (m[1] * x + m[3] * y + m[5])) * skala + offY
  ];
  const grauwert = (f) => Math.max(0, Math.min(255, Math.round(255 * (0.299 * f[0] + 0.587 * f[1] + 0.114 * f[2]))));
  const punkt = (x, y) => {
    const gx = Math.round(x), gy = Math.round(y);
    if (gx < 0 || gy < 0 || gx >= B || gy >= H) return;
    const p = gy * B + gx;
    if (wert < leinwand[p]) leinwand[p] = wert;
  };
  function strecke(x1, y1, x2, y2, r) {
    const dx = x2 - x1, dy = y2 - y1;
    const laenge = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / (0.5 * SS)));
    const R = Math.ceil(r);
    for (let i = 0; i <= laenge; i++) {
      const t = i / laenge;
      const px = x1 + dx * t, py = y1 + dy * t;
      for (let yy = -R; yy <= R; yy++) for (let xx = -R; xx <= R; xx++)
        if (xx * xx + yy * yy <= r * r) punkt(px + xx, py + yy);
    }
  }
  function flaeche(pfade, fuellwert) {
    wert = fuellwert;
    const kanten = [];
    pfade.forEach((sp) => {
      for (let i = 0; i + 1 < sp.length; i++) kanten.push([sp[i], sp[i + 1]]);
    });
    for (let y = 0; y < H; y++) {
      const fy = y + 0.5, xs = [];
      kanten.forEach((k) => {
        const p1 = k[0], p2 = k[1];
        if ((p1[1] <= fy && p2[1] > fy) || (p2[1] <= fy && p1[1] > fy))
          xs.push(p1[0] + (fy - p1[1]) / (p2[1] - p1[1]) * (p2[0] - p1[0]));
      });
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let x = Math.round(xs[i]); x <= Math.round(xs[i + 1]); x++) punkt(x, y);
    }
  }

  // Interpreter-Zustand
  let ctm = [1, 0, 0, 1, 0, 0];
  const zustandStapel = [];
  let strichbreite = 1;
  let fuellFarbe = [0, 0, 0], strichFarbe = [0, 0, 0];
  let pfade = [], aktuell = null, startPunkt = null;
  let textModus = 0;
  const stapel = [];

  const n = (k) => { const w = []; for (let i = 0; i < k; i++) w.unshift(stapel.pop()); return w; };
  const zahlen = (m) => m.every((x) => typeof x === "number" && !isNaN(x));
  const cmyk = (w) => [1 - Math.min(1, w[0] + w[3]), 1 - Math.min(1, w[1] + w[3]), 1 - Math.min(1, w[2] + w[3])];
  const farbeSetzen = (w) => {
    if (w.length === 1) return [w[0], w[0], w[0]];
    if (w.length === 3) return w.slice(0, 3);
    if (w.length === 4) return cmyk(w);
    return [0, 0, 0];
  };
  function kurveDev(c1, c2, p3) {
    if (!aktuell) return;
    const p0 = aktuell[aktuell.length - 1];
    for (let i = 1; i <= 16; i++) {
      const t = i / 16, u = 1 - t;
      aktuell.push([
        u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1]
      ]);
    }
  }
  function malen(fuellen, streichen) {
    const alle = aktuell && aktuell.length > 1 ? pfade.concat([aktuell]) : pfade;
    if (alle.length) {
      if (fuellen) flaeche(alle, grauwert(fuellFarbe));
      if (streichen) {
        wert = grauwert(strichFarbe);
        const r = Math.max(0.6 * SS, strichbreite * Math.sqrt((ctm[0] * ctm[0] + ctm[1] * ctm[1] + ctm[2] * ctm[2] + ctm[3] * ctm[3]) / 2) * skala / 2);
        alle.forEach((sp) => {
          for (let i = 0; i + 1 < sp.length; i++) strecke(sp[i][0], sp[i][1], sp[i + 1][0], sp[i + 1][1], r);
        });
      }
      gemalt = true;
    }
    pfade = []; aktuell = null; startPunkt = null;
  }

  let tokens;
  try { tokens = tokenisieren(inhalt); } catch (e) { return null; }
  for (const tk of tokens) {
    if (tk.t !== "o") { stapel.push(tk.v); continue; }
    const op = tk.v;
    if (textModus > 0 && op !== "BT" && op !== "ET") { stapel.length = 0; continue; }
    switch (op) {
      case "q": zustandStapel.push({ ctm: ctm.slice(), w: strichbreite, f: fuellFarbe, s: strichFarbe }); break;
      case "Q": { const z = zustandStapel.pop(); if (z) { ctm = z.ctm; strichbreite = z.w; fuellFarbe = z.f; strichFarbe = z.s; } break; }
      case "cm": { const m = n(6); if (zahlen(m)) { const M = m; ctm = [
        M[0] * ctm[0] + M[2] * ctm[1], M[1] * ctm[0] + M[3] * ctm[1],
        M[0] * ctm[2] + M[2] * ctm[3], M[1] * ctm[2] + M[3] * ctm[3],
        M[0] * ctm[4] + M[2] * ctm[5] + M[4], M[1] * ctm[4] + M[3] * ctm[5] + M[5]
      ]; } break; }
      case "w": { const m = n(1); if (zahlen(m)) strichbreite = m[0]; break; }
      case "m": { const m = n(2); if (zahlen(m)) { if (aktuell && aktuell.length > 1) pfade.push(aktuell); aktuell = [nachDevice(m[0], m[1], ctm)]; startPunkt = aktuell[0]; } break; }
      case "l": { const m = n(2); if (zahlen(m)) { if (!aktuell) aktuell = [nachDevice(m[0], m[1], ctm)]; else aktuell.push(nachDevice(m[0], m[1], ctm)); } break; }
      case "c": { const m = n(6); if (zahlen(m)) kurveDev(nachDevice(m[0], m[1], ctm), nachDevice(m[2], m[3], ctm), nachDevice(m[4], m[5], ctm)); break; }
      case "v": { const m = n(4); if (zahlen(m) && aktuell) { const p0 = aktuell[aktuell.length - 1]; const c2 = nachDevice(m[0], m[1], ctm); kurveDev([2 * p0[0] - c2[0], 2 * p0[1] - c2[1]], c2, nachDevice(m[2], m[3], ctm)); } break; }
      case "y": { const m = n(4); if (zahlen(m)) { const c1 = nachDevice(m[0], m[1], ctm); const pe = nachDevice(m[2], m[3], ctm); kurveDev(c1, pe, pe); } break; }
      case "re": { const m = n(4); if (zahlen(m)) {
        const ecken = [nachDevice(m[0], m[1], ctm), nachDevice(m[0] + m[2], m[1], ctm), nachDevice(m[0] + m[2], m[1] + m[3], ctm), nachDevice(m[0], m[1] + m[3], ctm)];
        if (aktuell && aktuell.length > 1) pfade.push(aktuell);
        aktuell = ecken.concat([ecken[0]]); startPunkt = ecken[0];
      } break; }
      case "h": if (aktuell && startPunkt) aktuell.push(startPunkt); break;
      case "S": malen(false, true); break;
      case "s": if (aktuell && startPunkt) aktuell.push(startPunkt); malen(false, true); break;
      case "f": case "F": case "f*": malen(true, false); break;
      case "B": case "B*": malen(true, true); break;
      case "b": case "b*": if (aktuell && startPunkt) aktuell.push(startPunkt); malen(true, true); break;
      case "n": pfade = []; aktuell = null; startPunkt = null; break;
      case "g": { const m = n(1); if (zahlen(m)) fuellFarbe = [m[0], m[0], m[0]]; break; }
      case "G": { const m = n(1); if (zahlen(m)) strichFarbe = [m[0], m[0], m[0]]; break; }
      case "rg": { const m = n(3); if (zahlen(m)) fuellFarbe = m; break; }
      case "RG": { const m = n(3); if (zahlen(m)) strichFarbe = m; break; }
      case "k": { const m = n(4); if (zahlen(m)) fuellFarbe = cmyk(m); break; }
      case "K": { const m = n(4); if (zahlen(m)) strichFarbe = cmyk(m); break; }
      case "sc": case "scn": fuellFarbe = farbeSetzen(stapel.splice(0)); break;
      case "SC": case "SCN": strichFarbe = farbeSetzen(stapel.splice(0)); break;
      case "BT": textModus++; stapel.length = 0; break;
      case "ET": textModus = Math.max(0, textModus - 1); stapel.length = 0; break;
      case "W": case "W*": break; // Clipping ignorieren (keine Operanden)
      default: stapel.length = 0; // unbekannte Operatoren samt Operanden übergehen
    }
  }
  if (!gemalt) return null;

  // Supersampling auflösen (2x2 mitteln)
  const aus = Buffer.alloc(breite * hoehe);
  for (let y = 0; y < hoehe; y++) for (let x = 0; x < breite; x++) {
    let sum = 0;
    for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) sum += leinwand[(y * SS + dy) * B + x * SS + dx];
    aus[y * breite + x] = Math.round(sum / (SS * SS));
  }
  return pngGray(breite, hoehe, aus);
}

module.exports = { renderErsteSeite };
