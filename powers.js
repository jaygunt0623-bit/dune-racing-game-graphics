// The six buggies and their special powers. Each has a small signature effect while driving and a big power that charges up.
// Tweak a power here: dur = seconds it lasts, fac = top speed while it runs, glow = its light colour (red, green, blue).
const KARTS = [
  { n: 'Ember', c1: 0xc9231a, c2: 0xf3e6cf, num: 7, power: 'Fire trail', dur: 3.4, fac: 1.22, glow: [6, 2.1, .45], text: 'Flames roar from the exhausts and your tyre tracks burn. Rivals who touch the fire slow down.' },
  { n: 'Saffron', c1: 0xf0a800, c2: 0x16191b, num: 21, power: 'Sandstorm', dur: 4, fac: 1.12, glow: [3.6, 1.9, .45], text: 'A whirling storm of golden sand surrounds you and throws nearby rivals aside.' },
  { n: 'Harrier', c1: 0x0f7f8a, c2: 0xf3e6cf, num: 34, power: 'Wings of light', dur: 3, fac: 1.15, glow: [.5, 3.6, 3.8], text: 'Glowing wings unfold and you leap into a long glide, straight over rocks and rivals.' },
  { n: 'Mirage', c1: 0xefe6d6, c2: 0xc9231a, num: 5, power: 'Ghost drive', dur: 3.8, fac: 1.18, glow: [1.5, 1.9, 4.2], text: 'You turn into a see-through ghost. Drive through rivals and rocks, and nothing can hit you.' },
  { n: 'Cobalt', c1: 0x1c4fa8, c2: 0xf2b705, num: 88, power: 'Lightning strike', dur: 1.5, fac: 1.12, glow: [1.6, 3.2, 8], text: 'Lightning jumps from your aerial to the two nearest rivals and cuts their engines.' },
  { n: 'Juniper', c1: 0x4c7a2a, c2: 0xf3e6cf, num: 16, power: 'Oasis shield', dur: 5, fac: 1.14, glow: [1.0, 3.6, .7], text: 'A green bubble of leaves protects you. Soft sand and water cannot slow you, and rivals bounce off.' }];
const POWER_CHARGE = 13;                                    // seconds to refill
const EMBER = 0, SAFFRON = 1, HARRIER = 2, MIRAGE = 3, COBALT = 4, JUNIPER = 5;

// A gives access to the game: puff (particles), cars, meshes, view, message, sound, demo target
function makePowers(A) {
  const rnd = Math.random, rr = (a, b) => a + (b - a) * rnd(), beams = [], lights = [], fires = [];
  const on = (c, k) => c.pw > 0 && (k === undefined || c.k === k), immune = c => on(c, MIRAGE) || on(c, JUNIPER);
  const env = c => { const d = KARTS[c.k].dur; return c.pw > 0 ? clamp(Math.min(c.pw / .45, (d - c.pw) / .22), 0, 1) : 0; }; // eases in and out
  const many = (rate, dt, f) => { let n = rate * dt * (R.lowQ ? .5 : 1); n = Math.floor(n) + (rnd() < n % 1 ? 1 : 0); while (n-- > 0) f(); };
  const L = (c, q) => { const B = c.B; return [0, 1, 2].map(k => B[k] * q[0] + B[4 + k] * q[1] + B[8 + k] * q[2] + B[12 + k]); }; // buggy space to world
  const beam = (a, b, w, w2, c, k = 1) => { if (beams.length < R.bMax) beams.push([...a, w, ...b, w2, ...c, k]); };
  const light = (p, r, c) => lights.push({ p, r, c });
  const flame = (p, v, s, life, a = .75, grow = 1.2) => A.puff(...p, ...v, s, grow, life, a, [.9, .045, .006], 2.2, { ty: 1, c2: [3.4, .80, .07] });
  const spark = (p, v, c, s = .07, life = .6, g = -5) => A.puff(...p, ...v, s, -s / life * .6, life, 1, c, g, { ty: 2 });
  const leaf = (p, v, s, life, g = -1.2, o = {}) => { const k = rnd(); A.puff(...p, ...v, s, 0, life, 1, [lerp(.10, .30, k), lerp(.26, .42, k), .035], g, { ty: 3, ...o }); };
  // jagged line between two points
  function bolt(a, b, w, col, k, jag) { const n = Math.max(3, Math.min(16, Math.hypot(...sub(b, a)) * 1.1 | 0)); let p = a; for (let i = 1; i <= n; i++) { const t = i / n, j = Math.sin(t * Math.PI) * jag; const q = i === n ? b : add(add(a, sub(b, a), t), [rr(-j, j), rr(-j * .6, j), rr(-j, j)]); beam(p, q, w, w, col, k); if (rnd() < .16 && jag > .5) beam(q, add(q, [rr(-1.6, 1.6), rr(-1.2, 1), rr(-1.6, 1.6)]), w * .6, .01, col, k * .7); p = q; } }
  const strike = (c, o) => { o.hurt = 1.5; o.hk = COBALT; if (!o.i) A.msg('Zapped by ' + c.name); };

  // Can this power do anything useful right now? Rivals wait for a good moment.
  function wants(c, cars) { const T = TRACK, near = (d, f) => cars.some(o => o !== c && !o.done && f(o.prog - c.prog) && Math.hypot(o.x - c.x, o.z - c.z) < d);
    if (c.k === EMBER) return near(26, d => d < -2); if (c.k === SAFFRON) return near(8, () => true); if (c.k === COBALT) return near(60, d => d > 4); if (c.k === MIRAGE) return near(9, d => d > 0); if (c.k === JUNIPER) return near(10, () => true);
    for (let j = 0; j < 55; j += 3) if (Math.abs(T.k[(c.idx + j) % T.n]) > .012) return false; return c.ground && c.v > 25; }

  function start(c, cars, demo) {
    const K = KARTS[c.k]; c.tg = [];
    if (c.k === COBALT) { if (demo) c.tg = [{ p: demo }]; else { c.tg = cars.filter(o => o !== c && !o.done && Math.hypot(o.x - c.x, o.z - c.z) < 75).sort((a, b) => (a.prog < c.prog) - (b.prog < c.prog) || Math.abs(a.prog - c.prog) - Math.abs(b.prog - c.prog)).slice(0, 2).map(o => ({ o })); if (!c.tg.length) { if (!c.i) A.msg('No rival in range'); return false; } for (const t of c.tg) immune(t.o) ? t.miss = true : strike(c, t.o); } }
    c.pw = K.dur; c.ch = 0; c.hist = []; if (c.k === HARRIER && !demo) { c.vy = 8 + clamp(c.vy, 0, 8) * .25; c.y += .1; c.ground = false; c.air = .2; }
    const p = [c.x, c.y + .9, c.z]; for (let i = 0; i < 34; i++) { const a = rnd() * 6.28, v = rr(3, 9); spark(p, [Math.cos(a) * v + c.vx * .8, rr(1, 6), Math.sin(a) * v + c.vz * .8], K.glow.map(x => x * 1.4), rr(.05, .11), rr(.4, .9)); }
    A.sound(c); return true;
  }

  // the rules: runs with the physics
  function step(c, cars, dt) {
    c.hurt = Math.max(0, (c.hurt || 0) - dt); if (c.pw > 0) c.pw -= dt; else c.ch = Math.min(1, c.ch + dt / POWER_CHARGE);
    if (c.ch >= 1 && c.in.p && c.hurt <= 0) { if (!start(c, cars)) c.in.p = 0; }
    if (on(c, SAFFRON)) for (const o of cars) if (o !== c && !immune(o)) { const d = [o.x - c.x, o.z - c.z], l = Math.hypot(...d); if (l < 8.5 && l > .1 && Math.abs(o.y - c.y) < 4) { const k = 34 * (1 - l / 11) * dt / l; o.vx += d[0] * k; o.vz += d[1] * k; if (l < 6.5) { if (!o.i && !(o.hurt > 0)) A.msg('Caught in a sandstorm'); o.hurt = Math.max(o.hurt || 0, .45); o.hk = SAFFRON; } } }
    if (on(c, EMBER) && c.ground && c.gy > -.05 && c.wp) { const f = c.lastFire, d = f && f.life > 0 ? Math.hypot(c.x - f.x, c.z - f.z) : 9; if (d > 1.9) { const q = { x: c.x, z: c.z, y: c.gy, a: c.wp[2], b: c.wp[3], pa: d < 6 ? f.a : null, pb: d < 6 ? f.b : null, c, life: 4.2 }; fires.push(c.lastFire = q); if (fires.length > 110) fires.shift(); } }
    if (!immune(c) && c.ground) for (const f of fires) if (f.c !== c && f.life > .4 && (c.x - f.x) ** 2 + (c.z - f.z) ** 2 < 2.6) { if (!c.i && !(c.hurt > 0)) A.msg('Burned by ' + f.c.name); c.hurt = Math.max(c.hurt || 0, .8); c.hk = EMBER; break; }
  }

  // glow for the body shader
  function look(c) { const e = env(c), K = KARTS[c.k], g = K.glow; if (e > 0) { const s = c.k === MIRAGE ? .5 : c.k === JUNIPER ? .10 : .16; return { au: [...g, s * e], gh: c.k === MIRAGE ? e : 0 }; } if (c.hurt > 0 && c.hk === COBALT) return { au: [1.6, 3.2, 8, .35 * rnd()], gh: 0 }; return null; }

  // the show: runs once per frame, after the buggies have been placed
  function show(c, dt, draws, demo) {
    const cam = A.view.cam, far = Math.hypot(c.x - cam[0], c.z - cam[2]); if (far > 190 || !c.B) return; const e = env(c), K = KARTS[c.k], g = K.glow, t = A.time(), v = [c.vx, c.vy || 0, c.vz], sp = Math.hypot(c.vx, c.vz), clear = 1 - .85 * (c.thin || 0), ctr = [c.x, c.y + .9, c.z], // clear: fainter while this buggy is in the way of the camera
      fast = sp > 14 || demo, near = far < 90, B = c.B, back = [-B[8], -B[9], -B[10]];
    c.hist ||= []; if (!(c.ht > t)) { c.ht = t + .045; c.hist.unshift(new Float32Array(B)); c.hist.length = Math.min(c.hist.length, 26); }
    const old = i => c.hist[Math.min(i, c.hist.length - 1)], at = (M, q) => [0, 1, 2].map(k => M[k] * q[0] + M[4 + k] * q[1] + M[8 + k] * q[2] + M[12 + k]);
    // a ribbon through the places a point on the buggy has just been
    const ribbon = (q, w, col, k, n) => { for (let i = 0; i < Math.min(n, c.hist.length - 1); i++) { const a = at(old(i), q), b = at(old(i + 1), q); if (Math.hypot(...sub(a, b)) < 9) beam(a, b, w * (1 - i / n), w * (1 - (i + 1) / n), col, k * (1 - i / n)); } };

    if (c.k === EMBER) {
      if (near) for (const s of [1, -1]) many(e > 0 ? 95 : (c.in.t || demo ? 13 : 3) + (c.bo ? 60 : 0), dt, () => { const k = e > 0 ? 1 : .45; flame(L(c, [s * .30, .74, -2.12]), [0, 1, 2].map(i => v[i] * .93 + back[i] * rr(3, 9) * k + rr(-.6, .6) + (i === 1 ? 1.6 * k : 0)), .13 + .13 * k, rr(.18, .42) * (.7 + k * .6), .58, .6 + .9 * k); });
      if (e > 0) { many(30, dt, () => spark(L(c, [rr(-.5, .5), .8, -2.0]), [v[0] * .6 + rr(-2, 2), rr(2, 5), v[2] * .6 + rr(-2, 2)], [6, 1.8, .3], .05, rr(.5, 1.1), -1)); light(add(ctr, back, 2.2), 15, g.map(x => x * e * rr(.75, 1.1))); if (demo) many(40, dt, () => { const s = rnd() < .5 ? 1 : -1, p = L(c, [s * 1.0, .1, -1.6 - rnd() * 1.4]); flame([p[0], hAt(p[0], p[2]) + .1, p[2]], [0, rr(1, 2.4), 0], .2, rr(.3, .6), .8, .5); }); }
    }
    if (c.k === SAFFRON) {
      if (fast && near) many(e > 0 ? 0 : 16, dt, () => { const s = rnd() < .5 ? 1 : -1; spark(L(c, [s, .3, -1.5]), [v[0] * .35 + rr(-1.5, 1.5), rr(1, 3), v[2] * .35 + rr(-1.5, 1.5)], [4.2, 2.3, .5], .05, rr(.4, .8)); });
      if (e > 0) { many(125 * clear, dt, () => { const h = rnd(); A.puff(...ctr, 0, 0, 0, rr(.35, .7), .55, rr(.7, 1.2), .34 * e, [.80, .40, .11], 0, { orb: { c, a: rnd() * 6.28, r: rr(2.1, 3.3) + h * 1.3, h: h * 2.6 - .6, w: rr(4.5, 7.5), up: .7 } }); }); many(55, dt, () => A.puff(...ctr, 0, 0, 0, .06, 0, rr(.5, 1), 1, [5, 2.7, .6], 0, { ty: 2, orb: { c, a: rnd() * 6.28, r: rr(2, 4.6), h: rr(0, 3.6), w: rr(5, 9), up: 1 } }));
        for (let i = 0; i < 6; i++) { const r = (2.2 + i * .36) * (.6 + .4 * e), h = .15 + i * .52, a0 = t * (7 - i * .6) + i * 2.3; for (let j = 0; j < 15; j++) { const P = k => { const a = a0 + k * .24, y = c.y + h + Math.sin(a * 2 + t * 3) * .12; return [c.x + Math.cos(a) * r, y, c.z + Math.sin(a) * r]; }; beam(P(j), P(j + 1), .11 * j / 15, .11 * (j + 1) / 15, [3.6, 1.9, .45], e * clear * j / 15); } } light(ctr, 13, g.map(x => x * e * .55)); }
    }
    if (c.k === HARRIER) {
      const sig = clamp((sp - 16) / 14, 0, 1); if (e < .05 && sig > 0) for (const s of [1, -1]) ribbon([s * 1.18, 1.14, -1.75], .05, g, .38 * sig, 12);
      if (e > 0) { const flap = Math.sin(t * 5.2) * .30; for (const s of [1, -1]) { let tip; for (let i = 0; i < 9; i++) { const u = i / 8, len = (1.5 + 2.7 * Math.sin((.25 + u * .62) * Math.PI)) * e, el = lerp(.95, -.02, u) + flap * (1 - u * .5), sw = lerp(.15, 1.05, u), root = [s * .68, 1.45 - u * .25, -.25 - u * .75], mid = add(root, [s * Math.cos(el) * Math.cos(sw) * len * .5, Math.sin(el) * len * .62, -Math.sin(sw) * len * .5]), end = add(root, [s * Math.cos(el) * Math.cos(sw) * len, Math.sin(el) * len, -Math.sin(sw) * len]); beam(L(c, root), L(c, mid), .06, .17, g, .55 * e * clear); beam(L(c, mid), L(c, end), .17, .02, g, .55 * e * clear); if (!i) tip = end; } if (!demo) ribbon(tip, .09, [2, 4.4, 4.6], .7 * e, 20); }
        many(34, dt, () => spark(L(c, [rr(-3.4, 3.4), rr(1.2, 3), rr(-2, 0)]), [v[0] * .5, rr(-1, .5), v[2] * .5], [1.4, 4.2, 4.4], .06, rr(.5, 1), -1)); light(ctr, 14, g.map(x => x * e * .7)); }
    }
    if (c.k === MIRAGE) {
      const body = A.meshes.body[c.k], ghost = (M, k) => draws.push({ mesh: body, m: M, au: [...g, k * clear], gh: 1 });
      if (e > 0) { if (demo) for (const s of [1, -1]) { const M = new Float32Array(B), q = Math.sin(t * 2.2) * .9 * s * e; for (let k = 0; k < 3; k++) M[12 + k] += B[k] * q; ghost(M, .22 * e); } else for (const [i, k] of [[3, .30], [7, .18], [11, .09]]) if (c.hist.length > i) ghost(old(i), k * e); many(45, dt, () => spark(L(c, [rr(-1, 1), rr(.3, 1.8), rr(-1.8, 1.8)]), [v[0] * .4, rr(.2, 1.4), v[2] * .4], [2.2, 2.8, 5.5], .055, rr(.5, 1.1), .4)); light(ctr, 12, g.map(x => x * e * .5)); }
      else if (near && sp > 22 && c.hist.length > 4) ghost(old(3), .07);
    }
    if (c.k === COBALT) {
      const crawl = (k, w) => { const P = () => [rr(-.75, .75), rr(.5, 1.85), rr(-1.7, 1.7)], a = P(), b = P(); bolt(L(c, a), L(c, b), w, g, k, .22); };
      if (fast && near && e <= 0) { if (rnd() < dt * 9) crawl(.8, .025); many(9, dt, () => { const s = rnd() < .5 ? 1 : -1; spark(L(c, [s, .2, -1.6]), [v[0] * .5 + rr(-2, 2), rr(1, 3.4), v[2] * .5 + rr(-2, 2)], [2, 4, 9], .045, rr(.25, .5)); }); }
      if (e > 0) { const s = clamp((c.pw - (K.dur - .95)) / .75, 0, 1), top = L(c, [-.62, 2.95, -1.82]); for (let i = 0; i < 3; i++) crawl(.8 * e, .03); if (s > 0) for (const q of c.tg) { const p = q.o ? [q.o.x, q.o.y + 1, q.o.z] : q.p, z = rr(.55, 1.15) * Math.sqrt(s); bolt(top, p, .13, g, z, 1.4); bolt(top, p, .05, g, z * .8, 2.4); beam(top, p, .7, .7, g, .10 * z); many(110, dt, () => spark(p, [rr(-6, 6), rr(0, 7), rr(-6, 6)], [2.4, 4.6, 10], .07, rr(.2, .5))); light(p, 15, g.map(x => x * z * 1.1)); } light(add(ctr, [0, 1.2, 0]), 16, g.map(x => x * e * rr(.35, .8))); }
    }
    if (c.k === JUNIPER) {
      if (fast && near && e <= 0) many(5, dt, () => leaf(L(c, [rr(-1, 1), rr(.6, 1.4), -1.7]), [v[0] * .45 + rr(-1, 1), rr(.8, 2.2), v[2] * .45 + rr(-1, 1)], rr(.10, .17), rr(.9, 1.6)));
      if (e > 0) { const r = 2.75 * (.4 + .6 * e) * (1 + Math.sin(t * 6) * .012); draws.push({ mesh: A.meshes.dome, dome: 1, m: new Float32Array([r, 0, 0, 0, 0, r * .86, 0, 0, 0, 0, r, 0, c.x, c.y + .85, c.z, 1]), au: [...g, .62 * e * clear], gh: 1 });
        many(36 * clear, dt, () => leaf(ctr, [0, 0, 0], rr(.13, .24), rr(1, 1.7), 0, { orb: { c, a: rnd() * 6.28, r: rr(2.2, 3.1), h: rr(.1, 2.5), w: rr(2, 4) * (rnd() < .5 ? -1 : 1), up: .3 } }));
        for (let i = 0; i < 2; i++) for (let j = 0; j < 22; j++) { const P = k => { const a = k / 22 * 6.28 + t * (i ? -1.6 : 1.6), y = Math.sin(a * 3 + i * 2 + t) * .35, q = Math.sqrt(Math.max(0, 1 - (y / 2.4) ** 2)) * r * 1.01; return [c.x + Math.cos(a) * q, c.y + .85 + y + (i ? .5 : -.1), c.z + Math.sin(a) * q]; }; beam(P(j), P(j + 1), .035, .035, g, .5 * e * clear); }
        if (c.ground && c.gy > .02 && !demo) many(sp * 1.3, dt, () => { const s = rr(-1.3, 1.3), p = L(c, [s, 0, -1.6]); leaf([p[0], hAt(p[0], p[2]) + .10, p[2]], [0, .02, 0], rr(.16, .30), rr(1.8, 3), 0, { up: true }); }); light(ctr, 12, g.map(x => x * e * .5)); }
    }
    // what being hit looks like
    if (c.hurt > 0 && near) { if (c.hk === COBALT) { if (rnd() < dt * 26) bolt(L(c, [rr(-.8, .8), rr(.5, 1.8), rr(-1.6, 1.6)]), L(c, [rr(-.8, .8), rr(.5, 1.8), rr(-1.6, 1.6)]), .03, KARTS[COBALT].glow, 1, .3); } else if (c.hk === EMBER) many(34, dt, () => flame(L(c, [rr(-.8, .8), rr(.3, .9), rr(-1.5, 1)]), [v[0] * .8, rr(1, 2.5), v[2] * .8], .16, rr(.2, .4), .7)); }
  }
  function world(dt) { // burning tracks live on after the buggy has gone
    for (let i = fires.length - 1; i >= 0; i--) { const f = fires[i]; f.life -= dt; if (f.life <= 0) { fires.splice(i, 1); continue; } const d = Math.hypot(f.x - A.view.cam[0], f.z - A.view.cam[2]); if (d > 110) continue; const k = Math.min(1, f.life / 1.4); for (const [a, p] of [[f.a, f.pa], [f.b, f.pb]]) { if (p) beam(add(p, [0, .05, 0]), add(a, [0, .05, 0]), .2, .2, [4.5, 1.1, .16], .45 * k); many((d < 45 ? 7 : 3) * k, dt, () => flame([a[0] + rr(-.25, .25), a[1] + .1, a[2] + rr(-.25, .25)], [rr(-.3, .3), rr(1, 2.4), rr(-.3, .3)], rr(.14, .26), rr(.3, .6), .8, .35)); } if (i % 6 === 0 && d < 40) light([f.x, f.y + .6, f.z], 7, [3.2, 1.05, .2].map(x => x * k)); }
  }
  return { on, immune, env, wants, start, step, look, show, world, beams, lights, clear() { fires.length = 0; }, frame() { beams.length = lights.length = 0; } };
}
