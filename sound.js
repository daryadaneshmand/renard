// The water's sound, made in the browser as it plays. No recordings: noise, filtered, and moved by slow random
// walks on the audio thread, so nothing ever loops. Fish passing make the water swell where they are.
// Browsers keep a page silent until someone clicks, taps or presses a key. The first of those starts it, fading in.

// ================================================================================================
// THE WATER'S SOUND. A first try: every number here is Darya's call, by ear. Nothing appears on screen.
// m mutes and unmutes, slowly. s moves to the next preset, slowly. ?sound=0 turns sound off, ?sound=edge starts on that one.
const SOUND = {
  preset: 'edge',      // the one that plays first: under, edge or far
  volume: .8,          // everything together, 0 to 1. Her computer's own volume does the rest
  fadeIn: 8,           // seconds to come in, the first time
  muteFade: 3,         // seconds for m, both ways
  presetFade: 3,       // seconds for s to cross from one preset to the next
  awayFade: .6,        // seconds to go quiet when the tab is hidden
  backFade: 4,         // seconds to come back when it is shown again
  follow: .6,          // how much the water's own motion follows the arrow keys: 0 not at all, 1 as much as the fish. Pitch never changes
  still: { level: .5, motion: .3, fade: 10 },   // ?arrive=1: once the fish has gone and the window is still, the sound settles to this share, this slow
  fish: {              // how a fish passing reaches the sound, the same in every preset
    near: .45,         // a fish this long on screen, as a share of the window's height, swells as much as a fish can
    reach: 1.35,       // heard from this far out, against half the window's width: a fish is heard a moment before it is seen
    pan: .75,          // how far left and right it is placed, 1 is fully to one side
    pace: .03,         // a typical fish's speed, in window widths per second. Faster swells more, slower less, within half again either way
    company: .15,      // in a pair or a school, each other fish adds this share of its own swell, so a school is hardly louder than one fish
    most: 1.1,         // all fish together never swell past this
    rise: 1.6,         // seconds for a swell to come up
    fall: 2.6,         // and to die away
  },
  presets: {
    // Under the surface: what a hydrophone hears. Low and muffled, slowly heaving, now and then a deep bubble.
    under: {
      level: 1,
      bed: {
        color: 'brown',      // brown noise falls 6 dB an octave: low and dark. pink falls 3: fuller and brighter
        low: 520,            // low-pass, Hz: how muffled
        poles: 4,            // 2 is a soft slope, 4 a steep one: more muffled
        high: 60,            // high-pass, Hz: drops rumble a laptop cannot play anyway
        wander: .4,          // the low-pass wanders by about this many octaves either way
        swell: 2.5,          // the level wanders by about this many dB either way
        every: 30,           // seconds: how slowly both wander
        width: .6,           // 0 sits in the middle, 1 is all around
        flutter: .22,        // fine fast unevenness, the liquid in it. 0 is none
        flutterRate: 5,      // Hz, about
        gain: .23,           // its loudness against the other layers
      },
      lap: null,
      bubbles: { level: .1, every: 7, freq: [170, 480], chirp: .3, decay: .07, cut: 900, spread: .6 },   // every: seconds between, on average
      fish: { level: .3, freq: 240, q: .8, stroke: .3, stir: .35 },   // stroke: how much each beat of the tail moves the swell. stir: octaves the whole bed opens while fish pass
    },
    // At the edge: small waves lapping at a shore, with a little gurgle as each one draws back.
    edge: {
      level: 1,
      bed: { color: 'pink', low: 1300, poles: 2, high: 90, wander: .3, swell: 2, every: 25, width: .9, flutter: .3, flutterRate: 8, gain: .11 },
      lap: {
        level: .4,
        every: [1.6, 5],     // seconds from one lap to the next
        rise: [.4, .9],      // seconds each comes in
        fall: [1, 2.6],      // and draws back
        freq: 650,           // Hz, the middle of its sound
        q: .8,
        open: 1.2,           // octaves brighter at its height than at its ends
        spread: .7,          // how far left and right laps land
        flutter: .4, flutterRate: 11,
        gurgle: 5,           // bubbles as each draws back, on average, for the biggest lap
      },
      bubbles: { level: .12, every: 4, freq: [450, 1700], chirp: .45, decay: .022, cut: 2600, spread: .7 },
      fish: { level: .22, freq: 520, q: .8, stroke: .3, stir: .25 },
    },
    // Far: the same water from a long way off. Very soft, slow swells, nothing close.
    far: {
      level: .32,
      bed: { color: 'pink', low: 650, poles: 2, high: 60, wander: .35, swell: 3, every: 45, width: 1, flutter: .18, flutterRate: 4, gain: .2 },
      lap: { level: .35, every: [4, 10], rise: [1, 2], fall: [2.5, 4.5], freq: 420, q: .7, open: .6, spread: .9, flutter: .3, flutterRate: 6, gurgle: 0 },
      bubbles: null,
      fish: { level: .2, freq: 360, q: .7, stroke: .2, stir: .2 },
    },
  },
};
// ================================================================================================

const SLOTS = 4;   // fish groups heard at once, the loudest

// Runs on the audio thread, made into a module of its own as a Blob. Nothing here can see the page.
export function worklet() {
  const TAU = Math.PI * 2;
  let seed = (Math.random() * 4294967295) >>> 0 || 1;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const white = () => 2 * rnd() - 1;
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7320508;
  const between = r => r[0] + (r[1] - r[0]) * rnd();

  // Colored noise, endless: each sample is new.
  function noise(color) {
    let b0 = 0, b1 = 0, b2 = 0;
    if (color === 'brown') return () => { b0 = (b0 + .02 * white()) / 1.02; return b0 * 3.5; };
    return () => {
      const w = white();
      b0 = .99765 * b0 + w * .099046; b1 = .963 * b1 + w * .2965164; b2 = .57 * b2 + w * 1.0526913;
      return (b0 + b1 + b2 + w * .1848) * .25;
    };
  }
  // A state variable filter: its frequency can move every block without clicks.
  class Filter {
    constructor() { this.s1 = 0; this.s2 = 0; this.k = 1; this.a1 = 1; this.a2 = 0; this.a3 = 0; }
    set(hz, q) {
      const g = Math.tan(Math.PI * Math.min(hz, sampleRate * .45) / sampleRate);
      this.k = 1 / q; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
      return this;
    }
    run(x) {
      const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
      this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
      this.v1 = v1; return v2;
    }
    low(x) { return this.run(x); }
    band(x) { this.run(x); return this.k * this.v1; }
    high(x) { const lo = this.run(x); return x - this.k * this.v1 - lo; }
  }
  // A random walk that always drifts back: about -1 to 1, over about tau seconds, never the same twice.
  class Walk {
    constructor(tau) { this.tau = tau; this.x = gauss(); this.y = this.x; }
    step(dt) {
      const e = Math.exp(-dt / this.tau);
      this.x = this.x * e + Math.sqrt(1 - e * e) * gauss();
      this.y += (this.x - this.y) * (1 - Math.exp(-4 * dt / this.tau));
      return this.y;
    }
  }
  // Fast unevenness as a gain around 1 that never goes below 0.
  const flutterOf = (w, depth, dt) => Math.exp(depth * Math.max(-2, Math.min(2, w.step(dt))) - depth * depth / 2);
  const panL = p => Math.cos((p + 1) * Math.PI / 4), panR = p => Math.sin((p + 1) * Math.PI / 4);
  // A lap comes in and draws back, both on soft curves, so it never has an edge.
  const lapEnv = v => v.t < v.rise ? Math.sin(Math.PI / 2 * v.t / v.rise) ** 2
    : v.t < v.rise + v.fall ? (.5 + .5 * Math.cos(Math.PI * (v.t - v.rise) / v.fall)) ** 1.4 : 0;

  class Water extends AudioWorkletProcessor {
    constructor(o) {
      super();
      const { preset: P, fish: F, still, follow } = o.processorOptions;
      this.P = P; this.F = F; this.stillCfg = still; this.follow = follow;
      this.lv = 0; this.f0 = 0; this.f1 = 0; this.ft = 1; this.fd = 1;
      this.tempo = 1; this.tempoTo = 1; this.still = 0; this.stillTo = 0;
      const B = P.bed;
      this.bed = {
        m: noise(B.color), l: noise(B.color), r: noise(B.color),
        hl: new Filter().set(B.high, .7071), hr: new Filter().set(B.high, .7071),
        ll: [new Filter(), new Filter()], lr: [new Filter(), new Filter()],
        cut: new Walk(B.every), lvl: new Walk(B.every), side: new Walk(B.every * .6),
        fl: new Walk(1 / (TAU * B.flutterRate)), fr: new Walk(1 / (TAU * B.flutterRate)),
        gl: 0, gr: 0,
      };
      this.laps = P.lap ? Array.from({ length: 4 }, () => ({ on: false, t: 0, n: noise('pink'), f: new Filter(), fw: new Walk(1 / (TAU * P.lap.flutterRate)), g: 0 })) : [];
      this.nextLap = P.lap ? between(P.lap.every) * rnd() : 0;
      this.bubbles = Array.from({ length: 12 }, () => ({ on: false }));
      this.nextBubble = P.bubbles ? P.bubbles.every * -Math.log(1 - rnd()) : 0;
      this.bl = [new Filter(), new Filter()]; this.br = [new Filter(), new Filter()];
      if (P.bubbles) for (const f of [...this.bl, ...this.br]) f.set(P.bubbles.cut, .7071);
      this.slots = Array.from({ length: 4 }, () => ({ g: 0, gTo: 0, pan: 0, panTo: 0, rate: .5, rateTo: .5, bright: .5, brightTo: .5, ph: rnd() * TAU, n: noise(B.color === 'brown' ? 'brown' : 'pink'), f: new Filter(), fw: new Walk(1 / (TAU * 6)), gs: 0, gl: 0, gr: 0 }));
      this.stir = 0;
      this.port.onmessage = ({ data: m }) => {
        if ('fade' in m) { this.f0 = this.lv; this.f1 = m.fade; this.ft = 0; this.fd = Math.max(.01, m.secs); }
        if ('tempo' in m) this.tempoTo = Math.max(0, m.tempo) ** this.follow;
        if ('still' in m) this.stillTo = m.still ? 1 : 0;
        if (m.fish) m.fish.forEach((x, i) => { const s = this.slots[i]; s.gTo = x[0]; s.panTo = x[1]; s.rateTo = x[2]; s.brightTo = x[3]; });
      };
    }
    gainAt() { return this.lv * (1 - this.still * (1 - this.stillCfg.level)) * this.P.level; }
    process(inputs, outputs) {
      const L = outputs[0][0], R = outputs[0][1] || outputs[0][0], n = L.length, dt = n / sampleRate;
      const g0 = this.gainAt();
      // the level: a raised cosine from where it was to where it was sent
      if (this.ft < this.fd) { this.ft = Math.min(this.fd, this.ft + dt); this.lv = this.f0 + (this.f1 - this.f0) * (.5 - .5 * Math.cos(Math.PI * this.ft / this.fd)); }
      else this.lv = this.f1;
      this.still += (this.stillTo - this.still) * (1 - Math.exp(-dt * 3 / this.stillCfg.fade));
      const g1 = this.gainAt();
      if (g0 < 1e-6 && g1 < 1e-6) return true;     // silent and staying so: nothing to make
      this.tempo += (this.tempoTo - this.tempo) * (1 - Math.exp(-dt / 1.2));
      // Water time: walks, laps and bubbles keep the tempo of the fish. Pitch and the fine texture do not move with it.
      const dw = dt * this.tempo * (1 - this.still * (1 - this.stillCfg.motion));
      const P = this.P;

      // ---- fish swells, first, since they stir the bed
      let stir = 0;
      for (const s of this.slots) {
        const was = s.g;
        s.g += (s.gTo - s.g) * (1 - Math.exp(-dt / (s.gTo > s.g ? this.F.rise : this.F.fall)));
        stir += s.g;
        if (was < 1e-4 && s.g < 1e-4) { s.pan = s.panTo; s.gl = s.gr = 0; continue; }
        s.pan += (s.panTo - s.pan) * (1 - Math.exp(-dt / .5));
        s.rate += (s.rateTo - s.rate) * (1 - Math.exp(-dt / .8));
        s.bright += (s.brightTo - s.bright) * (1 - Math.exp(-dt / 1));
        const FP = P.fish;
        s.f.set(FP.freq * 2 ** (.8 * (s.bright - .5)), FP.q);
        const amp1 = s.g * FP.level * flutterOf(s.fw, .3, dt);
        const pl0 = s.gl, pr0 = s.gr, pl1 = panL(s.pan) * amp1, pr1 = panR(s.pan) * amp1;
        const dph = TAU * s.rate / sampleRate;
        for (let i = 0; i < n; i++) {
          const u = i / n;
          s.ph += dph;
          const sn = Math.sin(s.ph), beat = 1 - FP.stroke + FP.stroke * sn * sn;     // each half beat of the tail pushes the water once
          const y = s.f.band(s.n()) * beat;
          L[i] += y * (pl0 + (pl1 - pl0) * u); R[i] += y * (pr0 + (pr1 - pr0) * u);
        }
        if (s.ph > TAU * 64) s.ph -= TAU * 64;
        s.gl = pl1; s.gr = pr1;
      }
      this.stir += (Math.min(1, stir) - this.stir) * (1 - Math.exp(-dt / 2));

      // ---- the bed
      const B = P.bed, b = this.bed;
      const cut = B.low * 2 ** (B.wander * b.cut.step(dw) + P.fish.stir * this.stir);
      for (const f of [...b.ll, ...b.lr]) f.set(cut, .7071);
      const lvl = B.gain * 10 ** (B.swell * b.lvl.step(dw) / 20), side = .15 * b.side.step(dw);
      const gl1 = lvl * (1 + side) * flutterOf(b.fl, B.flutter, dt), gr1 = lvl * (1 - side) * flutterOf(b.fr, B.flutter, dt);
      const gl0 = b.gl, gr0 = b.gr;
      const cm = Math.sqrt(1 - B.width), cs = Math.sqrt(B.width), four = B.poles >= 4;
      for (let i = 0; i < n; i++) {
        const u = i / n, m = cm * b.m();
        let l = b.hl.high(m + cs * b.l()), r = b.hr.high(m + cs * b.r());
        l = b.ll[0].low(l); r = b.lr[0].low(r);
        if (four) { l = b.ll[1].low(l); r = b.lr[1].low(r); }
        L[i] += l * (gl0 + (gl1 - gl0) * u); R[i] += r * (gr0 + (gr1 - gr0) * u);
      }
      b.gl = gl1; b.gr = gr1;

      // ---- laps
      if (P.lap) {
        const A = P.lap;
        this.nextLap -= dw;
        if (this.nextLap <= 0) {
          this.nextLap = between(A.every);
          const v = this.laps.find(v => !v.on);
          if (v) Object.assign(v, { on: true, t: 0, rise: between(A.rise), fall: between(A.fall), amp: A.level * (.35 + .65 * rnd() ** .7), pan: A.spread * white(), g: 0 });
        }
        for (const v of this.laps) {
          if (!v.on) continue;
          const e0 = lapEnv(v); v.t += dw; const e1 = lapEnv(v);
          if (v.t > v.rise && v.t < v.rise + v.fall && A.gurgle && rnd() < A.gurgle * (v.amp / A.level) * dw / v.fall * 1.6 * (1 - (v.t - v.rise) / v.fall)) this.bubble(v.pan, 1);
          v.f.set(A.freq * 2 ** (A.open * (Math.max(e0, e1) - .5)), A.q);
          const a0 = v.g, a1 = e1 * v.amp * flutterOf(v.fw, A.flutter, dt);
          const l0 = panL(v.pan), r0 = panR(v.pan);
          for (let i = 0; i < n; i++) {
            const y = v.f.band(v.n()) * (a0 + (a1 - a0) * i / n);
            L[i] += y * l0; R[i] += y * r0;
          }
          v.g = a1;
          if (v.t >= v.rise + v.fall) v.on = false;
        }
      }

      // ---- bubbles
      if (P.bubbles) {
        this.nextBubble -= dw;
        if (this.nextBubble <= 0) { this.nextBubble = P.bubbles.every * -Math.log(1 - rnd()); this.bubble(P.bubbles.spread * white(), .8); }
        let any = false;
        for (const q of this.bubbles) {
          if (!q.on) continue;
          any = true;
          for (let i = 0; i < n; i++) {
            q.ph += q.f * TAU / sampleRate; q.f += q.df; q.t++;
            const env = (q.t < q.att ? .5 - .5 * Math.cos(Math.PI * q.t / q.att) : 1) * q.d;
            q.d *= q.k;
            const y = Math.sin(q.ph) * env;
            this.bubL[i] += y * q.l; this.bubR[i] += y * q.r;
          }
          if (q.d < 1e-4) q.on = false;
        }
        if (any || this.bubTail > 0) {
          this.bubTail = any ? sampleRate * .05 : this.bubTail - n;
          for (let i = 0; i < n; i++) {
            L[i] += this.bl[1].low(this.bl[0].low(this.bubL[i])); R[i] += this.br[1].low(this.br[0].low(this.bubR[i]));
            this.bubL[i] = this.bubR[i] = 0;
          }
        }
      }

      // ---- level, and a soft ceiling that only something gone wrong would ever reach
      for (let i = 0; i < n; i++) {
        const g = g0 + (g1 - g0) * i / n;
        L[i] = soft(L[i] * g); if (R !== L) R[i] = soft(R[i] * g);
      }
      return true;
    }
    bubble(pan, lv) {
      const Q = this.P.bubbles;
      if (!Q) return;
      if (!this.bubL) { this.bubL = new Float32Array(128); this.bubR = new Float32Array(128); this.bubTail = 0; }
      const q = this.bubbles.find(q => !q.on);
      if (!q) return;
      const f0 = Q.freq[0] * (Q.freq[1] / Q.freq[0]) ** rnd();
      const tau = Q.decay * Math.sqrt(Q.freq[0] / f0) * (.7 + .6 * rnd());     // smaller bubbles ring higher and shorter
      const a = Q.level * lv * (.3 + .7 * rnd() ** 2);
      Object.assign(q, {
        on: true, ph: 0, t: 0, f: f0, df: f0 * Q.chirp / (tau * sampleRate * 3), att: Math.max(48, .004 * sampleRate),
        d: 1, k: Math.exp(-1 / (tau * sampleRate)), l: a * panL(pan), r: a * panR(pan),
      });
    }
  }
  const soft = x => x > .5 ? .5 + .5 * Math.tanh(2 * (x - .5)) : x < -.5 ? -.5 - .5 * Math.tanh(2 * (-x - .5)) : x;
  registerProcessor('renard-water', Water);
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// The page side. Returns null when there is to be no sound. water.js feeds it what the fish are doing.
export function makeSound(q, reduced) {
  const ask = q.get('sound');
  if (ask === '0' || ask === 'off' || q.has('manual') || typeof AudioWorkletNode === 'undefined') return null;
  const names = Object.keys(SOUND.presets);
  let current = names.includes(ask) ? ask : SOUND.preset;
  let ctx = null, out = null, nodes = null, ready = null, muted = false, away = document.hidden, still = false, nap = 0, fed = null;
  const slots = Array.from({ length: SLOTS }, () => ({ id: null, freed: -1, pan: 0, rate: .5, bright: .5 }));
  const send = (name, m) => { if (nodes) nodes[name].port.postMessage(m); };
  const all = m => { if (nodes) for (const name of names) nodes[name].port.postMessage(m); };
  const live = () => ctx && !muted && !away;
  function wake() { clearTimeout(nap); if (ctx.state !== 'running') ctx.resume().catch(() => {}); if (fed) all(fed); }
  function sleep(after) { clearTimeout(nap); nap = setTimeout(() => { if (ctx && (muted || away)) ctx.suspend().catch(() => {}); }, after * 1000 + 300); }

  function begin() {
    ctx = new AudioContext({ latencyHint: 'playback' });
    ctx.resume().catch(() => {});     // inside the gesture, which is what lets it play
    const url = URL.createObjectURL(new Blob([`(${worklet})()`], { type: 'text/javascript' }));
    ready = ctx.audioWorklet.addModule(url).then(() => {
      URL.revokeObjectURL(url);
      out = new GainNode(ctx, { gain: SOUND.volume });
      out.connect(ctx.destination);
      nodes = {};
      for (const name of names) {
        nodes[name] = new AudioWorkletNode(ctx, 'renard-water', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
          processorOptions: { preset: SOUND.presets[name], fish: SOUND.fish, still: SOUND.still, follow: SOUND.follow },
        });
        nodes[name].connect(out);
      }
      if (fed) all(fed);
      if (still) all({ still: true });
      if (live()) send(current, { fade: 1, secs: SOUND.fadeIn });
    }).catch(e => { console.warn('no sound:', e.message); nodes = null; });
  }
  function start() {
    if (!ctx) { if (!muted) begin(); return; }
    if (live() && ctx.state !== 'running') wake();
  }
  function mute() {
    muted = !muted;
    if (!ctx) { if (!muted) begin(); return; }
    if (muted) { all({ fade: 0, secs: SOUND.muteFade }); sleep(SOUND.muteFade); }
    else if (!away) { wake(); send(current, { fade: 1, secs: SOUND.muteFade }); }
  }
  function next() {
    const was = current;
    current = names[(names.indexOf(current) + 1) % names.length];
    if (!live()) return;
    send(was, { fade: 0, secs: SOUND.presetFade });
    send(current, { fade: 1, secs: SOUND.presetFade });
  }

  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Escape') return;
    const k = e.key.toLowerCase();
    if (k === 'm') { if (!e.repeat) mute(); return; }
    if (k === 's' && ctx) { if (!e.repeat) next(); return; }     // the first key ever pressed only starts the sound
    start();
  });
  addEventListener('pointerdown', start);
  addEventListener('touchend', start);
  document.addEventListener('visibilitychange', () => {
    away = document.hidden;
    if (!ctx || muted) return;
    if (away) { all({ fade: 0, secs: SOUND.awayFade }); sleep(SOUND.awayFade); }
    else { wake(); send(current, { fade: 1, secs: SOUND.backFade }); }
  });

  // What the fish are doing, a few times a second. Each fish: where it is across the window (-1 to 1, past that
  // it is out of sight), how long it looks, how faded, how fast it crosses, its tail's beats a second, and its company.
  function feed(fish, tempo) {
    const F = SOUND.fish, groups = new Map();
    for (const f of fish) {
      const big = Math.min(1, f.size / F.near);
      const edge = (1 - smooth(1, F.reach, Math.abs(f.x))) * (1 - smooth(1, 1.25, Math.abs(f.y)));
      const loud = f.op * edge * big ** .8 * clamp(Math.sqrt(f.go / F.pace), .6, 1.5);
      let g = groups.get(f.group);
      if (!g) groups.set(f.group, g = { id: f.group, sum: 0, top: 0, x: 0, rate: f.rate, bright: 0 });
      g.sum += loud; g.x += loud * f.x; g.bright = Math.max(g.bright, big);
      if (loud > g.top) { g.top = loud; g.rate = f.rate; }
    }
    const heard = [...groups.values()].filter(g => g.sum > .002).sort((a, b) => b.sum - a.sum).slice(0, SLOTS);
    for (const g of heard) g.g = g.top + F.company * (g.sum - g.top);
    const total = heard.reduce((t, g) => t + g.g, 0), k = total > F.most ? F.most / total : 1;
    // Each group keeps its slot while it is heard, so a swell never jumps from one side to the other.
    const now = performance.now();
    for (const s of slots) if (s.id !== null && !heard.some(g => g.id === s.id)) { s.id = null; s.freed = now; }
    for (const g of heard) {
      let s = slots.find(s => s.id === g.id);
      if (!s) { s = slots.filter(s => s.id === null).sort((a, b) => a.freed - b.freed)[0]; s.id = g.id; }
      Object.assign(s, { g: g.g * k, pan: clamp(g.x / g.sum, -1, 1) * F.pan, rate: g.rate, bright: g.bright });
    }
    fed = { tempo, fish: slots.map(s => [s.id === null ? 0 : s.g, s.pan, s.rate, s.bright]) };
    if (live()) all(fed);
  }

  return {
    feed,
    still() { if (still) return; still = true; all({ still: true }); },
    // the test seam: nothing the page uses
    get ctx() { return ctx; }, get out() { return out; }, get ready() { return ready; },
    get preset() { return current; }, get muted() { return muted; }, SOUND,
  };
}
