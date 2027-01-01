// KEYSTONE — masonry retaining walls, and frames made of many small members (a timber roof on pipe posts). No DOM, no three.js.
// rwall: { pts: [p, q], w, top, top2, gl, gl2 (ground on the open side), side: 1|-1 (which side is open, + is left-hand normal), belt, every, foot: { w, d, below }, weep, plain }
// parts: { name, mat: 'wood'|'steel'|'conc'|'sheet'|'mark', m: [[x1, y1, z1, x2, y2, z2, width, depth]], round }
const r3 = v => Math.round(v * 1000) / 1000;
export const RW0 = { w: 0.203, belt: 0.305, every: 3.048, stiff: 0.406, foot: { w: 1.117, d: 0.303, below: 0.61 }, weep: true };
export const RWBARS = { v: '16 @ 200', h: '10 @ 600', belt: '4 × 16', beltL: '10 @ 200', stiff: '6 × 16', stiffL: '10 @ 200', base: '16 @ 250', baseL: '12 @ 300' };

export function wallParts(a) {
  const [p, q] = a.pts, L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-6, ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L, mix = (u, v) => s => u + ((v ?? u) - u) * s / L, top = mix(a.top, a.top2), gl = mix(a.gl, a.gl2), f = a.foot, below = f?.below ?? 0.3, belt = a.plain ? 0 : a.belt ?? 0.305;
  // the footing is level, stepping at most 500 mm at a time where the ground falls
  const n = Math.max(1, Math.ceil(Math.abs(gl(L) - gl(0)) / 0.5 - 1e-6)), steps = []; for (let i = 0; i < n; i++) { const s0 = L * i / n, s1 = L * (i + 1) / n; steps.push({ s0, s1, top: Math.min(gl(s0), gl(s1)) - below, d: f?.d || 0, w: f?.w || 0 }) }
  const at = (s, o = 0) => [p[0] + ux * s - uy * o, p[1] + uy * s + ux * o], bot = s => (steps.find(k => s <= k.s1 + 1e-6) || steps.at(-1)).top, stiff = []; if (!a.plain && a.every) { const k = Math.max(1, Math.round(L / a.every)); if (a.first != null) for (let s = a.first; s < L - 0.01; s += a.every) { if (s > 0.15) stiff.push(Math.max(0.203, Math.min(L - 0.203, s))) } else for (let i = 0; i <= k; i++) stiff.push(Math.max(0.203, Math.min(L - 0.203, L * i / k))) }
  // weep holes: one row just above the ground, another 1.2 m up between them, only where there is earth behind to drain
  const weeps = []; if (a.weep && !a.plain) for (let s = 0.9, i = 0; s < L - 0.3; s += 0.914, i++) { const z = gl(s) + (i % 2 ? 1.219 : 0.254); if (z < (a.soil != null ? gl(s) + a.soil : top(s) - belt) - 0.1 && z < top(s) - belt - 0.06 && !stiff.some(k => Math.abs(k - s) < 0.3)) weeps.push([s, z]) }
  return { L, ux, uy, top, gl, bot, belt, steps, at, stiff, weeps } }

export function wallQty(a) { const q = wallParts(a), mean = q.steps.reduce((t, k) => t + (k.s1 - k.s0) * ((q.top(k.s0) + q.top(k.s1)) / 2 - q.belt - k.top), 0), st = q.stiff.reduce((t, s) => t + Math.max(0, q.top(s) - q.belt - q.bot(s)) * (a.stiff || 0.406), 0);
  return { len: q.L, face: q.steps.reduce((t, k) => t + (k.s1 - k.s0) * ((q.top(k.s0) + q.top(k.s1)) / 2 - k.top), 0), block: mean - st, conc: q.L * q.belt * a.w + st * a.w, foot: q.steps.reduce((t, k) => t + (k.s1 - k.s0) * k.w * k.d, 0) } }

// bar sizes written on a retaining wall detail
export function readWall(sheets) { for (const s of sheets) { const t = s.items.map(i => i.s).join(' '); if (!/MASONRY\s+RETAINING WALL \(|TYPE \d+ .*RETAINING/i.test(t) && !/STIFFENER COLUMN FOR RETAINING/i.test(t)) continue; const g = (re, k) => { const m = re.exec(t); return m ? +m[1] + ' @ ' + +m[2] : RWBARS[k] }; return { ...RWBARS, v: g(/[YTMH]\s?(\d{2})\s*[ØO⌀]?\s*@\s*(\d{3})\s*mm\s*C/i, 'v'), h: g(/M\s?(\d{2})\s*@\s*(\d{3})\s*mm\s*o/i, 'h'), base: g(/M\s?(16|20)\s*@\s*(\d{3})\b(?!\s*mm)/i, 'base'), baseL: g(/M\s?(12)\s*@\s*(\d{3})\b(?!\s*mm)/i, 'baseL'), from: s.n } } return null }

// the eight corners of a member standing square: width across, depth up (or any two square directions for one standing upright)
export function corners(m) { const [x1, y1, z1, x2, y2, z2, w, d] = m, dx = x2 - x1, dy = y2 - y1, dz = z2 - z1, L = Math.hypot(dx, dy, dz) || 1e-6, h = Math.hypot(dx, dy), n = h > 1e-4 ? [-dy / h, dx / h, 0] : [1, 0, 0], u = [dx / L, dy / L, dz / L], v = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]], out = [];
  for (const [x, y, z] of [[x1, y1, z1], [x2, y2, z2]]) for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push([x + n[0] * a * w / 2 + v[0] * b * d / 2, y + n[1] * a * w / 2 + v[1] * b * d / 2, z + n[2] * a * w / 2 + v[2] * b * d / 2]); return { c: out, L, u, n, v } }
export const partsLen = a => a.m.reduce((t, m) => t + Math.hypot(m[3] - m[0], m[4] - m[1], m[5] - m[2]), 0);

// a gable roof over one leg of a walk. pos(s, o) is a point s along and o across (0 is the back edge), from(o)/to(o) where the leg starts and ends at that offset, z(s) the walk level
export function gableRoof({ pos, from, to, c, half, post, z, clear, first = 0.66, every = 3.048, skip = () => false, t = 0 }) {
  const K = 0.275, B = 0.152, zr = z + clear + B + 0.102 + 0.03 + K * post, under = h => zr - K * h, P = (s, o, y) => { const q = pos(s, o); return [r3(q[0]), r3(q[1]), r3(y)] }, mem = (a, b, w, d) => [...a, ...b, w, d], R = { beams: [], rafters: [], ridge: [], laths: [], fascia: [], posts: [], piers: [], bases: [], under, zr };
  for (const g of [-1, 1]) { const o = c + g * post; R.beams.push(mem(P(from(o), o, z + clear + B / 2), P(to(o), o, z + clear + B / 2), 0.051, B)); const e = c + g * half; R.fascia.push(mem(P(from(e), e, under(half) - 0.076), P(to(e), e, under(half) - 0.076), 0.025, 0.152)); for (const h of [0.1, (half - 0.1) / 2, half - 0.1]) R.laths.push(mem(P(from(c + g * h), c + g * h, under(h) - 0.0125), P(to(c + g * h), c + g * h, under(h) - 0.0125), 0.075, 0.025)) }
  R.ridge.push(mem(P(from(c), c, under(0) - 0.11), P(to(c), c, under(0) - 0.11), 0.051, 0.152));
  const ends = [c - half, c, c + half].flatMap(o => [from(o), to(o)]), s0 = Math.min(...ends), s1 = Math.max(...ends), n = Math.max(1, Math.round((s1 - s0) / 0.61)); for (let i = 0; i <= n; i++) { const s = Math.min(s1 - 0.03, Math.max(s0 + 0.03, s0 + (s1 - s0) * i / n)); for (const g of [-1, 1]) { const ok = h => { const o = c + g * h; return s >= from(o) - 0.01 && s <= to(o) + 0.01 }; let a = null, b = null; for (let h = 0.03; h <= half - 0.012; h += 0.02) if (ok(h)) { a ??= h; b = h } if (a != null && b - a > 0.15) R.rafters.push(mem(P(s, c + g * a, under(a) - 0.076), P(s, c + g * b, under(b) - 0.076), 0.051, 0.102)) } }
  return R }

// a building already on the site, as a plain block with a hipped or gabled roof. pts is the roof outline, the first side running along the ridge
export function existing(a) { const [A, B, C, E] = a.pts, L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, W = Math.hypot(E[0] - A[0], E[1] - A[1]) || 1, u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], v = [(E[0] - A[0]) / W, (E[1] - A[1]) / W], P = (x, y, z) => [A[0] + u[0] * x + v[0] * y, A[1] + u[1] * x + v[1] * y, z], o = a.over ?? 0.6, e = a.base + a.h, t = e + a.rise, [h0, h1] = a.hip || [0, 0], c = [P(0, 0, e), P(L, 0, e), P(L, W, e), P(0, W, e)], r0 = P(Math.min(h0, L / 2), W / 2, t), r1 = P(L - Math.min(h1, L / 2), W / 2, t);
  return { L, W, walls: [P(o, o), P(L - o, o), P(L - o, W - o), P(o, W - o)].map(p => [p[0], p[1]]), roof: [[c[0], c[1], r1, r0], [c[2], c[3], r0, r1], [c[1], c[2], r1], [c[3], c[0], r0]], soffit: c, ridge: [r0, r1], eave: e } }
