import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePrefix, normEvent, assign, bars, barKind, mergeDay, days, hider, pack, timeLabel, todayList, weekSummary, isoWeek, rangeLabel } from '../src/logic.js';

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
