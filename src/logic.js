// Reine Logik der Kalender-Karte, ohne DOM: lässt sich mit node --test prüfen.

export const DAY = 86400000;

/** Mitternacht (Ortszeit) des Tages von t. */
export function dayStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** n Tage ab dem Tag von t, jeweils Mitternacht (Ortszeit, auch über die Zeitumstellung). */
export function days(t, n) {
  const out = [];
  const d = new Date(dayStart(t));
  for (let i = 0; i < n; i++) {
    out.push(d.getTime());
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function addDays(t, n) {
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
export function normEvent(raw, source) {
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
export function parsePrefix(title, known) {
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
export function knownCodes(people) {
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
export function hider(list) {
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
export function dedupe(list) {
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
export function assign(cfg, byCal) {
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
export function onDay(list, d) {
  const end = addDays(d, 1);
  return list.filter((e) => e.start < end && e.end > d);
}

/**
 * Ganztägige Termine über mehrere Tage werden zu Bändern.
 * Liefert { bars: [{title, kind, from, to, cont}], rest } – from/to sind Spaltennummern (inklusive).
 */
export function bars(list, dayList) {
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
export function barKind(title) {
  const t = (title || '').toLowerCase();
  if (/geschlossen|schließt|schliesst|fällt aus|faellt aus|ausfall|streik/.test(t)) return 'warn';
  if (/ferien|feiertag|frei\b|urlaub/.test(t)) return 'good';
  return '';
}

/** Mehrere Stunden eines Bereichs (z. B. Schulstunden) zu einem Block „8:00–14:00“ zusammenfassen. */
export function mergeDay(list, only) {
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
export const mergeable = (e, merge) => !!merge && !e.allDay && (!Array.isArray(merge) || merge.includes(e.source));

export const pad = (n) => String(n).padStart(2, '0');
export const hm = (t) => {
  const d = new Date(t);
  return `${d.getHours()}:${pad(d.getMinutes())}`;
};

/** Zeit für ein Kärtchen: „ganzt.“, „16:30“ oder „8:00–14:00“; mehrtägige zeitliche Termine: „bis 9:00“ / „ab 22:00“. */
export function timeLabel(e, d, range = false) {
  if (e.allDay) return 'ganzt.';
  const end = addDays(d, 1);
  if (e.start < d && e.end > end) return 'ganzt.';
  if (e.start < d) return `bis ${hm(e.end)}`;
  if (range || e.merged) return e.end > e.start && e.end <= end ? `${hm(e.start)}–${hm(e.end)}` : hm(e.start);
  return hm(e.start);
}

/** Überlappende Termine einer Spalte nebeneinander legen: col/cols je Termin. */
export function pack(list) {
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

export const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
export const WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
export const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** ISO-Kalenderwoche. */
export function isoWeek(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - w1) / DAY - 3 + ((w1.getDay() + 6) % 7)) / 7);
}

/** „20.–26. Dezember“ oder „29. Dezember – 4. Januar“. */
export function rangeLabel(a, b) {
  const x = new Date(a);
  const y = new Date(b);
  if (x.getMonth() === y.getMonth()) return `${x.getDate()}.–${y.getDate()}. ${MON[y.getMonth()]}`;
  return `${x.getDate()}. ${MON[x.getMonth()]} – ${y.getDate()}. ${MON[y.getMonth()]}`;
}

/** „Kita geschlossen – Weihnachten“ → „Kita geschlossen“, „Weihnachtsferien (Schule …)“ → „Weihnachtsferien“. */
export const shortTitle = (t) => String(t || '').split(/\s[–—-]\s|\s*\(/)[0].trim();

/** Kurzer Text unter der Überschrift: Anzahl Termine und was in der Woche beginnt. */
export function weekSummary(model, dayList, extra = []) {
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
export function todayList(model, now) {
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
export function personStatus(st) {
  if (!st) return '';
  const s = st.state;
  if (s === 'home') return 'zuhause';
  if (s === 'not_home') return 'unterwegs';
  if (s === 'unknown' || s === 'unavailable') return '';
  return s;
}

// ---------- Morgen-Überblick: losfahren, mitnehmen, bringen & abholen, morgen ----------

/** „Stichwort => Wert“-Regeln aus einer Textliste; Zeilen ohne „=>“ fallen weg. */
export function parseRules(list) {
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
export const mentions = (text, key) => fold(text).includes(fold(key));

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Ganzes Wort, ohne Groß/klein: „bringen“ zählt nicht in „rausbringen“. */
export function hasWord(text, words) {
  const list = (words || []).map((w) => String(w).trim()).filter(Boolean);
  if (!text || !list.length) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${list.map(escRe).join('|')})($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

/**
 * Wann losfahren: die erste Regel aus travel_times, deren Stichwort im Titel oder Ort steht,
 * liefert die Fahrzeit – als Sensor (Waze …) über minutesOf oder als feste Minutenzahl.
 */
export function departure(e, rules, minutesOf, buffer = 0) {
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
export function rainy(f) {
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
export function bringList(list, rules, { now, rain = false, rainItems = [] }) {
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

export const RIDE_WORDS = ['abholen', 'abholung', 'holen', 'holt', 'bringen', 'bringt', 'hinbringen', 'fahrdienst', 'fahrt'];
export const PICKUP_WORDS = ['abholen', 'abholung', 'holen', 'holt'];

/** Die nächsten n Werktage (Mo–Fr) ab heute, am Wochenende ab Montag. */
export function schoolDays(t, n = 5) {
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
export function runDays(child, school, rides, dayList, drivers) {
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
export function clockMin(v, dflt) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v === undefined || v === null ? '' : v).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return dflt;
  return +m[1] * 60 + +m[2];
}

/**
 * Konflikte an einem Tag: dieselbe Person doppelt gebucht, und Zeiten, in denen alle Fahrer
 * gleichzeitig weg sind. people: [{ name, events }]   drivers: Namen
 */
export function conflicts(people, d, drivers) {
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
export const SOON_WORDS = ['ferien', 'urlaub', 'geburtstag', 'feiertag', 'ausflug', 'reise', 'besuch'];

/** Kommende Termine mit einem der Wörter (oder aus extra), jeweils einmal, die nächsten n. */
export function soonList(list, now, words, n = 5, horizon = 60) {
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
export function inDays(t, now) {
  const n = Math.round((dayStart(t) - dayStart(now)) / DAY);
  return n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;
}

/** Offene Aufgaben einer todo-Liste in Gruppen: Überfällig, Heute, Demnächst, Ohne Datum. */
export function taskGroups(items, now) {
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
export function monthGrid(year, month) {
  const first = new Date(year, month, 1);
  const start = addDays(first.getTime(), -((first.getDay() + 6) % 7));
  const last = new Date(year, month + 1, 0);
  const end = addDays(last.getTime(), 7 - (((last.getDay() + 6) % 7) + 1));
  const weeks = Math.round(((end - start) / DAY + 1) / 7);
  return Array.from({ length: weeks }, (_, w) => days(addDays(start, w * 7), 7));
}
