// The splash's sound (static/splash-sound.mp3), as it was made: bell chimes in a hall over a warm bass.
// It played live in the page until 2026-12-15, when a Google TV couldn't keep up (35 tones, a reverb
// and a limiter computed as the picture animates: the sound came out choppy), so it's now recorded
// once and played as a file.
//
// To change it: edit playSound below, then record it. In a page that loads this file with
// window.AudioContext replaced by an OfflineAudioContext(2, 48000 * 7.3, 48000) whose resume() and
// close() do nothing and whose state is "running", call playSound(), then startRendering(), write the
// buffer out as a 16-bit WAV and encode it:
//   ffmpeg -i splash.wav -c:a libmp3lame -b:a 160k static/splash-sound.mp3
// Its timing (sound at 0, first chime at 1.05 s) follows static/splash.js's animation.
/* eslint-disable no-unused-vars */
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
