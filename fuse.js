// KEYSTONE BIM — bring every sheet of a drawing set together into one building.
// Floor plans give the walls. Each other sheet is lined up with them and adds or corrects what it shows:
// overall plan (exact position and size of each block), foundation plans (footings, columns, walls missed on the floor
// plan), roof plan (roof outline and the open court in it), sections and details (levels, footing sizes, corridor level,
// roof edge), and the door and window legends (real sizes).
import { extract } from './trace.js';

const rgb = c => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || ''); return m ? [1, 2, 3].map(i => parseInt(m[i], 16)) : [0, 0, 0] };
const isNote = c => { const [r, g, b] = rgb(c); return (r > 180 && g < 120 && b < 120) || (Math.min(r, g, b) > 140 && Math.max(r, g, b) - Math.min(r, g, b) < 20) }; // red dimensions, grey grid lines
const r3 = v => Math.round(v * 1000) / 1000;
const mode = (a, q = 1) => { const c = new Map(); let best = null; for (const x of a) { const k = Math.round(x / q); c.set(k, (c.get(k) || 0) + 1); if (best == null || c.get(k) > c.get(best)) best = k } if (best == null) return null; const m = a.filter(x => Math.round(x / q) === best).sort((p, q2) => p - q2); return m[m.length >> 1] };

// drawn lines as horizontal and vertical runs in metres, touching pieces joined
export function hv(data, X, Z, keep = g => !isNote(g.c)) {
  const H = [], V = [];
  for (const g of data.segs) { if (!keep(g)) continue; const x0 = X(g.x0), z0 = Z(g.y0), x1 = X(g.x1), z1 = Z(g.y1);
    if (Math.abs(z1 - z0) < 0.02 && Math.abs(x1 - x0) > 0.05) H.push({ v: (z0 + z1) / 2, a: Math.min(x0, x1), b: Math.max(x0, x1), w: g.w });
    else if (Math.abs(x1 - x0) < 0.02 && Math.abs(z1 - z0) > 0.05) V.push({ v: (x0 + x1) / 2, a: Math.min(z0, z1), b: Math.max(z0, z1), w: g.w }) }
  const merge = ls => { const by = new Map(); for (const l of ls) { const k = Math.round(l.v / 0.02); (by.get(k) || by.set(k, []).get(k)).push(l) } const out = [];
    for (const g of by.values()) { g.sort((p, q) => p.a - q.a); let c = null; for (const l of g) { if (c && l.a <= c.b + 0.03) { c.b = Math.max(c.b, l.b); c.w = Math.max(c.w, l.w) } else { c = { ...l }; out.push(c) } } } return out.sort((p, q) => p.v - q.v) };
  return { H: merge(H), V: merge(V) };
}
const lower = (ls, v) => { let a = 0, b = ls.length; while (a < b) { const m = (a + b) >> 1; if (ls[m].v < v) a = m + 1; else b = m } return a };
const cover = (ls, v, a, b, tol) => { const iv = []; for (let i = lower(ls, v - tol); i < ls.length && ls[i].v <= v + tol; i++) { const p = Math.max(a, ls[i].a), q = Math.min(b, ls[i].b); if (q > p) iv.push([p, q]) } iv.sort((p, q) => p[0] - q[0]); let s = 0, e = a; for (const [p, q] of iv) if (q > e) { s += q - Math.max(p, e); e = q } return s };
// straight walls as H/V runs
export const runs = (walls, T = (x, y) => ({ x, z: y })) => { const H = [], V = []; walls.forEach((w, i) => { const A = T(w.x1, w.y1), B = T(w.x2, w.y2); if (Math.abs(A.z - B.z) < 0.05) H.push({ v: (A.z + B.z) / 2, a: Math.min(A.x, B.x), b: Math.max(A.x, B.x), t: w.t, i }); else if (Math.abs(A.x - B.x) < 0.05) V.push({ v: (A.x + B.x) / 2, a: Math.min(A.z, B.z), b: Math.max(A.z, B.z), t: w.t, i }) }); H.sort((p, q) => p.v - q.v); V.sort((p, q) => p.v - q.v); return { H, V } };

// line drawing A up with B: find the shift (and small size correction) where most wall length falls on B's lines.
// faces: B holds the two faces of each wall rather than its centre line. range: how far to look.
export function register(A, B, { faces = false, range = Infinity, ks = [1], pref = [1], tol = 0.035 } = {}) {
  let best = null;
  for (const k of ks) {
    const votes = (as, bs) => { const h = new Map(); for (const a of as) { const L = a.b - a.a; if (L < 1) continue; for (const f of faces ? [-a.t / 2, a.t / 2] : [0]) { const v = a.v * k + f, seen = new Set();
          for (let i = isFinite(range) ? lower(bs, v - range) : 0; i < bs.length && bs[i].v <= v + range; i++) { if (bs[i].b - bs[i].a < 0.5) continue; const q = Math.round((bs[i].v - v) / 0.02); if (!seen.has(q)) { seen.add(q); h.set(q, (h.get(q) || 0) + L) } } } }
      const s = [...h.keys()].map(q => [q * 0.02, (h.get(q) || 0) + 0.7 * ((h.get(q - 1) || 0) + (h.get(q + 1) || 0))]).sort((p, q) => q[1] - p[1]); return s.slice(0, isFinite(range) ? 8 : 14).map(x => x[0]) };
    const dxs = votes(A.V, B.V), dzs = votes(A.H, B.H);
    for (const dx of dxs) for (const dz of dzs) { let s = 0;
      for (const a of A.V) s += faces ? Math.min(cover(B.V, a.v * k + dx - a.t / 2, a.a * k + dz, a.b * k + dz, tol), cover(B.V, a.v * k + dx + a.t / 2, a.a * k + dz, a.b * k + dz, tol)) : cover(B.V, a.v * k + dx, a.a * k + dz, a.b * k + dz, tol * 2);
      for (const a of A.H) s += faces ? Math.min(cover(B.H, a.v * k + dz - a.t / 2, a.a * k + dx, a.b * k + dx, tol), cover(B.H, a.v * k + dz + a.t / 2, a.a * k + dx, a.b * k + dx, tol)) : cover(B.H, a.v * k + dz, a.a * k + dx, a.b * k + dx, tol * 2);
      const sc = s - Math.min(...pref.map(p => Math.abs(k / p - 1))) * 5; if (!best || sc > best.sc) best = { k, dx, dz, s, sc } } }
  if (!best) return null; best.total = [...A.H, ...A.V].reduce((t, a) => t + (a.b - a.a), 0) * best.k; best.share = best.s / best.total; return best;
}
const KS = Array.from({ length: 33 }, (_, i) => 1 + (i - 16) * 0.0025);

// the value written beside a label ("T.O.F" over "-914"), the most common over all sheets
function levelOf(sheets, re) { const got = []; for (const s of sheets) for (const i of s.items) { if (!re.test(i.s)) continue; const inl = i.s.match(/(-?\d{2,5})\s*$/); if (inl) { got.push(+inl[1]); continue }
    let b = null, bd = 30; for (const q of s.items) { if (!/^-?\d{1,5}$/.test(q.s) || q.rot !== i.rot) continue; const dy = q.y - i.y, dx = Math.abs(q.x + q.w - i.x - i.w); if (dy < -2 || dy > 22 || dx > 40) continue; const d = dy + dx * 0.5; if (d < bd) { bd = d; b = +q.s } } if (b != null) got.push(b) } return mode(got) }

// door and window sizes: drawn legends (a mark under each drawing with its dimensions) and schedules (Width / Height table)
function readSizes(sheets) {
  const out = {};
  for (const s of sheets) {
    const marks = s.items.filter(i => /^[DW]\d{1,2}[A-Z]?$/.test(i.s)); const names = new Set(marks.map(m => m.s));
    if (/LEGEND|SCHEDULE|DOOR|WINDOW/i.test(s.title) && s.role !== 'plan' && names.size >= 3 && names.size > marks.length * 0.7) {
      const by = new Map(marks.map(m => [m, []]));
      for (const q of s.items) { if (!/^\d{3,4}$/.test(q.s)) continue; const qx = q.x + (q.rot ? 0 : q.w / 2), qy = q.y - (q.rot ? q.w / 2 : 0); let b = null, bd = 540;
        for (const m of marks) { const mx = m.x + m.w / 2, dy = m.y - qy; if (dy < -30) continue; const d = Math.abs(mx - qx) + Math.max(0, dy); if (d < bd) { bd = d; b = m } } if (b) by.get(b).push({ v: +q.s, rot: q.rot, x: qx, y: qy }) }
      const blades = m => s.items.some(i => /BLADE|LOUV|JALOUSIE/i.test(i.s) && i.y > m.y && i.y < m.y + 150 && i.x < m.x + 140 && i.x + i.w > m.x - 160);
      for (const [m, ds] of by) { const w = Math.max(0, ...ds.filter(d => !d.rot && d.v <= 6000).map(d => d.v)), vs = ds.filter(d => d.rot && d.v >= 300).sort((a, b) => a.y - b.y); if (!w || !vs.length) continue;
        if (m.s[0] === 'D') out[m.s] = { w: w / 1000, h: Math.max(...vs.map(d => d.v)) / 1000, sill: 0, from: s.n };
        else { const sill = vs.length > 1 ? vs[vs.length - 1].v / 1000 : null; out[m.s] = { w: w / 1000, h: vs[0].v / 1000, sill, from: s.n, ...(blades(m) ? { louv: true } : {}) } } }
    }
    for (const H of s.items.filter(i => /^Height$/i.test(i.s))) { const W = s.items.find(i => /^Width$/i.test(i.s) && Math.abs(i.y - H.y) < 3 && Math.abs(i.x - H.x) < 200); if (!W) continue;
      for (const r of s.items) { if (!/^[A-Z]{0,2}[DW]\d{1,2}[A-Z]?$/.test(r.s) || r.y < H.y || r.y > H.y + 400 || r.x > W.x || W.x - r.x > 200) continue; const at = c => s.items.find(i => /^\d{3,4}$/.test(i.s) && Math.abs(i.y - r.y) < 4 && Math.abs(i.x + i.w / 2 - c.x - c.w / 2) < 25);
        const w = at(W), h = at(H); if (w && h && !out[r.s]) out[r.s] = { w: +w.s / 1000, h: +h.s / 1000, sill: null, from: s.n } } }
  }
  return out;
}

// how the roof drains: lines named RIDGE and VALLEY, the dots whose leaders run to a drain or spout note, and FALL dots (metres)
function roofFalls(s, data, X, Z, roof) {
  const S = (data.all || data.segs).filter(g => !isNote(g.c)).map(g => ({ ...g, L: Math.hypot(g.x1 - g.x0, g.y1 - g.y0) })), lines = [], used = new Set(), xs = roof.pts.map(p => p[0]), zs = roof.pts.map(p => p[1]), on = (x, z, m = 0.3) => x > Math.min(...xs) - m && x < Math.max(...xs) + m && z > Math.min(...zs) - m && z < Math.max(...zs) + m, r2 = v => Math.round(v * 100) / 100;
  const perp = (g, x, y) => { const t = Math.max(0, Math.min(1, ((x - g.x0) * (g.x1 - g.x0) + (y - g.y0) * (g.y1 - g.y0)) / (g.L * g.L || 1))); return Math.hypot(x - g.x0 - t * (g.x1 - g.x0), y - g.y0 - t * (g.y1 - g.y0)) };
  for (const i of s.items) { const m = /^(RIDGE|VALLEY|HIP)S?$/i.exec(i.s); if (!m) continue; let best = null; for (const g of S) { if (g.L < 40 || used.has(g)) continue; const d = perp(g, i.x, i.y); if (d < 14 && on(X(g.x0), Z(g.y0), 0.35) && on(X(g.x1), Z(g.y1), 0.35) && (!best || d < best.d)) best = { g, d } } if (!best) continue; used.add(best.g); const g = best.g; lines.push({ k: /V/i.test(m[1][0]) ? 'valley' : 'ridge', a: [r2(X(g.x0)), r2(Z(g.y0))], b: [r2(X(g.x1)), r2(Z(g.y1))] }) }
  // the same lines again where no name sits beside them: slanting ones are valleys, ones square to the roof are ridges
  if (lines.length > 2) { const w0 = mode([...used].map(g => g.w || 0), 0.05), seen = lines.map(l => [...l.a, ...l.b]), same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.4 && Math.hypot(p[2] - q[2], p[3] - q[3]) < 0.4 || Math.hypot(p[0] - q[2], p[1] - q[3]) < 0.4 && Math.hypot(p[2] - q[0], p[3] - q[1]) < 0.4, skew = l => Math.min(Math.abs(l.b[0] - l.a[0]), Math.abs(l.b[1] - l.a[1])) > 1, sk = lines.filter(l => l.k === 'valley').every(skew), ends = () => lines.flatMap(l => [l.a, l.b]);
    for (let n = 0; n < 2; n++) for (const g of S) { if (used.has(g) || g.L < 40 || Math.abs((g.w || 0) - w0) > 0.06) continue; const l = { a: [r2(X(g.x0)), r2(Z(g.y0))], b: [r2(X(g.x1)), r2(Z(g.y1))] }, k = [...l.a, ...l.b]; if (!on(...l.a, -0.02) || !on(...l.b, -0.02) || Math.hypot(k[2] - k[0], k[3] - k[1]) < 3 || seen.some(q => same(q, k))) continue; const s2 = skew(l); if (s2 && !sk) continue; if (!s2 && !ends().some(e => Math.min(Math.hypot(e[0] - l.a[0], e[1] - l.a[1]), Math.hypot(e[0] - l.b[0], e[1] - l.b[1])) < 0.6)) continue; used.add(g); seen.push(k); lines.push({ k: s2 ? 'valley' : 'ridge', ...l }) } }
  const drains = [], spouts = [], falls = [], far = (l, p, m) => l.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > m);
  const notes = s.items.filter(i => i.s.length > 3 && !/^(RIDGE|VALLEY)/i.test(i.s)).map(i => ({ i, k: /\bFALL\b/i.test(i.s) && i.s.length < 14 ? falls : /ROOF\s+DRAIN|\bDRAIN\b|^RD\b|\bR\.?W\.?O\b|OUTLET|DOWN\s?PIPE/i.test(i.s) ? drains : /SPITT?ER|SPOUT|GARGOYLE/i.test(i.s) ? spouts : 0, x1: i.rot ? i.x : i.x + i.w, y0: i.rot ? i.y - i.w : i.y - i.h }));
  const textAt = (x, y) => { let b = null; for (const n of notes) { const dx = Math.max(n.i.x - x, 0, x - n.x1), dy = Math.max(n.y0 - y, 0, y - n.i.y), d = Math.hypot(dx, dy); if (d < 26 && (!b || d < b.d)) b = { n, d } } return b?.n };
  for (const f of data.fills || []) { const w = f.x1 - f.x0, h = f.y1 - f.y0, [r, g, b] = rgb(f.c); if (r + g + b > 120 || w < 2 || w > 9 || Math.abs(w - h) > 0.8) continue; let x = (f.x0 + f.x1) / 2, y = (f.y0 + f.y1) / 2; const P = [r2(X(x)), r2(Z(y))]; if (!on(...P) || Math.min(P[0] - Math.min(...xs), Math.max(...xs) - P[0], P[1] - Math.min(...zs), Math.max(...zs) - P[1]) < 0.08) continue;
    // follow the leader away from the dot, until it reaches some writing
    const seen = new Set(); let hit = null; for (let n = 0; n < 5 && !hit; n++) { let b = null; for (const q of S) { if (seen.has(q) || used.has(q) || q.L < 3) continue; for (const [u, v, p, t] of [[q.x0, q.y0, q.x1, q.y1], [q.x1, q.y1, q.x0, q.y0]]) { const d = Math.hypot(u - x, v - y); if (d < (n ? 1.5 : w / 2 + 1.5) && (!b || q.L > b.q.L)) b = { q, d, p, t } } } if (!b) break; seen.add(b.q); x = b.p; y = b.t; hit = textAt(x, y) }
    // the note is a paragraph: any line of it may be the one the leader touches
    const para = hit ? [hit] : []; for (let n = 0; n < para.length && para.length < 14; n++) for (const q of notes) if (!para.includes(q) && q.i.rot === para[n].i.rot && Math.abs(q.i.x - para[n].i.x) < 4 && Math.abs(q.i.y - para[n].i.y) < 1.7 * q.i.h) para.push(q);
    const k = hit && (hit.k || para.filter(n => n.k && n.k !== falls)[0]?.k); if (k && far(k, P, 0.4)) k.push(P) }
  // water runs off each slope towards the nearest valley
  const val = lines.filter(l => l.k === 'valley'), arrows = falls.map(p => { let b = null; for (const l of val) { const dx = l.b[0] - l.a[0], dz = l.b[1] - l.a[1], t = Math.max(0, Math.min(1, ((p[0] - l.a[0]) * dx + (p[1] - l.a[1]) * dz) / (dx * dx + dz * dz || 1))), q = [l.a[0] + dx * t, l.a[1] + dz * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d > 0.1 && (!b || d < b.d)) b = { d, u: [r2((q[0] - p[0]) / d), r2((q[1] - p[1]) / d)] } } return b && { p, u: b.u } }).filter(Boolean);
  const inch = v => v.trim().split(/\s+/).reduce((t, p) => t + (p.includes('/') ? p.split('/')[0] / p.split('/')[1] : +p), 0), scr = s.items.map(i => /SCREED\D{0,12}(\d[\d\s\/]*)["\u201d]?\s*(?:-|TO)\s*(\d[\d\s\/]*)["\u201d]/i.exec(i.s)).find(Boolean), scm = scr ? null : s.items.map(i => /SCREED\D{0,12}(\d{2,3})\s*(?:MM)?\s*(?:-|TO)\s*(\d{2,3})\s*MM/i.exec(i.s)).find(Boolean), screed = scr ? [Math.round(inch(scr[1]) * 25.4), Math.round(inch(scr[2]) * 25.4)] : scm ? [+scm[1], +scm[2]] : null;
  const said = +(s.items.map(i => /^(\d{1,3})\s*No\b.*DRAIN/i.exec(i.s)).find(Boolean)?.[1] || 0);
  return lines.length || drains.length || spouts.length ? { ...(said ? { said } : {}), lines, drains, spouts, arrows, ...(screed && screed[1] >= screed[0] && screed[1] < 400 ? { screed } : {}) } : null;
}
// roof outline: flood the roof drawing from outside; what the flood can't reach is roof, less the open court inside it
function roofOutline(data, X, Z, ext, inside) {
  const c = 0.1, nx = Math.ceil((ext.x1 - ext.x0) / c), nz = Math.ceil((ext.z1 - ext.z0) / c); if (nx * nz > 6e6 || nx < 20 || nz < 20) return null;
  const L = hv(data, X, Z), g = new Uint8Array(nx * nz), I = x => Math.floor((x - ext.x0) / c), J = z => Math.floor((z - ext.z0) / c);
  for (const l of L.H) { if (l.b - l.a < 0.25) continue; const j = J(l.v); if (j < 0 || j >= nz) continue; for (let i = Math.max(0, I(l.a)); i <= Math.min(nx - 1, I(l.b)); i++) g[j * nx + i] = 1 }
  for (const l of L.V) { if (l.b - l.a < 0.25) continue; const i = I(l.v); if (i < 0 || i >= nx) continue; for (let j = Math.max(0, J(l.a)); j <= Math.min(nz - 1, J(l.b)); j++) g[j * nx + i] = 1 }
  const flood = (seeds, block) => { const m = new Uint8Array(nx * nz), q = []; for (const k of seeds) if (!block[k] && !m[k]) { m[k] = 1; q.push(k) } while (q.length) { const k = q.pop(), i = k % nx, j = (k / nx) | 0; for (const n of [i ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j ? k - nx : -1, j < nz - 1 ? k + nx : -1]) if (n >= 0 && !m[n] && !block[n]) { m[n] = 1; q.push(n) } } return m };
  const border = []; for (let i = 0; i < nx; i++) border.push(i, (nz - 1) * nx + i); for (let j = 0; j < nz; j++) border.push(j * nx, j * nx + nx - 1);
  const out = flood(border, g); let sol = new Uint8Array(nx * nz); for (let k = 0; k < nx * nz; k++) sol[k] = out[k] ? 0 : 1;
  // rub out thin leftovers (leader lines, text boxes touching the edge): shrink then grow by 0.5 m
  const sweep = (m, r, v) => { for (const [n1, n2, s1, s2] of [[nz, nx, nx, 1], [nx, nz, 1, nx]]) { const o = m.slice(); for (let a = 0; a < n1; a++) { let last = -1e9; for (let b = 0; b < n2; b++) { const k = a * s1 + b * s2; if (o[k] === v) last = b; else if (b - last <= r) m[k] = v } last = 1e9; for (let b = n2 - 1; b >= 0; b--) { const k = a * s1 + b * s2; if (o[k] === v) last = b; else if (last - b <= r) m[k] = v } } } };
  sweep(sol, 5, 0); sweep(sol, 5, 1);
  const trace = (m, seedTest) => { // biggest (or seeded) patch of 1s → its outer edge as a polygon
    const seen = new Uint8Array(nx * nz); let best = null; for (let k = 0; k < nx * nz; k++) { if (!m[k] || seen[k]) continue; const q = [k], cs = []; seen[k] = 1; while (q.length) { const p = q.pop(); cs.push(p); const i = p % nx, j = (p / nx) | 0; for (const n of [i ? p - 1 : -1, i < nx - 1 ? p + 1 : -1, j ? p - nx : -1, j < nz - 1 ? p + nx : -1]) if (n >= 0 && m[n] && !seen[n]) { seen[n] = 1; q.push(n) } } if ((!seedTest || cs.includes(seedTest)) && (!best || cs.length > best.length)) best = cs }
    if (!best) return null; const M = new Uint8Array(nx * nz); for (const k of best) M[k] = 1; let s = Infinity; for (const k of best) if (k < s) s = k; let i = s % nx, j = (s / nx) | 0; const at = (a, b) => a >= 0 && b >= 0 && a < nx && b < nz && M[b * nx + a];
    let x = i, y = j, d = 0; const pts = []; const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    do { pts.push([x, y]); x += D[d][0]; y += D[d][1]; // keep the patch on the right-hand side
      const R = [[x, y], [x - 1, y], [x - 1, y - 1], [x, y - 1]][d], Lf = [[x, y - 1], [x, y], [x - 1, y], [x - 1, y - 1]][d]; if (at(...Lf)) d = (d + 3) % 4; else if (!at(...R)) d = (d + 1) % 4 } while ((x !== i || y !== j) && pts.length < 2e5);
    // edges only, then flatten steps under 0.4 m and move each edge onto the nearest long drawn line
    let E = []; for (let k = 0; k < pts.length; k++) { const [a, b] = pts[k], [p, q] = pts[(k + 1) % pts.length], h = b === q, v = h ? b : a, e = E[E.length - 1]; if (e && e.h === h && e.v === v) e.n++; else E.push({ h, v, n: 1 }) }
    if (E.length > 1 && E[0].h === E[E.length - 1].h && E[0].v === E[E.length - 1].v) { E[0].n += E.pop().n }
    for (let go = true; go && E.length > 4;) { go = false; let k = -1; for (let a = 0; a < E.length; a++) if (E[a].n < 4 && (k < 0 || E[a].n < E[k].n)) k = a; if (k >= 0) { const a = E[(k - 1 + E.length) % E.length], b = E[(k + 1) % E.length]; if (a.h === b.h) { if (b.n > a.n) a.v = b.v; a.n += b.n; const ib = (k + 1) % E.length; E = E.filter((_, q) => q !== k && q !== ib); go = true } } }
    const val = E.map(e => { const raw = (e.h ? ext.z0 : ext.x0) + e.v * c, ls = e.h ? L.H : L.V; let b = raw, bd = 0.25; for (const l of ls) if (l.b - l.a > Math.min(3, e.n * c * 0.5) && Math.abs(l.v - raw) < bd) { bd = Math.abs(l.v - raw); b = l.v } return b });
    return E.map((e, k) => { const p = (k - 1 + E.length) % E.length; return e.h ? [r3(val[p]), r3(val[k])] : [r3(val[k]), r3(val[p])] }) };
  const pts = trace(sol); if (!pts || pts.length < 4) return null; let hole = null;
  if (inside) { const k0 = J(inside.z) * nx + I(inside.x); let s = -1; for (let r = 0; r < 20 && s < 0; r++) for (const d of [0, 1, -1, nx, -nx]) if (!g[k0 + d * r] && !out[k0 + d * r]) { s = k0 + d * r; break }
    if (s >= 0) { const m = flood([s], g); sweep(m, 3, 1); sweep(m, 3, 0); let n = 0; for (const v of m) n += v; if (n * c * c > 9) hole = trace(m) } }
  return { pts, hole };
}

// beams: pairs of parallel lines at beam width, joined across the columns and beams they pass through
function strips(ls, wMin, wMax, minLen = 0.8) {
  const out = [];
  for (let i = 0; i < ls.length; i++) { let free = [[ls[i].a, ls[i].b]]; for (let j = i + 1; j < ls.length && ls[j].v - ls[i].v <= wMax && free.length; j++) { const w = ls[j].v - ls[i].v; if (w < 0.03) continue;
      const hit = []; free = free.flatMap(([p, q]) => { const m = Math.max(p, ls[j].a), n = Math.min(q, ls[j].b); if (n - m < 0.15) return [[p, q]]; hit.push([m, n]); return [[p, m], [n, q]].filter(([e, f]) => f - e > 0.15) }); if (w >= wMin) for (const [a, b] of hit) out.push({ v: (ls[i].v + ls[j].v) / 2, w, a, b }) } }
  out.sort((p, q) => p.v - q.v || p.a - q.a); const lines = []; for (const r of out) { const l = lines.find(l => Math.abs(l.v - r.v) < 0.06 && Math.abs(l.w - r.w) < 0.06); if (l) l.r.push(r); else lines.push({ v: r.v, w: r.w, r: [r] }) }
  return lines.flatMap(l => { l.r.sort((p, q) => p.a - q.a); const m = []; for (const r of l.r) { const c = m[m.length - 1]; if (c && r.a - c.b < 0.75) c.b = Math.max(c.b, r.b); else m.push({ v: l.v, w: l.w, a: r.a, b: r.b }) } return m }).filter(r => r.b - r.a >= minLen);
}
// beam sizes drawn as small sections with the name underneath ("BEAM TYPE 1": width below it, depth at its side)
function beamTypes(s) { const out = {}; for (const m of s.items) { const t = /^(BEAM TYPE \d+|FLAT BEAM|BELT\b.*BEAM|TYP(?:ICAL|\.)? BEAM)$|^(BEAM TYPE \d+)\b/i.exec(m.s); if (!t || m.rot) continue; const k = (t[1] || t[2]).toUpperCase().replace(/^(BELT.*|TYP.*)$/, 'TYP. BEAM'), mx = m.x + m.w / 2; let w = null, d = null, bw = 110, bd = 230;
    for (const q of s.items) { if (!/^\d{3}$/.test(q.s)) continue; const qx = q.x + (q.rot ? 0 : q.w / 2), dy = m.y - (q.rot ? q.y - q.w / 2 : q.y), dx = Math.abs(qx - mx); if (dy < 0 || dx > 110) continue; if (!q.rot && dy + dx < bw) { bw = dy + dx; w = +q.s / 1000 } if (q.rot && dy + dx < bd) { bd = dy + dx; d = +q.s / 1000 } }
    if (d && (w || /FLAT/.test(k)) && !out[k]) out[k] = { w, d } } return out }

// section marks on a plan: a numbered bubble over a sheet number ("3 / S05"), an arrow for the way it looks, and its line
function cutMarks(s, data) { const out = [];
  for (const k of s.items) { if (!/^[AS]-?\d{2,3}$/.test(k.s) || k.rot || k.x > s.vp.width * 0.9) continue; const cx = k.x + k.w / 2, n = s.items.find(q => /^(\d{1,2}|[A-Z])$/.test(q.s) && Math.abs(q.x + q.w / 2 - cx) < 12 && q.y < k.y && k.y - q.y < 32); if (!n) continue; const cy = (n.y + k.y - k.h) / 2;
    const fs = (data.fills || []).filter(f => { const [r, g, b] = rgb(f.c), w = f.x1 - f.x0; return r + g + b < 120 && w > 6 && w < 40 && Math.abs((f.x0 + f.x1) / 2 - cx) < 32 && Math.abs((f.y0 + f.y1) / 2 - cy) < 32 }); if (fs.length < 2) continue;
    const mx = (Math.min(...fs.map(f => f.x0)) + Math.max(...fs.map(f => f.x1))) / 2 - cx, my = (Math.min(...fs.map(f => f.y0)) + Math.max(...fs.map(f => f.y1))) / 2 - cy, vert = Math.abs(mx) > Math.abs(my), look = vert ? [Math.sign(mx), 0] : [0, Math.sign(my)];
    let a = vert ? cy : cx, b = a; for (const g of data.all || data.segs) { const on = vert ? Math.abs(g.x0 - cx) < 3 && Math.abs(g.x1 - cx) < 3 : Math.abs(g.y0 - cy) < 3 && Math.abs(g.y1 - cy) < 3; if (!on || isNote(g.c)) continue; const p = vert ? [g.y0, g.y1] : [g.x0, g.x1]; if (Math.abs(p[1] - p[0]) < 20) continue; a = Math.min(a, ...p); b = Math.max(b, ...p) }
    if (b - a < 40) continue; out.push({ num: n.s, ref: k.s, vert, at: vert ? cx : cy, mark: vert ? cy : cx, a, b, look }) } return out }

export async function fuse(pdf, OPS, R, analyse, progress = () => { }) {
  const site = R.plans.find(s => s.site) || R.plans.find(s => s.self), rep = [], X = { columns: [], sizes: {}, found: {}, report: rep, foyers: [], extra: [] }; R.fused = X;
  const say = (t, sheets) => rep.push({ t, sheets });
  X.sizes = readSizes(R.sheets); const ns = Object.keys(X.sizes).length; if (ns) say('Door and window sizes read for ' + Object.keys(X.sizes).sort().join(', '), [...new Set(Object.values(X.sizes).map(v => v.from))]);
  // ---- levels and details from sections and elevations
  const tof = levelOf(R.sheets, /^T\.?\s?O\.?\s?F\b/i), bof = levelOf(R.sheets, /^B\.?\s?O\.?\s?F\b/i);
  if (tof != null && bof != null && tof < 0 && bof < tof) { X.found.depth = -bof / 1000; X.found.fd = X.found.pd = (tof - bof) / 1000; say('Footings run from ' + tof + ' to ' + bof + ' mm below ground', []) }
  for (const s of R.sheets) { if (!s.items.some(i => /CORRIDOR|WALKWAY/i.test(i.s))) continue; for (const c of s.items.filter(i => /^C\.?\s?L\.?$/.test(i.s))) { const g = s.items.filter(i => /^G\.?\s?L\.?$/.test(i.s) && i.y > c.y).sort((a, b) => Math.abs(a.x - c.x) + a.y - Math.abs(b.x - c.x) - b.y)[0]; if (!g) continue;
      const d = s.items.filter(i => /^\d{2,4}$/.test(i.s) && i.rot && i.y > c.y - 5 && i.y - i.w < g.y + 5 && Math.abs(i.x - g.x) < 120).map(i => +i.s).filter(v => v >= 50 && v <= 1500)[0]; if (d && X.corridor == null) { X.corridor = d / 1000; say('Corridor level ' + d + ' mm above ground', [s.n]) } } }
  let up = null; const upS = []; for (const s of R.sheets) for (const i of s.items) { const m = /(\d{3})\s*MM\s+(?:HIGH\s+)?(?:UPSTAND|PARAPET)/i.exec(i.s); if (m) { up = +m[1] / 1000; if (!upS.includes(s.n)) upS.push(s.n) } }
  { const h = []; for (const s of R.sheets) for (const i of s.items) { const m = /(\d{2,3})\s*MM\b.*\b(?:HARD\s?CORE|THICK LAYER|THK\.? LAYER|GRANULAR|MARL)/i.exec(i.s); if (m && +m[1] >= 75 && +m[1] <= 600) for (let k = s.role === 'foundation' ? 3 : 1; k--;) h.push(+m[1]) } const v = mode(h); if (v) { X.found.hard = v / 1000; say(v + ' mm of hardcore under the floors', []) } }
  const rails = R.sheets.filter(s => /elevation|section/.test(s.role) && s.items.some(i => /HAND\s?RAIL/i.test(i.s))).map(s => s.n); X.rails = rails.length > 0;
  let cs = null; for (const s of R.sheets) for (const i of s.items) { const m = /(\d{3})\s*mm\s*(?:x|by)\s*(\d{3})\s*(?:mm)?\s*COL/i.exec(i.s) || /R\.?C\.?\s*(\d{3})\s*mm.*COL/i.exec(i.s); if (m) cs = +m[1] / 1000 }
  if (!site?._data) return;
  // ---- exact position and size of each block, from the overall plan
  progress('Lining up each block with the overall plan', 0.93);
  const sx = x => (x - site.origin.x) * site.mpu, sz = y => (y - site.origin.y) * site.mpu, SL = hv(site._data, sx, sz);
  const blocks = R.plans.filter(s => s !== site || s.self).flatMap(s => (s.buildings || []).map(b => ({ s, b }))).filter(q => q.b.place && !(q.b.floor > 0));
  const rot = (b) => { const c = Math.round(Math.cos(b.place.rot * Math.PI / 180)), s = Math.round(Math.sin(b.place.rot * Math.PI / 180)); return (x, y) => ({ x: x * c - y * s, z: x * s + y * c }) };
  const T = b => { const r = rot(b); return (x, y) => { const q = r(x, y); return { x: q.x + b.place.dx, z: q.z + b.place.dz } } };
  if (!site.self) for (const { b } of blocks) {
    const g = rot(b), A = runs(b.walls, g), B = { H: SL.H.map(l => ({ ...l, v: l.v - b.place.dz, a: l.a - b.place.dx, b: l.b - b.place.dx })), V: SL.V.map(l => ({ ...l, v: l.v - b.place.dx, a: l.a - b.place.dz, b: l.b - b.place.dz })) };
    const f = register(A, B, { faces: true, range: 3, ks: KS }); if (!f || f.share < 0.25) continue;
    const k = f.k; for (const w of b.walls) { w.x1 *= k; w.y1 *= k; w.x2 *= k; w.y2 *= k; for (const o of w.openings) { o.off *= k; o.w *= k } } for (const l of b.labels) { l.x *= k; l.z *= k }
    b.bbox = { x0: b.bbox.x0 * k, z0: b.bbox.z0 * k, x1: b.bbox.x1 * k, z1: b.bbox.z1 * k }; b.len *= k; b.mpu *= k; b.place.dx += f.dx; b.place.dz += f.dz; b.place.share = f.share; b.place.k = k;
  }
  if (blocks.some(q => q.b.place.share)) say('Each block lined up wall-for-wall with the overall plan', [site.n]);
  const gap = (b, m) => { const s = b.sheetBox, [x, y] = m.vert ? [m.at, m.mark] : [m.mark, m.at]; return Math.hypot(Math.max(0, s.x0 - x, x - s.x1), Math.max(0, s.y0 - y, y - s.y1)) };
  const cuts = [], addCut = (m, FX, FZ, from) => { const v = m.vert ? FX(m.at) : FZ(m.at), f = m.vert ? FZ : FX, c = { ...m, v, a: Math.min(f(m.a), f(m.b)), b: Math.max(f(m.a), f(m.b)), mark: f(m.mark), from }; if (!cuts.some(o => o.num === c.num && o.ref === c.ref)) cuts.push(c) };
  for (const s of R.plans) if (s._data && (s !== site || s.self)) for (const m of cutMarks(s, s._data)) { const bs = (s.buildings || []).filter(b => b.place && !b.place.rot).sort((p, q) => gap(p, m) - gap(q, m)); if (bs[0]) addCut(m, x => (x - bs[0].origin.x) * bs[0].mpu + bs[0].place.dx, y => (y - bs[0].origin.y) * bs[0].mpu + bs[0].place.dz, s.n) }
  // ---- foundation plans: footings, columns, and a second look at the walls
  const fs = R.sheets.filter(s => s.role === 'foundation'), fwid = [], pwid = []; let fN = 0;
  for (const s of fs) { progress('Tracing foundations on sheet ' + s.n, 0.94); let a; try { a = await analyse(await pdf.getPage(s.n), s, OPS) } catch (e) { continue } if (!a.mpu) continue;
    for (const fb of a.buildings) {
      let best = null; const A = runs(fb.walls); for (const q of blocks) { const B = runs(q.b.walls, T(q.b)), long = w => Math.max(w.x1 - w.x0, w.z1 - w.z0), k0 = long(q.b.bbox) / long(fb.bbox), half = KS.filter((_, i) => i % 2 === 0), f = register(A, B, { ks: Math.abs(k0 - 1) > 0.05 && k0 > 0.5 && k0 < 2 ? half.concat(half.map(k => k * k0)) : half, pref: [1, k0], tol: 0.06 }); if (f) { f.fit = f.s / Math.min(f.total, q.b.len); if (!best || f.fit > best.fit) best = { ...f, q } } }
      if (!best || best.fit < 0.45) continue; fN++; const { k, dx, dz, q } = best, F = (x, z) => ({ x: x * k + dx, z: z * k + dz }); fb.to = best; q.b.hasFound = (q.b.hasFound || []).concat(s.n);
      const mpu = fb.mpu * k, ox = fb.origin.x, oy = fb.origin.y, FX = x => (x - ox) * mpu + dx, FZ = y => (y - oy) * mpu + dz;
      const L = hv(a._data, FX, FZ), hL = hv(a._data, FX, FZ, g => !isNote(g.c) && g.w >= 0.8), fr = runs(fb.walls, F);
      (q.b.fw ||= []).push(fr);
      // strip width: the pair of lines either side of each foundation wall
      for (const [rs, ls] of [[fr.H, L.H], [fr.V, L.V]]) for (const r of rs) { if (r.b - r.a < 2.5) continue; for (let d = 0.27; d <= 0.65; d += 0.005) { const c = Math.min(cover(ls, r.v - d, r.a, r.b, 0.012), cover(ls, r.v + d, r.a, r.b, 0.012)); if (c > 0.3 * (r.b - r.a)) { const nl = v => ls.slice(lower(ls, v - 0.015), lower(ls, v + 0.015)).filter(p => p.b > r.a && p.a < r.b).sort((p, q) => (q.b - q.a) - (p.b - p.a))[0]; const p = nl(r.v - d), q = nl(r.v + d); fwid.push(p && q ? q.v - p.v : 2 * d); break } } }
      // ground beams named with their size ("450mm BY 450mm GB"); those under walls are already strip footings
      for (const i of s.items) { const m = /(\d{3})\s*mm\s*(?:x|by)\s*(\d{3})\s*mm.*\b(?:GB|GROUND BEAM)/i.exec(i.s); if (!m || i.x < fb.sheetBox.x0 - 60 || i.x > fb.sheetBox.x1 + 60) continue; const w = +m[1] / 1000, dd = +m[2] / 1000, gx = FX(i.x + (i.rot ? -i.h / 2 : i.w / 2)), gz = FZ(i.y - (i.rot ? i.w / 2 : i.h / 2)), d = i.rot ? 'V' : 'H', v = i.rot ? gx : gz, al = i.rot ? gz : gx;
        const st = strips(hL[d].filter(l => Math.abs(l.v - v) < 1.5), w - 0.04, w + 0.04, 2).filter(r => al > r.a - 0.5 && al < r.b + 0.5).sort((p, q) => Math.abs(p.v - v) - Math.abs(q.v - v))[0]; if (!st) continue; X.gbeams ||= []; if (X.gbeams.some(o => o.dir === d && Math.abs(o.v - st.v) < 0.3 && o.a < st.b && o.b > st.a)) continue; X.gbeams.push({ dir: d, v: st.v, a: st.a, b: st.b, w, d: dd, name: q.b.name, p: d === 'H' ? [st.a, st.v] : [st.v, st.a], q: d === 'H' ? [st.b, st.v] : [st.v, st.b] }) }
      // columns marked CL1, C1 …, centred on their own outline
      const sb = fb.sheetBox, size = cs || 0.3;
      for (const i of s.items) { if (!/^(CL|C|COL)\s?-?\d{1,2}$/i.test(i.s) || i.x < sb.x0 - 60 || i.x > sb.x1 + 60 || i.y < sb.y0 - 60 || i.y > sb.y1 + 60) continue;
        let hit = 0; const cx = FX(i.x + i.w / 2), cz = FZ(i.y - i.h / 2), snap = (ls, v, al) => { let b = v, bd = 0.4; for (const p of ls) { if (al < p.a - 0.4 || al > p.b + 0.4 || Math.abs(p.v - v) > 0.6) continue; for (const r of ls) { if (al < r.a - 0.4 || al > r.b + 0.4) continue; if (Math.abs(r.v - p.v - size) < 0.03) { const m = (r.v + p.v) / 2; if (Math.abs(m - v) < bd) { bd = Math.abs(m - v); b = m } } } } if (bd < 0.4) hit++; return b };
        const c = { x: snap(hL.V, cx, cz), z: snap(hL.H, cz, cx), s: size, sheet: s.n, name: q.b.name }; c.hit = hit; const od = X.columns.findIndex(o => Math.hypot(o.x - c.x, o.z - c.z) < 0.6); if (od >= 0) { if (X.columns[od].hit >= hit) continue; X.columns[od] = c } else X.columns.push(c);
        for (let d = 0.45; d <= 1.25; d += 0.01) { const near = (ls, v, al) => ls.find(p => Math.abs(p.v - v) < 0.03 && p.b - p.a > 0.3 && p.a < al + 1.3 && p.b > al - 1.3), l = near(L.V, c.x - d, c.z), r = near(L.V, c.x + d, c.z), t = near(L.H, c.z - d, c.x), u = near(L.H, c.z + d, c.x); if (l && r && t && u) { pwid.push((r.v - l.v + u.v - t.v) / 2); break } } }
    }
    const fb0 = a.buildings.filter(b => b.to); for (const m of cutMarks(s, a._data)) { const fb = fb0.sort((p, q) => gap(p, m) - gap(q, m))[0]; if (!fb) continue; const { k, dx, dz } = fb.to, mp = fb.mpu * k, X1 = x => (x - fb.origin.x) * mp + dx, Z1 = y => (y - fb.origin.y) * mp + dz; addCut(m, X1, Z1, s.n) }
    delete a._data }
  // a column row with nearly every partner across the block: fill in the unlabelled ones
  let filled = 0; for (const { b } of blocks) { const C = X.columns.filter(c => c.name === b.name); if (C.length < 8) continue;
    for (const [u, v] of [['x', 'z'], ['z', 'x']]) { const lines = []; for (const c of C) { const l = lines.find(l => Math.abs(l.v - c[u]) < 0.35); if (l) l.c.push(c); else lines.push({ v: c[u], c: [c] }) } const big = lines.filter(l => l.c.length >= 5).sort((p, q) => q.c.length - p.c.length).slice(0, 2); if (big.length < 2) continue;
      for (const [p, q] of [big, [big[1], big[0]]]) { const miss = p.c.filter(c => !q.c.some(o => Math.abs(o[v] - c[v]) < 0.6)); if (!miss.length || miss.length > p.c.length * 0.3) continue; for (const c of miss) { const n = { ...c, [u]: q.c[0][u] }; if (X.columns.some(o => Math.hypot(o.x - n.x, o.z - n.z) < 0.6)) continue; X.columns.push(n); q.c.push(n); filled++ } } } }
  const fw = mode(fwid, 0.03), pw = mode(pwid, 0.05); if (fw) X.found.fw = Math.round(fw * 100) / 100; if (pw) X.found.pw = Math.round(pw * 100) / 100;
  if (fN) say('Foundation plans traced for ' + fN + ' block' + (fN > 1 ? 's' : '') + (fw ? ': strip footings ' + Math.round(X.found.fw * 1000) + ' mm wide' : '') + (pw ? ', column bases ' + Math.round(X.found.pw * 1000) + ' mm square' : ''), fs.map(s => s.n));
  if (X.gbeams?.length) say(X.gbeams.length + ' ground beams, ' + Math.round(X.gbeams[0].w * 1000) + ' × ' + Math.round(X.gbeams[0].d * 1000), fs.map(s => s.n));
  if (X.columns.length) say(X.columns.length + ' columns, ' + Math.round(X.columns[0].s * 1000) + ' mm square' + (filled ? ' (' + filled + ' not labelled on the drawing, placed opposite their partners)' : ''), [...new Set(X.columns.map(c => c.sheet))]);
  // ---- cross-check walls: on the foundation plan and the overall plan but missing from the floor plan → put in
  let added = 0, unseen = 0;
  for (const { b } of blocks) { if (!b.fw) continue; const W = runs(b.walls, T(b)), inv = (() => { const c = Math.round(Math.cos(b.place.rot * Math.PI / 180)), s = Math.round(Math.sin(b.place.rot * Math.PI / 180)); return p => { const x = p.x - b.place.dx, z = p.z - b.place.dz; return { x: x * c + z * s, y: -x * s + z * c } } })();
    const F = { H: b.fw.flatMap(f => f.H).sort((p, q) => p.v - q.v), V: b.fw.flatMap(f => f.V).sort((p, q) => p.v - q.v) };
    for (const d of ['H', 'V']) for (const w of W[d]) b.walls[w.i].foot = cover(F[d], w.v, w.a, w.b, 0.3) > 0.5 * (w.b - w.a);
    const bb = [T(b)(b.bbox.x0, b.bbox.z0), T(b)(b.bbox.x1, b.bbox.z1)], x0 = Math.min(bb[0].x, bb[1].x) - 0.3, x1 = Math.max(bb[0].x, bb[1].x) + 0.3, z0 = Math.min(bb[0].z, bb[1].z) - 0.3, z1 = Math.max(bb[0].z, bb[1].z) + 0.3;
    for (const d of ['H', 'V']) for (const f of F[d]) { let parts = [[f.a, f.b]]; for (const w of W[d]) if (Math.abs(w.v - f.v) < 0.35) parts = parts.flatMap(([p, q]) => w.b <= p || w.a >= q ? [[p, q]] : [[p, w.a], [w.b, q]].filter(([m, n]) => n > m));
      for (const [p, q] of parts) { const [lo, hi] = d === 'H' ? [x0, x1] : [z0, z1], u = Math.max(p, lo), v = Math.min(q, hi); if (v - u < 1.2 || f.v < (d === 'H' ? z0 : x0) || f.v > (d === 'H' ? z1 : x1)) continue;
        const on = Math.min(cover(SL[d], f.v - f.t / 2, u, v, 0.06), cover(SL[d], f.v + f.t / 2, u, v, 0.06)) / (v - u); if (on < 0.55) { unseen++; continue }
        const A = inv(d === 'H' ? { x: u, z: f.v } : { x: f.v, z: u }), B = inv(d === 'H' ? { x: v, z: f.v } : { x: f.v, z: v }); b.walls.push({ x1: A.x, y1: A.y, x2: B.x, y2: B.y, t: f.t, openings: [], foot: true, from: 'foundation' }); b.len += v - u; added++ } } }
  if (added) say(added + ' wall' + (added > 1 ? 's' : '') + ' missing from the floor plans put in from the foundation and overall plans', fs.map(s => s.n).concat(site.n));
  X.unseen = unseen;
  // ---- roof plan, lined up by its grid letters and numbers
  progress('Tracing the roof plan', 0.97);
  const grid = s => s.items.filter(i => i.h > 8 && /^([A-Z]|([A-Z])\2|\d{1,2})$/.test(i.s)).map(i => ({ s: i.s, x: i.x + i.w / 2, y: i.y - i.h / 2 })), G0 = grid(site), area = R.areas?.[0];
  for (const s of R.sheets.filter(s => s.role === 'roof')) { if (X.roof) break; const G = grid(s), pr = []; for (const g of G) for (const h of G0) if (g.s === h.s) pr.push([g, h]); if (pr.length < 8) continue;
    const data = await extract(await pdf.getPage(s.n), OPS), px = mode(pr.map(([g, h]) => g.x - h.x), 2), all = new Map(); for (const [g, h] of pr) { const k = Math.round((g.x - h.x) / 3); all.set(k, (all.get(k) || 0) + 1) }
    const dys = mode(pr.map(([g, h]) => g.y - h.y), 2), tries = [...all].filter(([, n]) => n >= 6).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => mode(pr.map(([g, h]) => g.x - h.x).filter(v => Math.abs(v - k * 3) < 4), 1));
    for (const ddx of tries.length ? tries : [px]) { const RX = x => sx(x - ddx), RZ = y => sz(y - dys); let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const { b } of blocks) for (const p of [T(b)(b.bbox.x0, b.bbox.z0), T(b)(b.bbox.x1, b.bbox.z1)]) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z) }
      const ex = { x0: x0 - 4, z0: z0 - 4, x1: x1 + 4, z1: z1 + 4 }, mid = area ? { x: (area.rect.x0 + area.rect.x1) / 2, z: (area.rect.z0 + area.rect.z1) / 2 } : null, o = roofOutline(data, RX, RZ, ex, mid); if (!o) continue;
      const xs = o.pts.map(p => p[0]), zs = o.pts.map(p => p[1]), w = Math.max(...xs) - Math.min(...xs), d = Math.max(...zs) - Math.min(...zs); if (w < (x1 - x0) * 0.8 || d < (z1 - z0) * 0.8 || Math.min(...xs) <= ex.x0 + 0.2 || Math.max(...xs) >= ex.x1 - 0.2) continue;
      if (area && !o.hole) { X.roofTry = o; continue } X.roof = { ...o, t: 0.15, up, sheet: s.n }; const fl = roofFalls(s, data, RX, RZ, X.roof); if (fl) { X.roof.falls = fl; const n = k => fl.lines.filter(l => l.k === k).length; say('Roof falls: ' + [n('ridge') && n('ridge') + ' ridges', n('valley') && n('valley') + ' valleys', fl.drains.length && fl.drains.length + ' roof drains' + (fl.said && fl.said !== fl.drains.length ? ' drawn (the note on the sheet says ' + fl.said + ')' : ''), fl.spouts.length && fl.spouts.length + ' spouts to the court', fl.screed && 'screed ' + fl.screed.join(' to ') + ' mm'].filter(Boolean).join(', '), [s.n]) } break }
  }
  for (const s of R.sheets.filter(s => /roof|structur|other/.test(s.role) && s.items.filter(i => /\bBEAM\b/i.test(i.s)).length > 8)) { if (X.beams) break; const G = grid(s), pr = []; for (const g of G) for (const h of G0) if (g.s === h.s) pr.push([g, h]); if (pr.length < 8) continue; const types = Object.assign({}, ...R.sheets.filter(q => q !== s && q.items.some(i => /BEAM/i.test(i.s))).map(beamTypes), beamTypes(s)), T1 = Object.entries(types).filter(([, t]) => t.w); if (!T1.length) continue;
    const dy = mode(pr.map(([g, h]) => g.y - h.y), 2), c = new Map(); for (const [g, h] of pr) { const k = Math.round((g.x - h.x) / 3); c.set(k, (c.get(k) || 0) + 1) } const E = X.roof ? { x0: Math.min(...X.roof.pts.map(p => p[0])), x1: Math.max(...X.roof.pts.map(p => p[0])), z0: Math.min(...X.roof.pts.map(p => p[1])), z1: Math.max(...X.roof.pts.map(p => p[1])) } : null; if (!E) break;
    let best = null; for (const [k, n] of c) { if (n < 6) continue; const dx = mode(pr.map(([g, h]) => g.x - h.x).filter(v => Math.abs(v - k * 3) < 4), 1), names = s.items.filter(i => /BEAM TYPE|TYP\.? BEAM/i.test(i.s) && sx(i.x - dx) > E.x0 && sx(i.x - dx) < E.x1 && sz(i.y - dy) > E.z0 && sz(i.y - dy) < E.z1).length; if (!best || names > best.names) best = { dx, names } } if (!best || best.names < 5) continue;
    const data = await extract(await pdf.getPage(s.n), OPS), grey = g => { const [r, gg, b] = rgb(g.c); return Math.min(r, gg, b) > 120 && Math.max(r, gg, b) - Math.min(r, gg, b) < 20 }, L = hv(data, x => sx(x - best.dx), y => sz(y - dy), g => g.w >= 0.8 && !grey(g));
    const inE = (v, a, b, h) => h ? v > E.z0 - 0.4 && v < E.z1 + 0.4 && b > E.x0 && a < E.x1 : v > E.x0 - 0.4 && v < E.x1 + 0.4 && b > E.z0 && a < E.z1, ws = T1.map(([, t]) => t.w), B = { H: [], V: [] };
    for (const d of ['H', 'V']) for (const r of strips(L[d].filter(l => inE(l.v, l.a, l.b, d === 'H')), 0.12, Math.max(...ws) + 0.17, 0.7)) { const t = T1.map(([k, t]) => [k, t, Math.abs(t.w - r.w)]).sort((p, q) => p[2] - q[2])[0]; if (t[2] > (t[1].w > 0.35 ? 0.17 : 0.035)) continue; const at = s.items.filter(i => /BEAM/i.test(i.s)).map(i => { const x = sx(i.x + (i.rot ? -i.h / 2 : i.w / 2) - best.dx), z = sz(i.y - (i.rot ? i.w / 2 : i.h / 2) - dy), [al, ac] = d === 'H' ? [x, z] : [z, x]; return { s: i.s, d: Math.abs(ac - r.v), in: al > r.a && al < r.b && !!i.rot === (d === 'V') || al > r.a && al < r.b && /FLAT/i.test(i.s) } }).filter(q => q.in && q.d < 0.6).sort((p, q) => p.d - q.d)[0]; if (at && /FLAT/i.test(at.s)) continue; B[d].push({ ...r, w: t[1].w, d: t[1].d, mark: t[0].replace(/\b(\w)(\w*)/g, (_, a, b) => a + b.toLowerCase()) }) }
    // carry ends to the beam they meet, then let the cross beams stop at the faces of the long ones so nothing is counted twice
    for (const [d, o] of [['H', 'V'], ['V', 'H']]) for (const r of B[d]) for (const e of ['a', 'b']) { const t = B[o].filter(q => r.v > q.a - 0.5 && r.v < q.b + 0.5 && Math.abs(q.v - r[e]) < q.w / 2 + 0.4).sort((p, q) => Math.abs(p.v - r[e]) - Math.abs(q.v - r[e]))[0]; if (t) r[e] = e === 'a' ? Math.min(r.a, t.v) : Math.max(r.b, t.v) }
    const big = (a, b) => a.w * a.d * 100 + (a.b - a.a) * 0.001 - b.w * b.d * 100 - (b.b - b.a) * 0.001; X.beams = [];
    for (const [d, o] of [['H', 'V'], ['V', 'H']]) for (const r of B[d]) { let parts = [[r.a, r.b]]; for (const q of B[o]) { const g = big(q, r); if (g < 0 || (g === 0 && d === 'H')) continue; if (r.v < q.a - 0.05 || r.v > q.b + 0.05) continue; parts = parts.flatMap(([m, n]) => q.v + q.w / 2 <= m || q.v - q.w / 2 >= n ? [[m, n]] : [[m, q.v - q.w / 2], [q.v + q.w / 2, n]].filter(([e, f]) => f - e > 0.3)) }
      for (const [m, n] of parts) X.beams.push({ p: d === 'H' ? [m, r.v] : [r.v, m], q: d === 'H' ? [n, r.v] : [r.v, n], w: r.w, d: r.d, mark: r.mark }) }
    const by = {}; for (const b of X.beams) { const k = b.mark + ' (' + Math.round(b.w * 1000) + ' × ' + Math.round(b.d * 1000) + ')'; by[k] = (by[k] || 0) + Math.hypot(b.q[0] - b.p[0], b.q[1] - b.p[1]) } if (X.beams.length) say('Roof beams: ' + Object.entries(by).map(([k, v]) => k + ' ' + v.toFixed(0) + ' m').join(', '), [s.n]); else X.beams = null }
  if (!X.roof && X.roofTry) X.roof = { ...X.roofTry, t: 0.15, up };
  if (X.roof) { const xs = X.roof.pts.map(p => p[0]), zs = X.roof.pts.map(p => p[1]); say('Roof slab ' + (Math.max(...xs) - Math.min(...xs)).toFixed(2) + ' × ' + (Math.max(...zs) - Math.min(...zs)).toFixed(2) + ' m' + (X.roof.hole ? ', open over the court' : '') + (up ? ', with a ' + Math.round(up * 1000) + ' mm upstand round the edge' : ''), [X.roof.sheet, ...upS].filter(Boolean)) }
  // ---- covered entrances between blocks (foyer, lobby, porch): floor at room level
  const W = { H: [], V: [] }; for (const { b } of blocks) { const r = runs(b.walls, T(b)); W.H.push(...r.H); W.V.push(...r.V) }
  for (const i of site.items.filter(i => /FOYER|LOBBY|PORCH|VERANDA/i.test(i.s))) { const x = sx(i.x + i.w / 2), z = sz(i.y); if (blocks.some(({ b }) => { const p = T(b)(b.bbox.x0, b.bbox.z0), q = T(b)(b.bbox.x1, b.bbox.z1); return x > Math.min(p.x, q.x) && x < Math.max(p.x, q.x) && z > Math.min(p.z, q.z) && z < Math.max(p.z, q.z) })) continue;
    const ray = (ls, v, al, dir) => ls.filter(l => al > l.a - 0.3 && al < l.b + 0.3 && (l.v - v) * dir > 0).sort((p, q) => (p.v - q.v) * dir)[0], l = ray(W.V, x, z, -1), r = ray(W.V, x, z, 1); if (!l || !r || r.v - l.v > 20) continue;
    const near = [l, r].sort((p, q) => (p.b - p.a) - (q.b - q.a))[0], z0 = near.a, zs = X.roof ? X.roof.pts.map(p => p[1]) : [near.b], z1 = Math.abs(Math.max(...zs) - near.b) < 1.5 ? near.b : near.b; if (z < z0 || z > z1) continue;
    if (!X.foyers.some(f => Math.abs(f.x0 - l.v) < 1)) { X.foyers.push({ name: i.s.replace(/\s*&\s*$/, ''), x0: l.v + l.t / 2, x1: r.v - r.t / 2, z0, z1 }); say(i.s.charAt(0) + i.s.slice(1).toLowerCase() + ' floor between the blocks', [site.n]) } }
  // ---- ramps outside the building: a box of lines marked RAMP with its inner end on the building
  const E = X.roof ? { x0: Math.min(...X.roof.pts.map(p => p[0])), x1: Math.max(...X.roof.pts.map(p => p[0])), z0: Math.min(...X.roof.pts.map(p => p[1])), z1: Math.max(...X.roof.pts.map(p => p[1])) } : null; X.ramps = [];
  const br = ls => { const by = new Map(), out = []; for (const l of ls) { const k = Math.round(l.v / 0.03); (by.get(k) || by.set(k, []).get(k)).push(l) } for (const g of by.values()) { g.sort((p, q) => p.a - q.a); let c = null; for (const l of g) if (c && l.a - c.b < 1.3) c.b = Math.max(c.b, l.b); else out.push(c = { ...l }) } return out }, RH = SL.H.concat(br(SL.H)), RV = SL.V.concat(br(SL.V));
  if (E) for (const i of site.items.filter(i => /^RAMP\b/i.test(i.s))) { const x = sx(i.x + i.w / 2), z = sz(i.y - i.h / 2); let best = null;
    for (const [d, c, o, e0, e1, al, ac] of [['H', RH, RV, E.x0, E.x1, x, z], ['V', RV, RH, E.z0, E.z1, z, x]]) for (const [edge, dir] of [[e0, -1], [e1, 1]]) { if ((al - edge) * dir < -0.8 || (al - edge) * dir > 6) continue;
      const sd = c.filter(l => { const out = ((dir < 0 ? l.a : l.b) - edge) * dir, inn = ((dir < 0 ? l.b : l.a) - edge) * dir; return out > 0.8 && out < 7 && inn < 0.9 && Math.abs(l.v - ac) < 4 }), far = o.filter(l => (l.v - edge) * dir > 1 && (l.v - edge) * dir < 7 && l.b - l.a > 1 && l.b - l.a < 5 && ac > l.a - 1.2 && ac < l.b + 1.2);
      for (const f of far) { const near = v => sd.find(l => Math.abs(l.v - v) < 0.12 && Math.abs((dir < 0 ? l.a : l.b) - f.v) < 0.15), n = (near(f.a) ? 1 : 0) + (near(f.b) ? 1 : 0); if (!n) continue; const run = (f.v - edge) * dir, sc = n * 3 - Math.abs((f.a + f.b) / 2 - ac) - run * 0.1; if (!best || sc > best.sc) best = { sc, d, edge, far: f.v, a: f.a, b: f.b } } }
    if (!best || X.ramps.some(r => Math.abs(r.far - best.far) < 0.3 && Math.abs(r.a - best.a) < 0.3)) continue; X.ramps.push(best) }
  if (X.ramps.length) say(X.ramps.length + ' ramp' + (X.ramps.length > 1 ? 's' : '') + ' outside the building, up to the corridors and entrance', [site.n]);
  // ---- section cuts: give each mark the title it has on the section sheet; sections with no mark are placed from the rooms they name
  const all = blocks.map(({ b }) => [T(b)(b.bbox.x0, b.bbox.z0), T(b)(b.bbox.x1, b.bbox.z1)]).flat(), bx = { x0: Math.min(...all.map(p => p.x)), x1: Math.max(...all.map(p => p.x)), z0: Math.min(...all.map(p => p.z)), z1: Math.max(...all.map(p => p.z)) };
  const rooms = blocks.flatMap(({ b }) => b.labels.filter(l => !l.rot).map(l => ({ s: l.s, b, ...T(b)(l.x, l.z) })));
  // two-letter room names (RR, WC) are too short to trust alone, but help to place a section
  const small = blocks.flatMap(({ b, s }) => s && b.origin ? s.items.filter(i => /^[A-Z]{2}$/.test(i.s) && !i.rot).map(i => ({ s: i.s, b, x0: (i.x - b.origin.x) * b.mpu, z0: (i.y - b.origin.y) * b.mpu })).filter(q => q.x0 > b.bbox.x0 && q.x0 < b.bbox.x1 && q.z0 > b.bbox.z0 && q.z0 < b.bbox.z1).map(q => ({ s: q.s, b, ...T(b)(q.x0, q.z0) })) : []); X.cuts = [];
  for (const s of R.sheets.filter(s => s.role === 'section')) { const heads = s.items.filter(i => /^SECTION\s+\w{1,2}$/i.test(i.s)); for (const h of heads) { const num = s.items.find(q => /^(\d{1,2}|[A-Z])$/.test(q.s) && q.x < h.x && h.x - q.x < 70 && Math.abs(q.y - h.y) < 24)?.s, m = cuts.find(c => c.num === num && c.ref === s.no), name = h.s.charAt(0).toUpperCase() + h.s.slice(1).toLowerCase();
      if (m) { let { a, b } = m; if (b - a < 8) { const down = (a + b) / 2 > m.mark; if (down) { a = m.mark; b = (m.vert ? bx.z1 : bx.x1) + 1 } else { b = m.mark; a = (m.vert ? bx.z0 : bx.x0) - 1 } } X.cuts.push({ name, vert: m.vert, v: m.v, a, b, look: m.look, sheet: s.n, from: m.from }); continue }
      // rooms named in the drawing above this title, left to right
      const up = heads.filter(o => o !== h && Math.abs(o.x - h.x) < 400 && o.y < h.y).sort((p, q) => q.y - p.y)[0], right = heads.filter(o => o !== h && Math.abs(o.y - h.y) < 40 && o.x > h.x + 300).sort((p, q) => p.x - q.x)[0], near = s.items.filter(i => i.y < h.y && i.y > (up ? up.y : h.y - 420) && i.x > h.x - 80 && (!right || i.x < right.x - 40)).map(i => ({ i, r: rooms.filter(r => r.s === i.s.toUpperCase() || (i.s.length > 5 && r.s.startsWith(i.s.toUpperCase() + ' '))) })).filter(q => q.r.length && !X.cuts.some(c => c.name === name));
      const one = near.filter(q => q.r.length === 1).map(q => ({ sx: q.i.x, ...q.r[0] }));
      // only one room can be told for sure: cut across its block, through that room; another room named beside it tells which way it looks
      if (one.length && one.every(q => Math.hypot(q.x - one[0].x, q.z - one[0].z) < 1)) { const o = one[0], bb = [T(o.b)(o.b.bbox.x0, o.b.bbox.z0), T(o.b)(o.b.bbox.x1, o.b.bbox.z1)], w = Math.abs(bb[1].x - bb[0].x), d = Math.abs(bb[1].z - bb[0].z), vert = d < w, r = bb.map(p => vert ? p.z : p.x), al = q => vert ? q.z : q.x, ac = q => vert ? q.x : q.z, by = [...near.filter(q => q.r.length > 1), ...s.items.filter(i => /^[A-Z]{2}$/.test(i.s) && i.y < h.y && i.y > (up ? up.y : h.y - 420) && i.x > h.x - 80 && (!right || i.x < right.x - 40)).map(i => ({ i, r: small.filter(r => r.s === i.s) })).filter(q => q.r.length)].map(q => { const c = q.r.filter(k => k.b === o.b && Math.abs(al(k) - al(o)) > 1).sort((p, k) => Math.abs(ac(p) - ac(o)) - Math.abs(ac(k) - ac(o)))[0]; return c && { sx: q.i.x, ...c } }).filter(c => c && Math.abs(ac(c) - ac(o)) < 5)[0], fwd = by ? (by.sx - o.sx) * (al(by) - al(o)) > 0 : true, v = by ? ac(by) : ac(o);
        X.cuts.push({ name, vert, v, a: Math.min(...r) - 4, b: Math.max(...r) + 4, look: vert ? [fwd ? 1 : -1, 0] : [0, fwd ? -1 : 1], sheet: s.n, guess: true, room: o.s }); continue }
      if (one.length < 2 || !one.some(q => Math.hypot(q.x - one[0].x, q.z - one[0].z) > 3)) continue; const bs = one.filter(q => q.b === one[0].b), xs = bs.map(q => q.x), zs = bs.map(q => q.z); if (bs.length < 2) continue; const vert = Math.max(...zs) - Math.min(...zs) > Math.max(...xs) - Math.min(...xs), v = (vert ? xs : zs).sort((p, q) => p - q)[bs.length >> 1]; bs.sort((p, q) => p.sx - q.sx); const fwd = (vert ? bs[bs.length - 1].z - bs[0].z : bs[bs.length - 1].x - bs[0].x) > 0, bb = [T(bs[0].b)(bs[0].b.bbox.x0, bs[0].b.bbox.z0), T(bs[0].b)(bs[0].b.bbox.x1, bs[0].b.bbox.z1)], r = vert ? bb.map(p => p.z) : bb.map(p => p.x);
      X.cuts.push({ name, vert, v, a: Math.min(...r) - 1.5, b: Math.max(...r) + 1.5, look: vert ? [fwd ? 1 : -1, 0] : [0, fwd ? -1 : 1], sheet: s.n, guess: true }) } }
  X.cuts.sort((p, q) => p.name.localeCompare(q.name, undefined, { numeric: true })); if (X.cuts.length) say('Cut lines for ' + X.cuts.map(c => c.name.replace(/^Section /, '')).join(', ').replace(/^/, X.cuts.length > 1 ? 'sections ' : 'section '), [...new Set(X.cuts.flatMap(c => [c.from, c.sheet]).filter(Boolean))].sort((p, q) => p - q));
  if (X.rails) say('Handrail round the open area' + (X.foyers.length ? ' and across the entrance' : '') + ', left open at the ramps', rails);
}
