'use strict';

const $ = s => document.querySelector(s);
const KEY = 'atlas-minimal-v1';
// Layout and weather cache live outside KEY so the data model and export format stay unchanged.
const UI_KEY = 'atlas-ui-v1';
const WX_KEY = 'atlas-weather-v1';
// Shared-storage link state (which parts of the shared files this browser last agreed on).
const SYNC_KEY = 'atlas-sync-v1';
const NOTES_MAX = 200000;
const ext = !!globalThis.chrome?.runtime?.id;

const uuid = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

const paths = {
  atlas: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 6.5h14M5 17.5h14"/>',
  home: '<path d="m3 10 9-7 9 7v11H3V10Z"/><path d="M9 21v-8h6v8"/>',
  folder: '<path d="M3 7V4h6l3 3h9v13H3V7Z"/>',
  link: '<path d="m10 14 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 12a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-1 1" transform="translate(1 0) scale(.9)"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="m5 15 11-11 4 4L9 19l-5 1 1-5Z"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  note: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  settings: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  grip: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>'
};

const icon = k => `<span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true">${paths[k] || paths.folder}</svg></span>`;
const store = {
  async get(k) {
    try {
      return ext ? (await chrome.storage.local.get(k))[k] : JSON.parse(localStorage.getItem(k) || 'null');
    } catch {
      return null;
    }
  },
  async set(k, v) {
    try {
      if (ext) await chrome.storage.local.set({ [k]: v });
      else localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  }
};
// v3: notes is one string (the shared notes.md). Panel layout lives in `ui`, per browser.
// Internal keys keep the older "categories"/"categoryId" names so existing backups still import; the UI calls them Pages.
const empty = () => ({ version: 3, categories: [], collections: [], links: [], notes: '', theme: 'light' });

let data = empty();
let page = 'home';
let query = '';
let queue = Promise.resolve();
let noteTimer;
let noticeTimer;

function url(s) {
  try {
    const u = new URL(s);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

function mergeNotes(d) {
  const titles = new Map([['home', 'Home']]);
  for (const x of [...(Array.isArray(d.categories) ? d.categories : []), ...(Array.isArray(d.collections) ? d.collections : [])]) {
    if (x && typeof x.id === 'string') titles.set(x.id, String(x.title ?? ''));
  }
  const list = (Array.isArray(d.notes) ? d.notes : []).filter(n => n && typeof n.text === 'string' && n.text.trim());
  return list
    .map(n => (list.length === 1 && n.page === 'home' ? n.text : `# ${titles.get(n.page) || 'Notes'}\n\n${n.text}`))
    .join('\n\n');
}

function migrate(d) {
  if (d?.version === 1) {
    const next = empty();
    next.theme = d.theme;
    const groups = new Map();
    for (const l of d.links || []) {
      if (l.group && !groups.has(l.group)) {
        const id = uuid();
        groups.set(l.group, id);
        next.collections.push({ id, title: l.group, categoryId: null });
      }
      next.links.push({ id: l.id, title: l.title, url: l.url, collectionId: groups.get(l.group) || null });
    }
    return next;
  }
  if (d?.version === 2) {
    const { notesHidden, notesWidth, ...rest } = d;
    return { ...rest, version: 3, notes: mergeNotes(d) };
  }
  return d;
}

function valid(raw) {
  const d = migrate(raw);
  if (!d || d.version !== 3 || !['light', 'dark'].includes(d.theme) || typeof d.notes !== 'string' || d.notes.length > 2000000) {
    throw Error('Invalid backup');
  }
  for (const k of ['categories', 'collections', 'links']) {
    if (!Array.isArray(d[k]) || d[k].length > 5000) throw Error('Invalid backup');
    const ids = new Set();
    for (const x of d[k]) {
      if (!x || typeof x.id !== 'string' || !/^[-a-zA-Z0-9]{1,100}$/.test(x.id) || ids.has(x.id)) {
        throw Error('Invalid ID');
      }
      ids.add(x.id);
    }
  }
  const cats = new Set(d.categories.map(x => x.id));
  const cols = new Set(d.collections.map(x => x.id));
  for (const x of [...d.categories, ...d.collections, ...d.links]) {
    if (typeof x.title !== 'string' || !x.title.trim() || x.title.length > 200) throw Error('Invalid name');
  }
  for (const c of d.collections) {
    if (c.categoryId !== null && !cats.has(c.categoryId)) throw Error('Invalid page');
  }
  for (const l of d.links) {
    if (!url(l.url) || (l.collectionId !== null && !cols.has(l.collectionId))) throw Error('Invalid link');
  }
  return { version: 3, categories: d.categories, collections: d.collections, links: d.links, theme: d.theme, notes: d.notes };
}

function notice(s) {
  $('#status').textContent = s;
  $('#status').style.display = 'block';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('#status').style.display = 'none'), 3500);
}

async function persist() {
  const snapshot = structuredClone(data);
  queue = queue
    .catch(() => {})
    .then(() =>
      ext ? chrome.storage.local.set({ [KEY]: snapshot }) : localStorage.setItem(KEY, JSON.stringify(snapshot))
    );
  try {
    await queue;
  } catch {
    notice('Could not save. Export a backup.');
    return false;
  }
  syncOut();
  return true;
}

/* ---------- Shared storage: ~/Atlas/atlas.json + notes.md via the native host (native-host/), so Chrome and Brave share one copy ----------
   chrome.storage.local stays as this browser's cache and the fallback when the host is not installed.
   Parts: d = links/pages/collections (atlas.json), n = notes (notes.md). Theme stays per browser.
   cfg.base holds hashes of what this browser and the files last agreed on, so a reconnect can tell
   "only I changed", "only the files changed" and "both changed" (the only case that asks you). */
const sync = {
  mode: 'local', // local: no host | connecting | file: live | hold: waiting on you or an unreadable file
  dir: '',
  cfg: { linked: false, base: null },
  sent: { d: null, n: null }, // normalized content the files hold, as far as this tab knows
  inbox: { d: null }, // remote links/pages change waiting for a safe moment to render
  reason: '',
  resolve: null // pending conflict { plan, remote, msg }
};

const h53 = s => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};

// Canonical text of the shared (non-notes, non-theme) part. Fixed key order keeps it stable across browsers.
const sharedText = d =>
  JSON.stringify(
    {
      version: 3,
      categories: d.categories.map(({ id, title }) => ({ id, title })),
      collections: d.collections.map(({ id, title, categoryId }) => ({ id, title, categoryId })),
      links: d.links.map(({ id, title, url, collectionId }) => ({ id, title, url, collectionId }))
    },
    null,
    2
  ) + '\n';

const parseShared = text => valid({ ...JSON.parse(text), theme: data.theme, notes: '' });
const localParts = () => ({ d: sharedText(data), n: data.notes });
const saveCfg = () => store.set(SYNC_KEY, sync.cfg);
const pageExists = () => page === 'home' || data.categories.some(c => c.id === page) || data.collections.some(c => c.id === page);

function markBase(k, text) {
  sync.cfg.base = { ...(sync.cfg.base || {}), [k]: h53(text) };
  saveCfg();
}

function storeLabel() {
  return { local: 'STORE LOCAL', connecting: 'STORE LOCAL / LINKING', file: 'STORE FILE / SYNC', hold: 'STORE HOLD' }[sync.mode];
}

function syncExplain() {
  const id = globalThis.chrome?.runtime?.id || '<EXTENSION_ID>';
  if (sync.mode === 'file') return `Live. Files: ${sync.dir}/atlas.json and ${sync.dir}/notes.md`;
  if (sync.mode === 'hold') return sync.reason;
  if (!AtlasSync.supported) return 'Only available in the installed extension.';
  if (AtlasSync.status === 'missing') return `Not installed. Run: python3 native-host/install.py --id ${id}`;
  if (AtlasSync.status === 'lost') return 'Host disconnected. Retrying.';
  return 'Connecting.';
}

function paintStore() {
  if ($('#sbStore')) $('#sbStore').textContent = storeLabel();
  if ($('#syncStatus')) $('#syncStatus').textContent = syncExplain();
  if ($('#syncResolve')) $('#syncResolve').hidden = !sync.resolve;
}

function syncStatus(status) {
  if (sync.mode === 'hold') return paintStore();
  sync.mode = status === 'live' ? sync.mode : status === 'missing' || status === 'off' ? 'local' : 'connecting';
  paintStore();
}

function syncHold(reason) {
  sync.mode = 'hold';
  sync.reason = reason;
  paintStore();
}

function syncOut() {
  if (sync.mode !== 'file') return;
  const cur = localParts();
  for (const k of ['d', 'n']) {
    if (cur[k] === sync.sent[k]) continue;
    const text = cur[k];
    sync.sent[k] = text;
    AtlasSync.write(k === 'd' ? 'data' : 'notes', text)
      .then(() => {
        if (sync.sent[k] === text) markBase(k, text);
      })
      .catch(() => {
        // Force a retry on the next save; the reconnect reconcile covers the rest.
        if (sync.sent[k] === text) sync.sent[k] = null;
        notice('Shared file write failed. Edits are kept in this browser.');
      });
  }
}

const blankPart = (k, d) => (k === 'd' ? !d.categories.length && !d.collections.length && !d.links.length : !d.notes.trim());

async function syncHello(msg) {
  sync.dir = msg.dir || sync.dir;
  sync.resolve = null;
  let remote = null;
  if (msg.data !== null) {
    try {
      remote = parseShared(msg.data);
    } catch {
      return syncHold(`${sync.dir}/atlas.json is not valid Atlas data. Sync is paused; fix or delete the file, then reconnect.`);
    }
  }
  const L = localParts();
  const R = { d: remote ? sharedText(remote) : null, n: msg.notes };
  const B = sync.cfg.base;
  const plan = {};
  for (const k of ['d', 'n']) {
    plan[k] =
      R[k] === null ? 'push'
      : L[k] === R[k] ? 'same'
      : B && h53(L[k]) === B[k] ? 'pull'
      : B && h53(R[k]) === B[k] ? 'push'
      : !B && blankPart(k, k === 'd' ? remote : { notes: R.n }) ? 'push'
      : !B && blankPart(k, data) ? 'pull'
      : 'conflict';
  }
  if (Object.values(plan).includes('conflict')) {
    sync.resolve = { plan, remote, msg };
    syncHold('Shared files and this browser both have changes. Choose which to keep.');
    return syncConflictDialog();
  }
  await syncApply(plan, remote, msg);
}

async function syncApply(plan, remote, msg) {
  const R = { d: remote ? sharedText(remote) : null, n: msg.notes };
  if (plan.d === 'pull') {
    data.categories = remote.categories;
    data.collections = remote.collections;
    data.links = remote.links;
    if (!pageExists()) page = 'home';
  }
  if (plan.n === 'pull') data.notes = R.n;
  sync.sent = { d: plan.d === 'push' ? null : R.d, n: plan.n === 'push' ? null : R.n };
  sync.mode = 'file';
  sync.reason = '';
  sync.resolve = null;
  sync.cfg.linked = true;
  const L = localParts();
  for (const k of ['d', 'n']) if (plan[k] !== 'push') markBase(k, L[k]);
  saveCfg();
  const changed = plan.d === 'pull' || plan.n === 'pull';
  if (changed) {
    await persist();
    render();
  } else {
    syncOut();
    paintStore();
  }
}

function syncConflictDialog() {
  const { plan, remote, msg } = sync.resolve;
  const sum = (links, cols, notes) => `${links} links, ${cols} collections, ${notes.length} note characters`;
  modal(
    'Shared files differ',
    `<p class="hint">Atlas found shared data in ${esc(sync.dir)} that differs from this browser's data.</p>
    <p class="hint"><b>Shared:</b> ${remote ? sum(remote.links.length, remote.collections.length, msg.notes ?? '') : sum(0, 0, msg.notes ?? '')}<br>
    <b>This browser:</b> ${sum(data.links.length, data.collections.length, data.notes)}</p>
    <p class="hint">Nothing is merged. The side you do not pick is saved to ${esc(sync.dir)}/atlas.backup.json (importable in Settings).</p>
    <div class="actions">
      <button class="danger" type="button" id="useMine">Overwrite shared</button>
      <button class="primary" type="button" id="useShared">Use shared</button>
    </div>`
  );
  const choose = async mine => {
    const next = { ...plan };
    for (const k of ['d', 'n']) if (next[k] === 'conflict') next[k] = mine ? 'push' : 'pull';
    const loser = mine
      ? { ...empty(), ...(remote || {}), theme: data.theme, notes: msg.notes ?? '' }
      : data;
    try {
      await AtlasSync.write('backup', JSON.stringify(loser, null, 2));
    } catch {
      return notice('Could not write the backup file. Nothing changed.');
    }
    $('#dialog').close();
    await syncApply(next, remote, msg);
  };
  $('#useMine').onclick = () => choose(true);
  $('#useShared').onclick = () => choose(false);
}

function syncChanged(file, body) {
  if (sync.mode !== 'file') return;
  if (file === 'notes') return remoteNotes(body);
  let next;
  try {
    next = parseShared(body);
  } catch {
    return notice('atlas.json changed on disk but is not valid. Ignoring it.');
  }
  const text = sharedText(next);
  if (text === sharedText(data)) {
    sync.sent.d = text;
    return markBase('d', text);
  }
  sync.inbox.d = next;
  drainInbox();
}

function drainInbox() {
  const next = sync.inbox.d;
  // Do not rebuild the page under an open dialog or a focused search box.
  if (!next || $('#dialog').open || ['search', 'notesText'].includes(document.activeElement?.id)) return;
  sync.inbox.d = null;
  data.categories = next.categories;
  data.collections = next.collections;
  data.links = next.links;
  const text = sharedText(data);
  sync.sent.d = text;
  markBase('d', text);
  if (!pageExists()) page = 'home';
  persist();
  render();
}

function remoteNotes(body) {
  if (body === data.notes) {
    sync.sent.n = body;
    return markBase('n', body);
  }
  if (noteTimer) return; // typing here right now: this tab's next save wins
  data.notes = body;
  sync.sent.n = body;
  markBase('n', body);
  persist();
  const t = $('#notesText');
  if (t) {
    const a = t.selectionStart, b = t.selectionEnd;
    t.value = body;
    t.setSelectionRange(Math.min(a, body.length), Math.min(b, body.length));
  }
}

function syncStart() {
  if (!ext || !AtlasSync.supported) return;
  $('#dialog').addEventListener('close', () => drainInbox());
  AtlasSync.start({ onHello: syncHello, onChanged: syncChanged, onStatus: syncStatus, onError: m => notice(m) });
}

function flushNotes() {
  if (noteTimer) {
    clearTimeout(noteTimer);
    noteTimer = null;
    persist();
  }
}

function go(id) {
  flushNotes();
  page = id;
  query = '';
  render();
}

function nav(id, title, type = 'folder') {
  return `<button class="nav ${page === id ? 'active' : ''}" data-page="${id}">${icon(type)}<span class="label">${esc(title)}</span></button>`;
}

function title() {
  return page === 'home'
    ? 'Home'
    : data.collections.find(c => c.id === page)?.title || data.categories.find(c => c.id === page)?.title || 'Home';
}


/* ---------- Weather: San Diego 92119 via Open-Meteo (no key, no account, coordinates only) ---------- */
const WX_PLACE = { label: 'SAN DIEGO 92119', lat: 32.8, lon: -117.03, tz: 'America/Los_Angeles' };
const WX_URL = `https://api.open-meteo.com/v1/forecast?latitude=${WX_PLACE.lat}&longitude=${WX_PLACE.lon}` +
  '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit&wind_speed_unit=mph' +
  `&timezone=${encodeURIComponent(WX_PLACE.tz)}&forecast_days=4`;
const WX_FRESH = 10 * 60 * 1000;
const WX_RETRY = 60 * 1000;
let wx = null; // { ts, d } last good payload (also cached in storage)
let wxState = 'wait'; // wait | live | cached | offline
let wxTried = 0;
let wxBusy = false;

const wxIcons = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
  part: '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M8 20h10a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.5 1.5A3 3 0 0 0 8 20Z"/>',
  cloud: '<path d="M6.5 19h11a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 6.5 19Z"/>',
  fog: '<path d="M6.5 14h11a3.6 3.6 0 0 0 .4-7.2 5.6 5.6 0 0 0-10.7 1.4A3 3 0 0 0 6.5 14Z"/><path d="M4 17.5h16M7 21h10"/>',
  rain: '<path d="M6.5 14h11a3.6 3.6 0 0 0 .4-7.2 5.6 5.6 0 0 0-10.7 1.4A3 3 0 0 0 6.5 14Z"/><path d="m8 17-1 3M12 17l-1 3M16 17l-1 3"/>',
  storm: '<path d="M6.5 13h11a3.6 3.6 0 0 0 .4-7.2 5.6 5.6 0 0 0-10.7 1.4A3 3 0 0 0 6.5 13Z"/><path d="m12.5 13-3 4h4l-2 4"/>',
  snow: '<path d="M6.5 13h11a3.6 3.6 0 0 0 .4-7.2 5.6 5.6 0 0 0-10.7 1.4A3 3 0 0 0 6.5 13Z"/><path d="M8 17v3M6.5 18.5h3M12 17v3M10.5 18.5h3M16 17v3M14.5 18.5h3"/>'
};
function wxKind(code, day = true) {
  if (code === 0 || code === 1) return day ? ['sun', code ? 'Mostly clear' : 'Clear'] : ['moon', code ? 'Mostly clear' : 'Clear'];
  if (code === 2) return ['part', 'Partly cloudy'];
  if (code === 3) return ['cloud', 'Overcast'];
  if (code === 45 || code === 48) return ['fog', 'Fog'];
  if (code >= 51 && code <= 57) return ['rain', 'Drizzle'];
  if (code >= 61 && code <= 67) return ['rain', 'Rain'];
  if (code >= 71 && code <= 77) return ['snow', 'Snow'];
  if (code >= 80 && code <= 82) return ['rain', 'Showers'];
  if (code === 85 || code === 86) return ['snow', 'Snow showers'];
  if (code >= 95 && code <= 99) return ['storm', 'Thunderstorm'];
  return ['cloud', 'Unknown'];
}
const wxIcon = (k, cls = '') => `<svg class="wx-svg ${cls}" viewBox="0 0 24 24" aria-hidden="true">${wxIcons[k]}</svg>`;
const compass = deg => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

// Returns a clean payload or null. Only finite numbers reach the DOM.
function wxClean(j) {
  try {
    const c = j.current, d = j.daily;
    const num = v => (Number.isFinite(v) ? v : null);
    const out = {
      t: num(c.temperature_2m), feels: num(c.apparent_temperature), hum: num(c.relative_humidity_2m),
      code: num(c.weather_code), wind: num(c.wind_speed_10m), dir: num(c.wind_direction_10m), day: c.is_day !== 0,
      days: d.time.slice(0, 4).map((date, i) => ({
        date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
        code: num(d.weather_code[i]), hi: num(d.temperature_2m_max[i]), lo: num(d.temperature_2m_min[i])
      }))
    };
    return wxOk(out) ? out : null;
  } catch {
    return null;
  }
}

// Shape check for both fresh and cached payloads (cache is untrusted storage).
function wxOk(o) {
  const f = v => Number.isFinite(v), n = v => v === null || f(v);
  return !!o && f(o.t) && f(o.code) && n(o.feels) && n(o.hum) && n(o.wind) && n(o.dir) && typeof o.day === 'boolean' &&
    Array.isArray(o.days) && o.days.length >= 2 && o.days.every(x => x && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && n(x.code) && f(x.hi) && f(x.lo));
}

function wxStamp() {
  return { live: `LIVE ${hhmm(wx?.ts)}`, cached: `CACHED ${hhmm(wx?.ts)}`, offline: wx ? `OFFLINE / LAST ${hhmm(wx.ts)}` : 'OFFLINE', wait: 'ACQUIRING' }[wxState];
}

function wxMarkup() {
  const head = `<div class="wx-head"><span class="live-dot ${wxState === 'live' ? '' : 'idle'}"></span><b>WX / ${WX_PLACE.label}</b><small id="wxStamp">${wxStamp()}</small></div>`;
  if (!wx) {
    return head + `<div class="wx-empty">${wxState === 'offline' ? 'No signal. Retrying every minute.' : 'Acquiring signal'}</div>`;
  }
  const d = wx.d, [k, label] = wxKind(d.code, d.day), r = Math.round;
  const days = d.days.slice(1, 4).map(x => {
    const [dk] = wxKind(x.code);
    const name = new Date(x.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short' }).toUpperCase();
    return `<li><b>${esc(name)}</b>${wxIcon(dk)}<span>${r(x.hi)}<i>/</i>${r(x.lo)}</span></li>`;
  }).join('');
  return head + `<div class="wx-body"><div class="wx-now">${wxIcon(k, 'big')}<strong class="wx-temp">${r(d.t)}<sup>°F</sup></strong></div>
    <dl class="wx-facts"><div><dt>Sky</dt><dd>${label}</dd></div>
    ${d.feels === null ? '' : `<div><dt>Feels</dt><dd>${r(d.feels)}°</dd></div>`}
    <div><dt>High / low</dt><dd>${r(d.days[0].hi)}° / ${r(d.days[0].lo)}°</dd></div>
    ${d.wind === null ? '' : `<div><dt>Wind</dt><dd>${r(d.wind)} mph${d.dir === null ? '' : ' ' + compass(d.dir)}</dd></div>`}
    ${d.hum === null ? '' : `<div><dt>Humidity</dt><dd>${r(d.hum)}%</dd></div>`}</dl>
    <ol class="wx-days" aria-label="Next three days, high and low">${days}</ol></div>`;
}

function wxPaint(flash) {
  const el = $('#weather');
  if (el) {
    el.innerHTML = wxMarkup();
    if (flash) {
      el.classList.remove('refresh');
      void el.offsetWidth;
      el.classList.add('refresh');
    }
  }
  const sb = $('#sbWx');
  if (sb) sb.textContent = 'WX ' + wxStamp();
}

async function wxRefresh(force = false) {
  const now = Date.now();
  if (wxBusy || document.hidden) return;
  if (!force && wx && now - wx.ts < WX_FRESH) return;
  if (wxTried && now - wxTried < WX_RETRY && !force) return;
  wxBusy = true;
  wxTried = now;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(WX_URL, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('http ' + r.status);
    const d = wxClean(await r.json());
    if (!d) throw new Error('shape');
    wx = { ts: Date.now(), d };
    wxState = 'live';
    wxTried = 0;
    store.set(WX_KEY, wx);
    wxPaint(true);
  } catch {
    wxState = 'offline';
    wxPaint(false);
  } finally {
    clearTimeout(timer);
    wxBusy = false;
  }
}

/* ---------- Notes window: drag anywhere, resize height (width keeps its splitter) ---------- */
const NOTES_MIN_H = 200;
const STATUS_BAR = 30;
let ui = { nx: null, ny: null, nh: 360, nw: 290, hidden: true }; // notes window layout; per browser, never shared
let uiTimer = null;
const narrow = () => matchMedia('(max-width:720px)').matches;
const saveUi = () => {
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => store.set(UI_KEY, ui), 150);
};

function notesRect() {
  const w = Math.max(220, Math.min(480, Number.isFinite(ui.nw) ? ui.nw : 290));
  const maxH = Math.max(NOTES_MIN_H, innerHeight - STATUS_BAR - 8);
  const h = Math.min(Math.max(Number.isFinite(ui.nh) ? ui.nh : 360, NOTES_MIN_H), maxH);
  const gutter = innerWidth >= 1700 ? 224 : 0;
  const x0 = Number.isFinite(ui.nx) ? ui.nx : innerWidth - gutter - w - 24;
  const y0 = Number.isFinite(ui.ny) ? ui.ny : innerHeight - STATUS_BAR - h - 24;
  const x = Math.min(Math.max(x0, 12), Math.max(12, innerWidth - w));
  const y = Math.min(Math.max(y0, 0), Math.max(0, innerHeight - STATUS_BAR - h));
  return { x, y, w, h, maxH };
}

function notesApply(commit = false) {
  const el = $('.notes');
  if (!el) return;
  const r = notesRect();
  if (commit) Object.assign(ui, { nx: r.x, ny: r.y, nh: r.h });
  el.style.setProperty('--notes-width', r.w + 'px');
  el.style.setProperty('--nx', r.x + 'px');
  el.style.setProperty('--ny', r.y + 'px');
  el.style.setProperty('--nh', r.h + 'px');
  const sp = $('#splitter'), rs = $('#notesResize');
  if (sp) sp.setAttribute('aria-valuenow', r.w);
  if (rs) {
    rs.setAttribute('aria-valuenow', Math.round(r.h));
    rs.setAttribute('aria-valuemax', Math.round(r.maxH));
  }
}

const motion = `
<div class="headerart" aria-hidden="true">
  <svg viewBox="0 0 300 300" fill="none" stroke="currentColor" stroke-width="1">
    <circle cx="150" cy="150" r="108" stroke-dasharray="4 6"/>
    <circle cx="150" cy="150" r="76" stroke-width="1.25"/>
    <circle cx="150" cy="150" r="44" stroke-dasharray="2 4"/>
    <g class="spin">
      <ellipse cx="150" cy="150" rx="46" ry="122" transform="rotate(35 150 150)" stroke-width="1.1"/>
      <ellipse cx="150" cy="150" rx="84" ry="122" transform="rotate(35 150 150)" stroke-width="0.75"/>
      <circle cx="204" cy="43" r="4.5" fill="currentColor" stroke="none"/>
      <circle cx="96" cy="257" r="3" fill="#e32600" stroke="none"/>
    </g>
    <g class="spin reverse">
      <ellipse cx="150" cy="150" rx="126" ry="38" transform="rotate(-22 150 150)" stroke-width="1"/>
      <path d="M150 18v18M150 264v18M18 150h18M264 150h18" stroke-width="2"/>
      <circle cx="272" cy="150" r="3.5" fill="#e32600" stroke="none"/>
    </g>
    <path d="M25 150h250M150 25v250" stroke-dasharray="2 8" stroke-width="0.75"/>
  </svg>
</div>`;

function render() {
  document.body.classList.toggle('dark', data.theme === 'dark');
  document.body.classList.toggle('home-page', page === 'home');
  const categoryMarkup = data.categories.map((c,i) => '<div class="category"><div class="categoryhead">'+nav(c.id,c.title)+'<button class="iconbutton rail-edit" data-category="'+c.id+'" aria-label="Edit '+esc(c.title)+'">'+icon('edit')+'</button></div><div class="children">'+data.collections.filter(x=>x.categoryId===c.id).map(x=>nav(x.id,x.title)).join('')+'</div></div>').join('');
  $('#app').innerHTML = `<div class="instrument-shell"><div class="optical-backdrop" aria-hidden="true"><div class="light-orb orb-amber"></div><div class="light-orb orb-crimson"></div><div class="light-orb orb-copper"></div><svg class="backdrop-architecture" viewBox="0 0 1200 1000" preserveAspectRatio="xMidYMid meet"><g class="architecture-static"><circle cx="650" cy="520" r="390"/><circle cx="650" cy="520" r="320"/><circle cx="650" cy="520" r="248"/><circle cx="650" cy="520" r="174"/><path d="M260 520h780M650 130v780M374 244l552 552M926 244 374 796"/><path class="architecture-dash" d="M650 130a390 390 0 0 1 390 390M650 910a390 390 0 0 1-390-390M650 200a320 320 0 0 0-320 320M970 520a320 320 0 0 1-320 320"/></g><g class="architecture-rotor"><circle cx="650" cy="520" r="430"/><path d="M650 78v28M650 934v28M208 520h28M1064 520h28M346 216l19 19M935 805l19 19M954 216l-19 19M365 805l-19 19"/><path d="M650 90v52M650 898v52M220 520h52M1028 520h52" stroke-width="1.5"/><circle cx="650" cy="90" r="4" class="architecture-node"/></g></svg><div class="horizon-beam"></div></div><header class="control-strip"><button class="brand" data-page="home" aria-label="Atlas home">${icon('atlas')}<span>ATLAS</span><small>PERSONAL SYSTEMS</small></button><div class="strip-divider"></div><div class="strip-context"><span class="live-dot"></span><span>ATLAS / ${esc(title()).toUpperCase()}</span><small>LOCAL WORKSPACE</small></div><div class="searchwrap">${icon('search')}<input class="search" id="search" type="search" aria-label="Search Atlas" placeholder="SEARCH INDEX" value="${esc(query)}"><kbd>/</kbd></div><div class="strip-telemetry"><span class="telemetry-label">LOCAL TIME</span><strong id="clock">--:--:--</strong><small id="date">---</small></div><button class="hardware-button" id="toggleNotes" aria-label="Toggle notes" aria-pressed="${!ui.hidden}">${icon('note')}<span>NOTES</span></button><button class="hardware-button" data-settings>${icon('settings')}<span>CONFIG</span></button></header><div class="instrument-body"><aside class="instrument-rail"><div class="rail-mark">NAV<span>01</span></div>${nav('home','Home','home')}<div class="rail-rule"></div><div class="rail-caption">PAGES</div><div class="categories">${categoryMarkup}</div><button class="rail-add" data-add-category>${icon('plus')}<span>NEW PAGE</span></button><div class="rail-bottom"><span>SYS</span><b>ONLINE</b></div></aside><main class="main-stage"><div class="stage-heading"><div class="stage-title-copy"><h1 class="eyebrow" id="pagetitle"><span>PERSONAL INFORMATION SYSTEM</span><span>// 0.5</span><span>//</span><b class="eyebrow-page" title="${esc(title())}">${esc(title())}</b></h1></div><div class="heading-instrument"><svg viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="69" class="heading-ring"/><circle cx="90" cy="90" r="52" class="heading-ring faint"/><circle cx="90" cy="90" r="36" class="heading-ring dashed"/><circle cx="90" cy="90" r="73" class="heading-degree"/><g class="heading-orbit"><ellipse cx="90" cy="90" rx="28" ry="78" transform="rotate(38 90 90)" class="heading-ring"/><circle cx="140" cy="39" r="3" class="heading-node"/></g><path d="M90 7v12M90 161v12M7 90h12M161 90h12M32 32l8 8M140 140l8 8M148 32l-8 8M40 140l-8 8" class="heading-cross"/></svg><div class="heading-readout"><b>ATLAS / CORE</b><span id="headingDate">-- / -- / ----</span><small>LOCAL / ACTIVE</small></div></div><section class="weather" id="weather" aria-label="Weather, ${WX_PLACE.label}">${wxMarkup()}</section><div class="stage-actions"><button class="hardware-button" id="addCollection">+ COLLECTION</button><button class="hardware-button primary" id="addLink">+ LINK</button></div></div><div class="stage-rule"><span></span><small>INTERFACE / ${String(data.links.length).padStart(3,'0')} ASSETS INDEXED</small><i></i></div><section class="content" id="content">${content()}</section>${window.Entropy ? Entropy.margins(page) : ''}</main></div>${ui.hidden ? '' : notesPanel()}<footer class="statusbar" aria-hidden="true"><span class="sb-haz"></span><span class="live-dot"></span><span>ATLAS / MV3</span><span id="sbStore">${storeLabel()}</span><span class="sb-count">LINKS ${String(data.links.length).padStart(3,'0')} / COLLECTIONS ${String(data.collections.length).padStart(3,'0')}</span><span id="sbWx">WX ${wxStamp()}</span><span id="sbUp">TAB UP 00:00:00</span><span class="sb-plate">GRID 160PX / PLATE DRF-06</span><i class="sb-ticks"></i></footer></div>`;
  bind(); updateClock();
  if (!ui.hidden) notesApply();
  if (window.Entropy) Entropy.paint(page);
}
const T0=performance.now();
function updateClock(){const n=new Date();const u=Math.floor((performance.now()-T0)/1000),p=v=>String(v).padStart(2,'0');if($('#sbUp'))$('#sbUp').textContent='TAB UP '+p(Math.floor(u/3600))+':'+p(Math.floor(u/60)%60)+':'+p(u%60);if($('#clock'))$('#clock').textContent=n.toLocaleTimeString([],{hour12:false});const d=n.toLocaleDateString([],{weekday:'short',month:'short',day:'2-digit',year:'numeric'}).toUpperCase();if($('#date'))$('#date').textContent=d;if($('#headingDate'))$('#headingDate').textContent=d;}

function colcard(c) {
  return `
    <div class="collection">
      <button class="open" data-page="${c.id}">
        ${icon('folder')}
        <span class="collectionname">${esc(c.title)}</span>
      </button>
      <button class="iconbutton" data-collection="${c.id}" aria-label="Edit ${esc(c.title)}">${icon('edit')}</button>
    </div>`;
}

function linkcard(l,index=1) {
  return `
    <div class="link">
      <span class="link-index">${String(index).padStart(2,'0')}</span>
      <a href="${esc(l.url)}">
        ${icon('link')}
        <span class="title">${esc(l.title)}</span>
      </a>
      <button class="iconbutton" data-link="${l.id}" aria-label="Edit ${esc(l.title)}">${icon('edit')}</button>
    </div>`;
}

function content() {
  if(query)return searchResults();
  const col=data.collections.find(c=>c.id===page),cat=data.categories.find(c=>c.id===page);
  const collections=col?[]:data.collections.filter(c=>(cat?c.categoryId===cat.id:c.categoryId===null));
  const links=data.links.filter(l=>l.collectionId===(col?.id||null));
  if(page==='home'&&!data.collections.length&&!data.links.length)return `<div class="home-instrument"><section class="hero-console"><div class="hero-copy"><div class="micro-label"><span class="live-dot"></span> SYSTEM READY / NO DATA LOSS</div><div class="hero-kicker">YOUR PERSONAL<br>INFORMATION SYSTEM</div><h2>Make space<br>for <em>discovery.</em></h2><p>Build a launch surface for the places, tools, and ideas you return to.</p></div><div class="orbital-instrument"><svg viewBox="0 0 320 320" aria-hidden="true"><circle cx="160" cy="160" r="116" class="orbit orbit-dash"/><circle cx="160" cy="160" r="91" class="orbit"/><circle cx="160" cy="160" r="64" class="orbit orbit-dash"/><ellipse cx="160" cy="160" rx="47" ry="132" transform="rotate(42 160 160)" class="orbit"/><ellipse cx="160" cy="160" rx="132" ry="47" transform="rotate(-28 160 160)" class="orbit orbit-faint"/><path d="M160 18v27M160 275v27M18 160h27M275 160h27M160 64v192M64 160h192" class="orbit-strong"/><circle cx="160" cy="160" r="5" class="orbit-core"/><circle cx="250" cy="74" r="4" class="orbit-node"/></svg><div class="orbit-readout"><span>ATLAS CORE</span><b>00 / 00</b><small>AWAITING INPUT</small></div><div class="orbit-coord">X 000.00<br>Y 000.00</div></div><div class="hero-foot"><span>FIG 01 / ORBITAL INDEX</span><span>OPTICAL NAVIGATION SYSTEM</span></div></section><section class="command-grid"><div class="command-head"><div><span class="micro-label">QUICK ACCESS / 000</span><h3>Launch bays</h3></div><span class="command-hint">EMPTY SLOTS READY FOR CONFIGURATION</span></div><div class="launch-bays">${[1,2,3].map(n=>`<article class="launch-bay"><div class="bay-index">0${n}</div><div class="bay-symbol">${['↗','⌘','◎'][n-1]}</div><div class="bay-copy"><b>UNASSIGNED BAY</b><span>Configure a collection or add a link</span></div><button class="bay-action" data-bay="${n}" aria-label="Configure launch bay ${n}">+</button><div class="bay-status">STANDBY</div></article>`).join('')}</div></section><section class="empty-telemetry"><div><span class="micro-label">SYSTEM TELEMETRY</span><b>LOCAL / PRIVATE</b><small>All data stays on this computer.</small></div><div><span class="micro-label">INDEX STATUS</span><b>0 COLLECTIONS // 0 LINKS</b><small>Awaiting your first saved destination.</small></div><div><span class="micro-label">INPUT CHANNEL</span><b>SEARCH / COMMAND</b><small>Press <kbd>/</kbd> to search your Atlas.</small></div></section></div>`;
  const ghosts = col ? Math.max(3, 4 - links.length) : 0;
  const up = col ? data.categories.find(c => c.id === col.categoryId) : null;
  const back = col ? `<button class="hardware-button back" data-page="${up ? up.id : 'home'}" aria-label="Back to ${esc(up ? up.title : 'Home')}"><span aria-hidden="true">←</span><span class="back-label">${esc(up ? up.title : 'Home').toUpperCase()}</span></button>` : '';
  return `<div class="toolbar">${back}${col?`${ext?'<button id="launch" class="hardware-button">OPEN ALL ↗</button>':''}<button data-collection="${col.id}" class="hardware-button">EDIT COLLECTION</button>`:cat?`<button data-category="${cat.id}" class="hardware-button">EDIT PAGE</button>`:''}</div>${collections.length?`<h2 class="sectionlabel">COLLECTIONS <span class="sectioncount">${collections.length}</span></h2><div class="grid">${collections.map(colcard).join('')}</div>`:''}${!cat&&(links.length||col)?`<h2 class="sectionlabel">LINKS <span class="sectioncount">${links.length}</span></h2><div class="grid links-grid">${links.map((l,i)=>linkcard(l,i+1)).join('')}${Array.from({length:ghosts},(_,i)=>'<button class="ghost-bay" data-ghost-add><span class="ghost-index">'+String(links.length+i+1).padStart(2,'0')+'</span><b>UNASSIGNED SLOT</b><small>ADD LINK / EXPAND RACK</small><i>+</i></button>').join('')}</div>`:''}${!collections.length&&!links.length&&!col?'<div class="empty-panel"><span class="micro-label">NO ASSETS IN THIS SECTOR</span><h2>Nothing indexed here yet.</h2><p>Add a collection or link to populate this workspace.</p></div>':''}`;
}

// The single notes file yields at most one hit: the first line containing the query.
function notesHit(q) {
  const i = data.notes.toLowerCase().indexOf(q);
  if (i < 0) return [];
  const a = data.notes.lastIndexOf('\n', i) + 1;
  const e = data.notes.indexOf('\n', i);
  return [{ id: 'notes', type: 'Notes', title: data.notes.slice(a, e < 0 ? undefined : e).trim() || 'Notes' }];
}

function searchResults() {
  const q = query.toLowerCase();
  const items = [
    ...data.categories.map(x => ({ ...x, type: 'Page', page: x.id })),
    ...data.collections.map(x => ({ ...x, type: 'Collection', page: x.id })),
    ...data.links.map(x => ({ ...x, type: 'Link' })),
    ...notesHit(q)
  ]
    .filter(x => (x.title + ' ' + (x.url || '')).toLowerCase().includes(q))
    .slice(0, 60);

  return `
    <div class="results">
      ${
        items
          .map(x =>
            x.type === 'Link'
              ? `<a class="result" href="${esc(x.url)}">${icon('link')}<span>${esc(x.title)}</span><small>Link</small></a>`
              : `<button class="result" ${x.type === 'Notes' ? 'data-open-notes' : `data-page="${x.page}"`}>${icon(x.type === 'Notes' ? 'note' : 'folder')}<span>${esc(x.title.slice(0, 140))}</span><small>${x.type}</small></button>`
          )
          .join('') || '<div class="empty">No results</div>'
      }
    </div>`;
}

function notesPanel() {
  const r = notesRect();
  return `
    <aside class="notes" style="--notes-width:${r.w}px;--nx:${r.x}px;--ny:${r.y}px;--nh:${r.h}px">
      <div class="splitter" id="splitter" role="separator" aria-label="Resize notes width" aria-orientation="vertical" aria-valuemin="220" aria-valuemax="480" aria-valuenow="${r.w}" tabindex="0"></div>
      <div class="noteshead" id="notesHead">
        <button class="iconbutton notes-grip" id="notesGrip" aria-label="Move notes. Arrow keys move, Shift for larger steps">${icon('grip')}</button>
        <h2>Notes</h2>
        <div>
          <button class="iconbutton" id="hideNotes" aria-label="Hide notes">${icon('close')}</button>
        </div>
      </div>
      <div class="notes-list">
        <div class="note">
          <textarea id="notesText" aria-label="Notes" placeholder="Notes" maxlength="${NOTES_MAX}">${esc(data.notes)}</textarea>
        </div>
      </div>
      <div class="notes-resize" id="notesResize" role="separator" aria-label="Resize notes height" aria-orientation="horizontal" aria-valuemin="${NOTES_MIN_H}" aria-valuemax="${Math.round(r.maxH)}" aria-valuenow="${Math.round(r.h)}" tabindex="0"></div>
    </aside>`;
}

function modal(title, body) {
  flushNotes();
  const d = $('#dialog');
  d.innerHTML = `<div class="dialoghead"><h2>${esc(title)}</h2><button class="iconbutton" id="close" aria-label="Close">${icon('close')}</button></div>${body}`;
  $('#close').onclick = () => d.close();
  if (!d.open) d.showModal();
}

async function finish() {
  if (await persist()) {
    $('#dialog').close();
    render();
  }
}

function categoryEditor(id) {
  const c = data.categories.find(x => x.id === id);
  modal(
    c ? 'Edit page' : 'New page',
    `<form id="form">
      <label>Name<input name="title" value="${esc(c?.title || '')}" maxlength="120" required></label>
      <div class="actions">
        ${c ? '<button class="danger" type="button" id="remove">Delete</button>' : ''}
        <button class="primary">Save</button>
      </div>
    </form>`
  );
  $('#form').onsubmit = async e => {
    e.preventDefault();
    const name = new FormData(e.target).get('title').trim();
    if (!name) return;
    const record = { id: c?.id || uuid(), title: name };
    if (c) Object.assign(c, record);
    else data.categories.push(record);
    await finish();
  };
  if (c) {
    $('#remove').onclick = () =>
      confirmDelete('Delete page?', 'Collections move to Home.', async () => {
        data.collections.forEach(x => {
          if (x.categoryId === id) x.categoryId = null;
        });
        data.categories = data.categories.filter(x => x.id !== id);
        if (page === id) page = 'home';
        await finish();
      });
  }
}

function collectionEditor(id) {
  const c = data.collections.find(x => x.id === id);
  modal(
    c ? 'Edit collection' : 'New collection',
    `<form id="form">
      <label>Name<input name="title" value="${esc(c?.title || '')}" maxlength="120" required></label>
      <label>Page
        <select name="categoryId">
          <option value="">Home</option>
          ${data.categories.map(x => `<option value="${x.id}" ${(c ? c.categoryId === x.id : page === x.id) ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}
        </select>
      </label>
      <div class="actions">
        ${c ? '<button class="danger" type="button" id="remove">Delete</button>' : ''}
        <button class="primary">Save</button>
      </div>
    </form>`
  );
  $('#form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const name = f.get('title').trim();
    if (!name) return;
    const record = { id: c?.id || uuid(), title: name, categoryId: f.get('categoryId') || null };
    if (c) Object.assign(c, record);
    else data.collections.push(record);
    await finish();
  };
  if (c) {
    $('#remove').onclick = () =>
      confirmDelete('Delete collection?', 'Links move to Home.', async () => {
        data.links.forEach(l => {
          if (l.collectionId === id) l.collectionId = null;
        });
        data.collections = data.collections.filter(x => x.id !== id);
        if (page === id) page = 'home';
        await finish();
      });
  }
}

function linkEditor(id) {
  const l = data.links.find(x => x.id === id);
  modal(
    l ? 'Edit link' : 'New link',
    `<form id="form">
      <label>Name<input name="title" value="${esc(l?.title || '')}" maxlength="150" required></label>
      <label>URL<input name="url" type="url" value="${esc(l?.url || '')}" placeholder="https://" required></label>
      <label>Collection
        <select name="collectionId">
          <option value="">Home</option>
          ${data.collections
            .map(
              c =>
                `<option value="${c.id}" ${(l ? l.collectionId === c.id : page === c.id) ? 'selected' : ''}>${esc(c.title)}${c.categoryId ? ' · ' + esc(data.categories.find(x => x.id === c.categoryId)?.title) : ''}</option>`
            )
            .join('')}
        </select>
      </label>
      <div class="actions">
        ${l ? '<button class="danger" type="button" id="remove">Delete</button>' : ''}
        <button class="primary">Save</button>
      </div>
    </form>`
  );
  $('#form').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const u = url(f.get('url'));
    const name = f.get('title').trim();
    if (!u || !name) return notice('Enter a name and valid URL');
    const record = { id: l?.id || uuid(), title: name, url: u, collectionId: f.get('collectionId') || null };
    if (l) Object.assign(l, record);
    else data.links.push(record);
    await finish();
  };
  if (l) {
    $('#remove').onclick = () =>
      confirmDelete('Delete link?', '', async () => {
        data.links = data.links.filter(x => x.id !== id);
        await finish();
      });
  }
}

function confirmDelete(title, description, action) {
  modal(
    title,
    `${description ? `<p class="hint">${description}</p>` : ''}
    <div class="actions">
      <button id="cancel">Cancel</button>
      <button class="danger" id="confirm">Delete</button>
    </div>`
  );
  $('#cancel').onclick = () => $('#dialog').close();
  $('#confirm').onclick = action;
}

function exportData() {
  flushNotes();
  const u = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = u;
  a.download = 'atlas.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

function settings() {
  modal(
    'Settings',
    `<label>Theme
      <select id="theme">
        <option value="light" ${data.theme === 'light' ? 'selected' : ''}>Daylight (Light)</option>
        <option value="dark" ${data.theme === 'dark' ? 'selected' : ''}>Carbon (Dark)</option>
      </select>
    </label>
    <div class="syncbox">
      <span class="synclabel">Shared storage</span>
      <p class="hint" id="syncStatus">${esc(syncExplain())}</p>
      <div class="settingsrow">
        <button id="syncReconnect">Reconnect</button>
        <button id="syncResolve" ${sync.resolve ? '' : 'hidden'}>Resolve</button>
      </div>
    </div>
    <div class="settingsrow">
      <button id="export">Export</button>
      <button id="import">Import</button>
    </div>`
  );
  $('#syncReconnect').onclick = () => {
    if (!AtlasSync.supported) return;
    if (sync.mode === 'hold' && !sync.resolve) sync.mode = 'connecting';
    AtlasSync.reconnect();
    paintStore();
  };
  $('#syncResolve').onclick = () => sync.resolve && syncConflictDialog();
  $('#theme').onchange = async e => {
    data.theme = e.target.value;
    if (await persist()) render();
  };
  $('#export').onclick = exportData;
  $('#import').onclick = importData;
}

function importData() {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = '.json';
  i.onchange = async () => {
    try {
      const file = i.files[0];
      if (!file) return;
      if (file.size > 5e6) throw Error('Backup too large');
      const next = valid(JSON.parse(await file.text()));
      modal(
        'Replace Atlas?',
        `<div class="actions">
          <button id="cancel">Cancel</button>
          <button class="primary" id="replace">Replace</button>
        </div>`
      );
      $('#cancel').onclick = () => $('#dialog').close();
      $('#replace').onclick = async () => {
        data = next;
        page = 'home';
        query = '';
        await finish();
      };
    } catch (e) {
      notice(e.message);
    }
  };
  i.click();
}

function mobileNav() {
  modal(
    'Atlas',
    `${nav('home', 'Home', 'home')}
    ${data.categories.map(c => nav(c.id, c.title)).join('')}
    ${data.collections.map(c => nav(c.id, c.title)).join('')}
    <div class="settingsrow">
      <button id="mobileCategory">+ Page</button>
      <button id="mobileSettings">Settings</button>
    </div>`
  );
  $('#dialog')
    .querySelectorAll('[data-page]')
    .forEach(b => (b.onclick = () => {
      $('#dialog').close();
      go(b.dataset.page);
    }));
  $('#mobileCategory').onclick = () => categoryEditor();
  $('#mobileSettings').onclick = settings;
}

function bindContent() {
  document.querySelectorAll('[data-page]').forEach(b => (b.onclick = () => go(b.dataset.page)));
  document.querySelectorAll('[data-category]').forEach(b => (b.onclick = () => categoryEditor(b.dataset.category)));
  document.querySelectorAll('[data-collection]').forEach(b => (b.onclick = () => collectionEditor(b.dataset.collection)));
  document.querySelectorAll('[data-link]').forEach(b => (b.onclick = () => linkEditor(b.dataset.link)));
  document.querySelectorAll('[data-ghost-add]').forEach(b => (b.onclick = () => linkEditor()));
  document.querySelectorAll('[data-open-notes]').forEach(
    b =>
      (b.onclick = () => {
        ui.hidden = false;
        saveUi();
        query = '';
        render();
        $('#notesText')?.focus();
      })
  );
  if ($('#addCollection')) $('#addCollection').onclick = () => collectionEditor();
  if ($('#addLink')) $('#addLink').onclick = () => linkEditor();
  if ($('#launch')) $('#launch').onclick = () => launch(page);
}

function bind() {
  bindContent();
  if ($('#heroAddLink')) $('#heroAddLink').onclick=()=>linkEditor();
  if ($('#heroAddCollection')) $('#heroAddCollection').onclick=()=>collectionEditor();
  document.querySelectorAll('[data-bay]').forEach(b=>b.onclick=()=>Number(b.dataset.bay)===1?collectionEditor():linkEditor());
  document.querySelectorAll('[data-add-category]').forEach(b => (b.onclick = () => categoryEditor()));
  document.querySelectorAll('[data-settings]').forEach(b => (b.onclick = settings));
  if ($('#mobile')) $('#mobile').onclick = mobileNav;
  document.querySelectorAll('[data-bay]').forEach(b => (b.onclick = () => Number(b.dataset.bay) === 1 ? collectionEditor() : linkEditor()));
  $('#search').oninput = e => {
    query = e.target.value;
    $('#content').innerHTML = content();
    bindContent();
  };

  $('#search').onblur = drainInbox;

  const toggle = () => {
    flushNotes();
    ui.hidden = !ui.hidden;
    render();
    saveUi();
  };
  $('#toggleNotes').onclick = toggle;
  if ($('#hideNotes')) $('#hideNotes').onclick = toggle;

  const nt = $('#notesText');
  if (nt) {
    nt.oninput = () => {
      data.notes = nt.value;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        noteTimer = null;
        persist();
      }, 350);
    };
    nt.onblur = () => {
      flushNotes();
      drainInbox();
    };
  }

  const splitter = $('#splitter');
  if (splitter) {
    const widen = (w, right) => {
      const r = notesRect();
      ui.nw = Math.max(220, Math.min(480, w));
      ui.nx = right - ui.nw;
      ui.ny = r.y;
      ui.nh = r.h;
      notesApply(true);
    };
    splitter.onpointerdown = e => {
      if (narrow()) return;
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      const start = e.clientX, r = notesRect(), right = r.x + r.w;
      splitter.onpointermove = ev => widen(r.w + start - ev.clientX, right);
      const done = () => {
        splitter.onpointermove = null;
        saveUi();
      };
      splitter.onpointerup = done;
      splitter.onpointercancel = done;
    };
    splitter.onkeydown = e => {
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const r = notesRect();
        widen(r.w + (e.key === 'ArrowLeft' ? 20 : -20), r.x + r.w);
        saveUi();
      }
    };
  }

  const head = $('#notesHead');
  if (head) {
    const move = (x, y) => {
      ui.nx = x;
      ui.ny = y;
      ui.nh = notesRect().h;
      notesApply(true);
    };
    head.onpointerdown = e => {
      if (e.button !== 0 || narrow() || e.target.closest('button:not(#notesGrip)')) return;
      e.preventDefault();
      head.setPointerCapture(e.pointerId);
      head.classList.add('dragging');
      const r = notesRect(), sx = e.clientX, sy = e.clientY;
      head.onpointermove = ev => move(r.x + ev.clientX - sx, r.y + ev.clientY - sy);
      const done = () => {
        head.onpointermove = null;
        head.classList.remove('dragging');
        saveUi();
      };
      head.onpointerup = done;
      head.onpointercancel = done;
    };
    $('#notesGrip').onkeydown = e => {
      const step = e.shiftKey ? 80 : 20, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d || narrow()) return;
      e.preventDefault();
      const r = notesRect();
      move(r.x + d[0], r.y + d[1]);
      saveUi();
    };
  }

  const rz = $('#notesResize');
  if (rz) {
    const tall = h => {
      const r = notesRect();
      ui.nx = r.x;
      ui.ny = r.y;
      ui.nh = Math.max(NOTES_MIN_H, Math.min(h, innerHeight - STATUS_BAR - r.y));
      notesApply(true);
    };
    rz.onpointerdown = e => {
      if (narrow()) return;
      e.preventDefault();
      rz.setPointerCapture(e.pointerId);
      const sy = e.clientY, h = notesRect().h;
      rz.onpointermove = ev => tall(h + ev.clientY - sy);
      const done = () => {
        rz.onpointermove = null;
        saveUi();
      };
      rz.onpointerup = done;
      rz.onpointercancel = done;
    };
    rz.onkeydown = e => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      tall(notesRect().h + (e.key === 'ArrowDown' ? 20 : -20));
      saveUi();
    };
  }
}

async function launch(id) {
  if (!ext) return;
  const col = data.collections.find(c => c.id === id);
  const urls = [...new Set(data.links.filter(l => l.collectionId === id).map(l => url(l.url)))];
  if (!urls.length) return;
  $('#launch').disabled = true;
  try {
    const win = await chrome.windows.getCurrent();
    const tabs = await chrome.tabs.query({ windowId: win.id });
    const groups = await chrome.tabGroups.query({ windowId: win.id });
    const existing = groups.find(g => g.title === col.title);
    const ids = [];
    let first;
    for (const u of urls) {
      let t = tabs.find(t => !t.pinned && url(t.url) === u);
      if (!t) {
        t = await chrome.tabs.create({ windowId: win.id, url: u, active: false });
        tabs.push(t);
      }
      first ??= t.id;
      if (t.groupId === -1 || t.groupId === existing?.id) ids.push(t.id);
    }
    if (ids.length) {
      const gid = await chrome.tabs.group(
        existing ? { groupId: existing.id, tabIds: ids } : { createProperties: { windowId: win.id }, tabIds: ids }
      );
      await chrome.tabGroups.update(gid, { title: col.title, color: 'orange', collapsed: false });
    }
    if (first !== undefined) await chrome.tabs.update(first, { active: true });
  } catch {
    notice('Could not open collection');
  } finally {
    if ($('#launch')) $('#launch').disabled = false;
  }
}

document.addEventListener('keydown', e => {
  if ($('#dialog').open) return;
  if (((e.metaKey || e.ctrlKey) && e.key === 'k') || (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName))) {
    e.preventDefault();
    $('#search').focus();
  }
  if (e.key === 'Escape' && query) {
    query = '';
    render();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushNotes();
});

window.addEventListener('pagehide', flushNotes);

async function init() {
  let raw = null;
  let loadFailed = false;
  try {
    raw = ext ? (await chrome.storage.local.get(KEY))[KEY] : JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) {
      data = valid(raw);
      if (raw.version !== 3) await persist();
    }
  } catch {
    loadFailed = true;
    notice('Could not load data');
  }
  const savedUi = (await store.get(UI_KEY)) || {};
  for (const k of ['nx', 'ny', 'nh', 'nw']) if (Number.isFinite(savedUi[k])) ui[k] = savedUi[k];
  // Panel state used to live in the data blob; carry it over once.
  if (typeof savedUi.hidden === 'boolean') ui.hidden = savedUi.hidden;
  else if (typeof raw?.notesHidden === 'boolean') ui.hidden = raw.notesHidden;
  if (!Number.isFinite(savedUi.nw) && Number.isFinite(raw?.notesWidth)) ui.nw = raw.notesWidth;
  const cfg = await store.get(SYNC_KEY);
  if (cfg && typeof cfg === 'object') sync.cfg = { linked: !!cfg.linked, base: cfg.base && typeof cfg.base === 'object' ? cfg.base : null };
  const cached = await store.get(WX_KEY);
  if (cached && Number.isFinite(cached.ts) && wxOk(cached.d)) {
    wx = { ts: cached.ts, d: cached.d };
    wxState = Date.now() - cached.ts < WX_FRESH ? 'live' : 'cached';
  }
  // Never link to the shared files with data this browser failed to read: an empty copy could overwrite them.
  if (loadFailed) syncHold('Local data could not be read, so sync is off to protect the shared files.');
  render();
  if (!loadFailed) syncStart();
  /* decoration waits for the first paint so it never delays content */
  if (window.Entropy) requestAnimationFrame(() => requestAnimationFrame(() => Entropy.boot()));
  wxRefresh();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) wxRefresh();
});
window.addEventListener('resize', () => {
  if (!ui.hidden) requestAnimationFrame(() => notesApply(true));
});
setInterval(updateClock,1000);
setInterval(() => wxRefresh(), 30000);
init();
