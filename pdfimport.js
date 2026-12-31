// KEYSTONE BIM — turn a set of PDF drawings into a building.
// Reads every sheet's title, finds the floor plans, works out each one's real scale from its own dimensions,
// finds the walls (heavy lines), windows (light lines in line with walls), doors and other openings, splits a
// sheet into buildings, and places each building on the site by matching its room names with the overall plan.
import { extract, weights, autoWeight, detect, findScale, readLevels } from './trace.js';

const PT = 0.0254 / 72;
const ROLE = t => /FOUNDATION/i.test(t) ? 'foundation' : /ROOF/i.test(t) ? 'roof' : /ELEVATION/i.test(t) && !/PLAN/i.test(t.replace(/ELEVATION PLAN/i, '')) ? 'elevation' : /SECTION/i.test(t) && !/PLAN/i.test(t) ? 'section' : /ELECTRICAL|PLUMBING|DRAINAGE|LIGHTING|POWER/i.test(t) ? 'services' : /SITE/i.test(t) ? 'site' : /PLAN/i.test(t) ? 'plan' : 'other';

export async function readSet(pdf, OPS, progress = () => { }) {
  const sheets = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    progress('Reading sheet ' + n + ' of ' + pdf.numPages, n / pdf.numPages * 0.35);
    const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
    const items = tc.items.filter(i => i.str.trim()).map(i => { const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]); return { s: i.str.trim(), x, y, h: Math.hypot(i.transform[2], i.transform[3]), w: i.width || 0, rot: Math.abs(i.transform[1]) > Math.abs(i.transform[0]) } });
    const lab = items.find(i => /^sheet\s*title:?$/i.test(i.s));
    let title = lab ? items.filter(i => Math.abs(i.x - lab.x) < 40 && i.y > lab.y + 5 && i.y < lab.y + 60).sort((a, b) => a.y - b.y).map(i => i.s).join(' ') : '';
    if (!title) { const big = items.filter(i => /PLAN|ELEVATION|SECTION|DETAIL|SCHEDULE/i.test(i.s) && i.s.length < 50).sort((a, b) => b.h - a.h)[0]; title = big ? big.s : '' }
    title = title.replace(/\s+/g, ' ').trim();
    const no = (items.find(i => /^[AS]-?\d{2,3}$/.test(i.s) && i.x > vp.width * 0.8) || {}).s || '';
    sheets.push({ n, title, no, role: ROLE(title), items, vp, lab });
  }
  const plans = sheets.filter(s => s.role === 'plan');
  let k = 0;
  for (const s of plans) { progress('Finding walls on sheet ' + s.n + (s.title ? ' (' + s.title + ')' : ''), 0.35 + 0.55 * (k++ / Math.max(1, plans.length))); Object.assign(s, await analyse(await pdf.getPage(s.n), s, OPS)) }
  progress('Reading levels from the sections', 0.92);
  let levels = null; try { levels = await readLevels(pdf) } catch (e) { /* none */ }
  place(plans);
  return { sheets, plans, levels };
}

async function analyse(page, s, OPS) {
  const W = s.vp.width, H = s.vp.height, raw = await extract(page, OPS);
  const box = { x0: 0, y0: 0, x1: W, y1: H };
  if (s.lab && s.lab.x > W * 0.7) box.x1 = s.lab.x - 15; else if (s.lab && s.lab.y > H * 0.7) box.y1 = s.lab.y - 15;
  const data = { segs: raw.segs.filter(g => Math.hypot(g.x1 - g.x0, g.y1 - g.y0) < Math.max(W, H) * 0.45), arcs: raw.arcs };
  const sc = await findScale(page, data, box);
  const printed = (s.items.map(i => i.s.match(/^1\s?:\s?(\d{2,4})$/)).find(Boolean) || [])[1];
  const ratio = sc?.ratio || (printed ? +printed : null);
  if (!ratio) return { ratio: null, groups: [], box, why: 'no scale found' };
  const mpu = ratio * PT;
  let buildings = scan(s, data, box, mpu);
  // each drawing on a sheet can have its own scale (viewports at different sizes): check every building against its own dimensions
  const out = [];
  for (const b of buildings) {
    const own = await findScale(page, data, b.sheetBox);
    if (own && Math.abs(own.ratio / ratio - 1) > 0.08) {
      // read at the sheet's scale but drawn at its own: resize everything it found
      const k = own.ratio / ratio;
      for (const w of b.walls) { w.x1 *= k; w.y1 *= k; w.x2 *= k; w.y2 *= k; w.t = Math.max(0.1, Math.min(0.35, w.t * k)); for (const o of w.openings) { o.off *= k; o.w *= k } }
      for (const l of b.labels) { l.x *= k; l.z *= k }
      b.bbox = { x0: b.bbox.x0 * k, z0: b.bbox.z0 * k, x1: b.bbox.x1 * k, z1: b.bbox.z1 * k }; b.len *= k; b.mpu = own.ratio * PT;
      b.ratio = own.ratio; b.scaleFrom = 'its own dimensions (' + own.agree + ' of ' + own.of + ' agree)'; out.push(b); continue;
    }
    b.ratio = ratio; out.push(b);
  }
  buildings = out;
  // same name twice on one sheet (e.g. two pieces of one block): number them
  const seen = {}; for (const b of buildings) { seen[b.name] = (seen[b.name] || 0) + 1; if (seen[b.name] > 1) b.name += ' (' + seen[b.name] + ')' }
  const ox = box.x0, oy = box.y0, wallW = autoWeight(weights(data, box, mpu));
  return { ratio, scaleFrom: sc ? 'dimensions (' + sc.agree + ' of ' + sc.of + ' agree)' : 'printed scale', mpu, wallW, box, buildings, origin: { x: ox, y: oy } };
}

function scan(s, data, box, mpu, minLen = 12) {
  const ws = weights(data, box, mpu);
  const ox = box.x0, oy = box.y0, toM = (x, y) => ({ x: (x - ox) * mpu, z: (y - oy) * mpu });
  // every line weight that pairs up at wall thickness; on each wall line the heaviest pieces are wall, lighter ones in line are glazing
  const all = [], allOpen = [];
  for (const g of ws) { if (g.len < 4) continue; const thin = g.w < 0.4, r = detect(data, box, mpu, { weight: g.w, weightTol: 0.02, tMin: 0.05 });
    // thin lines pair up in hatching and furniture too, so only long thin runs count (window bands drawn thin)
    for (const x of r.walls) { if (thin && (x.col || Math.hypot(x.x1 - x.x0, x.z1 - x.z0) < 1.5)) continue; all.push({ ...x, lw: g.w, thin }) }
    if (!thin) for (const o of r.openings) allOpen.push(o) }
  // opening tags (D1, W3 …) in metres
  const tags = s.items.filter(i => /^[A-Z]?[DW]\d{1,2}[A-Z]?$/.test(i.s)).map(i => ({ k: i.s.replace(/^[A-Z](?=[DW])/, '')[0], ...toM(i.x + i.w / 2, i.y - i.h / 2) }));
  const labels = s.items.filter(i => i.h >= 8 && /[A-Z]{3,}/.test(i.s) && i.s.length <= 30 && !/PLAN|SCALE|SLAB|CONCRETE|FINISH|MESH|COLOR|CLIENT|NOTE|SEE |DETAIL|SECTION/i.test(i.s) && i.x < box.x1).map(i => ({ s: i.s.toUpperCase(), ...toM(i.x, i.y) }));
  const pieces = all.map(w => ({ ...line(w), kind: w.col ? 'pier' : 'wall' }));
  const opens = allOpen.map(o => ({ ...line(o), kind: o.kind }));
  const buildings = groupPieces(pieces).map(ps => assemble(ps, opens, tags)).filter(b => b.walls.length >= (minLen ? 4 : 1) && b.len >= minLen);
  // name each building: a big BLOCK label inside, else a PLAN title just below it, else the sheet title
  for (const b of buildings) {
    const inside = s.items.filter(i => /^BLOCK\s+[A-Z0-9]+$/i.test(i.s)).map(i => ({ i, ...toM(i.x, i.y) })).filter(p => p.x >= b.bbox.x0 && p.x <= b.bbox.x1 && p.z >= b.bbox.z0 && p.z <= b.bbox.z1).sort((a, c) => c.i.h - a.i.h)[0];
    const below = s.items.filter(i => /PLAN/i.test(i.s) && i.x < box.x1).map(i => ({ i, ...toM(i.x, i.y) })).filter(p => p.z > b.bbox.z1 - 0.3 && p.z < b.bbox.z1 + 160 * mpu && p.x + p.i.w * mpu > b.bbox.x0 - 2 && p.x < b.bbox.x1 + 2).sort((a, c) => a.z - c.z)[0];
    b.name = inside ? inside.i.s.toUpperCase() : below ? below.i.s.toUpperCase().replace(/\s*FLOOR PLAN$|\s*PLAN$/, '').trim() : s.title.replace(/\s*FLOOR PLAN$|\s*PLAN$/i, '').trim() || 'Building';
    b.labels = labels.filter(l => l.x >= b.bbox.x0 - 1 && l.x <= b.bbox.x1 + 1 && l.z >= b.bbox.z0 - 1 && l.z <= b.bbox.z1 + 1);
    b.mpu = mpu; b.origin = { x: ox, y: oy };
    b.sheetBox = { x0: ox + (b.bbox.x0 - 1) / mpu, y0: oy + (b.bbox.z0 - 1) / mpu, x1: ox + (b.bbox.x1 + 1) / mpu, y1: oy + (b.bbox.z1 + 1) / mpu };
  }
  return buildings;
}

// a piece in line form: direction (deg), offset across (v), from a to b along it
function line(p) {
  let th = Math.atan2(p.z1 - p.z0, p.x1 - p.x0); if (th < 0) th += Math.PI; if (th >= Math.PI - 1e-6) th -= Math.PI;
  const deg = Math.round(th * 180 / Math.PI) % 180, t2 = deg * Math.PI / 180, c = Math.cos(t2), s = Math.sin(t2);
  const u0 = p.x0 * c + p.z0 * s, u1 = p.x1 * c + p.z1 * s;
  return { ...p, deg, v: (-p.x0 * s + p.z0 * c - p.x1 * s + p.z1 * c) / 2, a: Math.min(u0, u1), b: Math.max(u0, u1) };
}
const pt = (deg, u, v) => { const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return { x: u * c - v * s, z: u * s + v * c } };

// pieces within 1.2 m of each other belong to the same building
function groupPieces(ps) {
  const par = ps.map((_, i) => i), f = i => par[i] === i ? i : (par[i] = f(par[i])), cell = 3, grid = new Map();
  const ends = p => { const A = pt(p.deg, p.a, p.v), B = pt(p.deg, p.b, p.v); return [A, B] };
  ps.forEach((p, i) => { const [A, B] = ends(p); p._A = A; p._B = B; for (let a = Math.floor(Math.min(A.x, B.x) / cell); a <= Math.floor(Math.max(A.x, B.x) / cell); a++) for (let b = Math.floor(Math.min(A.z, B.z) / cell); b <= Math.floor(Math.max(A.z, B.z) / cell); b++) { const k = a + ',' + b; (grid.get(k) || grid.set(k, []).get(k)).push(i) } });
  const sd = (P, p) => { const dx = p._B.x - p._A.x, dz = p._B.z - p._A.z, L2 = dx * dx + dz * dz; let t = L2 ? ((P.x - p._A.x) * dx + (P.z - p._A.z) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(P.x - p._A.x - dx * t, P.z - p._A.z - dz * t) };
  const near = (p, q) => Math.min(sd(p._A, q), sd(p._B, q), sd(q._A, p), sd(q._B, p)) < 1.2;
  for (const [k, list] of grid) { const [a, b] = k.split(',').map(Number), cand = new Set(); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get((a + i) + ',' + (b + j)) || []) cand.add(q); for (const i of list) for (const j of cand) if (j > i && f(i) !== f(j) && near(ps[i], ps[j])) par[f(i)] = f(j) }
  const G = {}; ps.forEach((p, i) => (G[f(i)] ||= []).push(p)); return Object.values(G);
}

// join the pieces on each wall line into whole walls with their doors and windows
function assemble(ps, opens, tags) {
  const lines = []; // cluster by direction and offset
  for (const p of [...ps].sort((a, b) => a.deg - b.deg || a.v - b.v)) { const L = lines.find(l => l.deg === p.deg && Math.abs(l.v - p.v) < 0.13); if (L) L.ps.push(p); else lines.push({ deg: p.deg, v: p.v, ps: [p] }) }
  const tagAt = (P, r = 1.6) => { let best = null, bd = r; for (const t of tags) { const d = Math.hypot(t.x - P.x, t.z - P.z); if (d < bd) { bd = d; best = t } } return best };
  const walls = [];
  for (const L of lines) {
    const maxW = Math.max(...L.ps.map(p => p.lw || 0)); for (const p of L.ps) if (p.kind === 'wall' && (p.lw || 0) < maxW - 0.1) p.kind = 'glass';
    if (L.ps.every(p => p.thin)) { if (!L.ps.some(p => tagAt(pt(L.deg, (p.a + p.b) / 2, L.v), 2.5)?.k === 'W')) continue; for (const p of L.ps) p.kind = 'glass' }
    const wallPs = L.ps.filter(p => p.kind !== 'glass'); if (!wallPs.length) { const anyW = L.ps.some(p => tagAt(pt(L.deg, (p.a + p.b) / 2, L.v), 1.3)?.k === 'W'); if (!anyW) continue }
    const v = (wallPs.length ? wallPs : L.ps).reduce((s, p) => s + p.v * (p.b - p.a), 0) / (wallPs.length ? wallPs : L.ps).reduce((s, p) => s + (p.b - p.a), 0);
    const tl = {}; for (const p of wallPs) { const k = Math.round(p.t * 100); tl[k] = (tl[k] || 0) + (p.b - p.a) } const tk = Object.entries(tl).sort((a, b) => b[1] - a[1])[0]; const t = tk ? +tk[0] / 100 : 0.15;
    const lo = opens.filter(o => o.deg === L.deg && Math.abs(o.v - L.v) < 0.2);
    const iv = L.ps.map(p => ({ a: p.a, b: p.b, glass: p.kind === 'glass' })).sort((a, b) => a.a - b.a);
    // chains: keep joining while the gap is small or is a recognised opening
    let ch = null; const chains = [];
    for (const x of iv) {
      if (ch && (x.a - ch.b <= 0.7 || lo.some(o => o.a <= ch.b + 0.15 && o.b >= x.a - 0.15) || (x.a - ch.b <= 3.2 && tagAt(pt(L.deg, (ch.b + x.a) / 2, v), 1.4)))) { ch.b = Math.max(ch.b, x.b); ch.iv.push(x) }
      else { ch = { a: x.a, b: x.b, iv: [x] }; chains.push(ch) }
    }
    for (const c of chains) {
      // window runs hanging past the last solid piece are leader or extension lines unless a window tag sits beside them
      const sol = c.iv.filter(x => !x.glass);
      if (sol.length) { const sa = Math.min(...sol.map(x => x.a)), sb = Math.max(...sol.map(x => x.b));
        c.iv = c.iv.filter(x => !x.glass || (x.b > sa + 0.05 && x.a < sb - 0.05) || tagAt(pt(L.deg, (x.a + x.b) / 2, v), 1.5)?.k === 'W');
        c.a = Math.min(...c.iv.map(x => x.a)); c.b = Math.max(...c.iv.map(x => x.b)) }
      if (c.b - c.a < 0.6) continue;
      if (!c.iv.some(x => !x.glass) && !c.iv.some(x => tagAt(pt(L.deg, (x.a + x.b) / 2, v), 1.3))) continue;
      const ops = [];
      // windows: glazing runs (mullion breaks under 0.3 m joined)
      const gl = c.iv.filter(x => x.glass).sort((a, b) => a.a - b.a), gm = [];
      for (const g of gl) { const l = gm[gm.length - 1]; if (l && g.a - l.b < 0.3) l.b = Math.max(l.b, g.b); else gm.push({ a: g.a, b: g.b }) }
      for (const g of gm) if (g.b - g.a >= 0.4) ops.push({ kind: 'window', a: g.a, b: g.b, src: 'glazing' });
      // gaps between pieces: doors and windows
      const solid = c.iv.slice().sort((a, b) => a.a - b.a); let reach = solid[0].b;
      for (let i = 1; i < solid.length; i++) { const x = solid[i]; if (x.a - reach >= 0.55 && !ops.some(o => o.a < x.a && o.b > reach)) { const P = pt(L.deg, (reach + x.a) / 2, v), tg = tagAt(P), d = lo.find(o => o.a <= reach + 0.15 && o.b >= x.a - 0.15); ops.push({ kind: tg ? (tg.k === 'D' ? 'door' : 'window') : d ? d.kind : (x.a - reach <= 1.3 ? 'door' : 'window'), a: reach, b: x.a, src: tg ? 'tag' : 'gap' }) } reach = Math.max(reach, x.b) }
      const A = pt(L.deg, c.a, v), B = pt(L.deg, c.b, v);
      walls.push({ x1: A.x, y1: A.z, x2: B.x, y2: B.z, t: Math.max(0.1, Math.min(0.35, t)), openings: ops.map(o => ({ kind: o.kind, off: (o.a + o.b) / 2 - c.a, w: o.b - o.a, src: o.src })), deg: L.deg });
    }
  }
  heal(walls);
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, len = 0; for (const w of walls) { x0 = Math.min(x0, w.x1, w.x2); x1 = Math.max(x1, w.x1, w.x2); z0 = Math.min(z0, w.y1, w.y2); z1 = Math.max(z1, w.y1, w.y2); len += Math.hypot(w.x2 - w.x1, w.y2 - w.y1) }
  return { walls, bbox: { x0, z0, x1, z1 }, len };
}

// bring wall ends that stop short of (or run past) a crossing wall onto that wall's centre line
function heal(ws) {
  for (const w of ws) for (const e of [1, 2]) {
    const ex = w['x' + e], ey = w['y' + e], ox = w['x' + (3 - e)], oy = w['y' + (3 - e)], L = Math.hypot(ex - ox, ey - oy); if (L < 1e-6) continue; const ux = (ex - ox) / L, uy = (ey - oy) / L;
    let best = null, bd = Infinity;
    for (const o of ws) { if (o === w) continue; const vx = o.x2 - o.x1, vy = o.y2 - o.y1, M = Math.hypot(vx, vy); if (M < 1e-6) continue; const wx = vx / M, wy = vy / M; const den = ux * wy - uy * wx; if (Math.abs(den) < 0.34) continue;
      const s = ((o.x1 - ox) * wy - (o.y1 - oy) * wx) / den, tt = ((o.x1 - ox) * uy - (o.y1 - oy) * ux) / den; // s along w from its other end, tt along o
      const lim = Math.max(w.t, o.t) / 2 + 0.25; if (Math.abs(s - L) > lim || tt < -o.t || tt > M + o.t) continue;
      const d = Math.abs(s - L); if (d < bd) { bd = d; best = { x: ox + ux * s, y: oy + uy * s, s } } }
    if (best) { const shift = best.s - L; if (e === 1) for (const op of w.openings) op.off += shift; w['x' + e] = best.x; w['y' + e] = best.y }
  }
}

// place each building on the site: match its room names with the same names on an overall plan (any plan sheet
// that holds rooms from several buildings), trying the four right-angle turns
function place(plans) {
  const all = plans.flatMap(s => (s.buildings || []).map(b => ({ s, b })));
  const uniq = arr => { const c = {}; for (const l of arr) c[l.s] = (c[l.s] || 0) + 1; return arr.filter(l => c[l.s] === 1) };
  // the overall plan: the sheet whose own room names turn up in buildings on the most other sheets
  let site = null, best = 0;
  for (const s of plans) { if (!s.mpu) continue; const names = new Set(uniq(s.items.filter(i => i.h >= 8).map(i => ({ s: i.s.toUpperCase() }))).map(l => l.s)); const sh = new Set();
    for (const o of all) if (o.s !== s && uniq(o.b.labels).filter(l => names.has(l.s)).length >= 2) sh.add(o.s.n);
    const score = sh.size * 10 + (/PROPOSED|SITE|OVERALL|LAYOUT|GENERAL/i.test(s.title) ? 5 : 0); if (sh.size && score > best) { best = score; site = s } }
  for (const s of plans) for (const b of s.buildings || []) b.place = null;
  if (!site || best < 1) return;
  const siteL = uniq(site.items.filter(i => i.h >= 8).map(i => ({ s: i.s.toUpperCase(), x: (i.x - site.origin.x) * site.mpu, z: (i.y - site.origin.y) * site.mpu })));
  site.site = true;
  for (const { s, b } of all) {
    if (s === site) { b.place = { rot: 0, dx: 0, dz: 0, by: 'its own sheet' }; continue }
    const mine = uniq(b.labels), pairs = []; for (const l of mine) { const m = siteL.find(q => q.s === l.s); if (m) pairs.push([l, m]) }
    if (pairs.length < 2) continue;
    let bestT = null;
    for (const r of [0, 90, 180, 270]) { const c = Math.round(Math.cos(r * Math.PI / 180)), sn = Math.round(Math.sin(r * Math.PI / 180)), R = p => ({ x: p.x * c - p.z * sn, z: p.x * sn + p.z * c });
      let dx = 0, dz = 0; for (const [l, m] of pairs) { const q = R(l); dx += m.x - q.x; dz += m.z - q.z } dx /= pairs.length; dz /= pairs.length;
      let e = 0; for (const [l, m] of pairs) { const q = R(l); e += (q.x + dx - m.x) ** 2 + (q.z + dz - m.z) ** 2 } e = Math.sqrt(e / pairs.length);
      if (!bestT || e < bestT.e) bestT = { rot: r, dx, dz, e, n: pairs.length } }
    // with three or more names, also let the fit settle the size (a block's own dimensions can mislead)
    if (bestT && pairs.length >= 3) {
      const c = Math.round(Math.cos(bestT.rot * Math.PI / 180)), sn = Math.round(Math.sin(bestT.rot * Math.PI / 180)), R = p => ({ x: p.x * c - p.z * sn, z: p.x * sn + p.z * c });
      const q = pairs.map(([l, m]) => [R(l), m]), cl = q.reduce((a, [l]) => ({ x: a.x + l.x / q.length, z: a.z + l.z / q.length }), { x: 0, z: 0 }), cm = q.reduce((a, [, m]) => ({ x: a.x + m.x / q.length, z: a.z + m.z / q.length }), { x: 0, z: 0 });
      let num = 0, den = 0; for (const [l, m] of q) { num += (l.x - cl.x) * (m.x - cm.x) + (l.z - cl.z) * (m.z - cm.z); den += (l.x - cl.x) ** 2 + (l.z - cl.z) ** 2 }
      const k = den > 0 ? num / den : 1;
      if (k > 0.5 && k < 2 && Math.abs(k - 1) > 0.03) {
        let e = 0; for (const [l, m] of q) e += ((l.x - cl.x) * k + cm.x - m.x) ** 2 + ((l.z - cl.z) * k + cm.z - m.z) ** 2; e = Math.sqrt(e / q.length);
        if (e < bestT.e * 0.6) {
          for (const w of b.walls) { w.x1 *= k; w.y1 *= k; w.x2 *= k; w.y2 *= k; w.t = Math.max(0.1, Math.min(0.35, w.t * k)); for (const o of w.openings) { o.off *= k; o.w *= k } }
          for (const l of b.labels) { l.x *= k; l.z *= k }
          b.bbox = { x0: b.bbox.x0 * k, z0: b.bbox.z0 * k, x1: b.bbox.x1 * k, z1: b.bbox.z1 * k }; b.len *= k; b.mpu *= k; b.ratio = Math.round(b.ratio * k); b.scaleFrom = 'matching the overall plan';
          bestT.dx = cm.x - cl.x * k; bestT.dz = cm.z - cl.z * k; bestT.e = e;
        }
      }
    }
    if (bestT && bestT.e < 2) b.place = { ...bestT, by: site.title || 'sheet ' + site.n };
  }
}

// convert the chosen buildings into studio walls and openings (plan metres, y down), laid out on the site
export function toProject(chosen, opts = {}) {
  const out = { walls: [], openings: [], labels: [], under: [] }; let rowX = 0, rowZ = null;
  const placed = chosen.filter(c => c.b.place), loose = chosen.filter(c => !c.b.place);
  let maxZ = -Infinity; for (const { b } of placed) { const T = xf(b.place); for (const p of [[b.bbox.x0, b.bbox.z0], [b.bbox.x1, b.bbox.z1]]) maxZ = Math.max(maxZ, T(p[0], p[1]).z) }
  rowZ = isFinite(maxZ) ? maxZ + 8 : 0;
  for (const { s, b } of [...placed, ...loose]) {
    const T = b.place ? xf(b.place) : ((x, z) => ({ x: x - b.bbox.x0 + rowX, z: z - b.bbox.z0 + rowZ }));
    if (!b.place) rowX += (b.bbox.x1 - b.bbox.x0) + 6;
    for (const w of b.walls) {
      const A = T(w.x1, w.y1), B = T(w.x2, w.y2), id = 'W' + Math.random().toString(36).slice(2, 9);
      out.walls.push({ id, x1: r3(A.x), y1: r3(A.z), x2: r3(B.x), y2: r3(B.z), t: r3(w.t) });
      const L = Math.hypot(B.x - A.x, B.z - A.z);
      for (const o of w.openings) { const width = Math.min(o.w, L - 0.1), off = Math.max(width / 2 + 0.05, Math.min(L - width / 2 - 0.05, o.off)); if (width < 0.4) continue;
        out.openings.push(o.kind === 'door' ? { wall: id, kind: 'door', off: r3(off), w: r3(width), h: 2.1, sill: 0 } : { wall: id, kind: 'window', off: r3(off), w: r3(width), h: 1.2, sill: 0.9 }) }
    }
    const C = T((b.bbox.x0 + b.bbox.x1) / 2, (b.bbox.z0 + b.bbox.z1) / 2); out.labels.push({ s: b.name, x: r3(C.x), y: r3(C.z) });
    // where the corner of this drawing's piece of sheet lands, so the drawing can lie faintly under the walls
    const o = b.origin || { x: 0, y: 0 }, P = T((b.sheetBox.x0 - o.x) * b.mpu, (b.sheetBox.y0 - o.y) * b.mpu), rot = b.place ? b.place.rot : 0;
    out.under.push({ sheet: s.n, box: b.sheetBox, mpu: b.mpu, x: r3(P.x), y: r3(P.z), rot, w: (b.sheetBox.x1 - b.sheetBox.x0) * b.mpu, h: (b.sheetBox.y1 - b.sheetBox.y0) * b.mpu });
  }
  return out;
}
const r3 = v => Math.round(v * 1000) / 1000;
function xf(p) { const c = Math.round(Math.cos(p.rot * Math.PI / 180)), s = Math.round(Math.sin(p.rot * Math.PI / 180)); return (x, z) => ({ x: x * c - z * s + p.dx, z: x * s + z * c + p.dz }) }
