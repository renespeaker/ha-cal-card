// Vorschau-Bilder mit ausgedachten Beispieldaten: npm run build && TZ=Europe/Berlin node test/preview.mjs  → docs/vorschau*.png
// Alle Namen, Termine und Orte sind erfunden.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const card = readFileSync('dist/ha-cal-card.js', 'utf8');
const NOW = '2026-12-21T10:47:00+01:00'; // Montag
const MORNING = '2026-12-21T07:05:00+01:00';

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
    ev('Oma und Opa zu Besuch', -1, '14:00', '18:00', 6),
    { ...ev('Zahnarzt', 0, '16:30', '17:00'), location: 'Praxis am Markt', description: 'Mitnehmen: Versichertenkarte' },
    ev('A: Paket abholen', 0, '9:00', '10:00'),
    ev('BA: Elternabend', 0, '19:30', '20:30'),
    ev('m, l: Kinderturnen', 0, '15:30', '16:15'),
    ev('M: Hausaufgaben-Check mit Lernplan', 0, '18:45', '19:00'),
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
  'calendar.anna': [{ ...ev('Team-Frühstück', 0, '8:30', '9:30'), location: 'Büro' }, ev('Friseur', 2, '10:00', '11:00'), ev('Mia bringen', 0, '7:40', '8:00'), ev('Leo abholen', 0, '14:30', '15:00'), ev('Mia bringen', 1, '7:40', '8:00')],
  'calendar.ben': [ev('Fußball', 1, '19:00', '20:30'), ev('Werkstatt', 3, '8:00', '9:00'), ev('Leo bringen', 0, '7:30', '7:45'), ev('Mia abholen', 0, '13:30', '14:00'), ev('Leo bringen', 1, '7:30', '7:45')],
  'calendar.mia': [ev('Geburtstag Lina', 1, '15:00', '17:30')],
  'calendar.leo': [ev('Schwimmkurs', 6, '12:50', '13:50')],
  'calendar.schule': [
    ev('Sport', 0, '8:00', '9:30'), ev('Mathe', 0, '10:00', '11:30'), ev('Hausaufgaben', 0, '13:15', '14:00'),
    ev('Deutsch', 1, '8:00', '9:30'), ev('Musik', 1, '10:00', '11:30'), ev('Hausaufgaben', 1, '13:15', '14:00'),
    ev('Weihnachtsferien', 2, null, null, 12),
  ],
  'calendar.schultermine': [ev('Adventssingen in der Aula', 0, '8:00', '8:30')],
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
  'sensor.fahrzeit_buero': { state: '24', attributes: { unit_of_measurement: 'min' } },
  'todo.anna': { state: '3', attributes: {} },
  'todo.ben': { state: '2', attributes: {} },
  'todo.familie': { state: '2', attributes: {} },
  'todo.einkauf': { state: '5', attributes: {} },
};
for (const id of Object.keys(cals)) states[id] = { state: 'off', attributes: { friendly_name: id.slice(9).replace(/^./, (c) => c.toUpperCase()), supported_features: id === 'calendar.familie' || id === 'calendar.anna' || id === 'calendar.ben' ? 7 : 0 } };
let uid = 0;
for (const list of Object.values(cals)) for (const e of list) e.uid = `u${++uid}`;
const day = (n) => D(n).date;
const todos = {
  'todo.anna': [{ uid: 'a1', summary: 'Geschenke einpacken', status: 'needs_action', due: day(0) }, { uid: 'a2', summary: 'Steuerunterlagen sortieren', status: 'needs_action', due: day(-2) }, { uid: 'a3', summary: 'Fotobuch bestellen', status: 'needs_action' }, { uid: 'a4', summary: 'Sommerfest-Fotos sortieren', status: 'needs_action', due: day(-60) }, { uid: 'a5', summary: 'Laternen basteln', status: 'needs_action', due: day(-45) }],
  'todo.ben': [{ uid: 'b1', summary: 'Winterreifen prüfen', status: 'needs_action', due: day(2) }, { uid: 'b2', summary: 'Lampe im Flur tauschen', status: 'needs_action' }],
  'todo.familie': [{ uid: 'f1', summary: 'Weihnachtskarten schreiben', status: 'needs_action', due: day(1) }, { uid: 'f2', summary: 'Plätzchen backen', status: 'needs_action', due: day(3) }],
  'todo.einkauf': ['Milch', 'Butter', 'Mehl', 'Äpfel', 'Kerzen'].map((x, i) => ({ uid: `e${i}`, summary: x, status: 'needs_action' })),
};
// Personenbilder: schlichte Platzhalter-Silhouetten statt Fotos
const pic = (bg) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${bg}"/><circle cx="20" cy="16" r="7" fill="#fff" opacity=".9"/><path d="M6 40c2-9 8-13 14-13s12 4 14 13z" fill="#fff" opacity=".9"/></svg>`)}`;
Object.assign(states['person.anna'].attributes, { entity_picture: pic('#8a9aa8') });
Object.assign(states['person.ben'].attributes, { entity_picture: pic('#9a8f84') });
Object.assign(states['person.mia'].attributes, { entity_picture: pic('#8f9c8a') });
Object.assign(states['person.leo'].attributes, { entity_picture: pic('#a08c96') });
const config = {
  type: 'custom:ha-cal-card',
  theme: 'light',
  weather: 'weather.home',
  family: { calendars: ['calendar.familie'], tasks: 'todo.familie' },
  shopping_list: 'todo.einkauf',
  travel_times: ['Büro => sensor.fahrzeit_buero', 'Praxis => 15'],
  bring_items: ['Sport => Sportbeutel', 'Spielzeugtag => Lieblingsspielzeug', 'Schwimm => Schwimmsachen'],
  rain_items: ['Regenjacke', 'Matschhose'],
  groups: [
    { name: 'Schule', icon: 'school', person: 'Mia', calendars: ['calendar.schule', 'calendar.schultermine'], merge: ['calendar.schule'], runs: ['calendar.schule'] },
    { name: 'KiTa', icon: 'kita', person: 'Leo', calendars: ['calendar.kita'], hide: ['Freispiel', 'Mittagessen', 'Ruhezeit'] },
  ],
  people: [
    { name: 'Anna', code: 'A', calendars: ['calendar.anna'], entity: 'person.anna', tasks: 'todo.anna', driver: true },
    { name: 'Ben', code: 'B', calendars: ['calendar.ben'], entity: 'person.ben', tasks: 'todo.ben', driver: true },
    { name: 'Mia', code: 'M', calendars: ['calendar.mia'], entity: 'person.mia' },
    { name: 'Leo', code: 'L', calendars: ['calendar.leo'], entity: 'person.leo' },
  ],
  waste_calendars: ['calendar.abfall'],
  holiday_calendars: ['calendar.feiertage'],
};

const shots = [
  ['docs/vorschau-jetzt.png', 'light', 'now', MORNING],
  ['docs/vorschau-jetzt-dunkel.png', 'dark', 'now', MORNING],
  ['docs/vorschau-tag.png', 'light', 'day', NOW],
  ['docs/vorschau.png', 'light', 'week', NOW],
  ['docs/vorschau-dunkel.png', 'dark', 'week', NOW],
  ['docs/vorschau-monat.png', 'light', 'month', NOW],
  ['docs/vorschau-aufgaben.png', 'light', 'tasks', NOW],
  ['docs/vorschau-termin.png', 'light', 'week', NOW, 'view'],
  ['docs/vorschau-termin-bearbeiten.png', 'dark', 'week', NOW, 'edit'],
  ['docs/vorschau-tastatur.png', 'light', 'tasks', NOW, 'kbd'],
];
const only = process.argv.slice(2);
const browser = await chromium.launch();
for (const [file, theme, view, now, dlg] of shots.filter((s) => !only.length || only.some((o) => s[0].includes(o)))) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1024 }, deviceScaleFactor: 2, timezoneId: 'Europe/Berlin', locale: 'de-DE' });
  await page.clock.setFixedTime(new Date(now));
  page.on('pageerror', (e) => console.error(e));
  page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
  await page.setContent('<!DOCTYPE html><html><body style="margin:0"><div id="w" style="width:1280px;height:1024px"></div></body></html>');
  await page.addScriptTag({ content: card });
  await page.evaluate(({ cals, forecast, states, config, theme, view, todos }) => {
    const el = document.createElement('ha-cal-card');
    el.setConfig({ ...config, theme, view, height: '1024px', keyboard: true });
    el.hass = {
      states,
      themes: { darkMode: theme === 'dark' },
      callApi: async (m, path) => cals[path.split('?')[0].replace('calendars/', '')] || [],
      callWS: async (msg) => (msg.type === 'todo/item/list' ? { items: todos[msg.entity_id] || [] } : null),
      callService: async () => {},
      connection: { subscribeMessage: (cb) => (setTimeout(() => cb({ forecast }), 10), Promise.resolve(() => {})) },
    };
    document.getElementById('w').appendChild(el);
  }, { cals, forecast, states, config, theme, view, todos });
  await page.waitForTimeout(600);
  if (dlg === 'kbd') {
    await page.evaluate(() => document.querySelector('ha-cal-card').shadowRoot.querySelector('.shop .add').click());
    await page.waitForTimeout(200);
    for (const k of ['m', 'i', 'l', 'c', 'h']) await page.evaluate((k) => document.querySelector('ha-cal-card').shadowRoot.querySelector(`.kbd [data-key="${k}"]`).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })), k);
    await page.waitForTimeout(100);
  } else if (dlg) {
    await page.evaluate(() => {
      const r = document.querySelector('ha-cal-card').shadowRoot;
      const t = [...r.querySelectorAll('[data-ev]')].find((x) => x.textContent.includes('Zahnarzt'));
      t.click();
    });
    await page.waitForTimeout(100);
    if (dlg === 'edit') await page.evaluate(() => document.querySelector('ha-cal-card').shadowRoot.querySelector('[data-act="edit"]').click());
    await page.waitForTimeout(150);
  }
  await page.screenshot({ path: file });
  await page.close();
  console.log(file);
}
await browser.close();
