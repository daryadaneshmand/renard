#!/usr/bin/env node
// Layers and liveliness, from simulated time. Numbers only: nothing here says how it looks moving. NODE_PATH=<dir>/node_modules
//   node tools/life_check.cjs            all of it
//   node tools/life_check.cjs layers     fish in view per layer over time, before (?layers=0&lively=0) and after, two window shapes, two seeds
//   node tools/life_check.cjs lively     per fish: time cruising, bursting, gliding; mean pace against before; nothing jumps between steps
const { chromium } = require('playwright');
const ROOT = process.env.BENCH_ROOT || 'http://127.0.0.1:8918/';
const fail = [];
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fail.push(what); };

async function open(b, w, h, query) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  page.errs = [];
  page.on('pageerror', e => page.errs.push(e.message));
  await page.goto(`${ROOT}index.html?${query}`, { timeout: 180000 });
  await page.waitForFunction('window.WATER_READY === true', null, { timeout: 180000 });
  return page;
}

// Runs in the page. How many fish are in view, by layer, sampled every simulated second after the first minute.
const LAYERS = ({ minutes }) => {
  const W = WATER, S = W.S, dt = 1 / 30;
  const inView = a => {     // any of its box on screen and not lost to haze, as water_check counts a fish seen
    const m = W.modelOf(a), e = a.f.extent, M = m.model, vp = S.vp;
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const [x, y] of [[e[0], e[2]], [e[0], e[3]], [e[1], e[2]], [e[1], e[3]]]) {
      const X = M[0] * x + M[4] * y + M[12], Y = M[1] * x + M[5] * y + M[13], Z = M[2] * x + M[6] * y + M[14];
      const nx = vp[0] * X / -Z, ny = vp[5] * Y / -Z;
      x0 = Math.min(x0, nx); x1 = Math.max(x1, nx); y0 = Math.min(y0, ny); y1 = Math.max(y1, ny);
    }
    const d = -m.pos[2];
    return { seen: x1 > -1 && x0 < 1 && y1 > -1 && y0 < 1 && W.opacity(d) > .1, showing: Math.abs(m.pos[0]) < S.tanW * d && Math.abs(m.pos[1]) < S.tanH * d && W.opacity(d) > .35 };
  };
  const per = { all: [], far: [], mid: [], near: [], showing: [], water: [] };
  let gap = 0, gaps = 0, longest = 0, first = null, maxWater = 0, maxCrowd = 0;
  for (let i = 0, n = minutes * 60 * 30; i < n; i++) {
    W.step(dt);
    maxWater = Math.max(maxWater, S.active.length);
    if (W.crowd) maxCrowd = Math.max(maxCrowd, W.crowd());     // what LAYERS.most counts: in sight or still coming
    const c = { all: 0, far: 0, mid: 0, near: 0, showing: 0 }, close = { n: 0 };
    for (const a of S.active) {
      const v = inView(a);
      if (v.seen) { c.all++; c[a.layer]++; }
      if (v.showing) { c.showing++; if (a.layer !== 'far') close.n++; }
    }
    // the window kept by fish near enough to look at, which is what keepCovered promises
    if (close.n && first === null) first = i * dt;
    if (first !== null) { if (!close.n) gap += dt; else if (gap) { gaps++; longest = Math.max(longest, gap); gap = 0; } }
    if (i % 30 === 0 && i * dt >= 60) { for (const k of ['all', 'far', 'mid', 'near', 'showing']) per[k].push(c[k]); per.water.push(S.active.length); }
  }
  const st = a => {
    const s = Float64Array.from(a).sort(), q = f => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    return { mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), p10: q(.1), p50: q(.5), p90: q(.9), max: s[s.length - 1] };
  };
  const spawns = W.log.filter(e => e.ev === 'spawn');
  const byLayer = {}; for (const e of spawns) byLayer[e.layer || 'mid'] = (byLayer[e.layer || 'mid'] || 0) + 1;
  return {
    ...Object.fromEntries(Object.entries(per).map(([k, v]) => [k, st(v)])), maxWater, maxCrowd, spawns: spawns.length, byLayer,
    nearGaps: gaps, nearLongest: +longest.toFixed(2), first: first && +first.toFixed(1), layered: W.layered, lively: W.lively, most: W.LAYERS.most,
    nopath: W.log.filter(e => e.ev === 'nopath').length,
  };
};

// Runs in the page. Every fish, lone or in company: where its time went, how fast it went against its own speed, and how
// much pace, tail rate and tail width change from one step to the next. Run at two step sizes: what is smooth changes half
// as much per step when the step halves; a jump does not.
const LIFE = ({ minutes, dt }) => {
  const W = WATER, S = W.S, prev = new Map(), done = [];
  const max = { dPace: 0, dRate: 0, dAmp: 0, dPhase: 0 };
  const rec = new Map();
  let held = 0;
  const rateOf = a => a.life && W.lively ? a.life.rate * (a.party ? a.tail : 1) : a.party ? a.wob * a.tail : null;
  for (let i = 0, n = minutes * 60 / dt; i < n; i++) {
    W.step(dt);
    const here = new Set();
    for (const a of S.active) {
      here.add(a);
      let r = rec.get(a);
      if (!r) rec.set(a, r = { a, t: { cruise: 0, burst: 0, glide: 0 }, s0: a.s, water: 0, bursts: 0, glides: 0, was: null, solo: !a.party, lead: !a.party || a.party.lead === a, layer: a.layer, type: a.f.rig.type, slug: a.f.slug, startS: a.s });
      const b = a.life;
      if (W.lively && b) {
        r.t[b.state] += dt * S.speed;
        if (b.state !== r.was) { if (b.state === 'burst') r.bursts++; if (b.state === 'glide') r.glides++; r.was = b.state; }
      }
      r.water += dt * S.speed;
      r.endS = a.s;
      if (W.lively && b && !b.lead) r.stray = Math.max(r.stray || 0, Math.abs(a.s - b.nom) / a.v);
      const q = prev.get(a), pace = W.lively && b ? a.wob : null, rate = rateOf(a), amp = W.lively && b ? b.amp : null;
      if (q && a.s > 0 && q.s > 0) {
        if (pace !== null) max.dPace = Math.max(max.dPace, Math.abs(pace - q.pace));
        if (rate !== null && q.rate !== null) max.dRate = Math.max(max.dRate, Math.abs(rate - q.rate));
        if (amp !== null) max.dAmp = Math.max(max.dAmp, Math.abs(amp - q.amp));
      }
      prev.set(a, { pace, rate, amp, s: a.s });
    }
    for (const [a, r] of rec) if (!here.has(a)) { if (a.life) held += a.life.held; done.push(r); rec.delete(a); prev.delete(a); }
  }
  const lone = done.filter(r => r.lead && r.water > 5);
  const share = (rs, k) => { const T = rs.reduce((x, r) => x + r.t.cruise + r.t.burst + r.t.glide, 0); return +(100 * rs.reduce((x, r) => x + r.t[k], 0) / Math.max(T, 1e-9)).toFixed(1); };
  const pace = r => (r.endS - r.startS) / (r.a.v * r.water);
  const st = a => { const s = Float64Array.from(a).sort(); const q = f => +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(3); return { n: a.length, mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3), p5: q(.05), p50: q(.5), p95: q(.95) }; };
  const byType = {};
  for (const r of lone) (byType[r.type] = byType[r.type] || []).push(r);
  const per = {};
  for (const [k, rs] of Object.entries(byType)) per[k] = {
    fish: rs.length, cruise: share(rs, 'cruise'), burst: share(rs, 'burst'), glide: share(rs, 'glide'),
    burstsPerMin: +(60 * rs.reduce((x, r) => x + r.bursts, 0) / rs.reduce((x, r) => x + r.water, 0)).toFixed(2),
    glidesPerMin: +(60 * rs.reduce((x, r) => x + r.glides, 0) / rs.reduce((x, r) => x + r.water, 0)).toFixed(2),
    pace: st(rs.map(pace)).mean,
  };
  const followers = done.filter(r => !r.lead && r.water > 5);
  return {
    fish: done.length, lone: lone.length, followers: followers.length, all: { cruise: share(lone, 'cruise'), burst: share(lone, 'burst'), glide: share(lone, 'glide') },
    stray: st(lone.map(r => r.stray || 0)), strayMax: +Math.max(0, ...lone.map(r => r.stray || 0)).toFixed(3), leash: W.LIVELY.leash,
    pace: st(lone.map(pace)), followerPace: followers.length ? st(followers.map(pace)) : null, life: st(lone.map(r => r.water)), per, max: Object.fromEntries(Object.entries(max).map(([k, v]) => [k, +v.toFixed(4)])), held,
  };
};

(async () => {
  const which = process.argv[2] || 'all';
  const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

  if (which === 'all' || which === 'layers') {
    const minutes = +(process.argv[3] || 20);
    for (const [w, h] of [[1600, 900], [390, 844]]) for (const seed of [11, 202]) {
      const row = {};
      for (const [name, q] of [['before', '&layers=0&lively=0'], ['after', '']]) {
        const p = await open(b, w, h, `manual=1&seed=${seed}${q}`);
        row[name] = await p.evaluate(LAYERS, { minutes });
        row[name].errs = p.errs;
        await p.context().close();
      }
      const A = row.before, B = row.after, f = s => `mean ${s.mean}  p10 ${s.p10}  median ${s.p50}  p90 ${s.p90}  max ${s.max}`;
      console.log(`\n${w}x${h} seed ${seed}, ${minutes} simulated minutes, sampled each second after the first minute`);
      console.log(`  before, fish in view       ${f(A.all)}`);
      console.log(`  after,  fish in view       ${f(B.all)}`);
      for (const k of ['far', 'mid', 'near']) console.log(`          ${k.padEnd(4)}               ${f(B[k])}`);
      console.log(`  middle of a fish in the window and clear of haze: before ${f(A.showing)}; after ${f(B.showing)}`);
      console.log(`  at once, in sight or still coming: after max ${B.maxCrowd} (cap ${B.most}); in the water at all, out of sight on the way off included: before max ${A.maxWater}, after mean ${B.water.mean} max ${B.maxWater}; arrivals ${A.spawns} before, ${B.spawns} after ${JSON.stringify(B.byLayer)}; no route found ${B.nopath}`);
      console.log(`  window without a fish near enough to look at (mid or near, middle inside, clear of haze): ${B.nearGaps} gaps, longest ${B.nearLongest} s, first at ${B.first} s`);
      const cap = B.most[w / h < 1.2 ? 1 : 0];
      check(B.layered && B.lively && !A.layered && !A.lively, 'the two runs are what they say');
      check(B.maxCrowd <= cap, `never more than ${cap} fish in sight or coming: ${B.maxCrowd}`);
      check(!B.nearGaps, `window never without a fish near enough to look at: ${B.nearGaps}`);
      check(!A.errs.length && !B.errs.length, `no page errors ${A.errs} ${B.errs}`);
    }
  }

  if (which === 'all' || which === 'lively') {
    const minutes = +(process.argv[3] || 40);
    for (const [w, h, seed] of [[1600, 900, 11], [1600, 900, 202], [390, 844, 11]]) {
      const r = {};
      for (const [name, q, dt] of [['before', '&lively=0', 1 / 30], ['after', '', 1 / 30], ['fine', '', 1 / 120]]) {
        const p = await open(b, w, h, `manual=1&seed=${seed}${q}`);
        r[name] = await p.evaluate(LIFE, { minutes: name === 'fine' ? minutes / 4 : minutes, dt });
        r[name].errs = p.errs;
        await p.context().close();
      }
      const A = r.before, B = r.after, F = r.fine;
      console.log(`\n${w}x${h} seed ${seed}, ${minutes} simulated minutes, ${B.lone} fish alone or leading, ${B.followers} following`);
      console.log(`  time cruising ${B.all.cruise}%, bursting ${B.all.burst}%, gliding ${B.all.glide}%`);
      for (const [k, v] of Object.entries(B.per)) console.log(`    ${k.padEnd(9)} ${String(v.fish).padStart(3)} fish: cruise ${v.cruise}%, burst ${v.burst}%, glide ${v.glide}%; ${v.burstsPerMin} bursts and ${v.glidesPerMin} glides a minute; mean pace ${v.pace}`);
      console.log(`  mean pace over a crossing, against the fish's own speed: before ${A.pace.mean} (5% ${A.pace.p5}, 95% ${A.pace.p95}), after ${B.pace.mean} (5% ${B.pace.p5}, 95% ${B.pace.p95}); followers after ${B.followerPace && B.followerPace.mean}`);
      console.log(`  water seconds in the water, alone or leading: before mean ${A.life.mean} median ${A.life.p50}; after mean ${B.life.mean} median ${B.life.p50}`);
      console.log(`  largest change in one step at 1/30 s: pace ${B.max.dPace}, tail rate ${B.max.dRate}, tail width ${B.max.dAmp}; at 1/120 s: ${F.max.dPace}, ${F.max.dRate}, ${F.max.dAmp} (smooth: about a quarter)`);
      console.log(`  farthest a fish strays from its average pace, seconds of its own travel: median ${B.stray.p50}, 95% ${B.stray.p95}, most ${B.strayMax}, leash ${B.leash}; held hard ${B.held} times`);
      check(Math.abs(B.pace.mean - A.pace.mean) < .05, `mean pace stays about what it was: ${A.pace.mean} before, ${B.pace.mean} after`);
      check(F.max.dPace < B.max.dPace * .45 && F.max.dRate < B.max.dRate * .45 && F.max.dAmp < B.max.dAmp * .45, 'pace, tail rate and width never jump: a quarter the step, well under half the change');
      check(B.all.burst > 2 && B.all.glide > 5, 'bursts and glides really happen');
      check(B.held === 0, `the leash never had to hold: ${B.held}`);
      check(!A.errs.length && !B.errs.length && !F.errs.length, 'no page errors');
    }
  }
  await b.close();
  console.log(fail.length ? `\n${fail.length} FAILED:\n  ${fail.join('\n  ')}` : '\nall passed');
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
