"use strict";
var jpPlan = { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [] };
var jpStundenplan24Woche = {};
var jpGeladenesSchuljahr = "";
var jpPlanLadeGeneration = 0;
var jpPlanEntwurf = null;
var jpZeitenEntwurf = null;
var jpSlotEntwurf = null;
var jpEditorAuswahl = null;
var jpRasterAuswahl = new Set();
var jpRasterKontext = "";
var jpKlassenfrageAusstehend = false;
var jpBerechneterPlan = { stunden: [], ausfaelle: [], konflikte: [] };
var jpSpeicherKette = Promise.resolve(true);
var jpEventId = 0;
var jpEventBearbeitenId = null;
var jpStatusStunde = null;
var jpWochenstunde = null;
var jpVergangeneBearbeiten = new Set();
var jpStundenansichtModus = "kommende";
var jpTagSuche = "";
var jpTagNamen = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
var jpStandardzeiten = [
  "08:00", "08:50", "09:55", "10:45", "11:45", "12:35"
];
function jpId() {
  return "jp-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
}
function jpTagesfreiText(datum, stufe) {
  const events = jpPlan.ereignisse.filter((x) => (x.art === "freier-tag" || x.schulfrei) &&
    SkriptJahresplanung.ereignisGiltFuerStufe(x, stufe) && x.start <= datum && x.ende >= datum);
  if (events.length) return "Schulfrei · " + events.map((x) => x.titel).join(", ");
  const holidays = jpKalenderInWoche(datum, datum).filter((x) => x.art === "feiertag" && x.start <= datum && x.ende >= datum);
  return holidays.length ? holidays.map((x) => x.name).join(", ") : "Ferien";
}
function jpHeute() { return new Date().toISOString().slice(0, 10); }
function jpDatumDeutsch(datum) {
  return new Date(datum + "T12:00:00Z").toLocaleDateString("de-DE", {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC"
  });
}
function jpEscText(wert) {
  const element = document.createElement("span");
  element.textContent = wert == null ? "" : String(wert);
  return element.innerHTML.replace(/"/g, "&quot;");
}
function jpPlanLeer() {
  return {
    zeiten: jpStandardzeiten.map((von) => ({ von })),
    dauerMinuten: 45,
    versionen: [], ausnahmen: [], ereignisse: [], kalenderVersionen: []
  };
}
async function jpInitialisieren() {
  jpSchuljahrAktualisieren();
  try {
    const r = await fetch("/api/ferien-einstellung");
    if (!r.ok) throw new Error("Bundesland konnte nicht geladen werden.");
    const daten = await r.json();
    jpGespeichertesBundesland = daten.bundesland || "";
    document.getElementById("jp-bundesland").value = jpGespeichertesBundesland;
    await jpPlanLaden();
    if (daten.bundesland) await jahresplanungKalenderLaden();
  } catch (e) {
    document.getElementById("jp-kalenderstatus").textContent = "Jahresplanung konnte nicht geladen werden: " + e.message;
  }
}
function jpSchuljahrAktualisieren() {
  const auswahl = document.getElementById("jp-schuljahr");
  if (!auswahl) return;
  schuljahrSichern();
  auswahl.innerHTML = schuljahrWerte().map((jahr) => '<option value="' + jpEscText(jahr) + '"' + (jahr === aktivesSchuljahr ? " selected" : "") + ">" + jpEscText(jahr) + "</option>").join("");
  document.getElementById("jp-schuljahr-titel").textContent = "Schuljahr";
  const jahr = jpAnfangsjahr();
  jpKalenderGeneration++;
  if (jpGeladenesSchuljahr !== aktivesSchuljahr) {
    jpPlan = jpPlanLeer();
    jpStundenplan24Woche = {};
  }
  jpFerien = [];
  if (!jahr) {
    jpWochenAnzahl = 0;
    document.getElementById("jp-kalenderstatus").textContent = "Schuljahr muss als JJJJ/JJ angegeben sein.";
    document.getElementById("jp-wochen").textContent = "";
    document.getElementById("jp-stundenplan-zeilen").textContent = "";
    return;
  }
  const beginn = new Date(Date.UTC(jahr, 7, 1));
  jpWochenStart = beginn.getTime() - ((beginn.getUTCDay() + 6) % 7) * 86400000;
  const ende = Date.UTC(jahr + 1, 6, 31);
  jpWochenAnzahl = Math.floor((ende - jpWochenStart) / (7 * 86400000)) + 1;
  const heute = new Date();
  const heuteUTC = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate());
  jpAusgewaehlteWoche = Math.max(1, Math.min(jpWochenAnzahl, Math.floor((heuteUTC - jpWochenStart) / (7 * 86400000)) + 1));
  jahresplanungWochenRendern();
  jahresplanungWocheWaehlen(jpAusgewaehlteWoche);
}
async function jpSchuljahrWechseln() {
  aktivesSchuljahr = document.getElementById("jp-schuljahr").value;
  document.getElementById("sj-wahl").value = aktivesSchuljahr;
  try { localStorage.setItem("eb-schuljahr", aktivesSchuljahr); } catch (e) {}
  schuljahrInfo();
  jpSchuljahrAktualisieren();
  try {
    await jpPlanLaden();
    if (document.getElementById("jp-bundesland").value) await jahresplanungKalenderLaden();
    jpAuswahlenLaden();
  } catch (e) { hinweis("Jahresplanung für " + aktivesSchuljahr + " konnte nicht geladen werden: " + e.message); }
}
async function jpPlanLaden() {
  const generation = ++jpPlanLadeGeneration;
  const schuljahr = aktivesSchuljahr;
  if (!(await jpSpeicherKette)) throw new Error("Ausstehende Änderungen konnten nicht gespeichert werden.");
  const r = await fetch("/api/jahresplanung?schuljahr=" + encodeURIComponent(schuljahr));
  const daten = await r.json();
  if (!r.ok) throw new Error(daten.fehler || "Stundenplan konnte nicht geladen werden.");
  if (generation !== jpPlanLadeGeneration || schuljahr !== aktivesSchuljahr) return;
  jpPlan = Object.assign(jpPlanLeer(), daten);
  jpGeladenesSchuljahr = schuljahr;
  const kalender = (jpPlan.kalenderVersionen || []).slice().sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
  jpFerien = kalender ? kalender.eintraege : [];
  if (typeof jpWochenAnkerAktualisieren === "function") jpWochenAnkerAktualisieren();
  jpAuswahlenLaden();
  jpWochenRendern();
  jahresplanungWocheWaehlen(jpAusgewaehlteWoche);
  setTimeout(() => {
    if (generation === jpPlanLadeGeneration && schuljahr === aktivesSchuljahr)
      jpStundenplan24AutomatischAbrufen();
  }, 0);
}
async function jpStundenplan24EinstellungenLaden() {
  const status = document.getElementById("jp-sp24-einstellungen-status");
  try {
    const antwort = await fetch("/api/stundenplan24/einstellung");
    const daten = await antwort.json();
    if (!antwort.ok) throw new Error(daten.fehler || "Einstellungen konnten nicht geladen werden.");
    document.getElementById("jp-sp24-schul-id").value = daten.schulId || "";
    document.getElementById("jp-sp24-benutzername").value = daten.benutzername || "lehrer";
    document.getElementById("jp-sp24-lehrer").value = daten.lehrerkuerzel || "";
    document.getElementById("jp-sp24-server").value = daten.server || "www";
    status.textContent = daten.passwortKonfiguriert
      ? "Lehrerpasswort ist serverseitig hinterlegt."
      : "Lehrerpasswort fehlt. Bitte hier eintragen.";
  } catch (e) {
    status.textContent = "Stundenplan24-Einstellungen konnten nicht geladen werden: " + e.message;
  }
}
async function jpStundenplan24EinstellungenSpeichern() {
  const status = document.getElementById("jp-sp24-einstellungen-status");
  try {
    const antwort = await fetch("/api/stundenplan24/einstellung", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schulId: document.getElementById("jp-sp24-schul-id").value,
        benutzername: document.getElementById("jp-sp24-benutzername").value,
        lehrerkuerzel: document.getElementById("jp-sp24-lehrer").value,
        server: document.getElementById("jp-sp24-server").value,
        passwort: document.getElementById("jp-sp24-passwort").value
      })
    });
    const daten = await antwort.json();
    if (!antwort.ok) throw new Error(daten.fehler || "Einstellungen konnten nicht gespeichert werden.");
    document.getElementById("jp-sp24-passwort").value = "";
    status.textContent = daten.passwortKonfiguriert
      ? "Stundenplan24-Zugangsdaten gespeichert; Lehrerpasswort ist serverseitig hinterlegt."
      : "Stundenplan24-Zugangsdaten gespeichert. Bitte noch das Lehrerpasswort eintragen.";
  } catch (e) {
    status.textContent = "Stundenplan24-Einstellungen konnten nicht gespeichert werden: " + e.message;
  }
}
async function jpStundenplan24PasswortLoeschen() {
  const status = document.getElementById("jp-sp24-einstellungen-status");
  try {
    const antwort = await fetch("/api/stundenplan24/einstellung", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schulId: document.getElementById("jp-sp24-schul-id").value,
        benutzername: document.getElementById("jp-sp24-benutzername").value,
        lehrerkuerzel: document.getElementById("jp-sp24-lehrer").value,
        server: document.getElementById("jp-sp24-server").value,
        passwortLoeschen: true
      })
    });
    const daten = await antwort.json();
    if (!antwort.ok) throw new Error(daten.fehler || "Gespeichertes Passwort konnte nicht gelöscht werden.");
    document.getElementById("jp-sp24-passwort").value = "";
    status.textContent = daten.passwortKonfiguriert
      ? "Gespeichertes Passwort gelöscht; ein Passwort aus der Serverumgebung ist weiterhin aktiv."
      : "Gespeichertes Lehrerpasswort gelöscht.";
  } catch (e) {
    status.textContent = "Gespeichertes Lehrerpasswort konnte nicht gelöscht werden: " + e.message;
  }
}
function jpStundenplan24ErgebnisRendern(daten, automatischUebernommen) {
  const ziel = document.getElementById("jp-stundenplan24-ergebnis");
  ziel.replaceChildren();
  const meldung = document.createElement("p");
  meldung.textContent = automatischUebernommen
    ? automatischUebernommen + " erkannte Änderungen wurden passenden Sequenzstunden zugeordnet; deren Themen bleiben erhalten."
    : "Keine eindeutig zugeordneten Sequenzstunden mussten verschoben werden.";
  ziel.appendChild(meldung);
  daten.aenderungen.forEach((eintrag) => {
    const zeile = document.createElement("p");
    const ignoriert = (jpPlan.stundenplan24Ignoriert || []).includes(eintrag.id);
    zeile.textContent = jpDatumDeutsch(eintrag.datum) + " · " + eintrag.klasse + " · " + eintrag.stunde +
      ". Std. · " + eintrag.fach + (eintrag.typ === "ausfall"
        ? " → " + (eintrag.vertretungsfach || "fällt aus")
        : eintrag.typ === "verlegung" ? " → " + jpDatumDeutsch(eintrag.zielDatum) + " · " + eintrag.zielSlot + ". Std."
        : eintrag.typ === "pruefen" ? " → " + (eintrag.vertretungsfach || "Änderung") + " · bitte prüfen"
          : " · geänderte Raum-/Lehrkraftangabe") +
      [eintrag.lehrkraft && "Lehrkraft " + eintrag.lehrkraft, eintrag.raum && "Raum " + eintrag.raum, eintrag.info]
        .filter(Boolean).join(" · ") +
      (ignoriert ? " · manuell zurückgenommen" :
        eintrag.automatischAnwendbar && (eintrag.datum < jpHeute() || (eintrag.zielDatum && eintrag.zielDatum < jpHeute())) ? " · vergangener Termin; nicht automatisch übernommen" :
        eintrag.automatischAnwendbar ? " · Sequenztermin automatisch übernommen" :
        eintrag.zuordnungFehlt ? " · keine eindeutige Zuordnung; bitte prüfen" :
          ["ausfall", "verlegung"].includes(eintrag.typ) ? " · Termin nicht eindeutig verfügbar; bitte prüfen" : "");
    if (ignoriert) {
      const zulassen = document.createElement("button");
      zulassen.type = "button";
      zulassen.className = "btn";
      zulassen.textContent = "Wieder für Übernahme freigeben";
      zulassen.addEventListener("click", async () => {
        const vorher = jpPlan.stundenplan24Ignoriert;
        jpPlan.stundenplan24Ignoriert = vorher.filter((id) => id !== eintrag.id);
        if (!(await jpPlanSpeichern())) { jpPlan.stundenplan24Ignoriert = vorher; return; }
        zulassen.disabled = true;
        hinweis("Die Änderung ist wieder freigegeben. Bitte den Wochenplan erneut abrufen.");
      });
      zeile.appendChild(zulassen);
    } else if (["ausfall", "verlegung"].includes(eintrag.typ) && eintrag.automatischAnwendbar && eintrag.stundeId &&
        (eintrag.datum < jpHeute() || (eintrag.zielDatum && eintrag.zielDatum < jpHeute()))) {
      const bestaetigen = document.createElement("button");
      bestaetigen.type = "button";
      bestaetigen.className = "btn";
      bestaetigen.textContent = "Vergangene Änderung prüfen";
      bestaetigen.addEventListener("click", () => jpStundenplan24VergangenenAusfallUebernehmen(eintrag));
      zeile.appendChild(bestaetigen);
    }
    ziel.appendChild(zeile);
  });
  if (daten.nichtZuordenbar) {
    const hinweistext = document.createElement("p");
    hinweistext.textContent = daten.nichtZuordenbar +
      " Änderung(en) konnten keiner bestätigten Sequenzstunde eindeutig zugeordnet werden. Die Vertretungsdaten bleiben im Wochenplan sichtbar.";
    ziel.appendChild(hinweistext);
  }
  const tage = new Set(daten.tage.map((x) => x.datum));
  (jpPlan.ausnahmen || []).filter((x) => x.quelle === "stundenplan24" &&
    (tage.has(x.vonDatum) || (x.zielDatum && tage.has(x.zielDatum)))).forEach((ausnahme) => {
    const zeile = document.createElement("p");
    zeile.textContent = "Übernommene " + (ausnahme.typ === "verlegung" ? "Verlegung" : "Ausfall") +
      " · " + jpDatumDeutsch(ausnahme.vonDatum) +
      (ausnahme.zielDatum ? " → " + jpDatumDeutsch(ausnahme.zielDatum) + " · " + ausnahme.zielSlot + ". Std." : "") + " ";
    const rueckgaengig = document.createElement("button");
    rueckgaengig.type = "button";
    rueckgaengig.className = "btn";
    rueckgaengig.textContent = "Übernahme rückgängig";
    rueckgaengig.addEventListener("click", async () => {
      if (await jpStundenplan24AusnahmeEntfernen(ausnahme)) {
        rueckgaengig.disabled = true;
        rueckgaengig.textContent = "Rückgängig gemacht";
      }
    });
    zeile.appendChild(rueckgaengig);
    ziel.appendChild(zeile);
  });
  ziel.hidden = false;
}
async function jpStundenplan24AusnahmeEntfernen(ausnahme) {
  if (!ausnahme || ausnahme.quelle !== "stundenplan24" || !jpPlan.ausnahmen.includes(ausnahme)) return false;
  const vorher = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const neueAusnahmen = jpPlan.ausnahmen.filter((x) => x !== ausnahme);
  const nachher = SkriptJahresplanung.berechneStunden({ ...jpPlan, ausnahmen: neueAusnahmen },
    klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const neuNachId = new Map(nachher.stunden.map((x) => [x.stundeId, x]));
  const historisch = vorher.stunden.filter((x) => {
    const neu = neuNachId.get(x.stundeId);
    return x.datum && x.datum < jpHeute() && (!neu || x.datum !== neu.datum || x.slot?.slot !== neu.slot?.slot);
  }).length;
  if (!confirm("Die übernommene Stundenplan24-Änderung rückgängig machen? Dabei ändern sich " +
      historisch + " bereits vergangene Sequenztermine.")) return false;
  const alteAusnahmen = jpPlan.ausnahmen;
  const vorherIgnoriert = jpPlan.stundenplan24Ignoriert;
  jpPlan.ausnahmen = neueAusnahmen;
  if (ausnahme.quelleId)
    jpPlan.stundenplan24Ignoriert = [...new Set([...(vorherIgnoriert || []), ausnahme.quelleId])];
  if (!(await jpPlanSpeichern())) {
    jpPlan.ausnahmen = alteAusnahmen;
    if (vorherIgnoriert === undefined) delete jpPlan.stundenplan24Ignoriert;
    else jpPlan.stundenplan24Ignoriert = vorherIgnoriert;
    return false;
  }
  jpRendern();
  return true;
}
async function jpStundenplan24VergangenenAusfallUebernehmen(eintrag) {
  if (!eintrag || !["ausfall", "verlegung"].includes(eintrag.typ) || !eintrag.automatischAnwendbar ||
      !eintrag.stundeId || (eintrag.datum >= jpHeute() && (!eintrag.zielDatum || eintrag.zielDatum >= jpHeute()))) return;
  const vorher = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const termin = vorher.stunden.find((x) => x.stundeId === eintrag.stundeId && x.datum === eintrag.datum &&
    x.slot?.slot === eintrag.stunde && !x.ausnahme);
  if (!termin) {
    hinweis("Der Termin hat sich inzwischen geändert oder besitzt bereits eine Ausnahme. Bitte erneut abrufen und prüfen.");
    return;
  }
  const ausnahme = { id: jpId(), stundeId: eintrag.stundeId, typ: eintrag.typ, vonDatum: eintrag.datum,
    quelle: "stundenplan24", quelleId: eintrag.id };
  if (eintrag.typ === "verlegung") Object.assign(ausnahme, {
    zielDatum: eintrag.zielDatum, zielSlot: eintrag.zielSlot, flexiblesZiel: true
  });
  const probePlan = { ...jpPlan, ausnahmen: [...jpPlan.ausnahmen, ausnahme] };
  const nachher = SkriptJahresplanung.berechneStunden(probePlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const neuNachId = new Map(nachher.stunden.map((x) => [x.stundeId, x]));
  const geaendert = vorher.stunden.filter((x) => {
    const neu = neuNachId.get(x.stundeId);
    return x.datum && x.datum < jpHeute() && (!neu || x.datum !== neu.datum || x.slot?.slot !== neu.slot?.slot);
  });
  if (nachher.konflikte.some((x) => x.stundeId === eintrag.stundeId)) {
    hinweis("Die Änderung verursacht einen Terminkonflikt und wurde nicht übernommen.");
    return;
  }
  if (!confirm("Die " + (eintrag.typ === "ausfall" ? "Ausfallmeldung" : "Verlegung") + " vom " + jpDatumDeutsch(eintrag.datum) + " übernehmen? Dadurch ändern sich " +
      geaendert.length + " bereits vergangene Sequenztermine. Bitte die Jahresübersicht anschließend prüfen.")) return;
  const alteAusnahmen = jpPlan.ausnahmen;
  jpPlan.ausnahmen = probePlan.ausnahmen;
  if (!(await jpPlanSpeichern())) {
    jpPlan.ausnahmen = alteAusnahmen;
    return;
  }
  jpRendern();
  eintrag.automatischAnwendbar = false;
  hinweis("Die vergangene Änderung wurde übernommen. Bitte die betroffenen Sequenztermine prüfen.");
}
function jpStundenplan24ZuordnungOeffnen(vorauswahl) {
  const ziel = document.getElementById("jp-sp24-zuordnung-zeilen");
  ziel.replaceChildren();
  const norm = SkriptJahresplanung.stundenplan24Schluessel;
  const key = (x) => [x.klasse, x.kurs, x.fach].map(norm).join("\u0000");
  const gesichert = jpPlan.stundenplan24Zuordnungen || [];
  const externe = Object.values(jpStundenplan24Woche).flatMap((tag) => tag.stunden || [])
    .filter((x) => x.klasse && x.fach && !x.faelltAus);
  const eintraege = new Map([...gesichert, ...externe].map((x) => [key(x), x]));
  const nummern = new Map();
  externe.forEach((x) => {
    if (!nummern.has(key(x))) nummern.set(key(x), new Set());
    nummern.get(key(x)).add(norm(x.nr));
  });
  const gruppen = Array.from(eintraege.keys(), (schluessel) => new Set([schluessel]));
  for (const tag of Object.values(jpStundenplan24Woche)) {
    const stunden = (tag.stunden || []).filter((x) => x.klasse && x.fach && !x.faelltAus);
    stunden.forEach((eintrag, index) => {
      stunden.slice(index + 1).filter((x) => SkriptJahresplanung.stundenplan24GleicheGruppe(eintrag, x)).forEach((x) => {
        if (nummern.get(key(eintrag))?.size !== 1 || nummern.get(key(x))?.size !== 1) return;
        const erste = gruppen.find((gruppe) => gruppe.has(key(eintrag)));
        const zweite = gruppen.find((gruppe) => gruppe.has(key(x)));
        if (erste && zweite && erste !== zweite) {
          zweite.forEach((wert) => erste.add(wert));
          gruppen.splice(gruppen.indexOf(zweite), 1);
        }
      });
    });
  }
  const moeglichkeiten = klassen.filter((k) => k.schuljahr === aktivesSchuljahr)
    .flatMap((klasse) => (klasse.faecher || []).map((fach) => ({ klasse, fach })));
  const vorschlaege = { ge: "geschichte", de: "deutsch", ma: "mathematik", en: "englisch" };
  let fokus;
  for (const gruppe of gruppen) {
    const schluessel = [...gruppe];
    const mitglieder = schluessel.map((wert) => eintraege.get(wert));
    const eintrag = mitglieder[0];
    const klassenNamen = [...new Set(mitglieder.map((x) => x.klasse))].join(", ");
    const bezeichnung = [klassenNamen, eintrag.kurs, eintrag.fach].filter(Boolean).join(" · ");
    const row = ziel.insertRow();
    row.jpZuordnungen = mitglieder.map((x) => ({ klasse: x.klasse, kurs: x.kurs || "", fach: x.fach }));
    row.insertCell().textContent = bezeichnung;
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Zuordnung für " + bezeichnung);
    const leer = document.createElement("option"); leer.value = ""; leer.textContent = "Nicht zugeordnet"; select.appendChild(leer);
    moeglichkeiten.forEach(({ klasse, fach }, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = klasse.name + " · " + fach.name;
      select.appendChild(option);
    });
    const vorhandene = gesichert.filter((x) => gruppe.has(key(x)));
    const widerspruch = vorhandene.some((x) => x.klasseId !== vorhandene[0].klasseId || x.fachId !== vorhandene[0].fachId);
    const vorhanden = vorhandene[0];
    let index = vorhanden ? moeglichkeiten.findIndex((x) => x.klasse.id === vorhanden.klasseId && x.fach.id === vorhanden.fachId) : -1;
    if (!vorhanden && !eintrag.kurs && mitglieder.length === 1) {
      const treffer = moeglichkeiten.map((x, i) => ({ ...x, i })).filter((x) =>
        [x.klasse.name, x.klasse.kuerzel].some((name) => name && norm(name) === norm(eintrag.klasse)) &&
        (norm(x.fach.name) === norm(eintrag.fach) || norm(x.fach.name) === vorschlaege[norm(eintrag.fach)]));
      if (treffer.length === 1) index = treffer[0].i;
    }
    if (widerspruch || (vorhanden && index < 0)) {
      const option = document.createElement("option"); option.value = "ungueltig";
      option.textContent = widerspruch ? "Widersprüchliche Zuordnungen – bitte neu zuordnen"
        : "Gespeichertes Fach nicht mehr vorhanden – bitte neu zuordnen";
      select.appendChild(option); select.value = "ungueltig";
    } else select.value = index < 0 ? "" : String(index);
    row.insertCell().appendChild(select);
    row.jpSelect = select;
    if (vorauswahl && gruppe.has(key(vorauswahl))) fokus = select;
  }
  ziel.jpMoeglichkeiten = moeglichkeiten;
  document.getElementById("jp-sp24-zuordnung-status").textContent = eintraege.size
    ? "Vorschläge prüfen und speichern. „Nicht zugeordnet“ entfernt eine gespeicherte Zuordnung."
    : "Bitte zuerst einen Stundenplan24-Wochenplan abrufen.";
  document.getElementById("jp-sp24-zuordnung-overlay").classList.add("open");
  fokus?.focus();
}
function jpStundenplan24ZuordnungSchliessen() {
  document.getElementById("jp-sp24-zuordnung-overlay").classList.remove("open");
}
async function jpStundenplan24ZuordnungSpeichern() {
  const ziel = document.getElementById("jp-sp24-zuordnung-zeilen");
  const status = document.getElementById("jp-sp24-zuordnung-status");
  const neu = [];
  for (const row of ziel.children) {
    if (!row.jpSelect.value) continue;
    const auswahl = ziel.jpMoeglichkeiten[Number(row.jpSelect.value)];
    if (!auswahl || row.jpSelect.value === "ungueltig") {
      status.textContent = "Bitte ungültige Zuordnungen korrigieren oder entfernen."; return;
    }
    row.jpZuordnungen.forEach((zuordnung) => neu.push({ ...zuordnung, klasseId: auswahl.klasse.id, fachId: auswahl.fach.id }));
  }
  const vorher = jpPlan.stundenplan24Zuordnungen;
  jpPlan.stundenplan24Zuordnungen = neu;
  if (!(await jpPlanSpeichern())) {
    if (vorher === undefined) delete jpPlan.stundenplan24Zuordnungen;
    else jpPlan.stundenplan24Zuordnungen = vorher;
    status.textContent = "Zuordnungen konnten nicht gespeichert werden."; return;
  }
  jpStundenplanRendern();
  status.textContent = "Zuordnungen gespeichert. Für den Abgleich von Ausfällen den Wochenplan erneut abrufen.";
}
function jpStundenplan24AusnahmenSynchronisieren(plan, daten) {
  const verfuegbareTage = new Set(daten.tage.filter((x) => x.verfuegbar).map((x) => x.datum));
  const relevante = daten.aenderungen.filter((x) => ["ausfall", "verlegung"].includes(x.typ));
  const aktuelleIds = new Set(relevante.map((x) => x.id));
  const unsichereTage = new Set(daten.aenderungen.filter((x) => x.zuordnungFehlt).map((x) => x.datum));
  const heute = jpHeute();
  plan.ausnahmen = (plan.ausnahmen || []).filter((x) =>
    x.quelle !== "stundenplan24" || x.flexiblesZiel || x.vonDatum < heute || !verfuegbareTage.has(x.vonDatum) ||
    unsichereTage.has(x.vonDatum) || aktuelleIds.has(x.quelleId));
  let automatischUebernommen = 0;
  relevante.forEach((eintrag) => {
    if (eintrag.datum < heute || (eintrag.zielDatum && eintrag.zielDatum < heute) ||
        (plan.stundenplan24Ignoriert || []).includes(eintrag.id) || !eintrag.automatischAnwendbar || !eintrag.stundeId) return;
    const bestehend = plan.ausnahmen.find((x) => x.quelle === "stundenplan24" && x.quelleId === eintrag.id);
    if (bestehend) return;
    const ausnahme = {
      id: jpId(), stundeId: eintrag.stundeId, typ: eintrag.typ, vonDatum: eintrag.datum,
      quelle: "stundenplan24", quelleId: eintrag.id
    };
    if (eintrag.typ === "verlegung") Object.assign(ausnahme, {
      zielDatum: eintrag.zielDatum, zielSlot: eintrag.zielSlot, flexiblesZiel: true
    });
    plan.ausnahmen.push(ausnahme);
    automatischUebernommen++;
  });
  return automatischUebernommen;
}
async function jpStundenplan24AutomatischAbrufen() {
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  const heute = jpHeute();
  if (!bereich || heute < bereich.start || heute > bereich.ende) return;
  const schluessel = "stundenplan24-abgerufen-" + aktivesSchuljahr + "-" + heute;
  try {
    if (localStorage.getItem(schluessel)) return;
    const antwort = await fetch("/api/stundenplan24/einstellung");
    const daten = await antwort.json();
    if (!antwort.ok) throw new Error(daten.fehler || "Einstellungen konnten nicht geprüft werden.");
    if (!daten.passwortKonfiguriert || !daten.schulId || !daten.benutzername || !daten.lehrerkuerzel) return;
    if (await jpStundenplan24Abrufen(true)) localStorage.setItem(schluessel, "1");
  } catch (e) {
    document.getElementById("jp-stundenplan24-status").textContent =
      "Automatischer Stundenplan24-Abruf nicht möglich: " + e.message;
  }
}
async function jpStundenplan24Abrufen(automatisch = false) {
  const status = document.getElementById("jp-stundenplan24-status");
  const ziel = document.getElementById("jp-stundenplan24-ergebnis");
  status.textContent = (automatisch ? "Automatischer Abruf: " : "") + "Stundenplan24-Plan für die angezeigte Woche wird abgerufen …";
  ziel.hidden = true;
  try {
    const bereich = jpWocheGrenzen();
    if (!bereich) throw new Error("Die angezeigte Planwoche konnte nicht bestimmt werden.");
    const antwort = await fetch("/api/stundenplan24/abrufen?schuljahr=" + encodeURIComponent(aktivesSchuljahr) +
      "&start=" + encodeURIComponent(bereich.start), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
    });
    const daten = await antwort.json();
    if (!antwort.ok) throw new Error(daten.fehler || "Vertretungsplan konnte nicht abgerufen werden.");
    jpStundenplan24Woche = Object.fromEntries(daten.tage.map((tag) => [tag.datum, tag]));
    const ausnahmenVorher = JSON.stringify(jpPlan.ausnahmen || []);
    const automatischUebernommen = jpStundenplan24AusnahmenSynchronisieren(jpPlan, daten);
    if (JSON.stringify(jpPlan.ausnahmen || []) !== ausnahmenVorher) {
      if (!(await jpPlanSpeichern())) {
        jpPlan.ausnahmen = JSON.parse(ausnahmenVorher);
        throw new Error("Die erkannten Änderungen konnten nicht dauerhaft gespeichert werden.");
      }
    }
    jpBerechneterPlan = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
    jpStundenplanRendern();
    jpStundenplan24ErgebnisRendern(daten, automatischUebernommen);
    status.textContent = "Stundenplan24-Wochenplan abgerufen: " + daten.tage.filter((x) => x.verfuegbar).length +
      " Tag(e), " + daten.aenderungen.length + " Änderung(en), " +
      automatischUebernommen + " Sequenzstunde(n) aktualisiert.";
    if (daten.tage.some((tag) => tag.verfuegbar && !tag.lehrerIndexVerfuegbar))
      status.textContent += " Hinweis: Klassenkatalog fehlt; Vertretungsstunden ohne eigenes Lehrerkürzel können unentdeckt bleiben.";
    return true;
  } catch (e) {
    status.textContent = "Vertretungsplan konnte nicht abgerufen oder übernommen werden: " + e.message;
    return false;
  }
}
function jpPlanSpeichern() {
  const schuljahr = aktivesSchuljahr;
  const daten = JSON.stringify(jpPlan);
  jpSpeicherKette = jpSpeicherKette.then(async () => {
    try {
      if (speicherAusstehend && !(await speichernJetzt()))
        throw new Error("Klassen und Sequenzen konnten zuvor nicht gespeichert werden.");
      const r = await fetch("/api/jahresplanung?schuljahr=" + encodeURIComponent(schuljahr), {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: daten
      });
      const antwort = await r.json();
      if (!r.ok) throw new Error(antwort.fehler || "Stundenplan konnte nicht gespeichert werden.");
    } catch (e) {
      document.getElementById("status").textContent = "Jahresplanung nicht gespeichert: " + e.message;
      hinweis("Jahresplanung für " + schuljahr + " konnte nicht gespeichert werden: " + e.message);
      return false;
    }
    document.getElementById("status").textContent = "Jahresplanung gespeichert: " + new Date().toLocaleTimeString("de-DE");
    try {
      if (schuljahr === aktivesSchuljahr && jpGeladenesSchuljahr === schuljahr) {
        jpWochenRendern();
        jahresplanungWocheWaehlen(jpAusgewaehlteWoche);
      }
    } catch (e) {
      hinweis("Jahresplanung gespeichert, aber die Anzeige konnte nicht aktualisiert werden: " + e.message);
    }
    return true;
  });
  return jpSpeicherKette;
}
function jpWocheGrenzen() {
  if (!jpWochenAnzahl) return null;
  const start = new Date(jpWochenStart + (jpAusgewaehlteWoche - 1) * 7 * 86400000);
  return { start: start.toISOString().slice(0, 10), ende: new Date(start.getTime() + 6 * 86400000).toISOString().slice(0, 10) };
}
function jpKalenderInWoche(start, ende) {
  const eintraege = new Map();
  for (let datum = start; datum <= ende; datum = SkriptJahresplanung.datumPlus(datum, 1)) {
    const versionen = jpPlan.kalenderVersionen;
    const version = Array.isArray(versionen) && versionen.filter((v) => v.abDatum <= datum)
      .sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
    (version ? version.eintraege : []).filter((x) => x.start <= datum && x.ende >= datum).forEach((x) =>
      eintraege.set([x.art, x.start, x.ende, x.name].join("|"), x));
  }
  return Array.from(eintraege.values());
}
function jpWochenRendern() {
  const ziel = document.getElementById("jp-wochen");
  if (!ziel) return;
  ziel.innerHTML = "";
  for (let nummer = 1; nummer <= jpWochenAnzahl; nummer++) {
    const daten = jpDatumsbereich(nummer);
    const start = daten.start.toISOString().slice(0, 10);
    const ende = new Date(daten.start.getTime() + 6 * 86400000).toISOString().slice(0, 10);
    const feiertage = jpKalenderInWoche(start, ende);
    const ereignisse = jpPlan.ereignisse.filter((x) => x.start <= ende && x.ende >= start);
    const button = document.createElement("button");
    const hatFerien = feiertage.some((x) => x.art === "ferien");
    const hatFreienTag = ereignisse.some((x) => x.art === "freier-tag" || x.schulfrei) ||
      feiertage.some((x) => x.art === "feiertag") && !hatFerien;
    button.type = "button";
    button.className = "jp-woche" + (hatFerien ? " ferien" : "") + (nummer === jpAusgewaehlteWoche ? " aktiv" : "");
    button.setAttribute("aria-label", "Planungswoche " + nummer + ", " + daten.titel);
    button.title = feiertage.concat(ereignisse).map((x) => x.name || x.titel).join(", ");
    const wochenart = SkriptJahresplanung.aOderBWoche(jpPlan, start);
    button.innerHTML = "<strong>KW " + jpKalenderwoche(daten.start) + (wochenart ? " · " + wochenart : "") + "</strong><span>" + daten.text + "</span>" +
      (ereignisse.length ? '<span class="jp-tag">' + jpEscText(ereignisse.map((x) => x.titel).join(", ")) + "</span>" : "");
    if (hatFreienTag || ereignisse.length) {
      const marker = document.createElement("i");
      marker.className = "jp-woche-marker" + (!hatFreienTag ? " event" : "");
      marker.setAttribute("aria-hidden", "true");
      button.querySelector("strong").appendChild(marker);
    }
    button.addEventListener("click", () => jahresplanungWocheWaehlen(nummer));
    ziel.appendChild(button);
  }
}
function jahresplanungWochenRendern() { jpWochenRendern(); }
function jahresplanungWocheWaehlen(nummer) {
  if (!jpWochenAnzahl) return;
  jpAusgewaehlteWoche = Math.max(1, Math.min(jpWochenAnzahl, nummer));
  const daten = jpDatumsbereich(jpAusgewaehlteWoche);
  const kw = jpKalenderwoche(daten.start);
  const start = daten.start.toISOString().slice(0, 10);
  for (let tag = 0; tag < 5; tag++) {
    const datum = document.getElementById("jp-datum-" + tag);
    if (datum) datum.textContent = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(new Date(daten.start.getTime() + tag * 86400000));
  }
  const wochenart = SkriptJahresplanung.aOderBWoche(jpPlan, start);
  const wochenzusatz = wochenart ? " · " + wochenart + "-Woche" : "";
  document.getElementById("jp-woche-titel").textContent = "KW " + kw + wochenzusatz + " · " + daten.titel;
  const land = document.getElementById("jp-bundesland");
  document.getElementById("jp-woche-info").textContent = "Planungswoche " + jpAusgewaehlteWoche + " · " + (land.value ? land.selectedOptions[0].textContent : "Bundesland wählen");
  document.getElementById("jp-stundenplan-woche").textContent = "KW " + kw + wochenzusatz + " · " + daten.titel;
  document.querySelectorAll(".jp-woche").forEach((knopf, index) => knopf.classList.toggle("aktiv", index + 1 === jpAusgewaehlteWoche));
  jpRendern();
  if (typeof navigationZwischenstand === "function") navigationZwischenstand();
}
function jahresplanungWocheVerschieben(richtung) { jahresplanungWocheWaehlen(jpAusgewaehlteWoche + richtung); }
function jpAuswahlKlasse() {
  return klassen.find((klasse) => klasse.id === document.getElementById("jp-klasse-auswahl").value) || null;
}
function jpAuswahlFach(klasse) {
  return klasse && klasse.faecher.find((fach) => fach.id === document.getElementById("jp-fach-auswahl").value) || null;
}
function jpAuswahlSequenz(klasse) {
  return klasse && (klasse.sequenzplaene || []).find((sequenz) => sequenz.id === document.getElementById("jp-sequenz-auswahl").value) || null;
}
function jpAuswahlenLaden() {
  const klassenwahl = document.getElementById("jp-klasse-auswahl");
  if (!klassenwahl) return;
  const vorherigeKlasse = klassenwahl.value;
  const passendeKlassen = klassen.filter((klasse) => klasse.schuljahr === aktivesSchuljahr);
  klassenwahl.innerHTML = passendeKlassen.map((klasse) => '<option value="' + jpEscText(klasse.id) + '">' + jpEscText(klasse.name) + (klasse.typ === "kurs" ? " · Kurs" : "") + "</option>").join("");
  if (passendeKlassen.some((klasse) => klasse.id === vorherigeKlasse)) klassenwahl.value = vorherigeKlasse;
  if (!passendeKlassen.some((klasse) => klasse.id === klassenwahl.value)) klassenwahl.value = passendeKlassen[0]?.id || "";
  jpAuswahlGeaendert();
}
function jpAuswahlGeaendert() {
  const klasse = jpAuswahlKlasse();
  const fachWahl = document.getElementById("jp-fach-auswahl");
  const vorherigesFach = fachWahl.value;
  fachWahl.innerHTML = (klasse?.faecher || []).map((fach) => '<option value="' + jpEscText(fach.id) + '">' + jpEscText(fach.name) + "</option>").join("");
  if ((klasse?.faecher || []).some((fach) => fach.id === vorherigesFach)) fachWahl.value = vorherigesFach;
  jpFaecherNeuRendern();
}
function jpFaecherNeuRendern() {
  const klasse = jpAuswahlKlasse();
  const fach = jpAuswahlFach(klasse);
  const kontext = aktivesSchuljahr + "|" + (klasse?.id || "") + "|" + (fach?.id || "");
  if (jpRasterKontext !== kontext) {
    jpRasterKontext = kontext;
    jpRasterAuswahl.clear();
  }
  const sequenzWahl = document.getElementById("jp-sequenz-auswahl");
  const vorherigeSequenz = sequenzWahl.value;
  const sequenzen = (klasse?.sequenzplaene || []).filter((sequenz) => sequenz.fachId === fach?.id);
  sequenzWahl.innerHTML = sequenzen.map((sequenz) => '<option value="' + jpEscText(sequenz.id) + '">' + jpEscText(sequenz.titel || "Unbenannte Sequenz") + "</option>").join("");
  sequenzWahl.value = sequenzen.some((sequenz) => sequenz.id === vorherigeSequenz) ? vorherigeSequenz : sequenzen[0]?.id || "";
  jpSequenzWahlGeaendert();
}
function jpSequenzWahlGeaendert() {
  const sequenz = jpAuswahlSequenz(jpAuswahlKlasse());
  document.getElementById("jp-sequenz-titel").value = sequenz?.titel || "";
  document.getElementById("jp-lernbereich").value = sequenz?.lernbereich || "";
  document.getElementById("jp-sequenz-farbe").value = /^#[0-9a-f]{6}$/i.test(sequenz?.farbe || "") ? sequenz.farbe : "#dbe5f4";
  const summary = document.getElementById("jp-sequenz-summary");
  if (summary) summary.textContent = "Sequenz bearbeiten" + (sequenz?.titel ? " · " + sequenz.titel : "");
  const details = document.getElementById("jp-sequenz-details");
  if (details) details.open = true;
  jpSequenzRendern();
}
function jpSequenzLoeschen() {
  const klasse = jpAuswahlKlasse();
  const sequenz = jpAuswahlSequenz(klasse);
  if (!klasse || !sequenz) return;
  const vergangeneStunden = jpBerechneterPlan.stunden.filter((x) =>
    x.sequenzId === sequenz.id && x.vergangen);
  if (vergangeneStunden.length) {
    hinweis("Diese Sequenz enthält bereits vergangene Stunden und kann zum Schutz des Unterrichtsverlaufs nicht gelöscht werden.");
    return;
  }
  if (!confirm("Sequenz „" + (sequenz.titel || "Unbenannt") + "“ und alle zugehörigen Unterrichtsinhalte dauerhaft löschen? Zukünftige Terminvorschläge werden neu berechnet.")) return;
  klasse.sequenzplaene = (klasse.sequenzplaene || []).filter((x) => x.id !== sequenz.id);
  jpPlan.ausnahmen = (jpPlan.ausnahmen || []).filter((x) =>
    !jpBerechneterPlan.stunden.some((stunde) => stunde.sequenzId === sequenz.id && stunde.stundeId === x.stundeId));
  speichern();
  jpFaecherNeuRendern();
  jpRendern();
}
function jpSequenzMetadatenAendern() {
  const sequenz = jpAuswahlSequenz(jpAuswahlKlasse());
  if (!sequenz) return;
  sequenz.titel = document.getElementById("jp-sequenz-titel").value.trim();
  sequenz.lernbereich = document.getElementById("jp-lernbereich").value.trim();
  sequenz.farbe = document.getElementById("jp-sequenz-farbe").value;
  const option = document.getElementById("jp-sequenz-auswahl").selectedOptions[0];
  if (option) option.textContent = sequenz.titel || "Unbenannte Sequenz";
  document.getElementById("jp-sequenz-summary").textContent = "Sequenz bearbeiten" + (sequenz.titel ? " · " + sequenz.titel : "");
  speichern();
  jpRendern();
  document.getElementById("jp-sequenzmeldung").textContent += " Änderungen vorgemerkt; Speicherstatus unten beachten.";
}
function jpFarbeAendern() {
  const fach = jpAuswahlFach(jpAuswahlKlasse());
  if (!fach) return;
  fach.farbe = document.getElementById("jp-fachfarbe").value;
  speichern();
  jpRendern();
}
function jpNeueSequenz() {
  const klasse = jpAuswahlKlasse();
  const fach = jpAuswahlFach(klasse);
  if (!klasse || !fach) { hinweis("Für dieses Schuljahr müssen zuerst Klassen/Kurse und Fächer angelegt werden."); return; }
  if (!jpRasterAuswahl.size) { hinweis("Bitte zuerst zusammenhängende freie Unterrichtstermine markieren."); return; }
  document.getElementById("jp-sequenz-neu-name").value = "";
  document.getElementById("jp-sequenz-neu-fehler").textContent = "";
  document.getElementById("jp-sequenz-neu-overlay").classList.add("open");
  document.getElementById("jp-sequenz-neu-name").focus();
}
function jpSequenzNeuSchliessen() {
  document.getElementById("jp-sequenz-neu-overlay").classList.remove("open");
}
function jpRasterAuswahlLeeren() {
  jpRasterAuswahl.clear();
  document.querySelectorAll("#jp-unterrichtsraster input[data-raster-key]").forEach((input) => { input.checked = false; });
}
function jpSequenzNeuSpeichern(event) {
  event.preventDefault();
  const klasse = jpAuswahlKlasse(), fach = jpAuswahlFach(klasse);
  const fehler = document.getElementById("jp-sequenz-neu-fehler");
  const titel = document.getElementById("jp-sequenz-neu-name").value.trim();
  if (!klasse || !fach || !titel) { fehler.textContent = "Bitte Klasse, Fach und Sequenzname angeben."; return; }
  const gesamtraster = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien, klasse.id, fach.id, jpBerechneterPlan, klasse.stufe || "sek1");
  const raster = gesamtraster.filter((x) => x.art === "unterricht");
  const indices = raster.map((x, i) => jpRasterAuswahl.has(x.datum + "|" + x.slot.slot) ? i : -1).filter((i) => i >= 0);
  if (!indices.length || indices.length !== jpRasterAuswahl.size ||
      indices[indices.length - 1] - indices[0] + 1 !== indices.length ||
      indices.some((i) => (raster[i].stunde && !raster[i].stunde.sequenzOffen) || raster[i].datum < jpHeute())) {
    fehler.textContent = "Bitte ausschließlich zusammenhängende, noch nicht zugeordnete künftige Unterrichtstermine auswählen.";
    return;
  }
  const ersteOffene = (klasse.unzugeordneteStunden || []).find((x) => x.id === raster[indices[0]].stunde?.stundeId);
  const sequenz = { id: jpId(), fachId: fach.id, titel, lernbereich: "", farbe: document.getElementById("jp-sequenz-neu-farbe").value,
    startDatum: ersteOffene?.startDatum || raster[indices[0]].datum,
    startPosition: ersteOffene?.startPosition ?? gesamtraster.filter((x) => x.slot).findIndex((x) =>
      x.datum === raster[indices[0]].datum && x.slot.slot === raster[indices[0]].slot.slot),
    stunden: indices.map((i) => {
      const vorhandene = (klasse.unzugeordneteStunden || []).find((x) => x.id === raster[i].stunde?.stundeId);
      if (!vorhandene) return { id: jpId(), thema: "", lernziel: "", material: "", tags: [] };
      const { fachId, startDatum, startPosition, ...stunde } = vorhandene;
      return stunde;
    }) };
  const zugeordnet = new Set(sequenz.stunden.map((x) => x.id));
  const offen = (klasse.unzugeordneteStunden || []).filter((x) => !zugeordnet.has(x.id));
  const sequenzen = (klasse.sequenzplaene || []).concat(sequenz).sort((a, b) =>
    (a.startDatum || SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr).start)
      .localeCompare(b.startDatum || SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr).start));
  const probeKlassen = klassen.map((x) => x.id === klasse.id ? { ...x, sequenzplaene: sequenzen, unzugeordneteStunden: offen } : x);
  const probeStunden = SkriptJahresplanung.berechneStunden(jpPlan, probeKlassen, aktivesSchuljahr, jpFerien, jpHeute()).stunden;
  const probe = probeStunden.filter((x) => x.sequenzId === sequenz.id);
  if (probe.length !== indices.length || probe.some((x, i) => !x.datum ||
      x.datum !== raster[indices[i]].datum || x.slot.slot !== raster[indices[i]].slot.slot) ||
      jpBerechneterPlan.stunden.some((alt) => {
        const neu = probeStunden.find((x) => x.stundeId === alt.stundeId);
        return !neu || neu.datum !== alt.datum || neu.slot?.slot !== alt.slot?.slot ||
          (!!alt.ausnahme && (neu.basisDatum !== alt.basisDatum ||
            neu.basisSlot?.slot !== alt.basisSlot?.slot || neu.konflikt !== alt.konflikt));
      })) {
    fehler.textContent = "Die Auswahl steht wegen anderer Sequenzen oder Ausnahmen nicht vollständig zur Verfügung.";
    return;
  }
  klasse.sequenzplaene = sequenzen;
  klasse.unzugeordneteStunden = offen;
  jpRasterAuswahl.clear();
  speichern();
  jpSequenzNeuSchliessen();
  jpFaecherNeuRendern();
  document.getElementById("jp-sequenz-auswahl").value = sequenz.id;
  jpRendern();
  jpSequenzWahlGeaendert();
}
function jpStundeHinzufuegen() {
  const sequenz = jpAuswahlSequenz(jpAuswahlKlasse());
  if (!sequenz) { hinweis("Bitte zuerst Klasse/Kurs, Fach und Sequenz auswählen oder eine Sequenz anlegen."); return; }
  if (!Array.isArray(sequenz.stunden)) sequenz.stunden = [];
  sequenz.stunden.push({ id: jpId(), thema: "", lernziel: "", material: "", tags: [] });
  speichern();
  jpSequenzRendern();
  jpRendern();
}
function jpStundeFeldAendern(stundenId, feld, wert) {
  const sequenz = jpAuswahlSequenz(jpAuswahlKlasse());
  const stunde = sequenz && sequenz.stunden.find((x) => x.id === stundenId);
  if (!stunde) return;
  stunde[feld] = feld === "tags" ? wert.split(",").map((x) => x.trim()).filter(Boolean) : wert;
  speichern();
  setTimeout(() => jpRendern(), 0);
}
function jpRasterFeldAendern(klasse, fach, eintrag, feld, wert, erzeugeLeer = false) {
  let stunde;
  if (eintrag.stunde?.sequenzOffen) {
    stunde = (klasse.unzugeordneteStunden || []).find((x) => x.id === eintrag.stunde.stundeId);
  } else if (eintrag.stunde) {
    stunde = (klasse.sequenzplaene || []).find((x) => x.id === eintrag.stunde.sequenzId)?.stunden
      .find((x) => x.id === eintrag.stunde.stundeId);
  } else {
    if (!wert.trim() && !erzeugeLeer) return;
    const raster = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien, klasse.id, fach.id,
      jpBerechneterPlan, klasse.stufe || "sek1").filter((x) => x.slot);
    const position = raster.findIndex((x) => x.datum === eintrag.datum && x.slot.slot === eintrag.slot.slot);
    if (position < 0) { hinweis("Der Unterrichtstermin ist nicht mehr verfügbar."); return; }
    stunde = { id: jpId(), fachId: fach.id, startDatum: eintrag.datum, startPosition: position,
      thema: "", lernziel: "", material: "", tags: [] };
    const offen = (klasse.unzugeordneteStunden || []).concat(stunde);
    const probeKlassen = klassen.map((x) => x.id === klasse.id ? { ...x, unzugeordneteStunden: offen } : x);
    const probe = SkriptJahresplanung.berechneStunden(jpPlan, probeKlassen, aktivesSchuljahr, jpFerien, jpHeute()).stunden;
    const neu = probe.find((x) => x.stundeId === stunde.id);
    if (!neu || neu.datum !== eintrag.datum || neu.slot?.slot !== eintrag.slot.slot ||
        jpBerechneterPlan.stunden.some((alt) => {
          const unveraendert = probe.find((x) => x.stundeId === alt.stundeId);
          return !unveraendert || unveraendert.datum !== alt.datum || unveraendert.slot?.slot !== alt.slot?.slot ||
            (!!alt.ausnahme && (unveraendert.basisDatum !== alt.basisDatum ||
              unveraendert.basisSlot?.slot !== alt.basisSlot?.slot || unveraendert.konflikt !== alt.konflikt));
        })) {
      hinweis("Der Termin kann wegen einer bestehenden Sequenz oder Ausnahme nicht unabhängig bearbeitet werden.");
      jpSequenzRendern();
      return;
    }
    klasse.unzugeordneteStunden = offen;
  }
  if (!stunde) { hinweis("Die Stunde wurde nicht gefunden. Bitte die Planung neu laden."); return; }
  stunde[feld] = feld === "tags" ? wert.split(",").map((x) => x.trim()).filter(Boolean) : wert;
  speichern();
  setTimeout(() => jpRendern(), 0);
  return stunde.id;
}
function jpSequenzRendern() {
  const tbody = document.getElementById("jp-sequenzzeilen");
  if (!tbody) return;
  const klasse = jpAuswahlKlasse();
  const sequenz = jpAuswahlSequenz(klasse);
  const notentermine = document.getElementById("jp-notentermine");
  const relevanteTermine = klasse ? jpPlan.ereignisse.filter((x) =>
    ["notenstopp", "zeugnis"].includes(x.art) &&
    SkriptJahresplanung.ereignisGiltFuerStufe(x, klasse.stufe || "sek1"))
    .sort((a, b) => a.start.localeCompare(b.start)) : [];
  notentermine.hidden = !relevanteTermine.length;
  notentermine.textContent = relevanteTermine.map((x) =>
    (x.art === "notenstopp" ? "Notenstopp" : "Zeugnisausgabe") + " · " + x.start + " · " + x.titel).join(" | ");
  jpUnterrichtsRasterRendern(klasse, jpAuswahlFach(klasse));
  jpWochenTabelleRendern(klasse, jpAuswahlFach(klasse));
  tbody.innerHTML = "";
  const termine = new Map(jpBerechneterPlan.stunden.map((x) => [x.stundeId, x]));
  const rasterNummern = new Map(SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien,
    klasse?.id, jpAuswahlFach(klasse)?.id, jpBerechneterPlan, klasse?.stufe || "sek1")
    .filter((x) => x.stunde).map((x) => [x.stunde.stundeId, x.laufendeNummer]));
  (sequenz?.stunden || []).forEach((stunde, index) => {
    const termin = termine.get(stunde.id);
    const row = tbody.insertRow();
    row.dataset.stundeId = stunde.id;
    row.dataset.tags = (stunde.tags || []).join(" ").toLocaleLowerCase("de");
    if (stunde.leistungsbewertung) row.classList.add("jp-leistungsbewertung");
    row.insertCell().textContent = String(rasterNummern.get(stunde.id) || index + 1);
    const datenzelle = row.insertCell();
    datenzelle.textContent = termin?.datum ? new Date(termin.datum + "T12:00:00Z").toLocaleDateString("de-DE", { dateStyle: "medium", timeZone: "UTC" }) +
      " · " + (termin.slot?.modus === "doppel" ? "Doppelstunde" : "Einzelstunde") : "Kein passender Fachslot";
    if (termin?.ausnahme?.typ === "ausfall") datenzelle.append(document.createElement("br"), document.createTextNode("Ausfall · weitergeschoben"));
    if (termin?.ausnahme?.typ === "verlegung") datenzelle.append(document.createElement("br"), document.createTextNode("Verlegt"));
    if (stunde.leistungsbewertung) {
      const leistung = document.createElement("strong");
      leistung.className = "jp-leistung-text";
      leistung.textContent = "Leistungsbewertung: " + stunde.leistungsbewertung.bezeichnung;
      datenzelle.appendChild(leistung);
    }
    if (termin?.konflikt) {
      const konflikt = document.createElement("span");
      konflikt.className = "jp-konflikt";
      konflikt.textContent = termin.konflikt;
      datenzelle.append(document.createElement("br"), konflikt);
    }
    const schreibbar = !termin?.vergangen || jpVergangeneBearbeiten.has(stunde.id);
    ["thema", "lernziel", "material", "tags"].forEach((feld) => {
      const zelle = row.insertCell();
      if (feld === "thema") zelle.classList.add("jp-thema-cell");
      const eingabe = document.createElement(feld === "material" ? "textarea" : "input");
      if (feld === "tags") eingabe.value = (stunde.tags || []).join(", ");
      else eingabe.value = stunde[feld] || "";
      eingabe.setAttribute("aria-label", feld + " für Stunde " + (index + 1));
      eingabe.disabled = !schreibbar;
      eingabe.addEventListener("change", () => jpStundeFeldAendern(stunde.id, feld, eingabe.value));
      zelle.appendChild(eingabe);
    });
    const aktionen = row.insertCell();
    if (termin?.vergangen) {
      const bearbeiten = document.createElement("button");
      bearbeiten.type = "button"; bearbeiten.className = "btn";
      bearbeiten.textContent = schreibbar ? "Bearbeitung beenden" : "Vergangene Stunde bearbeiten";
      bearbeiten.addEventListener("click", () => {
        if (jpVergangeneBearbeiten.has(stunde.id)) jpVergangeneBearbeiten.delete(stunde.id);
        else jpVergangeneBearbeiten.add(stunde.id);
        jpSequenzRendern();
      });
      aktionen.appendChild(bearbeiten);
      return;
    }
    if (!termin?.datum) { aktionen.textContent = "Erst Stundenplan anlegen"; return; }
    const status = document.createElement("button");
    status.type = "button"; status.className = "btn";
    status.textContent = termin.ausnahme ? "Ausnahme bearbeiten" : "Termin bearbeiten";
    status.addEventListener("click", () => jpStatusOeffnen(termin));
    aktionen.appendChild(status);
  });
  document.getElementById("jp-sequenzmeldung").textContent = sequenz
    ? (sequenz.stunden || []).length + " Stunde(n) · " + jpBerechneterPlan.konflikte.length + " Planungsproblem(e) im Schuljahr."
    : "Lege für eine Klasse/Kurs und ein Fach eine Sequenz an.";
  jpStundenTagsFiltern();
}
function jpNaechsteUnterrichtsstunde(eintraege, heute) {
  const kommende = eintraege.filter((x) => x.datum >= heute && x.slot && x.art === "unterricht");
  return kommende.find((x) => x.stunde?.stundeId) || kommende[0];
}
function jpUnterrichtsRasterZeilen(eintraege) {
  const ferienEingefuegt = new Set();
  const zeilen = [];
  eintraege.forEach((eintrag) => {
    const ferien = jpKalenderInWoche(eintrag.datum, eintrag.datum).find((x) =>
      x.art === "ferien" && x.start <= eintrag.datum && x.ende >= eintrag.datum);
    if (!ferien) {
      zeilen.push({ art: "unterricht", eintrag });
      return;
    }
    const key = [ferien.start, ferien.ende, ferien.name].join("|");
    if (ferienEingefuegt.has(key)) return;
    ferienEingefuegt.add(key);
    zeilen.push({ art: "ferien", ferien });
  });
  return zeilen;
}
function jpUnterrichtsRasterRendern(klasse, fach) {
  const tbody = document.getElementById("jp-unterrichtsraster");
  tbody.innerHTML = "";
  if (!klasse || !fach) return;
  const sequenzen = (klasse.sequenzplaene || []).filter((x) => x.fachId === fach.id);
  const alleEintraege = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien, klasse.id, fach.id, jpBerechneterPlan, klasse.stufe || "sek1");
  const heute = jpHeute();
  const naechsteStunde = jpNaechsteUnterrichtsstunde(alleEintraege, heute);
  const eintraege = alleEintraege.slice();
  if (jpStundenansichtModus !== "gesamt") {
    eintraege.sort((a, b) => {
      const aZukunft = a.datum >= heute, bZukunft = b.datum >= heute;
      return aZukunft !== bZukunft ? (aZukunft ? -1 : 1) : a.datum.localeCompare(b.datum);
    });
  }
  jpUnterrichtsRasterZeilen(eintraege).forEach((zeile) => {
    if (zeile.art === "ferien") {
      const row = tbody.insertRow();
      row.className = "jp-unterrichtsfrei jp-ferieneintrag";
      const zelle = row.insertCell();
      zelle.colSpan = 10;
      zelle.textContent = (zeile.ferien.name || "Ferien") + " · " + jpDatumDeutsch(zeile.ferien.start) + "–" + jpDatumDeutsch(zeile.ferien.ende);
      return;
    }
    const eintrag = zeile.eintrag;
    const row = tbody.insertRow();
    if (eintrag.stunde) row.dataset.stundeId = eintrag.stunde.stundeId;
    if (eintrag.stunde?.leistungsbewertung) row.classList.add("jp-leistungsbewertung");
    row.dataset.tags = (eintrag.stunde?.tags || []).join(" ").toLocaleLowerCase("de");
    const istVergangen = eintrag.datum < heute;
    if (istVergangen) row.classList.add("jp-past-lesson");
    if (naechsteStunde && naechsteStunde.datum === eintrag.datum &&
        naechsteStunde.slot?.slot === eintrag.slot?.slot) row.classList.add("jp-next-lesson");
    const auswahl = row.insertCell();
    row.insertCell().textContent = eintrag.laufendeNummer || "—";
    row.insertCell().textContent = new Date(eintrag.datum + "T12:00:00Z").toLocaleDateString("de-DE", { dateStyle: "medium", timeZone: "UTC" });
    row.insertCell().textContent = eintrag.slot ? (eintrag.slot.modus === "doppel" ? "Doppelstunde" : "Einzelstunde") : "—";
    const status = row.insertCell();
    if (eintrag.art !== "unterricht") {
      row.classList.add("jp-unterrichtsfrei");
      status.textContent = eintrag.art === "unterrichtsfrei" ? jpTagesfreiText(eintrag.datum, klasse.stufe || "sek1") : eintrag.art === "ausfall" ? "Ausfall" : "Verlegt";
    } else if (eintrag.stunde && !eintrag.stunde.sequenzOffen) {
      const knopf = document.createElement("button");
      knopf.type = "button"; knopf.className = "btn";
      knopf.textContent = eintrag.stunde.sequenzTitel || "Sequenz";
      knopf.addEventListener("click", () => jpUnterrichtOeffnen(eintrag.slot, eintrag.stunde));
      status.appendChild(knopf);
      const farbe = sequenzen.find((x) => x.id === eintrag.stunde.sequenzId)?.farbe;
      if (/^#[0-9a-f]{6}$/i.test(farbe || "")) {
        const rgb = farbe.slice(1).match(/../g).map((teil) => parseInt(teil, 16));
        status.style.backgroundColor = "rgba(" + rgb.join(",") + ",0.25)";
      }
    } else {
      status.textContent = "Noch keiner Sequenz zugeordnet";
      const key = eintrag.datum + "|" + eintrag.slot.slot;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox"; checkbox.checked = jpRasterAuswahl.has(key);
      checkbox.dataset.rasterKey = key;
      checkbox.disabled = eintrag.datum < jpHeute();
      checkbox.setAttribute("aria-label", "Unterricht am " + eintrag.datum + ", " + eintrag.slot.slot + ". Stunde auswählen");
      checkbox.addEventListener("change", () => {
        if (!checkbox.checked) { jpRasterAuswahl.delete(key); return; }
        if (jpRasterAuswahl.size === 1) {
          const unterricht = eintraege.filter((x) => x.art === "unterricht");
          const erster = unterricht.findIndex((x) => jpRasterAuswahl.has(x.datum + "|" + x.slot.slot));
          const letzter = unterricht.findIndex((x) => x.datum + "|" + x.slot.slot === key);
          const bereich = unterricht.slice(Math.min(erster, letzter), Math.max(erster, letzter) + 1);
          if (erster < 0 || letzter < 0 || bereich.some((x) => (x.stunde && !x.stunde.sequenzOffen) || x.datum < jpHeute())) {
            checkbox.checked = false;
            hinweis("Zwischen den markierten Terminen liegen bereits zugeordnete oder vergangene Stunden.");
            return;
          }
          bereich.forEach((x) => jpRasterAuswahl.add(x.datum + "|" + x.slot.slot));
          tbody.querySelectorAll("input[data-raster-key]").forEach((input) => { input.checked = jpRasterAuswahl.has(input.dataset.rasterKey); });
        } else {
          jpRasterAuswahl.add(key);
        }
      });
      auswahl.appendChild(checkbox);
    }
    if (eintrag.stunde?.leistungsbewertung) {
      const hinweis = document.createElement("strong");
      hinweis.className = "jp-leistung-text";
      hinweis.textContent = "Leistungsbewertung: " + eintrag.stunde.leistungsbewertung.bezeichnung;
      status.appendChild(hinweis);
    }
    ["thema", "lernziel", "material", "tags"].forEach((feld) => {
      const zelle = row.insertCell();
      if (feld === "thema") zelle.classList.add("jp-thema-cell");
      if (eintrag.art !== "unterricht") return;
      const eingabe = document.createElement(feld === "material" ? "textarea" : "input");
      eingabe.value = feld === "tags" ? (eintrag.stunde?.tags || []).join(", ") : eintrag.stunde?.[feld] || "";
      eingabe.disabled = istVergangen && !jpVergangeneBearbeiten.has(eintrag.stunde?.stundeId);
      eingabe.setAttribute("aria-label", feld + " am " + eintrag.datum);
      eingabe.addEventListener("change", () => jpRasterFeldAendern(klasse, fach, eintrag, feld, eingabe.value));
      zelle.appendChild(eingabe);
    });
    const aktionen = row.insertCell();
    if (eintrag.art === "unterricht" && istVergangen && eintrag.stunde?.stundeId) {
      const knopf = document.createElement("button");
      knopf.type = "button"; knopf.className = "btn";
      knopf.textContent = jpVergangeneBearbeiten.has(eintrag.stunde.stundeId) ? "Bearbeitung beenden" : "Vergangene Stunde bearbeiten";
      knopf.addEventListener("click", () => {
        if (jpVergangeneBearbeiten.has(eintrag.stunde.stundeId)) jpVergangeneBearbeiten.delete(eintrag.stunde.stundeId);
        else jpVergangeneBearbeiten.add(eintrag.stunde.stundeId);
        jpSequenzRendern();
      });
      aktionen.appendChild(knopf);
    } else if (eintrag.art === "unterricht" && eintrag.datum >= jpHeute()) {
      const knopf = document.createElement("button");
      knopf.type = "button"; knopf.className = "btn";
      knopf.textContent = eintrag.stunde?.ausnahme ? "Ausnahme bearbeiten" : "Termin bearbeiten";
      knopf.addEventListener("click", () => jpRasterStatusOeffnen(klasse, fach, eintrag));
      aktionen.appendChild(knopf);
    }
  });
  jpStundenTagsFiltern();
}
function jpStundenansichtAendern(modus) {
  jpStundenansichtModus = modus === "gesamt" ? "gesamt" : "kommende";
  jpUnterrichtsRasterRendern(jpAuswahlKlasse(), jpAuswahlFach(jpAuswahlKlasse()));
}
function jpStundenTagsFiltern(wert = jpTagSuche) {
  jpTagSuche = String(wert || "").trim().toLocaleLowerCase("de");
  document.querySelectorAll("#jp-unterrichtsraster tr[data-tags], #jp-sequenzzeilen tr[data-tags], #jp-wochentabelle tr[data-tags]").forEach((row) => {
    row.hidden = jpTagSuche && !row.dataset.tags.includes(jpTagSuche);
  });
}
function jpRasterStatusOeffnen(klasse, fach, eintrag) {
  if (eintrag.stunde) { jpStatusOeffnen(eintrag.stunde); return; }
  jpStatusOeffnen({ klasseId: klasse.id, fachId: fach.id, datum: eintrag.datum, basisDatum: eintrag.datum,
    slot: eintrag.slot, basisSlot: eintrag.slot, thema: "", ausnahme: null, leererEintrag: eintrag });
}
function jpTabellenAnsicht(ansicht) {
  document.getElementById("jp-stundenansicht").hidden = ansicht !== "stunden";
  document.getElementById("jp-wochenansicht").hidden = ansicht !== "wochen";
  document.getElementById("jp-sequenz-aktionen").hidden = ansicht === "wochen";
  document.getElementById("jp-sequenz-details").hidden = ansicht === "wochen";
  if (typeof navigationMerken === "function") navigationMerken();
}
function jpWochenTabelleRendern(klasse, fach) {
  const tbody = document.getElementById("jp-wochentabelle");
  tbody.innerHTML = "";
  if (!klasse || !fach) return;
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  if (!bereich) return;
  const raster = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien, klasse.id, fach.id,
    jpBerechneterPlan, klasse.stufe || "sek1");
  const naechsteStunde = jpNaechsteUnterrichtsstunde(raster, jpHeute());
  let schulwoche = 0;
  for (let nummer = 1; nummer <= jpWochenAnzahl; nummer++) {
    const woche = jpDatumsbereich(nummer);
    const tage = Array.from({ length: 5 }, (_, i) => new Date(woche.start.getTime() + i * 86400000).toISOString().slice(0, 10));
    const gueltigeTage = tage.filter((datum) => datum >= bereich.start && datum <= bereich.ende);
    const arbeitswoche = gueltigeTage.some((datum) => !SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum, klasse.stufe || "sek1"));
    if (arbeitswoche) schulwoche++;
    const row = tbody.insertRow();
    row.dataset.tags = "";
    const wochenart = SkriptJahresplanung.aOderBWoche(jpPlan, tage[0]);
    row.insertCell().textContent = String(jpKalenderwoche(woche.start));
    row.insertCell().textContent = arbeitswoche ? String(schulwoche) : "—";
    row.insertCell().textContent = wochenart || "—";
    const kalender = jpKalenderInWoche(tage[0], tage[4]);
    const ferienzelle = row.insertCell();
    const ferienNamen = kalender.filter((x) => x.art === "ferien").map((x) => x.name);
    ferienzelle.textContent = ferienNamen.map((x) => x.replace(/ferien/i, "").trim() || "Ferien").join(", ");
    ferienzelle.title = ferienNamen.join(", ");
    if (ferienNamen.length) ferienzelle.classList.add("jp-wochenferien");
    row.insertCell().textContent = woche.text;
    tage.forEach((datum) => {
      const zelle = row.insertCell();
      if (datum < bereich.start || datum > bereich.ende) return;
      zelle.classList.add("jp-wochentag");
      const datumsLabel = document.createElement("small");
      datumsLabel.className = "jp-wochentag-datum";
      datumsLabel.textContent = new Date(datum + "T12:00:00Z").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
      zelle.appendChild(datumsLabel);
      const ereignisse = jpPlan.ereignisse.filter((x) => x.start <= datum && x.ende >= datum &&
        SkriptJahresplanung.ereignisGiltFuerStufe(x, klasse.stufe || "sek1"));
      const frei = SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum, klasse.stufe || "sek1");
      const relevant = ereignisse.some((x) => ["notenstopp", "zeugnis"].includes(x.art));
      const istFerien = jpKalenderInWoche(datum, datum).some((x) =>
        x.art === "ferien" && x.start <= datum && x.ende >= datum);
      if (istFerien) zelle.classList.add("jp-wochentag-ferien");
      else if (frei || relevant) zelle.classList.add("jp-wochentag-wichtig");
      else if (ereignisse.length) zelle.classList.add("jp-wochentag-event");
      ereignisse.forEach((ereignis) => {
        const label = document.createElement("span");
        label.className = "jp-wochentag-eventlabel";
        label.textContent = ereignis.titel;
        zelle.appendChild(label);
      });
      if (frei) {
        const label = document.createElement("span");
        label.className = "jp-wochentag-eventlabel";
        label.textContent = jpTagesfreiText(datum, klasse.stufe || "sek1");
        zelle.appendChild(label);
      }
      raster.filter((x) => x.datum === datum && x.slot).forEach((x) =>
        jpWochenTabelleStundeAnhaengen(zelle, x,
          naechsteStunde && naechsteStunde.datum === x.datum && naechsteStunde.slot?.slot === x.slot?.slot, klasse, fach));
      if (zelle.children.length === 1) {
        const leer = document.createElement("span");
        leer.textContent = "—";
        zelle.appendChild(leer);
      }
    });
  }
}
function jpWochenTabelleStundeAnhaengen(zelle, eintrag, istNaechsteStunde = false, auswahlKlasse, fach) {
  const ausnahme = auswahlKlasse && fach && eintrag.art !== "unterricht" && eintrag.datum >= jpHeute()
    ? jpBerechneterPlan.stunden.find((stunde) => stunde.klasseId === auswahlKlasse.id && stunde.fachId === fach.id &&
      stunde.ausnahme?.vonDatum === eintrag.datum && stunde.basisSlot?.slot === eintrag.slot?.slot)
    : null;
  const bearbeitbar = auswahlKlasse && fach && ((eintrag.art === "unterricht" && (eintrag.stunde || eintrag.datum >= jpHeute())) || ausnahme);
  const zeile = document.createElement(bearbeitbar ? "button" : "span");
  zeile.className = "jp-wochentag-stunde" + (istNaechsteStunde ? " jp-next-lesson" : "");
  if (bearbeitbar) {
    zeile.type = "button";
    zeile.setAttribute("aria-label", "Unterricht am " + eintrag.datum + " bearbeiten");
    zeile.addEventListener("click", () => ausnahme ? jpStatusOeffnen(ausnahme) : jpWochenstundeOeffnen(auswahlKlasse, fach, eintrag));
  }
  if (eintrag.stunde?.leistungsbewertung) zeile.className += " jp-leistungsbewertung";
  const klasse = typeof klassen === "undefined" ? null : klassen.find((x) => x.id === eintrag.stunde?.klasseId);
  const farbe = (klasse?.sequenzplaene || []).find((x) => x.id === eintrag.stunde?.sequenzId)?.farbe;
  if (/^#[0-9a-f]{6}$/i.test(farbe || "")) jpKarteFarbeSetzen(zeile, farbe);
  if (istNaechsteStunde) zeile.title = "Nächste bevorstehende Unterrichtsstunde";
  const nummer = document.createElement("strong");
  nummer.textContent = (eintrag.laufendeNummer || "—") + ".";
  zeile.appendChild(nummer);
  if (eintrag.stunde?.sequenzTitel) {
    const sequenz = document.createElement("strong");
    sequenz.textContent = " " + eintrag.stunde.sequenzTitel;
    zeile.appendChild(sequenz);
  }
  if (eintrag.stunde?.leistungsbewertung) {
    const leistung = document.createElement("strong");
    leistung.className = "jp-leistung-text";
    leistung.textContent = "Leistungsbewertung: " + eintrag.stunde.leistungsbewertung.bezeichnung;
    zeile.appendChild(leistung);
  }
  if (eintrag.stunde?.thema) {
    const thema = document.createElement("b");
    thema.textContent = " " + eintrag.stunde.thema;
    zeile.appendChild(thema);
  }
  (eintrag.stunde?.tags || []).forEach((tag) => {
    const tagElement = document.createElement("span");
    tagElement.className = "jp-tag";
    tagElement.textContent = tag;
    zeile.appendChild(tagElement);
  });
  const wochenzeile = zelle.closest("tr");
  if (wochenzeile) wochenzeile.dataset.tags += " " + (eintrag.stunde?.tags || []).join(" ").toLocaleLowerCase("de");
  if (eintrag.art === "ausfall" || eintrag.art === "verlegt") {
    const status = document.createElement("small");
    status.textContent = eintrag.art === "ausfall" ? "Ausfall" : "Verlegt";
    zeile.appendChild(status);
  }
  zelle.appendChild(zeile);
}
function jpVerlegungsSlotsLaden(select, datum, klasseId, fachId) {
  const tag = new Date(datum + "T00:00:00Z").getUTCDay();
  const tagNummer = tag === 0 ? 7 : tag;
  const version = jpPlan.versionen.filter((x) => x.abDatum <= datum).sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
  const klasse = klassen.find((x) => x.id === klasseId);
  const slots = SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum, klasse?.stufe || "sek1") ? [] :
    (version?.slots || []).filter((x) => x.tag === tagNummer && x.art === "unterricht" &&
      SkriptJahresplanung.slotGiltAmDatum(jpPlan, x, datum) && x.klasseId === klasseId && x.fachId === fachId);
  select.innerHTML = slots.map((x) => '<option value="' + x.slot + '">' + x.slot + ". Stunde · " + (x.modus === "doppel" ? "Doppelstunde" : "Einzelstunde") + "</option>").join("");
  select.disabled = !slots.length;
}
function jpWochenstundeOeffnen(klasse, fach, eintrag) {
  jpWochenstunde = { klasse, fach, eintrag };
  const vergangen = eintrag.datum < jpHeute();
  document.getElementById("jp-wochenstunde-info").textContent = jpDatumDeutsch(eintrag.datum) + " · " +
    (eintrag.stunde?.sequenzTitel || "Noch keiner Sequenz zugeordnet");
  ["thema", "lernziel", "material", "tags"].forEach((feld) => {
    document.getElementById("jp-wochenstunde-" + feld).value = feld === "tags"
      ? (eintrag.stunde?.tags || []).join(", ") : eintrag.stunde?.[feld] || "";
  });
  document.getElementById("jp-wochenstunde-felder").disabled = vergangen;
  document.getElementById("jp-wochenstunde-speichern").disabled = vergangen;
  document.getElementById("jp-wochenstunde-freigeben").hidden = !vergangen;
  document.getElementById("jp-wochenstunde-termin").hidden = vergangen;
  document.getElementById("jp-wochenstunde-overlay").classList.add("open");
}
function jpWochenstundeFreigeben() {
  document.getElementById("jp-wochenstunde-felder").disabled = false;
  document.getElementById("jp-wochenstunde-speichern").disabled = false;
  document.getElementById("jp-wochenstunde-freigeben").hidden = true;
}
function jpWochenstundeSchliessen() {
  document.getElementById("jp-wochenstunde-overlay").classList.remove("open");
  jpWochenstunde = null;
}
function jpWochenstundeSpeichern(event) {
  event.preventDefault();
  if (!jpWochenstunde || document.getElementById("jp-wochenstunde-felder").disabled) return;
  const { klasse, fach, eintrag } = jpWochenstunde;
  for (const feld of ["thema", "lernziel", "material", "tags"]) {
    const wert = document.getElementById("jp-wochenstunde-" + feld).value;
    const bisher = feld === "tags" ? (eintrag.stunde?.tags || []).join(", ") : eintrag.stunde?.[feld] || "";
    if (wert === bisher) continue;
    const id = jpRasterFeldAendern(klasse, fach, eintrag, feld, wert);
    if (!id) return;
    if (!eintrag.stunde) eintrag.stunde = { stundeId: id, sequenzOffen: true };
  }
  jpWochenstundeSchliessen();
}
function jpWochenstundeTermin() {
  if (!jpWochenstunde || jpWochenstunde.eintrag.datum < jpHeute()) return;
  const { klasse, fach, eintrag } = jpWochenstunde;
  const geaendert = ["thema", "lernziel", "material", "tags"].some((feld) => {
    const alt = feld === "tags" ? (eintrag.stunde?.tags || []).join(", ") : eintrag.stunde?.[feld] || "";
    return document.getElementById("jp-wochenstunde-" + feld).value !== alt;
  });
  if (geaendert && !confirm("Ungespeicherte Unterrichtsinhalte verwerfen und den Termin bearbeiten?")) return;
  jpWochenstundeSchliessen();
  jpRasterStatusOeffnen(klasse, fach, eintrag);
}
function jpStatusOeffnen(termin) {
  if (termin.ausnahme?.vonDatum < jpHeute()) {
    hinweis("Vergangene Ausfälle und Verlegungen sind geschützt.");
    return;
  }
  jpStatusStunde = termin;
  document.getElementById("jp-status-leistung").value = termin.leistungsbewertung?.bezeichnung || "";
  const ebWahl = document.getElementById("jp-status-eb");
  ebWahl.innerHTML = '<option value="">Kein Erwartungsbild</option>' +
    ebs.map((eb) => '<option value="' + jpEscText(eb.id) + '">' +
      jpEscText([eb.fach, eb.titel || eb.id].filter(Boolean).join(" · ")) + "</option>").join("");
  const ebId = termin.leistungsbewertung?.ebId || "";
  if (ebId && !ebs.some((eb) => eb.id === ebId)) {
    const option = document.createElement("option"); option.value = ebId;
    option.textContent = "Nicht mehr vorhandenes Erwartungsbild: " + ebId;
    ebWahl.appendChild(option);
  }
  ebWahl.value = ebId;
  jpStatusEbLinkAktualisieren();
  document.getElementById("jp-status-info").textContent = (termin.thema || "Unterricht") + " · " +
    termin.basisDatum + (termin.ausnahme ? " · " + (termin.ausnahme.typ === "ausfall" ? "Ausfall" : "Verlegt") : "");
  document.getElementById("jp-status-neu").hidden = !!termin.ausnahme;
  document.getElementById("jp-status-zurueck").style.display = termin.ausnahme ? "" : "none";
  document.getElementById("jp-status-datum").value = termin.datum;
  jpStatusSlotsLaden();
  document.getElementById("jp-status-overlay").classList.add("open");
}
function jpStatusEbLinkAktualisieren() {
  const wert = document.getElementById("jp-status-eb").value;
  const link = document.getElementById("jp-status-eb-link");
  link.hidden = !wert;
  if (wert) link.href = "/eb-viewer.html?eb=" + encodeURIComponent(wert);
}
function jpStatusSlotsLaden() {
  if (!jpStatusStunde) return;
  jpVerlegungsSlotsLaden(document.getElementById("jp-status-slot"), document.getElementById("jp-status-datum").value,
    jpStatusStunde.klasseId, jpStatusStunde.fachId);
}
function jpStatusSchliessen() {
  document.getElementById("jp-status-overlay").classList.remove("open");
  jpStatusStunde = null;
}
function jpStatusStundeAnlegen() {
  if (jpStatusStunde.stundeId) return true;
  const klasse = klassen.find((x) => x.id === jpStatusStunde.klasseId);
  const fach = klasse?.faecher.find((x) => x.id === jpStatusStunde.fachId);
  if (!klasse || !fach || !jpStatusStunde.leererEintrag) {
    hinweis("Der Unterrichtstermin ist nicht mehr verfügbar.");
    return false;
  }
  const id = jpRasterFeldAendern(klasse, fach, jpStatusStunde.leererEintrag, "thema", "", true);
  if (!id) return false;
  jpStatusStunde.stundeId = id;
  return true;
}
function jpStatusLeistungsstunde() {
  const klasse = klassen.find((x) => x.id === jpStatusStunde?.klasseId);
  return (klasse?.sequenzplaene || []).flatMap((sequenz) => sequenz.stunden || [])
    .concat(klasse?.unzugeordneteStunden || []).find((x) => x.id === jpStatusStunde?.stundeId);
}
function jpStatusLeistungSpeichern() {
  if (!jpStatusStunde) return;
  const bezeichnung = document.getElementById("jp-status-leistung").value.trim();
  if (!bezeichnung) { hinweis("Bitte eine Bezeichnung für die Leistungsbewertung eingeben."); return; }
  if (!jpStatusStundeAnlegen()) return;
  const stunde = jpStatusLeistungsstunde();
  if (!stunde) { hinweis("Die Unterrichtsstunde wurde nicht gefunden."); return; }
  stunde.leistungsbewertung = { bezeichnung, ebId: document.getElementById("jp-status-eb").value };
  speichern();
  jpStatusSchliessen();
  jpRendern();
}
function jpStatusLeistungEntfernen() {
  if (!jpStatusStunde) return;
  const stunde = jpStatusLeistungsstunde();
  if (!stunde?.leistungsbewertung) { hinweis("Für diesen Termin ist keine Leistungsbewertung geplant."); return; }
  delete stunde.leistungsbewertung;
  speichern();
  jpStatusSchliessen();
  jpRendern();
}
function jpStatusAusfall() {
  if (!jpStatusStunde || !jpStatusStundeAnlegen()) return;
  jpAusfallMarkieren(jpStatusStunde.stundeId, jpStatusStunde.basisDatum);
  jpStatusSchliessen();
}
function jpStatusVerlegen() {
  if (!jpStatusStunde) return;
  const datum = document.getElementById("jp-status-datum").value;
  const slot = Number(document.getElementById("jp-status-slot").value);
  if (!datum || !slot) { hinweis("Für die Verlegung bitte einen verfügbaren Stundenplan-Slot auswählen."); return; }
  if (datum < jpStatusStunde.basisDatum ||
      (datum === jpStatusStunde.basisDatum && slot <= jpStatusStunde.basisSlot.slot)) {
    hinweis("Bitte einen späteren Fachslot für die Verlegung wählen.");
    return;
  }
  if (jpBerechneterPlan.stunden.some((x) => x.stundeId !== jpStatusStunde.stundeId && x.datum === datum && x.slot?.slot === slot)) {
    hinweis("Dieser Slot ist bereits für eine andere Sequenzstunde vorgeschlagen.");
    return;
  }
  if (!jpStatusStundeAnlegen()) return;
  jpStundeVerlegen(jpStatusStunde.stundeId, jpStatusStunde.basisDatum, datum, slot);
  jpStatusSchliessen();
}
function jpStatusZurueck() {
  if (!jpStatusStunde) return;
  jpAusnahmeLoeschen(jpStatusStunde.stundeId);
  jpStatusSchliessen();
}
function jpAusfallMarkieren(stundeId, vonDatum) {
  jpPlan.ausnahmen.push({ id: jpId(), stundeId, typ: "ausfall", vonDatum });
  jpPlanSpeichern();
}
function jpStundeVerlegen(stundeId, vonDatum, zielDatum, zielSlot) {
  if (!zielDatum || !zielSlot) { hinweis("Für die Verlegung bitte einen verfügbaren Stundenplan-Slot auswählen."); return; }
  const belegt = jpBerechneterPlan.stunden.find((x) =>
    x.stundeId !== stundeId && x.datum === zielDatum && x.slot?.slot === zielSlot);
  if (belegt) { hinweis("Dieser Slot ist bereits für eine andere Sequenzstunde vorgeschlagen."); return; }
  jpPlan.ausnahmen.push({ id: jpId(), stundeId, typ: "verlegung", vonDatum, zielDatum, zielSlot });
  jpPlanSpeichern();
}
function jpAusnahmeLoeschen(stundeId) {
  const ausnahme = jpPlan.ausnahmen.find((x) => x.stundeId === stundeId);
  if (ausnahme?.vonDatum < jpHeute()) { hinweis("Vergangene Ausfälle und Verlegungen sind geschützt."); return; }
  jpPlan.ausnahmen = jpPlan.ausnahmen.filter((x) => x.stundeId !== stundeId);
  jpPlanSpeichern();
}
function jpEreignisOeffnen(id) {
  const eintrag = jpPlan.ereignisse.find((x) => x.id === id);
  jpEventBearbeitenId = eintrag?.id || null;
  document.getElementById("jp-event-titel").value = eintrag?.titel || "";
  document.getElementById("jp-event-art").value = eintrag?.art === "freier-tag" ? "ereignis" : eintrag?.art || "ereignis";
  document.getElementById("jp-event-stufe").value = eintrag?.stufe || "beide";
  document.getElementById("jp-event-schulfrei").checked = !!(eintrag?.schulfrei || eintrag?.art === "freier-tag");
  document.getElementById("jp-event-start").value = eintrag?.start || jpWocheGrenzen()?.start || "";
  document.getElementById("jp-event-ende").value = eintrag?.ende || jpWocheGrenzen()?.start || "";
  document.getElementById("jp-event-fehler").textContent = "";
  document.getElementById("jp-event-overlay").classList.add("open");
  document.getElementById("jp-event-titel").focus();
}
function jpEreignisSchliessen() {
  document.getElementById("jp-event-overlay").classList.remove("open");
  jpEventBearbeitenId = null;
}
function jpEreignisAendertVergangenheit(vorher, nachher) {
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  if (!bereich) return true;
  const frei = (eintrag, datum, stufe) => !!eintrag && (eintrag.schulfrei || eintrag.art === "freier-tag") &&
    eintrag.start <= datum && eintrag.ende >= datum && SkriptJahresplanung.ereignisGiltFuerStufe(eintrag, stufe);
  for (let datum = bereich.start; datum <= bereich.ende && datum < jpHeute(); datum = SkriptJahresplanung.datumPlus(datum, 1)) {
    if (["sek1", "sek2"].some((stufe) => frei(vorher, datum, stufe) !== frei(nachher, datum, stufe))) return true;
  }
  return false;
}
function jpEreignisHinzufuegen(event) {
  event.preventDefault();
  const titel = document.getElementById("jp-event-titel").value.trim();
  const start = document.getElementById("jp-event-start").value;
  const ende = document.getElementById("jp-event-ende").value;
  const art = document.getElementById("jp-event-art").value;
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  if (!titel || !start || !ende || ende < start || !bereich || start < bereich.start || ende > bereich.ende) {
    document.getElementById("jp-event-fehler").textContent = "Bitte einen Titel und einen gültigen Datumsbereich innerhalb des Schuljahrs angeben.";
    return;
  }
  const vorher = jpPlan.ereignisse.find((x) => x.id === jpEventBearbeitenId);
  const eintrag = { ...vorher, id: vorher?.id || jpId(), titel, start, ende, art,
    stufe: document.getElementById("jp-event-stufe").value,
    schulfrei: document.getElementById("jp-event-schulfrei").checked, quelle: vorher?.quelle || "manuell" };
  if (jpEreignisAendertVergangenheit(vorher, eintrag)) {
    document.getElementById("jp-event-fehler").textContent = "Vergangene unterrichtsfreie Tage dürfen nicht verändert werden.";
    return;
  }
  if (vorher) Object.assign(vorher, eintrag);
  else jpPlan.ereignisse.push(eintrag);
  jpEreignisSchliessen();
  jpPlanSpeichern();
}
function jpIcsImportieren(event) {
  const datei = event.target.files[0];
  if (!datei) return;
  if (datei.size > 2 * 1024 * 1024) {
    hinweis("Die .ics-Datei ist größer als 2 MB und wurde nicht importiert.");
    event.target.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const events = SkriptJahresplanung.icsEintraege(String(reader.result || ""));
      const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
      let hinzu = 0, ausserhalb = 0;
      events.forEach((eintrag) => {
        if (eintrag.end < bereich.start || eintrag.start > bereich.ende) { ausserhalb++; return; }
        eintrag.start = eintrag.start < bereich.start ? bereich.start : eintrag.start;
        eintrag.end = eintrag.end > bereich.ende ? bereich.ende : eintrag.end;
        if (jpPlan.ereignisse.some((x) => x.start === eintrag.start && x.ende === eintrag.end && x.titel === eintrag.titel)) return;
        jpPlan.ereignisse.push({ id: jpId(), start: eintrag.start, ende: eintrag.end, titel: eintrag.titel, art: "ereignis", quelle: "ics" });
        hinzu++;
      });
      jpPlanSpeichern();
      hinweis(hinzu + " Ereignis(se) aus der Kalenderdatei übernommen." + (ausserhalb ? " " + ausserhalb + " außerhalb des Schuljahrs wurden ausgelassen." : ""));
    } catch (e) {
      hinweis("Die .ics-Datei konnte nicht importiert werden: " + e.message);
    } finally { event.target.value = ""; }
  };
  reader.onerror = () => { hinweis("Die .ics-Datei konnte nicht gelesen werden."); event.target.value = ""; };
  reader.readAsText(datei);
}
function jpEreignisseRendern() {
  const bereich = jpWocheGrenzen();
  const agenda = document.getElementById("jp-demo-agenda");
  const list = document.getElementById("jp-event-liste");
  agenda.innerHTML = "";
  list.innerHTML = "";
  const events = jpPlan.ereignisse.filter((x) => bereich && x.start <= bereich.ende && x.ende >= bereich.start);
  const lessons = jpBerechneterPlan.stunden.filter((x) => x.datum && bereich && x.datum >= bereich.start && x.datum <= bereich.ende);
  const holidays = bereich ? jpKalenderInWoche(bereich.start, bereich.ende) : [];
  const ausfaelle = jpBerechneterPlan.ausfaelle.filter((x) => x.datum >= bereich.start && x.datum <= bereich.ende);
  const entries = [];
  lessons.forEach((x) => entries.push({ datum: x.datum, titel: x.klasseName + " · " + (jpFachName(x.klasseId, x.fachId) || "Fach"),
    detail: (x.stundenmodus === "doppel" ? "Doppelstunde · " : "") + x.thema + (x.material ? " · " + x.material : ""), tags: x.tags, lesson: x }));
  holidays.forEach((x) => entries.push({ datum: x.start < bereich.start ? bereich.start : x.start, titel: x.name, detail: x.art === "ferien" ? "Ferien" : "Feiertag" }));
  events.forEach((x) => {
    const ersterTag = x.start < bereich.start ? bereich.start : x.start;
    const letzterTag = x.ende > bereich.ende ? bereich.ende : x.ende;
    for (let datum = ersterTag; datum <= letzterTag; datum = SkriptJahresplanung.datumPlus(datum, 1)) {
      const wochentag = new Date(datum + "T00:00:00Z").getUTCDay();
      if (wochentag > 0 && wochentag < 6)
        entries.push({ datum, titel: x.titel, detail: x.art === "freier-tag" || x.schulfrei ? "Schulfreier Tag" : "Schulisches Ereignis", eventArt: x.art === "freier-tag" || x.schulfrei ? "freier-tag" : "ereignis" });
    }
  });
  ausfaelle.forEach((x) => entries.push({ datum: x.datum, titel: "Ausfall · " + jpFachName(x.klasseId, x.fachId), detail: "Sequenzstunde wird weitergeschoben" }));
  entries.sort((a, b) => a.datum.localeCompare(b.datum));
  entries.forEach((item) => {
    const li = document.createElement("li");
    if (item.eventArt) li.classList.add(item.eventArt === "freier-tag" ? "jp-event-frei" : "jp-event-normal");
    if (item.lesson?.leistungsbewertung) li.classList.add("jp-leistungsbewertung");
    const day = document.createElement("span");
    const date = new Date(item.datum + "T12:00:00Z");
    day.textContent = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" }).format(date);
    const body = document.createElement("span");
    const bold = document.createElement("strong");
    bold.textContent = item.titel;
    if (item.lesson) {
      bold.setAttribute("role", "button");
      bold.setAttribute("tabindex", "0");
      bold.addEventListener("click", () => jpUnterrichtOeffnen(item.lesson.slot, item.lesson));
      bold.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); jpUnterrichtOeffnen(item.lesson.slot, item.lesson); }
      });
    }
    body.append(bold);
    if (item.lesson?.sequenzTitel) {
      const sequenz = document.createElement("span");
      sequenz.className = "jp-leistung-text";
      sequenz.textContent = item.lesson.sequenzTitel;
      body.appendChild(sequenz);
    }
    if (item.lesson?.leistungsbewertung) {
      const leistung = document.createElement("strong");
      leistung.className = "jp-leistung-text";
      leistung.textContent = "Leistungsbewertung: " + item.lesson.leistungsbewertung.bezeichnung;
      body.appendChild(leistung);
    }
    body.append(document.createElement("br"), document.createTextNode(item.detail || ""));
    (item.tags || []).forEach((tag) => {
      const span = document.createElement("span"); span.className = "jp-tag"; span.textContent = tag; body.append(" ", span);
    });
    li.append(day, body); agenda.appendChild(li);
  });
  document.getElementById("jp-leere-woche").hidden = entries.length > 0;
  events.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item.start + (item.ende !== item.start ? "–" + item.ende : "") + " · " + item.titel + " ";
    const bearbeiten = document.createElement("button");
    bearbeiten.type = "button"; bearbeiten.className = "btn"; bearbeiten.textContent = "Bearbeiten";
    bearbeiten.addEventListener("click", () => jpEreignisOeffnen(item.id));
    const remove = document.createElement("button");
    remove.type = "button"; remove.className = "btn"; remove.textContent = "Entfernen";
    remove.addEventListener("click", () => {
      if (jpEreignisAendertVergangenheit(item, null)) {
        hinweis("Vergangene unterrichtsfreie Tage dürfen nicht entfernt werden.");
        return;
      }
      jpPlan.ereignisse = jpPlan.ereignisse.filter((x) => x.id !== item.id);
      jpPlanSpeichern();
    });
    li.append(bearbeiten, " ", remove); list.appendChild(li);
  });
}
function jpFachName(klasseId, fachId) {
  const klasse = klassen.find((x) => x.id === klasseId);
  return klasse && (klasse.faecher || []).find((x) => x.id === fachId)?.name || "";
}
function jpPlanVersion(datum) {
  return jpPlan.versionen.filter((x) => x.abDatum <= datum).sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0] || null;
}
function jpVersionAnzeigen(abDatum) {
  const version = jpPlan.versionen.find((x) => x.abDatum === abDatum);
  if (!version) { hinweis("Die Stundenplan-Version wurde nicht gefunden."); return; }
  const titel = document.getElementById("jp-version-titel");
  titel.textContent = (version.name || "Stundenplan") + " · gültig ab " + version.abDatum;
  const tbody = document.getElementById("jp-version-zeilen");
  tbody.replaceChildren();
  const zeiten = version.zeiten || jpPlan.zeiten;
  const dauer = version.dauerMinuten || jpPlan.dauerMinuten || 45;
  const slots = version.slots.slice().sort((a, b) => a.tag - b.tag ||
    (SkriptJahresplanung.slotZeitraum(a, zeiten, dauer, version.doppelOhnePause === true)?.von || "")
      .localeCompare(SkriptJahresplanung.slotZeitraum(b, zeiten, dauer, version.doppelOhnePause === true)?.von || ""));
  slots.forEach((slot) => {
    const row = tbody.insertRow();
    const zeitraum = SkriptJahresplanung.slotZeitraum(slot, zeiten, dauer, version.doppelOhnePause === true);
    [jpTagNamen[slot.tag], slot.woche === "A" || slot.woche === "B" ? slot.woche : "A und B",
      zeitraum ? zeitraum.von + "–" + zeitraum.bis : "Zeit fehlt",
      jpSlotText(slot) + (slot.modus === "doppel" ? " · Doppelstunde" : ""), slot.ort || "—"]
      .forEach((text) => { row.insertCell().textContent = text; });
  });
  if (!slots.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = "Diese Version enthält keine Einträge.";
  }
  document.getElementById("jp-version-overlay").classList.add("open");
}
function jpVersionSchliessen() {
  document.getElementById("jp-version-overlay").classList.remove("open");
}
function jpUnterrichtOeffnen(slot, lesson) {
  jpTabellenAnsicht("stunden");
  jahresplanungAnsicht("sequenz");
  document.getElementById("jp-klasse-auswahl").value = slot.klasseId;
  jpAuswahlGeaendert();
  document.getElementById("jp-fach-auswahl").value = slot.fachId;
  jpFaecherNeuRendern();
  if (lesson) {
    if (lesson.sequenzOffen) {
      if (typeof navigationZwischenstand === "function") navigationZwischenstand();
      const row = Array.from(document.querySelectorAll("#jp-unterrichtsraster tr")).find((x) => x.dataset.stundeId === lesson.stundeId);
      row?.scrollIntoView({ behavior: "smooth", block: "center" });
      row?.querySelector("input:not([type=checkbox]), textarea")?.focus({ preventScroll: true });
      return;
    }
    document.getElementById("jp-sequenz-auswahl").value = lesson.sequenzId;
    jpSequenzWahlGeaendert();
    if (typeof navigationZwischenstand === "function") navigationZwischenstand();
    const row = Array.from(document.querySelectorAll("#jp-sequenzzeilen tr")).find((x) => x.dataset.stundeId === lesson.stundeId);
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
    row?.querySelector("input, textarea")?.focus({ preventScroll: true });
  }
}
function jpStundenplanRendern() {
  const tbody = document.getElementById("jp-stundenplan-zeilen");
  if (!tbody || !jpWocheGrenzen()) return;
  tbody.innerHTML = "";
  jpBerechneterPlan = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const start = new Date(jpWocheGrenzen().start + "T00:00:00Z");
  const tageDaten = Array.from({ length: 5 }, (_, tag) => {
    const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
    return jpStundenplan24Woche[datum] || null;
  });
  const assignments = new Map();
  const unterrichtsSlots = new Map();
  const freieSlots = new Map();
  const supervision = new Map();
  const pausenzeiten = [];
  const doppelFortsetzungen = new Map();
  const wochenVersionen = [];
  for (let tag = 0; tag < 5; tag++) {
    const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
    const version = jpPlanVersion(datum);
    wochenVersionen.push(version);
    if (SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum)) continue;
    (version?.slots || []).filter((x) => x.tag === tag + 1 && SkriptJahresplanung.slotGiltAmDatum(jpPlan, x, datum)).forEach((slot) => {
      const key = datum + "|" + slot.slot;
      if (slot.art === "aufsicht" && slot.slot === 0) pausenzeiten.push({ datum, ...slot });
      else if (slot.art === "aufsicht") supervision.set(key, slot);
      if (slot.art === "frei") {
        freieSlots.set(key, slot);
        if (slot.modus === "doppel") doppelFortsetzungen.set(datum + "|" + (slot.slot + 1), slot);
      }
      if (slot.art === "unterricht") {
        unterrichtsSlots.set(key, slot);
        if (slot.modus === "doppel") doppelFortsetzungen.set(datum + "|" + (slot.slot + 1), slot);
      }
    });
    jpBerechneterPlan.stunden.filter((x) => x.datum === datum).forEach((lesson) => assignments.set(datum + "|" + lesson.slot.slot, lesson));
  }
  document.getElementById("jp-aufsichten").textContent = "";
  const maxSlots = Math.max(1,
    ...wochenVersionen.map((x) => (x?.zeiten || jpPlan.zeiten).length),
    ...jpBerechneterPlan.stunden.filter((x) => x.datum >= jpWocheGrenzen().start && x.datum <= jpWocheGrenzen().ende)
      .map((x) => x.slot?.slot).filter((x) => Number.isInteger(x) && x > 0 && x <= 30),
    ...tageDaten.flatMap((tag) => [...(tag?.stunden || []), ...(tag?.perioden || [])]
      .map((x) => x.stunde).filter((x) => Number.isInteger(x) && x > 0 && x <= 30)));
  const standardVersion = wochenVersionen.find(Boolean);
  const standardZeiten = standardVersion?.zeiten || jpPlan.zeiten;
  const standardDauer = standardVersion?.dauerMinuten || jpPlan.dauerMinuten || 45;
  const pausenNach = Array.from({ length: maxSlots }, (_, index) => wochenVersionen.some((version) => {
    const zeiten = version?.zeiten || jpPlan.zeiten;
    const ende = SkriptJahresplanung.zeitfensterEnde(zeiten, index, version?.dauerMinuten || jpPlan.dauerMinuten || 45);
    return ende && zeiten[index + 1]?.von && ende < zeiten[index + 1].von;
  }) || tageDaten.some((tag) => (tag?.pausen || []).some((pause) => pause.nachStunde === index + 1)));
  const pauseneintraege = new Set();
  tageDaten.forEach((tag, index) => {
    if (!tag) return;
    const zeiten = wochenVersionen[index]?.zeiten || jpPlan.zeiten;
    const dauer = wochenVersionen[index]?.dauerMinuten || jpPlan.dauerMinuten || 45;
    const intervall = (nummer) => {
      const externe = (tag.perioden || []).find((x) => x.stunde === nummer && x.beginn && x.ende);
      return externe ? { von: externe.beginn, bis: externe.ende } :
        zeiten[nummer - 1] ? { von: zeiten[nummer - 1].von,
          bis: SkriptJahresplanung.zeitfensterEnde(zeiten, nummer - 1, dauer) } : null;
    };
    (tag.stunden || []).filter((x) => x.aufsicht && x.beginn && x.ende && x.beginn < x.ende).forEach((x) => {
      const erste = intervall(1), letzte = intervall(maxSlots);
      let pause = erste && x.ende <= erste.von ? 0 : letzte && x.beginn >= letzte.bis ? maxSlots : -1;
      for (let nummer = 1; pause < 0 && nummer < maxSlots; nummer++) {
        const von = intervall(nummer)?.bis, bis = intervall(nummer + 1)?.von;
        if (von && bis && x.beginn >= von && x.ende <= bis) pause = nummer;
      }
      if (pause < 0) return;
      if (pause > 0 && pause < maxSlots && doppelFortsetzungen.has(tag.datum + "|" + (pause + 1))) return;
      if (pause > 0 && pause < maxSlots) pausenNach[pause - 1] = true;
      pauseneintraege.add(x);
      if (!pausenzeiten.some((a) => a.datum === tag.datum && a.von === x.beginn && a.bis === x.ende &&
          a.ort === (x.raum || "") && !!a.faelltAus === !!x.faelltAus))
        pausenzeiten.push({ datum: tag.datum, von: x.beginn, bis: x.ende, ort: x.raum || "", pause, faelltAus: x.faelltAus });
    });
  });
  const freieTage = Array.from({ length: 5 }, (_, tag) => {
    const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
    return SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum);
  });
  const aufsichtAnhaengen = (cell, aufsicht, datum) => {
    const karte = document.createElement("div");
    karte.className = "jp-stundenkarte" + (datum < jpHeute() ? " jp-vergangen" : "");
    jpKarteFarbeSetzen(karte, "#fdf1c9");
    const titel = document.createElement("strong"); titel.textContent = aufsicht.faelltAus ? "Aufsicht entfällt" : "Aufsicht";
    const details = document.createElement("span"); details.className = "jp-material";
    details.textContent = aufsicht.von + "–" + aufsicht.bis + (aufsicht.ort ? " · " + aufsicht.ort : "");
    karte.append(titel, details); cell.appendChild(karte);
  };
  const randAufsichten = (vorher) => {
    const gruppen = Array.from({ length: 5 }, (_, tag) => {
      const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
      const zeiten = wochenVersionen[tag]?.zeiten || jpPlan.zeiten;
      const grenze = vorher ? zeiten[0]?.von : SkriptJahresplanung.zeitfensterEnde(
        zeiten, zeiten.length - 1, wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45);
      return pausenzeiten.filter((x) => x.datum === datum &&
        (x.pause === (vorher ? 0 : maxSlots) ||
          (x.pause === undefined && grenze && (vorher ? x.bis <= grenze : x.von >= grenze))));
    });
    if (!gruppen.some((x) => x.length)) return;
    const row = tbody.insertRow(); row.className = "jp-pausenzeile";
    const head = document.createElement("th"); head.scope = "row";
    head.textContent = vorher ? "Vor Unterricht" : "Nach Unterricht"; row.appendChild(head);
    gruppen.forEach((gruppe, tag) => {
      const cell = row.insertCell();
      const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
      gruppe.forEach((aufsicht) => aufsichtAnhaengen(cell, aufsicht, datum));
    });
  };
  const ereigniszeile = document.getElementById("jp-stundenplan-ereignisse");
  ereigniszeile.innerHTML = "";
  const eckzelle = document.createElement("th");
  eckzelle.scope = "row";
  eckzelle.textContent = "Termine";
  ereigniszeile.appendChild(eckzelle);
  let hatEreignisse = false;
  freieTage.forEach((_, tag) => {
    const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
    const cell = ereigniszeile.insertCell();
    jpPlan.ereignisse.filter((x) => x.start <= datum && x.ende >= datum && !x.schulfrei && x.art !== "freier-tag")
      .forEach((ereignis) => {
        const label = document.createElement("span");
        label.className = "jp-ganztagsereignis" + (["notenstopp", "zeugnis"].includes(ereignis.art) ? " wichtig" : "");
        label.textContent = (ereignis.art === "notenstopp" ? "Notenstopp · " : ereignis.art === "zeugnis" ? "Zeugnisausgabe · " : "") + ereignis.titel;
        if (ereignis.stufe && ereignis.stufe !== "beide") label.textContent += " · " + (ereignis.stufe === "sek1" ? "Sek I" : "Sek II");
        cell.appendChild(label);
        hatEreignisse = true;
      });
    (tageDaten[tag]?.schultermine || []).forEach((termin) => {
      const label = document.createElement("span");
      label.className = "jp-ganztagsereignis jp-sp24-schultermin";
      label.textContent = "Stundenplan24 · " + termin;
      cell.appendChild(label);
      hatEreignisse = true;
    });
  });
  ereigniszeile.hidden = !hatEreignisse;
  randAufsichten(true);
  for (let nummer = 1; nummer <= maxSlots; nummer++) {
    const row = tbody.insertRow();
    const head = document.createElement("th");
    head.scope = "row";
    const standardZeit = standardZeiten[nummer - 1];
    head.textContent = nummer + ". Std.";
    if (standardZeit) {
      const zeit = document.createElement("small");
      zeit.textContent = standardZeit.von + "–" + SkriptJahresplanung.zeitfensterEnde(standardZeiten, nummer - 1, standardDauer);
      head.appendChild(zeit);
    }
    row.appendChild(head);
    for (let tag = 0; tag < 5; tag++) {
      const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
      if (freieTage[tag] && nummer > 1) continue;
      if (doppelFortsetzungen.has(datum + "|" + nummer)) continue;
      const cell = row.insertCell();
      if (freieTage[tag]) {
        cell.rowSpan = maxSlots + pausenNach.slice(0, -1).filter(Boolean).length;
        cell.classList.add("jp-stundenplan-frei");
        cell.textContent = jpTagesfreiText(datum);
        continue;
      }
      const zeit = (wochenVersionen[tag]?.zeiten || jpPlan.zeiten)[nummer - 1];
      if (zeit && (zeit.von !== standardZeit?.von ||
          SkriptJahresplanung.zeitfensterEnde(wochenVersionen[tag]?.zeiten || jpPlan.zeiten, nummer - 1,
            wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45) !==
          SkriptJahresplanung.zeitfensterEnde(standardZeiten, nummer - 1, standardDauer))) {
        const zeitText = document.createElement("small");
        zeitText.className = "jp-material";
        const dauer = wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45;
        zeitText.textContent = zeit.von + "–" + SkriptJahresplanung.zeitfensterEnde(wochenVersionen[tag]?.zeiten || jpPlan.zeiten, nummer - 1, dauer);
        cell.appendChild(zeitText);
      }
      const externePeriode = tageDaten[tag]?.perioden?.find((x) => x.stunde === nummer);
      if (externePeriode?.beginn && externePeriode?.ende &&
          !(tageDaten[tag]?.stunden || []).some((x) => x.stunde === nummer && !pauseneintraege.has(x))) {
        const lokaleZeit = zeit && [
          zeit.von,
          SkriptJahresplanung.zeitfensterEnde(wochenVersionen[tag]?.zeiten || jpPlan.zeiten, nummer - 1,
            wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45)
        ];
        if (!lokaleZeit || externePeriode.beginn !== lokaleZeit[0] || externePeriode.ende !== lokaleZeit[1]) {
          const zeitText = document.createElement("small");
          zeitText.className = "jp-material jp-sp24-zeit";
          zeitText.textContent = "Stundenplan24: " + externePeriode.beginn + "–" + externePeriode.ende;
          cell.appendChild(zeitText);
        }
      }
      const lesson = assignments.get(datum + "|" + nummer);
      const duty = supervision.get(datum + "|" + nummer);
      const frei = freieSlots.get(datum + "|" + nummer);
      const stundenSlot = unterrichtsSlots.get(datum + "|" + nummer) ||
        (lesson?.ausnahme?.flexiblesZiel && !lesson.konflikt ? lesson.slot : null);
      const aktuellerSlot = stundenSlot || frei;
      const externeStunden = (tageDaten[tag]?.stunden || []).filter((x) =>
        !pauseneintraege.has(x) && (x.stunde === nummer || (aktuellerSlot?.modus === "doppel" && x.stunde === nummer + 1)));
      const passendeExterne = externeStunden.filter((x) => {
        const ursprung = lesson?.ausnahme?.flexiblesZiel && (x.verlegungen || []).find((v) =>
          ["statt", "verlegt von"].includes(v.art) && v.datum === lesson.basisDatum &&
          v.stunde === lesson.basisSlot?.slot);
        const treffer = SkriptJahresplanung.stundenplan24GruppenTreffer(
          jpPlan, klassen, x, datum, externeStunden, ursprung);
        return stundenSlot && treffer.length === 1 && treffer[0].id === stundenSlot.id &&
          !externeStunden.some((anderer) => anderer !== x && anderer.stunde === x.stunde &&
            !SkriptJahresplanung.stundenplan24GleicheGruppe(anderer, x) &&
            SkriptJahresplanung.stundenplan24SlotTreffer(jpPlan, klassen, anderer, datum)
              .some((slot) => slot.id === stundenSlot.id));
      });
      if (aktuellerSlot?.modus === "doppel") cell.rowSpan = pausenNach[nummer - 1] ? 3 : 2;
      const stufe = stundenSlot ? (klassen.find((x) => x.id === stundenSlot.klasseId)?.stufe || "sek1") : null;
      if (stundenSlot && SkriptJahresplanung.unterrichtsfrei(jpPlan, jpFerien, datum, stufe)) {
        cell.textContent = jpTagesfreiText(datum, stufe);
        continue;
      }
      const karte = document.createElement("div");
      karte.className = "jp-stundenkarte" + (datum < jpHeute() ? " jp-vergangen" : "");
      if (lesson?.leistungsbewertung) karte.className += " jp-leistungsbewertung";
      const externeDetailsAnhaengen = () => {
        if (!passendeExterne.length) return;
        const infos = [];
        passendeExterne.forEach((eintrag) => {
          const text = [
            eintrag.faelltAus && "Ausfall · prüfen",
            eintrag.beginn && eintrag.ende && eintrag.beginn + "–" + eintrag.ende,
            eintrag.raum && "Raum " + eintrag.raum,
            eintrag.fachGeaendert && eintrag.fach && "Fach " + eintrag.fach,
            eintrag.lehrerGeaendert && eintrag.lehrer && "Lehrkraft " + eintrag.lehrer,
            eintrag.info
          ].filter(Boolean).join(" · ");
          if (text && !infos.includes(text)) infos.push(text);
        });
        const gruppenKlassen = [...new Set(passendeExterne.map((x) => x.klasse).filter(Boolean))];
        if (gruppenKlassen.length > 1) infos.push("Klassen " + gruppenKlassen.join(", "));
        if (infos.length) {
          const info = document.createElement("span"); info.className = "jp-material jp-sp24-zeit";
          info.textContent = infos.join(" | "); karte.appendChild(info);
        }
      };
      if (lesson) {
        const klasse = klassen.find((x) => x.id === lesson.klasseId);
        const fach = klasse && klasse.faecher.find((x) => x.id === lesson.fachId);
        jpKarteFarbeSetzen(karte, fach?.farbe || "#dbe5f4");
        const name = document.createElement("strong");
        name.textContent = (fach?.name || "Fach") + " · " + (lesson.klasseName || "");
        const detail = document.createElement("span");
        detail.className = "jp-material";
        detail.textContent = lesson.thema + (lesson.material ? " · " + lesson.material : "") +
          (lesson.slot.ort && !passendeExterne.some((x) => x.raum) ? " · Raum " + lesson.slot.ort : "");
        karte.appendChild(name);
        if (lesson.sequenzTitel) {
          const sequenz = document.createElement("span");
          sequenz.className = "jp-material";
          sequenz.textContent = lesson.sequenzTitel;
          karte.appendChild(sequenz);
        }
        if (lesson.leistungsbewertung) {
          const leistung = document.createElement("strong");
          leistung.className = "jp-leistung-text";
          leistung.textContent = "Leistungsbewertung · " + lesson.leistungsbewertung.bezeichnung;
          karte.appendChild(leistung);
        }
        externeDetailsAnhaengen();
        karte.appendChild(detail);
        if (lesson.stundenmodus === "doppel") {
          const doppel = document.createElement("span"); doppel.className = "jp-doppel"; doppel.textContent = "Doppelstunde"; karte.appendChild(doppel);
        }
        (lesson.tags || []).forEach((tagWert) => { const tagEl = document.createElement("span"); tagEl.className = "jp-tag"; tagEl.textContent = tagWert; karte.append(" ", tagEl); });
      } else if (duty) {
        jpKarteFarbeSetzen(karte, "#fdf1c9");
        const title = document.createElement("strong"); title.textContent = "Aufsicht";
        const detail = document.createElement("span"); detail.className = "jp-material"; detail.textContent = duty.ort;
        karte.append(title, detail);
      } else if (frei) {
        jpKarteFarbeSetzen(karte, "#e5e7eb");
        const title = document.createElement("strong"); title.textContent = frei.name;
        const detail = document.createElement("span"); detail.className = "jp-material"; detail.textContent = frei.ort || "";
        karte.append(title, detail);
      } else if (stundenSlot) {
        const klasse = klassen.find((x) => x.id === stundenSlot.klasseId);
        const fach = klasse && klasse.faecher.find((x) => x.id === stundenSlot.fachId);
        jpKarteFarbeSetzen(karte, fach?.farbe || "#dbe5f4");
        const fachName = document.createElement("strong");
        fachName.textContent = (fach?.name || "Fach") + " · " + (klasse?.name || "");
        const detail = document.createElement("span");
        detail.className = "jp-material";
        const ausgefallen = jpBerechneterPlan.ausfaelle.find((x) =>
          x.datum === datum && x.slot.slot === nummer && x.klasseId === stundenSlot.klasseId && x.fachId === stundenSlot.fachId);
        const verlegt = jpBerechneterPlan.stunden.find((x) => x.ausnahme?.flexiblesZiel && !x.konflikt &&
          x.basisDatum === datum && x.basisSlot?.slot === nummer &&
          x.klasseId === stundenSlot.klasseId && x.fachId === stundenSlot.fachId);
        detail.textContent = (ausgefallen ? "Ausfall · Sequenzstunde wird weitergeschoben" :
          verlegt ? "Verlegt auf " + jpDatumDeutsch(verlegt.datum) + " · " + verlegt.slot.slot + ". Std." :
          jpBerechneterPlan.stunden.some((x) => x.klasseId === stundenSlot.klasseId && x.fachId === stundenSlot.fachId && !x.datum)
            ? "Sequenzstunde noch nicht terminiert" : "Keine Sequenzstunde zugeordnet") +
          (stundenSlot.ort && !passendeExterne.some((x) => x.raum) ? " · Raum " + stundenSlot.ort : "");
        karte.appendChild(fachName);
        externeDetailsAnhaengen();
        karte.appendChild(detail);
      } else {
        const canceled = jpBerechneterPlan.ausfaelle.find((x) => x.datum === datum && x.slot.slot === nummer);
        if (canceled || !externeStunden.length)
          cell.append(document.createTextNode(canceled ? "Ausfall · Sequenz wird verschoben" : "—"));
      }
      if (karte.childNodes.length) {
        if (!passendeExterne.length && (aktuellerSlot?.von || aktuellerSlot?.modus === "doppel")) {
          const zeitraum = SkriptJahresplanung.slotZeitraum(aktuellerSlot, wochenVersionen[tag]?.zeiten || jpPlan.zeiten,
            wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45, wochenVersionen[tag]?.doppelOhnePause === true);
          if (zeitraum) {
            const text = document.createElement("span"); text.className = "jp-material";
            text.textContent = zeitraum.von + "–" + zeitraum.bis; karte.appendChild(text);
          }
        }
        if (stundenSlot) {
          karte.setAttribute("role", "button");
          karte.setAttribute("tabindex", "0");
          karte.setAttribute("aria-label", jpSlotText(stundenSlot) + " in Jahresverlaufsplanung öffnen");
          karte.addEventListener("click", () => jpUnterrichtOeffnen(stundenSlot, lesson));
          karte.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); jpUnterrichtOeffnen(stundenSlot, lesson); }
          });
        }
        cell.appendChild(karte);
      }
      const nichtZuordnete = externeStunden.filter((x) => !passendeExterne.includes(x));
      nichtZuordnete.filter((eintrag, index) => !nichtZuordnete.slice(0, index)
        .some((anderer) => SkriptJahresplanung.stundenplan24GleicheGruppe(anderer, eintrag))).forEach((externeStunde) => {
        const gruppe = nichtZuordnete.filter((x) =>
          x === externeStunde || SkriptJahresplanung.stundenplan24GleicheGruppe(x, externeStunde));
        const gruppenKlassen = [...new Set(gruppe.map((x) => x.klasse).filter(Boolean))];
        const externeKarte = document.createElement("div");
        externeKarte.className = "jp-stundenkarte jp-sp24-stundenkarte" + (externeStunde.geaendert ? " geaendert" : "") +
          (datum < jpHeute() ? " jp-vergangen" : "");
        const titel = document.createElement("strong");
        titel.textContent = (externeStunde.faelltAus ? "Ausfall" : externeStunde.fach || "Stunde") +
          " · " + gruppenKlassen.join(", ") + (externeStunde.kurs ? " · Kurs " + externeStunde.kurs : "");
        const details = document.createElement("span");
        details.className = "jp-material";
        details.textContent = [
          externeStunde.beginn && externeStunde.ende && externeStunde.beginn + "–" + externeStunde.ende,
          externeStunde.lehrer && "Lehrkraft " + externeStunde.lehrer,
          externeStunde.raum && "Raum " + externeStunde.raum,
          externeStunde.nr && "Nr " + externeStunde.nr,
          externeStunde.info
        ].filter(Boolean).join(" · ");
        externeKarte.append(titel, details);
        if (externeStunde.klasse && externeStunde.fach && !externeStunde.faelltAus) {
          const zuordnen = document.createElement("button");
          zuordnen.type = "button";
          zuordnen.className = "btn";
          zuordnen.textContent = "Zuordnung prüfen";
          zuordnen.addEventListener("click", () => jpStundenplan24ZuordnungOeffnen(externeStunde));
          externeKarte.appendChild(zuordnen);
        }
        cell.appendChild(externeKarte);
      });
    }
    if (nummer < maxSlots) {
      const pausen = [];
      for (let tag = 0; tag < 5; tag++) {
        const zeiten = wochenVersionen[tag]?.zeiten || jpPlan.zeiten;
        const dauer = wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45;
        const ende = SkriptJahresplanung.zeitfensterEnde(zeiten, nummer - 1, dauer);
        const naechsterStart = zeiten[nummer]?.von;
        const externePause = tageDaten[tag]?.pausen?.find((pause) => pause.nachStunde === nummer);
        pausen.push(externePause ? externePause.beginn + "–" + externePause.ende
          : ende && naechsterStart && ende < naechsterStart ? ende + "–" + naechsterStart : "");
      }
      if (pausenNach[nummer - 1]) {
        const pause = tbody.insertRow();
        pause.className = "jp-pausenzeile";
        const pauseTitel = document.createElement("th");
        pauseTitel.scope = "row";
        const standardEnde = SkriptJahresplanung.zeitfensterEnde(standardZeiten, nummer - 1, standardDauer);
        const standardPause = standardEnde && standardZeiten[nummer]?.von && standardEnde < standardZeiten[nummer].von
          ? standardEnde + "–" + standardZeiten[nummer].von : "";
        pauseTitel.textContent = "Pause";
        if (standardPause) {
          const zeit = document.createElement("small");
          zeit.textContent = standardPause;
          pauseTitel.appendChild(zeit);
        }
        pause.appendChild(pauseTitel);
        pausen.forEach((zeit, tag) => {
          const datum = new Date(start.getTime() + tag * 86400000).toISOString().slice(0, 10);
          if (freieTage[tag]) return;
          if (doppelFortsetzungen.has(datum + "|" + (nummer + 1))) return;
          const cell = pause.insertCell();
          if (zeit !== standardPause || tageDaten[tag]?.pausen?.some((pause) => pause.nachStunde === nummer))
            cell.textContent = zeit;
          const zeiten = wochenVersionen[tag]?.zeiten || jpPlan.zeiten;
          const externePause = tageDaten[tag]?.pausen?.find((x) => x.nachStunde === nummer);
          const lokalesEnde = SkriptJahresplanung.zeitfensterEnde(
            zeiten, nummer - 1, wochenVersionen[tag]?.dauerMinuten || jpPlan.dauerMinuten || 45);
          pausenzeiten.filter((x) => x.datum === datum && (x.pause === nummer ||
            (x.pause === undefined && (
              (lokalesEnde && zeiten[nummer]?.von && x.von >= lokalesEnde && x.bis <= zeiten[nummer].von) ||
              (externePause && x.von >= externePause.beginn && x.bis <= externePause.ende)))))
            .forEach((aufsicht) => aufsichtAnhaengen(cell, aufsicht, datum));
        });
      }
      randAufsichten(false);
    }
  }
  const versionen = document.getElementById("jp-versionen");
  versionen.innerHTML = "<strong>Stundenplan-Versionen</strong>";
  jpPlan.versionen.slice().sort((a, b) => a.abDatum.localeCompare(b.abDatum)).forEach((version) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "btn";
    button.textContent = (version.name ? version.name + " · " : "") + "ab " + version.abDatum;
    button.addEventListener("click", () => jpVersionAnzeigen(version.abDatum));
    versionen.append(" ", button);
  });
  document.getElementById("jp-stundenplan-hinweis").textContent = jpBerechneterPlan.konflikte.length
    ? jpBerechneterPlan.konflikte.length + " Planungsproblem(e) prüfen."
    : !jpPlan.versionen.length ? "Noch kein Stundenplan gespeichert."
    : !(jpPlan.kalenderVersionen || []).length ? "Ferienkalender nicht geladen."
    : "";
  jpSequenzRendern();
  jpEreignisseRendern();
}
function jpRendern() { jpStundenplanRendern(); }
function jpKarteFarbeSetzen(karte, farbe) {
  karte.style.backgroundColor = farbe;
  const hex = /^#([0-9a-f]{6})$/i.exec(farbe || "");
  if (!hex) { karte.style.color = "#111"; return; }
  const rgb = hex[1].match(/../g).map((teil) => parseInt(teil, 16) / 255).map((wert) =>
    wert <= 0.04045 ? wert / 12.92 : ((wert + 0.055) / 1.055) ** 2.4);
  karte.style.color = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] > 0.42 ? "#111" : "#fff";
}
function jpPlanSlots() { return jpPlanEntwurf ? jpPlanEntwurf.slots : []; }
function jpErsteSchulwoche() {
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  if (!bereich) return "";
  const sommerferienMontag = SkriptJahresplanung.ersterMontagNachSommerferien(jpFerien, aktivesSchuljahr);
  if (sommerferienMontag) return sommerferienMontag;
  for (let datum = bereich.start; datum <= bereich.ende; datum = SkriptJahresplanung.datumPlus(datum, 1)) {
    const tag = new Date(datum + "T00:00:00Z").getUTCDay();
    if (tag && tag !== 6 && !jpFerien.some((x) =>
      (x.art === "ferien" || x.art === "feiertag") && x.start <= datum && x.ende >= datum)) return datum;
  }
  return bereich.start;
}
function jpSlotInEditorWoche(slot) {
  return !slot.woche || slot.woche === "beide" || slot.woche === document.getElementById("jp-editor-woche").value;
}
async function jpZeitenOeffnen(zeitdialog = false) {
  if (jpGeladenesSchuljahr !== aktivesSchuljahr) {
    try { await jpPlanLaden(); }
    catch (e) { hinweis("Stundenplan konnte nicht geladen werden: " + e.message); return; }
  }
  if (!jpPlan.zeiten.length) jpPlan.zeiten = jpPlanLeer().zeiten;
  const heute = jpHeute();
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  if (!bereich || (heute > bereich.ende && jpPlan.versionen.length)) { hinweis("Ein vergangenes Schuljahr kann nur eingesehen werden."); return; }
  const wirksam = jpPlan.versionen.filter((x) => x.abDatum <= heute).sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
  const wirksameZeiten = wirksam?.zeiten || jpPlan.zeiten;
  jpPlanEntwurf = {
    abDatum: !jpPlan.versionen.length ? bereich.start : heute >= bereich.start && heute <= bereich.ende ? heute : bereich.start,
    slots: JSON.parse(JSON.stringify(wirksam?.slots || [])),
    zeiten: JSON.parse(JSON.stringify(wirksameZeiten.map((zeit) => ({ von: zeit.von })))),
    dauerMinuten: wirksam?.dauerMinuten || jpPlan.dauerMinuten || 45
  };
  document.getElementById("jp-plan-abdatum").value = jpPlanEntwurf.abDatum;
  document.getElementById("jp-a-woche-start").value = jpPlan.aWocheStart || jpErsteSchulwoche();
  document.getElementById("jp-editor-woche").value = "A";
  document.getElementById("jp-plan-name").value = wirksam?.abDatum === jpPlanEntwurf.abDatum ? wirksam.name || "" : "";
  jpEditorAuswahl = null;
  jpPaletteRendern();
  jpPlanSlotsRendern();
  document.getElementById("jp-zeiten-overlay").classList.add("open");
  if (zeitdialog) jpZeitdialogOeffnen();
}
function jpZeitenSchliessen() {
  document.getElementById("jp-zeiten-overlay").classList.remove("open");
  jpPlanEntwurf = null;
}
function jpPlanDatumGeaendert() {
  if (!jpPlanEntwurf) return;
  if (!jpPlan.versionen.length) {
    jpPlanEntwurf.abDatum = document.getElementById("jp-plan-abdatum").value;
    return;
  }
  if (!confirm("Der Entwurf wird durch die zu diesem Datum gültige Version ersetzt. Fortfahren?")) {
    document.getElementById("jp-plan-abdatum").value = jpPlanEntwurf.abDatum;
    return;
  }
  jpPlanEntwurf.abDatum = document.getElementById("jp-plan-abdatum").value;
  const version = jpPlanVersion(document.getElementById("jp-plan-abdatum").value);
  document.getElementById("jp-plan-name").value = version?.abDatum === jpPlanEntwurf.abDatum ? version.name || "" : "";
  jpPlanEntwurf.slots = JSON.parse(JSON.stringify(version?.slots || []));
  const zeiten = version?.zeiten || jpPlan.zeiten;
  jpPlanEntwurf.zeiten = JSON.parse(JSON.stringify(zeiten.map((zeit) => ({ von: zeit.von }))));
  jpPlanEntwurf.dauerMinuten = version?.dauerMinuten || jpPlan.dauerMinuten || 45;
  jpPlanSlotsRendern();
}
function jpZeitdialogOeffnen() {
  jpZeitenEntwurf = JSON.parse(JSON.stringify(jpPlanEntwurf.zeiten));
  document.getElementById("jp-zeitdialog-fehler").textContent = "";
  const auswahl = document.getElementById("jp-stundenanzahl");
  auswahl.innerHTML = Array.from({ length: 12 }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + "</option>").join("");
  auswahl.value = String(jpZeitenEntwurf.length || 6);
  document.getElementById("jp-stundendauer").value = String(jpPlanEntwurf.dauerMinuten);
  jpZeitenRendern();
  document.getElementById("jp-zeitdialog").classList.add("open");
}
function jpZeitdialogSchliessen() { document.getElementById("jp-zeitdialog").classList.remove("open"); jpZeitenEntwurf = null; }
function jpZeitenRendern() {
  if (!jpZeitenEntwurf) return;
  const anzahl = Number(document.getElementById("jp-stundenanzahl").value || 6);
  const tbody = document.getElementById("jp-zeiten-zeilen");
  tbody.innerHTML = "";
  while (jpZeitenEntwurf.length < anzahl) jpZeitenEntwurf.push({ von: "" });
  jpZeitenEntwurf.length = anzahl;
  jpZeitenEntwurf.forEach((zeit, index) => {
    const row = tbody.insertRow();
    row.insertCell().textContent = String(index + 1);
    const cell = row.insertCell();
    const input = document.createElement("input"); input.type = "time"; input.value = zeit.von || "";
    input.setAttribute("aria-label", (index + 1) + ". Stunde Beginn");
    input.addEventListener("change", () => { jpZeitenEntwurf[index] = { von: input.value }; });
    cell.appendChild(input);
    const ende = document.createElement("span");
    ende.className = "jp-zeitende";
    ende.textContent = "bis " + SkriptJahresplanung.zeitfensterEnde(jpZeitenEntwurf, index, Number(document.getElementById("jp-stundendauer").value || 45));
    cell.append(" ", ende);
  });
}
function jpZeitdialogUebernehmen() {
  const dauerMinuten = Number(document.getElementById("jp-stundendauer").value);
  const fehler = SkriptJahresplanung.planValidieren({
    aWocheStart: document.getElementById("jp-a-woche-start").value,
    zeiten: jpZeitenEntwurf, dauerMinuten, versionen: [{ abDatum: document.getElementById("jp-plan-abdatum").value, doppelOhnePause: true,
      slots: jpPlanEntwurf.slots, zeiten: jpZeitenEntwurf, dauerMinuten }],
    ausnahmen: [], ereignisse: []
  }, aktivesSchuljahr);
  if (fehler.length) { document.getElementById("jp-zeitdialog-fehler").textContent = fehler[0]; return; }
  jpPlanEntwurf.zeiten = jpZeitenEntwurf;
  jpPlanEntwurf.dauerMinuten = dauerMinuten;
  jpZeitdialogSchliessen();
  jpPlanSlotsRendern();
}
function jpSlotText(slot) {
  if (slot.art === "aufsicht") return "Aufsicht · " + (slot.ort || "");
  if (slot.art === "frei") return slot.name || "Freie Stunde";
  return jpFachName(slot.klasseId, slot.fachId) + " · " + (klassen.find((k) => k.id === slot.klasseId)?.name || "Klasse");
}
function jpPaletteRendern() {
  const palette = document.getElementById("jp-editor-palette");
  palette.innerHTML = "";
  const optionen = [];
  klassen.filter((k) => k.schuljahr === aktivesSchuljahr).forEach((klasse) =>
    (klasse.faecher || []).forEach((fach) => optionen.push({ art: "unterricht", klasseId: klasse.id, fachId: fach.id })));
  optionen.push({ art: "frei", name: "Freie Stunde" }, { art: "aufsicht", ort: "" });
  optionen.forEach((option) => {
    const knopf = document.createElement("button");
    knopf.type = "button"; knopf.className = "btn"; knopf.draggable = true;
    knopf.textContent = option.art === "aufsicht" ? "Aufsicht" : jpSlotText(option);
    if (option.art === "unterricht") {
      const fach = klassen.find((k) => k.id === option.klasseId)?.faecher?.find((f) => f.id === option.fachId);
      if (fach?.farbe) jpKarteFarbeSetzen(knopf, fach.farbe);
    }
    knopf.addEventListener("click", () => {
      jpEditorAuswahl = option;
      palette.querySelectorAll("button").forEach((b) => b.classList.remove("aktiv"));
      knopf.classList.add("aktiv");
    });
    knopf.addEventListener("dragstart", (event) => {
      jpEditorAuswahl = option;
      event.dataTransfer.setData("text/plain", "stundenplan");
      event.dataTransfer.effectAllowed = "copy";
    });
    palette.appendChild(knopf);
  });
}
function jpPlanSlotsRendern() {
  const tbody = document.getElementById("jp-editor-wochenplan");
  tbody.innerHTML = "";
  const ersteZeit = jpPlanEntwurf.zeiten[0]?.von;
  if (ersteZeit && ersteZeit > "00:00") jpEditorPauseRendern(tbody, "Vor Unterricht", "00:00", ersteZeit, true);
  jpPlanEntwurf.zeiten.forEach((zeit, index) => {
    const row = tbody.insertRow();
    const th = document.createElement("th"); th.scope = "row";
    const ende = SkriptJahresplanung.zeitfensterEnde(jpPlanEntwurf.zeiten, index, jpPlanEntwurf.dauerMinuten);
    th.textContent = (index + 1) + ". Std. " + zeit.von + "–" + ende;
    row.appendChild(th);
    for (let tag = 1; tag <= 5; tag++) {
      const zelle = row.insertCell();
      const slot = jpPlanEntwurf.slots.find((s) => jpSlotInEditorWoche(s) && s.tag === tag && s.slot > 0 &&
        (s.slot === index + 1 || (s.modus === "doppel" && s.slot + 1 === index + 1)));
      const knopf = document.createElement("button"); knopf.type = "button"; knopf.className = "btn";
      knopf.textContent = slot ? jpSlotText(slot) + (slot.modus === "doppel" ? " · Doppelstunde" : "") : "+";
      knopf.setAttribute("aria-label", jpTagNamen[tag] + ", " + (index + 1) + ". Stunde: " + (slot ? jpSlotText(slot) : "Eintrag hinzufügen"));
      if (slot) {
        const fach = klassen.find((k) => k.id === slot.klasseId)?.faecher?.find((f) => f.id === slot.fachId);
        if (fach?.farbe) {
          knopf.style.backgroundColor = fach.farbe;
          jpKarteFarbeSetzen(knopf, fach.farbe);
        }
        knopf.draggable = true;
        knopf.addEventListener("dragstart", (event) => {
          jpEditorAuswahl = { ...slot, verschieben: true };
          event.dataTransfer.setData("text/plain", "stundenplan");
          event.dataTransfer.effectAllowed = "move";
        });
      }
      knopf.addEventListener("click", () => slot ? jpSlotOeffnen(slot) : jpEditorPlatzieren(tag, index + 1));
      zelle.addEventListener("dragover", (event) => { if (jpEditorAuswahl) { event.preventDefault(); zelle.classList.add("jp-editor-drop"); } });
      zelle.addEventListener("dragleave", () => zelle.classList.remove("jp-editor-drop"));
      zelle.addEventListener("drop", (event) => {
        event.preventDefault(); zelle.classList.remove("jp-editor-drop");
        jpEditorPlatzieren(tag, index + 1);
      });
      zelle.appendChild(knopf);
    }
    const naechste = jpPlanEntwurf.zeiten[index + 1];
    if (naechste?.von && ende && ende < naechste.von) {
      jpEditorPauseRendern(tbody, "Pause · " + ende + "–" + naechste.von, ende, naechste.von);
    }
  });
  const ende = SkriptJahresplanung.zeitfensterEnde(jpPlanEntwurf.zeiten, jpPlanEntwurf.zeiten.length - 1, jpPlanEntwurf.dauerMinuten);
  if (ende && ende < "23:59") jpEditorPauseRendern(tbody, "Nach Unterricht", ende, "23:59");
}
function jpEditorPauseRendern(tbody, titel, von, bis, vorUnterricht = false) {
  const row = tbody.insertRow();
  row.className = "jp-pausenzeile";
  const head = document.createElement("th");
  head.scope = "row";
  head.textContent = titel;
  row.appendChild(head);
  for (let tag = 1; tag <= 5; tag++) {
    const zelle = row.insertCell();
    const eintraege = jpPlanEntwurf.slots.filter((slot) =>
      jpSlotInEditorWoche(slot) && slot.art === "aufsicht" && slot.slot === 0 && slot.tag === tag && slot.von >= von && slot.von < bis);
    eintraege.forEach((slot) => {
      const knopf = document.createElement("button");
      knopf.type = "button"; knopf.className = "btn";
      knopf.textContent = slot.von + "–" + slot.bis + " · " + slot.ort;
      knopf.draggable = true;
      knopf.addEventListener("click", () => jpSlotOeffnen(slot));
      knopf.addEventListener("dragstart", (event) => {
        jpEditorAuswahl = { ...slot, verschieben: true };
        event.dataTransfer.setData("text/plain", "stundenplan");
        event.dataTransfer.effectAllowed = "move";
      });
      zelle.appendChild(knopf);
    });
    const platzieren = () => {
      if (!jpEditorAuswahl || jpEditorAuswahl.art !== "aufsicht") {
        hinweis("Für Pausenslots bitte eine Aufsicht auswählen.");
        return;
      }
      const start = vorUnterricht ? bis : von;
      const minuten = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
      const zeit = (wert) => String(Math.floor(wert / 60)).padStart(2, "0") + ":" + String(wert % 60).padStart(2, "0");
      const bestehend = jpEditorAuswahl.verschieben && jpPlanEntwurf.slots.find((x) => x.id === jpEditorAuswahl.id);
      const aufsicht = { ...(bestehend || jpEditorAuswahl), id: bestehend?.id || jpId(), art: "aufsicht",
        modus: "einzel", slot: 0, tag, von: vorUnterricht ? zeit(Math.max(0, minuten - 15)) : von,
        bis: vorUnterricht ? bis : zeit(Math.min(minuten + 15, Number(bis.slice(0, 2)) * 60 + Number(bis.slice(3)))) };
      jpSlotOeffnen(aufsicht, tag, 0, !!bestehend);
    };
    const plus = document.createElement("button");
    plus.type = "button"; plus.className = "btn"; plus.textContent = "+";
    plus.setAttribute("aria-label", jpTagNamen[tag] + ", " + titel + ": Aufsicht hinzufügen");
    plus.addEventListener("click", platzieren);
    zelle.addEventListener("dragover", (event) => {
      if (jpEditorAuswahl?.art === "aufsicht") { event.preventDefault(); zelle.classList.add("jp-editor-drop"); }
    });
    zelle.addEventListener("dragleave", () => zelle.classList.remove("jp-editor-drop"));
    zelle.addEventListener("drop", (event) => {
      event.preventDefault(); zelle.classList.remove("jp-editor-drop"); platzieren();
    });
    zelle.appendChild(plus);
  }
}
function jpEditorPlatzieren(tag, nummer) {
  if (!jpEditorAuswahl) { hinweis("Bitte zuerst ein Fach oder einen Eintrag rechts auswählen."); return; }
  const auswahl = jpEditorAuswahl;
  const vorhandener = auswahl.verschieben ? jpPlanEntwurf.slots.find((s) => s.id === auswahl.id) : null;
  jpSlotOeffnen(vorhandener || { ...auswahl, id: jpId(), modus: "einzel" }, tag, nummer, !!vorhandener);
}
function jpSlotOeffnen(slot, tag = slot.tag, nummer = slot.slot, verschieben = false) {
  jpSlotEntwurf = { ...slot, tag, slot: nummer };
  const vorhanden = jpPlanEntwurf.slots.some((s) => s.id === slot.id);
  const pause = slot.art === "aufsicht" && nummer === 0;
  const fach = slot.art === "unterricht" ? klassen.find((k) => k.id === slot.klasseId)?.faecher?.find((f) => f.id === slot.fachId) : null;
  document.getElementById("jp-slot-zuordnung").textContent = slot.art === "unterricht" ? jpSlotText(slot) : slot.art === "frei" ? "Freie Stunde ohne Klassenzuordnung" : "Aufsicht";
  document.getElementById("jp-slot-tag").value = String(tag);
  const nummerWahl = document.getElementById("jp-slot-nummer");
  nummerWahl.innerHTML = jpPlanEntwurf.zeiten.map((_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + ". Stunde</option>").join("");
  nummerWahl.value = String(nummer || 1);
  document.getElementById("jp-slot-name").value = slot.name || "";
  document.getElementById("jp-slot-modus").value = slot.modus || "einzel";
  document.getElementById("jp-slot-woche").value = slot.woche || "beide";
  document.getElementById("jp-slot-ort").value = slot.ort || "";
  document.getElementById("jp-slot-stundenplan24-nr").value = slot.stundenplan24Nr || "";
  document.getElementById("jp-slot-farbe").value = fach?.farbe || "#dbe5f4";
  document.getElementById("jp-slot-start").value = pause ? "" : slot.von || "";
  document.getElementById("jp-slot-von").value = slot.von || "";
  document.getElementById("jp-slot-bis").value = slot.bis || "";
  for (const id of ["jp-slot-nummer", "jp-slot-nummer-label"]) document.getElementById(id).hidden = pause;
  for (const id of ["jp-slot-von", "jp-slot-von-label", "jp-slot-bis", "jp-slot-bis-label"]) document.getElementById(id).hidden = !pause;
  for (const id of ["jp-slot-start", "jp-slot-start-label"]) document.getElementById(id).hidden = pause;
  for (const id of ["jp-slot-name", "jp-slot-name-label"]) document.getElementById(id).hidden = slot.art !== "frei";
  for (const id of ["jp-slot-farbe", "jp-slot-farbe-label"]) document.getElementById(id).hidden = slot.art !== "unterricht";
  for (const id of ["jp-slot-stundenplan24-nr", "jp-slot-stundenplan24-nr-label"])
    document.getElementById(id).hidden = slot.art !== "unterricht";
  for (const id of ["jp-slot-modus", "jp-slot-modus-label"]) document.getElementById(id).hidden = slot.art === "aufsicht";
  document.getElementById("jp-slot-loeschen").hidden = !vorhanden || verschieben;
  document.getElementById("jp-slot-fehler").textContent = "";
  document.getElementById("jp-slot-overlay").classList.add("open");
}
function jpSlotSchliessen() { document.getElementById("jp-slot-overlay").classList.remove("open"); jpSlotEntwurf = null; }
function jpSlotUebernehmen() {
  if (jpSlotEntwurf.art === "frei" && !jpKlassenfrageAusstehend &&
      confirm("Diese Stunde ist keiner Klasse oder keinem Kurs zugeordnet. Möchtest du jetzt eine Klasse/einen Kurs ohne Schülerimport anlegen?")) {
    jpKlassenfrageAusstehend = true;
    document.getElementById("jp-klasse-neu-name").value = "";
    document.getElementById("jp-klasse-neu-fach").value = "";
    document.getElementById("jp-klasse-neu-overlay").classList.add("open");
    document.getElementById("jp-klasse-neu-name").focus();
    return;
  }
  const slot = { ...jpSlotEntwurf, tag: Number(document.getElementById("jp-slot-tag").value),
    ort: document.getElementById("jp-slot-ort").value.trim(), woche: document.getElementById("jp-slot-woche").value };
  const stundenplan24Nr = document.getElementById("jp-slot-stundenplan24-nr").value.trim();
  if (slot.art === "unterricht" && stundenplan24Nr) slot.stundenplan24Nr = stundenplan24Nr;
  else delete slot.stundenplan24Nr;
  delete slot.verschieben;
  if (slot.slot === 0 && slot.art === "aufsicht") {
    slot.von = document.getElementById("jp-slot-von").value;
    slot.bis = document.getElementById("jp-slot-bis").value;
  } else {
    slot.slot = Number(document.getElementById("jp-slot-nummer").value);
    slot.modus = slot.art === "aufsicht" ? "einzel" : document.getElementById("jp-slot-modus").value;
    slot.von = document.getElementById("jp-slot-start").value;
    if (!slot.von) delete slot.von;
    delete slot.bis;
  }
  if (slot.art === "frei") slot.name = document.getElementById("jp-slot-name").value.trim();
  const slots = jpPlanEntwurf.slots.filter((x) => x.id !== slot.id).concat(slot);
  const fehler = SkriptJahresplanung.planValidieren({
    aWocheStart: document.getElementById("jp-a-woche-start").value,
    zeiten: jpPlanEntwurf.zeiten,
    dauerMinuten: jpPlanEntwurf.dauerMinuten,
    versionen: [{ abDatum: document.getElementById("jp-plan-abdatum").value, doppelOhnePause: true, slots,
      zeiten: jpPlanEntwurf.zeiten, dauerMinuten: jpPlanEntwurf.dauerMinuten }],
    ausnahmen: [], ereignisse: []
  }, aktivesSchuljahr);
  if (fehler.length) { document.getElementById("jp-slot-fehler").textContent = fehler[0]; return; }
  if (slot.art === "unterricht") {
    const fach = klassen.find((k) => k.id === slot.klasseId)?.faecher?.find((f) => f.id === slot.fachId);
    if (fach) fach.farbe = document.getElementById("jp-slot-farbe").value;
  }
  jpPlanEntwurf.slots = slots;
  if (slot.art === "unterricht") { speichern(); jpRendern(); }
  jpSlotSchliessen(); jpEditorAuswahl = null; jpPaletteRendern(); jpPlanSlotsRendern();
}
function jpKlasseNeuAbbrechen() {
  jpKlassenfrageAusstehend = false;
  document.getElementById("jp-klasse-neu-overlay").classList.remove("open");
}
function jpKlasseAusFreierStundeAnlegen(event) {
  event.preventDefault();
  const name = document.getElementById("jp-klasse-neu-name").value.trim();
  const typ = document.getElementById("jp-klasse-neu-typ").value;
  const fachName = document.getElementById("jp-klasse-neu-fach").value.trim();
  if (!name || !fachName || klassen.some((k) => k.name === name && k.schuljahr === aktivesSchuljahr)) {
    document.getElementById("jp-klasse-neu-fehler").textContent = "Bitte eindeutige Klasse/Kurs- und Fachnamen angeben.";
    return;
  }
  const fach = { id: jpId(), name: fachName, farbe: document.getElementById("jp-slot-farbe").value };
  const klasse = { id: jpId(), name, typ, stufe: typ === "kurs" ? "sek2" : "sek1",
    jahrgang: typeof jahrgangAusName === "function" ? jahrgangAusName(name) : "", schuljahr: aktivesSchuljahr,
    faecher: [fach], sequenzplaene: [{ id: jpId(), fachId: fach.id, titel: "Neue Sequenz", lernbereich: "", startDatum: jpHeute(), stunden: [] }], schueler: [] };
  klassen.push(klasse);
  klassen.sort((a, b) => a.name.localeCompare(b.name, "de"));
  const slot = { ...jpSlotEntwurf, art: "unterricht", klasseId: klasse.id, fachId: fach.id };
  delete slot.name;
  jpKlasseNeuAbbrechen();
  speichern();
  jpPaletteRendern();
  jpAuswahlenLaden();
  document.getElementById("jp-klasse-auswahl").value = klasse.id;
  jpAuswahlGeaendert();
  document.getElementById("jp-fach-auswahl").value = fach.id;
  jpFaecherNeuRendern();
  jpSlotEntwurf = slot;
  jpKlassenfrageAusstehend = false;
  document.getElementById("jp-slot-zuordnung").textContent = jpSlotText(slot);
  document.getElementById("jp-slot-farbe-label").hidden = false;
  document.getElementById("jp-slot-farbe").hidden = false;
  jpSlotUebernehmen();
}
function jpSlotLoeschen() {
  jpPlanEntwurf.slots = jpPlanEntwurf.slots.filter((s) => s.id !== jpSlotEntwurf.id);
  jpSlotSchliessen(); jpPlanSlotsRendern();
}
async function jpPlanVersionSpeichern() {
  const datum = document.getElementById("jp-plan-abdatum").value;
  if (!datum || (jpPlan.versionen.length && datum < jpHeute())) {
    hinweis("Nur der erste Stundenplan darf rückwirkend beginnen; spätere Änderungen gelten ab heute oder später."); return;
  }
  const aWocheStart = document.getElementById("jp-a-woche-start").value;
  if (jpPlan.aWocheStart && aWocheStart !== jpPlan.aWocheStart &&
      jpPlan.versionen.some((version) => version.abDatum < jpHeute() && version.slots.some((slot) => ["A", "B"].includes(slot.woche)))) {
    hinweis("Die erste A-Woche kann nicht geändert werden, weil bereits vergangene A-/B-Stundenpläne bestehen.");
    return;
  }
  const alterPlan = jpPlan;
  const neueVersion = {
    abDatum: datum,
    name: document.getElementById("jp-plan-name").value.trim(),
    doppelOhnePause: true,
    slots: JSON.parse(JSON.stringify(jpPlanEntwurf.slots)),
    zeiten: JSON.parse(JSON.stringify(jpPlanEntwurf.zeiten)),
    dauerMinuten: jpPlanEntwurf.dauerMinuten
  };
  const bisherige = jpPlan.versionen.filter((x) => x.abDatum !== datum).map((version) => ({
    ...version,
    zeiten: JSON.parse(JSON.stringify(version.zeiten || jpPlan.zeiten)),
    dauerMinuten: version.dauerMinuten || jpPlan.dauerMinuten || 45
  }));
  const neuerPlan = { ...jpPlan, aWocheStart, zeiten: JSON.parse(JSON.stringify(jpPlanEntwurf.zeiten)), dauerMinuten: jpPlanEntwurf.dauerMinuten,
    versionen: bisherige.concat(neueVersion).sort((a, b) => a.abDatum.localeCompare(b.abDatum)) };
  const fehler = SkriptJahresplanung.planValidieren(neuerPlan, aktivesSchuljahr);
  if (fehler.length) { hinweis(fehler[0]); return; }
  jpPlan = neuerPlan;
  if (await jpPlanSofortSpeichern()) jpZeitenSchliessen();
  else if (jpPlan === neuerPlan) jpPlan = alterPlan;
}
async function jpPlanSofortSpeichern() {
  return jpPlanSpeichern();
}
async function jpKlasseEntfernen(klasse) {
  if (!klasse || klasse.schuljahr !== aktivesSchuljahr) return;
  if (jpGeladenesSchuljahr !== aktivesSchuljahr) {
    try { await jpPlanLaden(); }
    catch (e) { hinweis("Stundenplan konnte nach dem Löschen nicht bereinigt werden: " + e.message); return; }
  }
  const stundenIds = new Set((klasse.sequenzplaene || []).flatMap((sequenz) => (sequenz.stunden || []).map((stunde) => stunde.id))
    .concat((klasse.unzugeordneteStunden || []).map((stunde) => stunde.id)));
  const heute = jpHeute();
  const bereich = SkriptJahresplanung.schuljahrBereich(aktivesSchuljahr);
  jpPlan.versionen.forEach((version) => {
    if (version.abDatum >= heute) version.slots = version.slots.filter((slot) => slot.klasseId !== klasse.id);
  });
  if (heute >= bereich.start && heute <= bereich.ende) {
    const aktive = jpPlanVersion(heute);
    if (aktive && !jpPlan.versionen.some((version) => version.abDatum === heute)) {
      jpPlan.versionen.push({
        abDatum: heute,
        slots: aktive.slots.filter((slot) => slot.klasseId !== klasse.id),
        zeiten: JSON.parse(JSON.stringify(aktive.zeiten || jpPlan.zeiten)),
        dauerMinuten: aktive.dauerMinuten || jpPlan.dauerMinuten || 45,
        doppelOhnePause: aktive.doppelOhnePause === true
      });
    }
    jpPlan.versionen.sort((a, b) => a.abDatum.localeCompare(b.abDatum));
  }
  jpPlan.ausnahmen = jpPlan.ausnahmen.filter((ausnahme) =>
    !stundenIds.has(ausnahme.stundeId) || ausnahme.vonDatum < heute);
  if (!(await jpPlanSofortSpeichern()))
    hinweis("Die Klasse wurde gelöscht, aber die künftigen Stundenplan-Slots konnten nicht bereinigt werden.");
  else {
    jpAuswahlenLaden();
    jpRendern();
  }
}
function jpSequenzVorlageObjekt() {
  const klasse = jpAuswahlKlasse();
  const sequenz = jpAuswahlSequenz(klasse);
  if (!sequenz) return null;
  return {
    typ: "skriptorium-sequenzvorlage", version: 1,
    sequenz: {
      titel: sequenz.titel || "",
      lernbereich: sequenz.lernbereich || "",
      farbe: sequenz.farbe || "#dbe5f4",
      stunden: (sequenz.stunden || []).map((stunde) => ({
        thema: stunde.thema || "", lernziel: stunde.lernziel || "",
        material: stunde.material || "", tags: Array.isArray(stunde.tags) ? stunde.tags : []
      }))
    }
  };
}
function jpSequenzVorlageExportieren() {
  const vorlage = jpSequenzVorlageObjekt();
  if (!vorlage) { hinweis("Bitte zuerst eine Sequenz auswählen."); return; }
  const blob = new Blob([JSON.stringify(vorlage, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = "sequenzvorlage-" + (vorlage.sequenz.titel || "sequenz").replace(/[^\w-]+/g, "-") + ".json";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function jpSequenzVorlageImportieren(event) {
  const datei = event.target.files[0];
  if (!datei) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const daten = JSON.parse(reader.result);
      if (daten.typ !== "skriptorium-sequenzvorlage" || daten.version !== 1 || !daten.sequenz ||
          typeof daten.sequenz.titel !== "string" || typeof daten.sequenz.lernbereich !== "string" ||
          !Array.isArray(daten.sequenz.stunden) || daten.sequenz.stunden.some((x) => !x || typeof x.thema !== "string" || !Array.isArray(x.tags || [])))
        throw new Error("Die Datei entspricht nicht dem Format einer Sequenzvorlage.");
      const klasse = jpAuswahlKlasse(), fach = jpAuswahlFach(klasse), sequenz = jpAuswahlSequenz(klasse);
      if (!klasse || !fach || !sequenz) throw new Error("Bitte zuerst eine Sequenz aus freien Unterrichtsterminen anlegen und auswählen.");
      if ((sequenz.stunden || []).length !== daten.sequenz.stunden.length)
        throw new Error("Vorlage und ausgewählte Sequenz müssen gleich viele Stunden enthalten.");
      const ids = new Set((sequenz.stunden || []).map((x) => x.id));
      if (jpBerechneterPlan.stunden.some((x) => ids.has(x.stundeId) && x.vergangen))
        throw new Error("Vergangene Stunden sind geschützt und können nicht durch eine Vorlage ersetzt werden.");
      if (!confirm("Vorlage in die ausgewählte Sequenz übernehmen? Bestehende Inhalte werden ersetzt.")) return;
      sequenz.titel = daten.sequenz.titel;
      sequenz.lernbereich = daten.sequenz.lernbereich;
      if (/^#[0-9a-f]{6}$/i.test(daten.sequenz.farbe || "")) sequenz.farbe = daten.sequenz.farbe;
      sequenz.stunden = daten.sequenz.stunden.map((x, index) => ({
        ...sequenz.stunden[index], thema: x.thema || "", lernziel: x.lernziel || "",
        material: x.material || "", tags: x.tags || []
      }));
      speichern(); jpFaecherNeuRendern(); jpRendern();
    } catch (e) { hinweis("Sequenzvorlage konnte nicht importiert werden: " + e.message); }
    finally { event.target.value = ""; }
  };
  reader.onerror = () => { hinweis("Die Sequenzvorlage konnte nicht gelesen werden."); event.target.value = ""; };
  reader.readAsText(datei);
}
async function jpJahresplanJsonExportieren() {
  if (typeof schuljahrBeenden === "function") await schuljahrBeenden(true);
}
function jpJahresstatistikOeffnen() {
  jpBerechneterPlan = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const statistik = jpJahresstatistikBerechnen(jpBerechneterPlan);
  const werte = [
    ["Gehaltene Termine", statistik.gehalten],
    ["Künftige Termine", statistik.zukuenftig],
    ["Verschobene Termine", statistik.verschoben],
    ["Ausgefallene Termine", statistik.ausgefallen],
    ["Ohne Terminvorschlag", jpBerechneterPlan.stunden.filter((x) => !x.datum).length],
    ["Planungskonflikte", jpBerechneterPlan.konflikte.length]
  ];
  const inhalt = document.getElementById("jp-statistik-inhalt");
  inhalt.replaceChildren();
  werte.forEach(([titel, anzahl]) => {
    const karte = document.createElement("div");
    karte.className = "jp-stat";
    const wert = document.createElement("strong");
    wert.textContent = String(anzahl);
    const label = document.createElement("span");
    label.textContent = titel;
    karte.append(wert, label);
    inhalt.appendChild(karte);
  });
  const listeFuellen = (id, daten) => {
    const liste = document.getElementById(id);
    liste.replaceChildren();
    const sortiert = [...daten.entries()].sort((a, b) =>
      (b[1].ausfall + b[1].verlegung) - (a[1].ausfall + a[1].verlegung) || a[0].localeCompare(b[0], "de"));
    if (!sortiert.length) sortiert.push(["Keine Änderungen erfasst", null]);
    sortiert.forEach(([name, count]) => {
      const item = document.createElement("li");
      item.textContent = count ? name + ": " + count.ausfall + " Ausfall, " + count.verlegung + " verlegt" : name;
      liste.appendChild(item);
    });
  };
  listeFuellen("jp-statistik-faecher", statistik.faecher);
  listeFuellen("jp-statistik-tage", statistik.tage);
  document.getElementById("jp-statistik-overlay").classList.add("open");
}
function jpJahresstatistikBerechnen(berechnet) {
  const statistik = { gehalten: 0, zukuenftig: 0, verschoben: 0, ausgefallen: 0, faecher: new Map(), tage: new Map() };
  const heute = jpHeute();
  klassen.filter((klasse) => klasse.schuljahr === aktivesSchuljahr).forEach((klasse) => {
    (klasse.faecher || []).forEach((fach) => {
      const raster = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien,
        klasse.id, fach.id, berechnet, klasse.stufe || "sek1");
      raster.filter((x) => x.slot && x.art === "unterricht").forEach((x) => {
        if (x.datum < heute) statistik.gehalten++;
        else statistik.zukuenftig++;
      });
    });
  });
  const erfassen = (datum, fachId, klasseId, art) => {
    const fach = jpFachName(klasseId, fachId) || "Unbekanntes Fach";
    const tag = new Date(datum + "T00:00:00Z").getUTCDay();
    [[statistik.faecher, fach], [statistik.tage, jpTagNamen[tag] || "Wochenende"]].forEach(([map, name]) => {
      if (!map.has(name)) map.set(name, { ausfall: 0, verlegung: 0 });
      map.get(name)[art]++;
    });
  };
  berechnet.ausfaelle.forEach((x) => {
    statistik.ausgefallen++;
    erfassen(x.datum, x.fachId, x.klasseId, "ausfall");
  });
  berechnet.stunden.filter((x) => x.ausnahme?.typ === "verlegung" && !x.konflikt && x.datum && x.basisDatum)
    .forEach((x) => {
      statistik.verschoben++;
      erfassen(x.basisDatum, x.fachId, x.klasseId, "verlegung");
    });
  return statistik;
}
function jpJahresstatistikSchliessen() {
  document.getElementById("jp-statistik-overlay").classList.remove("open");
}
async function jpSequenzDruckAuswahl() {
  const sequenz = jpAuswahlSequenz(jpAuswahlKlasse());
  if (sequenz) return jpSequenzPdfDrucken();
  if (confirm("Es ist keine Sequenz ausgewählt. Soll die gesamte Jahresübersicht als PDF gedruckt werden?"))
    await jpJahresuebersichtPdfDrucken();
}
function jpPdfTabelle(d, titel, untertitel, zeilen) {
  const breiten = [12, 24, 16, 36, 48, 48, 49, 28];
  const koepfe = ["Nr.", "Datum", "Std.", "Sequenz / Status", "Thema", "Lernziel", "Material", "Tags"];
  const rand = 18, unten = 195, zeilenhoehe = 4;
  let y;
  function seite() {
    pdfSeiteNeu(d);
    pdfText(d, rand, 18, titel, 14, true);
    pdfText(d, rand, 25, untertitel, 9, false);
    y = 31;
    zeichnen(koepfe.map((x) => [x]), true);
  }
  function zeichnen(spalten, kopf) {
    const hoehe = Math.max(...spalten.map((x) => x.length), 1) * zeilenhoehe + 3;
    let x = rand;
    pdfLinie(d, rand, y, 279, y, "0.35 0.35 0.35", 0.5);
    spalten.forEach((lines, index) => {
      pdfLinie(d, x, y, x, y + hoehe, "0.35 0.35 0.35", 0.5);
      lines.forEach((line, n) => pdfText(d, x + 1, y + 4 + n * zeilenhoehe, line, 7.5, kopf || index === 4));
      x += breiten[index];
    });
    pdfLinie(d, 279, y, 279, y + hoehe, "0.35 0.35 0.35", 0.5);
    y += hoehe;
    pdfLinie(d, rand, y, 279, y, "0.35 0.35 0.35", 0.5);
  }
  seite();
  zeilen.forEach((werte) => {
    const spalten = werte.map((wert, index) => pdfUmbruch(String(wert || "—"), breiten[index] - 2, 7.5, index === 4));
    while (spalten.some((x) => x.length)) {
      const platz = Math.floor((unten - y - 3) / zeilenhoehe);
      if (platz < 1) { seite(); continue; }
      zeichnen(spalten.map((x) => x.splice(0, platz)), false);
      if (spalten.some((x) => x.length)) seite();
    }
  });
}
async function jpJahresuebersichtPdfDrucken() {
  jpBerechneterPlan = SkriptJahresplanung.berechneStunden(jpPlan, klassen, aktivesSchuljahr, jpFerien, jpHeute());
  const d = pdfDokument({ b: 297, h: 210 });
  const passendeKlassen = klassen.filter((klasse) => klasse.schuljahr === aktivesSchuljahr);
  for (const klasse of passendeKlassen) {
    for (const fach of klasse.faecher || []) {
      const raster = SkriptJahresplanung.unterrichtsRaster(jpPlan, aktivesSchuljahr, jpFerien,
        klasse.id, fach.id, jpBerechneterPlan, klasse.stufe || "sek1");
      const zeilen = jpUnterrichtsRasterZeilen(raster).map((zeile) => {
        if (zeile.art === "ferien") {
          return ["", jpDatumDeutsch(zeile.ferien.start) + " – " + jpDatumDeutsch(zeile.ferien.ende),
            "", zeile.ferien.name || "Ferien", "", "", "", ""];
        }
        const eintrag = zeile.eintrag;
        const datum = jpDatumDeutsch(eintrag.datum);
        if (!eintrag.slot) return ["", datum, "", jpTagesfreiText(eintrag.datum, klasse.stufe || "sek1"), "", "", "", ""];
        const stunde = eintrag.stunde;
        const sequenz = stunde && (klasse.sequenzplaene || []).find((x) => x.id === stunde.sequenzId);
        const status = eintrag.art === "ausfall" ? "Ausfall" : eintrag.art === "verlegt" ? "Verlegt"
          : stunde?.ausnahme?.typ === "verlegung" ? "Verlegt von " + jpDatumDeutsch(stunde.ausnahme.vonDatum) : "";
        return [eintrag.laufendeNummer, datum, eintrag.slot.slot,
          [sequenz?.titel, status, stunde?.leistungsbewertung && "Leistungsbewertung: " + stunde.leistungsbewertung.bezeichnung].filter(Boolean).join(" · "),
          stunde?.thema, stunde?.lernziel, stunde?.material, (stunde?.tags || []).join(", ")];
      });
      jpPdfTabelle(d, "Jahresübersicht · " + aktivesSchuljahr, klasse.name + " · " + fach.name, zeilen);
    }
  }
  if (!d.ops) jpPdfTabelle(d, "Jahresübersicht · " + aktivesSchuljahr, "Keine Klassen oder Fächer vorhanden.", []);
  const titel = "Skriptorium_Jahresuebersicht_" + aktivesSchuljahr;
  pdfOeffnen(await pdfBauen(d, titel), titel);
}
async function jpSequenzPdfDrucken() {
  const klasse = jpAuswahlKlasse(), fach = jpAuswahlFach(klasse), sequenz = jpAuswahlSequenz(klasse);
  if (!sequenz || !fach) { hinweis("Bitte eine Sequenz auswählen, bevor ein PDF erstellt wird."); return; }
  const d = pdfDokument({ b: 297, h: 210 });
  const titel = "Skriptorium_Sequenzplan_" + klasse.name + "_" + aktivesSchuljahr;
  const lektionen = jpBerechneterPlan.stunden.filter((x) => x.sequenzId === sequenz.id);
  const zeilen = (sequenz.stunden || []).map((stunde, index) => {
    const termin = lektionen.find((x) => x.stundeId === stunde.id);
    return [index + 1, termin?.datum ? jpDatumDeutsch(termin.datum) : "", termin?.slot?.slot,
      [termin?.konflikt || (termin?.ausnahme?.typ === "ausfall" ? "Ausfall" : termin?.ausnahme?.typ === "verlegung" ? "Verlegt" : sequenz.titel),
        stunde.leistungsbewertung && "Leistungsbewertung: " + stunde.leistungsbewertung.bezeichnung].filter(Boolean).join(" · "),
      stunde.thema, stunde.lernziel, stunde.material, (stunde.tags || []).join(", ")];
  });
  jpPdfTabelle(d, "Sequenzplan · " + klasse.name + " · " + fach.name,
    "Schuljahr " + aktivesSchuljahr + " · " + (sequenz.titel || "Sequenz") + " · Lernbereich: " + (sequenz.lernbereich || "—"), zeilen);
  pdfOeffnen(await pdfBauen(d, titel), titel);
}
function jpRenderKalender() {
  jpWochenRendern();
  jpEreignisseRendern();
}
