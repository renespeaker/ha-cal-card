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
  return {
    title: String(raw.summary || raw.message || '').trim() || 'Termin',
    start,
    end,
    allDay,
    location: raw.location || '',
    source: source || '',
    uid: raw.uid || '',
  };
}

const PREFIX = /^\s*([A-ZÄÖÜ](?:\s*[,&+/]\s*[A-ZÄÖÜ])*)\s*:\s*(.+)$/;

/** „B, R: House Keeping“ → Kürzel [B, R] und Titel „House Keeping“. Nur einzelne Großbuchstaben zählen als Kürzel. */
export function parsePrefix(title) {
  const m = PREFIX.exec(title || '');
  if (!m) return { codes: [], title: title || '' };
  return { codes: m[1].split(/[,&+/]/).map((x) => x.trim()).filter(Boolean), title: m[2].trim() };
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
  const family = [];
  for (const e of get(cfg.family && cfg.family.calendars)) {
    const { codes, title } = parsePrefix(e.title);
    const who = codes.flatMap((c) => byCode[c] || []);
    if (famHide(title)) continue;
    if (who.length) for (const p of who) p.events.push({ ...e, title, shared: who.length > 1 ? who.map((x) => x.name) : null });
    else family.push(e);
  }
  for (const p of people) {
    const hide = hider(p.hide);
    for (const e of get(p.calendars)) {
      const { title } = parsePrefix(e.title);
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
    out.push({ title: e.title, kind: barKind(e.title), from, to, endsLater: e.end > last, until: e.end, startedEarlier: e.start < dayList[0] });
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
export function mergeDay(list) {
  const timed = list.filter((e) => !e.allDay);
  const all = list.filter((e) => e.allDay);
  if (timed.length < 2) return list;
  const start = Math.min(...timed.map((e) => e.start));
  const end = Math.max(...timed.map((e) => e.end));
  const titles = [];
  for (const e of timed) if (!titles.includes(e.title)) titles.push(e.title);
  return [...all, { title: titles.join(' · '), start, end, allDay: false, merged: timed.length, parts: timed }];
}

const pad = (n) => String(n).padStart(2, '0');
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
