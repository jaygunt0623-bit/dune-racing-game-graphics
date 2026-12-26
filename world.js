// Builds everything the player sees: dunes, track, rocks, oasis, props and buggies. No image files, all generated.
const N = 1024, SUN = norm([-.74, .36, .50]);
const LAKE = { x: 236, z: 706, r: 92 }, SALT = { x: 800, z: 330, r: 118 }, CANYON = { x: 742, z: 764, r: 165 };

function norm(v) { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => add(a, b, -1);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
function RNG(s) { return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const lin = h => [16, 8, 0].map(s => Math.pow((h >> s & 255) / 255, 2.2));

// periodic gradient noise, so the desert tiles forever with no edge
const G = (() => { const r = RNG(7), p = new Uint8Array(512), gx = new Float32Array(256), gz = new Float32Array(256);
  for (let i = 0; i < 256; i++) { p[i] = i; const a = r() * 6.2832; gx[i] = Math.cos(a); gz[i] = Math.sin(a); }
  for (let i = 255; i > 0; i--) { const j = r() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  return (x, z, per) => { let X = Math.floor(x), Z = Math.floor(z); const f = x - X, g = z - Z; const m = v => ((v % per) + per) % per;
    const x0 = m(X), x1 = m(X + 1), z0 = m(Z), z1 = m(Z + 1), o = per & 255;
    const h = (a, b, u, v) => { const k = p[p[a + o & 255] + b & 255]; return gx[k] * u + gz[k] * v; };
    const u = f * f * f * (f * (f * 6 - 15) + 10), v = g * g * g * (g * (g * 6 - 15) + 10);
    return 1.41 * lerp(lerp(h(x0, z0, f, g), h(x1, z0, f - 1, g), u), lerp(h(x0, z1, f, g - 1), h(x1, z1, f - 1, g - 1), u), v); }; })();

// ---------- track centre line ----------
const TRACK = (() => {
  const c = [[512, 150], [640, 138], [762, 186], [846, 300], [826, 428], [716, 486], [690, 590], [776, 680], [752, 806], [622, 868], [506, 806], [404, 858], [268, 842], [186, 744], [214, 616], [318, 566], [346, 456], [246, 384], [180, 276], [256, 172], [386, 178]];
  const raw = [], n = c.length;
  for (let i = 0; i < n; i++) for (let k = 0; k < 40; k++) { const t = k / 40, a = c[(i + n - 1) % n], b = c[i], d = c[(i + 1) % n], e = c[(i + 2) % n];
    raw.push([0, 1].map(j => .5 * (2 * b[j] + (d[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * d[j] - e[j]) * t * t + (3 * b[j] - a[j] - 3 * d[j] + e[j]) * t * t * t))); }
  let L = 0; const acc = [0]; for (let i = 0; i < raw.length; i++) { const q = raw[(i + 1) % raw.length]; L += Math.hypot(q[0] - raw[i][0], q[1] - raw[i][1]); acc.push(L); }
  const cnt = Math.round(L / 2), step = L / cnt, x = new Float32Array(cnt), z = new Float32Array(cnt), dx = new Float32Array(cnt), dz = new Float32Array(cnt), k = new Float32Array(cnt), h = new Float32Array(cnt);
  for (let i = 0, j = 0; i < cnt; i++) { const s = i * step; while (acc[j + 1] < s) j++; const t = (s - acc[j]) / (acc[j + 1] - acc[j]), a = raw[j], b = raw[(j + 1) % raw.length]; x[i] = lerp(a[0], b[0], t); z[i] = lerp(a[1], b[1], t); }
  for (let i = 0; i < cnt; i++) { const a = (i + cnt - 1) % cnt, b = (i + 1) % cnt, l = Math.hypot(x[b] - x[a], z[b] - z[a]); dx[i] = (x[b] - x[a]) / l; dz[i] = (z[b] - z[a]) / l; }
  for (let i = 0; i < cnt; i++) { const a = (i + cnt - 4) % cnt, b = (i + 4) % cnt; k[i] = (dx[a] * dz[b] - dz[a] * dx[b]) / (8 * step); }
  return { n: cnt, len: L, step, x, z, dx, dz, k, h, half: 8.5 };
})();
const PAD = (() => { const i = 6; return { x: TRACK.x[i] - TRACK.dz[i] * 33, z: TRACK.z[i] + TRACK.dx[i] * 33, r: 17 }; })();

// ---------- height field ----------
function buildTerrain() {
  const H = new Float32Array(N * N), geo = new Float32Array(N * N * 4), mat = new Uint8Array(N * N * 4), rockM = new Float32Array(N * N);
  const prof = t => { t -= Math.floor(t); if (t < .68) { t /= .68; return t * t * (3 - 2 * t); } t = (1 - t) / .32; return t * t * (3 - 2 * t) * .5 + t * .5; };
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const u = x / N, v = z / N, big = G(u * 3, v * 3, 3), mid = G(u * 8, v * 8, 8), w = big * .85 + mid * .22;
    const m = .5 + .5 * G(u * 5 + .5, v * 5, 5);
    let h = 4 + 5 * (.5 + .5 * G(u * 4, v * 4 + .3, 4)) + (9 + 15 * m) * prof(u * 7 + v * 3 + w) + 2.6 * (1 - m * .6) * prof(u * 19 - v * 4 + mid * .7 + w) + .5 * G(u * 40, v * 40, 40);
    const ds = Math.hypot(x - SALT.x, z - SALT.z) + 14 * mid; h = lerp(h, 3.2, sstep(SALT.r + 45, SALT.r - 25, ds));
    const dp = Math.hypot(x - PAD.x, z - PAD.z); h = lerp(h, 6.5, sstep(44, 12, dp));
    const dc = Math.hypot(x - CANYON.x, z - CANYON.z), c = sstep(CANYON.r, CANYON.r - 45, dc);
    if (c > 0) { h = lerp(h, 7, c * .8); const q = G(u * 14, v * 14, 14) + .4 * G(u * 37, v * 37, 37); const cl = sstep(-.12, .02, q) * 11 + sstep(.12, .24, q) * 9 + sstep(.36, .46, q) * 7; h += cl * c * (.85 + .15 * G(u * 90, v * 90, 90)); rockM[z * N + x] = c * sstep(.5, 4, cl); }
    const dl = Math.hypot(x - LAKE.x, z - LAKE.z) + 10 * mid + 5 * G(u * 22, v * 22, 22);
    h = lerp(h, 2.2, sstep(190, 100, dl)); h = lerp(h, -2.7 + .8 * mid, sstep(LAKE.r, LAKE.r * .42, dl));
    H[z * N + x] = h;
  }
  // smooth height profile along the track, then blend the dunes down to it
  const T = TRACK, th = new Float32Array(T.n); for (let i = 0; i < T.n; i++) th[i] = H[(T.z[i] | 0) * N + (T.x[i] | 0)];
  for (let i = 0; i < T.n; i++) { let s = 0, w = 0; for (let k = -16; k <= 16; k++) { const g = Math.exp(-k * k / 60); s += g * Math.max(th[(i + k + T.n) % T.n], -.5); w += g; } T.h[i] = Math.max(s / w, -.46); }
  // ease the crests that would throw a fast buggy off the road. The four real jumps come after this
  for (let p = 0; p < 400; p++) { let n = 0; const o = T.h.slice(); for (let i = 0; i < T.n; i++) { const a = o[(i + T.n - 1) % T.n], b = o[(i + 1) % T.n], bend = (a + b - 2 * o[i]) / T.step ** 2 * 1700; if (bend < -17 || bend > 45) { n++; for (let k = -2; k <= 2; k++) { const j = (i + k + T.n) % T.n; T.h[j] = lerp(T.h[j], (o[(j + T.n - 1) % T.n] + o[(j + 1) % T.n]) / 2, .5); } } } if (!n) break; }
  for (const f of [.045, .235, .345, .90]) { const i0 = Math.round(f * T.n); for (let k = 0; k < 24; k++) { const b = k < 16 ? sstep(0, 1, k / 16) : 1 - sstep(0, 1, (k - 16) / 8); T.h[(i0 + k) % T.n] += b * 2.3; } }
  const near = new Float32Array(N * N).fill(1e9), idx = new Int16Array(N * N), R = 40;
  for (let i = 0; i < T.n; i++) for (let z = Math.max(0, T.z[i] - R | 0); z < T.z[i] + R; z++) for (let x = Math.max(0, T.x[i] - R | 0); x < T.x[i] + R; x++) { const d = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2, o = z * N + x; if (d < near[o]) { near[o] = d; idx[o] = i; } }
  const trk = new Float32Array(N * N);
  for (let o = 0; o < N * N; o++) if (near[o] < R * R) { const i = idx[o], x = o % N, z = o / N | 0, a = (x - T.x[i]) * T.dx[i] + (z - T.z[i]) * T.dz[i], l = Math.abs((x - T.x[i]) * T.dz[i] - (z - T.z[i]) * T.dx[i]); const j = (i + (a > 0 ? 1 : T.n - 1)) % T.n, h = lerp(T.h[i], T.h[j], clamp(Math.abs(a) / T.step, 0, 1));
    const rk = rockM[o], w = sstep(lerp(38, 21, rk), T.half + 2, l); H[o] = lerp(H[o], h, w); rockM[o] *= 1 - w; trk[o] = sstep(T.half + 1.5, T.half - 2.5, l + 1.6 * G(x / N * 128, z / N * 128, 128)); }
  // level paddock beside the start line
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const o = z * N + x, d = Math.hypot(x - PAD.x, z - PAD.z); if (d < 46 && near[o] > 100) H[o] = lerp(H[o], T.h[6] + .1, sstep(46, 19, d) * sstep(10.5, 17, Math.sqrt(near[o]))); }
  // sweep shadows toward the light: S = height of the shadow volume above each point
  const S = new Float32Array(H), dzs = SUN[2] / Math.abs(SUN[0]), drop = SUN[1] / Math.abs(SUN[0]), sx = SUN[0] < 0 ? 1 : -1;
  for (let p = 0; p < N * 1.6; p++) { const x = ((sx > 0 ? p : N - 1 - p) % N + N) % N, xp = (x - sx + N) % N;
    for (let z = 0; z < N; z++) { const q = z + dzs + N, zi = Math.floor(q), f = q - zi, a = (zi % N) * N + xp, b = ((zi + 1) % N) * N + xp; S[z * N + x] = Math.max(lerp(Math.max(H[a], p ? S[a] : -99), Math.max(H[b], p ? S[b] : -99), f) - drop, H[z * N + x] - 6); } }
  // wide blur of the height gives large scale occlusion in the hollows
  const blur = new Float32Array(H), tmp = new Float32Array(N * N), br = 7;
  for (const [a, b, s, t] of [[blur, tmp, 1, N], [tmp, blur, N, 1]]) for (let i = 0; i < N; i++) { let sum = 0; for (let k = -br; k <= br; k++) sum += a[i * t + ((k + N) % N) * s]; for (let k = 0; k < N; k++) { b[i * t + k * s] = sum / (2 * br + 1); sum += a[i * t + ((k + br + 1) % N) * s] - a[i * t + ((k - br + N) % N) * s]; } }
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const o = z * N + x, hx = (H[z * N + (x + 1) % N] - H[z * N + (x + N - 1) % N]) / 2, hz = (H[((z + 1) % N) * N + x] - H[((z + N - 1) % N) * N + x]) / 2, l = 1 / Math.hypot(hx, 1, hz), i = o * 4;
    geo[i] = -hx * l; geo[i + 1] = -hz * l; geo[i + 2] = S[o]; geo[i + 3] = H[o];
    const mid = G(x / N * 8, z / N * 8, 8) * 14 + 3 * G(x / N * 60, z / N * 60, 60); mat[i] = trk[o] * 255; mat[i + 1] = 255 * sstep(SALT.r + 2, SALT.r - 14, Math.hypot(x - SALT.x, z - SALT.z) + mid) * (1 - trk[o] * .55); mat[i + 2] = 255 * clamp(rockM[o] * 1.3, 0, 1); mat[i + 3] = 255 * clamp(1 - (blur[o] - H[o]) * .13, .35, 1); }
  return { H, geo, mat };
}
let HM; // height lookup, same bilinear rule as the vertex shader
function hAt(x, z) { const X = Math.floor(x), Z = Math.floor(z), u = x - X, v = z - Z, a = X & 1023, b = X + 1 & 1023, c = (Z & 1023) * N, d = (Z + 1 & 1023) * N; return lerp(lerp(HM[c + a], HM[c + b], u), lerp(HM[d + a], HM[d + b], u), v); }

// ---------- geometry builder: triangles in, creased normals out ----------
class Geo {
  constructor() { this.t = []; this.m = null; this.s = { c: [.5, .5, .5], r: .5, m: 0, t: 0, cr: .72 }; }
  mat(c, r = .5, m = 0, t = 0, cr = .72) { this.s = { c, r, m, t, cr }; return this; }
  xf(p) { const m = this.m; return m ? [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]] : p; }
  at(x, y, z, yaw = 0, sc = 1, pitch = 0, roll = 0) { const c = Math.cos(yaw), s = Math.sin(yaw), a = Math.cos(pitch), b = Math.sin(pitch), e = Math.cos(roll), f = Math.sin(roll);
    const R = [[c * e + s * b * f, -c * f + s * b * e, s * a], [a * f, a * e, -b], [-s * e + c * b * f, s * f + c * b * e, c * a]]; this.m = [...R[0].map(v => v * sc), x, ...R[1].map(v => v * sc), y, ...R[2].map(v => v * sc), z]; return this; }
  tri(a, b, c, aux) { this.t.push({ p: [this.xf(a), this.xf(b), this.xf(c)], s: this.s, x: aux }); }
  quad(a, b, c, d, x) { this.tri(a, b, c, x && [x[0], x[1], x[2]]); this.tri(a, c, d, x && [x[0], x[2], x[3]]); }
  loft(sec, cap = true) { for (let i = 0; i < sec.length - 1; i++) { const a = sec[i], b = sec[i + 1], n = a.length; for (let k = 0; k < n; k++) this.quad(a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]); }
    if (cap) for (const [s, f] of [[sec[0], 1], [sec[sec.length - 1], 0]]) for (let k = 1; k < s.length - 1; k++) f ? this.tri(s[0], s[k + 1], s[k]) : this.tri(s[0], s[k], s[k + 1]); }
  // chamfered box
  box(x, y, z, w, h, d, b = .12) { w /= 2; h /= 2; d /= 2; b = Math.min(w, h, d) * 2 * b; const ring = (zz, e) => { const W = w - e, H = h - e; return [[-W + b, -H], [W - b, -H], [W, -H + b], [W, H - b], [W - b, H], [-W + b, H], [-W, H - b], [-W, -H + b]].map(q => [x + q[0], y + q[1], z + zz]); };
    this.loft([ring(-d, b), ring(-d + b, 0), ring(d - b, 0), ring(d, b)]); }
  tube(pts, r, n = 8, cap = true) { const rr = Array.isArray(r) ? r : pts.map(() => r); let U = null; const sec = pts.map((p, i) => { const d = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)])); if (!U) U = Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0]; const s = norm(cross(d, U)); U = cross(s, d); return Array.from({ length: n }, (_, k) => { const a = k / n * 6.28319; return add(add(p, s, Math.cos(a) * rr[i]), U, Math.sin(a) * rr[i]); }); }); this.loft(sec, cap); }
  // spin a [radius, offset] outline round an axis
  lathe(o, prof, n = 24, ax = 'y') { const ring = Array.from({ length: n }, (_, k) => { const a = k / n * 6.28319, c = Math.cos(a), s = Math.sin(a); return prof.map(([r, h]) => ax === 'y' ? [o[0] + r * c, o[1] + h, o[2] + r * s] : ax === 'x' ? [o[0] + h, o[1] + r * c, o[2] + r * s] : [o[0] + r * c, o[1] + r * s, o[2] + h]); });
    for (let k = 0; k < n; k++) for (let i = 0; i < prof.length - 1; i++) { const A = ring[k], B = ring[(k + 1) % n]; if (prof[i][0] < 1e-5) this.tri(A[i], A[i + 1], B[i + 1]); else if (prof[i + 1][0] < 1e-5) this.tri(A[i], A[i + 1], B[i]); else this.quad(A[i], A[i + 1], B[i + 1], B[i]); } }
  ball(x, y, z, r, n = 14, sy = 1) { this.lathe([x, y, z], Array.from({ length: n / 2 + 1 }, (_, i) => { const a = i / (n / 2) * Math.PI; return [i % (n / 2) ? Math.sin(a) * r : 0, -Math.cos(a) * r * sy]; }), n); }
  // cloth: p(u,v) surface, loose(u) says how freely it flaps, colour may vary per cell
  cloth(p, nu, nv, col, loose, ph = 0) { for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const u = i / nu, v = j / nv, U = (i + 1) / nu, V = (j + 1) / nv; this.mat(col(i, j, (u + U) / 2, (v + V) / 2), .85, 0, 2, -2); const q = (a, b) => [loose(a, b), ph]; this.quad(p(u, v), p(U, v), p(U, V), p(u, V), [q(u, v), q(U, v), q(U, V), q(u, V)]); } }
  build() { const T = this.t, map = new Map(), K = p => Math.round(p[0] * 500) + ',' + Math.round(p[1] * 500) + ',' + Math.round(p[2] * 500);
    for (const f of T) { const n = cross(sub(f.p[1], f.p[0]), sub(f.p[2], f.p[0])), l = Math.hypot(...n); f.n = n; f.u = l > 1e-12 ? n.map(v => v / l) : [0, 1, 0]; f.k = f.p.map(K); for (const k of f.k) { let a = map.get(k); if (!a) map.set(k, a = []); a.push(f); } }
    const o = new Float32Array(T.length * 42); let i = 0, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const f of T) for (let c = 0; c < 3; c++) { let n = [0, 0, 0]; for (const g of map.get(f.k[c])) if (dot(g.u, f.u) > f.s.cr) n = add(n, g.n); n = norm(n); const p = f.p[c], s = f.s, x = f.x ? f.x[c] : [0, 0]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } o.set([...p, ...n, ...s.c, s.r, s.m, s.t, ...x], i); i += 14; }
    return { data: o, count: T.length * 3, c: lo.map((v, k) => (v + hi[k]) / 2), r: Math.hypot(...sub(hi, lo)) / 2 }; }
}

const C = { red: lin(0xd42a1c), teal: lin(0x0f6f78), cream: lin(0xf3e6cf), black: [.018, .018, .02], steel: [.55, .55, .56], chrome: [.92, .90, .87], rubber: [.022, .021, .02], rock: [.52, .235, .12], bark: [.20, .115, .06], leaf: [.13, .22, .035], stone: [.55, .40, .26], yellow: lin(0xf2b705) };

// ---------- buggy ----------
const WH = [[.98, 1.42, .47, .30], [-.98, 1.42, .47, .30], [1.0, -1.22, .54, .40], [-1.0, -1.22, .54, .40]]; // x, z, radius, width
function buggyBody(c1, c2, num, flag = c2) {
  const g = new Geo(), paint = () => g.mat(c1, .30, .0, 0), trim = () => g.mat(c2, .35, 0, 0), steel = () => g.mat([.10, .10, .11], .42, .8, 0), chrome = () => g.mat(C.chrome, .07, 1, 4), dark = () => g.mat(C.black, .7, 0, 3);
  const sec = (z, w, y, h, t = .72, b = .8) => [[-w * b, y - h, z], [w * b, y - h, z], [w, y - h * .35, z], [w, y + h * .2, z], [w * t, y + h * .85, z], [w * t * .55, y + h, z], [-w * t * .55, y + h, z], [-w * t, y + h * .85, z], [-w, y + h * .2, z], [-w, y - h * .35, z]];
  paint(); g.loft([sec(2.02, .26, .66, .07), sec(1.86, .36, .68, .13), sec(1.45, .46, .74, .19), sec(.95, .56, .82, .25), sec(.48, .64, .90, .29), sec(.40, .60, .90, .27)]);
  trim(); g.loft([sec(1.90, .10, .815, .012, .8), sec(1.45, .15, .935, .012, .8), sec(.95, .18, 1.075, .012, .8), sec(.5, .20, 1.195, .012, .8)]);
  steel(); g.box(0, .40, .1, 1.05, .10, 3.1, .3);                                   // floor
  paint(); for (const s of [1, -1]) { g.loft([sec(.62, .10, .60, .10), sec(.4, .17, .62, .20), sec(-.45, .20, .64, .23), sec(-.82, .15, .68, .16)].map(r => r.map(p => [p[0] + s * .70, p[1], p[2]])));
    g.loft([[-.55, .80], [-.32, 1.03], [0, 1.12], [.32, 1.04], [.50, .86]].map(([z, y]) => [[-.15, 0], [.17, 0], [.17, .035], [-.15, .035]].map(q => [s * .98 + q[0], y + q[1] - .03, 1.42 - z]))); // front fender
    g.loft([[-.62, .86], [-.36, 1.13], [0, 1.23], [.36, 1.14], [.60, .92]].map(([z, y]) => [[-.20, 0], [.22, 0], [.22, .035], [-.20, .035]].map(q => [s * 1.0 + q[0], y + q[1] - .03, -1.22 - z]))); }
  dark(); g.box(0, .78, -.98, .80, .46, .72, .15); chrome();                        // engine
  for (const s of [1, -1]) { for (let i = 0; i < 3; i++) g.lathe([s * .30, 1.0, -.76 - i * .21], [[0, 0], [.095, 0], [.095, .05], [.075, .06], [.075, .09], [.095, .10], [.095, .15], [.05, .19], [0, .19]], 12);
    g.tube([[s * .42, .86, -.80], [s * .56, .84, -1.0], [s * .55, .90, -1.45], [s * .46, 1.12, -1.78], [s * .44, 1.42, -1.95]], [.055, .06, .065, .07, .085], 12); for (let i = 0; i < 2; i++) g.tube([[s * .40, .86, -.97 - i * .21], [s * .5, .85, -1.08 - i * .2], [s * .55, .885, -1.38]], .042, 8); }
  g.lathe([0, 1.10, -.98], [[0, 0], [.20, 0], [.23, .05], [.23, .15], [.18, .19], [0, .20]], 20);
  steel(); const roll = [[.62, .98, .62], [.56, 1.42, .28], [.50, 1.74, -.04], [.50, 1.78, -.70], [.56, 1.40, -1.18], [.60, .92, -1.62]], mir = p => p.map(q => [-q[0], q[1], q[2]]);
  for (const f of [p => p, mir]) { g.tube(f(roll), .036, 8); g.tube(f([[.50, 1.77, -.72], [.58, .72, -.62]]), .036); g.tube(f([[.64, 1.0, .50], [.68, 1.02, -.60], [.58, 1.32, -1.24]]), .032); g.tube(f([[.50, 1.76, -.70], [0, 1.02, -1.5]]), .028); g.tube(f([[.62, .74, 1.1], [.70, .60, 1.42], [.80, .52, 1.42]]), .035); }
  for (const i of [1, 2, 3, 4]) g.tube([roll[i], mir([roll[i]])[0]], .032); g.tube([[.60, .92, -1.62], [-.60, .92, -1.62]], .036);
  for (const s of [1, -1]) for (const [z, y] of [[1.42, .47], [-1.22, .54]]) { g.tube([[s * .38, y + .02, z + .22], [s * .86, y, z]], .030); g.tube([[s * .38, y + .02, z - .22], [s * .86, y, z]], .030); }
  for (const s of [1, -1]) { trim(); for (const [z, y, t] of [[1.42, .50, 1.05], [-1.22, .56, 1.22]]) g.tube(Array.from({ length: 13 }, (_, i) => { const a = i * 1.9, k = i / 12; return [lerp(s * .78, s * .55, k) + .055 * Math.cos(a), lerp(y, t - .12, k), z + .055 * Math.sin(a)]; }), .015, 5, false); }
  steel(); g.tube([[-.42, .50, 1.98], [-.44, .62, 2.16], [-.3, .74, 2.20], [.3, .74, 2.20], [.44, .62, 2.16], [.42, .50, 1.98]], .035); g.tube([[-.44, .60, 2.17], [.44, .60, 2.17]], .028);
  g.mat(C.steel, .35, .9, 5); g.quad([-.40, .38, 1.65], [.40, .38, 1.65], [.30, .62, 2.12], [-.30, .62, 2.12]);
  paint(); g.loft([[.02, 1.775], [-.2, 1.815], [-.55, 1.835], [-.74, 1.82]].map(([z, y]) => [[-.48, y - .015, z], [.48, y - .015, z], [.48, y + .02, z], [.3, y + .035, z], [-.3, y + .035, z], [-.48, y + .02, z]])); // roof
  g.mat(C.cream, .5); g.box(0, 1.872, -.42, .52, .012, .42, .4); g.box(.905, .68, -.18, .02, .26, .36, .4); g.box(-.905, .68, -.18, .02, .26, .36, .4);
  const seg = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' }, S = { a: [0, 1, 1, 0], b: [.5, .5, 0, 1], c: [.5, -.5, 0, 1], d: [0, -1, 1, 0], e: [-.5, -.5, 0, 1], f: [-.5, .5, 0, 1], g: [0, 0, 1, 0] };
  dark(); [...String(num)].forEach((d, i, a) => { for (const k of seg[d]) { const q = S[k], ox = (i - (a.length - 1) / 2) * .19; g.box(-(ox + q[0] * .11), 1.882, -.42 + q[1] * .13, q[2] ? .13 : .03, .012, q[3] ? .15 : .03, .2); for (const s of [1, -1]) g.box(s * .918, .68 + q[1] * .085, -.18 - s * (ox * .75 + q[0] * .08), .01, q[3] ? .10 : .024, q[2] ? .10 : .024, .2); } });
  dark(); for (const s of [.27, -.27]) { g.box(s, .62, -.28, .40, .16, .46, .3); g.loft([[.52, -.50], [.95, -.60], [1.28, -.66], [1.36, -.66]].map(([y, z], i) => { const w = [.2, .21, .15, .1][i]; return [[s - w, y, z], [s + w, y, z], [s + w * .9, y, z + .13], [s - w * .9, y, z + .13]]; })); }
  g.mat(c2, .8, 0, 3); g.loft([[.68, .14, .11], [.95, .20, .12], [1.14, .21, .10], [1.22, .08, .07]].map(([y, w, d]) => Array.from({ length: 10 }, (_, k) => { const a = k / 10 * 6.2832; return [.27 + w * Math.cos(a), y, -.36 + d * Math.sin(a)]; }))); // driver
  for (const s of [1, -1]) g.tube([[.27 + s * .19, 1.12, -.36], [.27 + s * .24, .95, -.14], [.27 + s * .12, .98, .13]], .048); g.tube([[.27, .66, -.3], [.2, .74, .05], [.2, .55, .35]], .07);
  g.mat(C.cream, .18, 0, 0); g.ball(.27, 1.36, -.36, .155, 18, 1.08); g.mat(C.black, .05, .4, 8); g.ball(.27, 1.375, -.338, .150, 18, .42);
  dark(); g.tube(Array.from({ length: 15 }, (_, i) => { const a = i / 14 * 6.2832; return [.27 + .13 * Math.cos(a), 1.0 + .11 * Math.sin(a), .16 - .05 * Math.sin(a)]; }), .014, 6, false); g.tube([[.27, 1.0, .16], [.27, .90, .42]], .02);
  for (const x of [-.36, -.12, .12, .36]) { chrome(); g.lathe([x, 1.90, .02], [[0, -.10], [.05, -.10], [.085, 0], [.092, .03], [.08, .03]], 14, 'z'); g.mat([1, .93, .74], 1, 0, 6); g.lathe([x, 1.90, .02], [[0, .022], [.08, .022]], 14, 'z'); }
  for (const s of [1, -1]) { chrome(); g.lathe([s * .36, .82, 1.80], [[0, -.12], [.06, -.10], [.095, 0], [.10, .04], [.085, .04]], 16, 'z'); g.mat([1, .93, .74], 1, 0, 6); g.lathe([s * .36, .82, 1.80], [[0, .03], [.086, .03]], 16, 'z'); g.mat([1, .03, .01], 1, 0, 6); g.box(s * .52, .98, -1.66, .15, .07, .03, .2); }
  dark(); g.tube([[-.58, .95, -1.55], [-.60, 1.9, -1.62], [-.62, 2.95, -1.82]], [.013, .01, .006], 5);             // whip and pennant
  g.cloth((u, v) => [-.62, 2.93 - .50 * lerp(v, .5, u * .96), -1.82 - u * .95], 10, 3, (i, j) => j === 1 ? C.cream : flag, u => u, num);
  return g.build();
}
function wheelGeo(r, w) {
  const g = new Geo(), h = w / 2; g.mat(C.rubber, .92, 0, 3, .55); g.lathe([0, 0, 0], [[r * .60, -h * .86], [r * .78, -h], [r * .93, -h * .92], [r * .965, -h * .6], [r * .975, 0], [r * .965, h * .6], [r * .93, h * .92], [r * .78, h], [r * .60, h * .86]], 30, 'x');
  for (let i = 0; i < 20; i++) for (const s of [1, -1]) { const a = (i + (s > 0 ? .5 : 0)) / 20 * 6.2832, c = Math.cos(a), q = Math.sin(a), P = (R, x, t) => [x, R * c - t * q, R * q + t * c], b = r * .95, e = r * 1.02; g.loft([[b, .05], [e, .034]].map(([R, t]) => [P(R, s * h * .12, -t), P(R, s * h * .98, -t - .03 * s), P(R, s * h * .98, t - .03 * s), P(R, s * h * .12, t)])); }
  g.mat([.72, .72, .74], .24, 1, 4); for (const s of [1, -1]) { g.lathe([0, 0, 0], [[r * .62, s * h * .86], [r * .62, s * h * .98], [r * .57, s * h * .98], [r * .52, s * h * .45], [r * .16, s * h * .40], [r * .15, s * h * .72], [0, s * h * .76]], 24, 'x'); }
  g.mat(C.black, .5, 0, 3); for (let i = 0; i < 6; i++) { const a = i / 6 * 6.2832; for (const s of [1, -1]) g.box(s * h * .45, r * .34 * Math.cos(a), r * .34 * Math.sin(a), .03, r * .17, r * .17, .4); }
  return g.build();
}

// ---------- scenery ----------
function buildProps() {
  const rnd = RNG(42), cells = new Map(), col = [], T = TRACK;
  const cell = (x, z) => { const k = (x / 72 | 0) + ',' + (z / 72 | 0); let g = cells.get(k); if (!g) cells.set(k, g = new Geo()); return g; };
  const trackDist = (x, z) => { let m = 1e9; for (let i = 0; i < T.n; i += 3) m = Math.min(m, (T.x[i] - x) ** 2 + (T.z[i] - z) ** 2); return Math.sqrt(m); };
  const ico = (() => { const t = (1 + Math.sqrt(5)) / 2; let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm), f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]].map(a => a.map(i => v[i])); const sub1 = F => F.flatMap(([a, b, c]) => { const m = (p, q) => norm(add(p, q)), x = m(a, b), y = m(b, c), z = m(c, a); return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]]; }); const L1 = sub1(f), L2 = sub1(L1); return [f, L1, L2, sub1(L2)]; })();
  const n3 = (p, s, o) => G(p[0] * s + o, p[1] * s + p[2] * s * .7 + o, 256) + G(p[2] * s - o, p[0] * s * .6 - p[1] * s, 256);
  function rock(x, z, r, sq = .75, lod = 2, y = null, hard = true) { const g = cell(x, z), o = rnd() * 99, yaw = rnd() * 6.28, sx = .8 + rnd() * .5; const h = y ?? hAt(x, z); g.mat(C.rock, .86, 0, 1, .80); g.at(x, h + r * sq * .28, z, yaw, r);
    for (const f of ico[lod]) g.tri(...f.map(p => { let k = 1 + .26 * n3(p, 1.3, o) + .10 * n3(p, 3.7, o); const q = [p[0] * k * sx, p[1] * k * sq, p[2] * k]; q[1] = lerp(q[1], Math.round(q[1] * 5) / 5, .45); return q; })); g.m = null; if (hard) col.push([x, z, r * .92]); }
  for (let i = 0; i < 190; i++) { const a = rnd() < .45, x = a ? CANYON.x + (rnd() - .5) * 320 : rnd() * N, z = a ? CANYON.z + (rnd() - .5) * 300 : rnd() * N, r = .6 + rnd() ** 3 * 5.5, d = trackDist(x, z); if (d < T.half + 5 + r || Math.hypot(x - PAD.x, z - PAD.z) < 26 || Math.hypot(x - LAKE.x, z - LAKE.z) < 112) continue; rock(x, z, r, .55 + rnd() * .5, r > 2 ? 3 : 2); if (r > 1.6) for (let k = 0; k < 3; k++) { const b = rnd() * 6.28, q = r * (1.1 + rnd() * .5); if (trackDist(x + Math.cos(b) * q, z + Math.sin(b) * q) > T.half + 4) rock(x + Math.cos(b) * q, z + Math.sin(b) * q, r * (.15 + rnd() * .2), .7, 1, null, false); } }
  // frame of the track at sample i, side offset o (+ is left)
  const side = (i, o) => { i = (i % T.n + T.n) % T.n; return [T.x[i] + T.dz[i] * o, T.z[i] - T.dx[i] * o]; }, yawAt = i => Math.atan2(T.dx[(i + T.n) % T.n], T.dz[(i + T.n) % T.n]);

  // natural stone arch across the canyon
  let ai = 0, best = 1e9; for (let i = 0; i < T.n; i++) { const d = Math.hypot(T.x[i] - 775, T.z[i] - 745); if (d < best) { best = d; ai = i; } }
  { const x = T.x[ai], z = T.z[ai], y = T.h[ai], g = cell(x, z); g.mat(C.rock, .86, 0, 1, .74).at(x, y, z, yawAt(ai)); const nu = 44, nv = 18, P = []; for (let i = 0; i <= nu; i++) { const u = i / nu, a = Math.PI * (u * 1.24 - .12), c = [Math.cos(a) * 17, Math.sin(a) * 13.5 - .5, 0], k = 1.15 - .45 * Math.sin(clamp(a, 0, Math.PI)), row = []; for (let j = 0; j < nv; j++) { const b = j / nv * 6.2832, dir = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)]; let p = add(c, dir, 4.6 * k); const n = n3(p, .16, 5) * 1.7 + n3(p, .45, 9) * .6; p = add(p, dir, n); p[1] = lerp(p[1], Math.round(p[1] / 1.3) * 1.3, .4); row.push(p); } P.push(row); } for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) g.quad(P[i][j], P[i + 1][j], P[i + 1][(j + 1) % nv], P[i][(j + 1) % nv]); g.m = null; for (const s of [1, -1]) { const q = side(ai, s * 17); col.push([q[0], q[1], 5.5]); } }

  // start gantry with cloth banner
  { const i = 0, x = T.x[i], z = T.z[i], y = T.h[i], g = cell(x, z); g.at(x, y, z, yawAt(i)); g.mat([.42, .16, .07], .8, .4, 5); for (const s of [1, -1]) { for (const [a, b] of [[-.4, -.4], [.4, -.4], [-.4, .4], [.4, .4]]) g.tube([[s * 11 + a, -1, b], [s * 11 + a, 8.6, b]], .075, 8); for (let k = 0; k < 7; k++) for (const [a, b, c, d] of [[-.4, -.4, .4, -.4], [.4, .4, -.4, .4], [-.4, .4, -.4, -.4], [.4, -.4, .4, .4]]) g.tube([[s * 11 + a, k * 1.2, b], [s * 11 + c, k * 1.2 + 1.2, d]], .035, 5); g.mat(C.stone, .9, 0, 9); g.box(s * 11, .1, 0, 1.6, .9, 1.6, .1); g.mat([.42, .16, .07], .8, .4, 5); const q = side(i, s * 11); col.push([q[0], q[1], 1.1]); }
    for (const [a, b] of [[8.6, -.4], [8.6, .4], [7.8, 0]]) g.tube([[-11.4, a, b], [11.4, a, b]], .075, 8); for (let k = -11; k < 11; k++) { g.tube([[k, 8.6, .4], [k + 1, 8.6, -.4]], .03, 5); g.tube([[k, 8.6, .4], [k + .5, 7.8, 0], [k + 1, 8.6, .4]], .03, 5); }
    g.cloth((u, v) => [lerp(-10.2, 10.2, u), 7.75 - v * 2.0, 0], 40, 4, (a, b) => (a + b) % 2 ? C.cream : C.red, (u, v) => v * .9, 1); g.m = null; }

  // feather flags along the course
  const pal = [C.red, C.teal, C.yellow], flags = [];
  for (let i = 14; i < T.n - 6; i += 26) for (const s of [1, -1]) { const [x, z] = side(i, s * (T.half + 3.6)), h = hAt(x, z); if (Math.hypot(x - T.x[ai], z - T.z[ai]) < 26 || h < -.9) continue; const g = cell(x, z), c = pal[(i / 26 | 0) % 3], ph = rnd() * 6; g.at(x, h, z, -.95 + (rnd() - .5) * .3); g.mat([.7, .7, .7], .3, .9, 4); g.tube([[0, -.6, 0], [0, 2.6, 0], [.04, 4.0, 0], [.25, 4.9, 0], [.62, 5.35, 0]], [.05, .045, .035, .025, .016], 6);
    g.cloth((u, v) => { const y = lerp(5.3, .9, v), top = y > 4 ? ((y - 4) / 1.35) ** 2 * .62 : 0, w = 1.15 * Math.min(1, (5.36 - y) * 1.6) * (1 - .25 * sstep(.8, 1, v)); return [top + .03 + u * w, y, 0]; }, 6, 14, (a, b) => b === 5 || b === 6 ? C.cream : c, u => u * .9, ph); g.m = null; flags.push([x, h, z]); }

  // chevron boards on the outside of sharp bends
  for (let i = 0; i < T.n; i += 9) { const k = T.k[i]; if (Math.abs(k) < .0125) continue; const s = k > 0 ? 1 : -1, [x, z] = side(i, s * (T.half + 6)); if (hAt(x, z) < .3 || trackDist(x, z) < T.half + 3) continue; const g = cell(x, z); g.at(x, hAt(x, z), z, yawAt(i) + Math.PI); g.mat(C.bark, .9, 0, 9); for (const a of [-.7, .7]) g.box(a, .5, -.06, .10, 2.4, .08, .1); g.mat(C.cream, .5); g.box(0, 1.25, 0, 1.9, .9, .06, .2); g.mat(C.red, .45);
    for (const o of [-.5, 0, .5]) { const d = s * .16, X = o; for (const v of [1, -1]) g.quad([X - d - .10, 1.25 + v * .36, .045], [X - d + .10, 1.25 + v * .36, .045], [X + d + .10, 1.25, .045], [X + d - .10, 1.25, .045]); } g.m = null; }

  // oasis: palms, stones, sunken columns, half-drowned wreck
  const palms = []; function palm(x, z, H) { palms.push([x, z, H]); const y = hAt(x, z), g = cell(x, z), a = rnd() * 6.28, L = H * (.12 + rnd() * .2), top = [Math.cos(a) * L, H, Math.sin(a) * L]; g.at(x, y, z); g.mat(C.bark, .95, 0, 9, .5); const pts = [], rs = []; for (let i = 0; i <= 18; i++) { const u = i / 18; pts.push([top[0] * u * u, H * u - .4, top[2] * u * u]); rs.push(lerp(.30, .15, Math.sqrt(u)) * (i % 2 ? 1.13 : .93)); } g.tube(pts, rs, 9); top[1] -= .45;
    const nf = 17; for (let f = 0; f < nf; f++) { const b = f * 2.4 + rnd() * .3, up = lerp(1.05, -.25, f / nf), len = H * .16 + 2.6 + rnd() * .7, dir = [Math.cos(b), 0, Math.sin(b)], sd = [-dir[2], 0, dir[0]], P = u => add(add(top, dir, len * u * Math.cos(up * (1 - u * .5))), [0, 1, 0], len * (Math.sin(up) * u - .62 * u * u * u)); const c = C.leaf.map(v => v * (.7 + rnd() * .7)); g.mat(c, .55, 0, 7, .9); const ns = 13; for (let k = 0; k < ns; k++) { const u = k / ns, U = (k + 1) / ns, p = P(u), q = P(U), w = (.25 + .95 * Math.sin(Math.PI * Math.min(1, U * .93 + .07))) * .72; for (const s of [1, -1]) { const tip = add(add(add(q, sd, s * w), dir, .32), [0, 1, 0], -w * .42); g.tri(p, q, tip, [[u, 0], [U, 0], [1.6 * U, 0]]); } } }
    g.m = null; col.push([x, z, .45]); }
  for (let i = 0, k = 0; i < 400 && k < 30; i++) { const a = rnd() * 6.28, r = 74 + rnd() * 44, x = LAKE.x + Math.cos(a) * r, z = LAKE.z + Math.sin(a) * r, h = hAt(x, z); if (h < .15 || h > 3.4 || trackDist(x, z) < T.half + 4.5) continue; palm(x, z, 6.5 + rnd() * 5.5); if (rnd() < .5 && trackDist(x + 2, z + 1.4) > T.half + 4.5) palm(x + 2, z + 1.4, 5 + rnd() * 4); k++; }
  const showW = { x: LAKE.x + 30, z: LAKE.z + 16 };
  { // shallow shelf objects for the caustics view
    const put = (x, z, f) => { const g = cell(x, z); f(g, hAt(x, z)); g.m = null; };
    const cx = showW.x, cz = showW.z; for (let i = 0; i < 8; i++) { const a = i / 8 * 6.28, x = cx + Math.cos(a) * 9, z = cz + Math.sin(a) * 9, H = [6.4, 4.1, 7.2, 3.3, 5.6, 2.4, 7.2, 4.8][i]; put(x, z, (g, h) => { g.at(x, h, z, a, 1, 0, (rnd() - .5) * .06); g.mat(C.stone, .85, 0, 9, .85); g.box(0, .2, 0, 1.9, .7, 1.9, .08); const n = 16, R = q => Array.from({ length: n * 2 }, (_, k) => { const b = k / n * Math.PI, r = q[0] * (k % 2 ? 1 : .91); return [r * Math.cos(b), q[1], r * Math.sin(b)]; }); g.loft([[.68, .5], [.62, 1.0], [.60, H * .5], [.55, H]].map(R)); if (H > 6) { g.box(0, H + .2, 0, 1.7, .5, 1.7, .1); } col.push([x, z, 1]); }); }
    put(cx + 1, cz, (g, h) => { g.at(cx + 1, h + .45, cz, .5, 1, 0, 1.57); g.mat(C.stone, .85, 0, 9, .85); g.lathe([0, -2.4, 0], [[0, 0], [.62, 0], [.58, 2.4], [.54, 4.8], [0, 4.8]], 20); }); for (let i = 0; i < 16; i++) { const a = rnd() * 6.28, r = 3 + rnd() * 17; rock(cx + Math.cos(a) * r, cz + Math.sin(a) * r, .35 + rnd() * .8, .6, 2, null, false); }
    for (let i = 0; i < 26; i++) { const a = rnd() * 6.28, r = 60 + rnd() * 38, x = LAKE.x + Math.cos(a) * r, z = LAKE.z + Math.sin(a) * r; if (trackDist(x, z) > T.half + 4) rock(x, z, .4 + rnd() * 1.5, .6, 2); }
  }
  function wreck(x, z, yaw, sink, roll) { const g = cell(x, z), h = hAt(x, z); g.at(x, h - sink, z, yaw, 1, .08, roll); g.mat([.10, .30, .32], .8, .6, 5, .6); const S = (z, w, y0, y1, t) => [[-w, y0, z], [w, y0, z], [w, lerp(y0, y1, .6), z], [w * t, y1, z], [-w * t, y1, z], [-w, lerp(y0, y1, .6), z]]; g.loft([S(2.4, .75, .45, .95, .9), S(2.2, .88, .35, 1.08, .92), S(1.0, .95, .35, 1.18, .93), S(.9, .95, .35, 1.2, .93)]); g.loft([S(.9, .95, .35, 1.2, .97), S(-1.4, .97, .35, 1.2, .97), S(-2.3, .9, .4, 1.05, .9)]); g.loft([S(.85, .86, 1.18, 1.22, .98), S(.25, .84, 1.18, 1.78, .84), S(-.9, .84, 1.18, 1.80, .84), S(-1.7, .84, 1.16, 1.22, .95)]); g.mat(C.black, .3, 0, 8); for (const s of [1, -1]) { g.quad([s * .80, 1.24, .45], [s * .80, 1.24, -.3], [s * .725, 1.68, -.3], [s * .725, 1.68, .16]); g.quad([s * .80, 1.24, -.4], [s * .80, 1.24, -1.25], [s * .725, 1.70, -.92], [s * .725, 1.70, -.4]); } g.quad([-.7, 1.25, .84], [.7, 1.25, .84], [.62, 1.7, .33], [-.62, 1.7, .33]); g.mat([.35, .15, .07], .9, .4, 5); for (const [a, b] of [[.9, 1.55], [-.9, 1.55], [.9, -1.45]]) g.lathe([a, .38, b], [[0, -.1], [.36, -.1], [.38, 0], [.36, .1], [0, .1]], 18, 'x'); g.m = null; col.push([x, z, 2.2]); }
  { const q = side(Math.round(T.n * .16), -(T.half + 14)); wreck(q[0], q[1], 1.1, .35, .12); const r = side(Math.round(T.n * .83), T.half + 11); wreck(r[0], r[1], 2.6, .5, -.2); wreck(LAKE.x - 14, LAKE.z - 52, .7, .4, .15); }

  // paddock: chrome tank, barrels, crates and awning
  { const px = PAD.x, pz = PAD.z, g = cell(px, pz), y = hAt(px, pz), P = (a, b) => [px + a, hAt(px + a, pz + b), pz + b];
    let q = P(-7.5, 3); g.at(q[0], q[1] + 1.7, q[2], .35); g.mat(C.chrome, .045, 1, 4, .8); g.lathe([0, 0, 0], [[0, -3.1], [.5, -3.05], [.95, -2.75], [1.15, -2.3], [1.15, 2.3], [.95, 2.75], [.5, 3.05], [0, 3.1]], 40, 'x'); g.mat([.38, .15, .07], .85, .4, 5); for (const a of [-2.2, 0, 2.2]) g.lathe([a, 0, 0], [[1.15, -.09], [1.20, -.09], [1.20, .09], [1.15, .09]], 40, 'x'); for (const a of [-1.8, 1.8]) { g.box(a, -1.25, 0, .3, 1.0, 1.9, .1); } g.lathe([0, 1.1, 0], [[0, .30], [.3, .30], [.32, .22], [.32, 0]], 20); g.m = null; col.push([q[0], q[2], 2.6]);
    const drum = (a, b, m, lay) => { const q = P(a, b); lay ? g.at(q[0], q[1] + .31, q[2], .9, 1, 0, 1.57) : g.at(q[0], q[1], q[2], a); m(); g.lathe([0, 0, 0], [[0, .02], [.27, .02], [.30, 0], [.31, .03], [.30, .06], [.30, .29], [.32, .31], [.30, .33], [.30, .58], [.32, .60], [.30, .62], [.30, .85], [.31, .88], [.30, .91], [.27, .885], [0, .885]], 28); g.m = null; col.push([q[0], q[2], .4]); };
    const ru = () => g.mat([.12, .34, .36], .9, .5, 5, .8), ch = () => g.mat(C.chrome, .06, 1, 4, .8), pa = c => () => g.mat(c, .3, 0, 0, .8); drum(-2.6, -.5, ru); drum(-1.85, -.2, ch); drum(-2.3, .35, ru); drum(-1.1, -.55, pa(C.red)); drum(-3.4, -1.5, ru, 1); drum(-.95, .3, ch);
    for (const [a, b, s, t] of [[-4.6, .1, 1, 0], [-4.7, .15, .7, 1], [-5.5, -.7, .8, 0]]) { const q = P(a, b); g.at(q[0], q[1] + t, q[2], a * 3); g.mat([.34, .19, .09], .9, 0, 9); g.box(0, s / 2, 0, s, s, s, .02); g.mat([.24, .13, .06], .9, 0, 9); for (const y of [.06, .94]) for (const e of [1, -1]) { g.box(0, s * y, e * s * .5, s * 1.03, .1, .04, .1); g.box(e * s * .5, s * y, 0, .04, .1, s * 1.03, .1); } g.m = null; }
    const c = P(2.5, 7.5); g.at(c[0], c[1], c[2], .2); g.mat([.7, .7, .7], .3, .9, 4); for (const a of [-3.5, 3.5]) for (const b of [-2.2, 2.2]) g.tube([[a, -.3, b], [a, 3.1 + (b > 0 ? .7 : 0), b]], .05, 8); g.cloth((u, v) => [lerp(-3.7, 3.7, u), lerp(3.85, 3.05, v) - .35 * Math.sin(Math.PI * v), lerp(2.35, -2.35, v)], 14, 8, a => a % 2 ? C.cream : C.teal, (u, v) => .35 * Math.sin(v * Math.PI), 2); g.m = null; }
  // rocks on the course: gardens of small ones to roll over, and boulders to steer round. Bends, jumps, water, arch and start stay clear
  { const q = RNG(77), jump = [.045, .235, .345, .90].map(f => Math.round(f * T.n)), ok = i => i > 46 && i < T.n - 24 && T.h[i] > .9 && Math.abs(i - ai) > 16 && !jump.some(j => i > j - 6 && i < j + 46);
    const pebble = (i, o) => { if (!ok(i)) return; const [x, z] = side(i, o), r = .15 + q() * .15; rock(x, z, r, .75, 1, null, false); STONES.add({ x, z, r, y: hAt(x, z) + r * .02 }); };
    for (let i = 60; i < T.n - 40; i += 17 + q() * 14 | 0) { const p = q(); if (!ok(i)) continue;
      if (p < .45) for (let k = 5 + q() * 6 | 0; k > 0; k--) pebble(i + (q() * 9 | 0), (q() - .5) * 13);
      else if (p < .93 && Math.abs(T.k[i]) < .014) { const r = .75 + q() * .5, o = (q() < .5 ? 1 : -1) * (2.2 + q() * 3.6), [x, z] = side(i, o); rock(x, z, r, .85, 2); STONES.big.push({ i, lat: o, r, x, z }); for (let k = 0; k < 4; k++) pebble(i - 2 + (q() * 6 | 0), o + (q() - .5) * 5); } } }
  const parts = [...cells.values()].map(g => g.build());
  return { parts, col, flags, palms, arch: ai, ruins: showW, side, yawAt };
}
