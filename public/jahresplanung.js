"use strict";
(function (root) {
  const TAGES_MS = 86400000;
  const DATUM = /^\d{4}-\d{2}-\d{2}$/;
  const UHRZEIT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  function zeitfensterEnde(zeiten, index, dauerMinuten = 45) {
    const zeit = (zeiten || [])[index];
    if (!zeit || !UHRZEIT.test(zeit.von || "")) return "";
    if (UHRZEIT.test(zeit.bis || "")) return zeit.bis;
    const [stunden, minuten] = zeit.von.split(":").map(Number);
    const ende = stunden * 60 + minuten + dauerMinuten;
    if (ende >= 24 * 60) return "";
    return String(Math.floor(ende / 60)).padStart(2, "0") + ":" + String(ende % 60).padStart(2, "0");
  }

  function slotZeitraum(slot, zeiten, dauerMinuten = 45, doppelOhnePause = true) {
    if (!slot) return null;
    if (slot.art === "aufsicht" && slot.slot === 0)
      return UHRZEIT.test(slot.von || "") && UHRZEIT.test(slot.bis || "") && slot.von < slot.bis
        ? { von: slot.von, bis: slot.bis } : null;
    const zeit = (zeiten || [])[slot.slot - 1];
    const von = slot.von || zeit?.von;
    if (!zeit || !UHRZEIT.test(von || "")) return null;
    if (!slot.von && slot.modus !== "doppel")
      return { von, bis: zeitfensterEnde(zeiten, slot.slot - 1, dauerMinuten) };
    if (!slot.von && slot.modus === "doppel" && !doppelOhnePause)
      return { von, bis: zeitfensterEnde(zeiten, slot.slot, dauerMinuten) };
    const [stunden, minuten] = von.split(":").map(Number);
    const ende = stunden * 60 + minuten + dauerMinuten * (slot.modus === "doppel" ? 2 : 1);
    if (ende >= 24 * 60) return null;
    return { von, bis: String(Math.floor(ende / 60)).padStart(2, "0") + ":" + String(ende % 60).padStart(2, "0") };
  }

  function datumPlus(datum, tage) {
    const wert = new Date(datum + "T00:00:00Z");
    wert.setUTCDate(wert.getUTCDate() + tage);
    return wert.toISOString().slice(0, 10);
  }

  function datumGueltig(datum) {
    if (!DATUM.test(datum || "")) return false;
    const wert = new Date(datum + "T00:00:00Z");
    return !Number.isNaN(wert.getTime()) && wert.toISOString().slice(0, 10) === datum;
  }

  function schuljahrBereich(schuljahr) {
    const treffer = /^(\d{4})\/(\d{2}|\d{4})$/.exec(String(schuljahr || ""));
    if (!treffer) return null;
    const start = Number(treffer[1]);
    const ende = Number(treffer[2]);
    if (start < 1900 || start > 9998 || ende !== (treffer[2].length === 2 ? (start + 1) % 100 : start + 1)) return null;
    return { start: start + "-08-01", ende: (start + 1) + "-07-31" };
  }

  function stundenplan24Schluessel(wert) {
    return String(wert || "").trim().toLocaleLowerCase("de");
  }

  function stundenplan24GleicheGruppe(a, b) {
    if (!a || !b || !datumGueltig(a.datum) || !Number.isInteger(a.stunde) ||
        a.stunde < 1 || !String(a.nr || "").trim() || !String(a.fach || "").trim() ||
        !String(a.lehrer || "").trim() || !String(a.beginn || "").trim() || !String(a.ende || "").trim()) return false;
    return ["datum", "nr", "stunde", "fach", "kurs", "lehrer", "originalLehrer", "raum", "beginn", "ende", "info"]
      .every((key) => stundenplan24Schluessel(a[key]) === stundenplan24Schluessel(b[key])) &&
      ["faelltAus", "fachGeaendert", "lehrerGeaendert", "raumGeaendert"]
        .every((key) => !!a[key] === !!b[key]);
  }

  function stundenplan24SlotTreffer(plan, klassen, eintrag, datum) {
    const version = (plan.versionen || []).filter((x) => x.abDatum <= datum)
      .sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
    const tag = new Date(datum + "T00:00:00Z").getUTCDay();
    const k = stundenplan24Schluessel;
    const zuordnungen = (plan.stundenplan24Zuordnungen || []).filter((x) =>
      k(x.klasse) === k(eintrag.klasse) && k(x.kurs) === k(eintrag.kurs) && k(x.fach) === k(eintrag.fach));
    const nr = String(eintrag.nr || "").trim();
    return (version?.slots || []).filter((slot) => {
      if (slot.art !== "unterricht" || slot.tag !== tag || !slotGiltAmDatum(plan, slot, datum) ||
          (slot.slot !== eintrag.stunde && !(slot.modus === "doppel" && slot.slot + 1 === eintrag.stunde)))
        return false;
      const klasse = (klassen || []).find((x) => x.id === slot.klasseId);
      if (!klasse || !(klasse.faecher || []).some((x) => x.id === slot.fachId)) return false;
      const durchZuordnung = zuordnungen.some((x) => x.klasseId === slot.klasseId && x.fachId === slot.fachId);
      const durchNummer = !!nr && nr === slot.stundenplan24Nr &&
        [klasse.name, klasse.kuerzel].some((name) => name && k(name) === k(eintrag.klasse));
      return durchZuordnung || durchNummer;
    });
  }

  function stundenplan24GruppenTreffer(plan, klassen, eintrag, datum, eintraege, ursprung) {
    const gruppe = [eintrag, ...(eintraege || []).filter((x) =>
      x !== eintrag && stundenplan24GleicheGruppe(x, eintrag))];
    const treffer = gruppe.flatMap((x) => stundenplan24SlotTreffer(plan, klassen,
      ursprung ? { ...x, stunde: ursprung.stunde } : x, ursprung?.datum || datum));
    return [...new Map(treffer.map((slot) => [slot.id, slot])).values()];
  }

  function planValidieren(plan, schuljahr) {
    const fehler = [];
    const bereich = schuljahrBereich(schuljahr);
    if (!bereich) return ["Ungültiges Schuljahr."];
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) return ["Der Stundenplan muss ein Objekt sein."];
    if (!Array.isArray(plan.zeiten) || plan.zeiten.length > 12 ||
        (Array.isArray(plan.versionen) && plan.versionen.length > 0 && plan.zeiten.length < 1))
      fehler.push("Es sind 1 bis 12 Zeitfenster erforderlich.");
    if (plan.dauerMinuten !== undefined && (!Number.isInteger(plan.dauerMinuten) || plan.dauerMinuten < 15 || plan.dauerMinuten > 180))
      fehler.push("Die Dauer einer Unterrichtsstunde muss zwischen 15 und 180 Minuten liegen.");
    if (plan.aWocheStart !== undefined && (!datumGueltig(plan.aWocheStart) ||
        plan.aWocheStart < bereich.start || plan.aWocheStart > bereich.ende))
      fehler.push("Der Beginn der ersten A-Woche muss im Schuljahr liegen.");
    (Array.isArray(plan.zeiten) ? plan.zeiten : []).forEach((zeit, index) => {
      if (!zeit || typeof zeit !== "object" || !UHRZEIT.test(zeit.von || "") ||
          (zeit.bis !== undefined && (!UHRZEIT.test(zeit.bis || "") || zeit.von >= zeit.bis)) ||
          (zeit.bis === undefined && !UHRZEIT.test(zeitfensterEnde(plan.zeiten, index, plan.dauerMinuten || 45))))
        fehler.push("Zeitfenster " + (index + 1) + " ist ungültig.");
    });
    if (!Array.isArray(plan.versionen) || plan.versionen.length > 100) fehler.push("Die Stundenplan-Versionen sind ungültig.");
    const versionDatums = new Set();
    (Array.isArray(plan.versionen) ? plan.versionen : []).forEach((version) => {
      if (!version || !datumGueltig(version.abDatum) || version.abDatum < bereich.start || version.abDatum > bereich.ende)
        fehler.push("Eine Stundenplan-Version hat ein ungültiges Gültigkeitsdatum.");
      if (version && versionDatums.has(version.abDatum)) fehler.push("Es gibt bereits eine Version mit diesem Gültigkeitsdatum.");
      if (version) versionDatums.add(version.abDatum);
      if (version && version.name !== undefined && (typeof version.name !== "string" || version.name.length > 120))
        fehler.push("Der Name der Stundenplan-Version ist ungültig.");
      if (version && version.doppelOhnePause !== undefined && typeof version.doppelOhnePause !== "boolean")
        fehler.push("Die Doppelstunden-Einstellung ist ungültig.");
      if (!version || !Array.isArray(version.slots) || version.slots.length > 200) {
        fehler.push("Eine Stundenplan-Version enthält ungültige Unterrichtsslots.");
        return;
      }
      const belegt = new Set();
      const zeitbelegung = [];
      const ids = new Set();
      const versionZeiten = Array.isArray(version.zeiten) ? version.zeiten : plan.zeiten;
      const dauerMinuten = version.dauerMinuten || plan.dauerMinuten || 45;
      if (!Number.isInteger(dauerMinuten) || dauerMinuten < 15 || dauerMinuten > 180)
        fehler.push("Die Dauer einer Unterrichtsstunde ist ungültig.");
      if (!Array.isArray(versionZeiten) || versionZeiten.length < 1 || versionZeiten.length > 12)
        fehler.push("Eine Stundenplan-Version benötigt 1 bis 12 Zeitfenster.");
      (Array.isArray(versionZeiten) ? versionZeiten : []).forEach((zeit, index) => {
        if (!zeit || typeof zeit !== "object" || !UHRZEIT.test(zeit.von || "") ||
            (zeit.bis !== undefined && (!UHRZEIT.test(zeit.bis || "") || zeit.von >= zeit.bis)) ||
            (zeit.bis === undefined && !UHRZEIT.test(zeitfensterEnde(versionZeiten, index, dauerMinuten))))
          fehler.push("Zeitfenster " + (index + 1) + " einer Stundenplan-Version ist ungültig.");
      });
      version.slots.forEach((slot) => {
        const eigeneAufsichtszeit = slot && slot.art === "aufsicht" && slot.slot === 0;
        if (!slot || !Number.isInteger(slot.tag) || slot.tag < 1 || slot.tag > 5 ||
            !Number.isInteger(slot.slot) || (!eigeneAufsichtszeit && (slot.slot < 1 || slot.slot > (versionZeiten || []).length)) ||
            !["einzel", "doppel"].includes(slot.modus) || !["unterricht", "aufsicht", "frei"].includes(slot.art)) {
          fehler.push("Ein Unterrichts- oder Aufsichtsslot ist ungültig.");
          return;
        }
        if (eigeneAufsichtszeit && (slot.modus !== "einzel" || !UHRZEIT.test(slot.von || "") ||
            !UHRZEIT.test(slot.bis || "") || slot.von >= slot.bis)) {
          fehler.push("Eine Aufsicht benötigt gültige Beginn- und Endzeiten.");
          return;
        }
        if (slot.modus === "doppel" && slot.slot >= (versionZeiten || []).length) fehler.push("Eine Doppelstunde benötigt ein folgendes Zeitfenster.");
        if (slot.woche !== undefined && !["beide", "A", "B"].includes(slot.woche))
          fehler.push("Die A-/B-Woche eines Slots ist ungültig.");
        if (["A", "B"].includes(slot.woche) && !datumGueltig(plan.aWocheStart))
          fehler.push("Für A-/B-Wochen muss der Beginn der ersten A-Woche festgelegt werden.");
        const wochen = slot.woche === "A" || slot.woche === "B" ? [slot.woche] : ["A", "B"];
        const belegtVon = slot.slot;
        const belegtBis = slot.slot + (slot.modus === "doppel" ? 1 : 0);
        for (let nummer = belegtVon; !eigeneAufsichtszeit && nummer <= belegtBis; nummer++) {
          wochen.forEach((woche) => {
            const schluessel = woche + ":" + slot.tag + ":" + nummer;
            if (belegt.has(schluessel)) fehler.push("Unterrichtsslots überschneiden sich an einem Wochentag.");
            belegt.add(schluessel);
          });
        }
        const zeitraum = slotZeitraum(slot, versionZeiten, dauerMinuten, version.doppelOhnePause === true);
        const von = zeitraum?.von;
        const bis = zeitraum?.bis;
        if (!von || !bis || von >= bis) fehler.push("Ein Unterrichts- oder Aufsichtsslot hat ungültige Zeiten.");
        if (von && bis) {
          if (zeitbelegung.some((x) => x.tag === slot.tag && x.wochen.some((w) => wochen.includes(w)) && von < x.bis && bis > x.von))
            fehler.push("Unterricht oder Aufsicht überschneiden sich zeitlich.");
          zeitbelegung.push({ tag: slot.tag, von, bis, wochen });
        }
        const id = String(slot.id || "");
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ids.has(id)) fehler.push("Slot-Kennungen müssen eindeutig und gültig sein.");
        ids.add(id);
        if (slot.art === "unterricht" && (!slot.klasseId || !slot.fachId)) fehler.push("Unterrichtsslots benötigen Klasse/Kurs und Fach.");
        if (slot.art === "aufsicht" && !String(slot.ort || "").trim()) fehler.push("Aufsichtsslots benötigen einen Ort oder Bereich.");
        if (slot.art === "frei" && (typeof slot.name !== "string" || !slot.name.trim() || slot.name.length > 120))
          fehler.push("Freie Stunden benötigen eine Bezeichnung.");
        if (slot.ort !== undefined && (typeof slot.ort !== "string" || slot.ort.length > 80))
          fehler.push("Der Raum oder Ort ist ungültig.");
        if (slot.stundenplan24Nr !== undefined &&
            (slot.art !== "unterricht" || typeof slot.stundenplan24Nr !== "string" ||
             !slot.stundenplan24Nr.trim() || slot.stundenplan24Nr !== slot.stundenplan24Nr.trim() ||
             slot.stundenplan24Nr.length > 30 || /[\u0000-\u001f\u007f]/.test(slot.stundenplan24Nr)))
          fehler.push("Die Stundenplan24-Kennung ist ungültig.");
      });
    });
    if (plan.stundenplan24Zuordnungen !== undefined) {
      if (!Array.isArray(plan.stundenplan24Zuordnungen) || plan.stundenplan24Zuordnungen.length > 2000)
        fehler.push("Die Stundenplan24-Zuordnungen sind ungültig.");
      else {
        const schluessel = new Set();
        plan.stundenplan24Zuordnungen.forEach((eintrag) => {
          if (!eintrag || ["klasse", "kurs", "fach", "klasseId", "fachId"].some((key) =>
            typeof eintrag[key] !== "string" || eintrag[key].length > 120 || /[\u0000-\u001f\u007f]/.test(eintrag[key])) ||
              !eintrag.klasse.trim() || !eintrag.fach.trim() || !eintrag.klasseId.trim() || !eintrag.fachId.trim()) {
            fehler.push("Eine Stundenplan24-Zuordnung ist ungültig.");
            return;
          }
          const key = [eintrag.klasse, eintrag.kurs, eintrag.fach].map(stundenplan24Schluessel).join("\u0000");
          if (schluessel.has(key)) fehler.push("Eine Stundenplan24-Zuordnung ist mehrfach vorhanden.");
          schluessel.add(key);
        });
      }
    }
    if (plan.stundenplan24Ignoriert !== undefined &&
        (!Array.isArray(plan.stundenplan24Ignoriert) || plan.stundenplan24Ignoriert.length > 5000 ||
         plan.stundenplan24Ignoriert.some((id) => typeof id !== "string" || !id || id.length > 500 ||
           /[\u0000-\u001f\u007f]/.test(id)) ||
         new Set(plan.stundenplan24Ignoriert).size !== plan.stundenplan24Ignoriert.length))
      fehler.push("Die ignorierten Stundenplan24-Änderungen sind ungültig.");
    if (!Array.isArray(plan.ausnahmen) || plan.ausnahmen.length > 5000) fehler.push("Die Termin-Ausnahmen sind ungültig.");
    (Array.isArray(plan.ausnahmen) ? plan.ausnahmen : []).forEach((ausnahme) => {
      if (!ausnahme || !["ausfall", "verlegung"].includes(ausnahme.typ) || !datumGueltig(ausnahme.vonDatum) ||
          !ausnahme.stundeId || (ausnahme.typ === "verlegung" && (!datumGueltig(ausnahme.zielDatum) || !Number.isInteger(ausnahme.zielSlot))))
        fehler.push("Eine Termin-Ausnahme ist unvollständig.");
      if (ausnahme?.flexiblesZiel !== undefined &&
          (ausnahme.flexiblesZiel !== true || ausnahme.typ !== "verlegung" ||
           ausnahme.quelle !== "stundenplan24" || ausnahme.zielSlot < 1 || ausnahme.zielSlot > 30))
        fehler.push("Ein flexibles Verlegungsziel ist ungültig.");
      if (ausnahme && (ausnahme.vonDatum < bereich.start || ausnahme.vonDatum > bereich.ende ||
          (ausnahme.zielDatum && (ausnahme.zielDatum < bereich.start || ausnahme.zielDatum > bereich.ende))))
        fehler.push("Eine Termin-Ausnahme liegt außerhalb des Schuljahrs.");
    });
    if (!Array.isArray(plan.ereignisse) || plan.ereignisse.length > 2000) fehler.push("Die schulischen Ereignisse sind ungültig.");
    (Array.isArray(plan.ereignisse) ? plan.ereignisse : []).forEach((ereignis) => {
      if (!ereignis || !datumGueltig(ereignis.start) || !datumGueltig(ereignis.ende) ||
          ereignis.start < bereich.start || ereignis.ende > bereich.ende || ereignis.ende < ereignis.start ||
          typeof ereignis.titel !== "string" || !ereignis.titel.trim() || ereignis.titel.length > 160 ||
          (ereignis.art !== undefined && !["ereignis", "freier-tag", "notenstopp", "zeugnis"].includes(ereignis.art)) ||
          (ereignis.schulfrei !== undefined && typeof ereignis.schulfrei !== "boolean") ||
          (ereignis.stufe !== undefined && !["beide", "sek1", "sek2"].includes(ereignis.stufe)))
        fehler.push("Ein Ereignis benötigt einen Titel und einen gültigen Datumsbereich im Schuljahr.");
    });
    if (plan.kalenderVersionen !== undefined) {
      if (!Array.isArray(plan.kalenderVersionen) || plan.kalenderVersionen.length > 400)
        fehler.push("Die Ferienkalender-Versionen sind ungültig.");
      else {
        const daten = new Set();
        plan.kalenderVersionen.forEach((version) => {
          if (!version || !datumGueltig(version.abDatum) || version.abDatum < bereich.start ||
              version.abDatum > bereich.ende || daten.has(version.abDatum) ||
              !Array.isArray(version.eintraege) || version.eintraege.length > 1000) {
            fehler.push("Eine Ferienkalender-Version ist ungültig.");
            return;
          }
          daten.add(version.abDatum);
          version.eintraege.forEach((eintrag) => {
            if (!eintrag || !datumGueltig(eintrag.start) || !datumGueltig(eintrag.ende) ||
                eintrag.start > eintrag.ende || !["ferien", "feiertag"].includes(eintrag.art) ||
                typeof eintrag.name !== "string" || eintrag.name.length > 300)
              fehler.push("Ein Ferienkalendereintrag ist ungültig.");
          });
        });
      }
    }
    return fehler;
  }

  function kalenderFuerDatum(plan, ferien, datum) {
    if (!Array.isArray(plan.kalenderVersionen)) return ferien || [];
    const version = plan.kalenderVersionen.filter((v) => v.abDatum <= datum)
      .sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
    return version ? version.eintraege : [];
  }

  function ereignisGiltFuerStufe(ereignis, stufe) {
    return !ereignis.stufe || ereignis.stufe === "beide" || ereignis.stufe === stufe;
  }

  function aOderBWoche(plan, datum) {
    if (!datumGueltig(plan.aWocheStart) || !datumGueltig(datum)) return null;
    const montag = (d) => {
      const zeit = Date.parse(d + "T00:00:00Z");
      const tag = new Date(zeit).getUTCDay();
      return zeit - ((tag + 6) % 7) * TAGES_MS;
    };
    const wochen = Math.round((montag(datum) - montag(plan.aWocheStart)) / (7 * TAGES_MS));
    return ((wochen % 2) + 2) % 2 === 0 ? "A" : "B";
  }

  function ersterMontagNachSommerferien(ferien, schuljahr) {
    const bereich = schuljahrBereich(schuljahr);
    if (!bereich || !Array.isArray(ferien)) return null;
    const endeSuchbereich = datumPlus(bereich.start, 75);
    const sommerferien = ferien.filter((eintrag) =>
      eintrag?.art === "ferien" && /sommerferien/i.test(eintrag.name || "") &&
      datumGueltig(eintrag.ende) && eintrag.ende >= bereich.start && eintrag.ende <= endeSuchbereich)
      .sort((a, b) => a.ende.localeCompare(b.ende))[0];
    if (!sommerferien) return null;
    const tag = new Date(sommerferien.ende + "T00:00:00Z").getUTCDay();
    const tageBisMontag = (8 - tag) % 7 || 7;
    return datumPlus(sommerferien.ende, tageBisMontag);
  }

  function slotGiltAmDatum(plan, slot, datum) {
    return !slot.woche || slot.woche === "beide" || slot.woche === aOderBWoche(plan, datum);
  }

  function unterrichtsfrei(plan, ferien, datum, stufe) {
    return kalenderFuerDatum(plan, ferien, datum).some((x) =>
      (x.art === "ferien" || x.art === "feiertag") && x.start <= datum && x.ende >= datum) ||
      (plan.ereignisse || []).some((x) => (x.art === "freier-tag" || x.schulfrei === true) &&
        ereignisGiltFuerStufe(x, stufe) && x.start <= datum && x.ende >= datum);
  }

  function unterrichtsRaster(plan, schuljahr, ferien, klasseId, fachId, berechnet, stufe) {
    const bereich = schuljahrBereich(schuljahr);
    if (!bereich || !plan) return [];
    const result = [];
    const stunden = (berechnet?.stunden || []).filter((x) => x.klasseId === klasseId && x.fachId === fachId && x.datum);
    const ausfaelle = (berechnet?.ausfaelle || []).filter((x) => x.klasseId === klasseId && x.fachId === fachId);
    let laufendeNummer = 0;
    for (let datum = bereich.start; datum <= bereich.ende; datum = datumPlus(datum, 1)) {
      const tag = new Date(datum + "T00:00:00Z").getUTCDay();
      if (tag === 0 || tag === 6) continue;
      const version = (plan.versionen || []).filter((x) => x.abDatum <= datum)
        .sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
      const slots = (version?.slots || []).filter((x) => x.tag === tag && x.art === "unterricht" && slotGiltAmDatum(plan, x, datum) &&
        x.klasseId === klasseId && x.fachId === fachId).sort((a, b) => a.slot - b.slot);
      stunden.filter((x) => x.datum === datum && x.ausnahme?.flexiblesZiel && !x.konflikt &&
        !slots.some((slot) => slot.slot === x.slot.slot)).forEach((x) => slots.push(x.slot));
      slots.sort((a, b) => a.slot - b.slot);
      if (unterrichtsfrei(plan, ferien, datum, stufe)) {
        result.push({ datum, art: "unterrichtsfrei" });
        continue;
      }
      slots.forEach((slot) => {
        const ausfall = ausfaelle.find((x) => x.datum === datum && x.slot.slot === slot.slot);
        const verlegung = stunden.find((x) => x.ausnahme?.typ === "verlegung" && x.basisDatum === datum && x.basisSlot?.slot === slot.slot &&
          x.ausnahme.vonDatum === datum && (x.datum !== datum || x.slot.slot !== slot.slot));
        const stunde = stunden.find((x) => x.datum === datum && x.slot.slot === slot.slot);
        const art = ausfall ? "ausfall" : verlegung && !stunde ? "verlegt" : "unterricht";
        if (art !== "ausfall" && art !== "verlegt") laufendeNummer++;
        result.push({ datum, slot, art, stunde: stunde || null,
          laufendeNummer: art === "ausfall" || art === "verlegt" ? null : laufendeNummer });
      });
    }
    return result;
  }

  function kalenderAktualisieren(plan, eintraege, schuljahr, heute) {
    const bereich = schuljahrBereich(schuljahr);
    if (!bereich || !datumGueltig(heute) || !Array.isArray(eintraege))
      throw new Error("Ferienkalender oder Schuljahr ist ungültig.");
    const versionen = Array.isArray(plan.kalenderVersionen) ? plan.kalenderVersionen.slice() : [];
    if (heute > bereich.ende) return versionen;
    const abDatum = heute < bereich.start ? bereich.start : heute;
    const aktuell = kalenderFuerDatum({ kalenderVersionen: versionen }, [], abDatum);
    if (versionen.some((v) => v.abDatum <= abDatum) && JSON.stringify(aktuell) === JSON.stringify(eintraege)) return versionen;
    return versionen.filter((v) => v.abDatum !== abDatum)
      .concat({ abDatum, eintraege }).sort((a, b) => a.abDatum.localeCompare(b.abDatum));
  }

  function isoWoche(datum) {
    const wert = new Date(datum + "T00:00:00Z");
    wert.setUTCDate(wert.getUTCDate() + 4 - (wert.getUTCDay() || 7));
    const jahresanfang = new Date(Date.UTC(wert.getUTCFullYear(), 0, 1));
    return wert.getUTCFullYear() + "-" + Math.ceil(((wert - jahresanfang) / TAGES_MS + 1) / 7);
  }

  function icsDatum(wert) {
    const treffer = /^(\d{4})(\d{2})(\d{2})/.exec(wert || "");
    if (!treffer) return "";
    const iso = treffer[1] + "-" + treffer[2] + "-" + treffer[3];
    return datumGueltig(iso) ? iso : "";
  }

  function icsEintraege(text) {
    const zeilen = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const gefaltet = [];
    zeilen.forEach((zeile) => {
      if (/^[ \t]/.test(zeile) && gefaltet.length) gefaltet[gefaltet.length - 1] += zeile.slice(1);
      else gefaltet.push(zeile);
    });
    const rawEvents = [];
    let aktuell = null;
    gefaltet.forEach((zeile) => {
      if (zeile === "BEGIN:VEVENT") { aktuell = {}; return; }
      if (zeile === "END:VEVENT") { if (aktuell) rawEvents.push(aktuell); aktuell = null; return; }
      if (!aktuell) return;
      if (/^(?:RRULE|RDATE|RECURRENCE-ID)(?:;[^:]*)?:/i.test(zeile))
        throw new Error("Wiederkehrende Termine bitte im Kalender einzeln exportieren.");
      const treffer = /^([^:;]+)(?:;[^:]*)?:(.*)$/.exec(zeile);
      if (treffer) aktuell[treffer[1].toUpperCase()] = treffer[2];
    });
    if (!rawEvents.length) throw new Error("Die Datei enthält keine VEVENT-Termine.");
    if (rawEvents.length > 2000) throw new Error("Die Datei enthält mehr als 2.000 Termine.");
    return rawEvents.map((e) => {
      const start = icsDatum(e.DTSTART);
      const bis = e.DTEND ? icsDatum(e.DTEND) : start;
      if (!start || !bis) throw new Error("Ein Termin hat kein gültiges DTSTART- oder DTEND-Datum.");
      const end = /^\d{8}$/.test(e.DTEND || "") ? datumPlus(bis, -1) : bis;
      const titel = String(e.SUMMARY || "Schulisches Ereignis").replace(/\\[nN]/g, "\n").replace(/\\([,;\\])/g, "$1").trim();
      if (end < start) throw new Error("Ein Termin endet vor seinem Beginn.");
      return { start, end, titel: titel.slice(0, 160) };
    });
  }

  function berechneStunden(plan, klassen, schuljahr, ferien, heute) {
    const bereich = schuljahrBereich(schuljahr);
    if (!bereich || !plan) return { stunden: [], ausfaelle: [], konflikte: [] };
    const stunden = [];
    const ausfaelle = [];
    const konflikte = [];
    const reserviert = new Set();
    const datumFuerTag = (datum) => (new Date(datum + "T00:00:00Z").getUTCDay() + 6) % 7 + 1;
    const versionFuer = (datum) => (plan.versionen || []).filter((v) => v.abDatum <= datum).sort((a, b) => b.abDatum.localeCompare(a.abDatum))[0];
    function findeSlot(abDatum, klasseId, fachId, gewuenschterSlot, nurDatum, mindestSlot = 1, stufe) {
      for (let tagOffset = 0; tagOffset < 731; tagOffset++) {
        const datum = datumPlus(abDatum, tagOffset);
        if (nurDatum && datum !== abDatum) break;
        if (datum > bereich.ende) break;
        if (datumFuerTag(datum) > 5 || unterrichtsfrei(plan, ferien, datum, stufe)) continue;
        const version = versionFuer(datum);
        if (!version) continue;
        const moegliche = version.slots.filter((slot) =>
          slot.tag === datumFuerTag(datum) && slot.art === "unterricht" && slotGiltAmDatum(plan, slot, datum) &&
          slot.klasseId === klasseId && slot.fachId === fachId &&
          (datum !== abDatum || slot.slot >= mindestSlot) &&
          (gewuenschterSlot === undefined || slot.slot === gewuenschterSlot))
          .sort((a, b) => a.slot - b.slot);
        for (const slot of moegliche) {
          const belegteSlots = [slot.slot];
          if (slot.modus === "doppel") belegteSlots.push(slot.slot + 1);
          const schluessel = belegteSlots.map((nummer) => datum + ":" + nummer);
          if (schluessel.some((x) => reserviert.has(x))) continue;
          schluessel.forEach((x) => reserviert.add(x));
          return { datum, slot };
        }
      }
      return null;
    }

    const paare = new Map();
    (klassen || []).forEach((klasse) => {
      if (klasse.schuljahr !== schuljahr) return;
      const segmente = (klasse.sequenzplaene || []).map((sequenz) => ({ sequenz, offen: false }));
      (klasse.unzugeordneteStunden || []).forEach((stunde) => {
        segmente.push({ sequenz: { fachId: stunde.fachId, startDatum: stunde.startDatum,
          startPosition: stunde.startPosition, stunden: [stunde] }, offen: true });
      });
      if ((klasse.unzugeordneteStunden || []).length) {
        segmente.sort((a, b) => (a.sequenz.startDatum || bereich.start).localeCompare(b.sequenz.startDatum || bereich.start) ||
          (a.sequenz.startPosition ?? 0) - (b.sequenz.startPosition ?? 0));
      }
      segmente.forEach(({ sequenz, offen }) => {
        if (!sequenz || !sequenz.fachId || !Array.isArray(sequenz.stunden)) return;
        const schluessel = klasse.id + "|" + sequenz.fachId;
        if (!paare.has(schluessel)) paare.set(schluessel, { klasse, fachId: sequenz.fachId, lektionen: [] });
        sequenz.stunden.forEach((stunde) => paare.get(schluessel).lektionen.push({ klasse, sequenz, stunde, offen }));
      });
    });

    for (const paar of paare.values()) {
      const raster = paar.lektionen.some((x) => Number.isInteger(x.sequenz.startPosition) && x.sequenz.startPosition >= 0)
        ? unterrichtsRaster(plan, schuljahr, ferien, paar.klasse.id, paar.fachId, null, paar.klasse.stufe || "sek1").filter((x) => x.slot) : [];
      let cursor = bereich.start;
      let cursorSlot = 1;
      for (const eintrag of paar.lektionen) {
        const position = eintrag.sequenz.startPosition;
        const anker = Number.isInteger(position) && position >= 0
          ? raster[position] || { datum: datumPlus(bereich.ende, 1), slot: { slot: 1 } }
          : { datum: eintrag.sequenz.startDatum || bereich.start, slot: { slot: 1 } };
        if (anker.datum > cursor || (anker.datum === cursor && anker.slot.slot > cursorSlot)) {
          cursor = anker.datum;
          cursorSlot = anker.slot.slot;
        }
        const stunde = eintrag.stunde;
        const basis = findeSlot(cursor, paar.klasse.id, paar.fachId, undefined, false, cursorSlot, paar.klasse.stufe || "sek1");
        const ausnahme = (plan.ausnahmen || []).find((x) => x.stundeId === stunde.id && !x.flexiblesZiel);
        let konflikt = "";
        let termin = basis;
        if (ausnahme && basis && ausnahme.vonDatum !== basis.datum) {
          konflikt = "Der Ausnahmetermin passt nach der Stundenplanänderung nicht mehr zum Vorschlag.";
          konflikte.push({ stundeId: stunde.id, meldung: konflikt });
        } else if (ausnahme && basis && ausnahme.typ === "ausfall") {
          ausfaelle.push({ datum: basis.datum, slot: basis.slot, klasseId: paar.klasse.id, fachId: paar.fachId, stundeId: stunde.id });
          cursor = basis.datum;
          cursorSlot = basis.slot.slot + (basis.slot.modus === "doppel" ? 2 : 1);
          termin = findeSlot(cursor, paar.klasse.id, paar.fachId, undefined, false, cursorSlot, paar.klasse.stufe || "sek1");
        } else if (ausnahme && basis && ausnahme.typ === "verlegung") {
          const zuFrueh = ausnahme.zielDatum < basis.datum ||
            (ausnahme.zielDatum === basis.datum && ausnahme.zielSlot < basis.slot.slot);
          const ziel = zuFrueh ? null : findeSlot(ausnahme.zielDatum, paar.klasse.id, paar.fachId, ausnahme.zielSlot, true, 1, paar.klasse.stufe || "sek1");
          if (!ziel) {
            konflikt = "Der Verlegungsslot ist im gültigen Stundenplan nicht verfügbar.";
            konflikte.push({ stundeId: stunde.id, meldung: konflikt });
          } else {
            termin = ziel;
            const folgetermin = isoWoche(ziel.datum) === isoWoche(basis.datum) ? basis : ziel;
            cursor = folgetermin.datum;
            cursorSlot = folgetermin.slot.slot + (folgetermin.slot.modus === "doppel" ? 2 : 1);
          }
        }
        const objekt = {
          klasseId: paar.klasse.id, klasseName: paar.klasse.name, fachId: paar.fachId,
          sequenzId: eintrag.sequenz.id, sequenzTitel: eintrag.sequenz.titel || "",
          sequenzOffen: eintrag.offen,
          stundeId: stunde.id, thema: stunde.thema || "", lernziel: stunde.lernziel || "",
          material: stunde.material || "", tags: Array.isArray(stunde.tags) ? stunde.tags : [],
          leistungsbewertung: stunde.leistungsbewertung || null,
          basisDatum: basis && basis.datum, basisSlot: basis && basis.slot, datum: termin && termin.datum,
          slot: termin && termin.slot, stundenmodus: termin && termin.slot.modus,
          ausnahme: ausnahme || null, konflikt,
          vergangen: !!(termin && termin.datum < (heute || new Date().toISOString().slice(0, 10)))
        };
        stunden.push(objekt);
        if (termin) {
          const ende = termin.datum;
          if (!ausnahme || ausnahme.typ !== "verlegung" || konflikt) {
            cursor = ende;
            cursorSlot = termin.slot.slot + (termin.slot.modus === "doppel" ? 2 : 1);
          }
        }
      }
    }
    for (const ausnahme of (plan.ausnahmen || []).filter((x) => x.flexiblesZiel && x.typ === "verlegung")) {
      const stunde = stunden.find((x) => x.stundeId === ausnahme.stundeId);
      if (!stunde) continue;
      const belegteStunde = stunden.some((x) => x !== stunde && x.datum === ausnahme.zielDatum &&
        x.slot && (x.slot.slot === ausnahme.zielSlot || (x.slot.modus === "doppel" && x.slot.slot + 1 === ausnahme.zielSlot)));
      const zielVersion = versionFuer(ausnahme.zielDatum);
      const zielTag = datumFuerTag(ausnahme.zielDatum);
      const belegtImPlan = (zielVersion?.slots || []).some((slot) => slot.tag === zielTag &&
        slotGiltAmDatum(plan, slot, ausnahme.zielDatum) &&
        (slot.slot === ausnahme.zielSlot || (slot.modus === "doppel" && slot.slot + 1 === ausnahme.zielSlot)));
      const klasse = (klassen || []).find((x) => x.id === stunde.klasseId);
      if ((plan.ausnahmen || []).filter((x) => x.stundeId === stunde.stundeId).length !== 1 ||
          stunde.datum !== ausnahme.vonDatum || stunde.ausnahme || stunde.slot?.modus === "doppel" ||
          belegteStunde || belegtImPlan || zielTag > 5 || unterrichtsfrei(plan, ferien, ausnahme.zielDatum, klasse?.stufe || "sek1")) {
        stunde.konflikt = "Die Verlegung konnte nicht eindeutig übernommen werden; Ausgangs- oder Zieltermin prüfen.";
        konflikte.push({ stundeId: stunde.stundeId, meldung: stunde.konflikt });
        continue;
      }
      stunde.basisDatum = stunde.datum;
      stunde.basisSlot = stunde.slot;
      stunde.datum = ausnahme.zielDatum;
      stunde.slot = { ...stunde.slot, tag: zielTag, slot: ausnahme.zielSlot, modus: "einzel" };
      stunde.ausnahme = ausnahme;
      stunde.vergangen = stunde.datum < (heute || new Date().toISOString().slice(0, 10));
    }
    return { stunden, ausfaelle, konflikte };
  }

  const api = { schuljahrBereich, planValidieren, berechneStunden, unterrichtsRaster, datumPlus, isoWoche, icsEintraege, unterrichtsfrei, ereignisGiltFuerStufe, aOderBWoche, ersterMontagNachSommerferien, slotGiltAmDatum, kalenderAktualisieren, zeitfensterEnde, slotZeitraum, stundenplan24Schluessel, stundenplan24SlotTreffer, stundenplan24GleicheGruppe, stundenplan24GruppenTreffer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SkriptJahresplanung = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
