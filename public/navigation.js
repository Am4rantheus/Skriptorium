"use strict";

let navigationWiederherstellung = false;
let navigationAktuell = null;
const navigationTabs = ["klassen", "ebs", "noten", "epochalnoten", "prozessnoten", "jahresplanung"];
const navigationJahresansichten = ["jahr", "sequenz", "stundenplan"];

function jpSchuljahrDetailsMerken(details) {
  const offen = !details.open;
  document.querySelectorAll("#sj-details, #jp-schuljahr-details").forEach((element) => {
    if (element !== details) element.open = offen;
  });
  try { localStorage.setItem("jp-schuljahr-offen", String(offen)); } catch (e) {}
}
function jpSchuljahrDetailsWiederherstellen() {
  let offen = true;
  try { offen = localStorage.getItem("jp-schuljahr-offen") !== "false"; } catch (e) {}
  document.querySelectorAll("#sj-details, #jp-schuljahr-details").forEach((element) => { element.open = offen; });
}
function navigationZustand() {
  return {
    tab: aktiverTab,
    ansicht: jpAktuelleAnsicht,
    tabelle: document.getElementById("jp-wochenansicht").hidden ? "stunden" : "wochen",
    klasse: document.getElementById("jp-klasse-auswahl").value,
    fach: document.getElementById("jp-fach-auswahl").value,
    sequenz: document.getElementById("jp-sequenz-auswahl").value,
    woche: jpAusgewaehlteWoche
  };
}
function navigationZwischenstand() {
  if (navigationWiederherstellung || !navigationAktuell) return;
  navigationAktuell = navigationZustand();
  history.replaceState({ ...history.state, skriptoriumNavigation: navigationAktuell }, "");
}
function navigationMerken() {
  if (navigationWiederherstellung || !navigationAktuell) return;
  const zustand = navigationZustand();
  jpSchuljahrDetailsWiederherstellen();
  try {
    localStorage.setItem("jp-ansicht", zustand.ansicht);
    localStorage.setItem("jp-tabelle", zustand.tabelle);
  } catch (e) {}
  const sichtbar = (z) => z.tab === "jahresplanung" ? z.tab + ":" + z.ansicht +
    (z.ansicht === "sequenz" ? ":" + z.tabelle : "") : z.tab;
  if (sichtbar(zustand) !== sichtbar(navigationAktuell)) {
    history.pushState({ ...history.state, skriptoriumNavigation: zustand }, "");
  } else {
    history.replaceState({ ...history.state, skriptoriumNavigation: zustand }, "");
  }
  navigationAktuell = zustand;
}
function jpNavigationWechseln(ansicht) {
  navigationWiederherstellung = true;
  try {
    tabWechseln("jahresplanung");
    jahresplanungAnsicht(ansicht);
  } finally { navigationWiederherstellung = false; }
  navigationMerken();
}
function navigationAnwenden(zustand) {
  if (!zustand || !navigationTabs.includes(zustand.tab) ||
      !navigationJahresansichten.includes(zustand.ansicht) ||
      !["stunden", "wochen"].includes(zustand.tabelle)) return false;
  navigationWiederherstellung = true;
  try {
    jpTabellenAnsicht(zustand.tabelle);
    jahresplanungAnsicht(zustand.ansicht);
    tabWechseln(zustand.tab);
    const klasse = document.getElementById("jp-klasse-auswahl");
    const fach = document.getElementById("jp-fach-auswahl");
    const sequenz = document.getElementById("jp-sequenz-auswahl");
    if (zustand.klasse && Array.from(klasse.options).some((o) => o.value === zustand.klasse)) {
      klasse.value = zustand.klasse;
      jpAuswahlGeaendert();
      if (Array.from(fach.options).some((o) => o.value === zustand.fach)) {
        fach.value = zustand.fach;
        jpFaecherNeuRendern();
        if (Array.from(sequenz.options).some((o) => o.value === zustand.sequenz)) {
          sequenz.value = zustand.sequenz;
          jpSequenzWahlGeaendert();
        }
      }
    }
    if (Number.isInteger(zustand.woche) && zustand.woche > 0 && jpWochenAnzahl) {
      jahresplanungWocheWaehlen(zustand.woche);
    }
    jpSchuljahrDetailsWiederherstellen();
    navigationAktuell = navigationZustand();
    try {
      localStorage.setItem("jp-ansicht", zustand.ansicht);
      localStorage.setItem("jp-tabelle", zustand.tabelle);
    } catch (e) {}
  } finally { navigationWiederherstellung = false; }
  return true;
}

let gespeicherteAnsicht = "jahr", gespeicherteTabelle = "stunden";
try {
  gespeicherteAnsicht = localStorage.getItem("jp-ansicht") || gespeicherteAnsicht;
  gespeicherteTabelle = localStorage.getItem("jp-tabelle") || gespeicherteTabelle;
} catch (e) {}
if (!navigationJahresansichten.includes(gespeicherteAnsicht)) gespeicherteAnsicht = "jahr";
if (!["stunden", "wochen"].includes(gespeicherteTabelle)) gespeicherteTabelle = "stunden";
if (!navigationAnwenden(history.state?.skriptoriumNavigation)) {
  navigationAnwenden({ tab: aktiverTab, ansicht: gespeicherteAnsicht, tabelle: gespeicherteTabelle });
  history.replaceState({ ...history.state, skriptoriumNavigation: navigationAktuell }, "");
}
window.addEventListener("popstate", (event) => {
  if (!navigationAnwenden(event.state?.skriptoriumNavigation)) {
    navigationAnwenden({ tab: "klassen", ansicht: "jahr", tabelle: "stunden" });
  }
});
document.addEventListener("change", (event) => {
  if (["jp-klasse-auswahl", "jp-fach-auswahl", "jp-sequenz-auswahl"].includes(event.target.id)) navigationZwischenstand();
});
