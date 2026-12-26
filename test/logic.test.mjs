import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePrefix, knownCodes, normEvent, assign, bars, barKind, mergeDay, days, hider, pack, timeLabel, todayList, weekSummary, isoWeek, rangeLabel } from '../src/logic.js';

const ev = (summary, s, e) => normEvent({ summary, start: s.length === 10 ? { date: s } : { dateTime: s }, end: e.length === 10 ? { date: e } : { dateTime: e } }, 'x');

test('Kürzel: einzelne Großbuchstaben vor dem Doppelpunkt', () => {
  assert.deepEqual(parsePrefix('B, R: House Keeping'), { codes: ['B', 'R'], title: 'House Keeping' });
  assert.deepEqual(parsePrefix('E: Schwimmkurs'), { codes: ['E'], title: 'Schwimmkurs' });
  assert.deepEqual(parsePrefix('Abholen: Metzgerei').codes, []);
  assert.deepEqual(parsePrefix('Zahnarzt').codes, []);
});

test('Ganztägige Termine gelten in Ortszeit', () => {
  const e = ev('Ferien', '2026-12-23', '2027-01-03');
  assert.equal(e.allDay, true);
  assert.equal(new Date(e.start).getDate(), 23);
  assert.equal(new Date(e.start).getHours(), 0);
});

test('Zuordnung: Kürzel aus dem Familienkalender wandern zu den Personen, Filter wirken', () => {
  const byCal = {
    'calendar.fam': [ev('A, B: Hausputz', '2026-12-25T13:00:00+01:00', '2026-12-25T14:00:00+01:00'), ev('Zahnarzt', '2026-12-21T16:30:00+01:00', '2026-12-21T17:00:00+01:00')],
    'calendar.anna': [ev('Hausputz', '2026-12-25T13:00:00+01:00', '2026-12-25T14:00:00+01:00')],
    'calendar.kita': [ev('Freispiel', '2026-12-21T09:00:00+01:00', '2026-12-21T11:30:00+01:00'), ev('Turnen', '2026-12-21T13:00:00+01:00', '2026-12-21T14:00:00+01:00')],
  };
  const m = assign({ family: { calendars: ['calendar.fam'] }, groups: [{ name: 'KiTa', calendars: ['calendar.kita'], hide: ['freispiel'] }], people: [{ name: 'Anna', code: 'A', calendars: ['calendar.anna'] }, { name: 'Ben', calendars: [] }] }, byCal);
  assert.deepEqual(m.family.map((e) => e.title), ['Zahnarzt']);
  assert.deepEqual(m.people[0].events.map((e) => e.title), ['Hausputz']); // doppelt nur einmal
  assert.deepEqual(m.people[1].events.map((e) => e.title), ['Hausputz']); // Code aus dem Namen: B
  assert.deepEqual(m.groups[0].events.map((e) => e.title), ['Turnen']);
});

test('Filter: Text oder /Muster/', () => {
  const h = hider(['ruhezeit', '/^frei(spiel)?$/']);
  assert.equal(h('Ruhezeit'), true);
  assert.equal(h('Freispiel'), true);
  assert.equal(h('Freispiel / Angebotszeit'), false);
});

test('Bänder: mehrtägig ganztägig, abgeschnitten an den Rändern, gestapelt', () => {
  const dl = days(new Date('2026-12-20T10:00:00+01:00').getTime(), 7);
  const b = bars([ev('Besuch', '2026-12-19', '2026-12-28'), ev('Weihnachtsferien', '2026-12-23', '2027-01-03'), ev('Spielzeugtag', '2026-12-21', '2026-12-22')], dl);
  assert.equal(b.rest.length, 1);
  const [besuch, ferien] = b.bars;
  assert.deepEqual([besuch.from, besuch.to, besuch.row], [0, 6, 0]);
  assert.deepEqual([ferien.from, ferien.to, ferien.row, ferien.kind, ferien.endsLater], [3, 6, 1, 'good', true]);
});

test('Farben der Bänder', () => {
  assert.equal(barKind('Kita geschlossen – Weihnachten'), 'warn');
  assert.equal(barKind('Weihnachtsferien (Schule)'), 'good');
  assert.equal(barKind('Oma und Opa zu Besuch'), '');
});

test('Schulstunden zu einem Block', () => {
  const m = mergeDay([ev('Sport', '2026-12-21T08:00:00+01:00', '2026-12-21T09:30:00+01:00'), ev('Mathe', '2026-12-21T10:00:00+01:00', '2026-12-21T11:30:00+01:00'), ev('Hausaufgaben', '2026-12-21T13:15:00+01:00', '2026-12-21T14:00:00+01:00')]);
  assert.equal(m.length, 1);
  assert.equal(timeLabel(m[0], new Date(2026, 11, 21).getTime()), '8:00–14:00');
  assert.equal(m[0].title, 'Sport · Mathe · Hausaufgaben');
});

test('Überlappende Termine nebeneinander', () => {
  const p = pack([ev('a', '2026-12-21T08:30:00+01:00', '2026-12-21T09:30:00+01:00'), ev('b', '2026-12-21T09:00:00+01:00', '2026-12-21T10:00:00+01:00'), ev('c', '2026-12-21T11:00:00+01:00', '2026-12-21T12:00:00+01:00')]);
  assert.deepEqual(p.map((e) => [e.title, e.col, e.cols]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 1]]);
});

test('Heute: nur kommende zeitliche Termine, Schule als ein Eintrag', () => {
  const now = new Date('2026-12-21T07:00:00+01:00').getTime();
  const model = {
    family: [ev('Zahnarzt', '2026-12-21T16:30:00+01:00', '2026-12-21T17:00:00+01:00'), ev('Früher', '2026-12-21T06:00:00+01:00', '2026-12-21T06:30:00+01:00')],
    groups: [{ name: 'Schule', person: 'Mia', merge: true, events: [ev('Sport', '2026-12-21T08:00:00+01:00', '2026-12-21T09:30:00+01:00'), ev('Mathe', '2026-12-21T10:00:00+01:00', '2026-12-21T11:30:00+01:00')] }],
    people: [],
  };
  assert.deepEqual(todayList(model, now).map((e) => [e.title, e.who]), [['Schule', 'Mia'], ['Zahnarzt', '']]);
});

test('Kopftext und Datum', () => {
  const dl = days(new Date('2026-12-21T10:00:00+01:00').getTime(), 7);
  const model = { family: [], groups: [{ name: 'KiTa', events: [ev('Kita geschlossen – Weihnachten', '2026-12-24', '2026-12-30')] }], people: [] };
  assert.equal(weekSummary(model, dl), '1 Termin · Kita geschlossen ab Do');
  assert.equal(isoWeek(new Date(2026, 11, 21).getTime()), 52);
  assert.equal(rangeLabel(dl[0], dl[6]), '21.–27. Dezember');
  assert.equal(rangeLabel(new Date(2026, 11, 29).getTime(), new Date(2027, 0, 4).getTime()), '29. Dezember – 4. Januar');
});

import { parseRules, departure, bringList, rainy, runDays, schoolDays, conflicts, soonList, taskGroups, monthGrid, clockMin, inDays, hasWord } from '../src/logic.js';

const T = (s) => new Date(s).getTime();

test('Regeln „Stichwort => Wert“', () => {
  assert.deepEqual(parseRules(['Schule => sensor.waze_schule', 'kaputt', ' Sport =>  Sportbeutel ', 7]), [
    { key: 'Schule', value: 'sensor.waze_schule' },
    { key: 'Sport', value: 'Sportbeutel' },
  ]);
});

test('Losfahren: Fahrzeit aus Sensor oder fester Zahl, mit Puffer', () => {
  const e = ev('Schule', '2026-12-21T08:00:00+01:00', '2026-12-21T13:15:00+01:00');
  const rules = parseRules(['Zahnarzt => 15', 'schule => sensor.waze']);
  const d = departure(e, rules, (id) => (id === 'sensor.waze' ? 11.4 : undefined), 5);
  assert.equal(d.minutes, 11);
  assert.equal(new Date(d.leave).getHours() * 60 + new Date(d.leave).getMinutes(), 7 * 60 + 44);
  const z = departure({ ...e, title: 'Kontrolle', location: 'Zahnarzt Dr. Muster' }, rules, () => undefined, 0);
  assert.equal(z.minutes, 15);
  assert.equal(departure({ ...e, title: 'Kino' }, rules, () => 3), null);
  assert.equal(departure(e, rules, () => undefined), null); // Sensor ohne Zahl
});

test('Mitnehmen: Stichwörter, Notizzeilen, Regen; Vorbeies zählt nicht', () => {
  const now = T('2026-12-21T07:15:00+01:00');
  const a = { ...ev('Sport', '2026-12-21T10:00:00+01:00', '2026-12-21T11:00:00+01:00'), description: 'Mitnehmen: Turnschuhe, Trinkflasche' };
  const old = ev('Flöte', '2026-12-21T06:00:00+01:00', '2026-12-21T07:00:00+01:00');
  const items = bringList([a, old], parseRules(['sport => Sportbeutel', 'Flöte => Flöte']), { now, rain: true, rainItems: ['Regenjacke'] });
  assert.deepEqual(items.map((x) => x.item), ['Sportbeutel', 'Turnschuhe', 'Trinkflasche', 'Regenjacke']);
  assert.deepEqual(bringList([], [], { now, rain: true, rainItems: ['Regenjacke'] }), []); // ohne Termin kein Regenzeug
  assert.equal(rainy({ condition: 'rainy' }), true);
  assert.equal(rainy({ condition: 'cloudy', precipitation_probability: 60 }), true);
  assert.equal(rainy({ condition: 'sunny' }), false);
});

test('Bringen & Abholen: geplant, Fahrer, Lücke und freie Tage', () => {
  const mo = T('2026-12-21T00:00:00+01:00');
  const school = [
    ev('Mathe', '2026-12-21T08:00:00+01:00', '2026-12-21T08:45:00+01:00'),
    ev('Sport', '2026-12-21T12:30:00+01:00', '2026-12-21T13:15:00+01:00'),
    ev('Weihnachtsferien', '2026-12-23', '2027-01-07'),
  ];
  const rides = [
    { ...ev('Mia bringen', '2026-12-21T07:40:00+01:00', '2026-12-21T08:00:00+01:00'), owner: 'Anna' },
    { ...ev('Mia rausbringen', '2026-12-21T13:00:00+01:00', '2026-12-21T13:30:00+01:00'), owner: 'Ben' },
  ];
  const r = runDays('Mia', school, rides, schoolDays(mo, 3), ['Anna', 'Ben']);
  assert.equal(r[0].bring.driver, 'Anna');
  assert.equal(r[0].bring.planned, true);
  assert.equal(r[0].pickup.planned, false); // „rausbringen“ ist kein Abholen
  assert.equal(new Date(r[0].pickup.time).getHours(), 13);
  assert.equal(r[1].off, 'frei');
  assert.equal(r[2].off, 'Weihnachtsferien');
  const named = runDays('Mia', school, [{ ...ev('Ben holt Mia', '2026-12-21T13:15:00+01:00', '2026-12-21T13:30:00+01:00'), owner: '' }], [mo], ['Anna', 'Ben']);
  assert.equal(named[0].pickup.driver, 'Ben');
  assert.equal(hasWord('Mia abholen', ['abholen']), true);
});

test('Werktage überspringen das Wochenende', () => {
  const sa = T('2026-12-19T09:00:00+01:00');
  assert.deepEqual(schoolDays(sa, 2).map((d) => new Date(d).getDate()), [21, 22]);
});

test('Konflikte: doppelt gebucht und alle Fahrer gleichzeitig weg', () => {
  const d = T('2026-12-22T00:00:00+01:00');
  const people = [
    { name: 'Anna', events: [ev('Stammtisch', '2026-12-22T19:00:00+01:00', '2026-12-22T22:00:00+01:00')] },
    { name: 'Ben', events: [ev('Yoga', '2026-12-22T19:30:00+01:00', '2026-12-22T21:00:00+01:00'), ev('Friseur', '2026-12-22T10:00:00+01:00', '2026-12-22T11:00:00+01:00'), ev('Call', '2026-12-22T10:30:00+01:00', '2026-12-22T11:30:00+01:00')] },
    { name: 'Mia', events: [] },
  ];
  const c = conflicts(people, d, ['Anna', 'Ben']);
  assert.deepEqual(c.map((x) => x.kind), ['double', 'away']);
  assert.equal(new Date(c[1].start).getHours() * 60 + new Date(c[1].start).getMinutes(), 19 * 60 + 30);
  // derselbe Termin bei beiden ist kein „alle weg“-Konflikt
  const same = [
    { name: 'Anna', events: [ev('Zahnarzt', '2026-12-22T16:30:00+01:00', '2026-12-22T17:30:00+01:00')] },
    { name: 'Ben', events: [ev('Zahnarzt', '2026-12-22T16:30:00+01:00', '2026-12-22T17:30:00+01:00')] },
  ];
  assert.equal(conflicts(same, d, ['Anna', 'Ben']).length, 0);
});

test('Bald: passende Termine einmal, der Reihe nach', () => {
  const now = T('2026-12-21T07:00:00+01:00');
  const list = [ev('Weihnachtsferien', '2026-12-23', '2027-01-07'), ev('Weihnachtsferien', '2026-12-23', '2027-01-07'), ev('Zahnarzt', '2026-12-22T10:00:00+01:00', '2026-12-22T11:00:00+01:00'), ev('Geburtstag Oma', '2026-12-26', '2026-12-27')];
  const s = soonList(list, now, ['ferien', 'geburtstag']);
  assert.deepEqual(s.map((e) => e.title), ['Weihnachtsferien', 'Geburtstag Oma']);
  assert.equal(inDays(s[0].start, now), 'in 2 Tagen');
});

test('Aufgaben-Gruppen und Monatsraster', () => {
  const now = T('2026-12-21T09:00:00+01:00');
  const g = taskGroups([{ summary: 'a', due: '2026-12-18', status: 'needs_action' }, { summary: 'b', due: '2026-12-21', status: 'needs_action' }, { summary: 'c', status: 'needs_action' }, { summary: 'd', due: '2026-12-24', status: 'needs_action' }, { summary: 'e', status: 'completed' }], now);
  assert.deepEqual([g.over, g.today, g.soon, g.none].map((x) => x.map((i) => i.summary)), [['a'], ['b'], ['d'], ['c']]);
  const m = monthGrid(2026, 11);
  assert.equal(m.length, 5);
  assert.equal(new Date(m[0][0]).getDate(), 30);
  assert.equal(new Date(m[4][6]).getDate(), 3);
  assert.equal(monthGrid(2027, 1).length, 4); // Februar 2027 beginnt montags
  assert.equal(clockMin('16:30', 0), 990);
  assert.equal(clockMin('25:00', 7), 7);
});

test('mergeDay: nur Termine aus den genannten Kalendern', async () => {
  const { mergeDay, mergeable } = await import('../src/logic.js');
  const t = (h) => new Date(2026, 11, 21, h).getTime();
  const list = [
    { title: 'Mathe', start: t(8), end: t(9), source: 'calendar.unterricht' },
    { title: 'Deutsch', start: t(9), end: t(10), source: 'calendar.unterricht' },
    { title: 'Elternabend', start: t(19), end: t(20), source: 'calendar.termine' },
  ];
  const m = mergeDay(list, ['calendar.unterricht']);
  assert.equal(m.length, 2);
  assert.equal(m[0].merged, 2);
  assert.equal(m[1].title, 'Elternabend');
  assert.equal(mergeDay(list, true).length, 1);
  assert.equal(mergeable(list[2], ['calendar.unterricht']), false);
  assert.equal(mergeable(list[2], true), true);
});

test('normEvent: zeitliche Termine ab 24 Stunden laufen als Band', async () => {
  const { runDays, schoolDays } = await import('../src/logic.js');
  const e = ev('Besuch', '2026-12-20T14:00:00+01:00', '2026-12-23T12:00:00+01:00');
  assert.equal(e.allDay, true);
  assert.equal(e.timed, true);
  const b = bars([e], days(new Date(2026, 11, 20).getTime(), 7));
  assert.equal(b.bars.length, 1);
  assert.equal(b.bars[0].to, 3);
  assert.equal(ev('Nacht', '2026-12-20T22:00:00+01:00', '2026-12-21T06:00:00+01:00').allDay, false);
  // Öffnungszeiten 6–18 zählen nicht, wenn es kürzere Termine gibt
  const mo = new Date(2026, 11, 21).getTime();
  const kita = [ev('Öffnungszeit', '2026-12-21T06:00:00+01:00', '2026-12-21T18:00:00+01:00'), ev('Turnen', '2026-12-21T09:00:00+01:00', '2026-12-21T10:00:00+01:00')];
  const r = runDays('Leo', kita, [], schoolDays(mo, 1), []);
  assert.equal(new Date(r[0].bring.time).getHours(), 9);
  const only = runDays('Leo', [kita[0]], [], schoolDays(mo, 1), []);
  assert.equal(new Date(only[0].bring.time).getHours(), 6);
});

test('Kürzel und Namen der Personen in allen Schreibweisen', () => {
  const k = knownCodes([{ name: 'Anna', code: 'A' }, { name: 'Ben', code: 'B' }, { name: 'Mia', code: 'M' }, { name: 'Leo', code: 'L' }]);
  const c = (t) => parsePrefix(t, k);
  assert.deepEqual(c('M: Zahnarzt'), { codes: ['M'], title: 'Zahnarzt' });
  assert.deepEqual(c('B, A: Essen'), { codes: ['B', 'A'], title: 'Essen' });
  assert.deepEqual(c('BA: Kino'), { codes: ['B', 'A'], title: 'Kino' });
  assert.deepEqual(c('m: klein'), { codes: ['M'], title: 'klein' });
  assert.deepEqual(c('B und A:Party'), { codes: ['B', 'A'], title: 'Party' });
  assert.deepEqual(c('M L: Turnen'), { codes: ['M', 'L'], title: 'Turnen' });
  assert.deepEqual(c('Mia & Leo: Schwimmen'), { codes: ['M', 'L'], title: 'Schwimmen' });
  assert.deepEqual(c('KiTa: Fest'), { codes: [], title: 'KiTa: Fest' });
  assert.deepEqual(c('Arzt: Dr. X'), { codes: [], title: 'Arzt: Dr. X' });
  assert.deepEqual(c('Treffen um 10:30'), { codes: [], title: 'Treffen um 10:30' });
});
