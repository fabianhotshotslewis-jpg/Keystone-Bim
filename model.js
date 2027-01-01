// KEYSTONE studio — project model and shared geometry (no DOM, no three.js).
// Plan coordinates are metres: x to the right (east), y down the screen (south).
import { slabOutline } from './trace.js';

export const WALL_TYPES = {
  b150: { name: '150 mm block + render', t: 0.20 },
  b200: { name: '200 mm block + render', t: 0.25 },
  b100: { name: '100 mm block partition', t: 0.13 },
  rc250: { name: '250 mm RC wall', t: 0.25 },
  b230: { name: '230 mm block + render', t: 0.28 },
};
export const uid = p => p + Math.random().toString(36).slice(2, 9);

export function newProject(name = 'New project') {
  return { v: 1, id: uid('P'), name, updated: Date.now(), levels: [{ id: 'L1', name: 'Ground floor', elev: 0, height: 3.0 }],
    walls: [], openings: [], columns: [], fix: [], settings: { roofSlab: true, slabT: 0.15 } };
}
export function sampleProject() {
  const P = newProject('Sample classroom');
  const W = 9.14, D = 7.32, pts = [[0, 0], [W, 0], [W, D], [0, D]];
  pts.forEach((a, i) => { const b = pts[(i + 1) % 4]; P.walls.push({ id: 'W' + i, lv: 'L1', x1: a[0], y1: a[1], x2: b[0], y2: b[1], type: 'b150', t: 0.2 }) });
  P.openings.push({ id: 'O1', wall: 'W0', kind: 'door', off: 1.2, w: 0.9, h: 2.1, sill: 0 });
  P.openings.push({ id: 'O2', wall: 'W0', kind: 'window', off: 4.6, w: 2.4, h: 1.2, sill: 0.9 });
  P.openings.push({ id: 'O3', wall: 'W2', kind: 'window', off: 3.0, w: 2.4, h: 1.2, sill: 0.9 });
  P.openings.push({ id: 'O4', wall: 'W2', kind: 'window', off: 6.2, w: 2.4, h: 1.2, sill: 0.9 });
  P.openings.push({ id: 'O5', wall: 'W1', kind: 'window', off: 3.66, w: 1.5, h: 1.2, sill: 0.9 });
  pts.forEach((p, i) => P.columns.push({ id: 'C' + i, lv: 'L1', x: p[0], y: p[1], s: 0.3 }));
  return P;
}

export const level = (P, id) => P.levels.find(l => l.id === id);
export const wallLen = w => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
export const wallH = (P, w) => w.h || level(P, w.lv)?.height || 3;
export const openingsOf = (P, wid) => P.openings.filter(o => o.wall === wid).sort((a, b) => a.off - b.off);

// Each wall's drawn outline is stretched at ends that meet another wall's end, so corners close cleanly.
export function extendedWalls(P, lv) {
  const ws = P.walls.filter(w => w.lv === lv), out = [];
  const near = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by) < 0.01;
  for (const w of ws) {
    const L = wallLen(w); if (L < 0.01) continue;
    const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    let eA = 0, eB = 0;
    for (const o of ws) { if (o === w) continue;
      const par = Math.abs(ux * (o.x2 - o.x1) + uy * (o.y2 - o.y1)) / (wallLen(o) || 1) > 0.99;
      if (par) continue;
      if (near(w.x1, w.y1, o.x1, o.y1) || near(w.x1, w.y1, o.x2, o.y2)) eA = Math.max(eA, o.t / 2);
      if (near(w.x2, w.y2, o.x1, o.y1) || near(w.x2, w.y2, o.x2, o.y2)) eB = Math.max(eB, o.t / 2) }
    out.push({ w, L, ux, uy, eA, eB, ax: w.x1 - ux * eA, ay: w.y1 - uy * eA, bx: w.x2 + ux * eB, by: w.y2 + uy * eB, len: L + eA + eB });
  }
  return out;
}

// Slab rectangles for a level (enclosed rooms + walls), from the same routine KEYSTONE uses on PDFs.
const slabMemo = new Map();
export function slabFor(P, lv) {
  const key = JSON.stringify([lv, P.walls.filter(w => w.lv === lv).map(w => [w.id, w.x1, w.y1, w.x2, w.y2, w.t]), P.openings.map(o => [o.wall, o.off, o.w])]), hit = slabMemo.get(key); if (hit) return hit;
  const out = slabOf(P, lv); if (slabMemo.size > 11) slabMemo.delete(slabMemo.keys().next().value); slabMemo.set(key, out); return out;
}
function slabOf(P, lv) {
  const ws = extendedWalls(P, lv).map(e => ({ x0: e.ax, z0: e.ay, x1: e.bx, z1: e.by, t: e.w.t }));
  if (!ws.length) return [];
  const ops = P.openings.map(o => { const w = P.walls.find(x => x.id === o.wall); if (!w || w.lv !== lv) return null; const L = wallLen(w), ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    return { x0: w.x1 + ux * (o.off - o.w / 2), z0: w.y1 + uy * (o.off - o.w / 2), x1: w.x1 + ux * (o.off + o.w / 2), z1: w.y1 + uy * (o.off + o.w / 2), t: w.t } }).filter(Boolean);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of extendedWalls(P, lv)) { const h = e.w.t / 2, nx = -e.uy * h, ny = e.ux * h;
    for (const [px, py] of [[e.ax + nx, e.ay + ny], [e.ax - nx, e.ay - ny], [e.bx + nx, e.by + ny], [e.bx - nx, e.by - ny]]) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py) } }
  const R = slabOutline(ws, ops, 800, 0.9), out = R.map(r => ({ x0: Math.max(r.x0, x0), x1: Math.min(r.x1, x1), z0: Math.max(r.z0, y0), z1: Math.min(r.z1, y1) })).filter(r => r.x1 - r.x0 > 0.01 && r.z1 - r.z0 > 0.01);
  if (R.polys?.length) out.polys = R.polys; return out;
}

export function quantities(P) {
  const q = { wallLen: 0, wallArea: 0, wallVol: 0, doors: 0, windows: 0, openArea: 0, cols: 0, colVol: 0, slabArea: 0 };
  for (const w of P.walls) { const L = wallLen(w), h = wallH(P, w), oa = openingsOf(P, w.id).reduce((s, o) => s + o.w * Math.min(o.h, h - o.sill), 0);
    q.wallLen += L; q.wallArea += L * h - oa; q.wallVol += (L * h - oa) * w.t }
  for (const o of P.openings) { o.kind === 'door' ? q.doors++ : q.windows++; q.openArea += o.w * o.h }
  for (const c of P.columns) { q.cols++; q.colVol += c.s * c.s * level(P, c.lv).height }
  for (const l of P.levels) q.slabArea += slabFor(P, l.id).reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
  const pa = pts => Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y }, 0)) / 2;
  q.paveArea = 0; q.paveVol = 0; q.ramps = 0; q.rampVol = 0; q.roofArea = 0; q.roofVol = 0; q.railLen = 0; q.beamLen = q.beamVol = q.gbLen = q.gbVol = 0;
  for (const a of P.pave || []) { const A = pa(a.pts) - (a.hole ? pa(a.hole) : 0), t = a.t ?? 0.15; if (a.kind === 'beam') { const L = Math.hypot(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1]); if (a.ground) { q.gbLen += L; q.gbVol += L * a.w * a.d } else { q.beamLen += L; q.beamVol += L * a.w * (a.d - (a.over || 0)) } } else if (a.kind === 'rail') { q.railLen += Math.hypot(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1]) } else if (a.kind === 'roof') { q.roofArea += A; q.roofVol += A * t } else if (a.kind === 'ramp') { q.ramps++; q.rampVol += A * t } else { q.paveArea += A; q.paveVol += A * t } }
  return q;
}

// ---- foundations worked out from the lowest storey's walls and columns ----
export const FOUND0 = { on: true, fw: 0.6, fd: 0.25, gl: -0.15, depth: 0.9, pw: 1.2, pd: 0.3, blind: 0.05, part: false };
export const foundSet = P => ({ ...FOUND0, ...(P.found || {}) });
export const hasFooting = (P, w) => w.foot === true || (w.foot !== false && (w.type !== 'b100' || foundSet(P).part));
export function foundations(P) {
  const s = foundSet(P), lv = [...P.levels].sort((a, b) => a.elev - b.elev)[0], slabT = P.settings?.slabT || 0.15;
  const out = { s, lv: lv?.id, strips: [], pads: [], q: null }; if (!lv) return out;
  const gz = lv.elev + s.gl, bot = gz - s.depth;
  for (const e of extendedWalls(P, lv.id)) {
    const w = e.w; if (!hasFooting(P, w)) continue;
    const fw = w.fw ?? s.fw, fd = w.fd ?? s.fd, ext = Math.max(0, (fw - w.t) / 2);
    out.strips.push({ w, fw, fd, bot, top: bot + fd, len: e.len + 2 * ext, girth: wallLen(w), ux: e.ux, uy: e.uy,
      ax: e.ax - e.ux * ext, ay: e.ay - e.uy * ext, bx: e.bx + e.ux * ext, by: e.by + e.uy * ext });
  }
  for (const c of P.columns.filter(c => c.lv === lv.id)) { const pw = c.pw ?? s.pw, pd = c.pd ?? s.pd; out.pads.push({ c, pw, pd, bot, top: bot + pd }) }
  const q = { girth: 0, stripConc: 0, stripBlind: 0, stripExc: 0, fwallArea: 0, fwallBelowGround: 0, pads: out.pads.length, padConc: 0, padExc: 0, padBlind: 0, stubVol: 0 };
  for (const t of out.strips) { q.girth += t.girth; q.stripConc += t.girth * t.fw * t.fd; q.stripBlind += t.girth * t.fw * s.blind; q.stripExc += t.girth * t.fw * (s.depth + s.blind);
    q.fwallArea += t.girth * Math.max(0, lv.elev - slabT - t.top); q.fwallBelowGround += t.girth * t.w.t * Math.max(0, gz - t.top) }
  for (const p of out.pads) { q.padConc += p.pw * p.pw * p.pd; q.padExc += p.pw * p.pw * (s.depth + s.blind); q.padBlind += p.pw * p.pw * s.blind; q.stubVol += p.c.s * p.c.s * Math.max(0, lv.elev - slabT - p.top) }
  q.exc = q.stripExc + q.padExc; q.conc = q.stripConc + q.padConc; q.blind = q.stripBlind + q.padBlind;
  q.backfill = Math.max(0, q.exc - q.conc - q.blind - q.fwallBelowGround - out.pads.reduce((a, p) => a + p.c.s * p.c.s * Math.max(0, gz - p.top), 0));
  // type marks: identical sizes share a mark
  const tm = {}; let sf = 0, pf = 0;
  for (const t of out.strips) { const k = 's' + t.fw + 'x' + t.fd; t.mark = tm[k] ||= 'SF' + ++sf }
  for (const p of out.pads) { const k = 'p' + p.pw + 'x' + p.pd; p.mark = tm[k] ||= 'PF' + ++pf }
  out.q = q; return out;
}

// hung ceilings: a flat ceiling a set distance under the roof slab, over everything the roof covers inside its edge
export function ceilingsOf(P) {
  const d = P.settings?.ceilD || 0; if (!(d > 0.02)) return []; const top = [...P.levels].sort((a, b) => b.elev - a.elev)[0]; if (!top) return [];
  const inset = (r, k) => { const n = r.length, A = r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % n]; return s + x * y2 - x2 * y }, 0) > 0 ? 1 : -1, L = r.map((p, i) => { const q = r[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = -(q[1] - p[1]) / l * k * A, ny = (q[0] - p[0]) / l * k * A; return { x: p[0] + nx, y: p[1] + ny, dx: (q[0] - p[0]) / l, dy: (q[1] - p[1]) / l } }); return L.map((b, i) => { const a = L[(i + n - 1) % n], D = a.dx * b.dy - a.dy * b.dx; if (Math.abs(D) < 1e-6) return [b.x, b.y]; const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / D; return [a.x + a.dx * t, a.y + a.dy * t] }) };
  const out = [], rf = (P.pave || []).filter(a => a.kind === 'roof'), t = P.settings.ceilT || 0.05; for (const a of rf) { const lv = level(P, a.lv) || top, z0 = lv.elev + a.base - d; out.push({ pts: inset(a.pts, 0.36), holes: a.hole ? [inset(a.hole, -0.16)] : [], z0, z1: z0 + t }) }
  if (!rf.length) { const S = slabFor(P, top.id), z0 = top.elev + top.height - d; if (S.polys) for (const q of S.polys) out.push({ pts: inset(q.pts, 0.05), holes: q.holes, z0, z1: z0 + t }); else for (const r of S) out.push({ pts: [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]], holes: [], z0, z1: z0 + t }) }
  return out;
}
