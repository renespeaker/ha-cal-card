# Kalender-Karte fürs Wall Panel

Eine Seite für Home Assistant, auf der die ganze Familie ihre Woche sieht: gemeinsame Termine, Schule, KiTa und jede Person, gebaut für ein Wall Panel (1280 × 1024, quer). Eine einzige Karte füllt die ganze Ansicht und hat zwei Ansichten, umschaltbar oben rechts.

**Woche:** heute ganz links und hervorgehoben, dann die nächsten Tage. Zeilen: Familie, die Bereiche (z. B. Schule, KiTa) und darunter jede Person.

![Vorschau Woche, hell](docs/vorschau.png)

![Vorschau Woche, dunkel](docs/vorschau-dunkel.png)

**Personen:** ein Tag als Zeitraster, die Personen nebeneinander. Die Schule erscheint in der Spalte des Schulkinds, KiTa-Termine beim KiTa-Kind, Familientermine laufen quer über alle.

![Vorschau Personen, hell](docs/vorschau-personen.png)

![Vorschau Personen, dunkel](docs/vorschau-personen-dunkel.png)

*Vorschau mit ausgedachten Beispieldaten: alle Namen, Termine und Orte sind erfunden.*

Die Karte hat dasselbe Aussehen wie die anderen Wall-Panel-Karten (`ha-cam-card`, `ha-weather-card`, `ha-sysinfo-card` …): gleiche Kopfzeile, Farben, Schrift und Kartenecken, hell und dunkel, siehe [docs/design-system.md](docs/design-system.md).

## Was die Karte zeigt

- **Kopfzeile:** Zeitraum, Anzahl Termine, was in der Woche beginnt (z. B. „Weihnachtsferien ab Mi“, „Kita geschlossen ab Do“) und die nächste Tonne. Rechts die heutigen Termine, die noch kommen, bzw. in der Personen-Ansicht die Tagesauswahl.
- **Tageskopf:** Wochentag, Datum, Wetter (Symbol und Höchstwert), Feiertag oder Tonne, Kalenderwoche. Antippen öffnet den Tag in der Personen-Ansicht.
- **Kürzel im Familienkalender:** „C: Englisch“ oder „A, B: Hausputz“ landet bei den Personen mit diesem Kürzel, ohne Kürzel bei der Familie. Steht derselbe Termin auch im eigenen Kalender der Person, erscheint er nur einmal.
- **Mehrtägiges als Band:** ganztägige Termine über mehrere Tage laufen als Balken über die Tage. Ferien, Feiertage und Urlaub sind grün, „geschlossen“ / „fällt aus“ gelb als Hinweis, alles andere grau.
- **Tagesablauf ausblenden:** mit `hide` fallen wiederkehrende Einträge wie Freispiel oder Mittagessen weg.
- **Schulstunden zusammenfassen:** mit `merge: true` werden die Stunden eines Tages zu einem Block „8:00–14:00“, in der Personen-Ansicht mit den Fächern darunter.
- **Zurück zum Start:** nach `reset_after` Sekunden ohne Berührung springt die Karte zurück zur Startansicht und zu heute.

Farben: keine eigenen Personenfarben. Grün, Gelb und Grau stehen wie bei den anderen Karten für gut/frei, Hinweis und neutral; Blau nur beim Regensymbol.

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
| `groups[]` | Bereiche als eigene Zeile: `name`, `icon`, `calendars`, `person` (Spalte in der Personen-Ansicht), `hide`, `merge` |
| `people[]` | Personen: `name`, `code` (Kürzel), `calendars`, `entity` (person.*), `hide` |
| `weather` | Wetter-Entität für den Tageskopf |
| `waste_calendars`, `holiday_calendars` | Tonne bzw. Feiertag im Tageskopf |
| `view` | Startansicht `week` oder `people` |
| `days` | Anzahl Tage (3–10, Standard 7) |
| `day_start`, `day_end` | Zeitraster der Personen-Ansicht (Standard 7–21 Uhr) |
| `reset_after` | Sekunden bis zur Rückkehr zur Startansicht (Standard 120, 0 = nie) |
| `theme` | `light`, `dark` oder `auto` |

## Entwicklung

```
npm test               # Logik prüfen
npm run build          # dist/ha-cal-card.js aus src/ erzeugen
node test/preview.mjs  # Vorschaubilder mit Beispieldaten (Playwright)
```
