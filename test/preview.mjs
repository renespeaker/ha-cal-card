// Vorschau-Bilder mit ausgedachten Beispieldaten: npm run build && node test/preview.mjs  → docs/vorschau*.png
// Alle Namen, Termine und Orte sind erfunden.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const card = readFileSync('dist/ha-cal-card.js', 'utf8');
const NOW = '2026-12-21T10:47:00+01:00'; // Montag

// Termine je Kalender, Tage relativ zum Montag (0 = Mo 21.12.)
const D = (day, hm) => {
  const d = new Date(2026, 11, 21 + day);
  if (!hm) return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
  const [h, m] = hm.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return { dateTime: d.toISOString() };
};
const ev = (summary, day, from, to, day2) => ({ summary, start: D(day, from), end: from ? D(day2 ?? day, to) : D((day2 ?? day) + 1) });
const cals = {
  'calendar.familie': [
    ev('Oma und Opa zu Besuch', -1, null, null, 6),
    ev('Zahnarzt', 0, '16:30', '17:00'),
    ev('A: Paket abholen', 0, '9:00', '10:00'),
    ev('M: Hausaufgaben-Check', 0, '18:45', '19:00'),
    ev('M: Hausaufgaben-Check', 1, '17:15', '17:30'),
    ev('Einkaufen online', 1, '20:30', '20:45'),
    ev('Eislaufen', 2, '12:00', '14:00'),
    ev('Braten abholen', 2, '14:00', '15:00'),
    ev('Baum schmücken', 3, '15:00', '16:00'),
    ev('A, B: Hausputz', 4, '13:00', '14:00'),
    ev('L: Englisch', 4, '15:00', '16:00'),
    ev('M: Englisch', 4, '16:00', '17:00'),
    ev('Kino', 5, '20:00', '22:00'),
  ],
  'calendar.anna': [ev('Team-Frühstück', 0, '8:30', '9:30'), ev('Friseur', 2, '10:00', '11:00')],
  'calendar.ben': [ev('Fußball', 1, '19:00', '20:30'), ev('Werkstatt', 3, '8:00', '9:00')],
  'calendar.mia': [ev('Geburtstag Lina', 1, '15:00', '17:30')],
  'calendar.leo': [ev('Schwimmkurs', 6, '12:50', '13:50')],
  'calendar.schule': [
    ev('Sport', 0, '8:00', '9:30'), ev('Mathe', 0, '10:00', '11:30'), ev('Hausaufgaben', 0, '13:15', '14:00'),
    ev('Deutsch', 1, '8:00', '9:30'), ev('Musik', 1, '10:00', '11:30'), ev('Hausaufgaben', 1, '13:15', '14:00'),
    ev('Weihnachtsferien', 2, null, null, 12),
  ],
  'calendar.kita': [
    ev('Spielzeugtag', 0), ev('Freispiel', 0, '9:00', '11:30'), ev('Mittagessen', 0, '11:30', '12:00'), ev('Ruhezeit', 0, '12:15', '12:45'),
    ev('Gemeinsames Frühstück', 1), ev('Singkreis', 1, '10:45', '11:00'), ev('Freispiel', 1, '9:00', '11:30'),
    ev('Musikkurs', 2, '9:45', '10:30'), ev('Turnen', 2, '13:00', '14:00'), ev('Mittagessen', 2, '11:30', '12:00'),
    ev('Kita geschlossen – Weihnachten', 3, null, null, 8),
  ],
  'calendar.abfall': [ev('Bioabfall', 1)],
  'calendar.feiertage': [ev('Heiligabend', 3), ev('1. Weihnachtstag', 4), ev('2. Weihnachtstag', 5)],
};
const forecast = [3, 5, 6, 8, 11, 12, 9].map((t, i) => ({ datetime: D(i, '12:00').dateTime, condition: ['cloudy', 'partlycloudy', 'rainy', 'cloudy', 'sunny', 'partlycloudy', 'cloudy'][i], temperature: t }));
const states = {
  'weather.home': { state: 'cloudy', attributes: { temperature: 3 } },
  'person.anna': { state: 'home', attributes: {} },
  'person.ben': { state: 'not_home', attributes: {} },
  'person.mia': { state: 'Schule', attributes: {} },
  'person.leo': { state: 'KiTa', attributes: {} },
};
const config = {
  type: 'custom:ha-cal-card',
  theme: 'light',
  weather: 'weather.home',
  family: { calendars: ['calendar.familie'] },
  groups: [
    { name: 'Schule', icon: 'school', person: 'Mia', calendars: ['calendar.schule'], merge: true },
    { name: 'KiTa', icon: 'kita', person: 'Leo', calendars: ['calendar.kita'], hide: ['Freispiel', 'Mittagessen', 'Ruhezeit'] },
  ],
  people: [
    { name: 'Anna', code: 'A', calendars: ['calendar.anna'], entity: 'person.anna' },
    { name: 'Ben', code: 'B', calendars: ['calendar.ben'], entity: 'person.ben' },
    { name: 'Mia', code: 'M', calendars: ['calendar.mia'], entity: 'person.mia' },
    { name: 'Leo', code: 'L', calendars: ['calendar.leo'], entity: 'person.leo' },
  ],
  waste_calendars: ['calendar.abfall'],
  holiday_calendars: ['calendar.feiertage'],
};

const browser = await chromium.launch();
for (const [file, theme, view] of [['docs/vorschau.png', 'light', 'week'], ['docs/vorschau-dunkel.png', 'dark', 'week'], ['docs/vorschau-personen.png', 'light', 'people'], ['docs/vorschau-personen-dunkel.png', 'dark', 'people']]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1024 }, deviceScaleFactor: 2, timezoneId: 'Europe/Berlin' });
  await page.clock.setFixedTime(new Date(NOW));
  page.on('pageerror', (e) => console.error(e));
  await page.setContent('<!DOCTYPE html><html><body style="margin:0"><div id="w" style="width:1280px;height:1024px"></div></body></html>');
  await page.addScriptTag({ content: card });
  await page.evaluate(({ cals, forecast, states, config, theme, view }) => {
    const el = document.createElement('ha-cal-card');
    el.setConfig({ ...config, theme, view, height: '1024px' });
    el.hass = {
      states,
      themes: { darkMode: theme === 'dark' },
      callApi: async (m, path) => cals[path.split('?')[0].replace('calendars/', '')] || [],
      connection: { subscribeMessage: (cb) => (setTimeout(() => cb({ forecast }), 10), Promise.resolve(() => {})) },
    };
    document.getElementById('w').appendChild(el);
  }, { cals, forecast, states, config, theme, view });
  await page.waitForTimeout(600);
  await page.screenshot({ path: file });
  await page.close();
  console.log(file);
}
await browser.close();
