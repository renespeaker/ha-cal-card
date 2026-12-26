/* ha-cal-card – erzeugt aus src/, nicht von Hand ändern */
(() => {
// Reine Logik der Kalender-Karte, ohne DOM: lässt sich mit node --test prüfen.

const DAY = 86400000;

/** Mitternacht (Ortszeit) des Tages von t. */
function dayStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** n Tage ab dem Tag von t, jeweils Mitternacht (Ortszeit, auch über die Zeitumstellung). */
function days(t, n) {
  const out = [];
  const d = new Date(dayStart(t));
  for (let i = 0; i < n; i++) {
    out.push(d.getTime());
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function addDays(t, n) {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

const parseDate = (s) => {
  // "2026-12-24" ist ein ganztägiges Datum und gilt in Ortszeit
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  return new Date(s).getTime();
};

/** Ein Termin aus der Home-Assistant-Kalender-API in ein einheitliches Format. */
function normEvent(raw, source) {
  if (!raw || !raw.start) return null;
  const s = raw.start.dateTime || raw.start.date || raw.start;
  const e = (raw.end && (raw.end.dateTime || raw.end.date)) || raw.end || s;
  const allDay = !!(raw.start.date && !raw.start.dateTime) || /^\d{4}-\d{2}-\d{2}$/.test(String(s));
  const start = parseDate(String(s));
  let end = parseDate(String(e));
  if (!Number.isFinite(start)) return null;
  if (!Number.isFinite(end) || end < start) end = start;
  if (allDay && end <= start) end = addDays(start, 1);
  // Zeitliche Termine über einen ganzen Tag und mehr („Besuch ab So 14:00 bis Mi“) laufen wie ganztägige als Band.
  const long = !allDay && end - start >= DAY;
  return {
    title: String(raw.summary || raw.message || '').trim() || 'Termin',
    start,
    end,
    allDay: allDay || long,
    timed: long,
    location: raw.location || '',
    description: raw.description || '',
    source: source || '',
    uid: raw.uid || '',
    recurrence_id: raw.recurrence_id || '',
    rrule: raw.rrule || '',
    raw: String(raw.summary || ''),
  };
}

const PREFIX = /^\s*([A-ZÄÖÜ](?:\s*[,&+/]\s*[A-ZÄÖÜ])*)\s*:\s*(.+)$/;

/** „B, R: House Keeping“ → Kürzel [B, R] und Titel „House Keeping“. Nur einzelne Großbuchstaben zählen als Kürzel. */
function parsePrefix(title, known) {
  const t = title || '';
  if (known) {
    // Mit bekannten Personen: „C:“, „B, R:“, „BR:“, „c:“, „B und R:“, „Clara:“, „Clara & Becci:“
    const m = /^\s*([^:]{1,40}?)\s*:\s*(.+)$/.exec(t);
    if (m) {
      const parts = m[1].split(/\s*(?:[,&+/;]|\bund\b)\s*|\s+/i).filter(Boolean);
      const codes = [];
      const ok = parts.length > 0 && parts.every((x) => {
        const u = x.toUpperCase();
        if (known.has(u)) return codes.push(known.get(u)), true;
        if (u.length <= 4 && [...u].every((ch) => known.has(ch) && known.get(ch) === ch)) return codes.push(...u), true;
        return false;
      });
      if (ok) return { codes: [...new Set(codes)], title: m[2].trim() };
    }
    return { codes: [], title: t };
  }
  const m = PREFIX.exec(t);
  if (!m) return { codes: [], title: t };
  return { codes: m[1].split(/[,&+/]/).map((x) => x.trim()).filter(Boolean), title: m[2].trim() };
}

/** Bekannte Kürzel und Namen der Personen: GROSS geschrieben → Kürzel. */
function knownCodes(people) {
  const k = new Map();
  for (const p of people || []) {
    const code = String(p.code || p.name || '?').charAt(0).toUpperCase();
    k.set(code, code);
    if (p.name) k.set(String(p.name).toUpperCase(), code);
    for (const a of p.aliases || []) k.set(String(a).toUpperCase(), code);
  }
  return k;
}

/** Filter aus der Konfiguration: Textteil (ohne Groß/klein) oder /regulärer Ausdruck/. */
function hider(list) {
  const tests = (list || []).map((p) => {
    const s = String(p);
    const m = /^\/(.+)\/([a-z]*)$/.exec(s);
    if (m) {
      try {
        const re = new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i');
        return (t) => re.test(t);
      } catch (e) {
        /* ungültig: als Text behandeln */
      }
    }
    const low = s.toLowerCase();
    return (t) => t.toLowerCase().includes(low);
  });
  return (title) => tests.some((f) => f(title || ''));
}

/** Gleiche Termine aus mehreren Kalendern nur einmal. */
function dedupe(list) {
  const seen = new Set();
  return list.filter((e) => {
    const k = `${e.title.toLowerCase()}|${e.start}|${e.end}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const byStart = (a, b) => a.start - b.start || b.allDay - a.allDay || a.title.localeCompare(b.title);

/**
 * Termine den Zeilen zuordnen.
 * cfg: { family: {calendars, hide}, groups: [{name, calendars, hide, person, merge}], people: [{name, code, calendars, hide}] }
 * byCal: { 'calendar.x': [normEvent, …] }
 * Kürzel im Familienkalender („C: Englisch“) verschieben den Termin zu den Personen.
 */
function assign(cfg, byCal) {
  const get = (cals) => (cals || []).flatMap((c) => byCal[c] || []);
  const people = (cfg.people || []).map((p) => ({ ...p, code: String(p.code || p.name || '?').charAt(0).toUpperCase(), events: [] }));
  const byCode = {};
  for (const p of people) (byCode[p.code] = byCode[p.code] || []).push(p);
  const famHide = hider(cfg.family && cfg.family.hide);
  const known = knownCodes(cfg.people);
  const family = [];
  for (const e of get(cfg.family && cfg.family.calendars)) {
    const { codes, title } = parsePrefix(e.title, known);
    const who = codes.flatMap((c) => byCode[c] || []);
    if (famHide(title)) continue;
    if (who.length) for (const p of who) p.events.push({ ...e, title, shared: who.length > 1 ? who.map((x) => x.name) : null });
    else family.push(e);
  }
  for (const p of people) {
    const hide = hider(p.hide);
    for (const e of get(p.calendars)) {
      const { title } = parsePrefix(e.title, known);
      if (!hide(title)) p.events.push({ ...e, title });
    }
    p.events = dedupe(p.events).sort(byStart);
  }
  const groups = (cfg.groups || []).map((g) => {
    const hide = hider(g.hide);
    const ev = dedupe(get(g.calendars).filter((e) => !hide(e.title))).sort(byStart);
    return { ...g, events: ev };
  });
  return { family: dedupe(family).sort(byStart), groups, people };
}

/** Termine, die den Tag d (Mitternacht) berühren. */
function onDay(list, d) {
  const end = addDays(d, 1);
  return list.filter((e) => e.start < end && e.end > d);
}

/**
 * Ganztägige Termine über mehrere Tage werden zu Bändern.
 * Liefert { bars: [{title, kind, from, to, cont}], rest } – from/to sind Spaltennummern (inklusive).
 */
function bars(list, dayList) {
  const out = [];
  const rest = [];
  const last = addDays(dayList[dayList.length - 1], 1);
  for (const e of list) {
    const span = e.allDay ? Math.round((dayStart(e.end - 1) - dayStart(e.start)) / DAY) + 1 : 0;
    if (!e.allDay || span < 2) {
      rest.push(e);
      continue;
    }
    if (e.end <= dayList[0] || e.start >= last) continue;
    let from = dayList.findIndex((d) => d >= dayStart(e.start));
    if (from < 0) from = 0;
    if (e.start < dayList[0]) from = 0;
    let to = dayList.length - 1;
    for (let i = dayList.length - 1; i >= 0; i--) {
      if (dayList[i] < e.end) {
        to = i;
        break;
      }
    }
    out.push({ title: e.title, kind: barKind(e.title), from, to, endsLater: e.end > last, until: e.end, startedEarlier: e.start < dayList[0], ev: e });
  }
  // Bänder stapeln, wenn sie sich überschneiden
  out.sort((a, b) => a.from - b.from || b.to - a.to);
  const rows = [];
  for (const b of out) {
    let r = rows.findIndex((end) => end < b.from);
    if (r < 0) {
      r = rows.length;
      rows.push(-1);
    }
    rows[r] = b.to;
    b.row = r;
  }
  return { bars: out, rest, rows: rows.length };
}

/** Farbe eines Bands: Ferien/frei = grün, geschlossen/fällt aus = Warnung, sonst grau. */
function barKind(title) {
  const t = (title || '').toLowerCase();
  if (/geschlossen|schließt|schliesst|fällt aus|faellt aus|ausfall|streik/.test(t)) return 'warn';
  if (/ferien|feiertag|frei\b|urlaub/.test(t)) return 'good';
  return '';
}

/** Mehrere Stunden eines Bereichs (z. B. Schulstunden) zu einem Block „8:00–14:00“ zusammenfassen. */
function mergeDay(list, only) {
  const pick = (e) => !e.allDay && (!Array.isArray(only) || only.includes(e.source));
  const timed = list.filter(pick);
  const all = list.filter((e) => !pick(e));
  if (timed.length < 2) return list;
  const start = Math.min(...timed.map((e) => e.start));
  const end = Math.max(...timed.map((e) => e.end));
  const titles = [];
  for (const e of timed) if (!titles.includes(e.title)) titles.push(e.title);
  const out = [...all, { title: titles.join(' · '), start, end, allDay: false, merged: timed.length, parts: timed }];
  return out.sort((a, b) => (!!a.allDay === !!b.allDay ? a.start - b.start : a.allDay ? -1 : 1));
}

/** Wird dieser Termin mit merge (true oder Liste von Kalendern) in einen Block gefasst? */
const mergeable = (e, merge) => !!merge && !e.allDay && (!Array.isArray(merge) || merge.includes(e.source));

const pad = (n) => String(n).padStart(2, '0');
const hm = (t) => {
  const d = new Date(t);
  return `${d.getHours()}:${pad(d.getMinutes())}`;
};

/** Zeit für ein Kärtchen: „ganzt.“, „16:30“ oder „8:00–14:00“; mehrtägige zeitliche Termine: „bis 9:00“ / „ab 22:00“. */
function timeLabel(e, d, range = false) {
  if (e.allDay) return 'ganzt.';
  const end = addDays(d, 1);
  if (e.start < d && e.end > end) return 'ganzt.';
  if (e.start < d) return `bis ${hm(e.end)}`;
  if (range || e.merged) return e.end > e.start && e.end <= end ? `${hm(e.start)}–${hm(e.end)}` : hm(e.start);
  return hm(e.start);
}

/** Überlappende Termine einer Spalte nebeneinander legen: col/cols je Termin. */
function pack(list) {
  const ev = list.slice().sort((a, b) => a.start - b.start || b.end - a.end);
  let group = [];
  let groupEnd = -Infinity;
  const flush = () => {
    const cols = [];
    for (const e of group) {
      let c = cols.findIndex((end) => end <= e.start);
      if (c < 0) {
        c = cols.length;
        cols.push(0);
      }
      cols[c] = Math.max(e.end, e.start + 15 * 60000);
      e.col = c;
    }
    for (const e of group) e.cols = cols.length;
  };
  const out = ev.map((e) => ({ ...e }));
  for (const e of out) {
    if (e.start >= groupEnd && group.length) {
      flush();
      group = [];
    }
    group.push(e);
    groupEnd = Math.max(groupEnd, e.end, e.start + 15 * 60000);
  }
  if (group.length) flush();
  return out;
}

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** ISO-Kalenderwoche. */
function isoWeek(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - w1) / DAY - 3 + ((w1.getDay() + 6) % 7)) / 7);
}

/** „20.–26. Dezember“ oder „29. Dezember – 4. Januar“. */
function rangeLabel(a, b) {
  const x = new Date(a);
  const y = new Date(b);
  if (x.getMonth() === y.getMonth()) return `${x.getDate()}.–${y.getDate()}. ${MON[y.getMonth()]}`;
  return `${x.getDate()}. ${MON[x.getMonth()]} – ${y.getDate()}. ${MON[y.getMonth()]}`;
}

/** „Kita geschlossen – Weihnachten“ → „Kita geschlossen“, „Weihnachtsferien (Schule …)“ → „Weihnachtsferien“. */
const shortTitle = (t) => String(t || '').split(/\s[–—-]\s|\s*\(/)[0].trim();

/** Kurzer Text unter der Überschrift: Anzahl Termine und was in der Woche beginnt. */
function weekSummary(model, dayList, extra = []) {
  const last = addDays(dayList[dayList.length - 1], 1);
  const inRange = (e) => e.start < last && e.end > dayList[0];
  const all = [...model.family, ...model.groups.flatMap((g) => g.events), ...model.people.flatMap((p) => p.events)].filter(inRange);
  const keys = new Set(all.map((e) => `${e.title}|${e.start}`));
  const parts = [`${keys.size} ${keys.size === 1 ? 'Termin' : 'Termine'}`];
  for (const g of model.groups) {
    const b = bars(g.events, dayList).bars.filter((x) => x.kind && x.from > 0);
    for (const x of b.slice(0, 1)) parts.push(`${shortTitle(x.title)} ab ${WD[new Date(dayList[x.from]).getDay()]}`);
  }
  return parts.concat(extra).join(' · ');
}

/** Heutige Termine aller Zeilen (zeitlich, noch nicht vorbei), mit Namen dahinter. */
function todayList(model, now) {
  const d = dayStart(now);
  const out = [];
  const add = (list, who) => {
    for (const e of onDay(list, d)) if (!e.allDay && e.end > now && e.start >= d) out.push({ ...e, who });
  };
  add(model.family, '');
  for (const g of model.groups) {
    const list = g.merge ? mergeDay(onDay(g.events, d)).map((e) => (e.merged ? { ...e, title: g.name } : e)) : g.events;
    add(list, g.person || g.name);
  }
  for (const p of model.people) add(p.events, p.name);
  const seen = new Set();
  return out
    .sort((a, b) => a.start - b.start)
    .filter((e) => {
      const k = `${e.title}|${e.start}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** Text zum Zustand einer person.*-Entität. */
function personStatus(st) {
  if (!st) return '';
  const s = st.state;
  if (s === 'home') return 'zuhause';
  if (s === 'not_home') return 'unterwegs';
  if (s === 'unknown' || s === 'unavailable') return '';
  return s;
}

// ---------- Morgen-Überblick: losfahren, mitnehmen, bringen & abholen, morgen ----------

/** „Stichwort => Wert“-Regeln aus einer Textliste; Zeilen ohne „=>“ fallen weg. */
function parseRules(list) {
  const out = [];
  for (const line of Array.isArray(list) ? list : []) {
    if (typeof line !== 'string') continue;
    const i = line.indexOf('=>');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 2).trim();
    if (key && value) out.push({ key, value });
  }
  return out;
}

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const mentions = (text, key) => fold(text).includes(fold(key));

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Ganzes Wort, ohne Groß/klein: „bringen“ zählt nicht in „rausbringen“. */
function hasWord(text, words) {
  const list = (words || []).map((w) => String(w).trim()).filter(Boolean);
  if (!text || !list.length) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${list.map(escRe).join('|')})($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

/**
 * Wann losfahren: die erste Regel aus travel_times, deren Stichwort im Titel oder Ort steht,
 * liefert die Fahrzeit – als Sensor (Waze …) über minutesOf oder als feste Minutenzahl.
 */
function departure(e, rules, minutesOf, buffer = 0) {
  if (!e || e.allDay) return null;
  const rule = rules.find((r) => mentions(`${e.title} ${e.location || ''}`, r.key));
  if (!rule) return null;
  const fixed = /^\d+(?:[.,]\d+)?$/.test(rule.value) ? Number(rule.value.replace(',', '.')) : NaN;
  const min = Number.isFinite(fixed) ? fixed : minutesOf(rule.value);
  if (min === null || min === undefined || !Number.isFinite(min) || min < 0) return null;
  const m = Math.round(min);
  return { leave: e.start - (m + Math.max(0, Number(buffer) || 0)) * 60000, minutes: m, sensor: Number.isFinite(fixed) ? '' : rule.value };
}

const TAKE = /^\s*(?:mitnehmen|mitbringen|einpacken|take|bring)\s*:\s*(.+)$/gimu;

/** Wetterlagen, bei denen Regensachen mit sollen. */
function rainy(f) {
  if (!f) return false;
  if (/rain|pour|hail/.test(f.condition || '')) return true;
  if (Number(f.precipitation_probability) >= 50) return true;
  return Number(f.precipitation) >= 1;
}

/**
 * Was eine Person heute mitnehmen muss: Sachen aus bring_items, deren Stichwort in einem ihrer
 * Termine steht (Titel oder Notiz), „Mitnehmen: …“-Zeilen aus den Notizen und bei Regen die
 * Regensachen, sofern sie noch aus dem Haus geht. Vorbei ist vorbei. Jede Sache einmal.
 */
function bringList(list, rules, { now, rain = false, rainItems = [] }) {
  const out = [];
  const add = (s, why) => {
    const t = String(s || '').trim();
    if (t && !out.some((o) => fold(o.item) === fold(t))) out.push({ item: t, why: why || '' });
  };
  const live = list.filter((e) => e.end > now);
  for (const e of live) {
    const text = `${e.title} ${e.description || ''}`;
    for (const r of rules) if (mentions(text, r.key)) add(r.value, e.title);
    for (const m of String(e.description || '').matchAll(TAKE)) m[1].split(/[,;]/).forEach((x) => add(x, e.title));
  }
  if (rain && live.some((e) => !e.allDay)) for (const r of rainItems) add(r, 'Regen');
  return out;
}

const RIDE_WORDS = ['abholen', 'abholung', 'holen', 'holt', 'bringen', 'bringt', 'hinbringen', 'fahrdienst', 'fahrt'];
const PICKUP_WORDS = ['abholen', 'abholung', 'holen', 'holt'];

/** Die nächsten n Werktage (Mo–Fr) ab heute, am Wochenende ab Montag. */
function schoolDays(t, n = 5) {
  const out = [];
  let d = dayStart(t);
  while (out.length < n) {
    const wd = new Date(d).getDay();
    if (wd !== 0 && wd !== 6) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

/**
 * Wer bringt und holt ein Kind, Tag für Tag. Hat der Schul- oder KiTa-Kalender an dem Tag
 * zeitliche Termine, wird gebracht (erster Beginn) und abgeholt (letztes Ende). Ein Termin
 * „Mia abholen“ / „Mia bringen“ an dem Tag plant das; wer fährt, ist der Besitzer des
 * Termins oder ein im Titel genannter Fahrer. Ohne zeitliche Termine ist der Tag frei.
 * rides: [{ ...event, owner }]   drivers: Namen der Fahrer
 */
function runDays(child, school, rides, dayList, drivers) {
  return dayList.map((d) => {
    const end = addDays(d, 1);
    const on = (e) => e.start < end && e.end > d;
    const timed = school.filter((e) => !e.allDay && on(e)).sort((a, b) => a.start - b.start);
    // Öffnungszeiten (z. B. KiTa 6–18 Uhr) sagen nichts über Bringen und Abholen, solange es kürzere Termine gibt
    const short = timed.filter((e) => e.end - e.start < 10 * 3600000);
    const lessons = short.length ? short : timed;
    if (!lessons.length) {
      const all = school.find((e) => e.allDay && on(e));
      return { date: d, off: all ? shortTitle(all.title) : 'frei' };
    }
    const mine = rides.filter((r) => on(r) && hasWord(r.title, RIDE_WORDS) && hasWord(r.title, [child]));
    const leg = (pickup, time) => {
      const r = mine.find((x) => hasWord(x.title, PICKUP_WORDS) === pickup);
      if (!r) return { time, planned: false, driver: '' };
      const named = drivers.find((n) => n !== child && hasWord(`${r.title} ${r.description || ''}`, [n]));
      const driver = named || (r.owner && drivers.includes(r.owner) ? r.owner : '');
      return { time, planned: true, driver };
    };
    return { date: d, bring: leg(false, lessons[0].start), pickup: leg(true, Math.min(end, Math.max(...lessons.map((e) => e.end)))) };
  });
}

/** „16:00“ → Minuten nach Mitternacht. */
function clockMin(v, dflt) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v === undefined || v === null ? '' : v).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return dflt;
  return +m[1] * 60 + +m[2];
}

/**
 * Konflikte an einem Tag: dieselbe Person doppelt gebucht, und Zeiten, in denen alle Fahrer
 * gleichzeitig weg sind. people: [{ name, events }]   drivers: Namen
 */
function conflicts(people, d, drivers) {
  const end = addDays(d, 1);
  const timed = (p) => onDay(p.events, d).filter((e) => !e.allDay && e.start >= d && e.end <= end && e.end > e.start);
  const out = [];
  for (const p of people) {
    const list = timed(p).sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (b.start >= a.end) break;
        if (a.title === b.title) continue;
        out.push({ kind: 'double', who: [p.name], start: b.start, end: Math.min(a.end, b.end), text: `${a.title} + ${b.title}` });
      }
  }
  const ds = people.filter((p) => drivers.includes(p.name));
  if (ds.length >= 2) {
    // Schnittmenge der Abwesenheiten aller Fahrer
    let spans = timed(ds[0]).map((e) => [e.start, e.end, [e.title]]);
    for (const p of ds.slice(1)) {
      const next = [];
      for (const [s, t, why] of spans)
        for (const e of timed(p)) {
          const a = Math.max(s, e.start);
          const b = Math.min(t, e.end);
          if (b - a >= 15 * 60000) next.push([a, b, [...why, e.title]]);
        }
      spans = next;
    }
    for (const [s, t, why] of spans) {
      if (new Set(why).size === 1) continue; // ein gemeinsamer Termin, z. B. alle beim Zahnarzt
      out.push({ kind: 'away', who: ds.map((p) => p.name), start: s, end: t, text: why.join(' + ') });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Wörter, die „bald“ zählen: Ferien, Urlaub, Geburtstage … */
const SOON_WORDS = ['ferien', 'urlaub', 'geburtstag', 'feiertag', 'ausflug', 'reise', 'besuch'];

/** Kommende Termine mit einem der Wörter (oder aus extra), jeweils einmal, die nächsten n. */
function soonList(list, now, words, n = 5, horizon = 60) {
  const until = addDays(dayStart(now), horizon + 1);
  const seen = new Set();
  return list
    .filter((e) => e.start > now && e.start < until && (e.soon || words.some((w) => mentions(e.title, w))))
    .sort((a, b) => a.start - b.start)
    .filter((e) => {
      const k = shortTitle(e.title).toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, n);
}

/** „in 3 Tagen“, „morgen“, „heute“. */
function inDays(t, now) {
  const n = Math.round((dayStart(t) - dayStart(now)) / DAY);
  return n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;
}

/** Offene Aufgaben einer todo-Liste in Gruppen: Überfällig, Heute, Demnächst, Ohne Datum. */
function taskGroups(items, now) {
  const d = dayStart(now);
  const g = { over: [], today: [], soon: [], none: [] };
  for (const it of items || []) {
    if (it.status === 'completed') continue;
    if (!it.due) {
      g.none.push(it);
      continue;
    }
    const due = /^\d{4}-\d{2}-\d{2}$/.test(it.due) ? new Date(+it.due.slice(0, 4), +it.due.slice(5, 7) - 1, +it.due.slice(8, 10)).getTime() : new Date(it.due).getTime();
    const x = { ...it, dueT: due, dueDay: dayStart(due) };
    if (x.dueDay < d) g.over.push(x);
    else if (x.dueDay === d) g.today.push(x);
    else g.soon.push(x);
  }
  for (const k of ['over', 'today', 'soon']) g[k].sort((a, b) => a.dueT - b.dueT);
  return g;
}

/** Monatsraster: Montag vor dem 1. bis Sonntag nach dem Letzten. */
function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const start = addDays(first.getTime(), -((first.getDay() + 6) % 7));
  const last = new Date(year, month + 1, 0);
  const end = addDays(last.getTime(), 7 - (((last.getDay() + 6) % 7) + 1));
  const weeks = Math.round(((end - start) / DAY + 1) / 7);
  return Array.from({ length: weeks }, (_, w) => days(addDays(start, w * 7), 7));
}


const VERSION = '0.2.5';
const DESIGN_W = 1280;
const DESIGN_H = 1024;
const MIN = 60000;
const BODY_H = DESIGN_H - 32 - 112 - 12; // Höhe unter der Kopfzeile

// ---------- Symbole (Material Design Icons, Pfade) ----------

const svg = (d, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const I = {
  cal: 'M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14zM7 12h5v5H7z',
  family: 'M16 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM8 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm-2 5h4l1 6H9v6H7v-6H5zm8 0h4l2 6h-2v6h-2v-6h-2z',
  school: 'M12 3 1 9l11 6 9-4.9V17h2V9zM5 13.2v4L12 21l7-3.8v-4L12 17z',
  kita: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8.5 8a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM12 17.5A5.5 5.5 0 0 1 6.9 14h10.2a5.5 5.5 0 0 1-5.1 3.5z',
  work: 'M10 2h4a2 2 0 0 1 2 2v2h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4V4a2 2 0 0 1 2-2zm4 4V4h-4v2z',
  sport: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 3.3 1.4-1A8 8 0 0 1 19 7.5l-.4 1.4-1.4.5L13 6.7zM9.6 4.3l1.4 1v1.4L6.8 9.4l-1.4-.5-.4-1.4a8 8 0 0 1 4.6-3.2zM7.1 17.1l-1.2.1A8 8 0 0 1 4 12.4l1-.8 1.4.4 1.5 4.5zm7.4 2.4c-.8.3-1.6.5-2.5.5s-1.7-.2-2.5-.5l-.7-1.2.7-1.3h5l.7 1.3zM14.1 15H9.9l-1.3-4L12 8.6l3.4 2.4zm3.8 2.2-1.2-.1-.8-1.3 1.5-4.5 1.4-.4 1 .8a8 8 0 0 1-1.9 5.5z',
  bin: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z',
  car: 'M18.9 6c-.2-.6-.8-1-1.4-1h-11c-.7 0-1.2.4-1.4 1L3 12v8a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-1h12v1a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-8zM6.5 16a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm11 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zM5 11l1.5-4.5h11L19 11z',
  bag: 'M19 6h-2a5 5 0 0 0-10 0H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-7-3a3 3 0 0 1 3 3H9a3 3 0 0 1 3-3z',
  umbrella: 'M12 2a10 10 0 0 0-10 10h9v7a1 1 0 0 1-2 0v-1H7v1a3 3 0 0 0 6 0v-7h9A10 10 0 0 0 12 2z',
  alert: 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z',
  star: 'M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.5 14l-1.7 7z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM3.5 4.9l1.4-1.4L7 5.6 5.6 7zM17 18.4l1.4-1.4 2.1 2.1-1.4 1.4zM1 11h3v2H1zm19 0h3v2h-3zM3.5 19.1 5.6 17 7 18.4l-2.1 2.1zM17 5.6l2.1-2.1 1.4 1.4L18.4 7z',
  cake: 'M12 6a2 2 0 0 0 2-2c0-.4-.1-.7-.3-1L12 0l-1.7 3c-.2.3-.3.6-.3 1a2 2 0 0 0 2 2zm6 3h-5V7h-2v2H6a3 3 0 0 0-3 3v1.5A2.5 2.5 0 0 0 5.5 16c.7 0 1.3-.3 1.8-.7l2.1-2.1 2.1 2.1c1 1 2.6 1 3.6 0l2.1-2.1 2.1 2.1c.5.4 1.1.7 1.8.7.4 0 .7-.1 1-.2V12a3 3 0 0 0-3-3zM17 17.3a4 4 0 0 1-5.4-.1l-1-1-1 1A4 4 0 0 1 5.5 18c-.9 0-1.8-.3-2.5-.8V21a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3.8a4 4 0 0 1-4-.1z',
  home: 'M12 3 2 12h3v8h6v-6h2v6h6v-8h3z',
  cart: 'M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM1 2v2h2l3.6 7.6L5.2 14A2 2 0 0 0 7 17h12v-2H7.4l1.1-2h7.5c.8 0 1.4-.4 1.7-1l3.6-6.5A1 1 0 0 0 20.4 4H5.2l-.9-2zm16 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
};
// Wetter: grau, nur Regen in Blau (Design-System)
const W = {
  sun: I.sun,
  cloud: 'M19.4 10A7 7 0 0 0 6.3 8 5.5 5.5 0 0 0 6.5 19h12.5a4.5 4.5 0 0 0 .4-9z',
  part: 'M12.7 5.3A5 5 0 0 0 4 8.5c0 .5.1 1 .2 1.4A4.5 4.5 0 0 0 5.5 19h11a4 4 0 0 0 .7-7.9 5.5 5.5 0 0 0-4.5-5.8zM6.6 3.4 5.2 2 3.8 3.4l1.4 1.4zM1 9h2v2H1z',
  rain: 'M19.4 7A7 7 0 0 0 6.3 5 5.5 5.5 0 0 0 6.5 16h12.5a4.5 4.5 0 0 0 .4-9zM8 18l-1.5 4h2L10 18zm5 0-1.5 4h2L15 18z',
  snow: 'M19.4 7A7 7 0 0 0 6.3 5 5.5 5.5 0 0 0 6.5 16h12.5a4.5 4.5 0 0 0 .4-9zM8 18h2v2H8zm4 2h2v2h-2zm4-2h2v2h-2z',
  storm: 'M19.4 7A7 7 0 0 0 6.3 5 5.5 5.5 0 0 0 6.5 16H9l-2 6 7-8h-3l1.5-3H19a4.5 4.5 0 0 0 .4-4z',
  fog: 'M3 15h18v2H3zm2 4h14v2H5zM19.4 6A7 7 0 0 0 6.3 4 5.5 5.5 0 0 0 4 13h16.3A4.5 4.5 0 0 0 19.4 6z',
};
const wIcon = (c) => {
  if (!c) return null;
  if (/sunny|clear/.test(c)) return ['sun', ''];
  if (/partly/.test(c)) return ['part', ''];
  if (/rain|pour/.test(c)) return ['rain', 'rain'];
  if (/snow|hail/.test(c)) return ['snow', ''];
  if (/lightning/.test(c)) return ['storm', ''];
  if (/fog/.test(c)) return ['fog', ''];
  return ['cloud', ''];
};

const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isoDay = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Ortszeit mit Versatz, z. B. 2026-12-21T16:30:00+01:00 */
const isoLocal = (t) => {
  const d = new Date(t);
  const o = -d.getTimezoneOffset();
  return `${isoDay(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${o >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`;
};
const VIEWS = { now: 'Jetzt', day: 'Tag', week: 'Woche', month: 'Monat', tasks: 'Aufgaben' };
const REPEAT = [
  ['', 'Nie'],
  ['FREQ=DAILY', 'Täglich'],
  ['FREQ=WEEKLY', 'Wöchentlich'],
  ['FREQ=MONTHLY', 'Monatlich'],
  ['FREQ=YEARLY', 'Jährlich'],
];
const repeatText = (r) => {
  if (!r) return '';
  const f = /FREQ=(\w+)/.exec(r);
  const iv = Number((/INTERVAL=(\d+)/.exec(r) || [])[1] || 1);
  const base = { DAILY: ['täglich', 'Tage'], WEEKLY: ['jede Woche', 'Wochen'], MONTHLY: ['jeden Monat', 'Monate'], YEARLY: ['jedes Jahr', 'Jahre'] }[f ? f[1] : ''];
  if (!base) return 'wiederholt sich';
  return iv > 1 ? `alle ${iv} ${base[1]}` : base[0];
};

// ---------- Aussehen: dieselben Farben, Schrift und Abstände wie die anderen Wall-Panel-Karten ----------

const STYLE = `
:host{display:block;position:relative;overflow:hidden;box-sizing:border-box;font-family:Inter,Roboto,system-ui,sans-serif;background:var(--bg);
  --bg:#F2F4F6;--card:#FFFFFF;--inner:#EEF1F4;--line:#D9DFE5;--text:#16202A;--muted:#55626E;--border:#B5C0CA;
  --accent:#F2B544;--acc-t:#8A5A00;--good:#1E9E7A;--warn:#C98A00;--bad:#D64545;--rain:#3D8FE6}
:host([data-theme="dark"]){--bg:#0F1418;--card:#182028;--inner:#1F2933;--line:#26313B;--text:#E8EEF2;--muted:#9AA8B4;--border:#33414D;
  --acc-t:#F2B544;--good:#5FD4B1;--warn:#F2B544;--bad:#FF6B6B;--rain:#6CB6FF}
*{box-sizing:border-box}
.stage{position:absolute;left:0;top:0;width:${DESIGN_W}px;height:${DESIGN_H}px;transform-origin:0 0;padding:16px;display:grid;gap:12px;
  grid-template-rows:112px minmax(0,1fr);background:var(--bg);color:var(--text);font-size:13px;line-height:1.3}
.card{background:var(--card);border-radius:12px;padding:14px;min-width:0;min-height:0;overflow:hidden;position:relative}
.body{min-height:0;min-width:0;display:grid}
h2{margin:0;font-size:11.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ic{width:20px;height:20px;fill:currentColor;flex:none}
.num{font-variant-numeric:tabular-nums}
button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;background:none;border:0;padding:0;text-align:left}

/* Kopf */
.head{display:flex;align-items:center;gap:18px;padding:18px 18px 18px 24px;box-shadow:inset 0 0 0 3px color-mix(in srgb,var(--accent) 70%,transparent)}
.badge{width:64px;height:64px;border-radius:16px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--accent) 22%,transparent);color:var(--acc-t)}
.badge .ic{width:38px;height:38px}
.trow1{display:flex;align-items:center;gap:10px;min-width:0}
.ttl{font-size:30px;font-weight:800;letter-spacing:-.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{font-size:14px;color:var(--muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.htxt{min-width:0;flex:1}
.navb{width:40px;height:40px;border-radius:10px;background:var(--inner);display:grid;place-items:center;font-size:22px;font-weight:700;color:var(--muted);flex:none;text-align:center}
.navb.txt{width:auto;padding:0 12px;font-size:13px}
.views{width:500px;flex:none;background:var(--inner);border-radius:10px;padding:8px 12px;height:76px}
.views h2{font-size:11px}
.tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:5px;margin-top:7px}
.tab{background:var(--card);border-radius:9px;height:40px;display:grid;place-items:center;font-size:13.5px;font-weight:700;color:var(--muted);text-align:center}
.tab.on{background:var(--text);color:var(--card)}

/* Woche */
.wk{padding:0;display:grid;grid-template-columns:118px repeat(var(--n),minmax(0,1fr));height:100%}
.dh{border-bottom:1px solid var(--line);border-left:1px solid var(--line);padding:8px 10px;display:flex;flex-direction:column;justify-content:center;min-width:0;width:100%;height:100%}
.dh .d{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;display:flex;justify-content:space-between;align-items:center;gap:4px}
.dh .n{font-size:22px;font-weight:800;display:flex;align-items:baseline;gap:6px;white-space:nowrap;overflow:hidden;min-width:0}
.dh .n small{font-size:11.5px;font-weight:600;color:var(--muted)}
.hl{background:color-mix(in srgb,var(--accent) 10%,transparent)}
.dh.hl .d{color:var(--acc-t)}
.wx{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--muted);font-weight:600;text-transform:none;letter-spacing:0;white-space:nowrap}
.wx .ic{width:15px;height:15px}
.wx .rain{color:var(--rain)}
.feast{font-size:10.5px;font-weight:700;color:var(--acc-t);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.trash{display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;color:var(--muted);background:var(--inner);border-radius:10px;padding:1px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.trash .ic{width:11px;height:11px}
.corner{border-bottom:1px solid var(--line)}
.lab{border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px;padding:0 10px;font-weight:700;font-size:13.5px;min-width:0}
.lab>div:last-child{min-width:0;overflow:hidden}
.lab small{display:block;font-size:11px;color:var(--muted);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.av{width:30px;height:30px;border-radius:50%;background:var(--inner);display:grid;place-items:center;font-size:12px;font-weight:800;color:var(--muted);flex:none}
.av .ic{width:17px;height:17px}
.av img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
.cell{border-bottom:1px solid var(--line);border-left:1px solid var(--line);padding:6px;display:flex;flex-direction:column;gap:4px;min-height:0;min-width:0;overflow:hidden}
.last{border-bottom:0}
.ev{background:var(--inner);border-radius:7px;padding:4px 7px;font-size:12.5px;line-height:1.25;display:flex;gap:6px;align-items:baseline;white-space:nowrap;min-width:0;flex:none;width:100%}
.ev b{font-size:11.5px;font-weight:600;color:var(--muted);flex:none;white-space:nowrap}
.ev span{font-weight:500;overflow:hidden;text-overflow:ellipsis;min-width:0}
.ev.dim{background:transparent;color:var(--muted);padding:2px 7px}
.ev.dim .ic{width:12px;height:12px;align-self:center}
.more{font-size:11.5px;font-weight:700;color:var(--muted);padding:0 7px}
.bar{height:24px;border-radius:7px;display:flex;align-items:center;padding:0 10px;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;z-index:2;align-self:start;margin:0 6px;min-width:0;
  background:color-mix(in srgb,var(--muted) 16%,transparent)}
.bar span{overflow:hidden;text-overflow:ellipsis}
.bar small{font-weight:600;opacity:.75;margin-left:6px}
.bar.good{background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)}
.bar.warn{background:color-mix(in srgb,var(--warn) 20%,transparent);color:var(--warn)}

/* Tag (Personen nebeneinander) */
.pv{padding:0;display:grid;grid-template-columns:58px repeat(var(--n),minmax(0,1fr));height:100%}
.ph{border-left:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;padding:0 14px;min-width:0}
.ph .av{width:36px;height:36px;font-size:14px}
.ph b{font-size:16px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ph small{font-size:12px;color:var(--muted);font-weight:600;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ad{border-left:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;flex-direction:column;justify-content:flex-end;gap:4px;padding:6px;min-width:0;overflow:hidden}
.adl{border-bottom:1px solid var(--line);font-size:10.5px;color:var(--muted);font-weight:700;display:flex;align-items:center;justify-content:center;text-transform:uppercase}
.tg{position:relative;overflow:hidden}
.hrs div{position:absolute;right:8px;font-size:11.5px;color:var(--muted);font-weight:600;transform:translateY(-50%)}
.pc{border-left:1px solid var(--line);position:relative;background-image:repeating-linear-gradient(to bottom,transparent 0 calc(var(--px) - 1px),var(--line) calc(var(--px) - 1px) var(--px));background-position:0 var(--off)}
.blk{position:absolute;border-radius:8px;background:var(--inner);padding:5px 9px;overflow:hidden;border-left:4px solid var(--border);z-index:2;box-shadow:0 0 0 1px var(--card)}
.blk b{display:block;font-size:14.5px;font-weight:600;line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.blk small{white-space:pre-line;display:block;font-size:12.5px;color:var(--muted);font-weight:500;line-height:1.35;margin-top:2px}
.blk .t{font-size:12px;color:var(--muted);font-weight:600;white-space:nowrap}
.blk.one{display:flex;gap:6px;align-items:baseline;white-space:nowrap}
.blk.one b{display:block;font-size:13.5px;-webkit-line-clamp:1;flex:0 1 auto;min-width:0;white-space:nowrap;text-overflow:ellipsis}
.blk.one .t{flex:none}
.blk.sch{border-left-color:var(--text)}
.blk.fam{background:color-mix(in srgb,var(--muted) 14%,var(--card));border-left-color:var(--muted);z-index:1}
.nowl{position:absolute;left:58px;right:0;height:0;border-top:2px solid var(--bad);z-index:5;pointer-events:none}
.nowl::before{content:"";position:absolute;left:-5px;top:-6px;width:10px;height:10px;border-radius:50%;background:var(--bad)}
.free{position:absolute;left:0;right:0;top:45%;text-align:center;color:var(--muted);opacity:.6;font-size:13px;font-weight:600;pointer-events:none}
.msg{grid-column:1 / -1;display:grid;place-items:center;color:var(--muted);font-size:15px;padding:40px;text-align:center}

/* Jetzt */
.nw{display:grid;gap:12px;min-height:0;height:100%}
.pcard{display:flex;flex-direction:column;gap:3px}
.pcard .top{display:flex;gap:12px;align-items:center;margin-bottom:4px}
.pcard .av{width:48px;height:48px;font-size:18px}
.pcard .nm{font-size:17px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pcard .st{font-size:12.5px;color:var(--muted);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lbl{font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);margin-top:9px}
.big1{font-size:18px;font-weight:600;line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow-wrap:anywhere;hyphens:auto;margin-top:2px}
.big1 .tm{display:block;font-size:22px;font-weight:700;letter-spacing:-.2px}
.big1 small{font-size:13px;color:var(--muted);font-weight:500;margin-left:4px}
.pg{height:6px;border-radius:3px;background:var(--line);position:relative;overflow:hidden;margin:7px 0 2px}
.pg i{position:absolute;left:0;top:0;bottom:0;background:var(--accent);border-radius:3px}
.go{display:flex;flex-direction:column;gap:1px;background:color-mix(in srgb,var(--accent) 16%,transparent);border-radius:10px;padding:8px 12px;margin-top:4px;color:var(--acc-t)}
.go b{font-size:24px;font-weight:800;line-height:1.1}
.go span{font-size:12.5px;font-weight:700}
.go.late{background:color-mix(in srgb,var(--warn) 22%,transparent);color:var(--warn)}
.mit{display:flex;flex-direction:column;gap:5px;margin-top:4px}
.mit div{display:flex;gap:9px;align-items:center;font-size:14px;font-weight:600;background:var(--inner);border-radius:9px;padding:7px 10px;line-height:1.2}
.mit div .ic{width:17px;height:17px;color:var(--muted)}
.mit div.r .ic{color:var(--rain)}
.mit small{display:block;font-size:11.5px;color:var(--muted);font-weight:600}
.tl2{margin-top:auto;border-top:1px solid var(--line);padding-top:6px;overflow:hidden}
.tl2 div{display:flex;gap:8px;font-size:13.5px;font-weight:500;padding:3px 0;line-height:1.3}
.tl2 div span{overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;hyphens:auto}
.tl2 b{width:44px;flex:none;color:var(--muted);font-weight:600}
.side{display:flex;flex-direction:column;gap:12px;min-height:0}
.row2{display:flex;align-items:center;gap:10px;min-height:44px;border-top:1px solid var(--line);font-size:14px;font-weight:500;line-height:1.25;padding:5px 0}
.card h2+.row2,.row2.first{border-top:0}
.row2 small{display:block;font-size:12px;color:var(--muted);font-weight:600}
.row2>div{min-width:0}
.dot{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;flex:none;background:var(--inner);color:var(--muted)}
.dot .ic{width:17px;height:17px}
.dot.w{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.dot.g{background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)}
.rt{margin-left:auto;font-size:12.5px;color:var(--muted);font-weight:600;white-space:nowrap;padding-left:6px}
.runs{padding:12px 14px}
.bh{display:grid;margin-top:6px}
.bh>div{border-top:1px solid var(--line);padding:4px 8px;display:flex;align-items:center;gap:6px;min-height:44px;min-width:0}
.bh .hd{border-top:0;min-height:26px;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}
.bh .hd.hl{color:var(--acc-t);background:none}
.bh .rl{font-size:13.5px;font-weight:700;flex-direction:column;align-items:flex-start;justify-content:center;gap:0}
.bh .rl small{font-size:11.5px;color:var(--muted);font-weight:600}
.bh .tdy{background:color-mix(in srgb,var(--accent) 9%,transparent)}
.who2{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;background:var(--inner);border-radius:16px;padding:3px 10px 3px 3px;white-space:nowrap}
.who2 .av{width:24px;height:24px;font-size:10.5px;background:var(--card)}
.who2.q{background:color-mix(in srgb,var(--warn) 20%,transparent);color:var(--warn);padding:3px 10px}
.off{font-size:12.5px;font-weight:700;border-radius:8px;padding:5px 9px;width:100%;text-align:center;background:var(--inner);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.off.g{background:color-mix(in srgb,var(--good) 14%,transparent);color:var(--good)}
.off.w{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.shop{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.shop button{background:var(--inner);border-radius:8px;padding:6px 10px;font-size:13.5px;font-weight:500}
.shop button.add{color:var(--muted);border:1.5px dashed var(--border);background:none}

/* Monat */
.mon{padding:0;display:grid;height:100%}
.wdh{display:grid;grid-template-columns:repeat(7,1fr);border-bottom:1px solid var(--line)}
.wdh div{display:flex;align-items:center;padding:0 12px;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;border-left:1px solid var(--line)}
.wdh div:first-child{border-left:0}
.mw{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-bottom:1px solid var(--line);min-height:0}
.mw:last-child{border-bottom:0}
.mbg{grid-row:1/-1;border-left:1px solid var(--line)}.mbg.c1{border-left:0}
.mbg.out{background:color-mix(in srgb,var(--inner) 60%,transparent)}
.mbg.we{background:color-mix(in srgb,var(--inner) 35%,transparent)}
.mbg.hl{background:color-mix(in srgb,var(--accent) 12%,transparent);box-shadow:inset 0 0 0 2px var(--accent)}
.dn{grid-row:1;display:flex;align-items:center;gap:6px;padding:0 10px;z-index:1;min-width:0}
.dn b{font-size:17px;font-weight:800}
.dn.out b{color:var(--muted);opacity:.6}
.dn.hl b{background:var(--accent);color:#16202A;border-radius:8px;padding:1px 7px}
.dn .wx{margin-left:auto}
.mb{z-index:2;margin:1px 4px;border-radius:7px;display:flex;align-items:center;padding:0 9px;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;background:color-mix(in srgb,var(--muted) 16%,transparent);min-width:0}
.mb span{overflow:hidden;text-overflow:ellipsis}
.ev[data-k]{background:color-mix(in srgb,var(--c) 20%,var(--card));box-shadow:inset 3px 0 0 var(--c)}
.blk[data-k]:not(.fam){background:color-mix(in srgb,var(--c) 20%,var(--card))}
.blk[data-k]:not(.fam){border-left-color:var(--c)}
.lab[data-k] .av,.ph[data-k] .av,.pcard[data-k] .av,.tc[data-k] .av{box-shadow:0 0 0 3px var(--c)}
.lane[data-k]:not(.hl){background:color-mix(in srgb,var(--c) 5%,transparent)}
.mb small{font-weight:600;opacity:.7;margin-left:6px}
.mb.good{background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)}
.mb.warn{background:color-mix(in srgb,var(--warn) 20%,transparent);color:var(--warn)}
.mb.cont{border-top-left-radius:0;border-bottom-left-radius:0;margin-left:0}
.mb.goes{border-top-right-radius:0;border-bottom-right-radius:0;margin-right:0}
.ev.wk2{white-space:normal;display:block}
.ev.wk2 span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;hyphens:auto;line-height:1.25}
.ev.wk2 b{margin-right:3px}
.dev{z-index:1;padding:2px 5px;display:flex;flex-direction:column;gap:2px;min-height:0;overflow:hidden}
.dev .ev{padding:2px 6px;font-size:11.5px}
.dsel{grid-row:1/-1;z-index:0}

/* Aufgaben */
.tcols{display:grid;gap:12px;min-height:0;height:100%}
.tc{display:flex;flex-direction:column;gap:0}
.tc .top{display:flex;gap:12px;align-items:center;padding-bottom:10px;border-bottom:1px solid var(--line);margin-bottom:2px}
.tc .av{width:48px;height:48px;font-size:18px}
.tc .nm{font-size:17px;font-weight:800}.tc .st{font-size:12.5px;color:var(--muted);font-weight:600}
.cntb{margin-left:auto;font-size:13px;font-weight:800;background:var(--inner);border-radius:10px;padding:3px 9px}
.tlist{overflow:hidden;min-height:0;flex:1}
.grp{font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);margin:10px 0 0}
.grp.w{color:var(--warn)}
.tk{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line);font-size:14px;font-weight:500;line-height:1.25;width:100%}
.grp+.tk{border-top:0}
.tk small{display:block;font-size:12px;color:var(--muted);font-weight:600;margin-top:2px}
.tk.w small{color:var(--warn)}
.chk{width:24px;height:24px;border-radius:6px;border:2px solid var(--border);flex:none;margin-top:-2px}
.tk.done{opacity:.6}.tk.done .tt{text-decoration:line-through}
.tk.done .chk{background:var(--good);border-color:var(--good)}
.undo{color:var(--acc-t);font-weight:800}
.addb{margin-top:8px;height:44px;border-radius:10px;border:2px dashed var(--border);display:flex;align-items:center;gap:8px;padding:0 12px;font-size:14px;font-weight:700;color:var(--muted);width:100%;flex:none}
.addb b{font-size:20px;font-weight:600}
.empty{color:var(--muted);font-size:13px;padding:10px 0}

/* Fenster */
.ov{position:absolute;inset:0;background:rgba(10,14,18,.55);display:grid;place-items:center;z-index:50}
.ov[hidden]{display:none}
.dlg{width:860px;max-height:960px;overflow:hidden;background:var(--card);border-radius:16px;padding:24px 28px;box-shadow:0 20px 60px rgba(0,0,0,.35),inset 0 0 0 3px color-mix(in srgb,var(--accent) 70%,transparent);color:var(--text)}
.dlg.small{width:640px}
.ov.kb{place-items:start center;padding-top:16px}
.ov.kb .dlg{max-height:640px;overflow:auto}
.kbd{position:absolute;z-index:60;left:0;right:0;bottom:0;background:var(--card);border-top:3px solid color-mix(in srgb,var(--accent) 70%,transparent);padding:12px 16px 14px;display:grid;gap:8px;box-shadow:0 -12px 40px rgba(0,0,0,.3);user-select:none;-webkit-user-select:none;touch-action:manipulation}
.kbd[hidden]{display:none}
.kr{display:flex;gap:8px;justify-content:center}
.kbd button{height:64px;flex:1 1 0;max-width:96px;border-radius:10px;background:var(--inner);font-size:24px;font-weight:600;color:var(--text);display:grid;place-items:center;text-align:center}
.kbd button:active{background:color-mix(in srgb,var(--accent) 45%,var(--inner))}
.kbd button.w{max-width:150px;font-size:17px;font-weight:700;flex-grow:1.6}
.kbd button.on{background:var(--text);color:var(--card)}
.kbd button.sp2{max-width:560px;flex-grow:6}
.kbd button.ok{background:var(--accent);color:#16202A}
.dtop{display:flex;gap:18px;align-items:flex-start}
.dtop .badge{width:56px;height:56px}
.dtop .badge .ic{width:32px;height:32px}
.dt{font-size:28px;font-weight:800;letter-spacing:-.4px;line-height:1.15}
.ds{font-size:15px;color:var(--muted);font-weight:600;margin-top:4px}
.x{margin-left:auto;width:52px;height:52px;border-radius:12px;background:var(--inner);display:grid;place-items:center;font-size:24px;font-weight:700;color:var(--muted);flex:none;text-align:center}
.fr{display:flex;gap:14px;align-items:flex-start;padding:12px 0;border-top:1px solid var(--line);font-size:16px;font-weight:600}
.dbody{margin-top:16px}
.dbody .fr:first-child{border-top:0}
.fr .k{width:110px;flex:none;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);padding-top:3px}
.fr small{display:block;font-size:13px;color:var(--muted);font-weight:600;margin-top:3px}
.fr .note{font-weight:500;white-space:pre-line;max-height:160px;overflow:hidden}
.btns{display:flex;gap:12px;margin-top:22px;align-items:center}
.btn{height:56px;border-radius:12px;display:grid;place-items:center;padding:0 26px;font-size:16px;font-weight:800;background:var(--inner);text-align:center}
.btn.pri{background:var(--accent);color:#16202A}
.btn.del{background:transparent;color:var(--bad);box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--bad) 50%,transparent)}
.btn:disabled{opacity:.5}
.sp{flex:1}
.err{color:var(--bad);font-weight:700;font-size:14px}
.fl{font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);margin:14px 0 6px}
.fld{width:100%;background:var(--inner);border-radius:10px;height:52px;padding:0 16px;font:inherit;font-size:16px;font-weight:600;border:2px solid transparent;color:var(--text);outline:none}
.fld:focus{border-color:var(--accent);background:var(--card)}
.fld::-webkit-calendar-picker-indicator{filter:var(--pick,none)}
:host([data-theme="dark"]) .fld{color-scheme:dark}
.seg{display:flex;gap:6px;flex-wrap:wrap}
.seg button{height:46px;padding:0 16px;border-radius:10px;background:var(--inner);display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;color:var(--muted)}
.seg button.on{background:var(--text);color:var(--card)}
.seg button:disabled{opacity:.4}
.g3{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:12px}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.allday .times{opacity:.35;pointer-events:none}
.tgl{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:700;margin-top:14px}
.tgl i{width:48px;height:28px;border-radius:14px;background:var(--border);position:relative;flex:none}
.tgl i::after{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:var(--card);transition:left .15s}
.allday .tgl i{background:var(--accent)}
.allday .tgl i::after{left:23px}
`;

const ICONS = { school: I.school, schule: I.school, kita: I.kita, kindergarten: I.kita, family: I.family, familie: I.family, work: I.work, arbeit: I.work, sport: I.sport };
const avatar = (icon, name, pic) => {
  if (pic) return `<div class="av"><img src="${esc(pic)}" alt=""></div>`;
  const p = icon && (ICONS[String(icon).toLowerCase()] || (/^M[\d.\s]/.test(icon) ? icon : null));
  return `<div class="av">${p ? svg(p) : esc(String(name || '?').charAt(0).toUpperCase())}</div>`;
};
const initial = (name, pic) => `<span class="av">${pic ? `<img src="${esc(pic)}" alt="">` : esc(String(name || '?').charAt(0).toUpperCase())}</span>`;

/**
 * Kalenderfarben: zarte Töne, die keine Statusfarbe sind (Blau = Regen, Grün/Gelb/Rot = Status,
 * Orange = Bewegung, Violett = Klingel). Familie grau, dann Bereiche, dann Personen.
 */
const PALETTE = ['#5E9FA6', '#C2789A', '#8A8FD6', '#B5915E', '#6FA38C', '#C98572', '#7E97B8', '#A58CC0'];
const FAMILY_COLOR = '#8C939C';

const FEAT_CREATE = 1;
const FEAT_DELETE = 2;
const FEAT_UPDATE = 4;

class HaCalCard extends HTMLElement {
  setConfig(config) {
    if (!config) throw new Error('ha-cal-card: Konfiguration fehlt');
    for (const k of ['groups', 'people', 'waste_calendars', 'holiday_calendars', 'travel_times', 'bring_items', 'rain_items', 'countdowns', 'views']) {
      if (config[k] !== undefined && !Array.isArray(config[k])) throw new Error(`ha-cal-card: "${k}" muss eine Liste sein`);
    }
    if (config.family !== undefined && (typeof config.family !== 'object' || Array.isArray(config.family))) throw new Error('ha-cal-card: "family" muss eine Zuordnung sein');
    const arr = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
    const c = { theme: 'light', days: 7, view: 'now', day_start: 7, day_end: 21, reset_after: 120, overdue_collapse: 30, travel_buffer: 5, evening_from: '16:00', ...config };
    c.family = c.family ? { name: 'Familie', icon: 'family', ...c.family, calendars: arr(c.family.calendars || c.family.calendar) } : null;
    c.groups = (c.groups || []).map((g) => ({ ...g, calendars: arr(g.calendars || g.calendar) }));
    c.people = (c.people || []).map((p) => ({ ...p, calendars: arr(p.calendars || p.calendar) }));
    c.waste_calendars = arr(c.waste_calendars);
    c.holiday_calendars = arr(c.holiday_calendars);
    c.days = Math.max(3, Math.min(10, Number(c.days) || 7));
    if (c.view === 'people') c.view = 'day';
    this._config = c;
    this._rules = { travel: parseRules(c.travel_times), bring: parseRules(c.bring_items) };
    // Farbe je Kalender-Zeile: eigene color oder aus der Palette; colors: false schaltet ab
    const names = [...c.groups, ...c.people];
    this._colors = new Map();
    if (c.colors !== false) {
      if (c.family) this._colors.set(c.family.name, c.family.color || FAMILY_COLOR);
      names.forEach((x, i) => this._colors.set(x.name, x.color || PALETTE[i % PALETTE.length]));
    }
    this._ckeys = [...this._colors.keys()];
    this._home();
    this._dlg = null;
    this._teardown();
    this._started = false;
    if (this._hass && this.isConnected) this._start();
  }

  /** Startansicht, heute. */
  _home() {
    const v = this._views();
    this._view = v.includes(this._config.view) ? this._config.view : v[0];
    this._date = dayStart(Date.now());
    this._weekOff = 0;
    this._monthOff = 0;
    this._done = [];
    this._showOld = null;
  }

  _views() {
    const c = this._config;
    const avail = ['now', 'day', 'week', 'month', 'tasks'].filter((v) => {
      if ((v === 'now' || v === 'day') && !c.people.length) return false;
      if (v === 'tasks' && !this._todoEntities().length) return false;
      return true;
    });
    const want = Array.isArray(c.views) ? c.views.map((v) => (v === 'people' ? 'day' : v)) : null;
    const out = want ? avail.filter((v) => want.includes(v)) : avail;
    return out.length ? out : ['week'];
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (this.isConnected && !this._started) this._start();
    if (!old) return this._queue();
    const watch = [this._config.weather, ...this._config.people.map((p) => p.entity), ...this._rules.travel.map((r) => r.value)].filter(Boolean);
    if (watch.some((id) => old.states[id] !== hass.states[id]) || old.themes !== hass.themes) this._queue();
    // todo-Listen: der Zustand ist die Zahl offener Einträge
    const changed = this._todoEntities().filter((id) => old.states[id] !== hass.states[id]);
    if (changed.length) this._fetchTodos(changed);
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    if (this._hass && this._config && !this._started) this._start();
  }

  disconnectedCallback() {
    this._teardown();
    this._started = false;
  }

  _calendars() {
    const c = this._config;
    const all = [...(c.family ? c.family.calendars : []), ...c.groups.flatMap((g) => g.calendars), ...c.people.flatMap((p) => p.calendars), ...c.waste_calendars, ...c.holiday_calendars];
    return [...new Set(all.filter(Boolean))];
  }

  _todoEntities() {
    const c = this._config;
    const list = [...c.people.map((p) => p.tasks), c.family && c.family.tasks, c.shopping_list].filter((x) => typeof x === 'string' && x.startsWith('todo.'));
    return [...new Set(list)];
  }

  _start() {
    this._started = true;
    const c = this._config;
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this.style.height = String(c.height || 'calc(100vh - var(--header-height, 56px))');
    const kcss = this._ckeys.map((n, k) => `[data-k="${k}"]{--c:${this._colors.get(n)}}`).join('');
    this.shadowRoot.innerHTML = `<style>${STYLE}${kcss}</style><div class="stage" lang="de"><div class="card head" id="head"></div><div class="body" id="body"></div><div class="ov" id="ov" hidden></div><div class="kbd" id="kbd" hidden></div></div>`;
    const root = this.shadowRoot;
    this._el = { stage: root.querySelector('.stage'), head: root.getElementById('head'), body: root.getElementById('body'), ov: root.getElementById('ov'), kbd: root.getElementById('kbd') };
    root.addEventListener('click', (ev) => this._onClick(ev));
    root.addEventListener('pointerdown', (ev) => {
      this._touch = ev.pointerType === 'touch' || ev.pointerType === 'pen';
      const t = ev.target;
      if (t && t.tagName === 'INPUT' && root.activeElement === t && !this._kbIn) setTimeout(() => this._kbFocus(t), 0);
    }, true);
    root.addEventListener('focusin', (ev) => this._kbFocus(ev.target));
    this._el.kbd.addEventListener('pointerdown', (ev) => this._kbPress(ev));
    this._byCal = this._byCal || {};
    this._todos = this._todos || {};
    this._done = this._done || [];
    this._timers = [setInterval(() => this._queue(), MIN), setInterval(() => this._fetch(true), 10 * MIN), setInterval(() => this._fetchTodos(), 10 * MIN)];
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
    this._fit();
    this._fetch(true);
    this._fetchTodos();
    this._subscribeWeather();
    this._onLoc = () => this._fromUrl();
    window.addEventListener('location-changed', this._onLoc);
    this._fromUrl();
    this._queue();
  }

  /**
   * Ansicht aus der Adresse übernehmen, z. B. /dashboard-x/kalender?view=week
   * (so springt eine andere Karte direkt in die Wochenansicht). Danach verschwindet
   * ?view wieder aus der Adresse; nach reset_after geht es wie gewohnt zur Startansicht.
   */
  _fromUrl() {
    let url;
    try { url = new URL(window.location.href); } catch (err) { return; }
    const v = url.searchParams.get('view');
    if (!v || !this._views().includes(v)) return;
    this._view = v;
    this._date = dayStart(Date.now());
    this._weekOff = 0;
    this._monthOff = 0;
    url.searchParams.delete('view');
    try { window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); } catch (err) { /* Adresse bleibt */ }
    this._touched();
    if (this._el) { this._fetch(); this._render(); }
  }

  /** Die Entwurfsfläche 1280 × 1024 als Ganzes auf die verfügbare Größe skalieren und mittig setzen. */
  _fit() {
    const stage = this._el && this._el.stage;
    if (!stage) return;
    const w = this.clientWidth;
    const h = this.clientHeight;
    if (!w || !h) return;
    const k = Math.min(w / DESIGN_W, h / DESIGN_H);
    this._k = k;
    stage.style.transform = `translate(${Math.max(0, (w - DESIGN_W * k) / 2)}px, ${Math.max(0, (h - DESIGN_H * k) / 2)}px) scale(${k})`;
  }

  _teardown() {
    if (this._onLoc) window.removeEventListener('location-changed', this._onLoc);
    this._onLoc = null;
    (this._timers || []).forEach((t) => clearInterval(t));
    this._timers = [];
    if (this._ro) this._ro.disconnect();
    this._ro = null;
    if (this._raf) clearTimeout(this._raf);
    this._raf = null;
    if (this._idle) clearTimeout(this._idle);
    this._idle = null;
    if (this._unsubW) {
      Promise.resolve(this._unsubW).then((u) => typeof u === 'function' && u()).catch(() => {});
      this._unsubW = null;
    }
  }

  _queue() {
    if (this._raf || !this._el) return;
    this._raf = setTimeout(() => {
      this._raf = null;
      try {
        this._render();
      } catch (e) {
        console.error('ha-cal-card:', e);
      }
    }, 50);
  }

  /** Zeitraum, den die aktuelle Ansicht braucht; „Bald“ schaut 60 Tage voraus. */
  _need() {
    const today = dayStart(Date.now());
    let from = addDays(today, -1);
    let to = addDays(today, Math.max(this._config.days + 1, 62));
    const grow = (a, b) => {
      from = Math.min(from, a);
      to = Math.max(to, b);
    };
    if (this._view === 'month') {
      const g = this._monthGrid();
      grow(g[0][0], addDays(g[g.length - 1][6], 1));
    }
    if (this._view === 'week') {
      const l = this._weekDays();
      grow(l[0], addDays(l[l.length - 1], 1));
    }
    if (this._view === 'day') grow(this._date, addDays(this._date, 1));
    return { from, to };
  }

  /** Termine aller Kalender holen. Nur wenn der Zeitraum nicht schon geladen ist (oder force). */
  async _fetch(force = false) {
    const h = this._hass;
    if (!h || !h.callApi) return;
    const { from, to } = this._need();
    const r = this._range;
    if (!force && r && r.from <= from && r.to >= to && r.day === dayStart(Date.now())) return;
    if (this._loading) {
      this._again = true;
      return;
    }
    this._loading = true;
    const q = `start=${encodeURIComponent(new Date(from).toISOString())}&end=${encodeURIComponent(new Date(to).toISOString())}`;
    const out = {};
    const errs = [];
    await Promise.all(
      this._calendars().map(async (id) => {
        try {
          const list = await h.callApi('GET', `calendars/${id}?${q}`);
          out[id] = (list || []).map((x) => normEvent(x, id)).filter(Boolean);
        } catch (e) {
          errs.push(id);
          out[id] = (this._byCal && this._byCal[id]) || [];
        }
      })
    );
    this._byCal = out;
    this._errors = errs;
    this._range = { from, to, day: dayStart(Date.now()) };
    this._loading = false;
    this._queue();
    if (this._again) {
      this._again = false;
      this._fetch();
    }
  }

  async _fetchTodos(list) {
    const h = this._hass;
    if (!h || !h.callWS) return;
    const ids = list || this._todoEntities();
    await Promise.all(
      ids.map(async (id) => {
        try {
          const r = await h.callWS({ type: 'todo/item/list', entity_id: id });
          this._todos[id] = (r && r.items) || [];
        } catch (e) {
          this._todos[id] = this._todos[id] || [];
        }
      })
    );
    this._queue();
  }

  _subscribeWeather() {
    const h = this._hass;
    const id = this._config.weather;
    if (!id || !h || !h.connection || !h.connection.subscribeMessage) return;
    try {
      this._unsubW = h.connection.subscribeMessage(
        (m) => {
          this._forecast = (m && m.forecast) || [];
          this._queue();
        },
        { type: 'weather/subscribe_forecast', forecast_type: 'daily', entity_id: id }
      );
      Promise.resolve(this._unsubW).catch(() => {});
    } catch (e) {
      /* ohne Vorhersage */
    }
  }

  // ---------- Bedienung ----------

  _onClick(ev) {
    this._touched();
    if (this._el && ev.target === this._el.ov) return this._closeDlg();
    const t = ev.target.closest('[data-old],[data-act],[data-view],[data-date],[data-ev],[data-new],[data-todo],[data-undo],[data-addtask],[data-seg],[data-nav]');
    if (!t) return;
    const d = t.dataset;
    if (d.old) {
      this._showOld = this._showOld || new Set();
      if (this._showOld.has(d.old)) this._showOld.delete(d.old);
      else this._showOld.add(d.old);
      return this._render();
    }
    if (d.act) return this._act(d.act, t);
    if (d.seg) return this._seg(t);
    if (d.view) {
      this._view = d.view;
      if (d.view === 'day' && !d.date) this._date = dayStart(Date.now());
      this._fetch();
      return this._render();
    }
    if (d.nav) return this._nav(Number(d.nav));
    if (d.date) {
      this._date = Number(d.date);
      this._view = 'day';
      this._fetch();
      return this._render();
    }
    if (d.ev) {
      const e = this._evs && this._evs.get(d.ev);
      if (e) this._openDlg({ mode: 'view', ev: e });
      return;
    }
    if (d.new !== undefined) return this._newAt(ev, t);
    if (d.todo) return this._todoDone(d.todo);
    if (d.undo) return this._todoUndo(Number(d.undo));
    if (d.addtask) return this._openDlg({ mode: 'task', entity: d.addtask, shop: d.addtask === this._config.shopping_list });
  }

  _nav(step) {
    if (this._view === 'day') this._date = addDays(this._date, step);
    else if (this._view === 'week') this._weekOff += step;
    else if (this._view === 'month') this._monthOff += step;
    if (step === 0) {
      this._date = dayStart(Date.now());
      this._weekOff = 0;
      this._monthOff = 0;
    }
    this._fetch();
    this._render();
  }

  /** Nach einer Weile ohne Berührung zurück zur Startansicht und zu heute. */
  _touched() {
    const s = Number(this._config.reset_after) || 0;
    if (this._idle) clearTimeout(this._idle);
    if (!s) return;
    this._idle = setTimeout(() => {
      this._home();
      this._closeDlg();
      this._render();
    }, s * 1000);
  }

  // ---------- Daten für die Anzeige ----------

  _model() {
    const c = this._config;
    const m = assign({ family: c.family, groups: c.groups, people: c.people }, this._byCal || {});
    const famName = (c.family && c.family.name) || 'Familie';
    for (const e of m.family) e.who = famName;
    for (const g of m.groups) for (const e of g.events) e.who = g.name;
    for (const p of m.people) for (const e of p.events) e.who = e.shared ? e.shared.join(', ') : p.name;
    return m;
  }

  _dayInfo(d) {
    const by = this._byCal || {};
    const c = this._config;
    const pick = (cals) => onDay(cals.flatMap((id) => by[id] || []), d);
    const waste = pick(c.waste_calendars).map((e) => e.title);
    const holiday = pick(c.holiday_calendars).filter((e) => e.allDay).map((e) => e.title)[0] || '';
    let wx = null;
    for (const f of this._forecast || []) {
      if (dayStart(new Date(f.datetime).getTime()) === d) {
        wx = f;
        break;
      }
    }
    if (!wx && d === dayStart(Date.now()) && c.weather && this._hass.states[c.weather]) {
      const s = this._hass.states[c.weather];
      wx = { condition: s.state, temperature: s.attributes.temperature };
    }
    return { waste, holiday, wx };
  }

  _wx(wx) {
    if (!wx) return '';
    const ic = wIcon(wx.condition);
    const t = wx.temperature !== undefined && wx.temperature !== null ? `${Math.round(wx.temperature)}°` : '';
    return `<span class="wx">${ic ? svg(W[ic[0]], ic[1]) : ''}${t}</span>`;
  }

  /** Termin für einen Klick merken; liefert das data-Attribut. */
  _reg(e) {
    if (!e || e.private) return '';
    const id = `e${this._evs.size}`;
    this._evs.set(id, e);
    const k = this._ckeys.indexOf(e.who);
    return ` data-ev="${id}"${k >= 0 ? ` data-k="${k}"` : ''}`;
  }

  /** Pro Person: ganztägige und zeitliche Termine an Tag d, Bereiche (Schule, KiTa) eingerechnet. */
  _cols(model, d) {
    const end = addDays(d, 1);
    const people = model.people;
    const cols = people.map((p) => ({ p, all: [], timed: [] }));
    const isAll = (e) => e.allDay || (e.start <= d && e.end >= end);
    for (const col of cols) for (const e of onDay(col.p.events, d)) (isAll(e) ? col.all : col.timed).push({ ...e });
    for (const g of model.groups) {
      const pi = people.findIndex((p) => p.name === g.person);
      if (pi < 0) continue;
      const list = onDay(g.events, d);
      const all = list.filter(isAll);
      let timed = list.filter((e) => !all.includes(e));
      if (g.merge && timed.length > 1) timed = mergeDay(timed, g.merge).map((e) => (e.merged ? { ...e, who: g.name, source: '' } : e));
      for (const e of all) cols[pi].all.push({ ...e, title: `${g.name}: ${e.title}` });
      for (const e of timed) cols[pi].timed.push({ ...e, group: g.name });
    }
    for (const col of cols) col.timed.sort((a, b) => a.start - b.start);
    return cols;
  }

  _minutesOf(id) {
    const s = this._hass.states[id];
    if (!s) return undefined;
    const v = parseFloat(s.state);
    return Number.isFinite(v) ? v : undefined;
  }

  /** Wer fährt: people mit driver: true, sonst alle, die kein Bereich (Schule/KiTa) sind. */
  _drivers() {
    const c = this._config;
    const set = c.people.filter((p) => p.driver === true).map((p) => p.name);
    if (set.length) return set;
    const kids = c.groups.map((g) => g.person).filter(Boolean);
    return c.people.map((p) => p.name).filter((n) => !kids.includes(n));
  }

  /** Bringen & Abholen für jeden Bereich mit Person (Schule, KiTa), außer runs: false. */
  _runs(model, now) {
    const groups = model.groups.filter((g) => g.person && g.runs !== false);
    if (!groups.length) return [];
    const rides = [...model.family.map((e) => ({ ...e, owner: '' })), ...model.people.flatMap((p) => p.events.map((e) => ({ ...e, owner: p.name })))];
    const by = this._byCal || {};
    const dayList = schoolDays(now, 5);
    const drivers = this._drivers();
    const out = groups.map((g) => ({
      g,
      // ungefiltert: auch ausgeblendeter Tagesablauf heißt „KiTa ist offen“
      days: runDays(g.person, (Array.isArray(g.runs) ? g.runs : g.calendars).flatMap((id) => by[id] || []), rides, dayList, drivers),
    }));
    // Ohne eine einzige eingetragene Fahrt in diesen Tagen wäre alles „? fehlt“: dann gar nicht zeigen
    const planned = out.some((r) => r.days.some((x) => !x.off && (x.bring.planned || x.pickup.planned)));
    return planned || this._config.runs_always ? out : [];
  }

  _monthGrid() {
    const t = new Date();
    const m = new Date(t.getFullYear(), t.getMonth() + this._monthOff, 1);
    return monthGrid(m.getFullYear(), m.getMonth());
  }

  _weekDays() {
    return days(addDays(dayStart(Date.now()), this._weekOff * 7), this._config.days);
  }

  _canWrite(cal, feat) {
    const s = cal && this._hass.states[cal];
    return !!s && (Number(s.attributes.supported_features) & feat) === feat;
  }

  _calName(cal) {
    const s = cal && this._hass.states[cal];
    return (s && s.attributes && s.attributes.friendly_name) || cal || '';
  }

  // ---------- Zeichnen ----------

  _render() {
    const h = this._hass;
    const c = this._config;
    const e = this._el;
    if (!h || !e) return;
    const now = Date.now();
    if (this._range && this._range.day !== dayStart(now)) this._fetch(true);
    const dark = c.theme === 'dark' || (c.theme === 'auto' && h.themes && h.themes.darkMode);
    this.setAttribute('data-theme', dark ? 'dark' : 'light');
    const views = this._views();
    if (!views.includes(this._view)) this._view = views[0];
    this._evs = new Map();
    const model = this._model();
    let r;
    if (this._view === 'now') r = this._now(model, now);
    else if (this._view === 'day') r = this._people(model, now);
    else if (this._view === 'month') r = this._month(model, now);
    else if (this._view === 'tasks') r = this._tasks(now);
    else r = this._week(model, now);
    e.head.innerHTML = this._head(r.title, r.sub, r.nav);
    e.body.innerHTML = r.body;
  }

  _head(title, sub, nav) {
    const views = this._views();
    const tabs = views.length > 1 ? `<div class="views"><h2>Ansicht</h2><div class="tabs">${views.map((v) => `<button class="tab${v === this._view ? ' on' : ''}" data-view="${v}">${VIEWS[v]}</button>`).join('')}</div></div>` : '';
    const n = nav ? `<button class="navb" data-nav="-1" aria-label="zurück">‹</button><button class="navb" data-nav="1" aria-label="vor">›</button>${nav === 'away' ? '<button class="navb txt" data-nav="0">Heute</button>' : ''}` : '';
    return `<div class="badge">${svg(I.cal)}</div>
      <div class="htxt"><div class="trow1"><div class="ttl">${esc(title)}</div>${n}</div><div class="sub">${esc(sub)}</div></div>${tabs}`;
  }

  // ---------- Jetzt ----------

  _now(model, now) {
    const c = this._config;
    const d = dayStart(now);
    const dt = new Date(now);
    const cols = this._cols(model, d);
    const colsT = this._cols(model, addDays(d, 1));
    const info = this._dayInfo(d);
    const rain = rainy(info.wx);
    const runs = this._runs(model, now);
    const sub = [];
    if (info.wx && rain) sub.push('Regen erwartet');
    else if (info.wx && info.wx.temperature !== undefined) sub.push(`${Math.round(info.wx.temperature)}°`);
    const todayGaps = runs.reduce((n, r) => n + r.days.filter((x) => x.date === d && !x.off).reduce((k, x) => k + (x.bring.planned || x.bring.time < now ? 0 : 1) + (x.pickup.planned ? 0 : 1), 0), 0);
    if (todayGaps) sub.push(`${todayGaps} ${todayGaps === 1 ? 'Lücke' : 'Lücken'} beim Bringen/Abholen heute`);
    const evening = clockMin(c.evening_from, 16 * 60);
    const mins = dt.getHours() * 60 + dt.getMinutes();
    const wToday = info.waste[0];
    const wTomorrow = this._dayInfo(addDays(d, 1)).waste[0];
    if (wTomorrow && mins >= evening) sub.push(`${shortTitle(wTomorrow)} heute Abend raus`);
    else if (wToday) sub.push(`${shortTitle(wToday)} heute`);
    for (const g of model.groups) {
      const b = bars(g.events, days(d, 7)).bars.filter((x) => x.kind && x.from > 0);
      if (b[0]) sub.push(`${shortTitle(b[0].title)} ab ${WD[new Date(addDays(d, b[0].from)).getDay()]}`);
    }
    const n = cols.length;
    const runsH = runs.length ? 46 + runs.length * 2 * 46 : 0;
    const side = this._nowSide(model, now, cols, colsT, runs);
    let body = `<div class="nw" style="grid-template-columns:repeat(${n},minmax(0,1fr))${side ? ' 360px' : ''};grid-template-rows:minmax(0,1fr)${runsH ? ` ${runsH}px` : ''}">`;
    cols.forEach((col, i) => {
      body += this._personCard(col, colsT[i], now, rain, i);
    });
    if (runs.length) body += this._runsCard(runs, now, n);
    if (side) body += `<div class="side" style="grid-column:${n + 1};grid-row:1 / ${runsH ? 3 : 2}">${side}</div>`;
    body += '</div>';
    return { title: `${WDL[dt.getDay()]} ${dt.getDate()}. ${MON[dt.getMonth()]} · ${hm(now)}`, sub: sub.join(' · ') || 'Alles ruhig', body };
  }

  /** Bild der Person: picture aus der Konfiguration oder das Bild der person-Entität. */
  _pic(p) {
    if (!p || p.picture === false) return '';
    if (typeof p.picture === 'string') return p.picture;
    const s = p.entity && this._hass && this._hass.states[p.entity];
    return (s && s.attributes && s.attributes.entity_picture) || '';
  }

  /** In der eigenen Spalte ist „KiTa: …“ doppelt: Bereichsname vorne weglassen. */
  _short(e, p) {
    const g = this._config.groups.find((x) => x.person === p.name && e.title.startsWith(`${x.name}: `));
    return g ? e.title.slice(g.name.length + 2) : e.title;
  }

  _personCard(col, colT, now, rain, i) {
    const c = this._config;
    const p = col.p;
    const st = p.entity ? personStatus(this._hass.states[p.entity]) : '';
    const cur = col.timed.find((e) => e.start <= now && e.end > now);
    const next = col.timed.find((e) => e.start > now) || colT.timed[0];
    const allToday = col.all.map((e) => this._short(e, p));
    let h = `<div class="card pcard" data-k="${this._ckeys.indexOf(p.name)}"><div class="top">${avatar(p.icon, p.name, this._pic(p))}<div style="min-width:0"><div class="nm">${esc(p.name)}</div><div class="st">${esc(st || p.sub || '')}</div></div></div>`;
    if (allToday.length) h += `<div class="st" style="font-weight:600;white-space:normal">${esc(allToday.slice(0, 2).join(' · '))}</div>`;
    if (cur) {
      const pct = Math.max(0, Math.min(100, ((now - cur.start) / Math.max(1, cur.end - cur.start)) * 100));
      h += `<div class="lbl">Jetzt</div><div class="big1"${this._reg(cur)}><span class="tm">bis ${hm(cur.end)}</span>${esc(cur.merged ? cur.group : this._short(cur, p))}</div><div class="pg"><i style="width:${pct}%"></i></div>`;
    }
    if (next) {
      const today = next.start < addDays(dayStart(now), 1);
      const when = today ? hm(next.start) : `${next.start < addDays(dayStart(now), 2) ? 'Morgen' : WD[new Date(next.start).getDay()]} ${hm(next.start)}`;
      const title = next.merged ? next.group : this._short(next, p);
      const tail = next.merged ? `bis ${hm(next.end)}` : next.location ? next.location.split(',')[0] : '';
      h += `<div class="lbl">Als Nächstes</div><div class="big1"${this._reg(next)}><span class="tm">${esc(when)}</span>${esc(title)}${tail ? `<small>${esc(tail)}</small>` : ''}</div>`;
      const dep = today ? departure(next, this._rules.travel, (id) => this._minutesOf(id), c.travel_buffer) : null;
      if (dep && next.start > now) {
        const late = dep.leave <= now;
        const left = Math.round((dep.leave - now) / MIN);
        const info = late ? `Fahrzeit ${dep.minutes} Min. · jetzt los` : `Fahrzeit ${dep.minutes} Min. · in ${left < 60 ? `${left} Min.` : `${Math.floor(left / 60)} Std. ${left % 60} Min.`}`;
        h += `<div class="lbl">Losfahren</div><div class="go${late ? ' late' : ''}"><b>${late ? 'Jetzt!' : hm(dep.leave)}</b><span>${esc(info)}</span></div>`;
      }
    } else if (!cur) h += `<div class="lbl">Heute</div><div class="big1" style="color:var(--muted)">frei</div>`;
    // Mitnehmen: aus den Terminen von heute, Schulstunden einzeln
    const list = [...col.all, ...col.timed.flatMap((e) => (e.merged ? e.parts : [e]))];
    const items = bringList(list, this._rules.bring, { now, rain, rainItems: c.rain_items || [] });
    if (items.length) {
      h += `<div class="lbl">Heute mitnehmen</div><div class="mit">${items
        .slice(0, 4)
        .map((x) => `<div class="${x.why === 'Regen' ? 'r' : ''}">${svg(x.why === 'Regen' ? I.umbrella : I.bag)}<span>${esc(x.item)}<small>${esc(x.why)}</small></span></div>`)
        .join('')}</div>`;
    }
    const rest = col.timed.filter((e) => e.end > now && e !== cur && e !== next);
    if (rest.length) h += `<div class="tl2"><div class="lbl" style="margin:0 0 2px">Später</div>${rest.map((e) => `<div${this._reg(e)}><b>${hm(e.start)}</b><span>${esc(e.merged ? e.group : this._short(e, p))}</span></div>`).join('')}</div>`;
    else if (!cur && colT) {
      // Heute steht nichts mehr an: Ausblick auf morgen
      const tm = [...colT.all.map((e) => ({ e, t: 'ganzt.' })), ...colT.timed.filter((e) => e !== next).map((e) => ({ e, t: hm(e.start) }))];
      if (tm.length) h += `<div class="tl2"><div class="lbl" style="margin:0 0 2px">Morgen</div>${tm.slice(0, 6).map(({ e, t }) => `<div${this._reg(e)}><b>${t}</b><span>${esc(e.merged ? e.group : this._short(e, p))}</span></div>`).join('')}</div>`;
    }
    void i;
    return h + '</div>';
  }

  _runsCard(runs, now, n) {
    const d = dayStart(now);
    const dayList = runs[0].days.map((x) => x.date);
    const cols = `150px repeat(${dayList.length},minmax(0,1fr))`;
    let h = `<div class="card runs" style="grid-column:1 / ${n + 1};grid-row:2"><h2>Bringen &amp; Abholen</h2><div class="bh" style="grid-template-columns:${cols}"><div class="hd"></div>`;
    h += dayList.map((x) => `<div class="hd${x === d ? ' hl' : ''}">${WD[new Date(x).getDay()]}${x === d ? ' · heute' : ` ${new Date(x).getDate()}.`}</div>`).join('');
    const who = (leg, past) => (leg.planned ? (leg.driver ? `<span class="who2">${initial(leg.driver, this._pic(this._config.people.find((x) => x.name === leg.driver)))}${esc(leg.driver)}</span>` : '<span class="who2 q">? wer fährt</span>') : past ? '' : '<span class="who2 q">? fehlt</span>');
    for (const r of runs) {
      for (const k of ['bring', 'pickup']) {
        const any = r.days.find((x) => x[k]);
        h += `<div class="rl">${esc(r.g.person)} ${k === 'bring' ? 'bringen' : 'abholen'}<small>${esc(r.g.name)}${any ? ` ${hm(any[k].time)}` : ''}</small></div>`;
        for (const x of r.days) {
          const cls = x.date === d ? 'tdy' : '';
          if (x.off) {
            const kind = barKind(x.off) === 'good' || /ferien|frei/i.test(x.off) ? 'g' : barKind(x.off) === 'warn' ? 'w' : '';
            h += `<div class="${cls}">${k === 'bring' ? `<div class="off ${kind}">${esc(x.off)}</div>` : ''}</div>`;
          } else h += `<div class="${cls}">${who(x[k], x[k].time < now)}</div>`;
        }
      }
    }
    return h + '</div></div>';
  }

  _nowSide(model, now, cols, colsT, runs) {
    const c = this._config;
    const d = dayStart(now);
    const out = [];
    // Konflikte heute und morgen
    const drivers = this._drivers();
    const ppl = model.people.map((p) => ({ name: p.name, events: p.events }));
    const conf = [...conflicts(ppl, d, drivers).filter((x) => x.end > now), ...conflicts(ppl, addDays(d, 1), drivers)];
    // Lücken beim Abholen heute
    for (const r of runs) {
      const x = r.days.find((y) => y.date === d && !y.off);
      if (x && !x.pickup.planned && x.pickup.time > now) conf.unshift({ kind: 'gap', start: x.pickup.time, text: `${r.g.person} abholen ${hm(x.pickup.time)}`, sub: `${r.g.name}: noch niemand eingetragen` });
    }
    if (conf.length) {
      const day = (t) => (dayStart(t) === d ? '' : `${WD[new Date(t).getDay()]} `);
      out.push(
        `<div class="card"><h2>Konflikte</h2>${conf
          .slice(0, 3)
          .map((x) => {
            const head = x.kind === 'gap' ? x.text : x.kind === 'away' ? `${day(x.start)}${hm(x.start)}: ${x.who.join(' und ')} gleichzeitig weg` : `${day(x.start)}${hm(x.start)}: ${x.who[0]} doppelt gebucht`;
            const sub = x.kind === 'gap' ? x.sub : x.text;
            return `<div class="row2"><div class="dot w">${svg(I.alert)}</div><div>${esc(head)}<small>${esc(sub)}</small></div></div>`;
          })
          .join('')}</div>`
      );
    }
    // Heute Abend (für morgen) bzw. heute
    const evening = clockMin(c.evening_from, 16 * 60);
    const dt = new Date(now);
    const late = dt.getHours() * 60 + dt.getMinutes() >= evening;
    const target = late ? addDays(d, 1) : d;
    const tInfo = this._dayInfo(target);
    const hints = [];
    for (const w of tInfo.waste) hints.push({ icon: I.bin, text: late ? `${shortTitle(w)} rausstellen` : shortTitle(w), sub: late ? 'Abholung morgen früh' : 'Abholung heute', kind: '' });
    if (tInfo.holiday) hints.push({ icon: I.star, text: tInfo.holiday, sub: late ? 'morgen' : 'heute', kind: 'g' });
    const starts = [...model.family, ...model.groups.flatMap((g) => g.events.map((e) => ({ ...e, title: e.title, g: g.name })))].filter((e) => e.allDay && dayStart(e.start) === target);
    for (const e of starts) {
      const k = barKind(e.title);
      const span = Math.round((dayStart(e.end - 1) - dayStart(e.start)) / DAY) + 1;
      hints.push({ icon: k === 'warn' ? I.home : k === 'good' ? I.sun : I.cal, text: e.title, sub: `${late ? 'ab morgen' : 'ab heute'}${span > 1 ? ` · bis ${new Date(e.end - 1).getDate()}.${new Date(e.end - 1).getMonth() + 1}.` : ''}`, kind: k === 'warn' ? 'w' : k === 'good' ? 'g' : '' });
    }
    if (late) {
      // morgen beginnt ein Tag, der früh losgeht
      colsT.forEach((col) => {
        const first = col.timed[0];
        if (first && new Date(first.start).getHours() < 9) hints.push({ icon: I.cal, text: `${col.p.name}: ${hm(first.start)} ${first.merged ? first.group : first.title}`, sub: 'morgen früh', kind: '' });
      });
    }
    if (hints.length) out.push(`<div class="card"><h2>${late ? 'Heute Abend · für morgen' : 'Heute'}</h2>${hints.slice(0, 4).map((x) => `<div class="row2"><div class="dot ${x.kind}">${svg(x.icon)}</div><div>${esc(x.text)}<small>${esc(x.sub)}</small></div></div>`).join('')}</div>`);
    // Bald
    const words = [...SOON_WORDS, ...(c.countdowns || [])];
    const holi = (c.holiday_calendars || []).flatMap((id) => ((this._byCal || {})[id] || []).map((e) => ({ ...e, soon: true })));
    const all = [...model.family, ...model.groups.flatMap((g) => g.events.filter((e) => e.allDay)), ...model.people.flatMap((p) => p.events), ...holi];
    const soon = soonList(all, now, words, 5);
    if (soon.length) {
      out.push(
        `<div class="card" style="flex:1"><h2>Bald</h2>${soon
          .map((e) => {
            const k = barKind(e.title);
            const icon = /geburtstag/i.test(e.title) ? I.cake : k === 'good' ? I.sun : k === 'warn' ? I.home : I.star;
            return `<div class="row2"${this._reg(e)}><div class="dot ${k === 'good' ? 'g' : k === 'warn' ? 'w' : ''}">${svg(icon)}</div><div>${esc(shortTitle(e.title))}</div><span class="rt">${WD[new Date(e.start).getDay()]} · ${inDays(e.start, now)}</span></div>`;
          })
          .join('')}</div>`
      );
    }
    // Einkaufsliste, wenn etwas draufsteht
    const shop = c.shopping_list && (this._todos[c.shopping_list] || []).filter((x) => x.status !== 'completed');
    if (shop && shop.length) out.push(`<div class="card" style="flex:none"><h2>Einkaufsliste · ${shop.length}</h2><div class="shop">${shop.slice(0, 10).map((x) => `<button data-todo="${esc(c.shopping_list)}|${esc(x.uid)}">${esc(x.summary)}</button>`).join('')}</div></div>`);
    return out.join('');
  }

  // ---------- Woche ----------

  _week(model, now) {
    const c = this._config;
    const dayList = this._weekDays();
    const n = dayList.length;
    const today = dayStart(now);
    const extra = [];
    for (let i = 0; i < dayList.length; i++) {
      const w = this._dayInfo(dayList[i]).waste;
      if (w.length) {
        const rel = dayList[i] === today ? 'heute' : dayList[i] === addDays(today, 1) ? 'morgen' : WD[new Date(dayList[i]).getDay()];
        extra.push(`${w[0].split(/[\s(]/)[0]} ${rel}`);
        break;
      }
    }
    const title = `Woche · ${rangeLabel(dayList[0], dayList[n - 1])}`;
    const r = { title, sub: weekSummary(model, dayList, extra), nav: this._weekOff ? 'away' : 'on' };
    const lanes = [];
    if (c.family) lanes.push({ name: c.family.name, icon: c.family.icon, sub: c.family.sub || 'alle', events: model.family });
    for (const g of model.groups) lanes.push({ name: g.name, icon: g.icon || g.name, sub: g.person || g.sub || '', events: g.events, merge: g.merge || false });
    for (const p of model.people) lanes.push({ name: p.name, icon: p.icon, pic: this._pic(c.people.find((x) => x.name === p.name)), sub: p.sub || '', events: p.events });
    if (!lanes.length) return { ...r, body: `<div class="card"><div class="msg">Noch keine Kalender eingetragen. Siehe README: family, groups und people.</div></div>` };
    const laneH = (BODY_H - 62) / lanes.length;
    let html = `<div class="card wk num" style="--n:${n};grid-template-rows:62px repeat(${lanes.length},minmax(0,1fr))"><div class="corner" style="grid-column:1;grid-row:1"></div>`;
    dayList.forEach((d, i) => {
      const dt = new Date(d);
      const info = this._dayInfo(d);
      const tag = info.holiday ? `<span class="feast">${esc(info.holiday)}</span>` : info.waste.length ? `<span class="trash">${svg(I.bin)}${esc(info.waste[0].split(/[\s(]/)[0])}</span>` : i === 1 || dt.getDay() === 1 ? `<small>KW ${isoWeek(d)}</small>` : i === 0 ? `<small>${MON[dt.getMonth()].slice(0, 3)}</small>` : '';
      const label = d === today ? `${WD[dt.getDay()]} · heute` : WD[dt.getDay()];
      html += `<button class="dh${d === today ? ' hl' : ''}" data-date="${d}" style="grid-column:${i + 2};grid-row:1"><div class="d"><span>${label}</span>${this._wx(info.wx)}</div><div class="n">${dt.getDate()} ${tag}</div></button>`;
    });
    lanes.forEach((l, ri) => {
      const row = ri + 2;
      const last = ri === lanes.length - 1 ? ' last' : '';
      const b = bars(l.events, dayList);
      const k = this._ckeys.indexOf(l.name);
      html += `<div class="lab${last}"${k >= 0 ? ` data-k="${k}"` : ''} style="grid-column:1;grid-row:${row}">${avatar(l.icon, l.name, l.pic)}<div>${esc(l.name)}${l.sub ? `<small>${esc(l.sub)}</small>` : ''}</div></div>`;
      dayList.forEach((d, i) => {
        const over = b.bars.filter((x) => x.from <= i && x.to >= i);
        const top = over.length ? 6 + (Math.max(...over.map((x) => x.row)) + 1) * 28 : 6;
        let list = onDay(b.rest, d);
        if (l.merge) list = mergeDay(list, l.merge).map((x) => (x.merged ? { ...x, group: l.name, who: l.name } : x));
        // Titel dürfen zweizeilig werden: grob schätzen, wie viele Kärtchen in die Zelle passen
        const room = laneH - top - 6;
        const colW = (DESIGN_W - 140) / n - 26;
        const hOf = (x) => ((timeLabel(x, d).length + x.title.length) * 6.3 + 8 > colW ? 39 : 24);
        const shown = [];
        let used = 0;
        for (const x of list) {
          const hh = hOf(x) + 4;
          const left = list.length - shown.length - 1;
          if (used + hh + (left ? 18 : 0) > room && shown.length) break;
          shown.push(x);
          used += hh;
        }
        const items = shown.map((x) => `<button class="ev wk2"${this._reg(x)}><span><b>${esc(timeLabel(x, d))}</b> ${esc(x.title)}</span></button>`).join('');
        const more = list.length > shown.length ? `<button class="more" data-date="${d}">+${list.length - shown.length} weitere</button>` : '';
        html += `<div class="cell${d === today ? ' hl' : ''}${last}${k >= 0 ? ' lane' : ''}"${k >= 0 ? ` data-k="${k}"` : ''} style="grid-column:${i + 2};grid-row:${row};padding-top:${top}px">${items}${more}</div>`;
      });
      for (const x of b.bars) {
        const until = x.endsLater ? `<small>bis ${WD[new Date(x.until - 1).getDay()]} ${new Date(x.until - 1).getDate()}.</small>` : '';
        html += `<button class="bar ${x.kind}"${this._reg(x.ev)} style="grid-column:${x.from + 2} / ${x.to + 3};grid-row:${row};margin-top:${6 + x.row * 28}px"><span>${esc(x.title)}</span>${until}</button>`;
      }
    });
    return { ...r, body: html + '</div>' };
  }

  // ---------- Tag: Personen nebeneinander ----------

  _people(model, now) {
    const c = this._config;
    const d = this._date;
    const end = addDays(d, 1);
    const today = dayStart(now);
    const dt = new Date(d);
    const rel = d === today ? 'Heute · ' : d === addDays(today, 1) ? 'Morgen · ' : d === addDays(today, -1) ? 'Gestern · ' : '';
    const parts = [];
    for (const g of model.groups) {
      const list = onDay(g.events, d);
      if (!list.length) continue;
      const m = g.merge ? mergeDay(list, g.merge) : list;
      const first = m.find((x) => x.merged) || m.find((x) => !x.allDay) || m[0];
      parts.push(`${g.person ? g.person + ' ' : ''}${g.name}${first && !first.allDay ? ' ' + timeLabel(first, d, true) : first ? ': ' + first.title : ''}`);
    }
    for (const x of onDay(model.family, d).filter((y) => !y.allDay).slice(0, 2)) parts.push(`${hm(x.start)} ${x.title}`);
    const r = { title: `${rel}${WDL[dt.getDay()]} ${dt.getDate()}. ${MON[dt.getMonth()]}`, sub: parts.join(' · ') || 'Keine besonderen Termine', nav: d === today ? 'on' : 'away' };
    const cols = this._cols(model, d);
    const n = cols.length;
    const famAll = onDay(model.family, d).filter((e) => e.allDay || (e.start <= d && e.end >= end));
    const famTimed = onDay(model.family, d).filter((e) => !famAll.includes(e));
    // Zeitraster: Standard 7–21 Uhr, erweitert um frühere/spätere Termine
    const timed = [...famTimed, ...cols.flatMap((x) => x.timed)];
    let h0 = Number(c.day_start);
    let h1 = Number(c.day_end);
    for (const e of timed) {
      const s = Math.max(e.start, d);
      const t = Math.min(e.end, end);
      h0 = Math.min(h0, new Date(s).getHours());
      h1 = Math.max(h1, t >= end ? 24 : Math.ceil((t - d) / 3600000));
    }
    h0 = Math.max(0, Math.min(h0, 23));
    h1 = Math.min(24, Math.max(h1, h0 + 4));
    this._grid = { d, h0, h1 };
    const maxAll = Math.max(0, ...cols.map((x) => x.all.length));
    const adH = Math.max(40, Math.min(150, 12 + famAll.length * 28 + maxAll * 26));
    const gridH = BODY_H - 58 - adH;
    const px = gridH / (h1 - h0);
    this._grid.px = px;
    const y = (t) => ((Math.max(d, Math.min(end, t)) - d) / 3600000 - h0) * px;
    let html = `<div class="card pv num" style="--n:${n};grid-template-rows:58px ${adH}px minmax(0,1fr)"><div class="corner"></div>`;
    for (const col of cols) {
      const st = col.p.entity && d === today ? personStatus(this._hass.states[col.p.entity]) : '';
      const cur = d === today ? col.timed.find((e) => e.start <= now && e.end > now) : null;
      const sub = cur ? `jetzt ${cur.merged ? cur.group : cur.title} bis ${hm(cur.end)}` : st || col.p.sub || '';
      html += `<div class="ph" data-k="${this._ckeys.indexOf(col.p.name)}">${avatar(col.p.icon, col.p.name, this._pic(col.p))}<div style="min-width:0"><b>${esc(col.p.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
    }
    html += `<div class="adl">ganzt.</div>`;
    cols.forEach((col, i) => {
      const chips = col.all.map((e) => `<button class="ev"${this._reg(e)}><span>${esc(e.title)}</span></button>`).join('');
      html += `<div class="ad" style="grid-column:${i + 2};grid-row:2">${chips}</div>`;
    });
    famAll.forEach((e, k) => {
      html += `<button class="bar ${barKind(e.title)}"${this._reg(e)} style="grid-column:2 / ${n + 2};grid-row:2;margin-top:6px;transform:translateY(${k * 28}px)"><span>${esc((c.family && c.family.name) || 'Familie')}: ${esc(e.title)}</span></button>`;
    });
    const off = -((0 - h0) * px) % px;
    html += `<div class="tg" style="grid-column:1 / -1;grid-row:3;display:grid;grid-template-columns:58px repeat(${n},minmax(0,1fr));--px:${px}px;--off:${off}px">`;
    html += `<div class="hrs" style="position:relative">${Array.from({ length: h1 - h0 - 1 }, (_, k) => `<div style="top:${(k + 1) * px}px">${h0 + k + 1}:00</div>`).join('')}</div>`;
    cols.forEach((col, i) => {
      const placed = pack(col.timed);
      let inner = '';
      for (const e of placed) {
        const top = y(e.start);
        const hgt = Math.max(y(e.end) - top, 24);
        // Teilt sich der Schulblock die Zeit mit einem anderen Termin, bekommt er 60 % der Breite
        const mate = e.cols === 2 && placed.find((x) => x !== e && x.cols === 2 && x.start < e.end && x.end > e.start);
        const wide = mate && (e.merged ? 1 : mate.merged ? -1 : 0);
        const w = wide === 1 ? 60 : wide === -1 ? 40 : 100 / e.cols;
        const l = wide === -1 ? 60 : wide === 1 ? 0 : e.col * w;
        const pos = `top:${top}px;height:${hgt - 2}px;left:calc(${l}% + 6px);width:calc(${w}% - 12px)`;
        const t = timeLabel(e, d, true);
        const sub = e.merged ? e.parts.map((x) => `${hm(x.start)} ${x.title}`).join('\n') : e.location || '';
        const title = e.merged ? e.group : e.title;
        const src = col.timed.find((x) => x.start === e.start && x.title === e.title && x.end === e.end) || e;
        inner +=
          hgt >= 46
            ? `<button class="blk${e.group ? ' sch' : ''}"${this._reg(src)} style="${pos}">${hgt >= 72 ? `<span class="t">${esc(t)}${e.group && !e.merged ? ' · ' + esc(e.group) : ''}</span><b>${esc(title)}</b>` : `<b style="-webkit-line-clamp:${Math.max(1, Math.floor((hgt - 8) / 18))}"><span class="t">${esc(t.split('–')[0])}</span> ${esc(title)}</b>`}${sub && hgt >= 70 ? `<small>${esc(sub)}</small>` : ''}</button>`
            : `<button class="blk one${e.group ? ' sch' : ''}"${this._reg(src)} style="${pos}"><span class="t">${esc(t.split('–')[0])}</span><b>${esc(title)}</b></button>`;
      }
      if (!col.timed.length && !col.all.length) inner += `<div class="free">keine Termine</div>`;
      html += `<div class="pc" data-new="${i}">${inner}</div>`;
    });
    for (const e of famTimed) {
      const top = y(e.start);
      const hgt = Math.max(y(e.end) - top, 24);
      html += `<button class="blk fam one"${this._reg(e)} style="top:${top}px;height:${hgt - 2}px;left:64px;right:6px"><b>${esc(e.title)}</b><span class="t">${esc(timeLabel(e, d, true))} · ${esc((c.family && c.family.name) || 'Familie')}</span></button>`;
    }
    if (d === today && now > d + h0 * 3600000 && now < d + h1 * 3600000) html += `<div class="nowl" style="top:${y(now)}px"></div>`;
    html += '</div></div>';
    return { ...r, body: html };
  }

  // ---------- Monat ----------

  _month(model, now) {
    const c = this._config;
    const grid = this._monthGrid();
    const today = dayStart(now);
    const ref = new Date(grid[1][0]);
    const month = ref.getMonth();
    const monthStart = new Date(ref.getFullYear(), month, 1).getTime();
    const monthEnd = new Date(ref.getFullYear(), month + 1, 1).getTime();
    // Was im Monat zählt: Familie, Personen (mit Kürzel), Bereiche (Stundenpläne nur ganztägig)
    const code = (p) => String(p.code || p.name || '?').charAt(0).toUpperCase();
    const list = [
      ...model.family,
      ...model.groups.flatMap((g) => g.events.filter((e) => !mergeable(e, g.merge)).map((e) => (e.allDay ? e : { ...e, title: `${g.name}: ${e.title}` }))),
      ...model.people.flatMap((p) => p.events.map((e) => ({ ...e, title: e.shared ? e.title : `${code(p)}: ${e.title}` }))),
    ];
    // gleiche gemeinsame Termine nur einmal
    const seen = new Set();
    const all = list.filter((e) => {
      const k = `${e.title}|${e.start}|${e.end}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const notes = [];
    const nb = bars(all, days(monthStart, Math.round((monthEnd - monthStart) / DAY))).bars.filter((x) => x.kind && !x.startedEarlier);
    for (const x of nb.slice(0, 2)) notes.push(`${shortTitle(x.title)} ab ${new Date(x.ev.start).getDate()}.`);
    const cnt = new Set(all.filter((e) => e.start < monthEnd && e.end > monthStart).map((e) => `${e.title}|${e.start}`)).size;
    const r = { title: `${MON[month]} ${ref.getFullYear()}`, sub: [`${cnt} Termine`, ...notes].join(' · '), nav: this._monthOff ? 'away' : 'on' };
    const weekH = (BODY_H - 34) / grid.length;
    let html = `<div class="card mon" style="grid-template-rows:34px repeat(${grid.length},minmax(0,1fr))"><div class="wdh">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((x) => `<div>${x}</div>`).join('')}</div>`;
    for (const week of grid) {
      const b = bars(all, week);
      const lanes = Math.min(3, b.rows);
      const evH = weekH - 34 - lanes * 25 - 6;
      const cap = Math.max(1, Math.floor(evH / 21));
      let g = '';
      week.forEach((d, i) => {
        const dt = new Date(d);
        const out = d < monthStart || d >= monthEnd;
        const cls = out ? 'out' : d === today ? 'hl' : i > 4 ? 'we' : '';
        g += `<button class="mbg ${cls} c${i + 1}" data-date="${d}" style="grid-column:${i + 1}" aria-label="${dt.getDate()}. öffnen"></button>`;
        const info = this._dayInfo(d);
        const feast = info.holiday ? `<span class="feast">${esc(info.holiday)}</span>` : '';
        g += `<div class="dn${out ? ' out' : ''}${d === today ? ' hl' : ''}" style="grid-column:${i + 1}"><b>${dt.getDate()}</b>${feast}${d >= today && d < addDays(today, 7) ? this._wx(info.wx) : ''}</div>`;
        const evs = onDay(b.rest, d).sort((a, z) => z.allDay - a.allDay || a.start - z.start);
        const items = [...info.waste.map((w) => ({ waste: w })), ...evs];
        const shown = items.length > cap ? items.slice(0, cap - 1) : items;
        const html2 = shown.map((x) => (x.waste ? `<div class="ev dim">${svg(I.bin)}<span>${esc(shortTitle(x.waste))}</span></div>` : `<button class="ev"${this._reg(x)}>${x.allDay ? '' : `<b>${hm(Math.max(x.start, d))}</b>`}<span>${esc(x.title)}</span></button>`)).join('');
        const more = items.length > cap ? `<button class="more" data-date="${d}">+${items.length - shown.length} weitere</button>` : '';
        g += `<div class="dev" style="grid-column:${i + 1};grid-row:${lanes + 2}">${html2}${more}</div>`;
      });
      for (const x of b.bars) {
        if (x.row >= 3) continue;
        const cl = `${x.kind}${x.startedEarlier ? ' cont' : ''}${x.endsLater ? ' goes' : ''}`;
        const until = x.endsLater || x.startedEarlier ? `<small>bis ${new Date(x.until - 1).getDate()}.${new Date(x.until - 1).getMonth() + 1}.</small>` : '';
        g += `<button class="mb ${cl}"${this._reg(x.ev)} style="grid-column:${x.from + 1} / ${x.to + 2};grid-row:${x.row + 2}"><span>${esc(x.title)}</span>${until}</button>`;
      }
      html += `<div class="mw" style="grid-template-rows:34px ${lanes ? `repeat(${lanes},25px) ` : ''}minmax(0,1fr)">${g}</div>`;
    }
    return { ...r, body: html + '</div>' };
  }

  // ---------- Aufgaben ----------

  _taskCol(entity, name, icon, now, big, pic) {
    const items = this._todos[entity] || [];
    const g = taskGroups(items, now);
    const open = g.over.length + g.today.length + g.soon.length + g.none.length;
    const done = this._done.filter((x) => x.entity === entity);
    const due = (x) => {
      const n = Math.round((x.dueDay - dayStart(now)) / DAY);
      if (n < 0) return n === -1 ? 'seit gestern' : `seit ${-n} Tagen`;
      if (x.dueDay === dayStart(now)) return /T/.test(x.due) ? `bis ${hm(x.dueT)}` : '';
      return n === 1 ? 'morgen' : n < 7 ? WDL[new Date(x.dueT).getDay()] : `${new Date(x.dueT).getDate()}.${new Date(x.dueT).getMonth() + 1}.`;
    };
    const row = (x, w) => `<button class="tk${w ? ' w' : ''}" data-todo="${esc(entity)}|${esc(x.uid)}"><span class="chk"></span><span><span class="tt">${esc(x.summary)}</span>${x.dueT !== undefined && due(x) ? `<small>${esc(due(x))}</small>` : x.description ? `<small>${esc(x.description)}</small>` : ''}</span></button>`;
    let list = '';
    const sec = (title, arr, w) => {
      if (!arr.length) return;
      list += `<div class="grp${w ? ' w' : ''}">${title}</div>${arr.map((x) => row(x, w)).join('')}`;
    };
    // Sehr alte überfällige Einträge zusammenfassen (overdue_collapse Tage, 0 = aus)
    const lim = Number(this._config.overdue_collapse);
    const cut = lim > 0 ? addDays(dayStart(now), -lim) : -Infinity;
    const old = g.over.filter((x) => x.dueDay < cut);
    const recent = g.over.filter((x) => x.dueDay >= cut);
    const showOld = this._showOld && this._showOld.has(entity);
    sec('Überfällig', recent, true);
    if (old.length) {
      if (!recent.length) list += '<div class="grp w">Überfällig</div>';
      list += `<button class="tk more2" data-old="${esc(entity)}"><span class="chk" style="border-style:dashed"></span><span><span class="tt">${showOld ? 'Ältere ausblenden' : `+${old.length} ältere`}</span><small>länger als ${lim} Tage überfällig</small></span></button>`;
      if (showOld) list += old.map((x) => row(x, true)).join('');
    }
    sec('Heute', g.today);
    if (done.length) list += done.map((x) => `<button class="tk done" data-undo="${this._done.indexOf(x)}"><span class="chk"></span><span><span class="tt">${esc(x.summary)}</span><small>erledigt · <span class="undo">Rückgängig</span></small></span></button>`).join('');
    sec('Demnächst', g.soon);
    sec('Ohne Datum', g.none);
    if (!open && !done.length) list = '<div class="empty">Nichts offen.</div>';
    const st = recent.length ? `${recent.length} überfällig${old.length ? ` · ${old.length} älter` : ''}` : old.length ? `${old.length} länger überfällig` : g.today.length ? `${g.today.length} für heute` : open ? `${open} offen` : 'alles erledigt';
    return `<div class="card tc" data-k="${this._ckeys.indexOf(name)}"${big ? ' style="flex:1"' : ''}><div class="top">${avatar(icon, name, pic)}<div style="min-width:0"><div class="nm">${esc(name)}</div><div class="st">${esc(st)}</div></div><div class="cntb">${open}</div></div><div class="tlist">${list}</div><button class="addb" data-addtask="${esc(entity)}"><b>＋</b>Aufgabe</button></div>`;
  }

  _tasks(now) {
    const c = this._config;
    const ppl = c.people.filter((p) => typeof p.tasks === 'string' && p.tasks.startsWith('todo.'));
    const fam = c.family && typeof c.family.tasks === 'string' && c.family.tasks.startsWith('todo.') ? c.family.tasks : '';
    const shop = typeof c.shopping_list === 'string' && c.shopping_list.startsWith('todo.') ? c.shopping_list : '';
    const lists = [...ppl.map((p) => p.tasks), fam].filter(Boolean);
    let open = 0;
    let over = 0;
    let td = 0;
    for (const id of new Set(lists)) {
      const g = taskGroups(this._todos[id] || [], now);
      open += g.over.length + g.today.length + g.soon.length + g.none.length;
      over += g.over.length;
      td += g.today.length;
    }
    const sub = [`${open} offen`, over ? `${over} überfällig` : '', td ? `${td} heute fällig` : ''].filter(Boolean).join(' · ');
    const side = fam || shop;
    let html = `<div class="tcols" style="grid-template-columns:repeat(${Math.max(1, ppl.length)},minmax(0,1fr))${side ? ' 330px' : ''}">`;
    html += ppl.map((p) => this._taskCol(p.tasks, p.name, p.icon, now, false, this._pic(p))).join('');
    if (!ppl.length) html += `<div class="card"><div class="msg">Keine Aufgabenlisten bei den Personen eingetragen (people[].tasks).</div></div>`;
    if (side) {
      html += '<div class="side">';
      if (fam) html += this._taskCol(fam, c.family.name || 'Familie', c.family.icon || 'family', now, true);
      if (shop) {
        const items = (this._todos[shop] || []).filter((x) => x.status !== 'completed');
        html += `<div class="card" style="flex:${fam ? 'none' : '1'}"><h2>Einkaufsliste · ${items.length}</h2><div class="shop">${items.map((x) => `<button data-todo="${esc(shop)}|${esc(x.uid)}">${esc(x.summary)}</button>`).join('')}<button class="add" data-addtask="${esc(shop)}">＋ Artikel</button></div></div>`;
      }
      html += '</div>';
    }
    return { title: 'Aufgaben', sub, body: html + '</div>' };
  }

  // ---------- Aufgaben abhaken ----------

  async _todoDone(key) {
    const i = key.indexOf('|');
    const entity = key.slice(0, i);
    const uid = key.slice(i + 1);
    const item = (this._todos[entity] || []).find((x) => x.uid === uid);
    if (!item) return;
    item.status = 'completed';
    if (entity !== this._config.shopping_list) this._done.push({ entity, uid, summary: item.summary });
    this._render();
    try {
      await this._hass.callService('todo', 'update_item', { item: uid, status: 'completed' }, { entity_id: entity });
    } catch (e) {
      item.status = 'needs_action';
      this._done = this._done.filter((x) => x.uid !== uid);
      console.error('ha-cal-card:', e);
    }
    this._fetchTodos([entity]);
  }

  async _todoUndo(i) {
    const x = this._done[i];
    if (!x) return;
    this._done.splice(i, 1);
    const item = (this._todos[x.entity] || []).find((y) => y.uid === x.uid);
    if (item) item.status = 'needs_action';
    this._render();
    try {
      await this._hass.callService('todo', 'update_item', { item: x.uid, status: 'needs_action' }, { entity_id: x.entity });
    } catch (e) {
      console.error('ha-cal-card:', e);
    }
    this._fetchTodos([x.entity]);
  }

  // ---------- Termin-Fenster ----------

  /** Wohin ein Termin gehen kann: Familie, Bereiche, Personen (eigener Kalender oder Familienkalender mit Kürzel). */
  _targets() {
    const c = this._config;
    const out = [];
    const famCal = c.family && c.family.calendars.find((id) => this._canWrite(id, FEAT_CREATE));
    if (famCal) out.push({ key: 'family', label: c.family.name || 'Familie', cal: famCal, prefix: '' });
    for (const g of c.groups) {
      const cal = g.calendars.find((id) => this._canWrite(id, FEAT_CREATE));
      if (cal) out.push({ key: `g:${g.name}`, label: g.name, cal, prefix: '' });
    }
    for (const p of c.people) {
      const own = p.calendars.find((id) => this._canWrite(id, FEAT_CREATE));
      const code = String(p.code || p.name || '?').charAt(0).toUpperCase();
      if (own) out.push({ key: `p:${p.name}`, label: p.name, cal: own, prefix: '' });
      else if (famCal) out.push({ key: `p:${p.name}`, label: p.name, cal: famCal, prefix: `${code}: ` });
    }
    return out;
  }

  /** Welches Ziel passt zu einem vorhandenen Termin. */
  _targetOf(e) {
    const c = this._config;
    const t = this._targets();
    const { codes } = parsePrefix(e.raw || e.title, knownCodes(this._config.people));
    if (codes.length === 1) {
      const p = c.people.find((x) => String(x.code || x.name || '?').charAt(0).toUpperCase() === codes[0]);
      const hit = p && t.find((x) => x.key === `p:${p.name}` && x.cal === e.source);
      if (hit) return hit;
    }
    return t.find((x) => x.cal === e.source && !x.prefix) || { key: 'src', label: this._calName(e.source), cal: e.source, prefix: codes.length ? `${codes.join(', ')}: ` : '' };
  }

  /** Bildschirmtastatur: an für Touch (keyboard: auto), immer (true) oder nie (false). */
  _kbWanted() {
    const m = this._config.keyboard;
    if (m === false || m === 'off') return false;
    if (m === true || m === 'on') return true;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    return !!(this._touch || coarse);
  }

  _kbFocus(el) {
    if (!el || el.tagName !== 'INPUT' || !this._el || !this._el.ov.contains(el)) return;
    if (['date', 'time', 'checkbox', 'radio'].includes(el.type)) return this._kbHide();
    if (!this._kbWanted()) return;
    this._kbIn = el;
    el.setAttribute('inputmode', 'none');
    this._el.ov.classList.add('kb');
    this._kbDraw();
    setTimeout(() => el.scrollIntoView && el.scrollIntoView({ block: 'nearest' }), 20);
  }

  _kbHide() {
    this._kbIn = null;
    if (!this._el || !this._el.kbd) return;
    this._el.kbd.hidden = true;
    this._el.ov.classList.remove('kb');
  }

  _kbDraw() {
    const kbd = this._el.kbd;
    const shift = !!this._kbShift;
    const rows = this._kbNum
      ? [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['-', '/', ':', ';', '(', ')', '€', '&', '@', '"'], ['.', ',', '?', '!', "'", '+', '=', '%', '#']]
      : [['q', 'w', 'e', 'r', 't', 'z', 'u', 'i', 'o', 'p', 'ü'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ö', 'ä'], ['y', 'x', 'c', 'v', 'b', 'n', 'm', 'ß', '-']];
    const key = (c) => {
      const v = shift && c !== 'ß' ? c.toUpperCase() : c;
      return `<button type="button" data-key="${esc(v)}">${esc(v)}</button>`;
    };
    const r3 = this._kbNum ? rows[2].map(key).join('') : `<button type="button" class="w${shift ? ' on' : ''}" data-kc="shift" aria-label="Großbuchstaben">⇧</button>${rows[2].map(key).join('')}`;
    kbd.innerHTML = `<div class="kr">${rows[0].map(key).join('')}</div><div class="kr">${rows[1].map(key).join('')}</div>
      <div class="kr">${r3}<button type="button" class="w" data-kc="back" aria-label="Löschen">⌫</button></div>
      <div class="kr"><button type="button" class="w" data-kc="num">${this._kbNum ? 'ABC' : '123'}</button><button type="button" data-key=",">,</button><button type="button" class="sp2" data-key=" ">Leerzeichen</button><button type="button" data-key=".">.</button><button type="button" class="w" data-kc="hide" aria-label="Tastatur ausblenden">⌄</button><button type="button" class="w ok" data-kc="enter">${this._kbNext() ? 'Weiter' : this._el.ov.querySelector('.btn.pri') ? 'Speichern' : 'Fertig'}</button></div>`;
    kbd.hidden = false;
  }

  /** Nächstes Textfeld im Fenster oder null. */
  _kbNext() {
    const el = this._kbIn;
    if (!el || !this._el) return null;
    const all = [...this._el.ov.querySelectorAll('input.fld')].filter((x) => !['date', 'time'].includes(x.type) && x.offsetParent !== null);
    return all[all.indexOf(el) + 1] || null;
  }

  _kbPress(ev) {
    const b = ev.target.closest('button');
    ev.preventDefault(); // Fokus bleibt im Textfeld
    const el = this._kbIn;
    if (!b || !el) return;
    const kc = b.dataset.kc;
    const v = el.value;
    const a = el.selectionStart == null ? v.length : el.selectionStart;
    const z = el.selectionEnd == null ? v.length : el.selectionEnd;
    const put = (nv, pos) => {
      el.value = nv;
      try { el.setSelectionRange(pos, pos); } catch (e) { /* Feldtyp ohne Auswahl */ }
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (b.dataset.key != null) {
      let ch = b.dataset.key;
      const auto = !this._kbShift && !this._kbNum && a === 0 && z === 0 && v === '' && ch.length === 1 && /[a-zäöü]/.test(ch);
      if (auto) ch = ch.toUpperCase(); // erster Buchstabe groß
      put(v.slice(0, a) + ch + v.slice(z), a + ch.length);
      if (this._kbShift) { this._kbShift = false; this._kbDraw(); }
    } else if (kc === 'back') {
      if (a !== z) put(v.slice(0, a) + v.slice(z), a);
      else if (a > 0) put(v.slice(0, a - 1) + v.slice(a), a - 1);
    } else if (kc === 'shift') { this._kbShift = !this._kbShift; this._kbDraw(); }
    else if (kc === 'num') { this._kbNum = !this._kbNum; this._kbShift = false; this._kbDraw(); }
    else if (kc === 'hide') { el.blur(); this._kbHide(); }
    else if (kc === 'enter') {
      const next = this._kbNext();
      const pri = this._el.ov.querySelector('.btn.pri');
      if (next) next.focus();
      else {
        el.blur();
        this._kbHide();
        if (pri) pri.click();
      }
    }
  }

  _openDlg(state) {
    this._dlg = { err: '', ...state };
    this._renderDlg();
  }

  _closeDlg() {
    this._dlg = null;
    if (this._el) {
      this._el.ov.hidden = true;
      this._el.ov.innerHTML = '';
    }
    this._kbHide();
  }

  _newAt(ev, el) {
    const col = Number(el.dataset.new);
    const g = this._grid;
    const p = this._config.people[col];
    if (!g || !p) return;
    const rect = el.getBoundingClientRect();
    const k = this._k || 1;
    const hours = g.h0 + (ev.clientY - rect.top) / k / g.px;
    const start = g.d + Math.round((hours * 60) / 30) * 30 * MIN;
    const t = this._targets().find((x) => x.key === `p:${p.name}`) || this._targets()[0];
    if (!t) return;
    this._openDlg({ mode: 'edit', isNew: true, form: { title: '', target: t.key, day: start, from: start, to: start + 60 * MIN, allDay: false, rrule: '', location: '', description: '' } });
  }

  _renderDlg() {
    const s = this._dlg;
    const ov = this._el && this._el.ov;
    if (!ov) return;
    if (!s) return this._closeDlg();
    ov.hidden = false;
    let h = '';
    if (s.mode === 'view') h = this._dlgView(s.ev);
    else if (s.mode === 'edit') h = this._dlgEdit(s);
    else if (s.mode === 'delete') h = this._dlgDelete(s.ev);
    else if (s.mode === 'task') h = this._dlgTask(s);
    this._kbHide();
    ov.innerHTML = h;
    const f = ov.querySelector('[autofocus]');
    if (f) setTimeout(() => f.focus(), 30);
  }

  _dlgView(e) {
    const now = Date.now();
    const d = dayStart(e.start);
    const dt = new Date(e.start);
    const endDay = new Date(e.end - 1);
    const multi = dayStart(e.end - 1) !== d;
    const when = e.allDay && !e.timed
      ? multi
        ? `${WD[dt.getDay()]} ${dt.getDate()}.${dt.getMonth() + 1}. – ${WD[endDay.getDay()]} ${endDay.getDate()}.${endDay.getMonth() + 1}.`
        : `${WDL[dt.getDay()]} ${dt.getDate()}. ${MON[dt.getMonth()]} · ganztägig`
      : `${WD[dt.getDay()]} ${dt.getDate()}.${dt.getMonth() + 1}. · ${hm(e.start)}–${multi ? `${WD[endDay.getDay()]} ` : ''}${hm(e.end)}`;
    const rel = e.start > now ? inDays(e.start, now) : e.end > now ? 'läuft gerade' : 'vorbei';
    const title = e.merged ? e.group || e.who : e.title;
    const rows = [];
    rows.push(['Wann', `${esc(when)}${e.rrule ? `<small>${esc(repeatText(e.rrule))}</small>` : ''}`]);
    if (e.merged) rows.push(['Stunden', e.parts.map((x) => `${hm(x.start)}–${hm(x.end)} ${esc(x.title)}`).join('<br>')]);
    if (e.location) rows.push(['Wo', esc(e.location)]);
    if (e.who) rows.push(['Wer', esc(e.who)]);
    if (e.description) rows.push(['Notiz', `<div class="note">${esc(e.description)}</div>`]);
    if (e.source) rows.push(['Kalender', esc(this._calName(e.source))]);
    const canEdit = !e.merged && !e.timed && e.uid && this._canWrite(e.source, FEAT_UPDATE);
    const canDel = !e.merged && e.uid && this._canWrite(e.source, FEAT_DELETE);
    return `<div class="dlg" role="dialog" aria-modal="true"><div class="dtop"><div class="badge">${svg(e.group ? I.school : I.cal)}</div><div style="min-width:0"><div class="dt">${esc(title)}</div><div class="ds">${esc([e.who, when, rel].filter(Boolean).join(' · '))}</div></div><button class="x" data-act="close" aria-label="Schließen">✕</button></div>
      <div class="dbody">${rows.map(([k, v]) => `<div class="fr"><div class="k">${k}</div><div style="min-width:0">${v}</div></div>`).join('')}</div>
      <div class="btns">${canDel ? '<button class="btn del" data-act="askdel">Löschen</button>' : ''}<div class="sp"></div>${canEdit ? '<button class="btn" data-act="edit">Bearbeiten</button>' : ''}<button class="btn pri" data-act="close">Schließen</button></div></div>`;
  }

  _dlgEdit(s) {
    const f = s.form;
    const targets = this._targets();
    if (!targets.find((t) => t.key === f.target) && s.cur) targets.unshift(s.cur);
    const seg = (name, list, val, dis) => `<div class="seg" data-name="${name}">${list.map(([v, l]) => `<button type="button" data-seg="${name}" data-v="${esc(v)}" class="${v === val ? 'on' : ''}"${dis ? ' disabled' : ''}>${esc(l)}</button>`).join('')}</div>`;
    const tm = (t) => `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}`;
    const recurring = !s.isNew && !!(s.ev && (s.ev.rrule || s.ev.recurrence_id));
    return `<div class="dlg${f.allDay ? ' allday' : ''}" role="dialog" aria-modal="true" id="form"><div class="dtop"><div class="badge">${svg(I.cal)}</div><div><div class="dt">${s.isNew ? 'Neuer Termin' : 'Termin bearbeiten'}</div><div class="ds">${s.isNew ? 'wird im Kalender gespeichert' : esc(this._calName(s.ev.source))}${recurring ? ' · nur dieser Termin der Serie' : ''}</div></div><button class="x" data-act="close" aria-label="Schließen">✕</button></div>
      <div class="fl" style="margin-top:18px">Titel</div><input class="fld" id="f-title" value="${esc(f.title)}" placeholder="z. B. Zahnarzt" autofocus>
      <div class="fl">Für wen</div>${seg('target', targets.map((t) => [t.key, t.label]), f.target)}
      <div class="g3"><div><div class="fl">Tag</div><input class="fld" type="date" id="f-day" value="${isoDay(f.day)}"></div><div class="times"><div class="fl">Von</div><input class="fld" type="time" id="f-from" value="${tm(f.from)}"></div><div class="times"><div class="fl">Bis</div><input class="fld" type="time" id="f-to" value="${tm(f.to)}"></div></div>
      <button type="button" class="tgl" data-act="allday"><i></i>Ganztägig</button>
      ${s.isNew ? `<div class="fl">Wiederholen</div>${seg('rrule', REPEAT, f.rrule)}` : ''}
      <div class="g2"><div><div class="fl">Ort</div><input class="fld" id="f-loc" value="${esc(f.location)}"></div><div><div class="fl">Notiz</div><input class="fld" id="f-desc" value="${esc(f.description)}"></div></div>
      <div class="btns">${!s.isNew && this._canWrite(s.ev.source, FEAT_DELETE) ? '<button class="btn del" data-act="askdel">Löschen</button>' : ''}<span class="err">${esc(s.err)}</span><div class="sp"></div><button class="btn" data-act="${s.isNew ? 'close' : 'back'}">Abbrechen</button><button class="btn pri" data-act="save">Speichern</button></div></div>`;
  }

  _dlgDelete(e) {
    const rec = !!(e.rrule || e.recurrence_id);
    return `<div class="dlg small" role="dialog" aria-modal="true"><div class="dtop"><div class="badge" style="color:var(--bad);background:color-mix(in srgb,var(--bad) 14%,transparent)">${svg(I.alert)}</div><div><div class="dt">Termin löschen?</div><div class="ds">${esc(e.title)} · ${WD[new Date(e.start).getDay()]} ${new Date(e.start).getDate()}.${new Date(e.start).getMonth() + 1}.${rec ? ' · nur dieser Termin der Serie' : ''}</div></div></div>
      <div class="btns"><span class="err">${esc(this._dlg.err)}</span><div class="sp"></div><button class="btn" data-act="back">Abbrechen</button><button class="btn del" data-act="del">Löschen</button></div></div>`;
  }

  _dlgTask(s) {
    const seg = (list, val) => `<div class="seg" data-name="due">${list.map(([v, l]) => `<button type="button" data-seg="due" data-v="${v}" class="${v === val ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const name = s.shop ? 'Einkaufsliste' : this._calName(s.entity);
    return `<div class="dlg small" role="dialog" aria-modal="true" id="form"><div class="dtop"><div class="badge">${svg(s.shop ? I.cart : I.bag)}</div><div><div class="dt">${s.shop ? 'Neuer Artikel' : 'Neue Aufgabe'}</div><div class="ds">${esc(name)}</div></div><button class="x" data-act="close" aria-label="Schließen">✕</button></div>
      <div class="fl" style="margin-top:18px">${s.shop ? 'Artikel' : 'Aufgabe'}</div><input class="fld" id="f-task" placeholder="${s.shop ? 'z. B. Milch' : 'z. B. Geschenke einpacken'}" autofocus>
      ${s.shop ? '' : `<div class="fl">Fällig</div>${seg([['', 'Ohne Datum'], ['0', 'Heute'], ['1', 'Morgen']], s.due || '')}`}
      <div class="btns"><span class="err">${esc(s.err)}</span><div class="sp"></div><button class="btn" data-act="close">Abbrechen</button><button class="btn pri" data-act="addtask">Speichern</button></div></div>`;
  }

  /** Auswahlknöpfe im Formular umschalten, ohne die Eingaben neu zu zeichnen. */
  _seg(btn) {
    const box = btn.parentElement;
    box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    if (this._dlg && btn.dataset.seg === 'due') this._dlg.due = btn.dataset.v;
  }

  _readForm() {
    const ov = this._el.ov;
    const val = (id) => (ov.querySelector(`#${id}`) || {}).value || '';
    const segv = (name) => {
      const b = ov.querySelector(`.seg[data-name="${name}"] button.on`);
      return b ? b.dataset.v : '';
    };
    const allDay = ov.querySelector('#form').classList.contains('allday');
    const dayStr = val('f-day');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayStr);
    const day = m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN;
    const at = (s) => {
      const x = /^(\d{1,2}):(\d{2})/.exec(s);
      return x ? day + (+x[1] * 60 + +x[2]) * MIN : NaN;
    };
    let from = at(val('f-from'));
    let to = at(val('f-to'));
    if (Number.isFinite(from) && Number.isFinite(to) && to <= from) to = addDays(to, 1); // über Mitternacht
    return { title: val('f-title').trim(), target: segv('target'), rrule: segv('rrule'), allDay, day, from, to, location: val('f-loc').trim(), description: val('f-desc').trim() };
  }

  async _act(act) {
    const s = this._dlg;
    if (act === 'close') return this._closeDlg();
    if (!s) return;
    if (act === 'edit' && s.ev) {
      const e = s.ev;
      const cur = this._targetOf(e);
      const { title } = parsePrefix(e.raw || e.title, knownCodes(this._config.people));
      return this._openDlg({ mode: 'edit', ev: e, cur, form: { title: cur.prefix ? title : e.raw || e.title, target: cur.key, day: dayStart(e.start), from: e.start, to: e.allDay ? e.start + 60 * MIN : e.end, allDay: e.allDay, rrule: '', location: e.location || '', description: e.description || '' } });
    }
    if (act === 'back') return this._openDlg({ mode: 'view', ev: s.ev });
    if (act === 'askdel') return this._openDlg({ mode: 'delete', ev: s.ev });
    if (act === 'allday') return this._el.ov.querySelector('#form').classList.toggle('allday');
    if (act === 'del') return this._delete(s.ev);
    if (act === 'save') return this._save();
    if (act === 'addtask') return this._addTask();
  }

  _fail(e) {
    this._dlg.err = (e && (e.message || e.code)) || 'Hat nicht geklappt';
    const box = this._el.ov.querySelector('.err');
    if (box) box.textContent = this._dlg.err;
  }

  async _save() {
    const s = this._dlg;
    const f = this._readForm();
    if (!f.title) return this._fail({ message: 'Bitte einen Titel eingeben' });
    if (!Number.isFinite(f.day) || (!f.allDay && (!Number.isFinite(f.from) || !Number.isFinite(f.to)))) return this._fail({ message: 'Bitte Tag und Uhrzeit prüfen' });
    const t = this._targets().find((x) => x.key === f.target) || s.cur;
    if (!t) return this._fail({ message: 'Kein beschreibbarer Kalender' });
    const event = {
      summary: `${t.prefix}${f.title}`,
      dtstart: f.allDay ? isoDay(f.day) : isoLocal(f.from),
      dtend: f.allDay ? isoDay(addDays(f.day, 1)) : isoLocal(f.to),
    };
    if (f.location) event.location = f.location;
    if (f.description) event.description = f.description;
    const h = this._hass;
    try {
      if (s.isNew) {
        if (f.rrule) event.rrule = f.rrule;
        await h.callWS({ type: 'calendar/event/create', entity_id: t.cal, event });
      } else if (t.cal === s.ev.source) {
        if (!f.location && s.ev.location) event.location = '';
        if (!f.description && s.ev.description) event.description = '';
        const msg = { type: 'calendar/event/update', entity_id: t.cal, uid: s.ev.uid, event };
        if (s.ev.recurrence_id) msg.recurrence_id = s.ev.recurrence_id;
        await h.callWS(msg);
      } else {
        // anderer Kalender: dort neu anlegen, hier löschen
        await h.callWS({ type: 'calendar/event/create', entity_id: t.cal, event });
        const msg = { type: 'calendar/event/delete', entity_id: s.ev.source, uid: s.ev.uid };
        if (s.ev.recurrence_id) msg.recurrence_id = s.ev.recurrence_id;
        await h.callWS(msg);
      }
    } catch (e) {
      return this._fail(e);
    }
    this._closeDlg();
    this._fetch(true);
  }

  async _delete(e) {
    try {
      const msg = { type: 'calendar/event/delete', entity_id: e.source, uid: e.uid };
      if (e.recurrence_id) msg.recurrence_id = e.recurrence_id;
      await this._hass.callWS(msg);
    } catch (err) {
      return this._fail(err);
    }
    this._closeDlg();
    this._fetch(true);
  }

  async _addTask() {
    const s = this._dlg;
    const ov = this._el.ov;
    const text = ((ov.querySelector('#f-task') || {}).value || '').trim();
    if (!text) return this._fail({ message: 'Bitte etwas eingeben' });
    const data = { item: text };
    if (!s.shop && s.due) data.due_date = isoDay(addDays(dayStart(Date.now()), Number(s.due)));
    try {
      await this._hass.callService('todo', 'add_item', data, { entity_id: s.entity });
    } catch (e) {
      return this._fail(e);
    }
    this._closeDlg();
    this._fetchTodos([s.entity]);
  }

  static getStubConfig() {
    return { theme: 'auto', family: { calendars: [] }, groups: [], people: [] };
  }
}

if (!customElements.get('ha-cal-card')) {
  customElements.define('ha-cal-card', HaCalCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'ha-cal-card',
    name: 'ha-cal-card',
    description: 'Familienkalender fürs Wall Panel: Jetzt mit Losfahren und Mitnehmen, Tag mit den Personen nebeneinander, Woche, Monat und Aufgaben.',
  });
  console.info(`%c ha-cal-card ${VERSION} `, 'background:#F2B544;color:#16202A;border-radius:3px');
}

})();
