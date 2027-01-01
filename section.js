// KRONOS — sections and elevations worked out from the model (no DOM).
// A view looks along `look` from a line on the plan. What the line passes through is cut; what lies behind is seen, nearest last.
// Result is in view coordinates: u to the right, z up (metres, project datum).
import { railBits } from './porch.js';
import { wallParts, corners } from './retain.js';
import { partsOf } from './stairs.js';
import { pitched } from './roofs.js';
import { extendedWalls, openingsOf, wallH, slabFor, ceilingsOf, foundations, foundSet, level, colPts } from './model.js';

const D = Math.hypot;
// every solid: poly (plan outline), z0–z1 (or zt, a top height for each corner), what it is made of, and its doors and windows
export function solids(P) {
  const out = [], lvs = [...P.levels].sort((a, b) => a.elev - b.elev), sT = P.settings?.slabT || 0.15, fs = foundSet(P), FD = lvs.length ? foundations(P) : null;
  const quad = (ax, ay, bx, by, w) => { const L = D(bx - ax, by - ay) || 1, nx = -(by - ay) / L * w / 2, ny = (bx - ax) / L * w / 2; return [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]] };
  for (const q of ceilingsOf(P)) out.push({ m: 'ceil', g: 'ceil', poly: q.pts, hole: q.holes[0], z0: q.z0, z1: q.z1 });
  lvs.forEach((lv, i) => { const e0 = lv.elev;
    for (const e of extendedWalls(P, lv.id)) { const w = e.w, H = wallH(P, w), ops = openingsOf(P, w.id).map(o => { const at = k => [w.x1 + e.ux * k, w.y1 + e.uy * k]; return { o, p: at(o.off - o.w / 2), q: at(o.off + o.w / 2), z0: e0 + o.sill, z1: e0 + Math.min(H, o.sill + o.h) } });
      out.push({ m: w.type === 'rc250' ? 'rc' : 'block', poly: quad(e.ax, e.ay, e.bx, e.by, w.t), z0: e0, z1: e0 + H, ops, axis: [e.ux, e.uy], id: w.id });
      if (i === 0) { const t = FD?.strips.find(x => x.w === w), zb = t ? t.top : lv.elev + Math.min(-sT, fs.gl); if (e0 - sT - zb > 0.01) out.push({ m: 'block', below: true, poly: quad(e.ax, e.ay, e.bx, e.by, w.t), z0: zb, z1: e0 - sT }) } }
    for (const c of P.columns) if (c.lv === lv.id) { const pad = i === 0 && FD?.pads.find(p => p.c === c); out.push({ m: 'rc', ...(c.sh ? { stiff: true } : {}), poly: colPts(c), z0: pad ? pad.top : i === 0 ? Math.min(e0, e0 + foundSet(P).gl) : e0, z1: e0 + (c.h || lv.height) }) }
    for (const r of slabFor(P, lv.id)) { const poly = [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]]; out.push({ m: 'rc', g: 'slab' + i, poly, z0: e0 - sT, z1: e0 }) } if (i === lvs.length - 1 && P.settings?.roofSlab !== false) for (const r of slabFor(P, lv.id, true)) out.push({ m: 'rc', g: 'roof', poly: [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]], z0: e0 + lv.height, z1: e0 + lv.height + sT }) });
  for (const t of FD?.strips || []) out.push({ m: 'rc', found: true, g: 'foot' + t.bot.toFixed(2) + t.top.toFixed(2), poly: quad(t.ax, t.ay, t.bx, t.by, t.fw), z0: t.bot, z1: t.top });
  for (const t of FD?.strips || []) if (t.sub && !t.bare) out.push({ m: 'block', found: true, poly: quad(t.ax, t.ay, t.bx, t.by, t.w.t), z0: t.top, z1: lvs[0].elev - sT });
  for (const p of FD?.pads || []) { const h = p.pw / 2; if (p.c.stub) out.push({ m: 'rc', found: true, poly: colPts(p.c), z0: p.top, z1: lvs[0].elev - sT }); out.push({ m: 'rc', found: true, g: 'foot' + p.bot.toFixed(2) + p.top.toFixed(2), poly: [[p.c.x - h, p.c.y - h], [p.c.x + h, p.c.y - h], [p.c.x + h, p.c.y + h], [p.c.x - h, p.c.y + h]], z0: p.bot, z1: p.top }) }
  for (const a of P.pave || []) { const lv = level(P, a.lv); if (!lv) continue; const b = lv.elev, t = a.t || 0.15;
    if (a.kind === 'stair') { const q = partsOf(a), h = a.w / 2; for (const f of q.fl) { const k = f.r / f.g, d = t * Math.hypot(1, k), p = (x, y) => [f.o[0] + f.u[0] * x + f.v[0] * y, f.o[1] + f.u[1] * x + f.v[1] * y]; for (let i = 0; i < f.n - 1; i++) { const z1 = f.low + (i + 1) * f.r; out.push({ m: 'rc', poly: [p(i * f.g, h), p(i * f.g, -h), p((i + 1) * f.g, -h), p((i + 1) * f.g, h)], z0: b + (a.solid ? f.low - t : Math.max(f.low, f.low + (i + 0.5) * f.g * k - d)), z1: b + z1 }) } } for (const l of q.land) out.push({ m: 'rc', poly: l.pts, z0: b + l.top - t, z1: b + l.top }) }
    else if (a.kind === 'pitch') { for (const q of pitched(a).parts) out.push({ m: q.m, slope: true, poly: q.poly, z0: b + Math.min(...q.zb), zb: q.zb.map(v => b + v), zt: q.zt.map(v => b + v), z1: b + Math.max(...q.zt) }) }
    else if (a.kind === 'exist') continue; // buildings already there are left off the drawings of the new one
    else if (a.kind === 'rwall') { const q = wallParts(a), h = a.w / 2, st = k => [q.at(k.s0, h), q.at(k.s0, -h), q.at(k.s1, -h), q.at(k.s1, h)], zz = k => [q.top(k.s0), q.top(k.s0), q.top(k.s1), q.top(k.s1)].map(v => b + v); for (const k of q.steps) { if (q.belt) out.push({ m: 'rc', poly: st(k), z0: b + Math.min(q.top(k.s0), q.top(k.s1)) - q.belt, zt: zz(k), z1: Math.max(...zz(k)) }); out.push({ m: 'block', poly: st(k), z0: b + k.top, zt: zz(k).map(v => v - q.belt), z1: Math.max(...zz(k)) - q.belt }); if (k.d) { const f = k.w / 2; out.push({ m: 'rc', found: true, poly: [q.at(k.s0, f), q.at(k.s0, -f), q.at(k.s1, -f), q.at(k.s1, f)], z0: b + k.top - k.d, z1: b + k.top }) } } }
    else if (a.kind === 'parts') { if (a.mat !== 'mark' && a.name !== 'Roof laths') for (const m of a.m) { const c = corners(m).c, up = Math.hypot(m[3] - m[0], m[4] - m[1]) < 0.01, h = Math.max(m[6], 0.02) / 2; out.push({ m: 'rc', poly: up ? [[m[0] - h, m[1] - h], [m[0] + h, m[1] - h], [m[0] + h, m[1] + h], [m[0] - h, m[1] + h]] : quad(m[0], m[1], m[3], m[4], m[6]), z0: b + Math.min(...c.map(p => p[2])), z1: b + Math.max(...c.map(p => p[2])) }) } }
    else if (a.kind === 'ramp') out.push({ m: 'rc', poly: a.pts, z0: b + Math.min(a.low, a.high) - t, zt: [a.low, a.low, a.high, a.high].map(v => b + v), z1: b + Math.max(a.low, a.high) });
    else if (a.kind === 'beam') out.push({ m: 'rc', found: a.ground && !a.show, poly: quad(...a.pts[0], ...a.pts[1], a.w), z0: b + a.top - a.d, z1: b + a.top - (a.over || 0) });
    else if (a.kind === 'rail' && a.st) { const [p, q] = a.pts, L = D(q[0] - p[0], q[1] - p[1]) || 1, u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], at = k => [p[0] + u[0] * k, p[1] + u[1] * k]; for (const [s0, s1, z0, z1, w, m] of railBits(a)) out.push({ m: m === 'block' ? 'block' : 'rc', poly: quad(...at(s0), ...at(s1), w), z0: b + a.base + z0, z1: b + a.base + z1 }) }
    else if (a.kind === 'rail') out.push({ m: 'rail', poly: quad(...a.pts[0], ...a.pts[1], 0.04), z0: b + Math.min(a.base, a.base2 ?? a.base), z1: b + Math.min(a.base, a.base2 ?? a.base) + a.h, rail: a.pts, bars: a.bars });
    else if (a.kind === 'roof') { out.push({ m: 'rc', g: 'roof', note: a.falls?.screed ? a.falls.screed.join(' to ') + ' mm screed laid to falls, on ' + Math.round(t * 1000) + ' mm concrete roof slab' : '', poly: a.pts, hole: a.hole, z0: b + a.base, z1: b + a.base + t }); if (a.up > 0.02) for (const r of [a.pts, a.hole]) if (r) { const ins = r === a.hole ? -1 : 1, cx = r.reduce((s, p) => s + p[0], 0) / r.length, cy = r.reduce((s, p) => s + p[1], 0) / r.length; r.forEach((p, i) => { const q = r[(i + 1) % r.length], L = D(q[0] - p[0], q[1] - p[1]) || 1; let nx = -(q[1] - p[1]) / L, ny = (q[0] - p[0]) / L; if ((cx - p[0]) * nx + (cy - p[1]) * ny < 0) { nx = -nx; ny = -ny } const o = 0.075 * ins; out.push({ m: 'block', g: 'up', poly: quad(p[0] + nx * o, p[1] + ny * o, q[0] + nx * o, q[1] + ny * o, 0.15), z0: b + a.base + t, z1: b + a.base + t + a.up }) }) } }
    else out.push({ m: 'rc', poly: a.pts, hole: a.hole, z0: b + a.top - t, z1: b + a.top, pave: true }) }
  return out;
}

const hull = p => { p = p.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = l => { const h = []; for (const q of l) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 1e-9) h.pop(); h.push(q) } h.pop(); return h }; return [...half(p), ...half([...p].reverse())] }; // outline of a flat sloping piece as seen

// v: { a: [x,y], b: [x,y] (the line, left to right as seen), look: [lx,ly], far, cut: true for a section }
export function makeView(P, v) {
  const [lx, ly] = v.look, rx = -ly, ry = lx, [ox, oy] = v.a, U = p => (p[0] - ox) * rx + (p[1] - oy) * ry, Dp = p => (p[0] - ox) * lx + (p[1] - oy) * ly, span = U(v.b), far = v.far || 1e9, gl = (P.levels.length ? Math.min(...P.levels.map(l => l.elev)) : 0) + foundSet(P).gl;
  const seen = [], cut = [], dash = [], cl = (a, b) => [Math.max(a, 0), Math.min(b, span)];
  for (const s of solids(P)) {
    const ds = s.poly.map(Dp), us = s.poly.map(U), n = s.poly.length, zt = s.zt || ds.map(() => s.z1);
    // cut where the line crosses the outline (and any hole in it)
    if (v.cut && Math.min(...ds) < 0 && Math.max(...ds) > 0) { const xs = []; for (const ring of [s.poly, s.hole].filter(Boolean)) ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], a = Dp(p), b = Dp(q); if (a < 0 !== b < 0) { const k = a / (a - b); xs.push([U(p) + (U(q) - U(p)) * k, ring === s.poly ? zt[i] + (zt[(i + 1) % n] - zt[i]) * k : s.z1, s.zb && s.zb[i] + (s.zb[(i + 1) % n] - s.zb[i]) * k]) } }); xs.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i + 1 < xs.length; i += 2) { const [a, b] = cl(xs[i][0], xs[i + 1][0]); if (b - a < 0.005) continue; let parts = [[a, b, s.z0, s.z1]];
        for (const o of s.ops || []) { const oa = U(o.p), ob = U(o.q), along = Math.abs(s.axis[0] * rx + s.axis[1] * ry); let p = Math.min(oa, ob), q = Math.max(oa, ob); if (along < 0.5) { const e0 = Dp(o.p), e1 = Dp(o.q); if (Math.min(e0, e1) > 0 || Math.max(e0, e1) < 0) continue; p = a; q = b }
          const nx = []; for (const [m, e, z0, z1] of parts) { if (q <= m || p >= e || o.z1 <= z0 || o.z0 >= z1) { nx.push([m, e, z0, z1]); continue } if (p > m) nx.push([m, p, z0, z1]); if (q < e) nx.push([q, e, z0, z1]); const c = Math.max(m, p), d = Math.min(e, q); if (o.z0 - z0 > 0.01) nx.push([c, d, z0, o.z0]); if (z1 - o.z1 > 0.01) nx.push([c, d, o.z1, z1]); if (along < 0.5) cut.push({ open: o.o, a: c, b: d, z0: o.z0, z1: o.z1 }) } parts = nx }
        for (const [m, e, z0, z1] of parts) cut.push(s.zt ? { m: s.m, a: m, b: e, z0, z1, top: [xs[i][1], xs[i + 1][1]], ...(s.zb ? { bot: [xs[i][2], xs[i + 1][2]] } : {}) } : { m: s.m, g: s.g, note: s.note, a: m, b: e, z0, z1 }) } }
    if (s.stiff) continue; // plastered over inside a wall, so never seen from outside it
    // seen beyond: the part in front of the viewer
    const pts = []; for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (ds[i] >= 0) pts.push([us[i], zt[i], ds[i]]); if (ds[i] < 0 !== ds[j] < 0) { const k = ds[i] / (ds[i] - ds[j]); pts.push([us[i] + (us[j] - us[i]) * k, zt[i] + (zt[j] - zt[i]) * k, 0]) } } if (pts.length < 2) continue;
    const near = Math.min(...pts.map(p => p[2])); if (near > far) continue; const [a, b] = cl(Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[0]))); if (b - a < 0.004) continue;
    if (s.found || s.below && s.z1 <= gl) { if (!v.cut) dash.push({ a, b, z0: s.z0, z1: s.z1 }); continue }
    const mid = pts.reduce((t, p) => t + p[2], 0) / pts.length, it = { m: s.m, g: s.g, a, b, z0: s.z0, z1: s.z1, d: near, mid, pave: s.pave };
    if (s.zt) it.top = [pts.reduce((p, q) => q[0] < p[0] ? q : p)[1], pts.reduce((p, q) => q[0] > p[0] ? q : p)[1]], it.flat = Math.abs(it.top[0] - it.top[1]) < 0.01;
    if (s.slope) { const lo = []; for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (ds[i] >= 0) lo.push([us[i], s.zb[i]]); if (ds[i] < 0 !== ds[j] < 0) { const k = ds[i] / (ds[i] - ds[j]); lo.push([us[i] + (us[j] - us[i]) * k, s.zb[i] + (s.zb[j] - s.zb[i]) * k]) } } delete it.top; it.slope = true; it.shape = hull([...pts.map(p => [p[0], p[1]]), ...lo].map(p => [Math.max(a, Math.min(b, p[0])), p[1]])) }
    if (s.rail) { it.rail = true; it.bars = s.bars }
    if (s.ops?.length && Math.abs(s.axis[0] * rx + s.axis[1] * ry) > 0.5) it.ops = s.ops.filter(o => Dp(o.p) >= 0 && Dp(o.q) >= 0).map(o => { const p = U(o.p), q = U(o.q), dir = s.axis[0] * rx + s.axis[1] * ry; return { o: o.o, a: Math.min(p, q), b: Math.max(p, q), z0: o.z0, z1: o.z1, hingeLeft: o.o.hs === 'b' ? dir < 0 : dir > 0 } }).filter(o => o.a >= -0.01 && o.b <= span + 0.01);
    seen.push(it);
  }
  // pieces of one slab or footing run read as one
  const join = (ls, same) => { const out = [], by = new Map(); for (const c of ls) { if (!c.g) { out.push(c); continue } const k = c.g + '|' + c.z0.toFixed(2) + '|' + c.z1.toFixed(2); (by.get(k) || by.set(k, []).get(k)).push(c) } for (const g of by.values()) { g.sort((p, q) => p.a - q.a); let c = null; for (const q of g) if (c && q.a <= c.b + 0.02) { c.b = Math.max(c.b, q.b); if (c.d != null) { c.d = Math.min(c.d, q.d); c.mid = Math.max(c.mid, q.mid) } } else out.push(c = { ...q }) } return out };
  const S = join(seen).sort((p, q) => q.d - p.d || q.mid - p.mid), C = join(cut), dd = []; dash.sort((p, q) => p.a - q.a); for (const q of dash) { const c = dd.find(c => Math.abs(c.z0 - q.z0) < 0.02 && Math.abs(c.z1 - q.z1) < 0.02 && q.a <= c.b + 0.02); if (c) c.b = Math.max(c.b, q.b); else dd.push({ ...q }) }
  // room names: in each room the line passes through, or lying just behind it
  const names = []; if (v.cut) { const T = (P.draft || []).filter(d => d.k === 'room' || d.k === 'text' && d.layer === 'rooms').map(d => ({ s: d.s, h: d.h, u: U([d.x + (d.k === 'room' ? 0 : d.s.length * d.h * 0.3), d.y]), d: Dp([d.x, d.y]), y: d.y })).filter(t => Math.abs(t.d) < 6 && t.u > 0 && t.u < span), W = C.filter(c => c.m === 'block' && c.b - c.a < 0.5 && c.z1 - c.z0 > 1.8).map(c => (c.a + c.b) / 2).sort((a, b) => a - b), E = [0, ...W, span];
    for (let i = 0; i + 1 < E.length; i++) { const r = T.filter(t => t.u > E[i] && t.u < E[i + 1]).sort((p, q) => Math.abs(p.d) - Math.abs(q.d)), f = r[0]; if (!f) continue; const more = r.filter(t => t !== f && Math.abs(t.d - f.d) < 0.9 && Math.abs(t.u - f.u) < 1.2); names.push({ s: [f, ...more].sort((p, q) => p.y - q.y).map(t => t.s).join(' '), u: (E[i] + E[i + 1]) / 2, w: E[i + 1] - E[i] }) } }
  // under the ground floor: hardcore below the slab, then fill down to the ground
  const fills = [], build = []; if (v.cut) { const lv0 = [...P.levels].sort((a, b) => a.elev - b.elev)[0], sT = P.settings?.slabT || 0.15, hc = P.settings?.hard ?? 0.15, z = lv0.elev - sT; for (const c of C.filter(c => c.g === 'slab0').sort((p, q) => q.b - q.a - p.b + p.a)) { const h1 = Math.max(gl - 0.3, z - hc); if (hc > 0.01) fills.push({ f: 'hard', a: c.a, b: c.b, z0: h1, z1: z }); if (h1 - gl > 0.02) fills.push({ f: 'fill', a: c.a, b: c.b, z0: gl, z1: h1 }); if (!build.length && c.b - c.a > 2) { const mm = v => Math.round(v * 1000) + ' mm '; build.push({ w: c, z: z + sT / 2, t: mm(sT) + 'concrete floor slab' }); if (hc > 0.01) build.push({ w: c, z: (z + h1) / 2, t: mm(hc) + 'compacted hardcore' }); if (h1 - gl > 0.02) build.push({ w: c, z: (h1 + gl) / 2, t: 'Compacted fill' }) } } }
  const all = [...S, ...C]; const u0 = all.length ? Math.min(...all.map(c => c.a)) : 0, u1 = all.length ? Math.max(...all.map(c => c.b)) : span;
  return { fills, build, seen: S.filter(s => s.m !== 'ceil'), cut: C, dash: dd, names, gl, u0, u1, z0: Math.min(gl - 0.3, ...C.map(c => c.z0), ...dd.map(c => c.z0)), z1: Math.max(gl + 1, ...all.map(c => c.z1)), span };
}
export const SIDES = { front: ['Front elevation', [0, -1]], rear: ['Rear elevation', [0, 1]], left: ['Left side elevation', [1, 0]], right: ['Right side elevation', [-1, 0]] };
export function elevation(P, side) { // the whole building seen from one side
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const s of solids(P)) for (const [x, y] of s.poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) } if (x1 < x0) return null; x0--; y0--; x1++; y1++;
  const look = SIDES[side][1], [a, b] = side === 'front' ? [[x0, y1], [x1, y1]] : side === 'rear' ? [[x1, y0], [x0, y0]] : side === 'left' ? [[x0, y0], [x0, y1]] : [[x1, y1], [x1, y0]]; return { a, b, look };
}
