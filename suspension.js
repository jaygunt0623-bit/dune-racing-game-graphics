// Suspension. Every wheel hangs on its own spring and damper, and the body is a weight resting on all four.
// Nothing here is animated by hand: pitching over crests, squatting under power, leaning in bends and wheels hopping off rocks all follow from the forces.
const SUS = {
  sag: .16,      // how far the springs sink under the buggy's own weight, in metres. Bigger is softer
  bump: .17,     // travel upwards before the rubber stop
  droop: .20,    // travel downwards, when a wheel hangs in the air
  squeeze: .42,  // damping while a spring is pressed together
  rebound: .70,  // damping while it stretches again
  pitchI: 1.25, rollI: .55, // how hard the body is to tip forwards and sideways
  hold: 26,      // downforce that keeps the buggy on the road over crests, at full speed. A real jump is quicker than this and gets away
  cg: .5         // height of the weight above the axles, which makes it lean
};
// rocks on the course, filed by 8 m square so a wheel only checks its own square
const STONES = { small: [], big: [], map: new Map(), key: (x, z) => (x >> 3) * 4096 + (z >> 3),
  add(s) { this.small.push(s); const e = s.r + .7; for (let x = s.x - e >> 3; x <= s.x + e >> 3; x++) for (let z = s.z - e >> 3; z <= s.z + e >> 3; z++) { const k = x * 4096 + z; this.map.has(k) ? this.map.get(k).push(s) : this.map.set(k, [s]); } } };
// ruts and ripples too small for the terrain mesh. Never above it, so tyres sink into the sand but do not float
const ruts = (x, z) => -.022 + .014 * Math.sin(x * 1.31 + z * .62) * Math.sin(z * 1.47 - x * .38) + .008 * Math.sin(x * 2.3 - z * 1.9);
// the height a round tyre of radius R rides at. Over a rock that is one circle rolling over another
let onStone = 0;
function rideHeight(x, z, R, half, sy, cy, solid) { let h = hAt(x, z) + ruts(x, z); onStone = 0; const L = solid && STONES.map.get(STONES.key(x, z)); if (L) for (const s of L) { const dx = x - s.x, dz = z - s.z, a = Math.max(Math.abs(dx * cy - dz * sy) - half, 0), b = dx * sy + dz * cy, q = (R + s.r) ** 2 - a * a - b * b; if (q > 0 && a < s.r) { const t = s.y + Math.sqrt(q) - R; if (t > h) { onStone = t - h; h = t; } } } return h; }

// Moves the body and all four wheels on by dt. along and across are the driving forces, x0 and z0 where the buggy was before this step.
// Returns how hard it landed.
function springs(c, dt, along, across, x0, z0, G = 21, solid = true) {
  const n = Math.max(1, Math.ceil(dt / .0042)), h = dt / n, sy = Math.sin(c.yaw), cy = Math.cos(c.yaw); let slam = 0; along = clamp(along, -34, 26); across = clamp(across, -20, 20);
  for (let s = 1; s <= n; s++) {
    const k = s / n, X = lerp(x0, c.x, k), Z = lerp(z0, c.z, k), up = Math.sin(c.roll) * Math.cos(c.pitch), nose = Math.sin(c.pitch); let F = 0, P = 0, Q = 0, deep = 0, touch = 0;
    for (let i = 0; i < 4; i++) { const w = WH[i], px = X + cy * w[0] + sy * w[1], pz = Z - sy * w[0] + cy * w[1], g = rideHeight(px, pz, w[2], w[3] * .5, sy, cy, solid), at = g - (c.y + w[0] * up + w[1] * nose); // at: where the ground wants this wheel, measured from its resting place
      if (onStone > .03 && !c.st[i]) c.knock = Math.max(c.knock, onStone); c.st[i] = onStone > .03;
      let v = c.uv[i] - 400 * h, u = c.u[i] + v * h; const on = at >= u && at > -SUS.droop; if (on) { v = clamp((at - c.u[i]) / h, -6, 6); u = Math.min(at, SUS.bump + .05); touch++; deep = Math.max(deep, at - SUS.bump - .05); } else if (u < -SUS.droop) { u = -SUS.droop; v = 0; } else if (u > SUS.bump + .05) { u = SUS.bump + .05; v = 0; } c.u[i] = u; c.uv[i] = v;
      let f = 0; if (u > -SUS.droop + 1e-4) { f = 1 + u / SUS.sag + 1.2 * (Math.max(u, 0) / SUS.bump) ** 2 + Math.max(u - SUS.bump, 0) * 90 + clamp(v * (v > 0 ? SUS.squeeze : SUS.rebound), -1.6, 2.2); f = Math.max(f, 0) * 21 / 4 * (on ? 1 : .15); }
      F += f; P += f * (w[1] - (WH[0][1] + WH[2][1]) / 2); Q += f * w[0]; }
    if (touch) { if (c.air > .15) slam = Math.max(slam, (c.gy - c.pg) / Math.max(c.pdt, .001) - c.vy); c.air = 0; P += along * SUS.cg; Q += across * SUS.cg; }
    else { c.air += h; P += ((Math.atan2(c.vy, Math.abs(c.v) + 6) * .6 - c.pitch) * 6 - c.wp1 * 2.6) * SUS.pitchI; Q -= (c.roll * 5 + c.wr1 * 2.6) * SUS.rollI; } // in the air the nose follows the flight path
    const gap = c.y - lerp(c.pg, c.gy, k), pull = gap > .03 && gap < .32 && G > 20 ? SUS.hold * Math.min(1, (c.v / 36) ** 2) : 0;
    c.vy = Math.min(c.vy + (F - G - pull) * h, 13); c.wp1 += P / SUS.pitchI * h; c.wr1 += Q / SUS.rollI * h; c.wp1 *= 1 - .8 * h; c.wr1 *= 1 - 2.5 * h;
    c.y += c.vy * h; c.pitch = clamp(c.pitch + c.wp1 * h, -.95, .95); c.roll = clamp(c.roll + c.wr1 * h, -.8, .8);
    if (deep > 0) { c.y += deep; if (c.vy < 0) c.vy *= -.08; } // belly on the ground
  }
  return slam;
}
