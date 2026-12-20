const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");

test("Jahresplanung wird je Schuljahr validiert und dauerhaft gespeichert", async (t) => {
  const heute = new Date().toISOString().slice(0, 10);
  const now = new Date(heute + "T00:00:00Z");
  const startjahr = now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const schuljahr = startjahr + "/" + String((startjahr + 1) % 100).padStart(2, "0");
  const ereignisdatum = startjahr + "-09-10";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skriptorium-plan-"));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, "exit"); }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const file of ["server.js", "pdf-mini.js", "ferien.js", "stundenplan24.js"]) fs.copyFileSync(path.join(__dirname, "..", file), path.join(dir, file));
  fs.mkdirSync(path.join(dir, "public"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../public/jahresplanung.js"), path.join(dir, "public/jahresplanung.js"));
  const mockPfad = path.join(dir, "stundenplan24-mock.js");
  fs.writeFileSync(mockPfad, `
    const https = require("node:https");
    const fs = require("node:fs");
    const { EventEmitter } = require("node:events");
    https.get = (url, options, callback) => {
      const request = new EventEmitter();
      request.destroy = (error) => request.emit("error", error);
      const adresse = new URL(url);
      const katalog = "<VpMobil><Kl><Kurz>8a</Kurz><UeNr UeLe=\\"AB\\">300</UeNr></Kl></VpMobil>";
      const tagesplan = "<VpMobil><Kl><Kurz>8a</Kurz><Pl><Std><St>1</St><Beginn>08:00</Beginn><Ende>08:45</Ende><Fa>GE</Fa><Le>CD</Le><Nr>300</Nr><If>fällt aus</If></Std></Pl></Kl></VpMobil>";
      const datei = adresse.pathname.match(/PlanKl(\\d{4})(\\d{2})(\\d{2})\\.xml$/);
      const montag = datei && new Date(Date.UTC(Number(datei[1]), Number(datei[2]) - 1, Number(datei[3]))).getUTCDay() === 1;
      let body = adresse.pathname.endsWith("/Klassen.xml") ? katalog
        : montag ? tagesplan : "<VpMobil><Kl><Kurz>8a</Kurz><Pl></Pl></Kl></VpMobil>";
      if (datei && fs.existsSync("verlegung-test")) {
        const tag = new Date(Date.UTC(Number(datei[1]), Number(datei[2]) - 1, Number(datei[3])));
        if (tag.getUTCDay() === 4) {
          tag.setUTCDate(tag.getUTCDate() - 3);
          const datum = String(tag.getUTCDate()).padStart(2, "0") + "." + String(tag.getUTCMonth() + 1).padStart(2, "0") + ".";
          body = '<VpMobil><Kl><Kurz>8a</Kurz><Pl><Std><St>2</St><Fa FaAe="FaGeaendert">GE</Fa><Le>AB</Le><Nr>300</Nr><If>statt Mo (' + datum + ') St.1</If></Std></Pl></Kl></VpMobil>';
        } else body = "<VpMobil><Kl><Kurz>8a</Kurz><Pl></Pl></Kl></VpMobil>";
      }
      process.nextTick(() => {
        const response = new EventEmitter();
        response.statusCode = 200;
        callback(response);
        response.emit("data", Buffer.from(body));
        response.emit("end");
      });
      return request;
    };
  `);
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  const write = (file, value) => fs.writeFileSync(path.join(dir, "data", file), JSON.stringify(value));
  const salt = "test-salt";
  write("benutzer.json", { nutzer: "test", salz: salt, hash: crypto.scryptSync("test-password", salt, 32).toString("hex") });
  write("klassen.json", { klassen: [{ id: "k", name: "8a", schuljahr, faecher: [{ id: "g", name: "Geschichte" }], sequenzplaene: [{ id: "s", fachId: "g", stunden: [{ id: "h1" }] }] }] });
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  child = spawn(process.execPath, ["server.js"], { cwd: dir, env: {
    ...process.env, NODE_OPTIONS: "--require " + mockPfad,
    STUNDENPLAN24_PASSWORT: "", HOST: "127.0.0.1", PORT: String(port)
  }, stdio: ["ignore", "pipe", "pipe"] });
  await Promise.race([once(child.stdout, "data"), once(child, "exit").then(() => { throw new Error("Server nicht gestartet"); })]);
  const url = "http://127.0.0.1:" + port;
  const login = await fetch(url + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nutzer: "test", kennwort: "test-password" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const sp24Get = await fetch(url + "/api/stundenplan24/einstellung", { headers: { cookie } });
  assert.deepEqual(await sp24Get.json(), {
    schulId: "", benutzername: "lehrer", lehrerkuerzel: "", server: "www", passwortKonfiguriert: false
  });
  const sp24Invalid = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({ schulId: "12345", benutzername: "lehrer", lehrerkuerzel: "AB", server: "www" })
  });
  assert.equal(sp24Invalid.status, 400);
  for (const invalid of [
    { schulId: "12345678", benutzername: "lehrer:evil", lehrerkuerzel: "AB", server: "www" },
    { schulId: "12345678", benutzername: "lehrer", lehrerkuerzel: "AB", server: "https://example.com" }
  ]) {
    const response = await fetch(url + "/api/stundenplan24/einstellung", {
      method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
      body: JSON.stringify(invalid)
    });
    assert.equal(response.status, 400);
  }
  const sp24Put = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({ schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB", server: "zusatz2" })
  });
  assert.deepEqual(await sp24Put.json(), {
    schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB", server: "zusatz2",
    passwortKonfiguriert: false
  });
  const gespeicherteBenutzer = fs.readFileSync(path.join(dir, "data", "benutzer.json"), "utf8");
  assert.equal(gespeicherteBenutzer.includes("STUNDENPLAN24_PASSWORT"), false);
  assert.equal(gespeicherteBenutzer.includes("eigener.login"), true);
  const sp24Abruf = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" + encodeURIComponent(schuljahr), {
    method: "POST", headers: { "content-type": "application/json", cookie, origin: url }, body: "{}"
  });
  assert.equal(sp24Abruf.status, 503);
  const testPasswort = "test-only-stundenplan24-passwort";
  const sp24MitPasswort = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({
      schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB",
      server: "zusatz2", passwort: testPasswort
    })
  });
  const sp24MitPasswortAntwort = await sp24MitPasswort.json();
  assert.equal(sp24MitPasswortAntwort.passwortKonfiguriert, true);
  assert.equal(JSON.stringify(sp24MitPasswortAntwort).includes(testPasswort), false);
  const benutzerdateiMitPasswort = path.join(dir, "data", "benutzer.json");
  assert.equal(fs.readFileSync(benutzerdateiMitPasswort, "utf8").includes(testPasswort), true);
  assert.equal(fs.statSync(benutzerdateiMitPasswort).mode & 0o777, 0o600);
  const sp24GetMitPasswort = await fetch(url + "/api/stundenplan24/einstellung", { headers: { cookie } });
  const sp24GetMitPasswortAntwort = await sp24GetMitPasswort.json();
  assert.equal(sp24GetMitPasswortAntwort.passwortKonfiguriert, true);
  assert.equal(JSON.stringify(sp24GetMitPasswortAntwort).includes(testPasswort), false);
  const sp24PasswortBehalten = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({
      schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB", server: "zusatz2"
    })
  });
  assert.equal((await sp24PasswortBehalten.json()).passwortKonfiguriert, true);
  const sp24PasswortGeloescht = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({
      schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB",
      server: "zusatz2", passwortLoeschen: true
    })
  });
  assert.equal((await sp24PasswortGeloescht.json()).passwortKonfiguriert, false);
  assert.equal(fs.readFileSync(benutzerdateiMitPasswort, "utf8").includes(testPasswort), false);
  const route = "/api/jahresplanung?schuljahr=" + encodeURIComponent(schuljahr);
  const get = () => fetch(url + route, { headers: { cookie } });
  const put = (plan) => fetch(url + route, {
    method: "PUT", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(plan)
  });
  const plan = {
    zeiten: [{ von: "08:00", bis: "08:45" }],
    versionen: [{ abDatum: heute, slots: [{ id: "mo-1", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }] }],
    ausnahmen: [], ereignisse: [{ id: "e", start: ereignisdatum, ende: ereignisdatum, titel: "Zeugnisausgabe" }]
  };
  assert.deepEqual(await (await get()).json(), { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [] });
  const historisch = structuredClone(plan);
  historisch.versionen[0].abDatum = startjahr + "-08-01";
  const unbekannteKlasse = structuredClone(historisch);
  unbekannteKlasse.versionen[0].slots[0].klasseId = "nicht-vorhanden";
  assert.equal((await put(unbekannteKlasse)).status, 400);
  assert.equal((await put(historisch)).status, 200);
  assert.deepEqual(await (await get()).json(), historisch);
  const eventPlan = { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [{ start: ereignisdatum, ende: ereignisdatum, titel: "Zeugnisausgabe" }] };
  assert.equal((await put(eventPlan)).status, 200);
  assert.deepEqual(await (await get()).json(), eventPlan);
  const wechselPlan = structuredClone(plan);
  wechselPlan.aWocheStart = startjahr + "-08-03";
  wechselPlan.versionen[0].slots[0].woche = "A";
  wechselPlan.versionen[0].slots.push({ ...wechselPlan.versionen[0].slots[0], id: "mo-b", woche: "B" });
  wechselPlan.ereignisse[0].art = "notenstopp";
  wechselPlan.ereignisse[0].stufe = "sek2";
  wechselPlan.ereignisse[0].schulfrei = true;
  assert.equal((await put(wechselPlan)).status, 200);
  assert.deepEqual(await (await get()).json(), wechselPlan);
  const invalid = structuredClone(plan);
  invalid.versionen[0].slots[0].klasseId = "nicht-vorhanden";
  assert.equal((await put(invalid)).status, 400);
  const invalidNr = structuredClone(historisch);
  invalidNr.versionen[0].slots[0].stundenplan24Nr = "  ";
  assert.equal((await put(invalidNr)).status, 400);
  const invalidKalender = structuredClone(plan);
  invalidKalender.kalenderVersionen = [{ abDatum: heute, eintraege: [{ start: "kein Datum", ende: heute, name: "Ferien", art: "ferien" }] }];
  assert.equal((await put(invalidKalender)).status, 400);
  plan.kalenderVersionen = [{ abDatum: heute, eintraege: [{ start: ereignisdatum, ende: ereignisdatum, name: "Ferien", art: "ferien" }] }];
  assert.equal((await put(plan)).status, 200);
  assert.deepEqual(await (await get()).json(), plan);
  assert.equal((await fetch(url + route, { method: "DELETE", headers: { cookie } })).status, 200);
  assert.deepEqual(await (await get()).json(), { zeiten: [], versionen: [], ausnahmen: [], ereignisse: [] });

  const augustStart = new Date(Date.UTC(startjahr, 7, 1));
  while (augustStart.getUTCDay() !== 1) augustStart.setUTCDate(augustStart.getUTCDate() + 1);
  const wochenstart = augustStart.toISOString().slice(0, 10);
  const mappingPlan = {
    zeiten: [{ von: "08:00", bis: "08:45" }],
    versionen: [{ abDatum: startjahr + "-08-01", slots: [
      { id: "mo-1", tag: 1, slot: 1, modus: "einzel", art: "unterricht", klasseId: "k", fachId: "g" }
    ] }],
    ausnahmen: [], ereignisse: []
  };
  assert.equal((await put(mappingPlan)).status, 200);
  const sp24MappingEinstellung = await fetch(url + "/api/stundenplan24/einstellung", {
    method: "PUT", headers: { "content-type": "application/json", cookie, origin: url },
    body: JSON.stringify({
      schulId: "12345678", benutzername: "eigener.login", lehrerkuerzel: "AB",
      server: "zusatz2", passwort: testPasswort
    })
  });
  assert.equal(sp24MappingEinstellung.status, 200);
  const loginNeu = await fetch(url + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nutzer: "test", kennwort: "test-password" })
  });
  const cookieNeu = loginNeu.headers.get("set-cookie").split(";")[0];
  const sp24AbrufOhneNr = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" +
    encodeURIComponent(schuljahr) + "&start=" + wochenstart, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookieNeu, origin: url }, body: "{}"
  });
  const ohneNr = await sp24AbrufOhneNr.json();
  assert.equal(sp24AbrufOhneNr.status, 200);
  assert.equal(ohneNr.aenderungen[0].zuordnungFehlt, true);
  assert.equal(ohneNr.aenderungen[0].automatischAnwendbar, false);
  assert.equal(ohneNr.nichtZuordenbar, 1);

  mappingPlan.versionen[0].slots[0].stundenplan24Nr = "300";
  assert.equal((await put(mappingPlan)).status, 200);
  const loginMitNr = await fetch(url + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nutzer: "test", kennwort: "test-password" })
  });
  const cookieMitNr = loginMitNr.headers.get("set-cookie").split(";")[0];
  const sp24AbrufMitNr = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" +
    encodeURIComponent(schuljahr) + "&start=" + wochenstart, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookieMitNr, origin: url }, body: "{}"
  });
  const mitNr = await sp24AbrufMitNr.json();
  assert.equal(sp24AbrufMitNr.status, 200);
  assert.equal(mitNr.aenderungen[0].zuordnungsart, "stundenplan24Nr");
  assert.equal(mitNr.aenderungen[0].automatischAnwendbar, true);

  delete mappingPlan.versionen[0].slots[0].stundenplan24Nr;
  mappingPlan.stundenplan24Zuordnungen = [
    { klasse: "8a", kurs: "", fach: "GE", klasseId: "k", fachId: "g" }
  ];
  assert.equal((await put(mappingPlan)).status, 200);
  assert.deepEqual((await (await get()).json()).stundenplan24Zuordnungen, mappingPlan.stundenplan24Zuordnungen);
  const invalidMapping = structuredClone(mappingPlan);
  invalidMapping.stundenplan24Zuordnungen[0].fachId = "fehlt";
  assert.equal((await put(invalidMapping)).status, 400);
  const loginMitZuordnung = await fetch(url + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nutzer: "test", kennwort: "test-password" })
  });
  const cookieMitZuordnung = loginMitZuordnung.headers.get("set-cookie").split(";")[0];
  const response = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" +
    encodeURIComponent(schuljahr) + "&start=" + wochenstart, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookieMitZuordnung, origin: url }, body: "{}"
  });
  const mitZuordnung = await response.json();
  assert.equal(response.status, 200);
  assert.equal(mitZuordnung.aenderungen[0].zuordnungsart, "bestaetigt");
  assert.equal(mitZuordnung.aenderungen[0].automatischAnwendbar, true);

  mappingPlan.zeiten.push({ von: "08:50", bis: "09:35" });
  mappingPlan.versionen[0].slots[0].modus = "doppel";
  assert.equal((await put(mappingPlan)).status, 200);
  const loginDoppel = await fetch(url + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nutzer: "test", kennwort: "test-password" })
  });
  const cookieDoppel = loginDoppel.headers.get("set-cookie").split(";")[0];
  const doppelResponse = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" +
    encodeURIComponent(schuljahr) + "&start=" + wochenstart, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookieDoppel, origin: url }, body: "{}"
  });
  assert.equal(doppelResponse.status, 200);
  assert.equal((await doppelResponse.json()).aenderungen[0].automatischAnwendbar, false);

  mappingPlan.versionen[0].slots[0].modus = "einzel";
  assert.equal((await put(mappingPlan)).status, 200);
  fs.writeFileSync(path.join(dir, "verlegung-test"), "");
  const loginVerlegung = await fetch(url + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nutzer: "test", kennwort: "test-password" })
  });
  const cookieVerlegung = loginVerlegung.headers.get("set-cookie").split(";")[0];
  const verlegungResponse = await fetch(url + "/api/stundenplan24/abrufen?schuljahr=" +
    encodeURIComponent(schuljahr) + "&start=" + wochenstart, {
    method: "POST", headers: { "content-type": "application/json", cookie: cookieVerlegung, origin: url }, body: "{}"
  });
  const verlegung = (await verlegungResponse.json()).aenderungen[0];
  assert.equal(verlegungResponse.status, 200);
  assert.equal(verlegung.typ, "verlegung");
  assert.equal(verlegung.datum, wochenstart);
  assert.equal(verlegung.zielSlot, 2);
  assert.equal(verlegung.stundeId, "h1");
  assert.equal(verlegung.automatischAnwendbar, true);
});
