// The rally car. The body is sculpted as a distance field (how far is this point from the surface?) and turned into triangles once at load.
// Glass, door gaps, lamps and livery are painted on in the shader, see "car paint" in shaders.js, so they stay sharp at any distance.
const ARCH = [.61, .68], AXZ = [1.42, -1.22], AXR = [.47, .54]; // wheel arch radius, axle position and wheel radius, front and rear
const carField = (() => {
  const mn = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; }, mx = (a, b, k) => -mn(-a, -b, k), ss = sstep;
  return (x, y, z) => {
    x = Math.abs(x);
    // hull: bonnet, doors, tail
    const w = .86 - .16 * ss(1.0, 2.15, z) - .08 * ss(-1.0, -2.0, z) - .10 * Math.max(0, y - .86) - .22 * Math.max(0, .64 - y), nose = clamp((z - .75) / 1.4, 0, 1);
    const top = 1.13 - .20 * nose ** 1.7 + .05 * ss(-.5, -1.5, z) - .07 * x * x + .028 * ss(.36, .30, x) * ss(.95, 1.1, z), low = .40 + .42 * Math.max(0, z - 1.6) + .55 * Math.max(0, -1.45 - z);
    const front = z - 2.14 + .34 * x * x + .55 * (y - .70) ** 2, back = -2.0 + .12 * x * x + .22 * Math.max(0, y - .8) - z;
    let d = mx(mx(x - w, y - top, .13), mx(low - y, mx(front, back, .05), .10), .12);
    // cabin
    const side = x - (.80 - .33 * (y - 1.05) - .05 * (z + .15) ** 2), roof = y - (1.71 - .07 * x * x - .035 * (z + .15) ** 2), screen = ((y - 1.08) * .80 + (z - 1.02) * .60) + .11 * x * x, fast = (y - 1.70) * .86 - (z + .62) * .50 + .04 * x * x;
    d = mn(d, mx(mx(side, roof, .14), mx(mx(screen, fast, .05), .85 - y, .05), .07), .045);
    // roof scoop
    d = mn(d, mx(mx(x - .17 + .05 * (.1 - z), y - 1.79 + .10 * Math.max(0, -.15 - z), .05), mx(z - .06, -.75 - z, .03), .03), .05);
    // flared arches, cut out round the wheels
    for (let i = 0; i < 2; i++) { const r = Math.hypot(y - AXR[i] - .08, (z - AXZ[i]) * (z > AXZ[i] ? 1 : .93)), o = i ? 1.17 : 1.11, f = mx(mx(r - ARCH[i] - .11, x - o + .30 * Math.max(0, y - AXR[i] - .45), .10), mx(.56 - y, .3 - x, .05), .06); d = mn(d, f, .15); d = mx(d, -mx(Math.hypot(y - AXR[i] - .08, z - AXZ[i]) - ARCH[i], .50 - x, .04), .012); }
    // air intakes: ahead of the rear wheel, and the grille
    d = mx(d, -mx(mx(Math.abs(z + .30 + .35 * (y - .9)) - .10, Math.abs(y - .92) - .13, .05), .80 - x, .03), .03);
    return mx(d, -mx(mx(x - .46, Math.abs(y - .68) - .075, .04), 1.98 - z, .02), .02);
  };
})();
// surface nets: one vertex per cell that the surface passes through, joined to its neighbours, then pulled onto the exact surface
const carShell = (() => { const keep = {}; return (h = .054) => {
  if (keep[h]) return keep[h]; const cx = Math.ceil(1.28 / h), o = [0, .30, -2.16], n = [cx * 2 + 1, Math.ceil(1.62 / h), Math.ceil(4.46 / h)], F = new Float32Array(n[0] * n[1] * n[2]), id = (i, j, k) => (k * n[1] + j) * n[0] + i, f = carField;
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i <= n[0] >> 1; i++) F[id(i, j, k)] = F[id(n[0] - 1 - i, j, k)] = f((i - cx) * h, o[1] + j * h, o[2] + k * h);
  const X0 = -h * cx, P = new Map(), out = [];
  const grad = p => { const e = .006, g = [0, 1, 2].map(a => { const q = p.slice(), r = p.slice(); q[a] += e; r[a] -= e; return f(...q) - f(...r); }), l = Math.hypot(...g) || 1; return [g.map(v => v / l), l / (2 * e)]; };
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) { let m = 0, s = [0, 0, 0], c = 0; const v = q => F[id(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))]; for (let q = 0; q < 8; q++) if (v(q) < 0) m++; if (!m || m === 8) continue;
    for (let q = 0; q < 8; q++) for (let a = 0; a < 3; a++) { if (q >> a & 1) continue; const r = q | 1 << a, A = v(q), B = v(r); if (A < 0 === B < 0) continue; const t = A / (A - B), e = [q & 1, q >> 1 & 1, q >> 2]; e[a] += t; s = s.map((x, b) => x + e[b]); c++; }
    let p = [X0 + (i + s[0] / c) * h, o[1] + (j + s[1] / c) * h, o[2] + (k + s[2] / c) * h]; for (let t = 0; t < 3; t++) { const [g, l] = grad(p), D = clamp(f(...p) / l, -h / 3, h / 3); p = p.map((x, a) => x - g[a] * D); } P.set(id(i, j, k), { p, n: grad(p)[0] }); }
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) for (let a = 0; a < 3; a++) { const A = F[id(i, j, k)], B = F[id(i + (a === 0), j + (a === 1), k + (a === 2))]; if (A < 0 === B < 0) continue; const u = [[0, 1, 0], [0, 0, 1], [1, 0, 0]][a], w = [[0, 0, 1], [1, 0, 0], [0, 1, 0]][a], g = (s, t) => P.get(id(i - s * u[0] - t * w[0], j - s * u[1] - t * w[1], k - s * u[2] - t * w[2])), q = [g(1, 1), g(0, 1), g(0, 0), g(1, 0)]; if (q.some(z => !z)) continue; if (A >= 0) q.reverse(); out.push(q[0], q[1], q[2], q[0], q[2], q[3]); }
  return keep[h] = out; }; })();

function buggyBody(c1, c2, num, flag = c2) {
  const far = new Geo(); far.mat(c1, .3, 0, 10); far.raw(carShell(.12)); // a light version for shadows, reflections and cars more than 20 m away: it keeps the outline
  { far.mat(C.black, .62, 0, 3); far.slab(0, .40, .08, 1.10, .09, 2.5); far.slab(0, 1.79, .235, .92, .13, .09); for (const s of [1, -1]) { far.slab(s * .56, 1.32, -1.82, .03, .36, .2); far.slab(s * .86, 1.51, -1.90, .02, .20, .42); far.slab(s * .97, .43, .08, .07, .07, 1.0); far.slab(s * .98, .47, -1.96, .34, .40, .018); far.slab(s * .30, .74, -2.08, .10, .10, .16); }
    far.mat(c1, .3, 0, 0); for (const s of [1, -1]) far.slab(s * .98, 1.17, .56, .17, .12, .10); far.mat(c2, .3, 0, 0); far.slab(0, 1.505, -1.90, 1.70, .045, .34);
    far.mat([1, .95, .84], 1, 0, 6); for (const s of [1, -1]) far.slab(s * .31, 1.80, .275, .28, .09, .02); far.mat([1, .03, .01], 1, 0, 6); far.slab(0, 1.46, -2.076, .30, .016, .012); far.mat(C.black, .62, 0, 3); far.tube([[-.58, 1.10, -1.55], [-.60, 1.9, -1.64], [-.62, 2.95, -1.82]], [.034, .030, .024], 3);
    far.cloth((u, v) => [-.62, 2.93 - .50 * lerp(v, .5, u * .96), -1.82 - u * .95], 5, 3, (i, j) => j === 1 ? C.cream : flag, u => u, num); }
  const g = new Geo(), steel = () => g.mat([.09, .09, .10], .42, .8, 0), dark = () => g.mat(C.black, .62, 0, 3), alu = () => g.mat([.62, .62, .64], .26, 1, 4), red = [1, .03, .01], lamp = [1, .95, .84];
  g.mat(c1, .3, 0, 10); g.raw(carShell());
  // rubber lips round the arches
  dark(); for (const s of [1, -1]) for (let i = 0; i < 2; i++) { const o = i ? 1.165 : 1.105, pts = []; for (let k = 0; k <= 22; k++) { const a = -.02 + k / 22 * 3.18, y = AXR[i] + .08 + Math.sin(a) * ARCH[i]; pts.push([s * (o - .30 * Math.max(0, y - AXR[i] - .45) - .012), y, AXZ[i] + Math.cos(a) * ARCH[i]]); } g.tube(pts, .034, 6); }
  steel(); g.box(0, .40, .08, 1.10, .09, 2.5, .3);                               // floor
  for (const s of [1, -1]) { g.tube([[s * .86, .47, .72], [s * .97, .43, .55], [s * .97, .43, -.38], [s * .86, .47, -.52]], .036, 8); g.tube([[s * .97, .43, .1], [s * .70, .44, .1]], .024, 6); } // side steps
  // front: skid plate, bull bar and lamps
  alu(); g.quad([-.44, .36, 1.62], [.44, .36, 1.62], [.36, .57, 2.13], [-.36, .57, 2.13]);
  steel(); g.tube([[-.50, .50, 1.98], [-.50, .60, 2.17], [-.44, .86, 2.17], [-.30, .92, 2.15], [.30, .92, 2.15], [.44, .86, 2.17], [.50, .60, 2.17], [.50, .50, 1.98]], .026, 8); g.tube([[-.50, .59, 2.175], [.50, .59, 2.175]], .022, 8);
  for (const s of [1, -1]) { g.mat([.8, .02, .01], .5, 0, 0); g.tube([[s * .3, .50, 2.12], [s * .3, .47, 2.20], [s * .3, .53, 2.22], [s * .3, .56, 2.17]], .012, 6); // tow hooks
    // door mirrors
    g.mat(c1, .3, 0, 0); g.loft([[.90, .05], [.97, .085], [1.05, .075], [1.08, .04]].map(([x, r]) => Array.from({ length: 10 }, (_, k) => { const a = -k / 10 * 6.2832 * s; return [s * x, 1.17 + r * .75 * Math.sin(a), .56 + r * Math.cos(a) * .8]; }))); dark(); g.tube([[s * .80, 1.10, .56], [s * .93, 1.15, .56]], .018, 6);
    // mud flaps, tail exhausts
    dark(); g.box(s * .98, .47, -1.96, .34, .40, .018, .1); alu(); g.lathe([s * .30, .74, -2.06], [[.035, .12], [.052, .10], [.056, -.05], [.047, -.055], [.044, .05]], 16, 'z'); g.mat([.01, .01, .01], .9, 0, 3); g.lathe([s * .30, .74, -2.06], [[0, .02], [.045, .02]], 14, 'z'); }
  // light bar on the roof
  dark(); g.box(0, 1.735, .22, .98, .05, .05, .3); for (const x of [-.39, -.235, .235, .39]) { dark(); g.lathe([x, 1.80, .235], [[0, -.055], [.05, -.05], [.074, -.01], [.076, .028], [.066, .032]], 16, 'z'); g.mat(lamp, 1, 0, 6); g.lathe([x, 1.80, .235], [[0, .024], [.066, .024]], 16, 'z'); }
  // rear wing
  dark(); for (const s of [1, -1]) { g.loft([[1.14, -1.62, -1.88], [1.50, -1.74, -2.04]].map(([y, a, b]) => [[s * .56 - .012, y, b], [s * .56 + .012, y, b], [s * .56 + .012, y, a], [s * .56 - .012, y, a]])); g.box(s * .86, 1.51, -1.90, .02, .20, .42, .3); dark(); }
  g.mat(c2, .3, 0, 0); g.loft([-1, 1].map(s => Array.from({ length: 14 }, (_, k) => { const a = k / 14 * 6.2832, c = Math.cos(a); return [s * .85, 1.505 - c * .035 + Math.sin(a) * .026 * (1 + c * .5), -1.90 + c * .17]; })));
  g.mat(red, 1, 0, 6); g.box(0, 1.46, -2.076, .30, .016, .012, .2);              // high brake lamp
  // race number on roof and doors
  const seg = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' }, S = { a: [0, 1, 1, 0], b: [.5, .5, 0, 1], c: [.5, -.5, 0, 1], d: [0, -1, 1, 0], e: [-.5, -.5, 0, 1], f: [-.5, .5, 0, 1], g: [0, 0, 1, 0] };
  dark(); [...String(num)].forEach((d, i, a) => { for (const k of seg[d]) { const q = S[k], ox = (i - (a.length - 1) / 2) * .17; for (const s of [1, -1]) { const Y = .80 + q[1] * .085, Z = .32 - s * (ox * .75 + q[0] * .08); const at = [s * (sideAt(Y, Z) + .003), Y, Z, .008, q[3] ? .10 : .024, q[2] ? .10 : .024]; g.box(...at, .2); far.mat(C.black, .62, 0, 3); far.slab(...at); } } });
  g.tube([[-.58, 1.10, -1.55], [-.60, 1.9, -1.64], [-.62, 2.95, -1.82]], [.022, .018, .013], 5); // whip and pennant
  g.cloth((u, v) => [-.62, 2.93 - .50 * lerp(v, .5, u * .96), -1.82 - u * .95], 10, 3, (i, j) => j === 1 ? C.cream : flag, u => u, num);
  return { ...g.build(), far: far.build() };
}
// how far out the bodywork is at this height and length
const sideAt = (y, z) => { let a = .5, b = 1.3; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; carField(m, y, z) < 0 ? a = m : b = m; } return a; };

// wheel: a round shouldered tyre with staggered blocks on a five spoke alloy rim
function wheelGeo(r, w) {
  const g = new Geo(), h = w / 2, T = 6.28319, sh = r * .985; g.mat(C.rubber, .88, 0, 3, .5);
  g.lathe([0, 0, 0], [[r * .60, -h * .80], [r * .64, -h * .95], [r * .74, -h * 1.02], [r * .86, -h * .99], [r * .935, -h * .86], [r * .955, -h * .5], [r * .96, 0], [r * .955, h * .5], [r * .935, h * .86], [r * .86, h * .99], [r * .74, h * 1.02], [r * .64, h * .95], [r * .60, h * .80]], 40, 'x');
  const P = (R, x, a) => [x, R * Math.cos(a), R * Math.sin(a)], block = (a, da, x0, x1, tw, lo = .93, hi = 1) => g.loft([[lo, 1.12], [hi, 1]].map(([R, k]) => [P(r * R, x0, a - da * k), P(r * R, x1, a - da * k + tw), P(r * R, x1, a + da * k + tw), P(r * R, x0, a + da * k)]));
  for (let i = 0; i < 26; i++) { const a = i / 26 * T; for (const s of [1, -1]) { const q = a + (s > 0 ? T / 52 : 0); block(q, .072, s * h * .06, s * h * .40, -.05 * s); block(q + .05 * s, .078, s * h * .48, s * h * .93, -.03 * s, .915, .992); if (i % 2) block(q, .06, s * h * .92, s * h * 1.05, 0, .80, .93); } }
  // rim: barrel, lip, spokes, hub and nuts, on both faces
  for (const s of [1, -1]) { g.mat([.70, .70, .72], .20, 1, 4); g.lathe([0, 0, 0], [[r * .61, s * h * .82], [r * .645, s * h * .93], [r * .62, s * h * .99], [r * .585, s * h * .93], [r * .56, s * h * .55], [r * .555, 0]], 40, 'x');
    if (s < 0) continue;
    for (const o of [1, -1]) { g.mat([.11, .11, .12], .30, .85, 4); for (let i = 0; i < 5; i++) for (const e of [1, -1]) { const a = i / 5 * T, R0 = r * .13, R1 = r * .585; g.loft([[R0, .10 * e, .075, .60], [(R0 + R1) / 2, .155 * e, .058, .66], [R1, .20 * e, .062, .80]].map(([R, da, t, x]) => { const c = Math.cos(a + da), q = Math.sin(a + da), W = r * t; return [[o * h * (x - .22), -W], [o * h * (x - .22), W], [o * h * x, W * .62], [o * h * x, -W * .62]].map(([X, k]) => [X, R * c - k * q, R * q + k * c]); })); }
      g.mat([.70, .70, .72], .22, 1, 4); g.lathe([0, 0, 0], [[r * .20, o * h * .30], [r * .19, o * h * .62], [r * .12, o * h * .72], [0, o * h * .74]], 20, 'x'); g.mat([.75, .25, .05], .35, .8, 4); for (let i = 0; i < 5; i++) { const a = (i + .5) / 5 * T; g.lathe([o * h * .63, r * .145 * Math.cos(a), r * .145 * Math.sin(a)], [[0, -.01], [.014, -.01], [.014, .022], [0, .024]], 6, 'x'); } } }
  return g.build();
}
// the same wheel with a tenth of the triangles, for cars further away
function wheelFar(r, w) { const g = new Geo(), h = w / 2, T = 6.28319; g.mat(C.rubber, .88, 0, 3, .5); g.lathe([0, 0, 0], [[r * .60, -h * .9], [r * .86, -h], [r * .98, -h * .8], [r * .98, h * .8], [r * .86, h], [r * .60, h * .9]], 20, 'x');
  for (const o of [1, -1]) { g.mat([.03, .03, .032], .6, .3, 4); g.lathe([0, 0, 0], [[r * .6, o * h * .45], [0, o * h * .45]], 14, 'x'); g.mat([.70, .70, .72], .2, 1, 4); g.lathe([0, 0, 0], [[r * .65, o * h * .93], [r * .56, o * h * .9]], 20, 'x'); g.lathe([0, 0, 0], [[r * .19, o * h * .62], [0, o * h * .74]], 8, 'x');
    g.mat([.11, .11, .12], .30, .85, 4); for (let i = 0; i < 5; i++) { const a = i / 5 * T, P = (R, k) => [o * h * .74, R * Math.cos(a) - k * Math.sin(a), R * Math.sin(a) + k * Math.cos(a)]; g.quad(P(r * .13, -r * .10), P(r * .13, r * .10), P(r * .585, r * .16), P(r * .585, -r * .16)); } }
  return g.build(); }
// behind the wheel, steering but not spinning: brake disc, caliper and upright. Outside is +x
function brakeGeo(r) { const g = new Geo(); g.mat([.42, .40, .39], .30, 1, 4); g.lathe([0, 0, 0], [[r * .16, -.014], [r * .46, -.014], [r * .46, .014], [r * .16, .014]], 32, 'x'); g.mat([.70, .03, .02], .35, .1, 0); g.box(0, r * .24, -r * .34, .085, r * .30, r * .17, .3); g.mat([.10, .10, .11], .5, .7, 0); g.box(-.10, 0, 0, .12, .16, .12, .3); return g.build(); }
// suspension arm and spring, both one unit long along +z so they can be stretched between two moving points
function armGeo() { const g = new Geo(); g.mat([.13, .13, .14], .42, .8, 0); for (const s of [1, -1]) g.tube([[s * .20, 0, 0], [s * .02, 0, 1]], .026, 8); g.tube([[.12, 0, .4], [-.12, 0, .4]], .016, 6); g.lathe([0, 0, 1], [[0, -.05], [.045, -.05], [.045, .05], [0, .05]], 10); return g.build(); }
function coilGeo(c) { const g = new Geo(); g.mat([.55, .55, .57], .2, 1, 4); g.lathe([0, 0, 0], [[0, 0], [.017, 0], [.017, .6]], 10, 'z'); g.mat([.62, .45, .08], .3, .9, 4); g.lathe([0, 0, 0], [[.032, .48], [.032, 1], [0, 1]], 12, 'z'); g.mat(c, .32, 0, 0); g.tube(Array.from({ length: 61 }, (_, i) => { const a = i / 60 * 6.2832 * 6.5; return [.058 * Math.cos(a), .058 * Math.sin(a), .06 + .86 * i / 60]; }), .0105, 5, false); g.mat(C.black, .5, 0, 3); for (const z of [.04, .93]) g.lathe([0, 0, z], [[0, -.012], [.07, -.012], [.07, .012], [0, .012]], 14, 'z'); return g.build(); }
// The same shape measured on a coarse grid, wheels included, for the 3-D occlusion. The box matches OLO and OHI in shaders.js
function carBlock() { const n = [40, 26, 56], lo = [-2.6, -.4, -3.7], hi = [2.6, 2.9, 3.6], d = new Float32Array(n[0] * n[1] * n[2]), at = (a, i) => lerp(lo[a], hi[a], (i + .5) / n[a]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0] / 2; i++) { const x = Math.abs(at(0, i)), y = at(1, j), z = at(2, k); let v = carField(x, y, z); for (const w of [WH[0], WH[2]]) { const a = Math.hypot(y - w[2], z - w[1]) - w[2], b = Math.abs(x - w[0]) - w[3] / 2; v = Math.min(v, Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0)); }
    const o = (k * n[1] + j) * n[0]; d[o + i] = d[o + n[0] - 1 - i] = v; }
  return { n, d }; }
