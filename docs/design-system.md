# Gemeinsames Aussehen der Wall-Panel-Karten

Gilt für alle Wall-Panel-Karten (`ha-weather-card`, `ha-cam-card`, `ha-traffic-card`, `ha-flights-card`, `ha-sysinfo-card`, `ha-cal-card` …).

- **Fläche:** fest 1280 × 1024 entworfen, als Ganzes per `transform: scale()` auf die verfügbare Fläche skaliert und mittig gesetzt. Kein Scrollen.
- **Raster:** 16 px Rand, 12 px Abstand zwischen Karten, Kartenecken 12 px, innere Felder 8–10 px.
- **Schrift:** `Inter, Roboto, system-ui, sans-serif`; Überschriften 11–12 px, fett, Großbuchstaben, 1 px Sperrung, gedämpfte Farbe; Zahlen fett mit `tabular-nums`.
- **Thema:** `theme: light | dark | auto`, Standard `light`.

| Token | Hell | Dunkel | Zweck |
|---|---|---|---|
| `--bg` | #F2F4F6 | #0F1418 | Hintergrund |
| `--card` | #FFFFFF | #182028 | Karten |
| `--inner` | #EEF1F4 | #1F2933 | Felder in Karten, Spuren |
| `--line` | #D9DFE5 | #26313B | Linien |
| `--text` | #16202A | #E8EEF2 | Text |
| `--muted` | #55626E | #9AA8B4 | Nebentext, Überschriften |
| `--border` | #B5C0CA | #33414D | Knöpfe |
| `--accent` | #F2B544 | #F2B544 | Hervorhebung, Sonne |
| `--good` / `--warn` / `--bad` | #1E9E7A / #C98A00 / #D64545 | #5FD4B1 / #F2B544 / #FF6B6B | Zustände |
| `--rain` | #3D8FE6 | #6CB6FF | nur Niederschlag |
| `--temp` | #E07B39 | #FF9F5A | Temperaturkurve |

Knöpfe: 44–46 px hoch, Rand `--border`, Ecken 10 px. Ein Blau steht nur für Regen.


## Systeminfo-Karte (ha-sysinfo-card)

Keine eigenen Farben: nur `--good` / `--warn` / `--bad` für Zustände, alles andere bleibt grau (`--muted`). Der Kopf bekommt bei Warnung bzw. Fehler einen Rand in `--warn` bzw. `--bad` und zeigt sonst „Alles in Ordnung“ in `--good`.

## Kalender-Karte (ha-cal-card)

Ab 0.2.4 auf Renés Wunsch (21.12.2026) Kalenderfarben: jede Zeile (Familie, Bereiche, Personen) hat einen zarten Ton als Termin-Hintergrund (20 %), Randstrich und Ring ums Personenbild. Familie grau `#8C939C`, sonst der Reihe nach `#5E9FA6` `#C2789A` `#8A8FD6` `#B5915E` `#6FA38C` `#C98572` `#7E97B8` `#A58CC0` (per `color` änderbar, `colors: false` aus). Die Töne sind bewusst gedämpft, damit sie nicht als Status (Grün/Gelb/Rot), Regen (Blau), Bewegung (Orange) oder Klingel (Violett) gelesen werden; Bänder für Ferien und Schließtage behalten ihre Statusfarben. Früher galt: keine Personenfarben. Heute: Spalte mit `--accent` 10 % hinterlegt, Wochentag in `--acc-t`. Bänder für mehrtägige ganztägige Termine: Ferien/Feiertag/Urlaub `--good`, geschlossen/fällt aus `--warn`, sonst `--muted`. Feiertagsname im Tageskopf in `--acc-t`. Wetter grau, nur das Regensymbol in `--rain`. Jetzt-Linie in der Tag-Ansicht `--bad`. Ab 0.2.0: Ansichts-Umschalter als Tab-Box in der Kopfzeile (aktiver Tab `--text` auf `--card`). Konflikte und „? fehlt“ in `--warn`, überfällige Aufgaben `--warn`, abgehakt `--good`. Schrift ab 0.2.3: Überschriften und Uhrzeiten fett (700–800), Termintitel und Listen normal (500), damit lange Titel auf dem Panel lesbar bleiben; Titel brechen um (bis 3 Zeilen) statt abgeschnitten zu werden. Termin-Fenster mit Rahmen in `--accent`, Speichern `--accent`, Löschen `--bad` als Umriss.
