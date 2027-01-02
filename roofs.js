// KRONOS — pitched roofs: gable, hip and lean-to, worked out as sloping sheets and the walls that close the ends (no DOM).
// a: { kind:'pitch', pts:[A,B,C,D] outside faces of the walls, form, dir (ridge along AB or AD), deg, over, base, t, gab, gt }
export const FORMS = { gable: 'Gable', hip: 'Hip', shed: 'Lean-to (one slope)' };
import { COVER, liftOf, layers } from './roofbuild.js';
export const COVERS = Object.fromEntries(Object.entries(COVER).map(([k, c]) => [k, c.n]));
export const PITCH0 = { form: 'gable', deg: 22, over: 0.6, t: 0.06, mat: 'zinc', gab: true, gt: 0.2, eave: 'open', frame: 'wood', deck: 't111', ga: '26' };
const D = Math.hypot, A3 = p => { let x = 0, y = 0, z = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; x += a[1] * b[2] - a[2] * b[1]; y += a[2] * b[0] - a[0] * b[2]; z += a[0] * b[1] - a[1] * b[0] } return D(x, y, z) / 2 };
export function pitched(a) {
  const [A, B, , E] = a.pts, l1 = D(B[0] - A[0], B[1] - A[1]) || 1, l2 = D(E[0] - A[0], E[1] - A[1]) || 1;
  let u = [(B[0] - A[0]) / l1, (B[1] - A[1]) / l1], v = [(E[0] - A[0]) / l2, (E[1] - A[1]) / l2], L = l1, W = l2, O = A;
  const turn = a.lean ? true : a.form === 'hip' ? l2 > l1 : a.form === 'shed' ? false : a.dir === 1; if (turn) { [u, v] = [v, u]; [L, W] = [W, L] }
  if (a.form === 'shed') for (let i = 0; i < (a.dir || 0); i++) { O = [O[0] + u[0] * L, O[1] + u[1] * L];[u, v, L, W] = [v, [-u[0], -u[1]], W, L] } // the low side goes round the four sides
  const o = a.over || 0, V = a.ov || {}, xa = V.x0 ?? o, xb = V.x1 ?? o, ya = V.y0 ?? o, yb = V.y1 ?? o, k = Math.tan((a.deg || 0) * Math.PI / 180), up = liftOf(a), Y = layers(a), z0 = a.base + up, dg = up ? (Y.lath + Y.deck) / Math.cos((a.deg || 0) * Math.PI / 180) : 0, t = up ? Math.max(0.03, Y.c.h + 0.01) : a.t || 0.06, P = (x, y, z) => [O[0] + u[0] * x + v[0] * y, O[1] + u[1] * x + v[1] * y, z0 + z], F = [], lines = [], gab = [], g = a.gt || 0.2;
  const wall = (c, lo = 0) => gab.push({ m: 'block', poly: c.map(q => P(q[0], q[1], 0).slice(0, 2)), zb: c.map(() => a.base + lo), zt: c.map(q => z0 - dg + q[2]) });
  if (a.form === 'shed') {
    F.push([P(-xa, -ya, -ya * k), P(L + xb, -ya, -ya * k), P(L + xb, W + yb, (W + yb) * k), P(-xa, W + yb, (W + yb) * k)]);
    if (a.gab !== false) { for (const x of [0, L - g]) wall([[x, 0, 0], [x + g, 0, 0], [x + g, W, W * k], [x, W, W * k]]); wall([[g, W - g, (W - g) * k], [L - g, W - g, (W - g) * k], [L - g, W, W * k], [g, W, W * k]]) }
  } else {
    const h = W / 2, top = h * k, r0 = a.form === 'hip' ? Math.min(h, L / 2) : -xa, r1 = a.form === 'hip' ? Math.max(L - h, L / 2) : L + xb, a0 = P(-xa, -ya, -ya * k), b0 = P(L + xb, -ya, -ya * k), c0 = P(L + xb, W + yb, -yb * k), d0 = P(-xa, W + yb, -yb * k), p = P(r0, h, top), q = P(r1, h, top), one = r1 - r0 < 0.01;
    F.push(one ? [a0, b0, q] : [a0, b0, q, p], one ? [c0, d0, p] : [c0, d0, p, q]); if (!one) lines.push({ k: 'ridge', a: p, b: q });
    if (a.form === 'hip') { F.push([b0, c0, q], [d0, a0, p]); for (const [s, e] of [[a0, p], [d0, p], [b0, q], [c0, q]]) lines.push({ k: 'hip', a: s, b: e }) }
    else if (a.gab !== false) for (const x of [0, L - g]) { wall([[x, 0, 0], [x + g, 0, 0], [x + g, h, top], [x, h, top]]); wall([[x, h, top], [x + g, h, top], [x + g, W, 0], [x, W, 0]]) }
  }
  // a hip roof that leans on a house: three slopes, the back open against the wall. AB is the side at the house
  if (a.lean) { F.length = lines.length = gab.length = 0; const h = W / 2, d = Math.min(L, h), z = d * k, A0 = P(-xa, -ya, -ya * k), D0 = P(-xa, W + yb, -yb * k), B0 = P(L + xb, -ya, -Math.max(ya, xb) * k), C0 = P(L + xb, W + yb, -Math.max(yb, xb) * k), p = P(L > h ? L - h : 0, d, z), q = P(L > h ? L - h : 0, W - d, z); if (L > h) { const s = P(-xa, h, z); F.push([A0, B0, p, s], [C0, D0, s, p], [B0, C0, p]); lines.push({ k: 'ridge', a: s, b: p }) } else F.push([A0, B0, p], [C0, D0, q], W - 2 * d > 0.01 ? [B0, C0, q, p] : [B0, C0, p]); lines.push({ k: 'hip', a: B0, b: p }, { k: 'hip', a: C0, b: q }) }
  const len = s => D(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), sum = n => lines.filter(l => l.k === n).reduce((s, l) => s + len(l), 0), per = 2 * (L + W + 4 * o);
  const sheets = F.map(f => ({ m: 'sheet', poly: f.map(q => q.slice(0, 2)), zb: f.map(q => q[2] - up), zt: f.map(q => q[2] + t) }));
  return { faces: F, parts: [...sheets, ...gab], sheets, gables: gab, lines, edge: [P(-xa, -ya, 0), P(L + xb, -ya, 0), P(L + xb, W + yb, 0), P(-xa, W + yb, 0)].map(q => q.slice(0, 2)), area: F.reduce((s, f) => s + A3(f), 0), ridge: sum('ridge'), hips: sum('hip'),
    eaves: a.lean ? 2 * (L + xb) + W + ya + yb : a.form === 'hip' ? per : a.form === 'shed' ? L + xa + xb : 2 * (L + xa + xb), gableArea: a.gab === false || a.form === 'hip' ? 0 : a.form === 'shed' ? W * W * k + L * W * k : W * W / 2 * k, top: z0 + (a.lean ? Math.min(L, W / 2) * k : a.form === 'shed' ? (W + yb) * k : W / 2 * k) + t, u, v, L, W, k,
    falls: F.map(f => { const n = f.length, c = [0, 1].map(i => f.reduce((s, q) => s + q[i], 0) / n), e = [(f[0][0] + f[1][0]) / 2, (f[0][1] + f[1][1]) / 2], m = [f[1][1] - f[0][1], f[0][0] - f[1][0]], l = D(...m) || 1, s = (e[0] - c[0]) * m[0] + (e[1] - c[1]) * m[1] > 0 ? 1 : -1; return { p: c, u: [m[0] / l * s, m[1] / l * s] } }) };
}
