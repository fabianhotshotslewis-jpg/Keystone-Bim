// KRONOS BIM — auto-trace walls, openings and columns from vector (CAD-exported) PDF plans.
// Works for any drawing: wall line weight, thickness range and opening sizes are detected or set, not hard-coded.

const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// Pull every stroked straight segment (with its true line weight) and every stroked curve out of a PDF page.
// Coordinates come back in viewport units at scale 1 (PDF points, y down) — the same units the Drawings tab uses.
export async function extract(page, OPS) {
  const vp = page.getViewport({ scale: 1 }); const VT = vp.transform;
  const ol = await page.getOperatorList();
  let ctm = [1, 0, 0, 1, 0, 0], lw = 1, col = '#000000'; const stack = [];
  let x = 0, y = 0, sx = 0, sy = 0, path = [], curves = [], fcol = '#000000'; const segs = [], arcs = [], fills = [];
  const S = { [OPS.stroke]: 1, [OPS.closeStroke]: 1, [OPS.fillStroke]: 1, [OPS.eoFillStroke]: 1, [OPS.closeFillStroke]: 1, [OPS.closeEOFillStroke]: 1 };
  const F = { [OPS.fill]: 1, [OPS.eoFill]: 1, [OPS.endPath]: 1 };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, lw, col]);
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) [ctm, lw, col] = s }
    else if (fn === OPS.setFillRGBColor) fcol = typeof a[0] === 'string' ? a[0] : '#' + [a[0], a[1], a[2]].map(v => Math.round(v > 1 ? v : v * 255).toString(16).padStart(2, '0')).join('')
    else if (fn === OPS.setStrokeRGBColor) col = typeof a[0] === 'string' ? a[0] : '#' + [a[0], a[1], a[2]].map(v => Math.round(v > 1 ? v : v * 255).toString(16).padStart(2, '0')).join('')
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push([ctm, lw, col]); if (a && a[0]) ctm = mul(ctm, a[0]) }
    else if (fn === OPS.paintFormXObjectEnd) { const s = stack.pop(); if (s) [ctm, lw, col] = s }
    else if (fn === OPS.setLineWidth) lw = a[0];
    else if (fn === OPS.constructPath) {
      const [ops, args] = a; // a long path can arrive in several pieces: the pen stays where the last piece left it
      const M = mul(VT, ctm);
      for (let k = 0, j = 0; k < ops.length; k++) {
        const o = ops[k] | 0;
        if (o === OPS.moveTo) { x = sx = args[j++]; y = sy = args[j++] }
        else if (o === OPS.lineTo) { const nx = args[j++], ny = args[j++]; path.push([ap(M, x, y), ap(M, nx, ny)]); x = nx; y = ny }
        else if (o === OPS.rectangle) { const rx = args[j++], ry = args[j++], w = args[j++], h = args[j++];
          const p = [[rx, ry], [rx + w, ry], [rx + w, ry + h], [rx, ry + h]].map(q => ap(M, q[0], q[1]));
          for (let q = 0; q < 4; q++) path.push([p[q], p[(q + 1) % 4]]); x = sx = rx; y = sy = ry }
        else if (o === OPS.curveTo) { const e = ap(M, args[j + 4], args[j + 5]); curves.push([ap(M, x, y), e, ap(M, args[j], args[j + 1]), ap(M, args[j + 2], args[j + 3])]); x = args[j + 4]; y = args[j + 5]; j += 6 }
        else if (o === OPS.curveTo2 || o === OPS.curveTo3) { const e = ap(M, args[j + 2], args[j + 3]); curves.push([ap(M, x, y), e, o === OPS.curveTo2 ? ap(M, x, y) : ap(M, args[j], args[j + 1]), o === OPS.curveTo2 ? ap(M, args[j], args[j + 1]) : e]); x = args[j + 2]; y = args[j + 3]; j += 4 }
        else if (o === OPS.closePath) { if (x !== sx || y !== sy) path.push([ap(M, x, y), ap(M, sx, sy)]); x = sx; y = sy }
      }
    }
    else if (S[fn]) { const w = lw * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * Math.abs(VT[0] || VT[1]);
      for (const s of path) segs.push({ x0: s[0][0], y0: s[0][1], x1: s[1][0], y1: s[1][1], w: Math.round(w * 100) / 100, c: col });
      for (const c of curves) arcs.push({ x: (c[0][0] + c[1][0]) / 2, y: (c[0][1] + c[1][1]) / 2, r: Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]), a: c[0], b: c[1], q: [c[2], c[3]] });
      path = []; curves = [] }
    else if (F[fn]) { if (fn !== OPS.endPath && path.length >= 3 && path.length <= 400) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const g of path) for (const q of g) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]) } fills.push({ x0, y0, x1, y1, c: fcol, n: path.length, ...(path.length <= 80 ? { p: path.map(g => [g[0], g[1]]) } : {}), ...(path.length >= 8 && path.length <= 400 && path.some((g, i) => i && Math.hypot(g[0][0] - path[i - 1][1][0], g[0][1] - path[i - 1][1][1]) > 0.01) ? { sub: path.reduce((o, g, i) => { if (!i || Math.hypot(g[0][0] - path[i - 1][1][0], g[0][1] - path[i - 1][1][1]) > 0.01) o.push([]); o[o.length - 1].push(g[0]); return o }, []) } : {}) }) } path = []; curves = [] }
  }
  return { segs, arcs, fills };
}

// Line weights inside a box, heaviest first, with how much line each carries (in metres) — the wall weight is usually the heaviest busy one.
export function weights(data, box, mpu) {
  const g = {};
  for (const s of inBox(data.segs, box)) { const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0) * mpu; (g[s.w] || (g[s.w] = { w: s.w, n: 0, len: 0 })).n++; g[s.w].len += L }
  return Object.values(g).sort((a, b) => b.w - a.w);
}
export const autoWeight = ws => (ws.find(x => x.n >= 12 && x.len >= 15) || ws[0])?.w;
const inBox = (segs, b) => { if (!b) return segs; const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
  return segs.filter(s => Math.min(s.x0, s.x1) >= x0 && Math.max(s.x0, s.x1) <= x1 && Math.min(s.y0, s.y1) >= y0 && Math.max(s.y0, s.y1) <= y1) };

// Find walls (pairs of parallel heavy lines a wall-thickness apart), then openings and columns in the gaps between wall runs.
// Returns everything in metres, plan x to the right and z down the sheet, measured from the box's top-left corner.
export function detect(data, box, mpu, o = {}) {
  const tMin = o.tMin ?? 0.075, tMax = o.tMax ?? 0.32, w = o.weight, wTol = o.weightTol ?? 0.06;
  const ox = Math.min(box.x0, box.x1), oy = Math.min(box.y0, box.y1);
  // 1. heavy segments in metres, bucketed by direction
  const lines = [];
  for (const s of inBox(data.segs, box)) {
    if (w != null && Math.abs(s.w - w) > wTol) continue;
    const x0 = (s.x0 - ox) * mpu, y0 = (s.y0 - oy) * mpu, x1 = (s.x1 - ox) * mpu, y1 = (s.y1 - oy) * mpu, L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 0.03) continue;
    let ang = Math.atan2(y1 - y0, x1 - x0); if (ang < 0) ang += Math.PI; if (ang >= Math.PI - 1e-6) ang -= Math.PI;
    const deg = Math.round(ang * 180 / Math.PI) % 180; const th = deg * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th);
    // u along the wall direction, v across it
    const u0 = x0 * c + y0 * sn, u1 = x1 * c + y1 * sn, v = (-x0 * sn + y0 * c + -x1 * sn + y1 * c) / 2;
    lines.push({ deg, a: Math.min(u0, u1), b: Math.max(u0, u1), v });
  }
  const byDeg = {}; for (const l of lines) (byDeg[l.deg] || (byDeg[l.deg] = [])).push(l);
  const walls = [];
  for (const [deg, ls] of Object.entries(byDeg)) {
    // 2. merge collinear touching pieces
    ls.sort((p, q) => p.v - q.v); const m = [];
    // lines at the same offset first, then along: on slanted walls the offsets differ by a hair and must not decide the order
    for (let i = 0; i < ls.length;) { let j = i + 1; while (j < ls.length && ls[j].v - ls[i].v < 0.004) j++; const g = ls.slice(i, j).sort((p, q) => p.a - q.a); let c = null; for (const l of g) if (c && l.a <= c.b + 0.01) c.b = Math.max(c.b, l.b); else m.push(c = { ...l }); i = j }
    m.sort((p, q) => p.v - q.v);
    // 3. pair faces, nearest partners first, each face side used once along its length
    const cand = [];
    for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) { const d = m[j].v - m[i].v; if (d > tMax) break; if (d < tMin) continue;
      const a = Math.max(m[i].a, m[j].a), b = Math.min(m[i].b, m[j].b); if (b - a > 0.08) cand.push({ i, j, d, a, b }) }
    cand.sort((p, q) => p.d - q.d);
    const up = m.map(() => []), dn = m.map(() => []);
    for (const c of cand) { let parts = [[c.a, c.b]]; parts = sub(sub(parts, up[c.i]), dn[c.j]);
      for (const [a, b] of parts) if (b - a > 0.08) { walls.push({ deg: +deg, a, b, v: m[c.i].v + c.d / 2, t: c.d }); up[c.i].push([a, b]); dn[c.j].push([a, b]) } }
  }
  // 4. runs of the same wall line: join tiny slivers, read gaps as columns or openings
  const runs = {}; for (const wl of walls) { const k = wl.deg + '|' + Math.round(wl.v * 50) + '|' + Math.round(wl.t * 100); (runs[k] || (runs[k] = [])).push(wl) }
  const out = { walls: [], openings: [], columns: [] };
  const arcs = (data.arcs || []).map(r => ({ x: (r.x - ox) * mpu, z: (r.y - oy) * mpu, r: r.r * mpu }));
  const colMax = o.colMax ?? 0.62, openMin = o.openMin ?? 0.55, openMax = o.openMax ?? 6;
  // door swings drawn as many short chords: count short, non-parallel strokes in the square beside the gap
  let allm = null;
  const swing = (wl, g) => {
    if (!allm) allm = inBox(data.segs, box).map(s => ({ x0: (s.x0 - ox) * mpu, y0: (s.y0 - oy) * mpu, x1: (s.x1 - ox) * mpu, y1: (s.y1 - oy) * mpu }));
    const th = wl.deg * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th); let n = 0;
    for (const s of allm) { const mx = (s.x0 + s.x1) / 2, my = (s.y0 + s.y1) / 2, u = mx * c + my * sn, v = -mx * sn + my * c;
      const dv = Math.abs(v - wl.v); if (u < wl.b - 0.05 || u > wl.b + g + 0.05 || dv > g + 0.1 || dv < Math.max(wl.t, 0.25 * g)) continue;
      const rh = Math.min(Math.hypot(u - wl.b, dv), Math.hypot(u - wl.b - g, dv)), rf = Math.max(Math.hypot(u - wl.b, dv), Math.hypot(u - wl.b - g, dv));
      if (!(rh > 0.55 * g && rh < 1.1 * g) || rf > 1.6 * g) continue;
      const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0); if (L > g * 0.3 || L < 0.005) continue;
      const da = Math.abs(((Math.atan2(s.y1 - s.y0, s.x1 - s.x0) - th) % Math.PI + Math.PI) % Math.PI); if (da < 0.15 || da > Math.PI - 0.15) continue;
      if (++n >= 4) return true }
    return false };
  for (const run of Object.values(runs)) {
    run.sort((p, q) => p.a - q.a); const merged = [];
    for (const wl of run) { const l = merged[merged.length - 1]; if (l && wl.a - l.b < 0.02) l.b = Math.max(l.b, wl.b); else merged.push({ ...wl }) }
    for (let i = 0; i < merged.length; i++) {
      const wl = merged[i]; out.walls.push(toXZ(wl, wl.a, wl.b));
      const nx = merged[i + 1]; if (!nx) continue; const g = nx.a - wl.b, mid = toXZ(wl, wl.b, nx.a);
      if (g <= colMax) { out.walls.push({ ...mid, col: true }); continue } // column or pier: keep the wall line continuous
      if (g >= openMin && g <= openMax) { const cx = (mid.x0 + mid.x1) / 2, cz = (mid.z0 + mid.z1) / 2;
        const door = arcs.some(r => Math.hypot(r.x - cx, r.z - cz) < g * 0.9 + 0.3 && r.r > 0.3 && r.r < 1.6) || (g <= 2.1 && swing(wl, g));
        out.openings.push({ ...mid, kind: door ? 'door' : 'window', width: g }) }
    }
  }
  // 5. footprint for the floor and roof slabs
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const wl of out.walls) { const h = wl.t / 2; x0 = Math.min(x0, wl.x0 - h, wl.x1 - h); x1 = Math.max(x1, wl.x0 + h, wl.x1 + h); z0 = Math.min(z0, wl.z0 - h, wl.z1 - h); z1 = Math.max(z1, wl.z0 + h, wl.z1 + h) }
  out.footprint = isFinite(x0) ? { x0, z0, x1, z1 } : null;
  out.slab = slabRects(out, o.roomMax ?? 400);
  return out;
}

// Floor / roof slab outline: everything enclosed by walls and openings. Closed regions bigger than roomMax m²
// (courtyards, open areas) and anything that reaches the edge are left out. Returned as rectangles.
function slabRects(out, roomMax, cell = 0.2, close = 0, trim = 0) {
  const fp = out.footprint; if (!fp) return [];
  const X0 = fp.x0 - 1, Z0 = fp.z0 - 1, nx = Math.ceil((fp.x1 - fp.x0 + 2) / cell), nz = Math.ceil((fp.z1 - fp.z0 + 2) / cell);
  if (nx * nz > 4e6) return [{ x0: fp.x0, z0: fp.z0, x1: fp.x1, z1: fp.z1 }];
  const g = new Uint8Array(nx * nz);
  for (const s of out.walls.concat(out.openings)) {
    const r = s.t / 2 + cell * 0.75 + close, dx = s.x1 - s.x0, dz = s.z1 - s.z0, L2 = dx * dx + dz * dz || 1e-9;
    const i0 = Math.max(0, Math.floor((Math.min(s.x0, s.x1) - r - X0) / cell)), i1 = Math.min(nx - 1, Math.ceil((Math.max(s.x0, s.x1) + r - X0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(s.z0, s.z1) - r - Z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((Math.max(s.z0, s.z1) + r - Z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const px = X0 + (i + .5) * cell, pz = Z0 + (j + .5) * cell;
      const t = Math.max(0, Math.min(1, ((px - s.x0) * dx + (pz - s.z0) * dz) / L2)); if (Math.hypot(px - s.x0 - t * dx, pz - s.z0 - t * dz) <= r) g[j * nx + i] = 1 }
  }
  const keep = new Uint8Array(nx * nz), seen = new Uint8Array(nx * nz), q = new Int32Array(nx * nz);
  for (let k = 0; k < nx * nz; k++) { if (g[k]) { keep[k] = 1; continue } if (seen[k]) continue;
    let h = 0, t = 0, edge = false; q[t++] = k; seen[k] = 1; const cells = [];
    while (h < t) { const c = q[h++]; cells.push(c); const i = c % nx, j = (c / nx) | 0; if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) edge = true;
      for (const n of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < nz - 1 ? c + nx : -1]) if (n >= 0 && !g[n] && !seen[n]) { seen[n] = 1; q[t++] = n } }
    if (!edge && cells.length * cell * cell <= roomMax) for (const c of cells) keep[c] = 1 }
  // a closing: walls were drawn fatter to bridge small gaps; take that extra back off the outside again
  if (close > 0) { const INF = 1e9, dist = new Float32Array(nx * nz); for (let k = 0; k < nx * nz; k++) dist[k] = keep[k] ? INF : 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (!dist[k]) continue; let m = dist[k]; if (i) m = Math.min(m, dist[k - 1] + 1); if (j) m = Math.min(m, dist[k - nx] + 1); if (i && j) m = Math.min(m, dist[k - nx - 1] + 1.414); if (j && i < nx - 1) m = Math.min(m, dist[k - nx + 1] + 1.414); dist[k] = m }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (!dist[k]) continue; let m = dist[k]; if (i < nx - 1) m = Math.min(m, dist[k + 1] + 1); if (j < nz - 1) m = Math.min(m, dist[k + nx] + 1); if (i < nx - 1 && j < nz - 1) m = Math.min(m, dist[k + nx + 1] + 1.414); if (j < nz - 1 && i) m = Math.min(m, dist[k + nx - 1] + 1.414); dist[k] = m }
    for (let k = 0; k < nx * nz; k++) if (keep[k] && dist[k] * cell <= close + trim) keep[k] = 0 }
  const rects = [], open = new Map();
  for (let j = 0; j < nz; j++) { const runs = []; for (let i = 0; i < nx;) { if (!keep[j * nx + i]) { i++; continue } let e = i; while (e < nx && keep[j * nx + e]) e++; runs.push([i, e]); i = e }
    const next = new Map(); for (const [a, b] of runs) { const k = a + ',' + b, r = open.get(k); if (r) { r.z1 = Z0 + (j + 1) * cell; next.set(k, r) } else { const nr = { x0: X0 + a * cell, x1: X0 + b * cell, z0: Z0 + j * cell, z1: Z0 + (j + 1) * cell }; rects.push(nr); next.set(k, nr) } }
    open.clear(); for (const [k, v] of next) open.set(k, v) }
  return rects.map(r => ({ x0: +r.x0.toFixed(3), z0: +r.z0.toFixed(3), x1: +r.x1.toFixed(3), z1: +r.z1.toFixed(3) }));
}
function toXZ(wl, a, b) { const th = wl.deg * Math.PI / 180, c = Math.cos(th), s = Math.sin(th); return { x0: a * c - wl.v * s, z0: a * s + wl.v * c, x1: b * c - wl.v * s, z1: b * s + wl.v * c, t: wl.t } }
function sub(parts, cut) { let r = parts; for (const [ca, cb] of cut) { const n = []; for (const [a, b] of r) { if (cb <= a || ca >= b) { n.push([a, b]); continue } if (ca > a) n.push([a, ca]); if (cb < b) n.push([cb, b]) } r = n } return r }

// Level text such as "FLOOR LEVEL 610" and "B.O.S 3658" on sections gives the wall height (here 3.048 m).
export async function readLevels(pdf) {
  const found = { floor: [], bos: [] };
  for (let n = 1; n <= pdf.numPages; n++) {
    const tc = await (await pdf.getPage(n)).getTextContent(); const t = tc.items.map(i => i.str).join(' ');
    for (const m of t.matchAll(/FLOOR LEVEL\s+(-?\d{2,5})/gi)) found.floor.push(+m[1]);
    for (const m of t.matchAll(/B\.?\s?O\.?\s?S\.?\s+(-?\d{3,5})/gi)) found.bos.push(+m[1]);
  }
  const mode = a => { const c = {}; let best = null; for (const x of a) { c[x] = (c[x] || 0) + 1; if (best == null || c[x] > c[best]) best = x } return best };
  const f = mode(found.floor), b = mode(found.bos);
  return f != null && b != null && b > f ? { floor: f / 1000, bos: b / 1000, height: (b - f) / 1000 } : null;
}

// a length as written on drawings: 9140, 9,140 (mm), 9.140 or 9.14 m, 24'-6", 24' - 6 1/2"; in metres, or null
export function parseLen(t) {
  t = String(t).trim().replace(/[\u2032\u2019\u00b4]/g, "'").replace(/[\u2033\u201d\u201c]|''/g, '"'); let m;
  if (/^\d{3,5}$/.test(t) || /^\d{1,2},\d{3}$/.test(t)) return +t.replace(',', '') / 1000;
  if ((m = /^(\d{1,3}\.\d{2,3})\s*m?$/i.exec(t))) return +m[1];
  if ((m = /^(\d{1,3})\s*'\s*(?:-?\s*(\d{1,2}))?(?:\s*-?\s*(\d{1,2})\/(\d{1,2}))?\s*"?$/.exec(t))) { const v = (+m[1] * 12 + +(m[2] || 0) + (m[3] ? m[3] / m[4] : 0)) * 0.0254; return v > 0 ? v : null }
  return null;
}
// text items in viewport points, whatever way the page is turned: x,y is where reading starts, rot for text up the page
export function textItems(tc, vp) { return joinMarks(tc.items.filter(i => i.str.trim()).map(i => { let [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]); const [ex, ey] = vp.convertToViewportPoint(i.transform[4] + i.transform[0], i.transform[5] + i.transform[1]), dx = ex - x, dy = ey - y, rot = Math.abs(dy) > Math.abs(dx), w = i.width || 0; if (rot && dy > 0) y += w; if (!rot && dx < 0) x -= w; return { s: i.str.trim(), x, y, h: Math.hypot(i.transform[2], i.transform[3]), w, rot } })) }
// a door or window mark written in two lines inside its symbol, W over 02, is one mark
function joinMarks(I) { for (const a of I) { if (!/^[DW]$/i.test(a.s) || a.gone) continue; const b = I.find(b => b !== a && /^\d{2}$/.test(b.s) && b.rot === a.rot && Math.abs(b.h - a.h) < a.h * 0.25 && (a.rot ? b.x - a.x > a.h * 0.6 && b.x - a.x < a.h * 2 && Math.abs(b.y - b.w / 2 - a.y + a.w / 2) < a.h * 0.8 : b.y - a.y > a.h * 0.6 && b.y - a.y < a.h * 2 && Math.abs(b.x + b.w / 2 - a.x - a.w / 2) < a.h * 0.8)); if (b) { a.s = a.s.toUpperCase() + b.s; a.w = Math.max(a.w, b.w); b.gone = true } } return I.filter(i => !i.gone) }
// the scale written on a sheet: 1:100, or 1/4" = 1'-0"
export function printedScale(items) { const c = {}; for (const i of items) { let r = null, m = /(?:^|[^\d])1\s?:\s?(\d{2,4})(?!\d)/.exec(i.s); if (m) r = +m[1]; else if ((m = /(\d+(?:\s+\d+\/\d+|\/\d+)?)\s*["\u201d\u2033]\s*=\s*1\s*['\u2019\u2032]/.exec(i.s))) { const v = m[1].trim().split(/\s+/).reduce((s, p) => s + (p.includes('/') ? p.split('/')[0] / p.split('/')[1] : +p), 0); if (v) r = 12 / v } if (r >= 10 && r <= 2500) c[r] = (c[r] || 0) + 1 } const e = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return e ? +e[0] : null }

// Work out a sheet's real scale from its own dimensions: each dimension number (e.g. 9140 mm) against the length of the
// dimension line it sits on. Many dimensions agreeing gives the scale even when none is printed, or the printed one is wrong.
export async function findScale(page, data, box) {
  const PT = 0.0254 / 72, vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
  const ib = (x, y) => !box || (x >= Math.min(box.x0, box.x1) && x <= Math.max(box.x0, box.x1) && y >= Math.min(box.y0, box.y1) && y <= Math.max(box.y0, box.y1));
  const segs = data.segs.map(s => ({ ...s, L: Math.hypot(s.x1 - s.x0, s.y1 - s.y0), h: Math.abs(s.y1 - s.y0) < .3, v: Math.abs(s.x1 - s.x0) < .3 })).filter(s => s.L > 8 && (s.h || s.v));
  const votes = [];
  for (const it of textItems(tc, vp)) {
    const len = parseLen(it.s); if (!len || len < 0.3) continue; const { x, y, rot: vert } = it; if (!ib(x, y)) continue;
    const cx = vert ? x : x + it.w / 2, cy = vert ? y - it.w / 2 : y;
    let best = null;
    for (const s of segs) { if (vert ? !s.v : !s.h) continue; const mx = (s.x0 + s.x1) / 2, my = (s.y0 + s.y1) / 2;
      const along = vert ? Math.abs(my - cy) : Math.abs(mx - cx), perp = vert ? Math.abs(mx - cx) : Math.abs(my - cy);
      if (perp > 14 || along > s.L * .15 + 3) continue; if (!best || perp < best.perp) best = { perp, L: s.L } }
    if (best) votes.push(len / (best.L * PT));
  }
  if (votes.length < 3) return null;
  votes.sort((a, b) => a - b); let bi = 0, bn = 0;
  for (let i = 0, j = 0; i < votes.length; i++) { while (votes[j] < votes[i] * .975) j++; if (i - j + 1 > bn) { bn = i - j + 1; bi = i } }
  const cl = votes.filter(v => v >= votes[bi] * .975 && v <= votes[bi]); const med = cl[cl.length >> 1];
  if (bn < 3 || bn / votes.length < (bn < 4 ? .6 : .2)) return null;
  const r = Math.abs(med - Math.round(med)) / med < .012 ? Math.round(med) : +med.toFixed(1);
  return { ratio: r, mpu: r * PT, agree: bn, of: votes.length };
}

// Slab outline for walls drawn in the studio: walls/openings as {x0,z0,x1,z1,t}. Returns rectangles whose edges sit exactly on
// the wall faces; where walls are slanted the list also carries .polys, smooth outlines for drawing.
export function slabOutline(walls, openings = [], roomMax = 400, close = 0) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const w of walls) { const h = w.t / 2; x0 = Math.min(x0, w.x0 - h, w.x1 - h); x1 = Math.max(x1, w.x0 + h, w.x1 + h); z0 = Math.min(z0, w.z0 - h, w.z1 - h); z1 = Math.max(z1, w.z0 + h, w.z1 + h) }
  if (!isFinite(x0)) return [];
  const slant = walls.some(w => Math.min(Math.abs(w.x1 - w.x0), Math.abs(w.z1 - w.z0)) > 0.06), cell = (x1 - x0) * (z1 - z0) > 12000 ? 0.2 : 0.1, pad = close + 0.6, X0 = x0 - pad, Z0 = z0 - pad, nx = Math.ceil((x1 - x0 + 2 * pad) / cell), nz = Math.ceil((z1 - z0 + 2 * pad) / cell), N = nx * nz;
  if (N > 6e6) return [{ x0, z0, x1, z1 }];
  const all = walls.concat(openings);
  // paint the walls, each grown by `grow`, square-ended
  const paint = grow => { const g = new Uint8Array(N); for (const s of all) { const L = Math.hypot(s.x1 - s.x0, s.z1 - s.z0) || 1e-9, ux = (s.x1 - s.x0) / L, uz = (s.z1 - s.z0) / L, h = s.t / 2 + grow, e = grow + 0.001, R = h + e; const i0 = Math.max(0, Math.floor((Math.min(s.x0, s.x1) - R - X0) / cell)), i1 = Math.min(nx - 1, Math.ceil((Math.max(s.x0, s.x1) + R - X0) / cell)), j0 = Math.max(0, Math.floor((Math.min(s.z0, s.z1) - R - Z0) / cell)), j1 = Math.min(nz - 1, Math.ceil((Math.max(s.z0, s.z1) + R - Z0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const px = X0 + (i + .5) * cell - s.x0, pz = Z0 + (j + .5) * cell - s.z0, a = px * ux + pz * uz, d = Math.abs(pz * ux - px * uz); if (d <= h && a >= -e && a <= L + e) g[j * nx + i] = 1 } } return g };
  const q = new Int32Array(N), near = (c, f) => { const i = c % nx, j = (c / nx) | 0; if (i > 0) f(c - 1); if (i < nx - 1) f(c + 1); if (j > 0) f(c - nx); if (j < nz - 1) f(c + nx) };
  // spaces shut in by what is painted: everything that cannot reach the edge, unless it is as big as a yard
  const pockets = (g, out) => { const seen = new Uint8Array(N); for (let k = 0; k < N; k++) { if (g[k] || seen[k]) continue; let h = 0, t = 0, edge = false; q[t++] = k; seen[k] = 1; while (h < t) { const c = q[h++], i = c % nx, j = (c / nx) | 0; if (!i || !j || i === nx - 1 || j === nz - 1) edge = true; near(c, n => { if (!g[n] && !seen[n]) { seen[n] = 1; q[t++] = n } }) } if (!edge && t * cell * cell <= roomMax) for (let m = 0; m < t; m++) out[q[m]] = 1 } };
  const thin = paint(0), base = thin.slice(); pockets(paint(cell * 0.75), base);
  // take the rooms out to the walls round them
  const grow = (m, r, stop) => { let h = 0, t = 0; const d = new Uint8Array(N); for (let k = 0; k < N; k++) if (m[k]) q[t++] = k; const end = Math.ceil(r / cell); while (h < t) { const c = q[h++]; if (d[c] >= end) continue; near(c, n => { if (!m[n] && !(stop && stop[n])) { m[n] = 1; d[n] = d[c] + 1; q[t++] = n } }) } };
  const room = new Uint8Array(N); for (let k = 0; k < N; k++) room[k] = base[k] && !thin[k] ? 1 : 0; grow(room, cell * 1.5, thin);
  const keep = new Uint8Array(N); for (let k = 0; k < N; k++) keep[k] = thin[k] || room[k];
  // small gaps in the walls are bridged: fatten, fill, and bring the outside back in. A patch that mostly faces the open air is
  // only a corner between two blocks, so it is left out.
  if (close > 0) { const fat = paint(close), f2 = fat.slice(); pockets(fat, f2); const dist = new Float32Array(N); for (let k = 0; k < N; k++) dist[k] = f2[k] ? 1e9 : 0; const rel = (k, n, w) => { if (dist[n] + w < dist[k]) dist[k] = dist[n] + w };
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) { const k = j * nx + i; if (dist[k]) { rel(k, k - 1, 1); rel(k, k - nx, 1); rel(k, k - nx - 1, 1.414); rel(k, k - nx + 1, 1.414) } }
    for (let j = nz - 2; j > 0; j--) for (let i = nx - 2; i > 0; i--) { const k = j * nx + i; if (dist[k]) { rel(k, k + 1, 1); rel(k, k + nx, 1); rel(k, k + nx + 1, 1.414); rel(k, k + nx - 1, 1.414) } }
    const add = new Uint8Array(N), seen = new Uint8Array(N); for (let k = 0; k < N; k++) add[k] = !keep[k] && dist[k] * cell > close + cell * 0.5 ? 1 : 0;
    for (let k = 0; k < N; k++) { if (!add[k] || seen[k]) continue; let h = 0, t = 0, air = 0, per = 0; q[t++] = k; seen[k] = 1; while (h < t) near(q[h++], n => { if (add[n]) { if (!seen[n]) { seen[n] = 1; q[t++] = n } } else { per++; if (!keep[n]) air++ } }); if (air < per * 0.22) for (let m = 0; m < t; m++) keep[q[m]] = 1 } }
  const at = (x, z) => { const i = Math.floor((x - X0) / cell), j = Math.floor((z - Z0) / cell); return i >= 0 && j >= 0 && i < nx && j < nz && keep[j * nx + i] };
  let rects;
  if (!slant) { // squared to the wall faces
    const lines = a => { a.sort((p, q) => p - q); const o = []; for (const v of a) if (!o.length || v - o[o.length - 1] > 0.012) o.push(v); return o }, V = [], H = []; for (const w of walls) { const v = Math.abs(w.x1 - w.x0) < Math.abs(w.z1 - w.z0), h = w.t / 2; if (v) { V.push((w.x0 + w.x1) / 2 - h, (w.x0 + w.x1) / 2 + h); H.push(Math.min(w.z0, w.z1), Math.max(w.z0, w.z1)) } else { H.push((w.z0 + w.z1) / 2 - h, (w.z0 + w.z1) / 2 + h); V.push(Math.min(w.x0, w.x1), Math.max(w.x0, w.x1)) } }
    const xs = lines(V), zs = lines(H); rects = []; let open = new Map(); for (let j = 0; j + 1 < zs.length; j++) { const runs = []; for (let i = 0; i + 1 < xs.length; i++) { let n = 0; for (const a of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const b of [0.1, 0.3, 0.5, 0.7, 0.9]) n += at(xs[i] + (xs[i + 1] - xs[i]) * a, zs[j] + (zs[j + 1] - zs[j]) * b) ? 1 : 0; const l = runs[runs.length - 1]; if (n > 12) { if (l && l[1] === i) l[1] = i + 1; else runs.push([i, i + 1]) } }
      const next = new Map(); for (const [a, b] of runs) { const k = a + ',' + b, r = open.get(k); if (r) { r.z1 = zs[j + 1]; next.set(k, r) } else { const nr = { x0: xs[a], x1: xs[b], z0: zs[j], z1: zs[j + 1] }; rects.push(nr); next.set(k, nr) } } open = next } }
  else { rects = []; let open = new Map(); for (let j = 0; j < nz; j++) { const next = new Map(); for (let i = 0; i < nx;) { if (!keep[j * nx + i]) { i++; continue } let e = i; while (e < nx && keep[j * nx + e]) e++; const k = i + ',' + e, r = open.get(k); if (r) { r.z1 = Z0 + (j + 1) * cell; next.set(k, r) } else { const nr = { x0: X0 + i * cell, x1: X0 + e * cell, z0: Z0 + j * cell, z1: Z0 + (j + 1) * cell }; rects.push(nr); next.set(k, nr) } i = e } open = next } }
  const out = rects.map(r => ({ x0: +r.x0.toFixed(3), z0: +r.z0.toFixed(3), x1: +r.x1.toFixed(3), z1: +r.z1.toFixed(3) }));
  if (slant) out.polys = smoothEdges(keep, nx, nz, X0, Z0, cell, walls);
  return out;
}
// walk round the painted cells and straighten the steps, then lay each straight run on the wall face it follows
function smoothEdges(keep, nx, nz, X0, Z0, cell, walls) {
  const k = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && keep[j * nx + i] ? 1 : 0, from = new Map(), W = nx + 1, put = (a, b) => (from.get(a) || from.set(a, []).get(a)).push(b);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (k(i, j)) { const a = j * W + i; if (!k(i, j - 1)) put(a, a + 1); if (!k(i + 1, j)) put(a + 1, a + 1 + W); if (!k(i, j + 1)) put(a + 1 + W, a + W); if (!k(i - 1, j)) put(a + W, a) }
  const faces = []; for (const w of walls) { const L = Math.hypot(w.x1 - w.x0, w.z1 - w.z0); if (L < 0.3) continue; const ux = (w.x1 - w.x0) / L, uz = (w.z1 - w.z0) / L, h = w.t / 2; for (const s of [1, -1]) faces.push({ x: w.x0 - uz * h * s, z: w.z0 + ux * h * s, ux, uz }); faces.push({ x: w.x0, z: w.z0, ux: -uz, uz: ux }, { x: w.x1, z: w.z1, ux: -uz, uz: ux }) }
  const loops = []; for (const [s] of from) while (from.get(s)?.length) { const l = []; let c = s; do { l.push([X0 + (c % W) * cell, Z0 + Math.floor(c / W) * cell]); const o = from.get(c); c = o?.length ? o.pop() : null } while (c != null && c !== s); if (l.length > 3) loops.push(l) }
  const dp = (p, tol) => { const keepI = new Set([0, p.length - 1]), st = [[0, p.length - 1]]; while (st.length) { const [a, b] = st.pop(); let m = tol, mi = -1; const dx = p[b][0] - p[a][0], dz = p[b][1] - p[a][1], L = Math.hypot(dx, dz); for (let i = a + 1; i < b; i++) { const d = L < 1e-6 ? Math.hypot(p[i][0] - p[a][0], p[i][1] - p[a][1]) : Math.abs((p[i][0] - p[a][0]) * dz - (p[i][1] - p[a][1]) * dx) / L; if (d > m) { m = d; mi = i } } if (mi > 0) { keepI.add(mi); st.push([a, mi], [mi, b]) } } return [...keepI].sort((a, b) => a - b).map(i => p[i]) };
  const clean = loops.map(l => { // start at a far corner so the first point is a real one
    let fi = 0, fd = -1; l.forEach((p, i) => { const d = p[0] + p[1] * 1.0001; if (d > fd) { fd = d; fi = i } }); const r = [...l.slice(fi), ...l.slice(0, fi)]; r.push(r[0]); const c = dp(r, cell * 1.3); c.pop(); if (c.length < 3) return null;
    const E = c.map((p, i) => { const n = c[(i + 1) % c.length], L = Math.hypot(n[0] - p[0], n[1] - p[1]) || 1e-9, e = { x: p[0], z: p[1], ux: (n[0] - p[0]) / L, uz: (n[1] - p[1]) / L }; let b = null; if (L > 0.25) for (const f of faces) { const cr = Math.abs(f.ux * e.uz - f.uz * e.ux); if (cr > Math.min(0.35, 0.05 + 0.16 / L)) continue; const mx = (p[0] + n[0]) / 2 - f.x, mz = (p[1] + n[1]) / 2 - f.z, d = Math.abs(mx * f.uz - mz * f.ux); if (d < 0.16 && (!b || d + cr < b.d)) b = { d: d + cr, f } } return b ? { ...b.f } : e });
    return c.map((p, i) => { const a = E[(i + c.length - 1) % c.length], b = E[i], D = a.ux * b.uz - a.uz * b.ux; if (Math.abs(D) < 0.05) return p; const t = ((b.x - a.x) * b.uz - (b.z - a.z) * b.ux) / D, q = [a.x + a.ux * t, a.z + a.uz * t]; return Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.35 ? q : p }) }).filter(Boolean);
  const area = l => l.reduce((s, [x, z], i) => { const n = l[(i + 1) % l.length]; return s + x * n[1] - n[0] * z }, 0) / 2, sgn = Math.sign(clean.reduce((m, l) => Math.abs(area(l)) > Math.abs(m) ? area(l) : m, 0)), inP = (p, l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > p[1] !== l[j][1] > p[1] && p[0] < (l[j][0] - l[i][0]) * (p[1] - l[i][1]) / (l[j][1] - l[i][1]) + l[i][0]) c = !c; return c };
  const outs = clean.filter(l => Math.sign(area(l)) === sgn && Math.abs(area(l)) > 0.05).map(l => ({ pts: l, holes: [] })); for (const l of clean) if (Math.sign(area(l)) === -sgn && Math.abs(area(l)) > 0.05) outs.find(o => inP(l[0], o.pts))?.holes.push(l); return outs;
}

// small curves as short straight strokes, so that shapes drawn with real curves read the same as shapes drawn with many little lines
export function curveStrokes(arcs, mpu, most = 0.7) {
  const out = []; for (const c of arcs || []) { if (!c.q || c.r * mpu > most) continue; const P = [c.a, c.q[0], c.q[1], c.b], L = (Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) + Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1]) + Math.hypot(P[3][0] - P[2][0], P[3][1] - P[2][1])) * mpu, n = Math.max(2, Math.min(24, Math.ceil(L / 0.045))); let p = P[0];
    for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t, q = [0, 1].map(k => u * u * u * P[0][k] + 3 * u * u * t * P[1][k] + 3 * u * t * t * P[2][k] + t * t * t * P[3][k]); out.push({ x0: p[0], y0: p[1], x1: q[0], y1: q[1], w: 0, c: '#000000', curve: 1 }); p = q } }
  return out;
}
