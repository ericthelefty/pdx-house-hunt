// PDX House Hunt — listings + map
const WALK_M = 800; // ~10-minute walk
const CATS = {
  grocery: { label: 'Grocery', plural: 'groceries', q: 'nwr["shop"~"^(supermarket|grocery|greengrocer)$"]', color: '#d9822b' },
  park:    { label: 'Park',    plural: 'parks',     q: 'nwr["leisure"="park"]["name"]',                      color: '#3b8a4e' },
  coffee:  { label: 'Coffee',  plural: 'coffee',    q: 'nwr["amenity"="cafe"]',                              color: '#7a4e2d' },
  bar:     { label: 'Bar',     plural: 'bars',      q: 'nwr["amenity"~"^(bar|pub|biergarten)$"]',             color: '#7c3aed' },
  brewery: { label: 'Brewery', plural: 'breweries', color: '#c99a06' },
  restaurant: { label: 'Restaurant', plural: 'restaurants', color: '#d6336c' },
  library: { label: 'Library', plural: 'libraries', color: '#1c7ed6' },
};
const DEFAULT_OFF = Object.keys(CATS); // every place layer starts hidden; turn them on from the Nearby panel
// one solid heart shape for every heart in the app: filled red when saved, red outline when not
const HEART_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21.2l-1.45-1.32C5.4 15.24 2 12.16 2 8.4 2 5.32 4.42 2.9 7.5 2.9c1.74 0 3.41.81 4.5 2.09A5.98 5.98 0 0 1 16.5 2.9C19.58 2.9 22 5.32 22 8.4c0 3.76-3.4 6.84-8.55 11.49L12 21.2z"/></svg>';
const STATUS = [['new','New'],['interested','Interested'],['contacted','Contacted'],['toured','Toured'],['pass','Pass']];
const OLD_STATUS_KEY = 'pdx-house-hunt-status-v1';
const NAME_KEY = 'pdx-house-hunt-name';

// ---------- shared edits (Supabase, misc-projects project, househunt schema) ----------
const SB_URL = 'https://rwgnqoekvafejhltqhri.supabase.co/rest/v1/listing_edits';
const SB_KEY = 'sb_publishable_eK00y0GIVEUcxrL_WwFZSQ_j69dqjnW'; // publishable key: safe in the browser; access is limited by row-level security
const sbHeaders = { apikey: SB_KEY, 'Content-Type': 'application/json', 'Accept-Profile': 'househunt', 'Content-Profile': 'househunt' };
let EDITS = {};          // listing_id -> { data, updated_by, updated_at }
let editsOk = null;      // null = loading, true, false
let editsSig = '';
async function loadEdits() {
  try {
    const r = await fetch(SB_URL + '?select=listing_id,data,updated_by,updated_at', { headers: sbHeaders, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = await r.json();
    const sig = JSON.stringify(rows.map(x => [x.listing_id, x.updated_at]).sort());
    const changed = sig !== editsSig;
    editsSig = sig; EDITS = Object.fromEntries(rows.map(x => [x.listing_id, x])); editsOk = true;
    return changed;
  } catch (e) { console.warn('Could not load shared edits', e); const was = editsOk; editsOk = false; return was !== false; }
}
async function saveEdit(id, patch) {
  const base = BASE.find(b => b.id === id) || {};
  const data = { ...(EDITS[id]?.data || {}), ...patch };
  for (const k of Object.keys(data)) if ((data[k] == null && (base[k] == null || k === 'photo' || k === 'fav')) || data[k] === base[k] || (data[k] === '' && base[k] == null)) delete data[k]; // keep only real changes
  const row = { listing_id: id, data, updated_by: myName() || null };
  const r = await fetch(SB_URL + '?on_conflict=listing_id', {
    method: 'POST', headers: { ...sbHeaders, Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row)
  });
  if (!r.ok) throw new Error('Save failed (HTTP ' + r.status + ')');
  const [saved] = await r.json();
  EDITS[id] = saved;
  applyEdits();
}
function myName() { try { return localStorage.getItem(NAME_KEY) || ''; } catch (e) { return ''; } }
function setMyName(n) { try { localStorage.setItem(NAME_KEY, n); } catch (e) {} }
let BASE = [];
let PHOTOS = {}; // id -> { file } saved copies from photos/index.json
function photoCandidates(l) {
  const out = [];
  if (l._edit && l._edit.data && l._edit.data.photo) out.push(l._edit.data.photo);
  const base = BASE.find(b => b.id === l.id);
  const saved = PHOTOS[l.id];
  if (saved && base && saved.source === base.photo && !(l._edit && l._edit.data && l._edit.data.photo)) out.push('photos/' + saved.file);
  if (base && base.photo) out.push(base.photo);
  return [...new Set(out)];
}
function photoEl(l, cls) {
  const srcs = photoCandidates(l);
  const wrap = el('div', 'photo ' + cls);
  if (!srcs.length) { wrap.classList.add('none'); wrap.append(el('span', null, 'No photo')); return wrap; }
  const img = el('img'); img.alt = 'Photo of ' + l.address; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
  let i = 0;
  img.src = srcs[0];
  img.addEventListener('error', () => {
    i++;
    if (i < srcs.length) img.src = srcs[i];
    else { img.remove(); wrap.classList.add('none'); wrap.append(el('span', null, 'Photo unavailable')); }
  });
  wrap.append(img);
  return wrap;
}
function applyEdits() {
  D.listings = BASE.map(b => EDITS[b.id] ? { ...b, ...EDITS[b.id].data, _edit: EDITS[b.id] } : b);
}
// one-time: move statuses saved on this device (older version) into the shared list
async function migrateLocalStatuses() {
  let old = {}; try { old = JSON.parse(localStorage.getItem(OLD_STATUS_KEY) || '{}'); } catch (e) { return; }
  for (const [id, status] of Object.entries(old)) {
    if (!BASE.some(b => b.id === id) || EDITS[id]?.data?.status) continue;
    try { await saveEdit(id, { status }); } catch (e) { return; }
  }
  try { localStorage.removeItem(OLD_STATUS_KEY); } catch (e) {}
}

const $ = id => document.getElementById(id);
const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
const money = n => '$' + n.toLocaleString();
const st = l => l.status || 'new';
const TYPES = [['house', 'House'], ['townhouse', 'Townhouse'], ['duplex', 'Duplex / plex']];
const typeOf = l => l.type || 'house';
const typeTag = l => typeOf(l) === 'house' ? [] : [el('span', 'tag type', TYPES.find(t => t[0] === typeOf(l))[1])];
const isMatch = l => l.yard === 'yes' && l.dishwasher === 'yes' && l.laundry === 'yes';
const dist = (a, b, c, d) => { const R = 6371000, r = Math.PI / 180; const x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.sqrt(x * x + y * y) * R; };
const walkMin = m => Math.max(1, Math.round(m * 1.25 / 80)); // street detour factor, ~80 m/min
const fmtDist = m => { const mi = m / 1609.34; return (mi < 0.1 ? Math.round(m * 3.28) + ' ft' : mi.toFixed(1) + ' mi') + ' · ' + walkMin(m) + ' min walk'; };
// availability: listings store an ISO date ('' = not listed); dates on or before today mean "available now"
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const isISO = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
// Walk Score®, Transit Score®, Bike Score® (shown on Redfin, which owns Walk Score)
function scoreEl(l) {
  if (l.walk == null && l.transit == null && l.bike == null) return null;
  const a = el('a', 'scores');
  a.href = `https://www.walkscore.com/score/${encodeURIComponent(l.address + ' Portland OR').replace(/%20/g, '+')}/lat=${l.lat}/lng=${l.lng}`;
  a.target = '_blank'; a.rel = 'noopener'; a.title = 'Walk Score details';
  a.addEventListener('click', e => e.stopPropagation());
  const part = (label, v) => { if (v == null) return; const s = el('span', 'sc'); s.append(el('b', null, String(v)), document.createTextNode(' ' + label)); a.append(s); };
  part('Walk', l.walk); part('Transit', l.transit); part('Bike', l.bike);
  a.append(el('span', 'ws', 'Walk Score®'));
  return a;
}
function availInfo(l) {
  if (l.gone) return { text: 'Off the market', cls: 'gone', sort: '9999z' };
  const v = l.available;
  if (!v) return { text: 'Availability not listed', cls: 'unk', sort: '9999' };
  if (!isISO(v)) return { text: 'Avail. ' + v, cls: '', sort: '9998' };
  if (v <= todayISO()) return { text: 'Available now', cls: 'now', sort: '0000' };
  const d = new Date(v + 'T12:00:00');
  return { text: 'Avail. ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), cls: '', sort: v };
}
const isMobile = () => window.matchMedia('(max-width:760px)').matches;

let D = null, selected = null, latest = '';
let markers = {};
let mapFitted = false;

// ---------- map ----------
const map = L.map('map', { zoomControl: true }).setView([45.53, -122.64], 12);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);
const walkLayer = L.layerGroup().addTo(map);
const listingLayer = L.layerGroup().addTo(map);
const poiLayers = Object.fromEntries(Object.keys(CATS).map(k => [k, L.layerGroup()]));
const nearLayer = L.layerGroup().addTo(map);

// legend + fit control
const Legend = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const d = L.DomUtil.create('div', 'legend');
    const t = L.DomUtil.create('button', 'lgtoggle', d); t.type = 'button';
    const body = L.DomUtil.create('div', 'lgbody', d);
    body.innerHTML = '<span class="pin match sw">$2.4k</span> Yard, dishwasher &amp; W/D confirmed' +
      '<span class="pin sw">$2.4k</span> Not yet confirmed' +
      '<span class="pin pass sw">$2.4k</span> Passed' +
      '<span class="pinnew sw">NEW</span> Added in the latest refresh';
    const b = L.DomUtil.create('button', 'fit', body); b.type = 'button'; b.textContent = 'Fit to results';
    L.DomEvent.disableClickPropagation(d);
    b.addEventListener('click', fitToResults);
    // on phones the key starts minimized; the choice is remembered on this device
    let min = window.matchMedia('(max-width:760px)').matches;
    try { const v = localStorage.getItem('pdx-legend-min'); if (v !== null) min = v === '1'; } catch (e) {}
    const set = m => { min = m; d.classList.toggle('min', m); t.textContent = m ? 'Key' : '×'; t.title = m ? 'Show map key' : 'Hide map key'; t.setAttribute('aria-expanded', String(!m)); };
    set(min);
    t.addEventListener('click', () => { set(!min); try { localStorage.setItem('pdx-legend-min', min ? '1' : '0'); } catch (e) {} });
    return d;
  }
});
map.addControl(new Legend());

function pinIcon(l) {
  const cls = 'pin' + (isMatch(l) ? ' match' : '') + (st(l) === 'pass' ? ' pass' : '') + (selected === l.id ? ' sel' : '');
  const isNew = latest && l.firstSeen === latest && st(l) !== 'pass';
  return L.divIcon({ className: 'pin-icon', html: `<span class="${cls}">${isNew ? '<b class="pinnew">NEW</b>' : ''}${isFav(l) ? '<svg class="pinheart" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.2l-1.45-1.32C5.4 15.24 2 12.16 2 8.4 2 5.32 4.42 2.9 7.5 2.9c1.74 0 3.41.81 4.5 2.09A5.98 5.98 0 0 1 16.5 2.9C19.58 2.9 22 5.32 22 8.4c0 3.76-3.4 6.84-8.55 11.49L12 21.2z"/></svg>' : ''}${'$' + (l.price / 1000).toFixed(1) + 'k'}</span>`, iconSize: [0, 0] });
}

function popupFor(l, done) {
  const d = el('div', 'pop');
  d.addEventListener('click', e => e.stopPropagation());
  const heroWrap = el('div', 'herowrap'); heroWrap.append(photoEl(l, 'hero'), heartButton(l), streetViewLink(l)); d.append(heroWrap);
  const av = availInfo(l);
  const r = el('div', 'row'); r.append(el('span', 'price', money(l.price)), el('span', 'addr', l.address)); d.append(r);
  d.append(el('div', 'avail ' + av.cls, av.text));
  const meta = [`${l.beds} bd`, `${l.baths} ba`]; if (l.sqft) meta.push(l.sqft.toLocaleString() + ' sq ft');
  d.append(el('div', 'meta', meta.join(' · ')));
  const tags = el('div', 'tags'); tags.append(el('span', 'tag src', l.source), ...areaTags(l), ...typeTag(l), tag('Yard', l.yard), tag('Dishwasher', l.dishwasher), tag('W/D', l.laundry)); d.append(tags);
  const sc = scoreEl(l); if (sc) d.append(sc);
  if (l.notes) d.append(el('div', 'notes', l.notes));
  const act = el('div', 'actions');
  act.append(statusSelect(l), editButton(l));
  const a = el('a', null, 'Open listing ↗'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; act.append(a);
  d.append(act);
  if (hasDetailEdits(l)) d.append(editedLine(l));
  const near = el('div', 'near'); d.append(near);
  loadNearby(l, near, done);
  return d;
}

// ---------- saved places (places.json, refreshed by a GitHub Action) ----------
let PLACES = [];
let CHAINS = [];
const CHAIN_STYLE = { 'New Seasons': 'ns', "Trader Joe's": 'tj', 'Fred Meyer': 'fm', 'Whole Foods': 'wf' };
const chainLayer = L.layerGroup();
// ---- "10-minute walk" filter: click a labeled grocery store to show only homes near it ----
// Uses the same 10-minute-walk distance (WALK_M) as the "nearby" counts on each listing.
let walkStore = null;                 // the chain store currently filtering, or null
const walkCircle = L.circle([0, 0], { radius: WALK_M, color: '#1f6f5c', weight: 2, dashArray: '6 6', fillColor: '#1f6f5c', fillOpacity: .07, interactive: false });
function metersBetween(a, b, c, d) {
  const R = 6371000, r = Math.PI / 180, dLat = (c - a) * r, dLng = (d - b) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const inWalk = l => !walkStore || (l.lat != null && l.lng != null && metersBetween(walkStore.lat, walkStore.lng, l.lat, l.lng) <= WALK_M);
function setWalkStore(c) {
  walkStore = walkStore === c ? null : c;
  if (walkStore) { walkCircle.setLatLng([c.lat, c.lng]).addTo(map); map.fitBounds(walkCircle.getBounds(), { padding: [40, 40], maxZoom: 15 }); }
  else map.removeLayer(walkCircle);
  drawChains(); render();
}
function drawChains() {
  chainLayer.clearLayers();
  for (const c of CHAINS) {
    const on = walkStore === c;
    const icon = L.divIcon({ className: 'chain-icon', html: `<span class="chain ${CHAIN_STYLE[c.chain] || ''}${on ? ' on' : ''}"><i></i><b>${c.chain}</b></span>`, iconSize: [0, 0] });
    L.marker([c.lat, c.lng], { icon, zIndexOffset: on ? 500 : -500, keyboard: false, bubblingMouseEvents: false })
      .bindTooltip(`${c.chain} ${c.name}${c.street ? ' · ' + c.street : ''}<br><span class="tipnote">${on ? 'Click to show all homes again' : 'Click to show homes within a 10-minute walk'}</span>`, { direction: 'top', offset: [0, -10] })
      .on('click', e => { L.DomEvent.stopPropagation(e); setWalkStore(c); })
      .addTo(chainLayer);
  }
}
function updateChainLayer() {
  const on = $('chainToggle').checked;
  on ? chainLayer.addTo(map) : map.removeLayer(chainLayer);
  $('map').classList.toggle('chain-dots', map.getZoom() < 12);   // names show from zoom 12; dots below that
}
let placesStatus = 'loading'; // loading | ok | missing
const canvas = L.canvas({ padding: 0.5 });
function drawPlaces() {
  for (const k in poiLayers) poiLayers[k].clearLayers();
  for (const p of PLACES) {
    const def = CATS[p.cat]; if (!def) continue;
    L.circleMarker([p.lat, p.lng], { renderer: canvas, radius: p.cat === 'park' || p.cat === 'library' || p.cat === 'brewery' ? 6 : 4.5, color: '#fff', weight: 1.2, fillColor: def.color, fillOpacity: .9 })
      .bindTooltip(`${p.name || '(unnamed)'} · ${def.label}`).addTo(poiLayers[p.cat]);
  }
  updateLayerVisibility();
}
function updateLayerVisibility() {
  const hint = $('poiHint');
  const zoomed = map.getZoom() >= 13;
  document.querySelectorAll('[data-poi]').forEach(c => {
    const layer = poiLayers[c.dataset.poi];
    (c.checked && zoomed) ? layer.addTo(map) : map.removeLayer(layer);
  });
  if (placesStatus === 'loading') hint.textContent = 'Loading places…';
  else if (placesStatus === 'missing') hint.textContent = 'Nearby places are still being collected. Check back soon.';
  else hint.textContent = zoomed ? 'Places within a mile of each house' : 'Zoom in to see places';
}
document.querySelectorAll('[data-poi]').forEach(c => { c.checked = !DEFAULT_OFF.includes(c.dataset.poi); c.addEventListener('change', updateLayerVisibility); });
map.on('zoomend', updateLayerVisibility);
map.on('zoomend', () => $('map').classList.toggle('chain-dots', map.getZoom() < 12));
$('chainToggle').addEventListener('change', updateChainLayer);

// nearest-of-each + 10-minute-walk counts for one listing
function loadNearby(l, box, done) {
  box.replaceChildren();
  if (placesStatus !== 'ok') {
    box.append(el('span', 'loading', placesStatus === 'loading' ? 'Loading nearby places…' : 'Nearby places are still being collected. Check back soon.'));
    return;
  }
  const pois = PLACES.map(p => ({ ...p, m: dist(l.lat, l.lng, p.lat, p.lng) })).filter(p => p.m <= 1600);
  const counts = el('div', 'counts');
  counts.append(el('span', 'counts-title', 'Within a 10-min walk:'));
  for (const [cat, def] of Object.entries(CATS)) {
    const n = pois.filter(p => p.cat === cat && p.m <= WALK_M).length;
    const c = el('span', 'count'); c.append(el('span', 'dot ' + cat), document.createTextNode(`${n} ${n === 1 ? def.label.toLowerCase() : def.plural}`));
    counts.append(c);
  }
  box.append(counts);
  const grid = el('div', 'nearest');
  if (selected === l.id) nearLayer.clearLayers();
  for (const [cat, def] of Object.entries(CATS)) {
    const best = pois.filter(p => p.cat === cat && p.name).sort((a, b) => a.m - b.m)[0];
    grid.append(el('span', 'dot ' + cat));
    if (best) {
      grid.append(el('span', 'n', best.name), el('span', 'd', fmtDist(best.m)));
      if (selected === l.id)
        L.circleMarker([best.lat, best.lng], { radius: 8, color: '#fff', weight: 2.5, fillColor: def.color, fillOpacity: 1 })
          .bindTooltip(`Nearest ${def.label.toLowerCase()}: ${best.name} · ${fmtDist(best.m)}`).addTo(nearLayer);
    } else grid.append(el('span', 'n', 'None within 1 mile'), el('span', 'd', ''));
  }
  box.append(grid);
  if (done) done();
}

// ---------- list ----------
function tag(label, val) {
  if (val === 'patio') return el('span', 'tag', 'Patio only');
  const cls = val === 'yes' || val === 'small OK' ? 'yes' : val === '?' ? 'unk' : '';
  return el('span', 'tag ' + cls, label + (val === '?' ? ' ?' : val === 'no' ? ' ✕' : ' ✓'));
}
function statusSelect(l) {
  const sel = el('select'); for (const [v, t] of STATUS) { const o = el('option', null, t); o.value = v; sel.append(o); }
  sel.value = st(l);
  sel.addEventListener('click', e => e.stopPropagation());
  sel.addEventListener('change', async () => {
    sel.disabled = true;
    try { await saveEdit(l.id, { status: sel.value }); render(); }
    catch (e) { toast('Couldn’t save — ' + e.message); sel.value = st(l); sel.disabled = false; }
  });
  return sel;
}
function filtered() {
  const sg = $('fGone').checked;
  const goneFavs = D.listings.filter(l => l.gone && isFav(l)).length;
  $('fGoneLbl').hidden = !goneFavs; $('goneCount').textContent = goneFavs ? `(${goneFavs})` : '';
  const ft = $('fType').value, fs = $('fSource').value, fst = $('fStatus').value, m = $('fMatch').checked, sp = $('fPass').checked, fv = $('fFav').checked;
  const rows = D.listings.filter(l => (!l.gone || (isFav(l) && sg)) && (!fv || isFav(l)) && (!ft || typeOf(l) === ft) && (!fs || l.source === fs) && (!fst || st(l) === fst) && (!m || isMatch(l)) && (sp || fst === 'pass' || st(l) !== 'pass') && inWalk(l) && inAreaFilter(l) && hwyOk(l));
  const s = $('sort').value;
  rows.sort((a, c) => s === 'areas' ? (areasOf(c).length > 0) - (areasOf(a).length > 0) || c.firstSeen.localeCompare(a.firstSeen) || a.price - c.price : s === 'avail' ? availInfo(a).sort.localeCompare(availInfo(c).sort) || (a.price - c.price) : s === 'price' ? a.price - c.price : s === 'priceDesc' ? c.price - a.price : s === 'beds' ? (c.beds - a.beds) || (a.price - c.price)
    : (c.firstSeen.localeCompare(a.firstSeen)) || (isMatch(c) - isMatch(a)) || a.source.localeCompare(c.source));
  return rows;
}
function render() {
  const rows = filtered();
  const list = $('list'); list.replaceChildren();
  listingLayer.clearLayers(); markers = {};
  $('count').textContent = `${rows.length} of ${D.listings.filter(l => !l.gone || (isFav(l) && $('fGone').checked)).length} homes` + ($('fFav').checked ? ' · favorites' : '') + areaCountText();
  const wb = $('walkBanner');
  if (walkStore) {
    wb.replaceChildren(el('span', '', `Within a 10-minute walk of ${walkStore.chain} ${walkStore.name}`), el('button', 'linkbtn', 'Show all homes'));
    wb.querySelector('button').onclick = () => setWalkStore(walkStore);
    wb.hidden = false;
  } else wb.hidden = true;
  if (!rows.length) list.append(el('div', 'empty', walkStore ? 'No homes within a 10-minute walk of this store match your filters.' : $('fFav').checked ? 'No favorites yet. Tap the heart on a listing to save it here.' : 'No listings match these filters.'));
  for (const l of rows) {
    const it = el('div', 'item' + (isMatch(l) ? ' match' : '') + (st(l) === 'pass' ? ' dim' : '') + (selected === l.id ? ' sel' : ''));
    it.id = 'item-' + l.id;
    it.append(photoEl(l, 'thumb'), heartButton(l), streetViewLink(l));
    const body = el('div', 'ibody'); it.append(body);
    const r1 = el('div', 'row');
    const av = availInfo(l);
    r1.append(el('span', 'price', money(l.price)), el('span', 'addr', l.address), el('span', 'avail ' + av.cls, av.text));
    if (l.firstSeen === latest) r1.append(el('span', 'new', 'New'));
    body.append(r1);
    const meta = [`${l.beds} bd`, `${l.baths} ba`]; if (l.sqft) meta.push(l.sqft.toLocaleString() + ' sq ft'); if (l.area) meta.push(l.area);
    body.append(el('div', 'meta', (l.title && l.title !== 'House for rent' ? l.title + ' · ' : '') + meta.join(' · ')));
    const tags = el('div', 'tags');
    tags.append(el('span', 'tag src', l.source), ...areaTags(l), ...hwyTag(l), ...typeTag(l), tag('Yard', l.yard), tag('Dishwasher', l.dishwasher), tag('W/D', l.laundry), tag('Dogs', l.dogs));
    body.append(tags);
    const sc = scoreEl(l); if (sc) body.append(sc);
    if (l.notes) body.append(el('div', 'notes', l.notes));
    const act = el('div', 'actions');
    act.append(statusSelect(l), editButton(l));
    const a = el('a', null, 'Open listing ↗'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener';
    a.addEventListener('click', e => e.stopPropagation());
    act.append(a);
    if (!l.lat) act.append(el('span', 'notes', 'No address to map'));
    body.append(act);
    if (hasDetailEdits(l)) body.append(editedLine(l));
    if (selected === l.id && l.lat) { const box = el('div', 'near'); body.append(box); loadNearby(l, box); }
    it.addEventListener('click', () => select(l.id, true));
    it.addEventListener('mouseenter', () => hover(l.id, true));
    it.addEventListener('mouseleave', () => hover(l.id, false));
    list.append(it);
    if (l.lat) {
      const mk = L.marker([l.lat, l.lng], { icon: pinIcon(l), zIndexOffset: selected === l.id ? 1000 : (latest && l.firstSeen === latest && st(l) !== 'pass') ? 700 : isMatch(l) ? 500 : 0, riseOnHover: true })
        .bindTooltip(`${money(l.price)} · ${l.beds}bd/${l.baths}ba · ${l.address} · ${availInfo(l).text}`, { direction: 'top', offset: [0, -24] })
        .on('click', () => select(l.id, false));
      mk.addTo(listingLayer); markers[l.id] = mk;
    }
  }
  drawWalk();
  if (sheetId && !$('sheet').hidden) fillSheet();
}
function hover(id, on) {
  const mk = markers[id]; if (!mk) return;
  const pin = mk.getElement && mk.getElement()?.querySelector('.pin');
  if (pin) pin.classList.toggle('hover', on);
  mk.setZIndexOffset(on ? 2000 : selected === id ? 1000 : 0);
}
function drawWalk() {
  walkLayer.clearLayers();
  const l = selected && D.listings.find(x => x.id === selected);
  if (l && l.lat) L.circle([l.lat, l.lng], { radius: WALK_M, color: '#2f6b4f', weight: 1.5, dashArray: '4 4', fillColor: '#2f6b4f', fillOpacity: .06, interactive: false }).addTo(walkLayer);
}
function select(id, fromList) {
  selected = (selected === id && fromList) ? null : id;
  nearLayer.clearLayers(); map.closePopup();
  render();
  const l = D.listings.find(x => x.id === id);
  if (!selected || !l.lat) return;
  if (fromList) {
    if (isMobile()) setView('map');
    map.setView([l.lat, l.lng], Math.max(map.getZoom(), 15));
  } else {
    if (isMobile()) {
      openSheet(l.id);
    } else {
      if (listMin) setListMin(false, l);
      const n = $('item-' + id); if (n) n.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}
function fitToResults() {
  const pts = filtered().filter(l => l.lat).map(l => [l.lat, l.lng]);
  const size = map.getSize();
  if (!size.x || !size.y) return; // map hidden (phone list view): fit when it opens
  if (pts.length) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 }); mapFitted = true; }
}
function setView(v) {
  $('split').classList.toggle('show-list', v === 'list');
  $('split').classList.toggle('show-map', v === 'map');
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (v === 'map') setTimeout(() => { map.invalidateSize(); if (!mapFitted && !selected) fitToResults(); }, 50);
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
['fType', 'fSource', 'fStatus', 'sort', 'fMatch', 'fPass', 'fArea', 'fHwy'].forEach(id => $(id).addEventListener('change', render));
document.getElementById('favBtn').innerHTML = HEART_SVG + '<span>Favorites</span>';
try { if (localStorage.getItem('pdx-show-gone') === '0') $('fGone').checked = false; } catch (e) {}
$('fGone').addEventListener('change', () => { try { localStorage.setItem('pdx-show-gone', $('fGone').checked ? '1' : '0'); } catch (e) {} render(); });
$('fFav').addEventListener('change', () => { $('favBtn').classList.toggle('on', $('fFav').checked); render(); fitToResults(); });
$('favBtn').addEventListener('click', () => { $('fFav').checked = !$('fFav').checked; $('fFav').dispatchEvent(new Event('change')); });
window.addEventListener('resize', () => map.invalidateSize());

function header() {
  $('updated').textContent = 'Houses, townhouses & duplexes on Craigslist, Zillow, Redfin & property managers · data from ' + new Date(D.updated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const c = D.criteria;
  for (const t of [`≤ ${money(c.maxRent)}`, `${c.minBeds}+ bd`, `${c.minBaths}+ ba (ideally ${c.idealBaths})`, c.type, ...c.mustHave])
    $('criteria').append(el('span', 'chip', t));
}

fetch('listings.json', { cache: 'no-store' }).then(r => r.json()).then(j => {
  D = j; BASE = j.listings;
  latest = BASE.reduce((m, l) => l.firstSeen > m ? l.firstSeen : m, '');
  header(); setView('list'); render(); fitToResults();
  loadEdits().then(() => {
    applyEdits(); render(); showEditsBanner();
    if (editsOk) migrateLocalStatuses().then(render);
  });
  loadAreas().then(() => { drawAreas(); render(); showAreaAlert(); });
  fetch('chains.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : { stores: [] })
    .then(j => { CHAINS = (j.stores || []).filter(s => s.lat != null && s.lng != null); drawChains(); updateChainLayer(); }).catch(() => {});
  fetch('interstates.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (j && j.roads) { ROADS = j.roads; hwyCache.clear(); $('fHwy').hidden = false; render(); } }).catch(() => {});
  fetch('photos/index.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(p => { PHOTOS = p || {}; render(); }).catch(() => {});
  return fetch('places.json', { cache: 'no-store' })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(p => { PLACES = p.places || []; placesStatus = PLACES.length ? 'ok' : 'missing'; })
    .catch(() => { placesStatus = 'missing'; })
    .then(() => { drawPlaces(); drawChains(); updateChainLayer(); render(); });
}).catch(() => { $('list').append(el('div', 'empty', 'Couldn’t load listings.')); });

// on phones, tuck the layers panel away while a popup is open
map.on('popupopen', () => { if (isMobile()) document.body.classList.add('popup-open'); });
map.on('popupclose', () => document.body.classList.remove('popup-open'));

// ---------- editing ----------
const FIELDS = [
  { k: 'gone', label: 'Off the market (the listing was pulled or rented)', type: 'check', wide: true },
  { k: 'dishwasher', label: 'Dishwasher', type: 'tri' },
  { k: 'type', label: 'Home type', type: 'choice', opts: TYPES },
  { k: 'yard', label: 'Yard', type: 'choice', opts: [['yes', 'Yes'], ['patio', 'Patio only'], ['no', 'No'], ['?', 'Unknown']] },
  { k: 'laundry', label: 'W/D in unit', type: 'tri' },
  { k: 'dogs', label: 'Small dogs', type: 'choice', opts: [['yes', 'Allowed'], ['small OK', 'Small OK'], ['no', 'Not allowed'], ['?', 'Unknown']] },
  { k: 'price', label: 'Rent ($/mo)', type: 'number' },
  { k: 'beds', label: 'Bedrooms', type: 'number' },
  { k: 'baths', label: 'Bathrooms', type: 'number', step: '0.5' },
  { k: 'sqft', label: 'Sq ft', type: 'number' },
  { k: 'available', label: 'Available on (blank = not listed)', type: 'date' },
  { k: 'notes', label: 'Notes', type: 'textarea' },
  { k: 'photo', label: 'Photo link (paste an image address to use a better shot)', type: 'url', wide: true },
];
const isFav = l => !!l.fav;
// Google Street View of the address, in a new tab
function streetViewLink(l) {
  const a = el('a', 'svlink');
  a.href = l.lat != null
    ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${l.lat},${l.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.address + ', Portland, OR')}`;
  a.target = '_blank'; a.rel = 'noopener';
  a.title = 'Street View of ' + l.address; a.setAttribute('aria-label', a.title);
  a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2.6"/><path d="M9.4 9.2h5.2c.9 0 1.6.7 1.6 1.6v4.4h-2v6.3h-4.4v-6.3h-2v-4.4c0-.9.7-1.6 1.6-1.6z"/></svg>';
  a.addEventListener('click', e => e.stopPropagation());
  return a;
}
function heartButton(l) {
  const b = el('button', 'heart' + (isFav(l) ? ' on' : '')); b.type = 'button';
  const setLabel = on => { b.innerHTML = HEART_SVG; b.title = on ? 'Remove from favorites' : 'Save as favorite'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', on); };
  setLabel(isFav(l));
  b.addEventListener('click', async e => {
    e.stopPropagation();
    const next = !isFav(l);
    b.classList.toggle('on', next); setLabel(next); b.disabled = true;
    try { await saveEdit(l.id, { fav: next ? true : null }); render(); if (next) toast('Saved to favorites.'); }
    catch (err) { b.classList.toggle('on', !next); setLabel(!next); toast('Couldn’t save — ' + err.message); }
    finally { b.disabled = false; }
  });
  return b;
}
function editButton(l) {
  const b = el('button', 'editbtn', 'Edit details'); b.type = 'button';
  b.addEventListener('click', e => { e.stopPropagation(); openEditor(l.id); });
  return b;
}
const hasDetailEdits = l => !!(l._edit && Object.keys(l._edit.data || {}).some(k => k !== 'status' && k !== 'fav'));
function editedLine(l) {
  const e = l._edit, who = e.updated_by ? e.updated_by : 'someone';
  const when = new Date(e.updated_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return el('div', 'edited', `Edited by ${who} · ${when}`);
}
function openEditor(id) {
  const l = D.listings.find(x => x.id === id), base = BASE.find(x => x.id === id);
  const dlg = $('editor'), form = $('editForm');
  $('editTitle').textContent = l.address;
  $('editSub').textContent = `${l.source} listing · original details from the listing are shown under each field`;
  const body = $('editFields'); body.replaceChildren();
  for (const f of FIELDS) {
    const wrap = el('label', 'field' + (f.type === 'textarea' || f.wide ? ' wide' : ''));
    wrap.append(el('span', 'flabel', f.label));
    let input;
    if (f.type === 'check') {
      wrap.className = 'field wide check';
      input = el('input'); input.type = 'checkbox'; input.checked = !!l.gone;
      input.name = f.k; wrap.replaceChildren(input, el('span', 'flabel', f.label));
      if (base.gone && !l.gone) wrap.append(el('span', 'orig', 'Our listing check said it was off the market on ' + base.gone));
      else if (base.gone) wrap.append(el('span', 'orig', 'Marked off the market when listings were refreshed (' + base.gone + ')'));
      body.append(wrap); continue;
    }
    if (f.type === 'tri' || f.type === 'choice') {
      input = el('select');
      for (const [v, t] of (f.opts || [['yes', 'Yes'], ['no', 'No'], ['?', 'Unknown']])) { const o = el('option', null, t); o.value = v; input.append(o); }
      input.value = f.k === 'type' ? typeOf(l) : (l[f.k] ?? '?');
    } else if (f.type === 'textarea') {
      input = el('textarea'); input.rows = 3; input.maxLength = 1000; input.value = l[f.k] || '';
    } else {
      input = el('input'); input.type = f.type; if (f.step) input.step = f.step; if (f.placeholder) input.placeholder = f.placeholder;
      if (f.type === 'number') input.min = '0'; else if (f.type !== 'date') input.maxLength = f.type === 'url' ? 500 : 60;
      input.value = f.k === 'photo' ? ((l._edit && l._edit.data.photo) || '') : f.type === 'date' ? (isISO(l[f.k]) ? l[f.k] : '') : (l[f.k] ?? '');
      if (f.k === 'photo') input.placeholder = 'https://…';
    }
    input.name = f.k;
    wrap.append(input);
    const orig = f.k === 'photo' ? undefined : base[f.k];
    if (f.k !== 'photo' && String(orig ?? '') !== String(l[f.k] ?? '')) wrap.append(el('span', 'orig', 'Listing said: ' + (orig === '' || orig == null ? '(blank)' : orig === '?' ? 'unknown' : orig)));
    body.append(wrap);
  }
  $('editName').value = myName();
  $('editError').textContent = '';
  form.onsubmit = async e => {
    e.preventDefault();
    const patch = {};
    for (const f of FIELDS) {
      if (f.type === 'check') { const on = form.elements[f.k].checked; patch.gone = on ? (l.gone || base.gone || todayISO()) : (base.gone ? false : null); continue; }
      let v = form.elements[f.k].value.trim();
      if (f.k === 'photo') { if (v && !/^https:\/\//i.test(v)) { $('editError').textContent = 'Photo link must start with https://'; return; } patch.photo = v || null; continue; }
      if (f.type === 'number') { if (v === '') { v = null; } else { v = Number(v); if (!isFinite(v) || v < 0) { $('editError').textContent = f.label + ' must be a number.'; return; } } }
      patch[f.k] = v;
    }
    const name = $('editName').value.trim().slice(0, 40); setMyName(name);
    const btn = $('editSave'); btn.disabled = true; btn.textContent = 'Saving…';
    try { await saveEdit(id, patch); dlg.close(); render(); toast('Saved — everyone with the link will see it.'); }
    catch (err) { $('editError').textContent = 'Couldn’t save: ' + err.message + '. Try again.'; }
    finally { btn.disabled = false; btn.textContent = 'Save'; }
  };
  $('editReset').onclick = async () => {
    if (!EDITS[id]) { dlg.close(); return; }
    const keep = {}; for (const k of ['status', 'fav']) if (EDITS[id].data[k]) keep[k] = EDITS[id].data[k];
    try { EDITS[id].data = keep; await saveEdit(id, {}); dlg.close(); render(); toast('Back to the original listing details.'); }
    catch (err) { $('editError').textContent = 'Couldn’t reset: ' + err.message; }
  };
  $('editReset').hidden = !EDITS[id] || Object.keys(EDITS[id].data).every(k => k === 'status' || k === 'fav');
  map.closePopup();
  dlg.showModal();
}
$('editCancel').addEventListener('click', () => $('editor').close());

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500); }
function showEditsBanner() {
  const b = $('banner');
  b.hidden = editsOk !== false;
  b.textContent = 'Shared edits couldn’t be loaded, so you’re seeing the original listing details. Edits won’t save until the connection is back.';
}
// pick up your partner's edits: when the tab regains focus, and every minute
async function syncEdits() {
  if (!D || $('editor').open) return;
  const changed = await loadEdits();
  if (changed) { applyEdits(); render(); }
  showEditsBanner();
  if (!drawing && !editing && await loadAreas()) { drawAreas(); render(); showAreaAlert(); }
}
window.addEventListener('focus', syncEdits);
setInterval(() => { if (!document.hidden) syncEdits(); }, 60000);

// Nearby panel: starts collapsed so it doesn't cover the map; tap "Nearby" to open
(function () {
  const panel = $('layers'), btn = $('layersToggle');
  const set = open => { panel.classList.toggle('collapsed', !open); btn.setAttribute('aria-expanded', open); };
  set(false);
  btn.addEventListener('click', () => set(panel.classList.contains('collapsed')));
  L.DomEvent.disableClickPropagation(panel);
  map.on('click', () => { if (isMobile()) set(false); });
})();

// ---------- full-screen listing on phones (opened from a map pin) ----------
let sheetId = null, sheetView = null;
function fillSheet() {
  const l = D.listings.find(x => x.id === sheetId); if (!l) return;
  const body = $('sheetBody');
  const top = body.scrollTop;
  body.replaceChildren(popupFor(l));
  body.scrollTop = top;
}
function openSheet(id) {
  sheetId = id;
  sheetView = { center: map.getCenter(), zoom: map.getZoom() };  // remember exactly where the map was
  fillSheet();
  $('sheetBody').scrollTop = 0;
  $('sheet').hidden = false;
  document.body.classList.add('sheet-open');
  try { history.pushState({ sheet: id }, ''); } catch (e) {}
  $('sheetClose').focus({ preventScroll: true });
}
function closeSheet(fromHistory) {
  if ($('sheet').hidden) return;
  $('sheet').hidden = true;
  document.body.classList.remove('sheet-open');
  sheetId = null;
  map.invalidateSize();
  if (sheetView) map.setView(sheetView.center, sheetView.zoom, { animate: false });
  if (!fromHistory) { try { if (history.state && history.state.sheet) history.back(); } catch (e) {} }
}
$('sheetClose').addEventListener('click', () => closeSheet(false));
window.addEventListener('popstate', () => closeSheet(true));   // phone back button/gesture closes it too
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('editor').open) closeSheet(false); });

// ---------- favorite areas: drawn on the map, shared through Supabase (househunt.areas) ----------
const AREAS_URL = 'https://rwgnqoekvafejhltqhri.supabase.co/rest/v1/areas';
const AREA_COLORS = ['#2f7ab8', '#c2410c', '#7c3aed', '#0f766e', '#be185d', '#a16207'];
const SEEN_KEY = 'pdx-areas-seen';
let AREAS = [], areasSig = '', drawing = null, editing = null;
map.createPane('areaLabels'); map.getPane('areaLabels').style.zIndex = 640; map.getPane('areaLabels').style.pointerEvents = 'none';
const areaLayer = L.layerGroup().addTo(map);
const drawLayer = L.layerGroup().addTo(map);
async function loadAreas() {
  try {
    const r = await fetch(AREAS_URL + '?select=*&order=created_at', { headers: sbHeaders, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = await r.json();
    const sig = JSON.stringify(rows.map(a => [a.id, a.updated_at]));
    if (sig === areasSig) return false;
    areasSig = sig; AREAS = rows.filter(a => Array.isArray(a.coords) && a.coords.length >= 3); areaCache.clear(); return true;
  } catch (e) { console.warn('Could not load areas', e); return false; }
}
function inPoly(lat, lng, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const areaCache = new Map();
function areasOf(l) {
  if (l.lat == null) return [];
  const k = l.id + '|' + l.lat + ',' + l.lng;
  if (!areaCache.has(k)) areaCache.set(k, AREAS.filter(a => inPoly(l.lat, l.lng, a.coords)));
  return areaCache.get(k);
}
function inAreaFilter(l) {
  const v = $('fArea').value;
  if (!v) return true;
  const as = areasOf(l);
  return v === 'any' ? as.length > 0 : as.some(a => a.id === v);
}
function areaTags(l) {
  return areasOf(l).map(a => { const t = el('span', 'tag area', a.name); t.style.setProperty('--ac', a.color); return t; });
}
function areaCountText() {
  const v = $('fArea') && $('fArea').value;
  if (!v) return '';
  return v === 'any' ? ' · in our areas' : ' · in ' + (AREAS.find(a => a.id === v)?.name || 'area');
}
function fillAreaSelect() {
  const sel = $('fArea'), cur = sel.value;
  sel.replaceChildren();
  const add = (v, t) => { const o = el('option', null, t); o.value = v; sel.append(o); };
  add('', 'Anywhere'); if (AREAS.length) add('any', 'In any of our areas');
  for (const a of AREAS) add(a.id, 'In ' + a.name);
  sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
  sel.hidden = !AREAS.length;
  const so = $('sort').querySelector('option[value="areas"]');
  if (AREAS.length && !so) { const o = el('option', null, 'In our areas first'); o.value = 'areas'; $('sort').append(o); }
  if (!AREAS.length && so) { if ($('sort').value === 'areas') $('sort').value = 'newest'; so.remove(); }
}
function activeCount(a) { return D ? D.listings.filter(l => !l.gone && st(l) !== 'pass' && areasOf(l).some(x => x.id === a.id)).length : 0; }
// a point in the middle of an area for its label: the polygon's centroid, or (for oddly shaped areas
// where that falls outside) the middle of the widest stretch of the area across its center line
function areaCenter(pts) {
  let A = 0, cy = 0, cx = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [y0, x0] = pts[j], [y1, x1] = pts[i], f = x0 * y1 - x1 * y0;
    A += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(A) > 1e-12) { const c = [cy / (3 * A), cx / (3 * A)]; if (inPoly(c[0], c[1], pts)) return c; }
  const ys = pts.map(p => p[0]), lat = (Math.min(...ys) + Math.max(...ys)) / 2, xs = [];
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [y0, x0] = pts[j], [y1, x1] = pts[i];
    if ((y0 > lat) !== (y1 > lat)) xs.push(x0 + (lat - y0) * (x1 - x0) / (y1 - y0));
  }
  xs.sort((m, n) => m - n);
  let best = null;
  for (let k = 0; k + 1 < xs.length; k += 2) if (!best || xs[k + 1] - xs[k] > best[1] - best[0]) best = [xs[k], xs[k + 1]];
  return best ? [lat, (best[0] + best[1]) / 2] : [lat, (Math.min(...pts.map(p => p[1])) + Math.max(...pts.map(p => p[1]))) / 2];
}
function drawAreas() {
  areaLayer.clearLayers();
  for (const a of AREAS) {
    if (editing && editing.id === a.id) continue;
    L.polygon(a.coords, { color: a.color, weight: 2, fillColor: a.color, fillOpacity: .08, interactive: false }).addTo(areaLayer);
    L.marker(areaCenter(a.coords), { pane: 'areaLabels', interactive: false, icon: L.divIcon({ className: 'arealabel-icon', html: `<span class="arealabel" style="--ac:${a.color}">${esc(a.name)}</span>`, iconSize: [0, 0] }) }).addTo(areaLayer);
  }
  fillAreaSelect(); renderAreaPanel();
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// panel (map control, top left under the zoom buttons)
const AreaCtl = L.Control.extend({
  options: { position: 'topleft' },
  onAdd() {
    const d = L.DomUtil.create('div', 'areas'); d.id = 'areasPanel';
    L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
    return d;
  }
});
map.addControl(new AreaCtl());
let areasOpen = false;
function renderAreaPanel() {
  const d = $('areasPanel'); if (!d) return;
  d.replaceChildren();
  const head = el('button', 'areas-title', `Our areas${AREAS.length ? ' (' + AREAS.length + ')' : ''} `);
  head.type = 'button'; head.append(el('span', 'chev', areasOpen ? '▴' : '▾'));
  head.onclick = () => { areasOpen = !areasOpen; renderAreaPanel(); };
  d.append(head);
  if (!areasOpen) return;
  const body = el('div', 'areas-body');
  if (!AREAS.length) body.append(el('div', 'hint', 'Outline neighborhoods you like. Homes inside get a tag, and you can filter or sort by them.'));
  for (const a of AREAS) {
    const row = el('div', 'arow');
    const nm = el('button', 'aname'); nm.type = 'button'; nm.title = 'Zoom to ' + a.name;
    const dot = el('span', 'adot'); dot.style.background = a.color;
    nm.append(dot, el('span', null, a.name), el('span', 'acount', String(activeCount(a))));
    nm.onclick = () => map.fitBounds(L.polygon(a.coords).getBounds(), { padding: [30, 30] });
    const show = el('button', 'aact', 'Show'); show.type = 'button'; show.title = 'Show only homes in ' + a.name;
    show.onclick = () => { $('fArea').value = a.id; render(); fitToResults(); };
    const ren = el('button', 'aact', 'Edit'); ren.type = 'button'; ren.title = 'Rename, recolor or reshape ' + a.name;
    ren.onclick = () => startEdit(a);
    const del = el('button', 'aact del', 'Delete'); del.type = 'button';
    del.onclick = () => deleteArea(a, row);
    const acts = el('div', 'aacts'); acts.append(show, ren, del);
    row.append(nm, acts); body.append(row);
  }
  const draw = el('button', 'drawbtn', '+ Draw an area'); draw.type = 'button';
  draw.onclick = startDraw; draw.disabled = !!editing;
  body.append(draw);
  d.append(body);
}
async function sbAreas(method, q, body) {
  const r = await fetch(AREAS_URL + q, { method, headers: { ...sbHeaders, Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return method === 'DELETE' ? null : r.json();
}
function inlineName(row, initial, onSave) {
  const f = el('form', 'aform');
  const inp = el('input'); inp.maxLength = 40; inp.value = initial; inp.placeholder = 'Area name, e.g. Alberta';
  const ok = el('button', 'aact', 'Save'); ok.type = 'submit';
  const no = el('button', 'aact', 'Cancel'); no.type = 'button';
  f.append(inp, ok, no); row.replaceChildren(f); inp.focus(); inp.select();
  no.onclick = () => { drawing && drawing.naming ? cancelDraw() : renderAreaPanel(); };
  f.onsubmit = async e => { e.preventDefault(); const v = inp.value.trim(); if (!v) { inp.focus(); return; } ok.disabled = true; try { await onSave(v); } catch (err) { toast('Couldn’t save — ' + err.message); ok.disabled = false; } };
}
async function deleteArea(a, row) {
  const n = activeCount(a);
  const f = el('div', 'aform');
  f.append(el('span', null, `Delete “${a.name}”?${n ? ' Homes stay; they just lose the tag.' : ''}`));
  const y = el('button', 'aact del', 'Delete'); y.type = 'button';
  const c = el('button', 'aact', 'Keep'); c.type = 'button'; c.onclick = renderAreaPanel;
  y.onclick = async () => { y.disabled = true; try { await sbAreas('DELETE', '?id=eq.' + a.id); if ($('fArea').value === a.id) $('fArea').value = ''; await loadAreas(); drawAreas(); render(); toast('Area deleted.'); } catch (err) { toast('Couldn’t delete — ' + err.message); y.disabled = false; } };
  f.append(y, c); row.replaceChildren(f);
}

// drawing: tap points on the map, then Finish
function startDraw() {
  if (editing) return;
  if (isMobile()) setView('map');
  drawing = { pts: [], naming: false };
  document.body.classList.add('drawing');
  map.doubleClickZoom.disable();
  map.on('click', drawClick);
  drawBar();
}
function drawClick(e) {
  if (!drawing || drawing.naming) return;
  drawing.pts.push([+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]);
  drawPreview(); drawBar();
}
function drawPreview() {
  drawLayer.clearLayers();
  const p = drawing.pts, col = AREA_COLORS[AREAS.length % AREA_COLORS.length];
  if (p.length >= 3) L.polygon(p, { color: col, weight: 2, dashArray: '6 6', fillOpacity: .1, interactive: false }).addTo(drawLayer);
  else if (p.length === 2) L.polyline(p, { color: col, weight: 2, dashArray: '6 6', interactive: false }).addTo(drawLayer);
  for (const q of p) L.circleMarker(q, { radius: 4, color: col, weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(drawLayer);
}
function drawBar() {
  let bar = $('drawBar');
  if (!bar) { bar = el('div', 'drawbar'); bar.id = 'drawBar'; document.querySelector('.mapwrap').append(bar); L.DomEvent.disableClickPropagation(bar); }
  bar.replaceChildren();
  if (drawing.naming) {
    const row = el('div', 'drawrow'); bar.append(row);
    inlineName(row, '', saveDrawn);
    return;
  }
  const n = drawing.pts.length;
  bar.append(el('span', 'drawmsg', n < 3 ? `Tap the map to outline an area (${n} of at least 3 points)` : `${n} points · keep tapping, or finish`));
  const undo = el('button', 'aact', 'Undo'); undo.type = 'button'; undo.disabled = !n;
  undo.onclick = () => { drawing.pts.pop(); drawPreview(); drawBar(); };
  const fin = el('button', 'aact primary', 'Finish'); fin.type = 'button'; fin.disabled = n < 3;
  fin.onclick = () => { drawing.naming = true; drawBar(); };
  const can = el('button', 'aact', 'Cancel'); can.type = 'button'; can.onclick = cancelDraw;
  bar.append(undo, fin, can);
}
function endDraw() {
  drawing = null; drawLayer.clearLayers();
  document.body.classList.remove('drawing');
  map.off('click', drawClick); map.doubleClickZoom.enable();
  const bar = $('drawBar'); if (bar) bar.remove();
}
function cancelDraw() { endDraw(); renderAreaPanel(); }
async function saveDrawn(name) {
  const row = { name, color: AREA_COLORS[AREAS.length % AREA_COLORS.length], coords: drawing.pts, created_by: myName() || null };
  await sbAreas('POST', '', row);
  endDraw(); areasOpen = true;
  await loadAreas(); drawAreas(); render(); showAreaAlert();
  const a = AREAS.find(x => x.name === name);
  toast(`Saved “${name}” · ${a ? activeCount(a) : 0} homes inside`);
}

// editing an existing area: drag its corner points, tap a + to add a point, pick a point and remove it; rename and recolor
const editLayer = L.layerGroup().addTo(map);
function startEdit(a) {
  if (drawing || editing) return;
  if (isMobile()) setView('map');
  editing = { id: a.id, name: a.name, color: a.color, pts: a.coords.map(p => [p[0], p[1]]), hist: [], sel: -1 };
  areasOpen = false; drawAreas(); // fold the panel so it doesn't cover corner points
  map.fitBounds(L.polygon(a.coords).getBounds(), { paddingTopLeft: [70, 110], paddingBottomRight: [40, 40] });
  drawEdit(); editBar();
}
function editSnap() { editing.hist.push(editing.pts.map(p => [p[0], p[1]])); if (editing.hist.length > 50) editing.hist.shift(); }
const vIcon = (sel, col) => L.divIcon({ className: 'vtx-icon', html: `<span class="vtx${sel ? ' sel' : ''}" style="--ac:${col}"></span>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const mIcon = col => L.divIcon({ className: 'vtx-icon', html: `<span class="vmid" style="--ac:${col}">+</span>`, iconSize: [16, 16], iconAnchor: [8, 8] });
function drawEdit() {
  editLayer.clearLayers();
  const e = editing, p = e.pts, col = e.color;
  const poly = L.polygon(p, { color: col, weight: 2.5, fillColor: col, fillOpacity: .12, interactive: false }).addTo(editLayer);
  p.forEach((q, i) => {
    const m = L.marker(q, { icon: vIcon(e.sel === i, col), draggable: true, zIndexOffset: 2000, keyboard: false, bubblingMouseEvents: false }).addTo(editLayer);
    m.on('dragstart', () => editSnap());
    m.on('drag', ev => { const ll = ev.target.getLatLng(); p[i] = [+ll.lat.toFixed(5), +ll.lng.toFixed(5)]; poly.setLatLngs(p); });
    m.on('dragend', () => { e.sel = i; drawEdit(); editBar(); });
    m.on('click', () => { e.sel = e.sel === i ? -1 : i; drawEdit(); editBar(); });
  });
  p.forEach((q, i) => {
    const r = p[(i + 1) % p.length], mid = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
    const m = L.marker(mid, { icon: mIcon(col), zIndexOffset: 1500, keyboard: false, bubblingMouseEvents: false, title: 'Add a point here' }).addTo(editLayer);
    m.on('click', () => { editSnap(); p.splice(i + 1, 0, [+mid[0].toFixed(5), +mid[1].toFixed(5)]); e.sel = i + 1; drawEdit(); editBar(); });
  });
}
function editBar() {
  let bar = $('drawBar');
  if (!bar) { bar = el('div', 'drawbar'); bar.id = 'drawBar'; document.querySelector('.mapwrap').append(bar); L.DomEvent.disableClickPropagation(bar); L.DomEvent.disableScrollPropagation(bar); }
  bar.replaceChildren();
  const e = editing;
  const f = el('form', 'editarea');
  const inp = el('input'); inp.maxLength = 40; inp.value = e.name; inp.placeholder = 'Area name'; inp.setAttribute('aria-label', 'Area name');
  inp.oninput = () => { e.name = inp.value; };
  const sw = el('div', 'swatches');
  for (const c of AREA_COLORS) {
    const b = el('button', 'swatch' + (c === e.color ? ' on' : '')); b.type = 'button'; b.style.background = c; b.title = 'Use this color'; b.setAttribute('aria-label', 'Color ' + c);
    b.onclick = () => { e.color = c; drawEdit(); editBar(); };
    sw.append(b);
  }
  const msg = el('span', 'drawmsg', e.sel >= 0 ? `Point ${e.sel + 1} of ${e.pts.length} selected · drag it, or remove it` : 'Drag the dots to reshape · tap a + to add a point · tap a dot to select it');
  const rm = el('button', 'aact del', 'Remove point'); rm.type = 'button'; rm.disabled = e.sel < 0 || e.pts.length <= 3;
  rm.title = e.pts.length <= 3 ? 'An area needs at least 3 points' : 'Remove the selected point';
  rm.onclick = () => { editSnap(); e.pts.splice(e.sel, 1); e.sel = -1; drawEdit(); editBar(); };
  const undo = el('button', 'aact', 'Undo'); undo.type = 'button'; undo.disabled = !e.hist.length;
  undo.onclick = () => { e.pts = e.hist.pop(); e.sel = -1; drawEdit(); editBar(); };
  const ok = el('button', 'aact primary', 'Save'); ok.type = 'submit';
  const no = el('button', 'aact', 'Cancel'); no.type = 'button'; no.onclick = endEdit;
  const acts = el('div', 'aacts'); acts.append(rm, undo, ok, no);
  f.append(inp, sw, msg, acts);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const name = e.name.trim(); if (!name) { inp.focus(); return; }
    ok.disabled = true;
    try {
      await sbAreas('PATCH', '?id=eq.' + e.id, { name, color: e.color, coords: e.pts, updated_at: new Date().toISOString() });
      endEdit(true); await loadAreas(); drawAreas(); render();
      const a = AREAS.find(x => x.id === e.id);
      toast(`Saved “${name}” · ${a ? activeCount(a) : 0} homes inside`);
    } catch (err) { toast('Couldn’t save — ' + err.message); ok.disabled = false; }
  };
  bar.append(f);
}
function endEdit(saved) {
  editing = null; editLayer.clearLayers(); areasOpen = true;
  const bar = $('drawBar'); if (bar) bar.remove();
  if (saved !== true) drawAreas();
}

// alerts: new homes inside our areas since this device last looked
function newInAreas() {
  let seen = ''; try { seen = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
  if (!seen) return [];
  return D.listings.filter(l => !l.gone && st(l) !== 'pass' && l.firstSeen > seen && areasOf(l).some(a => a.created_at.slice(0, 10) <= l.firstSeen));
}
function markAreasSeen() { try { localStorage.setItem(SEEN_KEY, latest); } catch (e) {} }
function showAreaAlert() {
  const b = $('areaAlert');
  if (!D || !AREAS.length) { b.hidden = true; return; }
  let seen = ''; try { seen = localStorage.getItem(SEEN_KEY) || ''; } catch (e) {}
  if (!seen) { markAreasSeen(); b.hidden = true; return; } // first visit with areas: start counting from now
  const fresh = newInAreas();
  if (!fresh.length) { b.hidden = true; return; }
  const names = [...new Set(fresh.flatMap(l => areasOf(l).map(a => a.name)))];
  b.replaceChildren(el('span', null, `🔔 ${fresh.length} new ${fresh.length === 1 ? 'home' : 'homes'} in ${names.join(', ')} since your last visit`));
  const show = el('button', 'linkbtn', 'Show them'); show.type = 'button';
  show.onclick = () => { $('fArea').value = 'any'; $('sort').value = 'newest'; render(); fitToResults(); markAreasSeen(); b.hidden = true; };
  const ok = el('button', 'linkbtn', 'Dismiss'); ok.type = 'button';
  ok.onclick = () => { markAreasSeen(); b.hidden = true; };
  b.append(show, ok); b.hidden = false;
}
renderAreaPanel();

// ---------- distance to the interstates (I-5, I-84, I-205, I-405) and MLK Blvd, from interstates.json ----------
let ROADS = [];
const hwyCache = new Map();
const HWY_WARN_M = 400; // tag homes within about a quarter mile
function nearestInterstate(l) {
  if (l.lat == null || !ROADS.length) return null;
  const k = l.lat + ',' + l.lng;
  if (hwyCache.has(k)) return hwyCache.get(k);
  const kx = 111320 * Math.cos(l.lat * Math.PI / 180), ky = 110540;
  let best = null;
  for (const r of ROADS) {
    const p = r.pts;
    for (let i = 1; i < p.length; i++) {
      const x1 = (p[i - 1][1] - l.lng) * kx, y1 = (p[i - 1][0] - l.lat) * ky, x2 = (p[i][1] - l.lng) * kx, y2 = (p[i][0] - l.lat) * ky;
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      let t = L2 ? -(x1 * dx + y1 * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x1 + t * dx, y1 + t * dy);
      if (!best || d < best.m) best = { m: d, ref: r.ref };
    }
  }
  hwyCache.set(k, best);
  return best;
}
function hwyOk(l) {
  const v = +($('fHwy').value || 0);
  if (!v) return true;
  const n = nearestInterstate(l);
  return !n || n.m > v; // homes with no map location stay in
}
function hwyTag(l) {
  const n = nearestInterstate(l);
  if (!n || n.m > HWY_WARN_M) return [];
  const blocks = Math.max(1, Math.round(n.m / 80));
  const t = el('span', 'tag hwy', n.m < 120 ? `Next to ${n.ref}` : `${blocks} blocks from ${n.ref}`);
  t.title = `About ${Math.round(n.m * 3.28)} ft from ${n.ref}`;
  return [t];
}
try { const v = localStorage.getItem('pdx-hwy'); if (v !== null) $('fHwy').value = v; } catch (e) {}
$('fHwy').addEventListener('change', () => { try { localStorage.setItem('pdx-hwy', $('fHwy').value); } catch (e) {} });

// ---------- desktop: hide/show the list panel (a click on a map pin opens it again) ----------
let listMin = false;
function setListMin(m, keepInView) {
  listMin = m;
  $('split').classList.toggle('list-min', m);
  const t = $('listToggle');
  t.setAttribute('aria-expanded', String(!m));
  t.title = m ? 'Show the list' : 'Hide the list';
  t.querySelector('.lt-arrow').textContent = m ? '›' : '‹';
  try { localStorage.setItem('pdx-list-min', m ? '1' : '0'); } catch (e) {}
  map.invalidateSize({ pan: false });
  if (keepInView && keepInView.lat != null) {
    const ll = L.latLng(keepInView.lat, keepInView.lng);
    if (!map.getBounds().pad(-0.1).contains(ll)) map.panTo(ll);
  }
}
$('listToggle').addEventListener('click', () => setListMin(!listMin));
try { if (!isMobile() && localStorage.getItem('pdx-list-min') === '1') setListMin(true); } catch (e) {}
