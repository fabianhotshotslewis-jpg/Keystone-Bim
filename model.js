// KRONOS studio — project model and shared geometry (no DOM, no three.js).
// Plan coordinates are metres: x to the right (east), y down the screen (south).
import { pathLen, archVol } from './porch.js';
import { wallQty, partsLen } from './retain.js';
import { slabOutline } from './trace.js';
import { wellsIn, stairVol, cutIn } from './stairs.js';
import { pitched } from './roofs.js';

export const WALL_TYPES = {
  b150: { name: '150 mm block + render', t: 0.20 },
  b200: { name: '200 mm block + render', t: 0.25 },
  b100: { name: '100 mm block partition', t: 0.13 },
  rc250: { name: '250 mm RC wall', t: 0.25 },
  b230: { name: '230 mm block + render', t: 0.28 },
};
export const uid = p => p + Math.random().toString(36).slice(2, 9);

export function newProject(name = 'New project') {
  return { v: 1, id: uid('P'), name, rule: 1, blocks: 1, updated: Date.now(), levels: [{ id: 'L1', name: 'Ground floor', elev: 0, height: 3.048 }],
    walls: [], openings: [], columns: [], fix: [], settings: { roofSlab: true, slabT: 0.15 } };
}
export function sampleProject() {
  const P = newProject('Sample classroom');
  const W = 9.14, D = 7.32, pts = [[0, 0], [W, 0], [W, D], [0, D]];
  pts.forEach((a, i) => { const b = pts[(i + 1) % 4]; P.walls.push({ id: 'W' + i, lv: 'L1', x1: a[0], y1: a[1], x2: b[0], y2: b[1], type: 'b150', t: 0.2 }) });
  P.openings.push({ id: 'O1', wall: 'W0', kind: 'door', off: 1.2, w: 0.9, h: 2.134, sill: 0 });
  P.openings.push({ id: 'O2', wall: 'W0', kind: 'window', off: 4.6, w: 2.4, h: 1.2, sill: 0.934 });
  P.openings.push({ id: 'O3', wall: 'W2', kind: 'window', off: 3.0, w: 2.4, h: 1.2, sill: 0.934 });
  P.openings.push({ id: 'O4', wall: 'W2', kind: 'window', off: 6.2, w: 2.4, h: 1.2, sill: 0.934 });
  P.openings.push({ id: 'O5', wall: 'W1', kind: 'window', off: 3.66, w: 1.5, h: 1.2, sill: 0.934 });
  pts.forEach((p, i) => P.columns.push({ id: 'C' + i, lv: 'L1', x: p[0], y: p[1], s: 0.3 }));
  return P;
}

// a column's outline: square, or its own shape (stiffeners built into a wall are bars, Ls and Ts), and the upright rectangles that make it up
export const colPts = c => c.rd ? Array.from({ length: 20 }, (_, i) => [c.x + Math.cos(i / 10 * Math.PI) * c.s / 2, c.y + Math.sin(i / 10 * Math.PI) * c.s / 2]) : c.w && !c.sh ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [c.x + i * c.w / 2, c.y + j * c.d / 2]) : c.sh ? c.sh.map(([x, y]) => [c.x + x, c.y + y]) : [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [c.x + x * c.s / 2, c.y + y * c.s / 2]);
export const colH = (P, c) => c.h || level(P, c.lv)?.height || 3; // a porch post stops under its own roof
export const colArea = c => c.rd ? Math.PI * c.s * c.s / 4 : c.sh ? Math.abs(c.sh.reduce((s, [x, y], i) => { const [a, b] = c.sh[(i + 1) % c.sh.length]; return s + x * b - a * y }, 0)) / 2 : c.w ? c.w * c.d : c.s * c.s;
export function colLegs(c) { const p = colPts(c), u = k => [...new Set(p.map(q => Math.round(q[k] * 1000) / 1000))].sort((a, b) => a - b), X = u(0), Y = u(1), inn = (x, y) => { let on = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) on = !on; return on }, R = [];
  for (let a = 0; a < X.length; a++) for (let b = a + 1; b < X.length; b++) for (let d = 0; d < Y.length; d++) for (let e = d + 1; e < Y.length; e++) { let all = true; for (let i = a; i < b && all; i++) for (let j = d; j < e && all; j++) all = inn((X[i] + X[i + 1]) / 2, (Y[j] + Y[j + 1]) / 2); if (all) R.push([X[a], Y[d], X[b], Y[e]]) }
  return R.filter((r, i) => !R.some((q, j) => j !== i && q[0] <= r[0] && q[1] <= r[1] && q[2] >= r[2] && q[3] >= r[3])) }
export const level = (P, id) => P.levels.find(l => l.id === id);
export const wallLen = w => Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
export const wallH = (P, w) => w.h || level(P, w.lv)?.height || 3;
export const openingsOf = (P, wid) => P.openings.filter(o => o.wall === wid).sort((a, b) => a.off - b.off);

// Each wall's drawn outline is stretched at ends that meet another wall's end, so corners close cleanly.
// an invisible wall still closes its room and carries the floor, but is not built: only the slab asks for it (all)
export function extendedWalls(P, lv, all = false) {
  const ws = P.walls.filter(w => w.lv === lv), out = [];
  const near = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by) < 0.01;
  for (const w of ws) {
    const L = wallLen(w); if (L < 0.01 || w.inv && !all) continue;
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

// Slab rectangles for a level (enclosed rooms + walls), from the same routine KRONOS uses on PDFs.
// a part of a floor laid lower than the rest: cut out of the slab, with its own piece in the gap
const dips = (P, lv) => (P.pave || []).filter(a => a.dip && a.lv === lv).map(a => a.pts);
const slabMemo = new Map();
export function slabFor(P, lv, roof = false) { // roof: the slab over this storey, which stairs do not come through
  const key = JSON.stringify([lv, P.walls.filter(w => w.lv === lv).map(w => [w.id, w.x1, w.y1, w.x2, w.y2, w.t]), P.openings.map(o => [o.wall, o.off, o.w]), roof ? 0 : [wellsIn(P, lv), dips(P, lv)]]), hit = slabMemo.get(key); if (hit) return hit;
  const out = slabOf(P, lv, roof); if (slabMemo.size > 11) slabMemo.delete(slabMemo.keys().next().value); slabMemo.set(key, out); return out;
}
function slabOf(P, lv, roof) {
  const ws = extendedWalls(P, lv, true).map(e => ({ x0: e.ax, z0: e.ay, x1: e.bx, z1: e.by, t: e.w.t }));
  if (!ws.length) return [];
  const ops = P.openings.map(o => { const w = P.walls.find(x => x.id === o.wall); if (!w || w.lv !== lv) return null; const L = wallLen(w), ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
    return { x0: w.x1 + ux * (o.off - o.w / 2), z0: w.y1 + uy * (o.off - o.w / 2), x1: w.x1 + ux * (o.off + o.w / 2), z1: w.y1 + uy * (o.off + o.w / 2), t: w.t } }).filter(Boolean);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of extendedWalls(P, lv, true)) { const h = e.w.t / 2, nx = -e.uy * h, ny = e.ux * h;
    for (const [px, py] of [[e.ax + nx, e.ay + ny], [e.ax - nx, e.ay - ny], [e.bx + nx, e.by + ny], [e.bx - nx, e.by - ny]]) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py) } }
  const R = slabOutline(ws, ops, 800, 0.9), out = R.map(r => ({ x0: Math.max(r.x0, x0), x1: Math.min(r.x1, x1), z0: Math.max(r.z0, y0), z1: Math.min(r.z1, y1) })).filter(r => r.x1 - r.x0 > 0.01 && r.z1 - r.z0 > 0.01);
  // stairs coming up through this floor need an opening in it
  const W = roof ? [] : [...wellsIn(P, lv), ...dips(P, lv)]; if (W.length) { const inn = (p, r) => { let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; return on };
    if (R.polys?.length) { out.polys = R.polys.map(q => ({ ...q, holes: [...(q.holes || []), ...W.map(w => w.every(p => inn(p, q.pts)) ? w : P.src || P.asDrawn ? null : cutIn(q.pts, w)).filter(Boolean)] })); return out }
    let S = out; for (const w of W) { const b = [Math.min(...w.map(p => p[0])), Math.min(...w.map(p => p[1])), Math.max(...w.map(p => p[0])), Math.max(...w.map(p => p[1]))]; S = S.flatMap(r => b[2] <= r.x0 || b[0] >= r.x1 || b[3] <= r.z0 || b[1] >= r.z1 ? [r] : [{ ...r, x1: Math.max(r.x0, b[0]) }, { ...r, x0: Math.min(r.x1, b[2]) }, { ...r, x0: Math.max(r.x0, b[0]), x1: Math.min(r.x1, b[2]), z1: Math.max(r.z0, b[1]) }, { ...r, x0: Math.max(r.x0, b[0]), x1: Math.min(r.x1, b[2]), z0: Math.min(r.z1, b[3]) }].filter(q => q.x1 - q.x0 > 0.01 && q.z1 - q.z0 > 0.01)) } return S }
  if (R.polys?.length) out.polys = R.polys; return out;
}

export function quantities(P) {
  const q = { wallLen: 0, wallArea: 0, wallVol: 0, doors: 0, windows: 0, openArea: 0, cols: 0, colVol: 0, slabArea: 0 };
  for (const w of P.walls) { if (w.inv) continue; const L = wallLen(w), h = wallH(P, w), oa = openingsOf(P, w.id).reduce((s, o) => s + o.w * Math.min(o.h, h - o.sill), 0);
    q.wallLen += L; q.wallArea += L * h - oa; q.wallVol += (L * h - oa) * w.t }
  for (const o of P.openings) { o.kind === 'door' ? q.doors++ : q.windows++; q.openArea += o.w * o.h }
  q.stiff = q.stiffVol = 0; for (const c of P.columns) { const v = colArea(c) * colH(P, c); if (c.sh) { q.stiff++; q.stiffVol += v; q.wallVol -= v } else { q.cols++; q.colVol += v } }
  for (const l of P.levels) q.slabArea += slabFor(P, l.id).reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
  const pa = pts => Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y }, 0)) / 2;
  q.paveArea = 0; q.paveVol = 0; q.ramps = 0; q.rampVol = 0; q.stairs = 0; q.stairVol = 0; q.roofArea = 0; q.roofVol = 0; q.railLen = 0; q.beamLen = q.beamVol = q.gbLen = q.gbVol = 0;
  for (const a of P.pave || []) { if (a.kind === 'exist' || a.mat === 'reed' || a.belt) continue; if (a.kind === 'pitch') { const r = pitched(a), t = q.pitch ||= { area: 0, ridge: 0, hips: 0, eaves: 0, gable: 0 }; t.area += r.area; t.ridge += r.ridge; t.hips += r.hips; t.eaves += r.eaves; t.gable += r.gableArea; continue } if (a.out) { (q.outside ||= {})[a.name] = ((q.outside || {})[a.name] || 0) + 1; continue } /* chambers and beds in the ground are counted, not measured as paving */ if (a.kind === 'rwall') { const k = wallQty(a), r = q[a.plain || !a.every ? 'fw' : 'rw'] ||= { len: 0, face: 0, block: 0, conc: 0, foot: 0 }; for (const n in k) r[n] += k[n]; continue } if (a.kind === 'parts') { if (a.mat !== 'mark') { const r = (q.parts ||= {})[a.name] ||= { n: 0, len: 0 }; r.n += a.m.length; r.len += partsLen(a) } continue } if (a.st === 'gate') { q.gates = (q.gates || 0) + 1; continue } if (a.st === 'grille') { q.grilles = (q.grilles || 0) + pathLen(a.pts) * a.h; continue } if (a.kind === 'arch') { const w = q.arch ||= { len: 0, vol: 0 }; w.len += pathLen(a.pts); w.vol += archVol(a); continue } if (a.st === 'wall') { const L = pathLen(a.pts), w = q.dwarf ||= { len: 0, area: 0 }; w.len += L; w.area += L * a.h; continue } if (a.cover) { q.sheet = (q.sheet || 0) + pa(a.pts) * Math.hypot(1, (a.high - a.low) / (a.w || 1)); continue } /* sheet roofs and frames are not concrete */ const A = pa(a.pts) - (a.hole ? pa(a.hole) : 0), t = a.t ?? 0.15; if (a.kind === 'beam') { const L = Math.hypot(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1]); if (a.ground) { q.gbLen += L; q.gbVol += L * a.w * a.d } else { q.beamLen += L; q.beamVol += L * a.w * (a.d - (a.over || 0)) } } else if (a.kind === 'rail') { q.railLen += pathLen(a.pts) } else if (a.kind === 'roof') { q.roofArea += A; q.roofVol += A * t } else if (a.kind === 'stair') { q.stairs++; q.stairVol += stairVol(a) } else if (a.kind === 'ramp') { if (!a.side) q.ramps++; q.rampVol += A * t } else { q.paveArea += A; q.paveVol += A * t } }
  return q;
}

// ---- foundations worked out from the lowest storey's walls and columns ----
export const FOUND0 = { on: true, fw: 0.6, fd: 0.25, gl: -0.15, depth: 0.9, pw: 1.2, pd: 0.3, blind: 0.05, part: false };
export const foundSet = P => ({ ...FOUND0, ...(P.found || {}) });
export const hasFooting = (P, w) => !w.inv && (w.foot === true || w.foot === 'own' || (w.foot !== false && (w.type !== 'b100' || foundSet(P).part)));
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
  // on a hillside an upper block can stand on the ground itself: those walls and columns have footings under their own floor
  for (const l of P.levels) if (l !== lv && P.walls.some(w => w.lv === l.id && w.foot === 'own')) for (const e of extendedWalls(P, l.id)) { const w = e.w; if (w.foot !== 'own') continue; const fw = w.fw ?? s.fw, fd = w.fd ?? s.fd, ext = Math.max(0, (fw - w.t) / 2), b = l.elev + s.gl - s.depth; out.strips.push({ w, fw, fd, bot: b, top: b + fd, e: l.elev, len: e.len + 2 * ext, girth: wallLen(w), ux: e.ux, uy: e.uy, ax: e.ax - e.ux * ext, ay: e.ay - e.uy * ext, bx: e.bx + e.ux * ext, by: e.by + e.uy * ext }) }
  // walls and bare footings that stop under the ground floor
  for (const w of P.under?.walls || []) { const L = wallLen(w); if (L < 0.05) continue; const fw = w.fw ?? s.fw, fd = w.fd ?? s.fd, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L; out.strips.push({ w, sub: true, ...(w.bare ? { bare: true } : {}), fw, fd, bot, top: bot + fd, len: L, girth: L, ux, uy, ax: w.x1, ay: w.y1, bx: w.x2, by: w.y2 }) }
  for (const c of [...P.columns.filter(c => !c.nb && (c.lv === lv.id || c.foot === 'own')), ...(P.under?.cols || [])]) { const e0 = level(P, c.lv)?.elev ?? lv.elev, pw = c.pw ?? s.pw, pd = c.pd ?? s.pd, bot = c.gz != null ? Math.min(e0 + s.gl - s.depth, c.gz - 0.61 - pd) : e0 + s.gl - s.depth; /* gz: where the ground outside is lower than the floor allows for, the base goes 610 under it */ let net = pw * pw; for (const o of out.pads) { const w = (pw + o.pw) / 2 - Math.abs(o.c.x - c.x), h = (pw + o.pw) / 2 - Math.abs(o.c.y - c.y); if (w > 0 && h > 0) net -= Math.min(w, pw) * Math.min(h, pw) } out.pads.push({ c, pw, pd, net: Math.max(0, net), bot, top: bot + pd, ...(c.lv !== lv.id ? { e: e0 } : {}) }) } // bases that run into each other are counted once
  const q = { girth: 0, stripConc: 0, stripBlind: 0, stripExc: 0, fwallArea: 0, fwallBelowGround: 0, pads: out.pads.length, padConc: 0, padExc: 0, padBlind: 0, stubVol: 0 };
  for (const t of out.strips) { q.girth += t.girth; q.stripConc += t.girth * t.fw * t.fd; q.stripBlind += t.girth * t.fw * s.blind; q.stripExc += t.girth * t.fw * (s.depth + s.blind);
    if (!t.bare) q.fwallArea += t.girth * Math.max(0, (t.e ?? lv.elev) - slabT - t.top); if (!t.bare) q.fwallBelowGround += t.girth * t.w.t * Math.max(0, (t.e != null ? t.e + s.gl : gz) - t.top) }
  for (const p of out.pads) { q.padConc += p.net * p.pd; q.padExc += p.net * (s.depth + s.blind); q.padBlind += p.net * s.blind; q.stubVol += colArea(p.c) * Math.max(0, (p.e ?? lv.elev) - slabT - p.top) }
  q.exc = q.stripExc + q.padExc; q.conc = q.stripConc + q.padConc; q.blind = q.stripBlind + q.padBlind;
  q.backfill = Math.max(0, q.exc - q.conc - q.blind - q.fwallBelowGround - out.pads.reduce((a, p) => a + colArea(p.c) * Math.max(0, (p.e != null ? p.e + s.gl : gz) - p.top), 0));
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
  if (!rf.length) { const S = slabFor(P, top.id, true), z0 = top.elev + top.height - d; if (S.polys) for (const q of S.polys) out.push({ pts: inset(q.pts, 0.05), holes: q.holes, z0, z1: z0 + t }); else for (const r of S) out.push({ pts: [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]], holes: [], z0, z1: z0 + t }) }
  return out;
}
