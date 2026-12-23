# Skriptorium

Skriptorium ist eine lokal betriebene Webanwendung zur Verwaltung von Klassen, Noten, Erwartungsbildern, Korrekturen und pädagogischen Notizen. Die Oberfläche läuft im Browser; der Server speichert die Anwendungsdaten als JSON-Dateien im Ordner `data/` und erstellt PDF-Ausgaben.

## Funktionsumfang

- **Klassenverwaltung:** Klassen und Kurse nach Schuljahr verwalten, Fächer und Gewichtungen festlegen sowie Schülerlisten pflegen. Die Reihenfolge lässt sich am Griff durch Ziehen oder mit den Pfeiltasten ändern; sie gilt auch in der Notentabelle und bleibt beim Hinzufügen und Umbenennen erhalten. Eine aktive Notentabellen-Sortierung wird dabei zurückgesetzt. Bei Klassen- und Schuljahreswechseln lassen sich vorhandene Schüler-IDs wiederverwenden; der Export enthält einen ID-Index und weist auf mögliche Namensduplikate mit unterschiedlichen IDs hin.
- **Notenverwaltung:** Leistungen je Fach und Halbjahr erfassen, Noten und Notenpunkte eintragen und gewichtete Durchschnitte und Tendenzen automatisch berechnen lassen.
- **Erwartungsbilder und Korrekturen:** Erwartungsbilder mit Aufgaben, Kriterien und Bewertungspunkten erstellen und bearbeiten. Gehört eine Klassenstufe zu genau einer Klasse, wird sie beim Öffnen automatisch ausgewählt. Im Viewer zeigt die Notenübersicht die Leistungen und Halbjahresdurchschnitte des aktuellen Fachs und öffnet per Namensklick die jeweilige Korrektur. Epochalnotizen werden diesem Fach zugeordnet; dafür muss das Fach in Erwartungsbild und Klasse übereinstimmen. Über „Alternatives Erwartungsbild“ kann einer Person für dieselbe Leistung eine andere Arbeit desselben Fachs zugeordnet werden. Die bisherige Note bleibt bis zur Korrektur erhalten; das Ergebnis der Alternative wird in dieselbe Leistungsspalte übernommen. Die Zuordnung lässt sich dort auch zurücksetzen. Korrekturen und Ergebnisse lassen sich als PDF ausgeben.
- **Epochal- und Prozessnoten:** Beobachtungen je Schülerin oder Schüler mit Notizen, Kriterien, Anhängen und Bewertungen dokumentieren. Notiz-PDFs führen die Schüler-ID sichtbar und als PDF-Gliederungseintrag; beim Import wird jede markierte Seite anhand der ID automatisch zugeordnet. Für Prozessnotizen enthält die Vorlage außerdem den Prozesstitel. Optional kann vor dem Speichern jede zugeordnete Seite geprüft und ihr Datum manuell bestätigt werden. Vektorbasierte E-Ink-Handschrift aus PDF-Ink-Annotationen wird in die Seite übernommen und angezeigt. Druckdialoge und Scans können PDF-Lesezeichen entfernen; Scan-OCR wird nicht unterstützt. Prozessnoten und Epochalnoten samt Worturteilen können festgehalten und als Bögen ausgegeben werden.
- **Seitenhilfe und Mobilansicht:** Der Fragezeichen-Button in der Kopfzeile erklärt kontextbezogen die jeweils geöffnete Seite. Epochal- und Prozessnotentabellen bleiben auf schmalen Bildschirmen innerhalb ihres eigenen horizontal scrollbar.
- **Kopfnoten:** In Klassen der Sekundarstufe I Beobachtungen zu Mitarbeit, Fleiß, Ordnung und Betragen erfassen und zusammenstellen. „Speichern“ übernimmt auch eine noch nicht hinzugefügte Notiz des gewählten Bereichs.
- **Sicherung und Auswertung:** Schuljahresdaten exportieren und wieder importieren; Notenverläufe und Auswertungen zu Erwartungsbildern anzeigen.
- **Benutzerkonto:** Anmeldung, Kennwortänderung, automatische Abmeldung und anpassbare Bewertungsraster.
- **Jahresplanung:** Die Klassenverwaltung bleibt vollständig verfügbar und ist über die Jahresplanung erreichbar. Nach Auswahl des Bundeslands zeigt die Wochenübersicht Ferien und Feiertage des Anfangsjahres des gewählten Schuljahres und des Folgejahres. Die Daten stammen aus der [OpenHolidays API](https://www.openholidaysapi.org/) und stehen unter der [ODbL](https://opendatacommons.org/licenses/odbl/); sie sind auf regionale Abweichungen zu prüfen. Beim Abruf werden Bundesland und Zeitraum an den Dienst übertragen. Internetzugang ist erforderlich; bei Fehlern wird kein Ersatzkalender angezeigt.
- **Sequenz- und Stundenplanung:** Sequenzpläne werden pro Klasse/Kurs und Fach gespeichert und enthalten Lernbereich, Stunden, Lernziele, Materialien und Tags. Ein versionierter persönlicher Wochenstundenplan ordnet Fachstunden und Aufsichten Zeitfenstern zu; Aufsichten können eigene Beginn- und Endzeiten haben. Fachfarben, Zeitfenster und tägliche Stundenzahl sind konfigurierbar. Einträge können jede Woche oder nur in A- bzw. B-Wochen stattfinden. Der erste Montag nach dem Ende der Sommerferien des gewählten Bundeslands wird automatisch als erste A-Woche verwendet; der Wechsel läuft auch in den Ferien und über den Jahreswechsel weiter. Termine werden aus den gültigen Stundenplanversionen abgeleitet und berücksichtigen geladene Ferien und Feiertage. Ausfälle verschieben die betroffene Stunde und folgende offene Stunden; Verlegungen innerhalb derselben Woche lassen die Folgetermine bestehen, spätere Verlegungen verschieben sie mit. Änderungen gelten ab ihrem Datum; frühere Stundenplanversionen bleiben erhalten. Konflikte mit veralteten Ausnahmen werden angezeigt.
- **Stundenplan24-Vertretungspläne:** Für den Abruf werden Schulnummer, VpMobile24-Benutzername, Lehrerkürzel, Lehrerpasswort und der von der Schule angegebene Downloadserver konfiguriert. Nach dem Abruf lassen sich unter „Stundenplan24-Zuordnung“ die Kombinationen aus externer Klasse, Kurs und Fach einer Skriptorium-Klasse und ihrem Fach zuordnen (etwa `5a · GE` zu `5a · Geschichte`). Vorschläge müssen geprüft und gespeichert werden; Zuordnungen gelten für das jeweilige Schuljahr und können dort geändert oder entfernt werden. Bei passender Stundenplanversion, Wochentag, Stunde und A-/B-Woche zeigt eine gemeinsame Karte das SQP-Thema und Material mit den aktuellen Stundenplan24-Angaben. Nicht eindeutig zugeordnete oder zusätzliche Vertretungsstunden bleiben separat sichtbar. Eindeutige Ausfälle einer Einzelstunde können nach erneutem Abruf automatisch übernommen werden. Eine im Slot hinterlegte `Nr` bleibt als zusätzliche Zuordnungsmöglichkeit erhalten. Pausen werden aus den Zeitlücken zwischen den Stunden des Schulplans abgeleitet; Tageshinweise erscheinen im Kopf des jeweiligen Wochentags. Der Klassenkatalog verknüpft `Nr`-Einträge mit dem ursprünglichen Lehrerkürzel, damit auch Stunden mit geänderter Vertretungslehrkraft auffindbar sind. Das Lehrerpasswort wird serverseitig unverschlüsselt in `data/benutzer.json` gespeichert (Dateirechte `0600` unter Linux) und nie an den Browser zurückgegeben. Alternativ kann `STUNDENPLAN24_PASSWORT` in der Serverumgebung gesetzt werden; ein gespeichertes Passwort hat Vorrang. Der Ordner `data/` darf nicht öffentlich zugänglich sein und muss in Backups geschützt werden.
- **Schulische Ereignisse und Export:** Ereignisse wie Zeugnis- oder bewegliche Feiertage lassen sich manuell im Ereignisdialog anlegen oder per `.ics` importieren und anschließend bearbeiten. Der ICS-Import befindet sich in der Jahresübersicht beim Schuljahr-Backup. Ein Ereignis kann für Sek I, Sek II oder beide Stufen gelten und für die gewählte Stufe als schulfrei markiert werden. Notenstopps und Zeugnisausgaben werden in der entsprechenden Fachplanung hervorgehoben. Bereits vergangene unterrichtsfreie Tage lassen sich nicht nachträglich verändern. Der ICS-Import übernimmt einzelne Termine (Ganztagstermine und Datumsbereiche); wiederkehrende `RRULE`-Termine müssen im Kalender einzeln exportiert werden. Die Schuljahressicherung enthält auch Jahresplanung und Ereignisse. Sequenzen lassen sich als terminunabhängige JSON-Vorlage sichern/wiederherstellen und im Skriptorium-PDF-Stil drucken.

Stundenplan24-Ausfälle vergangener Tage werden beim Abruf nicht automatisch hinzugefügt oder entfernt. Eindeutige Verlegungen von Einzelstunden auf freie zusätzliche Slots können übernommen werden; das Thema bleibt an der ursprünglichen Sequenzstunde. Bei vergangenen Terminen ist eine Bestätigung erforderlich; dabei wird angezeigt, wie viele vergangene Sequenztermine betroffen sind. Übernommene Stundenplan24-Änderungen lassen sich im Abrufbericht rückgängig machen. Belegte Ziele, Teilausfälle von Doppelstunden, zusätzliche Stunden und nicht eindeutig zuordenbare Verlegungen müssen weiterhin manuell geprüft werden.

Identische klassenübergreifende Stundenplan24-Zeilen werden zu einer Karte und einer Zuordnungszeile zusammengefasst, wenn unter anderem Unterrichtsnummer, Zeit, Lehrkraft, Fach, Kurs, Raum und Änderungen übereinstimmen. Eine Bestätigung speichert die Zuordnung für die angezeigten Klassen; widersprüchliche Zuordnungen müssen aufgelöst werden. Einträge ohne ausreichende Übereinstimmung bleiben getrennt.

Pausenaufsichten aus dem eigenen Stundenplan erscheinen im passenden Pausenfeld. Stundenplan24-Aufsichten werden anhand von Fach bzw. Hinweis erkannt und bei passenden Zeitangaben ebenfalls im Pausenfeld angezeigt; sonst bleiben sie als externe Einträge sichtbar. Vergangene Stunden sind im Stundenplan ausgegraut. Unterrichtsinhalte vergangener Sequenzstunden können ausdrücklich zur Korrektur freigegeben werden; die Termine selbst bleiben geschützt.

Über „Termin bearbeiten“ lässt sich eine Leistungsbewertung mit optionalem Erwartungsbild an einer Unterrichtsstunde planen. Sie folgt dieser Stunde bei einer Verschiebung und wird in den Planungsübersichten hervorgehoben. Dadurch wird noch keine Leistung oder Note in der Notentabelle angelegt.

In der Schulwochentabelle öffnet ein Klick auf eine Unterrichtsstunde einen Dialog zum Bearbeiten von Thema, Lernziel, Materialien und Tags sowie zum Aufrufen der Terminbearbeitung. Vergangene Inhalte müssen zuerst ausdrücklich freigegeben werden; vergangene Termine bleiben geschützt. Die Sequenzbearbeitung befindet sich in der Unterrichtsstundenansicht. Der Bereich „Schuljahr“ lässt sich in jeder der vier Ansichten einklappen; die Einstellung gilt für alle Ansichten gemeinsam. Die Browser-Zurück- und Vorwärtsnavigation stellt zuvor geöffnete Reiter und Planungsansichten wieder her.

Im Benutzermenü „Einstellungen“ findest du die Bundeslandauswahl, die Stundenplan-Zeitfenster und das Bewertungsraster. Den Stundenplan bearbeitest du über „Jahresplanung → Stundenplan → Stundenplan bearbeiten“. Fachstunden, freie Stunden und Aufsichten lassen sich per Drag-and-drop oder durch Auswählen und Anklicken eines Feldes platzieren. Aufsichten können auf Pausen sowie vor und nach dem Unterricht gezogen werden; Ort und genaue Zeiten sind bearbeitbar. Die Stundendauer wird einmal festgelegt; je Stunde genügt eine Startzeit. Einträge können einen abweichenden Beginn haben, Doppelstunden dauern in neu gespeicherten Versionen ohne Zwischenpause das Doppelte einer Stunde. Ältere Versionen behalten ihre bisherigen Zeiten. Fachfarben werden im Overlay für Klasse/Fach festgelegt. Werden freie Stunden angelegt, kann direkt eine Klasse oder ein Kurs samt Fach und leerer Jahresverlaufsplanung erstellt werden, ohne Schülerimport. Zeit- und Planänderungen werden als optional benannte Version ab dem gewählten Datum gespeichert.

Ist noch kein Stundenplan vorhanden, kann der erste Plan rückwirkend ab einem Datum im gewählten Schuljahr angelegt werden. Spätere Änderungen gelten ab heute oder einem künftigen Datum. Unter „Stundenplan-Versionen“ lässt sich jeder gespeicherte Plan einschließlich früherer Versionen schreibgeschützt einsehen.

Unter „Jahresverlaufsplanungen“ stehen eine Schulwochentabelle und eine Unterrichtsstundentabelle zur Auswahl. Die Stundenliste zeigt laufende Nummern, bietet eine durchsuchbare Tag-Suche und kann das Gesamtjahr oder kommende Stunden zuerst anzeigen; vergangene Stunden bleiben dabei ausgegraut. Ferien erscheinen als Block. Markiere den ersten und letzten noch nicht zugeordneten künftigen Termin und lege daraus eine benannte, farbige Sequenz an. Bereits eingegebene Inhalte und Stundenkennungen bleiben dabei erhalten; zugeordnete Stunden bleiben in den Übersichten sichtbar. Sequenzen lassen sich aufklappen, bearbeiten, als JSON-Vorlage exportieren oder als PDF drucken. Ohne ausgewählte Sequenz kann stattdessen der Druck der gesamten Jahresübersicht gewählt werden; die Jahresstatistik zeigt gehaltene, künftige, verschobene und ausgefallene Termine. Ausfälle, Verlegungen und deren Rücknahme werden über „Termin bearbeiten“ verwaltet. Eine Vorlage kann in eine ausgewählte Sequenz mit gleicher Stundenzahl importiert werden; vergangene Stunden bleiben geschützt und Zuordnungen erhalten. Ein Klick auf eine Unterrichtskarte im Wochenplan öffnet ihre Jahresverlaufsplanung. Jede Klasse bzw. jeder Kurs behält einen eigenen Verlauf; zukünftige Stundenplanänderungen verschieben die Vorschläge, ohne die Stundeninhalte zu löschen. Das Schuljahr-Backup kann exportiert und importiert werden; beim Import werden vorhandene Klassen und Noten des Schuljahres ersetzt.

Die Jahresstatistik umfasst die Stundenplanslots aller Klassen und Fächer im gewählten Schuljahr, auch ohne Sequenzzuordnung. Vergangene nicht ausgefallene Termine gelten als gehalten; eine Doppelstunde zählt als ein Termin. Ausfälle und erfolgreiche Verlegungen werden nach Fach und nach ihrem ursprünglichen Wochentag ausgewertet.

Abgerufene Ferienkalender werden pro Schuljahr gespeichert und gelten für die Terminplanung ab dem Abrufdatum; davor bleibt die bisherige Kalenderfassung maßgeblich. Dadurch ändern spätere Abrufe und Bundeslandwechsel vergangene Termine nicht. Bei fehlender Verbindung bleibt der zuletzt gespeicherte Kalender erhalten. Für vergangene Schuljahre ohne gespeicherten Kalender werden keine historischen Termine nachträglich rekonstruiert. Schulinterne Ereignisse sind zunächst Hinweise und sperren keine Unterrichtstermine.

## Vorschau

Die Screenshots zeigen die einzelnen Bereiche mit ausschließlich künstlichen Beispieldaten.

<table>
  <tr>
    <td><strong>Klassenverwaltung</strong><br><img src="docs/screenshots/klassenverwaltung.png" width="480" alt="Klassenverwaltung mit Beispielklasse, Fach und Schülerliste"></td>
    <td><strong>Notenverwaltung</strong><br><img src="docs/screenshots/notenverwaltung.png" width="480" alt="Notentabelle mit Beispielleistungen"></td>
  </tr>
  <tr>
    <td><strong>Epochalnoten</strong><br><img src="docs/screenshots/epochalnoten.png" width="480" alt="Epochalnoten mit Beispielbeobachtung"></td>
    <td><strong>Prozessnoten</strong><br><img src="docs/screenshots/prozessnoten.png" width="480" alt="Prozessnoten mit Beispielbeobachtung"></td>
  </tr>
  <tr>
    <td><strong>Erwartungsbilder</strong><br><img src="docs/screenshots/erwartungsbilder.png" width="480" alt="Verwaltung eines Beispiel-Erwartungsbilds"></td>
    <td><strong>Korrektur-Viewer</strong><br><img src="docs/screenshots/korrektur-viewer.png" width="480" alt="Korrektur eines Beispiel-Erwartungsbilds"></td>
  </tr>
</table>

## Betrieb

Skriptorium kann direkt mit Node.js oder als Docker-Container betrieben werden. Es benötigt keine zusätzlichen Node.js-Pakete.

### Node.js

Voraussetzung ist Node.js 18 oder neuer.

```bash
npm start
```

Anschließend die Anwendung unter <http://localhost:8080> öffnen. Der Server lauscht standardmäßig nur auf dem lokalen Rechner.

### Docker

Mit Docker Compose lässt sich die Anwendung aus dem Projektordner starten:

```bash
docker compose up --build -d
```

Die Anwendungsdaten werden im lokalen Ordner `data/` gespeichert. Das Stundenplan24-Passwort kann in den Einstellungen eingetragen werden; alternativ lässt sich `STUNDENPLAN24_PASSWORT` in einer lokalen `.env` im Projektordner setzen. Für Zugriffe außerhalb des lokalen Rechners müssen Netzwerkkonfiguration, HTTPS und Zugriffsschutz passend zur jeweiligen Umgebung eingerichtet werden.

## Erstanmeldung und Daten

Beim ersten Start wird der Benutzer `lehrkraft` mit einem zufälligen Erstkennwort angelegt. Auf der Anmeldeseite kann der Startzugang einmalig angezeigt werden; das Kennwort wird dabei aus dem Datenordner entfernt. Rufe es nur über ein vertrauenswürdiges lokales Netz ab, notiere es sicher und ändere es nach der Anmeldung. Der Container muss dafür nicht über eine Konsole erreichbar sein.

Das öffentliche Repository enthält keinen Anwendungsdatenbestand. Reale Namen, Noten und andere vertrauliche oder personenbezogene Daten gehören nicht in GitHub; der Ordner `data/` ist deshalb in `.gitignore` ausgeschlossen.

## Autor, Lizenz und Haftung

Autor: Am4rantheus.

Das Projekt steht unter **CC BY-NC-SA 4.0**. Kommerzielle Nutzung ist nicht gestattet. Die mitgelieferten Open-Sans-Schriftdateien stehen separat unter SIL Open Font License 1.1; siehe `public/fonts/OFL.txt`.

Die Nutzung erfolgt auf eigene Verantwortung. Für Schäden oder Folgen aus Nutzung, Fehlkonfiguration oder Missbrauch wird – soweit gesetzlich zulässig – keine Haftung übernommen; zwingende gesetzliche Haftung bleibt unberührt. Weitere Lizenzbedingungen stehen in [`LICENSE`](LICENSE).
