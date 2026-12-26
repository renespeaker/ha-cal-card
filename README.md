# Kalender-Karte fürs Wall Panel

Eine Seite für Home Assistant, auf der die ganze Familie ihren Tag und ihre Woche sieht: gemeinsame Termine, Schule, KiTa, jede Person, Aufgaben und die Einkaufsliste. Gebaut für ein Wall Panel (1280 × 1024, quer). Eine einzige Karte füllt die ganze Ansicht; oben rechts schaltet man zwischen **Jetzt**, **Tag**, **Woche**, **Monat** und **Aufgaben** um.

**Jetzt:** der Blick am Morgen. Je Person, was als Nächstes ansteht, wann man losfahren muss und was heute mit muss. Darunter, wer die Kinder diese Woche bringt und abholt, rechts Konflikte, Hinweise für heute und heute Abend, was bald kommt und die Einkaufsliste.

![Vorschau Jetzt, hell](docs/vorschau-jetzt.png)

![Vorschau Jetzt, dunkel](docs/vorschau-jetzt-dunkel.png)

**Tag:** ein Tag als Zeitraster, die Personen nebeneinander. Die Schule erscheint in der Spalte des Schulkinds, KiTa-Termine beim KiTa-Kind, Familientermine laufen quer über alle. Ein Tipp auf eine freie Stelle legt dort einen Termin an.

![Vorschau Tag](docs/vorschau-tag.png)

**Woche:** heute ganz links und hervorgehoben, dann die nächsten Tage. Zeilen: Familie, die Bereiche (z. B. Schule, KiTa) und darunter jede Person.

![Vorschau Woche, hell](docs/vorschau.png)

![Vorschau Woche, dunkel](docs/vorschau-dunkel.png)

**Monat:** der ganze Monat mit Bändern für Ferien, Besuch oder Schließtage, Feiertagen und Wetter.

![Vorschau Monat](docs/vorschau-monat.png)

**Aufgaben:** die Aufgabenlisten der Personen und der Familie nebeneinander, sortiert nach überfällig, heute, demnächst und ohne Datum. Abhaken mit einem Tipp, Rückgängig ist möglich.

![Vorschau Aufgaben](docs/vorschau-aufgaben.png)

**Termin-Fenster:** ein Tipp auf einen Termin zeigt alles dazu. Wo der Kalender es erlaubt, lässt sich der Termin dort bearbeiten, verschieben (auch zu einer anderen Person) oder löschen.

![Vorschau Termin](docs/vorschau-termin.png)

![Vorschau Termin bearbeiten](docs/vorschau-termin-bearbeiten.png)

*Vorschau mit ausgedachten Beispieldaten: alle Namen, Termine und Orte sind erfunden.*

Die Karte hat dasselbe Aussehen wie die anderen Wall-Panel-Karten (`ha-cam-card`, `ha-weather-card`, `ha-sysinfo-card` …): gleiche Kopfzeile, Farben, Schrift und Kartenecken, hell und dunkel, siehe [docs/design-system.md](docs/design-system.md).

## Was die Karte zeigt

- **Kopfzeile:** Datum oder Zeitraum, was bald beginnt (z. B. „Weihnachtsferien ab Mi“, „Kita geschlossen ab Do“) und die nächste Tonne. Pfeile blättern, „Heute“ springt zurück.
- **Tageskopf:** Wochentag, Datum, Wetter (Symbol und Höchstwert), Feiertag oder Tonne, Kalenderwoche. Antippen öffnet den Tag in der Tag-Ansicht.
- **Kürzel im Familienkalender:** „C: Englisch“ oder „A, B: Hausputz“ landet bei den Personen mit diesem Kürzel (in der Tagesansicht in jeder ihrer Spalten), ohne Kürzel bei der Familie. Erkannt werden auch „AB:“, „a:“, „A und B:“, „A B:“, „A+B:“, „A/B:“ und ganze Vornamen wie „Anna & Ben:“ (weitere Namen mit `aliases`). Steht derselbe Termin auch im eigenen Kalender der Person, erscheint er nur einmal.
- **Mehrtägiges als Band:** ganztägige Termine über mehrere Tage und zeitliche Termine ab 24 Stunden laufen als Balken über die Tage. Ferien, Feiertage und Urlaub sind grün, „geschlossen“ / „fällt aus“ gelb als Hinweis, alles andere grau.
- **Tagesablauf ausblenden:** mit `hide` fallen wiederkehrende Einträge wie Freispiel oder Mittagessen weg.
- **Schulstunden zusammenfassen:** mit `merge: true` werden die Stunden eines Tages zu einem Block „8:00–14:00“, in der Personen-Ansicht mit den Fächern darunter.
- **Losfahren:** `travel_times` verbindet ein Stichwort im Titel oder Ort mit einer Fahrzeit, als Sensor (z. B. Waze) oder feste Minuten. Die Karte zeigt beim nächsten Termin „Losfahren 8:05“, mit `travel_buffer` Minuten Puffer.
- **Heute mitnehmen:** `bring_items` („Sport => Sportbeutel“) und Zeilen „Mitnehmen: …“ in der Terminnotiz. Bei Regen in der Vorhersage kommen die `rain_items` dazu.
- **Bringen & Abholen:** für jeden Bereich mit `person` (Schule, KiTa) je Werktag Bringen (erster Termin) und Abholen (letzter Termin). Ein Termin „Mia bringen“ oder „Leo abholen“ im Kalender einer Person plant die Fahrt, sonst steht dort „? fehlt“. Ist in den nächsten Tagen gar keine Fahrt eingetragen, bleibt der Bereich weg (`runs_always: true` zeigt ihn trotzdem). Ferien und Schließtage stehen in der Zeile, lange Öffnungszeiten (ab 10 Stunden) zählen nicht als Bring- oder Abholzeit. `runs: false` am Bereich blendet ihn aus.
- **Konflikte:** zwei Termine einer Person zur selben Zeit, Termine während jemand verreist ist, und Abholungen ohne Fahrer.
- **Heute und heute Abend:** ganztägige Termine von heute, ab `evening_from` die Tonne und Schließtage von morgen.
- **Bald:** Ferien, Geburtstage, Feiertage, Ausflüge, Besuch und eigene Wörter aus `countdowns`, mit „in 3 Tagen“.
- **Aufgaben und Einkaufsliste:** jede `todo.*`-Liste (lokal, Google Tasks, Bring! …). Neue Aufgaben mit „Heute“ oder „Morgen“ als Fälligkeit.
- **Zurück zum Start:** nach `reset_after` Sekunden ohne Berührung springt die Karte zurück zur Startansicht und zu heute.

Farben: jede Zeile (Familie, Schule, KiTa, jede Person) hat einen eigenen, zarten Farbton für ihre Termine; mit `color` an Person oder Bereich änderbar, mit `colors: false` abschaltbar. Personenbilder kommen aus der person-Entität (`picture` überschreibt, `picture: false` zeigt den Buchstaben). Grün, Gelb und Grau stehen wie bei den anderen Karten für gut/frei, Hinweis und neutral; Blau nur beim Regensymbol.

## Was in Home Assistant eingerichtet sein sollte

Jeder Kalender, den Home Assistant kennt (`calendar.*`), funktioniert: Google, CalDAV/iCloud, lokale Kalender, Abfall- oder Schul-Integrationen. Die Entitäten stehen unter *Entwicklerwerkzeuge → Zustände* (Filter `calendar.`). Für Wetter reicht eine `weather.*`-Entität mit Tagesvorhersage.

## Einbau über HACS

1. HACS → Menü oben rechts → **Benutzerdefinierte Repositories**.
2. `https://github.com/renespeaker/ha-cal-card` eintragen, Typ **Dashboard**.
3. „ha-cal-card“ herunterladen und den Browser neu laden.

Ohne HACS: `dist/ha-cal-card.js` nach `/config/www/` kopieren und unter Einstellungen → Dashboards → Ressourcen als `/local/ha-cal-card.js` (JavaScript-Modul) eintragen.

## Ansicht anlegen

Die Karte braucht eine Ansicht vom Typ **Panel (eine Karte)**. Ein vollständiges Beispiel mit allen Einstellungen steht in [examples/wandpanel.yaml](examples/wandpanel.yaml).

| Einstellung | Bedeutung |
|---|---|
| `family.calendars` | gemeinsame Kalender; Termine mit Kürzel gehen an die Personen |
| `family.tasks` | `todo.*`-Liste der Familie |
| `groups[]` | Bereiche als eigene Zeile: `name`, `icon`, `calendars`, `person` (Spalte in der Tag-Ansicht, Zeile bei Bringen & Abholen), `hide`, `merge` (`true` oder Liste von Kalendern, deren Termine zu einem Block werden), `runs` (`false` oder Liste der Kalender für Bringen & Abholen) |
| `people[]` | Personen: `name`, `code` (Kürzel), `calendars`, `entity` (person.*), `tasks` (todo.*), `driver` (fährt Kinder), `hide`, `aliases` (weitere Namen vor dem Doppelpunkt) |
| `weather` | Wetter-Entität für Tageskopf und Regenhinweis |
| `waste_calendars`, `holiday_calendars` | Tonne bzw. Feiertag im Tageskopf |
| `shopping_list` | `todo.*`-Liste für die Einkaufsliste (z. B. Bring!) |
| `travel_times` | Liste „Stichwort => sensor.fahrzeit“ oder „Stichwort => 15“ |
| `travel_buffer` | Minuten Puffer beim Losfahren (Standard 5) |
| `bring_items` | Liste „Stichwort => Sache“ für „Heute mitnehmen“ |
| `rain_items` | Sachen, die bei Regen mit müssen |
| `countdowns` | weitere Wörter für „Bald“ |
| `overdue_collapse` | Aufgaben, die länger als so viele Tage überfällig sind, als eine Zeile „+N ältere“ (Standard 30, 0 = alle zeigen) |
| `evening_from` | ab wann die Hinweise für heute Abend kommen (Standard 16:00) |
| `view` | Startansicht `now`, `day`, `week`, `month` oder `tasks` (Standard `now`). Ein Link mit `?view=week` (z. B. `/dashboard-x/kalender?view=week`) öffnet die Karte direkt in dieser Ansicht |
| `views` | welche Ansichten oben stehen (Standard alle passenden) |
| `days` | Anzahl Tage in der Woche (3–10, Standard 7) |
| `day_start`, `day_end` | Zeitraster der Tag-Ansicht (Standard 7–21 Uhr) |
| `reset_after` | Sekunden bis zur Rückkehr zur Startansicht (Standard 120, 0 = nie) |
| `keyboard` | Bildschirmtastatur in den Fenstern (Termin, Aufgabe, Artikel): `auto` (Standard, erscheint bei Bedienung per Touch), `true` immer, `false` nie |
| `colors` | `false` schaltet die Kalenderfarben ab; einzelne Farben über `color` an `family`, `groups[]` und `people[]` |
| `theme` | `light`, `dark` oder `auto` |

Bearbeiten und Anlegen gehen nur in Kalendern, die das in Home Assistant können (z. B. lokale Kalender, CalDAV, Google). Hat eine Person keinen eigenen beschreibbaren Kalender, landet ihr neuer Termin mit ihrem Kürzel im Familienkalender.

## Entwicklung

```
npm test               # Logik prüfen
npm run build          # dist/ha-cal-card.js aus src/ erzeugen
TZ=Europe/Berlin node test/preview.mjs  # Vorschaubilder mit Beispieldaten (Playwright)
```
