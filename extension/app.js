'use strict';

const $ = s => document.querySelector(s);
const KEY = 'atlas-minimal-v1';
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
  chevron: '<path d="m9 5 7 7-7 7"/>'
};

const icon = k => `<span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true">${paths[k] || paths.folder}</svg></span>`;
const empty = () => ({ version: 2, categories: [], collections: [], links: [], notes: [], theme: 'light', notesHidden: true, notesWidth: 290 });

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

function migrate(d) {
  if (d?.version !== 1) return d;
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

function valid(raw) {
  const d = migrate(raw);
  if (
    !d ||
    d.version !== 2 ||
    !['light', 'dark'].includes(d.theme) ||
    typeof d.notesHidden !== 'boolean' ||
    !Number.isFinite(d.notesWidth) ||
    d.notesWidth < 220 ||
    d.notesWidth > 480
  ) {
    throw Error('Invalid backup');
  }
  for (const k of ['categories', 'collections', 'links', 'notes']) {
    if (!Array.isArray(d[k]) || d[k].length > 5000) throw Error('Invalid backup');
    const ids = new Set();
    for (const x of d[k]) {
      if (typeof x.id !== 'string' || !/^[-a-zA-Z0-9]{1,100}$/.test(x.id) || ids.has(x.id)) {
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
    if (c.categoryId !== null && !cats.has(c.categoryId)) throw Error('Invalid category');
  }
  for (const l of d.links) {
    if (!url(l.url) || (l.collectionId !== null && !cols.has(l.collectionId))) throw Error('Invalid link');
  }
  for (const n of d.notes) {
    if (typeof n.text !== 'string' || n.text.length > 100000 || !['home', ...cats, ...cols].includes(n.page)) {
      throw Error('Invalid note');
    }
  }
  return d;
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
    return true;
  } catch {
    notice('Could not save. Export a backup.');
    return false;
  }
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
  $('#app').innerHTML = `<div class="instrument-shell"><div class="optical-backdrop" aria-hidden="true"><div class="light-orb orb-amber"></div><div class="light-orb orb-crimson"></div><div class="light-orb orb-copper"></div><svg class="backdrop-architecture" viewBox="0 0 1200 1000" preserveAspectRatio="xMidYMid meet"><g class="architecture-static"><circle cx="650" cy="520" r="390"/><circle cx="650" cy="520" r="320"/><circle cx="650" cy="520" r="248"/><circle cx="650" cy="520" r="174"/><path d="M260 520h780M650 130v780M374 244l552 552M926 244 374 796"/><path class="architecture-dash" d="M650 130a390 390 0 0 1 390 390M650 910a390 390 0 0 1-390-390M650 200a320 320 0 0 0-320 320M970 520a320 320 0 0 1-320 320"/></g><g class="architecture-rotor"><circle cx="650" cy="520" r="430"/><path d="M650 78v28M650 934v28M208 520h28M1064 520h28M346 216l19 19M935 805l19 19M954 216l-19 19M365 805l-19 19"/><path d="M650 90v52M650 898v52M220 520h52M1028 520h52" stroke-width="1.5"/><circle cx="650" cy="90" r="4" class="architecture-node"/></g></svg><div class="horizon-beam"></div></div><header class="control-strip"><button class="brand" data-page="home" aria-label="Atlas home">${icon('atlas')}<span>ATLAS</span><small>PERSONAL SYSTEMS</small></button><div class="strip-divider"></div><div class="strip-context"><span class="live-dot"></span><span>ATLAS / ${esc(title()).toUpperCase()}</span><small>LOCAL WORKSPACE</small></div><div class="searchwrap">${icon('search')}<input class="search" id="search" type="search" aria-label="Search Atlas" placeholder="SEARCH INDEX" value="${esc(query)}"><kbd>/</kbd></div><div class="strip-telemetry"><span class="telemetry-label">LOCAL TIME</span><strong id="clock">--:--:--</strong><small id="date">---</small></div><button class="hardware-button" id="toggleNotes" aria-label="Toggle notes" aria-pressed="${!data.notesHidden}">${icon('note')}<span>NOTES</span></button><button class="hardware-button" data-settings>${icon('settings')}<span>CONFIG</span></button></header><div class="instrument-body"><aside class="instrument-rail"><div class="rail-mark">NAV<span>01</span></div>${nav('home','Home','home')}<div class="rail-rule"></div><div class="rail-caption">CATEGORIES</div><div class="categories">${categoryMarkup}</div><button class="rail-add" data-add-category>${icon('plus')}<span>NEW CATEGORY</span></button><div class="rail-bottom"><span>SYS</span><b>ONLINE</b></div></aside><main class="main-stage"><div class="stage-heading"><div class="stage-title"><div class="stage-title-copy"><div class="eyebrow">PERSONAL INFORMATION SYSTEM <span>// 0.5</span></div><h1 id="pagetitle">${esc(title())}</h1></div><div class="heading-instrument"><svg viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="69" class="heading-ring"/><circle cx="90" cy="90" r="52" class="heading-ring faint"/><circle cx="90" cy="90" r="36" class="heading-ring dashed"/><circle cx="90" cy="90" r="73" class="heading-degree"/><g class="heading-orbit"><ellipse cx="90" cy="90" rx="28" ry="78" transform="rotate(38 90 90)" class="heading-ring"/><circle cx="140" cy="39" r="3" class="heading-node"/></g><path d="M90 7v12M90 161v12M7 90h12M161 90h12M32 32l8 8M140 140l8 8M148 32l-8 8M40 140l-8 8" class="heading-cross"/></svg><div class="heading-readout"><b>ATLAS / CORE</b><span id="headingDate">-- / -- / ----</span><small>LOCAL / ACTIVE</small></div></div></div><div class="stage-actions"><button class="hardware-button" id="addCollection">+ COLLECTION</button><button class="hardware-button primary" id="addLink">+ LINK</button></div></div><div class="stage-rule"><span></span><small>INTERFACE / ${String(data.links.length).padStart(3,'0')} ASSETS INDEXED</small><i></i></div><section class="content" id="content">${content()}</section>${data.notesHidden ? '' : notesPanel()}</main></div></div>`;
  bind(); updateClock();
}
function updateClock(){const n=new Date();if($('#clock'))$('#clock').textContent=n.toLocaleTimeString([],{hour12:false});const d=n.toLocaleDateString([],{weekday:'short',month:'short',day:'2-digit',year:'numeric'}).toUpperCase();if($('#date'))$('#date').textContent=d;if($('#headingDate'))$('#headingDate').textContent=d;}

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
  if(page==='home'&&!data.collections.length&&!data.links.length)return `<div class="home-instrument"><section class="hero-console"><div class="hero-copy"><div class="micro-label"><span class="live-dot"></span> SYSTEM READY / NO DATA LOSS</div><div class="hero-kicker">YOUR PERSONAL<br>INFORMATION SYSTEM</div><h2>Make space<br>for <em>discovery.</em></h2><p>Build a launch surface for the places, tools, and ideas you return to.</p></div><div class="orbital-instrument"><svg viewBox="0 0 320 320" aria-hidden="true"><circle cx="160" cy="160" r="116" class="orbit orbit-dash"/><circle cx="160" cy="160" r="91" class="orbit"/><circle cx="160" cy="160" r="64" class="orbit orbit-dash"/><ellipse cx="160" cy="160" rx="47" ry="132" transform="rotate(42 160 160)" class="orbit"/><ellipse cx="160" cy="160" rx="132" ry="47" transform="rotate(-28 160 160)" class="orbit orbit-faint"/><path d="M160 18v27M160 275v27M18 160h27M275 160h27M160 64v192M64 160h192" class="orbit-strong"/><circle cx="160" cy="160" r="5" class="orbit-core"/><circle cx="250" cy="74" r="4" class="orbit-node"/></svg><div class="orbit-readout"><span>ATLAS CORE</span><b>00 / 00</b><small>AWAITING INPUT</small></div><div class="orbit-coord">X 000.00<br>Y 000.00</div></div><div class="hero-foot"><span>FIG 01 / ORBITAL INDEX</span><span>OPTICAL NAVIGATION SYSTEM</span></div></section><section class="command-grid"><div class="command-head"><div><span class="micro-label">QUICK ACCESS / 000</span><h3>Launch bays</h3></div><span class="command-hint">EMPTY SLOTS READY FOR CONFIGURATION</span></div><div class="launch-bays">${[1,2,3].map(n=>`<article class="launch-bay"><div class="bay-index">0${n}</div><div class="bay-symbol">${['↗','⌘','◎'][n-1]}</div><div class="bay-copy"><b>UNASSIGNED BAY</b><span>Configure a collection or add a link</span></div><button class="bay-action" data-bay="${n}" aria-label="Configure launch bay ${n}">+</button><div class="bay-status">STANDBY</div></article>`).join('')}</div></section><section class="empty-telemetry"><div><span class="micro-label">SYSTEM TELEMETRY</span><b>LOCAL / PRIVATE</b><small>All data remains in this browser profile.</small></div><div><span class="micro-label">INDEX STATUS</span><b>0 COLLECTIONS // 0 LINKS</b><small>Awaiting your first saved destination.</small></div><div><span class="micro-label">INPUT CHANNEL</span><b>SEARCH / COMMAND</b><small>Press <kbd>/</kbd> to search your Atlas.</small></div></section></div>`;
  const ghosts = col ? Math.max(3, 4 - links.length) : 0;
  return `<div class="toolbar">${col?`${ext?'<button id="launch" class="hardware-button">OPEN ALL ↗</button>':''}<button data-collection="${col.id}" class="hardware-button">EDIT COLLECTION</button>`:cat?`<button data-category="${cat.id}" class="hardware-button">EDIT CATEGORY</button>`:''}</div>${collections.length?`<h2 class="sectionlabel">COLLECTIONS <span class="sectioncount">${collections.length}</span></h2><div class="grid">${collections.map(colcard).join('')}</div>`:''}${!cat&&(links.length||col)?`<h2 class="sectionlabel">LINKS <span class="sectioncount">${links.length}</span></h2><div class="grid links-grid">${links.map((l,i)=>linkcard(l,i+1)).join('')}${Array.from({length:ghosts},(_,i)=>'<button class="ghost-bay" data-ghost-add><span class="ghost-index">'+String(links.length+i+1).padStart(2,'0')+'</span><b>UNASSIGNED SLOT</b><small>ADD LINK / EXPAND RACK</small><i>+</i></button>').join('')}</div>`:''}${!collections.length&&!links.length&&!col?'<div class="empty-panel"><span class="micro-label">NO ASSETS IN THIS SECTOR</span><h2>Nothing indexed here yet.</h2><p>Add a collection or link to populate this workspace.</p></div>':''}`;
}

function searchResults() {
  const q = query.toLowerCase();
  const items = [
    ...data.categories.map(x => ({ ...x, type: 'Category', page: x.id })),
    ...data.collections.map(x => ({ ...x, type: 'Collection', page: x.id })),
    ...data.links.map(x => ({ ...x, type: 'Link' })),
    ...data.notes.map(x => ({ ...x, title: x.text, type: 'Note' }))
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
              : `<button class="result" data-${x.type === 'Note' ? 'note-page' : 'page'}="${x.page}">${icon(x.type === 'Note' ? 'note' : 'folder')}<span>${esc(x.title.slice(0, 140))}</span><small>${x.type}</small></button>`
          )
          .join('') || '<div class="empty">No results</div>'
      }
    </div>`;
}

function notesPanel() {
  return `
    <aside class="notes" style="--notes-width:${data.notesWidth}px">
      <div class="splitter" id="splitter" role="separator" aria-label="Resize notes" aria-orientation="vertical" aria-valuemin="220" aria-valuemax="480" aria-valuenow="${data.notesWidth}" tabindex="0"></div>
      <div class="noteshead">
        <h2>Notes</h2>
        <div>
          <button class="iconbutton" id="addNote" aria-label="Add note">${icon('plus')}</button>
          <button class="iconbutton" id="hideNotes" aria-label="Hide notes">${icon('close')}</button>
        </div>
      </div>
      ${data.notes
        .filter(n => n.page === page)
        .map(
          n => `
        <div class="note">
          <textarea data-note="${n.id}" aria-label="Note" placeholder="Note" maxlength="100000">${esc(n.text)}</textarea>
          <button class="iconbutton" data-delete-note="${n.id}" aria-label="Delete note">${icon('close')}</button>
        </div>`
        )
        .join('')}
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
    c ? 'Edit category' : 'New category',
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
      confirmDelete('Delete category?', 'Collections move to Home.', async () => {
        data.collections.forEach(x => {
          if (x.categoryId === id) x.categoryId = null;
        });
        data.notes.forEach(n => {
          if (n.page === id) n.page = 'home';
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
      <label>Category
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
      confirmDelete('Delete collection?', 'Links and notes move to Home.', async () => {
        data.links.forEach(l => {
          if (l.collectionId === id) l.collectionId = null;
        });
        data.notes.forEach(n => {
          if (n.page === id) n.page = 'home';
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
    <div class="settingsrow">
      <button id="export">Export</button>
      <button id="import">Import</button>
    </div>`
  );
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
      <button id="mobileCategory">+ Category</button>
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
  document.querySelectorAll('[data-note-page]').forEach(
    b =>
      (b.onclick = () => {
        data.notesHidden = false;
        go(b.dataset.notePage);
        persist();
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

  const toggle = async () => {
    flushNotes();
    data.notesHidden = !data.notesHidden;
    render();
    await persist();
  };
  $('#toggleNotes').onclick = toggle;
  if ($('#hideNotes')) $('#hideNotes').onclick = toggle;

  if ($('#addNote')) {
    $('#addNote').onclick = async () => {
      flushNotes();
      data.notes.push({ id: uuid(), page, text: '' });
      render();
      await persist();
      const ts = document.querySelectorAll('[data-note]');
      ts[ts.length - 1]?.focus();
    };
  }

  document.querySelectorAll('[data-note]').forEach(t => {
    t.oninput = () => {
      const n = data.notes.find(n => n.id === t.dataset.note);
      n.text = t.value;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        noteTimer = null;
        persist();
      }, 350);
    };
    t.onblur = flushNotes;
  });

  document.querySelectorAll('[data-delete-note]').forEach(
    b =>
      (b.onclick = () =>
        confirmDelete('Delete note?', '', async () => {
          data.notes = data.notes.filter(n => n.id !== b.dataset.deleteNote);
          await finish();
        }))
  );

  const splitter = $('#splitter');
  if (splitter) {
    const resize = w => {
      data.notesWidth = Math.max(220, Math.min(480, w));
      $('.notes').style.setProperty('--notes-width', data.notesWidth + 'px');
      splitter.setAttribute('aria-valuenow', data.notesWidth);
    };
    splitter.onpointerdown = e => {
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      const start = e.clientX;
      const width = data.notesWidth;
      splitter.onpointermove = ev => resize(width + start - ev.clientX);
      splitter.onpointerup = () => {
        splitter.onpointermove = null;
        persist();
      };
      splitter.onpointercancel = () => {
        splitter.onpointermove = null;
        persist();
      };
    };
    splitter.onkeydown = e => {
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        resize(data.notesWidth + (e.key === 'ArrowLeft' ? 20 : -20));
        persist();
      }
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
  try {
    const raw = ext ? (await chrome.storage.local.get(KEY))[KEY] : JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) {
      data = valid(raw);
      if (raw.version === 1) await persist();
    }
  } catch {
    notice('Could not load data');
  }
  render();
}

setInterval(updateClock,1000);
init();
