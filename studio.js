// KEYSTONE BIM — design studio: draw on plan (building + AutoCAD-style drafting), see it in 3D, save, export IFC.
import * as THREE from 'three';
import { wallParts, wallQty, corners, partsLen, existing } from './retain.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { readSet, toProject } from './pdfimport.js';
import { makeView, elevation, SIDES } from './section.js';
import { blocks, hits, standing, tour, roomsOf, sides, roomSides } from './rooms.js';
import { foundations, foundSet, hasFooting, WALL_TYPES, uid, newProject, sampleProject, level, wallLen, wallH, openingsOf, extendedWalls, slabFor, ceilingsOf, quantities, colPts, colLegs } from './model.js';
import { detailCards, marksOf } from './details.js';
import { STAIR0, risersFor, outline, reshape, frame, partsOf, profile, railsOf, stairVol, comfort } from './stairs.js';
import { terrainOf, gridOf, contours, wallsOf, treesOf, bumps, TERR0, DIRS } from './terrain.js';
import { barsOf, barSpec, STEEL_ROWS, TYPICAL } from './steel.js';
import { writeIFC } from './ifcwrite.js';
import { toDXF, parseDXF, layerName } from './dxf.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 2) => (+v || 0).toLocaleString('en-JM', { minimumFractionDigits: d, maximumFractionDigits: d });
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600) };
const log = m => $('#log').textContent = m;
const store = { get(k) { try { return localStorage.getItem(k) } catch (e) { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch (e) { } } };
const D = Math.hypot, PI2 = Math.PI * 2, r3 = v => Math.round(v * 1000) / 1000, same = (a, b) => Math.abs(a - b) < 0.01;
const nang = a => ((a % PI2) + PI2) % PI2, angIn = (a, a0, a1) => nang(a - a0) <= nang(a1 - a0) + 1e-9;
const cross = (ax, ay, bx, by) => ax * by - ay * bx;

/* ---------------- drafting settings ---------------- */
const LAYERS0 = () => [{ id: '0', name: '0', color: '#e2e8f0', on: true, lock: false }, { id: 'anno', name: 'Annotation', color: '#fbbf24', on: true, lock: false }, { id: 'dims', name: 'Dimensions', color: '#34d399', on: true, lock: false }, { id: 'hatch', name: 'Hatch', color: '#94a3b8', on: true, lock: false }];
const COLORS = [['', 'By layer'], ['#f87171', 'Red'], ['#facc15', 'Yellow'], ['#4ade80', 'Green'], ['#22d3ee', 'Cyan'], ['#60a5fa', 'Blue'], ['#e879f9', 'Magenta'], ['#f8fafc', 'White']];
const LTYPES = { cont: ['Continuous', null], dash: ['Dashed', [0.4, 0.2]], center: ['Center', [0.8, 0.15, 0.15, 0.15]], hidden: ['Hidden', [0.15, 0.1]] };
const LWS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0];
const HATCHES = { dots: 'Concrete', ansi31: 'Diagonal (ANSI31)', cross: 'Cross-hatch', brick: 'Blockwork', steel: 'Steel', wood: 'Timber', earth: 'Earth', sand: 'Sand / screed', gravel: 'Gravel / hardcore', insul: 'Insulation', solid: 'Solid fill' };
const FILLABLE = d => (d.k === 'pline' && d.closed) || d.k === 'circle' || d.k === 'ellipse' || (d.k === 'spline' && d.closed);
const KIND = { line: 'Line', pline: 'Polyline', circle: 'Circle', arc: 'Arc', text: 'Text', dim: 'Dimension', hatch: 'Hatch', ellipse: 'Ellipse', spline: 'Spline', insert: 'Block' };
function norm(p) { p.draft ||= []; p.fix ||= []; p.pave ||= []; p.sections ||= []; p.layers ||= LAYERS0(); if (!p.layers.some(l => l.id === p.curLayer)) p.curLayer = p.layers[0].id; p.settings ||= { roofSlab: true, slabT: 0.15 }; p.defaults ||= {}; return p }
const dflt = (k, v) => P.defaults?.[k] ?? v;

/* ---------------- state ---------------- */
let P = norm((() => { try { const s = JSON.parse(store.get('ks2:current') || 'null'); if (s && s.walls) return s } catch (e) { } return sampleProject() })());
let PLOT = null;
let cur = P.levels[0].id, tool = 'select', st = {}, S = [], hover = null, lastTool = null, lastPtr = 'mouse', clip = null;
const F = { snap: true, ortho: true, osnap: true, polar: true, dims: true, found: false };
let walk = null; const brush = { on: false, c: '#f2c14e', scope: 'room' };
F.beams = false; F.under = false; F.view = null;
const dlv = () => F.found ? 'FND' : cur;
let undoS = [], redoS = [];
let cursor = { x: 0, y: 0 }, snapPt = null;
const cam = { s: 40, ox: 60, oy: 60 };
const isSel = (k, id) => !PLOT && S.some(s => s.k === k && s.id === id);
const one = () => S.length === 1 ? S[0] : null;

function edit(label, fn) { undoS.push(JSON.stringify(P)); if (undoS.length > 80) undoS.shift(); redoS = []; fn(); P.updated = Date.now(); changed(); if (label) log(label) }
function undo() { if (!undoS.length) return toast('Nothing to undo'); redoS.push(JSON.stringify(P)); P = norm(JSON.parse(undoS.pop())); fixSel(); changed(); refresh() }
function redo() { if (!redoS.length) return toast('Nothing to redo'); undoS.push(JSON.stringify(P)); P = norm(JSON.parse(redoS.pop())); fixSel(); changed(); refresh() }
function fixSel() { if (!level(P, cur)) cur = P.levels[0].id; S = S.filter(find) }
function find(s) { if (!s) return null; const a = s.k === 'wall' ? P.walls : s.k === 'open' ? P.openings : s.k === 'col' ? P.columns : s.k === 'pave' ? P.pave : s.k === 'fix' ? P.fix : P.draft; return a.find(x => x.id === s.id) }

let saveT = 0;
function changed() { F._v = null; F._tw = null; store.set('ks2:current', JSON.stringify(P)); clearTimeout(saveT); saveT = setTimeout(cloudSave, 1500); $('#pname').value = P.name; renderSide(); renderProps(); drawPlan(); rebuild3D() }

/* ---------------- drafting items ---------------- */
const lyr = d => P.layers.find(l => l.id === d.layer) || P.layers[0];
const visible = d => d.lv === dlv() && lyr(d).on !== false;
const editable = d => visible(d) && !lyr(d).lock;
const colOf = d => d.color || lyr(d).color;
function addItem(o, label) { const d = { id: uid('D'), lv: dlv(), layer: P.curLayer, ...o }; edit(label, () => P.draft.push(d)); return d }
const pa = (c, a) => ({ x: c.cx + c.r * Math.cos(a), y: c.cy + c.r * Math.sin(a) });
function lineX(p1, p2, p3, p4) { const rx = p2.x - p1.x, ry = p2.y - p1.y, sx = p4.x - p3.x, sy = p4.y - p3.y, d = cross(rx, ry, sx, sy); if (Math.abs(d) < 1e-12) return null; const qx = p3.x - p1.x, qy = p3.y - p1.y, t = cross(qx, qy, sx, sy) / d; return { t, u: cross(qx, qy, rx, ry) / d, x: p1.x + rx * t, y: p1.y + ry * t } }
function lineCirc(a, b, c) { const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - c.cx, fy = a.y - c.cy, A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - c.r * c.r, q = B * B - 4 * A * C; if (q < 0 || A < 1e-12) return []; const s = Math.sqrt(q); return [(-B - s) / (2 * A), (-B + s) / (2 * A)] }
function segDist(p, a, b) { const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy; let t = L2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return D(p.x - a.x - dx * t, p.y - a.y - dy * t) }
function inPoly(p, pts) { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > p.y) !== (yj > p.y) && p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi) ins = !ins } return ins }
const polyArea = pts => Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y }, 0)) / 2;
function segsOf(k, e) {
  const ref = { k, id: e.id };
  if (k === 'wall') return [{ a: { x: e.x1, y: e.y1 }, b: { x: e.x2, y: e.y2 }, ref, end: 1, mid: 1 }];
  if (k !== 'd') return [];
  if (e.k === 'line') return [{ a: { x: e.x1, y: e.y1 }, b: { x: e.x2, y: e.y2 }, ref, end: 1, mid: 1 }];
  if (e.k === 'ellipse' || e.k === 'spline') { const q = curvePts(e), cl = e.k === 'ellipse' || e.closed, out = []; for (let i = 0; i < (cl ? q.length : q.length - 1); i++) { const p = q[i], r = q[(i + 1) % q.length]; out.push({ a: { x: p[0], y: p[1] }, b: { x: r[0], y: r[1] }, ref, i }) } return out }
  if (e.k === 'insert') { blockDepth++; try { return blockItems(e).flatMap(it => segsOf('d', it).map(g => ({ ...g, ref }))) } finally { blockDepth-- } }
  if (e.k === 'pline' || e.k === 'hatch') { const n = e.pts.length, cl = e.k === 'hatch' || e.closed, out = []; for (let i = 0; i < (cl ? n : n - 1); i++) { const p = e.pts[i], q = e.pts[(i + 1) % n]; out.push({ a: { x: p[0], y: p[1] }, b: { x: q[0], y: q[1] }, ref, i, end: 1, mid: e.k === 'pline' }) } return out }
  return [];
}
function levelSegs() { const out = []; for (const w of P.walls) if (w.lv === cur) out.push(...segsOf('wall', w)); for (const d of P.draft) if (visible(d)) out.push(...segsOf('d', d)); return out }
function levelCircs() { return P.draft.filter(d => visible(d) && (d.k === 'circle' || d.k === 'arc')).map(d => ({ cx: d.cx, cy: d.cy, r: d.r, a0: d.k === 'arc' ? d.a0 : null, a1: d.a1, ref: { k: 'd', id: d.id } })) }
const tw = document.createElement('canvas').getContext('2d');
function textW(d) { tw.font = '100px Inter, sans-serif'; return tw.measureText(d.s || ' ').width / 100 * d.h }
function dimG(d) {
  const a = { x: d.x1, y: d.y1 }, b = { x: d.x2, y: d.y2 }, o = { x: d.ox, y: d.oy }; let u;
  if (d.mode === 'li') { const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; u = Math.abs(o.y - my) >= Math.abs(o.x - mx) ? { x: 1, y: 0 } : { x: 0, y: 1 } }
  else { const L = D(b.x - a.x, b.y - a.y) || 1; u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L } }
  const n = { x: -u.y, y: u.x }, oa = (o.x - a.x) * n.x + (o.y - a.y) * n.y, ob = (o.x - b.x) * n.x + (o.y - b.y) * n.y;
  return { a, b, u, n, A: { x: a.x + n.x * oa, y: a.y + n.y * oa }, B: { x: b.x + n.x * ob, y: b.y + n.y * ob }, len: Math.abs((b.x - a.x) * u.x + (b.y - a.y) * u.y) };
}
const dimText = g => String(Math.round(g.len * 1000));
function distItem(d, p) {
  switch (d.k) {
    case 'line': return segDist(p, { x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 });
    case 'pline': case 'hatch': { let m = Infinity; for (const s of segsOf('d', d)) m = Math.min(m, segDist(p, s.a, s.b)); if (d.k === 'hatch' && inPoly(p, d.pts)) m = Math.min(m, 4 / cam.s); return m }
    case 'ellipse': case 'spline': { let m = Infinity; for (const s of segsOf('d', d)) m = Math.min(m, segDist(p, s.a, s.b)); return m }
    case 'insert': { blockDepth++; try { let m = Infinity; for (const it of blockItems(d)) m = Math.min(m, distItem(it, p)); return m } finally { blockDepth-- } }
    case 'circle': return Math.abs(D(p.x - d.cx, p.y - d.cy) - d.r);
    case 'arc': { if (angIn(Math.atan2(p.y - d.cy, p.x - d.cx), d.a0, d.a1)) return Math.abs(D(p.x - d.cx, p.y - d.cy) - d.r); const p0 = pa(d, d.a0), p1 = pa(d, d.a1); return Math.min(D(p.x - p0.x, p.y - p0.y), D(p.x - p1.x, p.y - p1.y)) }
    case 'text': { const r = -(d.rot || 0), c = Math.cos(r), s = Math.sin(r), dx = p.x - d.x, dy = p.y - d.y, lx = dx * c - dy * s, ly = dx * s + dy * c; return lx >= 0 && lx <= textW(d) && ly <= 0 && ly >= -d.h ? 0 : Infinity }
    case 'dim': { const g = dimG(d), m = { x: (g.A.x + g.B.x) / 2, y: (g.A.y + g.B.y) / 2 }; return Math.min(segDist(p, g.A, g.B), Math.max(0, D(p.x - m.x, p.y - m.y) - d.h)) }
  }
  return Infinity;
}
function bboxOf(s) {
  const e = find(s); if (!e) return null; const B = pts => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) } return [x0, y0, x1, y1] };
  if (s.k === 'wall') return B([[e.x1, e.y1], [e.x2, e.y2]]);
  if (s.k === 'col') { const p = colPts(e), X = p.map(q => q[0]), Y = p.map(q => q[1]); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)] }
  if (s.k === 'pave') return B(e.pts); if (s.k === 'fix') return B(fixPts(e));
  if (s.k !== 'd') return null;
  return bboxItem(e);
}
function bboxItem(e) {
  const B = pts => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) } return [x0, y0, x1, y1] };
  switch (e.k) {
    case 'ellipse': case 'spline': return B(curvePts(e));
    case 'insert': { blockDepth++; try { let bb = null; for (const it of blockItems(e)) { const b = bboxItem(it); if (b) bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : b } return bb || [e.x, e.y, e.x, e.y] } finally { blockDepth-- } }
    case 'line': return B([[e.x1, e.y1], [e.x2, e.y2]]);
    case 'pline': case 'hatch': return B(e.pts);
    case 'circle': return [e.cx - e.r, e.cy - e.r, e.cx + e.r, e.cy + e.r];
    case 'arc': { const sp = nang(e.a1 - e.a0); return B(Array.from({ length: 17 }, (_, i) => { const q = pa(e, e.a0 + sp * i / 16); return [q.x, q.y] })) }
    case 'text': { const w = textW(e), c = Math.cos(e.rot || 0), sn = Math.sin(e.rot || 0); return B([[0, 0], [w, 0], [w, -e.h], [0, -e.h]].map(([x, y]) => [e.x + x * c - y * sn, e.y + x * sn + y * c])) }
    case 'dim': { const g = dimG(e); return B([[g.a.x, g.a.y], [g.b.x, g.b.y], [g.A.x, g.A.y], [g.B.x, g.B.y]]) }
  }
  return null;
}
const stiffSeen = c => !c.sh || F.found || v3s.steel; // stiffeners are hidden in the wall: shown with the foundations and the steel
function allOnLevel() { return [...P.walls.filter(w => w.lv === cur).map(w => ({ k: 'wall', id: w.id })), ...P.columns.filter(c => c.lv === cur && stiffSeen(c)).map(c => ({ k: 'col', id: c.id })), ...P.pave.filter(c => c.lv === cur).map(c => ({ k: 'pave', id: c.id })), ...P.fix.filter(c => c.lv === cur && (!ABOVE.has(c.k) || F.lit)).map(c => ({ k: 'fix', id: c.id })), ...P.draft.filter(editable).map(d => ({ k: 'd', id: d.id }))] }
function kindName(s) { const e = find(s); return s.k === 'fix' ? FIXN[e?.k] || 'Fitting' : s.k === 'wall' ? 'Wall' : s.k === 'col' ? (e?.sh ? 'Stiffener column' : 'Column') : s.k === 'pave' ? ({ ramp: 'Ramp', stair: 'Stair', roof: 'Roof slab', exist: 'Existing building', rwall: e?.smooth ? 'Wall' : 'Retaining wall', parts: 'Frame', rail: 'Handrail', beam: e?.ground ? 'Ground beam' : 'Beam' }[e?.kind] || 'Paving') : s.k === 'open' ? (e?.kind === 'door' ? 'Door' : 'Window') : KIND[e?.k] || 'Item' }

/* ---------------- transforms ---------------- */
function xf(k, e, f, flip, s, ang) {
  const m = (o, a, b) => { const q = f({ x: o[a], y: o[b] }); o[a] = r3(q.x); o[b] = r3(q.y) };
  if (k === 'wall') { m(e, 'x1', 'y1'); m(e, 'x2', 'y2'); if (s !== 1) for (const o of openingsOf(P, e.id)) o.off = r3(o.off * s); return }
  if (k === 'fix') { const v = [[1, 0], [0, 1], [-1, 0], [0, -1]][e.r], a = f({ x: e.x, y: e.y }), b = f({ x: e.x + v[0], y: e.y + v[1] }); e.x = r3(a.x); e.y = r3(a.y); e.r = (Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 2)) + 4) % 4; if (s !== 1) { e.w = r3(e.w * s); e.d = r3(e.d * s) } return }
  if (k === 'col') { const o = colPts(e); m(e, 'x', 'y'); if (e.sh) e.sh = o.map(([x, y]) => { const q = f({ x, y }); return [r3(q.x - e.x), r3(q.y - e.y)] }); if (s !== 1) e.s = r3(e.s * s); return }
  if (k === 'pave') { if (e.kind === 'parts') e.m = e.m.map(m => { const p = f({ x: m[0], y: m[1] }), q = f({ x: m[3], y: m[4] }); return [r3(p.x), r3(p.y), m[2], r3(q.x), r3(q.y), m[5], m[6], m[7]] }); const g = ps => ps.map(p => { const q = f({ x: p[0], y: p[1] }); return [r3(q.x), r3(q.y)] }); e.pts = g(e.pts); if (e.hole) e.hole = g(e.hole); if (e.w && s !== 1) e.w = r3(e.w * s); return }
  switch (e.k) {
    case 'line': m(e, 'x1', 'y1'); m(e, 'x2', 'y2'); break;
    case 'dim': m(e, 'x1', 'y1'); m(e, 'x2', 'y2'); m(e, 'ox', 'oy'); e.h = r3(e.h * s); break;
    case 'pline': case 'hatch': case 'spline': e.pts = e.pts.map(p => { const q = f({ x: p[0], y: p[1] }); return [r3(q.x), r3(q.y)] }); if (e.k === 'hatch' && s !== 1) e.sc = +((e.sc || 1) * s).toFixed(3); break;
    case 'circle': m(e, 'cx', 'cy'); e.r = r3(e.r * s); break;
    case 'arc': { const p0 = f(pa(e, e.a0)), p1 = f(pa(e, e.a1)), c = f({ x: e.cx, y: e.cy }); e.cx = r3(c.x); e.cy = r3(c.y); e.r = r3(e.r * s); let a0 = Math.atan2(p0.y - c.y, p0.x - c.x), a1 = Math.atan2(p1.y - c.y, p1.x - c.x); if (flip) [a0, a1] = [a1, a0]; e.a0 = a0; e.a1 = a1; break }
    case 'text': case 'insert': { const q0 = f({ x: e.x, y: e.y }), q1 = f({ x: e.x + 1, y: e.y }), vx = q1.x - q0.x, vy = q1.y - q0.y, th = Math.atan2(vy, vx), k = D(vx, vy); e.x = r3(q0.x); e.y = r3(q0.y);
      if (e.k === 'text') { e.h = r3(e.h * k); if (!flip) e.rot = (e.rot || 0) + th } else { e.sc = +((e.sc || 1) * k).toFixed(4); if (flip) { e.rot = th - (e.rot || 0) + Math.PI; e.mx = -(e.mx || 1) } else e.rot = (e.rot || 0) + th } break }
    case 'ellipse': { const c = Math.cos(e.rot || 0), sn = Math.sin(e.rot || 0), C = f({ x: e.cx, y: e.cy }), A = f({ x: e.cx + e.rx * c, y: e.cy + e.rx * sn }), Bq = f({ x: e.cx - e.ry * sn, y: e.cy + e.ry * c }); e.cx = r3(C.x); e.cy = r3(C.y); e.rx = r3(D(A.x - C.x, A.y - C.y)); e.ry = r3(D(Bq.x - C.x, Bq.y - C.y)); e.rot = Math.atan2(A.y - C.y, A.x - C.x); break }
  }
}
function dup(s, e, lv) {
  const n = JSON.parse(JSON.stringify(e)); if (lv) n.lv = lv;
  if (s.k === 'wall') { n.id = uid('W'); P.walls.push(n); for (const o of openingsOf(P, e.id)) P.openings.push({ ...o, id: uid('O'), wall: n.id }); return { k: 'wall', id: n.id } }
  if (s.k === 'col') { n.id = uid('C'); P.columns.push(n); return { k: 'col', id: n.id } }
  if (s.k === 'fix') { n.id = uid('F'); P.fix.push(n); return { k: 'fix', id: n.id } }
  if (s.k === 'pave') { n.id = uid('A'); P.pave.push(n); return { k: 'pave', id: n.id } }
  if (s.k === 'd') { n.id = uid('D'); P.draft.push(n); return { k: 'd', id: n.id } }
  return null;
}
function xformSel(f, o, label) {
  edit(label, () => {
    for (const s of [...S]) {
      const e = find(s); if (!e) continue;
      if (s.k === 'open') { if (o.mv && !o.copy) { const w = P.walls.find(w => w.id === e.wall), L = wallLen(w); e.off = r3(Math.max(e.w / 2, Math.min(L - e.w / 2, e.off + (o.mv.x * (w.x2 - w.x1) + o.mv.y * (w.y2 - w.y1)) / L))) } continue }
      if (o.copy) { const n = dup(s, e); xf(n.k, find(n), f, o.flip, o.k ?? 1, o.ang || 0) } else xf(s.k, e, f, o.flip, o.k ?? 1, o.ang || 0);
    }
  });
}
function eraseSel() { if (!S.length) return; const n = S.length; edit(n + ' object' + (n > 1 ? 's' : '') + ' erased.', () => { for (const s of S) removeRef(s) }); S = []; changed() }
function removeRef(s) { if (s.k === 'wall') { P.walls = P.walls.filter(w => w.id !== s.id); P.openings = P.openings.filter(o => o.wall !== s.id) } else if (s.k === 'open') P.openings = P.openings.filter(o => o.id !== s.id); else if (s.k === 'col') P.columns = P.columns.filter(c => c.id !== s.id); else if (s.k === 'pave') P.pave = P.pave.filter(c => c.id !== s.id); else if (s.k === 'fix') P.fix = P.fix.filter(c => c.id !== s.id); else P.draft = P.draft.filter(d => d.id !== s.id) }
function explodeSel() {
  let n = 0; edit(null, () => {
    const add = [];
    for (const s of S) {
      if (s.k !== 'd') continue; const e = find(s); if (!e) continue; const base = { lv: e.lv, layer: e.layer, color: e.color, lt: e.lt, lw: e.lw }, L = (a, b) => add.push({ ...base, id: uid('D'), k: 'line', x1: r3(a.x), y1: r3(a.y), x2: r3(b.x), y2: r3(b.y) });
      if (e.k === 'pline' || e.k === 'hatch') for (const g of segsOf('d', e)) L(g.a, g.b);
      else if (e.k === 'insert') { blockDepth = 0; for (const it of blockItems(e)) add.push({ ...it, id: uid('D') }) }
      else if (e.k === 'dim') { const g = dimG(e); L(g.a, g.A); L(g.b, g.B); L(g.A, g.B); let a = Math.atan2(g.u.y, g.u.x); if (a > Math.PI / 2 || a <= -Math.PI / 2) a += Math.PI; add.push({ ...base, id: uid('D'), k: 'text', x: r3((g.A.x + g.B.x) / 2), y: r3((g.A.y + g.B.y) / 2), s: dimText(g), h: e.h, rot: a }) }
      else continue;
      P.draft = P.draft.filter(d => d !== e); n++;
    }
    P.draft.push(...add);
  });
  S = []; log(n ? n + ' object' + (n > 1 ? 's' : '') + ' exploded into lines.' : 'Only polylines, rectangles, hatches, dimensions and blocks can be exploded.'); changed();
}

/* ---------------- trim, extend, fillet, offset ---------------- */
function cutsOn(a, b, self) {
  const L = D(b.x - a.x, b.y - a.y), ts = [];
  for (const s of levelSegs()) if (s.ref.id !== self) { const r = lineX(a, b, s.a, s.b); if (r && r.u >= -1e-6 && r.u <= 1 + 1e-6) ts.push(r.t * L) }
  for (const c of levelCircs()) if (c.ref.id !== self) for (const t of lineCirc(a, b, c)) { const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t; if (c.a0 == null || angIn(Math.atan2(y - c.cy, x - c.cx), c.a0, c.a1)) ts.push(t * L) }
  return ts;
}
function circleCuts(e) { const out = []; for (const s of levelSegs()) for (const t of lineCirc(s.a, s.b, e)) if (t >= -1e-6 && t <= 1 + 1e-6) out.push(Math.atan2(s.a.y + (s.b.y - s.a.y) * t - e.cy, s.a.x + (s.b.x - s.a.x) * t - e.cx)); return out }
function splitParams(ts, tc, lo0, hi0) { let lo = -Infinity, hi = Infinity; for (const t of ts) { if (t > lo0 + 1e-4 && t < hi0 - 1e-4) { if (t < tc && t > lo) lo = t; if (t > tc && t < hi) hi = t } } return [lo, hi] }
function trimAt(p) {
  const r = pick(p, ['wall', 'line', 'pline', 'circle', 'arc']); if (!r) return toast('Click the part of a line, wall or circle to cut away');
  let e = find(r); const k = r.k;
  if (k === 'wall' || e.k === 'line' || e.k === 'pline') {
    let seg = e; if (e.k === 'pline') seg = segsOf('d', e).map(g => ({ x1: g.a.x, y1: g.a.y, x2: g.b.x, y2: g.b.y })).reduce((m, l) => segDist(p, { x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }) < segDist(p, { x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }) ? l : m);
    const a = { x: seg.x1, y: seg.y1 }, b = { x: seg.x2, y: seg.y2 }, L = D(b.x - a.x, b.y - a.y); if (L < 1e-6) return;
    const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, tc = (p.x - a.x) * ux + (p.y - a.y) * uy, [lo, hi] = splitParams(cutsOn(a, b, e.id), tc, 0, L), Pt = t => ({ x: r3(a.x + ux * t), y: r3(a.y + uy * t) });
    edit('Trimmed.', () => {
      if (e.k === 'pline') { const lines = segsOf('d', e).map(g => ({ id: uid('D'), lv: e.lv, layer: e.layer, color: e.color, lt: e.lt, lw: e.lw, k: 'line', x1: g.a.x, y1: g.a.y, x2: g.b.x, y2: g.b.y })); P.draft = P.draft.filter(d => d !== e); P.draft.push(...lines); e = lines.find(l => same(l.x1, seg.x1) && same(l.y1, seg.y1) && same(l.x2, seg.x2) && same(l.y2, seg.y2)) }
      if (!isFinite(lo) && !isFinite(hi)) return removeRef(k === 'wall' ? r : { k: 'd', id: e.id });
      const pieces = []; if (isFinite(lo)) pieces.push([0, lo]); if (isFinite(hi)) pieces.push([hi, L]);
      const ops = k === 'wall' ? openingsOf(P, e.id) : []; if (k === 'wall') P.openings = P.openings.filter(o => o.wall !== e.id);
      pieces.forEach(([s0, s1], i) => {
        const w = i === 0 ? e : { ...e, id: uid(k === 'wall' ? 'W' : 'D') }, A = Pt(s0), B = Pt(s1); w.x1 = A.x; w.y1 = A.y; w.x2 = B.x; w.y2 = B.y; if (i) (k === 'wall' ? P.walls : P.draft).push(w);
        for (const o of ops) if (o.off - o.w / 2 >= s0 - 1e-6 && o.off + o.w / 2 <= s1 + 1e-6) P.openings.push({ ...o, wall: w.id, off: r3(o.off - s0) });
      });
    });
  } else if (e.k === 'circle') {
    const angs = circleCuts(e); if (angs.length === 1) return toast('A circle needs two cutting edges to trim');
    const ac = Math.atan2(p.y - e.cy, p.x - e.cx); let dp = Infinity, dn = Infinity; for (const a of angs) { const d1 = nang(a - ac), d2 = nang(ac - a); if (d1 > 1e-6) dp = Math.min(dp, d1); if (d2 > 1e-6) dn = Math.min(dn, d2) }
    edit('Trimmed.', () => { if (!angs.length) return removeRef(r); e.k = 'arc'; e.a0 = nang(ac + dp); e.a1 = nang(ac - dn) });
  } else {
    const sp = nang(e.a1 - e.a0), us = circleCuts(e).map(a => nang(a - e.a0)), uc = Math.min(nang(Math.atan2(p.y - e.cy, p.x - e.cx) - e.a0), sp), [lo, hi] = splitParams(us, uc, 0, sp), a0 = e.a0;
    edit('Trimmed.', () => { if (!isFinite(lo) && !isFinite(hi)) return removeRef(r); if (isFinite(lo) && isFinite(hi)) P.draft.push({ ...e, id: uid('D'), a0: a0 + hi }); if (isFinite(lo)) e.a1 = a0 + lo; else e.a0 = a0 + hi });
  }
}
function extendAt(p) {
  const r = pick(p, ['wall', 'line']); if (!r) return toast('Click near the end of a line or wall to extend it');
  const e = find(r), a = { x: e.x1, y: e.y1 }, b = { x: e.x2, y: e.y2 }, L = D(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, end2 = D(p.x - b.x, p.y - b.y) < D(p.x - a.x, p.y - a.y);
  const ts = cutsOn(a, b, e.id), c = end2 ? ts.filter(t => t > L + 1e-4) : ts.filter(t => t < -1e-4); if (!c.length) return toast('Nothing to extend to in that direction');
  const t = end2 ? Math.min(...c) : Math.max(...c), q = { x: r3(a.x + ux * t), y: r3(a.y + uy * t) };
  edit('Extended by ' + nf(end2 ? t - L : -t) + ' m.', () => { if (end2) { e.x2 = q.x; e.y2 = q.y } else { if (r.k === 'wall') for (const o of openingsOf(P, e.id)) o.off = r3(o.off - t); e.x1 = q.x; e.y1 = q.y } });
}
function fillet(r1, p1, r2, p2) {
  if (r1.id === r2.id) return toast('Pick two different lines or walls');
  const e1 = find(r1), e2 = find(r2), X = lineX({ x: e1.x1, y: e1.y1 }, { x: e1.x2, y: e1.y2 }, { x: e2.x1, y: e2.y1 }, { x: e2.x2, y: e2.y2 }); if (!X) return toast('Those are parallel, so they cannot meet');
  const rad = r1.k === 'wall' || r2.k === 'wall' ? 0 : dflt('fil', 0);
  const I = [[r1, e1, p1], [r2, e2, p2]].map(([r, e, p]) => { const a = { x: e.x1, y: e.y1 }, b = { x: e.x2, y: e.y2 }, L = D(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, tX = (X.x - a.x) * u.x + (X.y - a.y) * u.y, tc = (p.x - a.x) * u.x + (p.y - a.y) * u.y, ks = tc < tX; return { r, e, a, u, ks, dir: ks ? { x: -u.x, y: -u.y } : u, keep: ks ? tX : L - tX } });
  let T1 = X, T2 = X, arc = null;
  if (rad > 0) {
    const [i1, i2] = I, th = Math.acos(Math.max(-1, Math.min(1, i1.dir.x * i2.dir.x + i1.dir.y * i2.dir.y))); if (th < 1e-3 || th > Math.PI - 1e-3) return toast('Cannot round that corner');
    const d = rad / Math.tan(th / 2); if (d > i1.keep || d > i2.keep) return toast('That radius is too big for those lines');
    T1 = { x: X.x + i1.dir.x * d, y: X.y + i1.dir.y * d }; T2 = { x: X.x + i2.dir.x * d, y: X.y + i2.dir.y * d };
    const bx = i1.dir.x + i2.dir.x, by = i1.dir.y + i2.dir.y, bl = D(bx, by), h = rad / Math.sin(th / 2), C = { x: X.x + bx / bl * h, y: X.y + by / bl * h };
    let a1 = Math.atan2(T1.y - C.y, T1.x - C.x), a2 = Math.atan2(T2.y - C.y, T2.x - C.x); if (nang(a2 - a1) > Math.PI) [a1, a2] = [a2, a1];
    arc = { k: 'arc', cx: r3(C.x), cy: r3(C.y), r: rad, a0: a1, a1: a2 };
  }
  edit(rad > 0 ? 'Corner rounded.' : 'Corner joined.', () => {
    [[I[0], T1], [I[1], T2]].forEach(([i, T]) => { if (i.ks) { i.e.x2 = r3(T.x); i.e.y2 = r3(T.y) } else { if (i.r.k === 'wall') { const tn = (T.x - i.a.x) * i.u.x + (T.y - i.a.y) * i.u.y; for (const o of openingsOf(P, i.e.id)) o.off = r3(o.off - tn) } i.e.x1 = r3(T.x); i.e.y1 = r3(T.y) } });
    if (arc) P.draft.push({ id: uid('D'), lv: dlv(), layer: I[0].e.layer || P.curLayer, color: I[0].e.color, ...arc });
  });
}
function offsetMake(r, side, d) {
  const e = find(r), sgn = (a, b, p) => Math.sign(cross(b.x - a.x, b.y - a.y, p.x - a.x, p.y - a.y)) || 1;
  if (r.k === 'wall' || e.k === 'line') {
    const a = { x: e.x1, y: e.y1 }, b = { x: e.x2, y: e.y2 }, L = D(b.x - a.x, b.y - a.y), g = sgn(a, b, side), sx = -(b.y - a.y) / L * d * g, sy = (b.x - a.x) / L * d * g, n = { ...e, x1: r3(e.x1 + sx), y1: r3(e.y1 + sy), x2: r3(e.x2 + sx), y2: r3(e.y2 + sy) };
    return edit('Offset ' + nf(d) + ' m.', () => { if (r.k === 'wall') P.walls.push({ ...n, id: uid('W') }); else P.draft.push({ ...n, id: uid('D') }) });
  }
  if (e.k === 'circle' || e.k === 'arc') { const nr = e.r + (D(side.x - e.cx, side.y - e.cy) > e.r ? d : -d); if (nr <= 0) return toast('That offset is bigger than the radius'); return edit('Offset ' + nf(d) + ' m.', () => P.draft.push({ ...e, id: uid('D'), r: r3(nr) })) }
  if (e.k === 'pline' || e.k === 'hatch') {
    const cl = e.k === 'hatch' || e.closed, segs = segsOf('d', e); let nr = segs[0], nd = Infinity; for (const g of segs) { const dd = segDist(side, g.a, g.b); if (dd < nd) { nd = dd; nr = g } }
    const g0 = sgn(nr.a, nr.b, side), sh = segs.map(g => { const L = D(g.b.x - g.a.x, g.b.y - g.a.y) || 1, nx = -(g.b.y - g.a.y) / L * d * g0, ny = (g.b.x - g.a.x) / L * d * g0; return { a: { x: g.a.x + nx, y: g.a.y + ny }, b: { x: g.b.x + nx, y: g.b.y + ny } } });
    const m = sh.length, cn = (s1, s2) => { const X = lineX(s1.a, s1.b, s2.a, s2.b); return X ? [X.x, X.y] : [s2.a.x, s2.a.y] }, np = [];
    if (cl) for (let i = 0; i < m; i++) np.push(cn(sh[(i - 1 + m) % m], sh[i])); else { np.push([sh[0].a.x, sh[0].a.y]); for (let i = 1; i < m; i++) np.push(cn(sh[i - 1], sh[i])); np.push([sh[m - 1].b.x, sh[m - 1].b.y]) }
    return edit('Offset ' + nf(d) + ' m.', () => P.draft.push({ id: uid('D'), lv: e.lv, layer: e.layer, color: e.color, lt: e.lt, lw: e.lw, k: 'pline', closed: cl, pts: np.map(([x, y]) => [r3(x), r3(y)]) }));
  }
  toast('Offset works on walls, lines, polylines, circles and arcs');
}
function boundaryAt(p) {
  let best = null, ba = Infinity;
  for (const d of P.draft) if (visible(d)) {
    let pts = null; if (d.k === 'pline' && d.closed) pts = d.pts; else if (d.k === 'ellipse' || (d.k === 'spline' && d.closed)) pts = curvePts(d); else if (d.k === 'circle') pts = Array.from({ length: 48 }, (_, i) => [r3(d.cx + d.r * Math.cos(i / 48 * PI2)), r3(d.cy + d.r * Math.sin(i / 48 * PI2))]);
    if (pts && pts.length > 2 && inPoly(p, pts)) { const a = polyArea(pts); if (a < ba) { ba = a; best = pts } }
  }
  return best;
}
function arc3(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y)); if (Math.abs(d) < 1e-9) return null;
  const A = a.x * a.x + a.y * a.y, B = b.x * b.x + b.y * b.y, C = c.x * c.x + c.y * c.y, ux = (A * (b.y - c.y) + B * (c.y - a.y) + C * (a.y - b.y)) / d, uy = (A * (c.x - b.x) + B * (a.x - c.x) + C * (b.x - a.x)) / d;
  let a0 = Math.atan2(a.y - uy, a.x - ux), a1 = Math.atan2(c.y - uy, c.x - ux); if (!angIn(Math.atan2(b.y - uy, b.x - ux), a0, a1)) [a0, a1] = [a1, a0];
  return { cx: r3(ux), cy: r3(uy), r: r3(D(a.x - ux, a.y - uy)), a0, a1 };
}
const polyPts = (n, c, p) => { const r = D(p.x - c.x, p.y - c.y), a0 = Math.atan2(p.y - c.y, p.x - c.x); return Array.from({ length: n }, (_, i) => [r3(c.x + r * Math.cos(a0 + i * PI2 / n)), r3(c.y + r * Math.sin(a0 + i * PI2 / n))]) };
function ellPts(e, n = 64) { const c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0); return Array.from({ length: n }, (_, i) => { const t = i / n * PI2, x = e.rx * Math.cos(t), y = e.ry * Math.sin(t); return [e.cx + x * c - y * s, e.cy + x * s + y * c] }) }
function splPts(pts, closed, per = 12) {
  const n = pts.length; if (n < 3) return pts.map(p => [...p]); const out = [], Q = i => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < (closed ? n : n - 1); i++) { const p0 = Q(i - 1), p1 = Q(i), p2 = Q(i + 1), p3 = Q(i + 2); for (let j = 0; j < per; j++) { const t = j / per, t2 = t * t, t3 = t2 * t; out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3))) } }
  if (!closed) out.push([...pts[n - 1]]); return out;
}
const curvePts = d => d.k === 'ellipse' ? ellPts(d) : splPts(d.pts, d.closed);
let blockDepth = 0;
function blockItems(ins) {
  const B = P.blocks?.[ins.name]; if (!B || blockDepth > 6) return [];
  const sc = ins.sc || 1, mx = ins.mx || 1, c = Math.cos(ins.rot || 0), s = Math.sin(ins.rot || 0);
  const f = p => { const dx = (p.x - B.base.x) * sc * mx, dy = (p.y - B.base.y) * sc; return { x: ins.x + dx * c - dy * s, y: ins.y + dx * s + dy * c } };
  return B.items.map(it => { const n = JSON.parse(JSON.stringify(it)); n.lv = ins.lv; if (!n.layer || n.layer === '0') n.layer = ins.layer; if (ins.color && !n.color) n.color = ins.color; xf('d', n, f, mx < 0, sc, 0); return n });
}
const lum = c => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); if (!m) return 0; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255 };
const pcol = c => PLOT ? (PLOT.mono || lum(c) > 0.72 ? '#000000' : c) : c;
const rectPts = (a, b) => [[a.x, a.y], [b.x, a.y], [b.x, b.y], [a.x, b.y]].map(([x, y]) => [r3(x), r3(y)]);

/* ---------------- plan view ---------------- */
const cv = $('#plan'); let cx = cv.getContext('2d');
const U = () => PLOT ? PLOT.pxmm : 1;
const W2S = (x, y) => [x * cam.s + cam.ox, y * cam.s + cam.oy];
const S2W = (sx, sy) => ({ x: (sx - cam.ox) / cam.s, y: (sy - cam.oy) / cam.s });
function sizePlan() { const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); cv.width = r.width * d; cv.height = r.height * d; cx.setTransform(d, 0, 0, d, 0, 0); drawPlan() }
new ResizeObserver(sizePlan).observe($('#pPlan'));
function extents() {
  if (F.view) { const d = viewData(); return d && (d.bb ? d.bb : [d.u0 - 3.2, -d.z1 - 1.2, d.u1 + 6.4, -d.z0 + 2]) }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const add = b => { if (!b) return; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]) };
  for (const w of P.walls) if (w.lv === cur) add([Math.min(w.x1, w.x2) - w.t, Math.min(w.y1, w.y2) - w.t, Math.max(w.x1, w.x2) + w.t, Math.max(w.y1, w.y2) + w.t]); for (const c of P.columns) if (c.lv === cur) add(bboxOf({ k: 'col', id: c.id })); for (const d of P.draft) if (visible(d)) add(bboxOf({ k: 'd', id: d.id }));
  return isFinite(x0) ? [x0, y0, x1, y1] : null;
}
function fitPlan() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const d = F.view && viewData(); if (d?.bb && F.view.t === 'det') { const k = d.cards.find(c => F.detAt && c.mark.split(', ').includes(F.detAt)), b = k ? [k.x - 0.3, k.y - 0.3, k.x + k.w + 0.3, k.y + k.h + 0.3] : d.bb; cam.s = k ? Math.min((r.width - 30) / (b[2] - b[0]), (r.height - 70) / (b[3] - b[1])) : Math.max(Math.min(70, (r.width - 30) / (b[2] - b[0])), (r.height - 70) / (b[3] - b[1])); cam.ox = (r.width - (b[0] + b[2]) * cam.s) / 2; cam.oy = 52 - b[1] * cam.s; return drawPlan() } if (d && !d.bb) { cam.s = Math.max(0.02, Math.min(90, (r.width - 225) / (d.u1 - d.u0 + 5.5), (r.height - 130) / (d.z1 - d.z0 + 3))); cam.ox = 30 + (3.2 - d.u0) * cam.s; cam.oy = r.height / 2 + 18 + (d.z1 + d.z0) / 2 * cam.s; return drawPlan() }
  const ex = extents(), [x0, y0, x1, y1] = ex || [0, 0, 0, 0];
  if (!ex) { cam.s = 40; cam.ox = r.width / 2; cam.oy = r.height / 2; return drawPlan() }
  cam.s = Math.max(0.02, Math.min(200, Math.min((r.width - 80) / Math.max(x1 - x0, 1), (r.height - 110) / Math.max(y1 - y0, 1))));
  cam.ox = r.width / 2 - (x0 + x1) / 2 * cam.s; cam.oy = r.height / 2 + 18 - (y0 + y1) / 2 * cam.s; drawPlan();
}
function wallPoly(e) { const h = e.w.t / 2, nx = -e.uy * h, ny = e.ux * h; return [[e.ax + nx, e.ay + ny], [e.bx + nx, e.by + ny], [e.bx - nx, e.by - ny], [e.ax - nx, e.ay - ny]] }
function path(pts, open) { cx.beginPath(); pts.forEach((p, i) => { const [x, y] = W2S(p[0], p[1]); i ? cx.lineTo(x, y) : cx.moveTo(x, y) }); if (!open) cx.closePath() }

function drawPlan() {
  if (F.view) return drawView();
  const r = PLOT ? { width: PLOT.w, height: PLOT.h } : cv.getBoundingClientRect(), w = r.width, h = r.height; if (!w) return;
  cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(0, 0, w, h);
  if (!PLOT) {
  let step = cam.s > 60 ? 0.5 : cam.s > 15 ? 1 : cam.s > 4 ? 5 : 10; while (step * cam.s > 260) step /= step * cam.s > 2600 ? 10 : 5; while (step * cam.s < 14) step *= 10; const big = step * (step < 0.5 || step > 10 ? 5 : 5 / step), tl = S2W(0, 0), br = S2W(w, h), major = v => Math.abs(v / big - Math.round(v / big)) < 1e-4; cx.lineWidth = 1;
  for (let gx = Math.floor(tl.x / step) * step; gx <= br.x; gx += step) { const [sx] = W2S(gx, 0); cx.strokeStyle = major(gx) ? '#24324a' : '#162236'; cx.beginPath(); cx.moveTo(sx, 0); cx.lineTo(sx, h); cx.stroke() }
  for (let gy = Math.floor(tl.y / step) * step; gy <= br.y; gy += step) { const [, sy] = W2S(0, gy); cx.strokeStyle = major(gy) ? '#24324a' : '#162236'; cx.beginPath(); cx.moveTo(0, sy); cx.lineTo(w, sy); cx.stroke() }
  const [ox, oy] = W2S(0, 0); cx.strokeStyle = '#3b4d6b'; cx.beginPath(); cx.moveTo(ox - 10, oy); cx.lineTo(ox + 10, oy); cx.moveTo(ox, oy - 10); cx.lineTo(ox, oy + 10); cx.stroke();
  }
  if (!F.found) drawPave();
  drawUnder();
  const lvs = [...P.levels].sort((a, b) => a.elev - b.elev), li = lvs.findIndex(l => l.id === cur);
  if (li > 0 && !PLOT) { cx.fillStyle = '#1c2840'; for (const e of extendedWalls(P, lvs[li - 1].id)) { path(wallPoly(e)); cx.fill() } }
  const hv = (k, id) => !PLOT && hover && hover.k === k && hover.id === id;
  if (F.found) drawFootings();
  for (const d of P.draft) if (visible(d) && d.k === 'hatch') drawItem(d, isSel('d', d.id) ? '#fbbf24' : hv('d', d.id) ? '#cbd5e1' : null);
  // walls read as one continuous outline: every edge first, then the fill over the joints
  const EW = extendedWalls(P, cur), edge = PLOT ? '#000000' : '#e2e8f0', lwW = PLOT ? 0.5 * U() : Math.max(1, Math.min(2, cam.s * 0.03)), cols = P.columns.filter(c => c.lv === cur && stiffSeen(c)); cx.lineJoin = 'miter';
  for (const e of EW) { path(wallPoly(e)); cx.strokeStyle = edge; cx.lineWidth = lwW * 2; cx.stroke() }
  for (const e of EW) { path(wallPoly(e)); cx.fillStyle = PLOT ? '#9a9a9a' : e.w.type === 'b100' ? '#8b96a8' : '#a3aec0'; cx.fill() }
  for (const e of EW) { const isS = isSel('wall', e.w.id), isH = hv('wall', e.w.id); if (!isS && !isH) continue; path(wallPoly(e)); cx.fillStyle = isS ? '#b7791f' : '#64748b'; cx.fill(); if (isS) { cx.strokeStyle = '#fbbf24'; cx.lineWidth = 2; cx.stroke() } }
  const lit = F.lit && !F.found; if (!F.found) for (const q of P.fix) if (q.lv === cur && (!ABOVE.has(q.k) || lit)) drawFix(q, isSel('fix', q.id) ? '#fbbf24' : hv('fix', q.id) ? '#cbd5e1' : null);
  if (!F.found) for (const e of EW) for (const o of openingsOf(P, e.w.id)) drawOpening(e, o);
  for (const c of cols) { const [sx, sy] = W2S(c.x - c.s / 2, c.y - c.s / 2), isS = isSel('col', c.id); if (c.sh) { path(colPts(c)); cx.fillStyle = PLOT ? '#000000' : isS ? '#fbbf24' : '#fb7185'; cx.fill(); cx.strokeStyle = PLOT ? '#000000' : '#ffe4e6'; cx.lineWidth = U(); cx.stroke(); continue }
    cx.fillStyle = PLOT ? '#000000' : isS ? '#fbbf24' : '#a78bfa'; cx.fillRect(sx, sy, c.s * cam.s, c.s * cam.s); cx.strokeStyle = PLOT ? '#000000' : '#ede9fe'; cx.lineWidth = U(); cx.strokeRect(sx, sy, c.s * cam.s, c.s * cam.s) }
  if (!PLOT && !F.found) for (const e of EW) { const isS = isSel('wall', e.w.id); if (!(F.dims || isS) || e.L * cam.s <= 50) continue; const mx = (e.w.x1 + e.w.x2) / 2, my = (e.w.y1 + e.w.y2) / 2, [sx, sy] = W2S(mx - e.uy * (e.w.t / 2 + 0.35), my + e.ux * (e.w.t / 2 + 0.35));
    cx.save(); cx.translate(sx, sy); let a = Math.atan2(e.uy, e.ux); if (a > Math.PI / 2 || a < -Math.PI / 2) a += Math.PI; cx.rotate(a); cx.font = '11px "JetBrains Mono",monospace'; const t = nf(e.L, 2) + ' m', tw2 = cx.measureText(t).width; cx.fillStyle = '#0b111c'; cx.fillRect(-tw2 / 2 - 3, -7, tw2 + 6, 14);
    cx.fillStyle = isS ? '#fbbf24' : '#9fb3cf'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(t, 0, 0); cx.restore() }
  if (!F.found) drawCutMarks();
  for (const d of P.draft) if (visible(d) && d.k !== 'hatch') drawItem(d, isSel('d', d.id) ? '#fbbf24' : hv('d', d.id) ? '#ffffff' : null);
  if (F.found && F._labels) F._labels();
  if (PLOT) return;
  if ((tool === 'select' || st.step === 'pick') && S.length <= 40) for (const s of S) for (const g of gripsOf(s)) { const [sx, sy] = W2S(g.x, g.y); cx.fillStyle = '#0284c7'; cx.fillRect(sx - 5, sy - 5, 10, 10); cx.strokeStyle = '#fff'; cx.lineWidth = 1; cx.strokeRect(sx - 5, sy - 5, 10, 10) }
  drawPreview();
  if (box && box.b) { const [ax, ay] = W2S(box.a.x, box.a.y), [bx, by] = W2S(box.b.x, box.b.y), crossing = bx < ax;
    cx.fillStyle = crossing ? '#14532d' : '#0c4a6e'; cx.globalAlpha = 0.35; cx.fillRect(ax, ay, bx - ax, by - ay); cx.globalAlpha = 1;
    cx.strokeStyle = crossing ? '#4ade80' : '#38bdf8'; cx.lineWidth = 1.5; cx.setLineDash(crossing ? [6, 4] : []); cx.strokeRect(ax, ay, bx - ax, by - ay); cx.setLineDash([]) }
}
function drawFootings() {
  const FD = foundations(P), dash = PLOT ? [2 * U(), 1.2 * U()] : [6, 4], conc = PLOT ? '#000000' : '#94a3b8';
  const rect = (ax, ay, bx, by, ux, uy, hw) => { const nx = -uy * hw, ny = ux * hw; return [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]] };
  const lab = (x, y, t, a = 0) => { const [sx, sy] = W2S(x, y), hp = PLOT ? 2.2 * U() : 11; cx.save(); cx.translate(sx, sy); if (a > Math.PI / 2 || a < -Math.PI / 2) a += Math.PI; cx.rotate(a); cx.font = `600 ${hp}px Inter, sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillStyle = PLOT ? '#000' : '#fbbf24'; cx.fillText(t, 0, 0); cx.restore() };
  for (const t of FD.strips) { const pts = rect(t.ax, t.ay, t.bx, t.by, t.ux, t.uy, t.fw / 2); if (!PLOT) { cx.fillStyle = '#1e293b'; path(pts); cx.fill() } drawFill(pts, 'dots', 0.6, conc); cx.setLineDash(dash); cx.strokeStyle = isSel('wall', t.w.id) ? '#fbbf24' : PLOT ? '#000' : '#cbd5e1'; cx.lineWidth = PLOT ? 0.35 * U() : 1.2; path(pts); cx.stroke(); cx.setLineDash([]) }
  for (const a of P.pave) if (a.kind === 'beam' && a.ground && a.lv === cur) { cx.setLineDash(dash); cx.strokeStyle = isSel('pave', a.id) ? '#fbbf24' : PLOT ? '#000' : '#38bdf8'; cx.lineWidth = PLOT ? 0.35 * U() : 1.5; path(beamPts(a)); cx.stroke(); cx.setLineDash([]) }
  for (const p of FD.pads) { const h = p.pw / 2, pts = [[p.c.x - h, p.c.y - h], [p.c.x + h, p.c.y - h], [p.c.x + h, p.c.y + h], [p.c.x - h, p.c.y + h]]; if (!PLOT) { cx.fillStyle = '#1e293b'; path(pts); cx.fill() } drawFill(pts, 'dots', 0.6, conc); cx.setLineDash(dash); cx.strokeStyle = isSel('col', p.c.id) ? '#fbbf24' : PLOT ? '#000' : '#cbd5e1'; cx.lineWidth = PLOT ? 0.35 * U() : 1.2; path(pts); cx.stroke(); cx.setLineDash([]) }
  F._labels = () => { for (const t of FD.strips) if (D(t.bx - t.ax, t.by - t.ay) * cam.s > 70) { const o = t.fw / 2 + 0.25; lab((t.ax + t.bx) / 2 - t.uy * o, (t.ay + t.by) / 2 + t.ux * o, t.mark, Math.atan2(t.uy, t.ux)) } for (const p of FD.pads) lab(p.c.x + p.pw / 2 + 0.3, p.c.y - p.pw / 2 - 0.2, p.mark) };
}
const swingG = (e, o) => { const s = o.sw === -1 ? -1 : 1, end = o.hs === 'b', w = e.w, h = w.t / 2, at = o.off + (end ? o.w / 2 : -o.w / 2), hx = w.x1 + e.ux * at - e.uy * h * s, hy = w.y1 + e.uy * at + e.ux * h * s; return { hx, hy, lx: -e.uy * s, ly: e.ux * s, cx: end ? -e.ux : e.ux, cy: end ? -e.uy : e.uy, s, end } };
// fittings: toilets, basins, counters and the like
const FIXN = { wc: 'Toilet', basin: 'Basin', counter: 'Counter', trough: 'Wash trough', urinal: 'Urinal', fridge: 'Freezer', board: 'White board', table: 'Table', step: 'Door step', shower: 'Shower', fan: 'Ceiling fan', light: 'Light panel', lamp: 'Ceiling light', chair: 'Chair', range: 'Cooker', tray: 'Slop or mop sink', pin: 'Pin board', fire: 'Fire extinguisher', cupb: 'Wall cupboard', shelf: 'Shelves', socket: 'Double socket', switch: 'Light switch' };
const ABOVE = new Set(['fan', 'light', 'lamp']); // fixed to the ceiling: shown on the lighting plan, not the floor plan
// a point in a fitting's own terms: a along the wall (left to right as you face it), o out from the wall
const fixAt = (q, a, o) => { const [ux, uy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][q.r]; return [q.x + ux * (o - q.d / 2) - uy * a, q.y + uy * (o - q.d / 2) + ux * a] };
const fixAl = (q, v) => q.r === 1 || q.r === 2 ? -v : v; // distances along were measured in x or y
const fixPts = q => [[-q.w / 2, 0], [q.w / 2, 0], [q.w / 2, q.d], [-q.w / 2, q.d]].map(([a, o]) => fixAt(q, a, o));
function drawFix(q, over) { const col = over || (PLOT ? '#000000' : q.k === 'step' ? '#94a3b8' : '#7c9cc4'), P4 = (a0, a1, o0, o1) => { path([fixAt(q, a0, o0), fixAt(q, a1, o0), fixAt(q, a1, o1), fixAt(q, a0, o1)]); cx.stroke() }, oval = (a, o, ra, ro) => { path(Array.from({ length: 24 }, (_, i) => fixAt(q, a + Math.cos(i / 24 * PI2) * ra, o + Math.sin(i / 24 * PI2) * ro))); cx.stroke() }; cx.strokeStyle = col; cx.lineWidth = PLOT ? 0.18 * U() : over ? 2 : 1; const w = q.w / 2;
  if (q.k === 'fan') { const n = q.blades || 5, R = q.w / 2; cx.strokeStyle = over || (PLOT ? '#000000' : '#f472b6'); oval(0, q.d / 2, 0.13, 0.13); oval(0, q.d / 2, 0.06, 0.06); for (let i = 0; i < n; i++) { const t = (q.a || 0) + i * PI2 / n, c = Math.cos(t), z = Math.sin(t), pt = (r, k) => [q.x + c * r - z * k, q.y + z * r + c * k]; path([pt(0.17, -0.05), pt(R, -0.075), pt(R, 0.075), pt(0.17, 0.05)]); cx.stroke() } return }
  if (q.k === 'light') { cx.strokeStyle = over || (PLOT ? '#000000' : '#fde047'); P4(-w, w, 0, q.d); cx.beginPath(); for (const [a, b] of [[-w, w], [w, -w]]) { cx.moveTo(...W2S(...fixAt(q, a, 0))); cx.lineTo(...W2S(...fixAt(q, b, q.d))) } cx.stroke(); return }
  if (q.k === 'lamp') { cx.strokeStyle = over || (PLOT ? '#000000' : '#fde047'); oval(0, q.d / 2, 0.12, 0.12); cx.beginPath(); for (const [a, b, c, d] of [[-0.2, 0, 0.2, 0], [0, -0.2, 0, 0.2]]) { cx.moveTo(...W2S(q.x + a, q.y + b)); cx.lineTo(...W2S(q.x + c, q.y + d)) } cx.stroke(); return }
  if (q.k === 'shower') { P4(-w, w, 0, q.d); P4(-w + 0.06, w - 0.06, 0.06, q.d - 0.06); oval(0, q.d / 2, 0.05, 0.05); cx.beginPath(); for (const [a, b] of [[-w + 0.06, w - 0.06], [w - 0.06, -w + 0.06]]) { cx.moveTo(...W2S(...fixAt(q, a, 0.06))); cx.lineTo(...W2S(...fixAt(q, b, q.d - 0.06))) } cx.stroke(); return }
  if (q.k === 'wc') { P4(-w, w, 0, q.d * 0.28); oval(0, q.d * 0.66, w * 0.72, q.d * 0.33); return } P4(-w, w, 0, q.d);
  for (const v of q.n || []) { const a = fixAl(q, v), r = Math.min(0.19, q.w / 2 - 0.05); P4(a - r, a + r, q.d * 0.2, q.d * 0.85); oval(a, q.d * 0.55, 0.025, 0.025) } if (q.hob != null) for (const i of [-1, 1]) for (const j of [-1, 1]) oval(fixAl(q, q.hob) + i * 0.15, q.d / 2 + j * 0.13, 0.07, 0.07); if (q.k === 'trough') P4(-w + 0.06, w - 0.06, 0.08, q.d - 0.08); if (q.k === 'fridge') { const A = fixAt(q, -w, 0), B = fixAt(q, w, q.d); cx.beginPath(); cx.moveTo(...W2S(...A)); cx.lineTo(...W2S(...B)); cx.stroke() } }
function drawOpening(e, o, ghost) {
  const w = e.w, ux = e.ux, uy = e.uy, a = o.off - o.w / 2, b = o.off + o.w / 2, h = w.t / 2, nx = -uy, ny = ux, Q = (s, k) => W2S(w.x1 + ux * s + nx * h * k, w.y1 + uy * s + ny * h * k), L = (p, q) => { cx.beginPath(); cx.moveTo(...p); cx.lineTo(...q); cx.stroke() };
  const isS = isSel('open', o.id), g = 0.02 / h + 1, px = PLOT ? 0.25 * U() : 1, main = PLOT ? '#000000' : ghost || isS ? '#fbbf24' : o.kind === 'door' ? '#fb923c' : '#38bdf8';
  cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.beginPath(); [[a, g], [b, g], [b, -g], [a, -g]].forEach((q, i) => i ? cx.lineTo(...Q(...q)) : cx.moveTo(...Q(...q))); cx.closePath(); const back = cx.lineWidth; cx.fill(); cx.lineWidth = (PLOT ? 0.5 * U() : Math.max(1, Math.min(2, cam.s * 0.03))) * 1; cx.strokeStyle = cx.fillStyle; cx.stroke();
  cx.strokeStyle = PLOT ? '#000000' : '#e2e8f0'; cx.lineWidth = PLOT ? 0.5 * U() : 1.2; L(Q(a, 1), Q(a, -1)); L(Q(b, 1), Q(b, -1));
  cx.strokeStyle = main; cx.lineWidth = isS ? 2 : px * 1.1;
  if (o.kind === 'window') { L(Q(a, 1), Q(b, 1)); L(Q(a, -1), Q(b, -1)); if (w.t * cam.s > 5) { L(Q(a, 0), Q(b, 0)); if (cam.s > 30) { const n = Math.max(2, Math.round(o.w / 0.61)); for (let i = 1; i < n; i++) L(Q(a + o.w * i / n, 0.3), Q(a + o.w * i / n, -0.3)) } } }
  else if (o.bi) { const k = (b - a) * 0.56 / h, s = o.sw === -1 ? -1 : 1; L(Q(a, 0), Q(a + (b - a) / 3.4, s * k)); L(Q(a + (b - a) / 3.4, s * k), Q(a + (b - a) / 1.7, 0)) }
  else if (o.roll) { cx.setLineDash(PLOT ? [1.6 * U(), 1 * U()] : [6, 4]); L(Q(a, 0), Q(b, 0)); cx.setLineDash([]); const k = (o.sw === -1 ? -1 : 1), y = k * (1 + 0.3 / h); L(Q(a, k), Q(a, y)); L(Q(a, y), Q(b, y)); L(Q(b, y), Q(b, k)) }
  else { const n = o.w > 1.5 ? 2 : 1; for (let i = 0; i < n; i++) { const G = swingG(e, n === 2 ? { ...o, w: o.w / 2, off: o.off + (i ? 1 : -1) * o.w / 4, hs: i ? 'b' : 'a' } : o), r = n === 2 ? o.w / 2 : o.w, [hx, hy] = W2S(G.hx, G.hy), t = Math.min(0.045, r * 0.1);
      cx.beginPath(); [[0, 0], [0, r], [t, r], [t, 0]].forEach(([c, l], k) => { const q = W2S(G.hx + G.cx * c + G.lx * l, G.hy + G.cy * c + G.ly * l); k ? cx.lineTo(...q) : cx.moveTo(...q) }); cx.closePath(); if (!PLOT) { cx.fillStyle = main; cx.fill() } cx.stroke();
      const a0 = Math.atan2(G.cy, G.cx), a1 = Math.atan2(G.ly, G.lx); cx.globalAlpha = PLOT ? 1 : 0.75; cx.lineWidth = isS ? 1.5 : px * 0.8; cx.beginPath(); cx.arc(hx, hy, r * cam.s, a0, a1, G.cx * G.ly - G.cy * G.lx < 0); cx.stroke(); cx.globalAlpha = 1; cx.lineWidth = isS ? 2 : px * 1.1 } }
}
function drawItem(d, over) {
  const col = over || pcol(colOf(d)); cx.strokeStyle = col; cx.fillStyle = col; cx.lineWidth = PLOT ? Math.max(0.5, (d.lw || 0.25) * PLOT.pxmm) : Math.max(1, (d.lw || 0.25) / 0.25) * (over === '#fbbf24' ? 1.5 : 1);
  const lt = LTYPES[d.lt || 'cont']?.[1]; cx.setLineDash(lt && d.k !== 'text' && d.k !== 'dim' ? lt.map(v => Math.max(2, v * cam.s)) : []);
  const L = (a, b) => { const [p, q] = W2S(a.x, a.y), [r, s] = W2S(b.x, b.y); cx.moveTo(p, q); cx.lineTo(r, s) };
  switch (d.k) {
    case 'line': cx.beginPath(); L({ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }); cx.stroke(); break;
    case 'pline': if (d.fill && d.closed) { drawFill(d.pts, d.fill, d.fsc, fillCol(d)); cx.strokeStyle = col; } path(d.pts, !d.closed); cx.stroke(); break;
    case 'circle': case 'arc': { if (d.fill && d.k === 'circle') { drawFill(fillPts(d), d.fill, d.fsc, fillCol(d)); cx.strokeStyle = col } const [sx, sy] = W2S(d.cx, d.cy); cx.beginPath(); if (d.k === 'circle') cx.arc(sx, sy, d.r * cam.s, 0, PI2); else cx.arc(sx, sy, d.r * cam.s, d.a0, d.a0 + nang(d.a1 - d.a0)); cx.stroke(); break }
    case 'text': { const hp = d.h * cam.s; if (hp < 2) break; const [sx, sy] = W2S(d.x, d.y); cx.save(); cx.translate(sx, sy); cx.rotate(d.rot || 0); cx.font = `${hp}px Inter, sans-serif`; cx.textAlign = 'left'; cx.textBaseline = 'alphabetic'; cx.fillText(d.s, 0, 0); cx.restore(); break }
    case 'dim': drawDim(d); break;
    case 'hatch': drawHatch(d, col, !!over); break;
    case 'ellipse': case 'spline': { const q = curvePts(d); if (d.fill && FILLABLE(d)) { drawFill(q, d.fill, d.fsc, fillCol(d)); cx.strokeStyle = col } path(q, d.k === 'spline' && !d.closed); cx.stroke(); break }
    case 'insert': { blockDepth++; try { for (const it of blockItems(d)) drawItem(it, over) } finally { blockDepth-- } break }
  }
  cx.setLineDash([]);
}
function drawDim(d) {
  const g = dimG(d), [Ax, Ay] = W2S(g.A.x, g.A.y), [Bx, By] = W2S(g.B.x, g.B.y), [ax, ay] = W2S(g.a.x, g.a.y), [bx, by] = W2S(g.b.x, g.b.y);
  const ext = (px, py, qx, qy) => { const L = D(qx - px, qy - py); if (L < 4) return; const ux = (qx - px) / L, uy = (qy - py) / L; const u = PLOT ? U() : 1, g0 = PLOT ? 1 : 3, g1 = PLOT ? 2 : 5; cx.moveTo(px + ux * g0 * u, py + uy * g0 * u); cx.lineTo(qx + ux * g1 * u, qy + uy * g1 * u) };
  cx.lineWidth = PLOT ? 0.18 * U() : 1; cx.beginPath(); ext(ax, ay, Ax, Ay); ext(bx, by, Bx, By); cx.moveTo(Ax, Ay); cx.lineTo(Bx, By); cx.stroke();
  const L = D(Bx - Ax, By - Ay) || 1, ux = (Bx - Ax) / L, uy = (By - Ay) / L, tk = PLOT ? 1.1 * U() : 4.2, tx = (ux - uy) * tk, ty = (ux + uy) * tk;
  cx.lineWidth = PLOT ? 0.5 * U() : 2; cx.beginPath(); for (const [X, Y] of [[Ax, Ay], [Bx, By]]) { cx.moveTo(X - tx, Y - ty); cx.lineTo(X + tx, Y + ty) } cx.stroke();
  const hp = d.h * cam.s; if (hp < 4) return;
  cx.save(); cx.translate((Ax + Bx) / 2, (Ay + By) / 2); let a = Math.atan2(uy, ux); if (a > Math.PI / 2 || a <= -Math.PI / 2) a += Math.PI; cx.rotate(a);
  cx.font = `${hp}px Inter, sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'bottom'; cx.fillText(dimText(g), 0, -(PLOT ? 0.7 * U() : 2)); cx.restore();
}
function drawHatch(d, col, hl) { drawFill(d.pts, d.pat, d.sc, col); if (hl) { path(d.pts); cx.strokeStyle = '#fbbf24'; cx.lineWidth = 2; cx.stroke() } }
function fillPts(d) { return d.k === 'circle' ? Array.from({ length: 48 }, (_, i) => [d.cx + d.r * Math.cos(i / 48 * PI2), d.cy + d.r * Math.sin(i / 48 * PI2)]) : d.k === 'pline' || d.k === 'hatch' ? d.pts : curvePts(d) }
function fillCol(d) { if (d.fc) return pcol(d.fc); if (d.fill === 'solid') return PLOT ? (PLOT.mono ? '#c8c8c8' : '#94a3b8') : '#475569'; return PLOT ? '#000000' : pcol(colOf(d)) }
function drawFill(pts, pat, sc, col) {
  if (!pts || pts.length < 3) return;
  cx.save(); path(pts);
  if (pat === 'solid') { cx.fillStyle = col; cx.fill(); cx.restore(); return }
  cx.clip(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  const sp = 0.2 * (sc || 1), k = PLOT ? U() * 0.35 : 1; cx.strokeStyle = col; cx.fillStyle = col; cx.lineWidth = PLOT ? 0.13 * U() : 1; cx.setLineDash([]);
  if (sp * cam.s < 3) { cx.globalAlpha = 0.3; cx.fill(); cx.restore(); return }
  if ((x1 - x0) * (y1 - y0) / (sp * sp) > 60000) { cx.globalAlpha = 0.3; cx.fill(); cx.restore(); return }
  const L = (ax, ay, bx, by) => { const [p, q] = W2S(ax, ay), [r, s] = W2S(bx, by); cx.moveTo(p, q); cx.lineTo(r, s) };
  const rnd = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v) };
  cx.beginPath();
  if (pat === 'ansi31' || pat === 'cross' || pat === 'steel') for (let c = x0 + y0; c <= x1 + y1; c += sp * (pat === 'steel' ? 2 : 1.4142)) { L(x0, c - x0, x1, c - x1); if (pat === 'steel') L(x0, c + sp * 0.4 - x0, x1, c + sp * 0.4 - x1) }
  if (pat === 'cross') for (let c = x0 - y1; c <= x1 - y0; c += sp * 1.4142) L(x0, x0 - c, x1, x1 - c);
  if (pat === 'brick') { let row = 0; for (let y = y0; y <= y1; y += sp, row++) { L(x0, y, x1, y); for (let x = x0 + (row % 2) * sp; x <= x1; x += sp * 2) L(x, y, x, y + sp) } }
  if (pat === 'wood') { const g = sp * 0.45; for (let y = y0; y <= y1 + g; y += g) { let first = true; for (let x = x0; x <= x1 + g; x += g * 0.5) { const yy = y + Math.sin(x / sp * 2.2 + y * 3) * g * 0.28; const [p, q] = W2S(x, yy); first ? cx.moveTo(p, q) : cx.lineTo(p, q); first = false } } }
  if (pat === 'earth') { const c = sp * 1.2; for (let i = 0, y = y0; y <= y1; y += c, i++) for (let j = 0, x = x0; x <= x1; x += c, j++) for (let n = 1; n <= 3; n++) { const o = c * n / 4; (i + j) % 2 ? L(x + c * 0.15, y + o, x + c * 0.85, y + o) : L(x + o, y + c * 0.15, x + o, y + c * 0.85) } }
  if (pat === 'insul') { const hgt = sp * 1.5; for (let y = y0; y <= y1; y += hgt) { let up = 0; const [p, q] = W2S(x0, y); cx.moveTo(p, q); for (let x = x0; x <= x1 + sp; x += sp * 0.5) { up = 1 - up; const [a, b] = W2S(x, y + up * hgt); cx.lineTo(a, b) } } }
  cx.stroke();
  if (pat === 'dots') { let row = 0; for (let y = y0; y <= y1; y += sp * 0.8, row++) for (let x = x0 + (row % 3) * sp * 0.33; x <= x1; x += sp) { const [p, q] = W2S(x, y); cx.fillRect(p - k, q - k, 2 * k, 2 * k); if ((row + Math.round(x / sp)) % 4 === 0) { cx.beginPath(); cx.moveTo(p + 4 * k, q - 3 * k); cx.lineTo(p + 8 * k, q + 3 * k); cx.lineTo(p + k, q + 3 * k); cx.closePath(); cx.stroke() } } }
  if (pat === 'sand') { const g = sp * 0.35; for (let y = y0; y <= y1; y += g) for (let x = x0; x <= x1; x += g) { const [p, q] = W2S(x + rnd(x, y) * g, y + rnd(y, x) * g); cx.fillRect(p - k * 0.6, q - k * 0.6, 1.2 * k, 1.2 * k) } }
  if (pat === 'gravel') { const g = sp * 0.7; for (let y = y0; y <= y1; y += g) for (let x = x0; x <= x1; x += g) { const [p, q] = W2S(x + rnd(x, y) * g * 0.6, y + rnd(y, x) * g * 0.6); cx.beginPath(); cx.ellipse(p, q, (0.18 + rnd(x + 1, y) * 0.12) * sp * cam.s, (0.12 + rnd(x, y + 1) * 0.08) * sp * cam.s, rnd(x, x) * 3, 0, PI2); cx.stroke() } }
  cx.restore();
}
function ghost(f, o) {
  if (S.length > 200) return;
  for (const s of S) {
    const e = find(s); if (!e || s.k === 'open') continue; const c = JSON.parse(JSON.stringify(e));
    if (s.k === 'wall') { const q1 = f({ x: c.x1, y: c.y1 }), q2 = f({ x: c.x2, y: c.y2 }); cx.strokeStyle = '#38bdf8'; cx.lineWidth = Math.max(2, c.t * cam.s * (o.k || 1)); cx.globalAlpha = 0.6; cx.beginPath(); const [a, b] = W2S(q1.x, q1.y), [g, h] = W2S(q2.x, q2.y); cx.moveTo(a, b); cx.lineTo(g, h); cx.stroke(); cx.globalAlpha = 1; continue }
    if (s.k === 'col' && !c.sh) { const q = f(c); const [a, b] = W2S(q.x - c.s / 2, q.y - c.s / 2); cx.strokeStyle = '#38bdf8'; cx.strokeRect(a, b, c.s * cam.s, c.s * cam.s); continue }
    xfPure(c, f, o); drawItem(c, '#38bdf8');
  }
}
function xfPure(c, f, o) { xf('d', c, f, o.flip, o.k ?? 1, o.ang || 0) }
const NOSNAP = ['trim', 'extend', 'fillet', 'offset', 'match', 'door', 'window'];
function lbl(x, y, t) { cx.font = '600 12px "JetBrains Mono",monospace'; const m = cx.measureText(t).width; cx.fillStyle = '#0284c7'; cx.fillRect(x + 10, y - 22, m + 12, 20); cx.fillStyle = '#fff'; cx.textAlign = 'left'; cx.textBaseline = 'alphabetic'; cx.fillText(t, x + 16, y - 8) }
function rubber(a, p, w) { const [x1, y1] = W2S(a.x, a.y), [x2, y2] = W2S(p.x, p.y); cx.strokeStyle = '#38bdf8'; cx.lineWidth = w || 1.5; cx.beginPath(); cx.moveTo(x1, y1); cx.lineTo(x2, y2); cx.stroke(); cx.lineWidth = 1 }
function drawPreview() {
  const p = snapPt || cursor;
  T[tool]?.preview?.(p);
  if (hover?.k === 'place') drawOpening(hover.e, hover.o, true);
  if (snapPt && snapPt.kind !== 'grid' && tool !== 'select') {
    const [sx, sy] = W2S(snapPt.x, snapPt.y), k = snapPt.kind; cx.strokeStyle = { end: '#34d399', mid: '#fbbf24', int: '#f87171', cen: '#e879f9', quad: '#e879f9', perp: '#22d3ee', node: '#f8fafc', polar: '#38bdf8' }[k] || '#38bdf8'; cx.lineWidth = 2; cx.beginPath();
    if (k === 'end' || k === 'node') cx.rect(sx - 6, sy - 6, 12, 12);
    else if (k === 'mid') { cx.moveTo(sx, sy - 7); cx.lineTo(sx + 7, sy + 5); cx.lineTo(sx - 7, sy + 5); cx.closePath() }
    else if (k === 'int') { cx.moveTo(sx - 6, sy - 6); cx.lineTo(sx + 6, sy + 6); cx.moveTo(sx + 6, sy - 6); cx.lineTo(sx - 6, sy + 6) }
    else if (k === 'cen') cx.arc(sx, sy, 6, 0, PI2);
    else if (k === 'quad') { cx.moveTo(sx, sy - 7); cx.lineTo(sx + 7, sy); cx.lineTo(sx, sy + 7); cx.lineTo(sx - 7, sy); cx.closePath() }
    else if (k === 'perp') { cx.moveTo(sx - 6, sy + 6); cx.lineTo(sx + 6, sy + 6); cx.moveTo(sx, sy + 6); cx.lineTo(sx, sy - 6) }
    else if (k === 'polar') { cx.setLineDash([4, 4]); const a = T[tool]?.anchor?.(); if (a) { const [ax, ay] = W2S(a.x, a.y), L = 4000, ux = sx - ax, uy = sy - ay, l = D(ux, uy) || 1; cx.moveTo(ax, ay); cx.lineTo(ax + ux / l * L, ay + uy / l * L) } }
    cx.stroke(); cx.setLineDash([]);
    const name = { end: 'Endpoint', mid: 'Midpoint', int: 'Intersection', cen: 'Centre', quad: 'Quadrant', perp: 'Perpendicular', node: 'Insertion', polar: 'Polar ' + Math.round(nang(-Math.atan2(snapPt.y - (T[tool]?.anchor?.()?.y ?? 0), snapPt.x - (T[tool]?.anchor?.()?.x ?? 0))) * 180 / Math.PI) + '°' }[k];
    if (name) { cx.font = '600 10px Inter, sans-serif'; const m = cx.measureText(name).width; cx.fillStyle = '#0a0f1a'; cx.fillRect(sx + 9, sy + 8, m + 8, 15); cx.fillStyle = '#e2e8f0'; cx.textAlign = 'left'; cx.textBaseline = 'alphabetic'; cx.fillText(name, sx + 13, sy + 19) }
  }
}

/* ---------------- snapping & picking ---------------- */
function snap(raw, anchor) {
  const tol = (lastPtr === 'touch' ? 20 : 12) / cam.s; let best = null, bd = tol;
  const c = (x, y, kind) => { const d = D(raw.x - x, raw.y - y); if (d < bd) { bd = d; best = { x, y, kind } } };
  if (F.osnap) {
    const segs = levelSegs(), circs = levelCircs();
    for (const s of segs) { if (s.end) { c(s.a.x, s.a.y, 'end'); c(s.b.x, s.b.y, 'end') } if (s.mid) c((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2, 'mid') }
    for (const k of circs) { c(k.cx, k.cy, 'cen'); if (k.a0 == null) for (let i = 0; i < 4; i++) { const q = pa(k, i * Math.PI / 2); c(q.x, q.y, 'quad') } else { const p0 = pa(k, k.a0), p1 = pa(k, k.a1), pm = pa(k, k.a0 + nang(k.a1 - k.a0) / 2); c(p0.x, p0.y, 'end'); c(p1.x, p1.y, 'end'); c(pm.x, pm.y, 'mid') } }
    for (const cl of P.columns) if (cl.lv === cur) c(cl.x, cl.y, 'end');
    for (const d of P.draft) if (visible(d) && d.k === 'text') c(d.x, d.y, 'node');
    for (const d of P.draft) if (visible(d)) { if (d.k === 'ellipse') { c(d.cx, d.cy, 'cen'); const co = Math.cos(d.rot || 0), si = Math.sin(d.rot || 0); for (const [u, v] of [[d.rx, 0], [-d.rx, 0], [0, d.ry], [0, -d.ry]]) c(d.cx + u * co - v * si, d.cy + u * si + v * co, 'quad') } else if (d.k === 'spline') { for (const q of d.pts) c(q[0], q[1], 'node'); c(d.pts[0][0], d.pts[0][1], 'end'); c(d.pts.at(-1)[0], d.pts.at(-1)[1], 'end') } else if (d.k === 'insert') c(d.x, d.y, 'node') }
    for (const d of P.draft) if (visible(d) && d.k === 'dim') { const g = dimG(d); c(g.A.x, g.A.y, 'end'); c(g.B.x, g.B.y, 'end') }
    if (!best) {
      const near = segs.filter(s => segDist(raw, s.a, s.b) < tol);
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) { const r = lineX(near[i].a, near[i].b, near[j].a, near[j].b); if (r && r.t >= -1e-6 && r.t <= 1 + 1e-6 && r.u >= -1e-6 && r.u <= 1 + 1e-6) c(r.x, r.y, 'int') }
        for (const k of circs) for (const t of lineCirc(near[i].a, near[i].b, k)) if (t >= 0 && t <= 1) { const x = near[i].a.x + (near[i].b.x - near[i].a.x) * t, y = near[i].a.y + (near[i].b.y - near[i].a.y) * t; if (k.a0 == null || angIn(Math.atan2(y - k.cy, x - k.cx), k.a0, k.a1)) c(x, y, 'int') }
      }
      if (!best && anchor) for (const s of near) { const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, L2 = dx * dx + dy * dy; if (!L2) continue; const t = ((anchor.x - s.a.x) * dx + (anchor.y - s.a.y) * dy) / L2; if (t >= 0 && t <= 1) c(s.a.x + dx * t, s.a.y + dy * t, 'perp') }
    }
    if (best) return best;
  }
  let p = { x: raw.x, y: raw.y, kind: 'grid' };
  if (anchor && !F.ortho && F.polar) { const dx = p.x - anchor.x, dy = p.y - anchor.y, L = D(dx, dy), a = Math.atan2(dy, dx), an = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
    if (L > 0 && Math.abs(a - an) < 0.06) { let l = L * Math.cos(a - an); if (F.snap) { const g = gridG(); l = Math.round(l / g) * g } return { x: anchor.x + Math.cos(an) * l, y: anchor.y + Math.sin(an) * l, kind: 'polar' } } }
  if (F.ortho && anchor) { if (Math.abs(p.x - anchor.x) > Math.abs(p.y - anchor.y)) p.y = anchor.y; else p.x = anchor.x }
  if (F.snap) { const g = gridG(); if (!(F.ortho && anchor) || p.y !== anchor.y) p.y = Math.round(p.y / g) * g; if (!(F.ortho && anchor) || p.x !== anchor.x) p.x = Math.round(p.x / g) * g }
  return p;
}
// the closer in you are, the finer the points snap: 50 mm, then 10, then 1
function gridG() { return cam.s > 3000 ? 0.001 : cam.s > 400 ? 0.01 : 0.05 }
function nearestWall(p, maxD) { let best = null, bd = maxD;
  for (const w of P.walls.filter(w => w.lv === cur)) { const L = wallLen(w); if (L < 0.01) continue; const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, t = (p.x - w.x1) * ux + (p.y - w.y1) * uy;
    if (t < 0 || t > L) continue; const d = Math.abs(-(p.x - w.x1) * uy + (p.y - w.y1) * ux); if (d < bd) { bd = d; best = { w, t, L } } }
  return best }
function pick(p, only) {
  if (F.view) return null;
  const tol = (lastPtr === 'touch' ? 14 : 7) / cam.s, ok = k => !only || only.includes(k);
  if (ok('open')) for (const o of P.openings) { const w = P.walls.find(x => x.id === o.wall); if (!w || w.lv !== cur) continue; const L = wallLen(w), ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, t = (p.x - w.x1) * ux + (p.y - w.y1) * uy, d = Math.abs(-(p.x - w.x1) * uy + (p.y - w.y1) * ux);
    if (Math.abs(t - o.off) <= o.w / 2 && d <= w.t / 2 + tol) return { k: 'open', id: o.id } }
  if (ok('col')) for (const c of P.columns.filter(c => c.lv === cur && stiffSeen(c))) { if (c.sh) { const b = bboxOf({ k: 'col', id: c.id }); if (p.x > b[0] - tol && p.x < b[2] + tol && p.y > b[1] - tol && p.y < b[3] + tol) return { k: 'col', id: c.id }; continue } const h = F.found ? Math.max(c.s, c.pw ?? foundSet(P).pw) / 2 : c.s / 2; if (Math.abs(p.x - c.x) <= h + tol && Math.abs(p.y - c.y) <= h + tol) return { k: 'col', id: c.id } }
  let best = null, bd = tol;
  for (const d of P.draft) if (editable(d) && ok(d.k)) { const dd = distItem(d, p); if (dd < bd) { bd = dd; best = { k: 'd', id: d.id } } }
  if (!best && ok('pave') && F.found) { const g = P.pave.find(a => a.kind === 'beam' && a.ground && a.lv === cur && segDist(p, { x: a.pts[0][0], y: a.pts[0][1] }, { x: a.pts[1][0], y: a.pts[1][1] }) < Math.max(tol, a.w / 2)); if (g) best = { k: 'pave', id: g.id } }
  if (!best && ok('fix') && !F.found) { const q = P.fix.find(q => q.lv === cur && ABOVE.has(q.k) === !!F.lit && inPoly(p, fixPts(q))); if (q) best = { k: 'fix', id: q.id } }
  if (!best && ok('pave') && !F.found) { const on = P.pave.filter(a => a.lv === cur && a.kind !== 'roof' && a.kind !== 'rail' && a.kind !== 'beam' && a.kind !== 'rwall' && a.kind !== 'parts' && !a.cover), rl = P.pave.find(a => a.lv === cur && (a.kind === 'beam' ? !a.ground && segDist(p, { x: a.pts[0][0], y: a.pts[0][1] }, { x: a.pts[1][0], y: a.pts[1][1] }) < Math.max(tol, a.w / 2) : a.kind === 'rail' || a.kind === 'rwall' ? segDist(p, { x: a.pts[0][0], y: a.pts[0][1] }, { x: a.pts[1][0], y: a.pts[1][1] }) < tol : a.kind === 'roof' && [a.pts, a.hole].some(r => r && r.some((q, i) => { const n = r[(i + 1) % r.length]; return segDist(p, { x: q[0], y: q[1] }, { x: n[0], y: n[1] }) < tol })))), hit = a => inPoly(p, a.pts) && !(a.hole && inPoly(p, a.hole)); const r = rl || on.find(a => a.kind === 'ramp' && hit(a)) || on.find(a => a.kind !== 'ramp' && hit(a)); if (r) best = { k: 'pave', id: r.id } }
  if (ok('wall')) for (const w of P.walls) if (w.lv === cur) { const hw = F.found && hasFooting(P, w) ? Math.max(w.t, w.fw ?? foundSet(P).fw) / 2 : w.t / 2, dd = Math.max(0, segDist(p, { x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }) - hw); if (dd < bd - 1e-9) { bd = dd; best = { k: 'wall', id: w.id } } }
  return best;
}
function boxSelect(a, b) {
  const crossing = b.x < a.x, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y); let n = 0;
  for (const s of allOnLevel()) { const bb = bboxOf(s); if (!bb) continue; const inside = bb[0] >= x0 && bb[2] <= x1 && bb[1] >= y0 && bb[3] <= y1, over = bb[0] <= x1 && bb[2] >= x0 && bb[1] <= y1 && bb[3] >= y0; if ((crossing ? over : inside) && !isSel(s.k, s.id)) { S.push(s); n++ } }
  afterSelect();
}
function afterSelect() { renderSide(); renderProps(); refresh(); rebuild3D(); if (st.step === 'pick') log(S.length + ' selected. Pick more, or press Enter / right-click to carry on.') }
function gripsOf(s) {
  const e = find(s); if (!e) return []; const g = (x, y, set, anchor) => ({ x, y, set, anchor });
  if (s.k === 'wall') return [1, 2].map(k => { const x = e['x' + k], y = e['y' + k], links = P.walls.filter(w => w !== e && w.lv === cur).flatMap(w => [1, 2].filter(kk => same(w['x' + kk], x) && same(w['y' + kk], y)).map(kk => [w, kk]));
    return g(x, y, p => { e['x' + k] = r3(p.x); e['y' + k] = r3(p.y); for (const [w, kk] of links) { w['x' + kk] = r3(p.x); w['y' + kk] = r3(p.y) } }, k === 1 ? { x: e.x2, y: e.y2 } : { x: e.x1, y: e.y1 }) });
  if (s.k === 'col') return [g(e.x, e.y, p => { e.x = r3(p.x); e.y = r3(p.y) })];
  if (s.k === 'pave') return e.kind === 'ramp' || e.kind === 'stair' || e.kind === 'parts' || e.kind === 'rwall' || e.kind === 'exist' || F.found && !e.ground ? [] : e.pts.map((q, i) => g(q[0], q[1], p => { e.pts[i] = [r3(p.x), r3(p.y)] }));
  if (s.k !== 'd') return [];
  const pt = (a, b, an) => g(e[a], e[b], p => { e[a] = r3(p.x); e[b] = r3(p.y) }, an);
  switch (e.k) {
    case 'line': return [pt('x1', 'y1', { x: e.x2, y: e.y2 }), pt('x2', 'y2', { x: e.x1, y: e.y1 })];
    case 'dim': return [pt('x1', 'y1'), pt('x2', 'y2'), pt('ox', 'oy')];
    case 'ellipse': return [pt('cx', 'cy'), g(e.cx + e.rx * Math.cos(e.rot || 0), e.cy + e.rx * Math.sin(e.rot || 0), p => { e.rx = r3(Math.max(0.01, D(p.x - e.cx, p.y - e.cy))); e.rot = Math.atan2(p.y - e.cy, p.x - e.cx) }, { x: e.cx, y: e.cy }), g(e.cx - e.ry * Math.sin(e.rot || 0), e.cy + e.ry * Math.cos(e.rot || 0), p => { e.ry = r3(Math.max(0.01, D(p.x - e.cx, p.y - e.cy))) }, { x: e.cx, y: e.cy })];
    case 'insert': return [pt('x', 'y')];
    case 'pline': case 'hatch': case 'spline': return e.pts.map((q, i) => g(q[0], q[1], p => { e.pts[i] = [r3(p.x), r3(p.y)] }, i ? { x: e.pts[i - 1][0], y: e.pts[i - 1][1] } : null));
    case 'circle': return [pt('cx', 'cy'), g(e.cx + e.r, e.cy, p => { e.r = r3(Math.max(0.01, D(p.x - e.cx, p.y - e.cy))) }, { x: e.cx, y: e.cy })];
    case 'arc': { const p0 = pa(e, e.a0), p1 = pa(e, e.a1); return [pt('cx', 'cy'), g(p0.x, p0.y, p => { e.a0 = Math.atan2(p.y - e.cy, p.x - e.cx) }), g(p1.x, p1.y, p => { e.a1 = Math.atan2(p.y - e.cy, p.x - e.cx) })] }
    case 'text': return [pt('x', 'y')];
  }
  return [];
}
function gripHit(p) { const tol = (lastPtr === 'touch' ? 16 : 8) / cam.s; if (S.length > 40) return null; for (const s of S) for (const g of gripsOf(s)) if (D(g.x - p.x, g.y - p.y) < tol) return g; return null }
function openingFit(p) {
  const nw = nearestWall(p, 0.8); if (!nw) return null; const kind = tool === 'door' ? 'door' : 'window', d = P.defaults?.[kind] || (kind === 'door' ? { w: 0.9, h: 2.1, sill: 0 } : { w: 1.5, h: 1.2, sill: 0.9 });
  if (nw.L < d.w + 0.1) return null; const off = Math.max(d.w / 2 + 0.05, Math.min(nw.L - d.w / 2 - 0.05, F.snap ? Math.round(nw.t / 0.05) * 0.05 : nw.t));
  const clash = openingsOf(P, nw.w.id).some(o => Math.abs(o.off - off) < (o.w + d.w) / 2), e = extendedWalls(P, cur).find(e => e.w === nw.w);
  return { k: 'place', e, clash, o: { id: uid('O'), wall: nw.w.id, kind, off, w: d.w, h: d.h, sill: d.sill, ...(d.mark ? { mark: d.mark } : {}), ...(d.louv ? { louv: true } : {}), ...(d.roll ? { roll: true } : {}) } };
}

/* ---------------- tools ---------------- */
function addWall(a, b) { if (D(b.x - a.x, b.y - a.y) < 0.05) return false; const ty = P.curType || 'b150';
  edit(null, () => P.walls.push({ id: uid('W'), lv: cur, x1: r3(a.x), y1: r3(a.y), x2: r3(b.x), y2: r3(b.y), type: ty, t: WALL_TYPES[ty].t })); log('Wall ' + nf(D(b.x - a.x, b.y - a.y)) + ' m added.'); return true }
function addRoom(a, b) { if (Math.abs(b.x - a.x) < 0.3 || Math.abs(b.y - a.y) < 0.3) return; const ty = P.curType || 'b150', pts = rectPts(a, b);
  edit('Room ' + nf(Math.abs(b.x - a.x)) + ' × ' + nf(Math.abs(b.y - a.y)) + ' m added.', () => pts.forEach((p, i) => { const q = pts[(i + 1) % 4]; if (!P.walls.some(w => w.lv === cur && ((same(w.x1, p[0]) && same(w.y1, p[1]) && same(w.x2, q[0]) && same(w.y2, q[1])) || (same(w.x2, p[0]) && same(w.y2, p[1]) && same(w.x1, q[0]) && same(w.y1, q[1])))))
    P.walls.push({ id: uid('W'), lv: cur, x1: p[0], y1: p[1], x2: q[0], y2: q[1], type: ty, t: WALL_TYPES[ty].t }) })) }
const dist = (a, b) => D(b.x - a.x, b.y - a.y);
const pv = { line(a, b) { rubber(a, b) }, rect(a, b) { const [p, q] = W2S(a.x, a.y), [r, s] = W2S(b.x, b.y); cx.strokeStyle = '#38bdf8'; cx.lineWidth = 1.5; cx.strokeRect(p, q, r - p, s - q) }, circ(c, r) { const [x, y] = W2S(c.x, c.y); cx.strokeStyle = '#38bdf8'; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(x, y, r * cam.s, 0, PI2); cx.stroke() }, poly(pts, open) { cx.strokeStyle = '#38bdf8'; cx.lineWidth = 1.5; path(pts, open); cx.stroke() } };
const chainTool = (name, mk) => ({
  name, anchor: () => st.a,
  prompt: () => st.a ? 'Next point: click, or type a length / @dx,dy / @length<angle. C closes, Enter stops.' : 'Click the start point (or type x,y).',
  click(p) { if (!st.a) { st.a = st.f = p; st.n = 0 } else if (mk(st.a, p)) { st.a = p; st.n++ } },
  option(c) { if (c === 'C' && st.a && st.n > 0) { mk(st.a, st.f); st = {}; return true } },
  enter() { if (st.a) { st = {}; return true } },
  preview(p) { if (st.a) { rubber(st.a, p, tool === 'wall' ? Math.max(3, WALL_TYPES[P.curType || 'b150'].t * cam.s) : 1.5); lbl(...W2S(p.x, p.y), nf(dist(st.a, p)) + ' m') } }
});
const T = {};
T.select = { name: 'Command', prompt: () => S.length ? S.length + ' selected. Pick a Modify tool, drag a blue grip, or press Delete.' : 'Click objects to select (Shift-click removes). Drag left-to-right for a window, right-to-left for a crossing.' };
T.wall = chainTool('Wall', addWall);
T.line = chainTool('Line', (a, b) => { if (dist(a, b) < 1e-3) return false; addItem({ k: 'line', x1: r3(a.x), y1: r3(a.y), x2: r3(b.x), y2: r3(b.y) }, 'Line ' + nf(dist(a, b)) + ' m.'); return true });
T.pline = { name: 'Polyline', anchor: () => st.pts?.at(-1) && { x: st.pts.at(-1)[0], y: st.pts.at(-1)[1] },
  prompt: () => st.pts ? 'Next point (or type a length). C closes, Enter finishes.' : 'Click the start point.',
  click(p) { (st.pts ||= []).push([r3(p.x), r3(p.y)]) },
  finish(closed) { if (st.pts?.length >= 2) addItem({ k: 'pline', pts: st.pts, closed: !!closed && st.pts.length > 2 }, 'Polyline added.'); st = {} },
  option(c) { if (c === 'C' && st.pts?.length > 2) { this.finish(true); return true } if (c === 'U' && st.pts?.length) { st.pts.pop(); return true } },
  enter() { if (st.pts) { this.finish(false); return true } },
  preview(p) { if (st.pts) { pv.poly([...st.pts, [p.x, p.y]], true); const a = this.anchor(); lbl(...W2S(p.x, p.y), nf(dist(a, p)) + ' m') } } };
T.rect = { name: 'Room', anchor: () => st.a, prompt: () => st.a ? 'Opposite corner: click, or type width,depth (e.g. 9.14,7.32).' : 'Click the first corner of the room.',
  click(p) { if (!st.a) st.a = p; else { addRoom(st.a, p); st = {} } }, rel: true,
  preview(p) { if (st.a) { pv.rect(st.a, p); lbl(...W2S(p.x, p.y), nf(Math.abs(p.x - st.a.x)) + ' × ' + nf(Math.abs(p.y - st.a.y)) + ' m') } } };
T.prect = { name: 'Rectangle', anchor: () => st.a, prompt: () => st.a ? 'Opposite corner: click, or type width,depth.' : 'Click the first corner.', rel: true,
  click(p) { if (!st.a) st.a = p; else { if (Math.abs(p.x - st.a.x) > 1e-3 && Math.abs(p.y - st.a.y) > 1e-3) addItem({ k: 'pline', closed: true, pts: rectPts(st.a, p) }, 'Rectangle added.'); st = {} } },
  preview(p) { if (st.a) { pv.rect(st.a, p); lbl(...W2S(p.x, p.y), nf(Math.abs(p.x - st.a.x)) + ' × ' + nf(Math.abs(p.y - st.a.y)) + ' m') } } };
T.circle = { name: 'Circle', anchor: () => st.c, prompt: () => st.c ? 'Radius: click a point or type the radius (D then a number for diameter).' : 'Click the centre point.',
  click(p) { if (!st.c) st.c = p; else this.value(dist(st.c, p)) },
  value(n) { if (!st.c) return false; if (n > 0) { addItem({ k: 'circle', cx: r3(st.c.x), cy: r3(st.c.y), r: r3(st.diam ? n / 2 : n) }, 'Circle added.'); st = {} } },
  option(c) { if (c === 'D' && st.c) { st.diam = true; log('Type the diameter.'); return true } },
  preview(p) { if (st.c) { pv.circ(st.c, dist(st.c, p)); rubber(st.c, p); lbl(...W2S(p.x, p.y), 'R ' + nf(dist(st.c, p))) } } };
T.arc = { name: 'Arc', anchor: () => st.pts?.at(-1), prompt: () => ['Click the start point of the arc.', 'Click a second point on the arc.', 'Click the end point.'][st.pts?.length || 0],
  click(p) { (st.pts ||= []).push(p); if (st.pts.length === 3) { const a = arc3(...st.pts); if (!a) toast('Those three points are in a straight line'); else addItem({ k: 'arc', ...a }, 'Arc added.'); st = {} } },
  preview(p) { if (st.pts?.length === 1) rubber(st.pts[0], p); if (st.pts?.length === 2) { const a = arc3(st.pts[0], st.pts[1], p); if (a) drawItem({ k: 'arc', ...a, layer: P.curLayer }, '#38bdf8') } } };
T.polygon = { name: 'Polygon', anchor: () => st.c, prompt: () => !st.n ? 'Number of sides? Type it and press Enter (Enter alone = 6).' : st.c ? 'Click a corner, or type the radius.' : 'Click the centre.',
  start() { st.n = null }, enter() { if (!st.n) { st.n = 6; return true } },
  value(n) { if (!st.n) { if (n >= 3 && n <= 64) st.n = Math.round(n); else toast('Between 3 and 64 sides'); return } if (st.c && n > 0) this.click({ x: st.c.x + n, y: st.c.y }); else return false },
  click(p) { if (!st.n) st.n = 6; if (!st.c) st.c = p; else { if (dist(st.c, p) > 1e-3) addItem({ k: 'pline', closed: true, pts: polyPts(st.n, st.c, p) }, st.n + '-sided polygon added.'); st = { n: st.n } } },
  preview(p) { if (st.c) pv.poly(polyPts(st.n, st.c, p)) } };
T.text = { name: 'Text', anchor: () => null, wantsText: () => !!st.p, prompt: () => st.p ? 'Type the text in the command box and press Enter.' : 'Click where the text starts.',
  click(p) { st.p = p; setTimeout(() => $('#cmd').focus(), 0) },
  text(s) { if (s) addItem({ k: 'text', x: r3(st.p.x), y: r3(st.p.y), s, h: dflt('textH', 0.25), rot: 0 }, 'Text added.'); st = {} },
  preview(p) { if (st.p) { const [x, y] = W2S(st.p.x, st.p.y); cx.fillStyle = '#38bdf8'; cx.fillRect(x, y - dflt('textH', 0.25) * cam.s, 2, dflt('textH', 0.25) * cam.s) } } };
// building parts placed at the size picked in the library
const part = (k, d) => ({ ...d, ...(P.defaults?.part?.[k] || {}) });
const addPave = (o, msg) => edit(msg, () => P.pave.push({ id: uid('A'), lv: cur, ...o }));
const pair = (a, b) => [[r3(a.x), r3(a.y)], [r3(b.x), r3(b.y)]];
T.beam = chainTool('Beam', (a, b) => { if (dist(a, b) < 0.05) return false; const d = part('beam', { name: 'Beam', w: 0.3, d: 0.45 }), sT = P.settings.slabT || 0.15, H = level(P, cur).height, gr = d.ground || F.found, fs = foundSet(P);
  addPave(gr ? { kind: 'beam', ground: true, name: d.ground ? d.name : 'Ground beam', pts: pair(a, b), w: d.w, d: d.d, top: r3(fs.gl - fs.depth + d.d) } : { kind: 'beam', name: d.name, pts: pair(a, b), w: d.w, d: d.d, top: r3(H + sT), over: Math.min(sT, d.d - 0.01) }, 'Beam ' + nf(dist(a, b)) + ' m.'); return true });
T.rail = chainTool('Handrail', (a, b) => { if (dist(a, b) < 0.05) return false; const d = part('rail', { h: 0.9, base: 0 }); addPave({ kind: 'rail', name: d.name || 'Handrail', pts: pair(a, b), base: d.base || 0, h: d.h }, 'Handrail ' + nf(dist(a, b)) + ' m.'); return true });
const rampPts = (a, b, w) => { const L = dist(a, b) || 1, nx = -(b.y - a.y) / L * w / 2, ny = (b.x - a.x) / L * w / 2; return [[a.x + nx, a.y + ny], [a.x - nx, a.y - ny], [b.x - nx, b.y - ny], [b.x + nx, b.y + ny]].map(q => q.map(r3)) };
T.ramp = { name: 'Ramp', anchor: () => st.a, prompt: () => st.a ? 'Middle of the top end: click, or type the length.' : 'Click the middle of the bottom end of the ramp.',
  click(p) { if (!st.a) { st.a = p; return } if (dist(st.a, p) < 0.3) return; const d = part('ramp', { w: 1.5, high: 0 }), low = d.low ?? foundSet(P).gl, o = { kind: 'ramp', name: 'Ramp', pts: rampPts(st.a, p, d.w), w: d.w, low: r3(low), high: d.high ?? 0, t: 0.15 }; addPave(o, 'Ramp added.'); const sl = rampSlope(o); if (sl.n && sl.n < 11.9) toast('This ramp is 1:' + nf(sl.n, 1) + ' — steeper than the usual 1:12'); st = {} },
  preview(p) { if (st.a) { const d = part('ramp', { w: 1.5 }); pv.poly(rampPts(st.a, p, d.w)); lbl(...W2S(p.x, p.y), nf(dist(st.a, p)) + ' m') } } };
// a stair goes from this floor to the one above: two clicks give where it starts and which way it climbs, and its length comes from the steps
const stairRise = () => { const l = level(P, cur), up = [...P.levels].sort((a, b) => a.elev - b.elev).find(q => q.elev > l.elev + 0.3); return r3(up ? up.elev - l.elev : l.height + (P.settings.slabT || 0.15)) };
const stairMade = (a, b) => { const d = part('stair', STAIR0), high = d.high ?? stairRise(), low = d.low ?? 0, L = dist(a, b) || 1, q = { kind: 'stair', name: d.name || 'Stair', w: d.w, g: d.g, form: d.form, t: d.t, gap: d.gap, rails: d.rails, low, high, n: risersFor(high - low) }; return { ...q, pts: outline([a.x, a.y], [(b.x - a.x) / L, (b.y - a.y) / L], q, d.side || 1) } };
T.stair = { name: 'Stair', anchor: () => st.a, prompt: () => st.a ? 'Click the way it climbs.' : 'Click the middle of the bottom step.',
  click(p) { if (!st.a) { st.a = p; return } if (dist(st.a, p) < 0.05) return; const q = stairMade(st.a, p); addPave(q, 'Stair added: ' + q.n + ' risers of ' + Math.round((q.high - q.low) / q.n * 1000) + ' mm.'); st = {}; const id = P.pave.at(-1).id; setTool('select'); S = [{ k: 'pave', id }]; afterSelect() },
  preview(p) { if (st.a && dist(st.a, p) > 0.05) { const q = stairMade(st.a, p); pv.poly(q.pts); lbl(...W2S(p.x, p.y), q.n + ' risers') } } };
const areaTool = (name, mk) => ({ name, anchor: () => st.a, rel: true, prompt: () => st.a ? 'Opposite corner: click, or type width,depth.' : 'Click the first corner.',
  click(p) { if (!st.a) st.a = p; else { if (Math.abs(p.x - st.a.x) > 0.05 && Math.abs(p.y - st.a.y) > 0.05) mk(rectPts(st.a, p)); st = {} } }, preview: T.prect.preview });
T.paving = areaTool('Paving', pts => { const d = part('paving', { t: 0.15 }); addPave({ kind: 'paving', name: d.name || 'Paving', pts, top: d.top ?? r3(foundSet(P).gl), t: d.t }, 'Paving added.') });
T.roof = areaTool('Roof slab', pts => { const d = part('roof', { t: 0.15, up: 0 }); addPave({ kind: 'roof', name: d.name || 'Roof slab', pts, base: level(P, cur).height, t: d.t, up: d.up || 0 }, 'Roof slab added.') });
T.section = { name: 'Section', anchor: () => st.a && !st.b ? st.a : null, prompt: () => !st.a ? 'Click where the cut starts.' : !st.b ? 'Click where the cut ends.' : 'Click on the side you want to look towards.',
  click(p) { if (!st.a) st.a = p; else if (!st.b) { if (dist(st.a, p) > 0.3) st.b = p } else { const L = dist(st.a, st.b), nx = -(st.b.y - st.a.y) / L, ny = (st.b.x - st.a.x) / L, s = (p.x - st.a.x) * nx + (p.y - st.a.y) * ny >= 0 ? 1 : -1, look = [nx * s, ny * s].map(v => +v.toFixed(5) + 0), u = [-look[1], look[0]], fwd = (st.b.x - st.a.x) * u[0] + (st.b.y - st.a.y) * u[1] > 0, A = [r3(st.a.x), r3(st.a.y)], B = [r3(st.b.x), r3(st.b.y)];
      const used = P.sections.map(q => q.name), name = 'Section ' + ([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find(c => !used.includes('Section ' + c)) || P.sections.length + 1), id = uid('S'); edit(name + ' added.', () => P.sections.push({ id, name, a: fwd ? A : B, b: fwd ? B : A, look, far: 12 })); st = {}; setView({ t: 'sec', id }) } },
  preview(p) { if (st.a) { const e = st.b || p; rubber(st.a, e); if (st.b) { const m = { x: (st.a.x + st.b.x) / 2, y: (st.a.y + st.b.y) / 2 }; rubber(m, p) } else lbl(...W2S(p.x, p.y), nf(dist(st.a, p)) + ' m') } } };
const dimTool = (name, mode) => ({ name, anchor: () => st.pts?.at(-1), prompt: () => ['Click the first point to measure from.', 'Click the second point.', 'Click where the dimension line goes.'][st.pts?.length || 0],
  click(p) { (st.pts ||= []).push(p); if (st.pts.length === 3) { const [a, b, o] = st.pts; if (dist(a, b) > 1e-3) addItem({ k: 'dim', mode, x1: r3(a.x), y1: r3(a.y), x2: r3(b.x), y2: r3(b.y), ox: r3(o.x), oy: r3(o.y), h: dflt('dimH', 0.2) }, 'Dimension added.'); st = {} } },
  preview(p) { if (st.pts?.length === 1) rubber(st.pts[0], p); if (st.pts?.length === 2) drawItem({ k: 'dim', mode, x1: st.pts[0].x, y1: st.pts[0].y, x2: st.pts[1].x, y2: st.pts[1].y, ox: p.x, oy: p.y, h: dflt('dimH', 0.2), layer: P.curLayer }, '#38bdf8') } });
T.dim = dimTool('Dim aligned', 'al'); T.dimli = dimTool('Dim linear', 'li');
T.hatch = { name: 'Hatch', anchor: () => st.pts && { x: st.pts.at(-1)[0], y: st.pts.at(-1)[1] },
  prompt: () => st.pts ? 'Click more corners. C or Enter closes and fills.' : 'Click inside a closed shape (rectangle, polygon, circle, closed polyline), or click corners to outline an area.',
  click(p) { if (!st.pts) { const b = boundaryAt(p); if (b) return this.make(b); st.pts = [] } st.pts.push([r3(p.x), r3(p.y)]) },
  make(pts) { if (pts.length < 3) return toast('Need at least 3 corners'); addItem({ k: 'hatch', pts: pts.map(q => [...q]), pat: dflt('hatch', 'ansi31'), sc: 1 }, 'Hatch added: ' + nf(polyArea(pts)) + ' m².'); st = {} },
  option(c) { if (c === 'C' && st.pts) { this.make(st.pts); return true } }, enter() { if (st.pts) { this.make(st.pts); return true } },
  preview(p) { if (st.pts?.length) pv.poly([...st.pts, [p.x, p.y]], false) } };
T.measure = { name: 'Distance', anchor: () => st.a, prompt: () => st.a ? 'Click the second point.' : 'Click the first point to measure.',
  click(p) { if (!st.a) { st.a = p; st.done = null } else { st.done = [st.a, p]; st.a = null; const dx = p.x - st.done[0].x, dy = st.done[0].y - p.y; log('Distance ' + nf(D(dx, dy), 3) + ' m   ΔX ' + nf(dx, 3) + '   ΔY ' + nf(dy, 3) + '   angle ' + nf(nang(Math.atan2(dy, dx)) * 180 / Math.PI, 1) + '°') } },
  preview(p) { const m = st.a ? [st.a, p] : st.done; if (m) { const [a, b] = [W2S(m[0].x, m[0].y), W2S(m[1].x, m[1].y)]; cx.strokeStyle = '#34d399'; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(...a); cx.lineTo(...b); cx.stroke(); lbl(b[0], b[1], nf(dist(m[0], m[1]), 3) + ' m') } } };
T.door = { name: 'Door', prompt: () => 'Click on a wall to place a door.', click(p) { placeOpening(p) } };
T.window = { name: 'Window', prompt: () => 'Click on a wall to place a window.', click(p) { placeOpening(p) } };
T.column = { name: 'Column', anchor: () => null, prompt: () => 'Click to place a column (snaps to wall ends).', click(p) { edit('Column placed.', () => P.columns.push({ id: uid('C'), lv: cur, x: r3(p.x), y: r3(p.y), s: dflt('col', 0.3) })) } };
function placeOpening(p) { const f = openingFit(p); if (!f) return toast('Click on a wall long enough for a ' + tool); if (f.clash) return toast('That overlaps another opening'); edit(tool === 'door' ? 'Door placed.' : 'Window placed.', () => P.openings.push(f.o)) }
// modify tools (work on the selection; pick objects first if none are selected)
const dirPt = (a, n) => { const p = snapPt || cursor; let dx = p.x - a.x, dy = p.y - a.y; const l = D(dx, dy); if (l < 1e-9) { dx = 1; dy = 0 } else { dx /= l; dy /= l } return { x: a.x + dx * n, y: a.y + dy * n } };
const rotF = (b, a) => p => { const dx = p.x - b.x, dy = p.y - b.y, c = Math.cos(a), s = Math.sin(a); return { x: b.x + dx * c - dy * s, y: b.y + dx * s + dy * c } };
const mirF = (a, b) => { const L = dist(a, b) || 1, ux = (b.x - a.x) / L, uy = (b.y - a.y) / L; return p => { const dx = p.x - a.x, dy = p.y - a.y, d = dx * ux + dy * uy; return { x: a.x + 2 * d * ux - dx, y: a.y + 2 * d * uy - dy } } };
const sclF = (b, k) => p => ({ x: b.x + (p.x - b.x) * k, y: b.y + (p.y - b.y) * k });
const done = () => setTool('select', true);
T.move = { name: 'Move', sel: 1, first: 'base', anchor: () => st.base, prompt: () => st.step === 'base' ? 'Click the base point.' : 'Click where it goes, or type a distance / @dx,dy.',
  click(p) { if (st.step === 'base') { st.base = p; st.step = 'to' } else { const dx = p.x - st.base.x, dy = p.y - st.base.y; xformSel(q => ({ x: q.x + dx, y: q.y + dy }), { mv: { x: dx, y: dy } }, 'Moved ' + nf(D(dx, dy)) + ' m.'); done() } },
  value(n) { if (st.step !== 'to') return false; this.click(dirPt(st.base, n)) },
  preview(p) { if (st.step === 'to') { rubber(st.base, p); ghost(q => ({ x: q.x + p.x - st.base.x, y: q.y + p.y - st.base.y }), {}) } } };
T.copy = { ...T.move, name: 'Copy', prompt: () => st.step === 'base' ? 'Click the base point.' : 'Click where each copy goes (or type a distance / @dx,dy). Enter when done.',
  click(p) { if (st.step === 'base') { st.base = p; st.step = 'to' } else { const dx = p.x - st.base.x, dy = p.y - st.base.y; xformSel(q => ({ x: q.x + dx, y: q.y + dy }), { copy: 1 }, 'Copied.') } },
  value(n) { if (st.step !== 'to') return false; this.click(dirPt(st.base, n)) }, enter() { done(); return true } };
T.rotate = { name: 'Rotate', sel: 1, first: 'base', anchor: () => st.base, prompt: () => st.step === 'base' ? 'Click the point to rotate about.' : 'Type the angle (degrees, + is anticlockwise) or click to set the direction. C = rotate a copy.',
  apply(a) { xformSel(rotF(st.base, a), { ang: a, copy: st.copy }, 'Rotated ' + nf(-a * 180 / Math.PI, 1) + '°.'); done() },
  click(p) { if (st.step === 'base') { st.base = p; st.step = 'ang' } else this.apply(Math.atan2(p.y - st.base.y, p.x - st.base.x)) },
  value(n) { if (st.step !== 'ang') return false; this.apply(-n * Math.PI / 180) }, option(c) { if (c === 'C' && st.step === 'ang') { st.copy = 1; log('Will rotate a copy. Now give the angle.'); return true } },
  preview(p) { if (st.step === 'ang') { rubber(st.base, p); const a = Math.atan2(p.y - st.base.y, p.x - st.base.x); ghost(rotF(st.base, a), { ang: a }) } } };
T.mirror = { name: 'Mirror', sel: 1, first: 'p1', anchor: () => st.a, prompt: () => st.step === 'p1' ? 'Click the first point of the mirror line.' : st.step === 'p2' ? 'Click the second point of the mirror line.' : 'Erase the originals? Type Y or N (Enter = N).',
  click(p) { if (st.step === 'p1') { st.a = p; st.step = 'p2' } else if (st.step === 'p2' && dist(st.a, p) > 1e-3) { st.b = p; st.step = 'del' } },
  option(c) { if (st.step === 'del' && (c === 'Y' || c === 'N')) { this.finish(c === 'Y'); return true } }, enter() { if (st.step === 'del') { this.finish(false); return true } },
  finish(del) { const keep = [...S]; xformSel(mirF(st.a, st.b), { flip: 1, copy: 1 }, 'Mirrored.'); if (del) { S = keep; eraseSel() } done() },
  preview(p) { if (st.step === 'p2') { rubber(st.a, p); if (dist(st.a, p) > 1e-3) ghost(mirF(st.a, p), { flip: 1 }) } if (st.step === 'del') ghost(mirF(st.a, st.b), { flip: 1 }) } };
T.scale = { name: 'Scale', sel: 1, first: 'base', anchor: () => st.step === 'r2' ? st.r1 : st.base, prompt: () => ({ base: 'Click the base point.', k: 'Type the scale factor (e.g. 2 or 0.5), or R to scale by reference.', r1: 'Reference: click the first point of a known length.', r2: 'Click the second point of that length.', nl: 'Type the new length for that reference.' })[st.step],
  apply(k) { if (!(k > 0)) return toast('Scale must be more than 0'); xformSel(sclF(st.base, k), { k }, 'Scaled ×' + nf(k, 3) + '.'); done() },
  click(p) { if (st.step === 'base') { st.base = p; st.step = 'k' } else if (st.step === 'k') this.apply(dist(st.base, p)); else if (st.step === 'r1') { st.r1 = p; st.step = 'r2' } else if (st.step === 'r2') { st.ref = dist(st.r1, p); st.step = 'nl' } },
  value(n) { if (st.step === 'k') this.apply(n); else if (st.step === 'nl' && st.ref > 0) this.apply(n / st.ref); else return false },
  option(c) { if (c === 'R' && st.step === 'k') { st.step = 'r1'; return true } },
  preview(p) { if (st.step === 'k') { rubber(st.base, p); const k = dist(st.base, p); if (k > 0.01) ghost(sclF(st.base, k), { k }) } } };
T.array = { name: 'Array', sel: 1, first: 'spec', wantsText: () => st.step === 'spec', prompt: () => 'Type rows,columns,row gap,column gap (e.g. 2,4,3,5) and Enter. Rows go up, columns go right.',
  text(s) { const v = s.split(/[ ,]+/).map(Number); const [R, C, dr, dc] = v; if (!(R >= 1 && C >= 1 && R * C <= 400 && R * C > 1) || v.slice(0, 4).some(x => !isFinite(x))) return toast('Example: 2,4,3,5 = 2 rows, 4 columns, 3 m between rows, 5 m between columns');
    edit(R * C - 1 + ' copies made.', () => { const src = [...S]; for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { if (!i && !j) continue; for (const s of src) { const e = find(s); if (!e || s.k === 'open') continue; const n = dup(s, e); xf(n.k, find(n), q => ({ x: q.x + j * dc, y: q.y - i * dr }), false, 1, 0) } } }); done() } };
T.erase = { name: 'Erase', sel: 1, first: 'go', begin() { eraseSel(); done() } };
T.explode = { name: 'Explode', sel: 1, first: 'go', begin() { explodeSel(); done() } };
T.offset = { name: 'Offset', anchor: () => null, start() { st.step = 'd' }, prompt: () => st.step === 'd' ? 'Type the offset distance in metres and Enter (Enter alone = ' + nf(dflt('off', 1)) + ').' : st.step === 'obj' ? 'Click the wall, line, polyline or circle to offset. Enter when done.' : 'Click the side to offset towards.',
  value(n) { if (st.step === 'd' && n > 0) { P.defaults.off = n; st.step = 'obj' } else return false }, enter() { if (st.step === 'd') { st.step = 'obj'; return true } },
  click(p) { if (st.step === 'd') st.step = 'obj'; if (st.step === 'obj') { const r = pick(p, ['wall', 'line', 'pline', 'hatch', 'circle', 'arc']); if (!r) return toast('Click a wall, line, polyline or circle'); st.r = r; S = [r]; st.step = 'side' } else { offsetMake(st.r, p, dflt('off', 1)); S = []; st.step = 'obj' } } };
T.trim = { name: 'Trim', anchor: () => null, prompt: () => 'Click each piece you want cut away (it trims back to the nearest crossing line or wall). Enter when done.', click(p) { trimAt(p) } };
T.extend = { name: 'Extend', anchor: () => null, prompt: () => 'Click near the end of a line or wall to stretch it to the next line or wall. Enter when done.', click(p) { extendAt(p) } };
T.fillet = { name: 'Fillet', anchor: () => null, prompt: () => st.step === 'rad' ? 'Type the radius (0 = sharp corner).' : st.r1 ? 'Click the second line or wall.' : 'Click the first line or wall (radius ' + nf(dflt('fil', 0)) + ' m — type R to change).',
  option(c) { if (c === 'R') { st.step = 'rad'; return true } }, value(n) { if (st.step === 'rad' && n >= 0) { P.defaults.fil = n; st.step = null } else return false },
  click(p) { const r = pick(p, ['wall', 'line']); if (!r) return toast('Click a line or wall'); if (!st.r1) { st.r1 = r; st.p1 = p; S = [r] } else { fillet(st.r1, st.p1, r, p); st = {}; S = [] } } };
T.match = { name: 'Match properties', anchor: () => null, prompt: () => st.src ? 'Click the items that should take on those properties. Enter when done.' : 'Click the drawing item to copy properties from.',
  click(p) { const r = pick(p); const e = r?.k === 'd' && find(r); if (!e) return toast('Click a drawing item (line, text, hatch…)'); if (!st.src) { st.src = e; S = [r] } else { const s = st.src; edit('Properties matched.', () => { e.layer = s.layer; e.color = s.color; e.lt = s.lt; e.lw = s.lw; if (e.k === 'text' && s.k === 'text') e.h = s.h; if (e.k === 'hatch' && s.k === 'hatch') { e.pat = s.pat; e.sc = s.sc } }) } } };

T.ellipse = { name: 'Ellipse', anchor: () => st.a ? null : st.c, prompt: () => !st.c ? 'Click the centre.' : !st.a ? 'Click the end of one axis (or type its half-length).' : 'Click or type the other half-axis length.',
  minor(p) { const L = dist(st.c, st.a), ux = (st.a.x - st.c.x) / L, uy = (st.a.y - st.c.y) / L; return Math.abs(-(p.x - st.c.x) * uy + (p.y - st.c.y) * ux) },
  click(p) { if (!st.c) st.c = p; else if (!st.a) { if (dist(st.c, p) > 1e-3) st.a = p } else this.value(this.minor(p)) },
  value(n) { if (!st.c) return false; if (!st.a) { if (n > 0) st.a = dirPt(st.c, n); return } if (n > 0) { addItem({ k: 'ellipse', cx: r3(st.c.x), cy: r3(st.c.y), rx: r3(dist(st.c, st.a)), ry: r3(n), rot: Math.atan2(st.a.y - st.c.y, st.a.x - st.c.x) }, 'Ellipse added.'); st = {} } },
  preview(p) { if (st.c && !st.a) rubber(st.c, p); if (st.a) drawItem({ k: 'ellipse', cx: st.c.x, cy: st.c.y, rx: dist(st.c, st.a), ry: Math.max(0.01, this.minor(p)), rot: Math.atan2(st.a.y - st.c.y, st.a.x - st.c.x), layer: P.curLayer }, '#38bdf8') } };
T.spline = { ...T.pline, name: 'Spline', prompt: () => st.pts ? 'Click the next point the curve passes through. C closes, Enter finishes.' : 'Click the start of the curve.',
  finish(closed) { if (st.pts?.length >= 2) addItem({ k: 'spline', pts: st.pts, closed: !!closed && st.pts.length > 2 }, 'Spline added.'); st = {} },
  preview(p) { if (st.pts) { cx.strokeStyle = '#38bdf8'; cx.lineWidth = 1.5; path(splPts([...st.pts, [p.x, p.y]], false), true); cx.stroke() } } };
T.block = { name: 'Block', sel: 1, first: 'name', anchor: () => null, wantsText: () => st.step === 'name',
  prompt: () => st.step === 'name' ? 'Type a name for the block and press Enter.' : 'Click the base point (the point it will be placed by).',
  text(v) { const n = v.trim().slice(0, 40); if (!n) return; if (!S.some(r => r.k === 'd')) { toast('Blocks are made from drawing items (lines, text, hatch…), not walls'); return done() } st.name = n; st.step = 'base' },
  click(p) { if (st.step !== 'base') return; const items = S.filter(r => r.k === 'd').map(find).filter(Boolean), name = st.name, id = uid('D');
    edit('Block "' + name + '" made from ' + items.length + ' items.', () => { P.blocks ||= {}; P.blocks[name] = { base: { x: r3(p.x), y: r3(p.y) }, items: items.map(e => { const n = JSON.parse(JSON.stringify(e)); delete n.id; delete n.lv; return n }) }; const ids = new Set(items.map(e => e.id)); P.draft = P.draft.filter(d => !ids.has(d.id)); P.draft.push({ id, lv: dlv(), layer: P.curLayer, k: 'insert', name, x: r3(p.x), y: r3(p.y), sc: 1, rot: 0 }); P.lastBlock = name });
    S = [{ k: 'd', id }]; done() } };
T.insert = { name: 'Insert', anchor: () => null,
  start() { const names = Object.keys(P.blocks || {}); if (!names.length) { toast('No blocks yet — select drawing items and use Block (B) first'); setTimeout(() => setTool('select'), 0); return } st.name = P.blocks[P.lastBlock] ? P.lastBlock : names[0] },
  option(c) { const n = Object.keys(P.blocks || {}).find(k => k.toUpperCase() === c); if (n) { st.name = n; return true } },
  prompt: () => 'Click to place block "' + (st.name || '') + '" (type another block name to switch). Enter when done.',
  click(p) { if (!P.blocks?.[st.name]) return; P.lastBlock = st.name; addItem({ k: 'insert', name: st.name, x: r3(p.x), y: r3(p.y), sc: 1, rot: 0 }, 'Block "' + st.name + '" placed.') },
  preview(p) { if (P.blocks?.[st.name]) drawItem({ k: 'insert', name: st.name, x: p.x, y: p.y, sc: 1, rot: 0, lv: cur, layer: P.curLayer }, '#38bdf8') } };
function setTool(t, keepSel) {
  if (!T[t]) return; if (t !== 'select') { lastTool = t; if (F.view) { setView(null) } }
  tool = t; st = {}; hover = null; snapPt = null;
  if (!T[t].sel && t !== 'select' && !keepSel) S = S.filter(() => false);
  if (T[t].sel) { if (S.length) begin(); else st.step = 'pick' } else T[t].start?.(); stInit = JSON.stringify(st);
  document.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t));
  renderProps(); refresh();
}
function begin() { st.step = T[tool].first; T[tool].begin?.() }
function refresh() { const t = T[tool], msg = st.step === 'pick' ? 'Select the objects to ' + t.name.toLowerCase() + ', then press Enter (or right-click).' : t.prompt(); $('#cmdL').textContent = (t.name === 'Command' ? 'Command' : t.name.toUpperCase()) + ':'; $('#hTip').textContent = msg; log(msg); drawPlan() }
function click(p, ev) {
  if (F.view) return;
  if (tool === 'select' || st.step === 'pick') {
    const r = pick(p);
    if (r) { if (ev?.shiftKey) S = S.filter(s => !(s.k === r.k && s.id === r.id)); else if (!isSel(r.k, r.id)) S.push(r) }
    else if (tool === 'select') S = [];
    return afterSelect();
  }
  T[tool].click?.(snapPt || p); refresh();
}

/* ---------------- pointer: tap acts, drag pans, pinch zooms ---------------- */
const ptrs = new Map(); let pinch = null, downAt = null, moved = false, grip = null, gripStart = null, box = null;
const selecting = () => tool === 'select' || st.step === 'pick';
cv.addEventListener('pointerdown', e => {
  cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = false; lastPtr = e.pointerType; downAt = [e.clientX, e.clientY, e.button, e.clientX, e.clientY];
  if (ptrs.size === 2) { box = null; grip = null; const [a, b] = [...ptrs.values()]; pinch = { d: D(a[0] - b[0], a[1] - b[1]), s: cam.s, ox: cam.ox, oy: cam.oy, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return }
  const r = cv.getBoundingClientRect(), p = S2W(e.clientX - r.left, e.clientY - r.top);
  if (F.view?.t === 'terr' && F.spot && P.terrain && e.button === 0) { addSpot(S2W(...(r => [e.clientX - r.left, e.clientY - r.top])(cv.getBoundingClientRect()))); return }
  if (selecting() && e.button === 0 && !F.view) { const g = gripHit(p); if (g) { grip = g; gripStart = JSON.stringify(P); return } if (e.pointerType === 'mouse' && !pick(p)) box = { a: p } }
});
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  cursor = S2W(sx, sy); $('#hXY').textContent = nf(cursor.x) + ', ' + nf(-cursor.y);
  if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()], k = D(a[0] - b[0], a[1] - b[1]) / pinch.d, ns = Math.max(ZMIN, Math.min(ZMAX, pinch.s * k)), mx = pinch.m[0] - r.left, my = pinch.m[1] - r.top;
    cam.ox = mx - (mx - pinch.ox) * ns / pinch.s; cam.oy = my - (my - pinch.oy) * ns / pinch.s; cam.s = ns; moved = true; return drawPlan() }
  if (downAt && ptrs.size === 1) { const dd = D(e.clientX - downAt[0], e.clientY - downAt[1]);
    if (grip) { if (dd > 3) moved = true; if (moved) { const p = snap(cursor, grip.anchor); snapPt = p; grip.set(p); drawPlan() } return }
    if (box) { if (dd > 4) moved = true; box.b = cursor; drawPlan(); return }
    const pan = downAt[2] !== 0 || e.pointerType === 'touch' || selecting();
    if ((dd > 6 || moved) && pan) { moved = true; cam.ox += e.clientX - downAt[3]; cam.oy += e.clientY - downAt[4]; downAt[3] = e.clientX; downAt[4] = e.clientY; drawPlan(); return } }
  const anchor = T[tool].anchor?.();
  snapPt = selecting() || NOSNAP.includes(tool) ? null : snap(cursor, anchor);
  hover = selecting() || ['trim', 'extend', 'fillet', 'offset', 'match'].includes(tool) ? pick(cursor) : (tool === 'door' || tool === 'window') ? openingFit(cursor) : null; drawPlan();
});
const up = e => { if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (ptrs.size) return;
  if (grip) { grip = null; snapPt = null; if (moved) { undoS.push(gripStart); redoS = []; changed(); log('Stretched.') } downAt = null; return }
  if (box) { const b = box; box = null; if (moved && b.b) boxSelect(b.a, b.b); else if (!moved) click(b.a, e); downAt = null; drawPlan(); return }
  if (!moved && downAt) { const r = cv.getBoundingClientRect(), p = S2W(e.clientX - r.left, e.clientY - r.top); cursor = p;
    snapPt = !selecting() && !NOSNAP.includes(tool) ? snap(p, T[tool].anchor?.()) : null;
    if (downAt[2] === 0) click(p, e); else if (downAt[2] === 2) command('') }
  downAt = null };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null; downAt = null; grip = null; box = null });
cv.addEventListener('dblclick', () => { if (['wall', 'line', 'pline'].includes(tool)) command('') });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, ns = Math.max(ZMIN, Math.min(ZMAX, cam.s * Math.exp(-e.deltaY * 0.0015)));
  cam.ox = mx - (mx - cam.ox) * ns / cam.s; cam.oy = my - (my - cam.oy) * ns / cam.s; cam.s = ns; drawPlan() }, { passive: false });

/* ---------------- command line & keys ---------------- */
const ALIAS = { V: 'select', SEL: 'select', W: 'wall', WALL: 'wall', RM: 'rect', ROOM: 'rect', DR: 'door', DOOR: 'door', WN: 'window', WIN: 'window', COL: 'column', DI: 'measure', DIST: 'measure',
  EL: 'ellipse', ELLIPSE: 'ellipse', SPL: 'spline', SPLINE: 'spline', B: 'block', BLOCK: 'block', I: 'insert', INSERT: 'insert',
  L: 'line', LINE: 'line', PL: 'pline', PLINE: 'pline', REC: 'prect', RECTANG: 'prect', C: 'circle', CIRCLE: 'circle', A: 'arc', ARC: 'arc', POL: 'polygon', POLYGON: 'polygon', H: 'hatch', BH: 'hatch', HATCH: 'hatch',
  T: 'text', DT: 'text', MT: 'text', TEXT: 'text', MTEXT: 'text', DIM: 'dim', DAL: 'dim', DIMALIGNED: 'dim', DLI: 'dimli', DIMLINEAR: 'dimli',
  M: 'move', MOVE: 'move', CO: 'copy', CP: 'copy', COPY: 'copy', RO: 'rotate', ROTATE: 'rotate', MI: 'mirror', MIRROR: 'mirror', SC: 'scale', SCALE: 'scale', O: 'offset', OFFSET: 'offset',
  BM: 'beam', BEAM: 'beam', RP: 'ramp', RAMP: 'ramp', ST: 'stair', STAIR: 'stair', STAIRS: 'stair', HR: 'rail', HANDRAIL: 'rail', PV: 'paving', PAVING: 'paving', RS: 'roof', ROOF: 'roof',
  SE: 'section', SECTION: 'section',
  TR: 'trim', TRIM: 'trim', EX: 'extend', EXTEND: 'extend', F: 'fillet', FILLET: 'fillet', AR: 'array', ARRAY: 'array', E: 'erase', ERASE: 'erase', X: 'explode', EXPLODE: 'explode', MA: 'match', MATCHPROP: 'match' };
const NUM = '(-?\\d+(?:\\.\\d+)?)';
function command(raw) {
  const t = T[tool], c = raw.trim(), U = c.toUpperCase();
  if (!c) {
    if (t.wantsText?.()) { st = {}; return refresh() }
    if (st.step === 'pick') { if (S.length) { begin(); return refresh() } return setTool('select', true) }
    if (tool === 'select') { if (lastTool) setTool(lastTool, true); return }
    if (t.enter?.()) return refresh();
    return setTool('select', true);
  }
  if (t.wantsText?.()) { t.text(c); return refresh() }
  if (st.step !== 'pick' && t.option?.(U)) return refresh();
  const base = t.anchor?.(); let m;
  const go = p => { t.click(p); fitIfOff(p); refresh() };
  if (base && (m = U.match(new RegExp('^@?' + NUM + '\\s*<\\s*' + NUM + '$')))) { const L = +m[1], a = +m[2] * Math.PI / 180; return go({ x: base.x + Math.cos(a) * L, y: base.y - Math.sin(a) * L }) }
  if ((m = U.match(new RegExp('^([@#]?)\\s*' + NUM + '\\s*,\\s*' + NUM + '$'))) && t.click && st.step !== 'pick') {
    const dx = +m[2], dy = +m[3];
    if (m[1] === '#' || !base) return go({ x: dx, y: -dy });
    return go(t.rel && !m[1] ? { x: base.x + dx, y: base.y + dy } : { x: base.x + dx, y: base.y - dy });
  }
  if ((m = U.match(new RegExp('^' + NUM + '$'))) && st.step !== 'pick') { const n = +m[1]; if (t.value && t.value(n) !== false) return refresh(); if (base && t.click) return go(dirPt(base, n)) }
  if (ALIAS[U]) return setTool(ALIAS[U], true);
  if (U === 'U' || U === 'UNDO') return undo(); if (U === 'REDO') return redo(); if (U === 'Z' || U === 'ZOOM' || U === 'ZE') return fitPlan();
  if (['PLOT', 'PRINT', 'DXFOUT', 'DXFIN', 'EXPORT', 'IMPORT', 'SAVEAS'].includes(U)) return openOutput();
  if (U === 'LA' || U === 'LAYER') return $('#layers')?.scrollIntoView({ behavior: 'smooth' });
  toast('Not understood: ' + raw + '. Try L, PL, TR, CO — or a length, @dx,dy, @length<angle');
}
function fitIfOff(p) { const r = cv.getBoundingClientRect(), [sx, sy] = W2S(p.x, p.y); if (sx < 20 || sy < 20 || sx > r.width - 20 || sy > r.height - 20) { cam.ox += r.width / 2 - sx; cam.oy += r.height / 2 - sy; drawPlan() } }
$('#cmd').addEventListener('keydown', e => {
  if (e.key === 'Enter' || (e.key === ' ' && !T[tool].wantsText?.())) { e.preventDefault(); e.stopPropagation(); const v = e.target.value; e.target.value = ''; if (!T[tool].wantsText?.()) e.target.blur(); command(v) }
  else if (e.key === 'Escape') { e.stopPropagation(); e.target.value = ''; e.target.blur(); cancel() }
});
let stInit = '{}';
function cancel() { if (tool !== 'select' && JSON.stringify(st) !== stInit && !T[tool].sel) { st = {}; T[tool].start?.(); stInit = JSON.stringify(st); refresh() } else { setTool('select'); S = []; renderProps(); renderSide(); refresh(); rebuild3D() } }
function copyClip() { if (!S.length) return; clip = { base: { ...cursor }, items: S.map(s => ({ k: s.k, e: JSON.parse(JSON.stringify(find(s))), ops: s.k === 'wall' ? openingsOf(P, s.id).map(o => ({ ...o })) : [] })).filter(i => i.e && i.k !== 'open') }; toast(clip.items.length + ' copied — press Ctrl+V to paste at the cursor') }
function pasteClip() { if (!clip) return; const dx = cursor.x - clip.base.x, dy = cursor.y - clip.base.y, f = q => ({ x: q.x + dx, y: q.y + dy }); const out = [];
  edit(clip.items.length + ' pasted.', () => { for (const i of clip.items) { const e = JSON.parse(JSON.stringify(i.e)); e.lv = i.k === 'd' ? dlv() : cur; if (i.k === 'wall') { e.id = uid('W'); P.walls.push(e); for (const o of i.ops) P.openings.push({ ...o, id: uid('O'), wall: e.id }) } else if (i.k === 'col') { e.id = uid('C'); P.columns.push(e) } else { e.id = uid('D'); P.draft.push(e) } xf(i.k, e, f, false, 1, 0); out.push({ k: i.k, id: e.id }) } }); S = out; changed() }
addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName; if ($('#modal').classList.contains('on')) { if (e.key === 'Escape') closeModal(); return }
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
  if (mod && k === 'y') { e.preventDefault(); return redo() }
  const fk = { F3: 'osnap', F8: 'ortho', F9: 'snap', F10: 'polar' }[e.key]; if (fk) { e.preventDefault(); return $(`[data-f=${fk}]`).click() }
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (mod && k === 'c') { e.preventDefault(); return copyClip() }
  if (mod && k === 'v') { e.preventDefault(); return pasteClip() }
  if (mod && k === 'a') { e.preventDefault(); S = allOnLevel(); return afterSelect() }
  if (e.key === 'Escape') return cancel();
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.length && (tool === 'select' || st.step === 'pick')) { e.preventDefault(); return eraseSel() }
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return command('') }
  if (!mod && !e.altKey && e.key.length === 1) $('#cmd').focus();
});

/* ---------------- side & properties panels ---------------- */
function renderSide() {
  const lvs = [...P.levels].sort((a, b) => b.elev - a.elev), q = quantities(P), nd = P.draft.filter(d => d.lv === dlv()).length;
  $('#side').innerHTML = `<h3>Storeys</h3>${lvs.map(l => `<div class="lv" data-lv="${esc(l.id)}" aria-current="${l.id === cur && !F.found && !F.view && !F.lit}"><b>${esc(l.name)}</b><span class="mono">+${nf(l.elev)}</span></div>`).join('')}
  ${P.fix.some(f => ABOVE.has(f.k)) ? `<div class="lv" data-lit aria-current="${!!F.lit && !F.found && !F.view}"><b>Lighting plan</b><span class="mono">${P.fix.filter(f => ABOVE.has(f.k)).length}</span></div>` : ''}
  ${vwRow({ t: 'terr' }, 'Terrain')}
  <div class="lv" data-stl aria-current="${!!v3s.steel}"><b>Steel</b><span class="mono">${v3s.steel ? 'on' : 'off'}</span></div>
  <div class="lv" data-fnd aria-current="${F.found && !F.view}"><b>Foundations</b><span class="mono">${nf(foundSet(P).gl - foundSet(P).depth)}</span></div>
  ${vwRow({ t: 'roof' }, 'Roof plan')}
  <button class="b" id="addLv" style="width:100%">+ Add storey above</button>
  <h3>Steel drawings</h3>${vwRow({ t: 'det' }, 'Steel details')}${vwRow({ t: 'frame' }, 'Beam and column plan')}${P.steel?.slab ? vwRow({ t: 'slab' }, 'Roof slab steel plan') : ''}
  <h3>Sections and elevations</h3>${Object.keys(SIDES).map(k => vwRow({ t: 'el', side: k }, SIDES[k][0])).join('')}${P.sections.map(q => vwRow({ t: 'sec', id: q.id }, q.name)).join('')}<button class="b" id="addSec" style="width:100%">+ Cut a new section</button>
  ${P.src ? `<h3>Drawing</h3><p class="note" style="margin:0 0 6px;overflow-wrap:anywhere">${esc(P.src.file)}</p><button class="b ${P.src.v < IMPORT_V ? 'p' : ''}" id="srcGo" style="width:100%">${P.src.v < IMPORT_V ? 'Rebuild with the latest reading' : 'Rebuild from this drawing'}</button>` : ''}
  <h3 id="layers">Layers</h3><div class="lys">${P.layers.map(l => `<div class="ly" data-ly="${esc(l.id)}" aria-current="${l.id === P.curLayer}"><input type="color" value="${esc(l.color)}" data-lyc aria-label="Layer colour"><input class="lyn" value="${esc(l.name)}" data-lyn aria-label="Layer name"><button class="ib ${l.on !== false ? 'on' : ''}" data-lyon title="Show or hide">${l.on !== false ? 'ON' : 'OFF'}</button><button class="ib ${l.lock ? 'lk' : ''}" data-lylk title="Lock or unlock">${l.lock ? 'LOCK' : 'OPEN'}</button></div>`).join('')}</div>
  <button class="b" id="addLy" style="width:100%">+ New layer</button><p class="note" style="margin:4px 0 0">Tap a layer's row to draw on it. Walls, doors and windows are always shown.</p>
  ${Object.keys(P.blocks || {}).length ? `<h3>Blocks</h3><div class="tree">${Object.keys(P.blocks).map(n => `<div data-blk="${esc(n)}"><span>${esc(n)}</span><span class="mono">Place</span></div>`).join('')}</div>` : ''}
  <h3>On this storey</h3><div class="tree">${P.walls.filter(w => w.lv === cur).map((w, i) => `<div data-s="wall:${esc(w.id)}" class="${isSel('wall', w.id) ? 'sel' : ''}"><span>Wall ${i + 1}</span><span class="mono">${nf(wallLen(w))} m</span></div>`).join('')}
  ${P.openings.filter(o => P.walls.find(w => w.id === o.wall)?.lv === cur).map((o, i) => `<div data-s="open:${esc(o.id)}" class="${isSel('open', o.id) ? 'sel' : ''}"><span>${o.kind === 'door' ? 'Door' : 'Window'} ${i + 1}</span><span class="mono">${Math.round(o.w * 1000)}</span></div>`).join('')}
  ${P.columns.filter(c => c.lv === cur && stiffSeen(c)).sort((a, b) => !!a.sh - !!b.sh).map((c, i) => `<div data-s="col:${esc(c.id)}" class="${isSel('col', c.id) ? 'sel' : ''}"><span>${c.sh ? 'Stiffener' : 'Column'} ${i + 1}</span><span class="mono">${c.sh ? c.sh.length > 6 ? 'T' : c.sh.length > 4 ? 'L' : '' : Math.round(c.s * 1000)}</span></div>`).join('')}
  ${P.pave.filter(a => a.lv === cur).map(a => `<div data-s="pave:${esc(a.id)}" class="${isSel('pave', a.id) ? 'sel' : ''}"><span>${a.kind === 'ramp' && !a.cover ? 'Ramp' : esc(a.name || 'Paving')}</span><span class="mono">${a.kind === 'parts' ? a.m.length + ' no.' : a.kind === 'rail' || a.kind === 'beam' || a.kind === 'rwall' ? nf(D(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1])) + ' m' : a.kind === 'ramp' ? nf(rampSlope(a).run) + ' m' : a.kind === 'stair' ? a.n + ' risers' : nf(paveArea(a), 0) + ' m²'}</span></div>`).join('')}
  ${nd ? `<div data-alld><span>Drawing items</span><span class="mono">${nd}</span></div>` : ''}</div>
  <h3>Building quantities</h3><div class="qty"><span>Wall length</span><b>${nf(q.wallLen)} m</b><span>Net wall area</span><b>${nf(q.wallArea)} m²</b><span>Wall volume</span><b>${nf(q.wallVol)} m³</b><span>Doors / windows</span><b>${q.doors} / ${q.windows}</b><span>Columns</span><b>${q.cols}</b>${q.stiff ? `<span>Stiffener columns</span><b>${q.stiff} (${nf(q.stiffVol)} m³)</b>` : ''}${['wc', 'basin', 'trough', 'urinal', 'shower', 'board', 'tray', 'pin', 'table', 'chair', 'range', 'fridge', 'fire', 'shelf', 'socket', 'switch', 'fan', 'light', 'lamp'].map(k => { const l = P.fix.filter(f => f.k === k), n = k === 'basin' ? l.reduce((t, f) => t + Math.max(1, f.n?.length || 0), 0) : l.length; return n ? `<span>${{ wc: 'Toilets', basin: 'Basins and sinks', trough: 'Wash troughs', urinal: 'Urinals', shower: 'Showers', board: 'White boards', tray: 'Slop and mop sinks', pin: 'Pin boards', table: 'Tables', chair: 'Chairs', range: 'Cookers', fridge: 'Freezers and fridges', fire: 'Fire extinguishers', shelf: 'Shelves', socket: 'Double sockets', switch: 'Light switch plates', fan: 'Ceiling fans', light: 'Light panels', lamp: 'Round ceiling lights' }[k]}</span><b>${n}</b>` : '' }).join('')}<span>Floor slab area</span><b>${nf(q.slabArea)} m²</b>${q.paveArea ? `<span>Paving area</span><b>${nf(q.paveArea)} m²</b><span>Paving concrete</span><b>${nf(q.paveVol)} m³</b>` : ''}${q.roofArea ? `<span>Roof slab area</span><b>${nf(q.roofArea)} m²</b><span>Roof concrete</span><b>${nf(q.roofVol)} m³</b>` : ''}${q.beamLen ? `<span>Roof beams</span><b>${nf(q.beamLen)} m (${nf(q.beamVol)} m³)</b>` : ''}${q.gbLen ? `<span>Ground beams</span><b>${nf(q.gbLen)} m (${nf(q.gbVol)} m³)</b>` : ''}${q.railLen ? `<span>Handrail</span><b>${nf(q.railLen)} m</b>` : ''}${q.stairs ? `<span>Stairs</span><b>${q.stairs} (${nf(q.stairVol)} m³)</b>` : ''}${q.ramps ? `<span>Ramps</span><b>${q.ramps} (${nf(q.rampVol)} m³)</b>` : ''}${q.rw ? `<span>Retaining walls</span><b>${nf(q.rw.len)} m</b><span>Their blockwork</span><b>${nf(q.rw.block)} m²</b><span>Their belt beams and stiffeners</span><b>${nf(q.rw.conc)} m³</b><span>Their footings</span><b>${nf(q.rw.foot)} m³</b>` : ''}${q.fw ? `<span>Foundation, walk and link way walls</span><b>${nf(q.fw.len)} m (${nf(q.fw.block)} m²)</b><span>Their footings</span><b>${nf(q.fw.foot)} m³</b>` : ''}${q.sheet ? `<span>Roof sheeting</span><b>${nf(q.sheet)} m²</b>` : ''}${Object.entries(q.parts || {}).map(([n, v]) => `<span>${esc(n)}</span><b>${v.n} no., ${nf(v.len, 0)} m</b>`).join('')}${Object.entries(q.outside || {}).map(([n, v]) => `<span>${esc(n)}</span><b>${v}</b>`).join('')}</div>`;
  $('#hLv').textContent = F.view ? viewName() : (F.found ? 'Foundations' : F.lit ? 'Lighting plan' : level(P, cur).name) + ' · ' + (P.layers.find(l => l.id === P.curLayer)?.name || '0');
  document.querySelectorAll('[data-vw]').forEach(d => d.onclick = () => setView(JSON.parse(d.dataset.vw))); if ($('#addSec')) $('#addSec').onclick = () => { if (F.view) setView(null); F.found = false; renderSide(); setTool('section') }; if ($('#srcGo')) $('#srcGo').onclick = () => rebuildFromDrawing();
  $('[data-stl]').onclick = () => setSteel(!v3s.steel); if ($('[data-lit]')) $('[data-lit]').onclick = () => { F.view = null; F.found = false; F.lit = true; const f = P.fix.find(f => ABOVE.has(f.k)); if (!P.fix.some(q => ABOVE.has(q.k) && q.lv === cur)) cur = f.lv; S = []; setTool('select'); if ($('#stage').classList.contains('v3d') || !$('#stage').classList.contains('plan')) $('[data-v=plan]').click(); renderSide(); renderProps(); fitPlan(); rebuild3D() };
  $('[data-fnd]').onclick = () => { F.view = null; F.lit = false; F.found = true; cur = [...P.levels].sort((a, b) => a.elev - b.elev)[0].id; S = []; setTool(tool === 'select' ? 'select' : tool); renderSide(); renderProps(); fitPlan(); rebuild3D() };
  document.querySelectorAll('[data-lv]').forEach(d => d.onclick = () => { F.found = false; F.view = null; F.lit = false; cur = d.dataset.lv; S = []; setTool(tool === 'select' ? 'select' : tool); renderSide(); renderProps(); fitPlan(); rebuild3D() });
  $('#addLv').onclick = () => { const top = [...P.levels].sort((a, b) => b.elev - a.elev)[0], id = uid('L');
    edit('Storey added.', () => P.levels.push({ id, name: P.levels.length === 1 ? 'First floor' : 'Floor ' + (P.levels.length + 1), elev: r3(top.elev + top.height + (P.settings.slabT || 0.15)), height: top.height })); cur = id; renderSide(); renderProps(); drawPlan() };
  document.querySelectorAll('[data-s]').forEach(d => d.onclick = () => { const [k, id] = d.dataset.s.split(':'); setTool('select'); S = [{ k, id }]; afterSelect() });
  document.querySelectorAll('[data-blk]').forEach(d => d.onclick = () => { P.lastBlock = d.dataset.blk; setTool('insert') });
  const alld = $('[data-alld]'); if (alld) alld.onclick = () => { setTool('select'); S = P.draft.filter(editable).map(d => ({ k: 'd', id: d.id })); afterSelect() };
  document.querySelectorAll('[data-ly]').forEach(row => { const l = P.layers.find(x => x.id === row.dataset.ly);
    row.onclick = e => { if (e.target.closest('input,button')) return; P.curLayer = l.id; changed() };
    row.querySelector('[data-lyc]').onchange = e => edit('Layer colour changed.', () => l.color = e.target.value);
    row.querySelector('[data-lyn]').onchange = e => edit('Layer renamed.', () => l.name = e.target.value.trim() || l.name);
    row.querySelector('[data-lyon]').onclick = () => { if (l.id === P.curLayer && l.on !== false) return toast('That is the current layer — pick another layer first'); edit(null, () => l.on = l.on === false) };
    row.querySelector('[data-lylk]').onclick = () => edit(null, () => l.lock = !l.lock); });
  $('#addLy').onclick = () => { const id = uid('Y'); edit('Layer added.', () => { P.layers.push({ id, name: 'Layer ' + P.layers.length, color: ['#f87171', '#60a5fa', '#e879f9', '#22d3ee', '#4ade80', '#facc15'][P.layers.length % 6], on: true, lock: false }); P.curLayer = id }) };
}
function field(lbl, key, val, opt = {}) { return `<label class="f">${esc(lbl)}${opt.sel ? `<select data-k="${key}">${opt.sel.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<input data-k="${key}" value="${esc(val)}" inputmode="${opt.text ? 'text' : 'decimal'}" ${opt.ph ? `placeholder="${esc(opt.ph)}"` : ''}>`}</label>` }
const HELP = `<details><summary>How to draw</summary><p class="note">Pick a tool from the bar above the plan or the rail on the left, or just start typing a command and press Enter or Space. Click points on the plan, or type them: a length (in the direction of the cursor), @dx,dy, @length&lt;angle, or #x,y for an exact position. Enter or right-click finishes; Enter on an empty line repeats the last command; Esc cancels. Modify tools work on what is selected — select first, or start the tool and pick objects, then press Enter. Drag left-to-right for a window selection (only objects fully inside), right-to-left for a crossing selection (anything it touches). Drag a blue grip to stretch. Closed shapes (rectangles, closed polylines, polygons, circles, ellipses) can be filled with a material — concrete, timber, steel, earth and more — from their properties. Import drawings, on the top bar, builds the walls, doors and windows from a PDF drawing set exported from AutoCAD or Revit: it finds the floor plans, works out each one's scale from its dimensions, puts each block in its place using the overall plan, builds a named open area (such as OPEN AREA) as concrete paving with its ramps and the walkway around it, and takes the wall height and floor level from the sections. It then lines up the foundation plans, roof plan, details and door and window legends with the floor plans, and adds the footing sizes, columns, roof outline, corridor level, handrails and real opening sizes they show; the import window lists what each sheet added. Untick anything you don't want before pressing Build it, then check the walls against the faint drawing underneath (hide it under Drawing settings) and fix what it missed with the drawing tools. The drawing is kept with the project on this computer, so it never has to be chosen again: when KEYSTONE gets better at reading drawings it offers to rebuild, keeping anything you changed yourself. DRAWING at the bottom shows or hides the original under the walls, BEAMS shows the beams over, and DIMS shows wall lengths. Roof plan, elevations and sections are listed under the storeys; they are drawn from the model and follow your changes. Use + Cut a new section (SE) to make your own: click the start, the end, then the side to look towards. Walk inside, in the 3D view, puts you in the building at eye height: W A S D or the arrow keys walk, dragging looks round, clicking the floor takes you there, and doors stand open. Play tour walks you through every room by itself, and Save as video records it. Paint, beside it, opens the colours: pick one and click walls, doors or anything else, or set the colour of every outside wall, inside wall and so on at once; it works while walking too, and shows the area to paint. Plans and sections zoom with the wheel, by pinching, or with the + and − buttons. The Library button holds ready-made doors, windows, columns, beams, ramps, handrails and slabs: pick one, press Use, then click on the plan. Sizes read from an imported drawing set are added to it, and you can add your own by selecting something on the plan first. Beam (BM), Ramp (RP), Handrail (HR), Paving (PV) and Roof slab (RS) are also on the bar above the plan. Click Foundations under the storeys to see the footings worked out from the ground floor walls and columns, change their sizes, and get excavation and concrete quantities. Ctrl+C / Ctrl+V copy and paste at the cursor, Ctrl+A selects everything on the storey. F3 object snaps, F8 ortho, F9 grid snap, F10 polar (15° steps). Move around: drag with the wheel button, right button or two fingers; scroll or pinch to zoom. The thin bars beside the drawing hide and show the panels at the sides. In 3D, take hold of the building and drag to slide it anywhere. Drag on the land or sky beside it to turn and tilt it, right over the top or underneath and all the way round. Fit stands it up straight again. The right button always turns, about the spot you put it on, and the wheel button (or Shift with the left button) always slides. On a touch screen one finger does the same, and two fingers slide and zoom. The arrow keys move it too, and turn it with Shift. The bar down the right side slides the picture up and down. Fit puts the view back. Scrolling zooms towards the pointer, the + and − buttons zoom, and double-clicking a spot turns the view around it and moves in closer.</p></details>
<details><summary>Command list</summary><p class="note mono" style="line-height:1.7">L line · PL polyline · REC rectangle · C circle · A arc · POL polygon · EL ellipse · SPL spline · H hatch · T text · DLI linear dim · DAL aligned dim<br>M move · CO copy · RO rotate · MI mirror · SC scale · O offset · TR trim · EX extend · F fillet · AR array · X explode · E erase · MA match properties<br>B make block · I insert block · PLOT print to PDF / DXF export &amp; import<br>W wall · RM room · DR door · WN window · COL column · DI distance · LA layers · Z zoom all · U undo</p></details>`;
function draftProps(e) {
  const lyrs = P.layers.map(l => [l.id, l.name]), base = field('Layer', 'layer', e.layer || '0', { sel: lyrs }) + `<div class="g2">${field('Colour', 'color', e.color || '', { sel: COLORS })}${e.k === 'text' || e.k === 'hatch' || e.k === 'dim' ? '' : field('Linetype', 'lt', e.lt || 'cont', { sel: Object.entries(LTYPES).map(([k, v]) => [k, v[0]]) })}</div>`
    + (e.k === 'text' || e.k === 'hatch' ? '' : field('Lineweight (mm)', 'lw', e.lw || 0.25, { sel: LWS.map(v => [v, v.toFixed(2)]) }));
  let h = `<h3>${KIND[e.k]}</h3>`;
  if (e.k === 'line') { const L = D(e.x2 - e.x1, e.y2 - e.y1); h += `<div class="qty"><span>Length</span><b>${nf(L, 3)} m</b><span>Angle</span><b>${nf(nang(Math.atan2(e.y1 - e.y2, e.x2 - e.x1)) * 180 / Math.PI, 1)}°</b></div><p></p>` + field('Length (m)', 'len', nf(L, 3).replace(/,/g, '')) }
  if (e.k === 'pline') { const segs = segsOf('d', e), L = segs.reduce((s, g) => s + dist(g.a, g.b), 0); h += `<div class="qty"><span>Length</span><b>${nf(L, 3)} m</b>${e.closed ? `<span>Area</span><b>${nf(polyArea(e.pts))} m²</b>` : ''}<span>Corners</span><b>${e.pts.length}</b></div><p></p>` + field('Closed', 'closed', e.closed ? '1' : '0', { sel: [['1', 'Yes'], ['0', 'No']] }) }
  if (e.k === 'circle') h += field('Radius (m)', 'r', e.r) + `<div class="qty"><span>Diameter</span><b>${nf(e.r * 2, 3)} m</b><span>Area</span><b>${nf(Math.PI * e.r * e.r)} m²</b><span>Circumference</span><b>${nf(PI2 * e.r)} m</b></div><p></p>`;
  if (e.k === 'arc') h += field('Radius (m)', 'r', e.r) + `<div class="qty"><span>Arc length</span><b>${nf(e.r * nang(e.a1 - e.a0), 3)} m</b><span>Angle</span><b>${nf(nang(e.a1 - e.a0) * 180 / Math.PI, 1)}°</b></div><p></p>`;
  if (e.k === 'text') h += field('Text', 's', e.s, { text: 1 }) + `<div class="g2">${field('Height (m)', 'h', e.h)}${field('Rotation (°)', 'rotd', nf(-(e.rot || 0) * 180 / Math.PI, 1).replace(/,/g, ''))}</div>`;
  if (e.k === 'dim') h += `<div class="qty"><span>Measures</span><b>${dimText(dimG(e))} mm</b></div><p></p>` + field('Text height (m)', 'h', e.h) + field('Type', 'mode', e.mode, { sel: [['al', 'Aligned'], ['li', 'Linear (horizontal / vertical)']] });
  if (e.k === 'ellipse') h += `<div class="g2">${field('Half-length A (m)', 'rx', e.rx)}${field('Half-length B (m)', 'ry', e.ry)}</div>` + field('Rotation (°)', 'rotd', nf(-(e.rot || 0) * 180 / Math.PI, 1).replace(/,/g, '')) + `<div class="qty"><span>Area</span><b>${nf(Math.PI * e.rx * e.ry)} m²</b></div><p></p>`;
  if (e.k === 'spline') h += field('Closed', 'closed', e.closed ? '1' : '0', { sel: [['1', 'Yes'], ['0', 'No']] }) + `<div class="qty"><span>Points</span><b>${e.pts.length}</b></div><p></p>`;
  if (e.k === 'insert') h += field('Block', 'bname', e.name, { sel: Object.keys(P.blocks || {}).map(n => [n, n]) }) + `<div class="g2">${field('Scale', 'sc', e.sc || 1)}${field('Rotation (°)', 'rotd', nf(-(e.rot || 0) * 180 / Math.PI, 1).replace(/,/g, ''))}</div><button class="b" id="bExp" style="width:100%;margin-bottom:8px">Explode into separate items</button>`;
  if (e.k === 'hatch') h += `<div class="qty"><span>Area</span><b>${nf(polyArea(e.pts))} m²</b></div><p></p><div class="g2">${field('Pattern', 'pat', e.pat, { sel: Object.entries(HATCHES) })}${field('Scale', 'sc', e.sc || 1)}</div>`;
  if (['pline', 'circle', 'ellipse', 'spline'].includes(e.k)) h += `<h3>Fill</h3><div class="g2">${field('Material', 'fill', e.fill || '', { sel: [['', 'None'], ...Object.entries(HATCHES)] })}${field('Pattern scale', 'fsc', e.fsc || 1)}</div>${e.fill ? field('Fill colour', 'fc', e.fc || '', { sel: [['', 'Automatic'], ...COLORS.slice(1), ['#94a3b8', 'Grey']] }) + `<div class="qty"><span>Filled area</span><b>${nf(polyArea(fillPts(e)))} m²</b></div><p></p>` : ''}`;
  return h + base + '<button class="b" id="del" style="width:100%">Erase</button>';
}
function foundProps() {
  const FD = foundations(P), f = FD.s, q = FD.q, m3 = v => nf(v) + ' m³', types = {};
  for (const t of FD.strips) (types[t.mark] ||= { d: 'Strip ' + Math.round(t.fw * 1000) + ' × ' + Math.round(t.fd * 1000), n: 0, unit: 'm' }).n += t.girth;
  for (const p of FD.pads) (types[p.mark] ||= { d: 'Pad ' + Math.round(p.pw * 1000) + ' sq × ' + Math.round(p.pd * 1000), n: 0, unit: 'no.' }).n += 1;
  return `<h3>Foundation sizes</h3><p class="note" style="margin-top:0">Set out from the ground floor walls and columns. These are typical starting sizes, not an engineer's design: put in the sizes from the structural drawings. Click a wall or column to give it its own size.</p>
  <div class="g2">${field('Strip width (m)', 'f_fw', f.fw)}${field('Strip thickness (m)', 'f_fd', f.fd)}</div>
  <div class="g2">${field('Pad size (m)', 'f_pw', f.pw)}${field('Pad thickness (m)', 'f_pd', f.pd)}</div>
  <div class="g2">${field('Ground below floor (m)', 'f_gl', -f.gl)}${field('Footing depth below ground (m)', 'f_depth', f.depth)}</div>
  <div class="g2">${field('Blinding (m)', 'f_blind', f.blind)}${field('100 mm partitions', 'f_part', f.part ? '1' : '0', { sel: [['0', 'No footing'], ['1', 'Strip footing']] })}</div>
  ${field('Show in 3D and IFC', 'f_on', f.on !== false ? '1' : '0', { sel: [['1', 'Yes'], ['0', 'No']] })}
  <h3>Foundation schedule</h3><div class="qty">${Object.entries(types).map(([k, t]) => `<span>${k} · ${t.d}</span><b>${t.unit === 'm' ? nf(t.n) + ' m' : t.n + ' no.'}</b>`).join('') || '<span>No ground floor walls or columns yet</span><b></b>'}</div>
  <h3>Foundation quantities</h3><div class="qty"><span>Excavation</span><b>${m3(q.exc)}</b><span>Blinding (${Math.round(f.blind * 1000)} mm)</span><b>${m3(q.blind)}</b><span>Strip footing concrete</span><b>${m3(q.stripConc)}</b><span>Pad footing concrete</span><b>${m3(q.padConc)}</b><span>Column stubs to slab</span><b>${m3(q.stubVol)}</b><span>Foundation walls (to slab)</span><b>${nf(q.fwallArea)} m²</b><span>Backfill</span><b>${m3(q.backfill)}</b></div>
  <p class="note">Strip quantities use the wall centre-line girth (${nf(q.girth)} m). Bottom of footings ${nf(f.gl - f.depth)} m from ground floor level.</p>${HELP}`;
}
function footProps(w) { const f = foundSet(P), on = hasFooting(P, w), L = wallLen(w), fw = w.fw ?? f.fw, fd = w.fd ?? f.fd;
  return `<h3>Footing under this wall</h3>${field('Footing', 'foot', w.foot === true ? '1' : w.foot === false ? '0' : 'a', { sel: [['a', 'Automatic (' + (on ? 'strip footing' : 'none') + ')'], ['1', 'Strip footing'], ['0', 'No footing']] })}
  ${on ? `<div class="g2">${field('Width (m)', 'wfw', w.fw ?? '', { ph: nf(f.fw) })}${field('Thickness (m)', 'wfd', w.fd ?? '', { ph: nf(f.fd) })}</div><div class="qty"><span>Concrete</span><b>${nf(L * fw * fd)} m³</b><span>Excavation</span><b>${nf(L * fw * (f.depth + f.blind))} m³</b></div><p></p>` : ''}` }
function padProps(c) { const f = foundSet(P), pw = c.pw ?? f.pw, pd = c.pd ?? f.pd;
  return `<h3>Pad footing</h3><div class="g2">${field('Size (m)', 'cpw', c.pw ?? '', { ph: nf(f.pw) })}${field('Thickness (m)', 'cpd', c.pd ?? '', { ph: nf(f.pd) })}</div><div class="qty"><span>Concrete</span><b>${nf(pw * pw * pd)} m³</b><span>Excavation</span><b>${nf(pw * pw * (f.depth + f.blind))} m³</b></div><p></p>` }
function matAreas() { const a = {}; for (const d of P.draft) if (visible(d)) { const pat = d.k === 'hatch' ? d.pat : FILLABLE(d) && d.fill ? d.fill : null; if (pat) a[pat] = (a[pat] || 0) + polyArea(d.k === 'hatch' ? d.pts : fillPts(d)) }
  return Object.keys(a).length ? `<h3>Filled areas</h3><div class="qty">${Object.entries(a).map(([k, v]) => `<span>${esc(HATCHES[k] || k)}</span><b>${nf(v)} m²</b>`).join('')}</div>` : '' }
function renderProps() {
  const s = one(), el = find(s), lv = level(P, cur); let h = ''; if (brush.on) return paintPanel(); if (F.view) { $('#props').innerHTML = viewProps(); return bindViewProps() }
  if (S.length > 1) {
    const kinds = {}; for (const r of S) { const n = kindName(r); kinds[n] = (kinds[n] || 0) + 1 }
    h = `<h3>${S.length} selected</h3><div class="qty">${Object.entries(kinds).map(([k, n]) => `<span>${esc(k)}</span><b>${n}</b>`).join('')}</div><p></p>`
      + (S.some(r => r.k === 'd') ? field('Layer (drawing items)', 'mlayer', '', { sel: [['', '— keep —'], ...P.layers.map(l => [l.id, l.name])] }) + field('Colour (drawing items)', 'mcolor', '-', { sel: [['-', '— keep —'], ...COLORS] }) + field('Fill (closed shapes)', 'mfill', '-', { sel: [['-', '— keep —'], ['', 'None'], ...Object.entries(HATCHES)] }) : '')
      + `<p class="note">Use Move, Copy, Rotate, Mirror, Scale or Array on the bar above to change them together.</p><button class="b" id="del" style="width:100%">Erase all ${S.length}</button>`;
  } else if (!el && v3s.steel) h = steelProps();
  else if (!el && F.found) h = foundProps();
  else if (!el) {
    h = `<h3>Drawing settings</h3>${field('New walls', 'curType', P.curType || 'b150', { sel: Object.entries(WALL_TYPES).map(([k, v]) => [k, v.name]) })}
    <div class="g2">${field('Door width (m)', 'dW', P.defaults?.door?.w ?? 0.9)}${field('Door height', 'dH', P.defaults?.door?.h ?? 2.1)}</div>
    <div class="g2">${field('Window width', 'nW', P.defaults?.window?.w ?? 1.5)}${field('Window height', 'nH', P.defaults?.window?.h ?? 1.2)}</div>
    <div class="g2">${field('Window sill', 'nS', P.defaults?.window?.sill ?? 0.9)}${field('Column size', 'cS', dflt('col', 0.3))}</div>
    <div class="g2">${field('Text height (m)', 'tH', dflt('textH', 0.25))}${field('Dim text (m)', 'dmH', dflt('dimH', 0.2))}</div>${field('Hatch pattern', 'hP', dflt('hatch', 'ansi31'), { sel: Object.entries(HATCHES) })}
    <h3>This storey</h3>${field('Name', 'lvName', lv.name, { text: true })}<div class="g2">${field('Floor level (m)', 'lvElev', lv.elev)}${field('Wall height (m)', 'lvH', lv.height)}</div>
    ${P.levels.length > 1 ? `<button class="b" id="copyDown" style="width:100%;margin-bottom:6px">Copy walls from storey below</button><button class="b" id="delLv" style="width:100%">Delete this storey</button>` : `<button class="b" id="copyUp" style="width:100%">Add storey with these walls</button>`}
    ${matAreas()}<h3>Slabs</h3><div class="g2">${field('Slab thickness (m)', 'slabT', P.settings.slabT ?? 0.15)}${field('Hardcore under it (m)', 'hard', P.settings.hard ?? 0.15)}</div>${field('Hung ceiling, distance under the roof slab (m), 0 for none', 'ceilD', P.settings.ceilD ?? 0)}${field('Roof', 'roofSlab', P.settings.roofSlab === false ? 'no' : 'yes', { sel: [['yes', 'Flat concrete roof slab'], ['no', 'No roof (open top)']] })}${HELP}`;
  } else if (s.k === 'wall') {
    const L = wallLen(el), hh = wallH(P, el), oa = openingsOf(P, el.id).reduce((s, o) => s + o.w * o.h, 0);
    h = (F.found ? footProps(el) : '') + `<h3>Wall</h3>${field('Type', 'type', el.type, { sel: Object.entries(WALL_TYPES).map(([k, v]) => [k, v.name]) })}
    <div class="g2">${field('Length (m)', 'len', nf(L, 3).replace(/,/g, ''))}${field('Thickness (mm)', 'tmm', Math.round(el.t * 1000))}</div>
    ${field('Height (m) — blank uses storey height', 'h', el.h ?? '', { ph: nf(lv.height) })}
    <div class="qty"><span>Gross area</span><b>${nf(L * hh)} m²</b><span>Openings</span><b>${nf(oa)} m²</b><span>Net area</span><b>${nf(L * hh - oa)} m²</b><span>Volume</span><b>${nf((L * hh - oa) * el.t)} m³</b></div>
    <p></p><button class="b" id="del" style="width:100%">Delete wall</button>`;
  } else if (s.k === 'open') {
    const w = P.walls.find(x => x.id === el.wall);
    h = `<h3>${el.kind === 'door' ? 'Door' : 'Window'}${el.mark ? ' ' + esc(el.mark) : ''}</h3>${field('Kind', 'kind', el.kind, { sel: [['door', 'Door'], ['window', 'Window']] })}
    <div class="g2">${field('Width (m)', 'w', el.w)}${field('Height (m)', 'h', el.h)}</div><div class="g2">${field('Sill (m)', 'sill', el.sill)}${field('Centre from wall start', 'off', nf(el.off, 3).replace(/,/g, ''))}</div>
    ${el.kind === 'door' ? `<div class="g2">${field('Hinge', 'hs', el.hs === 'b' ? 'b' : 'a', { sel: [['a', 'This end'], ['b', 'Other end']] })}${field('Opens', 'sw', el.sw === -1 ? '-1' : '1', { sel: [['1', 'This side'], ['-1', 'Other side']] })}</div>` : ''}${el.kind === 'door' ? field('Style', 'roll', el.roll ? '1' : '', { sel: [['', 'Hinged'], ['1', 'Roller shutter']] }) : ''}${el.kind === 'window' ? field('Style', 'louv', el.louv ? '1' : '', { sel: [['', 'Glass'], ['1', 'Louvre blades']] }) : ''}<p class="note">Wall is ${nf(wallLen(w))} m long.</p><button class="b" id="del" style="width:100%">Delete</button>`;
  } else if (s.k === 'col') {
    h = (F.found ? padProps(el) : '') + `<h3>${el.sh ? 'Stiffener column' : 'Column'}</h3>${el.sh ? '<p class="note" style="margin-top:0">Concrete column built into the wall, the same thickness as the blocks.</p>' : field('Size (m)', 's', el.s)}<div class="g2">${field('X (m)', 'x', el.x)}${field('Y (m)', 'y', r3(-el.y))}</div><button class="b" id="del" style="width:100%">Delete column</button>`;
  } else if (s.k === 'fix') h = `<h3>${FIXN[el.k] || 'Fitting'}</h3><div class="g2">${field('Along the wall (m)', 'fxW', el.w)}${field('Out from it (m)', 'fxD', el.d)}</div>${field('Height (m)', 'fxH', el.h)}<button class="b" id="del" style="width:100%">Delete</button>`;
  else if (s.k === 'pave') h = paveProps(el);
  else h = draftProps(el);
  $('#props').innerHTML = h;
  if (P.steel && el && (s.k === 'col' || (s.k === 'pave' && el.kind === 'beam'))) { const m = marksOf(P), k = (s.k === 'col' ? m.col : m.beam).get(el.id)?.mark; if (k) { const b = document.createElement('button'); b.className = 'b p'; b.style.cssText = 'width:100%;margin-top:8px'; b.textContent = 'See its steel (' + k + ')'; b.onclick = () => { setView({ t: 'det' }); F.detAt = k; fitPlan() }; $('#props').append(b) } }
  bindSteel(); $('#props').querySelectorAll('[data-k]').forEach(inp => inp.onchange = () => setProp(inp.dataset.k, inp.value));
  if ($('#del')) $('#del').onclick = eraseSel;
  if ($('#bExp')) $('#bExp').onclick = explodeSel;
  if ($('#copyDown')) $('#copyDown').onclick = () => copyStorey();
  if ($('#copyUp')) $('#copyUp').onclick = () => { $('#addLv').click(); copyStorey() };
  if ($('#delLv')) $('#delLv').onclick = () => { if (P.levels.length < 2) return; const id = cur; edit('Storey deleted.', () => { const ws = P.walls.filter(w => w.lv === id).map(w => w.id); P.levels = P.levels.filter(l => l.id !== id); P.walls = P.walls.filter(w => w.lv !== id); P.openings = P.openings.filter(o => !ws.includes(o.wall)); P.columns = P.columns.filter(c => c.lv !== id); P.draft = P.draft.filter(d => d.lv !== id) }); cur = P.levels[0].id; changed() };
}
function copyStorey() { const lvs = [...P.levels].sort((a, b) => a.elev - b.elev), i = lvs.findIndex(l => l.id === cur); if (i < 1) return toast('No storey below to copy');
  const src = lvs[i - 1].id; edit('Walls copied from ' + lvs[i - 1].name + '.', () => { const map = {}; for (const w of P.walls.filter(w => w.lv === src)) { const id = uid('W'); map[w.id] = id; P.walls.push({ ...w, id, lv: cur }) }
    for (const o of P.openings.filter(o => map[o.wall])) P.openings.push({ ...o, id: uid('O'), wall: map[o.wall], ...(o.kind === 'door' && o.sill === 0 ? { kind: 'window', sill: 0.9, h: 1.2 } : {}) });
    for (const c of P.columns.filter(c => c.lv === src)) P.columns.push({ ...c, id: uid('C'), lv: cur }) }) }
function setProp(k, v) {
  const num = parseFloat(String(v).replace(/[^0-9.\-]/g, '')), s = one(), el = find(s), lv = level(P, cur);
  const ok = (x, lo, hi) => isFinite(x) && x >= lo && x <= hi;
  if (s?.k === 'open' && el && k === 'hs') return edit('Door hinge changed.', () => el.hs = v);
  if (s?.k === 'open' && el && k === 'sw') return edit('Door swing changed.', () => el.sw = +v);
  if (s?.k === 'fix' && el && { fxW: 1, fxD: 1, fxH: 1 }[k]) { if (!ok(num, 0.05, 20)) return toast('Please enter a sensible size'); return edit('Size set.', () => el[{ fxW: 'w', fxD: 'd', fxH: 'h' }[k]] = num) }
  if (s?.k === 'open' && el && k === 'roll') return edit('Door style changed.', () => { if (v) el.roll = true; else delete el.roll });
  if (s?.k === 'open' && el && k === 'louv') return edit('Window style changed.', () => { if (v) el.louv = true; else delete el.louv });
  if (s?.k === 'pave' && el && ['pvName', 'pvTop', 'pvT', 'rpLow', 'rpHigh', 'rfBase', 'rfUp', 'rlH', 'rlB2', 'exL', 'exD', 'exH', 'exB', 'bmW', 'bmD', 'stF', 'stW', 'stG', 'stN', 'stLo', 'stHi', 'stR', 'stS', 'stD'].includes(k)) {
    if (/^st/.test(k)) { const go = (m, f) => edit(m, () => { f(); reshape(el) }); if (k === 'stF') return go('Stair form changed.', () => { el.form = v; if (v !== 'I' && el.n < 4) el.n = 4 }); if (k === 'stR') return edit('Stair rails changed.', () => el.rails = v); if (k === 'stS') return edit('Stair changed.', () => { if (v) el.solid = true; else delete el.solid }); if (k === 'stD') return edit('Stair turned the other way.', () => { const f = frame(el); el.pts = outline(f.mid, f.u, el, -f.side) }); if (k === 'stW' && ok(num, 0.5, 6)) return go('Stair width set.', () => el.w = num); if (k === 'stG' && ok(num, 0.15, 1)) return go('Tread set.', () => el.g = num); if (k === 'stN' && ok(num, el.form === 'I' ? 2 : 4, 60)) return go('Risers set.', () => el.n = Math.round(num)); if (k === 'stLo' && ok(num, -20, 50) && num < el.high) return go('Stair level set.', () => { el.low = num; el.n = risersFor(el.high - num) }); if (k === 'stHi' && ok(num, -20, 50) && num > el.low) return go('Stair level set.', () => { el.high = num; el.n = risersFor(num - el.low) }); return toast('Please enter a sensible number') }
    if (k === 'bmW' && ok(num, 0.05, 2)) return edit('Beam width set.', () => el.w = num);
    if (k === 'bmD' && ok(num, Math.max(0.05, (el.over || 0) + 0.01), 3)) return edit('Beam depth set.', () => el.d = num);
    if (k === 'rfBase' && ok(num, -20, 50)) return edit('Level set.', () => el.base = num);
    if (k === 'rfUp' && ok(num, 0, 3)) return edit('Upstand set.', () => el.up = num);
    if ((k === 'exL' || k === 'exD') && ok(num, 2, 200)) return edit('Size set.', () => { const q = existing(el), [A, B, , E] = el.pts, L = k === 'exL' ? num : q.L, W = k === 'exD' ? num : q.W, u = [(B[0] - A[0]) / q.L * L, (B[1] - A[1]) / q.L * L], v = [(E[0] - A[0]) / q.W * W, (E[1] - A[1]) / q.W * W]; el.pts = [A, [A[0] + u[0], A[1] + u[1]], [A[0] + u[0] + v[0], A[1] + u[1] + v[1]], [A[0] + v[0], A[1] + v[1]]].map(p => p.map(r3)) });
    if (k === 'exH' && ok(num, 1, 30)) return edit('Height set.', () => el.h = num); if (k === 'exB' && ok(num, -50, 50)) return edit('Level set.', () => el.base = num);
    if (k === 'rlB2' && ok(num, -20, 50)) return edit('Level set.', () => { if (Math.abs(num - el.base) < 0.005) delete el.base2; else el.base2 = num });
    if (k === 'rlH' && ok(num, 0.3, 2)) return edit('Handrail height set.', () => el.h = num);
    if (k === 'pvName') return edit('Renamed.', () => el.name = String(v).trim());
    if (k === 'pvT' && ok(num, 0.05, 1)) return edit('Slab thickness set.', () => el.t = num);
    if (k === 'pvTop' && ok(num, -20, 50)) return edit('Paving level set.', () => el.top = num);
    if (k === 'rpLow' && ok(num, -20, 50)) return edit('Ramp level set.', () => el.low = num);
    if (k === 'rpHigh' && ok(num, -20, 50)) return edit('Ramp level set.', () => el.high = num);
    return toast('Please enter a sensible number') }
  if (S.length > 1) { if (k === 'mlayer' && v) return edit('Layer changed.', () => { for (const r of S) if (r.k === 'd') find(r).layer = v }); if (k === 'mfill' && v !== '-') return edit('Fill changed.', () => { for (const r of S) { const d = find(r); if (d && r.k === 'd' && (FILLABLE(d) || d.k === 'pline')) { if (v) { d.fill = v; if (d.k === 'pline') d.closed = true } else delete d.fill } } }); if (k === 'mcolor' && v !== '-') return edit('Colour changed.', () => { for (const r of S) if (r.k === 'd') find(r).color = v || undefined }); return }
  if (k.startsWith('st_')) return setSteelSize(k.slice(3), v);
  if (k.startsWith('f_')) { const key = k.slice(2), f = (P.found ||= {});
    if (key === 'part') return edit(null, () => f.part = v === '1'); if (key === 'on') return edit(null, () => f.on = v === '1');
    if (key === 'gl' && ok(num, 0, 5)) return edit('Ground level set.', () => f.gl = -num);
    if (['fw', 'fd', 'pw', 'pd', 'depth', 'blind'].includes(key) && ok(num, key === 'blind' ? 0 : 0.05, 10)) return edit('Foundation size changed.', () => f[key] = num);
    return toast('Please enter a sensible number') }
  if (s?.k === 'wall' && ['foot', 'wfw', 'wfd'].includes(k)) {
    if (k === 'foot') return edit(null, () => { if (v === 'a') delete el.foot; else el.foot = v === '1' });
    const key = k === 'wfw' ? 'fw' : 'fd'; return edit('Footing size changed.', () => { if (String(v).trim() === '') delete el[key]; else if (ok(num, 0.05, 10)) el[key] = num }) }
  if (s?.k === 'col' && ['cpw', 'cpd'].includes(k)) { const key = k === 'cpw' ? 'pw' : 'pd'; return edit('Pad size changed.', () => { if (String(v).trim() === '') delete el[key]; else if (ok(num, 0.05, 10)) el[key] = num }) }
  if (S.length <= 1 && el && s.k === 'd' && ['fill', 'fsc', 'fc'].includes(k)) {
    if (k === 'fill') return edit(null, () => { if (v) { el.fill = v; if (el.k === 'pline') el.closed = true } else delete el.fill });
    if (k === 'fc') return edit(null, () => { if (v) el.fc = v; else delete el.fc });
    if (ok(num, 0.05, 100)) return edit(null, () => el.fsc = num); return toast('Please enter a sensible number') }
  if (!el) {
    if (k === 'curType') { P.curType = v; return changed() }
    const d = P.defaults; d.door ||= { w: 0.9, h: 2.1, sill: 0 }; d.window ||= { w: 1.5, h: 1.2, sill: 0.9 };
    const map = { dW: ['door', 'w'], dH: ['door', 'h'], nW: ['window', 'w'], nH: ['window', 'h'], nS: ['window', 'sill'] };
    if (map[k] && ok(num, 0, 6)) { d[map[k][0]][map[k][1]] = num; delete d[map[k][0]].mark; return changed() }
    if (k === 'cS' && ok(num, 0.1, 2)) { d.col = num; return changed() }
    if (k === 'tH' && ok(num, 0.01, 10)) { d.textH = num; return changed() }
    if (k === 'dmH' && ok(num, 0.01, 10)) { d.dimH = num; return changed() }
    if (k === 'hP') { d.hatch = v; return changed() }
    if (k === 'lvName') return edit('Storey renamed.', () => lv.name = v.trim() || lv.name);
    if (k === 'lvElev' && ok(num, -10, 200)) return edit('Floor level set.', () => lv.elev = num);
    if (k === 'lvH' && ok(num, 1.5, 20)) return edit('Wall height set.', () => lv.height = num);
    if (k === 'slabT' && ok(num, 0.05, 1)) return edit('Slab thickness set.', () => P.settings.slabT = num);
    if (k === 'ceilD' && ok(num, 0, 2)) return edit(num ? 'Ceiling height set.' : 'Ceiling removed.', () => P.settings.ceilD = num);
    if (k === 'hard' && ok(num, 0, 2)) return edit('Hardcore thickness set.', () => P.settings.hard = num);
    if (k === 'roofSlab') return edit(null, () => P.settings.roofSlab = v === 'yes');
    return toast('Please enter a sensible number');
  }
  if (s.k === 'wall') {
    if (k === 'type') return edit('Wall type changed.', () => { el.type = v; el.t = WALL_TYPES[v].t });
    if (k === 'tmm' && ok(num, 50, 1000)) return edit('Thickness changed.', () => el.t = num / 1000);
    if (k === 'h') return edit('Height changed.', () => { if (String(v).trim() === '') delete el.h; else if (ok(num, 0.3, 30)) el.h = num });
    if (k === 'len' && ok(num, 0.1, 500)) { const L = wallLen(el), ux = (el.x2 - el.x1) / L, uy = (el.y2 - el.y1) / L, ox = el.x2, oy = el.y2;
      return edit('Length changed.', () => { el.x2 = r3(el.x1 + ux * num); el.y2 = r3(el.y1 + uy * num); for (const w of P.walls) if (w !== el && w.lv === el.lv) for (const kk of [1, 2]) if (same(w['x' + kk], ox) && same(w['y' + kk], oy)) { w['x' + kk] = el.x2; w['y' + kk] = el.y2 } }) }
  } else if (s.k === 'open') {
    if (k === 'kind') return edit(null, () => { el.kind = v; if (v === 'door') el.sill = 0 });
    if (['w', 'h', 'sill', 'off'].includes(k) && ok(num, 0, 50)) return edit(null, () => el[k] = num);
  } else if (s.k === 'col') {
    if (k === 'y' && ok(num, -1e4, 1e4)) return edit(null, () => el.y = -num);
    if (['s', 'x'].includes(k) && ok(num, k === 's' ? 0.1 : -1e4, 1e4)) return edit(null, () => el[k] = num);
  } else {
    if (k === 'layer') return edit('Layer changed.', () => el.layer = v);
    if (k === 'color') return edit(null, () => { if (v) el.color = v; else delete el.color });
    if (k === 'lt') return edit(null, () => el.lt = v);
    if (k === 'lw') return edit(null, () => el.lw = +v);
    if (k === 's') return edit('Text changed.', () => el.s = v || el.s);
    if (k === 'rotd' && ok(num, -360, 360)) return edit(null, () => el.rot = -num * Math.PI / 180);
    if (k === 'mode') return edit(null, () => el.mode = v);
    if (k === 'pat') return edit(null, () => el.pat = v);
    if (k === 'closed') return edit(null, () => el.closed = v === '1');
    if (k === 'sc' && ok(num, 0.05, 100)) return edit(null, () => el.sc = num);
    if (k === 'h' && ok(num, 0.01, 20)) return edit(null, () => el.h = num);
    if ((k === 'rx' || k === 'ry') && ok(num, 0.001, 1e4)) return edit(null, () => el[k] = num);
    if (k === 'bname' && P.blocks?.[v]) return edit(null, () => el.name = v);
    if (k === 'r' && ok(num, 0.001, 1e4)) return edit(null, () => el.r = num);
    if (k === 'len' && ok(num, 0.001, 1e4)) { const L = D(el.x2 - el.x1, el.y2 - el.y1) || 1; return edit('Length changed.', () => { el.x2 = r3(el.x1 + (el.x2 - el.x1) / L * num); el.y2 = r3(el.y1 + (el.y2 - el.y1) / L * num) }) }
  }
  toast('Please enter a sensible number'); renderProps();
}

/* ---------------- 3D ---------------- */
const c3 = $('#v3'); let R = null;
try { R = new THREE.WebGLRenderer({ canvas: c3, antialias: true }); R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.05 } catch (e) { R = null; $('#p3').insertAdjacentHTML('beforeend', '<p class="note" style="position:absolute;inset:auto 12px 12px 12px;background:#0a0f1a;padding:10px;border-radius:8px">3D could not start on this device (WebGL is off). The plan, quantities, saving and IFC export still work.</p>') }
const scene = new THREE.Scene(); scene.background = new THREE.Color('#cfe0f1');
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 2000); camera.position.set(18, 14, 22);
const ctl = R ? new OrbitControls(camera, c3) : null; if (ctl) { ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI - 0.01; ctl.zoomToCursor = true; ctl.minDistance = 0; ctl.maxDistance = Infinity; ctl.zoomSpeed = 1.4 }
const sky = new THREE.HemisphereLight(0xffffff, 0x8a8f7a, 1.1); scene.add(sky);
const roomLight = new THREE.AmbientLight(0xfff8ee, 0); scene.add(roomLight); // rooms are lit while walking inside, each wall direction a little differently so corners read
const fillA = new THREE.DirectionalLight(0xfff6e8, 0), fillB = new THREE.DirectionalLight(0xe6eefc, 0); fillA.position.set(1, 0.75, 0.38); fillB.position.set(-0.45, 0.35, -1); scene.add(fillA, fillB);
function lightRooms(on) { sky.groundColor.set(on ? 0xd9d8d4 : 0x8a8f7a); roomLight.intensity = on ? 0.55 : 0; fillA.intensity = on ? 1.0 : 0; fillB.intensity = on ? 0.75 : 0 }
const sun = new THREE.DirectionalLight(0xfff4e0, 2.2); sun.castShadow = true; sun.shadow.mapSize.set(R && R.capabilities.maxTextureSize >= 8192 && !matchMedia('(pointer:coarse)').matches ? 4096 : 2048, 2048); sun.shadow.mapSize.height = sun.shadow.mapSize.width; sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.05; scene.add(sun); scene.add(sun.target);
const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), new THREE.MeshStandardMaterial({ color: '#9fae8a', roughness: 1 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.16; ground.receiveShadow = true; scene.add(ground);
const grp = new THREE.Group(); scene.add(grp);
const land = new THREE.Group(); scene.add(land); let landT = null, landKey = '';
const M = { render: new THREE.MeshStandardMaterial({ color: '#efe8da', roughness: 0.92 }), part: new THREE.MeshStandardMaterial({ color: '#f6f2ea', roughness: 0.92 }), rc: new THREE.MeshStandardMaterial({ color: '#c7c9c8', roughness: 0.85 }),
  slab: new THREE.MeshStandardMaterial({ color: '#bfc2c4', roughness: 0.9 }), roof: new THREE.MeshStandardMaterial({ color: '#a7adb3', roughness: 0.8 }), col: new THREE.MeshStandardMaterial({ color: '#d6d0c4', roughness: 0.9 }),
  frame: new THREE.MeshStandardMaterial({ color: '#e9edf1', roughness: 0.4, metalness: 0.3 }), glass: new THREE.MeshPhysicalMaterial({ color: '#8fc4e3', roughness: 0.05, transparent: true, opacity: 0.45, metalness: 0.1 }),
  blade: new THREE.MeshStandardMaterial({ color: '#c3ccd4', roughness: 0.45, metalness: 0.25 }), fwall: new THREE.MeshStandardMaterial({ color: '#a8a29e', roughness: 0.95 }), pave: new THREE.MeshStandardMaterial({ color: '#cdccc4', roughness: 0.95 }), door: new THREE.MeshStandardMaterial({ color: '#8a5a2b', roughness: 0.6 }), sel: new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.6, emissive: '#7a4a00', emissiveIntensity: 0.3 }) };
for (const [k, c, r] of [['wboard', '#fbfcfd', 0.85], ['china', '#fbfcfd', 0.25], ['bowl', '#5b6672', 0.4], ['stone', '#b9b7b0', 0.9], ['top', '#6f6a63', 0.35], ['unit', '#d9c7a8', 0.7], ['pinb', '#b98d5c', 0.95], ['woodt', '#c09a68', 0.6], ['red', '#c8201c', 0.35], ['steelw', '#c9ced3', 0.35]]) M[k] = new THREE.MeshStandardMaterial({ color: c, roughness: r });
for (const [k, f] of [['sel2', 'sel'], ['pave2', 'pave']]) { M[k] = M[f].clone(); M[k].side = THREE.DoubleSide }
// colours: what you picked for a part, else what you picked for its kind, else the plain material
const MC = new Map(), HEX = /^#[0-9a-f]{6}$/i;
const inkOf = (kind, own) => HEX.test(own || '') ? own : HEX.test(P.paint?.[kind] || '') ? P.paint[kind] : null;
// block walls left unplastered: 400 × 200 blocks with mortar lines, drawn once
const EXM = { wall: new THREE.MeshStandardMaterial({ color: '#cfc3dd', roughness: 0.95 }), roof: new THREE.MeshStandardMaterial({ color: '#8f969d', roughness: 0.8, side: THREE.DoubleSide }) }; // buildings already on the site
const WEEP = new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 1 }), PARTM = { wood: new THREE.MeshStandardMaterial({ color: '#b07a45', roughness: 0.85, side: THREE.DoubleSide }), steel: new THREE.MeshStandardMaterial({ color: '#aab4bd', roughness: 0.45, metalness: 0.5, side: THREE.DoubleSide }), conc: new THREE.MeshStandardMaterial({ color: '#c7c9c8', roughness: 0.9, side: THREE.DoubleSide }), pvc: new THREE.MeshStandardMaterial({ color: '#f4f4f1', roughness: 0.5, side: THREE.DoubleSide }), reed: new THREE.MeshStandardMaterial({ color: '#6f9a45', roughness: 0.9, side: THREE.DoubleSide }), sheet: new THREE.MeshStandardMaterial({ color: '#c8d0d6', roughness: 0.42, metalness: 0.45, side: THREE.DoubleSide }), mark: new THREE.MeshStandardMaterial({ color: '#8d8a84', roughness: 1, side: THREE.DoubleSide }) };
// a diamond grill in a frame, as one piece of bars
function grillMesh(w, h, put) { const t = 0.012, pos = [], g = [], bar = (x0, y0, x1, y1, d) => { const L = Math.hypot(x1 - x0, y1 - y0); if (L < 0.02) return; const b = new THREE.BoxGeometry(L, d, d); b.rotateZ(Math.atan2(y1 - y0, x1 - x0)); b.translate((x0 + x1) / 2, (y0 + y1) / 2, 0); g.push(b.toNonIndexed()) }, a = w / 2, b = h / 2, k = 0.16; for (let c = -a - b + k / 2; c < a + b; c += k) for (const s of [1, -1]) { const lo = Math.max(-a, s > 0 ? c - b : c - b), hi = Math.min(a, c + b); if (hi > lo) bar(lo, s * (lo - c), hi, s * (hi - c), t) } for (const s of [1, -1]) { bar(-a, s * b, a, s * b, 0.025); bar(s * a, -b, s * a, b, 0.025) }
  const n = []; for (const q of g) { pos.push(...q.attributes.position.array); n.push(...q.attributes.normal.array); q.dispose() } const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); put(new THREE.Mesh(o, M.grille ||= new THREE.MeshStandardMaterial({ color: '#2f3338', roughness: 0.5, metalness: 0.3 }))) }
// which side of a wall is open air: +1 or -1 along its left-hand side
function outSide(w, x, y) { const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1, ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, S = slabFor(P, w.lv), d = w.t / 2 + 0.4; return S.some(r => x - uy * d > r.x0 && x - uy * d < r.x1 && y + ux * d > r.z0 && y + ux * d < r.z1) ? -1 : 1 }
let BLK = null; function blockM() { if (BLK) return BLK; const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#8f8d87'; g.fillRect(0, 0, 256, 256); const S = ['#bdbab2', '#b5b2aa', '#c3c0b8', '#aeaba3']; [[0, 0, 0], [128, 0, 1], [-64, 64, 2], [64, 64, 3], [192, 64, 2], [0, 128, 1], [128, 128, 2], [-64, 192, 0], [64, 192, 1], [192, 192, 0]].forEach(([x, y, k]) => { g.fillStyle = S[k]; g.fillRect(x + 3, y + 3, 122, 58) }); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 0.8, 1 / 0.8); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return BLK = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 }) }
function paintM(base, kind, own) { const c = inkOf(kind, own); if (!c) return base; const k = base.uuid + c; if (!MC.has(k)) { const m = base.clone(); m.color.set(c); MC.set(k, m) } return MC.get(k) }
const M_V = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, vertexColors: true }), tc = new THREE.Color();
// one mesh, a colour for each face: pick(normal) says which
function tint(g, pick) { const n = g.attributes.normal, a = new Float32Array(n.count * 3); for (let i = 0; i < n.count; i++) { tc.set(pick(n.getX(i), n.getY(i), n.getZ(i))); a[i * 3] = tc.r; a[i * 3 + 1] = tc.g; a[i * 3 + 2] = tc.b } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g }
const v3s = { roof: true, cut: false, steel: false }; let rbT = 0, fitted = false;
const M_LAND = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), M_STONE = new THREE.MeshStandardMaterial({ color: '#b3aa98', roughness: 1 }), M_TRUNK = new THREE.MeshStandardMaterial({ color: '#6b5138', roughness: 1 }), M_LEAF = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true });
function drawLand(deep) { const T = terrainOf(P); landT = T; land.visible = !!T && !deep; if (!T) { landKey = ''; land.traverse(o => o.geometry?.dispose()); land.clear(); return } if (landKey === T) return; landKey = T; land.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose() }); land.clear();
  const { X, Y } = gridOf(T), nx = X.length, ny = Y.length, pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3), idx = [], G = [0.36, 0.47, 0.2], G2 = [0.47, 0.55, 0.27], E = [0.5, 0.4, 0.28], lin = v => v ** 2.2; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = (j * nx + i) * 3, x = X[i], y = Y[j], z = T.z(x, y), n = T.nat(x, y), b = bumps(x * 1.7 + 50, y * 1.7), dug = Math.min(1, Math.abs(z - n) / 0.5) * (T.away(x, y) > T.t.pad ? 0.6 : 0.1); pos[k] = x; pos[k + 1] = z - 0.012; pos[k + 2] = y; for (let c = 0; c < 3; c++) { const g = G[c] + (G2[c] - G[c]) * b; col[k + c] = lin(g + (E[c] - g) * dug) } if (i && j) { const a = j * nx + i; idx.push(a - nx - 1, a - 1, a, a - nx - 1, a, a - nx) } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, M_LAND); m.receiveShadow = true; m.userData = { k: 'land' }; land.add(m);
  const W = wallsOf(T); if (W.length) { const p = [], th = 0.35, q = (a, b, c, d) => p.push(...a, ...b, ...c, ...a, ...c, ...d); for (const w of W) { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy) || 1; let ux = -dy / L * th, uy = dx / L * th; if (T.away(w.a[0] + ux, w.a[1] + uy) < T.away(...w.a)) { ux = -ux; uy = -uy } const o = [w.a[0] - ux * 0.3, w.a[1] - uy * 0.3], e = [w.b[0] - ux * 0.3, w.b[1] - uy * 0.3], V = (c, k, h) => [c[0] + ux * k, T.gl + h, c[1] + uy * k], lo = -0.3; q(V(o, 0, lo), V(e, 0, lo), V(e, 0, w.hb), V(o, 0, w.ha)); q(V(o, 0, w.ha), V(e, 0, w.hb), V(e, 1.3, w.hb), V(o, 1.3, w.ha)); q(V(o, 1.3, w.ha), V(e, 1.3, w.hb), V(e, 1.3, lo), V(o, 1.3, lo)); q(V(o, 0, lo), V(o, 0, w.ha), V(o, 1.3, w.ha), V(o, 1.3, lo)); q(V(e, 0, lo), V(e, 1.3, lo), V(e, 1.3, w.hb), V(e, 0, w.hb)) } const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); wg.computeVertexNormals(); const sm = M_STONE; sm.side = THREE.DoubleSide; const wm = new THREE.Mesh(wg, sm); wm.castShadow = wm.receiveShadow = true; wm.userData = { k: 'land' }; land.add(wm) }
  const R0 = treesOf(T); if (R0.length) { const mx = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tr = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.6, 1, 1, 7), M_TRUNK, R0.length), lf = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), M_LEAF, R0.length * 4), cc = new THREE.Color(); R0.forEach((t, i) => { const s = t.h, a = t.r * 20; mx.compose(new THREE.Vector3(t.x, t.z + s * 0.27 - 0.2, t.y), qn.identity(), new THREE.Vector3(s * 0.028, s * 0.58, s * 0.028)); tr.setMatrixAt(i, mx); for (let k = 0; k < 4; k++) { const w = a + k * 2.1, o = k ? s * 0.17 : 0, r = s * (k ? 0.2 : 0.25) * (0.9 + ((t.r * (k + 3) * 7) % 1) * 0.3); qn.setFromAxisAngle(up, w); mx.compose(new THREE.Vector3(t.x + Math.cos(w) * o, t.z + s * (k ? 0.56 + k * 0.05 : 0.76), t.y + Math.sin(w) * o), qn, new THREE.Vector3(r, r * 0.8, r)); lf.setMatrixAt(i * 4 + k, mx); cc.setHSL(0.26 + t.r * 0.06, 0.42, 0.2 + ((t.r * 31 + k * 0.37) % 1) * 0.09); lf.setColorAt(i * 4 + k, cc) } }); for (const q of [tr, lf]) { q.castShadow = true; q.userData = { k: 'land' }; land.add(q) } } }
const soilAt = (x, y) => landT && land.visible ? landT.z(x, y) : ground.visible ? ground.position.y : -Infinity; // the ground under a point, whichever kind is showing
function rebuild3D() { clearTimeout(rbT); rbT = setTimeout(build3D, 40) }
function build3D() {
  if (!R) return; R.shadowMap.needsUpdate = true; draw3(4);
  grp.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose() }); grp.clear();
  const lvs = [...P.levels].sort((a, b) => a.elev - b.elev), ci = lvs.findIndex(l => l.id === cur), SD = P.paint && (P.paint.out || P.paint.in) ? sides(P) : null, ceil = inkOf('ceil') || '#e9e9e6';
  const add = (geo, mat, x, y, z, ry, ud) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (ry) m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; m.userData = ud || {}; grp.add(m); return m };
  lvs.forEach((lv, i) => {
    if ((v3s.cut && !walk || F.found && !v3s.steel) && i > ci) return;
    const base = lv.elev, top = i === lvs.length - 1 || (v3s.cut && !walk && i === ci);
    for (const e of extendedWalls(P, lv.id)) {
      const w = e.w, H = wallH(P, w), ry = -Math.atan2(e.uy, e.ux), isS = isSel('wall', w.id), mat = isS ? M.sel : w.type === 'b100' ? M.part : w.type === 'rc250' ? M.rc : M.render;
      const base0 = '#' + mat.color.getHexString(), sd = SD?.get(w.id), kindC = k => inkOf(k === 'in' ? 'in' : 'out') || base0, cA = sd ? kindC(sd.a) : base0, cB = sd ? kindC(sd.b) : base0, plain = isS || !w.pz?.length && !sd, pzs = isS ? [] : (w.pz || []).map(([s, f, t, c]) => [s, e.eA + f - (f < 0.01 ? e.eA : 0), e.eA + t + (t > e.L - 0.01 ? 9 : 0), c]);
      const piece = (a, b, y0, y1) => { if (!pzs.length) return bit(a, b, y0, y1); const c = [a, b]; for (const z of pzs) for (const q of [z[1], z[2]]) if (q > a + 0.01 && q < b - 0.01) c.push(q); c.sort((p, q) => p - q); for (let i = 0; i + 1 < c.length; i++) bit(c[i], c[i + 1], y0, y1) };
      const bit = (a, b, y0, y1) => { if (b - a < 0.005 || y1 - y0 < 0.005) return; const m = (a + b) / 2, g = new THREE.BoxGeometry(b - a, y1 - y0, w.t); if (!plain) { const z = s => pzs.find(q => q[0] === s && m >= q[1] && m <= q[2])?.[3], A = z('a') || cA, B = z('b') || cB, E = sd?.a === 'out' ? A : sd?.b === 'out' ? B : A; tint(g, (x, y, zz) => zz > 0.5 ? A : zz < -0.5 ? B : E) } add(g, plain ? mat : M_V, e.ax + e.ux * m, base + (y0 + y1) / 2, e.ay + e.uy * m, ry, { k: 'wall', id: w.id }) };
      let c = 0;
      for (const o of openingsOf(P, w.id)) { const a = e.eA + o.off - o.w / 2, b = e.eA + o.off + o.w / 2, top2 = Math.min(H, o.sill + o.h);
        piece(c, a, 0, H); piece(a, b, 0, o.sill); piece(a, b, top2, H); c = Math.max(c, b);
        const oS = isSel('open', o.id), fm = oS ? M.sel : paintM(M.frame, 'frame', o.kind === 'window' ? o.pc : null), mid = (a + b) / 2, px = e.ax + e.ux * mid, pz = e.ay + e.uy * mid, fd = Math.min(w.t, 0.1), bar = 0.05, hh = top2 - o.sill;
        const fr = (len, h2, along, y) => add(new THREE.BoxGeometry(len, h2, fd), fm, px + e.ux * along, base + y, pz + e.uy * along, ry, { k: 'open', id: o.id });
        fr(o.w, bar, 0, top2 - bar / 2); if (o.kind === 'window') fr(o.w, bar, 0, o.sill + bar / 2); fr(bar, hh, -o.w / 2 + bar / 2, o.sill + hh / 2); fr(bar, hh, o.w / 2 - bar / 2, o.sill + hh / 2);
        if (o.grill) { const gw = o.w - 2 * bar, gh = hh - 2 * bar; add(new THREE.BoxGeometry(gw, gh, 0.012), M.glass, px, base + o.sill + hh / 2, pz, ry, { k: 'open', id: o.id }).castShadow = false; grillMesh(gw + 0.08, gh + 0.08, (R0, m) => { const k = (w.t / 2 + 0.025) * outSide(w, px, pz); R0.position.set(px - e.uy * k, base + o.sill + hh / 2, pz + e.ux * k); R0.rotation.y = ry; R0.castShadow = true; R0.userData = { k: 'open', id: o.id }; if (oS) R0.material = M.sel; grp.add(R0) }) }
        else if (o.kind === 'window' && o.louv) { const iw = o.w - 2 * bar, ih = hh - 2 * bar, n = Math.max(2, Math.round(ih / 0.13)), g = new THREE.InstancedMesh(new THREE.BoxGeometry(iw, 0.13, 0.012), oS ? M.sel : paintM(M.blade, 'frame', o.pc), n), mx = new THREE.Matrix4(), rx = new THREE.Matrix4().makeRotationX(0.75); for (let i = 0; i < n; i++) g.setMatrixAt(i, mx.makeTranslation(0, (i + 0.5) * ih / n - ih / 2, 0).multiply(rx)); g.position.set(px, base + o.sill + hh / 2, pz); g.rotation.y = ry; g.castShadow = g.receiveShadow = true; g.userData = { k: 'open', id: o.id }; grp.add(g); const nb = Math.round(o.w / 0.61); for (let i = 1; i < nb; i++) fr(0.035, hh - 2 * bar, -o.w / 2 + o.w * i / nb, o.sill + hh / 2) }
        else if (o.kind === 'window' && !o.roll) { add(new THREE.BoxGeometry(o.w - 2 * bar, hh - 2 * bar, 0.012), M.glass, px, base + o.sill + hh / 2, pz, ry, { k: 'open', id: o.id }).castShadow = false; fr(0.035, hh - 2 * bar, 0, o.sill + hh / 2) }
        else if (o.roll) { const k = o.sw === -1 ? -1 : 1, off = (w.t / 2 + 0.15) * k, m = oS ? M.sel : paintM(M.door, 'door', o.pc), dn = walk ? 0.12 : hh * 0.35, sl = Math.max(1, Math.round(dn / 0.1)); // shutter part-way down, wound into a box over the opening
          add(new THREE.BoxGeometry(o.w + 0.2, 0.3, 0.3), fm, px - e.uy * off, base + top2 + 0.15, pz + e.ux * off, ry, { k: 'open', id: o.id }); for (let i = 0; i < sl; i++) add(new THREE.BoxGeometry(o.w - 2 * bar, dn / sl - 0.012, 0.03), m, px - e.uy * off * 0.6, base + top2 - (i + 0.5) * dn / sl, pz + e.ux * off * 0.6, ry, { k: 'open', id: o.id }) }
        else if (o.bi) { const lw = (o.w - 2 * bar) / 2, A = walk ? 1.35 : 1.0, sW = o.sw === -1 ? -1 : 1, m = oS ? M.sel : paintM(M.door, 'door', o.pc), at = (along, out, a) => { const d = add(new THREE.BoxGeometry(lw - 0.01, hh - bar, 0.035), m, px + e.ux * along - e.uy * out, base + (hh - bar) / 2, pz + e.uy * along + e.ux * out, ry + a, { k: 'open', id: o.id }); return d }, c = Math.cos(A) * lw / 2, s = Math.sin(A) * lw / 2, h0 = -o.w / 2 + bar; at(h0 + c, s * sW, -A * sW); at(h0 + 3 * c, s * sW, A * sW) } // two leaves that fold together against one side
        else { if (o.fan) { fr(o.w - 2 * bar, bar, 0, top2 - bar - o.fan - bar / 2); add(new THREE.BoxGeometry(o.w - 2 * bar, o.fan, 0.012), M.glass, px, base + top2 - bar - o.fan / 2, pz, ry, { k: 'open', id: o.id }).castShadow = false } const two = o.w > 1.5, lw = (o.w - 2 * bar) / (two ? 2 : 1), sW = o.sw === -1 ? -1 : 1; for (const sE of two ? [1, -1] : [o.hs === 'b' ? -1 : 1]) { const piv = new THREE.Group(); piv.position.set(px - e.ux * (o.w / 2 - bar) * sE, base + Math.min(0, o.sill || 0), pz - e.uy * (o.w / 2 - bar) * sE); piv.rotation.y = ry - (walk ? 1.45 : 0.45) * sE * sW;
          const lh = hh - bar - (o.fan ? o.fan + bar : 0), leaf = new THREE.Mesh(new THREE.BoxGeometry(lw - (two ? 0.005 : 0), lh, 0.045), oS ? M.sel : paintM(M.door, 'door', o.pc)); leaf.position.set(lw / 2 * sE, lh / 2, 0); leaf.castShadow = true; leaf.userData = { k: 'open', id: o.id }; piv.add(leaf); if (o.pane) { const g = new THREE.Mesh(new THREE.BoxGeometry(o.pane + 0.08, o.pane + 0.08, 0.055), fm), v = new THREE.Mesh(new THREE.BoxGeometry(o.pane, o.pane, 0.06), M.glass); for (const q of [g, v]) { q.position.set(lw / 2 * sE, 1.5, 0); q.userData = leaf.userData; piv.add(q) } } grp.add(piv) } } }
      piece(c, e.len, 0, H);
    }
    { const low = i === 0 && !F.found ? Math.max(0, -foundSet(P).gl) : 0; for (const cl of P.columns.filter(c => c.lv === lv.id && (!c.sh || isSel('col', c.id)))) if (cl.sh) { for (const [x0, y0, x1, y1] of colLegs(cl)) add(new THREE.BoxGeometry(x1 - x0 + 0.01, lv.height + low, y1 - y0 + 0.01), M.sel, (x0 + x1) / 2, base + (lv.height - low) / 2, (y0 + y1) / 2, 0, { k: 'col', id: cl.id }) } else add(new THREE.BoxGeometry(cl.s, lv.height + low, cl.s), isSel('col', cl.id) ? M.sel : paintM(M.col, 'col', cl.pc), cl.x, base + (lv.height - low) / 2, cl.y, 0, { k: 'col', id: cl.id }) } // ground floor columns stand on the ground, past the corridor beside them
    const t = P.settings.slabT || 0.15, rects = slabFor(P, lv.id);
    const flat = (pts, holes, d) => { const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1]))); for (const h of holes) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], -p[1])))); const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }); g.rotateX(-Math.PI / 2); return g };
    if (!(F.found && i === 0)) { const m = paintM(M.slab, 'floor'); if (rects.polys) for (const q of rects.polys) add(flat(q.pts, q.holes, t), m, 0, base - t, 0, 0, { k: 'slab' }); else for (const r of rects) add(new THREE.BoxGeometry(r.x1 - r.x0, t, r.z1 - r.z0), m, (r.x0 + r.x1) / 2, base - t / 2, (r.z0 + r.z1) / 2, 0, { k: 'slab' }) }
    if (top && v3s.roof && !F.found && P.settings.roofSlab !== false && !(v3s.cut && !walk && i === ci && i < lvs.length - 1)) { const rects = slabFor(P, lv.id, true), col = (x, y) => y < -0.5 ? ceil : inkOf('roof') || '#a7adb3'; if (rects.polys) for (const q of rects.polys) add(tint(flat(ringIn(q.pts, -0.15), q.holes, t), col), M_V, 0, base + lv.height, 0, 0, { k: 'roof' }); else for (const r of rects) add(tint(new THREE.BoxGeometry(r.x1 - r.x0 + 0.3, t, r.z1 - r.z0 + 0.3), col), M_V, (r.x0 + r.x1) / 2, base + lv.height + t / 2, (r.z0 + r.z1) / 2, 0, { k: 'roof' }) }
  });
  if (!F.found && (v3s.roof || walk) && !(v3s.cut && !walk)) { const mC = new THREE.MeshStandardMaterial({ color: inkOf('ceil') || '#f4f4f1', roughness: 0.95, side: THREE.DoubleSide }); for (const q of ceilingsOf(P)) { const sh = new THREE.Shape(q.pts.map(p => new THREE.Vector2(p[0], -p[1]))); for (const h of q.holes) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], -p[1])))); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); add(g, mC, 0, q.z0, 0, 0, { k: 'ceil' }).castShadow = false } }
  if (!F.found) fixMeshes(add, lvs, ci);
  paveMeshes(add);
  // where the ground is below the floor, the walls carry on down to it in the same finish, over the edge of the slab
  const gl = foundSet(P).gl, lv0 = lvs[0], tS = P.settings.slabT || 0.15; ground.position.y = lv0 ? lv0.elev + Math.min(-0.16, gl - 0.01) : -0.16;
  if (!F.found && lv0 && gl < -tS - 0.02) for (const e of extendedWalls(P, lv0.id)) add(new THREE.BoxGeometry(e.len, -gl - 0.0004, e.w.t + 0.016), inkOf('base') ? paintM(M.fwall, 'base') : paintM(e.w.type === 'b100' ? M.part : e.w.type === 'rc250' ? M.rc : M.render, 'out'), (e.ax + e.bx) / 2, lv0.elev + (gl - 0.0004) / 2, (e.ay + e.by) / 2, -Math.atan2(e.uy, e.ux), { k: 'wall', id: e.w.id });
  const deep = F.found || v3s.steel && !walk; drawLand(deep); ground.visible = !deep && !landT; 
  if (deep && foundSet(P).on !== false) {
    const FD = foundations(P), lv0 = lvs[0], us = lv0.elev - (P.settings.slabT || 0.15);
    for (const t of FD.strips) { const ry = -Math.atan2(t.uy, t.ux), L = D(t.bx - t.ax, t.by - t.ay); add(new THREE.BoxGeometry(L, t.fd, t.fw), isSel('wall', t.w.id) ? M.sel : M.rc, (t.ax + t.bx) / 2, t.bot + t.fd / 2, (t.ay + t.by) / 2, ry, { k: 'wall', id: t.w.id }) }
    for (const e of P.levels.flatMap(l => extendedWalls(P, l.id))) { const t = FD.strips.find(x => x.w === e.w), us = (t?.e ?? lv0.elev) - (P.settings.slabT || 0.15); if (!t || us - t.top < 0.01) continue; add(new THREE.BoxGeometry(e.len, us - t.top, e.w.t), M.fwall, (e.ax + e.bx) / 2, t.top + (us - t.top) / 2, (e.ay + e.by) / 2, -Math.atan2(e.uy, e.ux), { k: 'wall', id: e.w.id }) }
    for (const p of FD.pads) { const us = (p.e ?? lv0.elev) - (P.settings.slabT || 0.15); add(new THREE.BoxGeometry(p.pw, p.pd, p.pw), isSel('col', p.c.id) ? M.sel : M.rc, p.c.x, p.bot + p.pd / 2, p.c.y, 0, { k: 'col', id: p.c.id }); if (us - p.top > 0.01) for (const [x0, y0, x1, y1] of colLegs(p.c)) add(new THREE.BoxGeometry(x1 - x0 + (p.c.sh ? 0.01 : 0), us - p.top, y1 - y0 + (p.c.sh ? 0.01 : 0)), M.col, (x0 + x1) / 2, p.top + (us - p.top) / 2, (y0 + y1) / 2, 0, { k: 'col', id: p.c.id }) }
  }
  if (v3s.steel && !walk) drawSteel(ci, lvs);
  const bb = boundsOf();
  if (!bb.isEmpty()) { const c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3()).length() || 10;
    sunBox = { c, sz, e: bb.getSize(new THREE.Vector3()).multiplyScalar(0.5) }; aimSun();
    if (!fitted) { fit3D(); fitted = true } }
}
// sharp shadows need a small area: cover the building, or only what is near when close up or walking
let sunBox = null, sunKey = ''; const SUN = new THREE.Vector3(0.6, 1.1, 0.45);
function aimSun(force = true) { if (!sunBox) return; const { c, sz } = sunBox, o = walk ? camera.position : ctl ? ctl.target : c, d = walk ? 18 : ctl ? camera.position.distanceTo(ctl.target) * 1.1 : sz, r = Math.min(sz * 0.52, Math.max(8, 2 ** Math.ceil(Math.log2(d)))), g = r / 4, whole = r >= sz * 0.5, p = whole ? c : new THREE.Vector3(Math.round(o.x / g) * g, c.y, Math.round(o.z / g) * g), key = [r, p.x, p.y, p.z].map(v => v.toFixed(2)).join(); if (!force && key === sunKey) return; sunKey = key;
  sun.position.copy(p).addScaledVector(SUN, sz); sun.target.position.copy(p); sun.target.updateMatrixWorld(); const sc = sun.shadow.camera; sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.near = 0.1; sc.far = sz * 3; sc.updateProjectionMatrix(); sun.shadow.normalBias = Math.min(0.05, 0.012 + r / 1500); if (R) R.shadowMap.needsUpdate = true }
// no limit on zoom: coming close carries the turning point forward, so you can go on through a wall; the view depth follows
function freeZoom() { if (!ctl || walk) return; const v = ctl.target.clone().sub(camera.position), d = v.length() || 1e-6; if (d < 0.19) ctl.target.copy(camera.position).addScaledVector(v.multiplyScalar(1 / d), 0.19 + 0.4); const under = camera.position.y < soilAt(camera.position.x, camera.position.z); land.children.forEach(o => { if (o.isInstancedMesh) o.visible = !under }); roomLight.intensity = under ? 1.6 : 0; /* seen from below: no floating trees, and light on the underside */
  const sz = sunBox?.sz || 50, far = sunBox ? camera.position.distanceTo(sunBox.c) : d, out = Math.max(0, far - sz * 0.5), n = Math.max(0.03, Math.min(out * 0.5 + 0.03, d * 0.05 + out * 0.5)), f = Math.max(900, far + sz * 3 + 900); if (Math.abs(n / camera.near - 1) > 0.15 || Math.abs(f / camera.far - 1) > 0.15) { camera.near = n; camera.far = f; camera.updateProjectionMatrix() } aimSun(false) }
function boundsOf() { const b = new THREE.Box3(); for (const o of grp.children) if (!o.userData.far) b.expandByObject(o); return b } // the new building only
function fit3D() { const bb = boundsOf(); if (bb.isEmpty()) return; const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3()).length() || 10;
  const asp = Math.max(0.3, camera.aspect || 1), d = (s * 0.62) / Math.tan(camera.fov * Math.PI / 360) / Math.min(1, asp), v = new THREE.Vector3(0.62, 0.5, 0.6).normalize();
  ctl.target.copy(c); camera.position.copy(c).addScaledVector(v, d); camera.lookAt(c); draw3(4); camera.near = s / 200; camera.far = s * 60; camera.updateProjectionMatrix() }
function size3() { if (!R) return; const r = c3.parentElement.getBoundingClientRect(); if (!r.width || !r.height) return; R.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); if (!size3.done) { size3.done = true; fit3D() } draw3(4) }
new ResizeObserver(size3).observe($('#p3'));
// zoom buttons, and double-click a spot to turn around it and zoom towards it
const zRay = new THREE.Raycaster();
function zoomAt(f, nx = 0, ny = 0) { // f < 1 closes in on whatever is under the cursor, f > 1 backs away; the view never turns
  if (!ctl || walk) return; camera.updateMatrixWorld(); zRay.setFromCamera({ x: nx, y: ny }, camera); const ray = zRay.ray.direction.clone(), look = camera.getWorldDirection(new THREE.Vector3()), d = camera.position.distanceTo(ctl.target) || 1, hits = zRay.intersectObjects([grp, ...(ground.visible ? [ground] : []), ...(land.visible ? [land] : [])], true), hit = hits.find(h => h.object.visible); let step, dep;
  if (f < 1) { const h = hit ? hit.distance : d, soil = hit?.object === ground || hit?.object.userData.k === 'land'; step = h * (1 - f); if (hit && !soil && h < 0.25) step = h + 0.3; /* right up against a wall: go through it */ dep = Math.max(0.2, (h - step) * Math.max(0.3, ray.dot(look))) }
  else { step = -Math.max(d, 0.4) * (f - 1); dep = d - step }
  const to = camera.position.clone().addScaledVector(ray, step), low = soilAt(to.x, to.z) + 0.04; if (to.y < low && camera.position.y > soilAt(camera.position.x, camera.position.z)) { if (camera.position.y <= low + 0.001 && f < 1) return; to.addScaledVector(ray, ray.y ? (low - to.y) / ray.y : 0); if (to.y < low) to.y = low } camera.position.copy(to); ctl.target.copy(to).addScaledVector(look, dep); draw3(4) }
c3.addEventListener('wheel', e => { if (walk) return; e.preventDefault(); e.stopImmediatePropagation(); const r = c3.getBoundingClientRect(), dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1); zoomAt(Math.exp(Math.max(-400, Math.min(400, dy)) * (e.ctrlKey ? 0.008 : 0.0015)), (e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2) }, { passive: false, capture: true });
const zoom3 = k => zoomAt(k);
$('#b3in').onclick = () => zoom3(0.7); $('#b3out').onclick = () => zoom3(1 / 0.7);
c3.addEventListener('dblclick', e => { if (!R || walk || brush.on) return; const r = c3.getBoundingClientRect(), rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const hit = rc.intersectObjects([...grp.children, landT ? land : ground], true)[0]; if (!hit) return; const d = hit.point.clone().sub(ctl.target); ctl.target.add(d); camera.position.add(d); zoom3(0.5) });
// draw only when something moved or changed, and not at all while the 3D pane is hidden
let need3 = 3; const draw3 = (n = 3) => { need3 = Math.max(need3, n) };
if (R) { R.shadowMap.autoUpdate = false; ctl.addEventListener('change', () => draw3(2)); c3.addEventListener('webglcontextrestored', () => rebuild3D());
  (function loop() { requestAnimationFrame(loop); if (!c3.offsetParent) return; if (walk) { stepWalk(); aimSun(false); return R.render(scene, camera) } upright(); if (need3 > 0) freeZoom(); if (need3 > 0) { need3--; bar3(); R.render(scene, camera) } })() }
// scroll bar at the side: slides the picture up and down, as far as the building reaches from top to bottom at this zoom
function at3() { if (!sunBox || !ctl) return null; camera.updateMatrixWorld(); const v = sunBox.c.clone().sub(camera.position), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), dep = Math.max(camera.position.distanceTo(ctl.target) * 0.5, 0.5, v.dot(camera.getWorldDirection(new THREE.Vector3()))), k = 2 * dep * Math.tan(camera.fov * Math.PI / 360), e = sunBox.e || new THREE.Vector3(sunBox.sz / 3, 2, sunBox.sz / 3), half = Math.max(0.33, (Math.abs(up.x) * e.x + Math.abs(up.y) * e.y + Math.abs(up.z) * e.z) / k); return { up, k, half, o: v.dot(up) / k } } // o: how far the building's middle is above the middle of the screen, in screen heights
function bar3() { const a = at3(), b = $('#sb3'); if (!a || b.hidden) return; const H = b.clientHeight, h = Math.max(36, Math.min(H * 0.8, H / (1 + 2 * a.half))), t = Math.max(0, Math.min(1, 0.5 + a.o / (2 * a.half))), i = b.firstElementChild; i.style.height = h + 'px'; i.style.top = t * (H - h) + 'px'; b.setAttribute('aria-valuenow', Math.round(t * 100)) }
function slide3(t) { const a = at3(); if (!a) return; const d = a.up.multiplyScalar(-((Math.max(0, Math.min(1, t)) - 0.5) * 2 * a.half - a.o) * a.k), p = camera.position, low = soilAt(p.x + d.x, p.z + d.z) + 0.1; if (d.y < 0 && p.y > soilAt(p.x, p.z) && p.y + d.y < low) d.multiplyScalar(Math.max(0, Math.min(1, (p.y - low) / -d.y))); camera.position.add(d); ctl.target.add(d); draw3(4) }
{ const b = $('#sb3'), th = b.firstElementChild; let g = null; const to = y => { const r = b.getBoundingClientRect(); slide3((y - r.top - g) / Math.max(1, r.height - th.offsetHeight)) };
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); const r = th.getBoundingClientRect(); g = e.clientY >= r.top && e.clientY <= r.bottom ? e.clientY - r.top : r.height / 2; b.classList.add('on'); to(e.clientY) }); b.addEventListener('pointermove', e => { if (g != null) to(e.clientY) }); for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => { g = null; b.classList.remove('on') });
  b.addEventListener('wheel', e => { e.preventDefault(); slide3(+b.getAttribute('aria-valuenow') / 100 + Math.sign(e.deltaY) * 0.05) }, { passive: false }); b.addEventListener('keydown', e => { const d = { ArrowUp: -0.04, ArrowDown: 0.04, PageUp: -0.2, PageDown: 0.2 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); slide3(+b.getAttribute('aria-valuenow') / 100 + d) } }) }
// click to select in 3D
let d3 = null; c3.addEventListener('pointerdown', e => d3 = [e.clientX, e.clientY]);
c3.addEventListener('pointerup', e => { if (!d3 || Math.hypot(e.clientX - d3[0], e.clientY - d3[1]) > 5) return; const r = c3.getBoundingClientRect(), rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  if (walk || brush.on) return click3(rc);
  const hit = rc.intersectObjects(grp.children, true).find(h => h.object.userData.k && ['wall', 'open', 'col'].includes(h.object.userData.k));
  if (hit) { const u = hit.object.userData, lvId = u.k === 'wall' ? P.walls.find(w => w.id === u.id)?.lv : u.k === 'open' ? P.walls.find(w => w.id === P.openings.find(o => o.id === u.id)?.wall)?.lv : P.columns.find(c => c.id === u.id)?.lv; if (lvId) cur = lvId; setTool('select'); S = [{ k: u.k, id: u.id }] } else S = [];
  renderSide(); renderProps(); drawPlan(); rebuild3D() });
$('#b3fit').onclick = fit3D;
// moving the picture: the left button turns and tilts it, the right or wheel button moves it; whatever is under the pointer sets how far away the turning point is, so a drag keeps hold of it
function hold3(nx = 0, ny = 0) { if (!ctl || walk) return; camera.updateMatrixWorld(); zRay.setFromCamera({ x: nx, y: ny }, camera); const look = camera.getWorldDirection(new THREE.Vector3()), hit = zRay.intersectObjects([grp, ...(ground.visible ? [ground] : []), ...(land.visible ? [land] : [])], true).find(h => h.object.visible), far = sunBox ? sunBox.sz * 2 + camera.position.distanceTo(sunBox.c) : 500; if (hit && hit.distance < far) ctl.target.copy(camera.position).addScaledVector(look, Math.max(0.5, hit.point.clone().sub(camera.position).dot(look))) }
function move3(x, y) { if (!ctl || walk) return; const d = camera.position.distanceTo(ctl.target), k = 2 * d * Math.tan(camera.fov * Math.PI / 360), v = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(-x * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), -y * k); camera.position.add(v); ctl.target.add(v); camera.updateMatrixWorld(); draw3(4) }
function turn3(a, b = 0) { if (ctl && !walk) turnBy(a, b, ctl.target.clone()) }
// dragging: take hold of the building and it slides with the pointer, exactly under it; drag on the land or sky round it and it turns and tilts. The right button
// always turns about the spot it is put on, the wheel button always slides, and on a touch screen two fingers slide and zoom
if (ctl) ctl.enabled = false; c3.style.cursor = 'grab'; c3.addEventListener('contextmenu', e => e.preventDefault());
function ray3(x, y) { const r = c3.getBoundingClientRect(); camera.updateMatrixWorld(); zRay.setFromCamera({ x: (x - r.left) / r.width * 2 - 1, y: 1 - (y - r.top) / r.height * 2 }, camera); const on = l => zRay.intersectObjects(l, true).find(h => h.object.visible), b = on([grp]), g = on([...(ground.visible ? [ground] : []), ...(land.visible ? [land] : [])]); return b && (!g || b.distance <= g.distance + 0.05) ? { p: b.point, build: true } : g ? { p: g.point } : null }
function slideBy(dx, dy, dep) { const k = 2 * dep * Math.tan(camera.fov * Math.PI / 360) / (c3.clientHeight || 1), v = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(-dx * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), dy * k), p = camera.position, low = soilAt(p.x + v.x, p.z + v.z) + 0.1; if (p.y > low - 0.05 && p.y + v.y < low) v.y = low - p.y; p.add(v); ctl.target.add(v); camera.updateMatrixWorld(); draw3(4) }
function turnBy(a, b, o) { const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a).multiply(new THREE.Quaternion().setFromAxisAngle(right, -b)), look = ctl.target.clone().sub(camera.position).applyQuaternion(q); camera.position.sub(o).applyQuaternion(q).add(o); ctl.target.copy(camera.position).add(look); camera.quaternion.premultiply(q).normalize(); camera.updateMatrixWorld(); draw3(4) } // no stops: it goes right over the top, underneath and round again
function upright() { const v = ctl.target.clone().sub(camera.position).normalize(); if (v.dot(camera.getWorldDirection(new THREE.Vector3())) < 0.999999) { camera.lookAt(ctl.target); camera.updateMatrixWorld(); draw3(2) } } // the view was set from somewhere else (Fit, leaving a walk): stand it up straight and look there
{ const T = new Map(); let g = null; const depth = p => Math.max(0.3, p.clone().sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3()))), far = () => Math.max(1, sunBox ? depth(sunBox.c) : camera.position.distanceTo(ctl.target)), two = () => { const [a, b] = [...T.values()], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2; return { x, y, d: Math.max(20, D(a[0] - b[0], a[1] - b[1])) } };
  const start = (x, y, btn, key) => { const h = ray3(x, y), slide = btn === 1 || btn !== 2 && (key || h?.build); let o = null; if (!slide) { const r = c3.getBoundingClientRect(), m = btn === 2 ? h : ray3(r.left + r.width / 2, r.top + r.height / 2); o = btn === 2 && h ? h.p.clone() : m?.build ? m.p.clone() : sunBox ? sunBox.c.clone() : ctl.target.clone() } g = { x, y, slide, o, s: camera.matrixWorld.elements[5] < 0 ? -1 : 1, dep: h ? Math.min(depth(h.p), far() * 3) : far() }; c3.style.cursor = slide ? 'grabbing' : 'move' };
  c3.addEventListener('pointerdown', e => { if (walk || !ctl) return; T.set(e.pointerId, [e.clientX, e.clientY]); try { c3.setPointerCapture(e.pointerId) } catch (x) { } if (T.size === 2) { const q = two(), h = ray3(q.x, q.y); g = { ...q, two: true, dep: h ? Math.min(depth(h.p), far() * 3) : far() } } else if (T.size === 1) start(e.clientX, e.clientY, e.button, e.shiftKey || e.ctrlKey || e.metaKey) });
  c3.addEventListener('pointermove', e => { if (walk || !g || !T.has(e.pointerId)) return; T.set(e.pointerId, [e.clientX, e.clientY]); if (g.two) { if (T.size < 2) return; const q = two(), r = c3.getBoundingClientRect(); slideBy(q.x - g.x, q.y - g.y, g.dep); if (Math.abs(q.d / g.d - 1) > 0.002) { zoomAt(g.d / q.d, (q.x - r.left) / r.width * 2 - 1, 1 - (q.y - r.top) / r.height * 2); g.dep = Math.max(0.3, g.dep * g.d / q.d) } Object.assign(g, q); return } const dx = e.clientX - g.x, dy = e.clientY - g.y; g.x = e.clientX; g.y = e.clientY; if (g.slide) slideBy(dx, dy, g.dep); else { const k = Math.PI * 1.6 / (c3.clientHeight || 1); turnBy(-dx * k * g.s, -dy * k, g.o) } });
  const end = e => { if (!T.delete(e.pointerId)) return; if (T.size === 1) { const [x, y] = [...T.values()][0]; g = null; start(x, y, 0) } else if (!T.size) { g = null; if (!walk && !brush.on) c3.style.cursor = 'grab' } }; c3.addEventListener('pointerup', end); c3.addEventListener('pointercancel', end) }
{ const GO = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] };
  let over = false; c3.addEventListener('pointerenter', () => over = true); c3.addEventListener('pointerleave', () => over = false);
  addEventListener('keydown', e => { const k = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key]; if (!k || !over || walk || e.ctrlKey || e.metaKey || $('#modal').classList.contains('on') || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement.id !== 'cmd') return; e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) hold3(); if (e.shiftKey) turn3(-GO[k][0] * 0.08, GO[k][1] * -0.05); else move3(GO[k][0] * 0.056, GO[k][1] * 0.056) }, true) }
$('#b3roof').onclick = e => { v3s.roof = !v3s.roof; e.currentTarget.setAttribute('aria-pressed', v3s.roof); build3D() };
$('#b3steel').onclick = () => setSteel(!v3s.steel);
$('#b3cut').onclick = e => { v3s.cut = !v3s.cut; e.currentTarget.setAttribute('aria-pressed', v3s.cut); build3D() };

/* ---------------- views, toggles ---------------- */
// the panels at the two sides fold away to give the drawing the whole width; the choice is remembered
function fold(side, shut) { const L = side === 'L', b = $('#fold' + side); $('.work').classList.toggle('no' + side, shut); b.textContent = shut === L ? '▶' : '◀'; b.setAttribute('aria-expanded', !shut); b.title = (shut ? 'Show' : 'Hide') + (L ? ' the storeys and tools' : ' the settings'); b.setAttribute('aria-label', b.title); store.set('ks2:fold' + side, shut ? '1' : '') }
for (const k of ['L', 'R']) { fold(k, store.get('ks2:fold' + k) === '1'); $('#fold' + k).onclick = () => fold(k, !$('.work').classList.contains('no' + k)) }
document.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { if (walk && b.dataset.v !== '3d') endWalk(); document.querySelectorAll('[data-v]').forEach(x => x.setAttribute('aria-pressed', x === b)); const st = $('#stage'); st.classList.toggle('plan', b.dataset.v === 'plan'); st.classList.toggle('v3d', b.dataset.v === '3d'); requestAnimationFrame(() => { sizePlan(); fitPlan(); size3(); fit3D() }) });
document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { const k = b.dataset.f; F[k] = !F[k]; b.setAttribute('aria-pressed', F[k]); if (['dims', 'beams', 'under'].includes(k)) { (P.defaults.show ||= {})[k] = F[k]; store.set('ks2:current', JSON.stringify(P)) } if (k === 'under' && F.under) needUnder(); drawPlan() });
function syncShow() { const q = P.defaults.show || {}; F.dims = q.dims ?? !P.src; F.beams = !!q.beams; F.under = !!q.under; for (const k of ['dims', 'beams', 'under']) $(`[data-f=${k}]`)?.setAttribute('aria-pressed', F[k]); const u = $('[data-f=under]'); if (u) u.hidden = !P.src; if (F.under) needUnder() }
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => setTool(b.dataset.t));
$('#bUndo').onclick = undo; $('#bEnter').onclick = () => { const c = $('#cmd'), v = c.value; c.value = ''; command(v) }; $('#bEsc').onclick = () => { $('#cmd').value = ''; cancel() }; $('#bRedo').onclick = redo;
$('#pname').onchange = e => edit('Project renamed.', () => P.name = e.target.value.trim() || 'Untitled');

/* ---------------- saving: this browser, cloud projects, files ---------------- */
let db = null, dl = null;
(async () => { try { db = await window.claude?.use?.('db') } catch (e) { db = null } })();
(async () => { try { dl = await window.claude?.use?.('downloads') } catch (e) { dl = null } })();
function localList() { try { return JSON.parse(store.get('ks2:projects') || '{}') } catch (e) { return {} } }
async function cloudSave() {
  const all = localList(); all[P.id] = { name: P.name, updated: P.updated, data: JSON.stringify(P) }; store.set('ks2:projects', JSON.stringify(all));
  if (db) { try { await db.collection('projects').doc(P.id).set({ name: P.name, updated: P.updated, data: JSON.stringify(P) }) } catch (e) { console.warn(e) } }
}
async function listProjects() {
  const out = new Map(Object.entries(localList()).map(([id, v]) => [id, { id, ...v, where: 'this device' }]));
  if (db) { try { const snap = await db.collection('projects').get(); for (const d of snap.docs) { const v = d.data(); const o = out.get(d.id); if (!o || (v.updated || 0) >= (o.updated || 0)) out.set(d.id, { id: d.id, ...v, where: 'cloud' }) } } catch (e) { } }
  return [...out.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
function closeModal() { $('#modal').classList.remove('on') }
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal() };
const openList = $('#bOpen').onclick = async () => {
  $('#mcard').innerHTML = '<h2>Projects</h2><p class="note">Loading…</p>'; $('#modal').classList.add('on');
  const ps = await listProjects();
  $('#mcard').innerHTML = `<h2>Projects</h2><div class="plist">${ps.map(p => `<div class="prow"><button class="b" data-id="${esc(p.id)}"><span>${esc(p.name)}${p.id === P.id ? ' <em>(open now)</em>' : ''}</span><span class="note">${new Date(p.updated || 0).toLocaleDateString('en-JM')} · ${esc(p.where)}</span></button><button class="b del" data-del="${esc(p.id)}" aria-label="Delete ${esc(p.name)}">Delete</button></div>`).join('') || '<p class="note">No saved projects yet.</p>'}</div>
   <p class="note">${db ? 'Projects save to your account automatically, so they open on any device.' : 'Projects save in this browser automatically.'}</p><div class="g2"><button class="b" id="mFile">Open a .keystone file</button><button class="b" id="mClose">Close</button></div>`;
  $('#mcard').querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const p = ps.find(x => x.id === b.dataset.id); try { loadProject(JSON.parse(p.data)) } catch (e) { toast('Could not open that project') } closeModal() });
  $('#mcard').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { const p = ps.find(x => x.id === b.dataset.del), row = b.closest('.prow'); row.innerHTML = `<span class="ask">Delete “${esc(p.name)}”?</span><button class="b del" data-y>Yes, delete</button><button class="b" data-n>Keep it</button>`; row.querySelector('[data-n]').onclick = openList; row.querySelector('[data-y]').onclick = () => deleteProject(p); row.querySelector('[data-n]').focus() });
  $('#mFile').onclick = () => $('#fOpen').click(); $('#mClose').onclick = closeModal;
  const g = binned(); if (g) { const d = document.createElement('div'); d.className = 'prow'; d.innerHTML = `<span class="ask">“${esc(g.name)}” was deleted.</span><button class="b">Bring it back</button>`; d.querySelector('button').onclick = async () => { const all = localList(); all[g.id] = { name: g.name, updated: g.updated, data: g.data }; store.set('ks2:projects', JSON.stringify(all)); store.set('ks2:bin', ''); if (db) try { await db.collection('projects').doc(g.id).set(all[g.id]) } catch (e) { console.warn(e) } toast(g.name + ' is back'); openList() }; $('#mcard .plist').after(d) }
};
// the last project deleted is kept aside, drawing and all, until another one is deleted
function binned() { try { return JSON.parse(store.get('ks2:bin') || 'null') } catch (e) { return null } }
async function deleteProject(p) {
  const was = p.id === P.id; if (was) clearTimeout(saveT); const old = binned(), all = localList(), rec = was ? { name: P.name, updated: P.updated, data: JSON.stringify(P) } : { name: p.name, updated: p.updated, data: p.data }; delete all[p.id]; store.set('ks2:projects', JSON.stringify(all)); store.set('ks2:bin', JSON.stringify({ id: p.id, ...rec }));
  if (!binned() || binned().id !== p.id) { all[p.id] = rec; store.set('ks2:projects', JSON.stringify(all)); return toast('There was no room to keep a copy, so it was not deleted') }
  if (db) try { await db.collection('projects').doc(p.id).delete() } catch (e) { console.warn(e); all[p.id] = rec; store.set('ks2:projects', JSON.stringify(all)); store.set('ks2:bin', old ? JSON.stringify(old) : ''); return toast('Could not reach your saved projects, so it was not deleted. Try again when you are online') }
  if (old && old.id !== p.id && !Object.values(localList()).some(q => q.data.includes(old.id))) try { await pdfStore('readwrite', s => s.delete(old.id)) } catch (e) { /* its drawing stays behind, harmless */ }
  // with the open one gone, the next newest opens, or a blank one
  if (was) { const next = (await listProjects())[0]; let np = null; try { np = next && JSON.parse(next.data) } catch (e) { np = null } UNDER = []; P = norm(np?.walls ? np : newProject('New project')); F.view = null; F.found = false; F.lit = false; steelOff(); syncShow(); cur = P.levels[0].id; S = []; undoS = []; redoS = []; fitted = false; changed(); fitPlan() }
  toast(rec.name + ' deleted'); openList();
}
function loadProject(np) { if (!np?.walls || !np.levels?.length) return toast('That is not a KEYSTONE project'); cloudSave(); UNDER = []; P = norm(np); F.view = null; F.found = false; F.lit = false; steelOff(); syncShow(); cur = P.levels[0].id; S = []; setTimeout(offerRebuild, 400); undoS = []; redoS = []; fitted = false; changed(); fitPlan(); toast('Opened ' + P.name) }
$('#bNew').onclick = () => { cloudSave(); UNDER = []; P = norm(newProject('New project')); F.view = null; F.found = false; F.lit = false; steelOff(); syncShow(); cur = 'L1'; S = []; undoS = []; redoS = []; fitted = false; changed(); fitPlan(); setTool('rect'); toast('New project — draw a room to start') };
$('#fOpen').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { loadProject(JSON.parse(await f.text())); closeModal() } catch (err) { toast('Could not read that file') } };
const OK_EXT = /\.(gif|png|jpe?g|webp|txt|json|md|docx|pptx|csv|html|svg|pdf|xlsx|zip)$/i;
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })();
function zipStore(files) { // files: [{name, data: Uint8Array}] → Uint8Array (stored, no compression)
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const f of files) {
    let c = 0xFFFFFFFF; for (const b of f.data) c = CRC[(c ^ b) & 255] ^ (c >>> 8); c = (c ^ 0xFFFFFFFF) >>> 0;
    const nm = enc.encode(f.name), h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true);
    const ce = new DataView(new ArrayBuffer(46)); ce.setUint32(0, 0x02014b50, true); ce.setUint16(4, 20, true); ce.setUint16(6, 20, true); ce.setUint16(8, 0x0800, true); ce.setUint32(16, c, true); ce.setUint32(20, f.data.length, true); ce.setUint32(24, f.data.length, true); ce.setUint16(28, nm.length, true); ce.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data); cen.push(new Uint8Array(ce.buffer), nm); off += 30 + nm.length + f.data.length;
  }
  const cl = cen.reduce((s, a) => s + a.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cl, true); e.setUint32(16, off, true);
  const all = [...parts, ...cen, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, a) => s + a.length, 0)); let p = 0; for (const a of all) { out.set(a, p); p += a.length } return out;
}
async function giveFile(name, data, type) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  if (dl) {
    const zipped = !OK_EXT.test(name), nm = zipped ? name.replace(/\.[^.]+$/, '') + '.zip' : name;
    try { await dl.save({ filename: nm, data: zipped ? zipStore([{ name, data: bytes }]) : bytes.slice() }); return toast(zipped ? 'Saved ' + nm + ' (unzip it to get ' + name + ')' : 'Saved ' + nm) }
    catch (e) { if (e?.code === 'declined') return; if (e?.code === 'rate_limited') return toast('A save is already waiting — try again in a moment'); if (e?.code === 'host_unavailable') return toast('This app cannot save files — open KEYSTONE in a browser to save') }
  }
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); toast('Saved ' + name) } catch (e) { toast('Your browser blocked the download') }
}
const fname = ext => (P.name || 'project').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, ' ') + ext;
$('#bFile').onclick = () => giveFile(fname(dl ? '.keystone.json' : '.keystone'), JSON.stringify(P, null, 1), 'application/json');
$('#bIfc').onclick = () => { if (!P.walls.length) return toast('Draw some walls first'); giveFile(fname('.ifc'), writeIFC(P), 'application/x-step') };

/* ---------------- DXF out / in ---------------- */
function dxfPrims() {
  const out = [], push = (o, d) => out.push({ layer: d ? (P.layers.find(l => l.id === d.layer) || P.layers[0]).name : o.layer, color: d?.color, lt: d?.lt, ...o });
  for (const e of extendedWalls(P, cur)) {
    const t = e.w.t / 2, nx = -e.uy, ny = e.ux, A = s => ({ x: e.ax + e.ux * s, y: e.ay + e.uy * s }), L = (s0, s1, k) => { const a = A(s0), b = A(s1); out.push({ t: 'line', layer: 'A-WALL', x1: a.x + nx * t * k, y1: a.y + ny * t * k, x2: b.x + nx * t * k, y2: b.y + ny * t * k }) }, cap = s => { const a = A(s); out.push({ t: 'line', layer: 'A-WALL', x1: a.x + nx * t, y1: a.y + ny * t, x2: a.x - nx * t, y2: a.y - ny * t }) };
    const gaps = (F.found ? [] : openingsOf(P, e.w.id)).map(o => [e.eA + o.off - o.w / 2, e.eA + o.off + o.w / 2]).sort((a, b) => a[0] - b[0]); let s0 = 0;
    for (const [a, b] of gaps) { if (a > s0) { L(s0, a, 1); L(s0, a, -1) } cap(a); cap(b); s0 = b } if (e.len > s0) { L(s0, e.len, 1); L(s0, e.len, -1) } cap(0); cap(e.len);
    for (const o of F.found ? [] : openingsOf(P, e.w.id)) {
      const a = e.eA + o.off - o.w / 2, b = e.eA + o.off + o.w / 2, P0 = A(a), P1 = A(b);
      if (o.kind === 'window') for (const k of [-0.35, 0.35]) out.push({ t: 'line', layer: 'A-GLAZ', x1: P0.x + nx * t * k, y1: P0.y + ny * t * k, x2: P1.x + nx * t * k, y2: P1.y + ny * t * k });
      else { const G = swingG(e, o), a0 = Math.atan2(G.cy, G.cx), a1 = Math.atan2(G.ly, G.lx), fw = G.cx * G.ly - G.cy * G.lx > 0; out.push({ t: 'line', layer: 'A-DOOR', x1: G.hx, y1: G.hy, x2: G.hx + G.lx * o.w, y2: G.hy + G.ly * o.w }); out.push({ t: 'arc', layer: 'A-DOOR', cx: G.hx, cy: G.hy, r: o.w, a0: fw ? a0 : a1, a1: fw ? a1 : a0 }) }
    }
  }
  if (F.found) { const FD = foundations(P); for (const t of FD.strips) { const h = t.fw / 2, nx = -t.uy * h, ny = t.ux * h; out.push({ t: 'poly', layer: 'S-FOOT', lt: 'hidden', closed: true, pts: [[t.ax + nx, t.ay + ny], [t.bx + nx, t.by + ny], [t.bx - nx, t.by - ny], [t.ax - nx, t.ay - ny]] }) }
    for (const p of FD.pads) { const h = p.pw / 2; out.push({ t: 'poly', layer: 'S-FOOT', lt: 'hidden', closed: true, pts: [[p.c.x - h, p.c.y - h], [p.c.x + h, p.c.y - h], [p.c.x + h, p.c.y + h], [p.c.x - h, p.c.y + h]] }); out.push({ t: 'text', layer: 'S-FOOT', x: p.c.x + h + 0.2, y: p.c.y - h - 0.1, h: 0.2, s: p.mark, rot: 0 }) } }
  if (!F.found) for (const q of P.fix) if (q.lv === cur && (!ABOVE.has(q.k) || F.lit)) out.push({ t: 'poly', layer: ABOVE.has(q.k) ? 'E-LITE' : 'A-FIXT', closed: true, pts: fixPts(q) });
  for (const c of P.columns) if (c.lv === cur) out.push({ t: 'poly', layer: 'S-COLS', closed: true, pts: colPts(c) });
  const item = d => {
    switch (d.k) {
      case 'line': return push({ t: 'line', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 }, d);
      case 'pline': return push({ t: 'poly', pts: d.pts, closed: d.closed }, d);
      case 'hatch': return push({ t: 'poly', pts: d.pts, closed: true }, d);
      case 'ellipse': return push({ t: 'poly', pts: curvePts(d), closed: true }, d);
      case 'spline': return push({ t: 'poly', pts: curvePts(d), closed: d.closed }, d);
      case 'circle': return push({ t: 'circle', cx: d.cx, cy: d.cy, r: d.r }, d);
      case 'arc': return push({ t: 'arc', cx: d.cx, cy: d.cy, r: d.r, a0: d.a0, a1: d.a1 }, d);
      case 'text': return push({ t: 'text', x: d.x, y: d.y, h: d.h, s: d.s, rot: d.rot || 0 }, d);
      case 'dim': { const g = dimG(d); for (const [a, b] of [[g.a, g.A], [g.b, g.B], [g.A, g.B]]) push({ t: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y }, d); let a = Math.atan2(g.u.y, g.u.x); if (a > Math.PI / 2 || a <= -Math.PI / 2) a += Math.PI; const w = textW({ s: dimText(g), h: d.h }); return push({ t: 'text', x: (g.A.x + g.B.x) / 2 - Math.cos(a) * w / 2 + Math.sin(a) * d.h * 0.3, y: (g.A.y + g.B.y) / 2 - Math.sin(a) * w / 2 - Math.cos(a) * d.h * 0.3, h: d.h, s: dimText(g), rot: a }, d) }
      case 'insert': blockDepth++; try { for (const it of blockItems(d)) item(it) } finally { blockDepth-- } return;
    }
  };
  for (const d of P.draft) if (visible(d)) item(d);
  return out;
}
function exportDXF() {
  if (F.view) return toast('DXF export works on the storeys and foundations. Print this view to PDF instead');
  const prims = dxfPrims(); if (!prims.length) return toast('Nothing on this storey to export');
  const layers = [...P.layers, { name: 'A-WALL', color: '#ffffff' }, { name: 'A-DOOR', color: '#ff7f00' }, { name: 'A-FIXT', color: '#7c9cc4' }, { name: 'E-LITE', color: '#ffff00' }, { name: 'A-GLAZ', color: '#00ffff' }, { name: 'S-COLS', color: '#0000ff' }, { name: 'S-FOOT', color: '#808080' }];
  giveFile(fname(' - ' + level(P, cur).name + '.dxf'), toDXF(prims, layers), 'application/dxf');
}
const UNITS = { 1: [0.0254, 'inches'], 2: [0.3048, 'feet'], 4: [0.001, 'millimetres'], 5: [0.01, 'centimetres'], 6: [1, 'metres'] };
function importDXF(text, fileName) {
  let R; try { R = parseDXF(text) } catch (e) { return toast('That file could not be read as DXF') }
  if (!R.ents.length) return toast(/^AC10/.test(text.slice(0, 6)) ? 'That looks like a DWG file — save it as DXF in AutoCAD first' : 'No drawing found in that DXF');
  let u = UNITS[R.insunits]?.[0], uname = UNITS[R.insunits]?.[1];
  if (!u) { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const e of R.ents) { const x = e.x1 ?? e.cx ?? e.x ?? e.pts?.[0]?.[0], y = e.y1 ?? e.cy ?? e.y ?? e.pts?.[0]?.[1]; if (isFinite(x) && isFinite(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) } } const span = Math.max(x1 - x0, y1 - y0); if (span > 2000) { u = 0.001; uname = 'millimetres (guessed from the size)' } else { u = 1; uname = 'metres (guessed from the size)' } }
  const lmap = { '0': '0' }, colors = ['#f87171', '#60a5fa', '#e879f9', '#22d3ee', '#4ade80', '#facc15'];
  const layerFor = name => { name = name || '0'; if (lmap[name]) return lmap[name]; const ex = P.layers.find(l => l.name.toLowerCase() === name.toLowerCase()); if (ex) return lmap[name] = ex.id; const id = uid('Y'), L = R.layers[name]; P.layers.push({ id, name, color: L?.color || colors[P.layers.length % 6], on: L?.on !== false, lock: false }); return lmap[name] = id };
  const bmap = {};
  const conv = (e, inBlock) => {
    const pt = (x, y) => [r3(x * u), r3(-y * u)], base = { layer: layerFor(e.layer), ...(e.color ? { color: e.color } : {}), ...(e.lt ? { lt: e.lt } : {}) };
    switch (e.k) {
      case 'line': { const [x1, y1] = pt(e.x1, e.y1), [x2, y2] = pt(e.x2, e.y2); return [{ ...base, k: 'line', x1, y1, x2, y2 }] }
      case 'pline': return [{ ...base, k: 'pline', closed: e.closed, pts: e.pts.map(p => pt(p[0], p[1])) }];
      case 'spline': return [{ ...base, k: 'spline', closed: e.closed, pts: e.pts.map(p => pt(p[0], p[1])) }];
      case 'hatch': return e.pts.length > 2 ? [{ ...base, k: 'hatch', pat: e.pat, sc: 1, pts: e.pts.map(p => pt(p[0], p[1])) }] : [];
      case 'circle': { const [cx_, cy_] = pt(e.cx, e.cy); return [{ ...base, k: 'circle', cx: cx_, cy: cy_, r: r3(e.r * u) }] }
      case 'arc': { const [cx_, cy_] = pt(e.cx, e.cy); return [{ ...base, k: 'arc', cx: cx_, cy: cy_, r: r3(e.r * u), a0: -e.a1, a1: -e.a0 }] }
      case 'ellipse': { const [cx_, cy_] = pt(e.cx, e.cy); return [{ ...base, k: 'ellipse', cx: cx_, cy: cy_, rx: r3(e.rx * u), ry: r3(e.ry * u), rot: -e.rot }] }
      case 'text': { let [x, y] = pt(e.x, e.y); const h = Math.max(0.001, e.h * u), rot = -(e.rot || 0), w = textW({ s: e.s, h }), c = Math.cos(rot), sn = Math.sin(rot), ax = -w * (e.ha || 0) / 2, dy = e.va === 2 ? h : e.va === 1 ? h / 2 : 0; x = r3(x + c * ax - sn * dy); y = r3(y + sn * ax + c * dy); return [{ ...base, k: 'text', x, y, h: r3(h), s: e.s, rot }] }
      case 'insert': { const bn = defBlock(e.name); if (!bn) return []; const [x, y] = pt(e.x, e.y), ins = { ...base, k: 'insert', name: bn, x, y, sc: Math.abs(e.sy || 1), rot: -(e.rot || 0), ...(e.sx < 0 ? { mx: -1 } : {}) };
        if (e.name.startsWith('*') && !inBlock) { blockDepth = 0; return blockItems({ ...ins, lv: dlv() }).map(it => { delete it.lv; return it }) } return [ins] }
    }
    return [];
  };
  const defBlock = name => { if (bmap[name] !== undefined) return bmap[name]; const B = R.blocks[name]; if (!B) return bmap[name] = null; let nm = name.replace(/^\*/, 'anon_'), k = 2; while (P.blocks?.[nm]) nm = name.replace(/^\*/, 'anon_') + '_' + k++; bmap[name] = nm; P.blocks ||= {}; P.blocks[nm] = { base: { x: r3(B.base.x * u), y: r3(-B.base.y * u) }, items: [] }; P.blocks[nm].items = B.ents.flatMap(e => conv(e, true)); return nm };
  let n = 0;
  edit(null, () => { for (const e of R.ents) for (const it of conv(e, false)) { P.draft.push({ id: uid('D'), lv: dlv(), ...it }); n++ } });
  const sk = Object.entries(R.skipped).filter(([k]) => !['POINT', 'VIEWPORT', 'SEQEND', 'ATTDEF'].includes(k)).map(([k, v]) => v + ' ' + k).join(', ');
  closeModal(); fitPlan(); log('Imported ' + n + ' items from ' + (fileName || 'DXF') + ', read as ' + uname + '.' + (sk ? ' Not brought in: ' + sk + '.' : '')); toast('Imported ' + n + ' items (' + uname.split(' ')[0] + ')');
}

/* ---------------- print to PDF ---------------- */
function loadJsPDF() { if (window.jspdf) return Promise.resolve(window.jspdf); return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = './lib/jspdf.umd.min.js'; sc.onload = () => res(window.jspdf); sc.onerror = () => rej(new Error('The PDF maker did not load')); document.head.appendChild(sc) }) }
const PAPER = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
async function makePDF(o) {
  let [W, H] = PAPER[o.paper]; if (o.orient === 'p') [W, H] = [H, W];
  const m = 10, tb = 20, fw = W - 2 * m, fh = H - 2 * m - tb;
  let bb; if (o.area === 'view') { const r = cv.getBoundingClientRect(), a = S2W(0, 0), b = S2W(r.width, r.height); bb = [a.x, a.y, b.x, b.y] } else bb = extents();
  if (!bb) return toast('Nothing to print on this storey');
  const bw = Math.max(bb[2] - bb[0], 0.1), bh = Math.max(bb[3] - bb[1], 0.1), mx = (bb[0] + bb[2]) / 2, my = (bb[1] + bb[3]) / 2;
  let scale = +o.scale; if (!scale) { const need = Math.max(bw * 1000 / (fw * 0.92), bh * 1000 / (fh * 0.92)); scale = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 2000, 2500, 5000, 10000].find(v => v >= need) || Math.ceil(need) }
  const dpi = W * H > 500000 ? 110 : W * H > 250000 ? 140 : 200, pxmm = dpi / 25.4, cw = Math.round(fw * pxmm), ch = Math.round(fh * pxmm);
  const can = document.createElement('canvas'); can.width = cw; can.height = ch; const keep = { cx, s: cam.s, ox: cam.ox, oy: cam.oy };
  try { cx = can.getContext('2d'); PLOT = { w: cw, h: ch, pxmm, mono: o.mono }; cam.s = pxmm * 1000 / scale; cam.ox = cw / 2 - mx * cam.s; cam.oy = ch / 2 - my * cam.s; drawPlan() }
  finally { PLOT = null; cx = keep.cx; cam.s = keep.s; cam.ox = keep.ox; cam.oy = keep.oy; drawPlan() }
  const { jsPDF } = await loadJsPDF(), doc = new jsPDF({ orientation: W > H ? 'landscape' : 'portrait', unit: 'mm', format: o.paper.toLowerCase() });
  doc.addImage(can.toDataURL('image/png'), 'PNG', m, m, fw, fh, undefined, 'FAST');
  doc.setDrawColor(0); doc.setLineWidth(0.5); doc.rect(m, m, fw, fh + tb);
  const ty = m + fh; doc.setLineWidth(0.35); doc.line(m, ty, m + fw, ty);
  const cols = [['PROJECT', P.name, 0.3], ['DRAWING', o.title, 0.28], ['SCALE', F.view?.t === 'det' ? 'As written' : '1:' + scale + ' @ ' + o.paper, 0.12], ['DATE', new Date().toLocaleDateString('en-JM'), 0.1], ['DRAWN BY', o.by || '—', 0.12], ['SHEET', o.sheet || '—', 0.08]];
  let x = m; for (const [k, v, f] of cols) { const w = fw * f; if (x > m) doc.line(x, ty, x, ty + tb); doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(110); doc.text(k, x + 2, ty + 4.5); doc.setFont('helvetica', 'bold'); doc.setFontSize(k === 'PROJECT' || k === 'DRAWING' ? 11 : 9.5); doc.setTextColor(0); doc.text(doc.splitTextToSize(String(v || ''), w - 4).slice(0, 2), x + 2, ty + 10.5); x += w }
  const nice = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500], len = nice.find(v => v * 1000 / scale >= 25) || 1, Lmm = len * 1000 / scale, bx = m + 5, by = m + fh - 7;
  if (F.view?.t !== 'det') { doc.setFillColor(255); doc.rect(bx - 2, by - 5, Lmm + 18, 10, 'F'); doc.setLineWidth(0.2); for (let k = 0; k < 4; k++) { doc.setFillColor(k % 2 ? 255 : 0); doc.rect(bx + Lmm * k / 4, by, Lmm / 4, 1.6, 'FD') }
  doc.setFontSize(6.5); doc.setFont('helvetica', 'normal'); doc.text('0', bx, by - 1); doc.text(len + ' m', bx + Lmm, by - 1) }
  doc.setFontSize(6); doc.setTextColor(120); doc.text('KEYSTONE BIM', m + fw - 2, m + fh - 2, { align: 'right' });
  const fits = bw * 1000 / scale <= fw + 1 && bh * 1000 / scale <= fh + 1;
  await giveFile(fname(' - ' + (o.title || 'plan').replace(/[^\w\- ]+/g, '') + '.pdf'), doc.output('arraybuffer'), 'application/pdf');
  if (!fits) log('Note: at 1:' + scale + ' the drawing is bigger than the ' + o.paper + ' sheet, so the edges were cut off. Choose a bigger paper or a smaller scale (e.g. 1:' + scale * 2 + ').');
}
function openOutput() {
  const sel = (id, label, opts, v) => `<label class="f">${label}<select id="${id}">${opts.map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${b}</option>`).join('')}</select></label>`;
  $('#mcard').innerHTML = `<h2>Print & DXF</h2><h3 class="mh">Print to PDF</h3>
    <div class="g2">${sel('pp', 'Paper', Object.keys(PAPER).map(k => [k, k]), dflt('plotPaper', 'A3'))}${sel('po', 'Orientation', [['l', 'Landscape'], ['p', 'Portrait']], F.view?.t === 'det' ? 'p' : dflt('plotOrient', 'l'))}</div>
    <div class="g2">${sel('ps', 'Scale', [['0', 'Fit to paper'], ['20', '1:20'], ['50', '1:50'], ['100', '1:100'], ['200', '1:200'], ['500', '1:500'], ['1000', '1:1000']], F.view?.t === 'det' ? '0' : dflt('plotScale', '0'))}${sel('pa', 'What to print', [['ext', 'Whole storey'], ['view', 'What is on screen']], 'ext')}</div>
    ${sel('pm', 'Colours', [['1', 'Black and white'], ['0', 'Colour']], '1')}
    <label class="f">Drawing title<input id="pt" value="${esc(F.view ? viewName() : F.found ? 'Foundation plan' : F.lit ? 'Lighting plan' : level(P, cur).name + ' plan')}"></label>
    <div class="g2"><label class="f">Drawn by<input id="pd" value="${esc(dflt('drawnBy', ''))}"></label><label class="f">Sheet no.<input id="pn" value="${esc(dflt('sheetNo', 'A-101'))}"></label></div>
    <button class="b p" id="mPdf" style="width:100%">Make PDF</button>
    <h3 class="mh">DXF — for AutoCAD</h3><p class="note">Export sends this storey (walls, doors, windows, columns and all drawing items) as a DXF that AutoCAD opens. To bring an AutoCAD drawing in, save it as DXF in AutoCAD first (Save As → DXF); DWG files can't be read here.</p>
    <div class="g2"><button class="b" id="mDxfOut">Export DXF</button><button class="b" id="mDxfIn">Import DXF</button></div><p></p><button class="b" id="mClose" style="width:100%">Close</button>`;
  $('#modal').classList.add('on');
  $('#mClose').onclick = closeModal; $('#mDxfOut').onclick = exportDXF; $('#mDxfIn').onclick = () => $('#fDxf').click();
  $('#mPdf').onclick = async () => { const o = { paper: $('#pp').value, orient: $('#po').value, scale: $('#ps').value, area: $('#pa').value, mono: $('#pm').value === '1', title: $('#pt').value.trim(), by: $('#pd').value.trim(), sheet: $('#pn').value.trim() };
    Object.assign(P.defaults, { plotPaper: o.paper, ...(F.view?.t === 'det' ? {} : { plotOrient: o.orient, plotScale: o.scale }), drawnBy: o.by, sheetNo: o.sheet }); store.set('ks2:current', JSON.stringify(P));
    const b = $('#mPdf'); b.disabled = true; b.textContent = 'Making PDF…'; try { await makePDF(o) } catch (e) { console.error(e); toast('Could not make the PDF: ' + (e.message || e)) } finally { b.disabled = false; b.textContent = 'Make PDF' } };
}
$('#fDxf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (/\.dwg$/i.test(f.name)) return toast('DWG files can\'t be read here — save it as DXF in AutoCAD first'); toast('Reading ' + f.name + '…'); importDXF(await f.text(), f.name) };
document.querySelectorAll('[data-act=out]').forEach(b => b.onclick = openOutput);


/* ---------------- steel ---------------- */
const STC = { 'Column bases': '#b45309', Columns: '#dc2626', 'Stiffener columns': '#ea580c', 'Stiffener bases': '#a16207', 'Wall footings': '#d97706', 'Ground beams': '#7c3aed', 'Retaining walls': '#0891b2', 'Block walls': '#2563eb', Lintels: '#0891b2', 'Roof beams': '#db2777', 'Roof slab': '#15803d', 'Roof slab distribution': '#2dd4bf', 'Over-supports': '#ffd400', Chairs: '#111827', 'Upper floor slabs': '#15803d', Stairs: '#9333ea', 'Floor mesh': '#64748b' }, stHide = new Set(), stG = g => g.startsWith('Roof beams') ? 'Roof beams' : g, stM = new Map();
const MG = new THREE.MeshStandardMaterial({ color: '#94a3b8', transparent: true, opacity: 0.09, depthWrite: false, roughness: 1, side: THREE.DoubleSide });
function drawSteel(ci, lvs) { for (const m of [...grp.children]) { const k = m.userData.k; if (m.isMesh && !m.isInstancedMesh && ['wall', 'col', 'pave', 'slab', 'roof'].includes(k) && m.material !== M.sel) { m.material = MG; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 2 } else if (m.material !== M.sel || m.isInstancedMesh) { m.traverse(o => { if (o.geometry) o.geometry.dispose() }); grp.remove(m) } }
  const B = barsOf(P); if (!B) return; const top = v3s.cut && lvs[ci] ? lvs[ci].elev + lvs[ci].height - 0.02 : Infinity, by = new Map(), A = new THREE.Vector3(), Z = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), m = new THREE.Matrix4();
  for (const s of B.segs) { const g = stG(s[7]); if (stHide.has(g) || (!v3s.roof && (g === 'Roof slab' || g === 'Roof slab distribution' || g === 'Over-supports' || g === 'Chairs' || g === 'Roof beams')) || Math.min(s[1], s[4]) > top) continue; (by.get(g) || by.set(g, []).get(g)).push(s) }
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); for (const [g, L] of by) { const c = STC[g] || '#dc2626'; if (!stM.has(c)) stM.set(c, [new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.2 }), new THREE.LineBasicMaterial({ color: c })]); const [mm, ml] = stM.get(c), I = new THREE.InstancedMesh(cyl.clone(), mm, L.length), pos = new Float32Array(L.length * 6);
    L.forEach((s, i) => { A.set(s[3] - s[0], s[4] - s[1], s[5] - s[2]); const len = A.length() || 1e-6; q.setFromUnitVectors(Y, A.multiplyScalar(1 / len)); m.compose(Z.set((s[0] + s[3]) / 2, (s[1] + s[4]) / 2, (s[2] + s[5]) / 2), q, new THREE.Vector3(s[6] / 2000, len, s[6] / 2000)); I.setMatrixAt(i, m); pos.set(s.slice(0, 6), i * 6) }); I.userData = { k: 'bar' }; I.frustumCulled = false; grp.add(I);
    // thin lines as well, so bars still show when the whole building is in view
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); const ls = new THREE.LineSegments(lg, ml); ls.userData = { k: 'bar' }; grp.add(ls) } cyl.dispose() }
function steelOff() { v3s.steel = false; $('#b3steel')?.setAttribute('aria-pressed', false) }
function setSteel(on) { if (on && walk) endWalk(); v3s.steel = on; $('#b3steel').setAttribute('aria-pressed', on); if (on) { if (brush.on) setPaint(false); S = []; if (F.view) F.view = null; if ($('#stage').classList.contains('plan')) $('[data-v=split]').click() } renderSide(); renderProps(); drawPlan(); rebuild3D() }
function setSteelSize(k, v) { const b = barSpec(v), t = String(v).trim(), link = /Link|Tight|stripT|wall[VH]|roof|^pad$|stiffPad|^chair$|^stair/.test(k) || /^b:.*:l$/.test(k); if (t && (!b || !!b.s !== link)) { toast(link ? 'Type a bar size and spacing, such as 10 @ 300' : 'Type how many and what size, such as 4 × 25'); return renderProps() }
  const txt = !t ? '' : b.s ? b.d + ' @ ' + Math.round(b.s * 1000) : b.n + ' × ' + b.d; edit('Steel changed.', () => { const Q = P.steel ||= { beams: {} }; Q.mine = true; const m = /^b:(.*):([ml])$/.exec(k); if (m) ((Q.beams ||= {})[m[1]] ||= {})[m[2]] = txt; else if (txt) Q[k] = txt; else delete Q[k] }) }
function steelProps() { const Q = P.steel, kg = v => v >= 1000 ? nf(v / 1000, 2) + ' t' : nf(v, 0) + ' kg';
  if (!Q) return `<h3>Steel</h3><p class="note" style="margin-top:0">This project has no bar sizes yet. Start with usual sizes for a single-storey block building, then change them to the engineer's.</p><button class="b p" id="stTyp" style="width:100%">Put in usual sizes</button>`;
  const B = barsOf(P), has = [...new Set([...B.rows.map(r => stG(r.g)), ...(B.mesh ? ['Floor mesh'] : [])])], bm = [...new Set([...P.pave.filter(a => a.kind === 'beam' && !a.ground).map(a => a.name)].filter(n => Q.beams?.[n]))], other = P.pave.some(a => a.kind === 'beam' && !a.ground && !Q.beams?.[a.name]), gb = P.pave.some(a => a.ground), F2 = (k, l, v) => field(l, 'st_' + k, v || '', { text: true, ph: 'none' });
  const rows = STEEL_ROWS.filter(([k]) => (gb || !/^gb/.test(k)) && (other || !/^beam/.test(k)) && (P.columns.some(c => c.sh) || !/^stiff/.test(k)));
  return `<h3>Steel</h3><p class="note" style="margin-top:0">${Q.typical && !Q.mine ? 'Usual sizes only, not an engineer\'s design. Change them to the sizes on the structural drawings.' : Q.from?.length ? 'Bar sizes read from sheet' + (Q.from.length > 1 ? 's ' : ' ') + Q.from.join(', ') + (Q.mine ? ', with your changes' : '') + '.' : 'Bar sizes you put in.'}</p>
  <button class="b p" id="stDet" style="width:100%">See the steel details drawing</button>
  <h3>Show</h3><div class="tree">${has.map(g => `<div data-stg="${esc(g)}" style="opacity:${stHide.has(g) ? 0.45 : 1}"><span><i style="display:inline-block;width:11px;height:11px;border-radius:3px;background:${STC[g] || '#dc2626'};margin-right:7px"></i>${esc(g)}</span><span class="mono">${stHide.has(g) ? 'off' : 'on'}</span></div>`).join('')}</div>
  <h3>Total</h3><div class="qty"><span>All bars</span><b>${kg(B.kg)}</b>${Object.entries(B.size).sort((a, b) => a[0] - b[0]).map(([d, z]) => `<span>${d} mm bars, ${nf(z.len, 0)} m</span><b>${kg(z.kg)}</b>`).join('')}${B.mesh ? `<span>Mesh in floors${/\d/.test(Q.mesh) ? ' (' + esc(Q.mesh) + ')' : ''}</span><b>${nf(B.mesh, 0)} m²</b>` : ''}</div><p class="note">Laps and cutting waste are not added.</p><button class="b" id="stCsv" style="width:100%">Save steel schedule (CSV)</button>
  <h3>Schedule</h3><div class="qty">${B.rows.map(r => `<span>${esc(r.g)}: ${esc(r.use.toLowerCase())}, ${r.d} mm, ${nf(r.n, 0)} no.</span><b>${kg(r.kg)}</b>`).join('')}</div>
  <h3>Bar sizes</h3>${rows.map(([k, l]) => F2(k, l, Q[k])).join('')}${bm.map(n => F2('b:' + n + ':m', n + ' bars', Q.beams[n].m) + F2('b:' + n + ':l', n + ' links', Q.beams[n].l)).join('')}` }
function bindSteel() { if ($('#stDet')) $('#stDet').onclick = () => setView({ t: 'det' }); if ($('#stTyp')) $('#stTyp').onclick = () => edit('Usual steel sizes put in.', () => P.steel = JSON.parse(JSON.stringify(TYPICAL)));
  document.querySelectorAll('[data-stg]').forEach(d => d.onclick = () => { const g = d.dataset.stg; stHide.has(g) ? stHide.delete(g) : stHide.add(g); renderProps(); rebuild3D() });
  if ($('#stCsv')) $('#stCsv').onclick = () => { const B = barsOf(P), q = v => '"' + String(v).replace(/"/g, '""') + '"', n = v => v.toFixed(2); giveFile(P.name.replace(/[^\w -]/g, '') + ' - steel schedule.csv', '\ufeff' + [['Member', 'Bars', 'Size (mm)', 'Number', 'Average length (m)', 'Total length (m)', 'Weight (kg)'].map(q).join(','), ...B.rows.map(r => [q(r.g), q(r.use), r.d, r.n, n(r.len / r.n), n(r.len), n(r.kg)].join(',')), [q('Total'), '', '', '', '', n(B.rows.reduce((s, r) => s + r.len, 0)), n(B.kg)].join(','), ...(B.mesh ? [[q('Floor mesh ' + P.steel.mesh + ' (m2)'), '', '', '', '', n(B.mesh), ''].join(',')] : []), q('Laps and cutting waste are not added.')].join('\r\n'), 'text/csv') } }

/* ---------------- paving and ramps (open concrete areas) ---------------- */
const rampSlope = a => { const run = D((a.pts[2][0] + a.pts[3][0] - a.pts[0][0] - a.pts[1][0]) / 2, (a.pts[2][1] + a.pts[3][1] - a.pts[0][1] - a.pts[1][1]) / 2), rise = Math.abs(a.high - a.low); return { run, rise, n: rise > 0.001 ? run / rise : 0 } };
const paveArea = a => polyArea(a.pts) - (a.hole ? polyArea(a.hole) : 0);
const beamPts = a => { const [p, q] = a.pts, L = D(q[0] - p[0], q[1] - p[1]) || 1, nx = -(q[1] - p[1]) / L * a.w / 2, ny = (q[0] - p[0]) / L * a.w / 2; return [[p[0] + nx, p[1] + ny], [q[0] + nx, q[1] + ny], [q[0] - nx, q[1] - ny], [p[0] - nx, p[1] - ny]] };
function drawPave() {
  for (const a of P.pave) { if (a.lv !== cur) continue; const sel = isSel('pave', a.id), hv = !PLOT && hover?.k === 'pave' && hover.id === a.id;
    if (a.kind === 'beam') { if (a.ground || PLOT || !(F.beams || sel)) continue; cx.setLineDash([7, 5]); cx.strokeStyle = sel || hv ? '#fbbf24' : '#6d6ab8'; cx.lineWidth = sel ? 2 : 1; path(beamPts(a)); cx.stroke(); cx.setLineDash([]); continue }
    if (a.kind === 'exist') { const q = existing(a); cx.strokeStyle = PLOT ? '#555555' : sel || hv ? '#fbbf24' : '#a79bc0'; cx.lineWidth = PLOT ? 0.25 * U() : sel ? 2 : 1; cx.setLineDash([8, 5]); path(a.pts, true); cx.stroke(); cx.setLineDash([]); cx.beginPath(); const Z = p => W2S(p[0], p[1]); cx.moveTo(...Z(q.ridge[0])); cx.lineTo(...Z(q.ridge[1])); for (const [c, r] of [[0, 0], [3, 0], [1, 1], [2, 1]]) if (a.hip?.[r] > 0) { cx.moveTo(...Z(a.pts[c])); cx.lineTo(...Z(q.ridge[r])) } cx.stroke(); const m = Z([(a.pts[0][0] + a.pts[2][0]) / 2, (a.pts[0][1] + a.pts[2][1]) / 2]); cx.fillStyle = cx.strokeStyle; cx.font = '600 ' + Math.max(9, Math.min(15, 0.7 * cam.s)) + 'px Inter, sans-serif'; cx.textAlign = 'center'; if (cam.s > 3) cx.fillText(a.name, m[0], m[1] - 6); continue }
    if (a.kind === 'rwall') { const q = wallParts(a), h = a.w / 2, W = (s, o) => W2S(...q.at(s, o)), rect = (s0, s1, o) => { for (const [i, [s, k]] of [[s0, o], [s1, o], [s1, -o], [s0, -o]].entries()) { const z = W(s, k); i ? cx.lineTo(...z) : cx.moveTo(...z) } cx.closePath() }; cx.strokeStyle = PLOT ? '#000000' : sel || hv ? '#fbbf24' : '#e8a87c'; cx.lineWidth = PLOT ? 0.35 * U() : sel ? 2.5 : 1.3; cx.beginPath(); rect(0, q.L, h); cx.stroke(); cx.lineWidth = PLOT ? 0.18 * U() : 0.8; cx.beginPath(); if (cam.s > 14) for (let s = 0.4; s < q.L; s += 0.4) { cx.moveTo(...W(s, h)); cx.lineTo(...W(s, -h)) } cx.stroke(); cx.fillStyle = cx.strokeStyle; cx.beginPath(); for (const s of q.stiff) rect(s - 0.203, s + 0.203, h); cx.fill(); continue }
    if (a.kind === 'parts') { if (a.mat === 'mark') continue; cx.strokeStyle = PLOT ? '#555555' : sel || hv ? '#fbbf24' : a.mat === 'wood' ? '#b98a56' : '#94a3b8'; cx.lineWidth = PLOT ? 0.18 * U() : sel ? 1.6 : 0.8; cx.beginPath(); for (const m of a.m) { if (D(m[3] - m[0], m[4] - m[1]) > 0.01) { cx.moveTo(...W2S(m[0], m[1])); cx.lineTo(...W2S(m[3], m[4])) } else { const [x, y] = W2S(m[0], m[1]), r = Math.max(1.5, m[6] / 2 * cam.s); cx.moveTo(x + r, y); cx.arc(x, y, r, 0, PI2) } } cx.stroke(); continue }
    if (a.kind === 'roof' || a.kind === 'rail' || a.cover) { const roof = a.kind !== 'rail'; cx.setLineDash(roof ? [10, 6] : []); cx.strokeStyle = PLOT ? '#000000' : sel || hv ? '#fbbf24' : roof ? '#a78bfa' : '#5eead4'; cx.lineWidth = PLOT ? 0.35 * U() : sel ? 2.5 : 1.5; for (const r of [a.pts, a.hole].filter(Boolean)) { path(r, !roof); cx.stroke() } cx.setLineDash([]); continue }
    cx.beginPath(); for (const ring of [a.pts, a.hole].filter(Boolean)) ring.forEach((p, i) => { const [x, y] = W2S(p[0], p[1]); i ? cx.lineTo(x, y) : cx.moveTo(x, y) }), cx.closePath();
    cx.fillStyle = PLOT ? (a.kind === 'ramp' ? '#e5e5e5' : '#f2f2f2') : sel ? '#4a3b17' : a.kind === 'ramp' ? (hv ? '#3b4a60' : '#334155') : (hv ? '#273449' : '#1c2636'); cx.fill('evenodd');
    cx.strokeStyle = PLOT ? '#000000' : sel ? '#fbbf24' : '#64748b'; cx.lineWidth = PLOT ? 0.35 * U() : sel ? 2 : 1; cx.stroke();
    if (a.kind === 'stair') { const q = partsOf(a), h = a.w / 2, p = (f, x, y) => W2S(f.o[0] + f.u[0] * x + f.v[0] * y, f.o[1] + f.u[1] * x + f.v[1] * y), L = (A, B) => { cx.moveTo(...A); cx.lineTo(...B) }; cx.strokeStyle = PLOT ? '#000000' : sel ? '#fbbf24' : '#94a3b8'; cx.lineWidth = PLOT ? 0.25 * U() : 1; cx.beginPath(); for (const f of q.fl) { for (let i = 0; i < f.n; i++) L(p(f, i * f.g, -h), p(f, i * f.g, h)); L(p(f, 0, -h), p(f, f.run, -h)); L(p(f, 0, h), p(f, f.run, h)) } cx.stroke();
      cx.strokeStyle = PLOT ? '#000000' : sel ? '#fbbf24' : '#e2e8f0'; cx.lineWidth = PLOT ? 0.35 * U() : 1.5; cx.beginPath(); const f0 = q.fl[0], f1 = q.fl.at(-1), e = [f1.o[0] + f1.u[0] * f1.run, f1.o[1] + f1.u[1] * f1.run], M = q.land.length ? a.form === 'U' ? [p(f0, f0.run + a.w / 2, 0), p(f1, -a.w / 2, 0)] : [p(f0, f0.run + a.w / 2, 0)] : [], W = [p(f0, 0.1, 0), ...M, W2S(...e)]; W.forEach((k, i) => i ? cx.lineTo(...k) : cx.moveTo(...k)); const z = W.at(-1), hw = 0.22 * cam.s, [ux, uy] = f1.u; cx.moveTo(z[0] - ux * hw - uy * hw * 0.6, z[1] - uy * hw + ux * hw * 0.6); cx.lineTo(...z); cx.lineTo(z[0] - ux * hw + uy * hw * 0.6, z[1] - uy * hw - ux * hw * 0.6); cx.stroke();
      if (cam.s > 18) { const k = p(f0, Math.min(0.5, f0.run / 2), h * 0.55); cx.fillStyle = PLOT ? '#000000' : '#f1f5f9'; cx.font = '600 ' + Math.max(9, Math.min(13, 0.2 * cam.s)) + 'px Inter, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('UP', ...k) } continue }
    if (a.kind === 'ramp' && !a.side) { const lo = { x: (a.pts[0][0] + a.pts[1][0]) / 2, y: (a.pts[0][1] + a.pts[1][1]) / 2 }, hi = { x: (a.pts[2][0] + a.pts[3][0]) / 2, y: (a.pts[2][1] + a.pts[3][1]) / 2 };
      const L = D(hi.x - lo.x, hi.y - lo.y) || 1, ux = (hi.x - lo.x) / L, uy = (hi.y - lo.y) / L, A = W2S(lo.x + ux * 0.25, lo.y + uy * 0.25), B = W2S(hi.x - ux * 0.25, hi.y - uy * 0.25), hw = 0.3 * cam.s;
      cx.strokeStyle = PLOT ? '#000000' : sel ? '#fbbf24' : '#cbd5e1'; cx.lineWidth = PLOT ? 0.35 * U() : 1.5; cx.beginPath(); cx.moveTo(A[0], A[1]); cx.lineTo(B[0], B[1]);
      cx.moveTo(B[0] - ux * hw - uy * hw * 0.6, B[1] - uy * hw + ux * hw * 0.6); cx.lineTo(B[0], B[1]); cx.lineTo(B[0] - ux * hw + uy * hw * 0.6, B[1] - uy * hw - ux * hw * 0.6); cx.stroke();
      const sl = rampSlope(a), [mx, my] = W2S((lo.x + hi.x) / 2, (lo.y + hi.y) / 2), fs = Math.max(9, Math.min(13, 0.32 * cam.s));
      if (L * cam.s > 40 && !a.side) { cx.save(); cx.translate(mx, my); let r = Math.atan2(uy, ux); if (r > Math.PI / 2 || r <= -Math.PI / 2) r += Math.PI; cx.rotate(r); cx.fillStyle = PLOT ? '#000000' : '#f1f5f9'; cx.font = '600 ' + fs + 'px Inter, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'bottom';
        cx.fillText('RAMP UP' + (sl.n ? ' 1:' + Math.round(sl.n) : ''), 0, -4); cx.restore() } }
    else if (!PLOT && cam.s > 4 && !a.side) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of a.hole || a.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
      if (!a.hole) { const [sx, sy] = W2S((x0 + x1) / 2, (y0 + y1) / 2); cx.fillStyle = '#94a3b8'; cx.font = '600 12px Inter, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText((a.name || 'Paving') + ' · ' + nf(a.top) + ' m', sx, sy) } }
  }
}
// three.js needs the hole wound the opposite way to the outline, or its inside faces vanish
const wind = r => r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x * y2 - x2 * y }, 0) > 0;
const holeIn = a => { const h = a.hole.map(p => new THREE.Vector2(p[0], -p[1])); return new THREE.Path(wind(a.hole) === wind(a.pts) ? h.reverse() : h) };
function fixMeshes(add, lvs, ci) {
  const corr = P.pave.filter(a => a.kind === 'paving'), CE = ceilingsOf(P), up = walk || (v3s.roof && !v3s.cut), topLv = [...P.levels].sort((a, b) => b.elev - a.elev)[0];
  // what a light or fan hangs from: the hung ceiling if there is one over it, else the slab
  const over = (q, lv) => { const c = lv === topLv && CE.find(c => inPoly(q, c.pts) && !c.holes.some(h => inPoly(q, h))), r = P.pave.find(a => a.kind === 'roof' && a.lv === lv.id); return c ? c.z0 : lv.elev + (r ? r.base : lv.height) };
  const many = { light: [], lamp: [], fan: [] }; for (const q of P.fix) if (many[q.k] && up) { const i = lvs.findIndex(l => l.id === q.lv); if (i >= 0) many[q.k].push([q, over(q, lvs[i])]) } hang(many);
  for (const q of P.fix) { const i = lvs.findIndex(l => l.id === q.lv); if (i < 0 || (v3s.cut && !walk && i > ci)) continue; const b = lvs[i].elev + (q.dz || 0), sel = isSel('fix', q.id), ud = { k: 'fix', id: q.id }, ry = -q.r * Math.PI / 2, mt = m => sel ? M.sel : q.pc ? paintM(m, 'x', q.pc) : m;
    const bx = (a, o, w, d, z0, z1, m) => { const [x, y] = fixAt(q, a, o); return add(new THREE.BoxGeometry(d, z1 - z0, w), mt(m), x, b + (z0 + z1) / 2, y, ry, ud) }, egg = (o, ra, ro, z0, z1, m, k = 1) => { const [x, y] = fixAt(q, 0, o), g = new THREE.CylinderGeometry(1, k, 1, 28); g.scale(ro, z1 - z0, ra); return add(g, mt(m), x, b + (z0 + z1) / 2, y, ry, ud) };
    if (ABOVE.has(q.k)) continue;
    if (q.k === 'shower') { const w = q.w, d = q.d; bx(0, d / 2, w, d, 0, 0.03, M.china); bx(0, d - 0.05, w, 0.1, 0, 0.1, M.stone); bx(0, 0.006, w, 0.012, 0.03, 2, M.china); bx(0, 0.03, 0.03, 0.03, 1, 2.05, M.frame); bx(0, 0.14, 0.025, 0.24, 2.03, 2.055, M.frame); bx(0, 0.25, 0.16, 0.16, 1.99, 2.03, M.frame); bx(0, 0.05, 0.16, 0.07, 1.02, 1.1, M.frame); bx(0, d / 2, 0.1, 0.1, 0.03, 0.035, M.bowl); continue }
    if (q.k === 'wc') { const d = q.d; bx(0, 0.1, 0.46, 0.19, 0.36, 0.72, M.china); bx(0, 0.1, 0.49, 0.22, 0.72, 0.76, M.china); egg(d * 0.62, 0.185, d * 0.35, 0.2, 0.39, M.china, 0.62); egg(d * 0.55, 0.12, d * 0.27, 0, 0.21, M.china, 1.05); egg(d * 0.62, 0.195, d * 0.37, 0.39, 0.425, M.china); continue }
    if (q.k === 'socket' || q.k === 'switch') { const sw = q.k === 'switch', hi = !sw && P.fix.some(f => f.lv === q.lv && /^(counter|basin|fridge|range)$/.test(f.k) && f.h < 1.2 && Math.abs(f.x - q.x) < (f.r % 2 ? f.w : f.d) / 2 + 0.12 && Math.abs(f.y - q.y) < (f.r % 2 ? f.d : f.w) / 2 + 0.12), z = sw ? 1.2 : hi ? 1.1 : 0.4, n = Math.min(4, q.gang || 1); bx(0, q.d / 2, q.w, q.d, z, z + q.h, M.china); if (sw) for (let i = 0; i < n; i++) bx((i - (n - 1) / 2) * 0.018, q.d + 0.003, 0.012, 0.006, z + 0.025, z + 0.06, M.frame); else for (const a of [-0.035, 0.035]) bx(a, q.d + 0.002, 0.03, 0.004, z + 0.028, z + 0.058, M.bowl); continue }
    if (q.k === 'shelf') { for (const z of [0.1, 0.65, 1.2, 1.75]) bx(0, q.d / 2, q.w, q.d, z, z + 0.03, M.woodt); for (const a of [-1, 1]) for (const o of [0.02, q.d - 0.02]) bx(a * (q.w / 2 - 0.02), o, 0.04, 0.04, 0, q.h, M.woodt); continue }
    if (q.k === 'chair' && q.desk) { const w = 0.5; bx(0, q.d / 2, 0.05, 0.05, 0.08, 0.44, M.frame); bx(0, q.d / 2, 0.5, 0.05, 0.05, 0.08, M.bowl); bx(0, q.d / 2, 0.05, 0.5, 0.05, 0.08, M.bowl); bx(0, q.d / 2, w, 0.48, 0.44, 0.52, M.bowl); bx(0, 0.07, w - 0.06, 0.06, 0.58, q.h, M.bowl); for (const a of [-1, 1]) { bx(a * (w / 2), q.d / 2, 0.05, 0.3, 0.66, 0.69, M.bowl); bx(a * (w / 2), q.d / 2, 0.03, 0.03, 0.5, 0.66, M.frame) } continue }
    if (q.k === 'chair') { const w = q.w, d = q.d, P = (a, o) => bx(a, o, 0.035, 0.035, 0, 0.43, M.frame); for (const a of [-1, 1]) for (const o of [0.03, d - 0.03]) P(a * (w / 2 - 0.03), o); bx(0, d / 2, w - 0.01, d - 0.01, 0.43, 0.46, M.woodt); for (const a of [-1, 1]) bx(a * (w / 2 - 0.03), 0.02, 0.035, 0.03, 0.46, q.h, M.frame); bx(0, 0.02, w - 0.02, 0.025, q.h - 0.24, q.h, M.woodt); continue }
    if (q.k === 'tray') { bx(0, q.d / 2, q.w, q.d, 0, q.h - 0.18, M.china); for (const o of [0.03, q.d - 0.03]) bx(0, o, q.w, 0.06, q.h - 0.18, q.h, M.china); for (const a of [-1, 1]) bx(a * (q.w / 2 - 0.03), q.d / 2, 0.06, q.d, q.h - 0.18, q.h, M.china); bx(0, 0.04, 0.03, 0.03, q.h + 0.25, q.h + 0.5, M.frame); bx(0, 0.1, 0.025, 0.16, q.h + 0.3, q.h + 0.325, M.frame); continue }
    if (q.k === 'pin') { const z = q.z ?? 0.9; bx(0, 0.012, q.w, 0.024, z, z + q.h, M.woodt); bx(0, 0.02, q.w - 0.1, 0.02, z + 0.05, z + q.h - 0.05, M.pinb); continue }
    if (q.k === 'board' && q.z != null) { const z = q.z, t = z + q.h; bx(0, 0.022, q.w - 0.15, 0.044, z, t, M.woodt); bx(0, 0.034, q.w - 0.25, 0.03, z + 0.05, t - 0.05, M.wboard); bx(0, 0.07, q.w - 0.15, 0.1, z - 0.005, z + 0.046, M.woodt); if (q.val) { const w = q.w + 0.23; bx(0, 0.1, w, 0.2, t + 0.15, t + 0.175, M.woodt); bx(0, 0.19, w, 0.025, t - 0.05, t + 0.15, M.woodt); for (const a of [-1, 1]) bx(a * (w / 2 - 0.013), 0.1, 0.025, 0.2, t - 0.02, t + 0.15, M.woodt); bx(0, 0.1, 2.2, 0.035, t + 0.07, t + 0.105, M_LIT) } continue }
    if (q.k === 'range') { bx(0, q.d / 2, q.w, q.d, 0.06, q.h, M.steelw); bx(0, 0.02, q.w, 0.04, q.h, q.h + 0.2, M.steelw); bx(0, q.d + 0.004, q.w * 0.8, 0.012, 0.2, 0.62, M.bowl); bx(0, q.d + 0.03, q.w * 0.7, 0.025, 0.66, 0.685, M.frame); for (const i of [-1, 0, 1]) for (const j of [0.3, 0.7]) { bx(i * q.w / 3.3, q.d * j, 0.2, 0.2, q.h, q.h + 0.02, M.bowl) } continue }
    if (q.k === 'fire') { const [x, y] = fixAt(q, 0, 0.09), c = (r, z0, z1, m) => add(new THREE.CylinderGeometry(r, r, z1 - z0, 16), mt(m), x, b + (z0 + z1) / 2, y, 0, ud); c(0.065, 0.95, 1.38, M.red); c(0.03, 1.38, 1.46, M.bowl); bx(0.05, 0.12, 0.1, 0.03, 1.43, 1.46, M.bowl); bx(0, 0.015, 0.12, 0.03, 1.1, 1.2, M.frame); if (q.gas) bx(0.075, 0.1, 0.03, 0.05, 1.05, 1.35, M.bowl); continue }
    if (q.k === 'cupb') { bx(0, q.d / 2, q.w, q.d, q.z, q.z + q.h, M.unit); bx(0, q.d + 0.004, 0.008, 0.006, q.z + 0.02, q.z + q.h - 0.02, M.frame); continue }
    if (q.k === 'urinal' && q.one) { bx(0, 0.02, q.w, 0.04, 0.5, 1.15, M.china); egg(0.15, q.w * 0.42, 0.16, 0.48, 0.78, M.china, 0.6); egg(0.16, q.w * 0.32, 0.11, 0.76, 0.785, M.bowl); bx(0, 0.05, 0.025, 0.03, 1.15, 1.35, M.frame); continue }
    if (q.k === 'board') { bx(0, 0.02, q.w, 0.04, 0.9, 2.1, M.frame); bx(0, 0.035, q.w - 0.08, 0.03, 0.94, 2.06, M.wboard); bx(0, 0.06, q.w * 0.6, 0.08, 0.88, 0.9, M.frame); continue }
    if (q.k === 'step') { const [x, y] = [q.x, q.y], on = corr.find(a => a.lv === q.lv && inPoly({ x, y }, a.pts) && !(a.hole && inPoly({ x, y }, a.hole))), lo = on ? on.top : foundSet(P).gl; if (lo < -0.05) bx(0, q.d / 2, q.w, q.d, lo, lo / 2, M.pave); continue }
    if (q.k === 'fridge') { bx(0, q.d / 2, q.w, q.d, 0, q.h, M.china); bx(0, q.d + 0.01, 0.02, 0.02, 0.1, q.h - 0.1, M.frame); continue }
    if (q.k === 'urinal') { bx(0, q.d / 2, q.w, q.d, 0, 0.1, M.stone); bx(0, 0.03, q.w, 0.06, 0.1, 1.2, M.china); bx(0, 0.36, q.w, 0.06, 0.1, 0.3, M.china); continue }
    if (q.k === 'table') { bx(0, q.d / 2, q.w, q.d, q.h - 0.05, q.h, q.h < 0.8 ? M.woodt : M.top); for (const i of [-1, 1]) for (const j of [0.08, q.d - 0.08]) bx(i * (q.w / 2 - 0.08), j, 0.07, 0.07, 0, q.h - 0.05, M.frame); continue }
    if (q.k === 'trough') { bx(0, q.d / 2, q.w, q.d, 0.5, 0.58, M.stone); bx(0, 0.04, q.w, 0.08, 0.58, q.h, M.stone); bx(0, q.d - 0.04, q.w, 0.08, 0.58, q.h, M.stone); for (const i of [-1, 0, 1]) bx(i * (q.w / 2 - 0.06), q.d / 2, 0.12, q.d * 0.9, 0, 0.5, M.stone); for (const i of [-1, 1]) bx(i * (q.w / 2 - 0.04), q.d / 2, 0.08, q.d, 0.58, q.h, M.stone); const n = Math.max(2, Math.round(q.w / 0.61)); for (let i = 0; i < n; i++) bx(-q.w / 2 + q.w * (i + 0.5) / n, 0.14, 0.03, 0.16, q.h + 0.12, q.h + 0.15, M.frame); bx(0, 0.02, q.w, 0.04, q.h, q.h + 0.4, M.china); continue }
    bx(0, (q.d - 0.03) / 2, q.w, q.d - 0.03, 0.08, q.h - 0.04, M.unit); bx(0, (q.d - 0.08) / 2, q.w, q.d - 0.08, 0, 0.08, M.frame); bx(0, q.d / 2, q.w, q.d, q.h - 0.04, q.h, M.top); { const n = Math.max(1, Math.round(q.w / 0.6)); for (let i = 1; i < n; i++) bx(-q.w / 2 + q.w * i / n, q.d - 0.028, 0.008, 0.006, 0.1, q.h - 0.06, M.frame) }
    for (const v of q.n || []) { const a = fixAl(q, v), r = Math.min(0.19, q.w / 2 - 0.05); bx(a, q.d * 0.53, r * 2, q.d * 0.62, q.h - 0.02, q.h + 0.006, M.china); bx(a, q.d * 0.53, r * 2 - 0.05, q.d * 0.62 - 0.05, q.h, q.h + 0.009, M.bowl); bx(a, q.d * 0.14, 0.025, 0.025, q.h, q.h + 0.18, M.frame); bx(a, q.d * 0.14 + 0.06, 0.02, 0.14, q.h + 0.165, q.h + 0.185, M.frame) }
    if (q.hob != null) { bx(fixAl(q, q.hob), q.d / 2, 0.6, q.d - 0.04, 0.02, q.h + 0.01, M.frame); for (const i of [-1, 1]) for (const j of [-1, 1]) bx(fixAl(q, q.hob) + i * 0.15, q.d / 2 + j * 0.13, 0.15, 0.15, q.h + 0.01, q.h + 0.02, M.bowl) } } }
const M_LIT = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff7df', emissiveIntensity: 0.9, roughness: 0.6 });
// lights and fans, many of each drawn together so a whole school of them stays quick
function hang(many) { const mx = new THREE.Matrix4(), rot = new THREE.Matrix4(), put = (geo, mat, list, k) => { if (!list.length) return; const m = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((l, i) => m.setMatrixAt(i, l)); m.receiveShadow = true; m.userData = { k: 'up', kind: k }; grp.add(m) };
  const at = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => mx.makeTranslation(x, y, z).multiply(rot.makeRotationY(ry)).clone().scale(new THREE.Vector3(sx, sy, sz)), B = new THREE.BoxGeometry(1, 1, 1);
  put(B, M.frame, many.light.map(([q, z]) => at(q.x, z - 0.03, q.y, 0, q.r % 2 ? q.w : q.d, 0.06, q.r % 2 ? q.d : q.w)), 'light'); put(B, M_LIT, many.light.map(([q, z]) => at(q.x, z - 0.064, q.y, 0, (q.r % 2 ? q.w : q.d) - 0.06, 0.012, (q.r % 2 ? q.d : q.w) - 0.06)), 'light');
  put(new THREE.CylinderGeometry(1, 1, 1, 24), M.frame, many.lamp.map(([q, z]) => at(q.x, z - 0.015, q.y, 0, 0.16, 0.03, 0.16)), 'lamp'); put(new THREE.SphereGeometry(1, 20, 8, 0, PI2, Math.PI / 2, Math.PI / 2), M_LIT, many.lamp.map(([q, z]) => at(q.x, z - 0.03, q.y, 0, 0.14, 0.08, 0.14)), 'lamp');
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 20), F3 = many.fan; put(cyl, M.frame, F3.flatMap(([q, z]) => [at(q.x, z - 0.02, q.y, 0, 0.07, 0.04, 0.07), at(q.x, z - 0.16, q.y, 0, 0.013, 0.26, 0.013), at(q.x, z - 0.33, q.y, 0, 0.13, 0.1, 0.13)]), 'fan'); put(new THREE.SphereGeometry(1, 20, 8, 0, PI2, Math.PI / 2, Math.PI / 2), M_LIT, F3.map(([q, z]) => at(q.x, z - 0.38, q.y, 0, 0.09, 0.07, 0.09)), 'fan');
  put(B, M.unit, F3.flatMap(([q, z]) => Array.from({ length: q.blades || 5 }, (_, i) => { const t = (q.a || 0) + i * PI2 / (q.blades || 5), r = q.w / 2, m = 0.11 + (r - 0.11) / 2; return at(q.x + Math.cos(t) * m, z - 0.33, q.y + Math.sin(t) * m, -t, r - 0.11, 0.01, 0.13) })), 'fan') }
const railAt = a => Array.from({ length: a.bars || 3 }, (_, i) => (i + 1) / (a.bars || 3)); // heights of the pipes in a handrail
function paveMeshes(add, base) { const ceil = inkOf('ceil') || '#e9e9e6';
  for (const a of P.pave) { const lv = level(P, a.lv); if (!lv || (F.found && !(a.kind === 'beam' && a.ground)) || (!F.found && a.ground)) continue; const b = lv.elev, mat = isSel('pave', a.id) ? M.sel : paintM(M.pave, 'pave', a.pc), t = a.t || 0.15;
    const bar = (p, q, w, h, y, m) => { const L = D(q[0] - p[0], q[1] - p[1]); add(new THREE.BoxGeometry(L + (h > 0.1 ? w : 0), h, w), m, (p[0] + q[0]) / 2, y + h / 2, (p[1] + q[1]) / 2, -Math.atan2(q[1] - p[1], q[0] - p[0]), { k: 'pave', id: a.id }) };
    if (a.kind === 'beam') { if (!a.ground && !walk && (!v3s.roof || v3s.cut)) continue; const [p, q] = a.pts, L = D(q[0] - p[0], q[1] - p[1]), h = a.d - (a.over || 0); if (L > 0.01 && h > 0.01) add(new THREE.BoxGeometry(L, h, a.w + (a.w < 0.2 ? 0.004 : 0)), isSel('pave', a.id) ? M.sel : a.ground ? M.rc : paintM(M.col, 'beam', a.pc), (p[0] + q[0]) / 2, b + a.top - a.d + h / 2, (p[1] + q[1]) / 2, -Math.atan2(q[1] - p[1], q[0] - p[0]), { k: 'pave', id: a.id }); continue }
    if (a.kind === 'exist') { const q = existing(a), pick = isSel('pave', a.id) ? M.sel2 : null, ud = { k: 'pave', id: a.id, far: true }, sh = new THREE.Shape(q.walls.map(p => new THREE.Vector2(p[0], -p[1]))), g = new THREE.ExtrudeGeometry(sh, { depth: a.h + 1, bevelEnabled: false }); g.rotateX(-Math.PI / 2); add(g, pick || paintM(EXM.wall, 'x', a.pc), 0, b + a.base - 1, 0, 0, ud); const pos = []; for (const f of [...q.roof, q.soffit]) for (const k of f.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) pos.push(f[k][0], b + f[k][2], f[k][1]); const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g2.computeVertexNormals(); add(g2, pick || EXM.roof, 0, 0, 0, 0, ud); continue }
    if (a.kind === 'rwall') { const q = wallParts(a), pick = isSel('pave', a.id) ? M.sel : null, rot = -Math.atan2(q.uy, q.ux), ud = { k: 'pave', id: a.id }, [p] = a.pts, slab = (P2, w, m) => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(P2.map(k => new THREE.Vector2(k[0], k[1]))), { depth: w, bevelEnabled: false }); g.translate(0, 0, -w / 2); return add(g, pick || m, p[0], b, p[1], rot, ud) }, boxAt = (s, l, z0, z1, w, m, o = 0) => { const k = q.at(s, o); add(new THREE.BoxGeometry(l, z1 - z0, w), pick || m, k[0], b + (z0 + z1) / 2, k[1], rot, ud) };
      for (const k of q.steps) { slab([[k.s0, k.top], [k.s1, k.top], [k.s1, q.top(k.s1) - q.belt], [k.s0, q.top(k.s0) - q.belt]], a.w, a.smooth ? paintM(M.render, 'out', a.pc) : a.pc ? paintM(M.render, 'x', a.pc) : blockM()); if (k.d) boxAt((k.s0 + k.s1) / 2, k.s1 - k.s0, k.top - k.d, k.top, k.w, M.rc, a.plain ? 0 : -(a.side || 1) * (k.w / 2 - 0.305 - a.w / 2)) }
      if (q.belt) slab([[0, q.top(0) - q.belt], [q.L, q.top(q.L) - q.belt], [q.L, q.top(q.L)], [0, q.top(0)]], a.w + 0.016, M.rc); for (const s of q.stiff) boxAt(s, a.stiff || 0.406, q.bot(s), q.top(s) - q.belt - (q.top(s) - Math.min(q.top(s - 0.2), q.top(s + 0.2))), a.w + 0.014, M.rc);
      for (const [s, z] of q.weeps) { const g = new THREE.CylinderGeometry(0.05, 0.05, a.w + 0.03, 12); g.rotateX(Math.PI / 2); const k = q.at(s); add(g, WEEP, k[0], b + z, k[1], rot, ud) } continue }
    if (a.onRoof && (!v3s.roof && !walk || v3s.cut && !walk)) continue;
    if (a.kind === 'parts') { const pos = [], F6 = [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]; for (const m of a.m) { if (a.round) { const k = corners(m), R8 = Array.from({ length: 10 }, (_, i) => { const t = i / 10 * PI2, r = m[6] / 2, v = [0, 1, 2].map(j => (k.n[j] * Math.cos(t) + k.v[j] * Math.sin(t)) * r); return [[m[0] + v[0], m[1] + v[1], m[2] + v[2]], [m[3] + v[0], m[4] + v[1], m[5] + v[2]]] }); R8.forEach((c, i) => { const n = R8[(i + 1) % 10]; for (const z of [c[0], n[0], n[1], c[0], n[1], c[1]]) pos.push(z[0], b + z[2], z[1]) }) } else { const c = corners(m).c; for (const [p, q, r, w] of F6) for (const k of [p, q, r, p, r, w]) pos.push(c[k][0], b + c[k][2], c[k][1]) } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); add(g, isSel('pave', a.id) ? M.sel2 : paintM(PARTM[a.mat] || PARTM.wood, 'x', a.pc), 0, 0, 0, 0, { k: 'pave', id: a.id }); continue }
    if (a.cover) { const [A, B2, C2, D2] = a.pts, n = Math.max(4, Math.min(1600, Math.round(D(B2[0] - A[0], B2[1] - A[1]) / 0.019))), pos = [], at = (P0, P1, t, z) => [P0[0] + (P1[0] - P0[0]) * t, b + z + 0.009 * Math.cos(t * n / 2 * Math.PI), P0[1] + (P1[1] - P0[1]) * t]; for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n, e0 = at(A, B2, t0, a.low), e1 = at(A, B2, t1, a.low), r0 = at(D2, C2, t0, a.high), r1 = at(D2, C2, t1, a.high); pos.push(...e0, ...e1, ...r1, ...e0, ...r1, ...r0) } // corrugated sheet, ribs running down the slope
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); add(g, isSel('pave', a.id) ? M.sel2 : paintM(PARTM.sheet, 'x', a.pc), 0, 0, 0, 0, { k: 'pave', id: a.id }); continue }
    if (a.kind === 'rail') { const m = isSel('pave', a.id) ? M.sel : paintM(M.frame, 'rail', a.pc), [p, q] = a.pts; if (a.base2 != null) { const L = D(q[0] - p[0], q[1] - p[1]) || 1, d = a.base2 - a.base, rot = -Math.atan2(q[1] - p[1], q[0] - p[0]), put = (P2, w) => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(P2.map(k => new THREE.Vector2(k[0] - L / 2, k[1]))), { depth: w, bevelEnabled: false }); g.translate(0, 0, -w / 2); add(g, m, (p[0] + q[0]) / 2, b + a.base, (p[1] + q[1]) / 2, rot, { k: 'pave', id: a.id }) }; for (const k of railAt(a)) put([[0, a.h * k - 0.04], [L, d + a.h * k - 0.04], [L, d + a.h * k], [0, a.h * k]], 0.04); const n = Math.max(1, Math.round(L / 1.2)); for (let i = 0; i <= n; i++) { const x = Math.min(L - 0.05, L * i / n), y = d * x / L; put([[x, y], [x + 0.05, y], [x + 0.05, y + a.h], [x, y + a.h]], 0.05) } continue } const L = D(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(L / (a.bars ? 1.2 : 1.8))); for (const k of railAt(a)) bar(p, q, 0.04, 0.04, b + a.base + a.h * k - 0.04, m);
      for (let i = 0; i <= n; i++) add(new THREE.BoxGeometry(0.05, a.h, 0.05), m, p[0] + (q[0] - p[0]) * i / n, b + a.base + a.h / 2, p[1] + (q[1] - p[1]) * i / n, 0, { k: 'pave', id: a.id }); continue }
    if (a.kind === 'roof') { if (!walk && (!v3s.roof || v3s.cut)) continue; const m = isSel('pave', a.id) ? M.sel : M.roof, sh = new THREE.Shape(a.pts.map(p => new THREE.Vector2(p[0], -p[1]))); if (a.hole) sh.holes.push(holeIn(a));
      const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false }); g.rotateX(-Math.PI / 2); add(m === M.sel ? g : tint(g, (x, y) => y < -0.5 ? ceil : y > 0.5 ? inkOf('roof', a.pc) || '#a7adb3' : inkOf('edge') || '#efe8da'), m === M.sel ? m : M_V, 0, b + a.base, 0, 0, { k: 'pave', id: a.id }); for (const [x, y] of a.falls?.drains || []) add(new THREE.CylinderGeometry(0.1, 0.13, 0.06, 12), M.frame, x, b + a.base + t + 0.03, y, 0, { k: 'pave', id: a.id });
      if (a.up > 0.02) for (const [r, s] of [[a.pts, 1], [a.hole, -1]]) if (r) { const c = ringIn(r, 0.075 * s); c.forEach((p, i) => bar(p, c[(i + 1) % c.length], 0.15, a.up, b + a.base + t, isSel('pave', a.id) ? M.sel : paintM(M.render, 'edge'))) } continue }
    if (a.kind === 'stair') { const q = partsOf(a), m = mat === M.sel ? M.sel : paintM(M.pave2, 'pave', a.pc), side = (P2, f, y, w, mt) => { const g = new THREE.ExtrudeGeometry(new THREE.Shape(P2.map(p => new THREE.Vector2(p[0], p[1]))), { depth: w, bevelEnabled: false }), o = [f.o[0] + f.v[0] * (y - w / 2), f.o[1] + f.v[1] * (y - w / 2)]; g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(f.u[0], 0, f.u[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(f.v[0], 0, f.v[1])).setPosition(o[0], b, o[1])); add(g, mt, 0, 0, 0, 0, { k: 'pave', id: a.id }) };
      for (const f of q.fl) side(profile(f, t, a.solid), f, 0, a.w, m); for (const l of q.land) { const g = new THREE.ExtrudeGeometry(new THREE.Shape(l.pts.map(p => new THREE.Vector2(p[0], -p[1]))), { depth: t, bevelEnabled: false }); g.rotateX(-Math.PI / 2); add(g, m, 0, b + l.top - t, 0, 0, { k: 'pave', id: a.id }) } const mr = mat === M.sel ? M.sel : paintM(M.frame, 'rail', a.pc); for (const r of railsOf(a)) side(r.P, r.f, r.y, r.w, mr); continue }
    if (a.kind === 'ramp') {
      const h = [a.low, a.low, a.high, a.high], v = [], R4 = a.pts.map(p => [...p]), on = P.pave.find(q => q.kind === 'paving' && q.lv === a.lv && Math.abs(q.top - a.high) < 0.02 && (m => inPoly(m, q.pts) && !(q.hole && inPoly(m, q.hole)))({ x: (a.pts[2][0] + a.pts[3][0]) / 2, y: (a.pts[2][1] + a.pts[3][1]) / 2 }));
      // lapping over the paving at the top makes two surfaces fight for the same place: stop the ramp at the edge
      if (on) { const L = D(R4[2][0] - R4[1][0], R4[2][1] - R4[1][1]) || 1, ux = (R4[1][0] - R4[2][0]) / L, uy = (R4[1][1] - R4[2][1]) / L, mx = (R4[2][0] + R4[3][0]) / 2, my = (R4[2][1] + R4[3][1]) / 2; for (let k = 0.01; k < Math.min(0.8, L / 3); k += 0.01) { const m = { x: mx + ux * k, y: my + uy * k }; if (!(inPoly(m, on.pts) && !(on.hole && inPoly(m, on.hole)))) { for (const i of [2, 3]) { R4[i][0] += ux * (k - 0.005); R4[i][1] += uy * (k - 0.005) } break } } }
      for (let i = 0; i < 4; i++) v.push([R4[i][0], b + h[i], R4[i][1]]); for (let i = 0; i < 4; i++) v.push([R4[i][0], b + (a.cover ? h[i] : Math.min(a.low, a.high)) - t, R4[i][1]]);
      const F4 = [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]], pos = [];
      for (const [p, q, r, w] of F4) for (const k of [p, q, r, p, r, w]) pos.push(...v[k]);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      const m = add(g, mat, 0, 0, 0, 0, { k: 'pave', id: a.id }); m.material = mat === M.sel ? M.sel2 : paintM(M.pave2, 'pave', a.pc);
    } else {
      const sh = new THREE.Shape(a.pts.map(p => new THREE.Vector2(p[0], -p[1]))); if (a.hole) sh.holes.push(holeIn(a));
      // solid down to the ground, so a raised walkway shows its edge instead of a gap
      const dep = Math.max(t, a.top - foundSet(P).gl), g = new THREE.ExtrudeGeometry(sh, { depth: dep, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
      add(g, mat, 0, b + a.top - dep, 0, 0, { k: 'pave', id: a.id });
    }
  }
}
// a closed ring moved in (or out, for a hole) by d, square corners kept
function ringIn(r, d) { const n = r.length, A = r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % n]; return s + x * y2 - x2 * y }, 0) > 0 ? 1 : -1, off = r.map((p, i) => { const q = r[(i + 1) % n], L = D(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1]) / L * d * A, (q[0] - p[0]) / L * d * A] }); return r.map((p, i) => { const a = off[(i - 1 + n) % n], b = off[i]; return Math.abs(a[0] * b[1] - a[1] * b[0]) < 1e-9 ? [p[0] + b[0], p[1] + b[1]] : [p[0] + a[0] + b[0], p[1] + a[1] + b[1]] }) }
const ringLen = r => r ? r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + D(q[0] - p[0], q[1] - p[1]) }, 0) : 0;
function paveProps(el) {
  if (el.kind === 'exist') { const q = existing(el); return `<h3>${esc(el.name)}</h3><div class="g2">${field('Length (m)', 'exL', r3(q.L))}${field('Depth (m)', 'exD', r3(q.W))}</div><div class="g2">${field('Wall height (m)', 'exH', el.h)}${field('Floor level (m)', 'exB', el.base)}</div><p></p><button class="b" id="del" style="width:100%">Delete building</button>` }
  if (el.kind === 'rwall') { const k = wallQty(el), q = wallParts(el), hs = [0, q.L].map(s => q.top(s) - q.gl(s)); return `<h3>${esc(el.name || 'Retaining wall')}</h3><div class="qty"><span>Length</span><b>${nf(k.len)} m</b><span>Thickness</span><b>${Math.round(el.w * 1000)} mm</b><span>Height above the lower ground</span><b>${nf(Math.min(...hs))}${Math.abs(hs[0] - hs[1]) > 0.01 ? ' to ' + nf(Math.max(...hs)) : ''} m</b><span>Blockwork</span><b>${nf(k.block)} m² (${nf(k.block * 12.5, 0)} blocks)</b>${q.belt ? `<span>Belt beam</span><b>${Math.round(el.w * 1000)} × ${Math.round(q.belt * 1000)}</b><span>Stiffener columns</span><b>${q.stiff.length}, ${Math.round(el.w * 1000)} × ${Math.round((el.stiff || 0.406) * 1000)}</b><span>Weep holes</span><b>${q.weeps.length}</b>` : ''}${el.foot ? `<span>Footing</span><b>${Math.round(el.foot.w * 1000)} × ${Math.round(el.foot.d * 1000)} (${nf(k.foot)} m³)</b>` : ''}</div><p></p><button class="b" id="del" style="width:100%">Delete wall</button>` }
  if (el.kind === 'parts') return `<h3>${esc(el.name)}</h3><div class="qty"><span>Pieces</span><b>${el.m.length}</b><span>Total length</span><b>${nf(partsLen(el))} m</b></div><p></p><button class="b" id="del" style="width:100%">Delete</button>`;
  if (el.kind === 'roof') { const A = paveArea(el), g = ringLen(el.pts) + ringLen(el.hole); return `<h3>Roof slab</h3><div class="g2">${field('Underside above floor (m)', 'rfBase', el.base)}${field('Thickness (m)', 'pvT', el.t)}</div>${field('Upstand height (m)', 'rfUp', el.up ?? 0)}
    <div class="qty"><span>Area</span><b>${nf(A)} m²</b><span>Slab concrete</span><b>${nf(A * el.t)} m³</b><span>Upstand length</span><b>${nf(el.up ? g : 0)} m</b></div><p></p><button class="b" id="del" style="width:100%">Delete roof slab</button>` }
  if (el.kind === 'beam') { const L = D(el.pts[1][0] - el.pts[0][0], el.pts[1][1] - el.pts[0][1]); return `<h3>${el.ground ? 'Ground beam' : 'Beam'}</h3>${field('Name', 'pvName', el.name || '', { text: true })}<div class="g2">${field('Width (m)', 'bmW', el.w)}${field('Depth (m)', 'bmD', el.d)}</div>${field('Top level (m)', 'pvTop', el.top)}
    <div class="qty"><span>Length</span><b>${nf(L)} m</b><span>Concrete</span><b>${nf(L * el.w * (el.d - (el.over || 0)))} m³</b></div>${el.over ? `<details><summary>About the depth</summary><p class="note">The depth is the full depth, including the ${Math.round(el.over * 1000)} mm inside the roof slab. That part is counted with the slab, so the concrete here is only what hangs below it.</p></details>` : ''}<p></p><button class="b" id="del" style="width:100%">Delete beam</button>` }
  if (el.kind === 'rail') return `<h3>Handrail</h3><div class="g2">${field('Base level (m)', 'rfBase', el.base)}${field('Height (m)', 'rlH', el.h)}</div>${field('Base level at the other end (m)', 'rlB2', el.base2 ?? el.base)}<div class="qty"><span>Length</span><b>${nf(D(el.pts[1][0] - el.pts[0][0], el.pts[1][1] - el.pts[0][1]))} m</b></div><p></p><button class="b" id="del" style="width:100%">Delete handrail</button>`;
  if (el.kind === 'stair') { const q = partsOf(el), c = comfort(el), run = q.fl.reduce((t, f) => t + f.run, 0);
    return `<h3>Stair</h3>${field('Shape', 'stF', el.form, { sel: [['I', 'Straight'], ['L', 'Quarter turn, with a landing'], ['U', 'Half turn, with a landing']] })}${el.form !== 'I' ? field('Turns to', 'stD', frame(el).side, { sel: [[1, 'This side'], [-1, 'The other side']] }) : ''}<div class="g2">${field('Width (m)', 'stW', el.w)}${field('Tread (m)', 'stG', el.g)}</div><div class="g2">${field('Risers', 'stN', el.n)}${field('Concrete thickness (m)', 'pvT', el.t ?? 0.15)}</div><div class="g2">${field('Bottom level (m)', 'stLo', el.low)}${field('Top level (m)', 'stHi', el.high)}</div><div class="g2">${field('Handrails', 'stR', el.rails || 'none', { sel: [['both', 'Both sides'], ['left', 'One side'], ['right', 'Other side'], ['none', 'None']] })}${field('Underneath', 'stS', el.solid ? '1' : '', { sel: [['', 'Open'], ['1', 'Solid, on the ground']] })}</div>
    <div class="qty"><span>Each riser</span><b>${Math.round(q.r * 1000)} mm</b><span>Climbs</span><b>${nf(el.high - el.low)} m</b><span>Length of flights</span><b>${nf(run)} m</b><span>Concrete</span><b>${nf(stairVol(el))} m³</b></div>${c ? `<p class="note" style="color:#fbbf24">${c}</p>` : ''}
    <details><summary>About the steps</summary><p class="note">The number of risers is set from the height, so that none is over 175 mm, and you can change it. The floor above is opened up where the stair comes through it. Check the sizes against your building code.</p></details><p></p><button class="b" id="del" style="width:100%">Delete stair</button>` }
  if (el.kind === 'ramp') { const sl = rampSlope(el);
    return `<h3>Ramp</h3><div class="g2">${field('Bottom level (m)', 'rpLow', el.low)}${field('Top level (m)', 'rpHigh', el.high)}</div>${field('Slab thickness (m)', 'pvT', el.t ?? 0.15)}
    <div class="qty"><span>Width</span><b>${nf(el.w ?? 0)} m</b><span>Length</span><b>${nf(sl.run)} m</b><span>Rise</span><b>${nf(sl.rise)} m</b><span>Slope</span><b>${sl.n ? '1:' + nf(sl.n, 1) : 'flat'}</b><span>Concrete</span><b>${nf(polyArea(el.pts) * (el.t ?? 0.15))} m³</b></div>
    <details><summary>About levels</summary><p class="note">Levels are measured from this storey's floor, so a negative level is below the floor. The arrow on the plan points up the ramp. Accessible ramps are usually no steeper than 1:12.</p></details><p></p><button class="b" id="del" style="width:100%">Delete ramp</button>` }
  const A = paveArea(el);
  return `<h3>Paving</h3>${field('Name', 'pvName', el.name || '', { text: true })}<div class="g2">${field('Top level (m)', 'pvTop', el.top)}${field('Slab thickness (m)', 'pvT', el.t ?? 0.15)}</div>
    <div class="qty"><span>Area</span><b>${nf(A)} m²</b><span>Concrete</span><b>${nf(A * (el.t ?? 0.15))} m³</b></div>
    <details><summary>About levels</summary><p class="note">The top level is measured from this storey's floor, so a negative level is below the floor (for example a yard at ground level outside a raised building).</p></details><p></p><button class="b" id="del" style="width:100%">Delete paving</button>`;
}

/* ---------------- painting ---------------- */
const SWATCH = ['#ffffff', '#f5efe0', '#f2e3bf', '#f6d98b', '#f2c14e', '#e88d3a', '#d9534f', '#a63d40', '#f4b6c2', '#c9a7d8', '#7b5ea7', '#a9d6e5', '#5aa9e6', '#2a6fbb', '#1d3557', '#b7e4c7', '#74c69d', '#2d6a4f', '#c7b299', '#8d6e53', '#5c4033', '#d9dcdf', '#8f979e', '#3a3f45'];
const KINDS = [['out', 'Outside walls'], ['in', 'Inside walls'], ['base', 'Base below the floor'], ['col', 'Columns'], ['beam', 'Beams'], ['ceil', 'Ceilings'], ['floor', 'Floors'], ['roof', 'Roof top'], ['edge', 'Roof edge'], ['door', 'Doors'], ['frame', 'Windows and frames'], ['rail', 'Handrails'], ['pave', 'Paving and ramps']];
const PLAIN = { out: '#efe8da', in: '#f6f2ea', base: '#a8a29e', col: '#d6d0c4', beam: '#d6d0c4', ceil: '#e9e9e6', floor: '#bfc2c4', roof: '#a7adb3', edge: '#efe8da', door: '#8a5a2b', frame: '#e9edf1', rail: '#e9edf1', pave: '#cdccc4' };
function setPaint(on) { brush.on = on; if (on && $('.work').classList.contains('noR')) fold('R', false); $('#b3paint').setAttribute('aria-pressed', on); if (on) { S = []; if (F.found) { F.found = false; renderSide() } if ($('#stage').classList.contains('plan')) $('[data-v=split]').click() } renderProps(); rebuild3D(); c3.style.cursor = on ? 'crosshair' : '' }
function paintPanel() { const sd = sides(P); let ao = 0, ai = 0; for (const q of sd.values()) for (const k of [q.a, q.b]) k === 'in' ? ai += q.area : ao += q.area;
  $('#props').innerHTML = `<h3>Paint colours</h3><p class="note">Pick a colour, then click a wall, door, column or anything else in the 3D view.</p>
  <div style="display:grid;grid-template-columns:repeat(8,1fr);gap:4px;margin-bottom:8px">${SWATCH.map(c => `<button data-sw="${c}" title="${c}" aria-label="Colour ${c}" aria-pressed="${c === brush.c}" style="height:24px;border-radius:5px;border:${c === brush.c ? '3px solid #38bdf8' : '1px solid #475569'};background:${c};cursor:pointer;padding:0"></button>`).join('')}</div>
  <label class="f">Any other colour<input type="color" id="pcAny" value="${brush.c}" style="height:34px;padding:2px"></label>
  <label class="f">A click paints<select id="pcScope">${[['room', 'The whole room (or that outside wall)'], ['one', 'Only the wall or part clicked'], ['all', 'Everything of that kind']].map(([v, t]) => `<option value="${v}" ${v === brush.scope ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  <h3>Whole building</h3>${KINDS.map(([k, t]) => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><input type="color" data-pk="${k}" value="${inkOf(k) || PLAIN[k]}" aria-label="${t} colour" style="width:38px;height:26px;padding:1px;flex:none"><span style="flex:1">${t}</span>${P.paint?.[k] ? `<button class="b" data-px="${k}" style="min-height:24px;padding:2px 8px;font-size:11px">Plain</button>` : ''}</div>`).join('')}
  <h3>Area to paint</h3><div class="qty"><span>Outside walls</span><b>${nf(ao)} m²</b><span>Inside walls</span><b>${nf(ai)} m²</b></div><p class="note">One coat, with doors and windows taken out.</p>
  <button class="b" id="pcClear" style="width:100%;margin-bottom:6px">Take all paint off</button><button class="b p" id="pcDone" style="width:100%">Done painting</button>`;
  const all = (q, f) => $('#props').querySelectorAll(q).forEach(f); all('[data-sw]', b => b.onclick = () => { brush.c = b.dataset.sw; paintPanel() }); $('#pcAny').onchange = e => { brush.c = e.target.value; paintPanel() }; $('#pcScope').onchange = e => brush.scope = e.target.value;
  all('[data-pk]', i => i.onchange = () => edit('Colour set.', () => (P.paint ||= {})[i.dataset.pk] = i.value)); all('[data-px]', b => b.onclick = () => edit('Colour taken off.', () => delete P.paint[b.dataset.px]));
  $('#pcClear').onclick = () => edit('All paint taken off. Ctrl+Z brings it back.', () => { delete P.paint; for (const w of P.walls) delete w.pz; for (const q of [...P.openings, ...P.columns, ...P.pave]) delete q.pc }); $('#pcDone').onclick = () => setPaint(false) }
// paint part of one side of a wall, replacing what was there
function paintSpan(w, side, a, b, c) { const keep = []; for (const z of w.pz || []) { if (z[0] !== side || z[2] <= a || z[1] >= b) { keep.push(z); continue } if (z[1] < a - 0.05) keep.push([side, z[1], r3(a), z[3]]); if (z[2] > b + 0.05) keep.push([side, r3(b), z[2], z[3]]) } w.pz = [...keep, [side, r3(a), r3(b), c]] }
function paintHit(hit) { const u = hit.object.userData, c = brush.c, all = brush.scope === 'all', kind = k => edit(KINDS.find(q => q[0] === k)[1] + ' painted.', () => { (P.paint ||= {})[k] = c; if (k === 'out' || k === 'in') { const sd = sides(P); for (const w of P.walls) if (w.pz) w.pz = w.pz.filter(z => sd.get(w.id)?.[z[0]] !== k) } for (const q of k === 'door' || k === 'frame' ? P.openings.filter(o => (o.kind === 'door') === (k === 'door')) : k === 'col' ? P.columns : k === 'rail' || k === 'beam' ? P.pave.filter(a => a.kind === k) : k === 'pave' ? P.pave.filter(a => a.kind === 'paving' || a.kind === 'ramp') : []) delete q.pc });
  if (u.k === 'ceil') return kind('ceil'); if (u.k === 'slab') return kind('floor'); if (u.k === 'roof') return kind(hit.face.normal.y < 0 ? 'ceil' : 'roof');
  if (u.k === 'wall') { const w = P.walls.find(w => w.id === u.id); if (!w) return; const L = wallLen(w), ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, lv = level(P, w.lv), off = -(hit.point.x - w.x1) * uy + (hit.point.z - w.y1) * ux, side = off >= 0 ? 'a' : 'b', s = off >= 0 ? 1 : -1; if (hit.point.y < lv.elev - (P.settings.slabT || 0.15) && [...P.levels].sort((a, b) => a.elev - b.elev)[0] === lv) return kind('base'); const face = sides(P).get(w.id)[side]; if (all) return kind(face);
    if (face === 'out') return edit('Wall painted.', () => paintSpan(w, side, 0, L, c)); const d = w.t / 2 + 0.3, rs = roomSides(P, w.lv, hit.point.x - uy * s * (d - w.t / 2), hit.point.z + ux * s * (d - w.t / 2)), mine = rs.find(q => q.w === w && q.side === side); if (brush.scope === 'one' || !rs.length) return edit('Wall painted.', () => paintSpan(w, side, mine ? mine.from : 0, mine ? mine.to : L, c)); return edit('Room painted.', () => { for (const q of rs) paintSpan(q.w, q.side, q.from, q.to, c) }) }
  if (u.k === 'open') { const o = P.openings.find(o => o.id === u.id); if (!o) return; if (all) return kind(o.kind === 'door' ? 'door' : 'frame'); return edit((o.kind === 'door' ? 'Door' : 'Window') + ' painted.', () => o.pc = c) }
  if (u.k === 'col') { const o = P.columns.find(o => o.id === u.id); if (!o) return; if (all) return kind('col'); return edit('Column painted.', () => o.pc = c) }
  if (u.k === 'pave') { const a = P.pave.find(a => a.id === u.id); if (!a) return; if (a.kind === 'roof') return kind(hit.face?.normal.y < -0.5 ? 'ceil' : hit.face?.normal.y > 0.5 ? 'roof' : 'edge'); const k = a.kind === 'rail' ? 'rail' : a.kind === 'beam' ? 'beam' : 'pave'; if (all) return kind(k); return edit((a.name || 'Part') + ' painted.', () => a.pc = c) } }
function click3(rc) { const hit = rc.intersectObjects(grp.children, true).find(h => h.object.userData.k); if (brush.on) { if (hit) paintHit(hit); return } if (!walk) return; // walking: a click on the floor takes you there
  const p = hit?.point || rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -ground.position.y), new THREE.Vector3()); if (!p || hit && !(hit.face && Math.abs(hit.face.normal.y) > 0.5) || D(p.x - walk.x, p.z - walk.y) > 40) return; stopTour(); if (!hits(walk.bs, p.x, p.z, 0.22)) { walk.x = p.x; walk.y = p.z; walk.z = standing(P, walk.lv, p.x, p.z, p.y + 0.3, walk.slabs) } }

/* ---------------- walking inside ---------------- */
const WK = new Set();
function startWalk() { if (!R) return toast('The 3D view could not start on this device'); if (!P.walls.length) return toast('Draw or import a building first'); if (F.found || F.view || v3s.steel) { F.found = false; F.view = null; steelOff(); renderSide() } $('[data-v="3d"]').click(); S = []; const lv = P.walls.some(w => w.lv === cur) ? cur : P.walls[0].lv;
  walk = { keep: { p: camera.position.clone(), t: ctl.target.clone(), fov: camera.fov, near: camera.near, far: camera.far }, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, last: performance.now(), jx: 0, jy: 0, speed: 1 }; ctl.enabled = false; camera.fov = 68; camera.near = 0.06; camera.far = 600; camera.updateProjectionMatrix(); enterLevel(lv); $('#wk').hidden = false; $('#sb3').hidden = true; $('#wkPad').hidden = !matchMedia('(pointer:coarse)').matches; $('#b3walk').setAttribute('aria-pressed', true); build3D(); log('W A S D or the arrow keys walk, drag to look round, click the floor to go there, Esc leaves.') }
function enterLevel(lv) { lightRooms(true); walk.lv = lv; walk.bs = blocks(P, lv); walk.slabs = slabFor(P, lv); walk.rooms = roomsOf(P, lv); walk.route = tour(P, lv); walk.tour = null; const r = walk.route?.pts, w = P.walls.find(w => w.lv === lv); if (r?.length) { walk.x = r[0].x; walk.y = r[0].y; const q = r[1] || r[0]; walk.yaw = Math.atan2(q.y - r[0].y, q.x - r[0].x) } else { walk.x = w.x1; walk.y = w.y1 - 3; walk.yaw = Math.PI / 2 } walk.z = standing(P, lv, walk.x, walk.y, null, walk.slabs); walk.pitch = 0; const lvs = [...P.levels].sort((a, b) => a.elev - b.elev).filter(l => P.walls.some(w => w.lv === l.id)), s = $('#wkLv'); s.innerHTML = lvs.map(l => `<option value="${esc(l.id)}" ${l.id === lv ? 'selected' : ''}>${esc(l.name)}</option>`).join(''); s.hidden = lvs.length < 2; const len = r ? r.reduce((t, p, i) => i ? t + D(p.x - r[i - 1].x, p.y - r[i - 1].y) : 0, 0) + walk.route.rooms * 4 : 0; walk.len = len; $('#wkTour').disabled = !r; tourLabel() }
const tourLabel = () => { const t = walk?.len ? Math.round(walk.len / 1.5 / walk.speed) : 0; $('#wkTour').textContent = walk?.tour ? 'Stop tour' : 'Play tour' + (t ? ' (' + (t > 90 ? Math.round(t / 60) + ' min' : t + ' s') + ')' : ''); $('#wkTour').setAttribute('aria-pressed', !!walk?.tour) };
function endWalk() { if (!walk) return; lightRooms(false); stopTour(); const k = walk.keep; walk = null; WK.clear(); camera.position.copy(k.p); ctl.target.copy(k.t); camera.fov = k.fov; camera.near = k.near; camera.far = k.far; camera.updateProjectionMatrix(); $('#wk').hidden = true; $('#sb3').hidden = false; $('#b3walk').setAttribute('aria-pressed', false); build3D() }
function startTour(rec) { if (!walk?.route) return toast('There is no way in that I can find on this storey'); const r = walk.route.pts; walk.tour = { i: 0, d: 0, look: 0 }; walk.x = r[0].x; walk.y = r[0].y; walk.z = standing(P, walk.lv, walk.x, walk.y, null, walk.slabs); if (walk.route.missed.filter(Boolean).length) log('No way in was found to: ' + walk.route.missed.filter(Boolean).join(', ') + '.'); tourLabel();
  if (rec) { try { const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder?.isTypeSupported(t)); if (!type) throw new Error('recording is not supported here'); const mr = new MediaRecorder(c3.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = []; mr.ondataavailable = e => e.data.size && parts.push(e.data); mr.onstop = async () => { const b = new Blob(parts, { type: type.split(';')[0] }); $('#wkRec').textContent = 'Save as video'; if (b.size) giveFile(fname(' - walk through.' + (type.includes('mp4') ? 'mp4' : 'webm')), await b.arrayBuffer(), b.type) }; mr.start(1000); walk.rec = mr; $('#wkRec').textContent = 'Recording… click to finish' } catch (e) { toast('The video could not be recorded: ' + (e.message || e)) } } }
function stopTour() { if (!walk) return; walk.tour = null; if (walk.rec) { const r = walk.rec; walk.rec = null; try { r.stop() } catch (e) { } } tourLabel() }
const turn = (a, b) => { let d = (b - a) % PI2; if (d > Math.PI) d -= PI2; if (d < -Math.PI) d += PI2; return d };
function stepWalk() { const now = performance.now(), dt = Math.min(0.1, (now - walk.last) / 1000); walk.last = now; const w = walk;
  if (w.tour) { const r = w.route.pts, t = w.tour; let go = 1.5 * w.speed * dt; if (t.look > 0) { t.look -= dt * w.speed; const k = 1 - t.look / 4; w.yaw = t.base + Math.sin(k * PI2) * 1.25; if (t.look <= 0) w.yaw = t.base } else { while (go > 0 && t.i < r.length - 1) { const a = r[t.i], b = r[t.i + 1], L = D(b.x - a.x, b.y - a.y); if (t.d + go < L) { t.d += go; go = 0 } else { go -= L - t.d; t.d = 0; t.i++; if (r[t.i].look) { t.look = 4; t.base = w.yaw; go = 0 } } } const a = r[t.i], b = r[t.i + 1] || a, L = D(b.x - a.x, b.y - a.y) || 1; w.x = a.x + (b.x - a.x) * t.d / L; w.y = a.y + (b.y - a.y) * t.d / L;
      let ahead = 1.4 + t.d, j = t.i, ax = b.x, ay = b.y; while (j < r.length - 1) { const p = r[j], q = r[j + 1], l = D(q.x - p.x, q.y - p.y); ax = q.x; ay = q.y; if (ahead < l) { ax = p.x + (q.x - p.x) * ahead / l; ay = p.y + (q.y - p.y) * ahead / l; break } ahead -= l; j++; if (r[j].look) { ax = q.x; ay = q.y; break } } if (D(ax - w.x, ay - w.y) > 0.25) w.yaw += turn(w.yaw, Math.atan2(ay - w.y, ax - w.x)) * Math.min(1, dt * 3.2 * w.speed); w.pitch *= 1 - Math.min(1, dt * 2); if (t.i >= r.length - 1 && !(t.look > 0)) { stopTour(); toast('End of the tour') } } }
  else { const k = c => WK.has(c), f = (k('w') || k('arrowup') ? 1 : 0) - (k('s') || k('arrowdown') ? 1 : 0) - w.jy, s = (k('d') ? 1 : 0) - (k('a') ? 1 : 0) + w.jx, tn = (k('arrowright') || k('e') ? 1 : 0) - (k('arrowleft') || k('q') ? 1 : 0); w.yaw += tn * dt * 1.7; const n = D(f, s); if (n > 0.05) { const v = (k('shift') ? 4.5 : 2) * dt * Math.min(1, n) / n, c = Math.cos(w.yaw), q = Math.sin(w.yaw), dx = (c * f - q * s) * v, dy = (q * f + c * s) * v, free = (x, y) => !hits(w.bs, x, y, 0.2), stuck = !free(w.x, w.y); if (stuck || free(w.x + dx, w.y)) w.x += dx; if (stuck || free(w.x, w.y + dy)) w.y += dy } }
  let z = standing(P, w.lv, w.x, w.y, w.z, w.slabs); if (landT && Math.abs(z - landT.gl) < 0.01) z = landT.z(w.x, w.y); w.z += (z - w.z) * Math.min(1, dt * 9); if (!w.tour && now - (w.lt || 0) > 250) { w.lt = now; const me = P.levels.find(l => l.id === w.lv); if (Math.abs(w.z - me.elev) > 0.3) for (const l of P.levels) if (l !== me && Math.abs(w.z - l.elev) < 0.25) { const sl = slabFor(P, l.id); if (!sl.some(r => w.x > r.x0 - 2.5 && w.x < r.x1 + 2.5 && w.y > r.z0 - 2.5 && w.y < r.z1 + 2.5)) continue; const k = [w.x, w.y, w.z, w.yaw, w.pitch]; cur = l.id; enterLevel(l.id); [w.x, w.y, w.z, w.yaw, w.pitch] = k; renderSide(); break } } /* walked up or down a ramp on to another level */ camera.position.set(w.x, w.z + 1.6, w.y); camera.lookAt(w.x + Math.cos(w.yaw) * Math.cos(w.pitch), w.z + 1.6 + Math.sin(w.pitch), w.y + Math.sin(w.yaw) * Math.cos(w.pitch));
  if (now - (w.nt || 0) > 300) { w.nt = now; let b = null, bd = 7; for (const r of w.rooms) { const d = D(r.x - w.x, r.y - w.y); if (d < bd && !w.bs.some(q => q.r < 0.3 && crossing(w.x, w.y, r.x, r.y, q))) { bd = d; b = r } } $('#wkRoom').textContent = b ? b.s : w.slabs.some(r => w.x > r.x0 && w.x < r.x1 && w.y > r.z0 && w.y < r.z1) ? 'Inside' : 'Outside' } }
const crossing = (x0, y0, x1, y1, q) => { const o = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)); return o(x0, y0, x1, y1, q.ax, q.ay) !== o(x0, y0, x1, y1, q.bx, q.by) && o(q.ax, q.ay, q.bx, q.by, x0, y0) !== o(q.ax, q.ay, q.bx, q.by, x1, y1) };
{ let look = null; c3.addEventListener('pointerdown', e => { if (walk) { look = [e.clientX, e.clientY]; try { c3.setPointerCapture(e.pointerId) } catch (x) { } } }); c3.addEventListener('pointermove', e => { if (!walk || !look || !e.buttons) return; if (D(e.clientX - look[0], e.clientY - look[1]) > 0 && walk.tour && !walk.rec) stopTour(); if (walk.rec) return; walk.yaw -= (e.clientX - look[0]) * 0.0042; walk.pitch = Math.max(-1.2, Math.min(1.2, walk.pitch + (e.clientY - look[1]) * 0.0042)); look = [e.clientX, e.clientY] }); addEventListener('pointerup', () => look = null);
  addEventListener('keydown', e => { if (!walk || $('#modal').classList.contains('on') || /INPUT|SELECT/.test(document.activeElement?.tagName) && document.activeElement.id !== 'cmd') return; if (e.ctrlKey || e.metaKey) return; const k = e.key.toLowerCase(); if (k === 'escape') { e.preventDefault(); e.stopImmediatePropagation(); return endWalk() } if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { e.preventDefault(); e.stopImmediatePropagation(); if (walk.tour && !walk.rec && k !== 'shift') stopTour(); WK.add(k) } }, true); addEventListener('keyup', e => WK.delete(e.key.toLowerCase()), true); addEventListener('blur', () => WK.clear());
  const pad = $('#wkPad'), mv = e => { const r = pad.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, n = Math.max(1, D(x, y)); walk.jx = x / n; walk.jy = y / n; pad.firstElementChild.style.transform = `translate(${walk.jx * 30}px,${walk.jy * 30}px)` }; pad.addEventListener('pointerdown', e => { if (!walk) return; stopTour(); pad.setPointerCapture(e.pointerId); mv(e) }); pad.addEventListener('pointermove', e => { if (walk && e.buttons) mv(e) }); for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, () => { if (walk) walk.jx = walk.jy = 0; pad.firstElementChild.style.transform = '' });
  $('#b3walk').onclick = () => walk ? endWalk() : startWalk(); $('#wkExit').onclick = endWalk; $('#wkTour').onclick = () => walk.tour ? stopTour() : startTour(false); $('#wkRec').onclick = () => walk.rec ? stopTour() : startTour(true); $('#wkLv').onchange = e => { stopTour(); cur = e.target.value; enterLevel(cur); renderSide(); e.target.blur() }; $('#wkSp').onchange = e => { walk.speed = +e.target.value; tourLabel(); e.target.blur() }; $('#b3paint').onclick = () => setPaint(!brush.on) }
// zoom buttons on the plan, sections and elevations
const ZMIN = 1e-4, ZMAX = 2e5; // in practice, no limit
const zoom2 = k => { const r = cv.getBoundingClientRect(), x = r.width / 2, y = r.height / 2, n = Math.max(ZMIN, Math.min(ZMAX, cam.s * k)); cam.ox = x - (x - cam.ox) * n / cam.s; cam.oy = y - (y - cam.oy) * n / cam.s; cam.s = n; drawPlan() };
$('#p2in').onclick = () => zoom2(1.4); $('#p2out').onclick = () => zoom2(1 / 1.4); $('#p2fit').onclick = () => { F.detAt = null; fitPlan() };

/* ---------------- roof plan, sections and elevations ---------------- */
const vwRow = (v, name) => `<div class="lv" data-vw='${esc(JSON.stringify(v))}' aria-current="${!!F.view && JSON.stringify(F.view) === JSON.stringify(v)}"><b>${esc(name)}</b></div>`;
const curSec = () => F.view?.t === 'sec' ? P.sections.find(q => q.id === F.view.id) : null;
const viewName = () => F.view?.t === 'roof' ? 'Roof plan' : F.view?.t === 'det' ? 'Steel details' : F.view?.t === 'frame' ? 'Beam and column plan' : F.view?.t === 'slab' ? 'Roof slab steel plan' : F.view?.t === 'terr' ? 'Site levels' : F.view?.t === 'el' ? SIDES[F.view.side][0] : curSec()?.name || 'Section';
function setView(v) { F.view = v; if (v) F.lit = false; F._v = null; F._tw = null; F.detAt = null; F.spot = false; S = []; if (v) { F.found = false; if (!$('#stage').classList.contains('plan')) $('[data-v=plan]').click(); setTool('select') } renderSide(); renderProps(); refresh(); fitPlan(); rebuild3D() }
function viewData() { if (F._v) return F._v; const v = F.view; if (!v) return null;
  if (v.t === 'roof') { const rs = P.pave.filter(a => a.kind === 'roof'), top = [...P.levels].sort((a, b) => b.elev - a.elev)[0], rects = rs.length || P.settings.roofSlab === false ? [] : slabFor(P, top.id, true), all = [...rs.flatMap(a => a.pts), ...rects.flatMap(r => [[r.x0, r.z0], [r.x1, r.z1]])]; if (!all.length) return null; const xs = all.map(p => p[0]), ys = all.map(p => p[1]); return F._v = { rs, rects, top, bb: [Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3] } }
  if (v.t === 'det') { const cards = detailCards(P); return F._v = { cards, bb: [-0.5, -0.5, (cards.W || 16) + 0.5, (cards.H || 6) + 0.5] } }
  if (v.t === 'frame' || v.t === 'terr' || v.t === 'slab') { const T = v.t === 'terr' ? terrainOf(P) : null, xs = [], ys = []; for (const w of P.walls) { xs.push(w.x1, w.x2); ys.push(w.y1, w.y2) } for (const a of P.pave) for (const p of a.pts) { xs.push(p[0]); ys.push(p[1]) } for (const c of P.columns) { xs.push(c.x); ys.push(c.y) } if (!xs.length) { xs.push(0, 10); ys.push(0, 8) } const m = T ? 24 : 3; return F._v = { T, con: T && contours(T, 32), M: T ? null : marksOf(P), bb: [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m + (v.t === 'slab' ? 7 : 0)] } }
  const q = v.t === 'el' ? elevation(P, v.side) : curSec(); if (!q) return null; return F._v = makeView(P, { ...q, cut: v.t === 'sec' }) }
function drawView() {
  const r = PLOT ? { width: PLOT.w, height: PLOT.h } : cv.getBoundingClientRect(); if (!r.width) return; cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(0, 0, r.width, r.height); const d = viewData(), ink = PLOT ? '#000000' : '#e2e8f0', mute = PLOT ? '#444444' : '#94a3b8', px = PLOT ? 0.18 * U() : 1;
  const text = (x, y, t, h, o = {}) => { const [sx, sy] = W2S(x, y); cx.font = (o.b ? '700 ' : '500 ') + Math.max(PLOT ? 1 : o.min || 0, h * cam.s) + 'px Inter, sans-serif'; cx.fillStyle = o.c || ink; cx.textAlign = o.al || 'left'; cx.textBaseline = o.bl || 'middle'; if (o.rot) { cx.save(); cx.translate(sx, sy); cx.rotate(o.rot); cx.fillText(t, 0, 0); cx.restore() } else cx.fillText(t, sx, sy) };
  const ln = (x0, y0, x1, y1) => { cx.beginPath(); cx.moveTo(...W2S(x0, y0)); cx.lineTo(...W2S(x1, y1)); cx.stroke() };
  const dim = (x0, y0, x1, y1, t) => { cx.strokeStyle = mute; cx.lineWidth = px; ln(x0, y0, x1, y1); const L = D(x1 - x0, y1 - y0) || 1, k = 0.12; for (const [x, y] of [[x0, y0], [x1, y1]]) ln(x - k, y + k, x + k, y - k); const v = Math.abs(y1 - y0) > Math.abs(x1 - x0); if (!PLOT && L * cam.s < t.length * 6) return; text((x0 + x1) / 2 - (v ? 0.25 : 0), (y0 + y1) / 2 - (v ? 0 : 0.25), t, 0.26, { al: 'center', c: mute, min: 9.5, rot: v ? -Math.PI / 2 : 0 }) };
  if (!d) { cx.fillStyle = mute; cx.font = '14px Inter, sans-serif'; cx.textAlign = 'center'; cx.fillText('There is nothing to show here yet. Draw some walls first.', r.width / 2, r.height / 2); return }
  if (F.view.t === 'det') return drawDetails(d, { text, ln, dim, ink, mute, px });
  if (F.view.t === 'frame') return drawFraming(d, { text, ln, dim, ink, mute, px });
  if (F.view.t === 'slab') return drawSlabSteel(d, { text, ln, ink, mute, px });
  if (F.view.t === 'terr') return drawSite(d, { text, ln, ink, mute, px });
  if (F.view.t === 'roof') {
    for (const q of d.rects) { path([[q.x0, q.z0], [q.x1, q.z0], [q.x1, q.z1], [q.x0, q.z1]]); cx.fillStyle = PLOT ? '#f4f4f4' : '#26334a'; cx.fill() }
    for (const a of d.rs) { cx.beginPath(); for (const ring of [a.pts, a.hole].filter(Boolean)) { ring.forEach((p, i) => i ? cx.lineTo(...W2S(...p)) : cx.moveTo(...W2S(...p))); cx.closePath() } cx.fillStyle = PLOT ? '#f4f4f4' : '#26334a'; cx.fill('evenodd'); cx.strokeStyle = ink; cx.lineWidth = px * 2.2; cx.stroke(); if (a.up) for (const [ring, s] of [[a.pts, 1], [a.hole, -1]]) if (ring) { path(ringIn(ring, 0.15 * s)); cx.lineWidth = px; cx.stroke() } }
    cx.setLineDash(PLOT ? [1.6 * U(), 1 * U()] : [6, 4]); cx.lineWidth = px; cx.strokeStyle = PLOT ? '#000000' : '#a5b4fc'; { const bs = P.pave.filter(a => a.kind === 'beam' && !a.ground); cx.lineWidth = px * 2; for (const a of bs) { path(beamPts(a)); cx.stroke() } cx.setLineDash([]); cx.fillStyle = PLOT ? '#f4f4f4' : '#26334a'; for (const a of bs) { path(beamPts(a)); cx.fill() } cx.lineWidth = px } cx.setLineDash([]);
    for (const a of d.rs) if (a.falls) { const fl = a.falls, blu = PLOT ? '#000000' : '#38bdf8'; cx.lineWidth = px * 1.3;
      for (const l of fl.lines) { cx.strokeStyle = l.k === 'valley' ? blu : PLOT ? '#000000' : '#fbbf24'; cx.setLineDash(l.k === 'valley' ? [] : PLOT ? [3 * U(), 1 * U(), 0.6 * U(), 1 * U()] : [12, 4, 2, 4]); ln(...l.a, ...l.b); const L = D(l.b[0] - l.a[0], l.b[1] - l.a[1]); if (PLOT || L * cam.s > 70) { let an = Math.atan2(l.b[1] - l.a[1], l.b[0] - l.a[0]); if (an > Math.PI / 2 + 0.01) an -= Math.PI; if (an < -Math.PI / 2 - 0.01) an += Math.PI; text((l.a[0] + l.b[0]) / 2 + Math.sin(an) * 0.3, (l.a[1] + l.b[1]) / 2 - Math.cos(an) * 0.3, l.k === 'valley' ? 'VALLEY' : 'RIDGE', 0.28, { al: 'center', c: cx.strokeStyle, min: 9, rot: an }) } }
      cx.setLineDash([]); cx.strokeStyle = blu; for (const q of fl.arrows) { const [x, y] = q.p, [u, w] = q.u, e = [x + u * 1.2, y + w * 1.2]; ln(x, y, ...e); ln(...e, e[0] - u * 0.35 - w * 0.18, e[1] - w * 0.35 + u * 0.18); ln(...e, e[0] - u * 0.35 + w * 0.18, e[1] - w * 0.35 - u * 0.18); if (PLOT || cam.s > 14) text(x - u * 0.3, y - w * 0.3, 'FALL', 0.24, { al: 'center', c: blu, min: 9 }) }
      for (const [x, y] of fl.drains) { const [sx, sy] = W2S(x, y), r = Math.max(PLOT ? 1 : 4, 0.16 * cam.s); cx.beginPath(); cx.arc(sx, sy, r, 0, PI2); cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fill(); cx.stroke(); cx.beginPath(); cx.moveTo(sx - r, sy); cx.lineTo(sx + r, sy); cx.moveTo(sx, sy - r); cx.lineTo(sx, sy + r); cx.stroke() }
      for (const [x, y] of fl.spouts) { const [sx, sy] = W2S(x, y), r = Math.max(PLOT ? 1 : 3, 0.12 * cam.s); cx.fillStyle = blu; cx.fillRect(sx - r, sy - r, 2 * r, 2 * r) } }
    for (const c of P.columns) if (!c.sh) { path(colPts(c)); cx.fillStyle = PLOT ? '#000000' : '#a78bfa'; cx.fill() }
    const [x0, y0, x1, y1] = [d.bb[0] + 3, d.bb[1] + 3, d.bb[2] - 3, d.bb[3] - 3]; dim(x0, y0 - 1.2, x1, y0 - 1.2, mm(x1 - x0)); dim(x0 - 1.2, y0, x0 - 1.2, y1, mm(y1 - y0)); for (const a of d.rs) if (a.hole) { const xs = a.hole.map(p => p[0]), ys = a.hole.map(p => p[1]); dim(Math.min(...xs), Math.min(...ys) + 1, Math.max(...xs), Math.min(...ys) + 1, mm(Math.max(...xs) - Math.min(...xs))); text((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 'OPEN BELOW', 0.5, { al: 'center', c: mute, min: 10 }) }
    text(x0, y1 + 1.6, 'ROOF PLAN', 0.7, { b: 1, min: 11 }); const fl = d.rs.find(a => a.falls)?.falls; if (fl) text(x0, y1 + 1.6 + Math.max(1, 20 / cam.s), [fl.drains.length && fl.drains.length + ' roof drains (circles)', fl.spouts.length && fl.spouts.length + ' spouts to the court (squares)', fl.screed && fl.screed.join(' to ') + ' mm screed laid to falls'].filter(Boolean).join('   ·   '), 0.35, { c: mute, min: 10 }); return }
  const isCut = F.view.t === 'sec', gl = d.gl, maxD = Math.max(1, ...d.seen.map(s => s.d)), quad = c => c.top ? [[c.a, -c.z0], [c.b, -c.z0], [c.b, -c.top[1]], [c.a, -c.top[0]]] : [[c.a, -c.z0], [c.b, -c.z0], [c.b, -c.z1], [c.a, -c.z1]];
  const shade = k => { const a = [43, 57, 82], b = [20, 28, 42]; return 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, k))).join(',') + ')' };
  const flush = new Map(); { let g = []; const end = () => { if (g.length > 1) for (const q of g) flush.set(q, g); g = [] }; for (const q of d.seen) { if (q.rail || q.top || q.pave) { end(); continue } if (g.length && Math.abs(q.d - g[0].d) > 0.04) end(); g.push(q) } end() }
  for (const s of d.seen) { if (s.z1 <= gl + 0.005) continue; const c = s.z0 < gl ? { ...s, z0: gl } : s, far = s.d / maxD; cx.strokeStyle = PLOT ? '#000000' : far > 0.6 ? '#64748b' : '#9fb0c8'; cx.lineWidth = PLOT ? (far > 0.5 ? 0.1 : 0.18) * U() : 1;
    if (s.rail) { const n = Math.max(1, Math.round((c.b - c.a) / (s.bars ? 1.2 : 1.8))); for (const k of railAt(s)) ln(c.a, -(s.z0 + (s.z1 - s.z0) * k), c.b, -(s.z0 + (s.z1 - s.z0) * k)); for (let i = 0; i <= n; i++) { const x = c.a + (c.b - c.a) * i / n; ln(x, -s.z0, x, -s.z1) } continue }
    // faces in one plane read as one surface: no line between a wall and the column or beam flush with it
    if (flush.has(s)) { const g = flush.get(s); if (g[0] === s) { const lw = cx.lineWidth; cx.lineWidth = lw * 2; for (const q of g) { if (q.z1 <= gl + 0.005) continue; path(quad(q.z0 < gl ? { ...q, z0: gl } : q)); cx.stroke() } cx.lineWidth = lw; for (const q of g) { if (q.z1 <= gl + 0.005) continue; path(quad(q.z0 < gl ? { ...q, z0: gl } : q)); cx.fillStyle = PLOT ? '#ffffff' : shade(far); cx.fill() } } if (g[g.length - 1] === s) for (const q of g) if (/^(slab|roof)/.test(q.g || '')) { cx.lineWidth = px * 0.8; ln(q.a, -q.z1, q.b, -q.z1); ln(q.a, -q.z0, q.b, -q.z0) }
      if (g[g.length - 1] === s) for (const q of g) for (const o of q.ops || []) viewOpening(o, ln, px); continue }
    path(quad(c)); cx.fillStyle = PLOT ? '#ffffff' : s.m === 'rc' && !s.pave ? shade(far * 0.8 + 0.1) : shade(far); cx.fill(); cx.stroke();
    for (const o of s.ops || []) viewOpening(o, ln, px) }
  if (isCut) { const e = [[d.u0 - 1.5, -gl], [d.u1 + 1.5, -gl], [d.u1 + 1.5, -d.z0 + 0.35], [d.u0 - 1.5, -d.z0 + 0.35]]; path(e); cx.fillStyle = PLOT ? '#ffffff' : '#141a22'; cx.fill(); drawFill(e, 'earth', 1, PLOT ? '#9a9a9a' : '#4b5563') }
  cx.strokeStyle = ink; cx.lineWidth = PLOT ? 0.5 * U() : 2; ln(d.u0 - 1.5, -gl, d.u1 + 1.5, -gl);
  cx.setLineDash(PLOT ? [1.4 * U(), 1 * U()] : [6, 4]); cx.strokeStyle = mute; cx.lineWidth = px; for (const c of d.dash) { path(quad(c)); cx.stroke() } cx.setLineDash([]);
  for (const c of d.fills || []) { path(quad(c)); cx.fillStyle = PLOT ? '#ffffff' : c.f === 'hard' ? '#3b352c' : '#242019'; cx.fill(); drawFill(quad(c), c.f === 'hard' ? 'gravel' : 'sand', c.f === 'hard' ? 0.6 : 0.8, PLOT ? '#555555' : c.f === 'hard' ? '#b8a88c' : '#7a6c55'); path(quad(c)); cx.strokeStyle = mute; cx.lineWidth = px * 0.8; cx.stroke() }
  for (const c of d.cut) { if (c.open) { cx.strokeStyle = PLOT ? '#000000' : c.open.kind === 'door' ? '#fb923c' : '#38bdf8'; cx.lineWidth = px * 1.4; const m = (c.a + c.b) / 2; ln(m, -c.z0, m, -c.z1); continue } path(quad(c)); cx.fillStyle = PLOT ? (c.m === 'rc' ? '#c9c9c9' : '#ffffff') : c.m === 'rc' ? '#94a3b8' : '#475569'; cx.fill(); drawFill(quad(c), c.m === 'rc' ? 'dots' : 'ansi31', 0.35, PLOT ? '#000000' : c.m === 'rc' ? '#1e293b' : '#cbd5e1'); path(quad(c)); cx.strokeStyle = ink; cx.lineWidth = PLOT ? 0.45 * U() : 1.8; cx.stroke() }
  for (const n of d.names) { const h = Math.min(0.34, n.w * 0.9 / Math.max(4, n.s.length * 0.62)); if (h * cam.s < 5 && !PLOT) continue; const lv0 = [...P.levels].sort((a, b) => a.elev - b.elev)[0], y = -(lv0.elev + lv0.height * 0.8); cx.font = '700 ' + h * cam.s + 'px Inter, sans-serif'; const w = cx.measureText(n.s).width, [sx, sy] = W2S(n.u, y); cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(sx - w / 2 - h * cam.s * 0.3, sy - h * cam.s * 0.65, w + h * cam.s * 0.6, h * cam.s * 1.3); text(n.u, y, n.s, h, { al: 'center', b: 1 }) }
  // what the floor is made of, written once under the widest floor
  if (isCut) { const w = d.cut.filter(c => c.g === 'roof' && c.note).sort((p, q) => q.b - q.a - p.b + p.a)[0]; if (w) { const u = w.a + (w.b - w.a) * 0.3, y = -d.z1 - 0.5; cx.strokeStyle = mute; cx.lineWidth = px; cx.beginPath(); cx.moveTo(...W2S(u, -w.z1)); cx.lineTo(...W2S(u, y)); cx.lineTo(...W2S(u + 0.4, y)); cx.stroke(); text(u + 0.5, y, w.note, 0.2, { c: ink, min: 9.5 }) } }
  if (isCut && d.build?.length) { const w = d.build[0].w, u = w.a + (w.b - w.a) * 0.5, z0 = d.z0 - 0.55, h = 0.2; cx.strokeStyle = mute; cx.lineWidth = px; d.build.forEach((q, i) => { const x = u + i * 0.16, y = -z0 + i * 0.34; cx.beginPath(); cx.moveTo(...W2S(x, -q.z)); cx.lineTo(...W2S(x, y)); cx.lineTo(...W2S(u + 1.1, y)); cx.stroke(); const [sx, sy] = W2S(x, -q.z); cx.beginPath(); cx.arc(sx, sy, Math.max(1.5, 0.035 * cam.s), 0, PI2); cx.fillStyle = mute; cx.fill(); text(u + 1.2, y, q.t, h, { c: ink, min: 9.5 }) }) }
  // levels, in millimetres above or below the ground
  const lvs = [...P.levels].sort((a, b) => a.elev - b.elev), fs = foundSet(P), tops = d.seen.concat(d.cut).filter(c => c.z1 != null).map(c => c.z1), L = [['GROUND LEVEL', gl], ...lvs.map((l, i) => [lvs.length > 1 ? l.name.toUpperCase() : 'FLOOR LEVEL', l.elev]), ['UNDERSIDE OF ROOF SLAB', lvs.at(-1).elev + lvs.at(-1).height]], topZ = Math.max(...tops); if (topZ > L.at(-1)[1] + 0.3) L.push(['TOP OF ROOF EDGE', topZ]); if (fs.on !== false && d.z0 < gl - 0.35) L.push(['TOP OF FOOTING', gl - fs.depth + fs.fd], ['BOTTOM OF FOOTING', gl - fs.depth]);
  const X = d.u1 + 2; let last = null; for (const [n, z] of L.sort((a, b) => b[1] - a[1])) { cx.setLineDash(PLOT ? [3 * U(), 1 * U(), 0.6 * U(), 1 * U()] : [12, 4, 2, 4]); cx.strokeStyle = PLOT ? '#777777' : '#7f1d1d'; cx.lineWidth = px; ln(d.u0 - 1.5, -z, X + 0.25, -z); cx.setLineDash([]); const [sx, sy] = W2S(X + 0.4, -z), q = 0.14 * cam.s; cx.strokeStyle = cx.fillStyle = ink; cx.beginPath(); cx.arc(sx, sy, q, 0, PI2); cx.stroke(); for (const k of [0, 2]) { cx.beginPath(); cx.moveTo(sx, sy); cx.arc(sx, sy, q, k * Math.PI / 2, (k + 1) * Math.PI / 2); cx.closePath(); cx.fill() }
    const sp = PLOT ? 0.3 : Math.max(0.3, 11 / cam.s), y = last != null && last - z < sp ? -(last - sp) : -z; last = -y; text(X + 0.65, y, n + '  ' + mm(z - gl), 0.2, { min: 9.5 }) }
  const f0 = lvs[0].elev, rf = lvs.at(-1).elev + lvs.at(-1).height, xd = d.u0 - 2.1; if (f0 - gl > 0.05) dim(xd, -gl, xd, -f0, mm(f0 - gl)); dim(xd, -f0, xd, -rf, mm(rf - f0));
  text(d.u0, -d.z0 + 1.1, viewName().toUpperCase(), 0.5, { b: 1, min: 11 });
}
function viewOpening(o, ln, px) { const q = o.o, door = q.kind === 'door', P4 = [[o.a, -o.z0], [o.b, -o.z0], [o.b, -o.z1], [o.a, -o.z1]], w = o.b - o.a, h = o.z1 - o.z0; path(P4); cx.fillStyle = PLOT ? '#ffffff' : door ? '#4a3420' : q.louv ? '#26333f' : '#1d4258'; cx.fill(); const keep = [cx.strokeStyle, cx.lineWidth]; if (!PLOT) cx.strokeStyle = door ? '#d6a06a' : '#7dd3fc'; cx.stroke(); if (w * cam.s < 8) { [cx.strokeStyle, cx.lineWidth] = keep; return }
  const i = 0.05; path([[o.a + i, -o.z0 - (door ? 0 : i)], [o.b - i, -o.z0 - (door ? 0 : i)], [o.b - i, -o.z1 + i], [o.a + i, -o.z1 + i]]); cx.stroke();
  if (q.roll) { const m = Math.max(4, Math.round(h / 0.1)); if (h * cam.s / m > 2.5) for (let k = 1; k < m; k++) ln(o.a + i, -(o.z0 + h * k / m), o.b - i, -(o.z0 + h * k / m)) }
  else if (door) { const n = w > 1.5 ? 2 : 1; cx.setLineDash(PLOT ? [1 * U(), 0.7 * U()] : [4, 3]); for (let k = 0; k < n; k++) { const a = o.a + i + (w - 2 * i) * k / n, b = a + (w - 2 * i) / n, hl = n === 2 ? k === 0 : o.hingeLeft, hx = hl ? a : b, fx = hl ? b : a; cx.beginPath(); cx.moveTo(...W2S(fx, -o.z0)); cx.lineTo(...W2S(hx, -(o.z0 + o.z1) / 2)); cx.lineTo(...W2S(fx, -o.z1 + i)); cx.stroke() } cx.setLineDash([]); if (n === 2) ln((o.a + o.b) / 2, -o.z0, (o.a + o.b) / 2, -o.z1) }
  else { const n = Math.max(q.louv ? 1 : 2, Math.round(w / 0.61)); for (let k = 1; k < n; k++) { const x = o.a + w * k / n; ln(x, -o.z0, x, -o.z1) } if (q.louv) { const m = Math.max(2, Math.round(h / 0.13)); if (h * cam.s / m > 2.5) for (let k = 1; k < m; k++) ln(o.a + i, -(o.z0 + h * k / m), o.b - i, -(o.z0 + h * k / m)) } }
  [cx.strokeStyle, cx.lineWidth] = keep }
// steel details: one card for each kind of member
const BAR_C = '#fb7185', LINK_C = '#38bdf8';
function drawDetails(d, { text, ln, ink, mute, px }) { if (!d.cards.length) { text(0.5, 1, P.steel ? 'There are no columns, beams or footings to detail yet.' : 'No bar sizes yet. Use the button on the right to put in usual sizes, then change them to the engineer\'s.', 0.3, { c: mute, min: 13 }); return }
  for (const c of d.cards) { const X = x => c.x + x, Y = y => c.y + c.h - y, T = (x, y, s, o = {}) => text(X(x), Y(y), s, o.h || 0.2, { b: o.b, al: o.al, c: o.mute ? mute : ink });
    path([[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]]); cx.fillStyle = PLOT ? '#ffffff' : '#101827'; cx.fill(); cx.strokeStyle = PLOT ? '#000000' : '#334155'; cx.lineWidth = px * 1.2; cx.stroke(); text(c.x + 0.25, c.y + 0.32, c.mark + '   ' + c.title, 0.29, { b: 1 }); if (c.n) text(c.x + c.w - 0.25, c.y + 0.32, c.n, 0.22, { al: 'right', c: mute }); cx.strokeStyle = PLOT ? '#000000' : '#334155'; ln(c.x, c.y + 0.6, c.x + c.w, c.y + 0.6);
    const arrow = (x, y, ax, ay) => { const a = Math.atan2(y - ay, x - ax), [sx, sy] = W2S(x, y), r = 0.11 * cam.s; cx.beginPath(); cx.moveTo(sx, sy); cx.lineTo(sx - Math.cos(a - 0.3) * r, sy - Math.sin(a - 0.3) * r); cx.lineTo(sx - Math.cos(a + 0.3) * r, sy - Math.sin(a + 0.3) * r); cx.closePath(); cx.fillStyle = cx.strokeStyle; cx.fill() };
    for (const i of c.items) if (i.t === 'poly') { path(i.pts.map(p => [X(p[0]), Y(p[1])])); cx.fillStyle = PLOT ? { conc: '#ececec', slab: '#f5f5f5', wall: '#ffffff', void: '#ffffff' }[i.fill] || 'transparent' : { conc: '#2b3a52', slab: '#223047', wall: '#1b2536', void: '#101827' }[i.fill] || 'transparent'; if (i.fill !== 'none') cx.fill(); cx.strokeStyle = ink; cx.lineWidth = px * 1.5; if (i.fill === 'void') cx.setLineDash([]); cx.stroke() }
      else if (i.t === 'ground') { cx.strokeStyle = PLOT ? '#000000' : '#a3b18a'; cx.lineWidth = px * 1.4; ln(X(i.x0), Y(i.y), X(i.x1), Y(i.y)) } else if (i.t === 'level') { cx.strokeStyle = mute; cx.lineWidth = px; cx.setLineDash(PLOT ? [1.4 * U(), 1 * U()] : [6, 4]); ln(X(i.x0), Y(i.y), X(i.x1), Y(i.y)); cx.setLineDash([]) }
    for (const i of c.items) if (i.t === 'bar') { const L = D(i.a[0] - i.b[0], i.a[1] - i.b[1]); cx.strokeStyle = PLOT ? '#000000' : i.lk ? LINK_C : i.top ? '#ffd400' : i.ch ? '#e2e8f0' : BAR_C; cx.lineWidth = Math.max(PLOT ? 0.16 * U() : 1, i.d * cam.s * 0.9); cx.lineCap = 'round'; if (L > 0.001) ln(X(i.a[0]), Y(i.a[1]), X(i.b[0]), Y(i.b[1])); cx.lineCap = 'butt' }
    for (const i of c.items) if (i.t === 'dot') { const [sx, sy] = W2S(X(i.x), Y(i.y)); cx.beginPath(); cx.arc(sx, sy, Math.max(PLOT ? 0.3 * U() : 1.5, i.d / 2 * cam.s), 0, PI2); cx.fillStyle = PLOT ? '#000000' : i.top ? '#ffd400' : i.dist ? '#2dd4bf' : BAR_C; cx.fill() }
    for (const i of c.items) if (i.t === 'note') { cx.strokeStyle = mute; cx.lineWidth = px; const [fx, fy] = i.from || [i.at[0] - 0.05, i.at[1]]; ln(X(fx), Y(fy), X(i.to[0]), Y(i.to[1])); arrow(X(i.to[0]), Y(i.to[1]), X(fx), Y(fy)); T(i.at[0], i.at[1], i.s) } else if (i.t === 'txt') T(i.x, i.y, i.s, i)
      else if (i.t === 'dim') { const v = Math.abs(i.a[0] - i.b[0]) < 1e-6, o = i.off, [ax, ay, bx, by] = v ? [i.a[0] - o, i.a[1], i.b[0] - o, i.b[1]] : [i.a[0], i.a[1] + o, i.b[0], i.b[1] + o]; cx.strokeStyle = mute; cx.lineWidth = px * 0.9; ln(X(ax), Y(ay), X(bx), Y(by)); for (const [x, y] of [[ax, ay], [bx, by]]) ln(X(x - 0.05), Y(y - 0.05), X(x + 0.05), Y(y + 0.05)); cx.globalAlpha = 0.5; ln(X(i.a[0]), Y(i.a[1]), X(ax), Y(ay)); ln(X(i.b[0]), Y(i.b[1]), X(bx), Y(by)); cx.globalAlpha = 1; if (v) text(X(ax) - (o > 0 ? 0.13 : -0.13), Y((ay + by) / 2), i.s, 0.17, { al: 'center', c: ink, rot: -Math.PI / 2 }); else text(X((ax + bx) / 2), Y(ay) + (o < 0 ? 0.14 : -0.14), i.s, 0.17, { al: 'center', c: ink }) } }
  text(0, (d.cards.H || 0) + 0.1, 'Sizes are in millimetres, as written. Do not scale from this drawing. ' + (P.steel.typical && !P.steel.mine ? 'Usual sizes only: the engineer must confirm them.' : P.steel.from?.length ? 'Bar sizes read from sheet' + (P.steel.from.length > 1 ? 's ' : ' ') + P.steel.from.join(', ') + (P.steel.mine ? ', with changes.' : '.') : ''), 0.19, { c: mute }) }
// where every beam and column goes, with the marks used on the steel details
function drawFraming(d, { text, ln, ink, mute, px }) { const M = d.M, top = [...P.levels].sort((a, b) => b.elev - a.elev)[0], low = [...P.levels].sort((a, b) => a.elev - b.elev)[0];
  for (const e of extendedWalls(P, P.walls.some(w => w.lv === top.id) ? top.id : low.id)) { path(wallPoly(e)); cx.fillStyle = PLOT ? '#eeeeee' : '#1b2536'; cx.fill() }
  const edge = P.pave.filter(a => a.kind === 'roof'); cx.strokeStyle = mute; cx.lineWidth = px; for (const a of edge) for (const r of [a.pts, a.hole]) if (r) { path(r); cx.stroke() }
  const BC = ['#38bdf8', '#f472b6', '#a3e635', '#fbbf24', '#c084fc', '#34d399']; const bs = P.pave.filter(a => a.kind === 'beam' && !a.ground); for (const a of bs) { const m = M.beam.get(a.id), c = PLOT ? '#000000' : BC[(parseInt(m.mark.slice(1)) - 1) % 6], [p, q] = a.pts, L = D(q[0] - p[0], q[1] - p[1]); path(beamPts(a)); cx.strokeStyle = c; cx.lineWidth = px * 2.6; cx.stroke() }
  for (const a of bs) { path(beamPts(a)); cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fill() } // outlines first, then the fill over the joints: beams read as running through each other
  for (const c of P.columns) { path(colPts(c)); cx.fillStyle = PLOT ? '#000000' : c.sh ? '#fb7185' : '#a78bfa'; cx.fill() }
  const h = PLOT ? 2 / 1000 * (1000 / (cam.s / PLOT.pxmm)) : Math.max(0.2, Math.min(0.5, 11 / cam.s)), box = (x, y, t, c, rot) => { const [sx, sy] = W2S(x, y), f = h * cam.s; cx.save(); cx.translate(sx, sy); if (rot) cx.rotate(-Math.PI / 2); cx.font = '700 ' + f + 'px Inter, sans-serif'; const w = cx.measureText(t).width; cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(-w / 2 - f * 0.2, -f * 0.6, w + f * 0.4, f * 1.2); cx.fillStyle = c; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(t, 0, 0); cx.restore() };
  for (const a of bs) { const m = M.beam.get(a.id), [p, q] = a.pts, L = D(q[0] - p[0], q[1] - p[1]), v = Math.abs(q[1] - p[1]) > Math.abs(q[0] - p[0]); if (L < h * 2.6) continue; box((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, m.mark, PLOT ? '#000000' : BC[(parseInt(m.mark.slice(1)) - 1) % 6], v) }
  if (PLOT || cam.s > 9) for (const c of P.columns) { const m = M.col.get(c.id); text(c.x + (c.sh ? 0.18 : c.s / 2 + 0.08), c.y - (c.sh ? 0.2 : c.s / 2 + 0.16), m.mark, h * 0.8, { c: PLOT ? '#000000' : c.sh ? '#fda4af' : '#c4b5fd' }) }
  let y = d.bb[3] - 1.9; text(d.bb[0] + 3, y, 'BEAM AND COLUMN PLAN', 0.7, { b: 1, min: 12 }); const k = M.list.filter(m => !m.a?.ground).map(m => m.mark + ' ' + (m.k === 'beam' ? (m.name || 'Beam') + ' ' + Math.round(m.a.w * 1000) + ' × ' + Math.round(m.a.d * 1000) : m.k === 'stiff' ? m.shape + ' stiffener' : 'column ' + Math.round(m.c.s * 1000) + ' × ' + Math.round(m.c.s * 1000))), g = Math.max(0.75, 15 / cam.s); [k.filter(t => /^[CS]/.test(t)), k.filter(t => /^B/.test(t))].filter(l => l.length).forEach((l, i) => text(d.bb[0] + 3, y + Math.max(1, 20 / cam.s) + i * g, l.join('   ·   '), 0.36, { c: mute, min: 10.5 })) }
// the roof slab's bars as the engineer draws them: one of each set at its full length, and a thin line for how far it is spread
function drawSlabSteel(d, { text, ln, ink, mute, px }) { const raw = P.steel?.slab?.sets || [], low = raw.length ? barsOf(P).bottom : [], sets = [...(low.length ? low : raw.filter(q => q.lay === 'B')), ...raw.filter(q => q.lay === 'T')], more = low.some(q => q.added), mono = PLOT && PLOT.mono, CB = mono ? '#000000' : PLOT ? '#15803d' : '#4ade80', CD = mono ? '#000000' : PLOT ? '#0f9488' : '#2dd4bf', CT = mono ? '#000000' : PLOT ? '#c27c00' : '#ffd400', faint = PLOT ? '#b5b5b5' : '#475569';
  { const bs = P.pave.filter(a => a.kind === 'beam' && !a.ground); for (const a of bs) { path(beamPts(a)); cx.strokeStyle = faint; cx.lineWidth = px * 1.6; cx.stroke() } for (const a of bs) { path(beamPts(a)); cx.fillStyle = PLOT ? '#f1f1f1' : '#1b2536'; cx.fill() } } cx.strokeStyle = ink; cx.lineWidth = px * 1.4; for (const a of P.pave) if (a.kind === 'roof') for (const r of [a.pts, a.hole]) if (r) { path(r); cx.stroke() }
  const L = (q, u0, v0, u1, v1) => q.dir ? ln(v0, u0, v1, u1) : ln(u0, v0, u1, v1);
  for (const q of sets) { cx.strokeStyle = faint; cx.lineWidth = px * 0.8; L(q, q.rl, q.r0, q.rl, q.r1); for (const v of [q.r0, q.r1]) L(q, q.rl - 0.12, v, q.rl + 0.12, v) }
  for (const t of ['B', 'T']) for (const q of sets) { if (q.lay !== t) continue; const T = t === 'T'; cx.strokeStyle = T ? CT : q.main === false ? CD : CB; cx.lineWidth = PLOT ? 0.5 * U() : Math.max(1.6, Math.min(5, 0.07 * cam.s)); cx.setLineDash(T ? PLOT ? [2.4 * U(), 1.2 * U()] : [Math.max(5, 0.38 * cam.s), Math.max(3, 0.17 * cam.s)] : q.added ? PLOT ? [0.5 * U(), 0.9 * U()] : [Math.max(2, 0.08 * cam.s), Math.max(3, 0.12 * cam.s)] : []); L(q, q.a, q.at, q.b, q.at); cx.setLineDash([]); const [sx, sy] = q.dir ? W2S(q.at, q.rl) : W2S(q.rl, q.at); cx.beginPath(); cx.arc(sx, sy, PLOT ? 0.7 * U() : Math.max(2, 0.1 * cam.s), 0, PI2); cx.lineWidth = px; cx.strokeStyle = ink; cx.stroke() }
  const y = d.bb[3] - 8.9, g = Math.max(1, 19 / cam.s), x = d.bb[0] + 3, sz = k => { const b = barSpec(P.steel[k]); return b ? b.d + ' mm at ' + Math.round(b.s * 1000) : 'size not given' }; text(x, y, 'ROOF SLAB STEEL PLAN', 0.7, { b: 1, min: 12 }); for (const [i, c, da, s] of [[1, CB, 0, 'Bottom steel, main bars (lowest layer): ' + sz('roof')], [2, CD, 0, 'Bottom steel, distribution bars (on top of the main bars): ' + sz(P.steel.roofDist ? 'roofDist' : 'roof')], ...(more ? [[4, CD, 2, 'Dotted: a bottom layer the drawing leaves out, put in so both layers are everywhere']] : []), [3, CT, 1, 'Over-supports (top bars): ' + sz('roofTop') + ' both ways, in two layers' + (P.steel.crank ? ', ends cranked down' : '')]]) { cx.strokeStyle = c; cx.lineWidth = PLOT ? 0.5 * U() : 3; cx.setLineDash(da === 2 ? PLOT ? [0.5 * U(), 0.9 * U()] : [2, 4] : da ? PLOT ? [2.4 * U(), 1.2 * U()] : [9, 5] : []); ln(x, y + i * g, x + Math.max(2, 34 / cam.s), y + i * g); cx.setLineDash([]); text(x + Math.max(2.3, 40 / cam.s), y + i * g, s, 0.4, { min: 11 }) } }
// the site: contours, the level platform, the wall or banks round it, and the spot levels
function drawSite(d, { text, ln, ink, mute, px }) { const T = d.T; const walls = () => { for (const a of P.pave) if (['roof', 'paving', 'ramp'].includes(a.kind)) { path(a.pts); cx.fillStyle = PLOT ? '#f4f4f4' : '#1b2536'; cx.fill(); cx.strokeStyle = mute; cx.lineWidth = px; cx.stroke() } const lv = [...P.levels].sort((a, b) => a.elev - b.elev)[0]; for (const e of extendedWalls(P, lv.id)) { path(wallPoly(e)); cx.fillStyle = PLOT ? '#777777' : '#94a3b8'; cx.fill() } };
  if (!T) { walls(); text((d.bb[0] + d.bb[2]) / 2, d.bb[1] + 3, 'No terrain yet. Use the button on the right to make it.', 1, { al: 'center', min: 13, c: mute }); return }
  const dt = T.t.datum || 0, f = v => nf(v + dt, d.con.step < 0.1 ? 2 : d.con.step < 1 ? 2 : 1); d.con.L.forEach(l => { const big = Math.abs(l.v / (d.con.step * 5) - Math.round(l.v / (d.con.step * 5))) < 1e-6; cx.strokeStyle = PLOT ? '#000000' : big ? '#d6a06a' : '#8a6a48'; cx.lineWidth = px * (big ? 1.7 : 0.9); for (const r of l.runs) { path(r, true); cx.stroke() } });
  walls(); cx.strokeStyle = PLOT ? '#000000' : '#cbd5e1'; cx.lineWidth = Math.max(px * 2.4, 0.3 * cam.s); for (const w of F._tw ||= wallsOf(T)) ln(...w.a, ...w.b);
  for (const l of d.con.L) for (const r of l.runs) { if (r.length < 12) continue; const m = r[r.length >> 1], n = r[(r.length >> 1) + 1] || m; let a = Math.atan2(n[1] - m[1], n[0] - m[0]); if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI; const [sx, sy] = W2S(...m), s = f(l.v), fs = PLOT ? 2 * U() : 10.5; cx.save(); cx.translate(sx, sy); cx.rotate(a); cx.font = '600 ' + fs + 'px Inter, sans-serif'; const w = cx.measureText(s).width; cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(-w / 2 - 2, -fs * 0.6, w + 4, fs * 1.2); cx.fillStyle = PLOT ? '#000000' : '#e7c9a4'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(s, 0, 0); cx.restore() }
  for (const p of T.t.pts || []) { const [sx, sy] = W2S(p.x, p.y), r = PLOT ? 1 * U() : 5; cx.strokeStyle = cx.fillStyle = PLOT ? '#000000' : '#4ade80'; cx.lineWidth = px * 1.6; cx.beginPath(); cx.moveTo(sx - r, sy); cx.lineTo(sx + r, sy); cx.moveTo(sx, sy - r); cx.lineTo(sx, sy + r); cx.stroke(); cx.font = '700 ' + (PLOT ? 2.2 * U() : 12) + 'px Inter, sans-serif'; cx.textAlign = 'left'; cx.textBaseline = 'middle'; cx.fillText(nf(p.z + dt), sx + r + 3, sy) }
  { const [sx, sy] = W2S(d.bb[0] + 1, d.bb[3] - 3.2), u = PLOT ? 1 : 0; cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fillRect(sx, sy - (u ? 0 : 6), Math.max(u ? 0 : 330, 32 * cam.s), Math.max(u ? 0 : 46, 4.2 * cam.s)) }
  text(d.bb[0] + 2, d.bb[3] - 2, 'SITE LEVELS', 1.1, { b: 1, min: 12 }); text(d.bb[0] + 2, d.bb[3] - 2 + Math.max(1.5, 18 / cam.s), 'Contours every ' + d.con.step + ' m. Building ground level ' + nf(dt) + '.', 0.6, { c: mute, min: 10.5 }) }
// the cut lines on the plan: a bubble and an arrow at each end, as on an architect's drawing
function drawCutMarks() { for (const q of P.sections) { const L = D(q.b[0] - q.a[0], q.b[1] - q.a[1]) || 1, ux = (q.b[0] - q.a[0]) / L, uy = (q.b[1] - q.a[1]) / L, rr = PLOT ? 3.2 * U() : 11, n = q.name.replace(/^section\s+/i, '').slice(0, 3); cx.strokeStyle = PLOT ? '#000000' : '#f472b6'; cx.lineWidth = PLOT ? 0.3 * U() : 1.3;
    for (const [p, s] of [[q.a, 1], [q.b, -1]]) { const [sx, sy] = W2S(...p); cx.setLineDash(PLOT ? [3 * U(), 1 * U(), 0.6 * U(), 1 * U()] : [12, 4, 2, 4]); cx.beginPath(); cx.moveTo(sx, sy); const k = Math.min(2.5, L / 2); cx.lineTo(...W2S(p[0] + ux * s * k, p[1] + uy * s * k)); cx.stroke(); cx.setLineDash([]);
      const bx = sx - ux * s * rr, by = sy - uy * s * rr, [lx, ly] = q.look; cx.beginPath(); cx.moveTo(bx + lx * rr * 1.75, by + ly * rr * 1.75); cx.lineTo(bx - ly * rr * 1.1, by + lx * rr * 1.1); cx.lineTo(bx + ly * rr * 1.1, by - lx * rr * 1.1); cx.closePath(); cx.fillStyle = PLOT ? '#000000' : '#f472b6'; cx.fill(); cx.beginPath(); cx.arc(bx, by, rr, 0, PI2); cx.fillStyle = PLOT ? '#ffffff' : '#0b111c'; cx.fill(); cx.stroke(); cx.fillStyle = PLOT ? '#000000' : '#fbcfe8'; cx.font = '700 ' + rr * 1.05 + 'px Inter, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(n, bx, by + rr * 0.06) } } }
function siteProps() { const T = terrainOf(P), t = { ...TERR0, ...(P.terrain || {}) }; if (!P.terrain) return `<h3>Terrain</h3><p class="note" style="margin-top:0">Put the building on real land instead of flat ground. You choose the slope, and can type in spot levels from a survey.</p><button class="b p" id="tgOn" style="width:100%">Make terrain</button>`;
  const dt = t.datum || 0; return `<h3>Terrain</h3>${field('Show it in 3D', 'tr_on', t.on !== false ? '1' : '0', { sel: [['1', 'Yes'], ['0', 'No, flat ground']] })}${T ? `<h3>The land</h3>${field('Shape', 'tr_shape', t.shape, { sel: [['flat', 'Flat'], ['slope', 'Even slope'], ['rolling', 'Sloping and uneven']] })}
    ${t.shape !== 'flat' ? `<div class="g2">${field('Slope (%)', 'tr_fall', t.fall)}${field('Falls towards', 'tr_dir', t.dir, { sel: DIRS.map(([v, n]) => [v, n]) })}</div>` : ''}${t.shape === 'rolling' ? field('Height of the humps (m)', 'tr_roll', t.roll) : ''}${field('Trees', 'tr_trees', t.trees, { sel: [['none', 'None'], ['some', 'Some'], ['many', 'Many']] })}<p class="note" style="margin:0 0 6px">North is the top of the plan.</p>
    <h3>Under the building</h3><div class="g2">${field('Level yard round it (m)', 'tr_pad', t.pad)}${field('Raised above the land (m)', 'tr_lift', t.lift)}</div>${field('Higher ground held by', 'tr_edge', t.edge, { sel: [['wall', 'Stone retaining wall'], ['bank', 'Earth bank']] })}${field('Earth bank slope: metres out for each 1 m of height', 'tr_bank', t.bank)}
    <h3>Spot levels</h3>${field('Level of the ground at the building', 'tr_datum', dt)}<div class="g2">${field('Next level to place', 'tr_next', F.spotZ ?? dt)}<label class="f">&nbsp;<button class="b ${F.spot ? 'p' : ''}" id="tgSpot" style="width:100%">${F.spot ? 'Click the plan…' : 'Place a level'}</button></label></div>
    ${(t.pts || []).map((p, i) => `<div style="display:flex;gap:6px;align-items:end"><div style="flex:1">${field('Level ' + (i + 1), 'tr_p' + i, r3(p.z + dt))}</div><button class="b" data-tpd="${i}" aria-label="Remove level ${i + 1}" style="margin-bottom:8px">Remove</button></div>`).join('')}
    <h3>Earthwork</h3><div class="qty"><span>Dig out</span><b>${nf(T.cut, 0)} m³</b><span>Fill up</span><b>${nf(T.fill, 0)} m³</b><span>${T.fill > T.cut ? 'Fill to bring in' : 'Soil left over'}</span><b>${nf(Math.abs(T.fill - T.cut), 0)} m³</b><span>Deepest dig</span><b>${nf(T.maxCut)} m</b><span>Deepest fill</span><b>${nf(T.maxFill)} m</b></div><p class="note">For the level yard and its banks only. Foundations, and soil swelling when it is dug, are not included.</p>` : ''}<button class="b" id="tgDel" style="width:100%">Remove terrain</button>` }
function setTerrain(k, v) { const num = parseFloat(v), ok = (a, b) => isFinite(num) && num >= a && num <= b, T = P.terrain, dt = T.datum || 0, set = (q, m = 'Terrain changed.') => edit(m, () => { T[k] = q });
  if (k === 'on') return set(v === '1'); if (['shape', 'edge', 'trees'].includes(k)) return set(v); if (k === 'next') { if (isFinite(num)) F.spotZ = num; return renderProps() } if (k === 'dir') return set(+v);
  const lim = { fall: [0, 60], roll: [0, 15], pad: [0, 50], lift: [-10, 10], bank: [0.2, 10] }[k]; if (lim && ok(...lim)) return set(num);
  if (k === 'datum' && ok(-500, 5000)) return edit('Level of the building ground set.', () => { for (const p of T.pts || []) p.z = r3(p.z + dt - num); T.datum = num }); const i = /^p(\d+)$/.exec(k); if (i && ok(-500, 5000) && Math.abs(num - dt) < 200) return edit('Level changed.', () => { T.pts[i[1]].z = r3(num - dt) }); toast('Please enter a sensible number'); renderProps() }
function addSpot(p) { const z = F.spotZ ?? (P.terrain.datum || 0); if (Math.abs(z - (P.terrain.datum || 0)) > 200) return toast('That level is more than 200 m from the building. Set the level of the ground at the building first'); edit('Level placed.', () => (P.terrain.pts ||= []).push({ x: r3(p.x), y: r3(p.y), z: r3(z - (P.terrain.datum || 0)) })) }
function bindSite() { const on = (q, f) => { if ($(q)) $(q).onclick = f }; on('#tgOn', () => { edit('Terrain made.', () => P.terrain = { ...TERR0, pts: [] }); fitPlan() }); on('#tgDel', () => { F.spot = false; edit('Terrain removed. Ctrl+Z brings it back.', () => { delete P.terrain }) }); on('#tgSpot', () => { F.spot = !F.spot; renderProps() }); document.querySelectorAll('[data-tpd]').forEach(b => b.onclick = () => edit('Level removed.', () => P.terrain.pts.splice(+b.dataset.tpd, 1))); $('#props').querySelectorAll('[data-k^=tr_]').forEach(i => i.onchange = () => setTerrain(i.dataset.k.slice(3), i.value)) }
function viewProps() { const q = curSec(), d = viewData(); if (F.view.t === 'terr') return siteProps();
  if (F.view.t === 'slab') { const s = P.steel?.slab?.sets || [], n = k => s.filter(q => q.lay === k).length, like = s.filter(q => q.like).length; return `<h3>Roof slab steel plan</h3><p class="note" style="margin-top:0">Read from sheet ${esc(P.steel?.slab?.sheet ?? '')}. Each heavy line is a bar at its drawn length. The thin line through its ring shows how far that bar is spread.</p><div class="qty"><span>Sets of bottom bars</span><b>${n('B')}</b><span>Sets of over-supports</span><b>${n('T')}</b></div>${like ? `<p class="note">${like} of these are in a block the sheet only marks as the same as another, so they follow that block's pattern on this block's beams.</p>` : ''}${(k => k ? `<p class="note">The dotted bars (${k} areas) are a bottom layer the drawing leaves out. They are put in so that main and distribution bars are both there everywhere.</p>` : '')(barsOf(P).bottom.filter(q => q.added).length)}<p></p><button class="b" id="dtOther" style="width:100%;margin-bottom:6px">Steel details</button><button class="b" id="dt3" style="width:100%;margin-bottom:6px">See the steel in 3D</button><button class="b" id="dtPdf" style="width:100%">Print to PDF</button>` }
  if (F.view.t === 'det' || F.view.t === 'frame') return (F.view.t === 'det' ? `<h3>Steel details</h3>${d?.cards.length ? '' : '<button class="b p" id="stTyp" style="width:100%">Put in usual sizes</button>'}<p class="note" style="margin-top:0">Each column, beam, footing and slab with its bars. They are drawn from the same bars as the 3D, so they follow every size you change under Steel.</p>${d?.cards.length ? `<h3>Go to</h3><div class="tree">${d.cards.map((c, i) => `<div data-det="${i}"><span>${esc(c.mark)}</span><span>${esc(c.title)}</span></div>`).join('')}</div>` : ''}` : `<h3>Beam and column plan</h3><p class="note" style="margin-top:0">Where each beam and column goes. The marks match the steel details.</p>`) + `<p></p><button class="b" id="dtOther" style="width:100%;margin-bottom:6px">${F.view.t === 'det' ? 'Beam and column plan' : 'Steel details'}</button><button class="b" id="dt3" style="width:100%;margin-bottom:6px">See the steel in 3D</button><button class="b" id="dtPdf" style="width:100%">Print to PDF</button>`; if (!q) return `<h3>${esc(viewName())}</h3><p class="note">This view is drawn from the model, so it follows every change you make on the plan. Use Print & DXF to print it.</p>`;
  return `<h3>Section</h3><label class="f">Name<input id="vsN" value="${esc(q.name)}"></label><label class="f">How far to see past the cut (m)<input id="vsF" value="${q.far ?? 12}" inputmode="decimal"></label><button class="b" id="vsFlip" style="width:100%;margin-bottom:6px">Look the other way</button><button class="b" id="vsPlan" style="width:100%;margin-bottom:6px">Show the cut on the plan</button><button class="b" id="vsDel" style="width:100%">Delete section</button>
  <details><summary>About this view</summary><p class="note">This section is drawn from the model, so it follows every change you make on the plan. Walls and concrete the line passes through are hatched; everything behind them is in outline. Levels are in millimetres from the ground.${q.sheet ? ' Its cut line was read from sheet ' + q.sheet + ' of the drawings.' : ''}</p></details>` }
function bindViewProps() { const q = curSec(); if (F.view.t === 'terr') return bindSite(); bindSteel(); if ($('#dt3')) { $('#dt3').onclick = () => { setView(null); setSteel(true) }; $('#dtPdf').onclick = openOutput; $('#dtOther').onclick = () => setView({ t: F.view.t === 'det' ? 'frame' : 'det' }); document.querySelectorAll('[data-det]').forEach(e => e.onclick = () => { F.detAt = viewData().cards[+e.dataset.det].mark.split(', ')[0]; fitPlan() }) } if (!q) return; $('#vsN').onchange = e => edit('Section renamed.', () => q.name = e.target.value.trim() || q.name); $('#vsF').onchange = e => { const v = parseFloat(e.target.value); if (!(v >= 0.5 && v <= 500)) return toast('Please enter a sensible distance'); edit('View depth set.', () => q.far = v) }; $('#vsFlip').onclick = () => edit('Section turned round.', () => { [q.a, q.b] = [q.b, q.a]; q.look = q.look.map(v => -v) }); $('#vsPlan').onclick = () => setView(null); $('#vsDel').onclick = () => { edit(q.name + ' deleted.', () => P.sections = P.sections.filter(x => x !== q)); setView(null) } }

/* ---------------- library: building parts to draw with ---------------- */
const LIB0 = [
  { c: 'Doors', n: 'Single door', w: 0.9, h: 2.1 }, { c: 'Doors', n: 'Wide door', w: 1.0, h: 2.1 }, { c: 'Doors', n: 'Double door', w: 1.8, h: 2.1 }, { c: 'Doors', n: 'Roller shutter 3000', w: 3, h: 2.4, roll: true },
  { c: 'Windows', n: 'Glass window 1500', w: 1.5, h: 1.2, sill: 0.9 }, { c: 'Windows', n: 'Louvre window 1200', w: 1.2, h: 1.2, sill: 0.9, louv: true }, { c: 'Windows', n: 'Louvre window 2400', w: 2.4, h: 1.2, sill: 0.9, louv: true }, { c: 'Windows', n: 'High louvre 600', w: 0.6, h: 0.6, sill: 1.5, louv: true },
  { c: 'Columns', n: 'Column 300', s: 0.3 }, { c: 'Columns', n: 'Column 450', s: 0.45 },
  { c: 'Beams', n: 'Beam 300 × 450', w: 0.3, d: 0.45 }, { c: 'Beams', n: 'Belt beam 150 × 300', w: 0.15, d: 0.3 }, { c: 'Beams', n: 'Ground beam 450 × 450', w: 0.45, d: 0.45, ground: true },
  { c: 'Ramps and rails', n: 'Ramp 1200 wide', w: 1.2, k: 'ramp' }, { c: 'Ramps and rails', n: 'Ramp 2130 wide', w: 2.13, k: 'ramp' }, { c: 'Stairs', n: 'Straight stair 1200', w: 1.2, k: 'stair', form: 'I', side: 1 }, { c: 'Stairs', n: 'Quarter turn 1200', w: 1.2, k: 'stair', form: 'L', side: 1 }, { c: 'Stairs', n: 'Half turn 1200', w: 1.2, k: 'stair', form: 'U', side: 1 }, { c: 'Stairs', n: 'Half turn 1500', w: 1.5, k: 'stair', form: 'U', side: 1 }, { c: 'Ramps and rails', n: 'Handrail 900', h: 0.9, k: 'rail' }, { c: 'Ramps and rails', n: 'Handrail 1100', h: 1.1, k: 'rail' },
  { c: 'Slabs', n: 'Concrete paving 150', t: 0.15, k: 'paving' }, { c: 'Slabs', n: 'Concrete paving 100', t: 0.1, k: 'paving' }, { c: 'Slabs', n: 'Roof slab 150', t: 0.15, up: 0, k: 'roof' }, { c: 'Slabs', n: 'Roof slab 150 with 450 upstand', t: 0.15, up: 0.45, k: 'roof' } ];
const libKey = i => [i.c, i.n, i.w, i.h, i.d, i.s, i.t, i.up, i.sill, i.ground ? 1 : 0].join('|');
const libMine = () => { let a = []; try { a = JSON.parse(store.get('ks2:lib') || '[]') } catch (e) { } const seen = new Set(), out = []; for (const i of [...(P.lib || []), ...a]) { const k = libKey(i); if (!seen.has(k)) { seen.add(k); out.push(i) } } return out };
function libAdd(items) { const all = libMine(), seen = new Set(all.map(libKey)), add = items.filter(i => !seen.has(libKey(i)) && seen.add(libKey(i))); if (!add.length) return 0; P.lib = [...(P.lib || []), ...add]; store.set('ks2:lib', JSON.stringify([...all, ...add])); return add.length }
// keep the door, window, beam and column sizes an imported drawing set defines
function learnLib(B, fu, from) { if (!fu) return; const out = [], src = String(from || '').replace(/^[0-9a-f]{8}-/i, '').slice(0, 60).trim(), num = s => +(s.match(/\d+/) || [0])[0];
  for (const [n, v] of Object.entries(fu.sizes || {}).sort((a, b) => a[0].replace(/\d.*/, '').localeCompare(b[0].replace(/\d.*/, '')) * -1 || num(a[0]) - num(b[0]))) out.push(/^E?D/.test(n) ? { c: 'Doors', n, w: v.w, h: v.h, from: src } : { c: 'Windows', n, w: v.w, h: v.h, sill: v.sill ?? r3(Math.max(0, 2.134 - v.h)), ...(v.louv ? { louv: true } : {}), from: src });
  const bs = new Map(); for (const b of fu.beams || []) bs.set(b.mark + b.w + b.d, { c: 'Beams', n: b.mark, w: b.w, d: b.d, from: src }); for (const b of fu.gbeams || []) bs.set('g' + b.w + b.d, { c: 'Beams', n: 'Ground beam', w: b.w, d: b.d, ground: true, from: src }); out.push(...bs.values());
  for (const s of new Set((fu.columns || []).map(c => c.s))) out.push({ c: 'Columns', n: 'Column', s, from: src });
  for (const r of B.ramps || []) out.push({ c: 'Ramps and rails', n: r.entrance ? 'Entrance ramp' : 'Corridor ramp', k: 'ramp', w: r.w, from: src });
  if (fu.roof) out.push({ c: 'Slabs', n: 'Roof slab', k: 'roof', t: fu.roof.t, up: fu.roof.up || 0, from: src }); libAdd(out) }
const mm = v => Math.round(v * 1000).toLocaleString('en-JM');
const libSize = i => i.c === 'Columns' ? mm(i.s) + ' × ' + mm(i.s) : i.c === 'Beams' ? mm(i.w) + ' wide × ' + mm(i.d) + ' deep' : i.k === 'ramp' || i.k === 'stair' ? mm(i.w) + ' wide' : i.k === 'rail' ? mm(i.h) + ' high' : i.k ? mm(i.t) + ' thick' + (i.up ? ', ' + mm(i.up) + ' upstand' : '') : mm(i.w) + ' × ' + mm(i.h) + (i.c === 'Windows' ? ', sill ' + mm(i.sill) + (i.louv ? ', louvre' : '') : '');
function libPic(i) { const g = (b) => `<svg viewBox="0 0 48 40" width="48" height="40" fill="none" stroke="#7dd3fc" stroke-width="1.5" style="flex:none">${b}</svg>`;
  if (i.c === 'Doors' || i.c === 'Windows') { const k = 34 / Math.max(i.w * 0.8, i.h), w = i.w * k * 0.95, h = i.h * k, x = 24 - w / 2, y = 37 - h; let b = `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`; if (i.roll) for (let q = 1; q < 7; q++) b += `<path d="M${x} ${y + h * q / 7}h${w}"/>`; else if (i.c === 'Doors') b += i.w > 1.5 ? `<path d="M24 ${y}V37"/>` : `<circle cx="${x + w - 3}" cy="${y + h * 0.55}" r="1"/>`; else if (i.louv) for (let q = 1; q < 6; q++) b += `<path d="M${x} ${y + h * q / 6}h${w}" stroke-width="1"/>`; else b += `<path d="M24 ${y}v${h}"/>`; return g(b) }
  if (i.c === 'Columns') return g('<rect x="16" y="12" width="16" height="16" fill="#334155"/>'); if (i.c === 'Beams') { const k = 26 / Math.max(i.w, i.d); return g(`<rect x="${24 - i.w * k / 2}" y="${20 - i.d * k / 2}" width="${i.w * k}" height="${i.d * k}" fill="#334155"/>`) }
  return g(i.k === 'stair' ? '<path d="M5 34h8v-6h8v-6h8v-6h8v-6h6v24z" fill="#334155"/>' : i.k === 'ramp' ? '<path d="M5 32h38V14z" fill="#334155"/>' : i.k === 'rail' ? '<path d="M5 12h38M5 20h38M5 28h38M8 12v22M24 12v22M40 12v22"/>' : i.up ? '<path d="M5 12v16h38V12h-4v11H9V12z" fill="#334155"/>' : '<path d="M5 24h38v8H5z" fill="#334155"/>') }
function libPlace(i) { const d = P.defaults; closeModal();
  if (i.c === 'Doors') { d.door = { w: i.w, h: i.h, sill: 0, mark: i.n, ...(i.roll ? { roll: true } : {}) }; setTool('door') } else if (i.c === 'Windows') { d.window = { w: i.w, h: i.h, sill: i.sill, mark: i.n, ...(i.louv ? { louv: true } : {}) }; setTool('window') }
  else if (i.c === 'Columns') { d.col = i.s; setTool('column') } else { const k = i.c === 'Beams' ? 'beam' : i.k, { c, n, from, k: _k, ...rest } = i; (d.part ||= {})[k] = { name: n, ...rest }; if (k === 'beam' && i.ground && !F.found) $('[data-fnd]')?.click(); else if (F.found && !i.ground) { F.found = false; renderSide(); rebuild3D() } setTool(k) }
  store.set('ks2:current', JSON.stringify(P)); toast(i.n + ' ready — ' + (i.c === 'Doors' || i.c === 'Windows' ? 'click on a wall' : 'click on the plan') + ' to place it') }
// the selected object as a library part
function libFrom() { const s = one(), e = find(s); if (!e) return null; if (s.k === 'open') return e.kind === 'door' ? { c: 'Doors', n: e.mark || 'My door', w: e.w, h: e.h, ...(e.roll ? { roll: true } : {}) } : { c: 'Windows', n: e.mark || 'My window', w: e.w, h: e.h, sill: e.sill, ...(e.louv ? { louv: true } : {}) }; if (s.k === 'col') return { c: 'Columns', n: 'My column', s: e.s };
  if (s.k !== 'pave') return null; if (e.kind === 'beam') return { c: 'Beams', n: e.name || 'My beam', w: e.w, d: e.d, ...(e.ground ? { ground: true } : {}) }; if (e.kind === 'stair') return { c: 'Stairs', k: 'stair', n: 'My stair', w: e.w, g: e.g, form: e.form, t: e.t, rails: e.rails, side: frame(e).side }; if (e.kind === 'ramp') return { c: 'Ramps and rails', k: 'ramp', n: 'My ramp', w: e.w }; if (e.kind === 'rail') return { c: 'Ramps and rails', k: 'rail', n: 'My handrail', h: e.h }; return { c: 'Slabs', k: e.kind, n: e.name || 'My slab', t: e.t, ...(e.up ? { up: e.up } : {}) } }
let libCat = 'Doors';
function openLibrary() { const mine = libMine(), all = [...mine.map(i => ({ ...i, mine: true })), ...LIB0], cats = [...new Set(LIB0.map(i => i.c))], list = all.filter(i => i.c === libCat), sel = libFrom();
  $('#mcard').innerHTML = `<h2>Library</h2><div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">${cats.map(c => `<button class="b" data-lc="${c}" aria-pressed="${c === libCat}">${c}</button>`).join('')}</div>
    <div style="max-height:46vh;overflow:auto;display:flex;flex-direction:column;gap:6px">${list.map((i, k) => `<div style="display:flex;gap:10px;align-items:center;background:var(--pan2);border:1px solid var(--line);border-radius:8px;padding:6px 8px">${libPic(i)}<div style="flex:1;min-width:0"><b>${esc(i.n)}</b><div class="note" style="margin:0">${libSize(i)}${i.from ? '<br>' + esc(i.from) : ''}</div></div>${i.mine ? `<button class="b" data-lx="${k}" aria-label="Remove ${esc(i.n)} from the library" title="Remove from library">✕</button>` : ''}<button class="b p" data-lp="${k}">Use</button></div>`).join('')}</div>
    ${sel ? `<h3 class="mh">Save what is selected</h3><div class="g2"><label class="f">Name<input id="lbN" value="${esc(sel.n)}"></label><button class="b" id="lbS" style="align-self:end">Add to library</button></div>` : '<p class="note">To save your own part, select a door, window, column, beam, ramp, handrail or slab on the plan first, then open the library.</p>'}
    <button class="b" id="mClose" style="width:100%">Close</button>`;
  $('#modal').classList.add('on'); $('#mClose').onclick = closeModal;
  const q = (a, f) => document.querySelectorAll('#mcard [' + a + ']').forEach(f);
  q('data-lc', b => b.onclick = () => { libCat = b.dataset.lc; openLibrary() }); q('data-lp', b => b.onclick = () => { const { mine: _, ...i } = list[+b.dataset.lp]; libPlace(i) });
  q('data-lx', b => b.onclick = () => { const k = libKey(list[+b.dataset.lx]), rest = libMine().filter(i => libKey(i) !== k); P.lib = (P.lib || []).filter(i => libKey(i) !== k); store.set('ks2:lib', JSON.stringify(rest)); store.set('ks2:current', JSON.stringify(P)); openLibrary() });
  if (sel) $('#lbS').onclick = () => { const n = $('#lbN').value.trim() || sel.n, ok = libAdd([{ ...sel, n, from: 'My own' }]); libCat = sel.c; store.set('ks2:current', JSON.stringify(P)); toast(ok ? n + ' added to the library' : 'That part is already in the library'); openLibrary() } }
document.querySelectorAll('[data-act=lib]').forEach(b => b.onclick = openLibrary);

/* ---------------- the drawing kept with the project ---------------- */
const IMPORT_V = 22; // raise when the reading of drawings improves: projects read by an older version are offered a rebuild
const pdfDB = () => new Promise((ok, no) => { const q = indexedDB.open('ks2-drawings', 1); q.onupgradeneeded = () => q.result.createObjectStore('pdf'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error) });
async function pdfStore(mode, fn) { const db = await pdfDB(); try { return await new Promise((ok, no) => { const t = db.transaction('pdf', mode), q = fn(t.objectStore('pdf')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error) }) } finally { db.close() } }
async function keepDrawing(id, file) { try { await pdfStore('readwrite', s => s.put({ name: file.name, buf: file._buf }, id)); return true } catch (e) { console.warn('keep drawing', e); return false } }
async function keptDrawing(id) { try { const r = await pdfStore('readonly', s => s.get(id)); return r ? { name: r.name, _buf: r.buf, arrayBuffer: async () => r.buf.slice(0) } : null } catch (e) { return null } }
let underBusy = false;
async function needUnder() { if (underBusy || !P.src?.under || UNDER.length && UNDER.pid === P.id) return; underBusy = true; const id = P.id; try { const f = await keptDrawing(P.src.key || id); if (!f) { toast('The original drawing is not on this computer. Use Import drawings to load it again'); return } toast('Loading the original drawing…'); const lib = await pdfjs(), pdf = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; await loadUnder(pdf, P.src.under, P.src.lv, id) } catch (e) { console.warn(e) } finally { underBusy = false; drawPlan() } }
async function loadUnder(pdf, list, lv, pid) { const u = []; for (const q of list) { try { u.push({ ...q, img: await underImage(pdf, q.sheet, q.box) }) } catch (e) { console.warn(e) } } if (P.id !== pid) return; UNDER = u; UNDER.lv = lv; UNDER.pid = pid }
// what each imported item was when it came in, so a rebuild can tell it from anything you changed, deleted or added
const hashOf = o => { let h = 5381; const s = JSON.stringify(o, (k, v) => ['id', 'wall', 'pz', 'pc'].includes(k) ? undefined : v); for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) };
const LISTS = { f: 'fix', w: 'walls', o: 'openings', c: 'columns', a: 'pave', d: 'draft', s: 'sections' };
function spot(k, e, Q) { if (k === 'w') return ['w', (e.x1 + e.x2) / 2, (e.y1 + e.y2) / 2, D(e.x2 - e.x1, e.y2 - e.y1)]; if (k === 'o') { const w = Q.walls.find(w => w.id === e.wall); if (!w) return ['o', 0, 0, 0]; const L = wallLen(w) || 1; return ['o' + e.kind, w.x1 + (w.x2 - w.x1) * e.off / L, w.y1 + (w.y2 - w.y1) * e.off / L, e.w] } if (k === 'c') return ['c', e.x, e.y, 0]; if (k === 'f') return ['f' + e.k, e.x, e.y, 0]; if (k === 's') return ['s' + e.name, 0, 0, 0]; if (k === 'd') return ['d' + (e.s || e.k), e.x ?? e.x1 ?? 0, e.y ?? e.y1 ?? 0, 0]; const xs = e.pts.map(p => p[0]), ys = e.pts.map(p => p[1]); return ['a' + e.kind + (e.ground ? 'g' : ''), (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, D(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))] }
const baseOf = Q => Object.entries(LISTS).flatMap(([k, l]) => Q[l].map(e => [k, e.id, hashOf(e), ...spot(k, e, Q).map(v => typeof v === 'number' ? r3(v) : v)]));
const nearSpot = (a, b) => a[0] === b[0] && D(a[1] - b[1], a[2] - b[2]) < 0.7 && Math.abs(a[3] - b[3]) < 1;
async function rebuildFromDrawing(auto) { if (!P.src) return; let f = await keptDrawing(P.src.key || P.id); if (!f) { toast('Choose the drawing once more and it will be kept from then on'); F.again = P.id; return $('#fPdf').click() } rebuildWith(f) }
async function rebuildWith(file) {
  const pid = P.id; $('#mcard').innerHTML = `<h2>Rebuilding from the drawing</h2><p class="note">${esc(file.name)}</p><p id="impM">Opening the drawing…</p><div style="height:8px;background:#1e293b;border-radius:4px;overflow:hidden"><div id="impP" style="height:100%;width:2%;background:#38bdf8;transition:width .2s"></div></div><p></p><button class="b" id="mClose" style="width:100%">Cancel</button>`; $('#modal').classList.add('on'); let stop = false; $('#mClose').onclick = () => { stop = true; closeModal() };
  try { const lib = await pdfjs(), pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise, R = await readSet(pdf, lib.OPS, (m, f) => importBar(m, f)); if (stop || P.id !== pid) return;
    const src = P.src, all = R.plans.flatMap(s => (s.buildings || []).map(b => ({ s, b }))), chosen = all.filter(x => src.chosen.includes(x.s.n + '|' + x.b.name)), use = chosen.length ? chosen : all.filter(x => !x.s.site); if (!use.length) throw new Error('no buildings were found in it');
    const o = { ...src.o, levels: R.levels || src.o.levels, areas: (R.areas || []).filter(a => !(src.o.noAreas || []).includes(a.name)), fused: R.fused }, B = toProject(use, { areas: o.areas, fused: o.fused }), live = P; let N; P = norm({ ...newProject(live.name), id: live.id, levels: JSON.parse(JSON.stringify(live.levels)), lib: live.lib, found: { ...(live.found || {}) } }); try { fillFrom(B, src.lv, o, file.name); N = P } finally { P = live }
    let kept = 0, gone = 0; const lost = []; edit('Rebuilt from the drawing.', () => { const base = new Map(src.base.map(b => [b[0] + b[1], b])), swap = new Map(), at = new Map(Object.entries(LISTS).flatMap(([k, l]) => N[l].map(e => [e, spot(k, e, N)]))), rows = []; // places taken first: matching gives the new items their old ids
      // where the kept doors and windows stood, before their walls are replaced
      const stood = new Map(P.openings.map(e => [e.id, spot('o', e, P)]));
      for (const [k, l] of Object.entries(LISTS)) { const now = new Map(P[l].map(e => [e.id, e])), mine = P[l].filter(e => { const b = base.get(k + e.id); return !b || b[2] !== hashOf(e) }), block = []; kept += mine.length; for (const b of src.base) if (b[0] === k) { const e = now.get(b[1]); if (!e) { block.push(b.slice(3)); gone++ } else if (mine.includes(e)) block.push(b.slice(3)) }
        const old = src.base.filter(b => b[0] === k && now.has(b[1]) && !mine.includes(now.get(b[1]))), fresh = []; for (const e of N[l]) { const sp = at.get(e), i = old.findIndex(b => nearSpot(b.slice(3), sp)), row = id => rows.push([k, id, hashOf(e), ...sp.map(v => typeof v === 'number' ? r3(v) : v)]); if (block.some(b => nearSpot(b, sp))) { if (k === 'w') { const b = src.base.find(b => b[0] === 'w' && nearSpot(b.slice(3), sp)); if (b) swap.set(e.id, b[1]) } row(src.base.find(b => b[0] === k && nearSpot(b.slice(3), sp) && !old.includes(b))?.[1] || e.id); continue } if (i >= 0) { swap.set(e.id, old[i][1]); e.id = old[i][1]; const was = now.get(e.id); for (const q of ['pz', 'pc']) if (was?.[q]) e[q] = was[q]; old.splice(i, 1) } row(e.id); fresh.push(e) }
        P[l] = [...fresh, ...mine] }
      for (const e of P.openings) if (swap.has(e.wall)) e.wall = swap.get(e.wall);
      P.openings = P.openings.filter(e => { const w = P.walls.find(w => w.id === e.wall); if (w) { const q = stood.get(e.id); if (q && base.get('o' + e.id)?.[2] !== hashOf(e) && q[3]) { const L = wallLen(w) || 1, t = ((q[1] - w.x1) * (w.x2 - w.x1) + (q[2] - w.y1) * (w.y2 - w.y1)) / L; if (t > 0 && t < L) e.off = r3(t) } return true } lost.push(e); return false });
      if (N.layers.some(l => l.id === 'rooms') && !P.layers.some(l => l.id === 'rooms')) P.layers.push(N.layers.find(l => l.id === 'rooms')); P.lib = N.lib || P.lib; P.settings.roofSlab = N.settings.roofSlab;
      if (N.steel && !P.steel?.mine) P.steel = N.steel; else if (N.steel) { const o = N.steel, q = P.steel; if (o.slab) q.slab = o.slab; if (o.crank) q.crank = true; q.roofDist ??= q.mine ? q.roof : o.roofDist; if (o.chair && q.chair == null) { q.chair = o.chair; q.chairMine = o.chairMine } } for (const k of ['ceilD', 'ceilT', 'hard']) if (P.settings[k] == null && N.settings[k] != null) P.settings[k] = N.settings[k]; for (const l of N.levels) if (!P.levels.some(q => q.id === l.id)) P.levels.push(l); P.src = { ...src, v: IMPORT_V, o: { ...src.o, levels: R.levels || src.o.levels }, under: B.under, base: rows } });
    await keepDrawing(src.key || pid, file); UNDER = []; if (F.under) needUnder(); closeModal(); syncShow(); renderSide(); fitPlan(); toast('Rebuilt from the drawing.' + (kept ? ' ' + kept + ' thing' + (kept > 1 ? 's' : '') + ' you changed or added ' + (kept > 1 ? 'were' : 'was') + ' kept.' : '') + (lost.length ? ' ' + lost.length + ' opening' + (lost.length > 1 ? 's' : '') + ' had no wall to go on and were removed.' : '')); log('Press Ctrl+Z to go back to how it was before the rebuild.');
  } catch (e) { console.error(e); if (!stop) { $('#mcard').innerHTML = `<h2>Rebuild</h2><p>That did not work: ${esc(e.message || e)}</p><p class="note">Your project has not been changed.</p><button class="b" id="mClose" style="width:100%">Close</button>`; $('#mClose').onclick = closeModal } } }
// offered once when a project was read by an older version
async function offerRebuild() { if (!P.src || P.src.v >= IMPORT_V || P.src.asked === IMPORT_V || !(await keptDrawing(P.src.key || P.id))) return; P.src.asked = IMPORT_V; store.set('ks2:current', JSON.stringify(P)); if ($('#modal').classList.contains('on')) return;
  $('#mcard').innerHTML = `<h2>KEYSTONE reads drawings better</h2><p>${esc(P.name)} was built from a drawing with an older version. Rebuild it from the copy kept on this computer?</p><p class="note">Anything you changed or added yourself is kept, and Ctrl+Z undoes it.</p><div class="g2"><button class="b" id="mClose">Not now</button><button class="b p" id="rbGo">Rebuild</button></div>`; $('#modal').classList.add('on'); $('#mClose').onclick = closeModal; $('#rbGo').onclick = () => rebuildFromDrawing() }

/* ---------------- import a PDF drawing set: build the building from it ---------------- */
let UNDER = []; F.under = true;
let pdfLib = null;
async function pdfjs() { if (!pdfLib) { pdfLib = await import(new URL('./lib/pdf.min.js', import.meta.url).href); pdfLib.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.js', import.meta.url).href } return pdfLib }
const nearType = t => Object.entries(WALL_TYPES).sort((a, b) => Math.abs(a[1].t - t) - Math.abs(b[1].t - t))[0][0];
function drawUnder() {
  if (!F.under || PLOT || F.found || !UNDER.length) return;
  cx.save(); cx.globalAlpha = 0.55;
  for (const u of UNDER) { const lo = [...P.levels].sort((a, b) => a.elev - b.elev), base = lo.findIndex(l => l.id === UNDER.lv); if (lo[base + (u.floor || 0)]?.id !== cur) continue; const [sx, sy] = W2S(u.x, u.y); cx.save(); cx.translate(sx, sy); cx.rotate(u.rot * Math.PI / 180); cx.drawImage(u.img, 0, 0, u.w * cam.s, u.h * cam.s); cx.restore() }
  cx.restore();
}
// a piece of a sheet as faint light lines on a clear background (the plan is dark)
async function underImage(pdf, n, box) {
  const page = await pdf.getPage(n), k = Math.min(3, 2400 / Math.max(box.x1 - box.x0, box.y1 - box.y0)), vp = page.getViewport({ scale: k });
  const c = document.createElement('canvas'); c.width = Math.ceil((box.x1 - box.x0) * k); c.height = Math.ceil((box.y1 - box.y0) * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp, transform: [1, 0, 0, 1, -box.x0 * k, -box.y0 * k] }).promise;
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const a = 255 - (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11); d[i] = 125; d[i + 1] = 160; d[i + 2] = 205; d[i + 3] = a < 40 ? 0 : a }
  g.putImageData(im, 0, 0); return c;
}
function importBar(msg, f) { const p = $('#impP'); if (!p) return; $('#impM').textContent = msg; p.style.width = Math.round(f * 100) + '%' }
async function importPDF(file) {
  $('#mcard').innerHTML = `<h2>Import drawings</h2><p class="note">${esc(file.name)}</p><p id="impM">Opening the drawing set…</p><div style="height:8px;background:#1e293b;border-radius:4px;overflow:hidden"><div id="impP" style="height:100%;width:2%;background:#38bdf8;transition:width .2s"></div></div><p></p><button class="b" id="mClose" style="width:100%">Cancel</button>`;
  $('#modal').classList.add('on'); let stop = false; $('#mClose').onclick = () => { stop = true; closeModal() };
  let pdf, R;
  try {
    file._buf = await file.arrayBuffer(); const lib = await pdfjs(); pdf = await lib.getDocument({ data: new Uint8Array(file._buf.slice(0)) }).promise;
    R = await readSet(pdf, lib.OPS, (m, f) => importBar(m, f));
  } catch (e) { console.error(e); if (!stop) { $('#mcard').innerHTML = `<h2>Import drawings</h2><p>That PDF could not be read: ${esc(e.message || e)}</p><p class="note">Drawings exported from AutoCAD or Revit as PDF work best. Scanned drawings (pictures of paper) have no lines to read.</p><button class="b" id="mClose" style="width:100%">Close</button>`; $('#mClose').onclick = closeModal } return }
  if (stop) return;
  showImport(file, pdf, R);
}
function showImport(file, pdf, R) {
  const detailed = R.plans.filter(s => !s.site && s.buildings?.length), list = [];
  for (const s of R.plans) { const bs = s.buildings || [];
    // the overall plan's small pieces are listed together, as one choice
    if (s.site && detailed.length && bs.length > 1) { const all = { name: 'All walls on this sheet', ratio: bs[0].ratio, walls: bs.flatMap(b => b.walls), len: bs.reduce((t, b) => t + b.len, 0), bbox: bs.reduce((a, b) => ({ x0: Math.min(a.x0, b.bbox.x0), z0: Math.min(a.z0, b.bbox.z0), x1: Math.max(a.x1, b.bbox.x1), z1: Math.max(a.z1, b.bbox.z1) }), { x0: 1e9, z0: 1e9, x1: -1e9, z1: -1e9 }), parts: bs };
      list.push({ s, b: all, on: false }); continue }
    for (const b of bs) list.push({ s, b, on: s.site ? !detailed.length : true }) }
  const L = R.levels || {}, roles = {}; for (const s of R.sheets) roles[s.role] = (roles[s.role] || 0) + 1;
  const RN = { plan: 'floor plans', elevation: 'elevations', section: 'sections', foundation: 'foundation', roof: 'roof', services: 'services', site: 'site', other: 'other sheets' };
  const row = (x, i) => { const o = x.b.walls.flatMap(w => w.openings), d = o.filter(q => q.kind === 'door').length, w = o.length - d;
    return `<label class="f" style="display:flex;gap:8px;align-items:flex-start;text-transform:none"><input type="checkbox" data-i="${i}" ${x.on ? 'checked' : ''} style="width:auto;margin-top:3px"><span><b>${esc(x.b.name)}</b> <span class="note">1:${x.b.ratio}</span><br><span class="note">${x.b.walls.length} walls (${nf(x.b.len, 0)} m), ${d} doors, ${w} windows, ${nf(x.b.bbox.x1 - x.b.bbox.x0, 1)} × ${nf(x.b.bbox.z1 - x.b.bbox.z0, 1)} m${x.b.parts ? ', in ' + x.b.parts.length + ' pieces' : x.s.site || x.s.self ? '' : x.b.floor > 0 ? ', on top of the floor below' : x.b.place ? ', placed on the site plan' : ', put to one side (not found on the site plan)'}</span></span></label>` };
  const groups = R.plans.filter(s => s.buildings?.length).map(s => `<h3 class="mh">Sheet ${s.n}${s.no ? ' (' + esc(s.no) + ')' : ''}: ${esc(s.title || 'Plan')}${s.site ? ' — overall plan' : ''}</h3>` + list.map((x, i) => x.s === s ? row(x, i) : '').join('')).join('');
  const none = !list.length;
  $('#mcard').innerHTML = `<h2>Import drawings</h2><p class="note">${R.sheets.length} sheets read: ${Object.entries(roles).map(([k, n]) => n + ' ' + (RN[k] || k)).join(', ')}.</p>
    ${none ? `<p>No walls could be found on the floor plans. Drawings exported from AutoCAD or Revit as PDF work best; scanned drawings have no lines to read.</p>` : groups}
    ${detailed.length && R.plans.some(s => s.site) ? `<details><summary>Why is the overall plan unticked?</summary><p class="note">The same blocks are drawn in more detail on their own sheets, so those are used, and the overall plan is only used to put each block in its place on the site. Tick it if you want its walls as well.</p></details>` : ''}
    ${none ? '' : `<div class="g2"><label class="f">Wall height (m)<input id="impH" value="${L.height ? r3(L.height) : 3}" inputmode="decimal"></label><label class="f">Floor above ground (m)<input id="impG" value="${L.floor ? r3(L.floor) : 0.15}" inputmode="decimal"></label></div>
    ${L.height || L.floor ? `<details><summary>Where these came from</summary><p class="note">Read from the sections: floor level ${L.floor != null ? r3(L.floor) + ' m' : 'not found'}, top of wall ${L.bos != null ? r3(L.bos) + ' m' : 'not found'}. Change them if the drawings say otherwise.</p></details>` : ''}
    ${(R.areas || []).map((A, i) => `<label class="f" style="display:flex;gap:8px;align-items:flex-start;text-transform:none"><input type="checkbox" data-ar="${i}" checked style="width:auto;margin-top:3px"><span><b>${esc(A.name)}</b><br><span class="note">${nf(A.rect.x1 - A.rect.x0, 1)} × ${nf(A.rect.z1 - A.rect.z0, 1)} m concrete${A.ramps.length ? ' with ' + A.ramps.length + ' ramp' + (A.ramps.length > 1 ? 's' : '') : ''}, and the walkway between it and the blocks</span></span></label>`).join('')}
    ${(R.areas || []).length ? `<details><summary>How the open area's levels are set</summary><p class="note">The open area is put at ground level. The walkway around it is put at the corridor level written on the details. If there isn't one, it is raised by the height its ramps climb (ramp length ÷ 12, the usual slope). Click the paving or a ramp afterwards to change its levels or thickness.</p></details>` : ''}
    ${R.fused?.roof || R.fused?.join ? `<label class="f" style="display:flex;gap:8px;align-items:center;text-transform:none"><input type="checkbox" id="impR" checked style="width:auto">Use the roof from the roof plan</label>` : ''}
    ${R.fused?.report?.length ? `<details open><summary>What the other sheets added</summary><ul class="note" style="margin:6px 0 0;padding-left:18px">${R.fused.report.map(q => `<li>${esc(q.t)}${q.sheets.length ? ' (sheet' + (q.sheets.length > 1 ? 's ' : ' ') + q.sheets.join(', ') + ')' : ''}</li>`).join('')}</ul></details>` : ''}
    <label class="f">Put it in<select id="impTo"><option value="new">A new project</option><option value="here">This storey of this project</option></select></label>
    <label class="f" style="display:flex;gap:8px;align-items:center;text-transform:none"><input type="checkbox" id="impU" style="width:auto">Show the drawings faintly under the walls</label>
    <button class="b p" id="impGo" style="width:100%">Build it</button><p></p>`}<button class="b" id="mClose" style="width:100%">Close</button>`;
  $('#mClose').onclick = closeModal;
  document.querySelectorAll('#mcard [data-i]').forEach(c => c.onchange = () => list[+c.dataset.i].on = c.checked);
  if (none) return;
  $('#impGo').onclick = async () => {
    const chosen = list.filter(x => x.on).flatMap(x => x.b.parts ? x.b.parts.map(b => ({ s: x.s, b })) : [x]); if (!chosen.length) return toast('Tick at least one building');
    const H = parseFloat($('#impH').value), G = parseFloat($('#impG').value); if (!(H >= 1.5 && H <= 20)) return toast('Please enter a sensible wall height'); if (!(G >= 0 && G <= 5)) return toast('Please enter a sensible floor height above ground');
    const btn = $('#impGo'); btn.disabled = true; btn.textContent = 'Building…';
    const areas = (R.areas || []).filter((_, i) => document.querySelector(`#mcard [data-ar="${i}"]`)?.checked);
    try { await buildFromImport(file, pdf, chosen, { H, G, levels: R.levels, areas, noAreas: (R.areas || []).filter(a => !areas.includes(a)).map(a => a.name), fused: R.fused, roof: $('#impR') ? $('#impR').checked : false, to: $('#impTo').value, under: $('#impU').checked }) } catch (e) { console.error(e); toast('Could not build it: ' + (e.message || e)); btn.disabled = false; btn.textContent = 'Build it'; return }
    closeModal();
  };
}
// walls wholly under a beam stop at its underside, so the concrete and the blockwork aren't both counted
function trimUnderBeams(lv, H) { const bs = P.pave.filter(a => a.lv === lv && a.kind === 'beam' && !a.ground);
  for (const w of P.walls) { if (w.lv !== lv || w.h) continue; const L = wallLen(w); if (L < 0.1) continue; const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, iv = []; let low = 0;
    for (const b of bs) { const [p, q] = b.pts, bl = D(q[0] - p[0], q[1] - p[1]); if (bl < 0.1 || Math.abs((q[0] - p[0]) / bl * uy - (q[1] - p[1]) / bl * ux) > 0.02) continue; if (Math.abs(-(p[0] - w.x1) * uy + (p[1] - w.y1) * ux) > b.w / 2 + 0.12) continue; const s = (p[0] - w.x1) * ux + (p[1] - w.y1) * uy, e = (q[0] - w.x1) * ux + (q[1] - w.y1) * uy; iv.push([Math.max(0, Math.min(s, e) - 0.25), Math.min(L, Math.max(s, e) + 0.25), b.d - b.over]) }
    iv.sort((a, b) => a[0] - b[0]); let c = 0, e = 0, drop = 9; for (const [a, b, d] of iv) if (b > e) { c += b - Math.max(a, e); e = b; drop = Math.min(drop, d) } if (c > 0.97 * L && drop < 1) w.h = r3(H - drop) } }
// the storeys a drawing set needs: the one it goes on, and one above it for every upper floor plan
function floorsFor(B, lv, o) { const top = Math.max(0, ...B.walls.map(w => w.floor || 0)), out = [lv], L = o.levels || {}, l0 = level(P, lv), sT = P.settings.slabT || 0.15; for (let f = 1; f <= top; f++) { const below = level(P, out[f - 1]), z = L.floors?.[f] != null ? l0.elev + L.floors[f] : below.elev + below.height + sT; let l = P.levels.find(q => Math.abs(q.elev - z) < 0.6 && q.id !== below.id && q.elev > below.elev); if (!l) { const next = L.floors?.[f + 1]; l = { id: uid('L'), name: L.names?.[f] || ['', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'][f] || 'Floor ' + f, elev: r3(z), height: r3(next != null ? next - L.floors[f] - sT : f === top && L.topHeight > 1.8 ? L.topHeight : o.H) }; P.levels.push(l) } out.push(l.id) } return out }
function fillFrom(B, lv, o, from) {
  const name = String(from || '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
  const ids = {}, lvs = floorsFor(B, lv, o), at = q => lvs[q.floor || 0] || lv, clean = ({ floor, ...q }) => q;
  for (const w of B.walls) { const ty = w.t < 0.16 ? 'b100' : nearType(w.t), id = uid('W'); ids[w.id] = id; P.walls.push({ id, lv: at(w), x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, type: ty, t: w.t, ...(w.hh ? { h: w.hh } : {}), ...(w.foot != null ? { foot: w.foot } : {}) }) }
  for (const q of B.openings) if (ids[q.wall]) P.openings.push({ ...q, id: uid('O'), wall: ids[q.wall] });
  P.fix ||= []; for (const q of B.fix || []) { const { floor, ...z } = q; P.fix.push({ id: uid('F'), lv: at(q), ...z, w: r3(z.w), d: r3(z.d) }) }
  for (const c of B.columns || []) P.columns.push({ id: uid('C'), lv: at(c), x: c.x, y: c.y, s: c.s, ...(c.own ? { foot: 'own' } : {}), ...(c.sh ? { sh: c.sh, ...(c.pw ? { pw: c.pw } : {}), ...(c.pd ? { pd: c.pd } : {}) } : {}) });
  const pv = q => P.pave.push({ id: uid('A'), lv, ...q }), sT = B.roof?.t || 0.15;
  if (o.roof) for (const b of B.beams || []) pv({ kind: 'beam', name: b.mark, pts: [b.p.map(r3), b.q.map(r3)], w: b.w, d: b.d, top: r3(o.H + sT), over: sT });
  for (const g of B.gbeams || []) pv({ kind: 'beam', ground: true, name: 'Ground beam', pts: [g.p.map(r3), g.q.map(r3)], w: g.w, d: g.d, top: r3(-o.G - (B.found?.depth ?? 0.9) + g.d) });
  for (const r of B.ramps || []) pv({ kind: 'ramp', name: r.entrance ? 'Entrance ramp' : 'Ramp', pts: r.pts, w: r.w, low: -o.G, high: r.entrance ? 0 : r3(-o.G + Math.min(B.corridor ?? o.G, o.G)), t: 0.15 });
  if (B.join) { const J = B.join; for (const a of J.pave) { const { floor, ...q } = a; if (q.kind === 'roof' && !o.roof || q.kind === 'beam' && !o.roof) continue; pv({ lv: lvs[floor || 0] || lv, ...q }) } if (o.roof) P.settings.roofSlab = false; (J.grade || []).forEach((g, f) => { const l = level(P, lvs[f]); if (g && l) l.grade = g }); if (J.land) P.terrain = J.land }
  const RL = B.railing ? { h: B.railing.h, bars: B.railing.n } : { h: 0.9 };
  for (const q of B.erails || []) pv({ kind: 'rail', name: 'Entrance handrail', pts: q, base: 0, ...RL });
  if (o.roof) trimUnderBeams(lv, o.H);
  learnLib(B, o.fused, name);
  if (B.roof && o.roof) { pv({ kind: 'roof', name: 'Roof slab', pts: B.roof.pts, hole: B.roof.hole || undefined, ...(B.roof.falls ? { falls: B.roof.falls } : {}), base: o.H, t: B.roof.t || 0.15, up: B.roof.up || 0 }); P.settings.roofSlab = false }
  if (B.steel) P.steel = JSON.parse(JSON.stringify(B.steel));
  if (B.ceiling && o.roof) { P.settings.ceilD = B.ceiling.d; P.settings.ceilT = B.ceiling.t }
  for (const f of B.foyers || []) pv({ kind: 'paving', name: f.name.charAt(0) + f.name.slice(1).toLowerCase(), pts: [[f.x0, f.z0], [f.x1, f.z0], [f.x1, f.z1], [f.x0, f.z1]].map(p => p.map(r3)), top: 0, t: P.settings.slabT || 0.15 });
  for (const A of B.areas || []) { const low = -o.G, rise = Math.min(B.corridor ?? A.rise, o.G), high = r3(low + rise);
    for (const q of A.rails || []) pv({ kind: 'rail', name: 'Handrail', pts: q, base: high, ...RL });
    P.pave.push({ id: uid('A'), lv, kind: 'paving', name: A.name.charAt(0) + A.name.slice(1).toLowerCase(), pts: A.pts, top: r3(low), t: A.t });
    if (A.walk) P.pave.push({ id: uid('A'), lv, kind: 'paving', name: 'Walkway', pts: A.walk.pts, hole: A.walk.hole, top: high, t: A.t });
    for (const q of A.strips || []) pv({ kind: 'paving', name: 'Covered way', pts: q, top: high, t: A.t });
    for (const r of A.ramps) P.pave.push({ id: uid('A'), lv, kind: 'ramp', pts: r.pts, w: r.w, low: r3(low), high, t: A.t }) }
  if (B.labels.some(l => l.room) && !P.layers.some(l => l.id === 'rooms')) P.layers.push({ id: 'rooms', name: 'Room names', color: '#cbd5e1', on: true, lock: false });
  for (const l of B.labels) P.draft.push({ id: uid('D'), lv: at(l), layer: l.room ? 'rooms' : 'anno', k: 'text', x: l.x, y: l.y, s: l.s, h: l.h || 0.6, rot: 0 });
  for (const c of B.cuts || []) { const a = c.vert ? [c.v, c.a] : [c.a, c.v], b = c.vert ? [c.v, c.b] : [c.b, c.v], fw = (b[0] - a[0]) * -c.look[1] + (b[1] - a[1]) * c.look[0] > 0; P.sections.push({ id: uid('S'), name: c.name, a: (fw ? a : b).map(r3), b: (fw ? b : a).map(r3), look: c.look, far: 12, sheet: c.from || c.sheet }) }
}
async function buildFromImport(file, pdf, chosen, o) {
  const B = toProject(chosen, { areas: o.areas, fused: o.fused }), F0 = B.found || {}, FS = { ...(F0.fw ? { fw: F0.fw } : {}), ...(F0.fd ? { fd: F0.fd, ...(F0.pd ? { pd: F0.pd } : {}) } : {}), ...(F0.pw ? { pw: F0.pw } : {}), ...(F0.depth ? { depth: F0.depth } : {}) }, name = file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
  if (o.to === 'new') { cloudSave(); P = norm(newProject(name || 'Imported drawings')); cur = P.levels[0].id; F.view = null; F.found = false; F.lit = false; S = []; undoS = []; redoS = []; fitted = false;
    if (B.found?.hard) P.settings.hard = B.found.hard; P.levels[0].height = o.H; P.found = { ...(P.found || {}), ...FS, gl: -o.G }; fillFrom(B, cur, o, file.name); P.updated = Date.now(); changed() }
  else edit('Drawings imported.', () => { const lv = level(P, cur); lv.height = o.H; P.found = { ...(P.found || {}), ...FS, gl: -o.G }; fillFrom(B, cur, o, file.name) });
  // keep the drawing and how it was read, so it never has to be chosen again
  if (o.to === 'new') { const { H, G, roof, levels } = o; P.src = { v: IMPORT_V, file: file.name, key: P.id, lv: cur, chosen: chosen.map(x => x.s.n + '|' + x.b.name), o: { H, G, roof, levels, noAreas: o.noAreas || [] }, under: B.under, base: baseOf(P) }; if (!await keepDrawing(P.id, file)) toast('The drawing could not be kept on this device, so it will have to be chosen again for a rebuild'); P.defaults.show = { dims: false, beams: false, under: !!o.under }; store.set('ks2:current', JSON.stringify(P)); cloudSave() }
  UNDER = []; if (o.under) await loadUnder(pdf, B.under, cur, P.id); syncShow(); renderSide();
  fitPlan(); renderProps();
  const n = B.openings.filter(q => q.kind === 'door').length, nr = (B.areas || []).reduce((t, A) => t + A.ramps.length, 0);
  toast(chosen.length + ' building' + (chosen.length > 1 ? 's' : '') + ' built: ' + B.walls.length + ' walls, ' + n + ' doors, ' + (B.openings.length - n) + ' windows' + (B.columns?.length ? ', ' + B.columns.length + ' columns' : '') + ((B.areas || []).length ? ', ' + B.areas.length + ' open area' + (nr ? ' with ' + nr + ' ramps' : '') : ''));
  log('Built from ' + file.name + '. Check the walls against the faint drawing underneath and fix anything it missed with the drawing tools.');
}
document.querySelectorAll('[data-act=imp]').forEach(b => b.onclick = () => $('#fPdf').click());
$('#fPdf').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) { F.again = null; return } if (F.again && F.again === P.id) { F.again = null; f.arrayBuffer().then(b => rebuildWith({ name: f.name, _buf: b, arrayBuffer: async () => b.slice(0) })) } else importPDF(f) };

/* ---------------- start ---------------- */

/* ---------------- start ---------------- */
window.KS2 = { setView, look3: (a, b) => { camera.position.set(...a); ctl.target.set(...b); draw3(4) }, get walk() { return walk }, startWalk, startTour, endWalk, paintHit, brush, get F() { return F }, rebuild: () => rebuildFromDrawing(), get mem() { return R && { ...R.info.memory, prog: R.info.programs.length, lost: R.getContext().isContextLost() } }, get P() { return P }, get g3() { return { ground: ground.visible, n: grp.children.length } }, get S() { return S }, set S(v) { S = v; afterSelect() }, toScreen: (x, y) => { const r = cv.getBoundingClientRect(), [a, b] = W2S(x, y); return [a + r.left, b + r.top] }, writeIFC: () => writeIFC(P), command, setTool, quantities: () => quantities(P), fitPlan };
$('#pname').value = P.name; renderSide(); renderProps(); setTool('select'); requestAnimationFrame(() => { sizePlan(); fitPlan(); size3(); build3D() });
syncShow(); setTimeout(offerRebuild, 1200);
