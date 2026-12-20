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
function parsePrefix(title) {
  const m = PREFIX.exec(title || '');
  if (!m) return { codes: [], title: title || '' };
  return { codes: m[1].split(/[,&+/]/).map((x) => x.trim()).filter(Boolean), title: m[2].trim() };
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
function barKind(title) {
  const t = (title || '').toLowerCase();
  if (/geschlossen|schließt|schliesst|fällt aus|faellt aus|ausfall|streik/.test(t)) return 'warn';
  if (/ferien|feiertag|frei\b|urlaub/.test(t)) return 'good';
  return '';
}

/** Mehrere Stunden eines Bereichs (z. B. Schulstunden) zu einem Block „8:00–14:00“ zusammenfassen. */
function mergeDay(list) {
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


const VERSION = '0.1.0';
const DESIGN_W = 1280;
const DESIGN_H = 1024;
const MIN = 60000;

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
  week: 'M3 5h18v2H3zm0 6h18v2H3zm0 6h18v2H3z',
  people: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z',
  pin: 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
};
// Wetter: grau, nur Regen in Blau (Design-System)
const W = {
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM3.5 4.9l1.4-1.4L7 5.6 5.6 7zM17 18.4l1.4-1.4 2.1 2.1-1.4 1.4zM1 11h3v2H1zm19 0h3v2h-3zM3.5 19.1 5.6 17 7 18.4l-2.1 2.1zM17 5.6l2.1-2.1 1.4 1.4L18.4 7z',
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
h2{margin:0;font-size:11.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ic{width:20px;height:20px;fill:currentColor;flex:none}
.num{font-variant-numeric:tabular-nums}
button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;background:none;border:0;padding:0;text-align:left}

/* Kopf */
.head{display:flex;align-items:center;gap:18px;padding:18px 18px 18px 24px;box-shadow:inset 0 0 0 3px color-mix(in srgb,var(--accent) 70%,transparent)}
.badge{width:64px;height:64px;border-radius:16px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--accent) 22%,transparent);color:var(--acc-t)}
.badge .ic{width:38px;height:38px}
.ttl{font-size:30px;font-weight:800;letter-spacing:-.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{font-size:14px;color:var(--muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.htxt{min-width:0;flex:1}
.today{width:430px;flex:none;background:var(--inner);border-radius:10px;padding:8px 12px;height:76px;overflow:hidden}
.today h2{font-size:11px}
.trow{display:flex;gap:6px;margin-top:6px;overflow:hidden}
.tchip{background:var(--card);border-radius:8px;padding:5px 9px;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;min-width:0}
.tchip b{font-weight:800;margin-right:4px}
.tchip i{font-style:normal;color:var(--muted)}
.tnone{font-size:13px;color:var(--muted);margin-top:10px}
.dpick{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:6px}
.dpick button{background:var(--card);border-radius:8px;height:40px;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:var(--muted);line-height:1.1}
.dpick button b{font-size:15px;color:var(--text)}
.dpick button.on{box-shadow:inset 0 0 0 2px var(--accent)}
.sw{display:flex;flex-direction:column;gap:4px;flex:none}
.sw button{height:36px;width:118px;border-radius:10px;border:1.5px solid var(--border);display:flex;align-items:center;gap:8px;padding:0 10px;font-size:13px;font-weight:700;color:var(--muted)}
.sw button .ic{width:17px;height:17px}
.sw button.on{background:var(--text);border-color:var(--text);color:var(--card)}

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
.feast{font-size:10.5px;font-weight:700;color:var(--acc-t);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.trash{display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;color:var(--muted);background:var(--inner);border-radius:10px;padding:1px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.trash .ic{width:11px;height:11px}
.corner{border-bottom:1px solid var(--line)}
.lab{border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px;padding:0 10px;font-weight:700;font-size:13.5px;min-width:0}
.lab>div:last-child{min-width:0;overflow:hidden}
.lab small{display:block;font-size:11px;color:var(--muted);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.av{width:30px;height:30px;border-radius:50%;background:var(--inner);display:grid;place-items:center;font-size:12px;font-weight:800;color:var(--muted);flex:none}
.av .ic{width:17px;height:17px}
.cell{border-bottom:1px solid var(--line);border-left:1px solid var(--line);padding:6px;display:flex;flex-direction:column;gap:4px;min-height:0;min-width:0;overflow:hidden}
.last{border-bottom:0}
.ev{background:var(--inner);border-radius:7px;padding:4px 7px;font-size:12px;line-height:1.25;display:flex;gap:6px;align-items:baseline;white-space:nowrap;min-width:0;flex:none}
.ev b{font-size:11.5px;font-weight:700;color:var(--muted);flex:none}
.ev span{font-weight:600;overflow:hidden;text-overflow:ellipsis;min-width:0}
.more{font-size:11.5px;font-weight:700;color:var(--muted);padding:0 7px}
.bar{height:24px;border-radius:7px;display:flex;align-items:center;padding:0 10px;font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;z-index:2;align-self:start;margin:0 6px;min-width:0;
  background:color-mix(in srgb,var(--muted) 16%,transparent)}
.bar span{overflow:hidden;text-overflow:ellipsis}
.bar.good{background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)}
.bar.warn{background:color-mix(in srgb,var(--warn) 20%,transparent);color:var(--warn)}

/* Personen */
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
.blk b{display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.blk small{display:block;font-size:12px;color:var(--muted);font-weight:600;line-height:1.35}
.blk .t{font-size:11.5px;color:var(--muted);font-weight:700;white-space:nowrap}
.blk.one{display:flex;gap:6px;align-items:baseline;white-space:nowrap}
.blk.one b{display:inline;font-size:13px}
.blk.grp{border-left-color:var(--text)}
.blk.fam{background:color-mix(in srgb,var(--muted) 14%,var(--card));border-left-color:var(--muted);z-index:1}
.now{position:absolute;left:58px;right:0;height:0;border-top:2px solid var(--bad);z-index:5}
.now::before{content:"";position:absolute;left:-5px;top:-6px;width:10px;height:10px;border-radius:50%;background:var(--bad)}
.free{position:absolute;left:0;right:0;top:45%;text-align:center;color:var(--muted);opacity:.6;font-size:13px;font-weight:600}
.msg{grid-column:1 / -1;display:grid;place-items:center;color:var(--muted);font-size:15px;padding:40px;text-align:center}
`;

const ICONS = { school: I.school, schule: I.school, kita: I.kita, kindergarten: I.kita, family: I.family, familie: I.family, work: I.work, arbeit: I.work, sport: I.sport };
const avatar = (icon, name) => {
  const p = icon && (ICONS[String(icon).toLowerCase()] || (/^M[\d.\s]/.test(icon) ? icon : null));
  return `<div class="av">${p ? svg(p) : esc(String(name || '?').charAt(0).toUpperCase())}</div>`;
};

class HaCalCard extends HTMLElement {
  setConfig(config) {
    if (!config) throw new Error('ha-cal-card: Konfiguration fehlt');
    for (const k of ['groups', 'people', 'waste_calendars', 'holiday_calendars']) {
      if (config[k] !== undefined && !Array.isArray(config[k])) throw new Error(`ha-cal-card: "${k}" muss eine Liste sein`);
    }
    if (config.family !== undefined && (typeof config.family !== 'object' || Array.isArray(config.family))) throw new Error('ha-cal-card: "family" muss eine Zuordnung sein');
    const arr = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
    const c = { theme: 'light', days: 7, view: 'week', day_start: 7, day_end: 21, reset_after: 120, ...config };
    c.family = c.family ? { name: 'Familie', icon: 'family', ...c.family, calendars: arr(c.family.calendars || c.family.calendar) } : null;
    c.groups = (c.groups || []).map((g) => ({ ...g, calendars: arr(g.calendars || g.calendar) }));
    c.people = (c.people || []).map((p) => ({ ...p, calendars: arr(p.calendars || p.calendar) }));
    c.waste_calendars = arr(c.waste_calendars);
    c.holiday_calendars = arr(c.holiday_calendars);
    c.days = Math.max(3, Math.min(10, Number(c.days) || 7));
    this._config = c;
    this._view = c.view === 'people' ? 'people' : 'week';
    this._day = 0;
    this._teardown();
    this._started = false;
    if (this._hass && this.isConnected) this._start();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (this.isConnected && !this._started) this._start();
    if (old && this._config.weather && old.states[this._config.weather] !== hass.states[this._config.weather]) this._queue();
    if (!old) this._queue();
    const ps = this._config.people.map((p) => p.entity).filter(Boolean);
    if (old && ps.some((id) => old.states[id] !== hass.states[id])) this._queue();
    if (old && old.themes !== hass.themes) this._queue();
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

  _start() {
    this._started = true;
    const c = this._config;
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this.style.height = String(c.height || 'calc(100vh - var(--header-height, 56px))');
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="stage"><div class="card head" id="head"></div><div class="card" id="body" style="padding:0"></div></div>`;
    const root = this.shadowRoot;
    this._el = { stage: root.querySelector('.stage'), head: root.getElementById('head'), body: root.getElementById('body') };
    root.addEventListener('click', (ev) => this._onClick(ev));
    this._byCal = this._byCal || {};
    this._timers = [setInterval(() => this._queue(), MIN), setInterval(() => this._fetch(), 10 * MIN)];
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
    this._fit();
    this._fetch();
    this._subscribeWeather();
    this._queue();
  }

  /** Die Entwurfsfläche 1280 × 1024 als Ganzes auf die verfügbare Größe skalieren und mittig setzen. */
  _fit() {
    const stage = this._el && this._el.stage;
    if (!stage) return;
    const w = this.clientWidth;
    const h = this.clientHeight;
    if (!w || !h) return;
    const k = Math.min(w / DESIGN_W, h / DESIGN_H);
    stage.style.transform = `translate(${Math.max(0, (w - DESIGN_W * k) / 2)}px, ${Math.max(0, (h - DESIGN_H * k) / 2)}px) scale(${k})`;
  }

  _teardown() {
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

  /** Termine aller Kalender für die angezeigten Tage holen. */
  async _fetch() {
    const h = this._hass;
    if (!h || !h.callApi) return;
    const from = dayStart(Date.now());
    const to = addDays(from, this._config.days + 1);
    const q = `start=${encodeURIComponent(new Date(addDays(from, -1)).toISOString())}&end=${encodeURIComponent(new Date(to).toISOString())}`;
    const out = {};
    const errs = [];
    await Promise.all(
      this._calendars().map(async (id) => {
        try {
          const list = await h.callApi('GET', `calendars/${id}?${q}`);
          out[id] = (list || []).map((r) => normEvent(r, id)).filter(Boolean);
        } catch (e) {
          errs.push(id);
          out[id] = (this._byCal && this._byCal[id]) || [];
        }
      })
    );
    this._byCal = out;
    this._errors = errs;
    this._fetchedDay = from;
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

  _onClick(ev) {
    const t = ev.target.closest('[data-view],[data-day]');
    this._touched();
    if (!t) return;
    if (t.dataset.view) this._view = t.dataset.view;
    if (t.dataset.day !== undefined) {
      this._day = Number(t.dataset.day) || 0;
      this._view = 'people';
    }
    this._render();
  }

  /** Nach einer Weile ohne Berührung zurück zur Startansicht und zu heute. */
  _touched() {
    const s = Number(this._config.reset_after) || 0;
    if (this._idle) clearTimeout(this._idle);
    if (!s) return;
    this._idle = setTimeout(() => {
      this._view = this._config.view === 'people' ? 'people' : 'week';
      this._day = 0;
      this._render();
    }, s * 1000);
  }

  // ---------- Daten für die Anzeige ----------

  _model(now) {
    const c = this._config;
    return assign({ family: c.family, groups: c.groups, people: c.people }, this._byCal || {});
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

  // ---------- Zeichnen ----------

  _render() {
    const h = this._hass;
    const c = this._config;
    const e = this._el;
    if (!h || !e) return;
    const now = Date.now();
    if (this._fetchedDay && this._fetchedDay !== dayStart(now)) this._fetch();
    const dark = c.theme === 'dark' || (c.theme === 'auto' && h.themes && h.themes.darkMode);
    this.setAttribute('data-theme', dark ? 'dark' : 'light');
    const dayList = days(now, c.days);
    const model = this._model(now);
    if (this._day >= dayList.length) this._day = 0;
    if (this._view === 'people' && model.people.length) {
      e.head.innerHTML = this._headPeople(model, dayList, now);
      e.body.innerHTML = this._people(model, dayList, now);
    } else {
      e.head.innerHTML = this._headWeek(model, dayList, now);
      e.body.innerHTML = this._week(model, dayList, now);
    }
  }

  _switch() {
    const v = this._view;
    if (!this._config.people.length) return '';
    return `<div class="sw"><button data-view="week" class="${v === 'week' ? 'on' : ''}">${svg(I.week)}Woche</button><button data-view="people" class="${v === 'people' ? 'on' : ''}">${svg(I.people)}Personen</button></div>`;
  }

  _headWeek(model, dayList, now) {
    const extra = [];
    for (let i = 0; i < dayList.length; i++) {
      const w = this._dayInfo(dayList[i]).waste;
      if (w.length) {
        extra.push(`${w[0].split(/[\s(]/)[0]} ${i === 0 ? 'heute' : i === 1 ? 'morgen' : WD[new Date(dayList[i]).getDay()]}`);
        break;
      }
    }
    const sub = weekSummary(model, dayList, extra);
    const list = todayList(model, now);
    const d = new Date(now);
    const chips = list.length
      ? `<div class="trow num">${list.slice(0, 3).map((x) => `<div class="tchip"><b>${hm(x.start)}</b>${esc(x.title)}${x.who ? ` <i>· ${esc(x.who)}</i>` : ''}</div>`).join('')}</div>`
      : '<div class="tnone">Heute keine Termine mehr</div>';
    return `<div class="badge">${svg(I.cal)}</div>
      <div class="htxt"><div class="ttl">Woche · ${esc(rangeLabel(dayList[0], dayList[dayList.length - 1]))}</div><div class="sub">${esc(sub)}</div></div>
      <div class="today"><h2>Heute · ${WDL[d.getDay()]}</h2>${chips}</div>${this._switch()}`;
  }

  _week(model, dayList, now) {
    const c = this._config;
    const n = dayList.length;
    const today = dayStart(now);
    const lanes = [];
    if (c.family) lanes.push({ name: c.family.name, icon: c.family.icon, sub: c.family.sub || 'alle', events: model.family });
    for (const g of model.groups) lanes.push({ name: g.name, icon: g.icon || g.name, sub: g.person || g.sub || '', events: g.events, merge: !!g.merge });
    for (const p of model.people) lanes.push({ name: p.name, icon: p.icon, sub: p.sub || '', events: p.events });
    if (!lanes.length) return `<div class="msg">Noch keine Kalender eingetragen. Siehe README: family, groups und people.</div>`;
    const bodyH = DESIGN_H - 32 - 112 - 12 - 62;
    const laneH = bodyH / lanes.length;
    let html = `<div class="wk num" style="--n:${n};grid-template-rows:62px repeat(${lanes.length},minmax(0,1fr))"><div class="corner" style="grid-column:1;grid-row:1"></div>`;
    dayList.forEach((d, i) => {
      const dt = new Date(d);
      const info = this._dayInfo(d);
      const tag = info.holiday ? `<span class="feast">${esc(info.holiday)}</span>` : info.waste.length ? `<span class="trash">${svg(I.bin)}${esc(info.waste[0].split(/[\s(]/)[0])}</span>` : i === 1 || dt.getDay() === 1 ? `<small>KW ${isoWeek(d)}</small>` : i === 0 ? `<small>${MON[dt.getMonth()].slice(0, 3)}</small>` : '';
      const label = i === 0 ? `${WD[dt.getDay()]} · heute` : WD[dt.getDay()];
      html += `<button class="dh${d === today ? ' hl' : ''}" data-day="${i}" style="grid-column:${i + 2};grid-row:1"><div class="d"><span>${label}</span>${this._wx(info.wx)}</div><div class="n">${dt.getDate()} ${tag}</div></button>`;
    });
    lanes.forEach((l, r) => {
      const row = r + 2;
      const last = r === lanes.length - 1 ? ' last' : '';
      const b = bars(l.events, dayList);
      html += `<div class="lab${last}" style="grid-column:1;grid-row:${row}">${avatar(l.icon, l.name)}<div>${esc(l.name)}${l.sub ? `<small>${esc(l.sub)}</small>` : ''}</div></div>`;
      dayList.forEach((d, i) => {
        const over = b.bars.filter((x) => x.from <= i && x.to >= i);
        const top = over.length ? 6 + (Math.max(...over.map((x) => x.row)) + 1) * 28 : 6;
        const cap = Math.max(1, Math.floor((laneH - top - 6 + 4) / 26));
        let list = onDay(b.rest, d);
        if (l.merge) list = mergeDay(list);
        const shown = list.length > cap ? list.slice(0, cap - 1) : list;
        const items = shown.map((x) => `<div class="ev"><b>${esc(timeLabel(x, d))}</b><span>${esc(x.title)}</span></div>`).join('');
        const more = list.length > cap ? `<div class="more">+${list.length - shown.length} weitere</div>` : '';
        html += `<div class="cell${d === today ? ' hl' : ''}${last}" style="grid-column:${i + 2};grid-row:${row};padding-top:${top}px">${items}${more}</div>`;
      });
      for (const x of b.bars) {
        const until = x.endsLater ? ` · bis ${WD[new Date(x.until - 1).getDay()]} ${new Date(x.until - 1).getDate()}.` : '';
        html += `<div class="bar ${x.kind}" style="grid-column:${x.from + 2} / ${x.to + 3};grid-row:${row};margin-top:${6 + x.row * 28}px"><span>${esc(x.title)}${until}</span></div>`;
      }
    });
    return html + '</div>';
  }

  _headPeople(model, dayList, now) {
    const d = dayList[this._day];
    const dt = new Date(d);
    const rel = this._day === 0 ? 'Heute · ' : this._day === 1 ? 'Morgen · ' : '';
    const parts = [];
    for (const g of model.groups) {
      const list = onDay(g.events, d);
      if (!list.length) continue;
      const m = g.merge ? mergeDay(list) : list;
      const first = m.find((x) => !x.allDay) || m[0];
      parts.push(`${g.person ? g.person + ' ' : ''}${g.name}${first && !first.allDay ? ' ' + timeLabel(first, d, true) : first ? ': ' + first.title : ''}`);
    }
    const fam = onDay(model.family, d).filter((x) => !x.allDay);
    for (const x of fam.slice(0, 2)) parts.push(`${hm(x.start)} ${x.title}`);
    const pick = dayList
      .map((x, i) => {
        const t = new Date(x);
        return `<button data-day="${i}" class="${i === this._day ? 'on' : ''}">${WD[t.getDay()]}<b>${t.getDate()}</b></button>`;
      })
      .join('');
    return `<div class="badge">${svg(I.cal)}</div>
      <div class="htxt"><div class="ttl">${rel}${WDL[dt.getDay()]} ${dt.getDate()}. ${MON[dt.getMonth()]}</div><div class="sub">${esc(parts.join(' · ') || 'Keine besonderen Termine')}</div></div>
      <div class="today"><h2>Tag wählen</h2><div class="dpick num">${pick}</div></div>${this._switch()}`;
  }

  _people(model, dayList, now) {
    const c = this._config;
    const d = dayList[this._day];
    const end = addDays(d, 1);
    const people = model.people;
    const n = people.length;
    // Was gehört in welche Spalte
    const cols = people.map((p) => ({ p, all: [], timed: [] }));
    const idx = (name) => people.findIndex((p) => p.name === name);
    for (const [ci, col] of cols.entries()) {
      for (const e of onDay(col.p.events, d)) (e.allDay || (e.start <= d && e.end >= end) ? col.all : col.timed).push({ ...e });
      void ci;
    }
    for (const g of model.groups) {
      const pi = idx(g.person);
      if (pi < 0) continue;
      let list = onDay(g.events, d);
      const all = list.filter((e) => e.allDay || (e.start <= d && e.end >= end));
      let timed = list.filter((e) => !all.includes(e));
      if (g.merge && timed.length > 1) timed = mergeDay(timed);
      for (const e of all) cols[pi].all.push({ ...e, title: `${g.name}: ${e.title}` });
      for (const e of timed) cols[pi].timed.push({ ...e, group: g.name });
    }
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
    const maxAll = Math.max(0, ...cols.map((x) => x.all.length));
    const adH = Math.max(40, Math.min(150, 12 + famAll.length * 28 + maxAll * 26));
    const gridH = DESIGN_H - 32 - 112 - 12 - 58 - adH;
    const px = gridH / (h1 - h0);
    const y = (t) => ((Math.max(d, Math.min(end, t)) - d) / 3600000 - h0) * px;
    let html = `<div class="pv num" style="--n:${n};grid-template-rows:58px ${adH}px minmax(0,1fr)"><div class="corner"></div>`;
    for (const col of cols) {
      const st = col.p.entity ? personStatus(this._hass.states[col.p.entity]) : '';
      const sub = st || col.p.sub || '';
      html += `<div class="ph">${avatar(col.p.icon, col.p.name)}<div style="min-width:0"><b>${esc(col.p.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`;
    }
    html += `<div class="adl">ganzt.</div>`;
    cols.forEach((col, i) => {
      const chips = col.all.map((e) => `<div class="ev"><span>${esc(e.title)}</span></div>`).join('');
      html += `<div class="ad" style="grid-column:${i + 2};grid-row:2">${chips}</div>`;
    });
    famAll.forEach((e, k) => {
      html += `<div class="bar ${''}" style="grid-column:2 / ${n + 2};grid-row:2;margin-top:6px;transform:translateY(${k * 28}px)"><span>${esc((c.family && c.family.name) || 'Familie')}: ${esc(e.title)}</span></div>`;
    });
    // Raster
    const off = -((0 - h0) * px) % px;
    html += `<div class="tg" style="grid-column:1 / -1;grid-row:3;display:grid;grid-template-columns:58px repeat(${n},minmax(0,1fr));--px:${px}px;--off:${off}px">`;
    html += `<div class="hrs" style="position:relative">${Array.from({ length: h1 - h0 - 1 }, (_, k) => `<div style="top:${(k + 1) * px}px">${h0 + k + 1}:00</div>`).join('')}</div>`;
    cols.forEach((col, i) => {
      const placed = pack(col.timed);
      let inner = '';
      for (const e of placed) {
        const top = y(e.start);
        const hgt = Math.max(y(e.end) - top, 24);
        const w = 100 / e.cols;
        const pos = `top:${top}px;height:${hgt - 2}px;left:calc(${e.col * w}% + 6px);width:calc(${w}% - 12px)`;
        const t = timeLabel(e, d, true);
        const sub = e.merged ? e.parts.map((x) => `${hm(x.start)} ${x.title}`).join(' · ') : e.location || '';
        const title = e.merged ? e.group : e.group ? `${e.title}` : e.title;
        inner +=
          hgt >= 46
            ? `<div class="blk${e.group ? ' grp' : ''}" style="${pos}"><span class="t">${esc(t)}${e.group && !e.merged ? ' · ' + esc(e.group) : ''}</span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`
            : `<div class="blk one${e.group ? ' grp' : ''}" style="${pos}"><b>${esc(title)}</b><span class="t">${esc(t)}</span></div>`;
      }
      if (!col.timed.length && !col.all.length) inner += `<div class="free">keine Termine</div>`;
      html += `<div class="pc">${inner}</div>`;
    });
    for (const e of famTimed) {
      const top = y(e.start);
      const hgt = Math.max(y(e.end) - top, 24);
      html += `<div class="blk fam one" style="top:${top}px;height:${hgt - 2}px;left:64px;right:6px"><b>${esc(e.title)}</b><span class="t">${esc(timeLabel(e, d, true))} · ${esc((c.family && c.family.name) || 'Familie')}</span></div>`;
    }
    if (d === dayStart(now) && now > d + h0 * 3600000 && now < d + h1 * 3600000) html += `<div class="now" style="top:${y(now)}px"></div>`;
    html += '</div></div>';
    return html;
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
    description: 'Familienkalender fürs Wall Panel: die Woche mit Familie, Schule, KiTa und jeder Person, dazu eine Tagesansicht mit den Personen nebeneinander.',
  });
  console.info(`%c ha-cal-card ${VERSION} `, 'background:#F2B544;color:#16202A;border-radius:3px');
}

})();
