// Splash: TabloView's intro (about 5 s) the first time a browser opens a new version of TabloView,
// in PC view and TV view, while the page loads behind it (each start of the TV app got old fast).
// Drawn in the page, so it's sharp on any screen and starts at once even on a slow TV stick: nothing
// to download. Ribbons of light sweep in from both sides and meet in a flash, the app's icon (as in
// app/icon.py, in SVG) springs in and draws itself, and the light settles into a wave under it with
// drifting sparks. Served as /splash.js with the version filled in (app/main.py). Any click or key
// skips it (the key isn't passed on to the page). Left out for people who asked their device for
// less motion. Runs at the top of <body>, so the page never shows before it.
(() => {
  // PC view's address on a browser set to TV view: it goes straight on to /tv, which shows it
  try { if (location.pathname === '/' && localStorage.getItem('tv_view') === 'tv') return; } catch { /* shown here */ }
  const VERSION = '__APP_VERSION__';
  let seen = false;
  try {
    // (splash_off: the browser tests, which don't want it over the page)
    seen = localStorage.getItem('splash_version') === VERSION || sessionStorage.getItem('splash_off') === '1';
    localStorage.setItem('splash_version', VERSION);
  } catch { /* storage off: shown each load */ }
  if (seen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Timeline (s): the light sweeps in 0–1.1 and flashes; the icon springs in 1.0, its screen draws
  // itself 1.5, the antenna 2.05, play 2.6, shine 2.75, the name 2.8–3.7, a ripple 2.95; a chime on
  // each of the icon's moments; the wave flows on; it fades at 5.2
  const LENGTH = 5200;
  const MEET = 1.1;
  const spring = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
  const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const style = document.createElement('style');
  style.textContent = `
    #splash { position: fixed; inset: 0; z-index: 2147483000; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: clamp(14px, 3.2vmin, 40px); overflow: hidden;
      background: radial-gradient(ellipse at 50% 45%, #0d1820, #070d10 70%); transition: opacity 0.45s ease; cursor: pointer;
      font-family: Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    #splash.gone { opacity: 0; pointer-events: none; }
    #splash canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
    #splash .mark { position: relative; width: clamp(96px, 22vmin, 240px); aspect-ratio: 1; }
    #splash svg { display: block; width: 100%; height: 100%; overflow: visible; }
    #splash .plate { transform-origin: 50px 50px; opacity: 0; transform: scale(0.4) rotate(-10deg);
      animation: sp-plate 0.75s ${spring} 1s forwards; filter: drop-shadow(0 6px 22px rgba(110, 100, 255, 0.55)); }
    #splash .line { fill: none; stroke: #fff; stroke-width: 6.5; stroke-linecap: round; stroke-linejoin: round; }
    #splash .screen { stroke-dasharray: 190; stroke-dashoffset: 190; animation: sp-draw 0.8s ${ease} 1.5s forwards; }
    #splash .antenna { stroke-dasharray: 42; stroke-dashoffset: 42; animation: sp-draw 0.45s ${ease} 2.05s forwards; }
    #splash .play { fill: #fff; transform-origin: 52px 57px; transform: scale(0); animation: sp-pop 0.45s ${spring} 2.6s forwards; }
    #splash .shine { transform: translateX(-140px) skewX(-20deg); animation: sp-shine 0.8s ease-in-out 2.75s forwards; }
    #splash .ripple { position: absolute; inset: 0; border-radius: 22%; border: 2px solid rgba(150, 140, 255, 0.7);
      opacity: 0; animation: sp-ripple 1.3s ease-out 2.95s forwards; }
    #splash .name { position: relative; margin: 0; font-size: clamp(30px, 7.2vmin, 80px); font-weight: 700;
      color: #fff; line-height: 1; letter-spacing: 0.32em; opacity: 0; filter: blur(10px); translate: 0 0.35em;
      text-shadow: 0 2px 16px rgba(8, 13, 16, 0.8); animation: sp-name 0.9s ${ease} 2.8s forwards; }
    #splash .name span { background: linear-gradient(180deg, #7ea3ff, #a585ff); -webkit-background-clip: text;
      background-clip: text; color: transparent; text-shadow: none; }
    @keyframes sp-plate { to { opacity: 1; transform: none; } }
    @keyframes sp-draw { to { stroke-dashoffset: 0; } }
    @keyframes sp-pop { to { transform: none; } }
    @keyframes sp-shine { to { transform: translateX(140px) skewX(-20deg); } }
    @keyframes sp-ripple { 0% { opacity: 0.9; scale: 1; } 100% { opacity: 0; scale: 1.7; } }
    @keyframes sp-name { to { opacity: 1; filter: none; translate: 0 0; letter-spacing: 0.01em; } }`;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.id = 'splash';
  el.setAttribute('aria-hidden', 'true');
  // The icon on a 100 × 100 grid (app/icon.py draw_icon: the TV's outline is drawn inside its box)
  el.innerHTML = `
    <canvas></canvas>
    <div class="mark">
      <div class="ripple"></div>
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="sp-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#5b8cff"/><stop offset="1" stop-color="#8b5bff"/>
          </linearGradient>
          <linearGradient id="sp-shine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.45"/>
            <stop offset="1" stop-color="#fff" stop-opacity="0"/>
          </linearGradient>
          <clipPath id="sp-clip"><rect width="100" height="100" rx="22"/></clipPath>
        </defs>
        <g class="plate">
          <rect width="100" height="100" rx="22" fill="url(#sp-grad)"/>
          <rect class="line screen" x="23.25" y="39.25" width="53.5" height="35.5" rx="4"/>
          <polyline class="line antenna" points="36,20 50,34 64,20"/>
          <polygon class="play" points="44,46 44,68 62,57"/>
          <g clip-path="url(#sp-clip)"><rect class="shine" x="-10" y="-20" width="40" height="140" fill="url(#sp-shine)"/></g>
        </g>
      </svg>
    </div>
    <p class="name">Tablo<span>View</span></p>`;
  document.body.prepend(el);

  // The light, on a canvas at most 1280 wide (soft glows need no more; it keeps a TV stick smooth)
  const canvas = el.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const W = Math.min(innerWidth, 1280);
  const H = Math.round(W * innerHeight / innerWidth);
  canvas.width = W;
  canvas.height = H;
  const cx = W / 2, cy = H * 0.46;
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
  const easeOut = v => 1 - Math.pow(1 - clamp01(v), 1.8);
  const color = ctx.createLinearGradient(0, 0, W, 0);
  color.addColorStop(0, '#3fd0ff');
  color.addColorStop(0.5, '#8a6bff');
  color.addColorStop(1, '#3fd0ff');
  // Ribbons: from the left (dir 1) or right (-1), starting at height y0 (share of the screen)
  const ribbons = [
    { dir: 1, y0: 0.12, amp: 0.10, freq: 2.3, lines: 9, phase: 0 },
    { dir: 1, y0: 0.78, amp: 0.07, freq: 3.1, lines: 7, phase: 1.7 },
    { dir: -1, y0: 0.88, amp: 0.10, freq: 2.0, lines: 9, phase: 0.9 },
    { dir: -1, y0: 0.22, amp: 0.06, freq: 2.8, lines: 7, phase: 2.6 },
  ];
  const sparks = Array.from({ length: 70 }, () => ({
    x: Math.random() * W, y: H * (0.35 + Math.random() * 0.6), r: 0.6 + Math.random() * 1.8,
    vy: 6 + Math.random() * 18, vx: (Math.random() - 0.5) * 10, tw: Math.random() * 6, born: 0.8 + Math.random() * 1.4,
  }));

  const stroke = (pts, alpha) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.globalAlpha = alpha * 0.14;
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };
  const draw = t => {
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    // The sweep: each ribbon runs from its side to the middle; u is 0 at the side, 1 in the middle
    const head = easeOut(t / MEET);
    const sweep = 1 - smooth((t - MEET) / 0.5);
    if (sweep > 0) {
      for (const rb of ribbons) {
        const tail = Math.max(0, head - 0.75);
        for (let l = 0; l < rb.lines; l++) {
          const pts = [];
          for (let s = 0; s <= 60; s++) {
            const u = tail + (head - tail) * s / 60;
            const x = rb.dir > 0 ? u * cx : W - u * cx;
            const spread = (1 - u) * (1 - u);
            const y = cy + (rb.y0 * H - cy) * spread
              + Math.sin(u * rb.freq * 6.28 + rb.phase + l * 0.22 + t * 3) * rb.amp * H * spread
              + (l - rb.lines / 2) * 3 * (1 - u);
            pts.push([x, y]);
          }
          stroke(pts, 0.55 * sweep);
        }
      }
    }
    // The flash where they meet
    const flash = t < MEET ? smooth((t - MEET + 0.15) / 0.15) : Math.exp(-(t - MEET) * 3.2);
    if (flash > 0.01) {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, H * 0.55);
      g.addColorStop(0, `rgba(190, 180, 255, ${0.8 * flash})`);
      g.addColorStop(0.35, `rgba(90, 140, 255, ${0.28 * flash})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // The wave under the logo
    const wave = smooth((t - MEET + 0.1) / 0.9);
    if (wave > 0) {
      const base = H * 0.76;
      for (let l = 0; l < 14; l++) {
        const pts = [];
        for (let s = 0; s <= 80; s++) {
          const x = W * s / 80;
          const k = x / W;
          const y = base + Math.sin(k * 7 + t * 1.3 + l * 0.18) * H * 0.045
            + Math.sin(k * 3.1 - t * 0.8 + l * 0.07) * H * 0.06 + (l - 7) * 3;
          pts.push([x, y]);
        }
        stroke(pts, 0.5 * wave * (1 - Math.abs(l - 7) / 9));
      }
    }
    // Sparks drifting up
    ctx.fillStyle = '#bcd4ff';
    for (const p of sparks) {
      const age = t - p.born;
      if (age < 0) continue;
      const a = Math.min(1, age * 2) * (0.35 + 0.35 * Math.sin(t * 5 + p.tw));
      ctx.globalAlpha = Math.max(0, a);
      ctx.beginPath();
      ctx.arc(p.x + p.vx * age, p.y - p.vy * age, p.r, 0, 6.29);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  let done = false;
  const sound = playSound();  // (first: it takes a moment to set up, and then both start together)
  const start = performance.now();
  const frame = now => {
    if (done) return;
    draw((now - start) / 1000);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const finish = (skipped = true) => {
    if (done) return;
    done = true;
    sound.stop(skipped);
    document.removeEventListener('keydown', onKey, true);
    el.classList.add('gone');
    setTimeout(() => el.remove(), 500);
  };
  const onKey = e => { e.preventDefault(); e.stopPropagation(); finish(); };
  document.addEventListener('keydown', onKey, true);
  el.addEventListener('click', () => finish());
  setTimeout(() => finish(false), LENGTH);

  // The sound, made here (no file), as software starts up: bell chimes rising with the icon (as it
  // lands, as its screen and antenna draw, and with the play button), ringing on in a concert hall,
  // over a warm bass that swells in under them and a soft chord with the name. Browsers often keep a page that has just opened quiet until it's clicked (the TV app lets
  // it play): then it's silent, rather than starting late.
  function playSound() {
    const quiet = { stop() {} };
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return quiet;
    let ac;
    try { ac = new Ctx(); } catch { return quiet; }
    const t0 = ac.currentTime + 0.05;
    const panned = (node, pan) => {
      if (!ac.createStereoPanner) return node;
      const p = ac.createStereoPanner();
      p.pan.value = pan;
      node.connect(p);
      return p;
    };
    const out = ac.createGain();
    out.gain.value = 0.3;
    const limit = ac.createDynamicsCompressor();
    // (the limiter only for safety: it stays out of the way, as squeezing the sound makes it rasp)
    limit.threshold.value = -2;
    limit.ratio.value = 4;
    limit.knee.value = 0;
    const mellow = ac.createBiquadFilter();
    mellow.type = 'lowpass';
    mellow.frequency.value = 6000;
    const master = ac.createGain();
    out.connect(limit).connect(mellow).connect(master).connect(ac.destination);

    // A concert hall: a reverb made from noise, each ear its own, starting a moment after the sound
    // (the hall's far walls), fading smoothly over about 3.5 s and growing darker as it fades
    const room = ac.createConvolver();
    const rate = ac.sampleRate;
    const tail = ac.createBuffer(2, rate * 3.8, rate);
    const gap = Math.round(rate * 0.035);
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c);
      let soft = 0;
      for (let i = gap; i < d.length; i++) {
        const t = (i - gap) / rate;
        const dark = Math.min(0.985, 0.75 + t * 0.2);  // (smooth from the start, the highs fading first)
        soft = soft * dark + (Math.random() * 2 - 1) * (1 - dark);
        d[i] = soft * Math.exp(-t / 0.55) * (1 + t * 1.2);
      }
    }
    room.normalize = true;
    room.buffer = tail;
    const roomLevel = ac.createGain();
    roomLevel.gain.value = 0.55;
    const warm = ac.createBiquadFilter();
    warm.type = 'lowpass';
    warm.frequency.value = 3000;
    room.connect(warm).connect(roomLevel).connect(limit);

    // A big bell (as tubular bells): its note with a hum an octave under it and a few soft overtones
    // (one a little out of tune: the bell's ring), each ringing on for seconds, the high ones less
    // long; doubled a hair out of tune for a slow shimmer (no harsh high overtones: they rasp)
    const bell = (when, freq, level, pan) => {
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(level, when + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 4.5);
      const to = panned(g, pan);
      to.connect(out);
      to.connect(room);
      const partials = [[0.5, 0.35, 4.5, 0], [1, 1, 4.5, 0], [1, 0.4, 4.5, 2], [2, 0.3, 3.2, 0], [2.76, 0.08, 2, 0], [3, 0.08, 1.8, 0]];
      for (const [ratio, share, fade, cents] of partials) {
        const o = ac.createOscillator();
        o.type = 'sine';
        o.frequency.value = freq * ratio;
        o.detune.value = cents;
        const og = ac.createGain();
        og.gain.setValueAtTime(share, when);
        og.gain.exponentialRampToValueAtTime(0.0001, when + fade);
        o.connect(og).connect(g);
        o.start(when);
        o.stop(when + fade + 0.05);
      }
    };
    // A major rising (A, C#, E, high A), an octave lower than a chime, on the icon's moments
    bell(t0 + 1.0, 220, 0.24, -0.55);
    bell(t0 + 1.5, 277.2, 0.22, 0.5);
    bell(t0 + 2.05, 329.6, 0.22, -0.35);
    bell(t0 + 2.6, 440, 0.25, 0.35);

    // The bass: a warm low A that swells in under the chimes, fullest with the last one, then fades;
    // with its octave and a little of the one above, which small speakers can play
    const bass = ac.createGain();
    bass.gain.setValueAtTime(0.0001, t0 + 0.9);
    bass.gain.exponentialRampToValueAtTime(0.7, t0 + 1.6);
    bass.gain.exponentialRampToValueAtTime(1.25, t0 + 2.7);
    bass.gain.setTargetAtTime(0.0001, t0 + 3.3, 0.7);
    bass.connect(out);  // (dry: a steady tone through the noise-made hall comes out grainy, a rasp)
    for (const [f, share] of [[55, 1], [110, 0.35], [165, 0.08]]) {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const og = ac.createGain();
      og.gain.value = share;
      o.connect(og).connect(bass);
      o.start(t0 + 0.9);
      o.stop(t0 + 6.5);
    }
    // The chord with the name: soft pure tones that swell in and fade
    for (const f of [220, 277.2, 329.6, 440]) {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 4;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t0 + 2.5);
      g.gain.exponentialRampToValueAtTime(0.07, t0 + 3.1);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 5.6);
      g.connect(out);  // (dry too)
      o.connect(g);
      o.start(t0 + 2.5);
      o.stop(t0 + 5.7);
    }
    const end = t0 + 7;

    // Kept quiet by the browser: don't wait for a click (that skips the splash anyway)
    if (ac.state !== 'running') {
      ac.resume().catch(() => {});
      setTimeout(() => { if (ac.state !== 'running') ac.close().catch(() => {}); }, 150);
    }
    return {
      stop(skipped) {
        // Skipped: the sound goes with the picture. At the end: the last ring dies away in the hall
        if (skipped) master.gain.setTargetAtTime(0, ac.currentTime, 0.08);
        setTimeout(() => ac.close().catch(() => {}), skipped ? 800 : Math.max(0, end - ac.currentTime) * 1000);
      },
    };
  }
})();
