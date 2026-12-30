/**
 * TabloView — single-page client.
 * Hash-routed pages (Home, Library, Show, Guide, Series, Live TV, Scheduled, Downloads, Settings),
 * delegated event handling via data-action / data-input / data-change attributes.
 */
'use strict';

// hls.min.js (609 KB, only for playing) loads deferred, so pages draw without waiting for it. Deferred
// scripts have all run by DOMContentLoaded: playback started before then (a link straight to a
// recording, answered quickly) waits for it
const hlsLoaded = document.readyState === 'loading'
  ? new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
let hlsReady = document.readyState !== 'loading';
hlsLoaded.then(() => { hlsReady = true; });

// ---------------------------------------------------------------------------
// Icons (Lucide-style strokes)
// ---------------------------------------------------------------------------
const ICONS = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  library: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  guide: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  live: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  dual: '<rect x="2" y="5" width="9" height="14" rx="2"/><rect x="13" y="5" width="9" height="14" rx="2"/>',
  layout: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  cc: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M10 10.2a2.5 2.5 0 1 0 0 3.6M17 10.2a2.5 2.5 0 1 0 0 3.6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  play: '<path d="M6 3.8v16.4a1 1 0 0 0 1.5.86l13.2-8.2a1 1 0 0 0 0-1.72L7.5 2.94A1 1 0 0 0 6 3.8z" fill="currentColor" stroke="none"/>',
  more: '<circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/><circle cx="5" cy="12" r="1.6" fill="currentColor"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  queue: '<path d="M3 6h13M3 12h9M3 18h9"/><path d="M16 12.5v6.8a.5.5 0 0 0 .77.42l5-3.4a.5.5 0 0 0 0-.84l-5-3.4a.5.5 0 0 0-.77.42z" fill="currentColor" stroke="none"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  tv: '<rect width="20" height="15" x="2" y="7" rx="2"/><path d="m17 2-5 5-5-5"/>',
  antenna: '<path d="M12 12 6 2M12 12l6-10"/><circle cx="12" cy="13" r="1.6"/><path d="M12 15v6M8 21h8"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  rewind: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">10</text>',
  forward: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">30</text>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="8" height="7" rx="1" fill="currentColor" stroke="none"/>',
  fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  star: '<path d="M11.5 2.3a.6.6 0 0 1 1 0l2.8 5.7 6.3.9a.6.6 0 0 1 .3 1l-4.5 4.4 1 6.2a.6.6 0 0 1-.8.6L12 18.2l-5.6 2.9a.6.6 0 0 1-.8-.6l1-6.2L2.1 9.9a.6.6 0 0 1 .3-1l6.3-.9z" fill="currentColor"/>',
};

function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => {
    if (el.dataset.hydrated) return;
    el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 18);
    el.style.display = 'inline-flex';
    el.dataset.hydrated = '1';
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const view = () => document.getElementById('view');

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function plural(n, word, pluralWord) {
  return `${n} ${n === 1 ? word : (pluralWord || word + 's')}`;
}

// The server rejects state-changing requests without X-TabloView (blocks other websites)
const API_HEADERS = { 'Content-Type': 'application/json', 'X-TabloView': '1' };
// Live TV: this page's viewer id for each of its streams. TabloView shares a channel's stream
// between everyone watching it; the id makes this page's stop end only its own share, and its
// check-ins keep its share (a page gone quiet for 3 minutes is dropped)
const viewerOf = {};
const noteViewer = res => { if (res && res.session_id && res.viewer) viewerOf[res.session_id] = res.viewer; return res; };
const stopBody = id => {
  const viewer = viewerOf[id];
  delete viewerOf[id];
  return JSON.stringify(viewer ? { session_id: id, viewer } : { session_id: id });
};
const aliveBody = ids => JSON.stringify({ session_ids: ids, viewers: ids.map(id => viewerOf[id] || null) });

// The server's reason as words: FastAPI sends a list of objects for a request it refuses as
// malformed (a 422), which showed as "[object Object]"
function errorText(detail, fallback) {
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail.length) {
    const d = detail[0];
    return `TabloView couldn't save that (${(d && (d.msg || d.type)) || 'not accepted'}${d && d.loc ? `: ${d.loc.slice(1).join(' ')}` : ''}). Try reloading the page.`;
  }
  return fallback;
}

async function api(url, options = {}) {
  const res = await fetch(url, { headers: API_HEADERS, ...options });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && (data.code === 'pin_required' || data.code === 'pin_not_set')) askForPin(data.code);
    throw Object.assign(new Error(errorText(data.detail, `${res.status} ${res.statusText}`)), { status: res.status });
  }
  return res.json();
}

// Other devices on the network sign in with the PIN set on the PC (once; remembered for 90 days)
let pinScreen = null;
function askForPin(code) {
  if (pinScreen) return;
  pinScreen = document.createElement('div');
  pinScreen.className = 'pin-screen';
  pinScreen.innerHTML = code === 'pin_not_set'
    ? `<div class="pin-box"><div class="brand-mark" data-icon="tv"></div><h2>TabloView</h2>
        <p>To use TabloView on this device, first set a PIN on the PC running TabloView: <b>Settings → Desktop &amp; network</b>.</p>
        <button class="btn btn-primary" onclick="location.reload()">Try again</button></div>`
    : `<form class="pin-box" id="pinForm"><div class="brand-mark" data-icon="tv"></div><h2>TabloView</h2>
        <p>Enter the PIN to use TabloView on this device.</p>
        <input class="input pin-input" id="pinInput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" autofocus>
        <div class="pin-error" id="pinError"></div>
        <button class="btn btn-primary" type="submit">Sign in</button></form>`;
  document.body.appendChild(pinScreen);
  hydrateIcons(pinScreen);
  const form = $('#pinForm');
  if (!form) return;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#pinError');
    err.textContent = '';
    const res = await fetch('/api/lan/login', { method: 'POST', headers: API_HEADERS, body: JSON.stringify({ pin: $('#pinInput').value }) });
    if (res.ok) { location.reload(); return; }
    const data = await res.json().catch(() => ({}));
    err.textContent = (data.detail && typeof data.detail === 'string') ? data.detail : 'The PIN must be 4 to 6 digits.';
    $('#pinInput').select();
  });
  setTimeout(() => $('#pinInput') && $('#pinInput').focus(), 50);
}

const debounce = (fn, ms) => {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
};

const fmt = {
  date(iso) { return iso ? new Date(iso) : null; },
  dayLabel(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const now = new Date();
    const tmrw = new Date(now); tmrw.setDate(now.getDate() + 1);
    const yest = new Date(now); yest.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return 'Today';
    if (d.toDateString() === tmrw.toDateString()) return 'Tomorrow';
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  },
  day(iso) {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return '';
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  },
  time(iso) {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return '';
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  },
  when(iso) {
    if (!iso) return '';
    const label = fmt.dayLabel(iso);
    return `${label}${label === 'Today' || label === 'Tomorrow' ? ' ' : ' · '}${fmt.time(iso)}`;
  },
  dur(sec) {
    const m = Math.round((sec || 0) / 60);
    if (m <= 0) return '';
    if (m < 60) return `${m}m`;
    return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
  },
  se(s, e) {
    const sn = Number(s) > 0 ? `S${s}` : '';
    const en = Number(e) > 0 ? `E${e}` : '';
    return [sn, en].filter(Boolean).join(' ');
  },
  ago(iso) {
    if (!iso) return 'never';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  },
  size(gb) {
    if (gb === undefined || gb === null) return '';
    return gb >= 1000 ? `${(gb / 1024).toFixed(1)} TB` : `${Math.round(gb * 10) / 10} GB`;
  },
  bytes(n) {
    if (!n) return '';
    return n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${Math.round(n / 1024 ** 2)} MB`;
  },
};

// Pictures come as 640-wide copies kept by TabloView (app/images.py): every one is shown small (or
// blurred, behind a show's page). The Tablo's are 1920x1080, four times the size; the guide's, from
// Tablo's picture server, were 600-900 KB each (a poster 3 MB)
function smallArt(url) {
  if (url.startsWith('/api/images/')) return `${url}${url.includes('?') ? '&' : '?'}w=640`;
  return url.startsWith('https://lighthousetv-cdn.ewscloud.com/') ? `/api/art?u=${encodeURIComponent(url)}` : url;
}

function imgUrl(url) {
  if (!url || url.includes('placeholder')) return null;
  url = smallArt(url);
  return url.includes('?') ? `${url}&v=2` : `${url}?v=2`;
}

// Image with a text fallback if the Tablo has no artwork
function artImg(url, title) {
  const src = imgUrl(url);
  if (!src) return `<div class="art-fallback">${esc(title)}</div>`;
  return `<img src="${esc(src)}" alt="${esc(title)}" loading="lazy" onerror="this.outerHTML='<div class=&quot;art-fallback&quot;>'+this.alt.replace(/</g,'&lt;')+'</div>'">`;
}

function episodeTitle(ep) {
  const n = ep.episode_number || ep.number || 0;
  let t = (ep.title || '').trim();
  if (!t || t === 'Episode') t = n > 0 ? `Episode ${n}` : (ep.air_date ? `Episode (${fmt.day(ep.air_date)})` : 'Episode');
  return t;
}

const RULE_LABEL = { new: 'Recording new', all: 'Recording all', none: 'Record' };

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const store = (k, fallback) => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

// Settings → Appearance → Open TabloView on (per browser)
const START_PAGES = [['home', 'Home'], ['library', 'Library'], ['guide', 'Guide'], ['live', 'Live TV'], ['scheduled', 'Scheduled']];

const state = {
  extraPlaylists: [],  // saved playlists (Settings → Live TV), for More's picker
  extraGroups: [],  // Live TV → More's groups, as last listed
  stopAfterSearch: true,  // Settings → Playback (stop_after_search), read at start
  status: null,
  shows: null,
  guideCache: new Map(),
  library: { q: '', sort: store('tv_lib_sort', 'recent'), filter: 'all', layout: store('tv_lib_layout', 'wide'), whose: store('tv_lib_whose', 'mine') },
  guide: { q: '', highlight: '', category: 'all', sport: '', rule: '', sort: 'primetime', items: [], offset: 0, hasMore: false, highlights: {} },
  // The Guide's Streaming tab
  fast: { q: '', category: 'all', recordable: false, data: null },
  scheduled: { items: null, filter: 'all', q: '' },
  show: null,
  episodes: [],
  selected: new Set(),
  series: null,
  epg: null,
  epgCategory: 'ota',
  reminders: new Map(),  // Remind me (More channels): id -> reminder
  epgOffset: 0,
  epgQuery: '',
  epgGroup: '',  // Live TV → More: one of the playlist's groups, or '' for all
  epgItems: {},
  isSyncing: false,
  activeExports: 0,
  bufferTarget: parseInt(store('tablo_buffer_target', '8'), 10) || 8,
  captions: store('tablo_cc', '0') === '1',
  captions2: store('tablo_cc_second', '1') === '1',  // split view's second channel: on unless turned off
  autoplay: store('tablo_autoplay', '1') !== '0',
  stream: { sessionId: null, hls: null, handler: null, timer: null, episodeId: null, channelId: null },
};

let routeToken = 0;
let pageTimers = [];
let pageLeave = [];  // run when the page is left

// ---------------------------------------------------------------------------
// Toasts, menus, dialogs
// ---------------------------------------------------------------------------
function toast(message, type = 'info', ms = 4200) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); }, ms);
}

// A message with one button (e.g. Undo), for a few seconds
function actionToast(message, label, run, ms = 8000) {
  const el = document.createElement('div');
  el.className = 'toast info';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.gap = '12px';
  el.innerHTML = `<span>${esc(message)}</span><button class="btn btn-sm">${esc(label)}</button>`;
  const close = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); };
  el.querySelector('button').addEventListener('click', () => { close(); run(); });
  $('#toasts').appendChild(el);
  setTimeout(close, ms);
  return close;
}

// A message that stays up and can be updated (e.g. a percentage), until it's closed
function stickyToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  return {
    update: text => { el.textContent = text; },
    close: () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); },
  };
}

let openMenuEl = null;
function closeMenu() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } }

function openMenu(anchor, items) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.innerHTML = items.map((it, i) => {
    if (it.sep) return '<div class="menu-sep"></div>';
    if (it.heading) return `<div class="menu-label">${esc(it.heading)}</div>`;
    return `<button class="menu-item ${it.danger ? 'danger' : ''}" data-menu-index="${i}">
      ${it.icon ? icon(it.icon, 16) : ''}<span>${esc(it.label)}</span>${it.checked ? `<span class="check">${icon('check', 16)}</span>` : ''}
    </button>`;
  }).join('');
  menu.addEventListener('click', e => {
    const btn = e.target.closest('[data-menu-index]');
    if (!btn) return;
    const item = items[Number(btn.dataset.menuIndex)];
    closeMenu();
    item.run && item.run();
  });
  (document.fullscreenElement || document.body).appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.right - mw;
  if (left < 8) left = r.left;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  openMenuEl = menu;
}

let openOverlay = null;
function closeModal(result) {
  if (!openOverlay) return;
  const { el, resolve } = openOverlay;
  openOverlay = null;
  el.remove();
  resolve && resolve(result);
}

function openModal(html, { onReady, wide = false } = {}) {
  closeModal(false);
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<div class="dialog ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    el.addEventListener('mousedown', e => { if (e.target === el) closeModal(false); });
    (document.fullscreenElement || document.body).appendChild(el);
    hydrateIcons(el);
    openOverlay = { el, resolve };
    onReady && onReady(el);
    const primary = el.querySelector('[data-autofocus]');
    primary && primary.focus();
  });
}

function confirmDialog({ title, text, confirm = 'Confirm', danger = false }) {
  return openModal(`
    <div class="dialog-body">
      <div class="dialog-title">${esc(title)}</div>
      ${text ? `<div class="dialog-text">${esc(text)}</div>` : ''}
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="modal-ok" data-autofocus>${esc(confirm)}</button>
    </div>`);
}

// Another Tablo on the account: its own recordings, guide and the rest, kept by TabloView for each
// (app/tablos.py), on every device at once. The page loads again to show them. False: not switched
async function switchTablo(sid) {
  const st = state.status || {};
  const to = (st.devices || []).find(d => d.sid === sid);
  if (!to || (st.active_device && st.active_device.sid === sid)) return false;
  const ok = await confirmDialog({
    title: `Switch to ${to.name}?`,
    text: `TabloView shows ${to.name}'s recordings, guide and live TV, on every device using it. Anything playing now stops. Each Tablo keeps its own library, so switching back loses nothing.`,
    confirm: 'Switch' });
  if (!ok) return false;
  try {
    await api(`/api/auth/select/${encodeURIComponent(sid)}`, { method: 'POST' });
  } catch (err) { toast(err.message, 'error'); return false; }
  location.reload();
  return true;
}

// ---------------------------------------------------------------------------
// Status, storage, sync polling
// ---------------------------------------------------------------------------
async function loadStatus() {
  try {
    state.status = await api('/api/auth/status');
    showAuthProblem(state.status.auth_problem);
    const dev = state.status.active_device;
    const name = $('#deviceName');
    const several = !!dev && (state.status.devices || []).length > 1;
    // With several Tablos on the account, the name switches between them
    name.innerHTML = dev ? `${esc(dev.name)}${several ? icon('down', 12) : ''}` : 'Not connected';
    name.classList.toggle('switchable', several);
    if (several) { name.dataset.action = 'tablo-menu'; name.title = 'Switch to another Tablo'; } else { delete name.dataset.action; name.removeAttribute('title'); }
    state.tabloSid = state.tabloSid || (dev && dev.sid);
    setSyncState(state.status.is_syncing, state.status.last_sync);
  } catch {
    $('#deviceName').textContent = 'Server unreachable';
  }
}

async function loadStorage() {
  try {
    const s = await api('/api/storage');
    state.storage = s;
    if (s.connected) {
      $('#storageUsed').textContent = `${fmt.size(s.used_gb)} used`;
      $('#storageFree').textContent = `${fmt.size(s.free_gb)} free`;
      $('#storageFill').style.width = `${Math.min(s.percent_used, 100)}%`;
    } else {
      $('#storageUsed').textContent = 'Storage unavailable';
      $('#storageFree').textContent = '';
    }
    showSpaceBanner(s);
  } catch { /* shown as unavailable */ }
}

// The Tablo's drive almost full (90% used, again at 95%: app/notifications.py), with the shows whose
// watched recordings take the most space. Hidden with × until it reaches the next level; once
// it's under 90% again, the next time it fills shows it again
function deletableText(list) {
  return (list || []).slice(0, 2).map(t => `${t.title} (${fmt.size(t.bytes / 1024 ** 3)})`).join(', ');
}
function showSpaceBanner(s) {
  const banner = $('#spaceBanner');
  const level = (s && s.connected && s.almost_full) || 0;
  if (!level) save('space_dismissed', 0);
  const show = level > Number(store('space_dismissed', 0));
  banner.classList.toggle('hidden', !show);
  if (!show) return;
  banner.dataset.level = level;
  const tips = deletableText(s.deletable);
  $('#spaceBannerText').textContent = `${fmt.size(s.free_gb)} free (${Math.round(s.percent_used)}% used).${tips ? ` Most space in watched recordings: ${tips}.` : ''}`;
}

// Times show in this browser's time zone. When it isn't the PC's, say so: a device set to the wrong
// zone, or a VPN or privacy extension that changes the browser's, puts every time in the guide and
// Scheduled hours off with the device's own clock still looking right. Away from home it's expected;
// × hides it for this pair of zones
function zoneName(date = new Date()) {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZoneName: 'long' }).formatToParts(date).find(p => p.type === 'timeZoneName');
    if (part && part.value) return part.value;
  } catch { /* named by its offset below */ }
  const m = -date.getTimezoneOffset();
  return `UTC${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? `:${String(Math.abs(m) % 60).padStart(2, '0')}` : ''}`;
}
function timeZoneMismatch(info, date = new Date()) {
  if (!info || typeof info.pc_utc_offset !== 'number') return null;
  const here = -date.getTimezoneOffset();
  if (here === info.pc_utc_offset) return null;
  const hours = Math.abs(here - info.pc_utc_offset) / 60;
  return { key: `${here}|${info.pc_utc_offset}`, here: zoneName(date), pc: info.pc_time_zone || '', pcName: info.pc_name || '',
           ahead: here > info.pc_utc_offset, hours: Number.isInteger(hours) ? hours : Math.round(hours * 10) / 10 };
}
function showTimeZoneBanner(info) {
  const m = timeZoneMismatch(info);
  const banner = $('#tzBanner');
  const show = !!m && store('tz_dismissed', '') !== m.key;
  banner.classList.toggle('hidden', !show);
  if (!show) return;
  banner.dataset.key = m.key;
  const pc = m.pcName ? `<b>${esc(m.pcName)}</b>, the computer running TabloView` : 'the computer running TabloView';
  $('#tzBannerText').innerHTML = `Times here are in <b>${esc(m.here)}</b>, this browser’s time zone: ${m.hours} ${m.hours === 1 ? 'hour' : 'hours'} ${m.ahead ? 'ahead of' : 'behind'} ${pc}${m.pc ? ` (${esc(m.pc)})` : ''}. `
    + 'Away from home, that’s expected. If not, check this device’s time zone, or a VPN or privacy extension in this browser.';
}

function setSyncState(syncing, lastSync) {
  state.isSyncing = syncing;
  if (lastSync !== undefined) state.lastSync = lastSync;
  const dot = $('#syncDot'), text = $('#syncText');
  dot.className = `sync-dot ${syncing ? 'busy' : (state.lastSync ? '' : 'off')}`;
  text.textContent = syncing ? 'Syncing recordings…' : (state.lastSync ? `Synced ${fmt.ago(state.lastSync)}` : 'Not synced yet');
  const btn = $('#topRefreshBtn');
  if (btn) {
    btn.disabled = syncing;
    const svg = btn.querySelector('svg');
    svg && svg.classList.toggle('spin', syncing);
  }
}

async function pollStatus() {
  try {
    const s = await api('/api/library/status');
    // Another device switched to another Tablo: this page's lists are the old one's
    if (state.tabloSid && s.tablo && s.tablo !== state.tabloSid) { location.reload(); return; }
    showAuthProblem(s.auth_problem);
    state.guidePartial = s.guide_incomplete;
    showGuideProgress(s.guide_progress);
    showGuidePartial(s.guide_progress ? null : s.guide_incomplete);
    showCommercialProgress(s.commercials);
    showDropoutProgress(s.dropouts);
    // While a guide load waits out the Tablo's break, its banner already says so
    const waiting = s.guide_progress && s.guide_progress.waiting_seconds !== null;
    $('#reachBanner').classList.toggle('hidden', !s.tablo_unreachable || !!s.auth_problem || !!waiting);
    const wasSyncing = state.isSyncing;
    const prevSync = state.lastSync;
    setSyncState(s.is_syncing, s.last_sync);
    // A sync finished: either we saw it running, or last_sync moved on between polls
    // (automatic syncs are quick and can start and end between two polls)
    const finished = !s.is_syncing && ((wasSyncing) || (prevSync && s.last_sync && s.last_sync !== prevSync));
    if (finished) {
      if (state.manualSync) {
        if (s.last_error) toast(`Sync failed: ${s.last_error}`, 'error');
        else toast('Recordings synced from your Tablo', 'success');
        state.manualSync = false;
      }
      state.shows = null;
      state.scheduled.items = null;
      loadStorage();
      refreshCurrentPageQuietly();
      if (!state.shows) loadShows().catch(() => {});  // keep the sidebar's Library count current on any page
    }
  } catch { /* transient */ }

  if (state.activeExports > 0) {
    try {
      const { jobs } = await api('/api/exports');
      const active = jobs.filter(j => j.status === 'downloading' || j.status === 'pending').length;
      if (active < state.activeExports) {
        const done = jobs.find(j => j.status === 'completed');
        toast(done ? `Export finished: ${done.filename}` : 'An export finished', 'success');
      }
      setActiveExports(active);
    } catch { /* transient */ }
  }
}

// Re-render list pages after new data arrives, unless the user is busy (menu, dialog, player,
// episodes selected); keeps the scroll position
function refreshCurrentPageQuietly() {
  const name = parseRoute().name;
  const busy = openMenuEl || openOverlay || player.isOpen() || state.selected.size || document.activeElement.matches('input, select');
  if (busy || !['home', 'library', 'scheduled', 'show'].includes(name)) return;
  const scroll = view().scrollTop;
  Promise.resolve(route()).then(() => { view().scrollTop = scroll; });
}

// A long guide load (the first on this PC takes several minutes): say what's happening and how far along
// it is, and refresh the pages built from the guide as it fills in
function showGuideProgress(p) {
  const banner = $('#guideBanner');
  const was = state.guideProgress;
  state.guideProgress = p;
  banner.classList.toggle('hidden', !p);
  if (!p) {
    if (was) {
      if (!state.guidePartial) toast('The TV guide has finished loading', 'success');
      refreshGuidePages();
    }
    return;
  }
  $('#guideBannerTitle').textContent = p.first ? 'Loading the TV guide from your Tablo for the first time…' : 'Updating the TV guide from your Tablo…';
  let detail;
  if (p.waiting_seconds !== null) {
    detail = `Your Tablo needs a short break after this many requests. Continuing in about ${Math.max(1, Math.ceil(p.waiting_seconds / 60))} minute${p.waiting_seconds > 60 ? 's' : ''}.`;
  } else if (p.step === 'airings' && p.total) {
    detail = `${p.done.toLocaleString()} of ${p.total.toLocaleString()} upcoming airings` +
      (p.minutes_left ? `, about ${p.minutes_left} minute${p.minutes_left === 1 ? '' : 's'} left.` : '.');
  } else {
    detail = 'Getting the list of shows.';
  }
  if (p.first) detail += ' First time only. Recordings and Live TV work now; the Guide, Scheduled and Recording soon fill in as it loads.';
  $('#guideBannerText').textContent = detail;
  // Show what's loaded so far every few hundred airings
  if (p.step === 'airings' && (!was || p.done - (state.guideRefreshedAt || 0) >= 500)) {
    state.guideRefreshedAt = p.done;
    refreshGuidePages();
  }
}

// The last guide load stopped short (the Tablo stopped answering): some recordings and airings are
// missing until it's tried again, which happens by itself after a few minutes
function showGuidePartial(g) {
  const banner = $('#guidePartialBanner');
  banner.classList.toggle('hidden', !g);
  if (!g) return;
  const missing = g.missing ? `${g.missing.toLocaleString()} of ${g.total.toLocaleString()} upcoming airings are missing, so Scheduled and the Guide may have gaps. ` : 'Scheduled and the Guide may have gaps. ';
  const when = g.retry_at ? fmt.time(new Date(g.retry_at * 1000).toISOString()) : '';
  $('#guidePartialText').textContent = `${missing}Your Tablo stopped answering partway through. TabloView will try again${when ? ` at ${when}` : ' soon'}.`;
}

// Commercial finding: a line in the sidebar, and live progress on the episode being analyzed
function showCommercialProgress(c) {
  const line = $('#adLine');
  const was = state.adProgress;
  state.adProgress = c;
  line.classList.toggle('hidden', !c);
  if (c) {
    const left = c.minutes_left ? ` · about ${c.minutes_left} min left` : '';
    const more = c.waiting ? ` (${c.waiting} more waiting)` : '';
    $('#adText').innerHTML = c.state === 'finished'
      ? `<b>Found the commercials again</b><span>${c.count > 1 ? `in ${plural(c.count, 'recording')}` : esc(c.title || '')}</span>`
      : c.state === 'running'
      ? `<b>Finding commercials${c.percent != null ? ` · ${c.percent}%` : ''}</b><span>${esc(c.title || '')}${left}${more}</span>`
      : c.state === 'paused'
        ? `<b>Finding commercials paused</b><span>${c.reason === 'exporting' ? 'while an export runs' : 'while something plays'} · ${plural(c.waiting, 'recording')} waiting</span>`
        : `<b>Finding commercials</b><span>${plural(c.waiting, 'recording')} waiting</span>`;
    $('#adSpin').classList.toggle('hidden', c.state !== 'running');
  }
  for (const el of $$('[data-ad-ep]')) {
    const mine = c && c.state === 'running' && c.episode_id === el.dataset.adEp;
    el.textContent = mine ? `Finding commercials${c.percent != null ? ` · ${c.percent}%` : ''}`
      : c && c.state === 'paused' ? (c.reason === 'exporting' ? 'Waiting for an export' : 'Paused while playing') : 'Waiting';
  }
  // One finished: show its result on the show page
  // (a redo from saved measurements takes seconds: the status line may only ever see it finished)
  if ((was && was.state === 'running' && (!c || c.episode_id !== was.episode_id))
      || (c && c.state === 'finished' && !(was && was.state === 'finished' && was.count === c.count))) refreshCurrentPageQuietly();
}

// The signal-dropout check (recordings the Tablo flagged as not clean): a line under commercial finding
function showDropoutProgress(d) {
  const line = $('#dropLine');
  if (!line) return;
  line.classList.toggle('hidden', !d);
  if (!d) return;
  const left = d.minutes_left ? ` · about ${d.minutes_left} min left` : '';
  const more = d.waiting ? ` (${d.waiting} more waiting)` : '';
  $('#dropText').innerHTML = d.state === 'running'
    ? `<b>Checking signal${d.percent != null ? ` · ${d.percent}%` : ''}</b><span>${esc(d.title || '')}${left}${more}</span>`
    : d.state === 'paused'
      ? `<b>Checking signal paused</b><span>${d.reason === 'exporting' ? 'while an export runs' : 'while something plays'} · ${plural(d.waiting, 'recording')} waiting</span>`
      : `<b>Checking signal</b><span>${plural(d.waiting, 'recording')} waiting${d.state === 'after_commercials' ? ', after commercial finding' : ''}</span>`;
  $('#dropSpin').classList.toggle('hidden', d.state !== 'running');
}

function refreshGuidePages() {
  const name = parseRoute().name;
  const busy = openMenuEl || openOverlay || player.isOpen() || document.activeElement.matches('input, select');
  if (!busy && ['home', 'guide', 'scheduled'].includes(name)) {
    const scroll = view().scrollTop;
    Promise.resolve(route()).then(() => { view().scrollTop = scroll; });
  }
}

function showAuthProblem(message) {
  const banner = $('#authBanner');
  if (!banner) return;
  banner.classList.toggle('hidden', !message);
  if (message) $('#authBannerText').textContent = message;
}

async function checkForUpdate(force = false) {
  try {
    const u = await api(`/api/system/update${force ? '?force=true' : ''}`);
    state.update = u;
    const notice = $('#updateNotice');
    notice.classList.toggle('hidden', !u.update_available);
    if (u.update_available) {
      $('#updateNoticeText').textContent = `Update available: ${u.latest}`;
      notice.href = u.download_url || '#';
      notice.title = u.store ? 'Get it from the Microsoft Store' : u.docker ? DOCKER_UPDATE_TEXT : u.notes ? `What's new: ${u.notes}` : 'Download the new version';
      notice.target = u.store ? '_self' : '_blank';
    }
    return u;
  } catch {
    return null;
  }
}

function setActiveExports(n) {
  state.activeExports = n;
  $('#navDownloadsCount').textContent = n > 0 ? `${n} active` : '';
}

async function refreshLibrary() {
  if (state.isSyncing) return;
  try {
    await api('/api/library/refresh', { method: 'POST' });
    state.manualSync = true;
    setSyncState(true);
    toast('Syncing recordings from your Tablo…');
  } catch (err) {
    toast(`Sync failed: ${err.message}`, 'error');
  }
}

// ---------------------------------------------------------------------------
// Data loaders
// ---------------------------------------------------------------------------
async function loadShows(force = false) {
  if (state.shows && !force) return state.shows;
  const res = await api('/api/shows?sort=recent');
  state.shows = res.shows || [];
  $('#navLibraryCount').textContent = state.shows.length || '';
  return state.shows;
}

function cacheGuide(list) {
  (list || []).forEach(g => {
    const prev = state.guideCache.get(g.path);
    state.guideCache.set(g.path, prev ? { ...prev, ...g } : g);
  });
  return list || [];
}

async function loadScheduled(force = false) {
  if (state.scheduled.items && !force) return state.scheduled.items;
  const res = await api('/api/guide/shows?rule=scheduled&sort=soonest&limit=500');
  state.scheduled.items = cacheGuide(res.shows);
  $('#navScheduledCount').textContent = state.scheduled.items.length || '';
  return state.scheduled.items;
}

// ---------------------------------------------------------------------------
// Shared components
// ---------------------------------------------------------------------------
function showCard(s) {
  const unwatched = s.unwatched_count || 0;
  return `
    <div class="media-card" data-action="open-show" data-id="${esc(s.id)}" title="${esc(s.title)}">
      <div class="media-art">
        ${artImg(s.cover_url || s.backdrop_url, s.title)}
        ${unwatched ? `<span class="art-badge new">${unwatched} unwatched</span>` : `<span class="art-badge">${s.episode_count}</span>`}
        ${s.incomplete_count ? `<span class="art-badge art-badge-left warn" title="${plural(s.incomplete_count, 'recording')} didn’t record completely">${icon('alert', 12)}${s.incomplete_count}</span>` : ''}
        ${s.recording_now ? '<span class="art-badge rec" title="A recording of this show is still in progress">Recording now</span>' : ''}
      </div>
      <div class="media-meta">
        <div class="media-title">${esc(s.title)}</div>
        <div class="media-sub">${plural(s.episode_count, 'episode')} · ${esc(fmt.dayLabel(s.latest_recording_date))}${multiProfile() && s.mine === false ? ` · ${esc(s.owners.join(', '))}’s` : ''}</div>
      </div>
    </div>`;
}

// A guide alert's match: when, the show, the word it matched, and Record (or that it's set to)
function alertRow(a) {
  const se = fmt.se(a.season_number, a.episode_number);
  const art = imgUrl(a.cover_url || a.backdrop_url);
  const live = new Date(a.air_datetime).getTime() <= Date.now();
  return `
    <div class="list-row upnext-row alert-row clickable" ${rowOpen(a)}>
      <div class="upnext-when">${live ? '<span class="tag tag-live">On now</span>' : esc(fmt.time(a.air_datetime))}<span class="dim">${esc(fmt.dayLabel(a.air_datetime))}</span></div>
      ${art ? `<img class="thumb" src="${esc(art)}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
      <div style="min-width:0">
        <div class="row-title">${esc(a.show_title)}</div>
        <div class="row-sub">${se ? `${se} · ` : ''}${esc(a.episode_title || '')}</div>
      </div>
      <div class="row-sub upnext-ch ch-cell">${channelCell(a)}</div>
      <div class="alert-act"><span class="tag" title="Matched your guide alert">${esc(a.alert)}</span>
        ${a.scheduled ? '<span class="tag tag-accent">Set to record</span>'
          : `<button class="btn btn-sm" data-action="alert-record" data-path="${esc(a.path)}">${icon('plus', 14)}Record</button>`}</div>
    </div>`;
}

// Settings → Desktop & network → Your phone as the remote: its address as a QR code for the
// phone's camera (static/vendor/qrcode.js, loaded on first use)
async function phoneRemoteQr(url) {
  if (!window.qrcode) {
    await new Promise(resolve => {
      const s = document.createElement('script');
      s.src = '/static/vendor/qrcode.js?v=1.4.4';
      s.onload = s.onerror = resolve;
      document.head.appendChild(s);
    });
  }
  let code = '';
  if (window.qrcode) {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    code = `<div class="qr-box">${qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true })}</div>`;
  }
  await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Your phone as the remote</div>
      <div class="dialog-text">Point your phone’s camera at this, on your home Wi-Fi. The phone asks for the PIN once. TabloView has to be open on the TV: the TabloView app, or TV view in its browser (that menu has this code too).</div>
      ${code}
      <div class="qr-url">${esc(url)}</div>
    </div>
    <div class="dialog-foot"><button class="btn btn-primary" data-action="modal-ok" data-autofocus>Done</button></div>`);
}

// Guide alerts (app/alerts.py): add and remove the words while the dialog stays open
async function guideAlertsDialog() {
  let words = [];
  try { words = (await api('/api/guide/alerts')).words || []; } catch { /* starts empty */ }
  const list = () => words.length
    ? words.map(w => `<span class="alert-word">${esc(w)}<button class="alert-x" data-word="${esc(w)}" title="Remove ${esc(w)}" aria-label="Remove ${esc(w)}">×</button></span>`).join('')
    : '<span class="dim">None yet.</span>';
  await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Guide alerts</div>
      <div class="dialog-text">Words to watch for in the guide, such as a team, a movie or a special. Airings with one in their title show on Home, with a Record button, and a notification says when new ones appear.</div>
      <div class="alert-words" id="alertWords">${list()}</div>
      <div class="alert-add">
        <input class="input" id="alertInput" placeholder="Eagles, Wizard of Oz, Jeopardy! Masters…" maxlength="60" data-autofocus>
        <button class="btn btn-primary" id="alertAdd">Add</button>
      </div>
      <div class="alert-err" id="alertErr"></div>
    </div>
    <div class="dialog-foot"><button class="btn btn-primary" data-action="modal-ok">Done</button></div>`, { onReady: el => {
    const change = async (word, action) => {
      try {
        words = (await api('/api/guide/alerts', { method: 'POST', body: JSON.stringify({ word, action }) })).words || [];
        el.querySelector('#alertWords').innerHTML = list();
        el.querySelector('#alertErr').textContent = '';
      } catch (err) { el.querySelector('#alertErr').textContent = err.message; }
    };
    const addTyped = () => {
      const input = el.querySelector('#alertInput');
      const word = input.value.trim();
      if (!word) return;
      input.value = '';
      change(word, 'add');
    };
    el.querySelector('#alertAdd').addEventListener('click', addTyped);
    el.querySelector('#alertInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } });
    el.addEventListener('click', e => { const x = e.target.closest('.alert-x'); if (x) change(x.dataset.word, 'remove'); });
  } });
  if (location.hash === '#/' || location.hash === '' || location.hash.startsWith('#/?')) route();  // Home shows the new matches
}

// How long a recording is, for lists: the guide's length, with its own times when it has them (a
// 2-hour game set to end 30 minutes late is 2.5 hours)
const recLength = ep => ep.planned_length || ep.duration || 0;

function continueCard(ep) {
  const pct = recLength(ep) ? Math.min(100, Math.round((ep.position / recLength(ep)) * 100)) : 0;
  const left = fmt.dur(recLength(ep) - (ep.position || 0));
  const se = fmt.se(ep.season_number, ep.episode_number);
  return `
    <div class="media-card" data-action="play-ep" data-id="${esc(ep.id)}" data-mode="resume" title="Resume ${esc(ep.show_title)}">
      <div class="media-art">
        ${artImg(ep.snapshot_url || ep.backdrop_url || ep.cover_url, ep.show_title)}
        <div class="art-play"><span>${icon('play', 20)}</span></div>
        <div class="art-progress"><div style="width:${pct}%"></div></div>
      </div>
      <div class="media-meta">
        <div class="media-title">${esc(ep.show_title)}</div>
        <div class="media-sub">${se ? `${se} · ` : ''}${esc(episodeTitle(ep))}${left ? ` · <span class="hl">${left} left</span>` : ''}</div>
      </div>
    </div>`;
}

// Shows and airings from Tablo's online listings (a Tablo with no guide of its own): nothing to record
const fromListings = path => String(path || '').startsWith('/cloud/');

function recButton(g) {
  if (fromListings(g.path)) return '';
  const rule = g.schedule_rule || 'none';
  const on = rule === 'new' || rule === 'all';
  return `<button class="rec-btn ${on ? 'on' : 'off'}" data-action="rec-menu" data-path="${esc(g.path)}" data-rule-path="${esc(g.path)}" title="Series recording">
    <span class="rec-dot"></span>${RULE_LABEL[rule] || 'Record'}</button>`;
}

function nextAiringText(g) {
  const n = g.next_airing;
  if (!n || !n.datetime) return '';
  const se = fmt.se(n.season_number, n.episode_number);
  return `<span class="hl">${esc(fmt.when(n.datetime))}</span>${n.network || n.call_sign ? ` · ${esc(n.network || n.call_sign)}` : ''}${se ? ` · ${se}` : ''}`;
}

function guideCard(g) {
  const genres = Array.isArray(g.genres) ? g.genres.slice(0, 2).join(', ') : '';
  let badge = '';
  if (g.has_premiere) badge = `<span class="art-badge art-badge-left" style="background:var(--warn);color:#1d1400">${(g.premiere && PREMIERE_LABEL[g.premiere.kind]) || 'Premiere'}</span>`;
  else if (g.has_primetime_new) badge = '<span class="art-badge art-badge-left">New episodes</span>';
  return `
    <div class="media-card" data-action="open-series" data-path="${esc(g.path)}" title="${esc(g.title)}">
      <div class="media-art">${artImg(g.cover_url || g.backdrop_url, g.title)}${badge}</div>
      <div class="media-meta">
        <div class="media-title">${esc(g.title)}</div>
        <div class="media-sub">${nextAiringText(g) || (['new', 'all'].includes(g.schedule_rule) ? 'Waiting for new episodes' : esc(genres)) || '&nbsp;'}</div>
        ${g.why || (g.because && g.because.length) ? `<div class="media-why">${esc(g.why || `Like ${g.because.join(' and ')}`)}</div>` : ''}
        <div class="media-foot">${recButton(g)}</div>
      </div>
    </div>`;
}

function section({ title, sub = '', link = '', rowId = '', body }) {
  return `
    <section class="section">
      <div class="section-head">
        <h2 class="section-title">${esc(title)}</h2>
        ${sub ? `<span class="section-sub">${sub}</span>` : ''}
        ${link ? `<a class="section-link" href="${link}">See all ${icon('next', 14)}</a>` : ''}
        ${rowId ? `<div class="row-scroll-btns" ${link ? '' : 'style="margin-left:auto"'}>
          <button class="icon-btn" data-action="row-scroll" data-target="${rowId}" data-dir="-1" title="Scroll left">${icon('back')}</button>
          <button class="icon-btn" data-action="row-scroll" data-target="${rowId}" data-dir="1" title="Scroll right">${icon('next')}</button>
        </div>` : ''}
      </div>
      ${body}
    </section>`;
}

function skeletonGrid(n = 10) {
  return `<div class="card-grid">${Array.from({ length: n }, () => '<div><div class="skeleton" style="aspect-ratio:16/9"></div><div class="skeleton" style="height:14px;width:70%;margin-top:12px"></div></div>').join('')}</div>`;
}

// Titles A to Z as a library sorts them: "The Addams Family" with the A's, "A Time to Kill" with the T's
const sortTitle = t => String(t || '').replace(/^(the|an|a)\s+/i, '');

function emptyState(title, text, actionHtml = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${actionHtml}</div>`;
}

function errorState(err, retryAction = 'retry-route') {
  return `<div class="empty"><h3>Couldn't load this page</h3><p>${esc(err.message || err)}</p><button class="btn" data-action="${retryAction}">Try again</button></div>`;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
function parseRoute() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  return {
    name: parts[0] || 'home',
    arg: parts.length > 1 ? decodeURIComponent(parts.slice(1).join('/')) : null,
    query: new URLSearchParams(qs || ''),
  };
}

const PAGES = {};
const NAV_FOR = { show: 'library', series: 'guide' };

function route() {
  const r = parseRoute();
  // Not signed in: everything except the sign-in screen redirects there
  const signedOut = !!(state.status && !state.status.authenticated);
  document.body.classList.toggle('signed-out', signedOut || r.name === 'welcome');
  if (signedOut && r.name !== 'welcome') { location.replace('#/welcome'); return; }
  // The Settings page was called Device: old links and bookmarks still land on it
  if (r.name === 'device') { location.replace(location.hash.replace('#/device', '#/settings')); return; }
  if (!signedOut && r.name === 'welcome' && !state.pickingDevice) { location.replace('#/'); return; }

  // The page before this one, for leaving a show once its last recording is deleted
  if (location.hash !== state.hereHash) { state.cameFrom = state.hereHash || null; state.hereHash = location.hash; }

  const token = ++routeToken;
  pageTimers.forEach(t => clearInterval(t));
  pageTimers = [];
  pageLeave.splice(0).forEach(f => f());  // e.g. the antenna helper frees its tuner
  closeMenu();
  hideSearch();
  clearSelection();

  const navName = NAV_FOR[r.name] || r.name;
  $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.nav === navName));
  $('#backBtn').classList.toggle('visible', r.name === 'show' || r.name === 'series');

  const render = PAGES[r.name] || PAGES.home;
  view().scrollTop = 0;
  return render(r, token).catch(err => {
    if (token !== routeToken) return;
    console.error(err);
    view().innerHTML = `<div class="page">${errorState(err)}</div>`;
    hydrateIcons(view());
  });
}

function stale(token) { return token !== routeToken; }

function paint(html) {
  view().innerHTML = html;
  hydrateIcons(view());
}

// ---------------------------------------------------------------------------
// Welcome / sign-in (first run, or after signing out)
// ---------------------------------------------------------------------------
PAGES.welcome = async () => {
  const devices = (state.status && state.status.devices) || [];
  const picking = state.pickingDevice && devices.length > 1;
  paint(`<div class="welcome">
    <div class="welcome-card">
      <div class="brand-mark welcome-mark">${icon('tv', 26)}</div>
      ${picking ? `
        <h1 class="welcome-title">Choose your Tablo</h1>
        <p class="welcome-text">Your account has more than one Tablo. Which one should TabloView use?</p>
        <div class="device-pick">
          ${devices.map(d => `<button class="device-option" data-action="pick-device" data-sid="${esc(d.sid)}">
            ${icon('tv', 20)}<span><b>${esc(d.name)}</b><span class="dim">${esc(d.local_url || '')}</span></span>${icon('next', 16)}
          </button>`).join('')}
        </div>` : `
        <h1 class="welcome-title">Welcome to TabloView</h1>
        <p class="welcome-text">Sign in with your Tablo account to find the Tablo DVR on your home network.</p>
        <form class="form-col welcome-form" data-form="login">
          <input class="input" name="email" type="email" placeholder="Tablo account email" required autocomplete="username" autofocus>
          <input class="input" name="password" type="password" placeholder="Password" required autocomplete="current-password">
          <button class="btn btn-primary btn-lg" type="submit">Sign in</button>
        </form>
        <p class="welcome-fine">Your password is sent only to Tablo's sign-in service and is never saved. TabloView keeps just the device access it gets back, on this computer.</p>`}
    </div>
  </div>`);
};

function friendlyLoginError(msg) {
  // The server already passes through Tablo's own message (e.g. wrong password); translate the rest
  if (/no tablo devices/i.test(msg)) return 'No Tablo was found on this account.';
  if (/timed? ?out|connection|resolve|unreachable|getaddrinfo/i.test(msg)) return "Couldn't reach Tablo's sign-in service. Check your internet connection.";
  return msg;
}

async function pickDevice(sid) {
  try {
    await api(`/api/auth/select/${encodeURIComponent(sid)}`, { method: 'POST' });
    state.pickingDevice = false;
    state.shows = null;
    await loadStatus();
    setSyncState(true);
    location.hash = '#/';
  } catch (err) {
    toast(`Couldn't select that Tablo: ${err.message}`, 'error');
  }
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------
// Home's sections as designed; Customize saves another order and the ones to hide (settings
// home_order and home_hidden, on the PC, so TV view follows them too)
const HOME_SECTIONS = [
  ['continue', 'Continue watching'], ['onnow', 'On now'], ['recent', 'Recently recorded'], ['soon', 'Recording soon'],
  ['alerts', 'Guide alerts'],
  ['back', 'Back for a new season'], ['premieres', 'Season premieres'], ['primetime', 'New in primetime'],
];

function homeLayout(settings) {
  const ids = HOME_SECTIONS.map(([id]) => id);
  const chosen = ((settings && settings.home_order) || []).filter(id => ids.includes(id));
  // A section added in a later version goes where it is in HOME_SECTIONS, after the ones before it
  const order = [...new Set(chosen)];
  ids.forEach((id, i) => {
    if (order.includes(id)) return;
    const prev = ids.slice(0, i).reverse().find(p => order.includes(p));
    order.splice(prev ? order.indexOf(prev) + 1 : 0, 0, id);
  });
  return { order, hidden: new Set((settings && settings.home_hidden) || []) };
}

async function customizeHome() {
  const layout = state.homeLayout || homeLayout(null);
  const name = id => HOME_SECTIONS.find(([s]) => s === id)[1];
  const row = id => `
    <div class="hs-row" draggable="true" data-id="${id}">
      <span class="hs-grip" title="Drag to move">⋮⋮</span>
      <label class="hs-name"><input type="checkbox" class="switch" ${layout.hidden.has(id) ? '' : 'checked'}><span>${esc(name(id))}</span></label>
      <button class="icon-btn" data-move="-1" title="Move up">${icon('up', 16)}</button>
      <button class="icon-btn" data-move="1" title="Move down">${icon('down', 16)}</button>
    </div>`;
  let list;
  const ok = await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Customize Home</div>
      <div class="dialog-text">Drag the sections into the order you like, and turn off the ones you don’t use. TV view follows it too.</div>
      <div class="hs-list">${layout.order.map(row).join('')}</div>
    </div>
    <div class="dialog-foot">
      <button class="btn btn-ghost" data-reset style="margin-right:auto">As designed</button>
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" data-action="modal-ok" data-autofocus>Save</button>
    </div>`, {
    onReady: el => {
      list = el.querySelector('.hs-list');
      let dragged = null;
      list.addEventListener('click', e => {
        const b = e.target.closest('[data-move]');
        if (!b) return;
        const r = b.closest('.hs-row');
        if (b.dataset.move === '-1' && r.previousElementSibling) list.insertBefore(r, r.previousElementSibling);
        if (b.dataset.move === '1' && r.nextElementSibling) list.insertBefore(r.nextElementSibling, r);
        b.focus();
      });
      list.addEventListener('dragstart', e => {
        dragged = e.target.closest('.hs-row');
        dragged.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      list.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('dragging'); dragged = null; });
      list.addEventListener('dragover', e => {
        if (!dragged) return;
        e.preventDefault();
        const over = e.target.closest('.hs-row');
        if (!over || over === dragged) return;
        const r = over.getBoundingClientRect();
        list.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextElementSibling : over);
      });
      el.querySelector('[data-reset]').addEventListener('click', () => {
        list.innerHTML = HOME_SECTIONS.map(([id]) => row(id)).join('');
        list.querySelectorAll('input').forEach(i => { i.checked = true; });
        hydrateIcons(list);
      });
    },
  });
  if (!ok) return;
  const rows = [...list.querySelectorAll('.hs-row')];
  try {
    await api('/api/settings', { method: 'POST', body: JSON.stringify({
      home_order: rows.map(r => r.dataset.id),
      home_hidden: rows.filter(r => !r.querySelector('input').checked).map(r => r.dataset.id),
    }) });
    route();
  } catch (err) { toast(`Couldn't save: ${err.message}`, 'error'); }
}

PAGES.home = async (r, token) => {
  paint(`<div class="page"><div class="page-head"><div><h1 class="page-title">Home</h1><div class="page-sub">&nbsp;</div></div></div>${skeletonGrid(5)}</div>`);

  // The Live TV guide (1.3 MB) is only for the On now row: Home doesn't wait for it the first time;
  // the row is filled in when it comes
  const epgReady = player.ensureEpg();
  if (multiProfile()) await loadMyShows();
  const [shows, sched, prem, prime, progress, upcomingRes, back, settings, alertsRes] = await Promise.allSettled([
    loadShows(),
    loadScheduled(),
    api('/api/guide/shows?highlight=premieres&sort=soonest&limit=24').then(r => cacheGuide(r.shows)),
    api('/api/guide/shows?highlight=primetime_new&sort=soonest&limit=30').then(r => cacheGuide(r.shows)),
    api('/api/episodes/in_progress').then(r => r.episodes || []),
    loadUpcoming(),
    api('/api/guide/returning').then(r => cacheGuide(r.shows)),
    api('/api/settings'),
    api('/api/guide/alerts'),
  ]);
  if (stale(token)) return;
  state.inProgress = progress.value || [];
  const homeConflicts = (upcomingRes.value && upcomingRes.value.conflicts) || [];

  const showList = (shows.value || []).filter(s => !onlyMine() || s.mine !== false);
  const schedList = sched.value || [];
  const totalEps = showList.reduce((n, s) => n + (s.episode_count || 0), 0);
  const unwatched = showList.reduce((n, s) => n + (s.unwatched_count || 0), 0);

  const parts = [];
  // The sections, in the order chosen under Customize (HOME_SECTIONS); hidden ones are left out, but
  // not the messages that stand in for Recently recorded (syncing, no recordings yet, an error)
  const layout = homeLayout(settings.value);
  state.homeLayout = layout;
  const blocks = {};
  const shown = id => !layout.hidden.has(id);

  if (homeConflicts.length) parts.push(`<section class="section">${conflictBanner(homeConflicts, { compact: true })}</section>`);
  const missed = missedNew(upcomingRes.value);
  if (missed.length) parts.push(`<section class="section">${missedNewBanner(missed, { compact: true })}</section>`);

  if (state.inProgress.length && shown('continue')) {
    blocks.continue = (section({
      title: 'Continue watching',
      rowId: state.inProgress.length > 5 ? 'rowContinue' : '',
      body: `<div class="card-row" id="rowContinue">${state.inProgress.map(continueCard).join('')}</div>`,
    }));
  }

  const onNowSection = () => {
    const onNow = onNowCards();
    return onNow ? section({
      title: 'On now',
      sub: hasTabloFavorites() ? 'Your favorite channels' : 'Antenna channels',
      link: '#/live',
      rowId: 'rowOnNow',
      body: `<div class="card-row onnow-row" id="rowOnNow">${onNow}</div>`,
    }) : '';
  };
  if (shown('onnow')) blocks.onnow = state.epg ? onNowSection() : '<div id="homeOnNow"></div>';

  if (shows.status === 'rejected') {
    blocks.recent = section({ title: 'Recordings', body: errorState(shows.reason) });
  } else if (showList.length) {
    if (shown('recent')) blocks.recent = (section({
      title: 'Recently recorded',
      sub: unwatched ? `${unwatched} unwatched` : '',
      link: '#/library',
      rowId: 'rowRecent',
      body: `<div class="card-row" id="rowRecent">${showList.slice(0, 20).map(showCard).join('')}</div>`,
    }));
  } else if (state.isSyncing) {
    blocks.recent = (section({ title: 'Recordings', body: `<div class="list"><div class="loading-line"><span class="spinner"></span>Syncing your recordings from your Tablo. The first sync takes a minute or two; this page updates when it's done.</div></div>` }));
  } else {
    blocks.recent = (section({ title: 'Recordings', body: emptyState('No recordings yet', 'Schedule a series from the guide and it will show up here.', '<a class="btn btn-primary" href="#/guide">Browse the guide</a>') }));
  }

  // Recordings the Tablo will actually make in the next 48 hours (not just each series' next airing,
  // which may be a rerun it won't record)
  const horizon = Date.now() + 48 * 3600 * 1000;
  const upcoming = (upcomingRes.value && upcomingRes.value.recordings) || [];
  const upNext = upcoming.filter(a => new Date(a.air_datetime).getTime() < horizon && (!onlyMine() || isMyShow(a.show_title))).slice(0, 8);
  if (upNext.length && shown('soon')) {
    blocks.soon = (section({
      title: 'Recording soon',
      sub: 'Next 48 hours',
      link: '#/scheduled?view=upcoming',
      body: `<div class="list">${upNext.map(a => {
        const se = fmt.se(a.season_number, a.episode_number);
        const onNow = new Date(a.air_datetime).getTime() <= Date.now() && !a.wont_record && !a.missed_new;
        const art = imgUrl(a.cover_url || a.backdrop_url);
        return `
          <div class="list-row upnext-row clickable ${a.conflict ? 'conflict' : ''}" ${rowOpen(a)}>
            <div class="upnext-when">${onNow ? '<span class="tag tag-rec-live"><span class="rec-pulse"></span>REC</span>' : esc(fmt.time(a.air_datetime))}<span class="dim">${esc(fmt.dayLabel(a.air_datetime))}</span></div>
            ${art ? `<img class="thumb" src="${esc(art)}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
            <div style="min-width:0">
              <div class="row-title">${esc(a.show_title)}</div>
              <div class="row-sub">${se ? `${se} · ` : ''}${esc(a.episode_title || '')}</div>
            </div>
            <div class="row-sub upnext-ch ch-cell">${channelCell(a)}</div>
            ${conflictTag(a) || (a.is_new ? '<span class="tag tag-new">NEW</span>' : '<span></span>')}
          </div>`;
      }).join('')}</div>`,
    }));
  }

  // Guide alerts: airings with one of the words to watch for (app/alerts.py), with a Record button
  const alertList = (alertsRes.value && alertsRes.value.matches) || [];
  const perWord = {};  // (up to 4 a word on Home: a broad word like Football doesn't fill it)
  if (alertList.length && shown('alerts')) {
    blocks.alerts = section({
      title: 'Guide alerts',
      sub: `For ${esc(alertsRes.value.words.join(', '))} · <a href="#" data-action="guide-alerts">Change</a>`,
      body: `<div class="list">${alertList.filter(a => (perWord[a.alert] = (perWord[a.alert] || 0) + 1) <= 4).slice(0, 12).map(alertRow).join('')}</div>`,
    });
  }

  // Series you recorded before, back with a new season and not set to record
  // (a show is listed in only one of these three, the first shown)
  const backList = shown('back') ? back.value || [] : [];
  if (backList.length) {
    blocks.back = (section({
      title: 'Back for a new season',
      sub: 'Shows you’ve recorded before',
      rowId: 'rowBack',
      body: `<div class="card-row" id="rowBack">${backList.map(guideCard).join('')}</div>`,
    }));
  }
  const backPaths = new Set(backList.map(g => g.path));

  const premList = (prem.value || []).filter(g => !backPaths.has(g.path));
  if (premList.length && shown('premieres')) {
    blocks.premieres = (section({
      title: 'Season premieres',
      sub: 'Upcoming on your antenna channels',
      link: '#/guide?highlight=premieres',
      rowId: 'rowPrem',
      body: `<div class="card-row" id="rowPrem">${premList.map(guideCard).join('')}</div>`,
    }));
  }

  const premPaths = new Set(shown('premieres') ? premList.map(g => g.path) : []);
  const primeList = (prime.value || []).filter(g => !premPaths.has(g.path));
  if (primeList.length && shown('primetime')) {
    blocks.primetime = (section({
      title: 'New in primetime',
      sub: 'Fresh episodes this week',
      link: '#/guide?highlight=primetime_new',
      rowId: 'rowPrime',
      body: `<div class="card-row" id="rowPrime">${primeList.map(guideCard).join('')}</div>`,
    }));
  }

  for (const id of layout.order) if (blocks[id]) parts.push(blocks[id]);

  const subBits = [plural(showList.length, 'show'), plural(totalEps, 'recording')];
  if (schedList.length) subBits.push(`${schedList.length} series scheduled`);
  if (state.storage && state.storage.connected) subBits.push(`${fmt.size(state.storage.free_gb)} free`);

  paint(`<div class="page">
    <div class="page-head"><div><h1 class="page-title">Home</h1><div class="page-sub">${esc(subBits.join(' · '))}</div></div>
      <div class="page-head-actions"><button class="btn btn-sm btn-ghost" data-action="guide-alerts" title="Words to watch for in the guide: a team, a movie, a special">${icon('bell', 15)}Guide alerts</button><button class="btn btn-sm btn-ghost" data-action="home-customize" title="Choose the order of Home's sections, and which ones to show">${icon('settings', 15)}Customize</button></div></div>
    ${parts.join('')}
  </div>`);

  if (!$('#homeOnNow')) return;
  await epgReady;
  const spot = $('#homeOnNow');
  if (!stale(token) && spot) spot.outerHTML = onNowSection();
};

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------
PAGES.library = async (r, token) => {
  const L = state.library;
  paint(`<div class="page">
    <div class="page-head">
      <div><h1 class="page-title">Library</h1><div class="page-sub" id="libSub">&nbsp;</div></div>
    </div>
    <div class="toolbar">
      <div class="input-search">${icon('search', 15)}<input class="input" data-input="library-q" placeholder="Filter recordings" value="${esc(L.q)}"></div>
      ${multiProfile() ? `<div class="segmented" title="My shows: the ones you set to record or watch, and the ones nobody set to record with profiles">
        <button data-action="library-whose" data-value="mine" class="${L.whose !== 'all' ? 'active' : ''}">My shows</button>
        <button data-action="library-whose" data-value="all" class="${L.whose === 'all' ? 'active' : ''}">All shows</button>
      </div>` : ''}
      <div class="segmented">
        <button data-action="library-filter" data-value="all" class="${L.filter === 'all' ? 'active' : ''}">All</button>
        <button data-action="library-filter" data-value="unwatched" class="${L.filter === 'unwatched' ? 'active' : ''}">Unwatched</button>
      </div>
      <div class="grow"></div>
      <select class="select" data-change="library-sort">
        <option value="recent" ${L.sort === 'recent' ? 'selected' : ''}>Recently recorded</option>
        <option value="title" ${L.sort === 'title' ? 'selected' : ''}>Title A–Z</option>
        <option value="episodes" ${L.sort === 'episodes' ? 'selected' : ''}>Most episodes</option>
        <option value="unwatched" ${L.sort === 'unwatched' ? 'selected' : ''}>Most unwatched</option>
      </select>
      <div class="segmented" title="Card style">
        <button data-action="library-layout" data-value="wide" class="${L.layout === 'wide' ? 'active' : ''}">Wide</button>
        <button data-action="library-layout" data-value="posters" class="${L.layout === 'posters' ? 'active' : ''}">Posters</button>
      </div>
    </div>
    <div id="libGrid">${skeletonGrid(8)}</div>
  </div>`);

  await Promise.all([loadShows(), multiProfile() ? loadMyShows() : null]);
  if (stale(token)) return;
  renderLibraryGrid();
};

function renderLibraryGrid() {
  const L = state.library;
  const grid = $('#libGrid');
  if (!grid || !state.shows) return;
  const base = onlyMine() ? state.shows.filter(s => s.mine !== false) : state.shows;
  let items = base.slice();
  const q = L.q.trim().toLowerCase();
  if (q) items = items.filter(s => s.title.toLowerCase().includes(q));
  if (L.filter === 'unwatched') items = items.filter(s => s.unwatched_count > 0);
  const by = {
    recent: (a, b) => (b.latest_recording_date || '').localeCompare(a.latest_recording_date || ''),
    title: (a, b) => sortTitle(a.title).localeCompare(sortTitle(b.title)),
    episodes: (a, b) => b.episode_count - a.episode_count,
    unwatched: (a, b) => b.unwatched_count - a.unwatched_count,
  }[L.sort];
  items.sort(by);

  const totalEps = base.reduce((n, s) => n + s.episode_count, 0);
  $('#libSub').textContent = `${plural(base.length, 'show')} · ${plural(totalEps, 'recording')}${onlyMine() && base.length < state.shows.length ? ` · ${plural(state.shows.length - base.length, 'other show')} in All shows` : ''}`;

  if (!items.length && onlyMine() && !base.length && state.shows.length) {
    grid.innerHTML = emptyState('None of your shows yet', 'Shows you set to record, or watch, show up here. Everything recorded is under All shows: open one and choose Add to My shows.');
    return;
  }
  if (!items.length) {
    grid.innerHTML = state.shows.length
      ? emptyState('Nothing matches', q ? `No recordings match “${L.q}”.` : 'No shows with unwatched episodes.')
      : emptyState('No recordings yet', 'Recordings on your Tablo will appear here after a sync.', '<button class="btn btn-primary" data-action="refresh-library">Sync now</button>');
    return;
  }
  grid.innerHTML = `<div class="card-grid ${L.layout === 'posters' ? 'posters' : ''}">${items.map(showCard).join('')}</div>`;
}

// ---------------------------------------------------------------------------
// Show (recorded episodes)
// ---------------------------------------------------------------------------
PAGES.show = async (r, token) => {
  paint(`<div class="page">${skeletonGrid(1)}</div>`);
  const res = await api(`/api/shows/episodes?show_id=${encodeURIComponent(r.arg)}`);
  if (stale(token)) return;
  state.show = { ...res.show, auto_export_existing: res.auto_export_existing || 0 };
  state.episodes = res.episodes || [];
  state.selected.clear();
  state.seriesLink = null;
  renderShowPage();
  findSeriesForShow(state.show.title, token);
  loadInPlex(token);
};

// Pick out a group of a show's recordings to act on together (Delete, Export, Watch list): a season,
// those without one (Tablo's "Other"), watched or not. Shift-click a checkbox for every row in between
function selectMenu(eps) {
  const seasons = [...new Set(eps.map(e => e.season_number).filter(n => n > 0))].sort((a, b) => a - b);
  const none = eps.filter(e => !(e.season_number > 0)).length;
  const watched = eps.filter(e => e.status === 'Watched').length;
  const opt = (v, label) => `<option value="${v}">${esc(label)}</option>`;
  return `
    <div class="ep-tools" style="display:flex;gap:8px;align-items:center;margin:20px 28px -12px">
      <select class="select select-sm" data-change="ep-select-group" title="Select a group of recordings to delete, export or add to the watch list together (Shift-click a checkbox to select every row in between)">
        <option value="">Select…</option>
        ${seasons.length > 1 ? seasons.map(n => opt(`season:${n}`, `Season ${n} (${eps.filter(e => e.season_number === n).length})`)).join('') : ''}
        ${none && seasons.length ? opt('none', `No season (${none})`) : ''}
        ${watched ? opt('watched', `Watched (${watched})`) : ''}
        ${watched < eps.length ? opt('unwatched', `Not watched (${eps.length - watched})`) : ''}
      </select>
    </div>`;
}

function setSelected(ids) {
  state.selected = new Set(ids);
  $$('[data-change="ep-select"]').forEach(c => {
    c.checked = state.selected.has(c.dataset.id);
    c.closest('.ep-row').classList.toggle('selected', c.checked);
  });
  const all = $('[data-change="ep-select-all"]');
  if (all) all.checked = state.selected.size > 0 && state.selected.size === state.episodes.length;
  updateBulkBar();
}

// Whether the last click on a recording's checkbox had Shift held (the change event doesn't say)
let epSelectShift = false;
document.addEventListener('click', e => {
  if (e.target.matches && e.target.matches('[data-change="ep-select"]')) epSelectShift = e.shiftKey;
}, true);

function renderShowPage() {
  // The same show opened from the Guide or Scheduled (with its upcoming airings below)
  if (parseRoute().name === 'series') { renderSeriesPage({ keepAirings: true }); return; }
  const eps = state.episodes;
  paint(`
    ${showHero({ s: state.show, eps, g: state.seriesLink, where: 'library' })}
    ${eps.length > 1 ? selectMenu(eps) : ''}
    <div class="ep-table">
      <div class="ep-head">
        <input type="checkbox" class="checkbox" data-change="ep-select-all" title="Select all" ${state.selected.size && state.selected.size === eps.length ? 'checked' : ''}>
        <span></span><span>Episode</span><span>Title</span><span>Aired</span><span>Length</span><span class="ep-col-status">Status</span><span></span>
      </div>
      ${eps.length ? eps.map(episodeRow).join('') : emptyState('No episodes left', 'Everything from this show has been deleted.', '<a class="btn" href="#/library">Back to library</a>')}
    </div>
    <div id="hiddenByMe"></div>
    <div style="height:60px"></div>`);
  updateBulkBar();
  showHiddenByMe(state.show.id);
}

// The header of a show's page, the same in the Library (where = 'library') and on a series' page
// from the Guide or Scheduled (where = 'series'): s and eps are the show in the Library and its
// recordings (null and [] when nothing has recorded yet), g the series in the guide (null until found)
function showHero({ s, eps, g, where }) {
  const genres = g && Array.isArray(g.genres) ? g.genres : [];
  const title = (s && s.title) || g.title;
  const bg = imgUrl((s && (s.backdrop_url || s.cover_url)) || (g && (g.backdrop_url || g.cover_url)));
  const cover = (s && (s.cover_url || s.backdrop_url)) || (g && (g.cover_url || g.backdrop_url));
  const desc = (s && s.description) || (g && g.description);
  let kicker, stats, actions = '', rules;
  if (s) {
    const unwatched = eps.filter(e => e.status !== 'Watched');
    const watchedCount = eps.filter(e => e.status === 'Watched' && !e.protected).length;
    const totalSec = eps.reduce((n, e) => n + recLength(e), 0);
    // Prefer an episode in progress, then the oldest unwatched one
    const nextEp = unwatched.find(e => (e.position || 0) > 30) || unwatched[0] || eps[0];
    const nextLabel = nextEp && nextEp.status !== 'Watched' && (nextEp.position || 0) > 30 ? 'Resume' : (unwatched.length ? 'Play next' : 'Play');
    const network = (eps.find(e => e.network) || {}).network;
    kicker = `<span class="tag">Recorded series</span>${network ? `<span class="tag">${esc(network)}</span>` : ''}`;
    stats = `${plural(eps.length, 'episode')} · ${unwatched.length} unwatched${totalSec ? ` · ${fmt.dur(totalSec)} total` : ''}${multiProfile() && (s.owners || []).length ? ` · ${esc(ownersText(s.owners))}` : ''}`;
    actions = `
      ${nextEp ? `<button class="btn btn-primary btn-lg" data-action="play-ep" data-id="${esc(nextEp.id)}" ${nextLabel === 'Resume' ? 'data-mode="resume"' : ''}>${icon('play', 16)}${nextLabel}: ${esc(fmt.se(nextEp.season_number, nextEp.episode_number) || episodeTitle(nextEp))}</button>` : ''}
      ${unwatched.length
        ? `<button class="btn btn-lg" data-action="mark-show-watched" data-value="true">${icon('check', 16)}Mark all watched</button>`
        : (eps.length ? `<button class="btn btn-lg" data-action="mark-show-watched" data-value="false">${icon('x', 16)}Mark all unwatched</button>` : '')}
      ${watchedCount ? `<button class="btn btn-lg btn-danger" data-action="delete-watched">${icon('trash', 16)}Delete ${watchedCount} watched</button>` : ''}
      ${multiProfile() && (s.owners || []).length ? (s.mine === false
        ? `<button class="btn btn-lg" data-action="my-show" data-id="${esc(s.id)}" data-value="1" title="You watch it too: it shows in your Library, and the Tablo keeps its recordings until you’ve watched them">${icon('star', 16)}Add to My shows</button>`
        : (s.owners.includes(profileState.current.name) ? `<button class="btn btn-lg" data-action="my-show" data-id="${esc(s.id)}" data-value="" title="Take it off your shows. It stays yours while you’ve watched or started any of it">${icon('check', 16)}In My shows</button>` : '')) : ''}`;
    rules = showRules(s, eps);
  } else {
    const cat = { series: 'TV series', movies: 'Movie', sports: 'Sports' }[g.category] || 'TV series';
    kicker = `<span class="tag">${esc(cat)}</span>${genres.slice(0, 3).map(x => `<span class="tag">${esc(x)}</span>`).join('')}`;
    stats = g.orig_air_date ? `Premiered ${esc(String(g.orig_air_date).slice(0, 4))}` : '';
    // Nothing recorded yet: commercial finding can be turned on already (by the series' title)
    rules = g.category !== 'sports' && g.title ? `
      <div class="hero-rules">
        <label class="rule-field" title="TabloView finds the commercial breaks in this show’s recordings in the background (on this PC), so you can skip them. You can turn it on before anything has recorded.">
          <input type="checkbox" class="switch" id="seriesCommercials" data-change="series-commercials" disabled>
          <span>Skip commercials</span>
        </label>
      </div>` : '';
  }
  if (g && g.has_premiere) kicker += '<span class="tag tag-premiere">Premiere coming up</span>';
  return `
    <div class="hero">
      ${bg ? `<div class="hero-bg" style="background-image:url('${esc(bg)}')"></div>` : ''}
      <div class="hero-inner">
        <div class="hero-art">${artImg(cover, title)}</div>
        <div class="hero-body">
          <div class="hero-kicker">${kicker}${scheduleSlot(title, (s && s.category) || (g && g.category), g && g.orig_air_date)}</div>
          <h1 class="hero-title">${esc(title)}</h1>
          <div class="hero-stats">${stats}</div>
          ${desc ? `<p class="hero-desc" data-action="toggle-desc" title="Click to expand">${esc(desc)}</p>` : ''}
          <div class="hero-actions">${actions}<span id="seriesLinkSlot" style="display:contents">${g ? seriesLinks(g, s, where) : ''}</span></div>
          ${streamingSlot(title, (s && s.category) || (g && g.category), g && g.orig_air_date)}
          ${rules}
        </div>
      </div>
    </div>`;
}

// Whether a series has ended, or when it comes back after the guide's two weeks (TVmaze, no key; off
// in Settings). Asked once per title while the page is open, like the streaming line below.
const scheduleAnswers = {};
function scheduleSlot(title, category, premiered) {
  if (!title || (category && category !== 'series')) return '';
  const year = /^\d{4}/.test(premiered || '') ? Number(String(premiered).slice(0, 4)) : '';
  const k = `${title}|${year}`;
  if (!(k in scheduleAnswers)) {
    scheduleAnswers[k] = null;
    api(`/api/show_schedule?title=${encodeURIComponent(title)}${year ? `&year=${year}` : ''}`)
      .then(r => {
        scheduleAnswers[k] = r.schedule;
        const slot = $('#scheduleSlot');
        if (slot && slot.dataset.key === k) slot.innerHTML = scheduleTag(r.schedule);
      })
      .catch(() => { delete scheduleAnswers[k]; });
  }
  return `<span id="scheduleSlot" data-key="${esc(k)}" style="display:contents">${scheduleTag(scheduleAnswers[k])}</span>`;
}

// "Ended", "Returns Mar 3" (past the guide's two weeks) or "Return date not announced"
function scheduleWords(a) {
  if (!a) return '';
  if (a.status === 'Ended') return `Ended${a.previous ? ` ${a.previous.date.slice(0, 4)}` : ''}`;
  if (a.next) {
    const day = new Date(`${a.next.date}T12:00:00`);
    if ((day - Date.now()) / 86400000 <= 14) return '';
    const opts = { month: 'short', day: 'numeric', ...(day.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) };
    return `Returns ${day.toLocaleDateString(undefined, opts)}`;
  }
  return a.status === 'To Be Determined' ? 'Return date not announced' : '';
}

function scheduleTag(a) {
  const words = scheduleWords(a);
  return words ? `<span class="tag" title="From TVmaze.com">${esc(words)}</span>` : '';
}

// Where the show or movie is streaming (TMDB, with the user's own key; nothing without one). Asked once
// per title while the page is open: the page repaints often, and the answer fills the slot when it comes.
const streamingAnswers = {};
function streamingSlot(title, category, premiered) {
  if (!title || category === 'sports') return '';
  const kind = category === 'movies' ? 'movie' : 'tv';
  const year = /^\d{4}/.test(premiered || '') ? Number(String(premiered).slice(0, 4)) : '';
  const k = `${kind}|${title}|${year}`;
  if (!(k in streamingAnswers)) {
    streamingAnswers[k] = null;
    api(`/api/streaming?title=${encodeURIComponent(title)}&kind=${kind}${year ? `&year=${year}` : ''}`)
      .then(r => {
        streamingAnswers[k] = r.streaming;
        const slot = $('#streamingSlot');
        if (slot && slot.dataset.key === k) slot.innerHTML = streamingHtml(r.streaming);
      })
      .catch(() => { delete streamingAnswers[k]; });
  }
  return `<div class="hero-streaming" id="streamingSlot" data-key="${esc(k)}">${streamingHtml(streamingAnswers[k])}</div>`;
}

function streamingHtml(a) {
  if (!a || !a.services || !a.services.length) return '';
  const names = a.services.map(s => `<b>${esc(s.name)}</b>${s.free ? ' <span class="dim">(free)</span>' : ''}`).join(', ');
  // JustWatch has the listings (TMDB's terms ask for the credit); the link is TMDB's page with every
  // way to watch it, rent and buy too, each linked to the service
  return `${icon('tv', 15)}<span>Streaming on ${names}${a.link ? ` · <a href="${esc(a.link)}" target="_blank" rel="noopener">All ways to watch</a>` : ''} <span class="dim">(listings from JustWatch)</span></span>`;
}

// The series recording button, and a link to the other page about the show
// Start and end times set in the Tablo app (seconds added to the airing's: start 60 = a minute late).
// TabloView only shows them: how the Tablo app changes them isn't known.
function offsetsText(o) {
  if (!o || !(o.start || o.end)) return '';
  const amount = sec => {
    const a = Math.abs(sec);
    return a % 60 ? `${a} s` : `${a / 60} min`;
  };
  return [o.start ? `starts ${amount(o.start)} ${o.start > 0 ? 'late' : 'early'}` : '',
          o.end ? `ends ${amount(o.end)} ${o.end > 0 ? 'late' : 'early'}` : '']
    .filter(Boolean).join(' · ').replace(/^./, c => c.toUpperCase());
}

// "7:31 PM", "7:59 PM" -> "7:31–7:59 PM"
const sameHalf = (a, b) => {
  const m = /\s?([AP]M)$/i.exec(a);
  return m && b.endsWith(m[1]) ? `${a.slice(0, m.index)}–${b}` : `${a}–${b}`;
};

// An airing set to record with its own times: when the Tablo really records it
function recTimes(ep, end) {
  const o = ep.offsets;
  if (!ep.air_datetime || !end || !o || !(o.start || o.end)) return '';
  const at = (iso, sec) => fmt.time(new Date(new Date(iso).getTime() + sec * 1000).toISOString());
  return `Records ${esc(sameHalf(at(ep.air_datetime, o.start), at(end, o.end)))}${ep.after_game ? ' · after the game' : ''}`;
}

// The times line under an airing set to record: click to change them
function recTimesButton(ep, end) {
  if (!ep.is_scheduled || !/^\/guide\/(series\/episodes|sports\/events|movies\/airings)\/\d+$/.test(ep.path || '')) return '';
  const o = ep.offsets || {};
  return `<button class="link-btn rec-times" data-action="rec-times" data-path="${esc(ep.path)}" data-start="${o.start || 0}" data-end="${o.end || 0}" data-source="${esc(o.source || 'none')}" title="${ep.after_game ? `Ends later in case ${esc(ep.after_game)} runs over (Settings → General). ` : ''}Change when your Tablo starts and stops recording this episode">${recTimes(ep, end) || 'Change times'}</button>`;
}

const OFFSET_CHOICES = [-900, -600, -300, -180, -120, -60, 0, 60, 120, 180, 300, 600, 900, 1800, 3600];
const offsetLabel = sec => {
  if (!sec) return 'On time';
  const a = Math.abs(sec);
  const amt = a >= 3600 && a % 3600 === 0 ? `${a / 3600} hour` : `${a / 60} min`;
  return `${amt} ${sec > 0 ? 'late' : 'early'}`;
};

// Start and end times for a series (all its recordings) or one airing set to record, on the Tablo
async function editRecTimes(el) {
  const path = el.dataset.path;
  const airing = !/^\/guide\/series\/\d+$/.test(path);
  const kind = /\/sports\//.test(path) ? 'game' : /\/movies\//.test(path) ? 'movie' : 'episode';
  const g = state.series || {};
  const cur = airing ? { start: +el.dataset.start || 0, end: +el.dataset.end || 0, source: el.dataset.source }
    : { ...(g.record_offsets || { start: 0, end: 0 }), source: 'show' };
  const seriesTimes = offsetsText(g.record_offsets);
  const opts = v => [...new Set([...OFFSET_CHOICES, v])].sort((a, b) => a - b)
    .map(x => `<option value="${x}" ${x === v ? 'selected' : ''}>${offsetLabel(x)}</option>`).join('');
  let pick = {};
  const ok = await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">${airing ? `Recording times for this ${kind}` : `Recording times for ${esc(g.title || 'this series')}`}</div>
      <div class="dialog-text">${airing
        ? `Only this ${kind}. ${kind !== 'episode' ? '' : seriesTimes ? `The series records: ${esc(seriesTimes.toLowerCase())}.` : 'The rest of the series records on time.'}`
        : 'Every recording of this series. An episode given its own times keeps them.'}
        Starting early or ending late uses the tuner longer, which can clash with another recording.</div>
      <div class="times-fields">
        <label class="rule-field"><span>Start</span><select class="select select-sm" data-f="start">${opts(cur.start)}</select></label>
        <label class="rule-field"><span>End</span><select class="select select-sm" data-f="end">${opts(cur.end)}</select></label>
      </div>
    </div>
    <div class="dialog-foot">
      ${airing && cur.source === 'airing' ? `<button class="btn btn-ghost" data-follow style="margin-right:auto">${kind === 'episode' ? 'Same as the series' : 'Back to on time'}</button>` : ''}
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" data-action="modal-ok" data-autofocus>Save</button>
    </div>`, {
    onReady: m => {
      m.querySelectorAll('select').forEach(sel => sel.addEventListener('change', () => { pick[sel.dataset.f] = +sel.value; }));
      const f = m.querySelector('[data-follow]');
      if (f) f.addEventListener('click', () => { pick = { follow: true }; closeModal(true); });
    },
  });
  if (!ok) return;
  const body = pick.follow ? { path, follow: true }
    : { path, start: 'start' in pick ? pick.start : cur.start, end: 'end' in pick ? pick.end : cur.end };
  if (!body.follow && body.start === cur.start && body.end === cur.end) return;
  try {
    const res = await api('/api/guide/offsets', { method: 'POST', body: JSON.stringify(body) });
    const o = res.offsets;
    if (!airing) {
      g.record_offsets = o.start || o.end ? { start: o.start, end: o.end } : null;
      state.guideCache.set(path, g);
      renderSeriesPage({ keepAirings: true });
      const lost = (res.scheduled_before ?? 0) - (res.scheduled_after ?? res.scheduled_before ?? 0);
      if (lost > 0) toast(`Your Tablo planned the series again: ${plural(lost, 'episode')} set to record ${lost === 1 ? 'is' : 'are'} no longer. Check the airings below.`, 'error');
    } else if (!res.is_scheduled) {
      toast('Your Tablo no longer plans to record this episode', 'error');
    }
    toast(airing ? `This ${kind}: ${(offsetsText(o) || 'on time').toLowerCase()}` : `${g.title}: ${(offsetsText(o) || 'on time').toLowerCase()}`, 'success');
    loadSeriesAirings(g.path);
    state.scheduled.items = null;
  } catch (err) {
    toast(`Couldn't change the times: ${err.message}`, 'error');
  }
}

function seriesLinks(g, s, where) {
  const timed = where === 'series' && g.category === 'series' && /^\/guide\/series\/\d+$/.test(g.path || '') && g.schedule_rule && g.schedule_rule !== 'none';
  const rec = recButton(g).replace('rec-btn', 'rec-btn btn-lg') + (timed
    ? `<button class="btn btn-lg btn-ghost" data-action="rec-times" data-path="${esc(g.path)}" title="When your Tablo starts and stops recording this series">${icon('clock', 16)}${esc(offsetsText(g.record_offsets) || 'On time')}</button>`
    : '');
  if (where === 'library') return `${rec}<button class="btn btn-lg btn-ghost" data-action="open-series" data-path="${esc(g.path)}">Upcoming airings ${icon('next', 16)}</button>`;
  return `${rec}${s ? `<button class="btn btn-lg btn-ghost" data-action="open-show" data-id="${esc(s.id)}">${icon('library', 16)}${plural(s.episode_count || 0, 'recording')} in library</button>` : ''}`;
}

const KEEP_CHOICES = [1, 2, 3, 5, 10, 20];
const CLEANUP_CHOICES = [1, 3, 7, 14, 30];

// Keep (a rule on the Tablo, which deletes older recordings itself) and automatic cleanup (TabloView
// deletes watched ones some days after watching)
function showRules(s, eps) {
  if (!eps.length) return '';
  const keepOpts = [...new Set([...KEEP_CHOICES, ...(s.keep ? [s.keep] : [])])].sort((a, b) => a - b);
  const cleanOpts = [...new Set([...CLEANUP_CHOICES, ...(s.cleanup_days ? [s.cleanup_days] : [])])].sort((a, b) => a - b);
  const keep = (s.path || '').startsWith('/recordings/series/') ? `
    <label class="rule-field" title="A rule on your Tablo: it deletes older recordings of this show itself, even when TabloView isn’t running">
      <span>Keep</span>
      <select class="select select-sm" data-change="show-keep">
        <option value="">All recordings</option>
        ${keepOpts.map(n => `<option value="${n}" ${s.keep === n ? 'selected' : ''}>Newest ${n}</option>`).join('')}
      </select>
    </label>` : '';
  return `
    <div class="hero-rules">
      <label class="rule-field" title="TabloView finds the commercial breaks in this show’s recordings in the background (on this PC), so you can skip them">
        <input type="checkbox" class="switch" data-change="show-commercials" ${s.find_commercials ? 'checked' : ''}>
        <span>Skip commercials</span>
      </label>
      ${s.find_commercials ? '<button class="btn btn-sm btn-ghost" data-action="show-commercials-redo" title="Find the commercials again in this show’s unwatched recordings: after a TabloView update improves the finder, or to have Claude do them">Find again</button>' : ''}
      <label class="rule-field" title="A backup: TabloView exports each new recording of this show to MP4, once it has finished recording, while TabloView is running. They go where your exports go (Downloads).">
        <input type="checkbox" class="switch" data-change="show-auto-export" ${s.auto_export ? 'checked' : ''}>
        <span>Export to MP4</span>
      </label>
      ${s.plex || s.plex_archive ? `<label class="rule-field" title="Once Plex has a recording’s export (the same size, the recording complete), TabloView deletes the recording from your Tablo, while it’s running. Protected recordings are kept.">
        <input type="checkbox" class="switch" data-change="show-plex-archive" ${s.plex_archive ? 'checked' : ''}>
        <span>Delete once in Plex</span>
      </label>` : ''}
      ${keep}
      <label class="rule-field" title="TabloView deletes watched recordings of this show this long after you watch them, while it’s running (also in the tray). Protected recordings are kept.">
        <span>Delete watched</span>
        <select class="select select-sm" data-change="show-cleanup">
          <option value="">Never</option>
          ${cleanOpts.map(n => `<option value="${n}" ${s.cleanup_days === n ? 'selected' : ''}>${n === 1 ? 'After 1 day' : `After ${n} days`}</option>`).join('')}
        </select>
      </label>
    </div>`;
}

// Export a show's recordings to MP4 automatically. Turning it on asks about the ones recorded already
async function setAutoExport(el) {
  const s = state.show;
  let existing = false;
  if (el.checked && s.auto_export_existing) {
    const n = s.auto_export_existing;
    const pick = await openModal(`
      <div class="dialog-body">
        <div class="dialog-title">Export ${esc(s.title)} to MP4 automatically?</div>
        <div class="dialog-text">Each new recording is exported once it has finished recording, while TabloView is running. ${esc(plural(n, 'recording'))} of this show ${n === 1 ? 'is' : 'are'} here already: export ${n === 1 ? 'it' : 'those'} too?</div>
      </div>
      <div class="dialog-foot">
        <button class="btn" data-action="modal-cancel">Cancel</button>
        <button class="btn" data-action="modal-choice" data-value="new">New ones only</button>
        <button class="btn btn-primary" data-action="modal-choice" data-value="all" data-autofocus>Those too</button>
      </div>`);
    if (!pick) { el.checked = false; return; }
    existing = pick === 'all';
  }
  try {
    const res = await api(`/api/shows/auto_export?show_id=${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ on: el.checked, existing }) });
    if (res.show) mergeShow(res.show);
    if (!el.checked) toast(`New recordings of ${s.title} won’t be exported any more`, 'success');
    else toast(res.waiting
      ? `Exporting ${plural(res.waiting, 'recording')} of ${s.title}, one at a time; new ones follow as they finish recording. Track them under Downloads.`
      : `New recordings of ${s.title} will be exported to MP4 once they finish recording`, 'success');
  } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
}

// Delete a show's recordings from the Tablo once Plex has their exports (app/plex.py archive)
async function setPlexArchive(el) {
  const s = state.show;
  if (el.checked) {
    const ok = await confirmDialog({
      title: `Delete ${s.title} from your Tablo once it’s in Plex?`,
      text: 'After each export of this show is in Plex, the recording is deleted from your Tablo. Plex keeps the only copy, so this can’t be undone. Protected and incomplete recordings are kept. Turn on Export to MP4 too to have every new recording go to Plex.',
      confirm: 'Delete once in Plex', danger: true,
    });
    if (!ok) { el.checked = false; return; }
  }
  try {
    await api(`/api/plex/archive?show_id=${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ on: el.checked }) });
    mergeShow({ ...s, plex_archive: el.checked });
    toast(el.checked ? `Recordings of ${s.title} will be deleted from your Tablo once they’re in Plex` : `Recordings of ${s.title} stay on your Tablo`, 'success');
  } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
}

// Which of the show's recordings Plex has already: an In Plex tag, and a question before exporting again
async function loadInPlex(token) {
  if (!state.show || !state.show.plex) return;
  let res;
  try { res = await api(`/api/plex/have?show_id=${encodeURIComponent(state.show.id)}`); } catch { return; }
  if (stale(token) || !(res.ids || []).length) return;
  const ids = new Set(res.ids);
  for (const ep of state.episodes) ep.in_plex = ids.has(ep.id);
  for (const ep of state.episodes) {
    const cell = ep.in_plex && $(`[data-ep-row="${CSS.escape(ep.id)}"] .ep-col-status`);
    if (cell) cell.innerHTML = episodeStatus(ep);
  }
}

async function confirmReexport(eps) {
  const there = eps.filter(e => e && e.in_plex);
  if (!there.length) return true;
  return confirmDialog({
    title: eps.length === 1 ? 'This one is in Plex already' : `${plural(there.length, 'recording')} ${there.length === 1 ? 'is' : 'are'} in Plex already`,
    text: 'Exporting again makes another copy, which Plex lists twice. Export anyway?',
    confirm: 'Export anyway',
  });
}

function mergeShow(show) {
  state.show = state.show && state.show.id === show.id ? { ...state.show, ...show } : show;
}

async function setKeep(el) {
  const s = state.show;
  const count = el.value ? Number(el.value) : null;
  if (count) {
    const newestFirst = [...state.episodes].sort((a, b) => (b.air_date || '').localeCompare(a.air_date || ''));
    const goes = newestFirst.slice(count);
    const ok = await confirmDialog({
      title: `Keep only the newest ${plural(count, 'recording')} of ${s.title}?`,
      text: `Your Tablo will delete older recordings of this show, ${goes.length ? `now (${plural(goes.length, 'recording')}) and ` : ''}as new ones are recorded, even when TabloView isn’t running.`,
      confirm: goes.length ? 'Keep newest only' : 'Save', danger: goes.length > 0,
    });
    if (!ok) { el.value = s.keep || ''; return; }
  }
  el.disabled = true;
  try {
    const res = await api(`/api/shows/keep?show_id=${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ count }) });
    if (res.show) mergeShow(res.show);
    toast(count ? `Your Tablo will keep the newest ${plural(count, 'recording')}` : 'Your Tablo will keep all recordings', 'success');
    // The Tablo removes the extras itself; pick that up shortly
    if (count && count < state.episodes.length) setTimeout(() => !state.isSyncing && refreshLibrary(), 8000);
  } catch (err) {
    el.value = s.keep || '';
    toast(`Couldn't change the keep rule: ${err.message}`, 'error');
  } finally {
    el.disabled = false;
  }
}

async function setCleanup(el) {
  const s = state.show;
  const days = el.value ? Number(el.value) : null;
  if (days) {
    const ok = await confirmDialog({
      title: `Delete watched episodes of ${s.title} automatically?`,
      text: `TabloView will permanently delete each watched recording ${days === 1 ? '1 day' : `${days} days`} after you watch it (checked after each sync, while TabloView is running or in the tray). Protected recordings are kept.`,
      confirm: 'Turn on',
    });
    if (!ok) { el.value = s.cleanup_days || ''; return; }
  }
  try {
    const res = await api(`/api/shows/cleanup?show_id=${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ days }) });
    if (res.show) mergeShow(res.show);
    toast(days ? `Watched episodes will be deleted ${days === 1 ? '1 day' : `${days} days`} after watching` : 'Automatic cleanup off', 'success');
  } catch (err) {
    el.value = s.cleanup_days || '';
    toast(`Couldn't save: ${err.message}`, 'error');
  }
}

// A recording that failed or came out short: pick another airing of the same episode to record
async function rerecordDialog(id) {
  const ep = findEpisode(id) || {};
  let airings;
  try { airings = (await api(`/api/episodes/${encodeURIComponent(id)}/rerecord`)).airings; } catch (err) { toast(err.message, 'error'); return; }
  const name = [fmt.se(ep.season_number, ep.episode_number), episodeTitle(ep)].filter(Boolean).join(' · ');
  await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Record ${esc(name || 'this episode')} again</div>
      ${airings.length ? `<div class="dialog-text">It airs again ${airings.length === 1 ? 'once' : `${airings.length} times`} in the next two weeks:</div>
        <div class="list" style="margin-top:12px">${airings.map(a => `
          <div class="list-row rerecord-row">
            <div><div class="row-title">${esc(fmt.dayLabel(a.air_datetime))} · ${esc(fmt.time(a.air_datetime))}</div>
              <div class="row-sub">${esc([a.channel_network, a.channel_call_sign].filter(Boolean).join(' · '))}</div></div>
            ${a.schedule_state === 'scheduled'
              ? '<span class="tag tag-accent">Set to record</span>'
              : `<button class="btn btn-sm btn-primary" data-action="rerecord-pick" data-path="${esc(a.path)}">${icon('plus', 14)}Record this one</button>`}
          </div>`).join('')}</div>`
        : `<div class="dialog-text">It doesn’t air again in the next two weeks of the guide. With “Record failed recordings again” on (Settings page), TabloView keeps checking and records it if it comes up.</div>`}
    </div>
    <div class="dialog-foot"><button class="btn" data-action="modal-ok" data-autofocus>Close</button></div>`);
}

// Which channels' recordings fail, why and when (from the Tablo's own failure reasons, kept over time)
function signalPanel(sig) {
  const list = (sig && sig.channels) || [];
  if (!list.length) return '';
  const badge = { frequent: '<span class="tag tag-warn">Frequent problems</span>', some: '<span class="tag">Some problems</span>', ok: '<span class="dim">Fine</span>' };
  const signalTrouble = list.some(c => c.status !== 'ok' && c.signal);
  return `
    <section class="set-card">
      <header class="set-card-head"><h3>By channel</h3><p>How recordings on each channel turned out over the last ${sig.days} days, and why the Tablo says any failed.</p></header>
      <div class="set-body signal-list">${list.map(c => `
        <div class="signal-row ${c.status}">
          <div class="signal-ch"><b>${esc(c.channel)}</b> ${esc(c.call_sign)}${c.network ? ` <span class="dim">${esc(c.network)}</span>` : ''}</div>
          <div>${c.problems ? `${c.problems} of ${plural(c.recordings, 'recording')} had problems` : `${plural(c.recordings, 'recording')}, no problems`}</div>
          <div class="dim">${esc([c.reason, c.when].filter(Boolean).join(', '))}${c.last_problem ? ` · last ${esc(fmt.day(c.last_problem))}` : ''}</div>
          <div>${badge[c.status]}</div>
        </div>`).join('')}</div>
      ${signalTrouble ? `<p class="set-sub dim" style="font-size:12.5px;padding-bottom:18px">Weak or lost signal is almost always the antenna, not the Tablo. Check where the channel’s tower is (rabbitears.info or antennaweb.org) and aim the antenna toward it; try it higher up or at a different window, or add an amplifier for long cable runs. Then run a channel scan in the Tablo app, which also shows each channel’s signal strength. Storms and heavy rain can cause it too.</p>` : ''}
    </section>`;
}

// Where MP4 exports go: the Windows folder picker on the PC, or a typed path where there isn't one
async function chooseExportFolder(btn, typed = false) {
  let path = null;
  btn.disabled = true;
  try {
    if (typed) throw Object.assign(new Error(''), { status: 0 });
    toast('Choose a folder in the window that opened (it may be behind the browser)');
    path = (await api('/api/system/pick_folder', { method: 'POST' })).path;
    if (!path) return;
  } catch (err) {
    // No picker here (Mac, Linux, another device) or it couldn't open: type the path instead
    const current = btn.closest('.export-folder')?.querySelector('.path-box')?.title || '';
    path = await promptExportFolder(err.status === 500 ? 'The folder window couldn’t open on this PC. ' : '', current);
    if (!path) return;
  } finally {
    btn.disabled = false;
  }
  try {
    const res = await api('/api/system/export_folder', { method: 'POST', body: JSON.stringify({ path }) });
    toast(`Exports will be saved to ${res.downloads_dir}`, 'success');
    route();
  } catch (err) { toast(err.message, 'error'); }
}

function promptExportFolder(why = '', current = '') {
  let value = null;
  const example = /Win/.test(navigator.platform) ? 'D:\\Videos\\Tablo' : '/home/you/Videos/Tablo';
  return openModal(`
    <form class="dialog-body" id="folderForm">
      <div class="dialog-title">Save exports to</div>
      <div class="dialog-text">${esc(why)}Type the full path of a folder, for example <code>${esc(example)}</code>${/Win/.test(navigator.platform) ? ', or a network folder such as <code>\\\\NAS\\Plex\\TV</code>' : ''}. It's created if it doesn't exist.</div>
      <input class="input" id="folderInput" style="width:100%;margin-top:12px" value="${esc(current)}" data-autofocus>
    </form>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" id="folderSave">Save</button>
    </div>`, {
    onReady: el => {
      const save = e => { e && e.preventDefault(); value = el.querySelector('#folderInput').value.trim(); closeModal(true); };
      el.querySelector('#folderForm').addEventListener('submit', save);
      el.querySelector('#folderSave').addEventListener('click', save);
    },
  }).then(() => value);
}

// Set or change the PIN (on the PC). Resolves true once it's saved.
async function setPinDialog(title = 'PIN for other devices', text = 'Phones, tablets and other computers on your network sign in with it once. Changing it signs them all out.') {
  let saved = false;
  await openModal(`
    <form class="dialog-body" id="setPinForm">
      <div class="dialog-title">${esc(title)}</div>
      <div class="dialog-text">${esc(text)}</div>
      <input class="input pin-input" id="newPin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="4 to 6 digits" autocomplete="new-password" data-autofocus style="margin-top:14px">
      <div class="pin-error" id="newPinError"></div>
    </form>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" id="savePin">Save PIN</button>
    </div>`, {
    onReady: el => {
      const save = async e => {
        e && e.preventDefault();
        const pin = el.querySelector('#newPin').value.trim();
        if (!/^[0-9]{4,6}$/.test(pin)) { el.querySelector('#newPinError').textContent = 'Use 4 to 6 digits.'; return; }
        try {
          await api('/api/lan/pin', { method: 'POST', body: JSON.stringify({ pin }) });
          saved = true;
          toast('PIN saved', 'success');
          closeModal(true);
        } catch (err) { el.querySelector('#newPinError').textContent = err.message; }
      };
      el.querySelector('#setPinForm').addEventListener('submit', save);
      el.querySelector('#savePin').addEventListener('click', save);
    },
  });
  return saved;
}

// The user's own Anthropic key, for finding commercials with Claude (checked with Anthropic on saving)
async function claudeKeyDialog() {
  let saved = false;
  await openModal(`
    <form class="dialog-body" id="claudeKeyForm">
      <div class="dialog-title">Find commercials with Claude</div>
      <div class="dialog-text">Paste an API key from your Anthropic account (console.anthropic.com → API keys). It stays on this PC and is only sent to Anthropic.</div>
      <input class="input" id="claudeKey" type="password" placeholder="sk-ant-…" autocomplete="off" spellcheck="false" data-autofocus style="margin-top:14px;width:100%">
      <div class="pin-error" id="claudeKeyError"></div>
    </form>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" id="saveClaudeKey">Save key</button>
    </div>`, {
    onReady: el => {
      const save = async e => {
        e && e.preventDefault();
        const key = el.querySelector('#claudeKey').value.trim();
        if (!key) { el.querySelector('#claudeKeyError').textContent = 'Paste your API key.'; return; }
        const btn = el.querySelector('#saveClaudeKey');
        btn.disabled = true;
        btn.textContent = 'Checking…';
        try {
          await api('/api/settings/claude_key', { method: 'POST', body: JSON.stringify({ key }) });
          saved = true;
          toast('Claude will find the commercials from now on', 'success');
          closeModal(true);
        } catch (err) {
          el.querySelector('#claudeKeyError').textContent = err.message;
          btn.disabled = false;
          btn.textContent = 'Save key';
        }
      };
      el.querySelector('#claudeKeyForm').addEventListener('submit', save);
      el.querySelector('#saveClaudeKey').addEventListener('click', save);
    },
  });
  return saved;
}

// The user's own TMDB key, for where shows are streaming (checked with TMDB on saving)
async function tmdbKeyDialog() {
  let saved = false;
  await openModal(`
    <form class="dialog-body" id="tmdbKeyForm">
      <div class="dialog-title">Where to stream</div>
      <div class="dialog-text">Paste your API Read Access Token or API key from TMDB (themoviedb.org → Settings → API; a free account). It stays on this PC and is only sent to TMDB.</div>
      <input class="input" id="tmdbKey" type="password" placeholder="eyJ… or the 32-character API key" autocomplete="off" spellcheck="false" data-autofocus style="margin-top:14px;width:100%">
      <div class="pin-error" id="tmdbKeyError"></div>
    </form>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" id="saveTmdbKey">Save key</button>
    </div>`, {
    onReady: el => {
      const save = async e => {
        e && e.preventDefault();
        const key = el.querySelector('#tmdbKey').value.trim();
        if (!key) { el.querySelector('#tmdbKeyError').textContent = 'Paste your key.'; return; }
        const btn = el.querySelector('#saveTmdbKey');
        btn.disabled = true;
        btn.textContent = 'Checking…';
        try {
          await api('/api/settings/tmdb_key', { method: 'POST', body: JSON.stringify({ key }) });
          saved = true;
          Object.keys(streamingAnswers).forEach(k => delete streamingAnswers[k]);
          toast('Show pages now say where they’re streaming', 'success');
          closeModal(true);
        } catch (err) {
          el.querySelector('#tmdbKeyError').textContent = err.message;
          btn.disabled = false;
          btn.textContent = 'Save key';
        }
      };
      el.querySelector('#tmdbKeyForm').addEventListener('submit', save);
      el.querySelector('#saveTmdbKey').addEventListener('click', save);
    },
  });
  return saved;
}

// Just this recording, whatever its show's Skip commercials setting
async function findCommercials(id) {
  try {
    const res = await api(`/api/episodes/${encodeURIComponent(id)}/find_commercials`, { method: 'POST' });
    const ep = findEpisode(id);
    if (ep && res.queued) ep.commercials = 'queued';
    toast(res.queued
      ? `TabloView will find the commercials in this recording${res.ahead ? ` after ${plural(res.ahead, 'other')}` : ''} (about 3 minutes per half hour, while nothing is playing)`
      : 'Its commercial breaks are already marked', 'success');
    rerenderAfterProgress();
  } catch (err) { toast(err.message, 'error'); }
}

async function setProtected(id, value) {
  try {
    await api(`/api/episodes/${encodeURIComponent(id)}/protected`, { method: 'POST', body: JSON.stringify({ protected: value }) });
    const ep = findEpisode(id);
    if (ep) ep.protected = value;
    toast(value ? 'Protected: it won’t be deleted automatically' : 'No longer protected', 'success');
    rerenderAfterProgress();
  } catch (err) {
    toast(`Couldn't change protection: ${err.message}`, 'error');
  }
}

function episodeStatus(ep) {
  const tag = episodeStatusTag(ep) + commercialTag(ep) + dropoutTag(ep)
    + (ep.in_plex ? '<span class="ad-tag" title="Plex has this episode already">In Plex</span>' : '');
  return ep.incomplete
    ? `${tag}<button class="link-btn" data-action="rerecord" data-id="${esc(ep.id)}" title="Find another airing of this episode to record">Record again</button>`
    : tag;
}

// What the background commercial finder has done with this recording (shows with Skip commercials on)
function commercialTag(ep) {
  if (ep.commercials === 'done') {
    // When: after Find again, the only sign it ran when the breaks come out the same
    const w = fmt.when(ep.commercials_found_at).replace(/^(Today|Yesterday) /, (m, d) => `${d.toLowerCase()} at `);
    const found = w ? `, found ${w}` : '';
    const noClaude = ep.claude_failed ? '<span class="ad-tag dim" title="Claude couldn’t be reached for this recording, so TabloView found its breaks itself. Claude is asked again later (Settings → Commercials &amp; dropouts shows why)">No Claude</span>' : '';
    return noClaude + (ep.commercial_breaks
      ? `<span class="ad-tag" title="${plural(ep.commercial_breaks, 'commercial break')} marked${ep.commercials_by_claude ? ' by Claude' : ''}${found}; skip them in the player">${icon('next', 11)}${ep.commercial_breaks}</span>`
      : '<span class="ad-tag dim" title="No commercial breaks found${found}">0</span>');
  }
  if (ep.commercials === 'queued' || ep.commercials === 'analyzing') {
    const running = ep.commercials === 'analyzing' || (state.adProgress && state.adProgress.episode_id === ep.id);
    return `<span class="ad-tag ad-progress ${running ? '' : 'dim'}" data-ad-ep="${esc(ep.id)}" title="Commercial breaks are found in the background while nothing is playing">${running ? 'Finding commercials' : 'Waiting'}</span>`;
  }
  if (ep.commercials === 'unreliable') return '<span class="ad-tag dim" title="The show and its ads look too much alike to mark the breaks safely">–</span>';
  if (ep.commercials === 'failed') return `<span class="ad-tag dim" title="${esc(`Couldn’t look for the commercials${ep.commercials_error ? `: ${ep.commercials_error}` : ''}. Tried again on its own later, or use Find commercials in this recording’s menu`)}">!</span>`;
  return '';
}

// Signal dropouts found in this recording (the Tablo flagged it as not clean): marked in red in the player
function dropoutTag(ep) {
  if (ep.finding_dropouts) return '<span class="ad-tag drop-tag dim" title="Looking for signal dropouts in this recording (in the background, while nothing is playing)">Checking signal</span>';
  const d = ep.dropouts || [];
  if (!d.length) return '';
  const secs = Math.round(d.reduce((sum, x) => sum + (x.end - x.start), 0));
  return `<span class="ad-tag drop-tag" title="${plural(d.length, 'signal dropout')} (${fmt.dur(secs) || `${secs} s`} in all) where the picture breaks up or freezes; marked in red on the timeline, and skippable">${plural(d.length, 'dropout')}</span>`;
}

function episodeStatusTag(ep) {
  if (ep.recording_state === 'recording') return '<span class="tag tag-live">Recording</span>';
  if (ep.recording_state === 'failed') {
    const mins = Math.round((ep.actual_duration || 0) / 60);
    const why = ep.recording_error && ep.recording_error.details === 'weak_signal' ? 'weak signal' : 'signal lost';
    // A failed recording can also run past the show's end (the Tablo keeps retrying after losing signal):
    // then nothing was cut short, but parts may be missing or glitchy
    if (ep.duration && (ep.actual_duration || 0) >= ep.duration - 60) {
      return `<span class="tag tag-warn" title="The Tablo lost the signal during this recording (${why}); parts may be missing or glitchy">Signal problems</span>`;
    }
    return mins > 0
      ? `<span class="tag tag-warn" title="Recording stopped after ${mins} min (${why})">Partial · ${mins}m</span>`
      : `<span class="tag tag-rec" title="Recording failed (${why})">Failed</span>`;
  }
  if (ep.ended_early) {
    const mins = Math.round((ep.actual_duration || 0) / 60);
    return `<span class="tag tag-warn" title="The recording stopped ${fmt.dur(ep.ended_early)} before the show ended">Short · ${mins}m</span>`;
  }
  if (ep.status === 'Watched') return '<span class="dim">Watched</span>';
  if ((ep.position || 0) > 30) {
    const left = fmt.dur(recLength(ep) - ep.position);
    return `<span class="tag tag-accent" title="Stopped at ${fmtClock(ep.position)}">${left ? `${left} left` : 'In progress'}</span>`;
  }
  return '<span class="tag tag-accent">Unwatched</span>';
}

function progressBar(ep) {
  if (ep.status === 'Watched' || !((ep.position || 0) > 30) || !recLength(ep)) return '';
  const pct = Math.min(100, Math.round((ep.position / recLength(ep)) * 100));
  return `<div class="ep-progress"><div style="width:${pct}%"></div></div>`;
}

function episodeRow(ep) {
  const watched = ep.status === 'Watched';
  const sel = state.selected.has(ep.id);
  // A frame from the recording itself; the series art stands in when the Tablo has none
  const thumb = imgUrl(ep.snapshot_url || (state.show && (state.show.backdrop_url || state.show.cover_url)));
  return `
    <div class="ep-row ${watched ? 'watched' : ''} ${sel ? 'selected' : ''}" data-ep-row="${esc(ep.id)}">
      <input type="checkbox" class="checkbox" data-change="ep-select" data-id="${esc(ep.id)}" ${sel ? 'checked' : ''}>
      <button class="ep-thumb" data-action="play-ep" data-id="${esc(ep.id)}" title="Play">
        ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy">` : ''}
        <span class="ep-thumb-play">${icon('play', 14)}</span>
      </button>
      <div class="ep-se">${esc(fmt.se(ep.season_number, ep.episode_number) || '—')}</div>
      <div class="ep-main">
        <div class="ep-title">${ep.protected ? `<span class="ep-lock" title="Protected on your Tablo: it won’t be deleted automatically, and Delete watched skips it">${icon('lock', 13)}</span>` : ''}${esc(episodeTitle(ep))}</div>
        ${ep.description ? `<div class="ep-desc" title="${esc(ep.description)}">${esc(ep.description)}</div>` : ''}
        ${progressBar(ep)}
      </div>
      <div class="ep-cell">${esc(fmt.day(ep.air_date))}</div>
      <div class="ep-cell">${esc(fmt.dur(recLength(ep)))}</div>
      <div class="ep-col-status">${episodeStatus(ep)}</div>
      <button class="icon-btn" data-action="ep-menu" data-id="${esc(ep.id)}" title="More actions">${icon('more')}</button>
    </div>`;
}

// Link a recorded show to its guide series (for schedule controls), matched by title
async function findSeriesForShow(title, token) {
  state.seriesLink = null;
  try {
    const res = await api(`/api/guide/shows?search=${encodeURIComponent(title)}&limit=10`);
    if (stale(token)) return;
    const match = cacheGuide(res.shows).find(g => g.title.toLowerCase() === title.toLowerCase());
    if (match) { state.seriesLink = match; placeSeriesLink(match); }
  } catch { /* optional */ }
}

function placeSeriesLink(g) {
  const slot = $('#seriesLinkSlot');
  if (!slot) return;
  slot.innerHTML = seriesLinks(g, state.show, 'library');
  hydrateIcons(slot);
}

function clearSelection() {
  state.selected.clear();
  updateBulkBar();
}

function updateBulkBar() {
  const n = state.selected.size;
  $('#bulkBar').classList.toggle('visible', n > 0);
  $('#bulkCount').textContent = `${n} selected`;
}

async function deleteEpisode(id) {
  const ep = state.episodes.find(e => e.id === id);
  const name = `“${ep ? episodeTitle(ep) : 'This episode'}”`;
  const prot = ep && ep.protected ? ' It’s protected on your Tablo, so it would otherwise be kept.' : '';
  const how = await askDelete({
    title: ep && ep.protected ? 'Delete this protected recording?' : 'Delete this recording?',
    single: `${name} will be permanently removed from your Tablo.${prot}`, subject: name, extra: prot,
  });
  if (!how) return;
  try {
    const res = await api(`/api/episodes/${encodeURIComponent(id)}${how === 'everyone' ? '?everyone=true' : ''}`, { method: 'DELETE' });
    state.episodes = state.episodes.filter(e => e.id !== id);
    state.selected.delete(id);
    if (res.show) mergeShow(res.show);
    deletedToast(res, 1, 'recording', id);
    afterEpisodeChange();
  } catch (err) {
    toast(`Delete failed: ${err.message}`, 'error');
  }
}

async function bulkDelete() {
  const ids = Array.from(state.selected);
  if (!ids.length) return;
  const prot = state.episodes.filter(e => state.selected.has(e.id) && e.protected).length;
  const protNote = prot ? ` ${prot === 1 ? 'One of them is' : `${prot} of them are`} protected on your Tablo.` : '';
  const how = await askDelete({
    title: `Delete ${plural(ids.length, 'recording')}?`,
    single: `They will be permanently removed from your Tablo.${protNote}`, subject: plural(ids.length, 'recording'), them: true, extra: protNote,
  });
  if (!how) return;
  try {
    const res = await api('/api/episodes/bulk_delete', { method: 'POST', body: JSON.stringify({ episode_ids: ids, everyone: how === 'everyone' }) });
    const deleted = new Set(res.deleted_ids || []);
    state.episodes = state.episodes.filter(e => !deleted.has(e.id));
    deleted.forEach(id => state.selected.delete(id));
    deletedToast(res, res.deleted_count, 'recording');
    if (res.errors && res.errors.length) toast(`${res.errors.length} couldn't be deleted: ${res.errors[0]}`, 'error');
    afterEpisodeChange();
  } catch (err) {
    toast(`Delete failed: ${err.message}`, 'error');
  }
}

async function deleteWatched() {
  // Protected recordings are kept (the server skips them too)
  const watched = state.episodes.filter(e => e.status === 'Watched' && !e.protected);
  const kept = state.episodes.filter(e => e.status === 'Watched' && e.protected).length;
  if (!watched.length) return;
  const keptNote = kept ? ` ${plural(kept, 'protected recording')} will be kept.` : '';
  const how = await askDelete({
    title: `Delete ${plural(watched.length, 'watched episode')}?`,
    single: `${kept ? 'The' : 'All'} watched episodes of “${state.show.title}” will be permanently removed from your Tablo.${keptNote}`,
    subject: `The ${plural(watched.length, 'episode')} of “${state.show.title}” you’ve watched`, them: watched.length > 1, extra: keptNote,
  });
  if (!how) return;
  try {
    const res = await api(`/api/shows/delete_watched?show_id=${encodeURIComponent(state.show.id)}${how === 'everyone' ? '&everyone=true' : ''}`, { method: 'POST' });
    const deleted = new Set(res.deleted_ids || []);
    state.episodes = state.episodes.filter(e => !deleted.has(e.id));
    deleted.forEach(id => state.selected.delete(id));
    if (res.show) mergeShow(res.show);
    deletedToast(res, res.deleted_count, 'watched episode');
    if (res.errors && res.errors.length) toast(`${res.errors.length} couldn't be deleted: ${res.errors[0]}`, 'error');
    afterEpisodeChange();
  } catch (err) {
    toast(`Delete failed: ${err.message}`, 'error');
  }
}

function afterEpisodeChange() {
  state.shows = null;
  loadStorage();
  if (!state.episodes.length && parseRoute().name !== 'series') {
    // Nothing left of the show: back where you came from (Home, the Library, a search), as its
    // Back button does; the Library when the show page was opened directly
    const from = state.cameFrom;
    if (from && from.split('?')[0] !== location.hash.split('?')[0]) history.back(); else location.replace('#/library');
    return;
  }
  const scroll = view().scrollTop;
  renderShowPage();
  view().scrollTop = scroll;
}

async function bulkExport() {
  const ids = Array.from(state.selected);
  if (!ids.length) return;
  if (!await confirmReexport(ids.map(findEpisode))) return;
  try {
    const res = await api('/api/episodes/export_batch', { method: 'POST', body: JSON.stringify({ episode_ids: ids }) });
    setActiveExports(state.activeExports + (res.count || ids.length));
    toast(`${plural(res.count || ids.length, 'export')} queued. They run one at a time; track them under Downloads.`, 'success');
    ACTIONS['bulk-clear']();
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  }
}

async function exportEpisode(id) {
  if (!await confirmReexport([findEpisode(id)])) return;
  try {
    await api(`/api/episodes/${encodeURIComponent(id)}/export`, { method: 'POST' });
    setActiveExports(state.activeExports + 1);
    toast('Export started. Track it under Downloads.', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  }
}

// ---------------------------------------------------------------------------
// Guide
// ---------------------------------------------------------------------------
const GUIDE_PAGE = 120;

function guideTabs(streamingTab) {
  const tab = (href, label, active) => `<a href="${href}" class="${active ? 'active' : ''}" style="display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:7px;font-weight:500;font-size:13px">${label}</a>`;
  return `<div class="segmented tabs">${tab('#/guide', 'Antenna channels', !streamingTab)}${tab('#/guide?tab=streaming', 'Streaming channels', streamingTab)}</div>`;
}

PAGES.guide = async (r, token) => {
  if (r.query.get('tab') === 'streaming') return streamingGuide(token);
  const G = state.guide;
  if (r.query.has('q')) G.q = r.query.get('q');
  if (r.query.has('highlight')) { G.highlight = r.query.get('highlight'); G.sort = 'soonest'; }

  paint(`<div class="page">
    <div class="page-head">
      <div><h1 class="page-title">Guide</h1><div class="page-sub">Shows on your antenna channels over the next two weeks</div></div>
      <div class="page-head-actions"><button class="btn btn-ghost btn-sm" data-action="guide-alerts" title="Words to watch for in the guide: a team, a movie, a special">${icon('bell', 15)}Alerts</button><button class="btn btn-ghost btn-sm" data-action="sync-guide">${icon('refresh', 15)}Refresh guide</button></div>
    </div>
    <div class="toolbar">${guideTabs(false)}</div>
    <div class="toolbar">
      <div class="input-search">${icon('search', 15)}<input class="input" data-input="guide-q" placeholder="Search the guide" value="${esc(G.q)}"></div>
      <div class="segmented" id="guideHighlights">${guideHighlightButtons()}</div>
      <div class="grow"></div>
      <select class="select" data-change="guide-rule">
        <option value="">Any status</option>
        <option value="scheduled" ${G.rule === 'scheduled' ? 'selected' : ''}>Recording</option>
        <option value="unscheduled" ${G.rule === 'unscheduled' ? 'selected' : ''}>Not recording</option>
      </select>
      <select class="select" data-change="guide-sort">
        <option value="primetime" ${G.sort === 'primetime' ? 'selected' : ''}>Recommended</option>
        <option value="soonest" ${G.sort === 'soonest' ? 'selected' : ''}>Airing soonest</option>
        <option value="title" ${G.sort === 'title' ? 'selected' : ''}>Title A–Z</option>
        <option value="airings" ${G.sort === 'airings' ? 'selected' : ''}>Most airings</option>
        <option value="recent" ${G.sort === 'recent' ? 'selected' : ''}>Newest series</option>
      </select>
    </div>
    <div class="chip-row" id="guideTypes">${guideTypeChips()}</div>
    <div id="guideGrid">${skeletonGrid(10)}</div>
  </div>`);
  await loadGuide(token);
};

// The same chips as the Streaming tab's categories
function guideTypeChips() {
  const G = state.guide;
  return [['all', 'All'], ['series', 'TV shows'], ['movies', 'Movies'], ['sports', 'Sports']]
    .map(([v, label]) => `<button class="chip ${G.category === v ? 'active' : ''}" data-action="guide-type" data-value="${v}">${label}</button>`).join('');
}

function guideHighlightButtons() {
  const G = state.guide, h = G.highlights || {};
  const b = (value, label, count) => `<button data-action="guide-highlight" data-value="${value}" class="${G.highlight === value ? 'active' : ''}">${label}${count !== undefined ? ` <span class="count">${count}</span>` : ''}</button>`;
  return b('', 'Everything') + b('foryou', 'For you') + b('premieres', 'Premieres', h.premieres) + b('primetime_new', 'New in primetime', h.primetime_new);
}

async function loadGuide(token, append = false) {
  const G = state.guide;
  const types = $('#guideTypes');
  if (types) types.classList.toggle('hidden', G.highlight === 'foryou');
  if (G.highlight === 'foryou') return loadForYou(token);
  const params = new URLSearchParams({ sort: G.sort, limit: String(GUIDE_PAGE), offset: String(append ? G.offset : 0) });
  if (G.q.trim()) params.set('search', G.q.trim());
  if (G.highlight) params.set('highlight', G.highlight);
  if (G.category !== 'all') params.set('category', G.category);
  if (G.rule) params.set('rule', G.rule);
  try {
    const res = await api(`/api/guide/shows?${params}`);
    if (token !== undefined && stale(token)) return;
    const items = cacheGuide(res.shows);
    G.items = append ? G.items.concat(items) : items;
    G.offset = G.items.length;
    G.hasMore = items.length === GUIDE_PAGE;
    G.highlights = res.highlights || G.highlights;
    $('#navScheduledCount').textContent = res.total_scheduled || '';
    renderGuideGrid();
  } catch (err) {
    const grid = $('#guideGrid');
    if (grid) { grid.innerHTML = errorState(err, 'guide-reload'); hydrateIcons(grid); }
  }
}

function renderGuideGrid() {
  const G = state.guide;
  const grid = $('#guideGrid');
  if (!grid) return;
  const hl = $('#guideHighlights');
  if (hl) hl.innerHTML = guideHighlightButtons();
  if (!G.items.length) {
    grid.innerHTML = emptyState('Nothing found', G.q ? `Nothing in the guide matches “${G.q}”.` : 'Try a different filter.');
    return;
  }
  // Only the Recording view includes series with no upcoming airings; list those after a divider
  const airing = G.items.filter(g => g.next_airing);
  const waiting = G.items.filter(g => !g.next_airing);
  if (G.category === 'sports' && airing.length) {
    grid.innerHTML = sportsGrid(airing);
    hydrateIcons(grid);
    return;
  }
  grid.innerHTML = `${airing.length ? `<div class="card-grid">${airing.map(guideCard).join('')}</div>` : ''}
    ${G.hasMore ? '<div style="text-align:center;margin-top:28px"><button class="btn" data-action="guide-more">Show more</button></div>' : ''}
    ${waiting.length ? `
      <div class="section-head" style="margin:${airing.length ? '36px' : '0'} 0 14px">
        <h2 class="section-title">No upcoming airings</h2>
        <span class="section-sub">${plural(waiting.length, 'series', 'series')} · the Tablo keeps these rules and records new episodes when they're in the guide</span>
      </div>
      <div class="card-grid">${waiting.map(guideCard).join('')}</div>` : ''}`;
}

// Sports: each Tablo sports entry is a league ("NFL Football", "Premier League Soccer") tagged with its
// sport, so group the leagues under their sport instead of one long list, with buttons to pick a sport
const SPORT_GENERIC = new Set(['sports', 'sports event', 'sports non-event', 'sports talk']);

function sportOf(g) {
  const genre = (g.genres || []).find(x => !SPORT_GENERIC.has(String(x).toLowerCase()));
  return genre || 'Other sports';
}

function sportsGrid(items) {
  const G = state.guide;
  const groups = new Map();
  for (const g of items) {
    const s = sportOf(g);
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(g);
  }
  // Busiest sports first; 'Other sports' last
  const sports = [...groups.keys()].sort((a, b) =>
    (a === 'Other sports') - (b === 'Other sports') || groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  if (G.sport && !groups.has(G.sport)) G.sport = '';
  const b = (value, label, count) => `<button data-action="guide-sport" data-value="${esc(value)}" class="${G.sport === value ? 'active' : ''}">${esc(label)}${count !== undefined ? ` <span class="count">${count}</span>` : ''}</button>`;
  const picker = `<div class="segmented" style="margin-bottom:22px;flex-wrap:wrap">${b('', 'All sports')}${sports.map(s => b(s, s, groups.get(s).length)).join('')}</div>`;
  const shown = G.sport ? [G.sport] : sports;
  return picker + shown.map((s, i) => `
    <div class="section-head" style="margin:${i ? '32px' : '0'} 0 14px">
      <h2 class="section-title">${esc(s)}</h2>
      <span class="section-sub">${plural(groups.get(s).length, 'league')}</span>
    </div>
    <div class="card-grid">${groups.get(s).map(guideCard).join('')}</div>`).join('');
}

const reloadGuide = debounce(() => loadGuide(routeToken), 220);

// Guide → For you: shows to try, from the series being recorded (app/recommend.py). Claude picks them
// when there's a key; asked again only when the recorded series change, after a week, or New picks
const PREMIERE_LABEL = { series: 'Series premiere', season: 'Season premiere' };

async function loadForYou(token, refresh = false) {
  const grid = $('#guideGrid');
  if (!grid) return;
  const hl = $('#guideHighlights');
  if (hl) hl.innerHTML = guideHighlightButtons();
  grid.innerHTML = `<p class="section-sub" style="margin:0 0 14px">Picking shows for you…</p>${skeletonGrid(8)}`;
  let res;
  try {
    res = await api(`/api/guide/recommendations${refresh ? '?refresh=1' : ''}`);
  } catch (err) {
    if (token !== undefined && stale(token)) return;
    grid.innerHTML = errorState(err, 'guide-reload');
    hydrateIcons(grid);
    return;
  }
  if (token !== undefined && stale(token)) return;
  if (!res.recorded) {
    grid.innerHTML = emptyState('Nothing to go by yet', 'Set a few series to record, and For you suggests others on your channels that you might like.');
    return;
  }
  const shows = cacheGuide(res.shows || []);
  const premiering = shows.filter(g => g.premiere && PREMIERE_LABEL[g.premiere.kind]);
  const rest = shows.filter(g => !premiering.includes(g));
  const card = g => {
    const p = g.premiere && PREMIERE_LABEL[g.premiere.kind];
    // The premiere's own date, not just the next airing
    return guideCard(p ? { ...g, has_premiere: true, next_airing: { ...(g.next_airing || {}), datetime: g.premiere.datetime } } : g);
  };
  const how = res.by === 'claude'
    ? `Picked by Claude from the ${plural(res.recorded, 'series', 'series')} you record · <button class="link-btn" data-action="foryou-refresh">New picks</button>`
    : `Matched by genre to the ${plural(res.recorded, 'series', 'series')} you record. With a Claude key (Settings → Playback), Claude picks them instead: it knows the shows, not just their genres.`;
  grid.innerHTML = `
    <p class="section-sub" style="margin:0 0 18px">${how}</p>
    ${res.error ? `<p class="section-sub" style="margin:-8px 0 18px;color:var(--warn)">Claude couldn’t be asked just now, so these ${res.by === 'claude' ? 'are its last picks' : 'are by genre'}.</p>` : ''}
    ${!shows.length ? emptyState('Nothing to suggest', 'Nothing airing in the next two weeks looks like what you record.') : ''}
    ${premiering.length ? `
      <div class="section-head" style="margin:0 0 14px">
        <h2 class="section-title">Premiering soon</h2>
        <span class="section-sub">The easiest time to start a show</span>
      </div>
      <div class="card-grid">${premiering.map(card).join('')}</div>` : ''}
    ${rest.length ? `
      ${premiering.length ? `<div class="section-head" style="margin:36px 0 14px"><h2 class="section-title">More to try</h2></div>` : ''}
      <div class="card-grid">${rest.map(card).join('')}</div>` : ''}`;
  hydrateIcons(grid);
}

// ---------------------------------------------------------------------------
// Guide → Streaming channels: Tablo's online guide for the free streaming channels, by category
// ---------------------------------------------------------------------------
async function streamingGuide(token) {
  const F = state.fast;
  paint(`<div class="page">
    <div class="page-head">
      <div><h1 class="page-title">Guide</h1><div class="page-sub">Shows on the free streaming channels over the next week</div></div>
    </div>
    <div class="toolbar">${guideTabs(true)}</div>
    <div class="toolbar">
      <div class="input-search">${icon('search', 15)}<input class="input" data-input="fast-q" placeholder="Search streaming channels" value="${esc(F.q)}"></div>
      <label class="switch-row" style="margin:0" title="Channels whose shows your Tablo is allowed to record">
        <input type="checkbox" class="switch" data-change="fast-recordable" ${F.recordable ? 'checked' : ''}>
        <span>Recordable channels only</span>
      </label>
    </div>
    <div class="chip-row" id="fastCategories"></div>
    <div id="fastGrid">${skeletonGrid(10)}</div>
  </div>`);
  await loadStreaming(token);
}

async function loadStreaming(token) {
  const F = state.fast;
  const params = new URLSearchParams({ category: F.category, recordable: F.recordable ? 'true' : 'false' });
  if (F.q.trim()) params.set('q', F.q.trim());
  try {
    const res = await api(`/api/streaming/shows?${params}`);
    if (token !== undefined && stale(token)) return;
    F.data = res;
    renderStreaming();
    // First visit: the listings are still loading (about ten seconds); look again shortly
    if (res.loading && !res.shows.length) setTimeout(() => { if (parseRoute().name === 'guide' && !stale(token)) loadStreaming(token); }, 3000);
  } catch (err) {
    const grid = $('#fastGrid');
    if (grid) { grid.innerHTML = errorState(err, 'fast-reload'); hydrateIcons(grid); }
  }
}

const reloadStreaming = debounce(() => loadStreaming(routeToken), 220);

function renderStreaming() {
  const F = state.fast, d = F.data;
  const grid = $('#fastGrid'), chips = $('#fastCategories');
  if (!grid || !d) return;
  const total = d.categories.reduce((n, c) => n + c.count, 0);
  const chip = (id, label, n) => `<button class="chip ${F.category === id ? 'active' : ''}" data-action="fast-category" data-value="${id}">${esc(label)} <span class="count">${n}</span></button>`;
  chips.innerHTML = d.categories.length ? chip('all', 'All', total) + d.categories.map(c => chip(c.id, c.label, c.count)).join('') : '';
  if (!d.shows.length) {
    grid.innerHTML = d.loading
      ? '<div class="loading-line" style="padding:28px"><span class="spinner"></span>Loading the streaming channels’ listings…</div>'
      : emptyState('Nothing found', d.error ? `Couldn’t load the streaming listings: ${d.error}` : F.q ? `No streaming show matches “${F.q}”.` : 'Try a different category.');
    return;
  }
  grid.innerHTML = `<div class="card-grid">${d.shows.map(streamCard).join('')}</div>`;
}

function streamCard(s) {
  const n = s.next_airing;
  const when = s.on_now ? '<span class="hl">On now</span>' : `<span class="hl">${esc(fmt.when(n.datetime))}</span>`;
  return `
    <div class="media-card" data-action="fast-show" data-id="${esc(s.show_id)}" title="${esc(s.title)}">
      <div class="media-art">${artImg(s.image, s.title)}${s.on_now ? '<span class="art-badge art-badge-left" style="background:var(--rec)">On now</span>' : ''}</div>
      <div class="media-meta">
        <div class="media-title">${esc(s.title)}</div>
        <div class="media-sub">${when} · ${esc(n.channel_name)}${s.channels.length > 1 ? ` +${s.channels.length - 1}` : ''}</div>
        <div class="media-foot fast-foot">
          ${n.channel_logo ? `<img class="fast-logo" src="${esc(n.channel_logo)}" alt="" loading="lazy">` : ''}
          ${s.can_record ? '<span class="tag" title="Your Tablo is allowed to record this channel">Recordable</span>' : ''}
        </div>
      </div>
    </div>`;
}

// Record, or stop recording, a streaming airing on the Tablo; then show the airings again
async function recordStreaming(el) {
  const on = el.dataset.on === '1';
  el.disabled = true;
  try {
    const res = await api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: el.dataset.id, scheduled: on }) });
    const ok = on ? res.schedule_state === 'scheduled' || res.schedule_state === 'recording' : res.schedule_state !== 'scheduled';
    toast(on ? (ok ? 'Your Tablo will record it' : 'Your Tablo didn’t confirm the recording; check Scheduled')
             : (ok ? 'Recording cancelled' : 'Your Tablo still has it set to record'), ok ? 'success' : 'error');
    state.upcoming = null;
    const item = el.dataset.key && state.epgItems[el.dataset.key];
    if (item && ok) {
      item.airing.schedule_state = on ? 'scheduled' : 'none';
      if (!on) item.airing.recording_now = false;
      renderEpg();
    }
  } catch (err) {
    toast(`Couldn't ${on ? 'record' : 'cancel'} it: ${err.message}`, 'error');
  }
  if (el.dataset.key) openAiringModal(el.dataset.key);
  else openStreamShow(el.dataset.show);
}

// A streaming show's upcoming airings, with Watch for the one on now
async function openStreamShow(showId) {
  const s = ((state.fast.data && state.fast.data.shows) || []).find(x => x.show_id === showId);
  let airings = [];
  try { airings = (await api(`/api/streaming/shows/${encodeURIComponent(showId)}/airings`)).airings; } catch { /* shown empty */ }
  const now = Date.now();
  const rows = airings.slice(0, 40).map(a => {
    const start = new Date(a.air_datetime).getTime(), end = start + (a.duration || 0) * 1000;
    const onNow = start <= now && now < end;
    const se = fmt.se(a.season_number, a.episode_number);
    const ep = [se, a.title && a.title !== a.show_title ? a.title : ''].filter(Boolean).join(' · ');
    return `<div class="fast-airing">
      <div class="upnext-when">${onNow ? '<span class="tag tag-rec-live"><span class="rec-pulse"></span>ON NOW</span>' : esc(fmt.when(a.air_datetime))}<span class="dim">until ${esc(fmt.time(new Date(end).toISOString()))}</span></div>
      <div style="min-width:0">
        <div class="row-title" style="font-weight:600">${esc(ep || a.show_title)}</div>
        ${a.description ? `<div class="row-sub" title="${esc(a.description)}">${esc(a.description)}</div>` : ''}
      </div>
      <div class="ch-cell">${a.channel_logo ? `<img class="ch-logo" src="${esc(a.channel_logo)}" alt="" loading="lazy">` : ''}<span class="ch-label">${esc(a.channel_name)}</span></div>
      <div class="fast-acts">
        ${onNow ? `<button class="btn btn-sm btn-primary" data-action="modal-watch-live" data-id="${esc(a.channel_identifier)}" data-name="${esc(a.channel_name)}" data-kind="fast">${icon('play', 13)}Watch</button>` : ''}
        ${!a.can_record ? '' : ['scheduled', 'recording'].includes(a.schedule_state)
          ? `<button class="btn btn-sm rec-set" data-action="fast-record" data-id="${esc(a.id)}" data-show="${esc(showId)}" data-on="0" title="Your Tablo will record this. Click to cancel.">${icon('check', 13)}Recording</button>`
          : `<button class="btn btn-sm" data-action="fast-record" data-id="${esc(a.id)}" data-show="${esc(showId)}" data-on="1" title="Record this on your Tablo">${onNow ? 'Record from now' : 'Record'}</button>`}
      </div>
    </div>`;
  }).join('');
  const recordable = airings.some(a => a.can_record);
  await openModal(`
    <div class="dialog-body scroll">
      <div class="dialog-title">${esc((s && s.title) || (airings[0] && airings[0].show_title) || 'Show')}</div>
      <div class="dialog-text">${airings.length ? `${plural(airings.length, 'airing')} on the streaming channels this week.` : 'No more airings this week.'}
        ${recordable ? ' Choose Record to have your Tablo record one.' : ''}</div>
      <div class="fast-airings">${rows}</div>
    </div>
    <div class="dialog-foot"><button class="btn" data-action="modal-ok" data-autofocus>Close</button></div>`, { wide: true });
}

// ---------------------------------------------------------------------------
// Series (guide show detail + upcoming airings)
// ---------------------------------------------------------------------------
PAGES.series = async (r, token) => {
  const path = r.arg;
  let g = state.guideCache.get(path);
  if (!g || !('record_offsets' in g)) {
    if (!g) paint(`<div class="page">${skeletonGrid(1)}</div>`);
    g = await api(`/api/guide/series?path=${encodeURIComponent(path)}`);
    if (stale(token)) return;
    cacheGuide([g]);
  }
  state.series = g;
  state.seriesAirings = null;
  await loadShows().catch(() => []);
  if (stale(token)) return;
  // A show with recordings gets the Library page's header (play, watched, its rules)
  const libShow = (state.shows || []).find(s => s.title.toLowerCase() === (g.title || '').toLowerCase());
  state.show = null;
  state.episodes = [];
  if (libShow) {
    try {
      const res = await api(`/api/shows/episodes?show_id=${encodeURIComponent(libShow.id)}`);
      if (stale(token)) return;
      state.show = { ...res.show, auto_export_existing: res.auto_export_existing || 0 };
      state.episodes = res.episodes || [];
      state.selected.clear();
    } catch { /* the guide's header instead */ }
  }
  renderSeriesPage();
  loadSeriesAirings(path, token);
};

function ruleControl(g) {
  if (fromListings(g.path)) return '';
  const rule = g.schedule_rule || 'none';
  const b = (value, label) => `<button data-action="set-rule" data-path="${esc(g.path)}" data-rule="${value}" class="${rule === value ? 'active' : ''}">${label}</button>`;
  return `<div class="segmented rule" data-rule-control="${esc(g.path)}">${b('none', "Don't record")}${b('new', 'New episodes')}${b('all', 'All episodes')}</div>`;
}

function renderSeriesPage({ keepAirings = false } = {}) {
  const g = state.series;
  const scroll = keepAirings ? view().scrollTop : 0;
  const kept = keepAirings && state.seriesAirings;
  paint(`
    ${showHero({ s: state.show, eps: state.episodes || [], g, where: 'series' })}
    <div class="page">
      <div class="section-head"><h2 class="section-title">Upcoming airings</h2><span class="section-sub" id="airingsSub">${kept ? esc(kept.sub) : ''}</span></div>
      <div class="list" id="seriesAirings">${kept ? kept.html : '<div class="loading-line"><span class="spinner"></span>Checking upcoming airings on your Tablo…</div>'}</div>
    </div>`);
  if (keepAirings) view().scrollTop = scroll;
  const sw = $('#seriesCommercials');
  if (sw) api(`/api/shows/commercials?title=${encodeURIComponent(g.title)}`)
    .then(res => { sw.checked = res.on; sw.disabled = false; })
    .catch(() => {});
}

async function loadSeriesAirings(path, token) {
  const box = $('#seriesAirings');
  try {
    const res = await api(`/api/guide/series/episodes?series_path=${encodeURIComponent(path)}`);
    if (token !== undefined && stale(token)) return;
    const eps = res.episodes || [];
    const sub = $('#airingsSub');
    if (sub) sub.textContent = !eps.length ? '' : res.cant_record ? plural(eps.length, 'airing') : `${plural(eps.length, 'airing')} · ${eps.filter(e => e.is_scheduled).length} set to record`;
    const note = res.cant_record ? `<div class="loading-line">${icon('info', 16)}${esc(res.cant_record)}</div>` : '';
    box.innerHTML = note + (eps.length ? eps.map(airingRow).join('') : emptyState('No upcoming airings', 'Nothing from this series is in the guide for the next two weeks.'));
    state.seriesAirings = { sub: sub ? sub.textContent : '', html: box.innerHTML };
  } catch (err) {
    if (box) box.innerHTML = `<div class="loading-line" style="color:var(--rec)">${icon('alert', 16)}Couldn't load airings: ${esc(err.message)}</div>`;
  }
}

function airingRow(ep) {
  const ch = ep.channel || {};
  const num = ch.major ? `${ch.major}.${ch.minor}` : '';
  const end = ep.air_datetime ? new Date(new Date(ep.air_datetime).getTime() + (ep.duration || 0) * 1000).toISOString() : '';
  const se = fmt.se(ep.season_number, ep.episode_number);
  const isNew = (ep.qualifiers || []).map(q => String(q).toLowerCase()).includes('new');
  const title = episodeTitle(ep);
  return `
    <div class="list-row airing-row">
      <div class="airing-when"><b>${esc(fmt.dayLabel(ep.air_datetime))}</b><span>${esc(fmt.time(ep.air_datetime))}–${esc(fmt.time(end))}</span>${recTimesButton(ep, end)}</div>
      <div class="channel-chip">
        ${ch.logo_url ? `<img src="${esc(ch.logo_url)}" alt="" loading="lazy">` : ''}
        <div class="ch-text"><div class="ch-name">${esc(ch.network || ch.call_sign || 'Channel')}</div><div class="ch-sub">${esc([num, ch.call_sign].filter(Boolean).join(' '))}</div></div>
      </div>
      <div style="min-width:0">
        <div class="row-title">${se ? `<span class="dim">${se}</span> ` : ''}${esc(title)}</div>
        ${ep.description ? `<div class="row-sub" title="${esc(ep.description)}">${esc(ep.description)}</div>` : ''}
      </div>
      <div>${isNew ? '<span class="tag tag-new">NEW</span>' : ''}</div>
      ${fromListings(ep.path) ? '<span></span>' : `<button class="toggle-rec ${ep.is_scheduled ? 'on' : ''}" data-action="toggle-airing" data-path="${esc(ep.path)}" data-on="${ep.is_scheduled ? '1' : ''}">
        ${ep.is_scheduled ? `${icon('check', 14)}Recording` : `${icon('plus', 14)}Record`}
      </button>`}
    </div>`;
}

async function setRule(path, rule) {
  const g = state.guideCache.get(path) || { path, title: 'Series' };
  try {
    await api('/api/guide/series/schedule', { method: 'POST', body: JSON.stringify({ path, rule }) });
    g.schedule_rule = rule;
    state.guideCache.set(path, g);
    state.scheduled.items = null;
    // Refresh every record button / rule control for this series in place
    $$('[data-rule-path]').filter(el => el.dataset.rulePath === path).forEach(el => {
      const lg = el.classList.contains('btn-lg');
      el.outerHTML = lg ? recButton(g).replace('rec-btn', 'rec-btn btn-lg') : recButton(g);
    });
    $$('[data-rule-control]').filter(el => el.dataset.ruleControl === path).forEach(el => { el.outerHTML = ruleControl(g); });
    const label = rule === 'new' ? 'recording new episodes' : rule === 'all' ? 'recording all episodes' : 'no longer recording';
    toast(`${g.title}: ${label}`, rule === 'none' ? 'info' : 'success');
    loadScheduled(true).catch(() => {});
    if (parseRoute().name === 'series' && state.series && state.series.path === path) {
      state.series.schedule_rule = rule;
      renderSeriesPage({ keepAirings: true });
      loadSeriesAirings(path);
    }
    if (parseRoute().name === 'scheduled') renderScheduledList();
  } catch (err) {
    toast(`Couldn't change recording: ${err.message}`, 'error');
  }
}

function recMenu(anchor, path) {
  const g = state.guideCache.get(path) || { path };
  const rule = g.schedule_rule || 'none';
  openMenu(anchor, [
    { heading: 'Record this series' },
    { label: 'New episodes only', icon: 'plus', checked: rule === 'new', run: () => setRule(path, 'new') },
    { label: 'All episodes', icon: 'plus', checked: rule === 'all', run: () => setRule(path, 'all') },
    ...(rule !== 'none' ? [{ sep: true }, { label: 'Stop recording', icon: 'x', danger: true, run: () => setRule(path, 'none') }] : []),
    { sep: true },
    { label: 'Upcoming airings', icon: 'calendar', run: () => { location.hash = `#/series/${encodeURIComponent(path)}`; } },
  ]);
}

async function toggleAiring(btn) {
  const path = btn.dataset.path;
  const on = !btn.dataset.on;
  btn.disabled = true;
  try {
    await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path, scheduled: on }) });
    btn.dataset.on = on ? '1' : '';
    btn.classList.toggle('on', on);
    btn.innerHTML = on ? `${icon('check', 14)}Recording` : `${icon('plus', 14)}Record`;
    toast(on ? 'Episode will be recorded' : 'Episode recording cancelled', on ? 'success' : 'info');
  } catch (err) {
    toast(`Couldn't change this episode: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

// Refresh guide: your Tablo downloads the latest guide, then TabloView reads it (a few minutes)
async function syncGuide() {
  try {
    await api('/api/guide/sync', { method: 'POST' });
  } catch (err) {
    toast(`Guide refresh failed: ${err.message}`, 'error');
    return;
  }
  const note = stickyToast('Your Tablo is downloading the latest guide…');
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 5000));
    let s;
    try { s = await api('/api/guide/sync/status'); } catch { continue; }
    if (s.stage === 'tablo' && typeof s.progress === 'number') {
      note.update(`Your Tablo is downloading the latest guide… ${Math.min(99, Math.round(s.progress * 100))}%`);
    }
    if (s.stage === 'syncing') note.update('Your Tablo has the new guide. Reading it now…');
    if (s.stage === 'done' || s.stage === 'failed') {
      note.close();
      if (s.stage === 'failed') toast(`Guide refresh failed: ${s.error || 'unknown error'}`, 'error');
      else toast('Guide updated', 'success');
      state.scheduled.items = null;
      state.upcoming = null;
      if (['guide', 'scheduled', 'home', 'live'].includes(parseRoute().name)) route();
      return;
    }
  }
  note.close();  // ten minutes without an answer: stop saying it's downloading
}

// ---------------------------------------------------------------------------
// Scheduled
// ---------------------------------------------------------------------------
PAGES.scheduled = async (r, token) => {
  if (multiProfile()) await loadMyShows();  // who set each series to record (shown on its row)
  const S = state.scheduled;
  // Opens on the tab used last (Nilex checks Upcoming recordings more than Series)
  const asked = r.query.get('view');
  if (asked === 'upcoming' || asked === 'series') save('sched_view', asked);
  const upcomingView = (asked || store('sched_view', 'series')) === 'upcoming';
  const tab = (href, label, active, id) => `<a href="${href}" class="${active ? 'active' : ''}" style="display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:7px;font-weight:500;font-size:13px">${label}<span class="count" id="${id}"></span></a>`;
  paint(`<div class="page">
    <div class="page-head">
      <div><h1 class="page-title">Scheduled</h1><div class="page-sub">${upcomingView ? 'Every recording your Tablo plans to make over the next two weeks' : 'Series your Tablo records automatically'}</div></div>
      <div class="page-head-actions">
        ${upcomingView ? `<button class="btn btn-ghost btn-sm" data-action="calendar-help">${icon('calendar', 15)}Add to calendar</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-action="sync-guide">${icon('refresh', 15)}Refresh from Tablo</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="segmented tabs">${tab('#/scheduled?view=series', 'Series', !upcomingView, 'tabSeriesCount')}${tab('#/scheduled?view=upcoming', 'Upcoming recordings', upcomingView, 'tabUpcomingCount')}</div>
      ${upcomingView ? '' : `<div class="input-search">${icon('search', 15)}<input class="input" data-input="scheduled-q" placeholder="Filter scheduled series" value="${esc(S.q)}"></div>
      <div class="segmented" id="schedFilters"></div>`}
    </div>
    <div id="schedList"><div class="list"><div class="loading-line"><span class="spinner"></span>Loading…</div></div></div>
  </div>`);
  const [, upcoming] = await Promise.all([loadScheduled(true), loadUpcoming()]);
  if (stale(token)) return;
  $('#tabSeriesCount').textContent = S.items.length;
  $('#tabUpcomingCount').textContent = upcoming ? upcoming.count : '';
  if (upcomingView) renderUpcomingList();
  else renderScheduledList();
};

async function loadUpcoming() {
  try {
    state.upcoming = await api('/api/guide/upcoming');
  } catch {
    state.upcoming = null;
  }
  return state.upcoming;
}

function conflictBanner(conflicts, { compact = false } = {}) {
  if (!conflicts || !conflicts.length) return '';
  const items = conflicts.map(c =>
    `<li><b>${esc(fmt.dayLabel(c.start))} ${esc(fmt.time(c.start))}–${esc(fmt.time(c.end))}</b>: ${c.count} recordings at once with ${c.tuners} tuners (${esc(c.titles.join(', '))})</li>`).join('');
  return `<div class="conflict-banner">
    <div class="conflict-head">${icon('alert', 18)}<b>${plural(conflicts.length, 'recording conflict')}</b>
      <span class="dim">One of the overlapping shows won't record. Cancel one, or record it from another airing.</span>
      <span style="margin-left:auto;display:flex;gap:8px">
        <button class="btn btn-sm btn-primary" data-action="fix-conflicts">Fix…</button>
        ${compact ? '<a class="btn btn-sm" href="#/scheduled?view=upcoming">Review</a>' : ''}
      </span></div>
    ${compact ? '' : `<ul>${items}</ul>`}
  </div>`;
}

// New episodes of Record New series that the Tablo decided aren't new, so it won't record them
// (a Tablo problem since the fall 2026 season: toggling the series rule fixed it until the next one)
function missedNew(u) {
  return ((u && u.recordings) || []).filter(a => a.missed_new);
}

function missedNewBanner(list, { compact = false } = {}) {
  if (!list.length) return '';
  return `<div class="conflict-banner">
    <div class="conflict-head">${icon('alert', 18)}<b>${plural(list.length, 'new episode')} your Tablo won't record</b>
      <span class="dim">The guide marks ${list.length === 1 ? 'it' : 'them'} New, but your Tablo decided ${list.length === 1 ? 'it isn’t' : 'they aren’t'}, so Record New skips ${list.length === 1 ? 'it' : 'them'}.</span>
      <span style="margin-left:auto;display:flex;gap:8px">
        <button class="btn btn-sm btn-primary" data-action="record-missed-new">Record ${list.length === 1 ? 'it' : 'all'}</button>
        ${compact ? '<a class="btn btn-sm" href="#/scheduled?view=upcoming">Review</a>' : ''}
      </span></div>
  </div>`;
}

async function recordMissedNew(paths) {
  let done = 0;
  for (const path of paths) {
    try {
      await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path, scheduled: true }) });
      done++;
    } catch (err) {
      toast(`Couldn't record it: ${err.message}`, 'error');
    }
  }
  if (done) toast(`Your Tablo will record ${plural(done, 'more episode')}`, 'success');
  await loadUpcoming();
  route();
}

// Conflict helper: for each recording in a conflict, other airings of the same episode to record instead
async function fixConflicts() {
  let data;
  try { data = await api('/api/guide/conflicts'); } catch (err) { toast(err.message, 'error'); return; }
  if (!data.conflicts.length) { toast('No recording conflicts right now', 'success'); return; }
  const when = iso => `${fmt.dayLabel(iso)} ${fmt.time(iso)}`;
  const body = data.conflicts.map(c => `
    <div class="fix-conflict">
      <h4>${esc(when(c.start))}–${esc(fmt.time(c.end))} · ${c.count} recordings, ${c.tuners} tuners</h4>
      ${c.recordings.map(r => {
        const se = fmt.se(r.season_number, r.episode_number);
        const alts = r.alternatives.length
          ? r.alternatives.map(a => `
              <div class="fix-alt">
                <span class="grow">${esc(when(a.air_datetime))} on ${esc(a.channel_call_sign || a.channel_network || '')}
                  ${a.resolves ? '<span class="tag tag-accent">Fixes it</span>' : '<span class="tag tag-warn" title="Recording this airing instead would still clash with something">Still busy then</span>'}</span>
                <button class="btn btn-sm ${a.resolves ? 'btn-primary' : ''}" data-action="swap-recording" data-skip="${esc(r.path)}" data-record="${esc(a.path)}">Record this one instead</button>
              </div>`).join('')
          : `<div class="fix-alt"><span class="grow dim">No other airing of this episode in the next two weeks.</span>
               <button class="btn btn-sm" data-action="skip-conflict" data-path="${esc(r.path)}" data-title="${esc(r.show_title)}">Don’t record</button></div>`;
        return `<div class="fix-rec">
          <div class="fix-rec-title">${esc(r.show_title)}${se ? ` <span class="dim">${esc(se)}</span>` : ''}${r.episode_title ? ` · ${esc(r.episode_title)}` : ''}</div>
          <div class="dim" style="font-size:12.5px">${esc(when(r.air_datetime))} on ${esc(r.channel_call_sign || '')}</div>
          ${alts}
        </div>`;
      }).join('')}
    </div>`).join('');
  openModal(`
    <div class="dialog-body scroll">
      <div class="dialog-title">Fix recording conflicts</div>
      <div class="dialog-text">Your Tablo can record ${data.tuners} shows at once. Move one of these to another airing of the same episode, or don’t record it.</div>
      ${body}
    </div>
    <div class="dialog-foot"><button class="btn" data-action="modal-ok">Done</button></div>`, { wide: true });
}

async function afterScheduleFix() {
  state.upcoming = null;
  closeModal(false);
  route();
  // Show what's left, if anything
  const left = await api('/api/guide/conflicts').catch(() => null);
  if (left && left.conflicts.length) fixConflicts();
  else toast('No more recording conflicts', 'success');
}

async function showWhatsNew() {
  try {
    const w = await api('/api/system/whatsnew');
    if (!w.show) return;
    await openModal(`
      <div class="dialog-body">
        <div class="dialog-title">What’s new in TabloView ${esc(w.version)}</div>
        <ul class="whatsnew-list">${w.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>
      </div>
      <div class="dialog-foot">
        <button class="btn btn-ghost" data-action="version-history">Earlier versions</button>
        <button class="btn btn-primary" data-action="modal-ok" data-autofocus>Got it</button>
      </div>`);
    api('/api/system/whatsnew/seen', { method: 'POST' }).catch(() => {});
  } catch { /* not important */ }
}

async function showVersionHistory() {
  try {
    const c = await api('/api/system/changelog');
    closeModal(false);
    await openModal(`
      <div class="dialog-body scroll">
        <div class="dialog-title">Version history</div>
        ${c.versions.map(v => `
          <h4 class="changelog-version">${esc(v.version)}${v.version === c.current ? ' <span class="tag tag-accent">You have this</span>' : ''}</h4>
          <ul class="whatsnew-list">${v.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`).join('')}
      </div>
      <div class="dialog-foot"><button class="btn btn-primary" data-action="modal-ok" data-autofocus>Close</button></div>`, { wide: true });
  } catch (err) {
    toast(`Couldn't load the version history: ${err.message}`, 'error');
  }
}

function renderUpcomingList() {
  const box = $('#schedList');
  const u = state.upcoming;
  if (!box) return;
  if (!u) { box.innerHTML = errorState(new Error("Couldn't load upcoming recordings")); hydrateIcons(box); return; }
  if (!u.recordings.length) {
    box.innerHTML = emptyState('Nothing set to record', 'Choose Record on a show in the guide and its airings appear here.', '<a class="btn btn-primary" href="#/guide">Browse the guide</a>');
    return;
  }
  const byDay = {};
  u.recordings.forEach(a => { (byDay[fmt.dayLabel(a.air_datetime)] = byDay[fmt.dayLabel(a.air_datetime)] || []).push(a); });
  box.innerHTML = conflictBanner(u.conflicts) + missedNewBanner(missedNew(u)) + Object.entries(byDay).map(([day, list]) => `
    <div class="section-head" style="margin:22px 0 10px"><h2 class="section-title">${esc(day)}</h2><span class="section-sub">${plural(list.length, 'recording')}${list.some(a => a.wont_record || a.missed_new) ? ` · ${list.filter(a => a.wont_record || a.missed_new).length} won't record` : ''}</span></div>
    <div class="list">${list.map(upcomingRow).join('')}</div>`).join('');
  hydrateIcons(box);
}

// The Tablo marks a recording 'conflicted' when more overlap than it has tuners (the first scheduled wins)
const WONT_RECORD_TAG = `<span class="tag tag-rec" title="Your Tablo has no tuner free for this: more shows overlap than it has tuners, and the ones scheduled first win. Use Fix… to record another airing.">Won't record</span>`;

const MISSED_NEW_TAG = `<span class="tag tag-rec" title="The guide marks this episode New, but your Tablo decided it isn't, so the series' Record New rule skips it. Click Record to record it anyway.">Won't record</span>`;

// Logo, number and call sign, e.g. [NBC logo] 13.1 WTHR; the network's name when there's no logo
// Where a recording row leads: its antenna series, or for streaming recordings the show's airings
function rowOpen(a) {
  return a.streaming ? `data-action="fast-show" data-id="${esc(a.show_id)}"` : `data-action="open-series" data-path="${esc(a.series_path)}"`;
}

function channelCell(a) {
  const logo = a.channel_logo
    ? `<img class="ch-logo" src="${esc(a.channel_logo)}" alt="${esc(a.channel_network || '')}" title="${esc(a.channel_network || '')}" loading="lazy">`
    : `<span class="ch-logo">${esc(a.channel_network || '')}</span>`;
  return `${logo}<span class="ch-label">${a.channel_number ? `<b>${esc(a.channel_number)}</b> ` : ''}${esc(a.channel_call_sign || '')}</span>`;
}

function conflictTag(a) {
  return a.missed_new ? MISSED_NEW_TAG : a.wont_record ? WONT_RECORD_TAG : a.conflict ? '<span class="tag tag-warn">Conflict</span>' : '';
}

function upcomingRow(a) {
  const end = new Date(new Date(a.air_datetime).getTime() + (a.duration || 0) * 1000).toISOString();
  const onNow = new Date(a.air_datetime).getTime() <= Date.now() && !a.wont_record && !a.missed_new;
  const se = fmt.se(a.season_number, a.episode_number);
  const art = imgUrl(a.cover_url || a.backdrop_url);
  return `
    <div class="list-row upcoming-row clickable ${a.conflict ? 'conflict' : ''}" ${rowOpen(a)}>
      <div class="upnext-when">${onNow ? '<span class="tag tag-rec-live"><span class="rec-pulse"></span>REC</span>' : esc(fmt.time(a.air_datetime))}<span class="dim">until ${esc(fmt.time(end))}</span></div>
      ${art ? `<img class="thumb" src="${esc(art)}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
      <div style="min-width:0">
        <div class="row-title">${esc(a.show_title)}</div>
        <div class="row-sub">${se ? `${se} · ` : ''}${esc(a.episode_title || '')}</div>
      </div>
      <div class="row-sub ch-cell">${channelCell(a)}</div>
      <div class="hero-kicker" style="margin:0;flex-wrap:nowrap">
        ${conflictTag(a)}${a.is_premiere ? '<span class="tag tag-premiere">PREMIERE</span>' : ''}${a.is_new ? '<span class="tag tag-new">NEW</span>' : ''}
      </div>
      ${a.missed_new ? `<button class="btn btn-sm btn-primary" data-action="record-missed-new" data-path="${esc(a.path)}">Record</button>`
        : onNow ? '<span></span>' : `<button class="btn btn-sm" data-action="cancel-recording" data-path="${esc(a.path)}" data-title="${esc(a.show_title)}" ${a.streaming ? 'data-streaming="1"' : ''}>Skip</button>`}
    </div>`;
}

function renderScheduledList() {
  const S = state.scheduled;
  const box = $('#schedList');
  if (!box || !S.items) return;
  const all = S.items;
  const counts = { all: all.length, new: all.filter(g => g.schedule_rule === 'new').length, every: all.filter(g => g.schedule_rule === 'all').length };
  const b = (value, label, n) => `<button data-action="scheduled-filter" data-value="${value}" class="${S.filter === value ? 'active' : ''}">${label} <span class="count">${n}</span></button>`;
  $('#schedFilters').innerHTML = b('all', 'All', counts.all) + b('new', 'New episodes', counts.new) + b('every', 'All episodes', counts.every);

  let items = all;
  if (S.filter === 'new') items = items.filter(g => g.schedule_rule === 'new');
  if (S.filter === 'every') items = items.filter(g => g.schedule_rule === 'all');
  const q = S.q.trim().toLowerCase();
  if (q) items = items.filter(g => g.title.toLowerCase().includes(q));

  if (!items.length) {
    box.innerHTML = all.length
      ? emptyState('Nothing matches', 'Try a different filter.')
      : emptyState('Nothing scheduled', 'Pick a series in the guide and choose Record.', '<a class="btn btn-primary" href="#/guide">Browse the guide</a>');
    return;
  }
  // Two groups: series with airings in the guide, then ones between seasons
  const upcoming = items.filter(g => g.next_airing);
  const waiting = items.filter(g => !g.next_airing);
  const group = (title, sub, list) => list.length ? `
    <div class="section-head" style="margin:${title === 'Upcoming' ? '0' : '28px'} 0 12px">
      <h2 class="section-title">${title}</h2><span class="section-sub">${plural(list.length, 'series', 'series')}${sub ? ` · ${sub}` : ''}</span>
    </div>
    <div class="list">${list.map(scheduledRow).join('')}</div>` : '';
  box.innerHTML = group('Upcoming', 'next airing in the guide', upcoming) +
    group('No upcoming airings', "the Tablo keeps these rules and records new episodes when they're in the guide", waiting);
}

function scheduledRow(g) {
  const genres = Array.isArray(g.genres) ? g.genres.slice(0, 2).join(', ') : '';
  const n = g.next_airing;
  return `
    <div class="list-row sched-row clickable" data-action="open-series" data-path="${esc(g.path)}">
      ${imgUrl(g.cover_url || g.backdrop_url) ? `<img class="thumb" src="${esc(imgUrl(g.cover_url || g.backdrop_url))}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
      <div style="min-width:0"><div class="row-title">${esc(g.title)}</div><div class="row-sub">${esc(multiProfile() && showOwners(g.title).length ? ownersText(showOwners(g.title)) : genres)}</div></div>
      <div class="sched-col-next" style="min-width:0">
        ${n ? `<div class="row-title" style="font-weight:500">${esc(fmt.when(n.datetime))}</div><div class="row-sub">${esc(n.title || '')}</div>` : '<span class="dim">Waiting for new episodes</span>'}
      </div>
      <div class="row-sub ch-cell">${n ? channelCell(n) : ''}</div>
      <div data-rule-control="${esc(g.path)}" class="segmented rule">
        <button data-action="set-rule" data-path="${esc(g.path)}" data-rule="new" class="${g.schedule_rule === 'new' ? 'active' : ''}">New</button>
        <button data-action="set-rule" data-path="${esc(g.path)}" data-rule="all" class="${g.schedule_rule === 'all' ? 'active' : ''}">All</button>
      </div>
      <button class="btn btn-sm btn-danger" data-action="stop-rule" data-path="${esc(g.path)}">Stop</button>
    </div>`;
}

// ---------------------------------------------------------------------------
// Live TV
// ---------------------------------------------------------------------------
const EPG = { CH_W: 232, PPM: 7, HOURS: 6 };
const EPG_CATS = [
  ['ota', 'Antenna'], ['fast', 'Streaming'], ['all', 'All'],
  ['news', 'News'], ['sports', 'Sports'], ['entertainment', 'Entertainment'],
];

PAGES.live = async (r, token) => {
  paint(`<div class="page full">
    <div class="live-bar">
      <div class="segmented" id="epgCats">${epgCatButtons()}</div>
      <div class="segmented">
        <button data-action="epg-shift" data-dir="-1" title="Earlier">${icon('back', 15)}</button>
        <button data-action="epg-now" class="${state.epgOffset === 0 ? 'active' : ''}">Now</button>
        <button data-action="epg-shift" data-dir="1" title="Later">${icon('next', 15)}</button>
      </div>
      <select class="select select-sm" data-change="epg-day" id="epgDay" title="Jump to a day (the guide has about two weeks)">${epgDayOptions()}</select>
      <span class="muted" id="epgDate"></span>
      <div class="grow"></div>
      <div class="input-search live-search">${icon('search', 15)}<input class="input" data-input="epg-q" placeholder="Find a channel or show" value="${esc(state.epgQuery)}"></div>
      <span class="clock" id="epgClock"></span>
    </div>
    <div class="epg-scroll" id="epgScroll"><div class="loading-line" style="padding:28px"><span class="spinner"></span>Loading the channel guide…</div></div>
  </div>`);

  const tick = () => {
    const c = $('#epgClock');
    if (c) c.textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    positionNowLine();
  };
  tick();
  pageTimers.push(setInterval(tick, 15000));
  pageTimers.push(setInterval(checkTuners, 15000));  // and straight after tuning or closing a channel
  checkTuners();
  await loadEpg(token, true);
};

// Favorites come from the Tablo (set in its TV apps); the filter only appears when there are some
// Home: what's airing now on your favorite channels (or antenna channels), one click to watch
function onNowCards() {
  if (!state.epg) return '';
  const now = Date.now();
  const list = onNowChannels(state.epg.channels, now);
  return list.map(c => {
    const { num, name } = channelName(c);
    const on = nowNext(c, now).now;
    const start = new Date(on.air_datetime).getTime();
    const end = start + (on.duration || 0) * 1000;
    const pct = on.duration ? Math.min(100, Math.round(((now - start) / (end - start)) * 100)) : 0;
    return `<button class="onnow-card ${unplayable(c) ? 'off' : ''}" data-action="watch-live" data-id="${esc(c.channel_id)}" data-name="${esc(name)}" data-kind="${esc(c.kind)}" title="${unplayable(c) ? `${esc(name)} needs the internet` : `Watch ${esc(name)} live`}">
      <span class="onnow-ch">${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="" loading="lazy">` : ''}<span>${num ? `<b>${esc(num)}</b> ` : ''}${esc(name)}</span></span>
      <span class="onnow-title">${esc(on.title)}</span>
      <span class="chan-bar"><span style="width:${pct}%"></span></span>
      <span class="onnow-sub">Until ${esc(fmt.time(new Date(end).toISOString()))}</span>
    </button>`;
  }).join('');
}

// No internet (the server couldn't reach Tablo's cloud): the channel list is the one from before,
// and streaming channels, which come over the internet, can't play
const noInternet = () => !!(state.epg && state.epg.offline);
const unplayable = c => noInternet() && c.kind === 'fast';
const NO_INTERNET_NOTE = `<div class="offline-note">${icon('alert', 15)}<span><b>No internet connection.</b> This is the channel list from before it went, and streaming channels can’t play until it’s back. Antenna channels still play.</span></div>`;

function hasFavorites() {
  return !!(state.epg && state.epg.channels.some(c => c.favorite && !c.hidden));
}

// The Tablo's own favorites (set in Tablo's apps), not More channels starred in TabloView
function hasTabloFavorites() {
  return !!(state.epg && state.epg.channels.some(c => c.favorite && c.kind !== 'extra'));
}

// Home's On now (16 at most): the Tablo's favorite channels if there are any, else the antenna ones,
// and More channels starred in TabloView, with room kept for them (they come last in the list)
function onNowChannels(channels, now) {
  const fav = channels.some(c => c.favorite && c.kind !== 'extra');
  const onNow = c => nowNext(c, now).now;
  const extras = channels.filter(c => c.kind === 'extra' && c.favorite && !c.hidden && onNow(c)).slice(0, 8);
  const base = channels.filter(c => c.kind !== 'extra' && (fav ? c.favorite : c.kind === 'ota') && onNow(c));
  return [...base.slice(0, 16 - extras.length), ...extras];
}

// iptv-org's community list of free US channels: offered in Settings, never set on its own
// Lists offered in Settings → Live TV, never set on their own: [playlist, guide]
const EXTRA_PRESETS = {
  tubi: ['https://raw.githubusercontent.com/BuddyChewChew/tubi-scraper/refs/heads/main/tubi_playlist.m3u',
         'https://raw.githubusercontent.com/BuddyChewChew/tubi-scraper/refs/heads/main/tubi_epg.xml'],
  'iptv-org': ['https://iptv-org.github.io/iptv/countries/us.m3u', ''],
};

// Remind me (More channels): asked every half minute; a show that just started is shown once per
// page with a Watch button (the desktop app also shows a Windows notification)
const remindedHere = new Set();
async function checkReminders() {
  if (document.hidden && remindedHere.size) return;
  let res;
  try { res = await api('/api/live/reminders'); } catch { return; }
  state.reminders = new Map(res.reminders.map(r => [r.id, r]));
  for (const r of res.due) {
    if (remindedHere.has(r.id)) continue;
    remindedHere.add(r.id);
    actionToast(`Starting now on ${r.channel_name}: ${r.title}`, 'Watch',
      () => watchLiveChecked(r.channel_id, r.channel_name, 'extra'), 120000);
  }
}

// Star or hide a More channel (kept by TabloView), and redraw the guide where it was
async function markExtra(key, what) {
  const pageRows = (state.extraPage && state.extraPage.rows) || [];
  const c = [...((state.epg && state.epg.channels) || []), ...pageRows].find(x => x.extra_key === key);
  if (!c) return;
  try {
    const res = await api('/api/live/extra/mark', { method: 'POST', body: JSON.stringify({ key, [what]: !c[what] }) });
    for (const x of [...state.epg.channels, ...pageRows]) if (x.extra_key === key) Object.assign(x, res);
    // A big playlist's guide holds only the favorites: a new one joins it (Favorites, On now)
    if (res.favorite && !state.epg.channels.some(x => x.extra_key === key)) state.epg.channels.push({ ...c, ...res });
    if (what === 'hidden' && state.extraPage) state.extraPage.hidden += res.hidden ? 1 : -1;
    toast(what === 'favorite' ? (res.favorite ? `${c.name} added to your favorites` : `${c.name} removed from your favorites`)
      : (res.hidden ? `${c.name} hidden` : `${c.name} shown again`));
    const cats = $('#epgCats');
    if (cats) cats.innerHTML = epgCatButtons();
    renderEpgKeepingPlace();
  } catch (err) { toast(err.message, 'error'); }
}

function renderEpgKeepingPlace() {
  const el = $('#epgScroll');
  const top = el ? el.scrollTop : 0, left = el ? el.scrollLeft : 0;
  renderEpg();
  if (el) { el.scrollTop = top; el.scrollLeft = left; }
}

// Settings → Live TV: what the playlist and guide gave
// Settings → Live TV: the addresses to give Plex, Jellyfin, Emby and Channels DVR, once it's on
async function showTuner() {
  const el = $('#hdhrPanel');
  if (!el) return;
  let t;
  try { t = await api('/api/tuner'); } catch (err) { el.innerHTML = `<div class="set-sub">${esc(err.message)}</div>`; return; }
  if (!t.enabled) { el.innerHTML = ''; return; }
  if (t.error) { el.innerHTML = `<div class="set-sub" style="color:var(--rec)">${esc(t.error)}</div>`; return; }
  const a = t.address || `http://<this PC's address>:${t.port}`;
  const code = s => `<code class="path-box">${esc(s)}</code>`;
  const watching = (t.streams || []).length
    ? `<div class="set-sub">In use now: ${t.streams.map(s => `${esc(s.channel)} (${esc(s.client)})`).join(', ')}</div>` : '';
  el.innerHTML = `
    <div class="set-row set-row-stack"><div class="set-text">
      <div class="set-label">Plex <span class="dim">(Live TV & DVR needs Plex Pass)</span></div>
      <div class="set-desc">Settings → Live TV & DVR → Set up Plex DVR. When it looks for a tuner, choose to enter its address yourself: ${code(a.replace(/^http:\/\//, ''))}. For the guide, Plex's own listings for your ZIP code work, or to use your Tablo's, choose an XMLTV guide and enter ${code(`${a}/xmltv.xml`)}.</div></div></div>
    <div class="set-row set-row-stack"><div class="set-text">
      <div class="set-label">Jellyfin or Emby</div>
      <div class="set-desc">Dashboard → Live TV → add a tuner device, type HDHomeRun: ${code(a)}. Then add a TV guide provider, type XMLTV: ${code(`${a}/xmltv.xml`)}.</div></div></div>
    <div class="set-row set-row-stack"><div class="set-text">
      <div class="set-label">Channels DVR, TiviMate and other playlist apps</div>
      <div class="set-desc">Add an M3U source: ${code(`${a}/lineup.m3u`)} (its guide is listed inside it, or use ${code(`${a}/xmltv.xml`)}).</div></div></div>
    <div class="set-row set-row-stack"><div class="set-text">
      <div class="set-label">Roku Media Player, VLC, Kodi and smart TVs</div>
      <div class="set-desc">Nothing to type: look for <b>TabloView</b> among the media servers on your network (in VLC, View → Playlist → Local Network → Universal Plug'n'Play), open Live TV and pick a channel (no guide there, just each channel and what's on it now), or Recordings to play one, from the start or wherever you skip to.${t.dlna && t.dlna.error ? ` <span style="color:var(--rec)">Players can't find it right now: ${esc(t.dlna.error)}</span>` : ''}</div></div></div>
    <div class="set-sub">${icon('alert', 14)} These addresses use this PC's network address, which your router can change after a restart, and then the apps lose the tuner. To keep it, reserve this PC's address in your router's settings (often called DHCP reservation or a fixed IP).</div>
    ${watching}`;
}

// Settings → Live TV: the playlists saved (a forum request, 2026-11-20), each with its own
// favorites, hidden channels and group order; one in use at a time
async function showSavedPlaylists() {
  const el = $('#extraSaved');
  if (!el) return;
  let res;
  try { res = await api('/api/live/extra/playlists'); } catch { el.innerHTML = ''; return; }
  state.extraPlaylists = res.playlists || [];
  // (one playlist, in use: nothing to switch to, so no list)
  if (!state.extraPlaylists.length || (state.extraPlaylists.length === 1 && res.active)) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="set-row set-row-stack"><div class="set-text">
      <div class="set-label">Saved playlists</div>
      <div class="set-desc">Each keeps its own favorites, hidden channels and group order. Switch here or in Live TV → More.</div></div>
      <div class="pl-list">${state.extraPlaylists.map(p => `
        <div class="pl-row${p.active ? ' active' : ''}">
          <span class="pl-name"><span><b>${esc(p.name)}</b>${p.active ? ' <span class="set-pill ok">In use</span>' : ''}</span><span class="dim pl-url">${esc(p.playlist_url)}</span></span>
          ${p.active ? '' : `<button class="btn btn-sm btn-primary" data-action="extra-use" data-id="${esc(p.id)}">Use</button>`}
          <button class="btn btn-sm" data-action="extra-rename" data-id="${esc(p.id)}">Rename</button>
          <button class="btn btn-sm btn-ghost" data-action="extra-remove" data-id="${esc(p.id)}">Remove</button>
        </div>`).join('')}</div></div>`;
}

async function playlistAction(body, done) {
  try {
    const res = await api('/api/live/extra/playlists', { method: 'POST', body: JSON.stringify(body) });
    state.extraPlaylists = res.playlists || [];
    state.epg = null; state.extraPage = null; state.epgGroup = '';
    const cur = state.extraPlaylists.find(p => p.active);
    if (done) toast(done(cur), 'success');
    if ($('#extraPlaylist')) {
      $('#extraPlaylist').value = cur ? cur.playlist_url : '';
      $('#extraGuide').value = cur ? cur.guide_url : '';
      showExtraStatus(); showSavedPlaylists();
    } else if ($('#epgScroll')) loadEpg();
    return res;
  } catch (err) { toast(err.message, 'error'); }
}

async function addPlaylistDialog(preset) {
  const vals = { name: '', playlist_url: preset ? preset[0] : '', guide_url: preset ? preset[1] : '' };
  const ok = await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Add another playlist</div>
      <div class="dialog-text">It’s saved beside the ones you have, and used from now on. You can switch back any time.</div>
      <div class="set-fields" style="margin-top:14px">
        <label>Name<input class="input" data-pl="name" placeholder="Twitch, my IPTV…" maxlength="100" data-autofocus></label>
        <label>Playlist address (M3U)<input class="input" data-pl="playlist_url" placeholder="https://…/playlist.m3u" value="${esc(vals.playlist_url)}"></label>
        <label>Guide address (XMLTV, optional)<input class="input" data-pl="guide_url" placeholder="https://…/epg.xml.gz" value="${esc(vals.guide_url)}"></label>
      </div>
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" data-action="modal-ok">Add and use</button>
    </div>`, { onReady: el => el.addEventListener('input', e => { if (e.target.dataset.pl) vals[e.target.dataset.pl] = e.target.value; }) });
  if (!ok) return;
  await playlistAction({ action: 'add', ...vals }, cur => `Now using ${cur ? cur.name : 'the new playlist'}: its channels are in Live TV under More.`);
}

async function showExtraStatus() {
  const el = $('#extraStatus');
  if (!el || !$('#extraPlaylist').value.trim()) { if (el) el.textContent = ''; return; }
  el.innerHTML = '<span class="spinner"></span> Reading the playlist…';
  try {
    const s = await api('/api/live/extra');
    if (!$('#extraStatus')) return;
    const parts = [s.playlist_error ? `Playlist: ${s.playlist_error}`
      : `${s.channels === 1 ? '1 channel' : `${s.channels.toLocaleString()} channels`}${s.skipped ? ` (${s.skipped.toLocaleString()} movies and series episodes left out: TabloView shows live channels only)` : ''}`];
    if ($('#extraGuide').value.trim()) {
      parts.push(s.channels && !s.with_guide_ids ? 'no guide: this playlist’s channels have no guide IDs (tvg-id), so a guide can’t be matched to them'
        : s.guide_loading ? 'reading the guide…' : s.guide_error ? `guide: ${s.guide_error}` : `listings for ${s.guide_channels}`);
      if (s.guide_loading) setTimeout(showExtraStatus, 4000);
    }
    el.textContent = parts.join(', ');
  } catch (err) { el.textContent = err.message; }
}

function epgCatButtons() {
  let cats = hasFavorites() ? [['favorites', 'Favorites'], ...EPG_CATS] : EPG_CATS;
  // Channels from the playlist in Settings → Live TV
  if (((state.epg && state.epg.channels) || []).some(c => c.kind === 'extra') || bigPlaylist()) {
    const i = cats.findIndex(([k]) => k === 'all');
    cats = [...cats.slice(0, i), ['extra', 'More'], ...cats.slice(i)];
  }
  return cats.map(([k, label]) => `<button data-action="epg-cat" data-value="${k}" class="${state.epgCategory === k ? 'active' : ''}">${label}</button>`).join('');
}

// A playlist too big to send whole (over 3,000 channels): the guide has only its favorites, and
// the More tab asks for a page at a time, searched on the server
const bigPlaylist = () => !!(state.epg && state.epg.extra_left_out);
const bigMore = () => state.epgCategory === 'extra' && bigPlaylist();

async function loadExtraPage(more = false) {
  const page = state.extraPage;
  if (state.extraLoading || (page && !more)) return;
  state.extraLoading = true;
  const offset = more && page ? page.rows.length : 0;
  const q = state.epgQuery;
  try {
    const res = await api(`/api/live/extra/rows?hours=${EPG.HOURS}${epgStartParam()}&q=${encodeURIComponent(q)}&offset=${offset}&with_hidden=${state.epgShowHidden ? 'true' : 'false'}${state.epgGroup ? `&group=${encodeURIComponent(state.epgGroup)}` : ''}`);
    state.extraPage = more && page ? { ...res, rows: [...page.rows, ...res.rows], groups: page.groups } : res;
  } catch (err) {
    state.extraPage = { rows: [], total: 0, hidden: 0, error: err.message };
  } finally { state.extraLoading = false; }
  if (q !== state.epgQuery) state.extraPage = null;  // (typed on while it looked)
  if (bigMore()) more ? renderEpgKeepingPlace() : renderEpg();
}

// The playlist's groups (group-title: a provider's list has hundreds) to pick one, or hide it
function extraGroupBar(page, channels, hiddenLink = '') {
  let groups = page ? page.groups || [] : [];
  if (!page) {
    const by = new Map();
    for (const c of channels) {
      if (c.kind !== 'extra') continue;
      const g = by.get(c.network) || { name: c.network, count: 0, hidden: c.group_hidden };
      g.count++;
      by.set(c.network, g);
    }
    groups = [...by.values()];
  }
  groups = groups.filter(g => g.name);
  state.extraGroups = groups;  // (for Arrange groups)
  const lists = state.extraPlaylists || [];
  const picker = lists.length > 1 ? `<select class="select select-sm" data-change="extra-playlist" title="Switch to another saved playlist">
      ${lists.map(p => `<option value="${esc(p.id)}" ${p.active ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '';
  const bar = inner => `<div class="row" style="gap:16px;padding:0 12px 8px;align-items:center;flex-wrap:wrap">${picker}${inner}${hiddenLink}</div>`;
  if (groups.length < 2 && !state.epgGroup) return hiddenLink || picker ? bar('') : '';
  const opt = g => `<option value="${esc(g.name)}" ${g.name === state.epgGroup ? 'selected' : ''}>${esc(g.name)} (${g.count.toLocaleString()})</option>`;
  const shown = groups.filter(g => !g.hidden), hidden = groups.filter(g => g.hidden);
  const picked = groups.find(g => g.name === state.epgGroup);
  return bar(`
      <select class="select select-sm" data-change="extra-group" title="Show one of the playlist's groups">
        <option value="">All groups (${plural(shown.length, 'group')})</option>${shown.map(opt).join('')}
        ${hidden.length ? `<optgroup label="Hidden groups">${hidden.map(opt).join('')}</optgroup>` : ''}
      </select>
      ${picked ? `<a href="#" data-action="extra-group-hide" data-group="${esc(picked.name)}" data-hidden="${picked.hidden ? '1' : ''}">${picked.hidden ? 'Show this group again' : 'Hide this group'}</a>` : ''}
      ${groups.length >= 2 ? '<a href="#" data-action="extra-group-arrange">Arrange groups</a>' : ''}`);
}

// Live TV → More → Arrange groups: the playlist's groups in the order chosen (a forum request,
// 2026-11-20). Saved by name; groups not moved, and new ones, follow in the playlist's own order.
// Live TV → More → Arrange groups: the order, and which are shown (a forum request, 2026-11-21: hide
// and show groups here, and a Bottom button beside Top). Both take effect on Save
async function arrangeGroups() {
  let list = (state.extraGroups || []).map(g => ({ ...g, was: !!g.hidden }));
  let filter = '';
  const draw = el => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = list.map((g, i) => ({ g, i })).filter(({ g }) => words.every(w => g.name.toLowerCase().includes(w)));
    el.querySelector('#grpList').innerHTML = rows.length ? rows.map(({ g, i }) => `
      <div class="grp-row${g.hidden ? ' dim' : ''}">
        <input type="checkbox" class="switch" data-grp-show="${i}" ${g.hidden ? '' : 'checked'} title="${g.hidden ? 'Hidden: turn on to show it' : 'Shown: turn off to hide it'}" aria-label="Show ${esc(g.name)}">
        <span class="grp-name">${esc(g.name)} <span class="dim">(${g.count.toLocaleString()}${g.hidden ? ', hidden' : ''})</span></span>
        <button class="btn btn-sm" data-grp="top" data-i="${i}" ${i ? '' : 'disabled'} title="Move to the top">Top</button>
        <button class="btn btn-sm" data-grp="up" data-i="${i}" ${i ? '' : 'disabled'} title="Move up" aria-label="Move up">↑</button>
        <button class="btn btn-sm" data-grp="down" data-i="${i}" ${i < list.length - 1 ? '' : 'disabled'} title="Move down" aria-label="Move down">↓</button>
        <button class="btn btn-sm" data-grp="bottom" data-i="${i}" ${i < list.length - 1 ? '' : 'disabled'} title="Move to the bottom">Bottom</button>
      </div>`).join('') : '<div class="dim" style="padding:12px 0">No group matches.</div>';
  };
  const ok = await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Arrange groups</div>
      <div class="dialog-text">The order of the groups in More and in its group picker, and which ones are shown: turn a group off to hide it. Groups added to the playlist later go at the end.</div>
      ${list.length > 12 ? '<input class="input" id="grpFilter" placeholder="Find a group" style="width:100%;margin-top:12px">' : ''}
      <div id="grpList" class="grp-list"></div>
    </div>
    <div class="dialog-foot">
      <button class="btn" id="grpReset" style="margin-right:auto" title="The order the playlist lists them in">Playlist order</button>
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" data-action="modal-ok" data-autofocus>Save</button>
    </div>`, { onReady: el => {
      draw(el);
      el.querySelector('#grpList').addEventListener('click', e => {
        const b = e.target.closest('[data-grp]');
        if (!b) return;
        const i = +b.dataset.i, [g] = list.splice(i, 1);
        const to = { top: 0, up: i - 1, down: i + 1, bottom: list.length }[b.dataset.grp];
        list.splice(to, 0, g);
        draw(el);
        const moved = el.querySelector(`[data-grp="${b.dataset.grp}"][data-i="${to}"]`);
        if (moved && !moved.disabled) moved.focus();
      });
      el.querySelector('#grpList').addEventListener('change', e => {
        const box = e.target.closest('[data-grp-show]');
        if (!box) return;
        list[+box.dataset.grpShow].hidden = !box.checked;
        draw(el);
        const again = el.querySelector(`[data-grp-show="${box.dataset.grpShow}"]`);
        if (again) again.focus();
      });
      const f = el.querySelector('#grpFilter');
      if (f) f.addEventListener('input', () => { filter = f.value; draw(el); });
      el.querySelector('#grpReset').addEventListener('click', async () => {
        try {
          await api('/api/live/extra/group_order', { method: 'POST', body: JSON.stringify({ order: [] }) });
          closeModal(false);
          toast('Groups back in the playlist’s order');
          loadEpg();
        } catch (err) { toast(err.message, 'error'); }
      });
    } });
  if (!ok) return;
  try {
    await api('/api/live/extra/group_order', { method: 'POST', body: JSON.stringify({ order: list.map(g => g.name) }) });
    const changed = list.filter(g => !!g.hidden !== g.was);
    for (const g of changed) {
      await api('/api/live/extra/group', { method: 'POST', body: JSON.stringify({ group: g.name, hidden: !!g.hidden }) });
    }
    if (changed.some(g => g.hidden && g.name === state.epgGroup)) state.epgGroup = '';  // (the group picked is hidden now)
    const hid = changed.filter(g => g.hidden).length, shown = changed.length - hid;
    toast(['Groups arranged', hid ? `${hid === 1 ? '1 group' : `${hid} groups`} hidden` : '', shown ? `${shown === 1 ? '1 group' : `${shown} groups`} shown again` : '']
      .filter(Boolean).join(' · '));
    loadEpg();
  } catch (err) { toast(err.message, 'error'); }
}

async function hideExtraGroup(group, hidden) {
  try {
    await api('/api/live/extra/group', { method: 'POST', body: JSON.stringify({ group, hidden }) });
    toast(hidden ? `${group} hidden: it’s under Hidden groups if you want it back` : `${group} shown again`);
    if (hidden) state.epgGroup = '';
    loadEpg();
  } catch (err) { toast(err.message, 'error'); }
}

// The day picker: today and the next 13 days (the Tablo's guide runs about two weeks). Picking a day
// shows it from this time of day, as the arrows would after a day's worth of presses (a forum user
// thought the grid stopped at 24 hours: two weeks was dozens of 3-hour clicks away)
const EPG_DAYS = 14;

function epgDayOptions() {
  const today = new Date();
  return Array.from({ length: EPG_DAYS }, (_, n) => {
    const d = new Date(today); d.setDate(today.getDate() + n);
    const label = n === 0 ? 'Today' : n === 1 ? 'Tomorrow'
      : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    return `<option value="${n}">${label}</option>`;
  }).join('');
}

// Which of the picker's days the grid is on (-1: before today or past the last one)
function epgDayShown(windowStart) {
  const start = new Date(windowStart);
  if (isNaN(start)) return -1;
  // The Now view starts half an hour back: count the day the grid is mostly showing
  start.setMinutes(start.getMinutes() + 30);
  const a = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const t = new Date(); const b = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const n = Math.round((a - b) / 86400000);
  return n >= 0 && n < EPG_DAYS ? n : -1;
}

function epgStartParam() {
  if (!state.epgOffset) return '';
  // Pages line up with the Now view (which starts at the half hour before now), so the column
  // times stay put however often the arrows are pressed
  const d = new Date();
  d.setMinutes(d.getMinutes() >= 30 ? 30 : 0, 0, 0);
  d.setMinutes(d.getMinutes() - 30 + state.epgOffset * 60);
  return `&start_iso=${encodeURIComponent(d.toISOString())}`;
}

async function loadEpg(token, scrollToNow = false) {
  try {
    const res = await api(`/api/live/epg?hours=${EPG.HOURS}${epgStartParam()}`);
    if (token !== undefined && stale(token)) return;
    state.epg = res;
    state.extraPage = null;  // (a new time window: the More tab's page is asked for again)
    // Saved playlists, for the More tab's picker (shown with two or more)
    api('/api/live/extra/playlists').then(p => {
      const was = JSON.stringify(state.extraPlaylists || []);
      state.extraPlaylists = p.playlists || [];
      if (JSON.stringify(state.extraPlaylists) !== was && state.epgCategory === 'extra') renderEpg();
    }).catch(() => {});
    if (state.epgCategory === 'favorites' && !hasFavorites()) state.epgCategory = 'ota';
    const cats = $('#epgCats');
    if (cats) cats.innerHTML = epgCatButtons();
    renderEpg(scrollToNow);
  } catch (err) {
    const el = $('#epgScroll');
    if (el) { el.innerHTML = `<div class="page">${errorState(err)}</div>`; hydrateIcons(el); }
  }
}

function epgFilter(c) {
  const cat = state.epgCategory;
  // (a hidden group's channels show when that group is picked)
  if (c.hidden && !(cat === 'extra' && (state.epgShowHidden || (c.group_hidden && state.epgGroup === c.network)))) return false;
  if (cat === 'extra' && state.epgGroup && c.network !== state.epgGroup) return false;
  if (cat === 'favorites' && !c.favorite) return false;
  if (cat === 'ota' && c.kind !== 'ota') return false;
  if (cat === 'fast' && c.kind !== 'fast') return false;
  if (cat === 'extra' && c.kind !== 'extra') return false;
  const text = `${c.name} ${c.call_sign} ${c.network}`.toLowerCase();
  // Categories come from the server, based on the genres each channel actually airs
  if (['news', 'sports', 'entertainment'].includes(cat) && !(c.categories || []).includes(cat)) return false;
  const q = state.epgQuery;
  if (q) {
    const hit = text.includes(q) || (c.airings || []).some(a => `${a.title || ''} ${a.episode_title || ''}`.toLowerCase().includes(q));
    if (!hit) return false;
  }
  return true;
}

function channelName(c) {
  const num = c.major > 0 ? `${c.major}.${c.minor}` : '';
  let name = c.name || c.call_sign || '';
  if (num && name.startsWith(num)) name = name.slice(num.length).trim();
  return { num, name };
}

// What a channel is airing now, and next
// Record from here: rewound at least this far (seconds) before Record offers it
const FROM_HERE_MIN = 30;
const fmtMinutesBack = s => (s < 90 ? `${Math.round(s)} seconds` : `${Math.round(s / 60)} minutes`);
const keepFromHere = (sessionId, behind, hit) => api('/api/live/record_from_here', { method: 'POST', body: JSON.stringify({
  session_id: sessionId, behind, show_title: hit.a.show_title || hit.a.title, title: hit.a.title, episode_title: hit.a.episode_title || '',
  air_datetime: hit.a.air_datetime, duration: hit.a.duration || 0, channel: hit.c.name || '' }) });

function nowNext(c, now = Date.now()) {
  const list = c.airings || [];
  const i = list.findIndex(a => {
    const start = new Date(a.air_datetime).getTime();
    return start <= now && now < start + (a.duration || 0) * 1000;
  });
  return { now: list[i], next: i >= 0 ? list[i + 1] : list.find(a => new Date(a.air_datetime).getTime() > now) };
}

function renderEpg(scrollToNow = false) {
  const scroll = $('#epgScroll');
  if (!scroll || !state.epg) return;
  const { window_start, window_end, slots, channels } = state.epg;
  const ws = new Date(window_start).getTime();
  const we = new Date(window_end).getTime();
  const slotW = 30 * EPG.PPM;
  const trackW = slots.length * slotW;
  const now = Date.now();

  const dateEl = $('#epgDate');
  // (the picker names the day; the date is written out only for a day it doesn't list)
  const day = epgDayShown(window_start);
  if (dateEl) dateEl.textContent = !state.epgOffset ? '' : day >= 0 ? `from ${fmt.time(window_start)}`
    : `${fmt.dayLabel(window_start)} · ${fmt.time(window_start)}`;
  const dayEl = $('#epgDay');
  if (dayEl) dayEl.value = String(day);

  const big = bigMore();
  const page = big ? state.extraPage : null;
  if (big && !page) {
    scroll.innerHTML = '<div class="page"><span class="spinner"></span> Finding channels…</div>';
    loadExtraPage();
    return;
  }
  const list = big ? page.rows.filter(c => !c.hidden || state.epgShowHidden || (c.group_hidden && state.epgGroup)) : channels.filter(epgFilter);
  if (!list.length && !state.epgGroup) {
    scroll.innerHTML = page && page.error ? `<div class="page">${errorState(new Error(page.error))}</div>`
      : emptyState('No channels match', 'Try another category or clear the search.');
    return;
  }

  state.epgItems = {};
  const rows = list.map((c, ci) => {
    const cells = (c.airings || []).map((a, ai) => {
      const start = new Date(a.air_datetime).getTime();
      const end = start + (a.duration || 0) * 1000;
      const s = Math.max(ws, start), e = Math.min(we, end);
      if (e <= s) return '';
      const key = `${ci}_${ai}`;
      state.epgItems[key] = { airing: a, channel: c };
      const reminded = c.kind === 'extra' && state.reminders.has(`${c.extra_key}@${a.air_datetime}`);
      const left = Math.round(((s - ws) / 60000) * EPG.PPM);
      const width = Math.max(44, Math.round(((e - s) / 60000) * EPG.PPM) - 4);
      const onAir = start <= now && now < end;
      const se = fmt.se(a.season_number, a.episode_number);
      const rec = recordBadge(a, onAir);
      return `<div class="epg-cell ${onAir ? 'on-air' : ''} ${rec.cls}" style="left:${left + 2}px;width:${width}px" data-left="${left}" data-width="${width}" data-action="epg-cell" data-key="${key}" title="${esc(a.title)}${rec.title}">
        <div class="epg-cell-inner">
          <div class="epg-cell-title">${esc(a.title)}</div>
          <div class="epg-cell-sub">${rec.html}${reminded ? '<span class="tag" title="TabloView will remind you when it starts">Reminder</span>' : ''}${a.is_new ? '<span class="tag tag-new">NEW</span>' : ''}${a.is_premiere ? '<span class="tag tag-premiere">PREMIERE</span>' : ''}<span>${esc(fmt.time(a.air_datetime))}${se ? ` · ${se}` : ''}${a.episode_title ? ` · ${esc(a.episode_title)}` : ''}</span></div>
        </div>
      </div>`;
    }).join('');

    const { num, name } = channelName(c);
    const sub = [c.network && c.network.toLowerCase() !== name.toLowerCase() ? c.network : '', c.resolution].filter(Boolean).join(' · ');
    return `<div class="epg-row ${unplayable(c) ? 'off' : ''}">
      <div class="epg-ch" style="width:${EPG.CH_W}px" data-action="watch-live" data-id="${esc(c.channel_id)}" data-name="${esc(name)}" data-kind="${esc(c.kind)}" title="${unplayable(c) ? `${esc(name)} needs the internet` : `Watch ${esc(name)} live`}">
        ${c.logo_url ? `<img class="epg-ch-logo" src="${esc(c.logo_url)}" alt="" loading="lazy">` : `<div class="epg-ch-logo-fallback">${esc((c.call_sign || 'TV').slice(0, 6))}</div>`}
        <div class="epg-ch-info"><div class="epg-ch-num">${num ? `<b>${esc(num)}</b>` : ''}${esc(name)}${c.favorite ? `<span class="epg-fav" title="Favorite">${icon('star', 11)}</span>` : ''}</div>${sub ? `<div class="epg-ch-sub">${esc(sub)}</div>` : ''}</div>
        <span class="epg-ch-acts">${c.kind === 'extra' ? `<span class="icon-btn ch-mark ${c.favorite ? 'on' : ''}" data-action="extra-fav" data-key="${esc(c.extra_key)}" title="${c.favorite ? 'Remove from favorites' : 'Add to favorites (they show under Favorites and in On now)'}">${icon('star', 12)}</span>
          <span class="icon-btn ch-mark" data-action="extra-hide" data-key="${esc(c.extra_key)}" title="${c.hidden ? 'Show this channel again' : 'Hide this channel'}">${icon(c.hidden ? 'plus' : 'x', 12)}</span>` : ''}
        <span class="icon-btn play">${icon('play', 12)}</span></span>
      </div>
      <div class="epg-track" style="width:${trackW}px">${cells}</div>
    </div>`;
  }).join('');

  const head = `<div class="epg-head"><div class="epg-head-ch" style="width:${EPG.CH_W}px"></div>${slots.map(s => `<div class="epg-slot" style="width:${slotW}px">${esc(fmt.time(s.iso))}</div>`).join('')}</div>`;
  const hiddenN = page ? page.hidden : channels.filter(c => c.kind === 'extra' && c.hidden).length;
  const shown = !page ? '' : state.epgQuery ? `${page.total === 1 ? '1 channel' : `${page.total.toLocaleString()} channels`} found. `
    : `${page.total > page.rows.length ? `Showing ${page.rows.length.toLocaleString()} of ` : ''}${page.total.toLocaleString()} channels: search to find one. `;
  const extraNote = state.epgCategory === 'extra'
    ? `<div class="dim" style="padding:8px 12px;font-size:13px">${shown}Channels from your playlist (Settings → Live TV). They <b>don’t use a Tablo tuner</b>, and they’re <b>watch only</b>: they can’t be recorded.
        Point at a channel to star it (Favorites and On now) or hide it.</div>` : '';
  // (beside the group picker, like Hide this group: a user missed it at the end of the note above)
  const hiddenLink = hiddenN ? `<a href="#" data-action="extra-show-hidden">${state.epgShowHidden ? 'Leave out' : 'Show'} the ${plural(hiddenN, 'hidden channel')}</a>` : '';
  const groupBar = state.epgCategory === 'extra' ? extraGroupBar(page, channels, hiddenLink) : '';
  const more = page && page.total > page.rows.length
    ? `<div style="padding:12px"><button class="btn" data-action="extra-more">Show ${Math.min(200, page.total - page.rows.length)} more</button></div>` : '';
  const offlineNote = noInternet() ? NO_INTERNET_NOTE : '';
  scroll.innerHTML = `${offlineNote || extraNote || groupBar ? `<div class="epg-top">${offlineNote}${extraNote}${groupBar}</div>` : ''}<div class="epg-board" id="epgBoard">${head}${rows}<div class="epg-now hidden" id="epgNow"></div></div>${more}`;
  hydrateIcons(scroll);
  positionNowLine();

  if (!scroll.dataset.bound) {
    scroll.dataset.bound = '1';
    let ticking = false;
    scroll.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { stickEpgTitles(); ticking = false; });
    }, { passive: true });
  }
  if (scrollToNow) {
    const nowLeft = ((Date.now() - ws) / 60000) * EPG.PPM;
    scroll.scrollLeft = Math.max(0, nowLeft - 120);
  }
  stickEpgTitles();
}

// Recording badges: "REC" while a tuner is recording it right now, "Rec" for airings set to record
function recordBadge(a, onAir) {
  if (a.recording_now) {
    return { cls: 'recording', title: ' (recording now)', html: '<span class="tag tag-rec-live"><span class="rec-pulse"></span>REC</span>' };
  }
  if (a.schedule_state === 'scheduled' && !onAir) {
    return { cls: 'scheduled', title: ' (set to record)', html: '<span class="tag tag-rec-sched">● Rec</span>' };
  }
  return { cls: '', title: '', html: '' };
}

function positionNowLine() {
  const line = $('#epgNow');
  if (!line || !state.epg) return;
  const ws = new Date(state.epg.window_start).getTime();
  const we = new Date(state.epg.window_end).getTime();
  const now = Date.now();
  if (now < ws || now > we) { line.classList.add('hidden'); return; }
  line.classList.remove('hidden');
  line.style.left = `${EPG.CH_W + Math.round(((now - ws) / 60000) * EPG.PPM)}px`;
}

// Keep program titles visible when a long program starts left of the viewport
function stickEpgTitles() {
  const scroll = $('#epgScroll');
  if (!scroll) return;
  const x = scroll.scrollLeft;
  scroll.querySelectorAll('.epg-cell').forEach(cell => {
    const left = +cell.dataset.left, width = +cell.dataset.width;
    const inner = cell.firstElementChild;
    if (x > left && x < left + width - 60) inner.style.transform = `translateX(${Math.min(x - left, width - 80)}px)`;
    else if (inner.style.transform) inner.style.transform = '';
  });
}

async function checkTuners() {
  try {
    const t = await api('/api/live/tuners');
    state.tuners = t;
    const pill = $('#tunerPill'), text = $('#tunerText');
    if (!pill) return;
    pill.classList.remove('hidden');
    if (!$('#tunerPanel').classList.contains('hidden')) renderTunerPanel();
    // In use: watching or recording. Idle tuners the Tablo still lists after live TV closed are free (issue #6)
    const total = t.total || 0, used = t.busy ?? t.in_use ?? 0, rec = t.recording || 0;
    const streams = t.streams_in_use || 0, streamsTotal = t.streams_total || 0;
    pill.classList.toggle('busy', used > 0 || streams > 0);
    pill.classList.toggle('down', !total);
    if (!total) {
      text.textContent = t.unreachable ? 'Tablo not responding' : 'Tuners unavailable';
      pill.title = t.unreachable
        ? "TabloView can't reach your Tablo right now. This usually clears up on its own: wait a minute."
        : "Couldn't read tuner status from the Tablo";
      return;
    }
    text.textContent = `Tuners ${used}/${total}` + (rec ? ` · ${rec} recording` : '');
    pill.title = 'What your Tablo’s tuners are doing';
  } catch { /* optional */ }
}

// The header's tuner list: what each antenna tuner is doing right now
function renderTunerPanel() {
  const t = state.tuners;
  const box = $('#tunerPanel');
  if (!t || !t.total) {
    box.innerHTML = `<div class="tuner-row"><span class="dim">${t && t.unreachable ? 'TabloView can’t reach your Tablo right now. This usually clears up on its own: wait a minute.' : 'Couldn’t read the tuners from your Tablo.'}</span></div>`;
    return;
  }
  const what = s => {
    const ch = s.channel || {};
    const chName = [ch.number, ch.call_sign].filter(Boolean).join(' ');
    const on = s.on_now ? [s.on_now.show_title, s.on_now.episode_title && s.on_now.episode_title !== s.on_now.show_title ? s.on_now.episode_title : ''].filter(Boolean).join(' · ') : '';
    if (s.state === 'recording') return `<span class="tuner-state rec"><span class="rec-pulse"></span>Recording</span><span class="tuner-what"><b>${esc(on || chName || 'a show')}</b>${on && chName ? `<span class="dim">${esc(chName)}</span>` : ''}</span>`;
    if (s.state === 'watching' && s.closing) return `<span class="tuner-state free">Idle</span><span class="tuner-what"><b>${esc(chName || 'Live TV')}</b><span class="dim">Closed in TabloView moments ago. Free for the next channel.</span></span>`;
    if (s.state === 'watching') return `<span class="tuner-state live">Watching</span><span class="tuner-what"><b>${esc(chName || 'Live TV')}</b><span class="dim">${esc([on, s.tabloview ? 'in TabloView' : 'in another app'].filter(Boolean).join(' · '))}</span></span>`;
    if (s.state === 'releasing') return `<span class="tuner-state free">Idle</span><span class="tuner-what"><span class="dim">From live TV closed recently. Free for the next channel.</span></span>`;
    return '<span class="tuner-state free">Free</span><span class="tuner-what"></span>';
  };
  box.innerHTML = `
    <div class="tuner-head">Antenna tuners <span class="dim">${t.busy ?? t.in_use} of ${t.total} in use</span></div>
    ${(t.slots || []).map(s => `<div class="tuner-row"><span class="tuner-num">${s.tuner}</span>${what(s)}</div>`).join('')}
    ${t.streams_total ? `<div class="tuner-foot dim">Streaming channels: ${t.streams_in_use} of ${t.streams_total} in use (these don’t use the antenna tuners)</div>` : ''}`;
}

function toggleTunerPanel(show) {
  const box = $('#tunerPanel');
  const open = show ?? box.classList.contains('hidden');
  box.classList.toggle('hidden', !open);
  if (open) { renderTunerPanel(); checkTuners(); }
}

function openAiringModal(key) {
  const item = state.epgItems[key];
  if (!item) return;
  const { airing: a, channel: c } = item;
  const end = new Date(new Date(a.air_datetime).getTime() + (a.duration || 0) * 1000).toISOString();
  const se = fmt.se(a.season_number, a.episode_number);
  const onAir = new Date(a.air_datetime).getTime() <= Date.now() && Date.now() < new Date(end).getTime();
  openModal(`
    <div class="dialog-body">
      <div class="airing-modal-head">
        ${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="">` : ''}
        <div><div style="font-weight:600">${esc(c.name)}</div><div class="dim" style="font-size:12.5px">${esc([c.network, c.resolution].filter(Boolean).join(' · '))}</div></div>
      </div>
      <div class="dialog-title">${esc(a.title || c.name)}</div>
      ${a.episode_title || se ? `<div style="margin-top:4px;font-weight:500">${se ? `<span class="dim">${se}</span> ` : ''}${esc(a.episode_title || '')}</div>` : ''}
      <div class="hero-kicker" style="margin-top:12px">
        ${onAir ? '<span class="tag tag-live">ON NOW</span>' : ''}
        ${a.recording_now ? '<span class="tag tag-rec-live"><span class="rec-pulse"></span>RECORDING NOW</span>' : (a.schedule_state === 'scheduled' ? '<span class="tag tag-rec-sched">● Set to record</span>' : '')}
        <span class="tag">${esc(fmt.dayLabel(a.air_datetime))} ${esc(fmt.time(a.air_datetime))}–${esc(fmt.time(end))}</span>
        <span class="tag">${esc(fmt.dur(a.duration))}</span>
        ${a.is_new ? '<span class="tag tag-new">NEW</span>' : ''}${a.is_premiere ? '<span class="tag tag-premiere">PREMIERE</span>' : ''}
        ${c.kind === 'extra' ? '<span class="tag" title="A channel from your playlist (Settings → Live TV)">No tuner needed · watch only, can’t be recorded</span>' : ''}
      </div>
      ${a.description ? `<p class="dialog-text">${esc(a.description)}</p>` : ''}
    </div>
    <div class="dialog-foot">
      ${a.series_path ? `<button class="btn" data-action="modal-series" data-path="${esc(a.series_path)}">Series &amp; recording</button>` : ''}
      ${c.kind === 'extra' && Date.now() < new Date(a.air_datetime).getTime() && a.episode_title !== 'Live'
        ? (state.reminders.has(`${c.extra_key}@${a.air_datetime}`)
          ? `<button class="btn rec-set" data-action="extra-remind" data-key="${esc(key)}" data-on="0" title="TabloView will remind you when it starts. Click to cancel.">${icon('check', 14)}Reminder set</button>`
          : `<button class="btn" data-action="extra-remind" data-key="${esc(key)}" data-on="1" title="This channel can't be recorded: TabloView tells you when it starts">Remind me</button>`)
        : ''}
      ${a.airing_id && c.can_record && Date.now() < new Date(end).getTime()
        ? (a.schedule_state === 'scheduled' || a.recording_now
          ? `<button class="btn rec-set" data-action="fast-record" data-id="${esc(a.airing_id)}" data-key="${esc(key)}" data-on="0" title="Your Tablo will record this. Click to cancel.">${icon('check', 14)}Recording</button>`
          : `<button class="btn" data-action="fast-record" data-id="${esc(a.airing_id)}" data-key="${esc(key)}" data-on="1" title="Record this on your Tablo">${onAir ? 'Record from now' : 'Record'}</button>`)
        : ''}
      ${c.kind === 'extra' ? '' : `<button class="btn" data-action="modal-live-vlc" data-id="${esc(c.channel_id)}">${icon('external', 15)}VLC</button>`}
      <button class="btn btn-primary" data-action="modal-watch-live" data-id="${esc(c.channel_id)}" data-name="${esc(c.name)}" data-kind="${esc(c.kind)}" data-autofocus>${icon('play', 14)}Watch ${esc(c.name)}</button>
    </div>`);
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Antenna helper: the picture quality meter on its own page, made to be used on a phone at the
// antenna. One channel is measured without video (light on the PC), with a big readout and an
// optional tone that rises as reception improves; "Check all channels" gives a scorecard per antenna
// position, and positions can be saved on this device to compare.
// ---------------------------------------------------------------------------
const ANT_SPOTS_KEY = 'tabloview.antennaSpots';
const ANT_SCAN_SECONDS = 20;

const antenna = {
  sessionId: null, channel: null, data: null, timer: null, starting: false,
  scan: null,  // { list, index, results, cancelled }
  tone: { on: false, ctx: null, timer: null },

  channels() {
    return ((state.epg && state.epg.channels) || []).filter(c => c.kind === 'ota');
  },

  label(c) {
    const { num, name } = channelName(c);
    return num ? `${num} ${name}` : name;
  },

  async start(c, { quiet = false } = {}) {
    await this.stop();
    if (!quiet && !(await tunerOk('ota', this.label(c)))) return false;
    this.starting = true;
    this.channel = c;
    this.data = null;
    this.noPickup = false;
    this.render();
    try {
      const res = await api('/api/live/measure', { method: 'POST', body: JSON.stringify({ channel_id: c.channel_id }) });
      this.sessionId = res.session_id;
    } catch (err) {
      this.starting = false;
      this.lastStatus = err.status;
      // 502: a tuner was free but the Tablo couldn't tune the station, so as far as aiming goes: no signal
      this.noPickup = err.status === 502;
      if (!this.noPickup) this.channel = null;
      if (!quiet) toast(this.noPickup ? err.message : `Couldn't tune ${this.label(c)}: ${err.message}`, 'error');
      this.render();
      return false;
    }
    this.starting = false;
    this.timer = setInterval(() => this.poll(), 1000);
    this.poll();
    return true;
  },

  // Resolves once the backend has the stop (the next channel waits for it)
  stop({ keepalive = false } = {}) {
    clearInterval(this.timer);
    this.timer = null;
    const id = this.sessionId;
    this.sessionId = null;
    this.data = null;
    if (!this.scan) { this.channel = null; this.noPickup = false; }
    this.render();
    if (!id) return Promise.resolve();
    return fetch('/api/live/stop', { method: 'POST', headers: API_HEADERS, body: JSON.stringify({ session_id: id }), keepalive })
      .catch(() => {});
  },

  async poll() {
    const id = this.sessionId;
    if (!id) return;
    let d;
    try { d = await api(`/api/live/reception/${id}`); } catch { return; }
    if (id !== this.sessionId || !d.available) return;
    this.data = d;
    this.render();
    this.beepFor(d);
  },

  // --- Tone: short beeps whose pitch rises with the score, so the antenna can be turned without looking
  toggleTone() {
    this.tone.on = !this.tone.on;
    if (this.tone.on) {
      try {
        this.tone.ctx = this.tone.ctx || new (window.AudioContext || window.webkitAudioContext)();
        this.tone.ctx.resume();
      } catch { this.tone.on = false; toast("This browser can't play the tone", 'error'); }
    }
    this.render();
  },

  beepFor(d) {
    const ctx = this.tone.ctx;
    if (!this.tone.on || !ctx || d.score == null) return;
    const lost = d.state === 'no_signal';
    // Three beeps a second: 220 Hz at 0% up to 1,320 Hz at 100%; a low buzz for no signal
    for (let i = 0; i < 3; i++) {
      const t = ctx.currentTime + i * 0.33;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = lost ? 'sawtooth' : 'sine';
      osc.frequency.value = lost ? 110 : 220 + d.score * 11;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (lost ? 0.3 : 0.12));
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.32);
    }
  },

  // With every tuner watching or recording, the next channel would stop someone's live TV (issue #6):
  // wait for one to free up instead. (A channel just checked leaves its tuner idle, and that counts as
  // free: the Tablo gives it to the next tune.)
  async waitForTuner() {
    for (;;) {
      if (!this.scan || this.scan.cancelled) return false;
      let t = null;
      try { t = await api('/api/live/tuners'); } catch { /* try anyway */ }
      if (!t || !t.total || t.available > 0) {
        if (this.scan) this.scan.waiting = null;
        return true;
      }
      if (!this.scan.waiting) this.scan.waiting = { since: Date.now() };
      this.scan.waiting.total = t.total;
      this.renderScan();
      for (let s = 0; s < 15 && this.scan && !this.scan.cancelled; s++) await new Promise(r => setTimeout(r, 1000));
    }
  },

  // --- Check all channels: ANT_SCAN_SECONDS each, one tuner at a time
  async checkAll() {
    const list = this.channels();
    if (!list.length) return;
    if (!(await tunerOk('ota', 'each antenna channel in turn'))) return;
    this.scan = { list, index: 0, results: {}, cancelled: false, waiting: null };
    for (let i = 0; i < list.length && !this.scan.cancelled; i++) {
      this.scan.index = i;
      const c = list[i];
      if (!(await this.waitForTuner())) break;
      let ok = await this.start(c, { quiet: true });
      if (!ok && this.lastStatus === 409 && (await this.waitForTuner())) ok = await this.start(c, { quiet: true });
      const scores = [];
      for (let s = 0; s < ANT_SCAN_SECONDS && this.scan && !this.scan.cancelled; s++) {
        await new Promise(r => setTimeout(r, 1000));
        this.renderScan();
      }
      if (!this.scan || this.scan.cancelled) break;
      for (const [, sc] of (this.data && this.data.history) || []) scores.push(sc);
      this.scan.results[c.channel_id] = {
        name: this.label(c),
        score: ok && scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
        worst: ok && scores.length ? Math.round(Math.min(...scores)) : 0,
        failed: !ok || !scores.length,
        noPickup: !ok && this.noPickup,
      };
      this.renderScan();
    }
    const done = this.scan && !this.scan.cancelled;
    const results = this.scan ? this.scan.results : {};
    this.scan = null;
    await this.stop();
    this.lastScan = done ? results : null;
    this.render();
  },

  cancelScan() {
    if (this.scan) this.scan.cancelled = true;
  },

  // --- Saved antenna positions (this device only: it's where you stand with the antenna)
  spots() {
    try { return JSON.parse(localStorage.getItem(ANT_SPOTS_KEY) || '[]'); } catch { return []; }
  },

  saveSpots(spots) {
    try { localStorage.setItem(ANT_SPOTS_KEY, JSON.stringify(spots.slice(-8))); } catch { /* private window */ }
  },

  saveSpot() {
    if (!this.lastScan) return;
    const input = $('#antSpotName');
    const spots = this.spots();
    const name = (input && input.value.trim()) || `Position ${spots.length + 1}`;
    spots.push({ name, at: new Date().toISOString(), results: this.lastScan });
    this.saveSpots(spots);
    this.lastScan = null;
    toast(`Saved “${name}”`, 'success');
    this.render();
  },

  deleteSpot(i) {
    const spots = this.spots();
    spots.splice(i, 1);
    this.saveSpots(spots);
    this.render();
  },

  // --- Drawing
  render() {
    const big = $('#antBig');
    if (!big) return;
    const d = this.data;
    const state_ = this.starting || (this.sessionId && (!d || d.score == null)) ? 'starting'
      : d ? d.state : this.noPickup ? 'no_signal' : 'idle';
    const score = d && d.score != null ? (d.state === 'no_signal' ? 'No signal' : `${d.score}%`)
      : this.noPickup ? 'No signal' : '';
    const LABELS = { clean: 'Clean picture', minor: 'Minor glitches', breaking: 'Breaking up', losing: 'Losing signal',
                     no_signal: this.noPickup ? "The Tablo can't pick up this channel" : 'Nothing is arriving',
                     starting: 'Tuning and measuring…', idle: 'Pick a channel and press Start' };
    big.className = `ant-big q-${state_}`;
    const hist = (d && d.history) || [];
    const recent = hist.filter(([ago]) => ago >= -60);
    const pts = recent.map(([ago, s]) => `${((60 + ago) / 60 * 300).toFixed(1)},${(58 - s * 0.56).toFixed(1)}`).join(' ');
    big.innerHTML = `
      ${this.channel ? `<div class="ant-chan">${esc(this.label(this.channel))}</div>` : ''}
      ${state_ === 'idle' ? '' : `<div class="ant-score">${esc(score) || (state_ === 'starting' ? '…' : '—')}</div>`}
      <div class="ant-label">${esc(LABELS[state_] || '')}</div>
      ${d && d.worst ? `<div class="ant-worst">Worst in the last 5 min: ${d.worst.score}% · ${plural(d.dropouts, 'dropout')}</div>` : ''}
      ${pts ? `<svg class="ant-spark" viewBox="0 0 300 60" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>
        <div class="ant-spark-axis"><span>1 min ago</span><span>now</span></div>` : ''}`;
    const go = $('#antGo');
    if (go) {
      go.textContent = this.sessionId || this.starting ? 'Stop' : 'Start';
      go.classList.toggle('btn-primary', !(this.sessionId || this.starting));
      go.disabled = !!this.scan;
    }
    const sel = $('#antChannel');
    if (sel) sel.disabled = !!this.scan;
    const tone = $('#antTone');
    if (tone) { tone.classList.toggle('active', this.tone.on); tone.textContent = this.tone.on ? 'Tone on' : 'Tone off'; }
    const all = $('#antAll');
    if (all) { all.textContent = this.scan ? 'Cancel check' : 'Check all channels'; }
    this.renderScan();
    this.renderSpots();
  },

  renderScan() {
    const box = $('#antScan');
    if (!box) return;
    const sc = this.scan;
    const results = sc ? sc.results : this.lastScan;
    if (!results) { box.innerHTML = ''; return; }
    const list = sc ? sc.list : this.channels().filter(c => results[c.channel_id]);
    const rows = list.map((c, i) => {
      const r = results[c.channel_id];
      const now = sc && i === sc.index && !r;
      const cls = r ? (r.failed ? 'q-no_signal' : `q-${state_for(r.score)}`) : '';
      return `<tr class="${cls}"><td>${esc(this.label(c))}</td>
        <td class="num">${r ? (r.noPickup ? 'No signal' : r.failed ? 'Couldn’t measure' : `${r.score}%`) : now ? '<span class="spinner"></span>' : ''}</td>
        <td class="num dim">${r && !r.failed ? `worst ${r.worst}%` : ''}</td></tr>`;
    }).join('');
    box.innerHTML = `
      <div class="panel">
        <h3>${sc ? (sc.waiting ? `Waiting for a free tuner to check ${esc(this.label(sc.list[sc.index]))} (${sc.index + 1} of ${sc.list.length})…`
                               : `Checking ${esc(this.label(sc.list[sc.index]))} (${sc.index + 1} of ${sc.list.length})…`) : 'This position'}</h3>
        <div class="panel-sub">${sc ? (sc.waiting
            ? `All ${sc.waiting.total} tuners are watching or recording, and checking the next channel would stop someone's live TV. The check carries on by itself once one is free. Waiting ${Math.round((Date.now() - sc.waiting.since) / 60000)} min so far.`
            : `About ${ANT_SCAN_SECONDS} seconds per channel. Leave the antenna still.`) : 'Average picture quality per channel while it was checked.'}</div>
        <table class="ant-table">${rows}</table>
        ${!sc ? `<div class="ant-save"><input class="input" id="antSpotName" placeholder="Name this position, e.g. Attic, facing north">
          <button class="btn btn-primary" data-action="ant-save">Save</button></div>` : ''}
      </div>`;
  },

  renderSpots() {
    const box = $('#antSpots');
    if (!box) return;
    const spots = this.spots();
    if (!spots.length) { box.innerHTML = ''; return; }
    const ids = [];
    const names = {};
    for (const s of spots) for (const [id, r] of Object.entries(s.results)) { if (!names[id]) { ids.push(id); names[id] = r.name; } }
    const rows = ids.map(id => {
      const scores = spots.map(s => s.results[id] && !s.results[id].failed ? s.results[id].score : null);
      const best = Math.max(...scores.map(x => x == null ? -1 : x));
      return `<tr><td>${esc(names[id])}</td>${scores.map(x => `<td class="num ${x != null && x === best && spots.length > 1 ? 'best' : ''} ${x == null ? 'dim' : `q-${state_for(x)}`}">${x == null ? '—' : `${x}%`}</td>`).join('')}</tr>`;
    }).join('');
    box.innerHTML = `
      <div class="panel">
        <h3>Saved positions</h3><div class="panel-sub">Kept on this device. The best position for each channel is highlighted.</div>
        <div class="ant-table-wrap"><table class="ant-table">
          <tr><th></th>${spots.map((s, i) => `<th>${esc(s.name)}<button class="link-btn" data-action="ant-delete" data-index="${i}" title="Remove">${icon('x', 12)}</button></th>`).join('')}</tr>
          ${rows}
        </table></div>
      </div>`;
    hydrateIcons(box);
  },
};

function state_for(score) {
  return score >= 99 ? 'clean' : score >= 90 ? 'minor' : score >= 50 ? 'breaking' : score > 0 ? 'losing' : 'no_signal';
}

PAGES.antenna = async (r, token) => {
  paint(`<div class="page ant-page">
    <div class="page-head">
      <div><h1 class="page-title">Antenna helper</h1>
        <div class="page-sub">Live picture quality from your Tablo while you adjust your antenna.</div></div>
    </div>
    <div class="ant-controls">
      <select class="select" id="antChannel" data-change="ant-channel"><option>Loading channels…</option></select>
      <button class="btn btn-primary" id="antGo" data-action="ant-go">Start</button>
      <button class="btn" id="antTone" data-action="ant-tone" title="Beeps that rise in pitch as reception improves">Tone off</button>
      <button class="btn" id="antAll" data-action="ant-all" title="Measure every antenna channel for about ${ANT_SCAN_SECONDS} seconds each">Check all channels</button>
    </div>
    <div class="ant-big q-idle" id="antBig"></div>
    <div id="antScan"></div>
    <div id="antSpots"></div>
    <p class="dim ant-note">How it works: TabloView watches the channel through your Tablo and counts the parts of the picture that arrive damaged or not at all. 100% means a perfect picture right now. Digital TV is all or nothing, though: a channel can show 100% while only just strong enough, so a channel that dips now and then needs attention even if it's usually at 100%. It uses one of your Tablo's tuners while it measures.</p>
  </div>`);
  pageLeave.push(() => { antenna.cancelScan(); antenna.stop(); });
  antenna.render();
  await player.ensureEpg();
  if (stale(token)) return;
  const sel = $('#antChannel');
  const list = antenna.channels();
  sel.innerHTML = list.length ? list.map(c => `<option value="${esc(c.channel_id)}">${esc(antenna.label(c))}</option>`).join('')
    : '<option>No antenna channels</option>';
  if (antenna.channel) sel.value = antenna.channel.channel_id;
};

// Help: the user guide (static/help.html, one <section> per topic), laid out like Settings: the
// topics in a list on the left (with a search), one topic at a time on the right
const HELP_ICONS = {
  'help-start': 'home', 'help-pages': 'layout', 'help-watching': 'play', 'help-live': 'live', 'help-recording': 'calendar',
  'help-watchlist': 'queue', 'help-profiles': 'star', 'help-commercials': 'forward', 'help-tv': 'tv', 'help-exports': 'download',
  'help-settings': 'settings', 'help-faq': 'help', 'help-about': 'info',
};
let helpGuide = null;  // the guide's sections, read once per visit to Help

// Questions and troubleshooting: each question (a paragraph starting in bold) opens to its answer
// (that paragraph's rest and anything up to the next question)
function helpQuestions(section) {
  const kids = [...section.children];
  const out = [];
  let open = null;
  for (const el of kids) {
    const q = el.tagName === 'P' && el.firstElementChild && el.firstElementChild.tagName === 'B' && el.firstChild === el.firstElementChild;
    if (q) {
      open = document.createElement('details');
      open.className = 'help-q';
      const summary = document.createElement('summary');
      summary.innerHTML = el.firstElementChild.innerHTML;
      el.firstElementChild.remove();
      const answer = document.createElement('div');
      answer.className = 'help-a';
      if (el.textContent.trim()) answer.appendChild(el);
      open.append(summary, answer);
      out.push(open);
    } else if (open && el.tagName !== 'H2') {
      open.lastElementChild.appendChild(el);
    } else {
      out.push(el);
    }
  }
  section.replaceChildren(...out);
}

PAGES.help = async (r, token) => {
  if (!helpGuide) {
    paint(`<div class="page"><div class="page-head"><div><h1 class="page-title">Help</h1></div></div>
      <div class="list"><div class="loading-line"><span class="spinner"></span>Loading…</div></div></div>`);
    let html;
    try {
      const res = await fetch('/static/help.html?v=57');
      if (!res.ok) throw new Error(res.status);
      html = await res.text();
    } catch (err) { if (!stale(token)) view().querySelector('.list').outerHTML = errorState(err); return; }
    if (stale(token)) return;
    const guide = document.createElement('div');
    guide.innerHTML = html;
    // Links inside the guide to another of its topics
    guide.querySelectorAll('[data-help-jump]').forEach(a => { a.href = `#/help?topic=${a.dataset.helpJump}`; });
    const faq = guide.querySelector('#help-faq');
    if (faq) helpQuestions(faq);
    helpGuide = [...guide.querySelectorAll('section[id]')].map(s => ({ id: s.id, title: s.querySelector('h2').textContent, section: s, text: s.textContent.toLowerCase() }));
  }
  const topics = helpGuide;
  const i = Math.max(0, topics.findIndex(t => t.id === r.query.get('topic')));
  const topic = topics[i];
  const prev = topics[i - 1], next = topics[i + 1];
  const nav = topics.map(t => `
      <a href="#/help?topic=${t.id}" class="set-nav-item${t === topic ? ' active' : ''}" data-topic="${t.id}">${icon(HELP_ICONS[t.id] || 'help', 16)}<span>${esc(t.title)}</span></a>`).join('');
  paint(`<div class="page help-page">
    <div class="page-head"><div><h1 class="page-title">Help</h1>
      <div class="page-sub">How to use TabloView. In the player, press <kbd>?</kbd> for its keyboard shortcuts.</div></div></div>
    <div class="settings-layout">
      <nav class="set-nav">
        <div class="help-search">${icon('search', 15)}<input class="input" id="helpSearch" placeholder="Search help" autocomplete="off" value="${esc(state.helpQuery || '')}"></div>
        ${nav}
        <div class="dim help-none hidden">Nothing in Help mentions that.</div>
      </nav>
      <div class="set-content">
        <article class="help" id="helpTopic"></article>
        <div class="help-pager">
          ${prev ? `<a href="#/help?topic=${prev.id}" class="help-pager-link">${icon('back', 15)}<span><small>Previous</small>${esc(prev.title)}</span></a>` : '<span></span>'}
          ${next ? `<a href="#/help?topic=${next.id}" class="help-pager-link next"><span><small>Next</small>${esc(next.title)}</span>${icon('next', 15)}</a>` : ''}
        </div>
      </div>
    </div>
  </div>`);
  $('#helpTopic').appendChild(topic.section);
  fillCredits(topic.section);
  view().scrollTop = 0;
  // Search: the topics that mention every word typed (kept while moving between topics)
  const search = $('#helpSearch');
  const filter = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    state.helpQuery = search.value;
    let shown = 0;
    for (const t of topics) {
      const hit = words.every(w => t.text.includes(w) || t.title.toLowerCase().includes(w));
      view().querySelector(`[data-topic="${t.id}"]`).classList.toggle('hidden', !hit);
      shown += hit;
    }
    view().querySelector('.help-none').classList.toggle('hidden', shown > 0);
  };
  search.addEventListener('input', filter);
  if (search.value) filter();
};

// About and licenses: the FFmpeg in use, and where its exact source is (the bundled one changes with builds)
async function fillCredits(guide) {
  let v;
  try { v = (await api('/api/system/info')).ffmpeg_version; } catch { return; }
  if (!v) return;
  const name = guide.querySelector('[data-fill="ffmpeg-version"]');
  if (name) name.textContent = `version ${v}`;
  const num = (v.match(/^\d+(\.\d+)*/) || [])[0];
  const src = guide.querySelector('[data-fill="ffmpeg-source"]');
  if (!src || !num) return;
  const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  src.innerHTML = `Source code for this version: ${link(`https://ffmpeg.org/releases/ffmpeg-${num}.tar.xz`, `ffmpeg-${num}`)}`
    + (v.includes('gyan.dev') ? `; this build and how it was made: ${link(`https://github.com/GyanD/codexffmpeg/releases/tag/${num}`, 'gyan.dev')}.` : '.');
}

PAGES.downloads = async (r, token) => {
  paint(`<div class="page">
    <div class="page-head"><div><h1 class="page-title">Downloads</h1><div class="page-sub">MP4 exports saved to this computer (choose the folder under <a href="#/settings?tab=storage">Settings → Storage → Exports</a>)</div></div></div>
    <div id="dlList"><div class="list"><div class="loading-line"><span class="spinner"></span>Loading…</div></div></div>
  </div>`);
  const refresh = async () => {
    const { jobs } = await api('/api/exports');
    if (stale(token)) return;
    setActiveExports(jobs.filter(j => j.status === 'downloading' || j.status === 'pending').length);
    renderDownloads(jobs);
  };
  await refresh();
  pageTimers.push(setInterval(() => refresh().catch(() => {}), 3000));
};

function renderDownloads(jobs) {
  const box = $('#dlList');
  if (!box) return;
  if (!jobs.length) {
    box.innerHTML = emptyState('No exports', 'Use “Export MP4” from an episode’s ⋯ menu to save a recording to this computer.');
    return;
  }
  box.innerHTML = `<div class="list">${jobs.map(j => {
    const pct = Math.round(j.progress || 0);
    return `<div class="list-row dl-row">
      <div style="min-width:0"><div class="row-title">${esc(j.filename)}</div><div class="row-sub" ${j.error ? `title="${esc(j.error)}"` : ''}>${esc([fmt.bytes(j.file_size), j.created_at ? `started ${fmt.ago(j.created_at)}` : '', j.error ? (j.error.length > 160 ? `${j.error.slice(0, 160)}…` : j.error) : ''].filter(Boolean).join(' · '))}</div></div>
      <div>${j.status === 'downloading' ? `<div class="progress"><div style="width:${pct}%"></div></div><div class="row-sub" style="margin-top:4px">${pct}%</div>` : ''}</div>
      <span class="status-text ${esc(j.status)}">${esc({ downloading: 'Exporting', pending: 'Waiting' }[j.status] || j.status)}</span>
      <div>${j.status === 'completed' ? `<div class="dl-actions"><button class="btn btn-sm" data-action="export-play" data-id="${esc(j.job_id)}" data-name="${esc(j.filename)}">${icon('play', 14)}Play</button><a class="btn btn-sm" href="/downloads/${encodeURIComponent(j.filename)}" download>${icon('download', 15)}Save</a></div>`
        : ['downloading', 'pending'].includes(j.status) ? `<button class="btn btn-sm" data-action="export-cancel" data-id="${esc(j.job_id)}" data-name="${esc(j.filename)}">Cancel</button>`
        : `<button class="btn btn-sm btn-ghost" data-action="export-remove" data-id="${esc(j.job_id)}" title="Remove from this list">${icon('x', 14)}</button>`}</div>
    </div>`;
  }).join('')}</div>`;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
// Settings building blocks: a card of rows, each a setting's name and one line about it on the left,
// its control on the right (switch, list or button)
const setCard = (title, sub, body, attrs = '') => `
  <section class="set-card"${attrs}>
    <header class="set-card-head"><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}</header>
    ${body}
  </section>`;
// A row; a switch row is a <label>, so clicking its words flips it
const setRow = (label, desc, control = '', { tag = 'div', cls = '' } = {}) => `
  <${tag} class="set-row${cls ? ` ${cls}` : ''}">
    <div class="set-text"><div class="set-label">${label}</div>${desc ? `<div class="set-desc">${desc}</div>` : ''}</div>
    ${control ? `<div class="set-control">${control}</div>` : ''}
  </${tag}>`;
const setSwitch = (label, desc, change, on, extra = '') =>
  setRow(label, desc, `<input type="checkbox" class="switch" data-change="${change}" ${on ? 'checked' : ''} ${extra}>`, { tag: 'label', cls: 'set-row-switch' });
const setSelect = (change, options, value, extra = '') =>
  `<select class="select" data-change="${change}" ${extra}>${options.map(([v, label]) => `<option value="${v}" ${String(value) === String(v) ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
const setNote = (html, warn = false) => `<div class="set-note${warn ? ' warn' : ''}">${html}</div>`;
// Most settings are TabloView's on the computer running it, the same for every device. A few are kept
// by each browser (tagged This device); some can only be changed on that computer (onPc, for a
// control shown on another device)
const DEVICE_TAG = ' <span class="set-pill set-pill-device" title="Kept by this browser: each device has its own">This device</span>';
const onPc = info => `<span class="set-on-pc">Only on ${esc(info.pc_name || 'the computer running TabloView')}</span>`;

// The sections, in the order of the list on the left. Old links (?tab=playback for More channels...)
// still open a section: ids kept, new ones added
const SETTINGS_SECTIONS = [
  ['general', 'General', 'settings'],
  ['playback', 'Playback', 'play'],
  ['commercials', 'Commercials & dropouts', 'forward'],
  ['live', 'Live TV', 'live'],
  ['storage', 'Storage & exports', 'download'],
  ['plex', 'Plex', 'library'],
  ['desktop', 'Desktop & network', 'tv'],
  ['signal', 'Signal health', 'antenna'],
  ['diagnostics', 'About & diagnostics', 'info'],
];

PAGES.settings = async (r, token) => {
  const [, , info, settings, space, boot, playback, signal] = await Promise.all([
    loadStatus(), loadStorage(),
    api('/api/system/info').catch(() => ({})),
    api('/api/settings').catch(() => ({})),
    api('/api/storage/shows').catch(() => null),
    api('/api/system/startup').catch(() => ({})),
    api('/api/system/playback').catch(() => ({})),
    api('/api/system/signal').catch(() => null),
  ]);
  if (stale(token)) return;
  const st = state.status || {};
  const dev = st.active_device;
  const storage = state.storage || {};
  const here = !!info.this_computer;  // (on another device, some controls are this PC's only)
  state.settingsInfo = info;

  // ---- General
  const tablo = st.authenticated && dev ? setCard('Your Tablo', '', `
      <div class="set-device">
        <div class="set-device-icon">${icon('tv', 22)}</div>
        <div class="set-device-text">
          <div class="set-device-name">${esc(dev.name)} <span class="set-pill ok">Connected</span></div>
          <div class="set-desc">${esc(st.email || '')}</div>
        </div>
        <div class="set-control">
          ${(st.devices || []).length > 1 ? `<select class="select" data-change="select-device" title="Switch to another Tablo on this account (each keeps its own library)">${st.devices.map(d => `<option value="${esc(d.sid)}" ${d.sid === dev.sid ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : ''}
          ${!here ? onPc(info) : `<button class="btn btn-sm btn-ghost btn-danger-text" data-action="logout">Sign out</button>`}
        </div>
      </div>
      <dl class="set-kv">
        <dt>Address</dt><dd>${esc(dev.local_url)}</dd>
        <dt>Device ID</dt><dd>${esc(dev.sid)}</dd>
      </dl>`) : setCard('Your Tablo', '', setRow('Not connected', 'Sign in from the welcome page to use your Tablo.'));

  const library = setCard('Library', `Last synced ${st.last_sync ? `${esc(fmt.ago(st.last_sync))} <span class="dim">(${esc(new Date(st.last_sync).toLocaleString())})</span>` : 'never'} · ${plural(st.total_shows || 0, 'show')}, ${plural(st.total_episodes || 0, 'recording')}`, `
      ${setRow('Check for new recordings', 'The guide also refreshes every 6 hours while this is on. Changes you make in TabloView show up right away either way.',
        setSelect('auto-sync', [[0, 'Off'], [5, 'Every 5 minutes'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour']], Number(settings.auto_sync_minutes ?? 15)))}
      ${setRow('Extra time after live games', 'When a live game comes before an episode set to record on the same channel, the episode ends later on your Tablo, in case the game runs over. Episodes with their own recording times are left as they are, and none is extended if no tuner would be free for it.',
        setSelect('sports-extra', [[0, 'Off'], [30, '30 minutes'], [60, '1 hour']], Number(settings.sports_extra_minutes || 0)))}
      ${setSwitch('Record failed recordings again', 'When a recording fails or comes out short, a rerun of the same episode in the next two weeks is set to record, if one doesn’t clash.', 'rerecord-failed', settings.rerecord_failed !== false)}
      ${setRow('Sync now', 'Read your recordings and the guide from the Tablo again.', `
        <button class="btn btn-sm" data-action="refresh-library">${icon('refresh', 15)}Sync recordings</button>
        <button class="btn btn-sm" data-action="sync-guide">${icon('guide', 15)}Refresh guide</button>`)}`);

  const streamingCard = setCard('Show information', 'From the web, to fill in what your Tablo doesn’t say.', `
      ${setSwitch('Episode numbers and return dates', 'From TVmaze, free: recordings your Tablo doesn’t number get their season, episode and title (so exports match in Plex), and a show’s page says when it has ended or when it returns. Show titles and air dates are sent to TVmaze.', 'tvmaze', settings.tvmaze !== false)}
      ${setRow(`Show where shows are streaming ${settings.tmdb_key_set ? '<span class="set-pill ok">On</span>' : '<span class="set-pill">Off</span>'}`, 'A show’s or movie’s page says which services carry it in the US, such as Peacock or Tubi: handy for an episode that didn’t record. With your own free key from TMDB (themoviedb.org → Settings → API). Titles are sent to TMDB; the key stays on this PC. Without a key this is left out.',
        !info.this_computer ? onPc(info)
        : `<button class="btn btn-sm" data-action="tmdb-key">${settings.tmdb_key_set ? 'Change key' : 'Add TMDB key'}</button>
         ${settings.tmdb_key_set ? '<button class="btn btn-sm btn-ghost" data-action="tmdb-key-remove">Remove</button>' : ''}`)}`);
  const appearance = setCard('Appearance', '', `
      ${setRow('Channel logos', 'The stations’ own logos, or all in white.',
        setSelect('logo-style', [['color', 'In color'], ['white', 'All white']], settings.logo_style === 'white' ? 'white' : 'color'))}
      ${setRow(`Open TabloView on${DEVICE_TAG}`, 'The page you see when TabloView opens in this browser.', setSelect('start-page', START_PAGES, store('tv_start_page', 'home')))}`);

  // ---- Playback
  const picture = setCard('Picture', playback.encoder ? `Converting with ${esc(playback.encoder)}${playback.hardware ? ': your graphics chip, so the processor stays free' : ''}.` : '', `
      ${setRow('Video quality', 'Fastest helps older PCs keep up.',
        setSelect('video-quality', [['auto', 'Automatic (recommended)'], ['best', 'Best quality'], ['fastest', 'Fastest (older PCs)']], playback.quality || 'auto'))}
      ${setRow('Video encoder', 'What converts the video for playing. Automatic uses the first graphics card or chip that works, NVIDIA before Intel. On a laptop with both, Intel uses less power.',
        setSelect('video-encoder', [['auto', 'Automatic (recommended)'], ...(playback.encoders || []).map(e => [e.name, e.label]), ['cpu', 'Processor (x264)']],
          playback.encoder_choice || 'auto', playback.quality === 'fastest' ? 'disabled' : ''))}
      ${setSwitch('Smooth motion (60 fps)', 'Antenna TV at its full 60 frames a second, best for sports. Much harder on the PC: turn it off if you see stutters. Live TV and recordings that can’t keep up go back to standard motion by themselves.', 'smooth-motion', playback.smooth_motion, playback.quality === 'fastest' ? 'disabled' : '')}
      ${setRow(`Buffer before playing${DEVICE_TAG}`, 'Longer waits a little more before starting, and stutters less on a busy network.',
        setSelect('buffer', [4, 8, 15, 30].map(v => [v, `${v} seconds`]), state.bufferTarget))}
      ${setRow('Away from home', 'Over Tailscale on a slow connection (phone data, hotel Wi-Fi): 720p uses about a third of the data, 480p about a seventh. At home nothing changes.',
        setSelect('away-picture', [['full', 'Full picture'], ['720', 'Smaller: 720p'], ['480', 'Smallest: 480p']], settings.away_picture || 'full'))}`);

  const watching = setCard('Watching', '', `
      ${setSwitch(`Play the next episode automatically${DEVICE_TAG}`, 'When a show ends, the next unwatched episode starts after a 10-second countdown you can cancel.', 'autoplay', state.autoplay)}
      ${setSwitch('Stop where I land when searching', 'Skipping ahead or back, or clicking the timeline, in a recording waits there until you press Play (OK on a TV). Off: it plays on straight away. For every device, TV view too.', 'stop-after-search', settings.stop_after_search !== false)}`);

  // ---- Commercials & dropouts
  const skipping = setCard('Skipping', 'How the breaks TabloView found are skipped. Which shows it finds them in: under Finding them, below.', `
      ${setSwitch('Skip commercial breaks automatically', 'Off: a Skip break button appears instead (or press S). Breaks over 7 minutes are never skipped on their own.', 'skip-commercials', settings.skip_commercials)}
      ${setSwitch('Skip signal dropouts automatically', 'Parts a weak signal broke up or froze, marked in red on the timeline. Off: a Skip dropout button appears instead.', 'skip-dropouts', settings.skip_dropouts)}`);

  const claudeStatus = settings.claude_key_set
    ? `<span class="set-pill ok">On</span>${settings.claude_last_cost != null ? ` <span class="dim">· last recording about $${settings.claude_last_cost.toFixed(2)}</span>` : ''}`
    : '<span class="set-pill">Off</span>';
  const finding = setCard('Finding them', 'In the background, on this PC, while nothing is playing.', `
      ${setSwitch('Find commercials in every show', 'Each new recording is searched as soon as it has finished recording, so it’s ready when you sit down to watch. Off: only shows with Skip commercials turned on, on the show’s page. Recordings from before aren’t searched (turn Skip commercials on for a show to do its older ones), and a show can be left out by turning it off on its page.', 'commercial-all-shows', settings.commercial_all_shows)}
      ${setRow(`Find commercials with Claude ${claudeStatus}`, 'More accurate on channels without a logo, such as CBS. With your own Anthropic API key, Claude looks at each recording’s preview pictures (one every 10 seconds), which are sent to Anthropic: about 5 cents per hour of TV, on your Anthropic account. Without a key TabloView finds the breaks itself. The key also lets Claude pick the Guide’s For you shows (about 4 cents a week at most).',
        !info.this_computer ? onPc(info)
        : `<button class="btn btn-sm" data-action="claude-key">${settings.claude_key_set ? 'Change key' : 'Add API key'}</button>
         ${settings.claude_key_set ? '<button class="btn btn-sm btn-ghost" data-action="claude-key-remove">Remove</button>' : ''}`)}
      ${settings.claude_key_set && settings.claude_error ? setNote(`Claude’s last try didn’t work: ${esc(settings.claude_error)}`, true) : ''}
      ${setSwitch('Check flagged recordings for signal dropouts', 'Recordings your Tablo marks as not clean are read once each, taking about a quarter of their length and most of one CPU core; the status line shows it. Off: recordings already checked keep their marks.', 'find-dropouts', settings.find_dropouts !== false)}`);

  // ---- Live TV: channels from outside the Tablo (app/extra_channels.py), Live TV's "More" tab
  const more = setCard('More channels', 'Channels from outside your Tablo, from a playlist (an M3U file’s web address). They appear in Live TV under <b>More</b>.', `
      <div class="set-facts">
        <div>${icon('check', 15)}<span><b>No Tablo tuner needed:</b> watch them while your Tablo records, or with every tuner busy.</span></div>
        <div class="warn">${icon('alert', 15)}<span><b>Watch only:</b> neither your Tablo nor TabloView can record them.</span></div>
      </div>
      <div class="set-row set-row-stack">
        <div class="set-text"><div class="set-label">Quick setup</div><div class="set-desc">Fills in both addresses and saves. TabloView doesn’t run or check these lists, so channels can come and go.</div></div>
        <div class="set-presets">
          <button class="set-preset" data-action="extra-preset" data-preset="tubi" ${here ? '' : 'disabled'} title="Fill in and save Tubi's channel list and its guide">
            <b>Tubi’s free channels</b><span>News, crime, movies, sports replays, with a full guide. Kept up by a volunteer on GitHub.</span></button>
          <button class="set-preset" data-action="extra-preset" data-preset="iptv-org" ${here ? '' : 'disabled'} title="Fill in and save iptv-org's list of free US channels">
            <b>iptv-org’s list</b><span>About 1,500 free US channels, no guide. Some may be off the air or not from the channel’s owner.</span></button>
        </div>
      </div>
      ${here ? '' : setNote(`Playlists are chosen on ${esc(info.pc_name || 'the computer running TabloView')}: TabloView reads them from there.`)}
      <div id="extraSaved"></div>
      <div class="set-row set-row-stack">
        <div class="set-text"><div class="set-label">Your own playlist</div><div class="set-desc">From Channels DVR, an HDHomeRun or ErsatzTV, for example. These boxes are the playlist in use; <b>Add another playlist</b> keeps this one too.</div></div>
        <div class="set-fields">
          <label>Playlist address (M3U)<input class="input" id="extraPlaylist" placeholder="https://…/playlist.m3u" value="${esc(settings.extra_playlist_url || '')}" ${here ? '' : 'disabled'}></label>
          <label>Guide address (XMLTV, optional)<input class="input" id="extraGuide" placeholder="https://…/epg.xml.gz" value="${esc(settings.extra_guide_url || '')}" ${here ? '' : 'disabled'}></label>
          <div class="set-inline"><button class="btn btn-sm btn-primary" data-action="extra-save" ${here ? '' : 'disabled'}>Save</button><button class="btn btn-sm" data-action="extra-add" ${here ? '' : 'disabled'}>Add another playlist</button><span class="dim" id="extraStatus"></span></div>
        </div>
      </div>`);

  // Your Tablo as a tuner in Plex, Jellyfin, Emby or Channels DVR (app/tuner.py)
  const tunerCard = setCard('Use your Tablo in Plex, Jellyfin, Roku and other apps', 'TabloView answers like an HDHomeRun tuner and a home media server, so those apps can show your antenna channels, and Plex, Jellyfin and Channels DVR can record them.', `
      ${setSwitch('Share your antenna channels with other apps', 'Only this PC and devices on your home network can use it. Each channel they watch or record uses one of your Tablo’s tuners, and this PC must be on with TabloView running.', 'tuner-enabled', settings.tuner_enabled, here ? '' : 'disabled')}
      ${here ? '' : setNote(`Turned on or off on ${esc(info.pc_name || 'the computer running TabloView')}.`)}
      <div id="hdhrPanel"></div>`);

  // ---- Storage & exports
  const exports = setCard('Exports', 'Recordings saved as MP4 files: Export MP4 in a recording’s ⋯ menu. They’re listed under Downloads.', `
      ${setRow('Format', 'Smaller is H.264, about 2.2 GB per hour of HD, and plays almost anywhere. Original is the broadcast exactly as recorded, about 3.2 GB per hour.',
        setSelect('export-format', [['smaller', 'Smaller'], ['original', 'Original']], settings.export_format || 'smaller'))}
      <div class="set-row set-row-stack export-folder">
        <div class="set-text"><div class="set-label">Save exports to</div></div>
        <div class="set-folder">
          <code class="path-box" title="${esc(info.downloads_dir || '')}">${esc(info.downloads_dir || '')}</code>
          ${!here ? onPc(info) : `<button class="btn btn-sm" data-action="export-folder">Change…</button>
          <button class="btn btn-sm btn-ghost" data-action="export-folder-type" title="Type or paste a folder's path, such as a network folder">Type a path…</button>
          ${info.downloads_dir && info.default_downloads_dir && info.downloads_dir !== info.default_downloads_dir
            ? '<button class="btn btn-sm btn-ghost" data-action="export-folder-reset">Reset</button>' : ''}`}
        </div>
      </div>
      ${setSwitch('Sort into show and season folders', 'Show\\Season 01\\Show - S01E02 - Title.mp4, the layout Plex, Jellyfin and Kodi expect. Every export also carries its title, episode, description and air date.', 'export-show-folders', settings.export_show_folders)}
      ${setSwitch('Leave out commercial breaks', 'Exports skip the breaks TabloView found, for shows with Skip commercials on. Your original recording stays on the Tablo, untouched, so if a break was found wrong you can export it again in full.', 'export-cut', settings.export_cut_breaks)}
      ${setSwitch('Save captions as a .srt file', 'The broadcast’s captions, in a .srt file beside each export, for players that don’t read the captions in the video (Plex, Jellyfin and Kodi pick it up). Takes a minute or two more per export.', 'export-captions', !!settings.export_captions)}
      ${settings.export_cut_breaks ? '' : setSwitch('Mark commercial breaks as chapters', 'Exports keep the breaks, marked as chapters, so Plex, Jellyfin, Kodi and VLC can jump past each one with Next chapter.', 'export-chapters', settings.export_chapters !== false)}
      ${setSwitch('Save an .nfo file with each export', 'Details beside the video for Jellyfin, Emby and Kodi (Plex doesn’t read them).', 'export-nfo', settings.export_nfo)}`);

  const drives = setCard('Your Tablo’s storage', storage.connected ? `${fmt.size(storage.used_gb)} of ${fmt.size(storage.total_gb)} used` : 'Unavailable', (storage.almost_full
      ? setNote(`<b>Almost full:</b> ${fmt.size(storage.free_gb)} free. Delete watched recordings below (Space by show) or from a show’s page.`, true) : '') + (storage.drives || []).map(d => `
      <div class="set-row">
        <div class="set-text" style="flex:1">
          <div class="meter-row"><span class="set-label">${esc(d.name)}</span><span class="dim">${fmt.size(d.free_gb)} free</span></div>
          <div class="meter" style="height:6px;margin-top:8px"><div class="meter-fill" style="width:${Math.min(d.percent_used, 100)}%"></div></div>
        </div>
      </div>`).join(''));

  // ---- Desktop & network
  const thisPc = !info.packaged ? setCard('Running TabloView', 'It runs in the window you started it from; closing the browser doesn’t stop it.', `
      ${setRow('Stop TabloView', 'To start it again, run its start script (start-mac.sh on a Mac, start-linux.sh on Linux).',
        info.this_computer ? '<button class="btn btn-sm btn-danger" data-action="stop-app">Stop TabloView</button>' : onPc(info))}`)
    : info.mac_app ? setCard('Mac app', 'TabloView runs in the background, with its icon in the menu bar at the top of the screen. Quit it from there.', `
      ${setRow('Open at login', 'To start TabloView when you log in: System Settings → General → Login Items, click + under Open at Login and choose TabloView.')}
      ${boot.notifications_available ? setSwitch('Notify me about recording problems', 'A notification when a recording fails or stops early, when more shows will record at once than you have tuners (in the next 2 days), or when your Tablo’s drive is almost full.', 'notifications', settings.notifications !== false) : ''}`)
    : setCard('Desktop app', 'TabloView runs in the background, in the system tray.', `
      ${boot.supported && !info.this_computer ? setRow('Start with Windows', boot.enabled ? 'On.' : 'Off.', onPc(info))
        : boot.supported ? setSwitch('Start with Windows', boot.locked
          ? 'Turned off in Task Manager. To turn it back on: Task Manager → Startup apps → TabloView for TabloTV.'
          : 'Starts quietly in the tray when you sign in; the browser opens only when you click the tray icon.', 'startup', boot.enabled, boot.locked ? 'disabled' : '')
        : setRow('Start with Windows', 'Available in the installed app.')}
      ${boot.notifications_available ? setSwitch('Notify me about recording problems', 'A Windows notification when a recording fails or stops early, when more shows will record at once than you have tuners (in the next 2 days), or when your Tablo’s drive is almost full.', 'notifications', settings.notifications !== false)
        : setRow('Notifications', 'Available in the installed app.')}`);

  const access = setCard('Network access', 'Let phones, tablets, TVs and other computers open TabloView.', `
      ${setSwitch('Allow other devices on my network', 'They sign in with a PIN; this PC never asks for it. Leave this off on shared or public networks.', 'allow-lan', settings.allow_lan, here ? '' : 'disabled')}
      ${settings.allow_lan && !info.lan_pin_set ? setNote('Set a PIN: other devices can’t use TabloView until you do.', true) : ''}
      ${!info.packaged && !!settings.allow_lan !== !!info.listening_on_network ? setNote('To apply this, stop TabloView (above) and run its start script again.', true) : ''}
      ${setRow('PIN', info.lan_pin_set ? 'Changing it signs every other device out.' : 'Not set yet.', !here ? onPc(info) : `
        <button class="btn btn-sm" data-action="set-pin">${info.lan_pin_set ? 'Change PIN' : 'Set PIN'}</button>
        ${info.lan_pin_set ? '<button class="btn btn-sm btn-ghost" data-action="pin-signout">Sign out other devices</button>' : ''}`)}
      ${setSwitch('No PIN for devices on my Tailscale', 'Your phones and laptops on Tailscale skip the PIN, at home or away. Anyone you’ve shared this PC with in Tailscale gets in too. The home network and Tailscale Funnel still need it.', 'tailscale-no-pin', settings.tailscale_no_pin, here ? '' : 'disabled')}
      ${here ? '' : setNote(`Network access and the PIN are changed on ${esc(info.pc_name || 'the computer running TabloView')}.`)}
      ${info.listening_on_network && info.network_url ? `
        <div class="set-row set-row-stack">
          <div class="set-text"><div class="set-label">Open it on other devices</div>
            <div class="set-desc">On this network: ${info.local_name_url ? `<b>${esc(info.local_name_url)}</b>, or <b>${esc(info.network_url)}</b> where that name doesn’t work` : `<b>${esc(info.network_url)}</b>`}. On Google TV or Fire TV, get the <b>TabloView app</b>: in the Downloader app, enter the code <b>1607400</b>, or <b>${esc(info.network_url.replace(/^https?:\/\//, ''))}/app</b> (<a href="#/help?topic=help-tv">how</a>). On other TVs, open <b>${esc(info.network_url)}/tv</b> in the TV’s browser.</div>
            <div id="lanAccess"></div></div>
        </div>
        ${setRow('Your phone as the remote', `For TabloView on the TV (the app, or TV view): buttons, channels and search, at <b>${esc(info.network_url)}/remote</b>. Add it to the phone’s home screen to keep it handy.`,
          `<button class="btn btn-sm" data-action="phone-remote-qr" data-url="${esc(info.network_url)}/remote">QR code</button>`)}` : ''}
      <div class="set-sub" id="lanActivity"></div>`);

  // ---- About & diagnostics
  const about = setCard(`TabloView ${esc(info.version || '')}${info.packaged ? '' : ' <span class="dim">(running from source)</span>'}`, '<a href="#" data-action="version-history">Version history</a>', `
      <dl class="set-kv">
        <dt>Updates</dt><dd>${updateStatusHtml()}</dd>
        <dt>Playback engine</dt><dd>${info.ffmpeg_found ? 'FFmpeg ready' : '<span style="color:var(--warn)">FFmpeg not found: in-browser playback and MP4 export won’t work. VLC still works.</span>'}</dd>
        <dt>App data</dt><dd>${esc(info.data_dir || '')}</dd>
        ${settings.tvmaze !== false ? '<dt>Show schedules</dt><dd>From <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze.com</a> (CC BY-SA).</dd>' : ''}
        ${settings.tmdb_key_set ? '<dt>Streaming data</dt><dd>From TMDB and JustWatch. This product uses the TMDB API but is not endorsed or certified by TMDB.</dd>' : ''}
      </dl>`);
  const diagnostics = setCard('Diagnostics', 'For a forum post or a GitHub issue when something isn’t working.', `
      ${info.this_computer ? setRow('Copy diagnostics', 'Versions, your Tablo, settings and the end of TabloView’s log, without your sign-in details, email or Windows user name.',
        `<button class="btn btn-sm" data-action="copy-diagnostics">${icon('copy', 15)}Copy</button>`) : ''}
      ${setRow('API inspector', 'Asks the Tablo’s local API and the cloud guide, and shows what they answer.',
        `<button class="btn btn-sm" data-action="run-inspector">${icon('info', 15)}Run</button>`)}
      <div id="inspectorOut" class="set-sub"></div>`);

  const moving = setCard('Backup and moving to a new PC', 'Everything you’ve set up in TabloView, in one file. Save it, then restore it on the new PC once you’ve signed in there.', `
      ${setRow('Save a backup', 'Settings, each show’s options, the Watch list, reminders, commercial breaks already found, signal history, and this browser’s player preferences. Not your Tablo, Plex or Claude sign-ins or the PIN, so the file is safe to keep anywhere: set those up again on the new PC.',
        info.this_computer ? `<button class="btn btn-sm" data-action="backup-save">${icon('download', 15)}Save backup</button>` : onPc(info))}
      ${setRow('Restore from a backup', 'Its settings replace these. Its Watch list, reminders and commercial breaks are added to what’s here.',
        info.this_computer ? '<button class="btn btn-sm" data-action="backup-restore">Restore…</button>' : onPc(info))}`);

  const signalHtml = signalPanel(signal) || setCard('Signal health', 'How recordings on each channel turned out, and why the Tablo says any failed.',
    setRow('Nothing to show yet', 'This fills in as your Tablo records.'));

  const SECTIONS = {
    general: ['General', 'Your Tablo, keeping the library up to date, and how TabloView looks.', tablo + library + profilesCard() + streamingCard + appearance],
    playback: ['Playback', 'Picture and what happens as you watch.', picture + watching],
    commercials: ['Commercials & dropouts', 'Finding and skipping commercial breaks, and parts a weak signal broke up.', skipping + finding],
    live: ['Live TV', 'Channels beyond your Tablo’s, and your Tablo’s in other apps.', more + tunerCard],
    storage: ['Storage & exports', 'Saving recordings as MP4 files, and what’s using your Tablo’s space.', exports + drives + spaceByShowPanel(space, storage.connected ? storage.used_gb : 0)],
    plex: ['Plex', 'Exports showing up in Plex right away.', '<section class="set-card" id="plexPanel"><header class="set-card-head"><h3>Plex</h3><p><span class="spinner"></span></p></header></section>'],
    desktop: ['Desktop & network', 'This PC, your network, and other devices using TabloView.', thisPc + networkPanel() + access],
    signal: ['Signal health', 'How your recordings are coming in.', signalHtml],
    diagnostics: ['About & diagnostics', 'Versions, updates, backups and help with problems.', about + moving + diagnostics],
  };
  // Old addresses: More channels was under Playback, the commercial switches too
  const asked = r.query.get('tab') || 'general';
  const id = SECTIONS[asked] ? asked : 'general';
  const nav = SETTINGS_SECTIONS.map(([sid, label, ic]) => `
      <a href="#/settings${sid === 'general' ? '' : `?tab=${sid}`}" class="set-nav-item${sid === id ? ' active' : ''}" data-section="${sid}">${icon(ic, 16)}<span>${label}</span></a>`).join('');
  // Every section is on the page (one shown at a time), so a search can look through all of them
  const sections = SETTINGS_SECTIONS.map(([sid]) => {
    const [title, sub, body] = SECTIONS[sid];
    return `<div class="set-section${sid === id ? '' : ' hidden'}" data-section="${sid}">
        <div class="set-content-head"><h2>${title}</h2><p>${sub}</p></div>
        ${body}
      </div>`;
  }).join('');

  paint(`<div class="page settings-page">
    <div class="page-head"><div><h1 class="page-title">Settings</h1></div></div>
    ${here ? '' : `<div class="set-banner">${icon('info', 16)}<span>These are the settings of TabloView on <b>${esc(info.pc_name || 'the computer running it')}</b>, the same for every device that uses it. Ones marked${DEVICE_TAG} are kept by this browser, and a few can only be changed on ${esc(info.pc_name || 'that computer')}.</span></div>`}
    <div class="settings-layout">
      <nav class="set-nav">
        <div class="help-search">${icon('search', 15)}<input class="input" id="settingsSearch" type="search" placeholder="Search settings" autocomplete="off" value="${esc(state.settingsQuery || '')}"></div>
        ${nav}
      </nav>
      <div class="set-content">
        ${sections}
        <div class="set-none hidden">${setCard('Nothing matches', '', setRow('No setting mentions that', 'Try another word, or look in <a href="#/help">Help</a>.'))}</div>
      </div>
    </div>
  </div>`);
  // Parts of a section that fill in once it's opened (or a search reaches them)
  const loaders = {
    plex: () => loadPlex(token),
    desktop: () => Promise.all([loadNetwork(token), loadLanActivity(token), info.listening_on_network ? loadLanAccess(token, info) : null]),
    live: () => Promise.all([showExtraStatus(), showSavedPlaylists(), showTuner()]),
  };
  const loaded = new Set();
  const load = sid => {
    if (loaded.has(sid) || !loaders[sid]) return null;
    loaded.add(sid);
    return Promise.resolve(loaders[sid]()).catch(() => {});
  };
  load(id);

  // Search: every row (and card) whose words, with its card's and section's names, include every
  // word typed; the sections with none are hidden, and the list on the left marks which have some
  const search = $('#settingsSearch');
  const ALIASES = { ad: 'commercial', ads: 'commercial', ai: 'claude', disk: 'storage', drive: 'storage', space: 'storage', mp4: 'export', remote: 'away', phone: 'devices' };
  const filter = () => {
    state.settingsQuery = search.value;
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const searching = words.length > 0;
    // Each word from the start of a word ("pin" finds PIN, not keeping)
    const starts = w => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    const tests = words.map(w => [starts(w), ALIASES[w] && starts(ALIASES[w])]);
    const all = text => tests.every(([re, alias]) => re.test(text) || (alias && alias.test(text)));
    let found = 0;
    view().querySelectorAll('.set-section').forEach(sec => {
      const sid = sec.dataset.section;
      // A part that fills in later is searched again once it has
      const later = searching && load(sid);
      if (later) later.then(() => { if (!stale(token) && search.value) filter(); });
      const secText = sec.querySelector('.set-content-head').textContent.toLowerCase();
      let hits = 0;
      sec.querySelectorAll('.set-card').forEach(card => {
        const head = card.querySelector(':scope > .set-card-head');
        const headText = `${secText} ${head ? head.textContent.toLowerCase() : ''}`;
        const whole = !searching || all(headText);
        // The card's parts: its rows, lists and notes (inside a .set-body, that body's)
        const parts = [...card.children].filter(el => el !== head).flatMap(el => el.classList.contains('set-body') ? [...el.children] : [el]);
        let shown = 0;
        for (const el of parts) {
          const hit = whole || all(`${headText} ${el.textContent.toLowerCase()}`);
          el.classList.toggle('search-hidden', !hit);
          if (hit && el.textContent.trim()) shown++;
        }
        card.classList.toggle('search-hidden', searching && !shown && !whole);
        hits += whole ? Math.max(shown, 1) : shown;
      });
      sec.classList.toggle('hidden', searching ? !hits : sid !== id);
      view().querySelector(`.set-nav-item[data-section="${sid}"]`).classList.toggle('no-match', searching && !hits);
      found += hits;
    });
    view().querySelector('.settings-layout').classList.toggle('searching', searching);
    view().querySelector('.set-none').classList.toggle('hidden', !searching || found > 0);
  };
  search.addEventListener('input', () => { filter(); view().scrollTop = 0; });
  // A section picked from the list ends the search
  view().querySelectorAll('.set-nav-item').forEach(a => a.addEventListener('click', () => { state.settingsQuery = ''; }));
  if (search.value) filter();
};

// Settings → About & diagnostics: everything set up, in a file to restore on another PC (app/backup.py).
// This browser's own preferences go in it too, and come back into the browser that restores it
const BACKUP_BROWSER_KEYS = ['tablo_buffer_target', 'tablo_autoplay', 'tablo_cc', 'tablo_cc_second', 'tablo_volume', 'tv_start_page', 'tv_lib_sort', 'tv_lib_layout'];

async function saveBackup(btn) {
  btn.disabled = true;
  try {
    const browser = {};
    for (const k of BACKUP_BROWSER_KEYS) { const v = store(k, null); if (v !== null) browser[k] = v; }
    const { backup, summary } = await api('/api/backup', { method: 'POST', body: JSON.stringify({ browser }) });
    const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `TabloView backup ${new Date().toISOString().slice(0, 10)}.json` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Backup saved to your downloads: ${plural(summary.settings, 'setting')}, ${plural(summary.watch_list, 'recording')} on the Watch list, breaks for ${plural(summary.commercials, 'recording')}`, 'success');
  } catch (err) { toast(`Couldn’t save the backup: ${err.message}`, 'error'); }
  btn.disabled = false;
}

function restoreBackup() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('This isn’t a TabloView backup file.', 'error'); return; }
    if (!data || data.kind !== 'TabloView backup') { toast('This isn’t a TabloView backup file.', 'error'); return; }
    const made = data.created ? new Date(data.created).toLocaleString() : 'an unknown date';
    if (!await confirmDialog({ title: 'Restore this backup?', text: `Saved ${made} by TabloView ${data.version || ''}. Its settings replace the ones here; its Watch list, reminders and commercial breaks are added to what’s here.`, confirm: 'Restore' })) return;
    let out;
    try { out = await api('/api/backup/restore', { method: 'POST', body: JSON.stringify(data) }); } catch (err) { toast(err.message, 'error'); return; }
    for (const [k, v] of Object.entries(out.browser || {})) save(k, v);
    const done = [
      plural(out.settings, 'setting'),
      out.watch_list && `${plural(out.watch_list, 'recording')} on the Watch list`,
      out.reminders && plural(out.reminders, 'reminder'),
      out.commercials && `commercial breaks for ${plural(out.commercials, 'recording')}`,
      out.history && `signal history for ${plural(out.history, 'recording')}`,
    ].filter(Boolean);
    await openModal(`
      <div class="dialog-body">
        <div class="dialog-title">Backup restored</div>
        <div class="dialog-text">Brought in: ${esc(done.join(', '))}.</div>
        ${(out.notes || []).map(n => `<div class="dialog-text" style="color:var(--warn)">${esc(n)}</div>`).join('')}
        <div class="dialog-text dim">Still to set up on this PC, if you used them: Plex (Settings → Plex), your Claude API key (Settings → Commercials &amp; dropouts), network access and its PIN (Settings → Desktop &amp; network).</div>
      </div>
      <div class="dialog-foot"><button class="btn btn-primary" data-action="modal-ok" data-autofocus>OK</button></div>`);
    location.reload();  // this browser's preferences, and every page, as restored
  });
  input.click();
}

// Settings → Plex: sign in, choose the server, and have Plex scan each new export (app/plex.py)
async function loadPlex(token) {
  let d;
  try { d = await api('/api/plex'); } catch (err) { d = { error: err.message }; }
  const el = $('#plexPanel');
  if (stale(token) || !el) return;
  const intro = 'Plex often doesn’t notice new files on a network drive by itself, so exports wait for its next scheduled scan. Connected, TabloView asks Plex to scan each export as soon as it’s saved.';
  let head, body;
  if (!d.signed_in) {
    head = `<h3>Plex <span class="set-pill">Not connected</span></h3><p>${intro}</p>`;
    body = `${setRow('Sign in to Plex', 'Opens Plex’s own page, where you approve TabloView. TabloView never sees your Plex password.',
        '<button class="btn btn-primary btn-sm" data-action="plex-signin">Sign in to Plex</button>')}
      ${d.error ? setNote(esc(d.error), true) : ''}`;
  } else if (!d.server) {
    const servers = d.servers || [];
    head = `<h3>Plex <span class="set-pill">Signed in</span></h3><p>Which Plex server should scan your exports?</p>`;
    body = `${d.error ? setNote(esc(d.error), true) : ''}
      ${servers.length ? setRow('Server', '', `<select class="select" id="plexServer">${servers.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.owned ? '' : ' (shared with you)'}</option>`).join('')}</select>
        <button class="btn btn-primary btn-sm" data-action="plex-server">Use this server</button>`) : setRow('No Plex servers on this account', '')}
      ${setRow('Plex account', '', '<button class="btn btn-sm btn-ghost" data-action="plex-signout">Sign out of Plex</button>')}`;
  } else {
    const lib = d.export_library;
    // The export folder is set in one place (Storage & exports); this only says which library it lands in
    const library = d.error ? `<span style="color:var(--warn)">${esc(d.error)}</span>`
      : lib ? `${esc(lib.title)} <span class="dim">(Plex sees it as ${esc(lib.path)})</span>`
      : '<span style="color:var(--warn)">None: this folder isn’t in any of this server’s libraries.</span> Add it to a TV Shows library in Plex, or choose a folder that’s in one.';
    head = `<h3>Plex <span class="set-pill ok">Connected</span></h3><p>${intro}</p>`;
    body = `<dl class="set-kv">
        <dt>Server</dt><dd>${esc(d.server.name)} <span class="dim">(${esc(d.server.uri)})</span></dd>
        <dt>Export folder</dt><dd>${esc(d.export_folder)} <span class="dim">· <a href="#/settings?tab=storage">change it in Storage &amp; exports</a></span></dd>
        <dt>Plex library</dt><dd>${library}</dd>
      </dl>
      ${setSwitch('Ask Plex to scan each new export', `Turn on <b>Sort into show and season folders</b> (<a href="#/settings?tab=storage">Storage &amp; exports</a>) so Plex recognizes each show.`, 'plex-scan', d.scan)}
      ${setSwitch('Carry over watched and resume point', 'Once Plex has a new export, it’s marked watched there if you watched the recording, or resumes where you stopped.', 'plex-copy-watched', d.copy_watched)}
      ${setSwitch('Fix exports Plex matches to the wrong show', `Matches it to the show it was recorded as, with show folders on, for a show whose folder holds nothing else.${d.show_folders ? '' : ' <span style="color:var(--warn)">Show folders are off, so this does nothing now.</span>'}`, 'plex-fix-match', d.fix_match)}
      ${setRow('Delete once in Plex', `Turn it on on a show’s page to have its recordings deleted from your Tablo once they’re in Plex.${d.archive_shows ? ` On for ${esc(plural(d.archive_shows, 'show'))}.` : ''}`)}
      ${setRow('Plex server', '', `<button class="btn btn-sm" data-action="plex-scan-now" ${lib ? '' : 'disabled'}>Scan now</button>
        <button class="btn btn-sm btn-ghost" data-action="plex-signout">Sign out of Plex</button>`)}`;
  }
  el.innerHTML = `<header class="set-card-head">${head}</header>${body}`;
  // Plex is set up on the computer running TabloView (its sign-in stays there)
  const info = state.settingsInfo || {};
  if (info.this_computer === false) {
    el.querySelectorAll('button, input, select').forEach(c => { c.disabled = true; });
    el.insertAdjacentHTML('beforeend', setNote(`Plex is set up on ${esc(info.pc_name || 'the computer running TabloView')}.`));
  }
}

async function plexSignin(btn) {
  // Opened right away: a window opened after waiting for TabloView would be blocked as a pop-up
  const win = window.open('about:blank', '_blank');
  btn.disabled = true;
  try {
    const pin = await api('/api/plex/signin', { method: 'POST' });
    if (win) win.location = pin.url; else window.open(pin.url, '_blank');
    toast('Approve TabloView on the Plex page that opened');
    const token = routeToken;
    for (let i = 0; i < 150 && !stale(token); i++) {  // up to 5 minutes
      await new Promise(r => setTimeout(r, 2000));
      const res = await api(`/api/plex/signin/${pin.id}`);
      if (res.done) {
        try { win && win.close(); } catch {}
        toast(res.error || 'Signed in to Plex', res.error ? 'error' : 'success');
        loadPlex(token);
        return;
      }
    }
    toast('Plex sign-in timed out. Try again.', 'error');
  } catch (err) {
    try { win && win.close(); } catch {}
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

// Settings → Desktop & network: how the Tablo and this PC are connected, and a test of the link
// between them (app/netcheck.py)
function networkPanel() {
  return setCard('Network', 'How your Tablo and this computer are connected.', `
      <dl class="set-kv" id="netStatus"><dt>Checking</dt><dd><span class="spinner"></span></dd></dl>
      ${setRow('Test connection', 'Reads part of a recording for about 10 seconds to see how fast video arrives.', '<button class="btn btn-sm" data-action="net-test">Test connection</button>')}
      <div id="netTest" class="set-sub"></div>`);
}

async function loadNetwork(token) {
  let d;
  try { d = await api('/api/network'); } catch (err) { if (!stale(token)) $('#netStatus').innerHTML = `<dt>Network</dt><dd>${esc(err.message)}</dd>`; return; }
  if (stale(token) || !$('#netStatus')) return;
  const t = d.tablo || {}, pc = d.pc || {};
  const kind = k => (k === 'wifi' ? 'Wi-Fi' : k === 'ethernet' ? 'Ethernet (wired)' : '');
  const wifi = pc.wifi;
  const signalWord = v => (v >= 80 ? 'excellent' : v >= 60 ? 'good' : v >= 40 ? 'fair' : 'weak');
  // A Tablo on Wi-Fi may report its own signal; show what it gives beyond the basics
  const tabloExtra = Object.entries(t).filter(([k]) => !['server_id', 'ip', 'connection', 'status'].includes(k))
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
  $('#netStatus').innerHTML = `
    <dt>Your Tablo</dt><dd>${t.connection ? `${esc(kind(t.connection) || t.connection)}, ${esc(t.status || '')}` : 'Not reported'}${t.ip ? ` · ${esc(t.ip)}` : ''}${tabloExtra ? ` · ${esc(tabloExtra)}` : ''}</dd>
    <dt>This computer</dt><dd>${pc.kind ? esc(kind(pc.kind)) : 'Connected'}${wifi && wifi.ssid ? ` to ${esc(wifi.ssid)}` : ''}${pc.ip ? ` · ${esc(pc.ip)}` : ''}</dd>
    ${wifi && wifi.signal != null ? `<dt>Wi-Fi signal</dt><dd>${wifi.signal}% (${signalWord(wifi.signal)})${wifi.band ? ` · ${esc(wifi.band)}` : ''}${wifi.receive_mbps ? ` · ${Math.round(wifi.receive_mbps)} Mb/s link` : ''}</dd>` : ''}
    ${pc.kind === 'ethernet' && pc.link_speed ? `<dt>Link speed</dt><dd>${esc(pc.link_speed)}</dd>` : ''}`;
}

// Network access: the address for away from home (Tailscale), and a warning when Windows Firewall
// keeps other devices out (a Store update brings a new firewall question; Cancel blocks TabloView)
async function loadLanAccess(token, info) {
  let d;
  try { d = await api('/api/network/access'); } catch { return; }
  const box = $('#lanAccess');
  if (stale(token) || !box) return;
  const port = (info.network_url || '').split(':').pop();
  const parts = [];
  const shut = (d.firewall || []).filter(n => n.state !== 'allowed');
  if (shut.length) {
    const which = shut.map(n => `${esc(n.network)} (${esc(n.category)} network)`).join(' and ');
    // A new router (a new internet provider) is a network Windows hasn't seen, and it calls it
    // Public: at home, saying so is the fix, rather than opening TabloView to every café's network
    const pub = shut.filter(n => n.category === 'Public');
    const home = pub.length ? `<p class="dim" style="margin-top:4px;font-size:12.5px">If you're at home (a new router makes Windows call your network Public): open <b>Settings → Network &amp; internet</b>, click ${pub.map(n => `<b>${esc(n.network)}</b>`).join(' or ')} (it may be under <b>Ethernet</b> or <b>Wi-Fi</b>), and set <b>Network profile type</b> to <b>Private network</b>. Then reload this page.</p>` : '';
    parts.push(`<p style="margin-top:12px;color:var(--warn);font-size:13px;font-weight:600">Windows Firewall is keeping other devices out on ${which}.</p>${home}
      <p class="dim" style="margin-top:4px;font-size:12.5px">${home ? 'Or let TabloView through the firewall' : 'To fix it'}: open <b>Windows Security → Firewall &amp; network protection → Allow an app through firewall</b>, click <b>Change settings</b>, and tick ${[...new Set(shut.map(n => n.category))].map(c => `<b>${esc(c)}</b>`).join(' and ')} next to every TabloView entry. Then reload this page.</p>`);
  }
  const ts = d.tailscale;
  if (ts && (ts.name || ts.ip)) {
    const url = `http://${ts.name || ts.ip}:${port}`;
    parts.push(`<p style="margin-top:12px">Away from home, with Tailscale: <b>${esc(url)}</b></p>
      <p class="dim" style="margin-top:4px;font-size:12.5px">On a phone or laptop signed in to the same Tailscale account.${ts.name && ts.ip ? ` If the name doesn't open, use <b>http://${esc(ts.ip)}:${esc(port)}</b>.` : ''}</p>`);
  }
  box.innerHTML = parts.join('');
}

// Other devices that used TabloView, and sign-ins and wrong PINs, so anything unexpected stands out
const LAN_EVENTS = { signed_in: 'Signed in', wrong_pin: 'Wrong PIN', locked_out: 'Locked out' };
async function loadLanActivity(token) {
  let a;
  try { a = await api('/api/lan/activity'); } catch { return; }
  const box = $('#lanActivity');
  if (stale(token) || !box) return;
  if (!a.devices.length && !a.events.length) { box.innerHTML = ''; return; }
  const when = t => `${fmt.ago(new Date(t * 1000).toISOString())}`;
  const full = t => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const showEvents = state.lanEventsOpen;
  box.innerHTML = `
    ${a.wrong_pins_today >= 3 ? `<p style="margin-top:12px;color:var(--warn);font-size:13px;font-weight:600">${a.wrong_pins_today} wrong PINs in the last day. If that wasn't you or someone you know, change the PIN.</p>` : ''}
    ${a.devices.length ? `<div style="margin-top:14px;font-weight:600">Devices using TabloView</div>
      <div class="lan-list">${a.devices.slice(0, 10).map(d => `
        <div class="lan-row"><span>${esc(d.device)}</span><span class="dim">${esc(d.address)}</span><span class="dim" title="${esc(full(d.last))}">${esc(when(d.last))}</span></div>`).join('')}</div>` : ''}
    ${a.events.length ? `<div class="panel-actions" style="margin-top:10px">
        <button class="btn btn-sm btn-ghost" data-action="lan-events">${showEvents ? 'Hide' : 'Show'} sign-ins (${a.events.length})</button>
        <button class="btn btn-sm btn-ghost" data-action="lan-activity-clear">Clear</button></div>
      ${showEvents ? `<div class="lan-list">${a.events.map(e => `
        <div class="lan-row"><span${e.what === 'signed_in' ? '' : ' style="color:var(--warn)"'}>${esc(LAN_EVENTS[e.what] || e.what)}${e.wait ? ` (${e.wait >= 120 ? `${Math.round(e.wait / 60)} min` : `${e.wait} s`})` : ''}</span><span>${esc(e.device)}</span><span class="dim">${esc(e.address)}</span><span class="dim">${esc(full(e.time))}</span></div>`).join('')}</div>` : ''}` : ''}
    <p class="dim" style="margin-top:8px;font-size:12.5px">Don't recognize a device? Change the PIN; that signs every device out.</p>`;
}

async function testNetwork(btn) {
  btn.disabled = true;
  const out = $('#netTest');
  out.innerHTML = '<span class="spinner"></span> Testing: reading part of a recording from your Tablo for about 10 seconds…';
  try {
    const r = await api('/api/network/test', { method: 'POST' });
    const lines = [];
    if (r.ping_ms != null) lines.push(`<b>Response time:</b> ${r.ping_ms} ms${r.ping_ms <= 30 ? ' (quick)' : r.ping_ms <= 100 ? ' (fine)' : ' (slow: video may take a while to start)'}${r.ping_lost ? `, ${r.ping_lost} of 5 checks got no answer` : ''}`);
    if (r.mb_per_s != null) {
      const times = r.mb_per_s / 2.5;
      const verdict = times >= 2 ? `about ${Math.floor(times)}× what an HD stream needs, so plenty`
        : times >= 1 ? 'just enough for one HD stream, with little to spare'
        : 'not enough for smooth HD: try a wired connection for the Tablo or this computer, or move closer to the router';
      lines.push(`<b>Video speed:</b> recordings arrive at ${r.mb_per_s} MB/s (${r.mbit_per_s} Mb/s), ${verdict}.`);
    } else {
      lines.push('No recordings to test the video speed with yet.');
    }
    if (r.busy) lines.push('<span class="dim">Something was playing from your Tablo during the test, so these numbers may be lower than usual.</span>');
    out.innerHTML = lines.map(l => `<div style="margin-top:4px">${l}</div>`).join('');
  } catch (err) {
    out.innerHTML = `<span style="color:var(--rec)">Couldn't test: ${esc(err.message)}</span>`;
  } finally {
    btn.disabled = false;
  }
}

// Which shows use the most space. The Tablo's per-recording sizes don't add up to the drive's usage
// figure, so each show gets its share of the drive's real usage, labelled as approximate.
function spaceByShowPanel(data, usedGb) {
  const shows = (data && data.shows || []).filter(s => s.bytes > 0);
  const total = data && data.total_bytes;
  if (!shows.length || !total) return '';
  const gb = bytes => (usedGb ? (bytes / total) * usedGb : bytes / 1024 ** 3);
  const top = shows[0].bytes;
  const rows = shows.map(s => `
    <div class="space-row">
      <button class="space-title" data-action="open-show" data-id="${esc(s.show_id)}" title="Open ${esc(s.title)}">${esc(s.title)}</button>
      <div class="space-bar" title="${Math.round((s.bytes / total) * 100)}% of recordings">
        <div class="space-fill" style="width:${(s.bytes / top) * 100}%"></div>
        <div class="space-watched" style="width:${(s.watched_bytes / top) * 100}%"></div>
      </div>
      <div class="space-amt">about ${fmt.size(gb(s.bytes))}<span class="dim"> · ${plural(s.count, 'recording')}</span></div>
      <div class="space-act">${s.watched_count
        ? `<button class="btn btn-sm btn-danger" data-action="space-delete-watched" data-id="${esc(s.show_id)}" data-title="${esc(s.title)}" data-count="${s.watched_count}" data-kept="${s.protected_watched}" data-size="${esc(fmt.size(gb(s.watched_bytes)))}">${icon('trash', 13)}Delete ${s.watched_count} watched · ${fmt.size(gb(s.watched_bytes))}</button>`
        : '<span class="dim">Nothing watched yet</span>'}</div>
    </div>`).join('');
  return `
    <section class="set-card">
      <header class="set-card-head"><h3>Space by show</h3><p>Biggest first. The orange part of each bar is recordings you’ve watched. Amounts are approximate.</p></header>
      <div class="set-body space-list">${rows}</div>
    </section>`;
}

async function deleteWatchedForShow(el) {
  const { id, title, count, kept, size } = el.dataset;
  const keptNote = Number(kept) ? ` ${plural(Number(kept), 'protected recording')} will be kept.` : '';
  const how = await askDelete({
    title: `Delete ${plural(Number(count), 'watched episode')}?`,
    single: `The watched episodes of “${title}” (about ${size}) will be permanently removed from your Tablo.${keptNote}`,
    subject: `The episodes of “${title}” you’ve watched`, them: true, extra: keptNote,
  });
  if (!how) return;
  try {
    const res = await api(`/api/shows/delete_watched?show_id=${encodeURIComponent(id)}${how === 'everyone' ? '&everyone=true' : ''}`, { method: 'POST' });
    deletedToast(res, res.deleted_count, 'watched episode');
    if (res.errors && res.errors.length) toast(`${res.errors.length} couldn't be deleted: ${res.errors[0]}`, 'error');
    state.shows = null;
    route();
  } catch (err) {
    toast(`Delete failed: ${err.message}`, 'error');
  }
}

// Docker builds TabloView from its folder on the server: there's no image to pull
const DOCKER_UPDATE_TEXT = 'To update, run these in TabloView’s folder on the server: git pull, then docker compose up -d --build (or unpack the new Linux download over the folder first, instead of git pull).';

// A Store copy: a version released that the Store doesn't offer yet (it waits for Microsoft's approval)
function storeWaitText(u) {
  return `TabloView ${u.published} is out (you have ${u.current}). The Microsoft Store offers it once Microsoft has approved it, usually within a day or two, and it may already be there: open the Store → Library → Get updates to check.`;
}

function updateStatusHtml() {
  const u = state.update;
  if (u && u.store) {
    if (u.update_available) return `<a href="${esc(u.download_url)}" style="color:var(--accent);font-weight:600">Version ${esc(u.latest)} is available in the Microsoft Store, open it</a>`;
    if (u.published) return `<span>${esc(storeWaitText(u))}</span> <button class="btn btn-sm btn-ghost" data-action="check-update">Check now</button> <a class="btn btn-sm btn-ghost" href="${esc(u.download_url)}">Open in the Store</a>`;
    return `Kept up to date by the Microsoft Store <button class="btn btn-sm btn-ghost" data-action="check-update">Check now</button> <a class="btn btn-sm btn-ghost" href="${esc(u.download_url)}">Open in the Store</a>`;
  }
  if (!u || !u.enabled) return '<span class="dim">Update checks aren’t set up for this copy</span>';
  const btn = ' <button class="btn btn-sm btn-ghost" data-action="check-update">Check now</button>';
  if (u.update_available && u.docker) {
    return `<span style="color:var(--accent);font-weight:600">Version ${esc(u.latest)} is available.</span> <span>${esc(DOCKER_UPDATE_TEXT)}</span>`;
  }
  if (u.update_available) {
    return `<a href="${esc(u.download_url || '#')}" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600">Version ${esc(u.latest)} is available, download</a>${u.notes ? `<div class="dim" style="font-size:12.5px;margin-top:4px">${esc(u.notes)}</div>` : ''}`;
  }
  if (u.error) return `<span style="color:var(--warn)">Couldn’t check right now</span>${btn}`;
  return `Up to date${btn}`;
}

// After a settings-triggered restart, wait until the server answers again
async function waitForServer(timeoutMs = 25000) {
  await new Promise(r => setTimeout(r, 1200));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { await api('/api/system/info'); return true; } catch { await new Promise(r => setTimeout(r, 700)); }
  }
  toast('TabloView is taking a while to restart. Try reloading the page.', 'error');
  return false;
}

// The summary goes on the clipboard and is shown too, so it can be read before it's pasted anywhere
async function copyDiagnostics() {
  const out = $('#inspectorOut');
  out.innerHTML = '<div class="loading-line"><span class="spinner"></span>Gathering…</div>';
  try {
    const { text } = await api('/api/system/diagnostics');
    out.innerHTML = `<pre class="code-block" style="max-height:360px;overflow:auto">${esc(text)}</pre>`;
    try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into your forum post or issue.', 'success'); }
    catch { toast('Select the text below and copy it', 'info'); }
  } catch (err) {
    out.innerHTML = `<pre class="code-block">Couldn't gather it: ${esc(err.message)}</pre>`;
  }
}

async function runInspector() {
  const out = $('#inspectorOut');
  out.innerHTML = '<div class="loading-line"><span class="spinner"></span>Probing your Tablo and the cloud guide…</div>';
  try {
    const data = await api('/api/debug/endpoints');
    out.innerHTML = `<pre class="code-block">${esc(JSON.stringify(data, null, 2))}</pre>`;
  } catch (err) {
    out.innerHTML = `<pre class="code-block">Inspector error: ${esc(err.message)}</pre>`;
  }
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------
// Picture shape, per channel: some diginets send 480i with the wrong shape (squeezed or stretched),
// or a 16:9 show boxed in black inside a 4:3 picture. 4:3 and 16:9 force that shape; Zoom enlarges
// the picture by a third, as a TV's Zoom does, cropping the black box. Kept in TabloView's settings so
// a TV's browser gets the same choice. Done by sizing the video element, so it costs no conversion.
const pictureShape = {
  SHAPES: ['auto', '4:3', '16:9', 'zoom'],  // in the menu's order
  NAMES: { auto: 'Auto', '4:3': '4:3', '16:9': '16:9', zoom: 'Zoom' },
  shapes: null,  // channel -> shape, from /api/settings

  async load() {
    if (this.shapes) return;
    try { this.shapes = (await api('/api/settings')).picture_shapes || {}; } catch { this.shapes = {}; }
    this.layoutAll();
  },

  of: key => (key && pictureShape.shapes && pictureShape.shapes[key]) || 'auto',

  // The picture you're looking at (with two channels, the one you're hearing)
  target() {
    if (dual.on && dual.active === 'second') return { video: $('#video2'), key: dual.s.channelId, name: dual.s.name };
    const s = state.stream;
    return { video: $('#video'), key: s.shapeKey, name: s.channelName || s.shapeName };
  },

  apply(video, key) {
    video.dataset.shapeKey = key || '';
    if (!this.observer && window.ResizeObserver) {
      // Full screen, the two-channel layouts and window resizes change the pane's size
      this.observer = new ResizeObserver(() => this.layoutAll());
      this.observer.observe($('#paneMain'));
      this.observer.observe($('#paneSecond'));
    }
    this.layout(video);
    this.render();
    this.load();
  },

  layoutAll() {
    this.layout($('#video'));
    this.layout($('#video2'));
    this.render();
  },

  layout(video) {
    const shape = this.of(video.dataset.shapeKey);
    const st = video.style;
    Object.assign(st, { position: '', left: '', top: '', width: '', height: '', objectFit: '', transform: '' });
    if (shape === 'zoom') { st.transform = 'scale(1.3333)'; return; }
    if (shape === 'auto') return;
    // Stretch the picture into the biggest box of that shape that fits the pane
    const pane = video.parentElement, W = pane.clientWidth, H = pane.clientHeight;
    if (!W || !H) return;
    const ratio = shape === '4:3' ? 4 / 3 : 16 / 9;
    let w = W, h = W / ratio;
    if (h > H) { h = H; w = H * ratio; }
    Object.assign(st, { position: 'absolute', left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`,
      width: `${w}px`, height: `${h}px`, objectFit: 'fill' });
  },

  render() {
    const btn = $('#pbShape');
    const { key } = this.target();
    const shape = this.of(key);
    btn.classList.toggle('hidden', !key);
    btn.classList.toggle('on', shape !== 'auto');
    btn.textContent = this.NAMES[shape];
    btn.title = shape === 'auto' ? 'Picture shape: as the channel sends it (A)' : `Picture shape: ${this.NAMES[shape]} for this channel (A)`;
  },

  async menu(anchor) {
    const { key } = this.target();
    if (!key) return;
    await this.load();
    const now = this.of(key);
    // Named by what you see, not the format: forcing a shape on a picture that was right distorts it,
    // and Zoom on an ordinary 4:3 show crops real picture off the top and bottom
    const labels = { auto: 'Auto: as the channel sends it', '4:3': '4:3: when people look too wide',
      '16:9': '16:9: when people look too thin', zoom: 'Zoom: black bars on all four sides (crops the edges)' };
    openMenu(anchor, [
      { heading: 'Picture shape for this channel' },
      ...this.SHAPES.map(shape => ({ label: labels[shape], checked: now === shape, run: () => this.set(shape) })),
    ]);
  },

  async set(shape) {
    const { video, key, name } = this.target();
    if (!key) return;
    if (shape === 'auto') delete this.shapes[key]; else this.shapes[key] = shape;
    this.layout(video);
    this.render();
    toast(shape === 'auto' ? `${name || 'This channel'}: picture as the channel sends it`
      : `${name || 'This channel'}: ${this.NAMES[shape]}, for this channel from now on`);
    try {
      this.shapes = (await api('/api/settings/picture_shape', { method: 'POST', body: JSON.stringify({ channel: key, shape }) })).picture_shapes;
    } catch (err) { toast(`Couldn't save it: ${err.message}`, 'error'); }
  },
};

// Broadcast captions moved up to `bottom` (% from the top), clear of the player's bar. Roll-up captions
// have two or three rows up at once, each its own cue (hls.js numbers them by row): they're kept a row
// apart in their order. Moved all to one spot, the line scrolling away showed through the new one
// (a forum report from the Google TV app, 2026-10-28)
// A broadcast can carry captions in two languages (CC1, and CC3: usually Spanish), and hls.js makes a
// track of each. Only one is shown: CC1, the main one (hls.js calls it 'en' whatever its language).
// Both shown were drawn over each other (a forum report, 2026-11-09: English and Spanish ghosting)
// Each stream adds tracks of its own (hls.js never reuses a captions track, and a video's tracks
// can't be removed): the newest is the one in use. The first, picked before, was an earlier stream's,
// so captions stopped after a jump past what's converted, a resume, or the next recording, until
// the page was reloaded (a forum user, NCIS: Origins, 2026-11-18)
function captionTrack(video) {
  const ts = [...video.textTracks].reverse();
  return ts.find(t => t.language === 'en') || ts[0] || null;
}

// Playback ended: empty every caption track and switch it off. The video is used again for the next
// show, and its old tracks (which can't be removed) kept their captions: a forum user saw the last
// show's BBC News lines drawn among the new show's (1.4.4). Before the stream is detached: emptied
// after, Chrome went on drawing the last lines it had shown, and each show added its own (1.4.5,
// three shows in a row on the PC)
function emptyTracks(video) {
  for (const t of video.textTracks) {
    if (t.mode === 'disabled') t.mode = 'hidden';  // (a switched-off track's cues can't be reached)
    for (const c of [...(t.cues || [])]) { try { t.removeCue(c); } catch { /* already gone */ } }
    t.mode = 'disabled';
  }
}

// A "break" this long is more likely the show taken for one (a forum user: almost 10 minutes of
// Survivor): it's marked, but not skipped on its own. Real breaks rarely run past 5 minutes
const LONG_BREAK = 7 * 60;

const SKIP_X = '<i class="skip-x" data-action="skip-break-hide" title="Hide this and keep watching">×</i>';

// Recordings' streams set aside after a jump (player.jumpTo): how many, and for how long
const PARKED_MAX = 3;
const PARKED_MS = 5 * 60000;
const stopSessionById = (id, keepalive = false) => id && fetch('/api/live/stop', { method: 'POST', headers: API_HEADERS, body: stopBody(id), keepalive }).catch(() => {});

const CAPTION_ROW = 5.5;
function stackCues(track, bottom) {
  const cues = [...(track.activeCues || [])];
  for (const c of cues) if (c.__row === undefined) c.__row = typeof c.line === 'number' ? c.line : 99;
  cues.sort((a, b) => b.__row - a.__row || b.startTime - a.startTime);
  let top = bottom;
  cues.forEach((c, i) => {
    if (i) top -= CAPTION_ROW * String(c.text || '').split('\n').length;
    if (c.line !== top || c.snapToLines) { c.snapToLines = false; c.line = top; }
  });
}

const player = {
  startGen: 0,  // each recording stream asked for; a later one overtakes an earlier one still starting
  el: () => $('#player'),
  video: () => $('#video'),
  // With two channels open, play/pause and picture-in-picture act on the one you're hearing
  activeVideo: () => (dual.on && dual.active === 'second' ? $('#video2') : $('#video')),
  setStatus(html) { $('#playerStatus').innerHTML = html; },

  open(title) {
    $('#playerTitle').textContent = title;
    $('#bufferSelect').value = String(state.bufferTarget);
    this.el().classList.remove('hidden');
    this.wake();
  },

  wake() {
    const el = this.el();
    el.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => el.classList.add('idle'), 2800);
  },

  // mode: undefined = ask if there's a resume point, 'resume', or 'start' (from the beginning)
  // mode may also be a number: start at that many seconds (used by the timeline to jump)
  // reuse: a stream set aside earlier that has `mode` (a point in the recording) converted (see jumpTo)
  async playEpisode(id, mode, reuse = null) {
    const ep = findEpisode(id);
    const resumable = ep && ep.status !== 'Watched' && (ep.position || 0) > 30;
    if (resumable && !mode) {
      mode = await chooseResume(ep);
      if (!mode) return;
    }
    const resuming = resumable && mode === 'resume';
    // From the beginning means where the show starts: the Tablo begins recording a few seconds early
    const start = typeof mode === 'number' ? Math.max(0, Math.floor(mode)) : (resuming ? ep.position : (ep && ep.program_start) || 0);
    const showTitle = ep ? ep.show_title || (state.show && state.show.title) || '' : '';
    const se = ep ? fmt.se(ep.season_number, ep.episode_number) : '';
    const title = ep ? [showTitle, se, episodeTitle(ep)].filter(Boolean).join(' · ') : 'Recording';

    const sameEpisode = state.stream.episodeId === id;
    if (!sameEpisode) this.dropParked();
    this.finishEpisode();
    this.stopStream();
    this.hideUpNext();
    this.clearMessage();
    Object.assign(state.stream, {
      recoveries: 0, stallSince: 0, stallShown: false,
      // Commercial breaks skipped so far stay skipped when the same recording restarts (seek, stall)
      breaks: sameEpisode ? state.stream.breaks : [], skippedBreaks: sameEpisode ? state.stream.skippedBreaks : new Set(),
      // Breaks and dropouts whose Skip button was put away (×): not offered again in this recording
      dismissed: sameEpisode && state.stream.dismissed ? state.stream.dismissed : new Set(),
      dropouts: sameEpisode ? state.stream.dropouts : [], skippedDropouts: sameEpisode ? state.stream.skippedDropouts : new Set(),
      episodeId: id, channelId: null, file: null, offset: reuse ? reuse.offset : start,
      // Until the new stream takes over the player, it still has the last show's place in it, which
      // drew the bar as if this one had been watched (start() clears this)
      loading: true,
      shapeKey: ep ? ep.channel_identifier || ep.channel_name || null : null, shapeName: ep ? ep.channel_name : '',
      // (a jump within a recording that isn't on this page keeps the length its first start learned:
      // skipping an opening break from Home emptied the bar and its marks)
      duration: (ep ? ep.length || ep.actual_duration || ep.duration || 0 : 0) || (sameEpisode ? state.stream.duration : 0),
      lastSaved: start, markedWatched: false,
      held: sameEpisode && typeof mode === 'number' ? !!state.stream.held : false,  // (a jump past what's converted)
      // The show itself ends here; the recording runs on a little past it
      programEnd: ep && ep.duration ? (ep.program_start || 0) + ep.duration : 0,
      nextEp: null, upNextOffered: false,
    });
    // Playing something other than the run's current recording ends the run
    const inRun = state.run && runEpisode() && runEpisode().id === id;
    if (state.run && !inRun) state.run = null;
    if (inRun) state.stream.nextEp = state.run.eps[state.run.index + 1] || null;
    else if (ep) this.findNext(ep).then(next => { if (state.stream.episodeId === id) state.stream.nextEp = next; });
    this.showTimeline(true);
    // A restart of the same recording (a jump past what's converted, a stall) keeps its breaks;
    // showTimeline(false) in finishEpisode cleared the marks, so draw them again
    if (sameEpisode) this.drawBreaks();
    else this.loadBreaks(id);
    this.open(title);
    this.setStatus(`<span class="wait">${reuse ? `Jumping to ${fmtClock(start)}…` : resuming ? `Resuming at ${fmtClock(start)}…` : 'Starting stream…'}</span>`);
    try {
      const gen = ++this.startGen;
      let res = null;
      if (reuse) {
        try {
          res = { ...await api('/api/episodes/stream/resume', { method: 'POST', body: JSON.stringify({ session_id: reuse.sessionId }) }),
            session_id: reuse.sessionId, captions: reuse.captions };
        } catch {  // gone (TabloView closed it): a new one there, as usual
          state.stream.offset = start;
        }
      }
      // A jump: the stream just set aside lends its session with the Tablo (asking again took about 2 s)
      const lender = sameEpisode && (state.stream.parked || []).slice(-1)[0];
      res = res || await api(`/api/episodes/${encodeURIComponent(id)}/watch?transcode=true&start=${start}&captions=${state.captions ? 1 : 0}${lender ? `&borrow=${lender.sessionId}` : ''}`, { method: 'POST' });
      // Overtaken by a newer start (quick jumps) or closed meanwhile: stop this one, or it runs on unused
      if (gen !== this.startGen || state.stream.episodeId !== id) {
        if (reuse && res.session_id === reuse.sessionId && state.stream.episodeId === id) this.park(res.session_id);
        else stopSessionById(res.session_id);
        return;
      }
      state.stream.sessionId = res.session_id;
      state.stream.captionsInVideo = res.captions !== false;
      // Its length as the Tablo has it now (a game recorded past the guide's end, Scandy 2026-12-05)
      // (and the break marks, which can't be placed without it: started from Home, the marks stayed
      // off the bar for the whole recording)
      if (res.length) { state.stream.duration = res.length; this.drawBreaks(); }
      // A recording still in progress starts at the Tablo's piece the point falls in, a few seconds
      // before it: the bar goes by where it really starts, and playing starts at the point
      if (!reuse && typeof res.start === 'number' && res.start <= start) state.stream.offset = res.start;
      if (!sameEpisode || !(state.stream.previewTimes || []).length) this.loadPreviews(id);
      // A jump within the recording starts on its first converted piece, as the TV's player does: the
      // conversion runs well ahead from there, and waiting for the buffer setting's 8 s added about
      // 2.5 s to each jump past what's converted (a forum user's skips over commercials)
      this.start(res.stream_url, start && (resuming || typeof mode === 'number') ? `Resumed at ${fmtClock(start)}` : 'Recording',
        start - state.stream.offset, sameEpisode && typeof mode === 'number' ? Math.min(state.bufferTarget, 3) : null);
      state.stream.progressTimer = setInterval(() => this.saveProgress(), 30000);
    } catch (err) {
      if (err.status === 410) {
        // Deleted from the Tablo by another app since the last sync: TabloView has taken it out of
        // the library, so show the page without it (and save no resume point for it)
        state.stream.markedWatched = true;
        this.close();
        toast(err.message, 'info');
        state.shows = null;
        route();
        return;
      }
      this.setStatus(`<span style="color:var(--rec)">Couldn't start playback: ${esc(err.message)}. Try “Open in VLC”.</span>`);
    }
  },

  // --- Player bar: whole-recording timeline, or the kept part of live TV, plus controls ---
  showTimeline(on) {
    const live = !!state.stream.channelId;
    $('#playerTimeline').classList.toggle('hidden', !on);
    $('#pbLive').classList.toggle('hidden', !live);
    $('#pbSpeed').disabled = live;  // live TV can't run faster than it's broadcast
    $('#pbChannels').classList.toggle('hidden', !live);
    if (!live) { $('#pbRecord').classList.add('hidden'); $('#pbRecord').dataset.key = ''; }
    $('#pbDual').classList.toggle('hidden', !on || dual.on || !!state.stream.file);
    $('#pbLayout').classList.toggle('hidden', !on || !dual.on);
    if (live || !on) { $('#tlBreaks').innerHTML = ''; $('#tlDropouts').innerHTML = ''; $('#skipBreak').classList.add('hidden'); }
    if (!live) this.toggleChannels(false);
    clearInterval(state.stream.timelineTimer);
    state.stream.timelineTimer = on ? setInterval(() => this.updateTimeline(), 500) : null;
    if (on) this.updateTimeline();
  },

  // Live antenna TV: Record the show on now, on the Tablo, without leaving the channel
  liveAiring() {
    const s = state.stream;
    if (!s.channelId || !state.epg) return null;
    const c = state.epg.channels.find(x => x.channel_id === s.channelId);
    const a = c && nowNext(c).now;
    if (!a) return null;
    // Streaming channels: recordable ones only, by the cloud guide's airing ID
    if (a.airing_id) return c.can_record ? { c, a } : null;
    // Placeholder entries (no guide data) have nothing on the Tablo to schedule
    return a.path && !a.path.startsWith('/channel/') && !a.path.startsWith('/cloud/') ? { c, a } : null;
  },

  updateRecordButton() {
    const btn = $('#pbRecord');
    const hit = this.liveAiring();
    const recording = hit && (hit.a.schedule_state === 'scheduled' || hit.a.recording_now || hit.a.recording);
    const key = hit ? `${hit.a.path}|${recording ? 1 : 0}` : '';
    if (btn.dataset.key === key) return;
    btn.dataset.key = key;
    btn.classList.toggle('hidden', !hit);
    btn.classList.toggle('on', !!recording);
    btn.disabled = !!recording;
    $('#pbRecordText').textContent = recording ? 'Recording' : 'Record';
    btn.title = !hit ? '' : recording ? `${hit.a.title} is recording on your Tablo`
      : `Record ${hit.a.title} on your Tablo, from now until it ends`;
  },

  async recordLive() {
    const hit = this.liveAiring();
    if (!hit) return;
    // Rewound: the Tablo can only record from now, but TabloView can keep what's in its buffer
    // from here and join it on once the recording is done (app/record_from_here.py)
    const w = this.liveWindow();
    const behind = w ? Math.max(0, w.end - this.video().currentTime) : 0;
    let fromHere = false;
    if (behind >= FROM_HERE_MIN && state.stream.sessionId) {
      const back = fmtMinutesBack(behind);
      const how = await openModal(`
        <div class="dialog-body">
          <div class="dialog-title">Record ${esc(hit.a.title)} from where you are?</div>
          <div class="dialog-text">Your Tablo can only record from now. TabloView can keep the ${esc(back)} you've gone back, and when the recording has finished, put both together in one MP4 in your export folder. The recording in your Library still starts from now.</div>
        </div>
        <div class="dialog-foot">
          <button class="btn" data-action="modal-cancel">Cancel</button>
          <button class="btn" data-action="modal-choice" data-value="now">From now</button>
          <button class="btn btn-primary" data-action="modal-choice" data-value="here" data-autofocus>From here (${esc(back)} back)</button>
        </div>`);
      if (!how) return;
      fromHere = how === 'here';
    }
    try {
      if (hit.a.airing_id) await api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: hit.a.airing_id, scheduled: true }) });
      else await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: hit.a.path, scheduled: true }) });
      hit.a.schedule_state = 'scheduled';
      state.upcoming = null;
      if (fromHere) {
        try {
          await keepFromHere(state.stream.sessionId, behind, hit);
          toast(`Recording ${hit.a.title} on your Tablo. When it's done, it'll be in your export folder from where you are, in one MP4.`, 'success');
        } catch (err) {
          toast(`Recording ${hit.a.title} from now, but the part you went back to couldn't be kept: ${err.message}`, 'error');
        }
      } else {
        toast(`Recording ${hit.a.title} on your Tablo from now until it ends. It'll be in your Library.`, 'success');
      }
    } catch (err) {
      toast(`Couldn't record it: ${err.message}`, 'error');
    }
    this.updateRecordButton();
  },

  // Live TV: the window kept for pause/rewind ([start, end] in video time)
  liveWindow() {
    const v = this.video();
    if (!v.seekable || !v.seekable.length) return null;
    return { start: v.seekable.start(0), end: v.seekable.end(v.seekable.length - 1) };
  },

  updateLiveTimeline() {
    this.updateRecordButton();
    const w = this.liveWindow();
    const v = this.video();
    if (!w || w.end <= w.start) {
      $('#tlNow').textContent = 'LIVE';
      $('#tlTotal').textContent = '';
      return;
    }
    const span = w.end - w.start;
    const behind = Math.max(0, w.end - v.currentTime);
    const atLive = behind < 12;
    $('#tlNow').textContent = atLive ? 'LIVE' : `−${fmtClock(behind)}`;
    $('#tlTotal').textContent = fmtClock(span);
    $('#tlTotal').title = 'How far back you can rewind';
    $('#tlPlayed').style.width = `${Math.min(100, ((v.currentTime - w.start) / span) * 100)}%`;
    $('#tlAvail').style.left = '0%';
    $('#tlAvail').style.width = '100%';
    const btn = $('#pbLive');
    btn.classList.toggle('at-live', atLive);
    btn.title = atLive ? 'You are watching live' : 'Jump to live';
  },

  // --- Controls (buttons and keyboard) ---
  togglePlay() {
    const v = this.activeVideo();
    if (v.paused) v.play().catch(() => {}); else v.pause();
  },

  skip(seconds) {
    const s = state.stream, v = this.video();
    if (s.channelId) {
      const w = this.liveWindow();
      if (w) v.currentTime = Math.max(w.start, Math.min(w.end - 2, v.currentTime + seconds));
    } else if (s.episodeId || s.file) {
      this.hold();
      this.seekTo(this.position() + seconds);
    }
    this.wake();
  },

  // Searching a recording (◀◀ ▶▶, arrow keys, a click on the timeline): the picture stays stopped
  // where you land, until Play (or Space). It used to play on at once, which some prefer: Settings →
  // Playback → Stop where I land when searching (a forum user, 2026-11-20)
  hold() {
    if (!state.stopAfterSearch) return;
    state.stream.held = true;
    this.video().pause();
  },

  goLive() {
    const w = this.liveWindow();
    if (w) this.video().currentTime = Math.max(w.start, w.end - 6);
    this.video().play().catch(() => {});
  },

  setSpeed(rate) {
    state.playbackRate = rate;
    $('#pbSpeed').value = String(rate);
    if (!state.stream.channelId) this.video().playbackRate = rate;
  },

  stepSpeed(dir) {
    const rates = [1, 1.1, 1.25, 1.5];
    const i = Math.max(0, rates.indexOf(state.playbackRate || 1));
    this.setSpeed(rates[Math.max(0, Math.min(rates.length - 1, i + dir))]);
    toast(`Speed ${state.playbackRate}×`);
  },

  toggleMute() {
    const v = this.video();
    v.muted = !v.muted;
  },

  setVolume(value) {
    const v = this.video();
    v.volume = Math.max(0, Math.min(1, value));
    v.muted = v.volume === 0;
    save('tablo_volume', String(v.volume));
  },

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else this.el().requestFullscreen().catch(() => {});
  },

  async togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await this.activeVideo().requestPictureInPicture();
    } catch { toast('Picture in picture isn’t available in this browser', 'error'); }
  },

  // Keep the play/mute buttons in step with the video
  syncButtons() {
    const v = this.video();
    // Volume and mute apply to both channels (which one you hear is chosen separately)
    const v2 = $('#video2');
    if (v2.volume !== v.volume) v2.volume = v.volume;
    if (v2.muted !== v.muted) v2.muted = v.muted;
    $('#pbPlay').innerHTML = icon(v.paused ? 'play' : 'pause', 22);
    $('#pbPlay').title = v.paused ? 'Play (Space)' : 'Pause (Space)';
    $('#pbMute').innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : 'volume', 18);
    $('#pbVolume').value = v.muted ? 0 : v.volume;
  },

  showHelp() {
    const keys = [['Space or K', 'Play / pause'], ['← or J', 'Back 10 seconds'], ['→ or L', 'Ahead 30 seconds'],
      ['W', 'What did they say? (back 10s + captions for 15s)'], ['B', 'Back to last channel (live TV)'],
      ['↑ ↓', 'Volume'], ['M', 'Mute'], ['F', 'Full screen'], ['P', 'Picture in picture'],
      ['&lt; &gt;', 'Slower / faster (recordings)'], ['Home', 'Back to live (live TV)'],
      ['Page Up / Down', 'Previous / next channel (live TV)'], ['S', 'Skip a commercial break'], ['U', 'Undo a skip: it was the show'], ['T', 'Captions on / off'], ['A', 'Picture shape for this channel'], ['2', 'Watch a live channel alongside'], ['Tab', 'Hear the other channel'], ['V', 'Layout of two channels'], ['C', 'Channel list (live TV)'], ['↑ ↓ / Page Up / Down', 'In the channel list: move through it (Enter picks)'], ['Esc', 'Close the player']];
    openModal(`<div class="dialog-body"><div class="dialog-title">Keyboard shortcuts</div>
      <div class="kbd-list">${keys.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('')}</div></div>
      <div class="dialog-foot"><button class="btn btn-primary" data-action="modal-ok" data-autofocus>Got it</button></div>`);
  },

  // --- Stall watchdog: playing, but the picture hasn't moved ---
  watchdog() {
    const s = state.stream, v = this.video();
    // A recording that "ended" well before its end had its stream cut off: treat it as stalled
    const endedEarly = v.ended && s.episodeId && s.duration && this.position() < s.duration - 90;
    if (!s.sessionId || (!endedEarly && (v.paused || v.seeking || v.ended))) { s.stallSince = 0; s.lastTime = v.currentTime; return; }
    if (v.currentTime !== s.lastTime) {
      s.lastTime = v.currentTime;
      if (s.stallSince) this.clearMessage();
      s.stallSince = 0;
      return;
    }
    s.stallSince = s.stallSince || Date.now();
    const secs = (Date.now() - s.stallSince) / 1000;
    if (secs > 5 && !s.stallShown) {
      s.stallShown = true;
      this.message('<span class="spinner"></span>Waiting for your Tablo…');
    }
    // TabloView restarts a stuck stream itself after 10 s (on the same Tablo session); give that time
    // to work before starting over (recordings) or asking to tune again (live TV)
    if (secs < (s.channelId ? 30 : 25)) return;
    s.stallSince = 0;
    s.stallShown = false;
    if (s.episodeId && (s.recoveries || 0) < 3) {
      // Recordings: start the stream again from the same point (doesn't use a tuner)
      const recoveries = (s.recoveries || 0) + 1;
      console.warn(`[Player] Stalled; restarting at ${this.position()} s (attempt ${recoveries})`);
      this.playEpisode(s.episodeId, this.position()).then(() => { state.stream.recoveries = recoveries; });
    } else if (s.channelId) {
      // Live TV: re-tuning could take another tuner, so ask rather than doing it automatically
      this.message(`Live TV stopped responding. <button class="btn btn-sm btn-primary" data-action="pb-retune">Tune again</button>`);
    } else if (s.file) {
      this.message(`This export stopped playing. <button class="btn btn-sm" data-action="close-player">Close</button>`);
    } else {
      this.message(`Your Tablo isn’t sending the recording. <button class="btn btn-sm" data-action="close-player">Close</button>`);
    }
  },

  message(html) {
    let el = $('#playerMsg');
    if (!el) {
      el = document.createElement('div');
      el.id = 'playerMsg';
      el.className = 'player-msg';
      this.el().appendChild(el);
    }
    el.innerHTML = html;
  },

  clearMessage() {
    const el = $('#playerMsg');
    if (el) el.remove();
  },

  // Seconds of the recording already converted and playable without restarting
  availableEnd() {
    const v = this.video();
    if (state.stream.loading) return state.stream.offset || 0;
    let end = 0;
    if (v.seekable && v.seekable.length) end = v.seekable.end(v.seekable.length - 1);
    if (v.buffered && v.buffered.length) end = Math.max(end, v.buffered.end(v.buffered.length - 1));
    return (state.stream.offset || 0) + (isFinite(end) ? end : 0);
  },

  // Timeline previews from the Tablo's own trick-play file (fetched in the background as playback starts)
  async loadPreviews(id) {
    if (state.stream.previewsFor !== id) state.stream.previewTimes = [];
    state.stream.previewsFor = id;
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, i ? 1500 : 500));
      if (state.stream.episodeId !== id) return;
      try {
        const res = await api(`/api/episodes/${encodeURIComponent(id)}/previews`);
        if (res.times && res.times.length) { state.stream.previewTimes = res.times; return; }
      } catch { /* try again */ }
    }
  },

  // The preview image for a time in the recording: the Tablo's (whole recording) or, without those,
  // the frames FFmpeg saves as it converts (only what's converted so far)
  previewUrl(t) {
    const s = state.stream;
    const times = s.previewTimes || [];
    if (times.length && s.previewsFor === s.episodeId) {
      let n = 0;
      while (n + 1 < times.length && times[n + 1] <= t) n++;
      return `/api/episodes/${encodeURIComponent(s.episodeId)}/previews/${n}`;
    }
    return s.sessionId ? `/api/transcoded/${s.sessionId}/p${String(Math.floor(t / 5)).padStart(5, '0')}.jpg` : '';
  },

  // --- Commercial breaks (found in the background for shows with "Skip commercials" on) ---
  async loadBreaks(id) {
    let res;
    try { res = await api(`/api/episodes/${encodeURIComponent(id)}/commercials`); } catch { return; }
    if (state.stream.episodeId !== id) return;
    state.stream.breaks = res.breaks || [];
    state.stream.autoSkip = !!res.auto_skip;
    state.stream.dropouts = res.dropouts || [];
    state.stream.autoSkipDropouts = !!res.auto_skip_dropouts;
    this.drawBreaks();
  },

  drawBreaks() {
    const s = state.stream, dur = s.duration;
    const mark = (list, title) => dur && s.episodeId ? (list || []).map(b =>
      `<span style="left:${(b.start / dur) * 100}%;width:${Math.max(0.25, ((b.end - b.start) / dur) * 100)}%" title="${title}"></span>`).join('') : '';
    $('#tlBreaks').innerHTML = mark(s.breaks, 'Commercial break');
    $('#tlDropouts').innerHTML = mark(s.dropouts, 'Signal dropout: the picture breaks up or freezes here');
  },

  // In a break: skip it (automatically if that's on, once per break) or offer a button.
  // Signal dropouts work the same way, with their own setting.
  checkBreak(pos) {
    const s = state.stream;
    const i = (s.breaks || []).findIndex(b => pos >= b.start && pos < b.end - 2);
    const btn = $('#skipBreak');
    if (i < 0) { this.checkDropout(pos); return; }
    const b = s.breaks[i];
    const long = b.end - b.start > LONG_BREAK;
    // (not while a jump starts its stream: the old picture plays on meanwhile, its time read against
    // the new start, and could seem to be in a break; skipping it started yet another stream)
    if (s.autoSkip && s.sessionId && !long && !this.video().paused && !s.skippedBreaks.has(i)) {
      s.skippedBreaks.add(i);
      btn.classList.add('hidden');
      // Undo (or U): it was the show. Back to where the skip started, and never skipped again
      s.undo = () => this.notABreak(b, pos);
      s.undoClose = actionToast(`Skipped a ${fmt.dur(b.end - b.start) || 'short'} commercial break`, 'Undo: it was the show', s.undo);
      setTimeout(() => { if (s.undo && state.stream === s) s.undo = null; }, 8000);
      this.seekTo(b.end);
      return;
    }
    if (s.dismissed && s.dismissed.has(`b${b.start}`)) { btn.classList.add('hidden'); return; }
    btn.dataset.end = b.end;
    btn.dataset.key = `b${b.start}`;
    btn.innerHTML = `Skip break ${icon('next', 16)}<span>${fmtClock(b.end - pos)}</span>${SKIP_X}`;
    btn.title = long ? `Found as a ${fmt.dur(b.end - b.start)} break: that's long for one, so it isn't skipped on its own` : '';
    btn.classList.remove('hidden');
  },

  checkDropout(pos) {
    const s = state.stream;
    const i = (s.dropouts || []).findIndex(d => pos >= d.start && pos < d.end - 0.5);
    const btn = $('#skipBreak');
    if (i < 0) { btn.classList.add('hidden'); return; }
    const d = s.dropouts[i];
    if (s.autoSkipDropouts && !this.video().paused && !s.skippedDropouts.has(i)) {
      s.skippedDropouts.add(i);
      btn.classList.add('hidden');
      toast(`Skipped ${fmt.dur(d.end - d.start) || 'a few seconds'} of signal dropout`);
      this.seekTo(d.end);
      return;
    }
    if (s.dismissed && s.dismissed.has(`d${d.start}`)) { btn.classList.add('hidden'); return; }
    btn.dataset.end = d.end;
    btn.dataset.key = `d${d.start}`;
    btn.innerHTML = `Skip dropout ${icon('next', 16)}<span>${fmtClock(d.end - pos)}</span>${SKIP_X}`;
    btn.classList.remove('hidden');
  },

  // The viewer says a skipped "break" was the show: back to where it was skipped, off the timeline, and
  // never skipped again in this recording (kept on this PC, whatever is found later)
  notABreak(b, from) {
    const s = state.stream;
    s.undo = null;
    if (s.undoClose) { s.undoClose(); s.undoClose = null; }
    api(`/api/episodes/${encodeURIComponent(s.episodeId)}/commercials/not_a_break`, { method: 'POST', body: JSON.stringify({ start: b.start, end: b.end }) })
      .then(() => toast('Got it: that part won’t be skipped again'))
      .catch(err => toast(`Couldn’t save that: ${err.message}`, 'error'));
    s.breaks = (s.breaks || []).filter(x => x !== b);
    s.skippedBreaks = new Set();
    this.drawBreaks();
    this.seekTo(b.start);  // where the show was cut off
  },

  // × on Skip break: put it away and keep watching (a wrongly found 10-minute "break" kept it up
  // the whole time)
  hideSkipBreak() {
    const btn = $('#skipBreak');
    if (!state.stream.dismissed) state.stream.dismissed = new Set();
    if (btn.dataset.key) state.stream.dismissed.add(btn.dataset.key);
    btn.classList.add('hidden');
  },

  skipBreak() {
    const end = parseFloat($('#skipBreak').dataset.end);
    $('#skipBreak').classList.add('hidden');
    if (end) this.seekTo(end);
  },

  updateTimeline() {
    const s = state.stream, dur = s.duration;
    if (s.channelId) return this.updateLiveTimeline();
    if (!dur || !(s.episodeId || s.file)) {
      // Its length isn't known yet (the Tablo says when the stream starts): an empty bar, not the last
      // show's, which made a new recording look watched until it started playing
      $('#tlPlayed').style.width = '0%';
      $('#tlAvail').style.width = '0%';
      $('#tlNow').textContent = '';
      $('#tlTotal').textContent = '';
      return;
    }
    const pct = x => `${Math.min(100, Math.max(0, (x / dur) * 100))}%`;
    const pos = this.position();
    $('#tlNow').textContent = fmtClock(pos);
    $('#tlTotal').textContent = fmtClock(dur);
    $('#tlPlayed').style.width = pct(pos);
    const avail = $('#tlAvail');
    avail.style.left = pct(s.offset || 0);
    avail.style.width = `calc(${pct(this.availableEnd())} - ${pct(s.offset || 0)})`;
    if (s.programEnd && pos >= s.programEnd) this.offerUpNext();
    this.checkBreak(pos);
  },

  // --- Up next: when a show ends, count down to the next unwatched episode of the same show ---
  async findNext(ep) {
    let list = state.show && state.show.id === ep.show_id ? state.episodes : null;
    if (!list) {
      try { list = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(ep.show_id)}`)).episodes || []; } catch { return null; }
    }
    state.stream.list = list;
    const i = list.findIndex(e => e.id === ep.id);
    return list.slice(i + 1).find(e => e.status !== 'Watched' && e.recording_state !== 'recording') || null;
  },

  offerUpNext() {
    const s = state.stream;
    if ((!state.autoplay && !state.run) || s.upNextOffered || !s.nextEp || !s.episodeId || (state.sleep && state.sleep.endOfShow)) return;
    s.upNextOffered = true;
    const n = s.nextEp;
    let left = 10;
    const thumb = imgUrl(n.snapshot_url || (state.show && (state.show.backdrop_url || state.show.cover_url)));
    const box = $('#upNext');
    box.innerHTML = `
      ${thumb ? `<img class="upnext-thumb" src="${esc(thumb)}" alt="">` : ''}
      <div class="upnext-body">
        <div class="upnext-label">Up next${state.run ? ` · ${state.run.index + 2} of ${state.run.eps.length}` : ''} · <span id="upNextCount">${left}</span>s</div>
        <div class="upnext-title">${esc([state.run ? n.show_title : '', fmt.se(n.season_number, n.episode_number), episodeTitle(n)].filter(Boolean).join(' · '))}</div>
        <div class="upnext-actions">
          <button class="btn btn-primary btn-sm" data-action="upnext-play">${icon('play', 13)}Play now</button>
          <button class="btn btn-sm" data-action="upnext-cancel">Cancel</button>
        </div>
      </div>`;
    box.classList.remove('hidden');
    s.upNextTimer = setInterval(() => {
      left -= 1;
      const c = $('#upNextCount');
      if (c) c.textContent = left;
      if (left <= 0) this.playNext();
    }, 1000);
  },

  playNext() {
    const n = state.stream.nextEp;
    this.hideUpNext();
    if (n && state.run) {
      this.runFinished();
      state.run.index += 1;
    }
    if (n) this.playEpisode(n.id, (n.position || 0) > 30 ? 'resume' : 'start');
  },

  // The run's current recording, if it was watched to the end (as for marking it Watched): it comes
  // off the Watch list and, with "watch and delete", is deleted (the server keeps protected ones).
  // Only on moving on or closing, so rewinding over the ending never loses it.
  runFinished() {
    const s = state.stream, ep = runEpisode();
    if (!ep || ep.id !== s.episodeId) return;
    this.saveProgress();
    if (!s.markedWatched) return;
    const name = [ep.show_title, fmt.se(ep.season_number, ep.episode_number)].filter(Boolean).join(' ');
    api(`/api/watchlist/${encodeURIComponent(ep.id)}/finished`, { method: 'POST', body: JSON.stringify({ delete: state.run.deleteAfter }) })
      .then(res => {
        if (res.deleted) {
          state.episodes = state.episodes.filter(e => e.id !== ep.id);
          state.shows = null;
          loadStorage();
          toast(res.hidden ? `Deleted ${name} for you` : `Deleted ${name} from your Tablo`, 'success');
        } else if (res.protected && state.run && state.run.deleteAfter) {
          toast(`Kept ${name}: it's protected on your Tablo`);
        } else if (res.error) {
          toast(`Couldn't delete ${name}: ${res.error}`, 'error');
        }
        loadWatchCount({ redraw: true });
      })
      .catch(() => {});
  },

  hideUpNext() {
    clearInterval(state.stream.upNextTimer);
    state.stream.upNextTimer = null;
    const box = $('#upNext');
    if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  },

  // Jump within what's converted; anywhere else restarts conversion at that point
  seekTo(target) {
    const s = state.stream;
    if (!s.episodeId && !s.file) return;
    target = Math.max(0, Math.min(target, (s.duration || target) - 5));
    if (target >= (s.offset || 0) && target <= this.availableEnd() - 3) {
      this.video().currentTime = target - (s.offset || 0);
      this.updateTimeline();
    } else if (s.file) {
      // An Original export converting: as far as it has got (it runs well ahead of playing)
      this.video().currentTime = Math.max(0, this.availableEnd() - 3);
      this.updateTimeline();
    } else {
      this.setStatus(`<span class="wait">Jumping to ${fmtClock(target)}…</span>`);
      this.jumpTo(target);
    }
  },

  // A jump past what's converted starts a stream there. The one playing is set aside, not stopped, and
  // a later jump into what it converted plays it again at once (as the TV's player, 1.4.6: a forum user
  // skipping past commercials got a new start at nearly every press)
  async jumpTo(target) {
    const s = state.stream, id = s.episodeId;
    const was = s.sessionId;
    if (was) {
      s.sessionId = null;
      await this.park(was);
      if (state.stream.episodeId !== id) return;  // (closed meanwhile)
    }
    const back = this.parkedAt(target);
    if (back) s.parked = s.parked.filter(p => p !== back);
    this.playEpisode(id, target, back);
  },

  async park(sessionId) {
    const s = state.stream;
    try {
      const p = await api('/api/episodes/stream/park', { method: 'POST', body: JSON.stringify({ session_id: sessionId }) });
      s.parked = [...(s.parked || []), { sessionId, offset: p.start, end: p.start + p.seconds, captions: p.captions, at: Date.now() }];
      while (s.parked.length > PARKED_MAX) stopSessionById(s.parked.shift().sessionId);
    } catch { stopSessionById(sessionId); }
  },

  // The stream set aside that has this point converted (and captions, if they're on); old ones stop
  parkedAt(time) {
    const s = state.stream, now = Date.now();
    for (const p of (s.parked || []).filter(x => now - x.at > PARKED_MS)) stopSessionById(p.sessionId);
    s.parked = (s.parked || []).filter(x => now - x.at <= PARKED_MS);
    return s.parked.find(p => time >= p.offset && time <= p.end - 3 && (!state.captions || p.captions !== false)) || null;
  },

  dropParked({ keepalive = false } = {}) {
    for (const p of state.stream.parked || []) stopSessionById(p.sessionId, keepalive);
    state.stream.parked = [];
  },

  // Position in the recording (the stream may have started at a resume point)
  position() {
    if (state.stream.loading) return Math.floor(state.stream.offset || 0);
    return Math.floor((state.stream.offset || 0) + (this.video().currentTime || 0));
  },

  // Save the resume point on the Tablo; near the end, mark the recording watched instead
  saveProgress({ final = false } = {}) {
    const s = state.stream;
    if (!s.episodeId || s.markedWatched) return;
    const pos = this.position();
    const nearEnd = s.duration && pos >= s.duration - Math.max(120, s.duration * 0.05);
    if (nearEnd) {
      s.markedWatched = true;
      sendProgress(s.episodeId, { watched: true }, final);
      return;
    }
    if (pos > 30 && Math.abs(pos - (s.lastSaved || 0)) >= 10) {
      s.lastSaved = pos;
      sendProgress(s.episodeId, { position: pos }, final);
    }
  },

  async watchLive(channelId, name, kind) {
    if (state.stream.channelId && state.stream.channelId !== channelId) {
      state.lastChannel = { channelId: state.stream.channelId, name: state.stream.channelName, kind: state.stream.channelKind };
    }
    this.finishEpisode();
    const stopping = this.stopStream();
    this.hideUpNext();
    this.clearMessage();
    Object.assign(state.stream, { channelId, channelName: name, channelKind: kind, episodeId: null, file: null,
                                  shapeKey: channelId, stallSince: 0, stallShown: false,
                                  held: false });  // (a recording left stopped on a spot: live TV starts as usual)
    this.showTimeline(true);
    this.open(`Live · ${name}`);
    this.setStatus(`<span class="wait">Tuning ${esc(name)}…</span>`);
    try {
      await stopping;  // the old channel's tuner goes back to the Tablo before this one asks for one
      const res = noteViewer(await api('/api/live/tune', { method: 'POST', body: JSON.stringify({ channel_id: channelId, transcode: true, kind, captions: state.captions }) }));
      state.stream.sessionId = res.session_id;
      state.stream.captionsInVideo = res.captions !== false;
      checkTuners();
      this.start(res.stream_url, 'Live');
      if (kind === 'ota') reception.start(res.session_id);  // (only antenna channels have a signal)
      dual.render();
    } catch (err) {
      if (err.status === 409) {
        this.setStatus('');
        this.message(`${esc(err.message)}
          <button class="btn btn-sm btn-primary" data-action="pb-retune">Try again</button>
          <button class="btn btn-sm" data-action="pb-recordings">Watch a recording</button>`);
      } else {
        this.setStatus(`<span style="color:var(--rec)">Couldn't tune this channel: ${esc(err.message)}</span>`);
      }
      checkTuners();
    }
  },

  // --- Live TV: channel list beside the picture, and channel up/down ---
  // The guide's data, loaded (or refreshed when it's about to run out) on demand
  async ensureEpg() {
    const end = state.epg ? new Date(state.epg.window_end).getTime() : 0;
    if (end - Date.now() > 30 * 60000) return;
    try { state.epg = await api(`/api/live/epg?hours=${EPG.HOURS}`); } catch { /* the list stays as it was */ }
  },

  // Surf within the Live TV page's current filter, unless the channel being watched isn't in it
  liveChannels() {
    const all = (state.epg && state.epg.channels) || [];
    const page = bigMore() && state.extraPage ? state.extraPage.rows.filter(c => !c.hidden) : [];
    if (page.some(c => c.channel_id === state.stream.channelId)) return page;
    const list = all.filter(epgFilter);
    return list.some(c => c.channel_id === state.stream.channelId) ? list : all;
  },

  // Picking a second channel: any channel, not only those of the list the first came from (a
  // playlist group's, say): favorites of every kind first, then that list, then the rest by kind
  pickSections() {
    const guide = (state.epg && state.epg.channels) || [];
    const all = guide.filter(c => !c.hidden);
    const seen = new Set([state.stream.channelId]);
    const take = list => list.filter(c => !seen.has(c.channel_id) && seen.add(c.channel_id));
    const mine = this.liveChannels();
    const cat = state.epgCategory;
    const named = [['favorites', 'Favorites'], ['extra', 'More'], ...EPG_CATS].find(([k]) => k === cat);
    const here = mine === guide ? 'All channels' : cat === 'extra' && state.epgGroup ? state.epgGroup : named ? named[1] : 'Channels';
    return [
      ['Favorites', take(all.filter(c => c.favorite))],
      [here, take(mine)],
      ['Antenna', take(all.filter(c => c.kind === 'ota'))],
      ['Streaming', take(all.filter(c => c.kind === 'fast'))],
      ['More', take(all.filter(c => c.kind === 'extra'))],
    ].filter(([, list]) => list.length);
  },

  async toggleChannels(show) {
    const panel = $('#chanPanel');
    show = show === undefined ? panel.classList.contains('hidden') : show;
    if (!show) dual.picking = false;
    clearInterval(this.chanTimer);
    this.el().classList.toggle('chan-open', show);
    if (!show) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    if (!state.epg) panel.innerHTML = '<div class="loading-line" style="padding:20px"><span class="spinner"></span>Loading channels…</div>';
    await this.ensureEpg();
    this.renderChannels();
    const cur = panel.querySelector('.current');
    if (cur) cur.scrollIntoView({ block: 'center' });
    this.chanTimer = setInterval(() => { this.ensureEpg().then(() => this.renderChannels()); }, 30000);
  },

  renderChannels() {
    const panel = $('#chanPanel');
    if (panel.classList.contains('hidden')) return;
    const sections = dual.picking ? this.pickSections() : [['', this.liveChannels()]];
    const now = Date.now();
    const scroll = panel.querySelector('.chan-list');
    const top = scroll ? scroll.scrollTop : null;
    const focused = document.activeElement && document.activeElement.closest('.chan-row');
    const focusedId = focused && panel.contains(focused) ? focused.dataset.id : null;
    // The surf buttons change the main channel: not while picking the second one
    const surfButtons = dual.picking ? '' : `
        <button class="pb-btn" data-action="pb-surf" data-dir="-1" title="Previous channel (Page Up)">${icon('up', 16)}</button>
        <button class="pb-btn" data-action="pb-surf" data-dir="1" title="Next channel (Page Down)">${icon('down', 16)}</button>`;
    panel.innerHTML = `<div class="chan-head">
        <span>${dual.picking ? 'Pick a second channel' : dual.on ? `Change ${esc(dual.active === 'second' ? dual.s.name : state.stream.channelName)}` : 'Channels'}</span>${surfButtons}
        <button class="pb-btn" data-action="pb-channels" title="Close (C)">${icon('x', 16)}</button>
      </div>
      <div class="chan-list">${sections.length ? sections.map(([label, list]) => (label ? `<div class="chan-sec">${esc(label)}</div>` : '') + list.map(c => {
        const { num, name } = channelName(c);
        const { now: on, next } = nowNext(c, now);
        const start = on ? new Date(on.air_datetime).getTime() : 0;
        const pct = on && on.duration ? Math.min(100, Math.round(((now - start) / (on.duration * 1000)) * 100)) : 0;
        return `<button class="chan-row ${c.channel_id === state.stream.channelId ? 'current' : ''}" data-action="pb-tune" data-id="${esc(c.channel_id)}" data-name="${esc(name)}" data-kind="${esc(c.kind)}">
          ${c.logo_url ? `<img class="chan-logo" src="${esc(c.logo_url)}" alt="" loading="lazy">` : `<span class="chan-logo chan-logo-text">${esc((c.call_sign || 'TV').slice(0, 6))}</span>`}
          <span class="chan-info">
            <span class="chan-name">${num ? `<b>${esc(num)}</b>` : ''}${esc(name)}</span>
            <span class="chan-now">${on ? esc(on.title) : '<span class="dim">No guide info</span>'}</span>
            ${on ? `<span class="chan-bar"><span style="width:${pct}%"></span></span>` : ''}
            ${next ? `<span class="chan-next">${esc(fmt.time(next.air_datetime))} ${esc(next.title)}</span>` : ''}
          </span>
        </button>`;
      }).join('')).join('') : '<div class="dim" style="padding:20px">No channels in the guide yet.</div>'}</div>`;
    hydrateIcons(panel);
    if (top !== null) panel.querySelector('.chan-list').scrollTop = top;
    if (focusedId) {
      const row = [...panel.querySelectorAll('.chan-row')].find(r => r.dataset.id === focusedId);
      if (row) row.focus({ preventScroll: true });
    }
  },

  // Keys while the channel list is open move through it (they'd otherwise change the channel or the
  // volume, and picking a second channel couldn't page through the list). True if the key was used.
  moveInChannels(key) {
    const rows = [...$$('#chanPanel .chan-row')];
    if (!rows.length) return false;
    const at = rows.indexOf(document.activeElement);
    if ((key === 'Enter' || key === ' ') && at >= 0) { rows[at].click(); return true; }
    const list = $('#chanPanel .chan-list');
    const page = Math.max(1, Math.floor(list.clientHeight / (rows[0].offsetHeight || 60)) - 1);
    const from = at >= 0 ? at : Math.max(0, rows.findIndex(r => r.classList.contains('current')));
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, PageDown: from + page, PageUp: from - page,
                 Home: 0, End: rows.length - 1 }[key];
    if (to === undefined) return false;
    // First press: start on the channel that's playing
    const target = rows[at >= 0 ? Math.max(0, Math.min(rows.length - 1, to)) : from];
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
    return true;
  },

  // Channel up/down: show where you're headed, and tune once the presses stop, so flipping past
  // channels doesn't tie up tuners (the Tablo holds a tuner for a while after each one)
  async surf(dir) {
    const s = state.stream;
    if (!s.channelId) return;
    await this.ensureEpg();
    const list = this.liveChannels();
    if (!list.length) return;
    const from = s.surfIndex ?? list.findIndex(c => c.channel_id === s.channelId);
    const idx = ((from < 0 ? 0 : from + dir) + list.length) % list.length;
    s.surfIndex = idx;
    const c = list[idx];
    const { num, name } = channelName(c);
    const on = nowNext(c).now;
    const osd = $('#chanOsd');
    osd.innerHTML = `<div><b>${esc(num)}</b> ${esc(name)}</div>${on ? `<span>${esc(on.title)}</span>` : ''}`;
    osd.classList.remove('hidden');
    clearTimeout(s.surfTimer);
    s.surfTimer = setTimeout(() => {
      s.surfIndex = null;
      osd.classList.add('hidden');
      if (c.channel_id !== s.channelId) this.tune(c.channel_id, name, c.kind);
    }, 900);
  },

  async tune(channelId, name, kind) {
    if (dual.picking) return dual.start(channelId, name, kind);
    if (dual.on && dual.active === 'second') return dual.retune(channelId, name, kind);
    if (channelId === state.stream.channelId) return;
    await watchLiveChecked(channelId, name, kind);
    this.renderChannels();
  },

  // --- Closed captions: the broadcast's own captions travel inside the converted video (FFmpeg keeps
  // them), and hls.js turns them into a text track; this only shows or hides it
  // Which caption tracks should show: in each picture only its chosen track, if its CC is on
  captionModes() {
    const tracks = [...[...this.video().textTracks].map(t => [t, 'main']), ...[...$('#video2').textTracks].map(t => [t, 'second'])];
    const shown = [captionTrack(this.video()), captionTrack($('#video2'))];
    // Each channel in split view has its own captions setting (the CC on its picture); the second
    // is on unless turned off, so a muted game can be followed. A forum user wanted them off: they
    // covered an NFL game's score
    return tracks.map(([t, pane]) => [t, !shown.includes(t) ? 'disabled' : (pane === 'main' ? state.captions : dual.on && state.captions2) ? 'showing' : 'hidden']);
  },

  // Only the chosen tracks may show. hls.js can turn one on by itself later (a second caption channel,
  // a track made again): two sets of captions were drawn over each other until CC was toggled (a
  // forum user's TV view, 1.4.4). Put right as soon as it happens, never a tug of war with hls.js
  keepOneTrack() {
    if (!this.captionModes().some(([t, mode]) => (t.mode === 'showing') !== (mode === 'showing'))) return;
    const now = Date.now();
    if (now - (this.fixedTracksAt || 0) < 300) return;
    this.fixedTracksAt = now;
    this.applyCaptions();
  },

  applyCaptions() {
    for (const [t, mode] of this.captionModes()) {
      t.mode = mode;
      if (!t.__raised) {
        // Broadcast captions sit on the bottom rows, under the player bar: lift them above it
        t.__raised = true;
        t.addEventListener('cuechange', () => stackCues(t, 78));
      }
    }
    // The player's CC (and T) is for the channel you're hearing
    const on = dual.on && dual.active === 'second' ? state.captions2 : state.captions;
    const b = $('#pbCC');
    b.classList.toggle('on', on);
    b.title = on ? 'Turn captions off (T)' : 'Captions (T)';
    for (const [id, paneOn] of [['#paneMain', state.captions], ['#paneSecond', state.captions2]]) {
      const pb = $(`${id} .pane-cc`);
      pb.classList.toggle('on', paneOn);
      pb.title = paneOn ? 'Turn captions off for this channel' : 'Captions for this channel';
    }
  },

  // Flip back to the previous live channel (B key)
  lastChannel() {
    const prev = state.lastChannel;
    if (!prev || prev.channelId === state.stream.channelId) { toast('No previous channel yet'); return; }
    this.watchLive(prev.channelId, prev.name, prev.kind);
  },

  // "What did they say?" (W key): jump back 10 s and turn captions on for 15 s if they were off
  whatDidTheySay() {
    this.skip(-10);
    const s = state.stream;
    if (state.captions || s.captionsInVideo === false) {
      toast('Back 10s');
      return;
    }
    clearTimeout(s.tempCcTimer);
    state.captions = true;
    this.applyCaptions();
    s.tempCcTimer = setTimeout(() => {
      s.tempCcTimer = null;
      if (state.stream === s) {
        state.captions = false;
        this.applyCaptions();
      }
    }, 15000);
    toast('Back 10s · captions on for 15s');
  },

  // pane: 'main' or 'second' (a picture's own CC in split view); none: the channel you're hearing
  toggleCaptions(pane) {
    if (state.stream.tempCcTimer) { clearTimeout(state.stream.tempCcTimer); state.stream.tempCcTimer = null; }
    if ((pane || (dual.on ? dual.active : 'main')) === 'second') {
      state.captions2 = !state.captions2;
      save('tablo_cc_second', state.captions2 ? '1' : '0');
      this.applyCaptions();
      toast(`Captions ${state.captions2 ? 'on' : 'off'} for ${dual.s.name || 'the second channel'}`);
      return;
    }
    state.captions = !state.captions;
    save('tablo_cc', state.captions ? '1' : '0');
    this.applyCaptions();
    const s = state.stream;
    if (state.captions && s.sessionId && s.captionsInVideo === false) {
      // This PC's graphics chip (AMD, Apple) drops captions: start again from here, converted on the
      // CPU with them (only this stream: the next one without captions is back on the chip).
      // Turning them off just hides them
      toast('Turning on captions…');
      this.video().pause();  // (it picks up from here, not from wherever it got to while restarting)
      if (s.episodeId) this.playEpisode(s.episodeId, this.position());
      else if (s.channelId) this.watchLive(s.channelId, s.channelName, s.channelKind);
      return;
    }
    toast(state.captions
      ? (this.video().textTracks.length ? 'Captions on' : 'Captions on: they appear as soon as the broadcast sends them')
      : 'Captions off');
  },

  // --- Sleep timer: stop after some minutes, or when the current show ends. Survives auto-play to the
  // next episode; cleared when the player closes. The last 15 seconds fade the sound out.
  sleepMenu(anchor) {
    const s = state.sleep;
    const set = (minutes, endOfShow = false) => () => this.setSleep(minutes, endOfShow);
    openMenu(anchor, [
      { heading: 'Sleep timer' },
      { label: 'Off', checked: !s, run: () => this.setSleep(null) },
      ...[15, 30, 60, 90].map(m => ({ label: `${m} minutes`, checked: !!(s && s.minutes === m), run: set(m) })),
      { label: 'End of this show', checked: !!(s && s.endOfShow), run: set(null, true) },
    ]);
  },

  // When the current show ends, in wall-clock time: recordings from the playback position,
  // live TV from the guide
  showEndsAt() {
    const st = state.stream;
    if (st.episodeId) {
      const end = st.programEnd || st.duration;
      return end ? Date.now() + Math.max(0, end - this.position()) * 1000 / (this.video().playbackRate || 1) : null;
    }
    const c = ((state.epg && state.epg.channels) || []).find(x => x.channel_id === st.channelId);
    const on = c && nowNext(c).now;
    return on ? new Date(on.air_datetime).getTime() + (on.duration || 0) * 1000 : null;
  },

  setSleep(minutes, endOfShow = false) {
    clearInterval(this.sleepTimer);
    this.video().volume = state.sleep ? state.sleep.volume : this.video().volume;
    state.sleep = null;
    if (minutes || endOfShow) {
      const until = endOfShow ? this.showEndsAt() : Date.now() + minutes * 60000;
      if (!until) { toast('The end of this show isn’t known; choose a number of minutes instead', 'error'); this.syncSleep(); return; }
      state.sleep = { minutes, endOfShow, until, volume: this.video().volume };
      this.sleepTimer = setInterval(() => this.sleepTick(), 1000);
      toast(endOfShow ? `Playback stops at the end of this show (${fmt.time(new Date(until).toISOString())})` : `Playback stops in ${minutes} minutes`);
    }
    this.syncSleep();
  },

  sleepTick() {
    const s = state.sleep;
    if (!s) return;
    // A recording's end moves when it's paused or skipped through
    if (s.endOfShow && state.stream.episodeId) s.until = this.showEndsAt() || s.until;
    const left = s.until - Date.now();
    const v = this.video();
    if (left <= 15000 && !v.paused) v.volume = s.volume * Math.max(0, left / 15000);
    if (left <= 0) {
      this.setSleep(null);
      this.close();
      toast('Sleep timer: playback stopped');
      return;
    }
    this.syncSleep();
  },

  syncSleep() {
    const b = $('#pbSleep');
    const s = state.sleep;
    const mins = s ? Math.max(1, Math.ceil((s.until - Date.now()) / 60000)) : 0;
    b.classList.toggle('on', !!s);
    $('#pbSleepLeft').textContent = s ? `${mins}m` : '';
    b.title = s ? `Sleep timer: stops in ${mins} minute${mins === 1 ? '' : 's'}` : 'Sleep timer';
  },

  // Pre-buffer to the target before playing, then report buffer health. at: seconds into the stream to
  // start from (a stream set aside, played again where a jump landed)
  start(url, label, at = null, startBuffer = null) {
    if (!hlsReady) { hlsLoaded.then(() => this.start(url, label, at, startBuffer)); return; }
    const video = this.video();
    const target = startBuffer || state.bufferTarget;
    this.teardown();
    state.stream.loading = false;  // (the old stream is gone: the player's place is this one's now)
    pictureShape.apply(video, state.stream.shapeKey);

    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true, lowLatencyMode: false, backBufferLength: 90,
        maxBufferLength: 60, maxMaxBufferLength: 180, maxBufferSize: 80 * 1000 * 1000,
        startFragPrefetch: true, maxBufferHole: 0.5, highBufferWatchdogPeriod: 2,
        // (0 too: jumping back to where a stream set aside began played from the end of what it had
        // converted, as no start point does for a stream still growing; live TV gives none)
        ...(at !== null ? { startPosition: Math.max(0, at) } : {}),
      });
      let started = false;
      const check = () => {
        let ahead = 0;
        for (let i = 0; i < video.buffered.length; i++) {
          const s = video.buffered.start(i), e = video.buffered.end(i);
          if (s <= video.currentTime && video.currentTime <= e) { ahead = Math.round(e - video.currentTime); break; }
          if (video.currentTime === 0) { ahead = Math.round(e); break; }
        }
        if (!started) {
          this.setStatus(`<span class="wait">Buffering ${ahead}s of ${target}s…</span>`);
          if (ahead >= target) { started = true; this.begin(); }
        } else {
          const cls = ahead >= 4 ? 'good' : 'wait';
          this.setStatus(state.stream.held ? `Paused at ${fmtClock(this.position())} · press Play to carry on`
            : `${label} · <span class="${cls}">${ahead}s buffered</span>`);
        }
      };
      hls.loadSource(url);
      hls.attachMedia(video);
      video.pause();
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        state.stream.timer = setInterval(check, 500);
        setTimeout(() => {
          if (!started && state.stream.hls === hls) { started = true; this.begin(); }
        }, 8000);
      });
      hls.on(Hls.Events.FRAG_BUFFERED, check);
      video.addEventListener('progress', check);
      state.stream.handler = check;
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else { hls.destroy(); this.setStatus('<span style="color:var(--rec)">Playback error. Try “Open in VLC”.</span>'); }
      });
      state.stream.hls = hls;
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      if (at !== null && at > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = at; }, { once: true });
      this.begin();
    } else {
      // e.g. Firefox on Fedora, which leaves out H.264 unless a codec package is added
      this.setStatus('');
      this.message(`This browser can't play TabloView's video (H.264). Try Chrome or Edge, or use
        <b>Open in VLC</b>. On Fedora, Firefox plays it once the full codecs are installed
        (<code>libavcodec-freeworld</code> from RPM Fusion; the Firefox Flatpak includes them).`);
    }
    state.stream.watchdogTimer = setInterval(() => this.watchdog(), 1000);
  },

  // Start playing, at the chosen speed for recordings (live TV always plays at 1x)
  begin() {
    const video = this.video();
    const rate = state.stream.channelId ? 1 : (state.playbackRate || 1);
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
    if (state.stream.held) { this.setStatus(`Paused at ${fmtClock(this.position())} · press Play to carry on`); return; }
    video.play().catch(() => {});
  },

  teardown() {
    const s = state.stream;
    if (s.watchdogTimer) { clearInterval(s.watchdogTimer); s.watchdogTimer = null; }
    if (s.timer) { clearInterval(s.timer); s.timer = null; }
    if (s.handler) { this.video().removeEventListener('progress', s.handler); s.handler = null; }
    emptyTracks(this.video());  // (first, while the video still has its stream: see emptyTracks)
    if (s.hls) { s.hls.destroy(); s.hls = null; }
  },

  // An export from the Downloads page (Scandy asked, 2026-12-11: Record from here's part from before
  // Record was pressed is only in the export). A Smaller one (H.264) plays from the file as it is; an
  // Original one (MPEG-2, Dolby Digital) is converted from the file, much faster than real time
  async playExport(jobId, filename) {
    this.finishEpisode();
    this.stopStream();
    this.dropParked();
    this.hideUpNext();
    this.clearMessage();
    if (state.run) state.run = null;
    if (dual.on) dual.stop();
    Object.assign(state.stream, {
      episodeId: null, channelId: null, file: jobId, fileUrl: `/downloads/${encodeURIComponent(filename)}`,
      offset: 0, duration: 0, shapeKey: null, recoveries: 0, stallSince: 0, stallShown: false, held: false, loading: false,
      breaks: [], skippedBreaks: new Set(), dismissed: new Set(), dropouts: [], skippedDropouts: new Set(),
      previewTimes: [], nextEp: null, programEnd: 0,
    });
    this.showTimeline(true);
    this.open(filename.replace(/\.mp4$/i, ''));
    this.setStatus('<span class="wait">Opening…</span>');
    try {
      const res = await api(`/api/exports/${encodeURIComponent(jobId)}/play`, { method: 'POST' });
      if (state.stream.file !== jobId) { if (res.session_id) stopSessionById(res.session_id); return; }
      state.stream.duration = res.length || 0;
      if (res.direct) {
        this.teardown();
        pictureShape.apply(this.video(), null);
        this.video().src = res.url;
        this.setStatus('Export');
        this.begin();
      } else {
        state.stream.sessionId = res.session_id;
        this.start(res.stream_url, 'Export');
      }
    } catch (err) {
      if (state.stream.file === jobId) this.setStatus(`<span style="color:var(--rec)">Couldn't play it: ${esc(err.message)}</span>`);
    }
  },

  // Tell the backend to kill the FFmpeg transcode (and free the tuner for live TV)
  // Resolves once the backend has the stop (callers that tune next wait for it)
  stopStream({ keepalive = false } = {}) {
    reception.stop();
    const id = state.stream.sessionId;
    if (!id) return Promise.resolve();
    state.stream.sessionId = null;
    return fetch('/api/live/stop', {
      method: 'POST', headers: API_HEADERS,
      body: stopBody(id), keepalive,
    }).catch(() => {});
  },

  // Save where the current recording got to before switching or closing
  finishEpisode() {
    if (state.stream.tempCcTimer) {
      clearTimeout(state.stream.tempCcTimer);
      state.stream.tempCcTimer = null;
      state.captions = store('tablo_cc', '0') === '1';
    }
    if (state.stream.episodeId) this.saveProgress({ final: true });
    clearInterval(state.stream.progressTimer);
    state.stream.progressTimer = null;
    this.showTimeline(false);
  },

  close() {
    const hadEpisode = !!state.stream.episodeId;
    if (state.run) {
      this.runFinished();
      state.run = null;
    }
    this.hideUpNext();
    this.clearMessage();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    this.finishEpisode();
    this.teardown();
    const video = this.video();
    video.pause();
    video.removeAttribute('src');
    video.load();
    this.el().classList.add('hidden');
    dual.stop();
    if (state.sleep) this.setSleep(null);
    this.toggleChannels(false);
    clearTimeout(state.stream.surfTimer);
    state.stream.surfIndex = null;
    $('#chanOsd').classList.add('hidden');
    this.stopStream();
    this.dropParked();
    if (state.stream.channelId) setTimeout(checkTuners, 1000);
    state.stream.channelId = null;
    state.stream.episodeId = null;
    state.stream.file = null;
    if (hadEpisode) rerenderAfterProgress();
  },

  openInVlc() {
    if (state.stream.channelId) openVlc(`/api/live/vlc/${encodeURIComponent(state.stream.channelId)}`);
    else if (state.stream.episodeId) openVlc(`/api/episodes/${encodeURIComponent(state.stream.episodeId)}/playlist.m3u`);
    else if (state.stream.fileUrl) window.open(state.stream.fileUrl, '_blank');
  },

  isOpen() { return !this.el().classList.contains('hidden'); },
};

function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Watch list, and runs: recordings played one after another (from the list, or ticked on a show page)
// ---------------------------------------------------------------------------
function runEpisode() {
  return state.run ? state.run.eps[state.run.index] : null;
}

// Watch and keep, or watch and delete? null if cancelled
function chooseRun(count) {
  return openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Watch ${count === 1 ? 'this recording' : `${count} recordings in a row`}</div>
      <div class="dialog-text">${count === 1 ? 'It plays' : 'They play one after another'}, picking up where you left off. With <b>Watch and delete</b>, each one is deleted from your Tablo once you’ve watched it to the end. Ones you stop partway, and protected recordings, are kept.</div>
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-danger" data-action="modal-value" data-value="delete">${icon('trash', 14)}Watch and delete</button>
      <button class="btn btn-primary" data-action="modal-value" data-value="keep" data-autofocus>${icon('play', 14)}Watch and keep</button>
    </div>`).then(v => (v === 'keep' || v === 'delete' ? v : null));
}

async function startRun(eps, fromList) {
  eps = eps.filter(e => e && e.recording_state !== 'recording');
  if (!eps.length) return;
  const how = await chooseRun(eps.length);
  if (!how) return;
  state.run = { eps, index: 0, deleteAfter: how === 'delete', fromList };
  const first = eps[0];
  player.playEpisode(first.id, first.status !== 'Watched' && (first.position || 0) > 30 ? 'resume' : 'start');
}

async function loadWatchCount({ redraw = false } = {}) {
  try {
    const { count } = await api('/api/watchlist');
    $('#navWatchCount').textContent = count || '';
    // A recording just finished in a run: show the list without it (once the player is closed)
    if (redraw && parseRoute().name === 'watchlist' && !player.isOpen()) route();
  } catch { /* not important */ }
}

async function addToWatchList(ids) {
  try {
    const res = await api('/api/watchlist', { method: 'POST', body: JSON.stringify({ episode_ids: ids }) });
    $('#navWatchCount').textContent = res.count || '';
    toast(res.added ? `Added ${plural(res.added, 'recording')} to your Watch list` : 'Already on your Watch list', 'success');
  } catch (err) {
    toast(`Couldn't add to the Watch list: ${err.message}`, 'error');
  }
}

async function saveWatchList(ids) {
  try {
    const res = await api('/api/watchlist', { method: 'PUT', body: JSON.stringify({ episode_ids: ids }) });
    $('#navWatchCount').textContent = res.count || '';
  } catch (err) {
    toast(`Couldn't change the Watch list: ${err.message}`, 'error');
  }
  route();
}

PAGES.watchlist = async (r, token) => {
  const { episodes } = await api('/api/watchlist');
  if (stale(token)) return;
  state.watchList = episodes;
  $('#navWatchCount').textContent = episodes.length || '';
  const total = episodes.reduce((n, e) => n + Math.max(0, recLength(e) - (e.status !== 'Watched' ? e.position || 0 : 0)), 0);
  const row = (ep, i) => {
    const partway = ep.status !== 'Watched' && (ep.position || 0) > 30;
    const thumb = imgUrl(ep.snapshot_url || ep.show_art);
    return `
      <div class="list-row watch-row clickable" data-action="watchlist-play-from" data-index="${i}" title="Play from here">
        <div class="watch-num">${i + 1}</div>
        ${thumb ? `<img class="thumb" src="${esc(thumb)}" alt="" loading="lazy">` : '<div class="thumb"></div>'}
        <div style="min-width:0">
          <div class="row-title">${ep.protected ? `<span class="ep-lock" title="Protected on your Tablo: never deleted by Watch and delete">${icon('lock', 13)}</span>` : ''}${esc(ep.show_title || '')}</div>
          <div class="row-sub">${esc([fmt.se(ep.season_number, ep.episode_number), episodeTitle(ep)].filter(Boolean).join(' · '))}</div>
        </div>
        <div class="row-sub">${partway ? `${esc(fmt.dur(recLength(ep) - ep.position))} left` : esc(fmt.dur(recLength(ep)))}</div>
        <div class="watch-acts">
          <button class="icon-btn" data-action="watchlist-move" data-index="${i}" data-dir="-1" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('up', 16)}</button>
          <button class="icon-btn" data-action="watchlist-move" data-index="${i}" data-dir="1" title="Move down" ${i === episodes.length - 1 ? 'disabled' : ''}>${icon('down', 16)}</button>
          <button class="icon-btn" data-action="watchlist-remove" data-index="${i}" title="Take off the list">${icon('x', 16)}</button>
        </div>
      </div>`;
  };
  paint(`<div class="page">
    <div class="page-head">
      <div><h1 class="page-title">Watch list</h1><div class="page-sub">${episodes.length ? `${plural(episodes.length, 'recording')} · about ${esc(fmt.dur(total))} to watch, one after another` : 'Recordings to watch one after another'}</div></div>
      ${episodes.length ? `<div class="page-head-actions">
        <button class="btn btn-ghost btn-sm" data-action="watchlist-clear">Clear list</button>
        <button class="btn btn-primary" data-action="watchlist-play">${icon('play', 15)}Play all</button>
      </div>` : ''}
    </div>
    ${episodes.length ? `<div class="list">${episodes.map(row).join('')}</div>
      <p class="dim" style="margin-top:12px;font-size:12.5px">Click a recording to start from there. Ones you watch to the end come off the list.</p>`
      : emptyState('Your Watch list is empty', 'On a show’s page, tick the episodes you want and choose Add to watch list. Add from as many shows as you like, then play them one after another.', '<a class="btn btn-primary" href="#/library">Go to the Library</a>')}
  </div>`);
};

function findEpisode(id) {
  return state.episodes.find(e => e.id === id) || (state.inProgress || []).find(e => e.id === id)
    || (state.stream.list || []).find(e => e.id === id) || ((state.run && state.run.eps) || []).find(e => e.id === id) || null;
}

function chooseResume(ep) {
  const left = fmt.dur(recLength(ep) - (ep.position || 0));
  return openModal(`
    <div class="dialog-body">
      <div class="dialog-title">${esc(episodeTitle(ep))}</div>
      <div class="dialog-text">You stopped at ${fmtClock(ep.position)}${left ? ` (${left} left)` : ''}.</div>
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-value" data-value="start">Start from beginning</button>
      <button class="btn btn-primary" data-action="modal-value" data-value="resume" data-autofocus>${icon('play', 14)}Resume from ${fmtClock(ep.position)}</button>
    </div>`);
}

// Save progress / watched on the Tablo and mirror it locally. keepalive lets it finish while closing.
function sendProgress(id, body, keepalive = false) {
  const url = body.watched !== undefined
    ? `/api/episodes/${encodeURIComponent(id)}/watched`
    : `/api/episodes/${encodeURIComponent(id)}/progress`;
  fetch(url, { method: 'POST', headers: API_HEADERS, body: JSON.stringify(body), keepalive })
    .then(r => { if (!r.ok) throw new Error(r.status); })
    .catch(err => console.warn('Saving progress failed:', err));
  applyProgressLocally(id, body);
}

function applyProgressLocally(id, body) {
  for (const list of [state.episodes, state.inProgress || []]) {
    const ep = list.find(e => e.id === id);
    if (!ep) continue;
    if (body.watched === true) { ep.status = 'Watched'; }
    if (body.watched === false) { ep.status = 'Unwatched'; ep.position = 0; }
    if (body.position !== undefined) { ep.position = body.position; ep.status = 'Unwatched'; }
  }
  if (state.show) {
    state.show.unwatched_count = state.episodes.filter(e => e.status !== 'Watched').length;
  }
  state.shows = null;
}

async function setWatched(id, watched) {
  try {
    const res = await api(`/api/episodes/${encodeURIComponent(id)}/watched`, { method: 'POST', body: JSON.stringify({ watched }) });
    applyProgressLocally(id, { watched });
    if (res.show) mergeShow(res.show);
    toast(watched ? 'Marked as watched' : 'Marked as unwatched', 'success');
    rerenderAfterProgress();
  } catch (err) {
    toast(`Couldn't update: ${err.message}`, 'error');
  }
}

async function markShowWatched(watched) {
  if (!state.show) return;
  try {
    const res = await api(`/api/shows/mark_watched?show_id=${encodeURIComponent(state.show.id)}&watched=${watched}`, { method: 'POST' });
    (res.changed_ids || []).forEach(id => applyProgressLocally(id, { watched }));
    if (res.show) mergeShow(res.show);
    toast(`${watched ? 'Marked' : 'Unmarked'} ${plural((res.changed_ids || []).length, 'episode')} as watched`, 'success');
    if (res.errors && res.errors.length) toast(`${res.errors.length} couldn't be updated: ${res.errors[0]}`, 'error');
    rerenderAfterProgress();
  } catch (err) {
    toast(`Couldn't update: ${err.message}`, 'error');
  }
}

function rerenderAfterProgress() {
  const name = parseRoute().name;
  if ((name === 'show' || name === 'series') && state.show) {
    const scroll = view().scrollTop;
    renderShowPage();
    view().scrollTop = scroll;
  } else if (name === 'home') {
    refreshCurrentPageQuietly();
  } else if (name === 'watchlist') {
    route();
  }
}

// Antenna channels use a tuner the Tablo keeps for a while after you stop watching. Before tuning,
// warn if that would leave too few tuners for recordings starting soon (or none are free).
async function watchLiveChecked(channelId, name, kind) {
  if (await tunerOk(kind, name)) player.watchLive(channelId, name, kind);
}

// Before taking an antenna tuner: warn if that would leave too few for recordings about to start
async function tunerOk(kind, name) {
  if (kind === 'ota') {
    let c = null;
    try { c = await api('/api/live/tune_check'); } catch { /* don't block watching on a failed check */ }
    if (c && (c.warn || c.no_free_tuner)) {
      // Every tuner watching or recording: the Tablo doesn't refuse, it stops someone's live TV to
      // make room (never a recording, in testing). Only with all of them recording may it fail
      // (issue #6; tuners idle after live TV closed count as free)
      if (c.no_free_tuner) {
        const text = c.all_recording
          ? `All ${c.total} antenna tuners are recording, so tuning ${name} may not work until one finishes.`
          : `All ${c.total} antenna tuners are in use${c.recording ? ` (${plural(c.recording, 'recording')})` : ''}. To tune ${name}, your Tablo will stop someone's live TV, in TabloView or another app. Recordings carry on.`;
        return confirmDialog({ title: c.all_recording ? 'All tuners are recording' : 'All tuners are in use', text, confirm: 'Watch anyway', danger: true });
      }
      const first = c.recordings_soon[0];
      const others = c.recordings_soon.length - 1;
      const text = `${first.title}${others > 0 ? ` and ${plural(others, 'other recording')}` : ''} will start recording at ${fmt.time(first.start)}. ` +
        `Watching ${name} now would leave ${plural(c.free_after_tuning, 'free tuner')}, so ${others > 0 ? 'some recordings' : 'the recording'} could fail.`;
      return confirmDialog({ title: 'Not enough tuners', text, confirm: 'Watch anyway', danger: true });
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Picture quality meter (live antenna channels). The Tablo doesn't report signal strength, so this
// is the share of the picture arriving intact, worked out from what FFmpeg throws away
// (app/reception.py): a badge with bars beside the channel name, and a 5-minute graph on click.
// ---------------------------------------------------------------------------
const reception = {
  sessionId: null, timer: null, data: null,
  LABELS: { clean: 'Clean', minor: 'Minor glitches', breaking: 'Breaking up', losing: 'Losing signal',
            no_signal: 'No signal', starting: 'Measuring' },

  start(sessionId) {
    this.stop();
    this.sessionId = sessionId;
    this.render();
    this.timer = setInterval(() => this.poll(), 2000);
    this.poll();
  },

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.sessionId = null;
    this.data = null;
    $('#reception').classList.add('hidden');
    $('#receptionPanel').classList.add('hidden');
  },

  async poll() {
    const id = this.sessionId;
    if (!id) return;
    let d = null;
    try { d = await api(`/api/live/reception/${id}`); } catch { return; }
    if (id !== this.sessionId) return;  // changed channel meanwhile
    if (!d.available) { this.stop(); return; }
    this.data = d;
    this.render();
  },

  bars(score) {
    if (score == null) return 0;
    return score >= 99 ? 5 : score >= 90 ? 4 : score >= 70 ? 3 : score >= 50 ? 2 : score > 0 ? 1 : 0;
  },

  render() {
    const el = $('#reception');
    const d = this.data || { state: 'starting', score: null };
    const on = this.bars(d.score);
    const text = d.state === 'no_signal' ? 'No signal' : d.score == null ? 'Signal …' : `Signal ${d.score}%`;
    el.className = `reception q-${d.state}`;
    el.title = `${this.LABELS[d.state]}: picture quality from your antenna (click for the last 5 minutes)`;
    el.innerHTML = `<span class="bars">${[1, 2, 3, 4, 5].map(n => `<i class="${n <= on ? 'on' : ''}"></i>`).join('')}</span>${esc(text)}`;
    if (!$('#receptionPanel').classList.contains('hidden')) this.renderPanel();
  },

  toggle() {
    const panel = $('#receptionPanel');
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden')) this.renderPanel();
  },

  renderPanel() {
    const d = this.data || { history: [], state: 'starting', score: null };
    const W = 360, H = 96, SPAN = 300;
    const x = ago => W * (1 + ago / SPAN), y = s => H - 4 - (H - 8) * s / 100;
    const pts = d.history.map(([ago, s]) => `${x(ago).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
    const color = { clean: 'var(--ok)', minor: '#b5d334', breaking: 'var(--warn)', losing: 'var(--rec)', no_signal: 'var(--rec)' }[d.state] || 'var(--text-2)';
    const worst = d.worst ? `Worst: ${d.worst.score}% ${fmtAgo(d.worst.seconds_ago)}` : 'No glitches in the last 5 minutes';
    const drops = d.dropouts ? ` · ${plural(d.dropouts, 'dropout')}` : '';
    $('#receptionPanel').innerHTML = `
      <div class="rp-head"><span>Signal quality</span><span class="dim">${esc(state.stream.channelName || '')}</span>
        <span style="color:${color}">${d.state === 'no_signal' ? 'No signal' : d.score == null ? '…' : `now ${d.score}%`}</span></div>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line x1="0" x2="${W}" y1="${y(100)}" y2="${y(100)}" stroke="rgba(255,255,255,0.12)"/>
        <line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4"/>
        ${pts ? `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>` : ''}
      </svg>
      <div class="rp-axis"><span>5 min ago</span><span>now</span></div>
      <div class="rp-foot">${d.history.length ? esc(worst + drops) : 'Measuring…'}</div>
      <div class="rp-note">How much of the picture is arriving intact from your antenna, updated every second. Handy while aiming an antenna. (The Tablo doesn't report signal strength itself.)</div>`;
  },
};

function fmtAgo(seconds) {
  if (seconds < 60) return `${seconds} s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}

// ---------------------------------------------------------------------------
// Two channels at once (live TV). The player keeps running the first channel (timeline, pause,
// rewind); this runs the second in #video2. Both go through Web Audio: a gain per channel picks the
// one you hear (a muted element would also be silent to the level meter), and an analyser per
// channel notices when the one you aren't hearing suddenly gets loud.
// ---------------------------------------------------------------------------
const dual = {
  on: false, picking: false, active: 'main', layout: 'side', s: {},
  LAYOUTS: ['side', 'pip', 'full'],
  LAYOUT_NAMES: { side: 'Side by side', pip: 'Big and small', full: 'Full screen (Tab flips)' },

  // "+ Second channel": pick one from the channel list
  async add() {
    if (this.on || !(state.stream.channelId || state.stream.episodeId)) return;
    this.picking = true;
    await player.toggleChannels(true);
  },

  async start(channelId, name, kind) {
    this.picking = false;
    player.toggleChannels(false);
    if (channelId === state.stream.channelId) { toast('That channel is already playing'); return; }
    if (!await tunerOk(kind, name)) return;
    this.ensureAudio();
    if (!await this.load(channelId, name, kind)) return;
    this.on = true;
    this.active = 'main';
    player.el().classList.add('dual');
    $('#paneSecond').classList.remove('hidden');
    this.setLayout(this.layout);
    player.showTimeline(true);
    this.applySound();
    this.startMeter();
    checkTuners();
  },

  async load(channelId, name, kind) {
    const v = $('#video2');
    this.teardown();
    try {
      // (always with captions, so its CC can turn them on and off without starting it again)
      const res = noteViewer(await api('/api/live/tune', { method: 'POST', body: JSON.stringify({ channel_id: channelId, transcode: true, kind, captions: true }) }));
      this.s = { channelId, name, kind, sessionId: res.session_id, url: res.stream_url };
      pictureShape.apply(v, channelId);
    } catch (err) {
      toast(`Couldn't tune ${name}: ${err.message}`, 'error');
      return false;
    }
    await hlsLoaded;
    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, backBufferLength: 30, maxBufferLength: 30 });
      hls.loadSource(this.s.url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      });
      this.hls = hls;
    } else {
      v.src = this.s.url;
      v.play().catch(() => {});
    }
    v.volume = player.video().volume;
    v.muted = player.video().muted;
    this.render();
    return true;
  },

  // Change the second channel (from the channel list while you're hearing it)
  async retune(channelId, name, kind) {
    if (channelId === this.s.channelId || channelId === state.stream.channelId) return;
    if (!await tunerOk(kind, name)) return;
    this.stopSession();
    await this.load(channelId, name, kind);
    this.applySound();
    checkTuners();
  },

  teardown() {
    const v = $('#video2');
    emptyTracks(v);  // (first, while the video still has its stream: see emptyTracks)
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    v.pause();
    v.removeAttribute('src');
    v.load();
  },

  stopSession(keepalive = false) {
    if (this.s.sessionId) {
      fetch('/api/live/stop', { method: 'POST', headers: API_HEADERS, body: stopBody(this.s.sessionId), keepalive }).catch(() => {});
    }
    this.s = {};
  },

  // Back to one channel (the second one's tuner is freed)
  stop() {
    this.picking = false;
    if (!this.on) return;
    this.on = false;
    this.stopSession();
    this.teardown();
    this.end();
  },

  end() {
    this.on = false;
    this.active = 'main';
    clearInterval(this.meterTimer);
    const p = player.el();
    p.classList.remove('dual', 'dual-side', 'dual-pip', 'dual-full');
    $('#paneSecond').classList.add('hidden');
    $('#paneMain').classList.add('active');
    $('#paneSecond').classList.remove('active', 'buzz');
    this.applySound();
    player.applyCaptions();
    pictureShape.render();
    if (player.isOpen()) player.showTimeline(true);
    setTimeout(checkTuners, 1000);
  },

  // The × on a picture: closing the first channel keeps the second playing as the only one
  close(pane) {
    if (!this.on) return;
    if (pane === 'second') { this.stop(); return; }
    const s = this.s;
    player.finishEpisode();  // a recording: keep where you got to
    player.stopStream();
    player.teardown();
    this.teardown();
    this.s = {};
    Object.assign(state.stream, { episodeId: null, file: null, channelId: s.channelId, channelName: s.name, channelKind: s.kind, sessionId: s.sessionId, shapeKey: s.channelId });
    $('#playerTitle').textContent = `Live · ${s.name}`;
    this.end();
    player.start(s.url, 'Live');
  },

  swap() {
    if (!this.on) return;
    this.active = this.active === 'main' ? 'second' : 'main';
    this.applySound();
    pictureShape.render();
    player.renderChannels();
  },

  paneClick(pane) {
    if (this.active !== pane) this.swap();
    else player.togglePlay();
  },

  setLayout(layout) {
    this.layout = layout;
    const p = player.el();
    p.classList.remove('dual-side', 'dual-pip', 'dual-full');
    if (this.on) p.classList.add(`dual-${layout}`);
  },

  cycleLayout() {
    if (!this.on) return;
    this.setLayout(this.LAYOUTS[(this.LAYOUTS.indexOf(this.layout) + 1) % this.LAYOUTS.length]);
    toast(this.LAYOUT_NAMES[this.layout]);
  },

  // Labels: channel name, and a speaker on the one you're hearing
  render() {
    const label = (el, name, on) => { el.innerHTML = `${on ? icon('volume', 14) : ''}<span>${esc(name || '')}</span>`; };
    label($('#labelMain'), state.stream.channelId ? state.stream.channelName : $('#playerTitle').textContent, this.active === 'main');
    label($('#labelSecond'), this.s.name, this.active === 'second');
  },

  ensureAudio() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx.resume().catch(() => {});
    for (const v of [$('#video'), $('#video2')]) {
      if (v.__audio) continue;
      const src = this.ctx.createMediaElementSource(v);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 2048;
      const gain = this.ctx.createGain();
      src.connect(analyser);
      src.connect(gain).connect(this.ctx.destination);
      v.__audio = { analyser, gain, samples: new Float32Array(2048) };
    }
  },

  applySound() {
    const main = $('#video').__audio, second = $('#video2').__audio;
    if (main) main.gain.gain.value = !this.on || this.active === 'main' ? 1 : 0;
    if (second) second.gain.gain.value = this.on && this.active === 'second' ? 1 : 0;
    $('#paneMain').classList.toggle('active', !this.on || this.active === 'main');
    $('#paneSecond').classList.toggle('active', this.on && this.active === 'second');
    player.applyCaptions();
    this.render();
  },

  // "Something's happening": the channel you aren't hearing gets much louder than it has been
  startMeter() {
    clearInterval(this.meterTimer);
    this.level = { fast: 0, slow: 0, ticks: 0, quietUntil: 0 };
    this.meterTimer = setInterval(() => this.meter(), 200);
  },

  meter() {
    const silent = this.active === 'main' ? $('#video2') : $('#video');
    const a = silent.__audio;
    if (!this.on || !a || silent.paused) return;
    a.analyser.getFloatTimeDomainData(a.samples);
    let sum = 0;
    for (const x of a.samples) sum += x * x;
    const rms = Math.sqrt(sum / a.samples.length);
    const L = this.level;
    L.fast = L.fast * 0.7 + rms * 0.3;
    L.ticks++;
    const loud = L.ticks > 50 && L.fast > Math.max(0.02, L.slow * 2.2);
    if (loud && Date.now() > L.quietUntil) {
      L.quietUntil = Date.now() + 30000;
      const pane = this.active === 'main' ? $('#paneSecond') : $('#paneMain');
      pane.classList.remove('buzz');
      void pane.offsetWidth;
      pane.classList.add('buzz');
      const label = pane.querySelector('.pane-label span');
      const was = label.textContent;
      label.textContent = `${was} · Something’s happening`;
      setTimeout(() => { pane.classList.remove('buzz'); this.render(); }, 6000);
    }
    if (!loud) L.slow = L.ticks < 25 ? (L.slow + rms) / 2 : L.slow * 0.99 + rms * 0.01;
  },
};

function openVlc(url) {
  window.location.href = url;
  toast('Downloaded a .m3u playlist. Open it with VLC to play.');
}

// ---------------------------------------------------------------------------
// Global search
// ---------------------------------------------------------------------------
function hideSearch() {
  const box = $('#searchResults');
  if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
}

const runSearch = debounce(async q => {
  const box = $('#searchResults');
  q = q.trim();
  if (!q) { hideSearch(); return; }
  const shows = await loadShows().catch(() => []);
  const lib = shows.filter(s => s.title.toLowerCase().includes(q.toLowerCase())).slice(0, 5);
  let guide = [];
  try {
    guide = cacheGuide((await api(`/api/guide/shows?search=${encodeURIComponent(q)}&sort=soonest&limit=6`)).shows);
  } catch { /* library results still useful */ }
  if ($('#globalSearch').value.trim() !== q) return;

  const thumb = url => imgUrl(url) ? `<img src="${esc(imgUrl(url))}" alt="" loading="lazy">` : '<div class="thumb-fallback"></div>';
  let html = '';
  if (lib.length) {
    html += '<div class="search-group-label">Your recordings</div>' + lib.map(s => `
      <div class="search-item" data-action="open-show" data-id="${esc(s.id)}">${thumb(s.cover_url)}
        <div><div class="search-item-title">${esc(s.title)}</div><div class="search-item-sub">${plural(s.episode_count, 'episode')}${s.unwatched_count ? ` · ${s.unwatched_count} unwatched` : ''}</div></div></div>`).join('');
  }
  if (guide.length) {
    html += '<div class="search-group-label">In the guide</div>' + guide.map(g => `
      <div class="search-item" data-action="open-series" data-path="${esc(g.path)}">${thumb(g.cover_url)}
        <div><div class="search-item-title">${esc(g.title)}</div><div class="search-item-sub">${g.next_airing ? esc(fmt.when(g.next_airing.datetime)) : 'No upcoming airings'}${g.schedule_rule && g.schedule_rule !== 'none' ? ' · Recording' : ''}</div></div></div>`).join('');
    html += `<div class="search-item" data-action="search-all" data-q="${esc(q)}"><div class="thumb-fallback" style="display:grid;place-items:center">${icon('search', 16)}</div><div class="search-item-title">See all guide results for “${esc(q)}”</div></div>`;
  }
  box.innerHTML = html || `<div class="search-empty">Nothing found for “${esc(q)}”</div>`;
  box.classList.remove('hidden');
  const first = box.querySelector('.search-item');
  first && first.classList.add('selected');
}, 180);

function moveSearchSelection(delta) {
  const items = $$('#searchResults .search-item');
  if (!items.length) return;
  let i = items.findIndex(el => el.classList.contains('selected'));
  items.forEach(el => el.classList.remove('selected'));
  i = (i + delta + items.length) % items.length;
  items[i].classList.add('selected');
  items[i].scrollIntoView({ block: 'nearest' });
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------
const ACTIONS = {
  'back': () => history.length > 1 ? history.back() : (location.hash = '#/'),
  'retry-route': () => route(),
  'refresh-library': () => refreshLibrary(),
  'row-scroll': el => { const row = document.getElementById(el.dataset.target); row && row.scrollBy({ left: Number(el.dataset.dir) * row.clientWidth * 0.9, behavior: 'smooth' }); },
  'toggle-desc': el => el.classList.toggle('expanded'),

  'open-show': el => { hideSearch(); $('#globalSearch').value = ''; location.hash = `#/show/${encodeURIComponent(el.dataset.id)}`; },
  'open-series': el => { hideSearch(); $('#globalSearch').value = ''; location.hash = `#/series/${encodeURIComponent(el.dataset.path)}`; },
  'search-all': el => { hideSearch(); $('#globalSearch').value = ''; state.guide.q = el.dataset.q; state.guide.highlight = ''; location.hash = `#/guide?q=${encodeURIComponent(el.dataset.q)}`; },

  'library-filter': el => { state.library.filter = el.dataset.value; $$('[data-action="library-filter"]').forEach(b => b.classList.toggle('active', b === el)); renderLibraryGrid(); },
  'library-layout': el => { state.library.layout = el.dataset.value; save('tv_lib_layout', el.dataset.value); $$('[data-action="library-layout"]').forEach(b => b.classList.toggle('active', b === el)); renderLibraryGrid(); },

  'play-ep': el => player.playEpisode(el.dataset.id, el.dataset.mode),
  'ep-menu': el => {
    const id = el.dataset.id;
    const ep = findEpisode(id) || {};
    const inProgress = ep.status !== 'Watched' && (ep.position || 0) > 30;
    openMenu(el, [
      { label: inProgress ? `Resume from ${fmtClock(ep.position)}` : 'Play in browser', icon: 'play', run: () => player.playEpisode(id, 'resume') },
      ...(inProgress ? [{ label: 'Play from beginning', icon: 'refresh', run: () => player.playEpisode(id, 'start') }] : []),
      ep.status === 'Watched'
        ? { label: 'Mark as unwatched', icon: 'x', run: () => setWatched(id, false) }
        : { label: 'Mark as watched', icon: 'check', run: () => setWatched(id, true) },
      // Partly watched: start over (clears the resume point, on the Tablo too)
      ...(inProgress ? [{ label: 'Mark as unwatched', icon: 'x', run: () => setWatched(id, false) }] : []),
      { label: 'Add to watch list', icon: 'queue', run: () => addToWatchList([id]) },
      { label: 'Open in VLC', icon: 'external', run: () => openVlc(`/api/episodes/${encodeURIComponent(id)}/playlist.m3u`) },
      { label: 'Export MP4', icon: 'download', run: () => exportEpisode(id) },
      ...(ep.incomplete ? [{ label: 'Record again…', icon: 'refresh', run: () => rerecordDialog(id) }] : []),
      ...(ep.recording_state === 'finished' && !['done', 'analyzing', 'queued'].includes(ep.commercials)
        ? [{ label: 'Find commercials', icon: 'next', run: () => findCommercials(id) }] : []),
      ...(ep.commercials_can_redo && !['analyzing', 'queued'].includes(ep.commercials)
        ? [{ label: ep.claude_key && !ep.commercials_by_claude ? 'Find commercials with Claude' : 'Find commercials again', icon: 'next', run: () => findCommercials(id) }] : []),
      ep.protected
        ? { label: 'Unprotect', icon: 'lock', run: () => setProtected(id, false) }
        : { label: 'Protect from deletion', icon: 'lock', run: () => setProtected(id, true) },
      { sep: true },
      { label: 'Delete recording', icon: 'trash', danger: true, run: () => deleteEpisode(id) },
    ]);
  },
  'delete-watched': () => deleteWatched(),
  'bulk-delete': () => bulkDelete(),
  'bulk-export': () => bulkExport(),
  // Ticked episodes in the order they're listed on the page
  'bulk-watch': () => startRun(state.episodes.filter(e => state.selected.has(e.id)), false),
  'bulk-watchlist': () => { addToWatchList(state.episodes.filter(e => state.selected.has(e.id)).map(e => e.id)); ACTIONS['bulk-clear'](); },
  'watchlist-play': () => startRun(state.watchList || [], true),
  'watchlist-play-from': el => startRun((state.watchList || []).slice(Number(el.dataset.index)), true),
  'watchlist-move': el => {
    const ids = (state.watchList || []).map(e => e.id), i = Number(el.dataset.index), j = i + Number(el.dataset.dir);
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveWatchList(ids);
  },
  'watchlist-remove': el => saveWatchList((state.watchList || []).filter((_, i) => i !== Number(el.dataset.index)).map(e => e.id)),
  'watchlist-clear': async () => {
    if (await confirmDialog({ title: 'Clear your Watch list?', text: 'The recordings stay on your Tablo; they just come off the list.', confirm: 'Clear list' })) saveWatchList([]);
  },
  'bulk-clear': () => { state.selected.clear(); $$('.ep-row').forEach(r => r.classList.remove('selected')); $$('[data-change="ep-select"], [data-change="ep-select-all"]').forEach(c => { c.checked = false; }); updateBulkBar(); },

  'rec-menu': el => recMenu(el, el.dataset.path),
  'set-rule': el => { if (!el.classList.contains('active')) setRule(el.dataset.path, el.dataset.rule); },
  'stop-rule': async el => {
    const g = state.guideCache.get(el.dataset.path) || {};
    if (await confirmDialog({ title: `Stop recording ${g.title || 'this series'}?`, text: 'Existing recordings are kept. Future episodes won’t be recorded.', confirm: 'Stop recording', danger: true })) setRule(el.dataset.path, 'none');
  },
  'toggle-airing': el => toggleAiring(el),
  'rec-times': el => editRecTimes(el),
  'cancel-recording': async el => {
    const ok = await confirmDialog({
      title: `Skip this recording of ${el.dataset.title}?`,
      text: el.dataset.streaming ? 'Your Tablo won’t record this airing.' : 'Only this airing is skipped. The series stays scheduled.',
      confirm: 'Skip recording', danger: true,
    });
    if (!ok) return;
    try {
      if (el.dataset.streaming) await api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: el.dataset.path, scheduled: false }) });
      else await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: el.dataset.path, scheduled: false }) });
      toast('Recording skipped', 'success');
      await loadUpcoming();
      if (parseRoute().name === 'scheduled') {
        $('#tabUpcomingCount').textContent = state.upcoming ? state.upcoming.count : '';
        const scroll = view().scrollTop;
        renderUpcomingList();
        view().scrollTop = scroll;
      }
    } catch (err) {
      toast(`Couldn't skip it: ${err.message}`, 'error');
    }
  },
  'sync-guide': () => syncGuide(),
  'guide-highlight': el => { state.guide.highlight = el.dataset.value; state.guide.sort = el.dataset.value ? 'soonest' : 'primetime'; const s = $('[data-change="guide-sort"]'); if (s) s.value = state.guide.sort; loadGuide(routeToken); },
  'guide-more': el => { el.disabled = true; loadGuide(routeToken, true); },
  'foryou-refresh': () => loadForYou(routeToken, true),
  'guide-sport': el => { state.guide.sport = el.dataset.value; renderGuideGrid(); },
  'export-cancel': async el => {
    const ok = await confirmDialog({ title: 'Cancel this export?', text: `${el.dataset.name}: the part made so far is deleted, and the next export in the list starts.`, confirm: 'Cancel export', danger: true });
    if (!ok) return;
    try {
      await api(`/api/exports/${encodeURIComponent(el.dataset.id)}/cancel`, { method: 'POST' });
      toast('Export cancelled');
    } catch (err) { toast(err.message, 'error'); }
    if (parseRoute().name === 'downloads') route();
  },
  'export-play': el => player.playExport(el.dataset.id, el.dataset.name),
  'export-remove': async el => {
    try { await api(`/api/exports/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' }); } catch (err) { toast(err.message, 'error'); }
    if (parseRoute().name === 'downloads') route();
  },
  'space-dismiss': () => {
    save('space_dismissed', $('#spaceBanner').dataset.level || 90);
    $('#spaceBanner').classList.add('hidden');
  },
  'space-open': () => { location.hash = '#/settings?tab=storage'; },
  'tablo-menu': el => {
    const st = state.status || {}, cur = (st.active_device || {}).sid;
    openMenu(el, [{ heading: 'Switch Tablo' },
      ...(st.devices || []).map(d => ({ label: d.name, icon: 'tv', checked: d.sid === cur, run: () => switchTablo(d.sid) }))]);
  },
  'tz-dismiss': () => {
    save('tz_dismissed', $('#tzBanner').dataset.key || '');
    $('#tzBanner').classList.add('hidden');
  },
  'guide-retry': async el => {
    el.disabled = true;
    try {
      await api('/api/guide/sync', { method: 'POST' });
      $('#guidePartialBanner').classList.add('hidden');
      toast('Loading the TV guide again…');
    } catch (err) { toast(err.message, 'error'); }
    el.disabled = false;
  },
  'ant-go': () => {
    if (antenna.sessionId || antenna.starting) { antenna.stop(); return; }
    const c = antenna.channels().find(x => x.channel_id === $('#antChannel').value);
    if (c) antenna.start(c);
  },
  'ant-tone': () => antenna.toggleTone(),
  'ant-all': () => (antenna.scan ? antenna.cancelScan() : antenna.checkAll()),
  'ant-save': () => antenna.saveSpot(),
  'ant-delete': el => antenna.deleteSpot(Number(el.dataset.index)),
  'guide-reload': () => loadGuide(routeToken),
  'scheduled-filter': el => { state.scheduled.filter = el.dataset.value; renderScheduledList(); },

  'epg-cat': el => { state.epgCategory = el.dataset.value; $$('[data-action="epg-cat"]').forEach(b => b.classList.toggle('active', b === el)); renderEpg(); },
  'epg-shift': el => { state.epgOffset += Number(el.dataset.dir) * 3; $$('[data-action="epg-now"]').forEach(b => b.classList.toggle('active', state.epgOffset === 0)); loadEpg(routeToken, true); },
  'epg-now': el => { state.epgOffset = 0; el.classList.add('active'); loadEpg(routeToken, true); },
  'epg-cell': el => openAiringModal(el.dataset.key),
  'watch-live': el => watchLiveChecked(el.dataset.id, el.dataset.name, el.dataset.kind),

  'modal-ok': () => closeModal(true),
  'switch-profile': () => switchProfile(),
  'profile-add': () => addProfile(),
  'profile-rename': el => renameProfile(el.dataset.id),
  'profile-remove': el => removeProfile(el.dataset.id),
  'profile-unhide': el => unhideRecording(el.dataset.id),
  'my-show': el => setMyShow(el.dataset.id, !!el.dataset.value),
  'library-whose': el => { state.library.whose = el.dataset.value; save('tv_lib_whose', el.dataset.value); $$('[data-action="library-whose"]').forEach(b => b.classList.toggle('active', b === el)); renderLibraryGrid(); },
  'home-customize': () => customizeHome(),
  'modal-choice': el => closeModal(el.dataset.value),
  'modal-value': el => closeModal(el.dataset.value),
  'mark-show-watched': el => markShowWatched(el.dataset.value !== 'false'),
  'modal-cancel': () => closeModal(false),
  'modal-watch-live': el => { closeModal(false); watchLiveChecked(el.dataset.id, el.dataset.name, el.dataset.kind); },
  'modal-live-vlc': el => { closeModal(false); openVlc(`/api/live/vlc/${encodeURIComponent(el.dataset.id)}`); setTimeout(checkTuners, 2500); },
  'modal-series': el => { closeModal(false); location.hash = `#/series/${encodeURIComponent(el.dataset.path)}`; },

  'close-player': () => player.close(),
  'tuner-panel': () => toggleTunerPanel(),
  'stop-app': async () => {
    const ok = await confirmDialog({
      title: 'Stop TabloView?',
      text: 'It stops on this computer, along with anything playing or exporting. Your Tablo keeps recording as usual.',
      confirm: 'Stop TabloView', danger: true,
    });
    if (!ok) return;
    try {
      await api('/api/system/stop', { method: 'POST' });
    } catch (err) {
      toast(`Couldn't stop TabloView: ${err.message}`, 'error');
      return;
    }
    player.close();
    document.body.innerHTML = `<div class="empty" style="margin-top:20vh"><h3>TabloView has stopped</h3>
      <p>You can close this tab. To use TabloView again, run its start script as before.</p></div>`;
  },
  'guide-type': el => {
    state.guide.category = el.dataset.value;
    $('#guideTypes').innerHTML = guideTypeChips();
    loadGuide(routeToken);
  },
  'fast-category': el => { state.fast.category = el.dataset.value; loadStreaming(routeToken); },
  'fast-show': el => openStreamShow(el.dataset.id),
  'fast-record': el => recordStreaming(el),
  'fast-reload': () => loadStreaming(routeToken),
  'player-vlc': () => player.openInVlc(),
  'space-delete-watched': el => deleteWatchedForShow(el),
  'fix-conflicts': () => fixConflicts(),
  'record-missed-new': el => recordMissedNew(el.dataset.path ? [el.dataset.path] : missedNew(state.upcoming).map(a => a.path)),
  'swap-recording': async el => {
    el.disabled = true;
    try {
      const res = await api('/api/guide/conflicts/swap', { method: 'POST', body: JSON.stringify({ skip_path: el.dataset.skip, record_path: el.dataset.record }) });
      if (res.success) toast('Recording moved to the other airing', 'success');
      else toast(res.error, 'error');
      afterScheduleFix();
    } catch (err) { el.disabled = false; toast(`Couldn't change the recording: ${err.message}`, 'error'); }
  },
  'skip-conflict': async el => {
    const ok = await confirmDialog({ title: `Don’t record ${el.dataset.title}?`, text: 'Your Tablo will skip this airing. The series stays scheduled.', confirm: 'Don’t record' });
    if (!ok) { fixConflicts(); return; }
    try {
      await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: el.dataset.path, scheduled: false }) });
      toast('Skipped', 'success');
      afterScheduleFix();
    } catch (err) { toast(`Couldn't skip: ${err.message}`, 'error'); }
  },
  'pb-play': () => player.togglePlay(),
  'pb-back': () => player.skip(-10),
  'pb-fwd': () => player.skip(30),
  'pb-mute': () => player.toggleMute(),
  'pb-full': () => player.toggleFullscreen(),
  'pb-pip': () => player.togglePip(),
  'pb-live': () => player.goLive(),
  'pb-help': () => player.showHelp(),
  // TV view (top right): this browser opens in it from now on; TV view's PC view comes back
  'tv-view': () => {
    save('tv_view', 'tv');
    location.href = '/tv';
  },
  'net-test': el => testNetwork(el),
  'plex-signin': el => plexSignin(el),
  'plex-server': async el => {
    el.disabled = true;
    try {
      const res = await api('/api/plex/server', { method: 'POST', body: JSON.stringify({ id: $('#plexServer').value }) });
      toast(`Connected to ${res.name}`, 'success');
      loadPlex(routeToken);
    } catch (err) { toast(err.message, 'error'); el.disabled = false; }
  },
  'plex-scan-now': async el => {
    el.disabled = true;
    try { toast((await api('/api/plex/scan', { method: 'POST' })).message, 'success'); }
    catch (err) { toast(err.message, 'error'); }
    finally { el.disabled = false; }
  },
  'plex-signout': async () => {
    if (!await confirmDialog({ title: 'Sign out of Plex?', text: 'TabloView stops asking Plex to scan new exports. Your Plex libraries aren’t changed.', confirm: 'Sign out' })) return;
    try { await api('/api/plex/signout', { method: 'POST' }); loadPlex(routeToken); } catch (err) { toast(err.message, 'error'); }
  },
  'help-jump': (el, e) => { if (e) e.preventDefault(); location.hash = `#/help?topic=${el.dataset.id}`; },
  'pb-shape': el => pictureShape.menu(el),
  'export-folder': el => chooseExportFolder(el),
  'export-folder-type': el => chooseExportFolder(el, true),
  'extra-remind': async el => {
    const item = state.epgItems[el.dataset.key];
    if (!item) return;
    const { airing: a, channel: c } = item;
    const id = `${c.extra_key}@${a.air_datetime}`;
    try {
      if (el.dataset.on === '1') {
        await api('/api/live/reminders', { method: 'POST', body: JSON.stringify({
          channel_key: c.extra_key, channel_id: c.channel_id, channel_name: c.name, title: a.title || c.name,
          episode_title: a.episode_title || null, start: a.air_datetime, duration: a.duration || 0 }) });
        state.reminders.set(id, { id });
        toast(`TabloView will remind you at ${fmt.time(a.air_datetime)} on any TabloView page that's open, and with a notification from the tray icon`, 'success');
      } else {
        await api('/api/live/reminders/remove', { method: 'POST', body: JSON.stringify({ id }) });
        state.reminders.delete(id);
        toast('Reminder cancelled');
      }
      renderEpgKeepingPlace();
      openAiringModal(el.dataset.key);
    } catch (err) { toast(err.message, 'error'); }
  },
  'extra-fav': el => markExtra(el.dataset.key, 'favorite'),
  'extra-hide': el => markExtra(el.dataset.key, 'hidden'),
  'extra-show-hidden': (el, e) => {
    if (e) e.preventDefault();
    state.epgShowHidden = !state.epgShowHidden;
    if (bigMore()) { state.extraPage = null; renderEpg(); return; }
    renderEpgKeepingPlace();
  },
  'extra-more': el => { el.disabled = true; loadExtraPage(true); },
  'extra-group-arrange': (el, e) => {
    if (e) e.preventDefault();
    arrangeGroups();
  },
  'extra-group-hide': (el, e) => {
    if (e) e.preventDefault();
    hideExtraGroup(el.dataset.group, !el.dataset.hidden);
  },
  'extra-preset': el => {
    // A playlist in use already: this one is saved beside it (or switched to, if it's saved)
    const [url, guide] = EXTRA_PRESETS[el.dataset.preset];
    if (!$('#extraPlaylist').value.trim()) {
      [$('#extraPlaylist').value, $('#extraGuide').value] = [url, guide];
      return ACTIONS['extra-save']();
    }
    playlistAction({ action: 'add', name: el.querySelector('b').textContent, playlist_url: url, guide_url: guide },
      cur => `Now using ${cur.name}. Your other playlist is still saved.`);
  },
  'extra-add': () => addPlaylistDialog(),
  'extra-use': el => playlistAction({ action: 'use', id: el.dataset.id }, cur => `Now using ${cur.name}`),
  'extra-rename': async el => {
    const p = (state.extraPlaylists || []).find(x => x.id === el.dataset.id);
    if (!p) return;
    let name = p.name;
    const ok = await openModal(`
      <div class="dialog-body"><div class="dialog-title">Rename playlist</div>
        <input class="input" id="plRename" maxlength="100" value="${esc(p.name)}" data-autofocus style="width:100%;margin-top:14px"></div>
      <div class="dialog-foot"><button class="btn" data-action="modal-cancel">Cancel</button><button class="btn btn-primary" data-action="modal-ok">Rename</button></div>`,
      { onReady: d => d.querySelector('#plRename').addEventListener('input', e => { name = e.target.value; }) });
    if (ok && name.trim()) playlistAction({ action: 'rename', id: p.id, name });
  },
  'extra-remove': async el => {
    const p = (state.extraPlaylists || []).find(x => x.id === el.dataset.id);
    if (!p || !await confirmDialog({ title: `Remove ${p.name}?`, text: `TabloView forgets this playlist and its favorites, hidden channels and group order. The playlist itself isn’t touched.${p.active ? ' The next saved playlist is used instead.' : ''}`, confirm: 'Remove', danger: true })) return;
    playlistAction({ action: 'remove', id: p.id }, () => `${p.name} removed`);
  },
  'extra-save': async () => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ extra_playlist_url: $('#extraPlaylist').value, extra_guide_url: $('#extraGuide').value }) });
      state.epg = null;  // Live TV loads its channels again
      toast($('#extraPlaylist').value.trim() ? 'Saved. The channels are in Live TV under More: no tuner needed, watch only.' : 'Saved', 'success');
      showExtraStatus();
    } catch (err) { toast(err.message, 'error'); }
  },
  'export-folder-reset': async () => {
    try { await api('/api/system/export_folder', { method: 'POST', body: JSON.stringify({ path: null }) }); toast('Exports will be saved to Downloads\\TabloView again'); route(); }
    catch (err) { toast(err.message, 'error'); }
  },
  'dual-add': () => dual.add(),
  'dual-layout': () => dual.cycleLayout(),
  'dual-close': el => dual.close(el.dataset.pane),
  'dual-cc': el => player.toggleCaptions(el.dataset.pane),
  'calendar-help': () => openModal(`
    <div class="dialog-body">
      <div class="dialog-title">Add your recordings to a calendar</div>
      <div class="dialog-text">Download a calendar file with everything your Tablo will record in the next two weeks, then import it:</div>
      <ol class="whatsnew-list">
        <li><b>Google Calendar:</b> on calendar.google.com, open Settings (gear) → <b>Import &amp; export</b> → choose the file. Tip: first create a calendar named “TabloView” (Settings → Add calendar) and import into it, so it’s easy to hide or remove.</li>
        <li><b>Outlook:</b> open the file, or File → Open &amp; Export → Import.</li>
        <li><b>iPhone / Mac:</b> open the file and choose a calendar.</li>
      </ol>
      <div class="dialog-text" style="margin-top:12px">It doesn’t update itself: import a new file to add recordings you’ve set up since. Importing again doesn’t duplicate anything, but recordings already in the calendar stay as they were, so if times change or you skip some, delete the TabloView calendar and import a fresh file.</div>
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Close</button>
      <a class="btn btn-primary" href="/api/guide/upcoming.ics" download onclick="setTimeout(() => closeModal(true), 300)">${icon('download', 15)}Download calendar file</a>
    </div>`),
  'set-pin': async () => { if (await setPinDialog()) route(); },
  'claude-key': async () => { if (await claudeKeyDialog()) route(); },
  'tmdb-key': async () => { if (await tmdbKeyDialog()) route(); },
  'tmdb-key-remove': async () => {
    try {
      await api('/api/settings/tmdb_key', { method: 'POST', body: JSON.stringify({ key: null }) });
      Object.keys(streamingAnswers).forEach(k => delete streamingAnswers[k]);
      toast('Key removed: show pages no longer say where they’re streaming');
      route();
    } catch (err) { toast(err.message, 'error'); }
  },
  'show-commercials-redo': async () => {
    const s = state.show;
    try {
      const res = await api(`/api/shows/commercials/redo?show_id=${encodeURIComponent(s.id)}`, { method: 'POST' });
      toast(res.queued
        ? `TabloView will find the commercials in ${plural(res.queued, 'recording')} of ${s.title} again (in the background, while nothing is playing)`
        : `No unwatched recordings of ${s.title} to do again`, res.queued ? 'success' : undefined);
      if (res.queued) route();
    } catch (err) { toast(err.message, 'error'); }
  },
  'claude-key-remove': async () => {
    try {
      await api('/api/settings/claude_key', { method: 'POST', body: JSON.stringify({ key: null }) });
      toast('Key removed: TabloView finds the commercials itself again');
      route();
    } catch (err) { toast(err.message, 'error'); }
  },
  'lan-events': () => { state.lanEventsOpen = !state.lanEventsOpen; loadLanActivity(routeToken); },
  'lan-activity-clear': async () => {
    if (!await confirmDialog({ title: 'Clear the sign-in record?', text: 'The list of devices and sign-ins starts again. Nobody is signed out.', confirm: 'Clear' })) return;
    try { await api('/api/lan/activity/clear', { method: 'POST' }); loadLanActivity(routeToken); } catch (err) { toast(err.message, 'error'); }
  },
  'pin-signout': async () => {
    if (!await confirmDialog({ title: 'Sign out other devices?', text: 'Every phone, tablet and other computer will have to enter the PIN again.', confirm: 'Sign out' })) return;
    try { await api('/api/lan/signout', { method: 'POST' }); toast('Other devices will have to enter the PIN again', 'success'); } catch (err) { toast(err.message, 'error'); }
  },
  'pb-cc': () => player.toggleCaptions(),
  'skip-break': () => player.skipBreak(),
  'skip-break-hide': () => player.hideSkipBreak(),
  'rerecord': el => rerecordDialog(el.dataset.id),
  'guide-alerts': () => guideAlertsDialog(),
  'phone-remote-qr': el => phoneRemoteQr(el.dataset.url),
  'alert-record': async el => {
    el.disabled = true;
    try {
      await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: el.dataset.path, scheduled: true }) });
      el.outerHTML = '<span class="tag tag-accent">Set to record</span>';
      toast('Your Tablo will record it', 'success');
      loadUpcoming();
    } catch (err) { el.disabled = false; toast(`Couldn't record it: ${err.message}`, 'error'); }
  },
  'rerecord-pick': async el => {
    el.disabled = true;
    try {
      await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: el.dataset.path, scheduled: true }) });
      el.outerHTML = '<span class="tag tag-accent">Set to record</span>';
      toast('It will be recorded again', 'success');
    } catch (err) { el.disabled = false; toast(`Couldn't schedule it: ${err.message}`, 'error'); }
  },
  'pb-sleep': el => player.sleepMenu(el),
  'version-history': () => showVersionHistory(),
  'pb-channels': () => player.toggleChannels(),
  'pb-surf': el => player.surf(Number(el.dataset.dir)),
  'pb-tune': el => player.tune(el.dataset.id, el.dataset.name, el.dataset.kind),
  'pb-retune': () => { const s = state.stream; player.watchLive(s.channelId, s.channelName, s.channelKind); },
  'pb-recordings': () => { player.close(); location.hash = '#/library'; },
  'pb-record': () => player.recordLive(),
  'reception-panel': () => reception.toggle(),
  'upnext-play': () => player.playNext(),
  'upnext-cancel': () => player.hideUpNext(),

  'run-inspector': () => runInspector(),
  'copy-diagnostics': () => copyDiagnostics(),
  'backup-save': el => saveBackup(el),
  'backup-restore': () => restoreBackup(),
  'logout': async () => {
    if (!await confirmDialog({ title: 'Sign out of Tablo?', text: 'TabloView will stop syncing until you sign in again.', confirm: 'Sign out', danger: true })) return;
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.shows = null;
    state.scheduled.items = null;
    await loadStatus();
    route();
  },
  'pick-device': el => pickDevice(el.dataset.sid),
  'reauth': async () => {
    const ok = await confirmDialog({
      title: 'Sign in to Tablo again?',
      text: "You'll be signed out, then asked for your Tablo email and password. Your recordings and schedule on the Tablo aren't affected.",
      confirm: 'Continue',
    });
    if (!ok) return;
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.shows = null;
    state.scheduled.items = null;
    await loadStatus();
    route();
  },
  'check-update': async el => {
    el.disabled = true;
    const u = await checkForUpdate(true);
    el.disabled = false;
    if (!u) toast("Couldn't check for updates", 'error');
    else if (u.store && !u.update_available && u.published) toast(storeWaitText(u), 'info', 12000);
    else if (u.error) toast(u.error, 'error');
    else if (u.update_available) toast(`Version ${u.latest} is available`, 'success');
    else toast(`You're on the latest version (${u.current})`, 'success');
    if (parseRoute().name === 'settings') route();  // (the updates line; this page was "device" once)
  },
};

const INPUTS = {
  'library-q': el => { state.library.q = el.value; renderLibraryGrid(); },
  'guide-q': el => { state.guide.q = el.value; reloadGuide(); },
  'fast-q': el => { state.fast.q = el.value; reloadStreaming(); },
  'scheduled-q': el => { state.scheduled.q = el.value; renderScheduledList(); },
  'epg-q': debounce(el => {
    state.epgQuery = el.value.trim().toLowerCase();
    if (bigPlaylist()) state.extraPage = null;  // (searched on the server)
    renderEpg();
  }, 250),
};

const CHANGES = {
  'extra-playlist': el => playlistAction({ action: 'use', id: el.value }, cur => `Now showing ${cur.name}`),
  'extra-group': el => {
    state.epgGroup = el.value;
    if (bigPlaylist()) state.extraPage = null;
    renderEpg();
    const scroll = $('#epgScroll');
    if (scroll) scroll.scrollTop = 0;
  },
  // Antenna helper: picking another channel while measuring switches to it
  'ant-channel': el => {
    const c = antenna.channels().find(x => x.channel_id === el.value);
    if (c && antenna.sessionId) antenna.start(c);
  },
  'epg-day': el => {
    const n = Number(el.value);
    if (!(n >= 0)) return;
    state.epgOffset = n * 24;
    $$('[data-action="epg-now"]').forEach(b => b.classList.toggle('active', state.epgOffset === 0));
    loadEpg(routeToken, true);
  },
  'library-sort': el => { state.library.sort = el.value; save('tv_lib_sort', el.value); renderLibraryGrid(); },
  'guide-category': el => { state.guide.category = el.value; loadGuide(routeToken); },
  'fast-recordable': el => { state.fast.recordable = el.checked; loadStreaming(routeToken); },
  'guide-rule': el => { state.guide.rule = el.value; loadGuide(routeToken); },
  'guide-sort': el => { state.guide.sort = el.value; loadGuide(routeToken); },
  'ep-select-group': el => {
    const v = el.value;
    el.value = '';
    if (!v) return;
    const eps = state.episodes;
    const pick = v === 'watched' ? eps.filter(e => e.status === 'Watched')
      : v === 'unwatched' ? eps.filter(e => e.status !== 'Watched')
      : v === 'none' ? eps.filter(e => !(e.season_number > 0))
      : eps.filter(e => e.season_number === Number(v.split(':')[1]));
    setSelected(pick.map(e => e.id));
    if (pick.length) toast(`${plural(pick.length, 'recording')} selected: Delete, Export MP4 or Add to watch list below`);
  },
  'ep-select': el => {
    // Shift-click: every recording from the last one clicked to this one, the same way
    const ids = state.episodes.map(e => e.id);
    const from = ids.indexOf(state.lastEpSelect), to = ids.indexOf(el.dataset.id);
    if (epSelectShift && from >= 0 && to >= 0 && from !== to) {
      const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      const next = new Set(state.selected);
      range.forEach(id => (el.checked ? next.add(id) : next.delete(id)));
      state.lastEpSelect = el.dataset.id;
      setSelected([...next]);
      return;
    }
    state.lastEpSelect = el.dataset.id;
    el.checked ? state.selected.add(el.dataset.id) : state.selected.delete(el.dataset.id);
    const row = el.closest('.ep-row');
    row && row.classList.toggle('selected', el.checked);
    const all = $('[data-change="ep-select-all"]');
    if (all) all.checked = state.selected.size === state.episodes.length;
    updateBulkBar();
  },
  'ep-select-all': el => {
    state.selected.clear();
    if (el.checked) state.episodes.forEach(e => state.selected.add(e.id));
    $$('[data-change="ep-select"]').forEach(c => { c.checked = el.checked; c.closest('.ep-row').classList.toggle('selected', el.checked); });
    updateBulkBar();
  },
  'allow-lan': async el => {
    const enable = el.checked;
    if (enable) {
      // A PIN first, so nothing on the network can use TabloView without it
      let st = {};
      try { st = await api('/api/lan/status'); } catch { /* ask anyway */ }
      if (!st.pin_set && !(await setPinDialog('Choose a PIN for other devices', 'Phones, tablets and other computers will ask for it once; this PC never does. If Windows asks, allow TabloView on Private networks only.'))) {
        el.checked = false;
        return;
      }
    }
    el.disabled = true;
    try {
      const res = await api('/api/settings', { method: 'POST', body: JSON.stringify({ allow_lan: enable }) });
      if (!res.restarting) {
        // Run from a start script: the script reads this setting when it starts TabloView
        toast('Saved. Stop TabloView and run its start script again to apply.');
        el.disabled = false;
        route();
        return;
      }
      toast('Restarting TabloView to apply…');
      await waitForServer();
      route();
    } catch (err) {
      toast(`Couldn't change network access: ${err.message}`, 'error');
      el.checked = !enable;
      el.disabled = false;
    }
  },
  'sports-extra': async el => {
    try {
      const res = await api('/api/settings', { method: 'POST', body: JSON.stringify({ sports_extra_minutes: Number(el.value) }) });
      toast(res.sports_extra_minutes ? `Episodes after a live game will end ${res.sports_extra_minutes === 60 ? 'an hour' : `${res.sports_extra_minutes} minutes`} later` : 'No extra time after games');
    } catch (err) {
      toast(`Couldn't save: ${err.message}`, 'error');
    }
  },
  'auto-sync': async el => {
    try {
      const res = await api('/api/settings', { method: 'POST', body: JSON.stringify({ auto_sync_minutes: Number(el.value) }) });
      toast(res.auto_sync_minutes ? `Checking for new recordings every ${res.auto_sync_minutes} minutes` : 'Automatic sync turned off');
    } catch (err) {
      toast(`Couldn't save: ${err.message}`, 'error');
    }
  },
  'show-keep': el => setKeep(el),
  'show-commercials': async el => {
    const s = state.show;
    try {
      const res = await api(`/api/shows/commercials?show_id=${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ on: el.checked }) });
      if (res.show) mergeShow(res.show);
      toast(el.checked
        ? `TabloView will find the commercials in ${s.title}${res.waiting ? ` (${plural(res.waiting, 'recording')} to go; about 3 minutes per half hour, while nothing is playing)` : ''}`
        : `Commercials in ${s.title} won’t be looked for any more`, 'success');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'series-commercials': async el => {
    const g = state.series;
    try {
      const res = await api(`/api/shows/commercials?title=${encodeURIComponent(g.title)}`, { method: 'POST', body: JSON.stringify({ on: el.checked }) });
      if (res.show) mergeShow(res.show);
      toast(el.checked
        ? `TabloView will find the commercials in ${g.title}${res.waiting ? ` (${plural(res.waiting, 'recording')} to go)` : ' as it records'}`
        : `Commercials in ${g.title} won’t be looked for any more`, 'success');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'show-cleanup': el => setCleanup(el),
  'show-auto-export': el => setAutoExport(el),
  'buffer': el => { state.bufferTarget = parseInt(el.value, 10) || 8; save('tablo_buffer_target', state.bufferTarget); toast(`Buffer set to ${state.bufferTarget} seconds`); },
  'autoplay': el => { state.autoplay = el.checked; save('tablo_autoplay', el.checked ? '1' : '0'); },
  'start-page': el => {
    save('tv_start_page', el.value);
    toast(`TabloView will open on ${START_PAGES.find(([v]) => v === el.value)[1]}`);
  },
  'startup': async el => {
    try {
      const res = await api('/api/system/startup', { method: 'POST', body: JSON.stringify({ enabled: el.checked }) });
      el.checked = !!res.enabled;
      if (res.enabled) toast('TabloView will start in the tray when you sign in', 'success');
      else if (res.locked) { toast('Windows blocked this: turn TabloView on in Task Manager → Startup apps', 'error'); route(); }
      else toast('TabloView won’t start with Windows');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'video-quality': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ video_quality: el.value }) });
      toast('Video quality saved. It applies to the next thing you play.');
      route();
    } catch (err) { toast(err.message, 'error'); }
  },
  'video-encoder': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ video_encoder: el.value }) });
      toast('Video encoder saved. It applies to the next thing you play.');
      route();
    } catch (err) { toast(err.message, 'error'); }
  },
  'away-picture': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ away_picture: el.value }) });
      toast('Saved. It applies to the next thing you play away from home.');
    } catch (err) { toast(err.message, 'error'); }
  },
  'tvmaze': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ tvmaze: el.checked }) });
      Object.keys(scheduleAnswers).forEach(k => delete scheduleAnswers[k]);
      toast(el.checked ? 'Episode numbers and return dates will come from TVmaze' : 'TVmaze won’t be asked any more');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'rerecord-failed': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ rerecord_failed: el.checked }) });
      toast(el.checked ? 'Failed recordings will be recorded again when they rerun' : 'Failed recordings won’t be recorded again automatically');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'skip-commercials': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ skip_commercials: el.checked }) });
      toast(el.checked ? 'Commercial breaks will be skipped automatically' : 'A Skip break button will appear instead');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'commercial-all-shows': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ commercial_all_shows: el.checked }) });
      toast(el.checked ? 'Commercials will be found in every new recording' : 'Commercials will be found only in the shows you turn on');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'skip-dropouts': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ skip_dropouts: el.checked }) });
      toast(el.checked ? 'Signal dropouts will be skipped automatically' : 'A Skip dropout button will appear instead');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'find-dropouts': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ find_dropouts: el.checked }) });
      toast(el.checked ? 'Flagged recordings will be checked for signal dropouts in the background' : 'Recordings won’t be checked for signal dropouts');
      pollStatus();
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'export-format': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_format: el.value }) });
      toast(el.value === 'smaller' ? 'Exports will be converted to smaller files' : 'Exports will keep the original video');
    } catch (err) { toast(err.message, 'error'); }
  },
  'plex-scan': async el => {
    try {
      await api('/api/plex/settings', { method: 'POST', body: JSON.stringify({ scan: el.checked }) });
      toast(el.checked ? 'Plex will scan each new export' : 'Plex will find new exports on its own schedule');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'plex-copy-watched': async el => {
    try {
      await api('/api/plex/settings', { method: 'POST', body: JSON.stringify({ copy_watched: el.checked }) });
      toast(el.checked ? 'New exports will be marked watched in Plex if you watched them' : 'Plex will keep its own watched status');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'plex-fix-match': async el => {
    try {
      await api('/api/plex/settings', { method: 'POST', body: JSON.stringify({ fix_match: el.checked }) });
      toast(el.checked ? 'TabloView will fix exports Plex matches to the wrong show' : 'Plex’s matches will be left as they are');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'show-plex-archive': el => setPlexArchive(el),
  'export-show-folders': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_show_folders: el.checked }) });
      toast(el.checked ? 'New exports will go in show and season folders' : 'New exports will all go in one folder');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'tailscale-no-pin': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ tailscale_no_pin: el.checked }) });
      toast(el.checked ? 'Devices on your Tailscale won’t be asked for the PIN' : 'Devices on your Tailscale need the PIN again');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'tuner-enabled': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ tuner_enabled: el.checked }) });
      toast(el.checked ? 'Your antenna channels are shared with Plex and other apps on your network' : 'Your antenna channels are no longer shared');
      showTuner();
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'export-cut': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_cut_breaks: el.checked }) });
      toast(el.checked ? 'New exports will leave out the commercial breaks' : 'New exports will keep the commercial breaks');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'export-captions': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_captions: el.checked }) });
      toast(el.checked ? 'New exports will save their captions as a .srt file' : 'New exports won’t save a .srt file');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'export-chapters': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_chapters: el.checked }) });
      toast(el.checked ? 'New exports will mark the commercial breaks as chapters' : 'New exports won’t have chapters');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'export-nfo': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ export_nfo: el.checked }) });
      toast(el.checked ? 'New exports will get an .nfo file' : 'New exports won’t get an .nfo file');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'logo-style': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ logo_style: el.value }) });
      state.epg = null;  // channel lists load again with the new logos
      toast(el.value === 'white' ? 'Channel logos will be shown in white' : 'Channel logos will be shown in color', 'success');
    } catch (err) { toast(err.message, 'error'); }
  },
  'stop-after-search': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ stop_after_search: el.checked }) });
      state.stopAfterSearch = el.checked;
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'smooth-motion': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ smooth_motion: el.checked }) });
      toast(el.checked
        ? 'Smooth motion on for the next thing you play. If you see glitches or stutters, turn it back off.'
        : 'Smooth motion off. It applies to the next thing you play.');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'notifications': async el => {
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ notifications: el.checked }) });
      toast(el.checked ? 'Notifications on' : 'Notifications off');
    } catch (err) { el.checked = !el.checked; toast(err.message, 'error'); }
  },
  'select-device': async el => {
    const was = (state.status && state.status.active_device || {}).sid;
    if (!await switchTablo(el.value)) el.value = was;
  },
};

function wireEvents() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = ACTIONS[el.dataset.action];
    if (!fn) return;
    e.preventDefault();
    fn(el, e);
  });

  document.addEventListener('dblclick', e => {
    const row = e.target.closest('[data-ep-row]');
    if (row && !e.target.closest('button, input')) player.playEpisode(row.dataset.epRow);
  });

  document.addEventListener('input', e => {
    const el = e.target.closest('[data-input]');
    if (el && INPUTS[el.dataset.input]) INPUTS[el.dataset.input](el);
  });

  document.addEventListener('change', e => {
    const el = e.target.closest('[data-change]');
    if (el && CHANGES[el.dataset.change]) CHANGES[el.dataset.change](el);
  });

  document.addEventListener('submit', async e => {
    const form = e.target.closest('[data-form="login"]');
    if (!form) return;
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email.value, password: form.password.value }) });
      form.password.value = '';
      await loadStatus();
      state.shows = null;
      state.scheduled.items = null;
      state.manualSync = true;
      setSyncState(true);
      if ((state.status.devices || []).length > 1) {
        state.pickingDevice = true;
        route();
      } else {
        toast('Signed in. Syncing your recordings…', 'success');
        location.hash = '#/';
      }
    } catch (err) {
      toast(`Sign-in failed: ${friendlyLoginError(err.message)}`, 'error');
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  });

  document.addEventListener('mousedown', e => {
    if (openMenuEl && !openMenuEl.contains(e.target) && !e.target.closest('[data-action$="-menu"]')) closeMenu();
    if (!e.target.closest('.global-search')) hideSearch();
  });
  view().addEventListener('scroll', closeMenu, { passive: true });

  const search = $('#globalSearch');
  search.addEventListener('input', () => runSearch(search.value));
  search.addEventListener('focus', () => { if (search.value.trim()) runSearch(search.value); });
  search.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSearchSelection(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSearchSelection(-1); }
    else if (e.key === 'Enter') {
      const sel = $('#searchResults .search-item.selected');
      if (sel) sel.click();
      else if (search.value.trim()) ACTIONS['search-all']({ dataset: { q: search.value.trim() } });
    } else if (e.key === 'Escape') { search.value = ''; hideSearch(); search.blur(); }
  });

  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (e.key === '/' && !typing) { e.preventDefault(); search.focus(); search.select(); return; }
    if (e.key === 'Escape') {
      // In full screen the browser leaves full screen on Esc; don't also close the player
      if (document.fullscreenElement) return;
      if (openMenuEl) closeMenu();
      else if (openOverlay) closeModal(false);
      else if (player.isOpen()) player.close();
      else if (state.selected.size) ACTIONS['bulk-clear']();
      return;
    }
    // Player shortcuts
    if (!player.isOpen() || openOverlay || (typing && document.activeElement.id !== 'pbVolume') || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!$('#chanPanel').classList.contains('hidden') && player.moveInChannels(e.key)) {
      e.preventDefault();
      player.wake();
      return;
    }
    const v = $('#video');
    const keys = {
      ' ': () => player.togglePlay(), k: () => player.togglePlay(),
      ArrowLeft: () => player.skip(-10), j: () => player.skip(-10),
      ArrowRight: () => player.skip(30), l: () => player.skip(30),
      w: () => player.whatDidTheySay(),
      b: () => { if (state.stream.channelId) player.lastChannel(); },
      ArrowUp: () => player.setVolume(v.volume + 0.1), ArrowDown: () => player.setVolume(v.volume - 0.1),
      m: () => player.toggleMute(), f: () => player.toggleFullscreen(), p: () => player.togglePip(),
      '>': () => player.stepSpeed(1), '<': () => player.stepSpeed(-1),
      Home: () => { if (state.stream.channelId) player.goLive(); },
      PageUp: () => player.surf(-1), PageDown: () => player.surf(1),
      c: () => { if (state.stream.channelId) player.toggleChannels(); },
      s: () => { if (!$('#skipBreak').classList.contains('hidden')) player.skipBreak(); },
      u: () => { if (state.stream.undo) state.stream.undo(); },
      t: () => player.toggleCaptions(),
      a: () => pictureShape.menu($('#pbShape')),
      2: () => dual.add(),
      v: () => dual.cycleLayout(),  // not L: that's ahead 30 s, with J and K
      Tab: () => { if (dual.on) dual.swap(); },
      '?': () => player.showHelp(),
    };
    const fn = keys[e.key] || keys[e.key.toLowerCase()];
    if (fn) { e.preventDefault(); fn(); player.wake(); }
  });

  $('#player').addEventListener('mousemove', () => player.wake());

  const track = $('#tlTrack');
  const fractionAt = e => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const timeAt = e => fractionAt(e) * (state.stream.duration || 0);
  track.addEventListener('click', e => {
    if (state.stream.channelId) {
      // Live TV: jump within what's been kept
      const w = player.liveWindow();
      if (w) $('#video').currentTime = Math.min(w.end - 2, w.start + fractionAt(e) * (w.end - w.start));
    } else {
      player.hold();
      player.seekTo(timeAt(e));
    }
  });
  track.addEventListener('mousemove', e => {
    const hover = $('#tlHover');
    const w = state.stream.channelId && player.liveWindow();
    // Recordings: say what a coloured mark is (its own tooltip can't show: the marks let clicks through)
    const at = timeAt(e), within = list => (list || []).some(b => at >= b.start && at < b.end);
    const what = w ? '' : within(state.stream.dropouts) ? 'Signal dropout · ' : within(state.stream.breaks) ? 'Commercial break · ' : '';
    const label = w ? `−${fmtClock((1 - fractionAt(e)) * (w.end - w.start))}` : what + fmtClock(at);
    // Recordings: a preview frame, once that part has been converted (frames every 5 s, named by position)
    const frame = w ? '' : player.previewUrl(timeAt(e));
    let img = hover.querySelector('img');
    if (frame) {
      if (!img) {
        hover.innerHTML = '<img alt=""><span></span>';
        img = hover.querySelector('img');
        img.onerror = () => { img.style.display = 'none'; };
        img.onload = () => { img.style.display = ''; };
      }
      if (img.getAttribute('src') !== frame) img.src = frame;
      hover.querySelector('span').textContent = label;
    } else {
      hover.textContent = label;
    }
    hover.classList.remove('hidden');
    // Keep the bubble (with its preview frame) inside the player at either end of the timeline
    const tr = track.getBoundingClientRect(), half = hover.offsetWidth / 2;
    const x = e.clientX - tr.left;
    hover.style.left = `${Math.max(half - tr.left + 8, Math.min(window.innerWidth - tr.left - half - 8, x))}px`;
  });
  track.addEventListener('mouseleave', () => $('#tlHover').classList.add('hidden'));
  $('#bufferSelect').addEventListener('change', e => { state.bufferTarget = parseInt(e.target.value, 10) || 8; save('tablo_buffer_target', state.bufferTarget); });
  const video = $('#video');
  // A caption track appears once the stream's first captions arrive: show it if captions are on
  video.textTracks.addEventListener('addtrack', () => player.applyCaptions());
  video.textTracks.addEventListener('change', () => player.keepOneTrack());
  // Rows stacked again after a pause, play or jump too, not only when the captions change
  for (const ev of ['pause', 'play', 'seeked']) {
    video.addEventListener(ev, () => {
      player.keepOneTrack();
      for (const tr of video.textTracks) if (tr.mode === 'showing') stackCues(tr, 78);
    });
  }
  video.addEventListener('play', () => { if (state.stream.held) { state.stream.held = false; player.setStatus(''); } });
  try { video.volume = Math.max(0, Math.min(1, parseFloat(store('tablo_volume', '1')))); } catch { /* default */ }
  ['play', 'pause', 'volumechange'].forEach(ev => video.addEventListener(ev, () => player.syncButtons()));
  video.addEventListener('click', () => (dual.on ? dual.paneClick('main') : player.togglePlay()));
  $('#video2').addEventListener('click', () => dual.paneClick('second'));
  $('#video2').textTracks.addEventListener('addtrack', () => player.applyCaptions());
  $('#video2').textTracks.addEventListener('change', () => player.keepOneTrack());
  video.addEventListener('dblclick', () => player.toggleFullscreen());
  $('#pbVolume').addEventListener('input', e => player.setVolume(parseFloat(e.target.value)));
  $('#pbSpeed').addEventListener('change', e => { player.setSpeed(parseFloat(e.target.value)); e.target.blur(); });
  // Don't leave player buttons focused: Space would press the button and the shortcut at once
  $('#playerTimeline').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTimeout(() => b.blur()); });
  // Recordings without a known show length still offer the next episode when the video ends.
  // A stalled stream can also fire 'ended', so only near the end of the recording itself.
  $('#video').addEventListener('ended', () => {
    const s = state.stream;
    if (s.episodeId && s.duration && player.position() >= s.duration - 90) player.offerUpNext();
  });

  window.addEventListener('hashchange', route);
  // While anything plays here (paused too), tell TabloView every minute; a stream nothing checks in
  // on for 10 minutes is closed (a TV browser switched off never says goodbye)
  setInterval(() => {
    const ids = [state.stream.sessionId, dual.s.sessionId].filter(Boolean);
    if (ids.length) api('/api/live/alive', { method: 'POST', body: aliveBody(ids) }).catch(() => {});
  }, 60000);
  // Stop the backend FFmpeg session if the tab is closed mid-playback
  window.addEventListener('pagehide', () => {
    if (state.stream.episodeId) player.saveProgress({ final: true });
    player.stopStream({ keepalive: true });
    dual.stopSession(true);  // the second channel's tuner too
    antenna.cancelScan();
    antenna.stop({ keepalive: true });  // and the antenna helper's
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Profiles (app/profiles.py): each person's own watched marks, places to resume and deleted
// recordings. With two or more, this browser asks who's watching once and remembers; every request
// says who (X-Profile). With fewer, nothing changes
// ---------------------------------------------------------------------------
const profileState = { list: [], max: 6, current: null, shows: { owners: {}, mine: [] } };
const multiProfile = () => profileState.list.length > 1;
// My shows: who set each show to record (by the library's show id, made from the title as the server
// makes it), and this person's. A show nobody set to record with profiles is everyone's
const showKey = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').trim().replace(/[-\s]+/g, '-');
const showOwners = title => profileState.shows.owners[showKey(title)] || [];
const isMyShow = title => !multiProfile() || !showOwners(title).length || profileState.shows.mine.includes(showKey(title));
// The Library, Home and Recording soon show only this person's shows (Library → My shows), or all
const onlyMine = () => multiProfile() && state.library.whose !== 'all';
const loadMyShows = () => api('/api/profiles/shows').then(r => { if (r && r.owners) profileState.shows = r; }).catch(() => {});
const profileBadge = (p, size = '') =>
  `<span class="profile-badge${size ? ` ${size}` : ''}" style="background:${esc(p.colour || '#5b8cff')}">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</span>`;

function useProfile(p) {
  profileState.current = p;
  if (p) { API_HEADERS['X-Profile'] = String(p.id); save('tv_profile', String(p.id)); }
  else delete API_HEADERS['X-Profile'];
  const chip = $('#profileChip');
  if (chip) {
    chip.classList.toggle('hidden', !p);
    chip.innerHTML = p ? `${profileBadge(p)}<span>${esc(p.name)}</span>${icon('down', 14)}` : '';
  }
}

async function loadProfiles() {
  try {
    const r = await api('/api/profiles');
    profileState.list = r.profiles || [];
    profileState.max = r.max || 6;
  } catch { profileState.list = []; }
  if (!multiProfile()) { useProfile(null); return; }
  const saved = profileState.list.find(p => String(p.id) === store('tv_profile', ''));
  useProfile(saved || await pickProfile(false) || profileState.list[0]);
  await loadMyShows();
}

// A show someone else set to record: add it to this person's shows (they watch it too: the
// Tablo then keeps its recordings for them as well), or take it off
async function setMyShow(id, mine) {
  try {
    profileState.shows = await api('/api/profiles/shows', { method: 'POST', body: JSON.stringify({ show_id: id, mine }) });
    state.shows = null;
    toast(mine ? 'Added to your shows' : 'Taken off your shows', 'success');
    route();
  } catch (err) { toast(err.message, 'error'); }
}

const ownersText = owners => owners.length ? `Set to record by ${owners.join(' and ')}` : '';

// "Who's watching?": the whole window, one big button per person
function pickProfile(cancelable = true) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'pin-screen profile-screen';
    el.innerHTML = `<div class="profile-pick">
        <h2>Who’s watching?</h2>
        <div class="profile-choices">${profileState.list.map(p => `
          <button class="profile-choice" data-id="${p.id}">${profileBadge(p, 'lg')}<span>${esc(p.name)}</span></button>`).join('')}</div>
        <p>Each person has their own watched marks, places to resume and deleted recordings. Switch any time with the name at the top of the menu.</p>
        ${cancelable ? '<button class="btn" data-id="">Cancel</button>' : ''}
      </div>`;
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-id]');
      if (!b) return;
      el.remove();
      resolve(profileState.list.find(p => String(p.id) === b.dataset.id) || null);
    });
    (document.fullscreenElement || document.body).appendChild(el);
    const mine = el.querySelector(`.profile-choice[data-id="${profileState.current ? profileState.current.id : ''}"]`) || el.querySelector('.profile-choice');
    mine && mine.focus();
  });
}

async function switchProfile() {
  const p = await pickProfile(true);
  if (!p || (profileState.current && p.id === profileState.current.id)) return;
  useProfile(p);
  location.reload();  // every page and count as this person sees them
}

// A name typed into a dialog (null if cancelled)
async function askName(title, text, value = '', label = 'Save') {
  let field;
  const ok = await openModal(`
    <div class="dialog-body">
      <div class="dialog-title">${esc(title)}</div>
      ${text ? `<div class="dialog-text">${esc(text)}</div>` : ''}
      <input class="input" id="nameInput" maxlength="20" value="${esc(value)}" autocomplete="off" style="margin-top:12px;width:100%">
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-primary" data-action="modal-ok">${esc(label)}</button>
    </div>`, { onReady: el => {
    field = el.querySelector('#nameInput');
    field.focus();
    field.select();
    field.addEventListener('keydown', e => { if (e.key === 'Enter' && field.value.trim()) closeModal(true); });
  } });
  return ok && field.value.trim() ? field.value.trim() : null;
}

// After adding or removing one: this browser keeps its person if still there, else the first
async function profilesChanged(r) {
  const was = multiProfile();
  profileState.list = r.profiles || [];
  const still = profileState.current && profileState.list.find(p => p.id === profileState.current.id);
  useProfile(multiProfile() ? (still || profileState.list[0]) : null);
  if (was !== multiProfile() || !still) location.reload();
  else route();
}

async function addProfile() {
  let first = null;
  if (!profileState.list.length) {
    first = await askName('Your name first', 'What’s been watched so far, here and in Tablo’s own apps, stays yours. Then add the other person.', '', 'Next');
    if (!first) return;
  }
  const name = await askName('Add a profile', 'Their own watched marks and places to resume start fresh.', '', 'Add');
  if (!name) return;
  try {
    await profilesChanged(await api('/api/profiles', { method: 'POST', body: JSON.stringify({ name, first_name: first }) }));
    toast(`${name} added`, 'success');
  } catch (err) { toast(err.message, 'error'); }
}

async function renameProfile(id) {
  const p = profileState.list.find(x => String(x.id) === String(id));
  const name = p && await askName('Rename', '', p.name);
  if (!name) return;
  try { await profilesChanged(await api(`/api/profiles/${p.id}/rename`, { method: 'POST', body: JSON.stringify({ name }) })); }
  catch (err) { toast(err.message, 'error'); }
}

async function removeProfile(id) {
  const p = profileState.list.find(x => String(x.id) === String(id));
  if (!p) return;
  const last = profileState.list.length === 2;
  const ok = await confirmDialog({
    title: `Remove ${p.name}?`,
    text: `What ${p.name} watched and where they stopped is forgotten. Recordings only they had deleted are deleted from your Tablo the next time someone deletes them.${last ? ' With one profile left, TabloView goes back to no profiles: no “Who’s watching?”, and Delete deletes from the Tablo straight away.' : ''}`,
    confirm: 'Remove', danger: true,
  });
  if (!ok) return;
  try { await profilesChanged(await api(`/api/profiles/${p.id}`, { method: 'DELETE' })); }
  catch (err) { toast(err.message, 'error'); }
}

function profilesCard() {
  const list = profileState.list;
  const rows = list.map(p => setRow(`<span class="profile-row">${profileBadge(p)}${esc(p.name)}${profileState.current && p.id === profileState.current.id ? ' <span class="dim">(this browser)</span>' : ''}</span>`,
    p.main ? 'What it watches is also saved on your Tablo, so Tablo’s own apps see it.' : 'What it watches is kept in TabloView.',
    `<button class="btn btn-sm" data-action="profile-rename" data-id="${p.id}">Rename</button>${p.main ? '' : ` <button class="btn btn-sm" data-action="profile-remove" data-id="${p.id}">Remove</button>`}`)).join('');
  return setCard('Profiles', 'For a household: each person has their own watched marks, places to resume and deleted recordings. Settings, recordings and the Watch list are shared.', `
    ${rows}
    ${setRow(list.length ? 'Add a profile' : 'Add profiles',
      list.length >= profileState.max ? `There can be ${profileState.max} at most.`
        : (list.length ? 'Up to six people.' : 'Starts with your name, then the other person’s. Each browser and TV then asks who’s watching, once.'),
      `<button class="btn btn-sm" data-action="profile-add" ${list.length >= profileState.max ? 'disabled' : ''}>${icon('plus', 15)}Add</button>`)}
    ${list.length ? setNote('Shows are recorded once for everyone. Whoever sets a show to record has it in My shows; to watch someone else’s, choose Add to My shows on its page. Deleting a recording deletes it for you: your Tablo keeps it until everyone with that show in My shows has watched it or deleted it too. “Delete for everyone” deletes it at once.') : ''}`);
}

// Delete: with profiles, for this person (the Tablo keeps it for the others) or for everyone.
// Returns 'me', 'everyone' or false. single: the words without profiles, as before
function askDelete({ title, single, subject, them = false, extra = '' }) {
  if (!multiProfile()) return confirmDialog({ title, text: single, confirm: 'Delete', danger: true }).then(ok => (ok ? 'everyone' : false));
  const it = them ? 'them' : 'it';
  return openModal(`
    <div class="dialog-body">
      <div class="dialog-title">${esc(title)}</div>
      <div class="dialog-text">${esc(`${subject} ${them ? 'are' : 'is'} deleted for you (${profileState.current.name}). Your Tablo keeps ${it} until everyone who watches the show has watched ${it} or deleted ${it} too.${extra}`)}</div>
    </div>
    <div class="dialog-foot">
      <button class="btn" data-action="modal-cancel">Cancel</button>
      <button class="btn btn-danger" data-action="modal-choice" data-value="everyone">Delete for everyone</button>
      <button class="btn btn-primary" data-action="modal-choice" data-value="me" data-autofocus>Delete for me</button>
    </div>`);
}

// What a delete did: gone from the Tablo, or only hidden for this person (with Undo for one)
function deletedToast(res, n, word = 'recording', undoId = null) {
  const hidden = (res.hidden_ids || (res.hidden ? [res.deleted_id] : [])).length;
  if (!hidden) { toast(n === 1 ? `${word[0].toUpperCase()}${word.slice(1)} deleted` : `Deleted ${plural(n, word)}`, 'success'); return; }
  const who = (res.waiting_on || []).join(' and ');
  const msg = `${n === 1 ? 'Deleted for you' : `Deleted ${plural(n, word)} for you`}.${who ? ` Kept on the Tablo for ${who}.` : ''}`;
  if (undoId) actionToast(msg, 'Undo', () => unhideRecording(undoId));
  else toast(msg, 'success', 6000);
}

async function unhideRecording(id) {
  try {
    await api('/api/profiles/unhide', { method: 'POST', body: JSON.stringify({ episode_id: id }) });
    state.shows = null;
    route();
  } catch (err) { toast(err.message, 'error'); }
}

// A show's page, with profiles: this person's deleted recordings the Tablo still has, and who for
async function showHiddenByMe(showId) {
  const slot = $('#hiddenByMe');
  if (!slot || !multiProfile()) return;
  let eps = [];
  try { eps = (await api(`/api/profiles/hidden?show_id=${encodeURIComponent(showId)}`)).episodes || []; } catch { return; }
  if (!eps.length || !$('#hiddenByMe')) return;
  slot.innerHTML = `
    <div class="hidden-by-me">
      <div class="section-title">Deleted by you, still on the Tablo <span class="dim">(${eps.length})</span></div>
      ${eps.map(e => `<div class="hidden-row">
          <span>${esc(fmt.se(e.season_number, e.episode_number) ? `${fmt.se(e.season_number, e.episode_number)} · ` : '')}${esc(e.title || fmt.day(e.air_date))}</span>
          <span class="dim">${e.waiting_on.length ? `Waiting on ${esc(e.waiting_on.join(' and '))}` : 'Deleted from the Tablo next time anyone deletes it'}</span>
          <button class="btn btn-sm" data-action="profile-unhide" data-id="${esc(e.id)}">Bring back</button>
        </div>`).join('')}
    </div>`;
}

async function init() {
  // This browser chose TV view (Settings → Appearance, or by opening /tv): go straight there
  if (store('tv_view', 'pc') === 'tv') { location.replace('/tv'); return; }
  hydrateIcons();
  wireEvents();
  await loadStatus();
  await loadProfiles();
  api('/api/settings').then(s => { state.stopAfterSearch = s.stop_after_search !== false; }).catch(() => {});
  // Opened without a page in the address (the tray, a bookmark to the site): the chosen start page
  const start = store('tv_start_page', 'home');
  if ((!location.hash || location.hash === '#/' || location.hash === '#') && start !== 'home'
      && START_PAGES.some(([v]) => v === start)) {
    history.replaceState(null, '', `#/${start}`);
  }
  route();
  showWhatsNew();
  loadStorage();
  loadShows().catch(() => {});  // the Library count in the sidebar, whichever page opened first
  loadScheduled().catch(() => {});
  loadWatchCount();
  if (state.status && state.status.authenticated) checkTuners();
  setInterval(() => { if (!document.hidden && state.status && state.status.authenticated) checkTuners(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.status && state.status.authenticated) checkTuners(); });
  // Click anywhere else: close the tuner list
  document.addEventListener('mousedown', e => {
    if (!e.target.closest('#tunerPanel, #tunerPill')) $('#tunerPanel').classList.add('hidden');
  });
  api('/api/exports').then(({ jobs }) => setActiveExports(jobs.filter(j => j.status === 'downloading' || j.status === 'pending').length)).catch(() => {});
  setInterval(pollStatus, 5000);
  setInterval(() => setSyncState(state.isSyncing), 60000);
  checkReminders();
  setInterval(checkReminders, 30000);
  checkForUpdate();
  setInterval(() => checkForUpdate(), 6 * 3600 * 1000);
  api('/api/system/info').then(showTimeZoneBanner).catch(() => {});
}

document.addEventListener('DOMContentLoaded', init);
