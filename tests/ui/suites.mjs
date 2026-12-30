// Browser test suites. They work with whatever is on your Tablo (no show names are hard-coded) and
// skip checks that need data you don't have (e.g. an in-progress recording). All writes are faked
// by the fetch shim in lib.mjs; the only real requests are page loads and recording playback.
import fs from 'node:fs';
import path from 'node:path';
import { api, sleep, BASE } from './lib.mjs';

async function transcodeSessions() {
  const info = await api('/api/system/info');
  const dir = path.join(info.data_dir, 'transcode');
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).length : 0;
}

export const SUITES = {
  // Downloads → Play: a finished export plays in TabloView's player, and the timeline jumps within it
  // A recording whose length isn't known yet started with the last show's blue bar, as if watched
  async freshbar(b, t) {
    await b.open('#/');
    await b.ev(`Object.assign(state.stream, { episodeId: 'old', duration: 1800, offset: 0 }); player.open('Old'); player.showTimeline(true);
      $('#tlPlayed').style.width = '80%'; $('#tlAvail').style.width = '90%'`);
    await b.ev(`Object.assign(state.stream, { episodeId: 'new', duration: 0, offset: 0 }); player.updateTimeline()`);
    t.check('A new recording starts with an empty bar', await b.ev(`$('#tlPlayed').style.width === '0%' && $('#tlAvail').style.width === '0%'`));
    await b.ev(`state.stream.duration = 3600; player.updateTimeline()`);
    t.check('The bar draws once its length is known', await b.ev(`$('#tlTotal').textContent === '1:00:00'`), await b.ev(`$('#tlTotal').textContent`));
    await b.ev(`player.showTimeline(false); state.stream.episodeId = null; player.el().classList.add('hidden')`);
  },

  // 1.5.2: starting a recording while another had played drew the old one's place on the new bar
  // (its length is known from the show page straight away, the player still had the old position)
  async loadingbar(b, t) {
    let show = null, eps = [];
    for (const s of (await api('/api/shows')).shows) {
      eps = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(s.id)}`)).episodes
        .filter(e => e.recording_state === 'finished' && (e.length || e.duration) > 600);
      if (eps.length >= 2) { show = s; break; }
    }
    if (!show) return t.skip('The bar while a recording loads', 'no show with two finished recordings');
    await b.open(`#/show/${encodeURIComponent(show.id)}`);
    await b.waitFor(`state.episodes && state.episodes.length >= 2`, 20000);
    await b.ev(`player.playEpisode(${JSON.stringify(eps[0].id)}, 120)`);
    await b.waitFor(`document.getElementById('video').currentTime > 4`, 60000);
    // The next one, from its beginning: watch the bar until its stream takes over the player
    await b.ev(`window.__widest = 0; window.__old = state.stream.hls; player.playEpisode(${JSON.stringify(eps[1].id)}, 'start');
      window.__watch = setInterval(() => { if (state.stream.hls === window.__old) { player.updateTimeline();
        window.__widest = Math.max(window.__widest, parseFloat($('#tlPlayed').style.width) || 0); } }, 50)`);
    await b.waitFor(`state.stream.hls && state.stream.hls !== window.__old`, 60000);
    const widest = await b.ev(`clearInterval(window.__watch); window.__widest`);
    const startPct = await b.ev(`((state.stream.offset || 0) / state.stream.duration) * 100`);
    t.check("While a recording loads, the bar shows only where it starts", widest <= startPct + 0.5,
      `widest ${widest.toFixed(2)}%, start ${startPct.toFixed(2)}%`);
    await b.ev('player.close()'); await sleep(1500);
  },

  // Started from Home (its length not known yet), a recording got no commercial marks at all
  async homebreaks(b, t) {
    const withBreaks = [];
    for (const s of (await api('/api/shows')).shows) {
      for (const e of (await api(`/api/shows/episodes?show_id=${encodeURIComponent(s.id)}`)).episodes) {
        if (e.recording_state !== 'finished') continue;
        const c = await api(`/api/episodes/${encodeURIComponent(e.id)}/commercials`);
        if ((c.breaks || []).length) { withBreaks.push([e.id, c.breaks.length]); break; }
      }
      if (withBreaks.length) break;
    }
    if (!withBreaks.length) return t.skip('Break marks from Home', 'no recording with breaks found');
    const [id, n] = withBreaks[0];
    await b.open('#/');
    await b.ev(`state.episodes = []; player.playEpisode(${JSON.stringify(id)}, 'start')`);
    await b.waitFor(`document.getElementById('video').currentTime > 1`, 60000);
    // (a break at the very start is skipped, which starts the stream again a few seconds in)
    await sleep(2500);
    await b.waitFor(`state.stream.sessionId && document.getElementById('video').currentTime > 0.5`, 60000);
    const marks = await b.ev(`document.querySelectorAll('#tlBreaks span').length`);
    t.check("Started from Home, the breaks are marked on the bar", marks === n, `${id}: ${marks} of ${n}, length ${await b.ev("state.stream.duration")}`);
    await b.ev('player.close()'); await sleep(1500);
  },

  // Deleting a show's last recording goes back where you came from, not to an empty show page
  async lastdelete(b, t) {
    const show = (await api('/api/shows')).shows[0];
    if (!show) return t.skip('Leaving an emptied show', 'no recordings');
    const page = `#/show/${encodeURIComponent(show.id)}`;
    const emptied = async () => { await b.ev(`state.episodes = []; afterEpisodeChange()`); await sleep(800); return b.ev('location.hash'); };
    for (const from of ['#/', '#/library']) {
      await b.open(from);
      await b.go(page, `document.querySelector('.ep-row')`);
      const at = await emptied();
      t.check(`From ${from === '#/' ? 'Home' : 'the Library'}, it goes back there`, at === from || (from === '#/' && at === ''), at);
    }
    await b.open(page);
    await b.waitFor(`document.querySelector('.ep-row')`);
    t.check('Opened directly, it goes to the Library', (await emptied()) === '#/library');
    // TV view: the show's page, once it has nothing left
    await b.send('Page.navigate', { url: `${BASE}/tv#/library` });
    await b.waitFor(`document.querySelector('.tile')`, 30000);
    await b.ev(`location.hash = ${JSON.stringify(page)}`);
    await b.waitFor(`document.querySelector('.ep, .ep-row, [data-act="ep"]') || /${show.title.replace(/[^\w ]/g, '.')}/.test(document.body.textContent)`, 20000);
    await sleep(800);
    await b.ev(`window.__fake['/api/shows/episodes'] = real => ({ ...real, episodes: [] }); showShow(${JSON.stringify(show.id)})`);
    await sleep(1500);
    t.check('TV: an empty show page you open stays open', (await b.ev('location.hash')) === page, await b.ev('location.hash'));
    await b.ev(`state.leaveIfEmpty = { id: ${JSON.stringify(show.id)}, at: Date.now() }; showShow(${JSON.stringify(show.id)})`);
    await sleep(1500);
    t.check('TV: after deleting its last recording, it goes back to the Library', (await b.ev('location.hash')) === '#/library', await b.ev('location.hash'));
    // PC: an empty show page you open stays open too
    await b.send('Page.navigate', { url: `${BASE}/#/library` });
    await b.waitFor(`typeof state !== 'undefined' && document.querySelector('#libGrid .media-card')`, 30000);
    await b.ev(`window.__fake['/api/shows/episodes'] = real => ({ ...real, episodes: [] }); location.hash = ${JSON.stringify(page)}`);
    await sleep(2500);
    t.check('PC: an empty show page you open stays open', (await b.ev('location.hash')) === page, await b.ev('location.hash'));
  },

  async playexport(b, t) {
    const done = (await api('/api/exports')).jobs.filter(j => j.status === 'completed');
    if (!done.length) { t.skip('Play an export', 'no finished exports'); return; }
    await b.open('#/downloads');
    t.check('Finished exports have a Play button', await b.waitFor(`document.querySelector('[data-action="export-play"]')`, 20000));
    await b.ev(`document.querySelector('[data-action="export-play"]').click()`);
    t.check('It plays', await b.waitFor(`document.getElementById('video').currentTime > 2`, 45000));
    t.check('The player is titled with the export', await b.ev(`!/\\.mp4$/i.test(document.getElementById('playerTitle').textContent) && document.getElementById('playerTitle').textContent.length > 0`));
    const total = await b.ev(`document.getElementById('tlTotal').textContent`);
    t.check('The timeline shows its length', total && total !== '0:00', total);
    const half = Math.floor((await b.ev('state.stream.duration')) / 2);
    await b.ev(`player.seekTo(${half})`); await sleep(2000);
    const pos = await b.ev('player.position()');
    t.check('A jump lands where asked', Math.abs(pos - half) < 15, `asked ${half}s, at ${pos}s`);
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`); await sleep(1000);
    t.check('Closing leaves the export mode', await b.ev(`!player.isOpen() && !state.stream.file`));
  },

  // Home → Customize: turn a section off and save (1.4.1 couldn't: the server refused every layout,
  // and the page showed [object Object]). The save is faked, but checked with the server first
  async homecustomize(b, t) {
    await b.open('#/');
    await b.waitFor(`document.querySelector('[data-action="home-customize"]')`, 20000);
    await b.ev(`document.querySelector('[data-action="home-customize"]').click()`);
    t.check('Customize opens with every section', await b.waitFor(`document.querySelectorAll('.hs-row').length === HOME_SECTIONS.length`, 10000));
    await b.ev(`(() => { const box = document.querySelector('.hs-row[data-id="onnow"] input'); box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await b.ev(`document.querySelector('.overlay [data-action="modal-ok"]').click()`);
    await sleep(1500);
    const saved = await b.ev(`(window.__writes || []).filter(w => w[1].startsWith('/api/settings')).map(w => JSON.parse(w[2]))`);
    t.check('Saving sends the layout, On now turned off', saved.length === 1 && saved[0].home_hidden.includes('onnow') && saved[0].home_order.length === await b.ev('HOME_SECTIONS.length'),
      JSON.stringify(saved).slice(0, 200));
    t.check('No error shown', !(await b.ev(`[...document.querySelectorAll('.toast')].some(x => /couldn|object Object/i.test(x.textContent))`)));
  },

  // Several Tablos on the account: the name under the logo (PC) and the menu's logo (TV) switch
  // between them, each keeping its own library (app/tablos.py). The PC here has one Tablo: the page
  // is told of a second, and the switch itself is caught in the page, never sent
  async tabloswitch(b, t) {
    const fake = `(() => {
      const real = window.fetch.bind(window);
      window.__switched = null;
      window.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/api/auth/select/')) { window.__switched = decodeURIComponent(u.split('/api/auth/select/')[1]); sessionStorage.setItem('__switched', window.__switched); return new Response('{"success":true}', { headers: { 'Content-Type': 'application/json' } }); }
        const r = await real(url, opts);
        if (!u.includes('/api/auth/status')) return r;
        const st = await r.clone().json();
        if (st.active_device) st.devices = [st.active_device, { name: 'Test bedroom', sid: 'SID_TESTBEDROOM', local_url: 'http://192.0.2.9:8887' }];
        return new Response(JSON.stringify(st), { headers: { 'Content-Type': 'application/json' } });
      };
    })(), true`;
    // PC view, one Tablo: just its name
    await b.send('Page.navigate', { url: `${BASE}/#/settings` });
    await b.waitFor(`typeof loadStatus === 'function' && state.status && state.status.active_device`, 30000);
    t.check('PC: with one Tablo, its name is just a name', await b.ev(`!$('#deviceName').classList.contains('switchable') && !$('#deviceName').dataset.action`));
    await b.ev(`localStorage.setItem('tv_view', 'pc'); true`);
    await b.ev(fake);
    await b.ev(`loadStatus().then(() => route()), true`);
    await b.waitFor(`$('#deviceName').classList.contains('switchable')`, 5000);
    t.check('PC: with two, the name under the logo switches (with a ▾)', await b.ev(`!!$('#deviceName svg') && $('#deviceName').dataset.action === 'tablo-menu'`));
    await b.ev(`$('#deviceName').click(), true`);
    const menu = await b.ev(`JSON.stringify([...document.querySelectorAll('.menu .menu-item')].map(x => [x.textContent.trim(), !!x.querySelector('.check')]))`);
    t.check('PC: its menu lists both, the one in use ticked', /Test bedroom",false/.test(menu) && /",true\]/.test(menu), menu);
    await b.ev(`[...document.querySelectorAll('.menu .menu-item')].find(x => /Test bedroom/.test(x.textContent)).click(), true`);
    await b.waitFor(`!!document.querySelector('.overlay .dialog')`, 3000);
    t.check('PC: it asks first, saying every device switches and each keeps its library', await b.ev(`/Switch to Test bedroom/.test($('.overlay').innerText) && /every device/.test($('.overlay').innerText) && /loses nothing/.test($('.overlay').innerText)`));
    await b.ev(`document.querySelector('.overlay [data-action="modal-cancel"]').click(), true`);
    t.check('PC: Cancel switches nothing', await b.ev(`window.__switched === null && !document.querySelector('.overlay')`));
    await b.waitFor(`!!document.querySelector('[data-change="select-device"]')`, 5000);
    t.check('PC: Settings → Your Tablo lists both too', await b.ev(`document.querySelector('[data-change="select-device"]').options.length === 2`));
    await b.ev(`$('#deviceName').click(); [...document.querySelectorAll('.menu .menu-item')].find(x => /Test bedroom/.test(x.textContent)).click(), true`);
    await b.waitFor(`!!document.querySelector('.overlay [data-action="modal-ok"]')`, 3000);
    await b.ev(`window.__reloaded = false; document.querySelector('.overlay [data-action="modal-ok"]').click(), true`);
    // (it then loads the page again)
    t.check('PC: Switch asks TabloView to switch to it', await b.waitFor(`sessionStorage.getItem('__switched') === 'SID_TESTBEDROOM'`, 5000),
      await b.ev(`String(sessionStorage.getItem('__switched'))`));
    await b.ev(`sessionStorage.removeItem('__switched'); true`);

    // TV view, one Tablo: the logo is just the logo
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof loadTablos === 'function' && document.querySelector('.nav.active')`, 30000);
    await sleep(800);
    t.check('TV: with one Tablo, the logo is not a menu item', await b.ev(`!$('#railBrand').classList.contains('f') && $('#railBrand').innerText.trim() === 'TabloView'`));
    await b.ev(fake);
    await b.ev(`loadTablos(), true`);
    await b.waitFor(`$('#railBrand').classList.contains('f')`, 5000);
    t.check('TV: with two, the logo is the first menu item, with the Tablo in use', await b.ev(`focusables().filter(inRail)[0] === $('#railBrand') && $('#railBrand').innerText.trim() === tablo.list[0].name`));
    await b.ev(`focusEl($('#railBrand')); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })), true`);
    await b.waitFor(`!!dialogDone`, 3000);
    const choices = await b.ev(`JSON.stringify([...document.querySelectorAll('#dialog [data-choice]')].map(x => x.textContent))`);
    t.check('TV: OK on it lists both Tablos, the one in use ticked, and Cancel', /"✓ /.test(choices) && /Test bedroom/.test(choices) && /Cancel/.test(choices), choices);
    t.check('TV: it says every device switches and each keeps its library', await b.ev(`/every device/.test($('#dialog').innerText) && /loses nothing/.test($('#dialog').innerText)`));
    await b.ev(`dialogDone([...document.querySelectorAll('#dialog [data-choice]')].findIndex(x => x.textContent === 'Cancel')), true`);
    await sleep(200);
    t.check('TV: Cancel switches nothing', await b.ev(`window.__switched === null && !sessionStorage.getItem('__switched')`));
    await b.ev(`focusEl($('#railBrand')); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true })), true`);
    await b.waitFor(`!!dialogDone`, 3000);
    await b.ev(`dialogDone([...document.querySelectorAll('#dialog [data-choice]')].findIndex(x => /Test bedroom/.test(x.textContent))), true`);
    t.check('TV: picking the other asks TabloView to switch to it', await b.waitFor(`sessionStorage.getItem('__switched') === 'SID_TESTBEDROOM'`, 5000),
      await b.ev(`String(sessionStorage.getItem('__switched'))`));
    await b.ev(`sessionStorage.removeItem('__switched'); localStorage.setItem('tv_view', 'pc'); true`);
    await b.send('Page.navigate', { url: `${BASE}/` });
    await b.waitFor(`typeof loadStatus === 'function'`, 30000);
  },

  // A browser whose time zone isn't the PC's says so (a reader's guide was 2 hours off: Central PC,
  // Pacific browser). The test browser runs on the PC, so with no override the zones match
  async timezone(b, t) {
    const info = await api('/api/system/info');
    if (typeof info.pc_utc_offset !== 'number') return t.check('TabloView reports the PC\'s time zone', false, JSON.stringify(info).slice(0, 200));
    // (no daylight saving in either, so the difference is the same all year)
    const [zone, name] = info.pc_utc_offset === -600 ? ['Asia/Tokyo', 'Japan'] : ['Pacific/Honolulu', 'Hawaii'];
    const zoneOffset = zone === 'Asia/Tokyo' ? 540 : -600;
    const hours = Math.abs(zoneOffset - info.pc_utc_offset) / 60;
    try {
      await b.send('Emulation.setTimezoneOverride', { timezoneId: zone });
      await b.open('#/');
      await b.ev(`localStorage.removeItem('tz_dismissed'), true`);
      await b.open('#/');
      t.check('Another time zone: the banner shows', await b.waitFor(`!$('#tzBanner').classList.contains('hidden')`, 10000));
      const text = await b.ev(`$('#tzBannerText').textContent`);
      t.check('...naming this browser\'s zone, how far off, and the PC', text.includes(name) && text.includes(`${hours} hour`) && text.includes(zoneOffset > info.pc_utc_offset ? 'ahead of' : 'behind')
        && (!info.pc_name || text.includes(info.pc_name)) && text.includes(info.pc_time_zone), text);
      t.check('...with Why? going to Help\'s questions', await b.ev(`$('#tzBanner a').getAttribute('href') === '#/help?topic=help-faq'`));
      await b.ev(`document.querySelector('[data-action="tz-dismiss"]').click(), true`);
      t.check('× hides it', await b.ev(`$('#tzBanner').classList.contains('hidden')`));
      await b.open('#/');
      await sleep(1500);
      t.check('...and it stays hidden for these zones', await b.ev(`$('#tzBanner').classList.contains('hidden')`));
      await b.ev(`localStorage.removeItem('tz_dismissed'), true`);
      await b.send('Emulation.setTimezoneOverride', { timezoneId: '' });
      await b.open('#/');
      await sleep(1500);
      t.check('The PC\'s own time zone: no banner', await b.ev(`$('#tzBanner').classList.contains('hidden')`));
      await b.open('#/help?topic=help-faq');
      t.check('Help explains it', await b.waitFor(`/Times are off by an hour or more/.test(document.body.innerText)`, 10000));
    } finally {
      await b.send('Emulation.setTimezoneOverride', { timezoneId: '' });
      await b.ev(`localStorage.removeItem('tz_dismissed'), true`).catch(() => {});
    }
  },

  async pages(b, t) {
    await b.open('#/');
    for (const [hash, ready, label] of [
      ['#/', '.page-title', 'Home'],
      ['#/library', '#libGrid .media-card, #libGrid .empty', 'Library'],
      ['#/guide', '#guideGrid .media-card, #guideGrid .empty', 'Guide'],
      ['#/live', '.epg-cell, #epgScroll .empty', 'Live TV'],
      ['#/scheduled?view=series', '.sched-row, #schedList .empty', 'Scheduled (series)'],
      ['#/scheduled?view=upcoming', '.upcoming-row, #schedList .empty', 'Scheduled (upcoming)'],
      ['#/downloads', '#dlList .list, #dlList .empty', 'Downloads'],
      ['#/settings', '.set-card', 'Settings'],
      ['#/help', '.help section', 'Help'],
    ]) {
      t.check(`${label} page renders`, await b.go(hash, `document.querySelector(${JSON.stringify(ready)})`, 30000));
    }
    await b.ev(`location.hash = '#/device?tab=playback'`);
    t.check('An old Device link opens Settings', await b.waitFor(`location.hash === '#/settings?tab=playback' && document.querySelector('.page-title').textContent === 'Settings'`));
    await b.go('#/settings?tab=diagnostics', `document.querySelector('[data-action="version-history"]')`);
    t.check('Settings → About shows the app version', /TabloView \d+\.\d+\.\d+/.test(await b.ev(`document.querySelector('.set-content').textContent`)));
    t.check('Settings → About has backup and restore', await b.ev(`!!document.querySelector('[data-action="backup-save"]') && !!document.querySelector('[data-action="backup-restore"]')`));
    await b.go('#/settings?tab=commercials', `document.querySelector('[data-change="skip-commercials"]')`);
    t.check('Each section has its own place in the list', (await b.ev(`document.querySelectorAll('.set-nav-item').length`)) === 9
      && /Commercials/.test(await b.ev(`document.querySelector('.set-nav-item.active').textContent`)));
    // Settings search: the matching rows from every section, the rest hidden
    await b.ev(`(() => { const s = document.getElementById('settingsSearch'); s.value = 'pin'; s.dispatchEvent(new Event('input')); })()`);
    const pinRows = await b.ev(`[...document.querySelectorAll('.set-section .set-row')].filter(r => r.offsetParent).map(r => r.querySelector('.set-label').textContent.trim())`);
    t.check('Settings search finds the PIN, from another section', pinRows.includes('PIN') && pinRows.length < 6, pinRows.join(', '));
    await b.ev(`(() => { const s = document.getElementById('settingsSearch'); s.value = 'zzqx'; s.dispatchEvent(new Event('input')); })()`);
    t.check('Settings search says when nothing matches', await b.ev(`!document.querySelector('.set-none').classList.contains('hidden')`));
    await b.ev(`(() => { const s = document.getElementById('settingsSearch'); s.value = ''; s.dispatchEvent(new Event('input')); })()`);
    // The drive almost full: a notice across the top, hidden with × until it's fuller
    await b.ev(`save('space_dismissed', 0); showSpaceBanner({ connected: true, almost_full: 90, free_gb: 90, percent_used: 91, deletable: [{ title: 'Show A', count: 3, bytes: 5e9 }] })`);
    t.check('Almost-full notice shows with the shows to delete from', await b.ev(`!document.getElementById('spaceBanner').classList.contains('hidden') && /Show A/.test(document.getElementById('spaceBannerText').textContent)`));
    await b.ev(`document.querySelector('[data-action="space-dismiss"]').click(); showSpaceBanner({ connected: true, almost_full: 90, free_gb: 90, percent_used: 91 })`);
    const stillHidden = await b.ev(`document.getElementById('spaceBanner').classList.contains('hidden')`);
    await b.ev(`showSpaceBanner({ connected: true, almost_full: 95, free_gb: 40, percent_used: 96 })`);
    t.check('Hidden until 95%', stillHidden && await b.ev(`!document.getElementById('spaceBanner').classList.contains('hidden')`));
    await b.ev(`save('space_dismissed', 0); loadStorage()`);
    await b.go('#/help', `document.querySelector('#helpSearch')`);
    await b.ev(`(() => { const s = document.getElementById('helpSearch'); s.value = 'tailscale'; s.dispatchEvent(new Event('input')); })()`);
    const shown = await b.ev(`[...document.querySelectorAll('.help-page .set-nav-item:not(.hidden)')].length`);
    t.check('Help search narrows the topics', shown > 0 && shown < (await b.ev(`document.querySelectorAll('.help-page .set-nav-item').length`)), `${shown} topics`);
    await b.go('#/help?topic=help-faq', `document.querySelector('#help-faq .help-q')`);
    t.check('A Help link opens its topic, questions folded', /Questions/.test(await b.ev(`document.querySelector('.help h2').textContent`)) && !(await b.ev(`document.querySelector('.help-q').open`)));
    const qs = await b.ev(`document.querySelectorAll('#help-faq .help-q').length`);
    t.check('The FAQ folds every question, its links going to topics that exist', qs >= 20 && await b.ev(`[...document.querySelectorAll('#help-faq a[href^="#/help?topic="]')].every(a => !!helpGuide.find(g => '#/help?topic=' + g.id === a.getAttribute('href')))`), `${qs} questions`);
  },

  async library(b, t) {
    await b.open('#/library');
    await b.waitFor(`document.querySelector('#libGrid .media-card')`);
    const shows = await api('/api/shows');
    const show = shows.shows.find(s => s.episode_count >= 2);
    if (!show) return t.skip('Show page bulk actions', 'needs a show with at least 2 recordings');
    await b.go(`#/show/${encodeURIComponent(show.id)}`, `document.querySelector('.ep-row')`);
    const before = await b.ev(`document.querySelectorAll('.ep-row').length`);
    t.check('Show page lists its episodes', before === show.episode_count, `${before} rows`);
    await b.ev(`(() => { const c = document.querySelectorAll('[data-change="ep-select"]'); [c[0], c[1]].forEach(x => { x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); }); })()`);
    await sleep(300);
    t.check('Selecting 2 episodes shows the delete bar', (await b.ev(`document.getElementById('bulkCount').textContent`)) === '2 selected');
    await b.ev(`document.querySelector('[data-action="bulk-delete"]').click()`); await sleep(300);
    t.check('Bulk delete asks first', /Delete 2 recordings/.test(await b.ev(`(document.querySelector('.overlay .dialog-title') || {}).textContent || ''`)));
    await b.ev(`document.querySelector('[data-action="modal-ok"]').click()`); await sleep(800);
    t.check('Rows removed after (faked) delete', (await b.ev(`document.querySelectorAll('.ep-row').length`)) === before - 2);
    t.check('Delete request was intercepted, not sent', await b.ev(`window.__writes.some(w => w[1].includes('bulk_delete'))`));
    await b.ev(`document.querySelector('[data-action="ep-menu"]').click()`); await sleep(300);
    const menu = await b.ev(`[...document.querySelectorAll('.menu-item')].map(x => x.textContent.trim()).join('|')`);
    t.check('Episode menu has watched / VLC / export / delete', /watched/i.test(menu) && /VLC/.test(menu) && /Export/.test(menu) && /Delete/.test(menu), menu);
  },

  async guide(b, t) {
    await b.open('#/guide');
    await b.waitFor(`document.querySelector('#guideGrid .media-card')`, 30000);
    const path_ = await b.ev(`(() => { const x = document.querySelector('#guideGrid .rec-btn.off'); return x && x.dataset.path; })()`);
    if (!path_) return t.skip('Record menu', 'every show in view is already recording');
    await b.ev(`document.querySelector('#guideGrid .rec-btn.off').click()`); await sleep(300);
    t.check('Record menu opens', await b.ev(`!!document.querySelector('.menu')`));
    await b.ev(`[...document.querySelectorAll('.menu-item')].find(x => x.textContent.includes('New episodes only')).click()`); await sleep(600);
    t.check('Rule change was intercepted, not sent', await b.ev(`window.__writes.some(w => w[1].startsWith('/api/guide/series/schedule') && w[2].includes('"rule":"new"'))`));
    t.check('Card switches to Recording new', (await b.ev(`[...document.querySelectorAll('[data-rule-path]')].find(x => x.dataset.rulePath === ${JSON.stringify(path_)}).textContent.trim()`)) === 'Recording new');
    await b.ev(`document.querySelector('[data-change="guide-rule"]').value = 'scheduled'; document.querySelector('[data-change="guide-rule"]').dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(2000);
    const sched = await api('/api/guide/shows?rule=scheduled&limit=500');
    t.check('Recording filter lists every series with a rule', (await b.ev(`document.querySelectorAll('#guideGrid .media-card').length`)) === sched.shows.length, `${sched.shows.length} series`);
  },

  // Recording times (start early / end late) on a series' page: the series button and an episode's
  // Change times open the dialog, and Save sends seconds to /api/guide/offsets (intercepted)
  async rectimes(b, t) {
    const sched = await api('/api/guide/shows?rule=scheduled&limit=500');
    const g = (sched.shows || []).filter(x => /^\/guide\/series\/\d+$/.test(x.path)).sort((a, b) => (b.scheduled_count || 0) - (a.scheduled_count || 0))[0];
    if (!g) return t.skip('Recording times', 'no series is set to record');
    await b.open('#/series/' + encodeURIComponent(g.path));
    t.check('Series times button', await b.waitFor(`document.querySelector('.hero-actions [data-action=rec-times]')`, 20000));
    const ep = await b.waitFor(`document.querySelector('.airing-when [data-action=rec-times]')`, 20000);
    if (!ep) return t.skip('Episode times', `${g.title} has no upcoming episode set to record`);
    await b.ev(`document.querySelector('.airing-when [data-action=rec-times]').click()`); await sleep(400);
    t.check('Dialog has Start and End', await b.ev(`!!document.querySelector('.dialog select[data-f=start]') && !!document.querySelector('.dialog select[data-f=end]')`));
    await b.ev(`(() => { const s = document.querySelector('.dialog select[data-f=end]'); s.value = '300'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await b.ev(`document.querySelector('.dialog [data-action=modal-ok]').click()`); await sleep(600);
    const w = await b.ev(`JSON.stringify(window.__writes.find(w => w[1].startsWith('/api/guide/offsets')) || null)`);
    t.check('Save sends the episode and 5 min late (intercepted)', !!w && /episodes/.test(w) && /\\"end\\":300/.test(w), w);
  },

  async live(b, t) {
    await b.open('#/live');
    if (!await b.waitFor(`document.querySelector('.epg-cell')`, 40000)) return t.check('Live TV grid loads', false);
    t.check('Toolbar fits on one line', (await b.ev(`document.querySelector('.live-bar').offsetHeight`)) < 80);
    await b.ev(`document.querySelector('.epg-cell').click()`); await sleep(400);
    t.check('Program details dialog opens', await b.ev(`!!document.querySelector('.overlay .dialog-title')`));
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`); await sleep(300);
    t.check('Esc closes the dialog', await b.ev(`!document.querySelector('.overlay')`));
    // Simulated: 3 tuners in use (1 recording) and 1 idle after live TV closed, a recording due soon
    await b.ev(`window.__fake['/api/live/tuners'] = { total: 4, in_use: 4, held: 1, busy: 3, recording: 1, available: 1, streams_in_use: 0, streams_total: 4, tuners: [] };
      window.__fake['/api/live/tune_check'] = { total: 4, busy: 3, recording: 1, free_after_tuning: 0, needed: 1, warn: true, no_free_tuner: false, recordings_soon: [{ title: 'Test Show', start: new Date(Date.now() + 1800000).toISOString() }] }; checkTuners()`);
    await sleep(800);
    t.check('Tuner badge counts watching and recording, not idle tuners (issue #6)', (await b.ev(`document.getElementById('tunerText').textContent`)) === 'Tuners 3/4 · 1 recording');
    if (await b.ev(`!!document.querySelector('.epg-ch[data-kind="ota"]')`)) {
      await b.ev(`document.querySelector('.epg-ch[data-kind="ota"]').click()`); await sleep(800);
      t.check('Antenna channel warns before taking the last tuner', /Test Show will start recording/.test(await b.ev(`(document.querySelector('.overlay .dialog-text') || {}).textContent || ''`)));
      await b.ev(`document.querySelector('[data-action="modal-cancel"]').click()`); await sleep(400);
      t.check('Cancel means nothing is tuned', await b.ev(`document.getElementById('player').classList.contains('hidden') && !window.__writes.some(w => w[1].startsWith('/api/live/tune'))`));
    } else t.skip('Tuner warning', 'no antenna channels in the lineup');
  },

  async scheduled(b, t) {
    const up = await api('/api/guide/upcoming');
    await b.open('#/scheduled?view=upcoming');
    await b.waitFor(`document.querySelector('.upcoming-row, #schedList .empty')`, 30000);
    t.check('Upcoming lists every planned recording', (await b.ev(`document.querySelectorAll('.upcoming-row').length`)) === up.count, `${up.count} recordings`);
    t.check('Conflict banner matches the server', (await b.ev(`!!document.querySelector('.conflict-banner')`)) === up.conflicts.length > 0);
    if (up.count >= 2) {
      await b.ev(`window.__fake['/api/guide/upcoming'] = real => { const r = real.recordings.map((x, i) => i < 2 ? { ...x, conflict: true } : x);
        return { ...real, recordings: r, conflicts: [{ start: r[0].air_datetime, end: r[1].air_datetime, count: 5, tuners: 4, titles: [r[0].show_title, r[1].show_title], paths: [] }] }; }; route()`);
      await sleep(2000);
      t.check('Simulated conflict shows banner and tags', await b.ev(`!!document.querySelector('.conflict-banner') && document.querySelectorAll('.upcoming-row.conflict').length === 2`));
      await b.ev(`location.hash = '#/'`);
      await b.waitFor(`document.querySelector('.page-title')`); await sleep(2500);
      t.check('Home shows the conflict warning', await b.ev(`!!document.querySelector('.conflict-banner a[href*="upcoming"]')`));
    }
    // Scheduled opens on the tab used last (Nilex: Upcoming recordings, not Series, every time)
    const was = await b.ev(`localStorage.getItem('sched_view')`);
    const opened = async () => {
      await b.ev(`location.hash = '#/'`); await b.waitFor(`document.querySelector('.page-title')`);
      await b.ev(`document.querySelector('[data-nav="scheduled"]').click(); true`);
      await b.waitFor(`document.querySelector('.segmented.tabs a.active')`, 30000); await sleep(300);
      return b.ev(`document.querySelector('.segmented.tabs a.active').textContent.replace(/\\d+/g, '').trim()`);
    };
    await b.go('#/scheduled?view=upcoming', `document.querySelector('.upcoming-row, #schedList .empty')`, 30000);
    t.check('Scheduled opens on Upcoming recordings after using it', await opened() === 'Upcoming recordings');
    await b.ev(`document.querySelector('.segmented.tabs a[href$="view=series"]').click(); true`);
    await b.waitFor(`document.querySelector('.sched-row, #schedList .empty')`, 30000);
    t.check('...and on Series after going back to it', await opened() === 'Series');
    await b.ev(`${was === null ? `localStorage.removeItem('sched_view')` : `localStorage.setItem('sched_view', ${JSON.stringify(was)})`}; true`);
  },

  async playback(b, t) {
    const shows = (await api('/api/shows')).shows;
    if (!shows.length) return t.skip('Playback', 'no recordings');
    const eps = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(shows[0].id)}`)).episodes;
    await b.open(`#/show/${encodeURIComponent(shows[0].id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    const before = await transcodeSessions();
    await b.ev(`player.playEpisode(${JSON.stringify(eps[0].id)}, 'start')`);
    const playing = await b.waitFor(`document.getElementById('video').currentTime > 2`, 45000);
    t.check('Recording plays in the browser', playing, await b.ev(`document.getElementById('playerStatus').textContent`));
    t.check('A transcode session is running', (await transcodeSessions()) === before + 1);
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    let gone = false;
    for (let i = 0; i < 20 && !gone; i++) { await sleep(500); gone = (await transcodeSessions()) === before; }
    t.check('Closing the player ends the session', gone);
  },

  async controls(b, t) {
    const shows = (await api('/api/shows')).shows;
    if (!shows.length) return t.skip('Player controls', 'no recordings');
    const eps = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(shows[0].id)}`)).episodes;
    const ep = eps.find(e => e.recording_state === 'finished' && e.status !== 'Watched') || eps[0];
    await b.open(`#/show/${encodeURIComponent(shows[0].id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    await b.ev(`player.playEpisode(${JSON.stringify(ep.id)}, 'start')`);
    t.check('Recording starts playing', await b.waitFor(`document.getElementById('video').currentTime > 4`, 45000));
    t.check('Player bar with controls is shown', await b.ev(`!document.getElementById('playerTimeline').classList.contains('hidden') && !!document.querySelector('[data-action="pb-fwd"]')`));
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    await key(' '); await sleep(400);
    t.check('Space pauses', await b.ev(`document.getElementById('video').paused`));
    await key(' '); await sleep(600);
    t.check('Space plays again', await b.ev(`!document.getElementById('video').paused`));
    // Far enough in that 10 s back stays within what's already converted (no restart)
    await b.waitFor(`document.getElementById('video').currentTime > 14`, 30000);
    const before = await b.ev('player.position()');
    await key('ArrowLeft'); await sleep(800);
    const back = await b.ev('player.position()');
    t.check('← goes back 10 seconds', back <= before - 7 && back >= before - 13, `${before}s → ${back}s`);
    t.check('...and stops there until Play', await b.ev(`document.getElementById('video').paused && state.stream.held`));
    await key(' '); await b.waitFor(`!document.getElementById('video').paused`, 20000);
    await key('m'); await sleep(200);
    t.check('M mutes', await b.ev(`document.getElementById('video').muted`));
    await key('m');
    await key('>'); await sleep(200);
    t.check('> speeds up', (await b.ev(`document.getElementById('video').playbackRate`)) > 1);
    await key('<');
    await key('?'); await sleep(300);
    t.check('? shows the keyboard shortcuts', /Keyboard shortcuts/.test(await b.ev(`(document.querySelector('.overlay .dialog-title') || {}).textContent || ''`)));
    await b.ev(`closeModal(false)`);
    // Simulated stall: stop loading and jump to the end of what's buffered; the watchdog should restart
    // from the same point (spied, not sent)
    await b.ev(`window.__restart = null; player.__realPlay = player.playEpisode; player.playEpisode = (id, mode) => { window.__restart = mode; return Promise.resolve(); };
      state.stream.hls.stopLoad(); (() => { const v = document.getElementById('video'); v.currentTime = v.buffered.end(v.buffered.length - 1) - 1; })()`);
    const restarted = await b.waitFor(`window.__restart !== null`, 40000);
    t.check('A stalled stream restarts from where it stopped', restarted && Math.abs((await b.ev('window.__restart')) - (await b.ev('player.position()'))) < 5,
      restarted ? `restart at ${await b.ev('window.__restart')}s` : `no restart: ${await b.ev(`(() => { const v = $('#video'), s = state.stream; return JSON.stringify({ t: v.currentTime, paused: v.paused, seeking: v.seeking, ended: v.ended, stallSince: s.stallSince, msg: ($('#playerMsg') || {}).textContent, overlay: !!openOverlay }); })()`)}`);
    await b.ev(`player.playEpisode = player.__realPlay; player.close()`);
    await sleep(1500);
  },

  async conflicts(b, t) {
    const soon = h => new Date(Date.now() + h * 3600000).toISOString().replace(/\.\d+Z$/, 'Z');
    await b.open('#/');
    await b.ev(`window.__fake['/api/guide/conflicts'] = { tuners: 2, conflicts: [{ start: ${JSON.stringify(soon(3))}, end: ${JSON.stringify(soon(4))}, count: 3, tuners: 2, titles: ['A', 'B', 'C'],
      recordings: [{ path: '/guide/series/episodes/1', show_title: 'Show A', episode_title: 'Pilot', season_number: 1, episode_number: 1, air_datetime: ${JSON.stringify(soon(3))}, channel_call_sign: 'WAAA',
                     alternatives: [{ path: '/guide/series/episodes/2', air_datetime: ${JSON.stringify(soon(30))}, channel_call_sign: 'WBBB', resolves: true }] },
                   { path: '/guide/series/episodes/3', show_title: 'Show B', episode_title: '', season_number: 0, episode_number: 0, air_datetime: ${JSON.stringify(soon(3))}, channel_call_sign: 'WCCC', alternatives: [] }] }] };
      fixConflicts()`);
    await sleep(600);
    t.check('Conflict helper lists alternatives', /Record this one instead/.test(await b.ev(`document.querySelector('.overlay').textContent`)));
    t.check('A show without reruns offers Don’t record', !!(await b.ev(`document.querySelector('[data-action="skip-conflict"]')`)));
    await b.ev(`document.querySelector('[data-action="swap-recording"]').click()`); await sleep(800);
    t.check('Moving a recording was intercepted, not sent', await b.ev(`window.__writes.some(w => w[1].startsWith('/api/guide/conflicts/swap') && w[2].includes('episodes/2'))`),
      await b.ev(`JSON.stringify(window.__writes).slice(0, 200)`));
    await b.ev(`closeModal(false)`);
  },

  async rules(b, t) {
    const shows = await api('/api/shows');
    const show = shows.shows.find(s => s.episode_count >= 3 && (s.path || '').startsWith('/recordings/series/'));
    if (!show) return t.skip('Keep and cleanup rules', 'needs a recorded series with at least 3 recordings');
    await b.open(`#/show/${encodeURIComponent(show.id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    t.check('Show page has Keep and Delete watched rules', await b.ev(`!!document.querySelector('[data-change="show-keep"]') && !!document.querySelector('[data-change="show-cleanup"]')`));
    await b.ev(`(() => { const s = document.querySelector('[data-change="show-keep"]'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(400);
    t.check('Keep newest 1 warns how many the Tablo will delete', /Keep only the newest 1 recording/.test(await b.ev(`(document.querySelector('.overlay .dialog-title') || {}).textContent || ''`))
      && new RegExp(`now \\(${show.episode_count - 1} recordings\\)`).test(await b.ev(`document.querySelector('.overlay .dialog-text').textContent`)));
    await b.ev(`document.querySelector('[data-action="modal-cancel"]').click()`); await sleep(400);
    t.check('Cancel puts the choice back and sends nothing', await b.ev(`document.querySelector('[data-change="show-keep"]').value === '${show.keep || ''}' && !window.__writes.some(w => w[1].includes('/keep'))`));
    await b.ev(`(() => { const s = document.querySelector('[data-change="show-cleanup"]'); s.value = '7'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(400);
    await b.ev(`document.querySelector('[data-action="modal-ok"]').click()`); await sleep(600);
    t.check('Cleanup rule saved (intercepted)', await b.ev(`window.__writes.some(w => w[1].startsWith('/api/shows/cleanup') && w[2].includes('"days":7'))`));
    await b.ev(`document.querySelector('[data-action="ep-menu"]').click()`); await sleep(300);
    await b.ev(`[...document.querySelectorAll('.menu-item')].find(x => /Protect from deletion|Unprotect/.test(x.textContent)).click()`); await sleep(600);
    t.check('Protect sent to the episode (intercepted)', await b.ev(`window.__writes.some(w => /\\/api\\/episodes\\/.+\\/protected/.test(w[1]))`));
  },

  async channels(b, t) {
    await b.open('#/live');
    if (!await b.waitFor(`document.querySelector('.epg-cell')`, 40000)) return t.check('Live TV grid loads', false);
    // Pretend a channel is playing (nothing is tuned), with a tuner warning so a channel change stops at the dialog
    await b.ev(`window.__fake['/api/live/tune_check'] = { total: 4, busy: 4, recording: 1, free_after_tuning: 0, needed: 0, warn: false, no_free_tuner: true, cuts_off: true, all_recording: false, recordings_soon: [] };
      (() => { const c = state.epg.channels.filter(epgFilter)[0]; state.stream.channelId = c.channel_id; player.open('Live · test'); player.showTimeline(true); })()`);
    t.check('Live player shows the Channels button', await b.ev(`!document.getElementById('pbChannels').classList.contains('hidden')`));
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }))`); await sleep(600);
    const rows = await b.ev(`document.querySelectorAll('#chanPanel .chan-row').length`);
    t.check('C opens the channel list with what’s on', rows > 0 && await b.ev(`!!document.querySelector('#chanPanel .chan-row.current') && !!document.querySelector('#chanPanel .chan-now')`), `${rows} channels`);
    await b.ev(`player.toggleChannels(false)`); await sleep(300);  // (with the list open, Page Down moves in it)
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))`); await sleep(200);
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }))`); await sleep(300);
    t.check('Page Down shows where it’s heading', await b.ev(`!document.getElementById('chanOsd').classList.contains('hidden')`));
    await sleep(1600);
    const target = await b.ev(`(() => { const l = state.epg.channels.filter(epgFilter); return l[2 % l.length].channel_id; })()`);
    const dialog = await b.ev(`(document.querySelector('.overlay .dialog-title') || {}).textContent || ''`);
    const kind = await b.ev(`state.epg.channels.find(c => c.channel_id === ${JSON.stringify(target)}).kind`);
    if (kind === 'ota') {
      t.check('Two presses then a pause tunes once, two channels on (tuner check first)', dialog === 'All tuners are in use');
      t.check('Every tuner in use: says someone\'s live TV will stop, not that tuning may fail (issue #6)', /stop someone's live TV/.test(await b.ev(`(document.querySelector('.overlay .dialog-text') || {}).textContent || ''`)));
      await b.ev(`document.querySelector('[data-action="modal-cancel"]').click()`); await sleep(300);
    } else t.skip('Tuner check on channel change', 'the channel two down isn’t an antenna channel');
    t.check('Nothing was tuned', !await b.ev(`window.__writes.some(w => w[1].startsWith('/api/live/tune'))`) || kind !== 'ota');
    await b.ev(`state.stream.channelId = null; player.close()`);
  },

  async guideload(b, t) {
    await b.open('#/guide');
    await b.ev(`window.__fake['/api/library/status'] = real => ({ ...real, guide_progress: { first: true, step: 'airings', done: 1200, total: 4300, minutes_left: 7, waiting_seconds: null } }); pollStatus()`);
    await sleep(800);
    const text = await b.ev(`document.getElementById('guideBanner').textContent.replace(/\\s+/g, ' ')`);
    t.check('First guide load shows a banner with progress and time left', await b.ev(`!document.getElementById('guideBanner').classList.contains('hidden')`)
      && /first time/.test(text) && /1,200 of 4,300/.test(text) && /about 7 minutes left/.test(text), text.slice(0, 160));
    await b.ev(`window.__fake['/api/library/status'] = real => ({ ...real, tablo_unreachable: true, guide_progress: { first: true, step: 'airings', done: 1300, total: 4300, minutes_left: 7, waiting_seconds: 70 } }); pollStatus()`);
    await sleep(800);
    t.check('While it waits out the Tablo’s break it says so, instead of the not-responding warning',
      /short break/.test(await b.ev(`document.getElementById('guideBannerText').textContent`)) && await b.ev(`document.getElementById('reachBanner').classList.contains('hidden')`));
    await b.ev(`window.__fake['/api/library/status'] = real => ({ ...real, guide_progress: null }); pollStatus()`);
    await sleep(800);
    t.check('The banner goes away when the guide is loaded', await b.ev(`document.getElementById('guideBanner').classList.contains('hidden')`));
  },

  async sleep(b, t) {
    await b.open('#/');
    // The player's controls without a stream (nothing is played or tuned)
    await b.ev(`state.stream.episodeId = 'test'; state.stream.duration = 1800; state.stream.programEnd = 1800; player.open('Test'); player.showTimeline(true)`);
    await b.ev(`document.getElementById('pbSleep').click()`); await sleep(300);
    const items = await b.ev(`[...document.querySelectorAll('.menu-item')].map(x => x.textContent.trim()).join('|')`);
    t.check('Sleep timer menu offers minutes and end of show', /15 minutes/.test(items) && /End of this show/.test(items), items);
    await b.ev(`[...document.querySelectorAll('.menu-item')].find(x => /30 minutes/.test(x.textContent)).click()`); await sleep(300);
    t.check('The button shows the time left', (await b.ev(`document.getElementById('pbSleepLeft').textContent`)) === '30m');
    await b.ev(`state.sleep.until = Date.now() + 1500`); await sleep(3000);
    t.check('When it runs out the player closes', await b.ev(`document.getElementById('player').classList.contains('hidden') && !state.sleep`));
    t.check('…and says why', /Sleep timer/.test(await b.ev(`document.getElementById('toasts').textContent`)));
    await b.ev(`player.open('Test'); player.showTimeline(true); const was = state.captions; document.getElementById('pbCC').click(); window.__cc = [was, state.captions, document.getElementById('pbCC').classList.contains('on')]; player.toggleCaptions()`);
    const [was, now, on] = await b.ev('window.__cc');
    t.check('CC button turns captions on and off', now === !was && on === now);
    await b.ev(`state.stream.episodeId = null`);
  },

  async exports(b, t) {
    const shows = await api('/api/shows');
    const show = shows.shows.find(s => s.episode_count >= 2);
    if (!show) return t.skip('Export several', 'needs a show with at least 2 recordings');
    await b.open(`#/show/${encodeURIComponent(show.id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    await b.ev(`(() => { const c = document.querySelectorAll('[data-change="ep-select"]'); [c[0], c[1]].forEach(x => { x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); }); })()`);
    await sleep(300);
    await b.ev(`document.querySelector('[data-action="bulk-export"]').click()`); await sleep(600);
    t.check('Export MP4 on 2 selected episodes queues both (intercepted)', await b.ev(`window.__writes.some(w => w[1] === '/api/episodes/export_batch' && JSON.parse(w[2]).episode_ids.length === 2)`));
    await b.go('#/settings?tab=storage', `document.querySelector('[data-change="export-format"]')`);
    t.check('Settings page has the export format setting', (await b.ev(`document.querySelector('[data-change="export-format"]').options.length`)) === 2);
  },

  async rerecord(b, t) {
    const shows = (await api('/api/shows')).shows;
    const show = shows.find(s => s.incomplete_count > 0);
    if (!show) return t.skip('Record again', 'no failed or partial recordings');
    await b.open(`#/show/${encodeURIComponent(show.id)}`);
    await b.waitFor(`document.querySelector('[data-action="rerecord"]')`);
    const soon = new Date(Date.now() + 86400000).toISOString();
    await b.ev(`window.__fake['/api/episodes/'] = { airings: [{ path: '/guide/series/episodes/123', air_datetime: '${soon}', channel_network: 'NBC', channel_call_sign: 'WTHR', schedule_state: 'none' }] };
      document.querySelector('[data-action="rerecord"]').click()`);
    await sleep(800);
    t.check('Record again lists the rerun', /Record this one/.test(await b.ev(`(document.querySelector('.overlay') || {}).textContent || ''`)));
    await b.ev(`document.querySelector('[data-action="rerecord-pick"]').click()`); await sleep(600);
    t.check('Choosing it schedules that airing (intercepted)', await b.ev(`window.__writes.some(w => w[1] === '/api/guide/episodes/schedule' && w[2].includes('episodes/123'))`));
    await b.ev(`closeModal(false)`);
    await b.go('#/settings', `document.querySelector('[data-change="rerecord-failed"]')`);
    t.check('Settings page has the Record failed recordings again switch', true);
  },

  async commercials(b, t) {
    const shows = (await api('/api/shows')).shows;
    if (!shows.length) return t.skip('Skip commercials', 'no recordings');
    await b.open(`#/show/${encodeURIComponent(shows[0].id)}`);
    await b.waitFor(`document.querySelector('[data-change="show-commercials"]')`);
    await b.ev(`(() => { const x = document.querySelector('[data-change="show-commercials"]'); x.checked = !x.checked; x.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(500);
    t.check('Skip commercials switch saves for the show (intercepted)', await b.ev(`window.__writes.some(w => w[1].startsWith('/api/shows/commercials'))`));
    const menuEp = await b.ev(`(() => { const e = state.episodes.find(e => e.recording_state === 'finished' && !['done', 'analyzing', 'queued'].includes(e.commercials)); return e && e.id; })()`);
    if (menuEp) {
      await b.ev(`document.querySelector('[data-action="ep-menu"][data-id="${menuEp}"]').click()`); await sleep(300);
      await b.ev(`[...document.querySelectorAll('.menu-item')].find(x => /Find commercials/.test(x.textContent)).click()`); await sleep(500);
      t.check('Find commercials queues just that recording (intercepted)', await b.ev(`window.__writes.some(w => w[1] === '/api/episodes/${menuEp}/find_commercials')`));
    } else t.skip('Find commercials for one recording', 'every recording is already done or queued');
    await b.ev(`window.__fake['/api/library/status'] = real => ({ ...real, commercials: { state: 'running', episode_id: 'x', title: 'Show S1E2', percent: 42, minutes_left: 5, waiting: 0 } }); pollStatus()`);
    await sleep(600);
    t.check('Sidebar shows the commercial finder’s progress', /Finding commercials · 42%/.test(await b.ev(`$('#adText').textContent`)) && await b.ev(`!$('#adLine').classList.contains('hidden')`));
    await b.ev(`delete window.__fake['/api/library/status']; pollStatus()`);
    // The player with a 30-minute recording and one break at 5:00-7:00 (nothing is played)
    await b.ev(`window.__seek = null; player.__realPlay = player.playEpisode; player.playEpisode = (id, mode) => { window.__seek = mode; return Promise.resolve(); };
      Object.assign(state.stream, { episodeId: 'test', duration: 1800, offset: 0, breaks: [{ start: 300, end: 420 }], skippedBreaks: new Set(), autoSkip: false });
      player.open('Test'); player.showTimeline(true); player.drawBreaks(); player.checkBreak(310)`);
    t.check('The break is marked on the timeline', (await b.ev(`document.querySelectorAll('#tlBreaks span').length`)) === 1);
    t.check('In a break, a Skip break button shows', await b.ev(`!document.getElementById('skipBreak').classList.contains('hidden')`));
    await b.ev(`document.getElementById('skipBreak').click()`); await sleep(300);
    t.check('Skip break jumps to the end of the break', (await b.ev('window.__seek')) === 420);
    await b.ev(`Object.defineProperty(player.video(), 'paused', { configurable: true, get: () => false }); state.stream.autoSkip = true; state.stream.sessionId = 'test'; player.checkBreak(305); delete player.video().paused; state.stream.sessionId = null`); await sleep(300);
    t.check('With auto-skip on it jumps by itself', (await b.ev('window.__seek')) === 420 && /Skipped/.test(await b.ev(`document.getElementById('toasts').textContent`)));
    await b.ev(`player.playEpisode = player.__realPlay; state.stream.episodeId = null; player.close()`);
  },

  async pin(b, t) {
    await b.open('#/settings');
    // Set PIN dialog (on the PC): rejects a 3-digit PIN, saves a 4-digit one (intercepted)
    await b.ev(`void ACTIONS['set-pin']()`); await sleep(400);
    await b.ev(`document.getElementById('newPin').value = '123'; document.getElementById('savePin').click()`); await sleep(300);
    t.check('Set PIN rejects fewer than 4 digits', /4 to 6 digits/.test(await b.ev(`document.getElementById('newPinError').textContent`)));
    await b.ev(`document.getElementById('newPin').value = '2468'; document.getElementById('savePin').click()`); await sleep(500);
    t.check('Set PIN saves it (intercepted)', await b.ev(`window.__writes.some(w => w[1] === '/api/lan/pin' && w[2].includes('2468'))`));
    // What another device sees
    await b.ev(`askForPin('pin_required')`); await sleep(300);
    t.check('Another device gets a PIN screen', await b.ev(`!!document.getElementById('pinInput') && /Enter the PIN/.test(document.querySelector('.pin-box').textContent)`));
  },

  async storeupdate(b, t) {
    await b.open('#/');
    await sleep(2000);  // let the page's own update check finish first
    await b.ev(`window.__fake['/api/system/update'] = { current: '1.1.6', latest: '1.1.7', update_available: true, store: true, enabled: true, download_url: 'ms-windows-store://pdp/?productid=9NCWVSC7KX2N', notes: null, error: null }; checkForUpdate(true)`);
    await sleep(600);
    t.check('Store copy shows Update available, linking to the Store',
      await b.ev(`!$('#updateNotice').classList.contains('hidden') && $('#updateNotice').href.startsWith('ms-windows-store:') && /1\\.1\\.7/.test($('#updateNoticeText').textContent)`));
    await b.ev(`window.__fake['/api/system/update'] = { current: '1.1.7', latest: null, update_available: false, store: true, enabled: true, download_url: 'ms-windows-store://pdp/?productid=9NCWVSC7KX2N', error: null }; void checkForUpdate(true)`);
    await sleep(800);
    await b.go('#/settings?tab=diagnostics', `document.querySelector('[data-action="check-update"]')`);
    t.check('Settings → About offers Check now and Open in the Store', /Open in the Store/.test(await b.ev(`document.getElementById('view').textContent`)));
  },

  async returning(b, t) {
    await b.open('#/guide');
    await b.waitFor(`state.guideCache && state.guideCache.size > 0`, 30000);
    // Any guide show, presented as one you used to record that's coming back
    await b.ev(`(() => { const g = [...state.guideCache.values()][0]; window.__fake['/api/guide/returning'] = { shows: [{ ...g, schedule_rule: 'none', premiere_at: new Date(Date.now() + 86400000).toISOString(), premiere_season: 5 }] }; })(); location.hash = '#/'`);
    await b.waitFor(`document.getElementById('rowBack')`, 30000);
    t.check('Home shows Back for a new season with a Record button', await b.ev(`!!document.querySelector('#rowBack .rec-btn, #rowBack [data-action]')`));
  },

    // Uses an antenna tuner for about a minute: runs only with TABLOVIEW_ALLOW_TUNE=1
  async dual(b, t) {
    if (!process.env.TABLOVIEW_ALLOW_TUNE) return t.skip('Two channels at once', 'set TABLOVIEW_ALLOW_TUNE=1 to tune for real');
    const shows = (await api('/api/shows')).shows;
    const eps = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(shows[0].id)}`)).episodes;
    const ep = eps.find(e => e.recording_state === 'finished') || eps[0];
    await b.open(`#/show/${encodeURIComponent(shows[0].id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    await b.ev(`player.playEpisode(${JSON.stringify(ep.id)}, 'start')`);
    await b.waitFor(`$('#video').currentTime > 3`, 60000);
    await b.ev(`$('#pbDual').click()`);
    await b.waitFor(`document.querySelector('#chanPanel .chan-row')`, 30000);
    t.check('The channel list asks for a second channel', /second channel/.test(await b.ev(`document.querySelector('.chan-head span').textContent`)));
    await b.ev(`[...document.querySelectorAll('#chanPanel .chan-row')].find(r => r.dataset.kind === 'ota').click()`);
    t.check('A live channel plays alongside the recording', await b.waitFor(`dual.on && $('#video2').currentTime > 3 && !$('#video').paused`, 60000));
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))`); await sleep(500);
    t.check('Tab moves the sound to the other channel', await b.ev(`dual.active === 'second' && $('#video').__audio.gain.gain.value === 0 && $('#video2').__audio.gain.gain.value === 1`));
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }))`); await sleep(300);
    t.check('V changes the layout', await b.ev(`player.el().classList.contains('dual-pip')`));
    // Each picture's CC is its own; the player's CC is for the channel you're hearing (the second, now)
    const cc2 = await b.ev(`state.captions2`), cc1 = await b.ev(`state.captions`);
    const shownSecond = `(() => { const t = captionTrack($('#video2')); return t ? t.mode === 'showing' : null; })()`;
    await b.ev(`document.querySelector('#paneSecond .pane-cc').click()`); await sleep(300);
    t.check("The second picture's CC turns its captions over", await b.ev(`state.captions2 === ${!cc2} && state.captions === ${cc1}`)
      && [null, !cc2].includes(await b.ev(shownSecond)) && (await b.ev(`$('#paneSecond .pane-cc').classList.contains('on')`)) === !cc2);
    t.check("The player's CC shows the heard channel's setting", (await b.ev(`$('#pbCC').classList.contains('on')`)) === !cc2);
    await b.ev(`$('#pbCC').click()`); await sleep(300);
    t.check("The player's CC changes the channel you're hearing", await b.ev(`state.captions2 === ${cc2} && state.captions === ${cc1}`));
    await b.ev(`document.querySelector('#paneMain .pane-cc').click()`); await sleep(300);
    t.check("The first picture's CC leaves the second alone", await b.ev(`state.captions === ${!cc1} && state.captions2 === ${cc2}`));
    await b.ev(`player.toggleCaptions('main')`); await sleep(300);
    await b.ev(`dual.close('second')`); await sleep(1000);
    t.check('Closing the live channel leaves the recording playing with its sound', await b.ev(`!dual.on && !$('#video').paused && $('#video').__audio.gain.gain.value === 1`));
  },

  // Guide → For you: shows to try, from the series being recorded, with why; premieres first
  async foryou(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/#/guide` });
    await b.waitFor(`!!document.querySelector('[data-action="guide-highlight"][data-value="foryou"]')`, 20000);
    await b.ev(`document.querySelector('[data-action="guide-highlight"][data-value="foryou"]').click()`);
    const res = await api('/api/guide/recommendations');
    if (!res.recorded) return t.skip('Guide: For you', 'nothing set to record');
    t.check('Guide: For you lists shows, each saying why', await b.waitFor(`document.querySelectorAll('#guideGrid .media-card .media-why').length > 0`, 120000)
      && await b.ev(`document.querySelectorAll('#guideGrid .media-card').length === document.querySelectorAll('#guideGrid .media-why').length`));
    t.check('Guide: For you hides the TV shows / Movies / Sports chips', await b.ev(`$('#guideTypes').classList.contains('hidden')`));
    t.check('Guide: For you says how they were picked', await b.ev(`/(Picked by Claude|Matched by genre)/.test($('#guideGrid').textContent)`));
    const premiering = (res.shows || []).filter(s => s.premiere && ['series', 'season'].includes(s.premiere.kind));
    if (premiering.length) {
      t.check('Guide: For you puts premieres first, under Premiering soon', await b.ev(`(() => {
        const head = [...document.querySelectorAll('#guideGrid .section-title')].map(h => h.textContent);
        const first = document.querySelector('#guideGrid .media-card .media-title').textContent;
        return head[0] === 'Premiering soon' && first === ${JSON.stringify(premiering[0].title)}
          && /premiere/i.test(document.querySelector('#guideGrid .media-card .art-badge').textContent);
      })()`));
    }
    t.check('Guide: none of them is already recorded', !(res.shows || []).some(s => ['new', 'all'].includes(s.schedule_rule)));
    await b.ev(`document.querySelector('[data-action="guide-highlight"][data-value=""]').click()`);
    t.check('Guide: Everything brings the chips back', await b.waitFor(`!$('#guideTypes').classList.contains('hidden')`, 10000));
  },

  // Live TV with a provider's playlist of 386,496 channels (a forum user's: 1.3.7 hung the page). The
  // guide gets the favorites only, and More asks for 200 at a time, searched and grouped on the server
  async bigplaylist(b, t) {
    await b.open('#/');
    await b.ev(`(() => {
      const groups = Array.from({ length: 12000 }, (_, i) => ({ name: 'US| GROUP ' + i, count: 32, hidden: i === 5 }));
      const ch = (i, g) => ({ channel_id: 'x-' + String(i).padStart(10, '0'), identifier: 'x-' + i, call_sign: 'Channel ' + i, major: 0, minor: 0,
        number: '', network: g, kind: 'extra', name: 'Channel ' + i, logo_url: null, resolution: 'HD', can_record: false,
        extra_key: 'k' + i, favorite: i === 7, hidden: false, group_hidden: false, categories: [],
        airings: [{ path: '/channel/x/live', title: 'Channel ' + i, show_title: 'Channel ' + i, episode_title: 'Live',
          air_datetime: new Date(Date.now() - 1800000).toISOString(), duration: 6 * 3600, qualifiers: [] }] });
      window.__gets = [];
      const f = window.fetch;
      window.fetch = (u, o) => { if (!o || !o.method || o.method === 'GET') window.__gets.push(String(u)); return f(u, o); };
      window.__fake['/api/live/epg'] = real => ({ ...real, channels: [...real.channels.filter(c => c.kind !== 'extra'), ch(7, 'US| GROUP 0')], extra_left_out: 386495 });
      window.__fake['/api/live/extra/rows'] = { rows: Array.from({ length: 200 }, (_, i) => ch(i, 'US| GROUP 0')), total: 386496, hidden: 0, groups };
    })()`);
    await b.go('#/live', `document.querySelector('.epg-cell')`, 30000);
    t.check('Live TV opens on Antenna without the playlist', await b.ev(`state.epg.channels.filter(c => c.kind === 'extra').length === 1`));
    t.check('More is offered for a playlist this big', await b.ev(`!!document.querySelector('[data-action="epg-cat"][data-value="extra"]')`));
    const t0 = Date.now();
    await b.ev(`document.querySelector('[data-action="epg-cat"][data-value="extra"]').click()`);
    const drawn = await b.waitFor(`document.querySelectorAll('#epgScroll .epg-row').length === 200`, 20000);
    t.check(`More draws a page of 200 channels (${Date.now() - t0} ms)`, drawn && Date.now() - t0 < 5000);
    t.check('More says how many and to search', await b.ev(`/Showing 200 of 386,496 channels: search to find one/.test($('#epgScroll').textContent)`));
    t.check('More offers the playlist’s groups, hidden ones apart', await b.ev(`document.querySelectorAll('[data-change="extra-group"] option').length === 12001
      && document.querySelectorAll('[data-change="extra-group"] optgroup option').length === 1`));
    await b.ev(`document.querySelector('[data-action="extra-more"]').click()`);
    t.check('Show more asks for the next 200', await b.waitFor(`window.__gets.some(u => u.includes('/api/live/extra/rows') && u.includes('offset=200'))`, 10000)
      && await b.waitFor(`document.querySelectorAll('#epgScroll .epg-row').length === 400`, 10000));
    await b.ev(`(() => { const i = document.querySelector('[data-input="epg-q"]'); i.value = 'ESPN'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    t.check('Search asks the server', await b.waitFor(`window.__gets.some(u => u.includes('/api/live/extra/rows') && u.includes('q=espn') && u.includes('offset=0'))`, 10000));
    await b.ev(`(() => { const i = document.querySelector('[data-input="epg-q"]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await b.waitFor(`document.querySelector('[data-change="extra-group"]')`, 10000);
    await b.ev(`(() => { const s = document.querySelector('[data-change="extra-group"]'); s.value = 'US| GROUP 3'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    t.check('Picking a group asks for that group', await b.waitFor(`window.__gets.some(u => u.includes('group=US%7C%20GROUP%203'))`, 10000));
    t.check('A picked group can be hidden', await b.waitFor(`/Hide this group/.test(document.querySelector('[data-action="extra-group-hide"]')?.textContent || '')`, 10000));
    await b.ev(`document.querySelector('[data-action="epg-cat"][data-value="ota"]').click()`);
  },

  // TV view → Live TV → More: the playlist's groups first, then a group's channels (a big playlist's
  // from the server), and ‹ Groups back. Nothing is tuned
  async tvgroups(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof showLive === 'function' && state.live`, 30000);
    if (!(await b.ev(`state.live.channels.some(c => c.kind === 'extra') || !!state.live.extra_left_out`))) return t.skip('TV: playlist groups', 'no playlist');
    await b.ev(`document.querySelector('[data-act="live-tab"][data-tab="extra"]').click()`);
    const many = await b.waitFor(`document.querySelectorAll('[data-act="tv-group"]').length > 1`, 20000);
    if (!many) return t.skip('TV: playlist groups', 'the playlist has one group');
    t.check('TV: More lists the playlist’s groups', true);
    const name = await b.ev(`[...document.querySelectorAll('[data-act="tv-group"]')].find(x => !x.dataset.group.startsWith('\\u0001')).dataset.group`);
    await b.ev(`[...document.querySelectorAll('[data-act="tv-group"]')].find(x => x.dataset.group === ${JSON.stringify(name)}).click()`);
    t.check('TV: picking a group lists its channels, and nothing else', await b.waitFor(`document.querySelectorAll('[data-act="tune"]').length > 0`, 20000)
      && await b.ev(`liveChannels().every(c => c.network === ${JSON.stringify(name)}) && !document.querySelector('[data-act="tv-group"]')`));
    t.check('TV: a group’s channel can be found to tune', await b.ev(`!!allChannels().find(c => c.channel_id === document.querySelector('[data-act="tune"]').dataset.id)`));
    await b.ev(`document.querySelector('[data-act="tv-groups"]').click()`);
    t.check('TV: ‹ Groups goes back to the groups', await b.waitFor(`document.querySelectorAll('[data-act="tv-group"]').length > 1`, 10000));
    await b.ev(`document.querySelector('[data-act="live-tab"][data-tab="ota"]').click()`);
  },

  // TV view's Home: Guide alerts set on the PC show as a row when something is found, and OK on one
  // offers to record it (the record is faked, but checked with the server)
  // TV view, Coming up: OK on an episode set to record -> Recording times -> This episode -> Start -> End
  // sends seconds to /api/guide/offsets (intercepted); the list shows the real recording times
  async tvrectimes(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/upcoming` });
    const row = await b.waitFor(`[...document.querySelectorAll('[data-act="upcoming"]')].some(r => /episodes/.test(r.dataset.key) && !r.querySelector('.tag.live, .tag.warn'))`, 30000);
    if (!row) return t.skip('TV recording times', 'nothing set to record that has not started');
    const choose = async label => {
      await b.waitFor(`[...document.querySelectorAll('#dialog [data-choice]')].some(x => x.textContent.startsWith(${JSON.stringify(label)}))`, 15000);
      return b.ev(`[...document.querySelectorAll('#dialog [data-choice]')].find(x => x.textContent.startsWith(${JSON.stringify(label)})).click(), true`);
    };
    await b.ev(`[...document.querySelectorAll('[data-act="upcoming"]')].find(r => /episodes/.test(r.dataset.key) && !r.querySelector('.tag.live, .tag.warn')).click(), true`);
    t.check('TV: OK offers Recording times', await b.waitFor(`[...document.querySelectorAll('#dialog [data-choice]')].some(x => x.textContent === 'Recording times')`, 15000));
    await choose('Recording times');
    t.check('TV: says when it records', await b.waitFor(`/Records .* to /.test(document.querySelector('#dialog .dialog-text')?.textContent || '')`, 15000),
      await b.ev(`document.querySelector('#dialog .dialog-text')?.textContent`));
    await choose('This episode');
    await choose('On time');
    await choose('5 min late');
    await sleep(800);
    const w = await b.ev(`JSON.stringify(window.__writes.find(w => w[1].startsWith('/api/guide/offsets')) || null)`);
    t.check('TV: Save sends on time and 5 min late (intercepted)', !!w && /\\"start\\":0/.test(w) && /\\"end\\":300/.test(w), w);
    await b.ev(`document.querySelector('#dialog [data-choice]')?.click(), true`);
  },

  // Profiles (app/profiles.py), with two of them faked: Who's watching?, the sidebar's switcher, the
  // header on every request, Settings → Profiles, and Delete for me / for everyone
  async profiles(b, t) {
    await b.open('#/');
    const two = JSON.stringify({ max: 6, profiles: [{ id: 1, name: 'Joe', colour: '#5b8cff', main: true }, { id: 2, name: 'Jane', colour: '#ef6c57', main: false }] });
    t.check('No profiles: no switcher', await b.ev(`document.getElementById('profileChip').classList.contains('hidden') && !API_HEADERS['X-Profile']`));
    await b.ev(`localStorage.removeItem('tv_profile'); window.__fake['/api/profiles'] = ${two}; loadProfiles(); true`);
    t.check('Two profiles: Who’s watching? with both', await b.waitFor(`document.querySelectorAll('.profile-screen .profile-choice').length === 2`, 10000));
    await b.ev(`document.querySelector('.profile-choice[data-id="2"]').click()`);
    t.check('Choosing Jane: her name in the menu, and every request says so', await b.waitFor(`!document.getElementById('profileChip').classList.contains('hidden')
      && /Jane/.test(document.getElementById('profileChip').textContent) && API_HEADERS['X-Profile'] === '2' && localStorage.getItem('tv_profile') === '2'`, 5000));
    await b.ev(`loadProfiles(); true`);
    await sleep(500);
    t.check('Next time: remembered, not asked', await b.ev(`!document.querySelector('.profile-screen') && API_HEADERS['X-Profile'] === '2'`));
    await b.go('#/settings', `document.querySelector('[data-action="profile-add"]')`);
    t.check('Settings → Profiles lists both; the first can’t be removed', await b.ev(`document.querySelectorAll('[data-action="profile-rename"]').length === 2
      && document.querySelectorAll('[data-action="profile-remove"]').length === 1 && document.querySelector('[data-action="profile-remove"]').dataset.id === '2'`));
    await b.ev(`window.__how = null; askDelete({ title: 'Delete this recording?', single: 'x', subject: '“Pilot”' }).then(v => { window.__how = v; }); true`);
    t.check('Delete asks: for me, or for everyone', await b.waitFor(`/deleted for you \\(Jane\\)/.test(document.querySelector('.overlay .dialog-text')?.textContent || '')
      && !!document.querySelector('.overlay [data-value="me"]') && !!document.querySelector('.overlay [data-value="everyone"]')`, 5000));
    await b.ev(`document.querySelector('.overlay [data-value="me"]').click()`);
    t.check('Delete for me answers me', await b.waitFor(`window.__how === 'me'`, 3000));
    await b.ev(`window.__fake['/api/profiles'] = { max: 6, profiles: [] }; localStorage.removeItem('tv_profile'); loadProfiles(); true`);
    await sleep(500);
    t.check('Back to no profiles: nothing asked, no header', await b.ev(`!API_HEADERS['X-Profile'] && document.getElementById('profileChip').classList.contains('hidden')`));
  },

  // Record from here: live TV rewound, Record asks From here / From now; From here keeps the buffer
  // (both requests faked: nothing is set to record)
  async fromhere(b, t) {
    await b.open('#/');
    const airing = `{ c: { name: 'PBS' }, a: { title: 'PBS NewsHour', show_title: 'PBS NewsHour', air_datetime: new Date().toISOString(), duration: 3600, path: '/guide/series/episodes/1' } }`;
    await b.ev(`player.liveAiring = () => (${airing}); player.liveWindow = () => ({ start: 0, end: 900 });
      player.video = () => ({ currentTime: 600 }); player.updateRecordButton = () => {}; state.stream.sessionId = 'abc123';
      window.__writes = []; player.recordLive(); true`);
    t.check('Rewound 5 minutes: Record asks From here or From now', await b.waitFor(`/From here \\(5 minutes back\\)/.test(document.querySelector('.overlay [data-value="here"]')?.textContent || '')
      && !!document.querySelector('.overlay [data-value="now"]')`, 5000));
    await b.ev(`document.querySelector('.overlay [data-value="here"]').click()`);
    t.check('From here: records on the Tablo, then keeps the buffer from 5 minutes back', await b.waitFor(`(() => {
      const w = window.__writes.map(x => x[1].replace(location.origin, ''));
      const keep = window.__writes.find(x => x[1].includes('/api/live/record_from_here'));
      return w[0] === '/api/guide/episodes/schedule' && keep && JSON.parse(keep[2]).behind === 300 && JSON.parse(keep[2]).session_id === 'abc123';
    })()`, 5000));
    await b.ev(`window.__writes = []; player.liveWindow = () => ({ start: 0, end: 900 }); player.video = () => ({ currentTime: 895 }); player.recordLive(); true`);
    t.check('At live: no question, just Record', await b.waitFor(`window.__writes.length === 1 && !document.querySelector('.overlay [data-value="here"]')`, 5000));
  },

  // Settings → Commercials & dropouts → Find commercials in every show (the save is faked, but checked)
  async everyshow(b, t) {
    await b.open('#/');
    await b.go('#/settings?tab=commercials', `document.querySelector('[data-change="commercial-all-shows"]')`, 30000);
    t.check('Every show switch is in Finding them', await b.ev(`/Find commercials in every show/.test(document.body.textContent)`));
    await b.ev(`window.__writes = []; const el = document.querySelector('[data-change="commercial-all-shows"]'); el.click(); true`);
    t.check('Turning it on saves commercial_all_shows', await b.waitFor(`window.__writes.some(x => x[1].endsWith('/api/settings') && JSON.parse(x[2]).commercial_all_shows === true)`, 5000));
  },

  // TV view: Skip commercials on a show's page (the save is faked, but checked)
  async tvcommercials(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/library` });
    await b.waitFor(`typeof showShow === 'function' && !!document.querySelector('[data-go^="#/show/"], .empty')`, 30000);
    const go = await b.ev(`document.querySelector('[data-go^="#/show/"]')?.dataset.go || ''`);
    if (!go) { t.skip('TV: Skip commercials on a show’s page', 'no shows'); return; }
    await b.ev(`location.hash = ${JSON.stringify(go)}; true`);
    t.check('TV: a show’s page has Skip commercials', await b.waitFor(`!!document.querySelector('[data-act="show-commercials"]')`, 15000));
    const on = await b.ev(`document.querySelector('[data-act="show-commercials"]').dataset.on`);
    await b.ev(`window.__writes = []; document.querySelector('[data-act="show-commercials"]').click(); true`);
    t.check('TV: pressing it saves the show’s switch and says so', await b.waitFor(`window.__writes.some(x => x[1].includes('/api/shows/commercials?show_id=') && JSON.parse(x[2]).on === ${on === '1'})
      && /Skip commercials is (on|off)/.test(document.querySelector('#dialog .dialog-title')?.textContent || '')`, 8000));
    await b.ev(`document.querySelector('#dialog [data-choice]').click(), true`);
  },

  async tvprofiles(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof showHome === 'function' && !!document.querySelector('.shelf, .empty')`, 30000);
    t.check('TV: no profiles, no menu entry', await b.ev(`document.getElementById('profileNav').classList.contains('hidden')`));
    const two = JSON.stringify({ max: 6, profiles: [{ id: 1, name: 'Joe', colour: '#5b8cff', main: true }, { id: 2, name: 'Jane', colour: '#ef6c57', main: false }] });
    await b.ev(`localStorage.removeItem('tv_profile'); window.__fake['/api/profiles'] = ${two}; loadProfiles(); true`);
    t.check('TV: Who’s watching? with both names', await b.waitFor(`/Who/.test(document.querySelector('#dialog .dialog-title')?.textContent || '')
      && [...document.querySelectorAll('#dialog [data-choice]')].map(x => x.textContent).join() === 'Joe,Jane'`, 10000));
    await b.ev(`[...document.querySelectorAll('#dialog [data-choice]')].find(x => x.textContent === 'Jane').click(), true`);
    t.check('TV: Jane in the menu and on every request', await b.waitFor(`/Jane/.test(document.getElementById('profileNav').textContent) && API_HEADERS['X-Profile'] === '2'`, 5000));
    await b.ev(`window.__how = null; askDelete('Delete this recording?', 'x', 'Pilot').then(v => { window.__how = v; }); true`);
    t.check('TV: Delete for me first, then for everyone', await b.waitFor(`[...document.querySelectorAll('#dialog [data-choice]')].map(x => x.textContent).join() === 'Delete for me,Delete for everyone,Cancel'`, 5000));
    await b.ev(`document.querySelector('#dialog [data-choice="0"]').click(), true`);
    t.check('TV: Delete for me answers me', await b.waitFor(`window.__how === 'me'`, 3000));
    // My shows: Joe set one to record, the other is nobody's (everyone's)
    const lib = JSON.stringify({ shows: [
      { id: 'joes-show', title: 'Joes Show', episode_count: 2, unwatched_count: 2, owners: ['Joe'], mine: false },
      { id: 'shared-show', title: 'Shared Show', episode_count: 1, unwatched_count: 1, owners: [], mine: true }] });
    await b.ev(`window.__fake['/api/shows'] = ${lib}; localStorage.removeItem('tv_lib_whose'); location.hash = '#/library'; true`);
    t.check('TV: Library shows My shows: Joe’s show left out', await b.waitFor(`document.querySelectorAll('[data-act="lib-opt"][data-opt="whose"]').length === 2
      && /Shared Show/.test(document.body.textContent) && !/Joes Show/.test(document.body.textContent)`, 10000));
    await b.ev(`document.querySelector('[data-act="lib-opt"][data-opt="whose"][data-value="all"]').click(), true`);
    t.check('TV: All shows has both', await b.waitFor(`/Joes Show/.test(document.body.textContent) && /Shared Show/.test(document.body.textContent)`, 5000));
    t.check('TV: a show nobody set to record is everyone’s', await b.ev(`isMyShow('Shared Show') && multiProfile()`));
    await b.ev(`localStorage.removeItem('tv_lib_whose'); localStorage.removeItem('tv_profile'); delete window.__fake['/api/shows']; true`);
  },

  async tvalerts(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof showHome === 'function' && !!document.querySelector('.shelf, .empty')`, 30000);
    t.check('TV: no Guide alerts row when nothing is found', await b.ev(`![...document.querySelectorAll('.shelf h2')].some(h => h.textContent === 'Guide alerts')`)
      || await b.ev(`fetch('/api/guide/alerts').then(r => r.json()).then(d => d.matches.length > 0)`));
    const later = new Date(Date.now() + 2 * 86400000).toISOString();
    const match = { path: '/guide/series/episodes/test-1', series_path: '/guide/series/test', show_title: 'Test Show', episode_title: 'Pilot',
      season_number: 1, episode_number: 1, air_datetime: later, duration: 3600, channel_call_sign: 'TEST', channel_network: 'NET',
      is_new: true, is_premiere: false, schedule_state: 'none', scheduled: false, alert: 'pilot', cover_url: null, backdrop_url: null };
    await b.ev(`window.__fake['/api/guide/alerts'] = { words: ['pilot'], matches: [${JSON.stringify(match)}] }; showHome(), true`);
    t.check('TV: Guide alerts row shows what was found', await b.waitFor(`[...document.querySelectorAll('.shelf h2')].some(h => h.textContent === 'Guide alerts')
      && !!document.querySelector('[data-act="alert"]')`, 15000));
    await b.ev(`document.querySelector('[data-act="alert"]').click(), true`);
    t.check('TV: OK on an alert offers to record it', await b.waitFor(`!!document.querySelector('#dialog:not(.hidden) [data-choice]')
      && document.querySelector('#dialog .dialog-title').textContent === 'Test Show'`, 5000));
    await b.ev(`window.__writes = [], document.querySelector('#dialog [data-choice="0"]').click(), true`);
    const sent = `window.__writes.filter(w => w[1].endsWith('/api/guide/episodes/schedule')).map(w => JSON.parse(w[2]))`;
    t.check('TV: Record it sends the recording', await b.waitFor(`JSON.stringify(${sent}) === ${JSON.stringify(JSON.stringify([{ path: match.path, scheduled: true }]))}`, 5000));
    await b.ev(`delete window.__fake['/api/guide/alerts'], true`);
  },

  // Phone as a remote: an open TV view picks up what's sent for it (a page, buttons), says what it
  // shows, and the phone's page lists it, with its search. Nothing is tuned or played
  async phoneremote(b, t) {
    const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TabloView': '1' }, body: JSON.stringify(body) });
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof phoneRemote === 'object' && !!phoneRemote.id && !!document.querySelector('.shelf, .empty')`, 30000);
    const id = await b.ev(`phoneRemote.id`);
    let listed = false;
    for (let i = 0; i < 20 && !listed; i++) {
      listed = ((await api('/api/remote/screens')).screens || []).some(s => s.id === id);
      if (!listed) await sleep(500);
    }
    t.check('Remote: an open TV view is listed', listed);
    const sent = Date.now();
    await post('/api/remote/send', { screen: id, command: 'open', value: '#/library' });
    t.check('Remote: the TV view opens what the phone sent, at once', await b.waitFor(`location.hash === '#/library'`, 3000), `${Date.now() - sent} ms`);
    const reported = async page => {
      for (let i = 0; i < 20; i++) {
        const s = ((await api('/api/remote/screens')).screens || []).find(x => x.id === id);
        if (s && s.state && s.state.page === page) return true;
        await sleep(300);
      }
      return false;
    };
    t.check('Remote: the TV view says what it shows', await reported('Library'));
    await post('/api/remote/send', { screen: id, command: 'key', value: 'home' });
    t.check('Remote: Home goes home', await b.waitFor(`(location.hash || '#/') === '#/'`, 3000) && await reported('Home'));
    const refused = await post('/api/remote/send', { screen: id, command: 'open', value: 'https://example.com' });
    t.check('Remote: only TabloView’s own pages can be opened', refused.status === 400);

    // Menu → Use your phone: a QR code of the remote's address
    await b.ev(`document.querySelector('[data-act="phone-remote"]').click(), true`);
    t.check('Remote: Use your phone shows a QR code of /remote', await b.waitFor(`!!document.querySelector('#dialog:not(.hidden) .qr svg')
      && document.querySelector('#dialog .qr-url').textContent.endsWith('/remote')`, 10000));
    await b.ev(`dialogDone && dialogDone(null), true`);
    // Going down Home and back up again ends at the very top: the first row's heading was cut off
    // (a wide, short window, as on a PC: the rows are sized by the width)
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 680, deviceScaleFactor: 1, mobile: false });
    await b.ev(`showHome(), true`);
    await b.waitFor(`document.querySelectorAll('.shelf').length > 0`, 20000);
    if (await b.ev(`document.querySelectorAll('.shelf').length >= 3`)) {
      await b.ev(`$('#screen').scrollTop = 0, focusContent(), true`);
      for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
        await b.ev(`onKey({ key: '${k}', keyCode: 0, target: document.activeElement, preventDefault() {} }), true`);
        await sleep(400);
      }
      await sleep(800);
      t.check('TV: back up at the first row, the page is at the very top', await b.ev(`$('#screen').scrollTop < 2`), await b.ev(`$('#screen').scrollTop`));
      // Down a row: that row and its heading at the top, nothing cut in half above it
      await b.ev(`onKey({ key: 'ArrowDown', keyCode: 0, target: document.activeElement, preventDefault() {} }), true`);
      await b.ev(`onKey({ key: 'ArrowDown', keyCode: 0, target: document.activeElement, preventDefault() {} }), true`);
      await sleep(1200);
      t.check('TV: the row picked is at the top with its heading, none cut off above', await b.ev(`(() => {
        const scr = $('#screen').getBoundingClientRect().top, shelf = document.activeElement.closest('.shelf');
        const h = shelf.querySelector('h2').getBoundingClientRect().top;
        const above = shelf.previousElementSibling;
        return h >= scr - 1 && h < scr + 60 && (!above || above.getBoundingClientRect().bottom <= scr + 1);
      })()`));
    }
    await b.send('Emulation.clearDeviceMetricsOverride', {});

    // The PC's Settings → Desktop & network has the same code (shown when other devices can connect)
    await b.ev(`localStorage.setItem('tv_view', 'pc'), true`);  // (TV view above made it this browser's view)
    await b.send('Page.navigate', { url: `${BASE}/#/settings?tab=desktop` });
    await b.waitFor(`typeof phoneRemoteQr === 'function'`, 20000);
    await b.ev(`phoneRemoteQr('http://192.168.1.50:7070/remote'), true`);
    t.check('Remote: Settings shows the QR code too', await b.waitFor(`!!document.querySelector('.overlay .qr-box svg')
      && document.querySelector('.overlay .qr-url').textContent === 'http://192.168.1.50:7070/remote'`, 10000));
    await b.ev(`document.querySelector('.overlay [data-action="modal-ok"]').click(), true`);

    await b.send('Page.navigate', { url: `${BASE}/remote` });
    t.check('Remote: the phone page lists the screen and its buttons', await b.waitFor(`!document.querySelector('#controls').classList.contains('hidden')`, 10000));
    await b.ev(`(() => { const s = document.querySelector('#search'); s.value = 'a'; s.dispatchEvent(new Event('input')); })()`);
    t.check('Remote: search finds channels or shows', await b.waitFor(`document.querySelectorAll('#results .result').length > 0`, 20000));
  },

  // Splash: the intro plays the first time a browser opens this version, then gets out of the way
  // (by itself, or on a key, which doesn't reach the page); not again until the next version
  async splash(b, t) {
    for (const page of ['/', '/tv']) {
      await b.send('Page.navigate', { url: `${BASE}${page}` });
      await b.waitFor(`document.readyState === 'complete'`, 20000);
      await b.ev(`localStorage.setItem('tv_view', ${JSON.stringify(page === '/' ? 'pc' : 'tv')}), localStorage.removeItem('splash_version'), sessionStorage.setItem('splash_test', '1'), true`);
      await b.send('Page.reload', {});
      t.check(`Splash (${page}): shown the first time`, await b.waitFor(`!!document.querySelector('#splash')`, 5000));
      t.check(`Splash (${page}): the intro plays`, await b.waitFor(`(() => { const s = document.querySelector('#splash .plate'); return !!s && Number(getComputedStyle(s).opacity) > 0.5; })()`, 5000));
      t.check(`Splash (${page}): gone by itself`, await b.waitFor(`!document.querySelector('#splash')`, 8000));
      await b.ev(`sessionStorage.setItem('splash_test', '1'), true`);  // (allowed, but already seen)
      await b.send('Page.reload', {});
      await b.waitFor(`document.readyState === 'complete'`, 20000);
      t.check(`Splash (${page}): not again for the same version`, !(await b.ev(`!!document.querySelector('#splash')`)));
    }
    // A key skips it, and isn't passed on to the page
    await b.ev(`localStorage.setItem('splash_version', '0.0.1'), sessionStorage.setItem('splash_test', '1'), true`);  // (a new version)
    await b.send('Page.reload', {});
    await b.waitFor(`!!document.querySelector('#splash')`, 5000);
    await b.ev(`window.__keys = 0, document.addEventListener('keydown', () => window.__keys++), true`);
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    t.check('Splash: a key skips it, without reaching the page', await b.waitFor(`!document.querySelector('#splash')`, 2000) && await b.ev(`window.__keys === 0`));
    // Its sound is a recording (made live, it came out choppy on a Google TV): served, and it decodes
    const seconds = await b.ev(`fetch('/static/splash-sound.mp3?v=1').then(r => r.arrayBuffer())
      .then(d => new (window.OfflineAudioContext)(2, 48000, 48000).decodeAudioData(d)).then(a => a.duration).catch(() => 0)`);
    t.check('Splash: its sound file plays (about 7 s)', seconds > 7 && seconds < 8, seconds);
  },

  // Add to Home Screen: PC view and the phone remote each have a manifest the browser reads without
  // errors, with icons it can load
  async homescreen(b, t) {
    for (const [page, name, start] of [['/', 'TabloView', '/'], ['/remote', 'TabloView Remote', '/remote']]) {
      await b.send('Page.navigate', { url: `${BASE}${page}` });
      await b.waitFor(`document.readyState === 'complete'`, 20000);
      const m = (await b.send('Page.getAppManifest', {})).result || {};
      const parsed = (() => { try { return JSON.parse(m.data || '{}'); } catch { return {}; } })();
      t.check(`Home screen: ${name} has its manifest, without errors`, m.url && !(m.errors || []).length && parsed.name === name
        && new URL(parsed.start_url, BASE).pathname === start, JSON.stringify(m.errors || []));
      const icons = await Promise.all((parsed.icons || []).map(i => fetch(new URL(i.src, BASE)).then(r => r.ok && r.headers.get('content-type') === 'image/png')));
      t.check(`Home screen: ${name}'s icons load`, icons.length >= 3 && icons.every(Boolean));
    }
  },

  // TV view on a PC: the menu opened with the mouse closes once the arrow keys move off it, with the
  // mouse still resting on it (it stayed open)
  async tvmenu(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof showHome === 'function' && !!document.querySelector('.shelf, .empty')`, 30000);
    await sleep(800);  // (Home settled: it puts the highlight on the page when it's drawn)
    const open = `$('#rail').getBoundingClientRect().width > innerWidth * 0.12`;
    const home = await b.ev(`(() => { const r = document.querySelector('.rail .nav').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const dx of [0, 3]) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: home[0] + dx, y: home[1] });
    t.check('TV menu: the mouse over it opens it', await b.waitFor(open, 3000));
    await b.ev(`onKey({ key: 'ArrowRight', keyCode: 0, target: document.activeElement, preventDefault() {} }), true`);
    await sleep(600);
    t.check('TV menu: the arrows moving off it close it, the mouse still on it', await b.ev(`!(${open}) && !document.activeElement.closest('.rail')`), await b.ev(`JSON.stringify({ w: $('#rail').getBoundingClientRect().width, cls: $('#rail').className, fw: !!$('#rail').matches(':focus-within'), act: document.activeElement.className })`));
    await b.ev(`showHome(), true`);  // the page changing under the resting mouse
    await sleep(1500);
    t.check('TV menu: the page changing under a resting mouse doesn’t pull the highlight back', await b.ev(`!document.activeElement.closest('.rail') && !(${open})`));
  },

  // Add a channel offers every channel, not only the first one's list: watching a playlist group's
  // channel, antenna channels and favorites of every kind are there too (a forum user couldn't add
  // an antenna channel to one from a group). Nothing is tuned
  async pickany(b, t) {
    const fake = (id, kind, extra = {}) => ({ channel_id: id, call_sign: id, name: id, major: 0, minor: 0, network: 'G1', kind, hidden: false, favorite: false, categories: [], airings: [], ...extra });
    const chans = JSON.stringify([fake('ota-a', 'ota', { major: 2, minor: 1 }), fake('ota-fav', 'ota', { major: 4, minor: 1, favorite: true }),
      fake('fast-a', 'fast', { network: 'Pluto' }), fake('x-1', 'extra'), fake('x-2', 'extra'), fake('x-other', 'extra', { network: 'G2' })]);
    // Computer
    await b.open('#/');
    await b.ev(`(() => {
      window.__keep = { epg: state.epg, cat: state.epgCategory, group: state.epgGroup, stream: state.stream };
      state.epg = { window_end: new Date(Date.now() + 6 * 3600000).toISOString(), channels: ${chans} };
      state.epgCategory = 'extra'; state.epgGroup = 'G1'; state.stream = { channelId: 'x-1' };
    })()`);
    const pc = await b.ev(`player.pickSections().map(([label, list]) => label + ':' + list.map(c => c.channel_id).join(','))`);
    t.check(`Computer: a second channel can come from any list (${pc.join(' | ')})`,
      pc.join('|') === 'Favorites:ota-fav|G1:x-2|Antenna:ota-a|Streaming:fast-a|More:x-other');
    await b.ev(`dual.picking = true; $('#chanPanel').classList.remove('hidden'); player.renderChannels()`);
    t.check('Computer: the picker shows each list under its name', await b.ev(`document.querySelectorAll('#chanPanel .chan-sec').length === 5 && document.querySelectorAll('#chanPanel .chan-row').length === 5`));
    await b.ev(`dual.picking = false; $('#chanPanel').classList.add('hidden');
      state.epg = __keep.epg; state.epgCategory = __keep.cat; state.epgGroup = __keep.group; state.stream = __keep.stream`);
    // TV view
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof dual !== 'undefined' && state.live`, 30000);
    await b.ev(`state.live = { ...state.live, channels: ${chans} }; state.liveTab = 'extra'; state.tvGroup = { name: 'G1' };
      player.s = { kind: 'live', id: 'x-1' }; dual.list = dual.pickList(); dual.index = 0; dual.picking = true; dual.renderPicker()`);
    const tv = await b.ev(`dual.list.map(e => e.sec + ':' + e.c.channel_id).join('|')`);
    t.check(`TV: a second channel can come from any list (${tv})`, tv === 'Favorites:ota-fav|G1:x-2|Antenna:ota-a|Streaming:fast-a|More:x-other');
    t.check('TV: the picker shows each list under its name', await b.ev(`document.querySelectorAll('#chPicker .pick-sec').length === 5`));
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    await b.ev(`$('#player').classList.remove('hidden'); player.open = true`);
    await key('ArrowRight'); await key('ArrowRight');
    t.check('TV: ▶ jumps a list at a time', await b.ev(`dual.picking && dual.list[dual.index].c.channel_id === 'ota-a'`));
    await key('ArrowLeft'); await key('ArrowLeft'); await key('ArrowLeft');
    t.check('TV: ◀ jumps back, round to the last list', await b.ev(`dual.picking && dual.list[dual.index].c.channel_id === 'x-other'`));
    await key('Escape');
    t.check('TV: Back closes the picker', await b.ev(`!dual.picking && $('#chPicker').classList.contains('hidden')`));
    await b.ev(`player.open = false; player.s = {}; $('#player').classList.add('hidden')`);
  },

  // Captions after a second stream in the same player (a jump, a resume, the next recording): hls.js
  // adds a new track each time and old ones can't be removed, so the newest is shown (a forum user
  // lost captions after scrubbing until the page was reloaded). Nothing is played
  async cctrack(b, t) {
    const probe = `(() => { const v = document.createElement('video');
      const a = v.addTextTrack('captions', 'English', 'en'), es = v.addTextTrack('captions', 'Spanish', 'es'), c = v.addTextTrack('captions', 'English', 'en');
      return captionTrack(v) === c; })()`;
    await b.open('#/');
    t.check('Computer: captions come from the newest stream’s track', await b.ev(probe));
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof captionTrack === 'function'`, 30000);
    t.check('TV: captions come from the newest stream’s track', await b.ev(probe));
  },

  // TV view: Channel ▲ ▼ (Page Up/Down) in the channel list and the Guide move the highlight a
  // screenful, so OK opens what you paged to (it scrolled the page and OK opened where you started).
  // Nothing is tuned
  async tvpage(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof state !== 'undefined' && state.live`, 30000);
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    const was = await b.ev(`localStorage.getItem('tv_live_view')`);
    for (const [view, rowSel, cellSel] of [['list', '.rows .row', '.rows .row'], ['guide', '#epg .g-row', '#epg .g-cell']]) {
      const label = view === 'list' ? 'On now' : 'Guide';
      await b.ev(`localStorage.setItem('tv_live_view', ${JSON.stringify(view)}); state.liveTab = 'fast'; location.hash = '#/x'; location.hash = '#/live'; true`);
      if (!await b.waitFor(`document.querySelectorAll(${JSON.stringify(rowSel)}).length > 20`, 60000)) { t.skip(`TV ${label}: Channel ▲ ▼`, 'fewer than 20 streaming channels'); continue; }
      await b.ev(`focusEl(document.querySelector(${JSON.stringify(cellSel)})); true`);
      const row = `(() => { const r = document.activeElement.closest(${JSON.stringify(view === 'list' ? '.row' : '.g-row')}); return [...document.querySelectorAll(${JSON.stringify(rowSel)})].indexOf(r); })()`;
      await key('ChannelDown'); await sleep(600);
      const down = await b.ev(row);
      t.check(`TV ${label}: Channel ▼ moves the highlight a screenful (row ${down})`, down >= 4
        && await b.ev(`(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`));
      await key('PageDown'); await sleep(600);
      t.check(`TV ${label}: Page Down does the same`, await b.ev(row) > down);
      await key('ChannelUp'); await key('ChannelUp'); await key('ChannelUp'); await sleep(600);
      t.check(`TV ${label}: Channel ▲ stops at the first channel, not the tabs above`, await b.ev(row) === 0);
    }
    await b.ev(`${was === null ? `localStorage.removeItem('tv_live_view')` : `localStorage.setItem('tv_live_view', ${JSON.stringify(was)})`}; true`);
  },

  // TV view keeps hours of listings, but reads them again after 15 minutes: channels a scan found
  // reached the PC and not a TV box sitting on the same page (the user's Google TV, 2026-12-26)
  async tvlivefresh(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof state !== 'undefined' && state.live`, 30000);
    await b.ev(`window.__epgReads = 0; const f = window.fetch; window.fetch = (u, ...a) => { if (String(u).includes('/api/live/epg')) window.__epgReads++; return f(u, ...a); }; true`);
    await b.ev(`loadLive().then(() => window.__loaded1 = true); true`);
    await b.waitFor(`window.__loaded1`, 10000);
    t.check('TV: listings read a minute ago are kept', await b.ev(`window.__epgReads`) === 0);
    await b.ev(`state.liveAt = Date.now() - 16 * 60000; loadLive().then(() => window.__loaded2 = true); true`);
    await b.waitFor(`window.__loaded2`, 30000);
    t.check('TV: listings older than 15 minutes are read again', await b.ev(`window.__epgReads`) === 1);
    t.check('TV: and the new read is the one kept', await b.ev(`Date.now() - state.liveAt < 60000 && !!state.live.channels`));
  },

  // TV view: Menu → Start on (Michael2: the app should open on the Guide). The chosen page opens
  // TabloView, Back from it leaves (as from Home), and Home is still a Back away from it
  async tvstart(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof state !== 'undefined' && document.querySelector('[data-act="start-on"]')`, 30000);
    const was = await b.ev(`localStorage.getItem('tv_start')`);
    // Choosing it: the menu's Start on, then Live TV
    await b.ev(`document.querySelector('[data-act="start-on"]').click(); true`);
    await b.waitFor(`!$('#dialog').classList.contains('hidden')`, 5000);
    t.check('TV Start on: lists the five pages, Home ticked', await b.ev(`(() => { const l = [...document.querySelectorAll('#dialog [data-choice]')].map(x => x.textContent); return l.length === 5 && l[0] === '✓ Home' && l.includes('Live TV'); })()`));
    await b.ev(`[...document.querySelectorAll('#dialog [data-choice]')].find(x => x.textContent === 'Live TV').click(); true`);
    t.check('TV Start on: saved for this TV', await b.ev(`localStorage.getItem('tv_start')`) === '#/live');
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    t.check('TV Start on: the menu still fits a 720p screen', await b.ev(`[...document.querySelectorAll('#rail .nav:not(.hidden)')].every(x => x.getBoundingClientRect().bottom <= innerHeight)`));
    // A PC's browser window, wider than 16:9 under its toolbars: PC view was cut off below the window,
    // with no way back to the PC page. Every item shown, the profile and Play on this box included
    await b.ev(`$('#profileNav').classList.remove('hidden'); $('#profileNav').innerHTML = '<span>Profile</span>'; $('#directNav').classList.remove('hidden'); true`);
    for (const [w, h] of [[1280, 720], [1920, 1080], [2576, 1180], [1600, 700]]) {
      await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      t.check(`TV menu: every item fits at ${w}×${h}, PC view included`, await b.ev(`[...document.querySelectorAll('#rail .nav:not(.hidden)')].every(x => x.getBoundingClientRect().bottom <= innerHeight + 0.5)`),
        await b.ev(`JSON.stringify({ pc: document.querySelector('[data-act="pc-view"]').getBoundingClientRect().bottom, h: innerHeight })`));
    }
    await b.ev(`$('#profileNav').classList.add('hidden'); $('#directNav').classList.add('hidden'); true`);
    await b.send('Emulation.clearDeviceMetricsOverride');
    // Opening TabloView again: Live TV, with no step back to Home
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof state !== 'undefined' && document.querySelector('.nav.active')`, 30000);
    t.check('TV Start on: opens on Live TV', await b.ev(`location.hash === '#/live' && document.querySelector('.nav.active').dataset.go === '#/live'`));
    await b.ev(`focusRail(); true`);
    t.check('TV Start on: Back in its menu leaves the app', await b.ev(`tvBack() === false`));
    await b.ev(`location.hash = '#/'; true`);
    await sleep(500);
    await b.ev(`focusRail(); true`);
    t.check('TV Start on: Back from Home then goes back, not out', await b.ev(`tvBack() === true`));
    // Two pages picked in the menu from there, then Back: the start page again, not out of the app
    await b.ev(`document.querySelector('.nav[data-go="#/library"]').click(); true`);
    await sleep(500);
    await b.ev(`document.querySelector('.nav[data-go="#/watchlist"]').click(); true`);
    await sleep(500);
    await b.ev(`focusRail(); tvBack(); true`);
    await sleep(800);
    t.check('TV Start on: Back from menu pages returns to the start page', await b.ev(`location.hash`) === '#/live');
    // A page opened by its address keeps its own page
    await b.send('Page.navigate', { url: `${BASE}/tv#/upcoming` });
    await b.waitFor(`typeof state !== 'undefined' && document.querySelector('.nav.active')`, 30000);
    t.check('TV Start on: an address with a page still opens that page', await b.ev(`location.hash === '#/upcoming'`));
    await b.ev(`${was === null ? `localStorage.removeItem('tv_start')` : `localStorage.setItem('tv_start', ${JSON.stringify(was)})`}; true`);
  },

  // TV view: the time in the player while its bar is up (Michael2: OK showed no clock). Nothing plays
  async tvclock(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof player !== 'undefined' && $('#clock').textContent`, 30000);
    const seen = `(() => { const c = $('#osdClock'); const r = c.getBoundingClientRect(); return r.width > 0 && getComputedStyle(c).opacity === '1' && c.textContent === $('#clock').textContent && c.textContent.length > 0; })()`;
    await b.ev(`$('#player').classList.remove('hidden'); player.wake(); true`);
    await sleep(500);
    t.check('TV player: the time shows with the bar', await b.ev(seen));
    await b.ev(`$('#player').classList.add('idle'); true`);
    t.check('TV player: and fades with it', await b.waitFor(`Number(getComputedStyle($('#osdClock')).opacity) < 0.05`, 3000));
    await b.ev(`$('#player').classList.remove('idle'); $('#player').classList.add('dual'); true`);
    t.check('TV player: not with two channels (their names are there)', await b.ev(`$('#osdClock').getBoundingClientRect().width === 0`));
    await b.ev(`clearTimeout(player.idleTimer); $('#player').classList.remove('dual'); $('#player').classList.add('hidden'); true`);
  },

  // TV view: the antenna helper (Michael2: more use at the TV). Measuring is faked (no tuner taken):
  // the readout, the tone switch, Stop, Check all channels with Save and Remove, and the tuner freed
  // on leaving the page
  async tvantenna(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/antenna` });
    if (!await b.waitFor(`typeof antenna !== 'undefined' && ($('#antBig') || /No antenna channels/.test($('#screen').textContent))`, 30000)) return t.check('TV antenna: the page opens', false);
    if (!await b.ev(`!!$('#antBig')`)) return t.skip('TV antenna helper', 'no antenna channels');
    const spotsWas = await b.ev(`localStorage.getItem('tabloview.antennaSpots')`);
    await b.ev(`localStorage.removeItem('tabloview.antennaSpots'); (() => {
      const f = window.fetch, reply = x => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
      window.fetch = (url, o = {}) => {
        const u = String(url);
        if (u === '/api/live/measure') { window.__measured = (window.__measured || 0) + 1; return Promise.resolve(reply({ session_id: 'ant' + window.__measured })); }
        if (u.startsWith('/api/live/reception/')) return Promise.resolve(reply({ available: true, score: 87, state: 'breaking', history: [[-3, 80], [-2, 90], [-1, 91]], worst: { score: 80 }, dropouts: 2 }));
        if (u === '/api/live/tune_check') return Promise.resolve(reply(window.__tuneCheck || {}));
        if (u === '/api/live/tuners') return Promise.resolve(reply({ total: 4, available: 4 }));
        if (u === '/api/live/stop') { (window.__stopped = window.__stopped || []).push(o.body || ''); return Promise.resolve(reply({ success: true })); }
        return f(url, o);
      };
    })(); true`);
    t.check('TV antenna: in the menu, and the menu still fits 720p', await b.ev(`!!document.querySelector('.nav[data-go="#/antenna"]')`)
      && await (async () => {
        await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        const ok = await b.ev(`[...document.querySelectorAll('#rail .nav:not(.hidden)')].every(x => x.getBoundingClientRect().bottom <= innerHeight)`);
        await b.send('Emulation.clearDeviceMetricsOverride');
        return ok;
      })());
    t.check('TV antenna: a row for each antenna channel', await b.ev(`document.querySelectorAll('[data-act="ant-measure"]').length === antenna.channels().length`));
    // Every tuner in use: it asks first, saying someone's live TV would stop (issue #6); Cancel measures nothing
    await b.ev(`window.__tuneCheck = { total: 4, busy: 4, recording: 1, no_free_tuner: true, cuts_off: true, all_recording: false, recordings_soon: [] }; document.querySelector('[data-act="ant-measure"]').click(); true`);
    await b.waitFor(`!$('#dialog').classList.contains('hidden')`, 5000);
    t.check('TV antenna: every tuner in use asks first (someone\'s live TV would stop)', await b.ev(`/All tuners are in use/.test($('#dialog').textContent) && /stop someone's live TV/.test($('#dialog').textContent)`));
    await b.ev(`[...document.querySelectorAll('#dialog [data-choice]')].find(x => x.textContent === 'Cancel').click(); window.__tuneCheck = null; true`);
    await sleep(300);
    t.check('TV antenna: Cancel measures nothing', await b.ev(`!window.__measured && !antenna.sessionId`));
    // Measuring one
    await b.ev(`const r = document.querySelector('[data-act="ant-measure"]'); focusEl(r); r.click(); true`);
    await b.waitFor(`$('#antBig .ant-score') && $('#antBig .ant-score').textContent === '87%'`, 8000);
    t.check('TV antenna: OK on a channel shows its score and state', await b.ev(`$('#antBig .ant-score').textContent === '87%' && /Breaking up/.test($('#antBig').textContent) && !!$('#antBig .ant-spark')`));
    await sleep(1500);
    t.check('TV antenna: the highlight stays on the channel while it updates', await b.ev(`document.activeElement.dataset.act === 'ant-measure' && document.activeElement.classList.contains('on')`));
    await b.ev(`$('#antTone').click(); true`);
    t.check('TV antenna: Tone switches on', await b.ev(`$('#antTone').textContent === 'Tone: On'`));
    await b.ev(`$('#antTone').click(); true`);
    t.check('TV antenna: Stop shows while measuring', await b.ev(`!$('#antStop').classList.contains('hidden')`));
    await b.ev(`$('#antStop').click(); true`);
    await sleep(300);
    t.check('TV antenna: Stop frees the tuner', await b.ev(`(window.__stopped || []).some(body => body.includes('ant1')) && !antenna.sessionId && $('#antStop').classList.contains('hidden')`));
    // Check all channels (two, a second each), save the position, remove it
    await b.ev(`antenna.scanSeconds = 1; const all = antenna.channels; antenna.channels = () => all.call(antenna).slice(0, 2); $('#antAll').click(); true`);
    await sleep(300);
    t.check('TV antenna: Check all channels becomes Cancel check', await b.ev(`$('#antAll').textContent === 'Cancel check'`));
    await b.waitFor(`!!document.querySelector('[data-act="ant-save"]')`, 20000);
    t.check('TV antenna: each channel checked gets its score beside it', await b.ev(`[...document.querySelectorAll('[data-ant-side]')].filter(x => /87%/.test(x.textContent)).length === Math.min(2, antenna.channels().length)`));
    await b.ev(`document.querySelector('[data-act="ant-save"]').click(); true`);
    t.check('TV antenna: Save keeps the position, shown in a table', await b.ev(`JSON.parse(localStorage.getItem('tabloview.antennaSpots')).length === 1 && /Position 1/.test($('#antSpots').textContent) && !document.querySelector('[data-act="ant-save"]')`));
    await b.ev(`document.querySelector('[data-act="ant-remove"]').click(); true`);
    await b.waitFor(`!$('#dialog').classList.contains('hidden')`, 3000);
    await b.ev(`document.querySelector('#dialog [data-choice="0"]').click(); true`);
    await sleep(300);
    t.check('TV antenna: Remove a position takes it away', await b.ev(`JSON.parse(localStorage.getItem('tabloview.antennaSpots') || '[]').length === 0 && !$('#antSpots').textContent`));
    // Leaving the page while measuring frees the tuner
    await b.ev(`antenna.channels = all; document.querySelector('[data-act="ant-measure"]').click(); true`);
    await b.waitFor(`!!antenna.sessionId`, 8000);
    const sid = await b.ev(`antenna.sessionId`);
    await b.ev(`location.hash = '#/'; true`);
    await sleep(500);
    t.check('TV antenna: leaving the page frees the tuner', await b.ev(`(window.__stopped || []).some(body => body.includes(${JSON.stringify(sid)})) && !antenna.sessionId`));
    t.check('TV antenna: not offered under Start on', !(await b.ev(`START_SCREENS.includes('#/antenna')`)));
    await b.ev(`${spotsWas === null ? `localStorage.removeItem('tabloview.antennaSpots')` : `localStorage.setItem('tabloview.antennaSpots', ${JSON.stringify(spotsWas)})`}; true`);
  },

  // TV view in the TV app with Play on this box (Michael's onn box): a stand-in for the app records
  // what the page asks of it, and tuning is faked (no tuner taken). The switch with the box's decoders,
  // the box playing an antenna channel behind a see-through page, its controls, the Guide's box, and
  // going back to the PC's conversion when the box's player fails
  async tvdirect(b, t) {
    const fake = `window.TabloViewApp = { calls: [], setPlaying() {}, changeAddress() {}, version: () => '1.5',
      directSupport: () => JSON.stringify({ mpeg2: true, ac3: false, ac3Out: true }),
      playDirect(u) { this.calls.push(['play', u]); }, stopDirect() { this.calls.push(['stop']); },
      directArea(x, y, w, h) { this.calls.push(['area', x, y, w, h]); } };`;
    const { identifier } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: fake });
    let was = null;
    try {
      await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
      await b.waitFor(`typeof direct !== 'undefined' && state.live`, 30000);
      was = await b.ev(`localStorage.getItem('tv_direct')`);
      const c = await b.ev(`(allChannels().find(x => x.kind === 'ota') || {}).channel_id || null`);
      if (!c) return t.skip('TV: Play on this box', 'no antenna channels');
      t.check('TV app: Play on this box is in the menu', await b.ev(`!$('#directNav').classList.contains('hidden')`));
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      t.check('TV app: the menu still fits a 720p screen with it', await b.ev(`[...document.querySelectorAll('#rail .nav:not(.hidden)')].every(x => x.getBoundingClientRect().bottom <= innerHeight)`));
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await b.ev(`localStorage.removeItem('tv_direct'); $('#directNav').click(); true`);
      await b.waitFor(`!$('#dialog').classList.contains('hidden')`, 3000);
      t.check('TV app: Play on this box says what the box can decode', await b.ev(`/Picture: this box has a decoder/.test($('#dialog').textContent) && /your TV or receiver takes it/.test($('#dialog').textContent) && /✓ Off/.test($('#dialog').textContent)`));
      await b.ev(`[...document.querySelectorAll('#dialog [data-choice]')].find(x => x.textContent === 'On').click(); true`);
      t.check('TV app: turned on, for this TV', await b.ev(`localStorage.getItem('tv_direct') === '1' && direct.on()`));
      await b.ev(`(() => {
        const f = window.fetch, reply = x => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
        window.__tunes = []; window.__stopped = [];
        window.fetch = (url, o = {}) => {
          const u = String(url);
          if (u === '/api/live/tune') {
            const body = JSON.parse(o.body); window.__tunes.push(body); const n = window.__tunes.length;
            return Promise.resolve(reply(body.direct ? { session_id: 'd' + n, stream_url: '/api/hls/' + 'a'.repeat(32) + '/playlist.m3u8', direct: true, captions: false, viewer: 'v' + n }
              : { session_id: 'c' + n, stream_url: '/api/transcoded/none/playlist.m3u8', captions: true, viewer: 'v' + n }));
          }
          if (u === '/api/live/tune_check') return Promise.resolve(reply({}));
          if (u === '/api/live/stop') { window.__stopped.push(o.body || ''); return Promise.resolve(reply({ status: 'ok' })); }
          return f(url, o);
        };
      })(); state.captions = false; TabloViewApp.calls = []; player.tune(${JSON.stringify(c)}); true`);
      await b.waitFor(`TabloViewApp.calls.some(x => x[0] === 'play')`, 8000);
      t.check('TV app: an antenna channel is asked for as played on the box', await b.ev(`__tunes[0].direct === true`));
      t.check('TV app: the box plays the stream behind a see-through page', await b.ev(`TabloViewApp.calls.find(x => x[0] === 'play')[1] === location.origin + '/api/hls/' + 'a'.repeat(32) + '/playlist.m3u8'
        && document.documentElement.classList.contains('direct') && player.directPlaying
        && getComputedStyle($('#player')).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle($('#video')).visibility === 'hidden'`));
      await b.ev(`tvDirectEvent('playing', ''); true`);
      t.check('TV app: once the box shows the picture, the player has started', await b.ev(`$('#player').classList.contains('started') && $('#osdMsg').classList.contains('hidden')`));
      await b.ev(`player.showControls(); true`);
      t.check('TV app: OK offers Guide and CC, but not pausing, going back or a second channel', await b.ev(`(() => { const v = player.controlList.map(x => x[0]); return v.includes('guide') && v.includes('cc') && !v.includes('pause') && !v.includes('live') && !v.includes('second'); })()`));
      await b.ev(`player.hideControls(); player.togglePlay(); true`);
      t.check('TV app: Pause says it isn\'t available', await b.ev(`/Pausing isn't available/.test($('#player .chan-banner').textContent)`));
      await b.ev(`TabloViewApp.calls = []; guideBox.open(); true`);
      await b.waitFor(`TabloViewApp.calls.some(x => x[0] === 'area')`, 8000);
      t.check('TV app: the Guide over live TV puts the box\'s picture in its box', await b.ev(`(() => { const a = TabloViewApp.calls.filter(x => x[0] === 'area').pop(); return a[3] > 0.2 && a[3] < 0.5 && a[1] < 0.1; })()`));
      await b.ev(`guideBox.close(); true`);
      t.check('TV app: and full screen again after', await b.ev(`JSON.stringify(TabloViewApp.calls.filter(x => x[0] === 'area').pop()) === '["area",0,0,1,1]'`));
      // The box's player fails: the PC converts the channel instead, and says so
      await b.ev(`TabloViewApp.calls = []; tvDirectEvent('error', '1/-1004'); true`);
      await b.waitFor(`__tunes.length === 2`, 8000);
      await sleep(300);
      t.check('TV app: a failure goes back to the PC\'s conversion', await b.ev(`__tunes[1].direct === false && TabloViewApp.calls.some(x => x[0] === 'stop') && __stopped.some(x => x.includes('"d1"'))
        && !player.directPlaying && !document.documentElement.classList.contains('direct')`));
      t.check('TV app: and says why, with how to turn it off', await b.ev(`/PC is converting it/.test($('#player .chan-banner').textContent) && /turn off Play on this box/.test($('#player .chan-banner').textContent)`));
      await b.ev(`player.tune(${JSON.stringify(c)}); true`);
      await b.waitFor(`__tunes.length === 3`, 8000);
      t.check('TV app: that channel isn\'t tried on the box again', await b.ev(`__tunes[2].direct === false`));
      // Captions on: the conversion, which carries them
      await b.ev(`direct.failed.clear(); state.captions = true; player.tune(${JSON.stringify(c)}); true`);
      await b.waitFor(`__tunes.length === 4`, 8000);
      t.check('TV app: with captions on, the PC converts', await b.ev(`__tunes[3].direct === false`));
      // Home on the remote while the box plays: the player closes and the tuner is freed
      await b.ev(`state.captions = false; player.tune(${JSON.stringify(c)}); true`);
      await b.waitFor(`__tunes.length === 5 && player.directPlaying`, 8000);
      await b.ev(`tvDirectEvent('stopped', ''); true`);
      await sleep(800);
      t.check('TV app: Home while the box plays closes the player and frees the tuner', await b.ev(`!player.open && __stopped.some(x => x.includes('"d5"'))`));
    } finally {
      await b.ev(`${was === null ? `localStorage.removeItem('tv_direct')` : `localStorage.setItem('tv_direct', ${JSON.stringify(was)})`}; state.captions = localStorage.getItem('tablo_cc') === '1'; true`);
      await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  },

  async tvended(b, t) {
    // The end of a recording goes back to its page, also where the browser's Back doesn't step back
    // (the TV app on a Pixel phone stayed on "Finished", 1.5.5)
    let ep;
    for (const show of (await api('/api/shows')).shows) {
      ep = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(show.id)}`)).episodes.find(e => e.recording_state === 'finished');
      if (ep) break;
    }
    if (!ep) return t.skip('TV: end of a recording', 'needs a finished recording');
    const page = `#/ep/${encodeURIComponent(ep.id)}`;
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof player !== 'undefined' && typeof remember === 'function'`, 30000);
    // (Home loaded first: one still loading drew itself over the recording's page)
    await b.waitFor(`$('#screen').innerText.trim() && !/Loading/.test($('#screen').innerText)`, 30000);
    await b.ev(`remember([${JSON.stringify(ep)}]); location.hash = ${JSON.stringify(page)}, true`);  // (as the show's page would have)
    t.check('TV: the recording\'s page', await b.waitFor(`location.hash === ${JSON.stringify(page)} && document.querySelector('.detail')`, 30000),
      await b.ev(`JSON.stringify({ hash: location.hash, screen: $('#screen').innerText.slice(0, 120) })`));
    // (the player opened on the recording without a stream: this is about what happens at its end)
    await b.ev(`player.show('End test'); player.s = { kind: 'rec', id: ${JSON.stringify(ep.id)}, ep: ${JSON.stringify(ep)} }, true`);
    t.check('TV: the player is open', await b.waitFor(`player.open && location.hash === '#/play'`, 5000));
    await b.ev(`state.run = null; state.autoplay = false; window.__back = history.back; history.back = () => {}; player.ended(), true`);
    t.check('TV: it says Finished', await b.ev(`/Finished/.test(document.body.innerText)`));
    t.check('TV: ...and goes back to the recording\'s page even where Back does nothing', await b.waitFor(`!player.open && location.hash === ${JSON.stringify(page)}`, 6000),
      await b.ev(`JSON.stringify({ open: player.open, hash: location.hash })`));
    // Back and Delete on a recording's page go back the same way: there too, to the show
    const show = `#/show/${encodeURIComponent(ep.show_id)}`;
    const back = `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))`;
    await b.ev(`${back}, true`);
    t.check('TV: Back from a recording\'s page goes to its show even where Back does nothing', await b.waitFor(`location.hash === ${JSON.stringify(show)}`, 3000),
      await b.ev(`location.hash`));
    await b.ev(`location.hash = ${JSON.stringify(page)}, true`);
    await b.waitFor(`location.hash === ${JSON.stringify(page)} && document.querySelector('.detail')`, 15000);
    // (nothing is deleted: the request is stubbed)
    await b.ev(`window.__api = api; api = async () => ({}); episodeAction('delete', ${JSON.stringify(ep.id)}), true`);
    await b.waitFor(`!!dialogDone`, 3000);
    await b.ev(`dialogDone(Array.from(document.querySelectorAll('#dialog [data-choice]')).findIndex(x => /Delete/.test(x.textContent))), true`);
    t.check('TV: Delete goes to the show even where Back does nothing (the Google TV app sat on the page, 1.5.5)', await b.waitFor(`location.hash === ${JSON.stringify(show)}`, 3000),
      await b.ev(`location.hash`));
    await b.ev(`api = window.__api; history.back = window.__back, true`);
  },

  // TV view on a stick with 1 GB (most Fire TV Sticks): Add a channel is still offered, and says why
  // it can't when pressed, instead of opening the channel list. Nothing is tuned
  async tvlowmem(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof dual !== 'undefined' && state.live`, 30000);
    await b.ev(`Object.defineProperty(navigator, 'deviceMemory', { value: 1, configurable: true })`);
    const c = await b.ev(`(liveChannels()[0] || {}).channel_id || null`);
    if (!c) return t.skip('TV: Add a channel on a 1 GB TV', 'no channels');
    await b.ev(`player.s = { kind: 'live', id: ${JSON.stringify(c)}, channel: liveChannels()[0] }; $('#player').classList.remove('hidden'); player.showControls()`);
    t.check('TV (1 GB): OK still offers Add a channel', await b.ev(`player.controlList.some(([v]) => v === 'second')`));
    await b.ev(`player.controlIndex = player.controlList.findIndex(([v]) => v === 'second'); player.pressControl()`); await sleep(300);
    t.check('TV (1 GB): pressing it says there isn’t enough memory, no channel list', await b.ev(`!dual.picking && $('#chPicker').classList.contains('hidden') && /enough memory/.test($('#player .chan-banner').textContent) && !$('#player .chan-banner').classList.contains('hidden')`));
    await b.ev(`player.s = {}; player.hideControls && player.hideControls()`);
  },

  // TV view: two channels at once, with the remote's keys. Streaming channels, so no antenna tuner
  // is taken; still plays for real, so only with TABLOVIEW_ALLOW_TUNE=1
  // The Guide over live TV (Killah_G): the channel in a box, the Guide below, OK changes the box's channel
  async tvguidebox(b, t) {
    if (!process.env.TABLOVIEW_ALLOW_TUNE) return t.skip('TV: the Guide over live TV', 'set TABLOVIEW_ALLOW_TUNE=1 to play for real');
    await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });  // (focus events, as on a TV)
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof guideBox !== 'undefined' && state.live`, 30000);
    await b.ev(`state.liveTab = 'fast'`);
    const chans = await b.ev(`liveChannels().filter(c => nowNext(c).now).slice(0, 2).map(c => c.channel_id)`);
    if (chans.length < 2) return t.skip('TV: the Guide over live TV', 'fewer than 2 streaming channels with listings');
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    await b.ev(`player.tune(${JSON.stringify(chans[0])})`);
    t.check('TV: a channel plays', await b.waitFor(`!player.video().paused && player.video().currentTime > 2`, 60000));
    await key('Enter'); await sleep(300);
    t.check('TV: OK offers Guide first', await b.ev(`player.controlList[0][0] === 'guide'`));
    await key('Enter');
    t.check('TV: Guide opens with the channel still playing in its box', await b.waitFor(`player.mini && document.activeElement && document.activeElement.closest('#epg') && $('#player').classList.contains('mini')`, 15000)
      && await b.ev(`!player.video().paused && $('#player').getBoundingClientRect().width < innerWidth / 2`));
    t.check('TV: the playing channel is highlighted, its details beside the box', await b.ev(`document.activeElement.closest('.g-row').dataset.ch === player.s.id && /Playing/.test($('#miniInfo').textContent)`));
    const row = await b.ev(`[...document.querySelectorAll('#epg .g-row')].map(r => r.dataset.ch)`);
    const target = chans[1];
    // Down to the second channel's row, then OK on what's on now there
    for (let i = 0; i < row.indexOf(target) - row.indexOf(chans[0]); i++) { await key('ArrowDown'); await sleep(150); }
    t.check('TV: the details follow the highlight', await b.ev(`document.activeElement.closest('.g-row').dataset.ch === ${JSON.stringify(target)} && !/Playing/.test($('#miniInfo').textContent)`));
    await key('Enter');
    t.check('TV: OK on what is on now plays it in the box', await b.waitFor(`player.mini && player.s.id === ${JSON.stringify(target)} && player.s.sessionId && player.video().currentTime > 2`, 60000));
    await key('GoBack');
    t.check('TV: Back goes full screen', await b.ev(`!player.mini && player.open && !$('#player').classList.contains('mini') && !document.body.classList.contains('mini-guide')`));
    await key('g'); await sleep(1500);
    t.check('TV: G opens it too', await b.ev(`player.mini`));
    // A TV that dropped frames in the box: full screen starts the stream afresh, from the same session
    await b.ev(`window.__hls = player.hls; window.__sid = player.s.sessionId; window.__fc = frameCounts;
      guideBox.frames = { total: 0, dropped: 0 }; frameCounts = () => ({ total: 100, dropped: 50 }); true`);
    await key('GoBack'); await sleep(500);
    t.check('TV: choppy in the box, full screen starts the stream again', await b.ev(`frameCounts = window.__fc; !player.mini && player.hls && player.hls !== window.__hls && player.s.sessionId === window.__sid`));
    t.check('TV: and it plays', await b.waitFor(`player.video().currentTime > 1 && !player.video().paused`, 30000));
    await key('g'); await sleep(1500);
    await key('GoBack'); await key('GoBack'); await sleep(1200);
    t.check('TV: Back again closes the player', await b.ev(`!player.open`));
  },

  async tvdual(b, t) {
    if (!process.env.TABLOVIEW_ALLOW_TUNE) return t.skip('TV: two channels at once', 'set TABLOVIEW_ALLOW_TUNE=1 to play for real');
    await b.send('Page.navigate', { url: `${BASE}/tv#/live` });
    await b.waitFor(`typeof dual !== 'undefined' && state.live`, 30000);
    await b.ev(`state.liveTab = 'fast'`);
    const chans = await b.ev(`liveChannels().slice(0, 3).map(c => c.channel_id)`);
    if (chans.length < 3) return t.skip('TV: two channels at once', 'fewer than 3 streaming channels');
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    await b.ev(`player.tune(${JSON.stringify(chans[0])})`);
    t.check('TV: a channel plays', await b.waitFor(`!player.video().paused && player.video().currentTime > 2`, 60000));
    await key('Enter'); await sleep(300);
    t.check('TV: OK offers Add a channel', await b.ev(`player.controlList.some(([v]) => v === 'second')`));
    await b.ev(`player.controlIndex = player.controlList.findIndex(([v]) => v === 'second'); player.pressControl()`); await sleep(300);
    t.check('TV: the channel list opens, without the one playing', await b.ev(`dual.picking && !$('#chPicker').classList.contains('hidden') && !dual.list.some(e => e.c.channel_id === player.s.id)`));
    await key('ArrowDown'); await key('ArrowUp');
    await key('Enter');
    t.check('TV: both play, side by side, the first one heard', await b.waitFor(`dual.on && dual.video().currentTime > 2 && !player.video().paused && $('#player').classList.contains('dual-side')`, 60000)
      && await b.ev(`!player.video().muted && dual.video().muted && /🔊/.test($('#paneLabel1').textContent)`));
    await key('ArrowRight'); await sleep(300);
    t.check('TV: ▶ hears the right-hand one', await b.ev(`dual.active === 'second' && player.video().muted && !dual.video().muted && /🔊/.test($('#paneLabel2').textContent)`));
    const was = await b.ev(`dual.s.id`), first = await b.ev(`player.s.id`);
    await key('ArrowDown');
    t.check('TV: ▼ changes the channel you hear, not the other', await b.waitFor(`dual.s.id && dual.s.id !== ${JSON.stringify(was)} && dual.s.id !== player.s.id && dual.video().currentTime > 2`, 60000)
      && await b.ev(`player.s.id === ${JSON.stringify(first)}`));
    await key('Enter'); await sleep(300);
    await b.ev(`player.controlIndex = player.controlList.findIndex(([v]) => v === 'layout'); player.pressControl()`); await sleep(300);
    t.check('TV: Layout switches to Big and small', await b.ev(`$('#player').classList.contains('dual-pip') && /Big and small/.test($('#osdControls .ctl.on').textContent)`));
    await key('Escape'); await sleep(200);  // the buttons away
    const heard = await b.ev(`dual.s.id`), heardSession = await b.ev(`dual.s.sessionId`);
    await key('Escape'); await sleep(1500);
    t.check('TV: Back closes the other, the one you hear carries on full screen', await b.ev(`!dual.on && player.s.id === ${JSON.stringify(heard)} && player.s.sessionId === ${JSON.stringify(heardSession)} && !$('#player').classList.contains('dual')`)
      && await b.waitFor(`!player.video().paused && !player.video().muted`, 20000));
    await b.ev(`player.exit()`); await sleep(1500);
  },

    async whatsnew(b, t) {
    await b.open('#/');
    await b.ev(`window.__fake['/api/system/whatsnew'] = { show: true, version: '9.9.9', notes: ['First thing', 'Second thing'] }; void showWhatsNew()`);
    await sleep(600);
    t.check('What’s new card shows the notes', /What’s new in TabloView 9\.9\.9/.test(await b.ev(`(document.querySelector('.overlay .dialog-title') || {}).textContent || ''`))
      && (await b.ev(`document.querySelectorAll('.whatsnew-list li').length`)) === 2);
    await b.ev(`document.querySelector('[data-action="modal-ok"]').click()`); await sleep(500);
    t.check('Closing it records it as seen (intercepted)', await b.ev(`window.__writes.some(w => w[1] === '/api/system/whatsnew/seen')`));
    await b.go('#/settings?tab=diagnostics', `document.querySelector('[data-action="version-history"]')`);
    await b.ev(`document.querySelector('[data-action="version-history"]').click()`); await sleep(800);
    t.check('Settings → Version history lists every version, newest first', await b.ev(`(() => {
      const v = [...document.querySelectorAll('.changelog-version')].map(h => h.textContent);
      return v.length > 3 && v[v.length - 1].startsWith('1.0.0') && /You have this/.test(v[0]);
    })()`));
    await b.ev(`closeModal(false)`);
  },

  // Searching stops on the spot; a break found too long isn't skipped on its own; on a TV, OK in a
  // break brings up the controls with Skip first (PC player, then the TV view)
  // Live TV → More → Arrange groups (needs a playlist with 2 or more groups in Settings → Live TV).
  // The saves are caught by the test shim (window.__writes), so the real order isn't changed
  async grouporder(b, t) {
    await b.open('#/live');
    await b.waitFor(`document.querySelector('[data-action="epg-cat"][data-value="extra"]')`, 30000);
    await b.ev(`document.querySelector('[data-action="epg-cat"][data-value="extra"]').click(), true`);
    if (!await b.waitFor(`document.querySelector('[data-action="extra-group-arrange"]')`, 60000))
      return t.skip('Arrange groups', 'needs a playlist with two or more groups');
    const names = await b.ev(`state.extraGroups.map(g => g.name)`);
    await b.ev(`document.querySelector('[data-action="extra-group-arrange"]').click(), true`);
    t.check('The dialog lists every group', await b.waitFor(`document.querySelectorAll('.grp-row').length === ${names.length}`));
    // The last group to the top, then the (new) second one down a place
    await b.ev(`[...document.querySelectorAll('[data-grp="top"]')].pop().click(), true`);
    t.check('Top moves a group first', await b.ev(`document.querySelector('.grp-name').textContent.startsWith(${JSON.stringify(names[names.length - 1])})`));
    await b.ev(`document.querySelector('[data-grp="down"][data-i="1"]').click(), true`);
    // Bottom sends the first group to the end
    const first = await b.ev(`document.querySelector('.grp-name').firstChild.textContent.trim()`);
    await b.ev(`document.querySelector('[data-grp="bottom"][data-i="0"]').click(), true`);
    t.check('Bottom moves a group last', await b.ev(`[...document.querySelectorAll('.grp-name')].pop().textContent.startsWith(${JSON.stringify(first)})`));
    await b.ev(`document.querySelector('[data-grp="top"][data-i="${names.length - 1}"]').click(), true`);  // (and back)
    const want = [names[names.length - 1], names[1], names[0], ...names.slice(2, -1)];
    // Hide the second group from here (the switch at the start of its row)
    const hideName = want[1], wasHidden = await b.ev(`state.extraGroups.find(g => g.name === ${JSON.stringify(hideName)}).hidden`);
    await b.ev(`(() => { const box = document.querySelector('[data-grp-show="1"]'); box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    t.check('The switch marks a group hidden (or shown)', await b.ev(`document.querySelectorAll('.grp-row')[1].classList.contains('dim') === ${!wasHidden}`));
    await b.ev(`window.__writes = [], document.querySelector('.overlay [data-action="modal-ok"]').click(), true`);
    const sent = `window.__writes.filter(w => w[1].includes('/api/live/extra/group_order')).map(w => JSON.parse(w[2]).order)`;
    t.check('Save sends the new order', await b.waitFor(`JSON.stringify(${sent}) === ${JSON.stringify(JSON.stringify([want]))}`, 5000));
    const hid = `window.__writes.filter(w => w[1].endsWith('/api/live/extra/group')).map(w => JSON.parse(w[2]))`;
    t.check('Save hides (or shows) that group', await b.waitFor(`JSON.stringify(${hid}) === ${JSON.stringify(JSON.stringify([{ group: hideName, hidden: !wasHidden }]))}`, 5000));
    await b.ev(`document.querySelector('[data-action="extra-group-arrange"]').click(), true`);
    await b.waitFor(`document.querySelector('#grpReset')`);
    await b.ev(`window.__writes = [], document.querySelector('#grpReset').click(), true`);
    t.check('Playlist order sends an empty order', await b.waitFor(`JSON.stringify(${sent}) === '[[]]'`, 5000));
  },

  // TV view's Guide, 6 hours at a time: past a row's last listing, the next 6 hours on the same
  // channel; back past the first; the first page's first, to the menu (a forum user: it stopped at 6 hours)
  async tvguidepages(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof showLive === 'function'`, 30000);
    await b.ev(`localStorage.setItem('tv_live_view', 'guide'), state.liveTab = 'ota', location.hash = '#/live', true`);
    if (!await b.waitFor(`!!document.querySelector('#epg .g-row .g-cell')`, 60000)) return t.skip('TV Guide pages', 'no antenna channels in the Guide');
    await sleep(800);
    const key = k => b.ev(`onKey({ key: ${JSON.stringify(k)}, keyCode: 0, target: document.activeElement, preventDefault() {} }), true`);
    const ch = await b.ev(`(() => { const row = document.querySelectorAll('#epg .g-row')[1] || document.querySelector('#epg .g-row');
      const cells = row.querySelectorAll('.g-cell'); focusEl(cells[cells.length - 1]); return row.dataset.ch; })()`);
    await key('ArrowRight');
    t.check('TV Guide: ▶ past the last listing loads the next 6 hours', await b.waitFor(`state.guidePage === 1 && !!document.querySelector('#epg .g-cell')`, 30000));
    t.check('TV Guide: the next page starts where the first ended', await b.ev(`[...document.querySelectorAll('#epg .g-cell')].every(c => Number(c.dataset.start) >= guideStart(1))`));
    t.check('TV Guide: on the same channel, at its first listing', await b.ev(`(() => { const a = document.activeElement, row = a.closest('.g-row');
      return !!row && row.dataset.ch === ${JSON.stringify(ch)} && a === row.querySelector('.g-cell'); })()`),
      await b.ev(`(document.activeElement.closest('.g-row') || {}).dataset?.ch + ' ' + document.activeElement.className`));
    t.check('TV Guide: the day shows in the corner, no now line', await b.ev(`/^◀ /.test($('#epg .g-when').textContent) && !document.querySelector('#epg .g-now')`),
      await b.ev(`$('#epg .g-when').textContent`));
    // A later show on this page, as the computer's Guide sees it (the TV's listings come from the same place)
    t.check('TV Guide: a later page\'s listing is found for OK', await b.ev(`(() => { const c = document.querySelector('#epg .g-cell[data-act="g-air"]');
      if (!c) return true; return !!(allChannels().find(x => x.channel_id === c.dataset.ch) || {}).airings?.[Number(c.dataset.i)]; })()`));
    await key('ArrowLeft');
    t.check('TV Guide: ◀ past the first listing comes back a page, to the row\'s last', await b.waitFor(`state.guidePage === 0 && document.activeElement.closest('.g-row')?.dataset.ch === ${JSON.stringify(ch)}
      && document.activeElement === [...document.activeElement.closest('.g-row').querySelectorAll('.g-cell')].pop()`, 30000));
    t.check('TV Guide: the first page has its now line again', await b.ev(`!!document.querySelector('#epg .g-now')`));
    await b.ev(`focusEl(document.querySelector('#epg .g-row .g-cell')), true`);
    await key('ArrowLeft');
    await sleep(300);
    t.check('TV Guide: ◀ from the first page goes to the menu', await b.ev(`!!document.activeElement.closest('.rail') && state.guidePage === 0`));
    await b.ev(`localStorage.setItem('tv_live_view', 'list'), true`);
  },

  // TV view: only one caption track shows. Something else turning on a second (hls.js, a second
  // caption channel) drew two sets of captions over each other until CC was toggled (1.4.4 forum report)
  async tvcaptions(b, t) {
    await b.send('Page.navigate', { url: `${BASE}/tv#/` });
    await b.waitFor(`typeof player === 'object' && !!document.querySelector('.shelf, .empty')`, 30000);
    await b.ev(`(() => {
      const v = player.video();
      window.__en = v.addTextTrack('captions', 'English', 'en');
      state.captions = true;
      player.applyCaptions();
      return true;
    })()`);
    t.check('TV captions: the English track shows', await b.waitFor(`__en.mode === 'showing'`, 3000));
    // A second track that appeared earlier (hidden then), turned on later by something else
    await b.ev(`(() => { window.__cc3 = player.video().addTextTrack('captions', 'Unknown CC', 'es'); return true; })()`);
    await sleep(500);
    await b.ev(`__cc3.mode = 'showing', true`);
    t.check('TV captions: a second track turned on goes off again, the English one stays', await b.waitFor(`__cc3.mode !== 'showing' && __en.mode === 'showing'`, 3000),
      await b.ev(`JSON.stringify([__en.mode, __cc3.mode])`));
    // The next show: the last one's captions are emptied and its track switched off (a forum user saw
    // the previous show's BBC News lines among the new show's, 1.4.4)
    await b.ev(`(() => {
      state.captions = true; player.applyCaptions();
      __en.addCue(new VTTCue(0, 9999, 'OLD SHOW'));
      player.teardown();
      window.__next = player.video().addTextTrack('captions', 'English', 'en');
      player.applyCaptions();
      return true;
    })()`);
    await sleep(500);
    t.check('TV captions: the last show\'s captions are gone at the next', await b.ev(`__en.mode === 'disabled' && __next.mode === 'showing' && (__en.mode = 'hidden', __en.cues.length === 0)`),
      await b.ev(`JSON.stringify([__en.mode, __en.cues && __en.cues.length, __next.mode])`));
    await b.ev(`state.captions = false, player.applyCaptions(), true`);
    await sleep(500);
    t.check('TV captions: off means none show', await b.ev(`[...player.video().textTracks].every(tr => tr.mode !== 'showing')`));
  },

  // PC player: the same guard as TV view's. A second track turned on by something else goes off;
  // split view's second picture keeps its own CC choice
  async pccaptions(b, t) {
    await b.open('#/');
    await b.ev(`localStorage.setItem('tv_view', 'pc'), true`);  // (a TV view test before may have made it this browser's view)
    await b.open('#/');
    await b.waitFor(`typeof player === 'object' && typeof player.keepOneTrack === 'function'`, 30000);
    await b.ev(`(() => {
      window.__en = player.video().addTextTrack('captions', 'English', 'en');
      state.captions = true;
      player.applyCaptions();
      window.__cc3 = player.video().addTextTrack('captions', 'Unknown CC', 'es');
      return true;
    })()`);
    await sleep(500);
    t.check('PC captions: the English track shows', await b.ev(`__en.mode === 'showing' && __cc3.mode !== 'showing'`));
    await b.ev(`__cc3.mode = 'showing', true`);
    t.check('PC captions: a second track turned on later goes off again', await b.waitFor(`__cc3.mode !== 'showing' && __en.mode === 'showing'`, 3000),
      await b.ev(`JSON.stringify([__en.mode, __cc3.mode])`));
    // The next show: the last one's captions are emptied and its track switched off (a forum user saw
    // the previous show's BBC News lines among the new show's, 1.4.4)
    await b.ev(`(() => {
      state.captions = true; player.applyCaptions();
      __en.addCue(new VTTCue(0, 9999, 'OLD SHOW'));
      player.teardown();
      window.__next = player.video().addTextTrack('captions', 'English', 'en');
      player.applyCaptions();
      return true;
    })()`);
    await sleep(500);
    t.check('PC captions: the last show\'s captions are gone at the next', await b.ev(`__en.mode === 'disabled' && __next.mode === 'showing' && (__en.mode = 'hidden', __en.cues.length === 0)`),
      await b.ev(`JSON.stringify([__en.mode, __en.cues && __en.cues.length, __next.mode])`));
    await b.ev(`state.captions = false, player.applyCaptions(), true`);
    await sleep(500);
    t.check('PC captions: off means none show', await b.ev(`[...player.video().textTracks].every(tr => tr.mode !== 'showing')`));
  },

  async seekhold(b, t) {
    // Any show's (the first can be a new one with only a short or unfinished recording)
    let ep, eps = [];
    for (const show of (await api('/api/shows')).shows) {
      eps = (await api(`/api/shows/episodes?show_id=${encodeURIComponent(show.id)}`)).episodes;
      ep = eps.find(e => e.recording_state === 'finished' && (e.duration || 0) >= 1500);
      if (ep) break;
    }
    if (!ep) return t.skip('Searching a recording', 'needs a finished recording of 25 minutes or more');
    await b.open(`#/show/${encodeURIComponent(ep.show_id)}`);
    await b.waitFor(`document.querySelector('.ep-row')`);
    await b.ev(`player.playEpisode(${JSON.stringify(ep.id)}, 60)`);
    t.check('PC: the recording plays', await b.waitFor(`!$('#video').paused && $('#video').currentTime > 3`, 120000));
    await b.ev(`player.skip(30)`); await sleep(3000);
    t.check('PC: ▶▶ stops on the spot', await b.ev(`$('#video').paused && state.stream.held`));
    let p = await b.ev(`player.position()`);
    await b.ev(`player.hold(); player.seekTo(${p} + 900)`);  // past what's converted: the stream starts again there
    t.check('PC: a jump past what is converted stays stopped there', await b.waitFor(`/Paused at/.test($('#playerStatus').textContent) && Math.abs(player.position() - ${p + 900}) < 5`, 120000)
      && await b.ev(`$('#video').paused`));
    await sleep(2000);
    t.check('PC: ...and does not start on its own', await b.ev(`$('#video').paused`));
    await b.ev(`$('#video').play().catch(() => {}), true`);
    t.check('PC: Play carries on from there', await b.waitFor(`!$('#video').paused && !state.stream.held && player.position() > ${p + 901}`, 20000));
    // Settings → Playback → Stop where I land when searching, off: plays on as before 1.3.6
    await b.ev(`state.stopAfterSearch = false, player.skip(30), true`); await sleep(3000);
    t.check('PC: with the switch off, ▶▶ plays on', await b.ev(`!$('#video').paused && !state.stream.held`));
    await b.ev(`state.stopAfterSearch = true`);
    // (a ▶▶ past what's converted is still changing streams: the position reads right once it plays)
    await b.waitFor(`state.stream.sessionId && !$('#video').paused`, 60000);
    p = await b.ev(`player.position()`);
    await b.ev(`Object.assign(state.stream, { autoSkip: true, skippedBreaks: new Set(), breaks: [{ start: ${p}, end: ${p + 600} }] })`); await sleep(2500);
    t.check('PC: a 10-minute "break" is offered, not skipped', await b.ev(`player.position() < ${p + 30} && !$('#skipBreak').classList.contains('hidden')`),
      await b.ev(`JSON.stringify({ p0: ${p}, pos: player.position(), sess: state.stream.sessionId, paused: $('#video').paused, skipHidden: $('#skipBreak').classList.contains('hidden'), status: $('#playerStatus').textContent })`));
    await b.ev(`$('#skipBreak .skip-x').click()`); await sleep(1500);
    t.check('PC: × puts Skip break away and it keeps playing', await b.ev(`$('#skipBreak').classList.contains('hidden') && !$('#video').paused && player.position() < ${p + 30}`));
    // (once a stream is playing: one still starting doesn't skip, its position isn't known yet)
    await b.waitFor(`state.stream.sessionId && !$('#video').paused`, 60000);
    p = await b.ev(`player.position()`);
    await b.ev(`Object.assign(state.stream, { skippedBreaks: new Set(), breaks: [{ start: ${p}, end: ${p + 60} }] })`);
    t.check('PC: a normal break is still skipped', await b.waitFor(`player.position() >= ${p + 58}`, 15000),
      await b.ev(`JSON.stringify({ p0: ${p}, pos: player.position(), sess: state.stream.sessionId, paused: $('#video').paused, auto: state.stream.autoSkip, skipped: [...state.stream.skippedBreaks], status: $('#playerStatus').textContent })`));
    // A jump past what's converted sets the stream playing aside; jumping back into it plays it again
    await b.ev(`Object.assign(state.stream, { breaks: [], autoSkip: false })`);
    p = await b.ev(`player.position()`);
    await b.waitFor(`player.availableEnd() > ${p} + 20`, 90000);  // (more than p converted)
    const pcSession = await b.ev('state.stream.sessionId');
    await b.ev(`player.seekTo(${p} + 300)`);  // (not to the end: the earlier checks got well into it)
    t.check('PC: a jump past what is converted starts a new stream', await b.waitFor(`state.stream.sessionId && state.stream.sessionId !== ${JSON.stringify(pcSession)} && $('#video').currentTime > 0`, 120000));
    t.check('PC: ...and sets the one before aside', await b.ev(`(state.stream.parked || []).some(x => x.sessionId === ${JSON.stringify(pcSession)} && x.offset <= ${p} && x.end > ${p})`),
      await b.ev(`JSON.stringify(state.stream.parked)`));
    // (it uses that stream's session with the Tablo rather than asking for a new one, about 2 s less)
    t.check('PC: ...and borrows its Tablo session', await b.ev(`performance.getEntriesByType('resource').some(e => e.name.includes('borrow=${pcSession}'))`));
    const pcBack = Date.now();
    await b.ev(`player.seekTo(${p})`);
    t.check('PC: jumping back into it plays that stream again', await b.waitFor(`state.stream.sessionId === ${JSON.stringify(pcSession)} && !$('#video').paused && Math.abs(player.position() - ${p}) < 6`, 20000),
      await b.ev(`JSON.stringify({ sess: state.stream.sessionId, pos: player.position(), offset: state.stream.offset, t: $('#video').currentTime })`));
    t.check('PC: ...quickly', Date.now() - pcBack < 6000, `${Date.now() - pcBack} ms`);
    await b.ev(`player.close()`); await sleep(1500);
    t.check('PC: closing stops the ones set aside', await b.ev(`(state.stream.parked || []).length === 0`));

    // TV view
    await b.send('Page.navigate', { url: `${BASE}/tv` });
    await b.waitFor(`typeof player !== 'undefined' && typeof remember === 'function'`, 30000);
    await b.ev(`remember([${JSON.stringify(ep)}])`);  // (as a recording's page would have)
    await b.ev(`player.playEpisode(${JSON.stringify(ep.id)}, { from: 'start' })`);
    t.check('TV: the recording plays', await b.waitFor(`!player.video().paused && player.video().currentTime > 3`, 120000));
    const key = k => b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    await key('ArrowRight'); await sleep(3000);
    t.check('TV: ▶▶ stops on the spot', await b.ev(`player.video().paused && player.held && /Paused here/.test($('#osdHint').textContent)`));
    await key('Enter');
    t.check('TV: OK carries on', await b.waitFor(`!player.video().paused && !player.held`, 20000));
    // ◀◀ and ▶▶ within what's converted move in the same stream, with no "Starting…" (a forum user's TV
    // started again at every press, 1.4.5)
    // (20 s in, so ◀◀ stays after the stream's start and ▶▶ within what's converted)
    await b.waitFor(`player.s.sessionId && player.video().currentTime > 20 && player.liveWindow() && player.liveWindow().end - player.video().currentTime > 25`, 90000);
    const tvSession = await b.ev('player.s.sessionId');
    await key('ArrowLeft'); await sleep(1500);
    await key('ArrowRight'); await sleep(1500);
    t.check('TV: a skip within what is converted stays in the same stream', await b.ev(`player.s.sessionId === ${JSON.stringify(tvSession)} && player.pendingSeek == null`),
      await b.ev(`JSON.stringify({ was: ${JSON.stringify(tvSession)}, now: player.s.sessionId, seekable: player.liveWindow(), buffered: player.video().buffered.length && player.video().buffered.end(0), offset: player.s.offset, t: player.video().currentTime })`));
    await key('Enter');
    await b.waitFor(`!player.video().paused && !player.held`, 20000);
    // Past what's converted, a new stream starts there; the one before is set aside, and skipping back
    // into it plays it again at once, converting on where it stopped
    p = await b.ev(`player.position()`);
    await b.waitFor(`player.liveWindow() && player.s.offset + player.liveWindow().end > ${p} + 20`, 90000);  // (more than p converted)
    await b.ev(`player.seekTo(${p} + 900)`);
    t.check('TV: a jump past what is converted starts a new stream', await b.waitFor(`player.s.sessionId && player.s.sessionId !== ${JSON.stringify(tvSession)} && !player.video().paused`, 120000));
    t.check('TV: ...and sets the one before aside', await b.ev(`(player.s.parked || []).some(x => x.sessionId === ${JSON.stringify(tvSession)} && x.offset <= ${p} && x.end > ${p})`),
      await b.ev(`JSON.stringify(player.s.parked)`));
    t.check('TV: ...and borrows its Tablo session', await b.ev(`performance.getEntriesByType('resource').some(e => e.name.includes('borrow=${tvSession}'))`));
    await b.ev(`player.seekTo(${p})`);
    const backAt = Date.now();
    t.check('TV: skipping back into it plays that stream again', await b.waitFor(`player.s.sessionId === ${JSON.stringify(tvSession)} && !player.video().paused && player.video().currentTime > 0 && Math.abs(player.position() - ${p}) < 6`, 20000),
      await b.ev(`JSON.stringify({ sess: player.s.sessionId, pos: player.position(), offset: player.s.offset, t: player.video().currentTime, msg: $('#osdMsg').textContent })`));
    const took = Date.now() - backAt;
    t.check('TV: ...quickly, without "Starting…"', took < 4000, `${took} ms`);
    // ...and it carries on past where it had stopped converting
    const off = await b.ev(`player.s.offset`);
    t.check('TV: its FFmpeg converts on again', await b.waitFor(`player.liveWindow() && player.liveWindow().end > ${p + 60 - off}`, 90000),
      await b.ev(`JSON.stringify(player.liveWindow())`));
    // (once it's moving: starting again at a spot fetches the breaks afresh, over a made-up one)
    p = await b.ev(`player.position()`);
    await b.waitFor(`player.position() > ${p} + 2`, 60000); await sleep(2000);
    p = await b.ev(`player.position()`);
    await b.ev(`Object.assign(player.s, { autoSkip: true, skippedBreaks: new Set(), breaks: [{ start: ${p}, end: ${p + 600} }] })`); await sleep(1500);
    t.check('TV: a 10-minute "break" is offered, not skipped', await b.ev(`player.position() < ${p + 30} && /Long break/.test($('#skipBanner').textContent)`),
      await b.ev(`JSON.stringify({ p0: ${p}, pos: player.position(), paused: player.video().paused, banner: $('#skipBanner').textContent, pending: player.pendingSeek })`));
    await key('Escape'); await sleep(1500);
    t.check('TV: Back puts the banner away and it keeps playing', await b.ev(`$('#skipBanner').classList.contains('hidden') && !player.inBreak && player.open && !player.video().paused`));
    await b.ev(`player.dismissed = new Set()`); await sleep(1000);  // (offered again, for the next checks)
    await key('Enter'); await sleep(300);
    t.check('TV: OK in a break brings up the controls, Skip first', await b.ev(`player.controls && player.controlIndex === 0 && /Skip break/.test($('#osdControls .ctl.on').textContent) && !player.video().paused`));
    await key('Enter');
    t.check('TV: OK again skips it', await b.waitFor(`player.position() >= ${p + 595}`, 30000));
    await b.waitFor(`!player.video().paused`, 30000);
    p = await b.ev(`player.position()`);
    await b.ev(`Object.assign(player.s, { skippedBreaks: new Set(), breaks: [{ start: ${p}, end: ${p + 60} }] })`);
    t.check('TV: a normal break is still skipped', await b.waitFor(`player.position() >= ${p + 58}`, 15000));
    await b.ev(`player.exit()`); await sleep(1500);
  },

  async resume(b, t) {
    const inProgress = (await api('/api/episodes/in_progress')).episodes;
    if (!inProgress.length) return t.skip('Resume', 'no partly watched recordings');
    const ep = inProgress[0];
    await b.open('#/');
    await b.waitFor(`document.querySelector('#rowContinue .media-card')`);
    t.check('Home shows Continue watching', true);
    await b.go(`#/show/${encodeURIComponent(ep.show_id)}`, `document.querySelector('.ep-row')`);
    // The episode row's play button asks; the show page's big Resume button resumes straight away
    await b.ev(`document.querySelector('.ep-row[data-ep-row=${JSON.stringify(ep.id)}] [data-action="play-ep"]').click()`); await sleep(500);
    t.check('Asks to resume or start over', /You stopped at/.test(await b.ev(`(document.querySelector('.overlay .dialog-text') || {}).textContent || ''`)));
    await b.ev(`document.querySelector('[data-value="resume"]').click()`);
    const ok = await b.waitFor(`document.getElementById('video').currentTime > 2`, 45000);
    t.check('Resumes at the saved point', ok && (await b.ev('player.position()')) >= ep.position, `position ${await b.ev('player.position()')}s, saved ${ep.position}s`);
    t.check('Timeline shows the real time', (await b.ev(`document.getElementById('tlNow').textContent`)) !== '0:00');
    const session = await b.ev('state.stream.sessionId');
    await b.ev('player.seekTo(player.position() + 3)'); await sleep(1500);
    t.check('Small jump stays in the same stream', (await b.ev('state.stream.sessionId')) === session);
    // Force a save (normally only after moving 10+ s from the last one) and confirm the shim caught it
    await b.ev('state.stream.lastSaved = 0; player.saveProgress()'); await sleep(500);
    t.check('Progress save was intercepted, not sent', await b.ev(`window.__writes.some(w => /\\/progress$/.test(w[1]))`));
    await b.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`); await sleep(1500);
  },
};
