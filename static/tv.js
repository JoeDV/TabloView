// TabloView TV: Home, Library, Live TV, the Watch list and Coming up for the TabloView TV app and TV
// browsers (TV Bro, Silk...), driven by a remote: arrows move between big tiles, Left past the first
// one opens the menu, OK picks, Back goes back. Screens are hash routes, so the browser's own Back
// button works too. The Guide, series scheduling, settings and exports stay on the PC page. Uses the
// same API and streams as the PC page.

// hls.min.js (609 KB, only for playing) loads deferred, so pages draw without waiting for it. Deferred
// scripts have all run by DOMContentLoaded: playback started before then (a link straight to a
// recording, answered quickly) waits for it
const hlsLoaded = document.readyState === 'loading'
  ? new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
let hlsReady = document.readyState !== 'loading';
hlsLoaded.then(() => { hlsReady = true; });

const $ = sel => document.querySelector(sel);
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
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, options = {}) {
  // credentials: before Chrome 72, fetch() left cookies out unless asked, so the PIN sign-in's cookie
  // was thrown away and an older TV asked for the PIN on every load (issue #9). (The default since)
  const res = await fetch(url, { credentials: 'same-origin', headers: API_HEADERS, ...options });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && (data.code === 'pin_required' || data.code === 'pin_not_set')) showPin(data.code);
    const detail = Array.isArray(data.detail) ? `TabloView couldn't do that (${(data.detail[0] && data.detail[0].msg) || 'not accepted'})` : data.detail;
    throw Object.assign(new Error(detail || `${res.status} ${res.statusText}`), { status: res.status, code: data.code });
  }
  return res.json();
}

const fmt = {
  clock: s => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  },
  mins: s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; },
  day: iso => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
  time: d => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  se: (s, e) => (s > 0 && e > 0 ? `S${s} E${e}` : ''),
  // Today, Tomorrow, or the day
  dayLabel: iso => {
    const d = new Date(iso), today = new Date();
    const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  },
};

// The menu's pictures (the PC page's icons)
const ICONS = {
  logo: '<rect x="2" y="6" width="20" height="15" rx="3" fill="currentColor" stroke="none"/><path d="m8 2 4 4 4-4"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  library: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  live: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  queue: '<path d="M3 6h13M3 12h9M3 18h9"/><path d="M16 12.5v6.8a.5.5 0 0 0 .77.42l5-3.4a.5.5 0 0 0 0-.84l-5-3.4a.5.5 0 0 0-.77.42z" fill="currentColor" stroke="none"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
  phone: '<rect width="12" height="20" x="6" y="2" rx="2"/><path d="M11 18h2"/>',
  antenna: '<path d="M2 12 7 2M7 12l5-10M12 12l5-10M17 12l5-10M4.5 7h15M12 16v6"/><path d="M2 12h20"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  flag: '<path d="M4 22V4c2-1.3 4-2 6-1.4S14 5 16 5s3-.5 4-1v11c-1 .5-2 1-4 1s-4-2.4-6-3-4 .1-6 1.4"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

const state = {
  live: null,        // /api/live/epg
  liveAt: 0,         // when it was read (loadLive reads it again after LIVE_FRESH_MS)
  liveTab: 'ota',    // Antenna or Streaming channels
  shapes: {},        // picture shapes per channel, chosen on the PC (Settings page player)
  stopAfterSearch: true,  // searching stops where you land (the PC's Settings → Playback)
  focus: {},         // screen -> data-key focused last, so Back returns to the same tile
  eps: new Map(),    // recordings seen on any screen, by ID: what a recording's page shows
  shows: {},         // show ID -> /api/shows/episodes, for switching seasons without asking again
  season: {},        // show ID -> the season showing
  // Shared with the PC page in the same browser: captions on or off, and playing the next episode
  captions: stored('tablo_cc', '0') === '1',
  autoplay: stored('tablo_autoplay', '1') !== '0',
};

function stored(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

// ---------------------------------------------------------------------------
// Moving with the arrows: to the nearest focusable thing in that direction
// ---------------------------------------------------------------------------
function focusables() {
  const scope = !$('#dialog').classList.contains('hidden') ? $('#dialog') : document;
  return [...scope.querySelectorAll('.f')].filter(el => el.offsetParent !== null && !el.disabled);
}

function focusEl(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  // A row of tiles (Home): the row goes to the top of the screen with its heading, the first one
  // all the way up. Centred, a tile left the row above cut in half on a wide screen, and the first
  // row's heading off the top (2026-11-22)
  const shelf = el.closest('.shelf');
  const screen = $('#screen');
  if (shelf && screen.contains(shelf)) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });  // (along the row)
    const first = shelf === screen.querySelector('.shelf');
    const top = shelf.getBoundingClientRect().top - screen.getBoundingClientRect().top + screen.scrollTop;
    screen.scrollTo({ top: first ? 0 : Math.max(0, top - 8), behavior: 'smooth' });
  } else {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }
  if (el.dataset.key && !el.closest('.rail') && !el.closest('.dialog')) state.focus[location.hash || '#/'] = el.dataset.key;
}

const inRail = el => !!(el && el.closest && el.closest('.rail'));
const dialogOpen = () => !$('#dialog').classList.contains('hidden');

// Into the menu, on the page showing
function focusRail() {
  const items = [...document.querySelectorAll('.rail .f')];
  focusEl(items.find(el => el.classList.contains('active')) || items[0]);
}

// Back onto the page, where it was
function focusContent() {
  const all = focusables().filter(el => !inRail(el));
  const key = state.focus[location.hash || '#/'];
  focusEl((key && all.find(el => el.dataset.key === key)) || all[0]);
}

function move(dir) {
  const all = focusables();
  const cur = document.activeElement && all.includes(document.activeElement) ? document.activeElement : null;
  if (!cur) { focusEl(all.find(el => !inRail(el)) || all[0]); return; }
  // The menu goes up and down; Right goes back onto the page. The page's arrows stay on the page,
  // except Left past the first thing in a row, which opens the menu.
  const rail = !dialogOpen() && inRail(cur);
  if (!rail && !dialogOpen() && cur.closest('#epg') && guideMove(cur, dir)) return;
  if (rail && dir === 'right') { focusContent(); return; }
  if (rail && dir === 'left') return;
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of all) {
    if (el === cur || inRail(el) !== rail) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    let main, cross;
    // Left and right stay in the same row
    const sameRow = b.top < a.bottom - 2 && b.bottom > a.top + 2;
    if (dir === 'right') { if (b.left < a.right - 2 || !sameRow) continue; main = b.left - a.right; cross = Math.abs(by - ay); }
    else if (dir === 'left') { if (b.right > a.left + 2 || !sameRow) continue; main = a.left - b.right; cross = Math.abs(by - ay); }
    else if (dir === 'down') { if (b.top < a.bottom - 2) continue; main = b.top - a.bottom; cross = Math.abs(bx - ax); }
    else { if (b.bottom > a.top + 2) continue; main = a.top - b.bottom; cross = Math.abs(bx - ax); }
    // Straight across matters most: a tile in the next row beats one far along the same row
    const score = main + cross * 2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) focusEl(best);
  else if (dir === 'left' && !rail && !dialogOpen() && !player.mini) focusRail();
}

// Channel ▲ ▼ (Page Up/Down) off the player: the highlight goes a screenful up or down. The browser
// scrolled the page and left the highlight behind, so OK then opened the channel it started on.
// It stays in the list it's in (the channels, the Guide), stopping at its first or last row
function pageMove(dir) {
  const cur = document.activeElement;
  if (!cur || !focusables().includes(cur) || inRail(cur)) { move(dir); return; }
  const list = cur.closest('#epg, .rows');
  const start = cur.getBoundingClientRect();
  const screenful = window.innerHeight * 0.8;
  for (let i = 0; i < 60; i++) {
    const before = document.activeElement;
    move(dir);
    const now = document.activeElement;
    if (now === before) break;
    if (inRail(now) || (list && !list.contains(now))) { focusEl(before); break; }
    if (Math.abs(now.getBoundingClientRect().top - start.top) >= screenful) break;
  }
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------
// The screens the menu opens; others (a show, a recording) are reached from them, and Back returns
const TOP_SCREENS = ['#/', '#/library', '#/live', '#/watchlist', '#/upcoming', '#/antenna'];
const START_SCREENS = TOP_SCREENS.filter(h => h !== '#/antenna');  // (a tool for an afternoon, not a place to open on)

// The page TabloView opens on, on this TV (Menu → Start on): Home unless another was chosen. Back
// from it leaves, as from Home
function startScreen() {
  const s = stored('tv_start', '#/');
  return START_SCREENS.includes(s) ? s : '#/';
}

async function chooseStart() {
  const now = startScreen();
  const pick = await choose('Start on', 'The page TabloView opens on, on this TV.',
    START_SCREENS.map(h => ({ label: (h === now ? '✓ ' : '') + PAGE_NAMES[h], value: h, primary: h === now })));
  if (!pick) return;
  try { localStorage.setItem('tv_start', pick); } catch { /* not kept: opens on Home */ }
}

function setScreen(html, tab) {
  document.querySelectorAll('.nav').forEach(t => t.classList.toggle('active', t.dataset.go === tab));
  $('#screen').innerHTML = html;
  $('#screen').scrollTop = 0;
  // Onto the page where it was last, or its first tile. While it's loading (nothing to pick yet),
  // the highlight stays where it is: in the menu, if a page was just picked there
  const key = state.focus[location.hash || '#/'];
  const all = focusables().filter(el => !inRail(el));
  const el = (key && all.find(x => x.dataset.key === key)) || all[0];
  if (el && !dialogOpen()) focusEl(el);
}

// Back a page. Where stepping back doesn't change the page (the TV app on a phone; or an extra copy
// of this page left behind when the player closed itself there), go to fallback instead
function goBack(fallback) {
  const h = location.hash;
  history.back();
  setTimeout(() => { if (location.hash === h) location.replace(fallback); }, 400);
}

// Where Back goes from this page when stepping back doesn't: a recording to its show, a show to the Library
function parentOf(h) {
  if (h.startsWith('#/ep/')) {
    const e = state.eps.get(decodeURIComponent(h.slice(5)));
    return e && e.show_id ? `#/show/${encodeURIComponent(e.show_id)}` : '#/library';
  }
  return h.startsWith('#/show/') ? '#/library' : startScreen();
}

function remember(eps) { for (const e of eps) state.eps.set(e.id, e); return eps; }

function loading(tab) { setScreen('<div class="empty">Loading…</div>', tab); }

function failed(err, tab) {
  if (err.code === 'pin_required' || err.code === 'pin_not_set') return;  // the PIN screen is up
  setScreen(`<div class="empty">Couldn't load this: ${esc(err.message)}<br><button class="btn primary f" data-act="reload">Try again</button></div>`, tab);
}

const progressBar = (pos, dur) => (pos > 30 && dur ? `<div class="progress"><div style="width:${Math.min(100, (pos / dur) * 100)}%"></div></div>` : '');
// Tiles get pictures as 640-wide copies kept by TabloView (app/images.py), quicker for a TV stick to
// load and decode: the Tablo's are 1920x1080; the guide's, from Tablo's picture server, were 600-900 KB
// each (a poster 3 MB). full: a show's page and an episode's, most of the screen wide
function smallArt(url) {
  if (url.startsWith('/api/images/')) return `${url}${url.includes('?') ? '&' : '?'}w=640`;
  return url.startsWith('https://lighthousetv-cdn.ewscloud.com/') ? `/api/art?u=${encodeURIComponent(url)}` : url;
}
const art = (url, full = false) => (url ? `style="background-image:url('${esc(full ? url : smallArt(url))}')"` : '');

const epLine = e => [fmt.se(e.season_number, e.episode_number), e.title && e.title !== e.show_title ? e.title : ''].filter(Boolean).join(' · ');
// How long a recording is: what was recorded, or while it's recording, the time it's set to record
const recLength = e => e.length || e.actual_duration || e.duration;
const timeLeft = e => (e.position > 30 && e.status !== 'Watched' && e.duration ? `${fmt.mins(recLength(e) - e.position)} left` : '');

// How a recording turned out, as the PC's Library says it: recording now, failed, partial or short;
// the commercial breaks found (or being found) and signal dropouts; protected
function recTags(e) {
  const tags = [];
  const mins = Math.round((e.actual_duration || 0) / 60);
  if (e.recording_state === 'recording') tags.push(['live', '● Recording']);
  else if (e.recording_state === 'failed') {
    // The Tablo can keep going after losing the signal: then nothing's cut short, but parts may be missing
    if (e.duration && (e.actual_duration || 0) >= e.duration - 60) tags.push(['caution', 'Signal problems']);
    else tags.push(mins > 0 ? ['caution', `Partial · ${mins}m`] : ['warn', 'Failed']);
  } else if (e.ended_early) tags.push(['caution', `Short · ${mins}m`]);
  if (e.commercials === 'done' && e.commercial_breaks) tags.push(['ads', `▶▶ ${e.commercial_breaks === 1 ? '1 break' : `${e.commercial_breaks} breaks`}`]);
  else if (e.commercials === 'done') tags.push(['', 'No breaks found']);
  else if (e.commercials === 'analyzing') tags.push(['', 'Finding commercials']);
  else if (e.commercials === 'queued') tags.push(['', 'Commercials: waiting']);
  else if (e.commercials === 'failed') tags.push(['', 'Commercials: couldn’t look']);
  if (e.finding_dropouts) tags.push(['', 'Checking signal']);
  else if ((e.dropouts || []).length) tags.push(['caution', e.dropouts.length === 1 ? '1 dropout' : `${e.dropouts.length} dropouts`]);
  if (e.protected) tags.push(['', 'Protected']);
  return tags.map(([kind, text]) => `<span class="tag ${kind}">${esc(text)}</span>`).join('');
}
const chNum = c => (c.major > 0 ? `${c.major}.${c.minor}` : '');

// Home: rows to scroll along (Continue watching, On now, Recently recorded, Recording soon, Guide
// alerts), as on the PC
const HOME_ROWS = ['continue', 'onnow', 'recent', 'soon', 'alerts'];  // TV view's rows, as designed

async function showHome() {
  loading('#/');
  if (multiProfile()) await loadMyShows();
  const [progress, shows, , upcoming, settings, alerts] = await Promise.allSettled([
    api('/api/episodes/in_progress'), api('/api/shows'), loadLive(), api('/api/guide/upcoming'), api('/api/settings'),
    api('/api/guide/alerts'),
  ]);
  if (progress.status === 'rejected' && shows.status === 'rejected') return failed(progress.reason, '#/');
  // The rows in the order chosen under Customize on the PC's Home, without the ones turned off there
  const prefs = settings.status === 'fulfilled' ? settings.value : {};
  const hidden = new Set(prefs.home_hidden || []);
  const order = prefs.home_order || [];
  const shelves = {};
  const shelf = (id, title, tiles) => {
    if (tiles.length && !hidden.has(id)) shelves[id] = `<section class="shelf"><h2>${esc(title)}</h2><div class="strip">${tiles.join('')}</div></section>`;
  };

  const eps = remember(progress.status === 'fulfilled' ? progress.value.episodes || [] : []);
  shelf('continue', 'Continue watching', eps.map(e => `
    <button class="tile f" data-go="#/ep/${encodeURIComponent(e.id)}" data-key="cw-${esc(e.id)}">
      <div class="art" ${art(e.snapshot_url || e.backdrop_url || e.cover_url)}>${progressBar(e.position, e.duration)}</div>
      <div class="label"><div class="name">${esc(e.show_title)}</div>
        <div class="meta">${esc([epLine(e), timeLeft(e)].filter(Boolean).join(' · '))}</div></div>
    </button>`));

  // On now: the Tablo's favorite channels if there are any, else the antenna ones, and More channels
  // starred on the PC, with room kept for them (16 at most, as on the PC's Home)
  const channels = (state.live && state.live.channels) || [];
  const fav = channels.some(c => c.favorite && c.kind !== 'extra');
  const now = Date.now();
  const extras = channels.filter(c => c.kind === 'extra' && c.favorite && !c.hidden && nowNext(c, now).now).slice(0, 8);
  const base = channels.filter(c => c.kind !== 'extra' && (fav ? c.favorite : c.kind === 'ota') && nowNext(c, now).now);
  shelf('onnow', fav ? 'On now · Your favorite channels' : 'On now', [...base.slice(0, 16 - extras.length), ...extras].map(c => {
    const on = nowNext(c, now).now;
    const start = new Date(on.air_datetime).getTime();
    const pct = on.duration ? Math.min(100, ((now - start) / (on.duration * 1000)) * 100) : 0;
    return `<button class="tile f" data-act="tune" data-id="${esc(c.channel_id)}" data-key="on-${esc(c.channel_id)}">
      <div class="art"><div class="logo">${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="">` : esc(c.call_sign || c.name)}</div>
        <div class="now-bar"><div style="width:${pct}%"></div></div></div>
      <div class="label"><div class="name">${esc(on.title)}${on.recording_now ? '<span class="rec">● REC</span>' : ''}</div>
        <div class="meta">${esc([chNum(c), c.name].filter(Boolean).join(' '))} · until ${esc(fmt.time(start + on.duration * 1000))}</div></div>
    </button>`;
  }));

  const recent = (shows.status === 'fulfilled' ? shows.value.shows || [] : []).filter(s => !onlyMine() || s.mine !== false)
    .sort((a, b) => String(b.latest_recording_date || '').localeCompare(String(a.latest_recording_date || ''))).slice(0, 20);
  shelf('recent', 'Recently recorded', recent.map(s => showTile(s, 'wide', 'rr')));

  // What the Tablo will record in the next 48 hours
  const horizon = now + 48 * 3600000;
  const soon = (upcoming.status === 'fulfilled' ? upcoming.value.recordings || [] : [])
    .filter(a => new Date(a.air_datetime).getTime() < horizon && (!onlyMine() || isMyShow(a.show_title))).slice(0, 12);
  shelf('soon', 'Recording soon', soon.map((a, i) => {
    const t = new Date(a.air_datetime).getTime();
    const when = t <= now ? '<span class="tag live">REC</span>' : esc(`${fmt.dayLabel(a.air_datetime)} ${fmt.time(t)}`);
    return `<button class="tile f" data-go="#/upcoming" data-key="rs-${i}">
      <div class="art" ${art(a.backdrop_url || a.cover_url)}></div>
      <div class="label"><div class="name">${esc(a.show_title)}${a.wont_record || a.missed_new ? '<span class="tag warn">Won\'t record</span>' : ''}</div>
        <div class="meta">${when} · ${esc([a.channel_number, a.channel_call_sign].filter(Boolean).join(' '))}</div></div>
    </button>`;
  }));

  // Guide alerts: shows coming up with one of the words set on the PC (Home → Guide alerts there),
  // up to 4 a word as on the PC's Home. Only when something's found
  const perWord = {};
  state.alerts = (alerts.status === 'fulfilled' ? alerts.value.matches || [] : [])
    .filter(a => (perWord[a.alert] = (perWord[a.alert] || 0) + 1) <= 4).slice(0, 12);
  shelf('alerts', 'Guide alerts', state.alerts.map((a, i) => {
    const t = new Date(a.air_datetime).getTime();
    const when = t <= now ? '<span class="tag live">On now</span>' : esc(`${fmt.dayLabel(a.air_datetime)} ${fmt.time(t)}`);
    const what = [fmt.se(a.season_number, a.episode_number), a.episode_title].filter(Boolean).join(' · ');
    return `<button class="tile f" data-act="alert" data-i="${i}" data-key="al-${esc(a.path)}">
      <div class="art" ${art(a.backdrop_url || a.cover_url)}>${a.scheduled ? '<span class="badge rec">● Set to record</span>' : ''}</div>
      <div class="label"><div class="name">${esc(a.show_title)}</div>
        <div class="meta">${when} · ${esc([a.channel_call_sign, what || `“${a.alert}”`].filter(Boolean).join(' · '))}</div></div>
    </button>`;
  }));

  const ids = Object.keys(shelves).sort((a, b) => rank(a) - rank(b));
  function rank(id) { const i = order.indexOf(id); return i < 0 ? 100 + HOME_ROWS.indexOf(id) : i; }
  if (!ids.length) {
    return setScreen(`<div class="empty">Nothing here yet.<br>
      <button class="btn primary f" data-go="#/library" data-key="go-lib">Go to your Library</button></div>`, '#/');
  }
  setScreen(ids.map(id => shelves[id]).join(''), '#/');
}

function showTile(s, layout, prefix) {
  return `<button class="tile f" data-go="#/show/${encodeURIComponent(s.id)}" data-key="${prefix}-${esc(s.id)}">
    <div class="art" ${art(layout === 'wide' ? s.backdrop_url || s.cover_url : s.cover_url || s.backdrop_url)}>${s.unwatched_count ? `<span class="badge">${s.unwatched_count}</span>` : ''}${s.recording_now ? '<span class="badge rec">● Recording now</span>' : ''}</div>
    <div class="label"><div class="name">${esc(s.title)}</div>
      <div class="meta">${s.episode_count === 1 ? '1 recording' : `${s.episode_count} recordings`}</div></div>
  </button>`;
}

// The Library's choices, kept in this browser: wide pictures or posters (the same choice as the PC
// Library's), newest first or A to Z, and all shows or only ones with something not watched yet
function libraryPrefs() {
  const get = (k, d) => stored(k, d);
  return { layout: get('tv_lib_layout', 'wide') === 'posters' ? 'posters' : 'wide', sort: get('tv_lib_sort', 'recent') === 'az' ? 'az' : 'recent', unwatched: get('tv_lib_unwatched', '0') === '1' };
}

async function showLibrary() {
  loading('#/library');
  let shows;
  try { shows = (await api('/api/shows')).shows || []; } catch (err) { return failed(err, '#/library'); }
  if (!shows.length) return setScreen('<div class="empty">No recordings yet.</div>', '#/library');
  const p = libraryPrefs();
  const all = shows.length;
  if (onlyMine()) shows = shows.filter(s => s.mine !== false);
  if (p.unwatched) shows = shows.filter(s => s.unwatched_count > 0);
  // A to Z without "The", "A" or "An", as on the PC
  const bare = t => String(t || '').replace(/^(the|an|a)\s+/i, '');
  if (p.sort === 'az') shows.sort((a, b) => bare(a.title).localeCompare(bare(b.title)));
  else shows.sort((a, b) => String(b.latest_recording_date || '').localeCompare(String(a.latest_recording_date || '')));
  const opt = (key, value, label, on) => `<button class="btn f ${on ? 'primary' : ''}" data-act="lib-opt" data-opt="${key}" data-value="${value}" data-key="lib-${key}-${value}">${label}</button>`;
  setScreen(`<h1>Library</h1>
    <div class="subtabs">
      ${opt('layout', 'wide', 'Wide', p.layout === 'wide')}${opt('layout', 'posters', 'Posters', p.layout === 'posters')}<span class="gap"></span>
      ${opt('sort', 'recent', 'Newest', p.sort === 'recent')}${opt('sort', 'az', 'A to Z', p.sort === 'az')}<span class="gap"></span>
      ${opt('unwatched', p.unwatched ? '0' : '1', p.unwatched ? '✓ Not watched only' : 'Not watched only', p.unwatched)}
      ${multiProfile() ? `<span class="gap"></span>${opt('whose', 'mine', 'My shows', onlyMine())}${opt('whose', 'all', 'All shows', !onlyMine())}` : ''}
    </div>
    ${shows.length ? `<div class="grid ${p.layout}">${shows.map(s => showTile(s, p.layout, 'show')).join('')}</div>`
      : `<div class="empty">${onlyMine() && all ? 'None of your shows here yet. Shows you set to record, or watch, show up here. The rest are under All shows.' : 'Everything here has been watched.'}</div>`}`, '#/library');
}

const seasonOf = e => (Number(e.season_number) > 0 ? Number(e.season_number) : 0);

async function showShow(id) {
  loading('#/library');
  let d;
  try { d = await api(`/api/shows/episodes?show_id=${encodeURIComponent(id)}`); } catch (err) { return failed(err, '#/library'); }
  state.shows[id] = d;
  renderShow(id);
}

// A show: its picture and description, then its episodes in the show's own order (oldest first, as
// on the PC), a season at a time when there are several
function renderShow(id) {
  const d = state.shows[id];
  const show = d.show || {};
  const all = remember(d.episodes || []);
  const justDeleted = !!state.leaveIfEmpty && state.leaveIfEmpty.id === id && Date.now() - state.leaveIfEmpty.at < 5000;
  state.leaveIfEmpty = null;
  if (!all.length && justDeleted) {
    // Its last recording was just deleted here: back where you came from (Home, the Library), not
    // an empty show page. (Opening a show with nothing in it still shows it.)
    if (history.length > 1) goBack('#/library'); else location.replace('#/library');
    return;
  }
  const seasons = [...new Set(all.map(seasonOf))].sort((a, b) => a - b);
  // Opening a show the first time: start at the first one not watched yet, not the oldest
  const firstNew = all.find(e => e.status !== 'Watched' && e.recording_state !== 'recording');
  if (!(id in state.season) || !seasons.includes(state.season[id])) state.season[id] = firstNew ? seasonOf(firstNew) : seasons[seasons.length - 1];
  const season = state.season[id];
  const eps = seasons.length > 1 ? all.filter(e => seasonOf(e) === season) : all;
  const at = location.hash;
  if (firstNew && eps.includes(firstNew) && !state.focus[at]) state.focus[at] = `ep-${firstNew.id}`;
  const unwatched = all.filter(e => e.status !== 'Watched').length;
  // Watched ones can go in one press (protected recordings are kept), as on the PC
  const deletable = all.filter(e => e.status === 'Watched' && !e.protected).length;
  setScreen(`<div class="show-head" ${art(show.backdrop_url || show.cover_url, true)}>
      <h1>${esc(d.show_title || show.title || '')}</h1>
      <div class="dim">${all.length === 1 ? '1 recording' : `${all.length} recordings`}${unwatched ? ` · ${unwatched} not watched` : ''}${scheduleNote(d.show_title || show.title, show.category)}</div>
      ${show.description ? `<p class="desc">${esc(show.description)}</p>` : ''}
      ${streamingLine(d.show_title || show.title, show.category)}
      ${multiProfile() && (show.owners || []).length ? `<div class="dim">Set to record by ${esc(show.owners.join(' and '))}</div>` : ''}
      <div class="actions" style="margin-top:1vw">
        <button class="btn f ${show.find_commercials ? 'primary' : ''}" data-act="show-commercials" data-show="${esc(id)}" data-on="${show.find_commercials ? '0' : '1'}" data-key="show-commercials">${show.find_commercials ? '✓ Skip commercials' : 'Skip commercials'}</button>
        ${multiProfile() && show.mine === false ? `<button class="btn f" data-act="my-show" data-show="${esc(id)}" data-key="my-show">Add to My shows</button>` : ''}
        ${deletable ? `<button class="btn f" data-act="delete-watched" data-show="${esc(id)}" data-count="${deletable}" data-key="delete-watched">Delete watched (${deletable})</button>` : ''}</div>
    </div>
    ${seasons.length > 1 ? `<div class="subtabs">${seasons.map(n => `<button class="btn f ${n === season ? 'primary' : ''}" data-act="season" data-show="${esc(id)}" data-season="${n}" data-key="season-${n}">${n ? `Season ${n}` : 'Other'}</button>`).join('')}</div>` : ''}
    ${eps.length ? `<div class="rows">${eps.map(e => {
      const watched = e.status === 'Watched';
      return `<button class="row f" data-go="#/ep/${encodeURIComponent(e.id)}" data-key="ep-${esc(e.id)}">
        <div class="thumb" ${art(e.snapshot_url)}>${progressBar(watched ? 0 : e.position, e.duration)}</div>
        <div class="body"><div class="name">${watched ? '' : '<span class="dot"></span>'}${esc([fmt.se(e.season_number, e.episode_number), e.title].filter(Boolean).join(' · '))}${recTags(e)}</div>
          <div class="meta">${esc([e.air_date ? fmt.day(e.air_date) : '', e.duration ? fmt.mins(recLength(e)) : '', timeLeft(e), e.channel_name].filter(Boolean).join(' · '))}</div></div>
      </button>`;
    }).join('')}</div>` : '<div class="empty">No recordings left.</div>'}`, '#/library');
}

// "Ended", "Returns Mar 3" or "Return date not announced", as on the PC (TVmaze). Asked once per title.
const scheduleAnswers = {};
function scheduleNote(title, category) {
  if (!title || (category && category !== 'series')) return '';
  if (!(title in scheduleAnswers)) {
    scheduleAnswers[title] = null;
    api(`/api/show_schedule?title=${encodeURIComponent(title)}`)
      .then(r => {
        scheduleAnswers[title] = r.schedule;
        const note = $('#schedule');
        if (note && note.getAttribute('data-for') === title) note.textContent = scheduleWords(r.schedule) ? ` · ${scheduleWords(r.schedule)}` : '';
      })
      .catch(() => { delete scheduleAnswers[title]; });
  }
  const words = scheduleWords(scheduleAnswers[title]);
  return `<span id="schedule" data-for="${esc(title)}">${words ? ` · ${esc(words)}` : ''}</span>`;
}

function scheduleWords(a) {
  if (!a) return '';
  if (a.status === 'Ended') return `Ended${a.previous ? ` ${a.previous.date.slice(0, 4)}` : ''}`;
  if (a.next) {
    const day = new Date(`${a.next.date}T12:00:00`);
    if ((day - Date.now()) / 86400000 <= 14) return '';
    const opts = { month: 'short', day: 'numeric' };
    if (day.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return `Returns ${day.toLocaleDateString(undefined, opts)}`;
  }
  return a.status === 'To Be Determined' ? 'Return date not announced' : '';
}

// Where the show is streaming, as on the PC (TMDB, only when the PC has the user's own key). Asked once
// per title; the answer fills the line when it comes. Plain text: there's nothing to click on a TV.
const streamingAnswers = {};
function streamingLine(title, category) {
  if (!title || category === 'sports') return '';
  const kind = category === 'movies' ? 'movie' : 'tv';
  const k = `${kind}|${title}`;
  if (!(k in streamingAnswers)) {
    streamingAnswers[k] = null;
    api(`/api/streaming?title=${encodeURIComponent(title)}&kind=${kind}`)
      .then(r => {
        streamingAnswers[k] = r.streaming;
        const line = $('#streaming');
        if (line && line.getAttribute('data-for') === k) line.innerHTML = streamingText(r.streaming);
      })
      .catch(() => { delete streamingAnswers[k]; });
  }
  return `<p class="streaming" id="streaming" data-for="${esc(k)}">${streamingText(streamingAnswers[k])}</p>`;
}

function streamingText(a) {
  if (!a || !a.services || !a.services.length) return '';
  return `Streaming on ${a.services.map(s => `<b>${esc(s.name)}</b>${s.free ? ' (free)' : ''}`).join(', ')} <span class="dim">(listings from JustWatch)</span>`;
}

// Profiles (app/profiles.py): with two or more, the TV asks who's watching once and remembers; every
// request says who (X-Profile). Their own watched marks, places to resume and deleted recordings
const profiles = { list: [], current: null, shows: { owners: {}, mine: [] } };
const multiProfile = () => profiles.list.length > 1;
// My shows (as on the PC): who set each show to record, by its library id; a show nobody set to
// record with profiles is everyone's
// (The same key as the PC page's. Its \p{L} pattern is built at run time: written as a /.../u
// literal it's a syntax error before Chrome 64, and the whole page failed to load on a 2019 LG TV,
// issue #9. There, letters with accents, Greek and Cyrillic stand in for "any letter")
const NOT_KEY = (() => {
  try { return new RegExp('[^\\p{L}\\p{N}_\\s-]', 'gu'); } catch { return /[^0-9a-z_\s\u00aa\u00b5\u00ba\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u0370-\u03ff\u0400-\u04ff-]/g; }
})();
const showKey = t => String(t || '').toLowerCase().replace(NOT_KEY, '').trim().replace(/[-\s]+/g, '-');
const isMyShow = title => {
  if (!multiProfile()) return true;
  const k = showKey(title);
  return !(profiles.shows.owners[k] || []).length || profiles.shows.mine.includes(k);
};
const onlyMine = () => multiProfile() && stored('tv_lib_whose', 'mine') !== 'all';
const loadMyShows = () => api('/api/profiles/shows').then(r => { if (r && r.owners) profiles.shows = r; }).catch(() => {});

function useProfile(p) {
  profiles.current = p;
  if (p) {
    API_HEADERS['X-Profile'] = String(p.id);
    try { localStorage.setItem('tv_profile', String(p.id)); } catch { /* asked again next time */ }
  } else delete API_HEADERS['X-Profile'];
  const nav = $('#profileNav');
  if (nav) {
    nav.classList.toggle('hidden', !p);
    nav.innerHTML = p ? `<i class="profile-dot" style="background:${esc(p.colour || '#5b8cff')}">${esc(p.name.charAt(0).toUpperCase())}</i><span>${esc(p.name)}</span>` : '';
  }
}

const pickProfile = cancel => choose('Who’s watching?', 'Each person has their own watched marks, places to resume and deleted recordings.',
  [...profiles.list.map(p => ({ label: p.name, value: p, primary: profiles.current ? p.id === profiles.current.id : p.main })),
    ...(cancel ? [{ label: 'Cancel', value: null }] : [])]);

async function loadProfiles() {
  try { profiles.list = (await api('/api/profiles')).profiles || []; } catch { profiles.list = []; }
  if (!multiProfile()) { useProfile(null); return; }
  let saved = null;
  try { saved = profiles.list.find(p => String(p.id) === localStorage.getItem('tv_profile')); } catch { /* ask */ }
  useProfile(saved || await pickProfile(false) || profiles.list[0]);
  await loadMyShows();
}

// Several Tablos on the account: the logo at the top of the menu shows which one, and OK there
// switches (each keeps its own library: app/tablos.py), for every device at once
const tablo = { sid: null, list: [] };

async function loadTablos() {
  let st;
  try { st = await api('/api/auth/status'); } catch { return; }
  tablo.list = st.devices || [];
  const cur = st.active_device;
  tablo.sid = tablo.sid || (cur && cur.sid);
  const brand = $('#railBrand');
  const several = !!cur && tablo.list.length > 1;
  brand.classList.toggle('f', several);
  if (several) brand.dataset.act = 'switch-tablo'; else delete brand.dataset.act;
  brand.querySelector('span').textContent = several ? cur.name : 'TabloView';
}

async function switchTablo() {
  const pick = await choose('Switch Tablo',
    "TabloView shows the other Tablo's recordings, guide and live TV, on every device using it. Anything playing now stops. Each Tablo keeps its own library, so switching back loses nothing.",
    [...tablo.list.map(d => ({ label: (d.sid === tablo.sid ? '✓ ' : '') + d.name, value: d.sid, primary: d.sid === tablo.sid })),
      { label: 'Cancel', value: null }]);
  if (!pick || pick === tablo.sid) return;
  try {
    await api(`/api/auth/select/${encodeURIComponent(pick)}`, { method: 'POST' });
  } catch (err) { await choose("Couldn't switch", err.message, [{ label: 'OK', value: 1 }]); return; }
  location.replace('#/');
  location.reload();
}

async function switchProfile() {
  const p = await pickProfile(true);
  if (!p || (profiles.current && p.id === profiles.current.id)) return;
  useProfile(p);
  location.hash = '#/';
  location.reload();
}

// Delete with profiles: for this person (the Tablo keeps it for the others) or for everyone.
// 'me', 'everyone' or false
function askDelete(title, single, subject, them = false) {
  if (!multiProfile()) {
    return choose(title, single, [{ label: 'Cancel', value: false }, { label: 'Delete', value: 'everyone', danger: true }]);
  }
  const it = them ? 'them' : 'it';
  return choose(title, `${subject} ${them ? 'are' : 'is'} deleted for you (${profiles.current.name}). Your Tablo keeps ${it} until everyone who watches the show has watched ${it} or deleted ${it} too.`,
    [{ label: 'Delete for me', value: 'me', primary: true }, { label: 'Delete for everyone', value: 'everyone', danger: true }, { label: 'Cancel', value: false }]);
}

// A show's watched recordings, all at once (protected ones are kept, as on the PC)
async function deleteWatched(id, n) {
  const d = state.shows[id] || {};
  const title = d.show_title || (d.show || {}).title || 'this show';
  const how = await askDelete(`Delete ${n === 1 ? 'the watched recording' : `${n} watched recordings`}?`,
    `${n === 1 ? 'It' : 'They'} will be removed from your Tablo for good. Protected recordings of ${title} are kept.`,
    n === 1 ? `The recording of ${title} you’ve watched` : `The ${n} recordings of ${title} you’ve watched`, n > 1);
  if (!how) return;
  try {
    const res = await api(`/api/shows/delete_watched?show_id=${encodeURIComponent(id)}${how === 'everyone' ? '&everyone=true' : ''}`, { method: 'POST' });
    (res.deleted_ids || []).forEach(x => state.eps.delete(x));
    state.leaveIfEmpty = { id, at: Date.now() };
    await showShow(id);
    if (res.errors && res.errors.length) await choose(`${res.errors.length} couldn't be deleted`, res.errors[0], [{ label: 'OK', value: 1 }]);
  } catch (err) {
    await choose("Couldn't delete them", err.message, [{ label: 'OK', value: 1 }]);
  }
}

// A recording: what it is, and what you can do with it (play, the Watch list, watched, protect, delete)
async function showEpisode(id) {
  const e = state.eps.get(id);
  if (!e) { location.replace('#/library'); return; }
  let inList = false;
  try { inList = ((await api('/api/watchlist')).episodes || []).some(x => x.id === id); } catch { /* shown as not on it */ }
  if (location.hash !== `#/ep/${encodeURIComponent(id)}`) return;  // moved on meanwhile
  const watched = e.status === 'Watched';
  const resume = !watched && e.position > 30;
  const facts = [e.air_date ? fmt.day(e.air_date) : '', e.channel_name, e.duration ? fmt.mins(recLength(e)) : '',
    watched ? 'Watched' : timeLeft(e), inList ? 'On your Watch list' : ''].filter(Boolean);
  const btn = (act, label, extra = '') => `<button class="btn f ${extra}" data-act="${act}" data-id="${esc(id)}" data-key="${act}">${label}</button>`;
  setScreen(`<div class="detail">
      <div class="detail-body">
        <div class="kicker">${esc(e.show_title || '')}</div>
        <h1>${esc(epLine(e) || e.show_title || 'Recording')}</h1>
        <div class="meta">${esc(facts.join(' · '))}</div>
        ${recTags(e) ? `<div class="detail-tags">${recTags(e)}</div>` : ''}
        ${e.description ? `<p class="desc">${esc(e.description)}</p>` : ''}
        <div class="actions">
          ${resume ? `<div class="pair">${btn('play-resume', `▶ Resume at ${fmt.clock(e.position)}`, 'primary')}${btn('play-start', 'Start over')}</div>` : btn('play-start', '▶ Play', 'primary')}
          ${btn('watchlist', inList ? 'Remove from Watch list' : 'Add to Watch list')}
          ${btn('watched', watched ? 'Mark as not watched' : 'Mark as watched')}
          ${btn('protect', e.protected ? 'Unprotect' : 'Protect')}
          ${btn('delete', 'Delete')}
        </div>
      </div>
      <div class="detail-art" ${art(e.snapshot_url || e.backdrop_url || e.cover_url, true)}>${progressBar(watched ? 0 : e.position, e.duration)}</div>
    </div>`, '#/library');
}

// The recording page's buttons; the page is drawn again afterwards, on the same button
async function episodeAction(act, id) {
  const e = state.eps.get(id);
  if (!e) return;
  try {
    if (act === 'watchlist') {
      const on = ((await api('/api/watchlist')).episodes || []).some(x => x.id === id);
      if (on) await api(`/api/watchlist/${encodeURIComponent(id)}`, { method: 'DELETE' });
      else await api('/api/watchlist', { method: 'POST', body: JSON.stringify({ episode_ids: [id] }) });
    } else if (act === 'watched') {
      const watched = e.status !== 'Watched';
      await api(`/api/episodes/${encodeURIComponent(id)}/watched`, { method: 'POST', body: JSON.stringify({ watched }) });
      Object.assign(e, { status: watched ? 'Watched' : 'Unwatched', position: watched ? e.position : 0 });
    } else if (act === 'protect') {
      await api(`/api/episodes/${encodeURIComponent(id)}/protected`, { method: 'POST', body: JSON.stringify({ protected: !e.protected }) });
      e.protected = !e.protected;
    } else if (act === 'delete') {
      const name = [e.show_title, epLine(e)].filter(Boolean).join(' · ');
      const how = await askDelete(e.protected ? 'Delete this protected recording?' : 'Delete this recording?',
        `${name} will be removed from your Tablo for good.${e.protected ? ' It’s protected, so it would otherwise be kept.' : ''}`, name);
      if (!how) return;
      await api(`/api/episodes/${encodeURIComponent(id)}${how === 'everyone' ? '?everyone=true' : ''}`, { method: 'DELETE' });
      state.eps.delete(id);
      state.leaveIfEmpty = { id: e.show_id, at: Date.now() };  // (back on the show's page: left too if that was its last)
      goBack(e.show_id ? `#/show/${encodeURIComponent(e.show_id)}` : '#/library');
      return;
    }
  } catch (err) {
    await choose("Couldn't do that", err.message, [{ label: 'OK', value: 1 }]);
  }
  if (location.hash === `#/ep/${encodeURIComponent(id)}`) showEpisode(id);
}

async function showWatchlist() {
  loading('#/watchlist');
  let eps;
  try { eps = (await api('/api/watchlist')).episodes || []; } catch (err) { return failed(err, '#/watchlist'); }
  eps = remember(eps.filter(e => e.recording_state !== 'recording'));
  state.watchList = eps;
  if (!eps.length) {
    return setScreen(`<div class="empty">Your Watch list is empty.<br>Add recordings to it from a recording's page (pick one in a show in your Library),<br>then play them here one after another.</div>`, '#/watchlist');
  }
  setScreen(`<h1>Watch list</h1>
    <div class="subtabs">
      <button class="btn primary f" data-act="run" data-how="keep" data-from="0" data-key="run-keep">▶ Watch and keep</button>
      <button class="btn f" data-act="run" data-how="delete" data-from="0" data-key="run-delete">Watch and delete</button>
    </div>
    <div class="dim" style="margin-bottom:1.6vw">They play one after another, picking up where you left off. With Watch and delete, each one is deleted from your Tablo once you've watched it to the end; ones you stop partway, and protected recordings, are kept.</div>
    <div class="rows">${eps.map((e, i) => {
      const left = e.position > 30 && e.status !== 'Watched' && e.duration ? ` · ${fmt.mins(e.duration - e.position)} left` : '';
      return `<button class="row f" data-act="run-from" data-from="${i}" data-key="wl-${esc(e.id)}">
        <div class="ch-num">${i + 1}</div>
        <div class="thumb" ${art(e.snapshot_url || e.cover_url)}>${progressBar(e.status === 'Watched' ? 0 : e.position, e.duration)}</div>
        <div class="body"><div class="name">${esc(e.show_title || '')}</div>
          <div class="meta">${esc([fmt.se(e.season_number, e.episode_number), e.title !== e.show_title ? e.title : ''].filter(Boolean).join(' · '))}${e.duration ? ` · ${fmt.mins(recLength(e))}` : ''}${left}${e.protected ? ' · Protected' : ''}</div></div>
      </button>`;
    }).join('')}</div>`, '#/watchlist');
}

// Play the Watch list from one of its recordings: keep or delete each once it's watched to the end
async function startRun(from, how) {
  const eps = (state.watchList || []).slice(from);
  if (!eps.length) return;
  if (!how) {
    how = await choose(`Watch ${eps.length === 1 ? 'this recording' : `${eps.length} recordings in a row`}`,
      "With Watch and delete, each one is deleted from your Tablo once you've watched it to the end. Ones you stop partway, and protected recordings, are kept.",
      [{ label: 'Watch and keep', value: 'keep' }, { label: 'Watch and delete', value: 'delete' }]);
    if (!how) return;
  }
  state.run = { eps, index: 0, deleteAfter: how === 'delete' };
  player.playEpisode(eps[0].id, { run: true });
}

const isRecording = a => a.schedule_state === 'scheduled' || !!a.recording_now || !!a.recording;

function nowNext(c, now = Date.now()) {
  const list = c.airings || [];
  const i = list.findIndex(a => { const s = new Date(a.air_datetime).getTime(); return s <= now && now < s + (a.duration || 0) * 1000; });
  return { now: list[i], next: i >= 0 ? list[i + 1] : list.find(a => new Date(a.air_datetime).getTime() > now) };
}

// Read again after this, even with hours of listings left: channels found by a channel scan reach
// a TV box that stays on the same page for days (the server keeps its own copy, so it's cheap)
const LIVE_FRESH_MS = 15 * 60000;

async function loadLive() {
  const end = state.live ? new Date(state.live.window_end).getTime() : 0;
  if (end - Date.now() > 30 * 60000 && Date.now() - state.liveAt < LIVE_FRESH_MS) return state.live;
  // From half an hour back (the guide's own start) to the Guide view's last slot
  state.live = await api(`/api/live/epg?hours=${GUIDE_HOURS + 1}`);
  state.liveAt = Date.now();
  return state.live;
}

// The Guide on a later page: that page's listings (see guidePage)
const guideLater = () => (liveView() === 'guide' && state.guidePage > 0 && state.guideLater) || null;

function liveChannels() {
  const later = guideLater();
  const chans = (later ? later.channels : state.live && state.live.channels) || [];
  if (state.liveTab === 'extra' && state.tvGroup) {
    const g = state.tvGroup;
    if (g.rows) return ((later && later.rows) || g.rows).filter(c => !c.hidden || c.group_hidden);
    const extra = chans.filter(c => c.kind === 'extra' && !c.hidden);
    return g.name === STARRED ? extra.filter(c => c.favorite) : g.name === ALL ? extra : extra.filter(c => c.network === g.name);
  }
  return chans.filter(c => !c.hidden && c.kind === (state.liveTab === 'fast' ? 'fast' : state.liveTab === 'extra' ? 'extra' : 'ota'));
}

// Every channel the TV knows of: the guide's, and those of a big playlist's group being looked at
// (a later Guide page's first: its listings are the ones on screen)
function allChannels() {
  const later = guideLater();
  return [...((later && later.channels) || []), ...((later && later.rows) || []),
    ...((state.live && state.live.channels) || []), ...((state.tvGroup && state.tvGroup.rows) || [])];
}

// More (a playlist): its groups first, as on the computer. A big playlist's (over 3,000 channels)
// come from the server, and a group's channels too, up to 500 of them
const STARRED = '\u0001starred', ALL = '\u0001all';
const bigPlaylist = () => !!(state.live && state.live.extra_left_out);

async function playlistGroups() {
  if (bigPlaylist()) {
    if (!state.tvGroups) state.tvGroups = (await api(`/api/live/extra/rows?hours=${GUIDE_HOURS + 1}&limit=1`)).groups || [];
    return state.tvGroups.filter(g => !g.hidden);
  }
  const by = new Map();
  for (const c of (state.live && state.live.channels) || []) {
    if (c.kind !== 'extra' || c.hidden) continue;
    by.set(c.network, (by.get(c.network) || 0) + 1);
  }
  return [...by].map(([name, count]) => ({ name, count }));
}

async function pickGroup(name) {
  if (!bigPlaylist() || name === STARRED) { state.tvGroup = { name }; return; }
  const res = await api(`/api/live/extra/rows?hours=${GUIDE_HOURS + 1}&limit=500&group=${encodeURIComponent(name)}`);
  state.tvGroup = { name, rows: res.rows, total: res.total };
}

function groupList(groups) {
  const starred = ((state.live && state.live.channels) || []).filter(c => c.kind === 'extra' && c.favorite && !c.hidden).length;
  const named = groups.filter(g => g.name);
  const shown = named.slice(0, 1000);
  const row = (name, label, meta, i) => `<button class="row f" data-act="tv-group" data-group="${esc(name)}" data-key="grp-${i}">
      <div class="body"><div class="name">${esc(label)}</div><div class="meta">${esc(meta)}</div></div></button>`;
  const rows = [
    starred ? row(STARRED, '★ Starred channels', `${starred} channel${starred === 1 ? '' : 's'}`, 's') : '',
    bigPlaylist() ? '' : row(ALL, 'All channels', `${groups.reduce((n, g) => n + g.count, 0)} channels`, 'a'),
    ...shown.map((g, i) => row(g.name, g.name, `${g.count.toLocaleString()} channel${g.count === 1 ? '' : 's'}`, i)),
  ].join('');
  const more = named.length > shown.length ? `<div class="dim" style="margin:1vw 0">And ${(named.length - shown.length).toLocaleString()} more groups: hide the ones you don’t watch in Live TV → More on your computer.</div>` : '';
  return `<div class="rows">${rows}</div>${more}`;
}

// Live TV as a list (what's on now, and next) or as the Guide (the next GUIDE_HOURS, a row per channel)
const GUIDE_HOURS = 6;
// Recordings' streams set aside after a skip (player.park): how many, and for how long
const PARKED_MAX = 3;
const PARKED_MS = 5 * 60000;
const GUIDE_SLOT = 15;  // vw per half hour
const GUIDE_PAGES = 14 * 24 / GUIDE_HOURS;  // about two weeks ahead, as far as guides go

// Where a page of the Guide starts: 0 is this half hour, then GUIDE_HOURS at a time
const guideStart = (page = state.guidePage || 0) => Math.floor(Date.now() / 1800000) * 1800000 + page * GUIDE_HOURS * 3600000;

// The Guide went no further than its first 6 hours (a forum user, 2026-11-27): ▶ past a row's last
// listing loads the next page, ◀ past its first comes back. Each page is drawn on its own, so a long
// look ahead costs a Fire Stick no more than the first page. Back on the same channel's row
async function guidePage(dir, chId) {
  return guideGo((state.guidePage || 0) + dir, chId, dir > 0 ? 'first' : 'last');
}

// Another page of the Guide, on this channel's row: its first or last listing ('first', 'last'), or
// what's on at the time being looked at, a day later or earlier ('day')
async function guideGo(page, chId, land, at, seq) {
  if (page < 0 || page >= GUIDE_PAGES) return;
  try {
    if (page > 0) {
      const iso = encodeURIComponent(new Date(guideStart(page)).toISOString());
      const g = state.tvGroup;
      const [data, rows] = await Promise.all([
        api(`/api/live/epg?hours=${GUIDE_HOURS}&start_iso=${iso}`),
        g && g.rows ? api(`/api/live/extra/rows?hours=${GUIDE_HOURS}&start_iso=${iso}&limit=500&group=${encodeURIComponent(g.name)}`) : null,
      ]);
      state.guideLater = { start: guideStart(page), channels: data.channels || [], rows: rows && rows.rows };
    } else state.guideLater = null;
  } catch (err) {
    await choose("Couldn't load the Guide", err.message, [{ label: 'OK', value: 1 }]);
    return;
  }
  if (seq !== undefined && seq !== guideDaySeq) return;  // (a later ⏩ is on its way)
  state.guidePage = page;
  await showLive();
  const row = [...document.querySelectorAll('#epg .g-row')].find(r => r.dataset.ch === chId);
  const cells = row ? [...row.querySelectorAll('.g-cell')] : [];
  const target = land === 'day' ? (cells.find(c => Number(c.dataset.start) <= at && at < Number(c.dataset.end)) || cells[0])
    : land === 'first' ? cells[0] : cells[cells.length - 1];
  if (target) { state.guideAt = land === 'day' ? at : Number(target.dataset.start); focusEl(target); }
  else focusEl(document.querySelector('#epg .g-cell'));
}

// A day at a time (a forum user thought the Guide stopped at 24 hours: two weeks was 56 presses of ▶
// past a row's end): the Day button's list, or ⏩ / ⏪ in the Guide. Same time of day, same channel
const GUIDE_DAY_PAGES = 24 / GUIDE_HOURS;

function guideWhere() {
  const cur = document.activeElement;
  const cell = cur && cur.closest && cur.closest('#epg .g-cell');
  const row = cell ? cell.closest('.g-row') : document.querySelector('#epg .g-row');
  const at = cell ? (state.guideAt ?? Number(cell.dataset.start)) : guideStart();
  return { ch: row ? row.dataset.ch : null, at };
}

// (presses while a day is loading add up: four quick ⏩ go four days on)
let guideDayGoing = null;
let guideDaySeq = 0;

async function guideDay(days) {
  if (!document.querySelector('#epg')) return;
  const from = guideDayGoing ? guideDayGoing.page : (state.guidePage || 0);
  const last = (GUIDE_PAGES / GUIDE_DAY_PAGES - 1) * GUIDE_DAY_PAGES;  // the last day, at this time of day
  const page = Math.min(last, Math.max(0, from + days * GUIDE_DAY_PAGES));
  if (page === from) return;
  const { ch, at } = guideDayGoing || guideWhere();
  const going = guideDayGoing = { page, ch, at: at + (page - from) * GUIDE_HOURS * 3600000 };
  try {
    await guideGo(page, going.ch, 'day', going.at, ++guideDaySeq);
  } finally {
    if (guideDayGoing === going) guideDayGoing = null;
  }
}

async function pickGuideDay() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const shown = Math.floor((guideStart() - today.getTime()) / 86400000);
  const days = Array.from({ length: GUIDE_PAGES / GUIDE_DAY_PAGES }, (_, n) => {
    const d = new Date(today); d.setDate(today.getDate() + n);
    const label = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    return { label, value: n, primary: n === shown };
  });
  const asked = choose('Go to a day', 'The Guide shows that day from this time. ⏩ and ⏪ on the remote move a day too.', days);
  const list = document.querySelector('#dialog .dialog-actions');
  if (list) list.classList.add('day-grid');  // (in even columns, for moving with the arrows)
  const n = await asked;
  if (n === null || n === undefined) return;
  guideDay(n - shown);
}

const guideDayLabel = () => {
  const l = fmt.dayLabel(guideStart());
  return l === 'Today' || l === 'Tomorrow' ? l : fmt.day(guideStart());
};

// Back to the Guide's first page (another tab or group, or a page that's gone by)
function guideFromNow() { state.guidePage = 0; state.guideLater = null; }
const liveView = () => (stored('tv_live_view', 'list') === 'guide' ? 'guide' : 'list');

async function showLive() {
  loading('#/live');
  let groups = null;
  if (state.guideLater && state.guideLater.start !== guideStart()) guideFromNow();  // (the page's hours have moved on)
  try {
    await loadLive();
    // More: the playlist's groups to pick from (straight to the channels when it has just one)
    if (state.liveTab === 'extra' && !state.tvGroup) {
      groups = await playlistGroups();
      if (groups.filter(g => g.name).length < 2 && !bigPlaylist()) { state.tvGroup = { name: ALL }; groups = null; }
    }
  } catch (err) { return failed(err, '#/live'); }
  const view = player.mini ? 'guide' : liveView();
  const g = state.liveTab === 'extra' && state.tvGroup;
  if (player.mini) {  // the Guide over live TV: room at the top for the picture and the details
    const tabs = (act, value, label, on) => `<button class="btn f ${on ? 'primary' : ''}" data-act="${act}" data-tab="${value}" data-key="${act}-${value}">${label}</button>`;
    setScreen(`<div class="mini-top"><div class="mini-info" id="miniInfo"></div></div>
      <div class="subtabs">${tabs('live-tab', 'ota', 'Antenna', state.liveTab === 'ota')}${tabs('live-tab', 'fast', 'Streaming', state.liveTab === 'fast')}${((state.live && state.live.channels) || []).some(c => c.kind === 'extra') || (state.live && state.live.extra_left_out) ? tabs('live-tab', 'extra', 'More', state.liveTab === 'extra') : ''}
        <span class="gap"></span><span class="dim mini-hint">OK on what's on now watches it · Back for full screen</span>
        ${groups || !liveChannels().length ? '' : `<button class="btn f" data-act="g-day" data-key="g-day">${esc(guideDayLabel())} ▼</button>`}</div>
      ${groups ? groupList(groups) : !liveChannels().length ? '<div class="empty">No channels here.</div>' : guideGrid()}`, '#/live');
    if (groups) state.tvGroupsShown = true;
    guideBox.info();
    return;
  }
  const groupLabel = g ? (g.name === STARRED ? '★ Starred channels' : g.name === ALL ? 'All channels' : g.name) : '';
  const tab = (act, key, value, label, on) => `<button class="btn f ${on ? 'primary' : ''}" data-act="${act}" data-${key}="${value}" data-key="${act}-${value}">${label}</button>`;
  setScreen(`<div class="subtabs">
      ${tab('live-tab', 'tab', 'ota', 'Antenna', state.liveTab === 'ota')}${tab('live-tab', 'tab', 'fast', 'Streaming', state.liveTab === 'fast')}${((state.live && state.live.channels) || []).some(c => c.kind === 'extra') || (state.live && state.live.extra_left_out) ? tab('live-tab', 'tab', 'extra', 'More', state.liveTab === 'extra') : ''}<span class="gap"></span>
      ${view === 'guide' && !groups && liveChannels().length ? `<button class="btn f" data-act="g-day" data-key="g-day">${esc(guideDayLabel())} ▼</button>` : ''}
      ${tab('live-view', 'view', 'list', 'On now', view === 'list')}${tab('live-view', 'view', 'guide', 'Guide', view === 'guide')}
    </div>
    ${noInternet() ? `<div class="offline-note">No internet connection. This is the channel list from before it went, and streaming channels can't play until it's back. Antenna channels still play.</div>` : ''}
    ${state.liveTab === 'extra' ? `<div class="dim" style="margin:0 0 1vw">Channels from your playlist. They don’t use a Tablo tuner, and they’re watch only: they can’t be recorded.</div>` : ''}
    ${g && state.tvGroupsShown ? `<div class="subtabs"><button class="btn f" data-act="tv-groups" data-key="tv-groups">‹ Groups</button><span class="gap"></span><span class="dim">${esc(groupLabel)}${g.total > (g.rows || []).length ? ` · the first ${g.rows.length} of ${g.total.toLocaleString()}` : ''}</span></div>` : ''}
    ${groups ? groupList(groups) : !liveChannels().length ? '<div class="empty">No channels here.</div>' : view === 'guide' ? guideGrid() : liveList()}`, '#/live');
  if (groups) state.tvGroupsShown = true;
}

// No internet (the server couldn't reach Tablo's cloud): streaming channels come over it
const noInternet = () => !!(state.live && state.live.offline);
const unplayable = c => noInternet() && c.kind === 'fast';

function liveList() {
  const now = Date.now();
  const rows = liveChannels().map(c => {
    const { now: on, next } = nowNext(c, now);
    const start = on ? new Date(on.air_datetime).getTime() : 0;
    const pct = on && on.duration ? Math.min(100, ((now - start) / (on.duration * 1000)) * 100) : 0;
    const num = c.major > 0 ? `${c.major}.${c.minor}` : '';
    return `<button class="row f ${unplayable(c) ? 'off' : ''}" data-act="tune" data-id="${esc(c.channel_id)}" data-key="ch-${esc(c.channel_id)}">
      <div class="ch-num">${esc(num)}</div>
      <div class="ch-logo">${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="">` : `<b>${esc(c.call_sign || c.name)}</b>`}</div>
      <div class="body"><div class="name">${esc(on ? on.title : c.name)}${on && on.recording_now ? '<span class="rec">● REC</span>' : ''}</div>
        <div class="meta">${unplayable(c) ? 'Needs the internet · ' : ''}${esc(c.name)}${on ? ` · until ${esc(fmt.time(start + on.duration * 1000))}` : ''}${next ? ` · Next: ${esc(next.title)}` : ''}</div>
        ${on ? `<div class="now-bar"><div style="width:${pct}%"></div></div>` : ''}</div>
    </button>`;
  });
  return `<div class="rows">${rows.join('')}</div>`;
}

// The Guide: channels down the side, the next hours across, starting at this half hour. Every row has
// something to land on (a channel without listings is one long "No listings" that tunes it)
function guideGrid() {
  const now = Date.now(), page = state.guidePage || 0;
  const start = guideStart(page), end = start + GUIDE_HOURS * 3600000;
  const x = t => Number((((t - start) / 1800000) * GUIDE_SLOT).toFixed(2));
  const day = t => { const l = fmt.dayLabel(t); return l === 'Today' || l === 'Tomorrow' ? l : fmt.day(t); };
  const midnight = t => { const d = new Date(t); return !d.getHours() && !d.getMinutes(); };
  const times = Array.from({ length: GUIDE_HOURS * 2 }, (_, i) => start + i * 1800000)
    .map(t => `<div class="g-time ${midnight(t) && t !== start ? 'g-day' : ''}" style="left:${x(t)}vw">${esc(midnight(t) && t !== start ? day(t) : fmt.time(t))}</div>`).join('');
  const rows = liveChannels().map(c => {
    const cells = (c.airings || []).map((a, i) => {
      const aStart = new Date(a.air_datetime).getTime(), aEnd = aStart + (a.duration || 0) * 1000;
      if (aEnd <= start || aStart >= end) return '';
      const s = Math.max(start, aStart), e = Math.min(end, aEnd);
      const mark = a.recording_now ? '<span class="rec">● REC</span>' : isRecording(a) ? '<span class="rec">●</span>' : a.is_new ? '<span class="tag new">NEW</span>' : '';
      return `<button class="g-cell f ${aStart <= now && now < aEnd ? 'now' : ''}" style="left:${x(s)}vw;width:${(x(e) - x(s)).toFixed(2)}vw"
        data-act="g-air" data-ch="${esc(c.channel_id)}" data-i="${i}" data-start="${s}" data-end="${e}" data-key="g-${esc(c.channel_id)}-${aStart}">
        <span class="g-title">${esc(a.title)}${mark}</span><span class="g-sub">${esc(fmt.time(aStart))} – ${esc(fmt.time(aEnd))}</span></button>`;
    }).join('') || `<button class="g-cell f" style="left:0;width:${x(end)}vw" data-act="tune" data-id="${esc(c.channel_id)}" data-start="${start}" data-end="${end}"
        data-key="g-${esc(c.channel_id)}-none"><span class="g-title dim">No listings</span></button>`;
    return `<div class="g-row ${unplayable(c) ? 'off' : ''}" data-ch="${esc(c.channel_id)}"><div class="g-ch"><span class="ch-num">${esc(chNum(c))}</span>
        <span class="g-logo">${c.logo_url ? `<img src="${esc(c.logo_url)}" alt="">` : `<b>${esc(c.call_sign || c.name)}</b>`}</span></div>
      <div class="g-cells" style="width:${x(end)}vw">${cells}</div></div>`;
  }).join('');
  return `<div class="epg" id="epg"><div class="g-head"><div class="g-ch g-when">${page ? '◀ ' : ''}${esc(day(start))}</div><div class="g-cells" style="width:${x(end)}vw">${times}
      ${page ? '' : `<div class="g-now" style="left:${x(now)}vw"></div>`}</div></div>${rows}</div>`;
}

// Moving in the Guide, row by row (a streaming lineup has thousands of listings; measuring them all
// on every press was slow on a TV): along a row, then up and down to what's on at the same time.
// False hands over to the usual moving (up from the first row, to the buttons above)
function guideMove(cur, dir) {
  const start = Number(cur.dataset.start), end = Number(cur.dataset.end);
  if (dir === 'left' || dir === 'right') {
    const next = dir === 'right' ? cur.nextElementSibling : cur.previousElementSibling;
    const ch = cur.closest('.g-row').dataset.ch;
    if (next) { state.guideAt = Number(next.dataset.start); focusEl(next); }
    else if (dir === 'right') guidePage(1, ch);
    else if (state.guidePage > 0) guidePage(-1, ch);
    else if (!player.mini) focusRail();
    return true;
  }
  // The time being looked at: kept while going up and down, so a long show doesn't pull it along
  const at = Math.min(Math.max(state.guideAt ?? start, start), end - 1);
  const rows = [...document.querySelectorAll('#epg .g-row')];
  const row = rows[rows.indexOf(cur.closest('.g-row')) + (dir === 'down' ? 1 : -1)];
  if (!row) return dir === 'down';
  const cells = [...row.querySelectorAll('.g-cell')];
  const target = cells.find(c => Number(c.dataset.start) <= at && at < Number(c.dataset.end))
    || cells.reduce((best, c) => (!best || Math.abs(Number(c.dataset.start) - at) < Math.abs(Number(best.dataset.start) - at) ? c : best), null);
  if (target) { state.guideAt = at; focusEl(target); }
  return true;
}

// The Guide over live TV (Killah_G, 2026-12-01: "view the guide while tuned to a channel"): the
// channel keeps playing in a box at the top left, the highlighted listing's details beside it, the
// Guide below. It's the same stream made smaller, so no other tuner. Opened with the Guide key, G, or
// the player's Guide button. OK on what's on now changes the box's channel; OK on the one playing,
// or Back, goes full screen. A later listing offers Record, as in the Guide.
const guideBox = {
  async open() {
    if (!player.open || player.s.kind !== 'live' || dual.on || player.mini) return;
    player.hideControls();
    const c = player.s.channel;
    // The playing channel's own list (a streaming channel opens the Streaming tab)
    if (c && (c.kind === 'ota' || c.kind === 'fast') && state.liveTab !== c.kind) {
      state.liveTab = c.kind; state.tvGroup = null; state.tvGroups = null; state.tvGroupsShown = false;
    }
    guideFromNow();
    this.frames = frameCounts(player.video());
    player.mini = true;
    document.body.classList.add('mini-guide');
    $('#player').classList.add('mini');
    player.placeDirect();
    await showLive();
    if (!player.mini) return;  // closed while it loaded
    const row = [...document.querySelectorAll('#epg .g-row')].find(r => r.dataset.ch === player.s.id);
    const cell = row && (row.querySelector('.g-cell.now') || row.querySelector('.g-cell'));
    if (cell) { state.guideAt = Date.now(); focusEl(cell); }
    this.info();
  },

  close() {
    if (!player.mini) return;
    player.mini = false;
    document.body.classList.remove('mini-guide');
    $('#player').classList.remove('mini');
    player.placeDirect();
    if (document.activeElement) document.activeElement.blur();
    if (!player.open) return;
    // A TV that couldn't keep up with the picture in the box (Killah_G's onn box, 2026-12-04: the Guide
    // scrolled slowly, and the channel stayed choppy full screen until it was opened again): the
    // stream started afresh, at live, from the same session (no tuner asked for)
    const was = this.frames, now = frameCounts(player.video());
    const shown = was && now ? now.total - was.total : 0;
    if (shown > 0 && (now.dropped - was.dropped) / shown > 0.02 && player.s.kind === 'live' && player.s.url) player.attach(player.s.url);
    player.wake();
  },

  // OK on a channel's listing that's on now: that channel in the box, or full screen if it's playing
  watch(chId) {
    if (!player.mini) { player.tune(chId); return; }
    if (chId === player.s.id) { this.close(); return; }
    player.tune(chId).then(() => this.info());
    this.info();
  },

  // The highlighted listing, beside the picture
  info() {
    const box = $('#miniInfo');
    if (!box || !player.mini) return;
    const cur = document.activeElement;
    const row = cur && cur.closest ? cur.closest('#epg .g-row') : null;
    const chId = row ? row.dataset.ch : player.s.id;
    const c = allChannels().find(x => x.channel_id === chId) || player.s.channel;
    if (!c) { box.innerHTML = ''; return; }
    const a = row && cur.dataset.i !== undefined ? (c.airings || [])[Number(cur.dataset.i)] : !row ? nowNext(c).now : null;
    const now = Date.now();
    const playing = c.channel_id === player.s.id;
    let when = '', bar = '';
    if (a) {
      const s = new Date(a.air_datetime).getTime(), e = s + (a.duration || 0) * 1000;
      const on = s <= now && now < e;
      when = `${on ? '' : `${fmt.dayLabel(a.air_datetime)}, `}${fmt.time(s)} – ${fmt.time(e)}${on ? ` · ${Math.max(1, Math.round((e - now) / 60000))} min left` : ''}`;
      if (on && a.duration) bar = `<div class="now-bar"><div style="width:${Math.min(100, ((now - s) / (a.duration * 1000)) * 100)}%"></div></div>`;
    }
    const what = a ? [fmt.se(a.season_number, a.episode_number), a.episode_title && a.episode_title !== a.title ? a.episode_title : ''].filter(Boolean).join(' · ') : '';
    box.innerHTML = `<div class="mini-kicker">${playing ? '▶ Playing · ' : ''}${esc([chNum(c), c.name].filter(Boolean).join(' '))}</div>
      <div class="mini-title">${esc(a ? a.title : c.name)}${a && a.recording_now ? '<span class="rec">● REC</span>' : a && isRecording(a) ? '<span class="rec">●</span>' : a && a.is_new ? '<span class="tag new">NEW</span>' : ''}</div>
      ${what ? `<div class="dim">${esc(what)}</div>` : ''}
      ${when ? `<div class="mini-when">${esc(when)}</div>` : ''}${bar}
      <p class="desc" id="miniDesc">${esc((a && (a.description || this.about[a.series_path])) || '')}</p>`;
    // Antenna listings come without a description: the series' own, once the highlight rests on it
    // (one request per series, remembered; a burst of requests makes the Tablo stop answering)
    clearTimeout(this.aboutTimer);
    const path = a && !a.description && a.series_path;
    if (path && !(path in this.about)) {
      this.aboutTimer = setTimeout(async () => {
        try { this.about[path] = (await api(`/api/guide/series?path=${encodeURIComponent(path)}`)).description || ''; } catch { return; }
        const d = $('#miniDesc');
        if (d && document.activeElement === cur) d.textContent = this.about[path];
      }, 500);
    }
  },
  about: {},  // series path → its description
};

// Frames shown and dropped so far, where the TV's browser counts them
function frameCounts(v) {
  const q = v && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  return q ? { total: q.totalVideoFrames, dropped: q.droppedVideoFrames } : null;
}

// OK on a listing: on now, watch it; later, record it (or not, if it's set to record)
async function guideAiring(chId, i) {
  const c = allChannels().find(x => x.channel_id === chId);
  const a = c && (c.airings || [])[i];
  if (!a) return;
  const aStart = new Date(a.air_datetime).getTime(), aEnd = aStart + (a.duration || 0) * 1000;
  if (aStart <= Date.now() && Date.now() < aEnd) { guideBox.watch(chId); return; }
  if (c.kind === 'extra') return remindAiring(c, a, aStart, aEnd);
  const recordable = a.airing_id ? c.can_record : a.path && !a.path.startsWith('/channel/') && !a.path.startsWith('/cloud/');
  const on = isRecording(a);
  const what = [fmt.se(a.season_number, a.episode_number), a.episode_title && a.episode_title !== a.title ? a.episode_title : ''].filter(Boolean).join(' · ');
  const text = `${fmt.dayLabel(a.air_datetime)}, ${fmt.time(aStart)} – ${fmt.time(aEnd)} · ${[chNum(c), c.name].filter(Boolean).join(' ')}`
    + (what ? ` · ${what}` : '') + (on ? '. Set to record.' : '') + (recordable ? '' : ". This channel can't be recorded.");
  const buttons = [...(recordable ? [{ label: on ? "Don't record it" : '● Record it', value: on ? 'skip' : 'record' }] : []), { label: 'Close', value: null }];
  const pick = await choose(a.title, text, buttons);
  if (!pick) return;
  try {
    const scheduled = pick === 'record';
    if (a.airing_id) await api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: a.airing_id, scheduled }) });
    else await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: a.path, scheduled }) });
    a.schedule_state = scheduled ? 'scheduled' : 'none';
    showLive();
  } catch (err) {
    await choose("Couldn't do that", err.message, [{ label: 'OK', value: 1 }]);
  }
}

// A Guide alert on Home: on now, watch it; otherwise record it (or not), as on the PC's Home
async function alertAiring(i) {
  const a = (state.alerts || [])[i];
  if (!a) return;
  const aStart = new Date(a.air_datetime).getTime(), aEnd = aStart + (a.duration || 0) * 1000;
  const ch = allChannels().find(c => c.kind !== 'extra' && c.call_sign && c.call_sign === a.channel_call_sign);
  const live = aStart <= Date.now() && Date.now() < aEnd;
  const what = [fmt.se(a.season_number, a.episode_number), a.episode_title].filter(Boolean).join(' · ');
  const text = `${fmt.dayLabel(a.air_datetime)}, ${fmt.time(aStart)} – ${fmt.time(aEnd)} · ${[a.channel_call_sign, a.channel_network].filter(Boolean).join(' ')}`
    + (what ? ` · ${what}` : '') + `. Found for “${a.alert}”.` + (a.scheduled ? ' Set to record.' : '');
  const pick = await choose(a.show_title, text, [
    ...(live && ch ? [{ label: '▶ Watch it', value: 'watch' }] : []),
    { label: a.scheduled ? "Don't record it" : '● Record it', value: a.scheduled ? 'skip' : 'record' },
    { label: 'Close', value: null }]);
  if (!pick) return;
  if (pick === 'watch') { player.tune(ch.channel_id); return; }
  try {
    const scheduled = pick === 'record';
    await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: a.path, scheduled }) });
    state.focus['#/'] = `al-${a.path}`;
    showHome();
  } catch (err) {
    await choose("Couldn't do that", err.message, [{ label: 'OK', value: 1 }]);
  }
}

// A More channel's show (from the playlist in TabloView's Settings): it can't be recorded, so Remind
// me instead (kept by TabloView, shown here and on the PC when it starts)
async function remindAiring(c, a, aStart, aEnd) {
  const id = `${c.extra_key}@${a.air_datetime}`;
  const set = reminders.ids.has(id);
  const what = [fmt.se(a.season_number, a.episode_number), a.episode_title && a.episode_title !== a.title ? a.episode_title : ''].filter(Boolean).join(' · ');
  const text = `${fmt.dayLabel(a.air_datetime)}, ${fmt.time(aStart)} – ${fmt.time(aEnd)} · ${c.name}` + (what ? ` · ${what}` : '')
    + ". This channel can't be recorded" + (set ? ': TabloView will remind you when it starts.' : '.');
  const pick = await choose(a.title, text, [{ label: set ? 'Cancel the reminder' : 'Remind me', value: set ? 'off' : 'on' }, { label: 'Close', value: null }]);
  if (!pick) return;
  try {
    if (pick === 'on') {
      await api('/api/live/reminders', { method: 'POST', body: JSON.stringify({
        channel_key: c.extra_key, channel_id: c.channel_id, channel_name: c.name, title: a.title || c.name,
        episode_title: a.episode_title || null, start: a.air_datetime, duration: a.duration || 0 }) });
      reminders.ids.add(id);
    } else {
      await api('/api/live/reminders/remove', { method: 'POST', body: JSON.stringify({ id }) });
      reminders.ids.delete(id);
    }
  } catch (err) {
    await choose("Couldn't do that", err.message, [{ label: 'OK', value: 1 }]);
  }
}

// Remind me: asked every half minute; a show that just started is offered once (a banner while
// something plays)
const reminders = {
  ids: new Set(),
  shown: new Set(),
  async check() {
    if (document.hidden) return;
    let res;
    try { res = await api('/api/live/reminders'); } catch { return; }
    this.ids = new Set(res.reminders.map(r => r.id));
    for (const r of res.due) {
      if (this.shown.has(r.id)) continue;
      this.shown.add(r.id);
      if (player.open) { player.banner(`Starting now on ${r.channel_name}: ${r.title}`, 10000); continue; }
      if (await choose(`Starting now on ${r.channel_name}`, r.title + (r.episode_title ? ` · ${r.episode_title}` : ''),
        [{ label: 'Watch', value: 1 }, { label: 'Not now', value: 0 }])) {
        await loadLive().catch(() => {});
        player.tune(r.channel_id);
      }
    }
  },
};

// Coming up: what the Tablo will record, by day. OK on one skips it (or records one the Tablo
// skipped as not new); changing what a series records stays on the PC's Guide.
async function showUpcoming() {
  loading('#/upcoming');
  let u;
  try { u = await api('/api/guide/upcoming'); } catch (err) { return failed(err, '#/upcoming'); }
  state.upcoming = u.recordings || [];
  if (!state.upcoming.length) return setScreen('<div class="empty">Nothing is set to record.<br>Choose shows to record in the Guide on the PC.</div>', '#/upcoming');
  const now = Date.now();
  const days = [];
  state.upcoming.forEach((a, i) => {
    const day = fmt.dayLabel(a.air_datetime);
    if (!days.length || days[days.length - 1].day !== day) days.push({ day, rows: [] });
    const start = new Date(a.air_datetime).getTime();
    const tags = (start <= now && !a.wont_record && !a.missed_new ? '<span class="tag live">REC</span>' : '')
      + (a.wont_record || a.missed_new ? '<span class="tag warn">Won\'t record</span>' : a.conflict ? '<span class="tag warn">Conflict</span>' : '')
      + (a.is_new ? '<span class="tag new">NEW</span>' : '');
    const o = a.offsets || {};
    const recEnd = start + ((a.duration || 0) + (o.end || 0)) * 1000;
    days[days.length - 1].rows.push(`<button class="row f" data-act="upcoming" data-i="${i}" data-key="up-${esc(a.path)}">
      <div class="when">${esc(fmt.time(start + (o.start || 0) * 1000))}</div>
      <div class="thumb" ${art(a.backdrop_url || a.cover_url)}></div>
      <div class="body"><div class="name">${esc(a.show_title)}${tags}</div>
        <div class="meta">${esc([fmt.se(a.season_number, a.episode_number), a.episode_title, [a.channel_number, a.channel_call_sign].filter(Boolean).join(' '), `until ${fmt.time(recEnd)}${a.after_game ? ' (after the game)' : ''}`].filter(Boolean).join(' · '))}</div></div>
    </button>`);
  });
  const wont = state.upcoming.filter(a => a.wont_record || a.missed_new).length;
  setScreen(`<h1>Coming up</h1>
    ${wont ? `<div class="dim" style="margin-bottom:1.6vw">${wont === 1 ? '1 recording' : `${wont} recordings`} won't record: more shows overlap than your Tablo has tuners, or the Tablo decided an episode isn't new. The PC's Scheduled page can fix overlaps.</div>` : ''}
    ${days.map(d => `<h2>${esc(d.day)}</h2><div class="rows">${d.rows.join('')}</div>`).join('')}`, '#/upcoming');
}

async function upcomingAction(i) {
  const a = state.upcoming && state.upcoming[i];
  if (!a) return;
  const schedule = scheduled => (a.streaming
    ? api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: a.path, scheduled }) })
    : api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: a.path, scheduled }) }));
  const title = [a.show_title, fmt.se(a.season_number, a.episode_number)].filter(Boolean).join(' · ');
  try {
    if (a.missed_new) {
      const go = await choose(title, "The guide calls this episode new, but your Tablo decided it isn't, so the series' Record New skips it.",
        [{ label: 'Record it anyway', value: true }, { label: 'Cancel', value: false }]);
      if (!go) return;
      await schedule(true);
    } else if (new Date(a.air_datetime).getTime() <= Date.now() && !a.wont_record) {
      await choose(title, 'This is recording now.', [{ label: 'OK', value: 1 }]);
      return;
    } else {
      const timed = !a.streaming && !a.wont_record && /^\/guide\/(series\/episodes|sports\/events|movies\/airings)\/\d+$/.test(a.path || '');
      const pick = await choose(timed ? title : `Skip this recording of ${a.show_title}?`,
        a.streaming ? "Your Tablo won't record this airing." : timed ? 'Skipping leaves the series scheduled.' : 'Only this airing is skipped. The series stays scheduled.',
        [{ label: 'Keep it', value: 'keep' }, ...(timed ? [{ label: 'Recording times', value: 'times' }] : []),
         { label: 'Skip recording', value: 'skip', danger: true }]);
      if (pick === 'times') return recTimes(a, title);
      if (pick !== 'skip') return;
      await schedule(false);
    }
  } catch (err) {
    await choose("Couldn't do that", err.message, [{ label: 'OK', value: 1 }]);
    return;
  }
  showUpcoming();
}

// Start early / end late, for this episode or the whole series (as in the Tablo app; the PC's series page too)
const START_CHOICES = [-300, -120, -60, 0, 60];
const END_CHOICES = [-60, 0, 120, 300, 900, 1800, 3600];
const offsetLabel = sec => {
  if (!sec) return 'On time';
  const a = Math.abs(sec);
  return `${a >= 3600 && a % 3600 === 0 ? `${a / 3600} hour` : `${a / 60} min`} ${sec > 0 ? 'late' : 'early'}`;
};
const timesText = o => (o && (o.start || o.end) ? `starts ${offsetLabel(o.start).toLowerCase()}, ends ${offsetLabel(o.end).toLowerCase()}` : 'on time');

async function recTimes(a, title) {
  try {
    const cur = await api(`/api/guide/offsets?path=${encodeURIComponent(a.path)}`);
    const own = cur.offsets.source === 'airing';
    const series = cur.series_path;
    const start = new Date(a.air_datetime).getTime();
    const recorded = `Records ${fmt.time(start + cur.offsets.start * 1000)} to ${fmt.time(start + ((a.duration || 0) + cur.offsets.end) * 1000)}`
      + (cur.after_game ? `, later in case ${cur.after_game} runs over.` : '.');
    const kind = /\/sports\//.test(a.path) ? 'game' : /\/movies\//.test(a.path) ? 'movie' : 'episode';
    const which = await choose(`Recording times: ${title}`,
      `${recorded} ${own && !cur.after_game ? `This ${kind} has its own times.` : series ? `The series records ${timesText(cur.series_offsets)}.` : ''}`,
      [{ label: `This ${kind}`, value: 'one' }, ...(series ? [{ label: 'Whole series', value: 'series' }] : []),
       ...(own ? [{ label: series ? 'Same as the series' : 'Back to on time', value: 'follow' }] : []), { label: 'Cancel', value: null }]);
    if (!which) return;
    let body;
    if (which === 'follow') body = { path: a.path, follow: true };
    else {
      const base = which === 'series' ? (cur.series_offsets || { start: 0, end: 0 }) : cur.offsets;
      const opts = (list, v) => [...new Set([...list, v])].sort((x, y) => x - y).map(x => ({ label: offsetLabel(x) + (x === v ? ' (now)' : ''), value: x, primary: x === v }));
      const s = await choose(which === 'series' ? `Start: every ${a.show_title}` : `Start: this ${kind}`, 'When your Tablo starts recording.', [...opts(START_CHOICES, base.start), { label: 'Cancel', value: null }]);
      if (s === null || s === undefined) return;
      const e = await choose(which === 'series' ? `End: every ${a.show_title}` : `End: this ${kind}`, 'Ending late catches a show pushed back by a game or a news story.', [...opts(END_CHOICES, base.end), { label: 'Cancel', value: null }]);
      if (e === null || e === undefined) return;
      body = { path: which === 'series' ? series : a.path, start: s, end: e };
    }
    const res = await api('/api/guide/offsets', { method: 'POST', body: JSON.stringify(body) });
    const lost = which === 'series' ? (res.scheduled_before ?? 0) - (res.scheduled_after ?? res.scheduled_before ?? 0) : 0;
    const gone = which !== 'series' && !res.is_scheduled;
    await choose('Recording times saved', `${which === 'series' ? `Every ${a.show_title}` : `This ${kind}`}: ${timesText(res.offsets)}.`
      + (lost > 0 ? ` Your Tablo planned the series again, and ${lost === 1 ? 'an episode' : `${lost} episodes`} set to record ${lost === 1 ? 'is' : 'are'} no longer.` : '')
      + (gone ? ` Your Tablo no longer plans to record this ${kind}.` : ''), [{ label: 'OK', value: 1 }]);
  } catch (err) {
    await choose("Couldn't change the times", err.message, [{ label: 'OK', value: 1 }]);
  }
  showUpcoming();
}

function route() {
  const h = location.hash || '#/';
  if (h !== '#/antenna') antenna.leave();
  if (h !== '#/play' && player.open) player.close();
  if (h === '#/play') { if (!player.open) location.replace('#/'); return; }
  if (h === '#/library' || h === '#/recordings') return showLibrary();  // #/recordings: its 1.2.5 name
  if (h.startsWith('#/show/')) return showShow(decodeURIComponent(h.slice(7)));
  if (h.startsWith('#/ep/')) return showEpisode(decodeURIComponent(h.slice(5)));
  if (h === '#/live') return showLive();
  if (h === '#/watchlist') return showWatchlist();
  if (h === '#/upcoming') return showUpcoming();
  if (h === '#/antenna') return antenna.show();
  return showHome();
}

// Before taking an antenna tuner (watching, a second channel, measuring): with every tuner watching or
// recording, the Tablo stops someone's live TV to make room rather than refusing (never a recording,
// in testing); only with all of them recording may it fail. Tuners idle after live TV closed are free
// (issue #6). Also warns when a recording about to start would be left short. what: 'watching now'
async function tunerQuestion(what, verb = 'Watch') {
  let check = null;
  try { check = await api('/api/live/tune_check'); } catch { return true; }
  if (check && check.no_free_tuner) {
    if (check.all_recording) {
      return !!await choose('All tuners are recording', `All ${check.total} antenna tuners are recording, so ${what} may not work until one finishes.`,
        [{ label: `${verb} anyway`, value: 1 }, { label: 'Cancel', value: 0 }]);
    }
    return !!await choose('All tuners are in use', `All ${check.total} antenna tuners are in use${check.recording ? ` (${check.recording} recording)` : ''}. For ${what}, your Tablo will stop someone's live TV, in TabloView or another app. Recordings carry on.`,
      [{ label: `${verb} anyway`, value: 1 }, { label: 'Cancel', value: 0 }]);
  }
  if (check && check.warn && check.recordings_soon && check.recordings_soon.length) {
    const first = check.recordings_soon[0];
    return !!await choose('Not enough tuners', `${first.title} will start recording at ${fmt.time(first.start)}, and ${what} could make it fail.`,
      [{ label: `${verb} anyway`, value: 1 }, { label: 'Cancel', value: 0 }]);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Antenna helper (Michael2: more use at the TV than at the PC). As on the PC (static/app.js,
// antenna): one antenna channel measured at a time without video, a big readout, a tone that rises
// as reception improves, Check all channels for a scorecard per antenna position, and positions
// saved on this TV to compare. Positions are named for the time (no typing with a remote). Leaving
// the page, or the app, frees the tuner.
// ---------------------------------------------------------------------------
const ANT_SPOTS_KEY = 'tabloview.antennaSpots';
const ANT_SCAN_SECONDS = 20;
const ANT_LABELS = { clean: 'Clean picture', minor: 'Minor glitches', breaking: 'Breaking up', losing: 'Losing signal',
                     starting: 'Tuning and measuring…', idle: 'Pick a channel to measure it' };
const antQuality = score => score >= 99 ? 'clean' : score >= 90 ? 'minor' : score >= 50 ? 'breaking' : score > 0 ? 'losing' : 'no_signal';

const antenna = {
  sessionId: null, channel: null, data: null, timer: null, starting: false, problem: '', noPickup: false,
  scan: null,      // { list, index, results, cancelled, waiting }
  lastScan: null,  // the last finished check, until saved
  tone: { on: false, ctx: null },
  scanSeconds: ANT_SCAN_SECONDS,  // a channel (tests shorten it)

  channels() { return ((state.live && state.live.channels) || []).filter(c => c.kind === 'ota' && !c.hidden); },

  async show() {
    loading('#/antenna');
    try { await loadLive(); } catch (err) { return failed(err, '#/antenna'); }
    if (location.hash !== '#/antenna') return;
    const list = this.channels();
    if (!list.length) return setScreen('<h1>Antenna helper</h1><div class="empty">No antenna channels on your Tablo.</div>', '#/antenna');
    setScreen(`<h1>Antenna helper</h1>
      <div class="ant">
        <div class="ant-side">
          <div class="ant-actions">
            <button class="btn f" id="antAll" data-act="ant-all" data-key="ant-all"></button>
            <button class="btn f" id="antTone" data-act="ant-tone" data-key="ant-tone"></button>
            <button class="btn f" id="antStop" data-act="ant-stop" data-key="ant-stop">Stop</button>
          </div>
          <div class="rows ant-chans">${list.map(c => `<button class="row f" data-act="ant-measure" data-id="${esc(c.channel_id)}" data-key="ant-${esc(c.channel_id)}">
            <div class="body"><div class="name">${esc(chLabel(c))}</div></div><div class="side" data-ant-side="${esc(c.channel_id)}"></div></button>`).join('')}</div>
        </div>
        <div class="ant-main">
          <div class="ant-big" id="antBig"></div>
          <div id="antScan"></div>
          <div id="antSpots"></div>
          <p class="dim ant-note">TabloView watches the channel through your Tablo and counts the parts of the picture that arrive damaged or not at all: 100% is a perfect picture right now. A channel that dips now and then needs attention even if it's usually at 100%. Measuring uses one of your Tablo's tuners.</p>
        </div>
      </div>`, '#/antenna');
    this.render();
  },

  // Off the page (or the app hidden): stop checking and free the tuner
  leave() {
    if (this.scan) this.scan.cancelled = true;
    if (this.sessionId || this.starting) this.stop({ keepalive: true });
  },

  tunerOk() { return tunerQuestion('measuring now', 'Measure'); },

  async start(c, { quiet = false } = {}) {
    await this.stop();
    if (!quiet && !(await this.tunerOk())) return false;
    if (location.hash !== '#/antenna') return false;
    this.starting = true;
    this.channel = c;
    this.data = null;
    this.problem = '';
    this.noPickup = false;
    this.render();
    try {
      const res = await api('/api/live/measure', { method: 'POST', body: JSON.stringify({ channel_id: c.channel_id }) });
      this.sessionId = res.session_id;
    } catch (err) {
      this.starting = false;
      this.lastStatus = err.status;
      this.noPickup = err.status === 502;  // a tuner was free but the station couldn't be tuned: no signal, for aiming
      this.problem = this.noPickup ? "The Tablo can't pick up this channel" : `Couldn't measure it: ${err.message}`;
      this.render();
      return false;
    }
    this.starting = false;
    if (location.hash !== '#/antenna') { this.stop({ keepalive: true }); return false; }
    this.timer = setInterval(() => this.poll(), 1000);
    this.poll();
    return true;
  },

  stop({ keepalive = false } = {}) {
    clearInterval(this.timer);
    this.timer = null;
    const id = this.sessionId;
    this.sessionId = null;
    this.starting = false;
    this.data = null;
    if (!this.scan) { this.channel = null; this.problem = ''; this.noPickup = false; }
    this.render();
    if (!id) return Promise.resolve();
    return fetch('/api/live/stop', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ session_id: id }), keepalive }).catch(() => {});
  },

  async poll() {
    const id = this.sessionId;
    if (!id) return;
    let d;
    try { d = await api(`/api/live/reception/${id}`); } catch { return; }
    if (id !== this.sessionId || !d.available) return;
    this.data = d;
    this.renderBig();
    this.beep(d);
  },

  // The tone: three beeps a second, 220 Hz at 0% up to 1,320 Hz at 100%; a low buzz for no signal
  toggleTone() {
    this.tone.on = !this.tone.on;
    if (this.tone.on) {
      try {
        this.tone.ctx = this.tone.ctx || new (window.AudioContext || window.webkitAudioContext)();
        this.tone.ctx.resume();
      } catch { this.tone.on = false; }
    }
    this.render();
  },

  beep(d) {
    const ctx = this.tone.ctx;
    if (!this.tone.on || !ctx || d.score == null) return;
    const lost = d.state === 'no_signal';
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
  // wait for one to free up instead. (A channel just checked leaves its tuner idle, which counts as free)
  async waitForTuner() {
    for (;;) {
      if (!this.scan || this.scan.cancelled) return false;
      let t = null;
      try { t = await api('/api/live/tuners'); } catch { /* try anyway */ }
      if (!t || !t.total || t.available > 0) { if (this.scan) this.scan.waiting = null; return true; }
      if (!this.scan.waiting) this.scan.waiting = { since: Date.now() };
      this.scan.waiting.total = t.total;
      this.renderScan();
      for (let s = 0; s < 15 && this.scan && !this.scan.cancelled; s++) await new Promise(r => setTimeout(r, 1000));
    }
  },

  async checkAll() {
    if (this.scan) { this.scan.cancelled = true; return; }
    const list = this.channels();
    if (!list.length || !(await this.tunerOk())) return;
    this.lastScan = null;
    this.scan = { list, index: 0, results: {}, cancelled: false, waiting: null };
    this.render();
    for (let i = 0; i < list.length && !this.scan.cancelled; i++) {
      this.scan.index = i;
      const c = list[i];
      if (!(await this.waitForTuner())) break;
      let ok = await this.start(c, { quiet: true });
      if (!ok && this.lastStatus === 409 && (await this.waitForTuner())) ok = await this.start(c, { quiet: true });
      for (let s = 0; s < this.scanSeconds && this.scan && !this.scan.cancelled; s++) {
        await new Promise(r => setTimeout(r, 1000));
        this.renderScan();
      }
      if (!this.scan || this.scan.cancelled) break;
      const scores = ((this.data && this.data.history) || []).map(([, sc]) => sc);
      this.scan.results[c.channel_id] = {
        name: chLabel(c),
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

  spots() { try { return JSON.parse(localStorage.getItem(ANT_SPOTS_KEY) || '[]'); } catch { return []; } },
  saveSpots(spots) { try { localStorage.setItem(ANT_SPOTS_KEY, JSON.stringify(spots.slice(-8))); } catch { /* not kept */ } },

  saveSpot() {
    if (!this.lastScan) return;
    const spots = this.spots();
    const at = new Date();
    spots.push({ name: `Position ${spots.length + 1} · ${fmt.time(at)}`, at: at.toISOString(), results: this.lastScan });
    this.saveSpots(spots);
    this.lastScan = null;
    this.render();
    focusEl($('#antAll'));
  },

  async removeSpot() {
    const spots = this.spots();
    if (!spots.length) return;
    const i = await choose('Remove a saved position', '', [...spots.map((s, n) => ({ label: s.name, value: String(n) })), { label: 'Cancel', value: null }]);
    if (i == null) return;
    spots.splice(Number(i), 1);
    this.saveSpots(spots);
    this.render();
    focusEl($('#antAll'));
  },

  // --- Drawing (only the parts that change, so the highlight stays put)
  render() {
    if (!$('#antBig')) return;
    $('#antAll').textContent = this.scan ? 'Cancel check' : 'Check all channels';
    $('#antTone').textContent = this.tone.on ? 'Tone: On' : 'Tone: Off';
    $('#antStop').classList.toggle('hidden', !(this.sessionId || this.starting) || !!this.scan);
    document.querySelectorAll('[data-act="ant-measure"]').forEach(el => { el.disabled = !!this.scan; });
    this.renderBig();
    this.renderScan();
    this.renderSpots();
  },

  renderBig() {
    const big = $('#antBig');
    if (!big) return;
    const d = this.data;
    const q = this.starting || (this.sessionId && (!d || d.score == null)) ? 'starting'
      : d ? d.state : this.problem ? 'no_signal' : 'idle';
    const score = d && d.score != null ? (d.state === 'no_signal' ? 'No signal' : `${d.score}%`) : this.noPickup ? 'No signal' : '';
    const label = q === 'no_signal' ? (this.problem || 'Nothing is arriving') : ANT_LABELS[q] || '';
    const recent = ((d && d.history) || []).filter(([ago]) => ago >= -60);
    const pts = recent.map(([ago, s]) => `${((60 + ago) / 60 * 300).toFixed(1)},${(58 - s * 0.56).toFixed(1)}`).join(' ');
    big.className = `ant-big q-${q}`;
    big.innerHTML = `${this.channel ? `<div class="ant-chan">${esc(chLabel(this.channel))}</div>` : ''}
      ${q === 'idle' ? '' : `<div class="ant-score">${esc(score) || (q === 'starting' ? '…' : '—')}</div>`}
      <div class="ant-label">${esc(label)}</div>
      ${d && d.worst ? `<div class="dim">Worst in the last 5 min: ${d.worst.score}% · ${d.dropouts} dropout${d.dropouts === 1 ? '' : 's'}</div>` : ''}
      ${pts ? `<svg class="ant-spark" viewBox="0 0 300 60" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>` : ''}`;
    // The channel being measured, marked in the list
    document.querySelectorAll('[data-act="ant-measure"]').forEach(el => el.classList.toggle('on', !!this.channel && el.dataset.id === this.channel.channel_id));
  },

  renderScan() {
    const box = $('#antScan');
    if (!box) return;
    const sc = this.scan;
    const results = sc ? sc.results : this.lastScan;
    // Each channel's latest score beside it in the list
    document.querySelectorAll('[data-ant-side]').forEach(el => {
      const r = results && results[el.dataset.antSide];
      el.className = `side ${r ? (r.failed ? 'q-no_signal' : `q-${antQuality(r.score)}`) : ''}`;
      el.textContent = r ? (r.noPickup ? 'No signal' : r.failed ? 'Couldn’t measure' : `${r.score}% · worst ${r.worst}%`)
        : sc && sc.list[sc.index] && sc.list[sc.index].channel_id === el.dataset.antSide ? 'Checking…' : '';
    });
    if (!results) { box.innerHTML = ''; return; }
    if (sc) {
      const c = sc.list[sc.index];
      box.innerHTML = `<div class="ant-panel"><b>${sc.waiting ? 'Waiting for a free tuner to check' : 'Checking'} ${esc(chLabel(c))} (${sc.index + 1} of ${sc.list.length})…</b>
        <div class="dim">${sc.waiting
          ? `All ${sc.waiting.total} tuners are watching or recording, and checking the next channel would stop someone's live TV. The check carries on by itself once one is free. Waiting ${Math.round((Date.now() - sc.waiting.since) / 60000)} min so far.`
          : `About ${this.scanSeconds} seconds a channel. Leave the antenna still.`}</div></div>`;
    } else if (!box.querySelector('[data-act="ant-save"]')) {
      box.innerHTML = `<div class="ant-panel"><b>Checked: this position</b>
        <div class="dim">Each channel's average beside it in the list. Save it to compare with other positions.</div>
        <button class="btn primary f" data-act="ant-save" data-key="ant-save">Save this position</button></div>`;
    }
  },

  renderSpots() {
    const box = $('#antSpots');
    if (!box) return;
    const spots = this.spots();
    if (!spots.length) { box.innerHTML = ''; return; }
    const ids = [], names = {};
    for (const s of spots) for (const [id, r] of Object.entries(s.results)) if (!names[id]) { ids.push(id); names[id] = r.name; }
    const rows = ids.map(id => {
      const scores = spots.map(s => s.results[id] && !s.results[id].failed ? s.results[id].score : null);
      const best = Math.max(...scores.map(x => x == null ? -1 : x));
      return `<tr><td>${esc(names[id])}</td>${scores.map(x => `<td class="num ${x != null && x === best && spots.length > 1 ? 'best' : ''} ${x == null ? 'dim' : `q-${antQuality(x)}`}">${x == null ? '—' : `${x}%`}</td>`).join('')}</tr>`;
    }).join('');
    box.innerHTML = `<div class="ant-panel"><b>Saved positions</b> <span class="dim">· on this TV; the best for each channel is boxed</span>
      <table class="ant-table"><tr><th></th>${spots.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr>${rows}</table>
      <button class="btn f" data-act="ant-remove" data-key="ant-remove">Remove a position</button></div>`;
  },
};

// ---------------------------------------------------------------------------
// Choices: a small box of big buttons. Resolves with the chosen value (null for Back)
// ---------------------------------------------------------------------------
let dialogDone = null;
function choose(title, text, buttons, html = '') {
  const box = $('#dialog');
  box.innerHTML = `<div class="dialog-box"><div class="dialog-title">${esc(title)}</div>
    ${text ? `<div class="dialog-text">${esc(text)}</div>` : ''}${html}
    <div class="dialog-actions">${buttons.map((b, i) => `<button class="btn f ${b.danger ? 'danger' : (b.primary || (i === 0 && !buttons.some(x => x.primary))) ? 'primary' : ''}" data-choice="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
  const was = document.activeElement;
  box.classList.remove('hidden');
  focusEl(box.querySelector('.btn.primary') || box.querySelector('.f'));
  return new Promise(resolve => {
    dialogDone = i => {
      box.classList.add('hidden');
      box.innerHTML = '';
      dialogDone = null;
      if (was && was.isConnected && !player.open) was.focus({ preventScroll: true });  // back where it was
      resolve(i === null ? null : buttons[i].value);
    };
  });
}

// Other devices sign in once with the PIN set on the PC (remembered for 90 days)
function showPin(code) {
  const box = $('#dialog');
  if (!box.classList.contains('hidden')) return;
  box.innerHTML = code === 'pin_not_set'
    ? `<div class="dialog-box"><div class="dialog-title">Set a PIN on the PC first</div>
        <div class="dialog-text">On the PC running TabloView, open the Settings page and set a PIN for other devices under Network access. Then try again here.</div>
        <div class="dialog-actions"><button class="btn primary f" data-act="reload">Try again</button></div></div>`
    : `<form class="dialog-box" id="pinForm"><div class="dialog-title">Enter the PIN</div>
        <div class="dialog-text">The PIN set on the PC running TabloView. This TV is remembered afterwards.</div>
        <input class="pin-input f" id="pinInput" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password">
        <div class="error" id="pinError"></div>
        <div class="dialog-actions"><button class="btn primary f" type="submit">Sign in</button></div></form>`;
  box.classList.remove('hidden');
  focusEl(box.querySelector('.f'));
  const form = $('#pinForm');
  if (form) form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/lan/login', { method: 'POST', body: JSON.stringify({ pin: $('#pinInput').value.trim() }) });
      location.reload();
    } catch (err) { $('#pinError').textContent = err.message; }
  });
}

// Broadcast captions moved up to `bottom` (% from the top), clear of the title and bar. Roll-up captions
// have two or three rows up at once, each its own cue (hls.js numbers them by row): they're kept a row
// apart in their order. Moved all to one spot, the line scrolling away showed through the new one
// (a forum report from the Google TV app, 2026-10-28)
// A broadcast can carry captions in two languages (CC1, and CC3: usually Spanish), and hls.js makes a
// track of each. Only one is shown: CC1, the main one (hls.js calls it 'en' whatever its language).
// Both shown were drawn over each other (a forum report, 2026-11-09: English and Spanish ghosting)
// Each stream adds tracks of its own (hls.js never reuses a captions track, and a video's tracks
// can't be removed): the newest is the one in use. The first, picked before, was an earlier stream's,
// so captions stopped after a jump, a resume or the next recording (a forum user, 2026-11-18)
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

// ---------------------------------------------------------------------------
// Player: recordings (resume, skip, progress saved to the Tablo) and live TV (channel up/down)
// ---------------------------------------------------------------------------
const player = {
  open: false,
  s: {},  // what's playing: { kind: 'rec' | 'live', id, sessionId, offset, duration, ... }

  video: () => $('#video'),

  show(title, sub, picture) {
    if (APP) APP.setPlaying(true);
    $('#osdTitle').textContent = title;
    $('#osdSub').textContent = sub || '';
    $('#playerBack').style.backgroundImage = picture ? `url('${picture.replace(/'/g, '%27')}')` : '';
    $('#player').classList.remove('hidden');
    if (location.hash !== '#/play') { this.returnTo = location.hash || '#/'; location.hash = '#/play'; }
    this.open = true;
    this.wake();
  },

  // OK: Pause, skip, Back to live, Captions, Shape, Close
  showControls(index = 0) {
    const live = this.s.kind === 'live';
    const skipBreak = !live && this.inBreak ? [['skipbreak', `Skip ${this.inBreak.kind} ▶▶`]] : [];
    const shape = this.s.shapeKey ? [['shape', `Shape: ${SHAPE_NAMES[shapeOf(this.s.shapeKey)]}`]] : [];
    const cc = ['cc', state.captions ? 'CC: On' : 'CC: Off'];
    const hit = live && this.liveAiring();
    const record = hit ? [['record', isRecording(hit.a) ? '● Recording' : '● Record']] : [];
    const paused = (dual.on && dual.active === 'second' ? dual.video() : this.video()).paused;
    // Two channels: the layout, and closing the one you aren't hearing (also Back)
    const other = dual.on && (dual.active === 'second' ? this.s.channel : dual.s.channel);
    const second = live && !dual.on ? [['second', '+ Add a channel']] : [];  // (on a TV that can't, it says so when pressed)
    const lastCh = live && !dual.on && state.lastChannel && state.lastChannel.channel_id !== this.s.id
      ? [['lastch', `↩ ${chLabel(state.lastChannel)}`]] : [];
    const replayCc = !dual.on && !state.captions && this.s.captionsInVideo !== false ? [['replaycc', '◀◀ 10 s + CC']] : [];
    // Played by the box itself: no pausing or going back, and no second channel (CC on: the PC's conversion)
    const boxLive = live && this.directPlaying && !dual.on;
    this.controlList = boxLive
      ? [['guide', 'Guide'], ...lastCh, ...record, cc, ['close', '✕ Close']]
      : dual.on
      ? [['pause', paused ? '▶ Play' : '❚❚ Pause'], ['layout', `Layout: ${DUAL_LAYOUT_NAMES[dual.layout]}`], cc, ['close2', `✕ Close ${other ? other.name : 'the other'}`], ['close', '✕ Close both']]
      : live
      ? [['guide', 'Guide'], ['pause', paused ? '▶ Play' : '❚❚ Pause'], ['live', 'Back to live'], ...lastCh, ...replayCc, ...record, cc, ...shape, ...second, ['close', '✕ Close']]
      : [...skipBreak, ['pause', this.video().paused ? '▶ Play' : '❚❚ Pause'], ['back', '◀◀ 10 s'], ...replayCc, ['fwd', '30 s ▶▶'], cc, ...shape, ['close', '✕ Close']];
    this.controlIndex = Math.min(index, this.controlList.length - 1);
    this.controls = true;
    this.shapeMenu = false;
    this.renderControls();
  },

  // Shape: the choices in place of the buttons, the current one highlighted
  showShapes() {
    const now = shapeOf(this.s.shapeKey);
    this.controlList = SHAPES.map(v => [v, SHAPE_NAMES[v]]);
    this.controlIndex = SHAPES.indexOf(now);
    this.shapeMenu = true;
    this.renderControls();
  },

  async pickShape(shape) {
    const key = this.s.shapeKey;
    if (shape === 'auto') delete state.shapes[key]; else state.shapes[key] = shape;
    applyShape(this.video(), key);
    this.showControls();  // back to the buttons, on Shape
    this.controlIndex = this.controlList.findIndex(([v]) => v === 'shape');
    this.renderControls();
    try {
      const res = await api('/api/settings/picture_shape', { method: 'POST', body: JSON.stringify({ channel: key, shape }) });
      state.shapes = res.picture_shapes || state.shapes;
    } catch (err) { this.message(`Couldn't save the shape: ${err.message}`); setTimeout(() => this.message(''), 4000); }
  },

  renderControls() {
    const box = $('#osdControls');
    // The shape choices are short names; the highlighted one is explained underneath
    const hint = this.shapeMenu ? SHAPE_HINTS[this.controlList[this.controlIndex][0]] : '';
    box.innerHTML = `<div class="ctl-row">${this.controlList.map(([, label], i) => `<button class="ctl ${i === this.controlIndex ? 'on' : ''}" data-ctl="${i}">${esc(label)}</button>`).join('')}</div>`
      + (hint ? `<div class="ctl-hint">${esc(hint)}</div>` : '');
    box.classList.remove('hidden');
    this.wake();
    clearTimeout(this.controlsTimer);
    this.controlsTimer = setTimeout(() => this.hideControls(), 8000);
  },

  moveControl(dir) {
    this.controlIndex = Math.max(0, Math.min(this.controlList.length - 1, this.controlIndex + dir));
    this.renderControls();
  },

  pressControl() {
    const what = this.controlList[this.controlIndex][0];
    if (this.shapeMenu) { this.pickShape(what); return; }
    if (what === 'shape') { this.showShapes(); return; }
    if (what === 'close') { this.hideControls(); this.exit(); return; }
    if (what === 'record') { this.recordLive(); return; }
    if (what === 'skipbreak') { this.hideControls(); this.skipBreak(); return; }
    if (what === 'second') { this.hideControls(); dual.pick(); return; }
    if (what === 'close2') { this.hideControls(); dual.closeOther(); return; }
    if (what === 'lastch') { this.hideControls(); this.lastChannel(); return; }
    if (what === 'guide') { this.hideControls(); guideBox.open(); return; }
    if (what === 'replaycc') { this.hideControls(); this.whatDidTheySay(); return; }
    if (what === 'layout') {
      dual.cycleLayout();
      this.controlList[this.controlIndex][1] = `Layout: ${DUAL_LAYOUT_NAMES[dual.layout]}`;
      this.renderControls();
      return;
    }
    if (what === 'cc') {
      this.toggleCaptions();
      this.controlList[this.controlIndex][1] = state.captions ? 'CC: On' : 'CC: Off';
    } else if (what === 'pause') this.togglePlay();
    else if (what === 'back') this.skip(-10);
    else if (what === 'fwd') this.skip(30);
    else if (what === 'live') { const w = this.liveWindow(); if (w) this.video().currentTime = Math.max(w.start, w.end - 6); this.video().play().catch(() => {}); }
    const play = this.controlList.find(([v]) => v === 'pause');
    if (play) play[1] = (dual.on && dual.active === 'second' ? dual.video() : this.video()).paused ? '▶ Play' : '❚❚ Pause';
    this.renderControls();
  },

  hideControls() {
    this.controls = false;
    this.shapeMenu = false;
    clearTimeout(this.controlsTimer);
    $('#osdControls').classList.add('hidden');
    // The title bar's own timer ran out while the buttons were up: start it again, or the bar
    // stayed on screen until the next key
    if (this.open) this.wake();
  },

  // Close the player and go back to the screen it was opened from
  exit() {
    if (location.hash === '#/play') history.back();
    // Some TV browsers don't step back through #/ addresses: close it ourselves then
    setTimeout(() => {
      if (!this.open) return;
      this.close();
      location.replace(this.returnTo || '#/');
    }, 400);
  },

  wake() {
    const p = $('#player');
    p.classList.remove('idle');
    tickClock();  // the time is right the moment it shows
    this.placeCaptions();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if ((this.directPlaying || !this.video().paused) && !this.controls) { p.classList.add('idle'); this.placeCaptions(); }
    }, 4000);
  },

  // "What did they say?": jump back 10 s and turn captions on for 15 s if they were off
  whatDidTheySay() {
    this.skip(-10);
    if (this.held) { this.held = false; this.video().play().catch(() => {}); }
    const s = this.s;
    if (state.captions || s.captionsInVideo === false) {
      this.banner('Back 10 s');
      return;
    }
    clearTimeout(this.tempCcTimer);
    state.captions = true;
    this.applyCaptions();
    this.tempCcTimer = setTimeout(() => {
      this.tempCcTimer = null;
      if (this.s === s) {
        state.captions = false;
        this.applyCaptions();
      }
    }, 15000);
    this.banner('Back 10 s · captions on for 15 s');
  },

  // Flip back to the previous live channel
  lastChannel() {
    const prev = state.lastChannel;
    if (!prev || prev.channel_id === this.s.id) { this.banner('No previous channel yet'); return; }
    this.tune(prev.channel_id);
  },

  // Closed captions: the broadcast's own, carried in the converted video; hls.js makes them a text
  // track, which this shows or hides (the same switch as the PC page's CC button)
  toggleCaptions() {
    if (this.tempCcTimer) { clearTimeout(this.tempCcTimer); this.tempCcTimer = null; }
    state.captions = !state.captions;
    try { localStorage.setItem('tablo_cc', state.captions ? '1' : '0'); } catch { /* this visit only */ }
    this.applyCaptions();
    if (dual.on) dual.apply();
    const s = this.s;
    if (state.captions && this.open && s.sessionId && s.captionsInVideo === false && !(dual.on && dual.active === 'second')) {
      // This PC's graphics chip (AMD, Apple) drops captions: start again from here, converted on
      // the CPU with them. Turning them off just hides them
      this.banner('Turning on captions…');
      if (s.kind === 'rec') this.startRecording(this.position());
      else this.tune(s.id);
      return;
    }
    if (state.captions && !this.video().textTracks.length) this.banner('Captions appear as soon as the broadcast sends them');
  },

  applyCaptions() {
    const shown = captionTrack(this.video());
    const heard = !(dual.on && dual.active === 'second');  // two channels: captions on the one you hear
    for (const t of this.video().textTracks) {
      t.mode = t !== shown ? 'disabled' : state.captions && heard ? 'showing' : 'hidden';
      if (t.__raised) continue;
      t.__raised = true;
      t.addEventListener('cuechange', () => this.placeCaptions());
    }
  },

  // Only the chosen caption track may show. hls.js can turn on a track of its own (a second caption
  // channel, or a stream's track made again): two showing drew two sets of captions over each other,
  // until CC was turned off and on (a forum user, 1.4.4, after a pause). Put right as soon as it happens
  keepOneTrack() {
    const shown = captionTrack(this.video());
    const heard = !(dual.on && dual.active === 'second');
    const wrong = [...this.video().textTracks].some(t => (t.mode === 'showing') !== (state.captions && heard && t === shown));
    if (!wrong) return;
    const now = Date.now();
    if (now - (this.fixedTracksAt || 0) < 300) return;  // (never a tug of war with hls.js)
    this.fixedTracksAt = now;
    this.applyCaptions();
  },

  // Broadcast captions sit on the bottom rows: above the title and bar while they're up, low
  // down once they fade
  placeCaptions() {
    const line = $('#player').classList.contains('idle') ? 84 : 64;
    for (const t of this.video().textTracks) stackCues(t, line);
    for (const t of dual.video().textTracks) stackCues(t, line);
  },

  message(text) {
    const m = $('#osdMsg');
    m.style.whiteSpace = 'pre-line';
    m.textContent = text || '';
    m.classList.toggle('hidden', !text);
  },

  // run: playing the Watch list; next: the episode after one that just ended. Both pick up where
  // you left off, without asking. from: 'resume' or 'start', chosen on the recording's page
  async playEpisode(id, { run = false, next = null, from = null } = {}) {
    const ep = next || (run ? state.run.eps.find(e => e.id === id) : state.eps.get(id));
    if (!ep) return;
    if (!run) state.run = null;
    let start = ep.program_start || 0;
    if (run || next || from === 'resume') {
      if (ep.status !== 'Watched' && ep.position > 30) start = ep.position;
    } else if (!from && ep.status !== 'Watched' && ep.position > 30) {
      const pick = await choose(ep.show_title || 'Recording', `You stopped at ${fmt.clock(ep.position)}.`,
        [{ label: `Resume at ${fmt.clock(ep.position)}`, value: 'resume' }, { label: 'Start over', value: 'start' }]);
      if (!pick) return;
      if (pick === 'resume') start = ep.position;
    }
    const previous = this.open ? this.s.sessionId : null;  // the Watch list's recording before this one
    if (this.open) this.dropParked(this.s);
    this.s = { kind: 'rec', id, ep, duration: ep.length || ep.actual_duration || ep.duration || 0, shapeKey: ep.channel_identifier || ep.channel_name };
    this.held = false;
    this.dismissed = new Set();  // breaks whose banner Back put away: not shown again in this recording
    if (previous) { this.teardown(); await this.stopById(previous); }
    this.loadBreaks(this.s);
    this.loadPreviews(this.s);
    if (!run) this.findNext(this.s);
    const counter = run && state.run.eps.length > 1 ? ` · ${state.run.index + 1} of ${state.run.eps.length}` : '';
    this.show(ep.show_title || 'Recording', [fmt.se(ep.season_number, ep.episode_number), ep.title !== ep.show_title ? ep.title : ''].filter(Boolean).join(' · ') + counter,
      ep.snapshot_url || ep.backdrop_url || ep.cover_url);
    await this.startRecording(start);
  },

  // The show's next episode not yet watched (in the show's own order, as on the PC), for Up next
  async findNext(s) {
    if (!s.ep.show_id) return;
    let list;
    try { list = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(s.ep.show_id)}`)).episodes || []; } catch { return; }
    const i = list.findIndex(e => e.id === s.id);
    if (this.s === s && i >= 0) s.nextEp = list.slice(i + 1).find(e => e.status !== 'Watched' && e.recording_state !== 'recording') || null;
  },

  // Commercial breaks found in this recording, and signal dropouts: marked on the bar, skipped
  // automatically when that's on (Settings → Playback, the same settings as the PC), else OK skips
  async loadBreaks(s) {
    let res;
    try { res = await api(`/api/episodes/${encodeURIComponent(s.id)}/commercials`); } catch { return; }
    if (this.s !== s) return;
    Object.assign(s, { breaks: res.breaks || [], dropouts: res.dropouts || [], autoSkip: !!res.auto_skip,
      autoSkipDropouts: !!res.auto_skip_dropouts, skippedBreaks: new Set(), skippedDropouts: new Set() });
    this.drawMarks();
  },

  // Timeline previews from the Tablo's own trick-play file, as on the PC (the server fetches it in
  // the background once the recording starts, so ask again for a few seconds)
  async loadPreviews(s) {
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, i ? 1500 : 500));
      if (this.s !== s) return;
      try {
        const res = await api(`/api/episodes/${encodeURIComponent(s.id)}/previews`);
        if (res.times && res.times.length) { s.previewTimes = res.times; return; }
      } catch { /* try again */ }
    }
  },

  // The picture for a time in the recording: the Tablo's (whole recording) or, without those, the
  // frames FFmpeg saves as it converts (only what's converted so far)
  previewUrl(t) {
    const s = this.s, times = s.previewTimes || [];
    if (times.length) {
      let n = 0;
      while (n + 1 < times.length && times[n + 1] <= t) n++;
      return `/api/episodes/${encodeURIComponent(s.id)}/previews/${n}`;
    }
    return s.sessionId ? `/api/transcoded/${s.sessionId}/p${String(Math.floor(t / 5)).padStart(5, '0')}.jpg` : '';
  },

  // While skipping: the picture at the time being skipped to, until a moment after the last press
  showPreview(t) {
    const s = this.s, box = $('#osdPreview'), img = $('#osdPreviewImg');
    if (!s.duration) return;
    const url = this.previewUrl(t);
    img.onerror = () => img.classList.add('none');
    img.onload = () => img.classList.remove('none');
    if (url && img.getAttribute('src') !== url) img.src = url;
    img.classList.toggle('none', !url);
    $('#osdPreviewTime').textContent = fmt.clock(t);
    box.style.left = `${Math.max(11, Math.min(89, (t / s.duration) * 100))}%`;
    box.classList.remove('hidden');
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => box.classList.add('hidden'), 1500);
  },

  drawMarks() {
    const s = this.s, bar = $('#osdMarks');
    if (!s.duration || !s.breaks) { bar.innerHTML = ''; return; }
    const span = (b, cls) => `<span class="${cls}" style="left:${(b.start / s.duration) * 100}%;width:${Math.max(0.3, ((b.end - b.start) / s.duration) * 100)}%"></span>`;
    bar.innerHTML = s.breaks.map(b => span(b, 'osd-mark')).join('') + s.dropouts.map(d => span(d, 'osd-mark drop')).join('');
  },

  // In a break (or a dropout): skip it once automatically, or offer OK to skip
  checkBreak(pos) {
    const s = this.s;
    const find = (list, edge) => (list || []).findIndex(b => pos >= b.start && pos < b.end - edge);
    let i = find(s.breaks, 2), kind = 'break';
    if (i < 0) { i = find(s.dropouts, 0.5); kind = 'dropout'; }
    if (i < 0) { this.showSkip(null); return; }
    const b = (kind === 'break' ? s.breaks : s.dropouts)[i];
    const long = kind === 'break' && b.end - b.start > LONG_BREAK;
    const auto = (kind === 'break' ? s.autoSkip && !long : s.autoSkipDropouts) && !this.video().paused;  // (not while stopped on a spot)
    const done = kind === 'break' ? s.skippedBreaks : s.skippedDropouts;
    if (auto && !done.has(i)) {
      done.add(i);
      this.showSkip(null);
      if (kind === 'break') {
        // Up within a few seconds: it was the show (back, and never skipped again in this recording)
        this.undo = () => this.notABreak(b, pos);
        clearTimeout(this.undoTimer);
        this.undoTimer = setTimeout(() => { this.undo = null; }, 8000);
        this.banner(`Skipped a ${fmt.mins(b.end - b.start)} commercial break · ▲ to undo`, 8000);
      } else this.banner('Skipped a signal dropout');
      this.seekTo(b.end);
      return;
    }
    // Watching it anyway (or went back into one already skipped): OK skips it; Back puts it away
    const key = `${kind}${b.start}`;
    if (this.dismissed && this.dismissed.has(key)) { this.showSkip(null); return; }
    const what = kind === 'break' ? (long ? 'Long break? (not skipped on its own)' : 'Commercial break') : 'Signal dropout';
    this.showSkip({ end: b.end, key, kind: kind === 'break' ? 'break' : 'dropout', text: `${what} · ${fmt.clock(b.end - pos)} left · OK, then OK again to skip · Back to hide` });
  },

  notABreak(b, from) {
    const s = this.s;
    this.undo = null;
    clearTimeout(this.undoTimer);
    s.breaks = (s.breaks || []).filter(x => x !== b);
    s.skippedBreaks = new Set();
    this.drawMarks();
    this.seekTo(b.start);  // where the show was cut off
    this.banner('Got it: that part won’t be skipped again');
    api(`/api/episodes/${encodeURIComponent(s.id)}/commercials/not_a_break`, { method: 'POST', body: JSON.stringify({ start: b.start, end: b.end }) })
      .catch(err => this.banner(`Couldn’t save that: ${err.message}`));
  },

  showSkip(skip) {
    this.inBreak = skip;
    const el = $('#skipBanner');
    el.textContent = skip ? skip.text : '';
    el.classList.toggle('hidden', !skip);
  },

  // Back while the banner is up: put it away and keep watching
  hideSkip() {
    if (this.inBreak && this.inBreak.key) (this.dismissed = this.dismissed || new Set()).add(this.inBreak.key);
    this.showSkip(null);
  },

  skipBreak() {
    const end = this.inBreak && this.inBreak.end;
    this.showSkip(null);
    if (end) this.seekTo(end);
  },

  async startRecording(start) {
    const s = this.s;
    // Each start overtakes the one before: a stream that arrives after a newer start was asked for
    // is stopped at once (quick skips each left an FFmpeg running, seven at a time)
    const gen = s.gen = (s.gen || 0) + 1;
    clearTimeout(this.seekTimer);
    this.pendingSeek = null;
    this.teardown();
    // The stream playing is set aside, not stopped: skipping back into it plays at once. (A forum user,
    // 2026-11-28: once a skip had started the stream again, skipping back before that point started it
    // again too, and getting past commercials took a "Starting…" at nearly every press)
    const was = s.sessionId;
    s.sessionId = null;
    if (was) await this.park(s, was);
    s.lastSaved = start;
    const back = this.parkedAt(s, start);
    if (back) {
      s.parked = s.parked.filter(p => p !== back);
      try {
        const res = await api('/api/episodes/stream/resume', { method: 'POST', body: JSON.stringify({ session_id: back.sessionId }) });
        if (this.s !== s || s.gen !== gen) { if (this.s === s) await this.park(s, back.sessionId); else this.stopById(back.sessionId); return; }
        s.offset = back.offset;
        s.sessionId = back.sessionId;
        s.captionsInVideo = back.captions !== false;
        this.attach(res.stream_url, start - back.offset);
        clearInterval(this.progressTimer);
        this.progressTimer = setInterval(() => this.saveProgress(), 30000);
        return;
      } catch { /* gone (TabloView closed it): start one there as usual */ }
      if (this.s !== s || s.gen !== gen) return;
    }
    s.offset = start;
    this.message('Starting…');
    try {
      // The stream just set aside lends its session with the Tablo (asking again took about 2 s)
      const lender = (s.parked || []).slice(-1)[0];
      const res = await api(`/api/episodes/${encodeURIComponent(s.id)}/watch?transcode=true&start=${Math.floor(start)}&captions=${state.captions ? 1 : 0}${lender ? `&borrow=${lender.sessionId}` : ''}`, { method: 'POST' });
      if (this.s !== s || s.gen !== gen) return this.stopById(res.session_id);  // closed, or overtaken
      s.sessionId = res.session_id;
      s.captionsInVideo = res.captions !== false;
      if (res.length) s.duration = res.length;  // as the Tablo has it now (a game recorded past the guide's end)
      // A recording still in progress starts at the Tablo's piece the point falls in, a few seconds
      // before it: the bar goes by where it really starts, and playing starts at the point
      if (typeof res.start === 'number' && res.start <= start) s.offset = res.start;
      this.attach(res.stream_url, start - s.offset);
      clearInterval(this.progressTimer);
      this.progressTimer = setInterval(() => this.saveProgress(), 30000);
    } catch (err) {
      this.message(`Couldn't start it: ${err.message}`);
    }
  },

  // A recording's stream set aside (see startRecording): TabloView stops converting it but keeps what
  // it has, for a few minutes. At most PARKED_MAX; the oldest goes when there are more
  async park(s, sessionId) {
    try {
      const p = await api('/api/episodes/stream/park', { method: 'POST', body: JSON.stringify({ session_id: sessionId }) });
      s.parked = [...(s.parked || []), { sessionId, offset: p.start, end: p.start + p.seconds, captions: p.captions, at: Date.now() }];
      while (s.parked.length > PARKED_MAX) this.stopById(s.parked.shift().sessionId);
    } catch { this.stopById(sessionId); }
  },

  // The stream set aside that has this point of the recording converted (and captions, if they're on)
  parkedAt(s, time) {
    const now = Date.now();
    for (const p of (s.parked || []).filter(x => now - x.at > PARKED_MS)) this.stopById(p.sessionId);
    s.parked = (s.parked || []).filter(x => now - x.at <= PARKED_MS);
    return s.parked.find(p => time >= p.offset && time <= p.end - 3 && (!state.captions || p.captions !== false)) || null;
  },

  dropParked(s, keepalive = false) {
    for (const p of (s && s.parked) || []) this.stopById(p.sessionId, keepalive);
    if (s) s.parked = [];
  },

  async tune(channelId) {
    const c = allChannels().find(x => x.channel_id === channelId);
    if (!c) return;
    // (only antenna channels use the Tablo's tuners)
    if (c.kind === 'ota' && !this.open && !await tunerQuestion(`watching ${chLabel(c)}`)) return;
    if (this.s.kind === 'live' && this.s.channel && this.s.channel.channel_id !== channelId) {
      state.lastChannel = this.s.channel;
    }
    const previous = this.s.sessionId;  // the channel playing now (changing channel), if any
    const s = { kind: 'live', id: channelId, channel: c, shapeKey: channelId };
    this.s = s;
    const on = nowNext(c).now;
    this.show(on ? on.title : c.name, `${c.major > 0 ? `${c.major}.${c.minor} ` : ''}${c.name}`, on && (on.backdrop_url || on.cover_url));
    this.banner(`${c.major > 0 ? `${c.major}.${c.minor} ` : ''}${c.name}`);
    this.teardown();
    await this.stopById(previous);  // its tuner goes back to the Tablo before this one asks for one
    this.message(`Tuning ${c.name}…`);
    try {
      // Play on this box: antenna channels by the box's own decoders, unless captions are on (the
      // conversion carries them), two channels are on, or this channel wouldn't play that way
      const boxPlays = c.kind === 'ota' && direct.on() && !dual.on && !state.captions && !direct.failed.has(channelId);
      const res = noteViewer(await api('/api/live/tune', { method: 'POST', body: JSON.stringify({ channel_id: channelId, transcode: true, kind: c.kind, captions: state.captions, direct: boxPlays }) }));
      if (this.s !== s) return this.stopById(res.session_id);  // changed channel again meanwhile
      s.sessionId = res.session_id;
      s.captionsInVideo = res.captions !== false;
      s.url = res.stream_url;
      if (res.direct) this.attachDirect(res.stream_url);
      else this.attach(res.stream_url);
      if (dual.on) dual.apply();
    } catch (err) {
      this.message(err.status === 409 || err.status === 503 ? `${err.message} Press Back to choose something else.` : `Couldn't tune ${c.name}: ${err.message}`);
    }
  },

  // What's on the channel playing, if the Tablo can record it (as the PC player's Record button):
  // streaming channels that allow recording, by the airing's ID; antenna ones with guide data
  liveAiring() {
    const c = this.s.kind === 'live' && allChannels().find(x => x.channel_id === this.s.id);
    const a = c && nowNext(c).now;
    if (!a) return null;
    if (a.airing_id) return c.can_record ? { c, a } : null;
    return a.path && !a.path.startsWith('/channel/') && !a.path.startsWith('/cloud/') ? { c, a } : null;
  },

  // Record what's on, from now until it ends
  async recordLive() {
    const hit = this.liveAiring();
    if (!hit) return;
    if (isRecording(hit.a)) { this.banner(`${hit.a.title} is recording on your Tablo`); return; }
    // Rewound: the Tablo records from now; TabloView can keep its buffer from here and join it on
    const v = $('#video');
    const end = v && v.seekable && v.seekable.length ? v.seekable.end(v.seekable.length - 1) : 0;
    const behind = end ? Math.max(0, end - v.currentTime) : 0;
    let fromHere = false;
    if (behind >= 30 && this.s.sessionId) {
      const back = behind < 90 ? `${Math.round(behind)} seconds` : `${Math.round(behind / 60)} minutes`;
      const how = await choose(`Record ${hit.a.title} from where you are?`,
        `Your Tablo can only record from now. TabloView can keep the ${back} you've gone back, and when the recording has finished, put both together in one MP4 in your export folder. The recording in your Library still starts from now.`,
        [{ label: `From here (${back} back)`, value: 'here' }, { label: 'From now', value: 'now' }, { label: 'Cancel', value: null }]);
      if (!how) return;
      fromHere = how === 'here';
    }
    try {
      if (hit.a.airing_id) await api('/api/streaming/record', { method: 'POST', body: JSON.stringify({ airing_id: hit.a.airing_id, scheduled: true }) });
      else await api('/api/guide/episodes/schedule', { method: 'POST', body: JSON.stringify({ path: hit.a.path, scheduled: true }) });
      hit.a.schedule_state = 'scheduled';
      if (fromHere) {
        try {
          await api('/api/live/record_from_here', { method: 'POST', body: JSON.stringify({
            session_id: this.s.sessionId, behind, show_title: hit.a.show_title || hit.a.title, title: hit.a.title,
            episode_title: hit.a.episode_title || '', air_datetime: hit.a.air_datetime, duration: hit.a.duration || 0, channel: hit.c.name || '' }) });
          this.banner(`Recording ${hit.a.title}. When it's done, it'll be in the export folder from here, in one file.`, 5000);
        } catch (err) {
          this.banner(`Recording ${hit.a.title} from now (the part before couldn't be kept: ${err.message})`, 5000);
        }
      } else {
        this.banner(`Recording ${hit.a.title} until it ends. It'll be in your Library.`);
      }
    } catch (err) {
      this.banner(`Couldn't record it: ${err.message}`);
    }
    if (this.controls) {
      const i = this.controlList.findIndex(([v]) => v === 'record');
      if (i >= 0) this.controlList[i][1] = isRecording(hit.a) ? '● Recording' : '● Record';
      this.renderControls();
    }
  },

  // Channel up/down in live TV, through the list it was picked from
  surf(dir, skip = null) {
    const list = liveChannels().filter(c => c.channel_id !== skip);  // (two channels: not the other one)
    const i = list.findIndex(c => c.channel_id === this.s.id);
    if (i < 0 || !list.length) return;
    const next = list[(i + dir + list.length) % list.length];
    clearTimeout(this.surfTimer);
    this.banner(`${next.major > 0 ? `${next.major}.${next.minor} ` : ''}${next.name}`);
    this.surfTarget = next.channel_id;
    // Wait a moment, so pressing several times goes straight to the last channel
    this.surfTimer = setTimeout(() => this.tune(this.surfTarget), 700);
    this.s = { ...this.s, id: next.channel_id };
  },

  banner(text, ms = 3000) {
    let b = $('#player .chan-banner');
    if (!b) { b = document.createElement('div'); b.className = 'chan-banner'; $('#player').appendChild(b); }
    b.textContent = text;
    b.classList.remove('hidden');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => b.classList.add('hidden'), ms);
  },

  // at: seconds into the stream to start from (a stream set aside, played again where a skip landed)
  attach(url, at = 0) {
    if (!hlsReady) { hlsLoaded.then(() => this.attach(url, at)); return; }
    const video = this.video();
    this.teardown();
    applyShape(video, this.s.shapeKey);
    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, backBufferLength: 90, maxBufferLength: 60, maxBufferSize: 80 * 1000 * 1000,
        ...(at > 0 ? { startPosition: at } : {}) });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (!this.held) video.play().catch(() => {}); });
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else this.message('The stream stopped. Press Back and try again.');
      });
      this.hls = hls;
    } else {
      video.src = url;  // Safari-style browsers play HLS themselves
      if (at > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = at; }, { once: true });
      if (!this.held) video.play().catch(() => {});
    }
    // Stopped on a spot while searching: its picture, waiting for OK
    video.onloadeddata = () => { if (this.held) { this.message(''); $('#player').classList.add('started'); this.wake(); } };
    video.onplay = () => { this.held = false; };
    // Playing: the title bar fades as usual (its timer ran out while it was still starting, and
    // left it up until a key was pressed)
    video.onplaying = () => { this.message(''); $('#player').classList.add('started'); this.wake(); };
    video.onended = () => this.ended();
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.tick(), 500);
  },

  // Play on this box: the TV app's own player shows the Tablo's stream behind this page, which goes
  // see-through over it (the bar, the clock and the Guide still drawn here). No picture within
  // DIRECT_WAIT, or the box's player failing: the PC converts this channel instead, as usual
  attachDirect(url) {
    this.teardown();
    const s = this.s;
    s.direct = true;
    s.captionsInVideo = false;  // (CC on: tuned again, converted, with them)
    this.directPlaying = true;
    $('#player').classList.add('direct');
    document.documentElement.classList.add('direct');
    this.placeDirect();
    APP.playDirect(new URL(url, location.href).href);
    clearTimeout(this.directTimer);
    this.directTimer = setTimeout(() => {
      if (this.s === s && this.directPlaying && !s.directStarted) this.directFailed(`no picture after ${DIRECT_WAIT / 1000} s`);
    }, DIRECT_WAIT);
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.tick(), 500);
  },

  // The box's picture where the player is: full screen, or the Guide's box
  placeDirect() {
    if (!this.directPlaying) return;
    if (!this.mini) { APP.directArea(0, 0, 1, 1); return; }
    const r = $('#player').getBoundingClientRect();
    APP.directArea(r.left / innerWidth, r.top / innerHeight, r.width / innerWidth, r.height / innerHeight);
  },

  // News from the box's player (window.tvDirectEvent)
  onDirect(what, detail) {
    if (!this.directPlaying) return;
    const s = this.s;
    if (what === 'playing') { s.directStarted = true; clearTimeout(this.directTimer); this.message(''); $('#player').classList.add('started'); this.wake(); }
    else if (what === 'buffering') { if (s.directStarted) this.message('Waiting for the picture…'); }
    else if (what === 'resumed') { if (s.directStarted) this.message(''); }
    else if (what === 'error') this.directFailed(`the box's player stopped (${detail})`);
    else if (what === 'ended') this.directFailed('the stream ended');
    else if (what === 'stopped') { this.teardown(); this.exit(); }  // Home on the remote: freed now
  },

  async directFailed(why) {
    const s = this.s;
    if (!this.directPlaying || s.kind !== 'live') return;
    console.warn(`Play on this box: ${why}`);
    direct.failed.add(s.id);  // (until the page is opened again)
    this.teardown();
    await this.tune(s.id);  // (its channel banner first, then this over it)
    if (this.open && this.s.id === s.id) this.banner("This box couldn't play the channel itself, so the PC is converting it. If that keeps happening, turn off Play on this box in the menu.", 7000);
  },

  position() {
    if (this.pendingSeek !== null && this.pendingSeek !== undefined) return this.pendingSeek;  // a jump about to start
    return Math.floor((this.s.offset || 0) + (this.video().currentTime || 0));
  },

  liveWindow() {
    const v = this.video();
    return v.seekable && v.seekable.length ? { start: v.seekable.start(0), end: v.seekable.end(v.seekable.length - 1) } : null;
  },

  tick() {
    const s = this.s, v = this.video();
    if (s.kind === 'rec') {
      const pos = this.position();
      $('#osdNow').textContent = fmt.clock(pos);
      $('#osdEnd').textContent = s.duration ? fmt.clock(s.duration) : '';
      $('#osdPlayed').style.width = s.duration ? `${Math.min(100, (pos / s.duration) * 100)}%` : '0';
      $('#osdHint').textContent = this.held ? 'Paused here · OK to play' : v.paused ? 'Paused' : '';
      if (s.breaks) this.checkBreak(pos);
    } else {
      const w = this.liveWindow();
      const behind = w ? Math.max(0, w.end - v.currentTime) : 0;
      $('#osdNow').textContent = behind < 12 ? 'LIVE' : `−${fmt.clock(behind)}`;
      $('#osdEnd').textContent = '';
      $('#osdPlayed').style.width = w && w.end > w.start ? `${Math.min(100, ((v.currentTime - w.start) / (w.end - w.start)) * 100)}%` : '100%';
      $('#osdHint').textContent = v.paused && !this.directPlaying ? 'Paused' : '';
    }
  },

  // Searching a recording: the picture stays stopped where you land (it used to play on as soon as
  // the presses stopped), until OK or Play
  hold() {
    if (!state.stopAfterSearch) return;
    this.held = true;
    this.video().pause();
  },

  togglePlay() {
    if (this.directPlaying && !dual.on) { this.banner("Pausing isn't available while this box plays the channel itself"); this.wake(); return; }
    const v = dual.on && dual.active === 'second' ? dual.video() : this.video();
    if (v.paused) v.play().catch(() => {}); else v.pause();
    this.wake();
  },

  skip(seconds) {
    const s = this.s, v = this.video();
    this.wake();
    if (s.kind === 'live') {
      const w = this.liveWindow();
      if (w) v.currentTime = Math.max(w.start, Math.min(w.end - 2, v.currentTime + seconds));
      return;
    }
    this.hold();
    this.seekTo(this.position() + seconds);
    this.showPreview(this.position());
  },

  seekTo(time) {
    const s = this.s, v = this.video();
    const target = Math.max(0, Math.min((s.duration || Infinity) - 5, time));
    const rel = target - (s.offset || 0);
    const w = this.liveWindow();  // for a recording: what's converted so far
    // Within what's been converted: jump there; earlier than the stream starts or past what's
    // converted, start the stream again at that point
    if (this.pendingSeek == null && rel >= 0 && w && rel <= w.end - 1) { v.currentTime = rel; return; }
    // Wait for the presses to stop, then start the stream once at the total (▶▶▶ = one 90 s jump)
    this.pendingSeek = target;
    this.tick();
    clearTimeout(this.seekTimer);
    this.seekTimer = setTimeout(() => this.startRecording(this.pendingSeek), 800);
  },

  // Save the resume point on the Tablo; near the end, mark the recording watched instead
  saveProgress(final = false) {
    const s = this.s;
    if (s.kind !== 'rec' || s.markedWatched) return;
    const pos = this.position();
    const keepalive = final;
    // The recording's page shows it straight away on coming back
    const ep = state.eps.get(s.id) || s.ep;
    if (s.duration && pos >= s.duration - Math.max(120, s.duration * 0.05)) {
      s.markedWatched = true;
      if (ep) Object.assign(ep, { status: 'Watched', position: 0 });
      fetch(`/api/episodes/${encodeURIComponent(s.id)}/watched`, { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ watched: true }), keepalive }).catch(() => {});
    } else if (pos > 30 && Math.abs(pos - (s.lastSaved || 0)) >= 10) {
      s.lastSaved = pos;
      if (ep) ep.position = pos;
      fetch(`/api/episodes/${encodeURIComponent(s.id)}/progress`, { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: JSON.stringify({ position: pos }), keepalive }).catch(() => {});
    }
  },

  ended() {
    if (this.s.kind !== 'rec') return;
    this.saveProgress(true);
    const next = state.run ? state.run.eps[state.run.index + 1] : state.autoplay && this.s.nextEp;
    if (!next) {
      if (state.run) this.runFinished();
      this.message(state.run ? 'That was the last one on your Watch list' : 'Finished');

      // Back to the recording's page (exit closes it itself where stepping back doesn't, as in the
      // TV app on a phone)
      const id = this.s.id;
      setTimeout(() => { if (this.open && this.s.id === id && location.hash === '#/play') this.exit(); }, 3000);
      return;
    }
    // The Watch list's next one, or the show's next episode, starts by itself in a few seconds (OK
    // starts it now, Back stops)
    let left = 8;
    const title = [next.show_title || this.s.ep.show_title, fmt.se(next.season_number, next.episode_number)].filter(Boolean).join(' · ');
    const say = () => this.message(`Up next: ${title} in ${left} s\nOK to play it now · Back to stop`);
    say();
    this.upNext = setInterval(() => { left -= 1; if (left <= 0) this.playNext(); else say(); }, 1000);
  },

  playNext() {
    clearInterval(this.upNext);
    this.upNext = null;
    if (!state.run) {
      if (this.s.nextEp) this.playEpisode(this.s.nextEp.id, { next: this.s.nextEp });
      return;
    }
    if (!state.run.eps[state.run.index + 1]) return;
    this.runFinished();
    state.run.index += 1;
    this.playEpisode(state.run.eps[state.run.index].id, { run: true });
  },

  // The Watch list's current recording, if it was watched to the end: it comes off the list and,
  // with Watch and delete, is deleted from the Tablo (never when it's protected there). Only on
  // moving on or closing, as on the PC.
  runFinished() {
    const ep = state.run && state.run.eps[state.run.index];
    if (!ep || ep.id !== this.s.id || !this.s.markedWatched || ep.finished) return;
    ep.finished = true;
    api(`/api/watchlist/${encodeURIComponent(ep.id)}/finished`, { method: 'POST', body: JSON.stringify({ delete: state.run.deleteAfter }) }).catch(() => {});
  },

  teardown() {
    clearInterval(this.tickTimer);
    $('#player').classList.remove('started');
    if (this.directPlaying) {
      this.directPlaying = false;
      clearTimeout(this.directTimer);
      APP.stopDirect();
      $('#player').classList.remove('direct');
      document.documentElement.classList.remove('direct');
    }
    const v = this.video();
    emptyTracks(v);  // (first, while the video still has its stream: see emptyTracks)
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    v.pause();
    v.removeAttribute('src');
    v.load();
  },

  stopById(sessionId, keepalive = false) {
    if (!sessionId) return Promise.resolve();
    return fetch('/api/live/stop', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS, body: stopBody(sessionId), keepalive }).catch(() => {});
  },

  // The Tablo's session ends too, so a live channel's tuner is freed at once
  stopSession(keepalive = false) {
    const id = this.s.sessionId;
    this.s.sessionId = null;
    return this.stopById(id, keepalive);
  },

  close(keepalive = false) {
    if (!this.open) return;
    guideBox.close();
    if (APP) APP.setPlaying(false);
    dual.stop(keepalive);
    if (this.tempCcTimer) {
      clearTimeout(this.tempCcTimer);
      this.tempCcTimer = null;
      state.captions = stored('tablo_cc', '0') === '1';
    }
    this.undo = null;
    this.held = false;  // (stopped on a spot while searching: the next thing played starts as usual)
    clearTimeout(this.seekTimer);
    this.pendingSeek = null;
    if (this.s.kind === 'rec') this.s.gen = (this.s.gen || 0) + 1;  // a stream still starting is stopped when it arrives
    this.saveProgress(true);
    this.runFinished();
    state.run = null;
    clearInterval(this.upNext);
    this.upNext = null;
    this.hideControls();
    this.showSkip(null);
    $('#osdMarks').innerHTML = '';
    clearTimeout(this.previewTimer);
    $('#osdPreview').classList.add('hidden');
    clearInterval(this.progressTimer);
    clearTimeout(this.surfTimer);
    this.teardown();
    this.stopSession(keepalive);
    this.dropParked(this.s, keepalive);
    this.s = {};
    this.open = false;
    this.message('');
    $('#player').classList.add('hidden');
  },
};

// ---------------------------------------------------------------------------
// Two channels at once (live TV), as on the PC (asked for on the forum): the player keeps the first
// channel in #video; this runs the second in #video2. You hear one of them; ◀ ▶ pick which, ▲ ▼
// change the one you hear, Back closes the other. Each takes a tuner, and the TV decodes two
// pictures: cheaper sticks may not manage, so it isn't offered on a TV with under 2 GB of memory,
// and if the TV starts dropping frames or the second picture stalls, one is closed (and the TV
// remembers, to say so the next time).
// ---------------------------------------------------------------------------
const DUAL_LAYOUTS = ['side', 'pip'];
const DUAL_LAYOUT_NAMES = { side: 'Side by side', pip: 'Big and small' };
const chLabel = c => `${c.major > 0 ? `${c.major}.${c.minor} ` : ''}${c.name}`;

const dual = {
  on: false, picking: false, active: 'main', s: {},
  layout: stored('tv_dual_layout', 'side') === 'pip' ? 'pip' : 'side',

  video: () => $('#video2'),
  // Too little memory to decode two pictures (navigator.deviceMemory: rounded GB; not every browser says)
  allowed: () => !(navigator.deviceMemory && navigator.deviceMemory < 2),
  heardChannel() { return this.on && this.active === 'second' ? this.s.channel : player.s.channel; },

  // "Add a channel": the list of channels to pick the second from
  async pick() {
    if (this.on || player.s.kind !== 'live') return;
    if (!this.allowed()) {
      player.banner('This TV doesn’t have enough memory to show two channels at once.', 5000);
      return;
    }
    if (stored('tv_dual_struggled', '0') === '1'
      && !await choose('Two channels at once?', 'Last time this TV couldn’t keep up with two channels, so one was closed.',
        [{ label: 'Try anyway', value: 1 }, { label: 'Cancel', value: 0 }])) return;
    this.list = this.pickList();
    if (!this.list.length) { player.banner('No other channels to add'); return; }
    this.index = 0;
    this.picking = true;
    this.renderPicker();
  },

  // Any channel, not only those of the list the first came from (a playlist group's, say): favorites
  // of every kind first, then that list, then the rest by kind. Each is { c, sec }.
  pickList() {
    const all = ((state.live && state.live.channels) || []).filter(c => !c.hidden);
    const seen = new Set([player.s.id]);
    const g = state.liveTab === 'extra' && state.tvGroup;
    const here = g ? (g.name === STARRED ? 'Starred' : g.name === ALL ? 'More' : g.name)
      : state.liveTab === 'fast' ? 'Streaming' : state.liveTab === 'extra' ? 'More' : 'Antenna';
    const out = [];
    for (const [sec, list] of [
      ['Favorites', all.filter(c => c.favorite)],
      [here, liveChannels()],
      ['Antenna', all.filter(c => c.kind === 'ota')],
      ['Streaming', all.filter(c => c.kind === 'fast')],
      ['More', all.filter(c => c.kind === 'extra')],
    ]) {
      for (const c of list) if (!seen.has(c.channel_id)) { seen.add(c.channel_id); out.push({ c, sec }); }
    }
    return out;
  },

  renderPicker() {
    const box = $('#chPicker');
    const from = Math.max(0, Math.min(this.index - 3, this.list.length - 7));
    const many = new Set(this.list.map(e => e.sec)).size > 1;
    box.innerHTML = `<div class="pick-title">Add a channel</div><div class="pick-hint">▲ ▼ to choose${many ? ' · ◀ ▶ to jump a list' : ''} · OK to add · Back to cancel</div>`
      + this.list.slice(from, from + 7).map(({ c, sec }, n) => {
        const i = from + n;
        const on = nowNext(c).now;
        const head = many && (n === 0 || this.list[i - 1].sec !== sec) ? `<div class="pick-sec">${esc(sec)}</div>` : '';
        return `${head}<button class="pick-row ${i === this.index ? 'on' : ''}" data-pick="${i}"><b>${esc(chLabel(c))}</b><span>${esc(on ? on.title : '')}</span></button>`;
      }).join('');
    box.classList.remove('hidden');
  },

  movePick(dir) {
    this.index = (this.index + dir + this.list.length) % this.list.length;
    this.renderPicker();
  },

  // ◀ ▶: the first channel of the previous or next list
  jumpPick(dir) {
    const starts = this.list.map((e, i) => (i === 0 || this.list[i - 1].sec !== e.sec ? i : -1)).filter(i => i >= 0);
    const cur = starts.filter(i => i <= this.index).length - 1;
    this.index = starts[(cur + dir + starts.length) % starts.length];
    this.renderPicker();
  },

  cancelPick() {
    this.picking = false;
    $('#chPicker').classList.add('hidden');
  },

  async choosePick(i = this.index) {
    const e = this.list[i];
    this.cancelPick();
    if (e) await this.start(e.c);
  },

  // A tuner for an antenna channel: the same check as tuning one
  tunerOk(c) { return c.kind !== 'ota' || tunerQuestion(`adding ${chLabel(c)}`); },

  async start(c) {
    if (!await this.tunerOk(c)) return;
    player.banner(`Adding ${chLabel(c)}…`, 8000);
    if (!await this.load(c)) return;
    this.on = true;
    this.active = 'main';
    $('#player').classList.add('dual', `dual-${this.layout}`);
    this.apply();
    this.watch();
    player.banner('◀ ▶ choose which you hear · ▲ ▼ change it · Back closes the other', 6000);
  },

  async load(c) {
    const v = this.video();
    this.teardown();
    const s = { channel: c, id: c.channel_id };
    this.s = s;
    try {
      // (always with captions, so CC can show them without starting it again)
      const res = noteViewer(await api('/api/live/tune', { method: 'POST', body: JSON.stringify({ channel_id: c.channel_id, transcode: true, kind: c.kind, captions: true }) }));
      if (this.s !== s) { player.stopById(res.session_id); return false; }
      Object.assign(s, { sessionId: res.session_id, url: res.stream_url });
    } catch (err) {
      player.banner(`Couldn't tune ${c.name}: ${err.message}`, 5000);
      this.s = {};
      return false;
    }
    applyShape(v, c.channel_id);
    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, backBufferLength: 30, maxBufferLength: 30, maxBufferSize: 40 * 1000 * 1000 });
      hls.loadSource(s.url);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else this.struggled();
      });
      this.hls = hls;
    } else {
      v.src = s.url;
      v.play().catch(() => {});
    }
    v.onplaying = () => $('#player').classList.add('started2');
    return true;
  },

  teardown() {
    clearInterval(this.watchTimer);
    const v = this.video();
    emptyTracks(v);  // (first, while the video still has its stream: see emptyTracks)
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    v.onplaying = null;
    v.pause();
    v.removeAttribute('src');
    v.load();
    $('#player').classList.remove('started2');
  },

  // Back to one channel: the second's tuner goes back to the Tablo
  stop(keepalive = false) {
    this.cancelPick();
    clearTimeout(this.surfTimer);
    this.surfTarget = null;
    if (!this.on && !this.s.sessionId) return;
    player.stopById(this.s.sessionId, keepalive);
    this.teardown();
    this.end();
  },

  end() {
    this.on = false;
    this.active = 'main';
    this.s = {};
    $('#player').classList.remove('dual', 'dual-side', 'dual-pip', 'hear-second');
    this.apply();
  },

  // Close the channel you aren't hearing (Back). Hearing the second, the first is closed and the
  // second carries on as the only one, in the full picture (its stream moves over: no new tuner)
  closeOther() {
    if (!this.on) return;
    if (this.active === 'main') { this.stop(); return; }
    clearTimeout(this.surfTimer);
    const s = this.s;
    player.teardown();
    player.stopSession();
    this.s = {};  // (its session carries on, in the player)
    this.teardown();
    this.end();
    player.s = { kind: 'live', id: s.id, channel: s.channel, shapeKey: s.id, sessionId: s.sessionId, captionsInVideo: true };
    this.apply();
    player.attach(s.url);
  },

  hear(which) {
    if (!this.on || this.active === which) return;
    this.active = which;
    this.apply();
    player.banner(`Hearing ${chLabel(this.heardChannel())}`);
  },

  toggleHear() { this.hear(this.active === 'main' ? 'second' : 'main'); },

  cycleLayout() {
    $('#player').classList.remove(`dual-${this.layout}`);
    this.layout = DUAL_LAYOUTS[(DUAL_LAYOUTS.indexOf(this.layout) + 1) % DUAL_LAYOUTS.length];
    try { localStorage.setItem('tv_dual_layout', this.layout); } catch { /* this visit only */ }
    if (this.on) $('#player').classList.add(`dual-${this.layout}`);
  },

  // Sound, captions, labels and the title for the channel you hear
  apply() {
    const main = player.video(), second = this.video();
    main.muted = this.on && this.active === 'second';
    second.muted = !(this.on && this.active === 'second');
    player.applyCaptions();
    const shown = captionTrack(second);
    for (const t of second.textTracks) t.mode = t !== shown ? 'disabled' : this.on && this.active === 'second' && state.captions ? 'showing' : 'hidden';
    $('#player').classList.toggle('hear-second', this.on && this.active === 'second');
    if (this.on) {
      const label = (c, on) => `${on ? '🔊 ' : ''}${esc(c ? chLabel(c) : '')}`;
      $('#paneLabel1').innerHTML = label(player.s.channel, this.active === 'main');
      $('#paneLabel2').innerHTML = label(this.s.channel, this.active === 'second');
    }
    const c = this.heardChannel();
    if (c) {
      const on = nowNext(c).now;
      $('#osdTitle').textContent = on ? on.title : c.name;
      $('#osdSub').textContent = chLabel(c);
    }
  },

  // ▲ ▼ change the channel you hear (the first channel through the player, as usual)
  surf(dir) {
    if (this.active === 'main') { player.surf(dir, this.s.id); return; }
    const list = liveChannels().filter(c => c.channel_id !== player.s.id);
    if (!list.length) return;
    const i = list.findIndex(c => c.channel_id === (this.surfTarget || this.s.id));
    const next = list[(i + dir + list.length) % list.length];
    this.surfTarget = next.channel_id;
    player.banner(chLabel(next));
    clearTimeout(this.surfTimer);
    this.surfTimer = setTimeout(() => this.retune(next), 700);
  },

  async retune(c) {
    this.surfTarget = null;
    if (!this.on || c.channel_id === this.s.id) return;
    if (!await this.tunerOk(c)) return;
    player.stopById(this.s.sessionId);  // its tuner back first, so the new one can have it
    if (await this.load(c)) { this.apply(); this.watch(); } else this.stop();
  },

  // Keeping up: every 2 s, the share of frames each picture dropped since the last look. Over a
  // quarter on either for 10 s, or the second picture standing still for 20 s: one is closed
  watch() {
    clearInterval(this.watchTimer);
    const q = v => (v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null);
    let last = null, bad = 0, still = 0, lastTime = -1;
    const started = Date.now();
    this.watchTimer = setInterval(() => {
      if (!this.on || document.hidden) return;
      const v1 = player.video(), v2 = this.video();
      const playing = !v2.paused && !v1.paused;
      still = playing && v2.currentTime === lastTime && Date.now() - started > 20000 ? still + 2 : 0;
      lastTime = v2.currentTime;
      const now = [q(v1), q(v2)];
      if (playing && last && now[0] && now[1] && Date.now() - started > 8000) {
        const ratio = i => {
          const shown = now[i].totalVideoFrames - last[i].totalVideoFrames;
          return shown > 0 ? (now[i].droppedVideoFrames - last[i].droppedVideoFrames) / shown : 0;
        };
        bad = Math.max(ratio(0), ratio(1)) > 0.25 ? bad + 2 : 0;
      }
      last = now.every(Boolean) ? now.map(x => ({ totalVideoFrames: x.totalVideoFrames, droppedVideoFrames: x.droppedVideoFrames })) : null;
      if (bad >= 10 || still >= 20) this.struggled();
    }, 2000);
  },

  // Keeps the one you hear
  struggled() {
    if (!this.on) return;
    try { localStorage.setItem('tv_dual_struggled', '1'); } catch { /* this visit only */ }
    this.closeOther();
    player.banner('This TV couldn’t keep up with two channels, so one was closed.', 6000);
  },
};

// Picture shape per channel (4:3, 16:9 or Zoom; Auto = as sent): the same choices as the PC player,
// saved for the channel, so either view can set them
const SHAPES = ['auto', '4:3', '16:9', 'zoom'];
const SHAPE_NAMES = { auto: 'Auto', '4:3': '4:3', '16:9': '16:9', zoom: 'Zoom' };
// When to use each, by what you see (forcing a shape on a picture that was right distorts it)
const SHAPE_HINTS = { auto: 'As the channel sends it', '4:3': 'For when people look too wide',
  '16:9': 'For when people look too thin', zoom: 'For black bars on all four sides; crops the edges' };
const shapeOf = key => (key && state.shapes[key]) || 'auto';

function applyShape(video, key) {
  const shape = shapeOf(key);
  const st = video.style;
  Object.assign(st, { left: '', top: '', width: '', height: '', objectFit: '', transform: '' });
  if (shape === 'zoom') { st.transform = 'scale(1.3333)'; return; }
  if (shape === 'auto') return;
  const W = window.innerWidth, H = window.innerHeight, ratio = shape === '4:3' ? 4 / 3 : 16 / 9;
  let w = W, h = W / ratio;
  if (h > H) { h = H; w = H * ratio; }
  Object.assign(st, { left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`, width: `${w}px`, height: `${h}px`, objectFit: 'fill' });
}

// ---------------------------------------------------------------------------
// Keys and clicks
// ---------------------------------------------------------------------------
// A TV or streaming stick rather than a PC: Android TV, Fire TV, Chromecast, Tizen, webOS, Bravia, or
// anything without a mouse
const ON_A_TV = /Android|AFT|CrKey|SMART-TV|SmartTV|Tizen|Web0S|webOS|BRAVIA|GoogleTV/i.test(navigator.userAgent)
  || !window.matchMedia('(any-pointer: fine)').matches;
// Away from the TV's browser this long with something paused in it: close it
const AWAY_CLOSE_SECONDS = 30;
// Inside the TabloView TV app (tvapp/): it passes the remote's keys to this page, asks it about Back
// (window.tvBack), and keeps the TV awake while something plays
const APP = window.TabloViewApp || null;

// ---------------------------------------------------------------------------
// Play on this box (the TV app, 1.5 and later): antenna channels played by the box's own decoders,
// as the Tablo's own apps do, rather than converted on the PC: the picture and sound as broadcast,
// and nothing for the PC to do. Off unless turned on (Menu → Play on this box), and only on this TV.
// A channel the box can't play goes back to the PC's conversion by itself (player.directFailed)
// ---------------------------------------------------------------------------
const DIRECT_WAIT = 20000;
const direct = {
  failed: new Set(),  // channels that wouldn't play on the box, since the page was opened
  available: () => !!(APP && typeof APP.playDirect === 'function' && typeof APP.directSupport === 'function'),
  on() { return this.available() && stored('tv_direct', '0') === '1'; },
  support() { try { return JSON.parse(APP.directSupport()) || {}; } catch { return {}; } },

  async choose() {
    const on = this.on(), sup = this.support();
    const picture = sup.mpeg2 ? 'Picture: this box has a decoder for it.'
      : "Picture: this box doesn't list a decoder for it, so it probably can't play antenna channels itself.";
    const sound = sup.ac3 ? 'Sound: this box has a Dolby Digital decoder.'
      : sup.ac3Out ? "Sound: this box has no Dolby Digital decoder, but your TV or receiver takes it, so it may still work."
      : 'Sound: no Dolby Digital decoder was found, so there may be no sound.';
    const pick = await choose('Play on this box',
      "Antenna channels played by this box itself, as the Tablo's own apps do: the picture and sound as broadcast, with nothing for the PC to convert. If a channel won't play this way, the PC converts it as usual. With captions on, the PC converts as before, and pausing and two channels at once aren't available while the box plays a channel. If it doesn't work well on this box, turn it off here.",
      [{ label: on ? '✓ On' : 'On', value: '1', primary: on }, { label: on ? 'Off' : '✓ Off', value: '0', primary: !on }],
      `<div class="dialog-text">${esc(picture)}<br>${esc(sound)}</div>`);
    if (!pick) return;
    try { localStorage.setItem('tv_direct', pick); } catch { /* not kept */ }
    this.failed.clear();
  },
};
window.tvDirectEvent = (what, detail) => player.onDirect(what, detail);

const BACK_KEYS = ['Escape', 'Backspace', 'BrowserBack', 'GoBack'];
// Android's Back (4), browsers' Back (166), LG webOS (461), Samsung Tizen (10009)
const isBack = e => BACK_KEYS.includes(e.key) || [4, 8, 27, 166, 461, 10009].includes(e.keyCode);
// A remote's Guide key: Android TV (172), LG webOS (458), Samsung Tizen (10073)
const isGuideKey = e => e.key === 'Guide' || [172, 458, 10073].includes(e.keyCode);

// The app's Back button: do what Back does here, or say there's nothing to go back to (the app
// then closes, as Back on an app's first screen does): on Home, with the menu open
window.tvBack = () => {
  const home = (location.hash || '#/') === startScreen() && !player.open && !dialogDone && inRail(document.activeElement);
  if (home) return false;
  onKey({ key: 'GoBack', keyCode: 4, target: document.body, preventDefault() {} });
  return true;
};

let lastKeyAt = 0;  // (a remote's OK on the menu's logo, rather than a tap)

function onKey(e) {
  const k = e.key;
  lastKeyAt = Date.now();
  $('#rail').classList.remove('hover');  // the keys took over from a mouse left on the menu
  // Typing the PIN: leave its keys alone, except moving off the box
  if (e.target.id === 'pinInput' && !['ArrowDown', 'ArrowUp', 'Enter'].includes(k)) return;

  if (dialogDone && isBack(e)) { e.preventDefault(); dialogDone(null); return; }

  // The Guide over live TV: its arrows, Channel ▲ ▼ and OK are the Guide's (below); Back goes full screen
  if (player.open && player.mini && $('#dialog').classList.contains('hidden')) {
    if (isBack(e) || isGuideKey(e)) { e.preventDefault(); guideBox.close(); return; }
    if (k === 'MediaPlayPause' || k === ' ') { e.preventDefault(); player.togglePlay(); return; }
    if (k === 'MediaFastForward' || k === 'MediaRewind') { e.preventDefault(); guideDay(k === 'MediaFastForward' ? 1 : -1); return; }
  } else if (player.open && $('#dialog').classList.contains('hidden')) {
    // Picking a second channel: ▲ ▼ through the list, ◀ ▶ a list at a time, OK adds it, Back cancels
    if (dual.picking) {
      e.preventDefault();
      if (k === 'ArrowUp' || k === 'ArrowDown') dual.movePick(k === 'ArrowUp' ? -1 : 1);
      else if (k === 'ArrowLeft' || k === 'ArrowRight') dual.jumpPick(k === 'ArrowLeft' ? -1 : 1);
      else if (k === 'Enter' || k === ' ') dual.choosePick();
      else if (isBack(e)) dual.cancelPick();
      return;
    }
    if (player.upNext && (k === 'Enter' || k === ' ')) { e.preventDefault(); player.playNext(); return; }
    if (player.held && !player.controls && k === 'Enter') { e.preventDefault(); player.togglePlay(); return; }
    if (player.inBreak && !player.controls && isBack(e)) { e.preventDefault(); player.hideSkip(); return; }
    // The button row: arrows move along it, OK presses, Back/up/down put it away
    if (player.controls) {
      e.preventDefault();
      if (k === 'ArrowLeft' || k === 'ArrowRight') player.moveControl(k === 'ArrowLeft' ? -1 : 1);
      else if (k === 'Enter' || k === ' ') player.pressControl();
      else if (player.shapeMenu && (isBack(e) || k === 'ArrowUp' || k === 'ArrowDown')) player.showControls();
      else if (isBack(e) || k === 'ArrowUp' || k === 'ArrowDown') player.hideControls();
      return;
    }
    const live = player.s.kind === 'live';
    // Two channels: ◀ ▶ pick the one you hear (either swaps in Big and small), ▲ ▼ change it,
    // Back closes the other
    if (dual.on) {
      const side = dual.layout === 'side';
      const twoKeys = {
        Enter: () => player.showControls(), ' ': () => player.togglePlay(), MediaPlayPause: () => player.togglePlay(),
        ArrowLeft: () => (side ? dual.hear('main') : dual.toggleHear()), ArrowRight: () => (side ? dual.hear('second') : dual.toggleHear()),
        ArrowUp: () => dual.surf(-1), ArrowDown: () => dual.surf(1), ChannelUp: () => dual.surf(-1), ChannelDown: () => dual.surf(1),
        PageUp: () => dual.surf(-1), PageDown: () => dual.surf(1),
      };
      if (twoKeys[k]) { e.preventDefault(); twoKeys[k](); player.wake(); return; }
      if (isBack(e)) { e.preventDefault(); dual.closeOther(); player.wake(); return; }
    }
    const keys = {
      Enter: () => player.showControls(), ' ': () => player.togglePlay(), MediaPlayPause: () => player.togglePlay(),
      MediaPlay: () => player.video().play(), MediaPause: () => player.video().pause(),
      ArrowLeft: () => player.skip(-10), MediaRewind: () => player.skip(-10),
      ArrowRight: () => player.skip(30), MediaFastForward: () => player.skip(30),
      // Down also opens the buttons in a recording: during a commercial break OK skips it, and a
      // remote without rewind/fast-forward keys (Google TV Streamer) had no other way to them
      ArrowUp: () => (live ? player.surf(-1) : player.undo ? player.undo() : player.wake()), ArrowDown: () => (live ? player.surf(1) : player.showControls()),
      ChannelUp: () => live && player.surf(-1), ChannelDown: () => live && player.surf(1),
      PageUp: () => live && player.surf(-1), PageDown: () => live && player.surf(1),
      w: () => player.whatDidTheySay(), W: () => player.whatDidTheySay(),
      b: () => live && player.lastChannel(), B: () => live && player.lastChannel(),
      g: () => live && guideBox.open(), G: () => live && guideBox.open(),
    };
    if (live && isGuideKey(e)) { e.preventDefault(); guideBox.open(); return; }
    if (keys[k]) { e.preventDefault(); keys[k](); player.wake(); return; }
    if (isBack(e)) { e.preventDefault(); player.exit(); }
    return;
  }

  const dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  if (dirs[k]) { e.preventDefault(); move(dirs[k]); return; }
  // ⏩ / ⏪ in the Guide: a day later or earlier
  if ((k === 'MediaFastForward' || k === 'MediaRewind') && $('#epg') && $('#dialog').classList.contains('hidden')) {
    e.preventDefault(); guideDay(k === 'MediaFastForward' ? 1 : -1); return;
  }
  const pages = { PageUp: 'up', PageDown: 'down', ChannelUp: 'up', ChannelDown: 'down' };
  if (pages[k] && !(e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) { e.preventDefault(); pageMove(pages[k]); return; }
  // OK presses what's highlighted, without relying on the browser to turn Enter into a click
  const cur = document.activeElement;
  if (k === 'Enter' && cur && cur.classList.contains('f') && cur.tagName === 'BUTTON' && !cur.closest('form')) {
    e.preventDefault();
    cur.click();
    return;
  }
  // Back: from a show or a recording, to where it was opened from; on a page the menu opens, the
  // menu first, then back through the pages. Back in the start page's menu is left to the browser
  // (leaving; in the app, the app closes).
  if (!isBack(e)) return;
  const h = location.hash || '#/';
  if (!TOP_SCREENS.includes(h) && h !== '#/recordings') { e.preventDefault(); goBack(parentOf(h)); return; }
  if (!inRail(cur)) { e.preventDefault(); focusRail(); return; }
  if (h !== startScreen()) { e.preventDefault(); goBack(startScreen()); }
}

function onClick(e) {
  // A mouse in the player (TV view on a PC): the controls are buttons too
  const ctl = e.target.closest('[data-ctl]');
  if (ctl && player.controls) { player.controlIndex = Number(ctl.dataset.ctl); player.pressControl(); return; }
  const pick = e.target.closest('[data-pick]');
  if (pick && dual.picking) { dual.choosePick(Number(pick.dataset.pick)); return; }
  if (dual.on && !player.controls && e.target.closest('#video2')) { dual.hear('second'); return; }
  if (player.mini && e.target.closest('#player')) { guideBox.close(); return; }
  if (player.open && !player.mini && !player.controls && e.target.closest('#player')) { player.showControls(); return; }
  // The logo opens or closes the menu with its names; a tap anywhere else closes it. With several
  // Tablos it switches between them: from the remote (OK), or tapped once the menu is open
  const rail = $('#rail');
  const brand = e.target.closest('.rail-brand');
  if (brand && !(brand.dataset.act && (Date.now() - lastKeyAt < 1500 || rail.classList.contains('open')))) { rail.classList.toggle('open'); return; }
  if (!e.target.closest('.rail .f')) rail.classList.remove('open');
  const el = e.target.closest('[data-go], [data-act], [data-choice]');
  if (!el) return;
  if (el.dataset.choice !== undefined && dialogDone) return dialogDone(Number(el.dataset.choice));
  if (el.dataset.go) {
    // A page picked in the menu with a tap or click: the menu closes (it stayed open, holding the focus,
    // until a tap elsewhere). With the remote, the page's first tile takes the focus once it's loaded
    if (el.classList.contains('nav') && e.detail > 0) { el.blur(); $('#rail').classList.remove('open'); }
    const home = (location.hash || '#/') === startScreen();
    // Between the menu's pages, Back goes to the start page (Home unless Start on says otherwise)
    // rather than through each one
    if (el.classList.contains('nav') && !home) location.replace(el.dataset.go === '#/' ? '#/' : el.dataset.go);
    else location.hash = el.dataset.go;
    return;
  }
  const act = el.dataset.act;
  if (act === 'skip-break') { player.skipBreak(); return; }
  if (act === 'play-resume' || act === 'play-start') player.playEpisode(el.dataset.id, { from: act === 'play-resume' ? 'resume' : 'start' });
  else if (['watchlist', 'watched', 'protect', 'delete'].includes(act)) episodeAction(act, el.dataset.id);
  else if (act === 'tune') guideBox.watch(el.dataset.id);
  else if (act === 'run') startRun(Number(el.dataset.from), el.dataset.how);
  else if (act === 'run-from') startRun(Number(el.dataset.from));
  else if (act === 'live-tab') {
    state.liveTab = el.dataset.tab; state.focus['#/live'] = el.dataset.key;
    state.tvGroup = null; state.tvGroups = null; state.tvGroupsShown = false;
    guideFromNow();
    showLive();
  }
  else if (act === 'tv-group') {
    const key = el.dataset.key;
    pickGroup(el.dataset.group).then(() => { state.tvGroupFocus = key; state.focus['#/live'] = null; guideFromNow(); showLive(); },
      err => failed(err, '#/live'));
  }
  else if (act === 'tv-groups') { state.tvGroup = null; state.focus['#/live'] = state.tvGroupFocus || null; guideFromNow(); showLive(); }
  else if (act === 'live-view') {
    try { localStorage.setItem('tv_live_view', el.dataset.view); } catch { /* this visit only */ }
    state.focus['#/live'] = el.dataset.key;
    guideFromNow();
    showLive();
  }
  else if (act === 'g-air') guideAiring(el.dataset.ch, Number(el.dataset.i));
  else if (act === 'g-day') pickGuideDay();
  else if (act === 'alert') alertAiring(Number(el.dataset.i));
  else if (act === 'phone-remote') phoneDialog();
  else if (act === 'start-on') chooseStart();
  else if (act === 'switch-tablo') switchTablo();
  else if (act === 'direct') direct.choose();
  else if (act === 'ant-measure') {
    const c = antenna.channels().find(x => x.channel_id === el.dataset.id);
    if (c && !antenna.scan) antenna.start(c);
  }
  else if (act === 'ant-all') antenna.checkAll();
  else if (act === 'ant-tone') antenna.toggleTone();
  else if (act === 'ant-stop') { antenna.stop(); focusEl($('#antAll')); }
  else if (act === 'ant-save') antenna.saveSpot();
  else if (act === 'ant-remove') antenna.removeSpot();
  else if (act === 'switch-profile') switchProfile();
  else if (act === 'show-commercials') {
    // Find this show's commercial breaks (on the PC, in the background), as the PC's switch does
    const id = el.dataset.show, on = el.dataset.on === '1';
    api(`/api/shows/commercials?show_id=${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ on }) })
      .then(r => {
        if (state.shows[id]) state.shows[id].show = { ...state.shows[id].show, find_commercials: on };
        state.focus[location.hash] = 'show-commercials';
        renderShow(id);
        return choose(on ? 'Skip commercials is on' : 'Skip commercials is off',
          on ? `TabloView finds the commercial breaks in this show's recordings on your PC${r.waiting ? ` (${r.waiting} waiting)` : ''}, and in each new one once it has finished recording. They're marked on the timeline and skipped as set on the PC.`
            : 'New recordings of this show won’t have their commercials found. Breaks already found stay.',
          [{ label: 'OK', value: 1 }]);
      })
      .catch(err => choose("Couldn't change it", err.message, [{ label: 'OK', value: 1 }]));
  }
  else if (act === 'my-show') {
    api('/api/profiles/shows', { method: 'POST', body: JSON.stringify({ show_id: el.dataset.show, mine: true }) })
      .then(r => { profiles.shows = r; return showShow(el.dataset.show); })
      .catch(err => choose("Couldn't add it", err.message, [{ label: 'OK', value: 1 }]));
  }
  else if (act === 'reload') location.reload();
  else if (act === 'upcoming') upcomingAction(Number(el.dataset.i));
  else if (act === 'delete-watched') deleteWatched(el.dataset.show, Number(el.dataset.count));
  else if (act === 'season') {
    state.season[el.dataset.show] = Number(el.dataset.season);
    state.focus[location.hash] = el.dataset.key;
    renderShow(el.dataset.show);
  }
  else if (act === 'lib-opt') {
    const { opt, value } = el.dataset;
    try { localStorage.setItem(`tv_lib_${opt}`, value); } catch { /* this visit only */ }
    // Stay on the choice (the Not watched only switch changes its own value)
    state.focus['#/library'] = opt === 'unwatched' ? `lib-unwatched-${value === '1' ? '0' : '1'}` : el.dataset.key;
    showLibrary();
  }
  else if (act === 'app-address') APP.changeAddress();
  else if (act === 'pc-view') {
    try { localStorage.setItem('tv_view', 'pc'); } catch { /* the PC page opens anyway */ }
    location.href = '/';
  }
}

// Phone as a remote (app/remote.py; /remote on a phone): this screen asks TabloView for what a phone
// sends, a few seconds' wait at a time, and does it as the TV remote's own buttons would. It also
// says what it's showing, for the phone. Not while hidden (the TV app behind another app): it then
// drops off the phone's list
const PHONE_KEYS = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'GoBack',
  playpause: 'MediaPlayPause', rewind: 'MediaRewind', forward: 'MediaFastForward', chup: 'ChannelUp', chdown: 'ChannelDown',
};
const PAGE_NAMES = { '#/': 'Home', '#/library': 'Library', '#/live': 'Live TV', '#/watchlist': 'Watch list', '#/upcoming': 'Coming up', '#/antenna': 'Antenna helper' };

const phoneRemote = {
  id: null,
  last: '',
  lastSent: 0,

  start() {
    try { this.id = sessionStorage.getItem('tv_screen'); } catch { /* a new one each load */ }
    if (!this.id) {
      this.id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      try { sessionStorage.setItem('tv_screen', this.id); } catch { /* this load only */ }
    }
    this.loop();
    setInterval(() => this.report(), 1500);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.report(true); });
  },

  async loop() {
    const pause = ms => new Promise(r => setTimeout(r, ms));
    for (;;) {
      if (document.hidden) { await pause(2000); continue; }
      const began = Date.now();
      try {
        const res = await fetch(`/api/remote/next?screen=${this.id}`, { credentials: 'same-origin', headers: API_HEADERS });
        if (!res.ok) throw new Error(String(res.status));
        const cmds = (await res.json()).commands || [];
        for (const c of cmds) await this.run(c);
        if (cmds.length) setTimeout(() => this.report(), 400);
        else if (Date.now() - began < 1000) await pause(1000);  // (TabloView closing: answered at once)
      } catch { await pause(5000); }  // PC asleep or restarting, or no PIN yet
    }
  },

  async run({ command, value }) {
    try {
      if (command === 'key' && value === 'home') {
        if (dialogDone) dialogDone(null);
        if (player.open) player.exit();
        setTimeout(() => { if ((location.hash || '#/') !== '#/') location.hash = '#/'; }, 50);
      } else if (command === 'key' && PHONE_KEYS[value]) {
        const key = PHONE_KEYS[value];
        onKey({ key, keyCode: key === 'GoBack' ? 4 : 0, target: document.activeElement || document.body, preventDefault() {} });
      } else if (command === 'skipbreak') {
        if (player.open && player.inBreak) player.skipBreak();
      } else if (command === 'tune') {
        if (dialogDone) dialogDone(null);
        await loadLive();
        await player.tune(value);
      } else if (command === 'play') {
        if (dialogDone) dialogDone(null);
        await player.playEpisode(value, { from: 'resume' });
      } else if (command === 'open') {
        if (dialogDone) dialogDone(null);
        if (player.open) player.exit();
        setTimeout(() => { location.hash = value; }, 50);
      }
    } catch (err) { console.warn('Phone remote:', err); }
  },

  // What's on this screen, sent when it changes (and now and then, in case TabloView restarted)
  report(force = false) {
    if (!this.id || document.hidden) return;
    const h = location.hash || '#/';
    const heading = $('#screen h1');
    const dialog = !$('#dialog').classList.contains('hidden') && $('#dialog .dialog-title');
    const now = {
      page: player.open ? '' : PAGE_NAMES[h] || (heading && heading.textContent) || '',
      playing: player.open ? $('#osdTitle').textContent : '',
      sub: player.open ? $('#osdSub').textContent : '',
      kind: player.open ? player.s.kind || '' : '',
      paused: player.open ? player.video().paused : null,
      in_break: !!(player.open && player.inBreak),
      dialog: dialog ? dialog.textContent : '',
    };
    const text = JSON.stringify(now);
    if (!force && text === this.last && Date.now() - this.lastSent < 15000) return;
    if (text !== this.last) this.changedAt = Date.now();
    this.last = text;
    this.lastSent = Date.now();
    fetch('/api/remote/state', { method: 'POST', credentials: 'same-origin', headers: API_HEADERS,
      body: JSON.stringify({ screen: this.id, state: { ...now, at: this.changedAt } }) }).catch(() => {});
  },
};

// Menu → Use your phone: a QR code of the phone remote's address (/remote), on this PC's home
// network address. Opened at 127.0.0.1 (TV view on the PC itself), that's the PC's own LAN address
async function phoneDialog() {
  let info = {};
  try { info = await api('/api/system/info'); } catch { /* the address alone */ }
  const loopback = /^(127\.|localhost$|\[::1\]$)/.test(location.hostname);
  const base = loopback ? info.network_url : location.origin;
  let html = '';
  if (base) {
    if (!window.qrcode) {
      await new Promise(resolve => {
        const s = document.createElement('script');
        s.src = '/static/vendor/qrcode.js?v=1.4.4';
        s.onload = s.onerror = resolve;
        document.head.appendChild(s);
      });
    }
    const url = `${base}/remote`;
    if (window.qrcode) {
      const qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      html = `<div class="qr">${qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true })}</div>`;
    }
    html += `<div class="qr-url">${esc(url.replace(/^https?:\/\//, ''))}</div>`;
  }
  const text = !base ? "This PC's address on your home network couldn't be found."
    : info.listening_on_network === false ? 'First, on the PC, turn on Settings → Desktop & network → Allow other devices on my network.'
    : !info.lan_pin_set ? 'Scan this with your phone’s camera. First set a PIN on the PC (Settings → Desktop & network): the phone asks for it once.'
    : 'Scan this with your phone’s camera: buttons, channels and search for this screen. The phone asks for the PIN once.';
  await choose('Use your phone as the remote', text, [{ label: 'Close', value: null }], html);
}

function tickClock() { $('#clock').textContent = $('#osdClock').textContent = fmt.time(Date.now()); }

function init() {
  // In the app, PC view can't be used (no pointer): its place changes which PC the app uses (as the
  // remote's Menu button does; not every remote has one)
  const pcView = document.querySelector('[data-act="pc-view"]');
  if (APP && pcView) { pcView.querySelector('span').textContent = 'PC address'; pcView.dataset.act = 'app-address'; }
  document.querySelectorAll('[data-icon]').forEach(i => { i.outerHTML = svg(i.dataset.icon); });
  // TV view is now this browser's view: the plain address opens it from here on (PC view undoes it)
  try { localStorage.setItem('tv_view', 'tv'); } catch { /* storage unavailable: /tv still works */ }
  document.addEventListener('keydown', onKey);
  document.addEventListener('click', onClick);
  // A pointer (TV Bro's or Silk's cursor mode) moves the highlight too
  // Only a pointer that really moved: browsers also send these when what's under a resting pointer
  // changes (the page scrolling, the menu opening), which pulled the highlight back into the menu
  let pointerAt = '';
  document.addEventListener('mouseover', e => {
    const at = `${e.screenX},${e.screenY}`;
    if (at === pointerAt) return;
    pointerAt = at;
    const el = e.target.closest('.f');
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
  });
  document.documentElement.addEventListener('mouseleave', () => $('#rail').classList.remove('hover'));
  // Moving the mouse over the picture brings up the controls
  let lastPointer = '';
  document.addEventListener('mousemove', e => {
    // Only a pointer that really moved: browsers also send moves when what's under a resting
    // pointer changes, which kept the controls and title up
    const at = `${e.screenX},${e.screenY}`;
    if (at === lastPointer) return;
    lastPointer = pointerAt = at;
    $('#rail').classList.toggle('hover', !!e.target.closest('.rail'));
    if (!player.open || !$('#dialog').classList.contains('hidden')) return;
    if (!player.controls) { player.showControls(); return; }
    player.wake();
    clearTimeout(player.controlsTimer);  // still in use: keep them up
    player.controlsTimer = setTimeout(() => player.hideControls(), 8000);
  });
  // A caption track appears once the stream's first captions arrive: show it if captions are on
  player.video().textTracks.addEventListener('addtrack', () => player.applyCaptions());
  player.video().textTracks.addEventListener('change', () => player.keepOneTrack());
  // Rows stacked again after a pause, play or jump too, not only when the captions change: one that
  // arrived while paused could sit on top of another
  for (const ev of ['pause', 'play', 'seeked']) player.video().addEventListener(ev, () => { player.keepOneTrack(); player.placeCaptions(); });
  dual.video().textTracks.addEventListener('addtrack', () => dual.apply());
  window.addEventListener('hashchange', route);
  document.addEventListener('focusin', () => { if (player.mini) guideBox.info(); });
  window.addEventListener('resize', () => {
    if (player.open) applyShape(player.video(), player.s.shapeKey);
    if (dual.on) applyShape(dual.video(), dual.s.id);
  });
  // Leaving the page: save where the recording got to and free the stream (and its tuner)
  window.addEventListener('pagehide', () => { player.close(true); antenna.leave(); });
  // The antenna helper's tuner too, as soon as the app or browser is left
  document.addEventListener('visibilitychange', () => { if (document.hidden) antenna.leave(); });
  // Leaving the TV's browser (the remote's Home button) while something plays: it kept playing unseen
  // and was still going on coming back. Pause at once, and close after a while away (place saved,
  // live TV's tuner freed). Not on a PC: switching to another window counts as leaving there too,
  // and TV view on a PC should keep playing like the PC view
  document.addEventListener('visibilitychange', () => {
    clearTimeout(player.awayTimer);
    if (!document.hidden || !player.open || !ON_A_TV) return;
    player.video().pause();
    dual.video().pause();
    player.awayTimer = setTimeout(() => { if (document.hidden && player.open) player.exit(); }, AWAY_CLOSE_SECONDS * 1000);
  });
  // While something plays (paused too), tell TabloView every minute, so it isn't closed as unused
  setInterval(() => {
    const ids = [player.s.sessionId, dual.s.sessionId].filter(Boolean);
    if (ids.length) api('/api/live/alive', { method: 'POST', body: aliveBody(ids) }).catch(() => {});
  }, 60000);
  // TabloView updated on the PC: load the new page. The TV app keeps this page open for days (Home
  // and back only hides it), so it went on running the old version's player after an update
  let version = null;
  const checkVersion = async () => {
    if (player.open || document.hidden) return;
    try {
      const info = await api('/api/system/info');
      const v = info.version;
      if (version && v && v !== version && !player.open) location.reload();
      // Another device switched Tablo: these pages are the old one's
      if (tablo.sid && info.tablo && info.tablo !== tablo.sid && !player.open) { location.replace('#/'); location.reload(); }
      version = version || v;
    } catch { /* PC asleep or restarting: try again later */ }
  };
  checkVersion();
  setInterval(checkVersion, 5 * 60000);
  document.addEventListener('visibilitychange', checkVersion);
  tickClock();
  setInterval(tickClock, 15000);
  reminders.check();
  setInterval(() => reminders.check(), 30000);
  api('/api/settings').then(s => { state.shapes = s.picture_shapes || {}; state.stopAfterSearch = s.stop_after_search !== false; }).catch(() => {});
  if (direct.available()) $('#directNav').classList.remove('hidden');
  if (location.hash === '#/play') location.replace('#/');
  // Opening TabloView (not a reload of another page): the chosen start page, without a history step
  if ((location.hash || '#/') === '#/' && startScreen() !== '#/') history.replaceState(null, '', startScreen());
  // Who's watching first (with profiles), so every list is theirs
  loadProfiles().finally(() => { route(); phoneRemote.start(); });
  loadTablos();
}

init();
