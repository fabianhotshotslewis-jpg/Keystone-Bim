// KEYSTONE — one sheet often carries several drawings: a floor plan, an elevation and a schedule side by side. This finds each drawing by its
// title and scale line, works out which lines and words belong to it, and hands each one on as if it were a sheet of its own.
import { extract as readPage, printedScale } from './trace.js';

const WORD = /\b(PLAN|ELEVATIONS?|SECTIONS?|DETAILS?|S[CH]+EDULES?|LAYOUT|THRU)\b/i, SCALE = /\bSCALE\b|\bN\.?\s?T\.?\s?S\b|(?:^|\s)1\s*[:-]\s*\d|=\s*1\s*['\u2019\u2032]/i;
const LIST = /S[CH]+EDULE|LEGEND/i;
// what a drawing is for, from its title
export const ROLE = t => { t = String(t || '').replace(/\s*(?:W\/|\bWITH\b).*$/i, ''); return /S[CH]+EDULE|LEGEND/i.test(t) && !/PLAN/i.test(t) ? 'other' : /FOUNDATION/i.test(t) ? 'foundation' : /\bPLAN\b/i.test(t) && /REINF|REBAR|\bBEAM|FRAMING|BALCONY SLAB/i.test(t) && !/ROOF/i.test(t) ? 'structure' : /ROOF/i.test(t) ? 'roof' : /ELEVATION/i.test(t) && !/PLAN/i.test(t.replace(/ELEVATION PLAN/i, '')) ? 'elevation' : /SECTION|THRU/i.test(t) && !/PLAN/i.test(t) ? 'section' : /ELECTRICAL|PLUMBING|DRAINAGE|LIGHTING|POWER/i.test(t) ? 'services' : /SITE/i.test(t) ? 'site' : /PLAN/i.test(t) ? 'plan' : 'other' };

// drawing titles on a sheet: words such as PLAN or ELEVATION with a scale written just below
export function titles(items) {
  const out = [], used = new Set();
  for (const t of items) { if (t.rot || used.has(t) || t.s.length > 60 || t.h < 9 || !WORD.test(t.s) || SCALE.test(t.s) || /^(SEE|TO|AS)\b|ON THIS SHEET|:$/i.test(t.s)) continue;
    // a title can run on to more lines, one under (or over) the other
    const ls = [t]; for (let go = true; go;) { go = false; for (const q of items) { if (ls.includes(q) || q.rot || Math.abs(q.h - t.h) > t.h * 0.12 || SCALE.test(q.s) || q.s.length < 2) continue; if (ls.some(l => Math.abs(q.x - l.x) < t.h * 1.2 && Math.abs(Math.abs(q.y - l.y) - t.h * 1.25) < t.h * 0.45)) { ls.push(q); go = true } } } ls.sort((a, b) => a.y - b.y || a.x - b.x);
    const last = ls[ls.length - 1], x0 = Math.min(...ls.map(l => l.x)), x1 = Math.max(...ls.map(l => l.x + l.w)), sc = items.filter(q => !q.rot && SCALE.test(q.s) && q.s.length < 40 && q.y > last.y + 1 && q.y - last.y < t.h * 3 + 14 && q.x < x1 && q.x + q.w > x0 - 20).sort((a, b) => a.y - b.y)[0]; if (!sc && !(LIST.test(t.s) && t.h > 24)) continue;
    const r = !sc ? null : printedScale([sc]) ?? printedScale(items.filter(q => !q.rot && Math.abs(q.y - sc.y) < 3 && q.x > sc.x && q.x < sc.x + 90)); for (const l of ls) used.add(l); out.push({ s: ls.map(l => l.s).join(' ').replace(/\s+/g, ' '), h: t.h, x0, x1, y0: ls[0].y - t.h, y1: (sc ? sc.y : last.y) + 4, ratio: r || null }) }
  return out;
}

// the drawings on a sheet worth treating on their own, or null where the whole sheet is one kind of drawing
export function mainViews(items) { const T = titles(items), M = T.filter(t => t.ratio >= 40 && t.ratio <= 1000 || !t.ratio && t.h > 30 || LIST.test(t.s)).map(t => ({ ...t, role: ROLE(t.s) })), kinds = new Set(M.map(m => /S[CH]+EDULE|LEGEND/i.test(m.s) ? 'list' : m.role).filter(r => r !== 'other')); return M.length > 1 && kinds.size > 1 && M.some(m => /plan|roof|foundation|structure/.test(m.role)) ? { all: T, main: M } : null }

// share out a sheet between its titles: ink that touches, or nearly, is one piece, and each piece goes with the nearest title below it
export function share(raw, items, vp, V, xMax = Infinity) {
  const W = vp.width, H = vp.height, c = 7, nx = Math.ceil(W / c) + 1, nz = Math.ceil(H / c) + 1, g = new Uint8Array(nx * nz), put = (x, y) => { const i = Math.floor(x / c), j = Math.floor(y / c); if (i >= 0 && j >= 0 && i < nx && j < nz) g[j * nx + i] = 1 };
  const corner = a => (a.x < W * 0.055 || a.x > W * 0.945) && (a.y < H * 0.08 || a.y > H * 0.92), frame = s => { const dx = Math.abs(s.x1 - s.x0), dy = Math.abs(s.y1 - s.y0); return dx > W * 0.8 || dy > H * 0.8 || Math.min(s.x0, s.x1) > xMax || Math.max(s.x0, s.x1) < W * 0.02 || Math.max(s.y0, s.y1) < H * 0.02 || Math.min(s.y0, s.y1) > H * 0.98 || corner({ x: s.x0, y: s.y0 }) && corner({ x: s.x1, y: s.y1 }) && dx > 0.5 && dy > 0.5 };
  const ln = s => { const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0), n = Math.max(1, Math.ceil(L / c * 1.5)); for (let i = 0; i <= n; i++) put(s.x0 + (s.x1 - s.x0) * i / n, s.y0 + (s.y1 - s.y0) * i / n) };
  const head = (x, y) => V.all.findIndex(t => x > t.x0 - 6 && x < t.x1 + 30 && y > t.y0 - 2 && y < t.y1 + 8); for (const s of raw.segs) if (!frame(s) && !(Math.abs(s.y0 - s.y1) < 1 && head(s.x0, s.y0) >= 0 && head(s.x1, s.y1) >= 0)) ln(s); for (const a of raw.arcs) if (a.a && !corner(a) && !frame({ x0: a.a[0], y0: a.a[1], x1: a.b[0], y1: a.b[1] })) ln({ x0: a.a[0], y0: a.a[1], x1: a.b[0], y1: a.b[1] });
  const textBox = i => i.rot ? [i.x - i.h, i.y - i.w, i.x, i.y] : [i.x, i.y - i.h, i.x + i.w, i.y]; for (const i of items) { const b = textBox(i); if (b[0] > xMax || head((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) >= 0) continue; for (let x = b[0]; x <= b[2]; x += c) for (let y = b[1]; y <= b[3]; y += c) put(x, y) }
  const id = new Int32Array(nx * nz).fill(-1), C = []; for (let k = 0; k < g.length; k++) { if (!g[k] || id[k] >= 0) continue; const n = C.length, b = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, n: 0 }, q = [k]; id[k] = n; while (q.length) { const p = q.pop(), i = p % nx, j = (p / nx) | 0; b.n++; b.x0 = Math.min(b.x0, i); b.x1 = Math.max(b.x1, i); b.y0 = Math.min(b.y0, j); b.y1 = Math.max(b.y1, j); for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) { const a = i + u, e = j + v; if (a < 0 || e < 0 || a >= nx || e >= nz) continue; const m = e * nx + a; if (g[m] && id[m] < 0) { id[m] = n; q.push(m) } } } C.push({ x0: b.x0 * c, x1: (b.x1 + 1) * c, y0: b.y0 * c, y1: (b.y1 + 1) * c, n: b.n }) }
  // the biggest piece above a title is its drawing; the rest join whichever title or drawing they are nearest to
  const gap = (a, b) => [Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1)], own = C.map(() => -1), R = V.all.map(t => [{ x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 }]);
  const big = C.map((p, i) => i).filter(i => (C[i].x1 - C[i].x0) * (C[i].y1 - C[i].y0) > W * H * 0.004).sort((a, b) => C[b].n - C[a].n);
  const cost = (p, t) => { const [dx, dy] = gap(p, t), under = (p.y0 + p.y1) / 2 > (t.y0 + t.y1) / 2; return dx * (LIST.test(t.s) ? 0.4 : 1.2) + (under ? dy * 2 + 300 : dy) + (p.y1 > t.y1 + 40 && !under ? 40 : 0) };
  for (const i of big) { let b = -1, bd = 1e9; V.all.forEach((t, k) => { const d = cost(C[i], t); if (d < bd) { bd = d; b = k } }); own[i] = b; if (b >= 0) R[b].push(C[i]) }
  // two drawings that run into each other are parted just under the title of the upper one
  const cuts = new Map(); V.all.forEach((t, k) => { if (R[k].length > 1) return; for (const i of big) { const p = C[i]; if (own[i] !== k && p.y0 < t.y0 - 60 && p.y1 > t.y1 + 60 && p.x0 < t.x1 && p.x1 > t.x0) { (cuts.get(i) || cuts.set(i, []).get(i)).push({ y: t.y1 + 4, k }); R[k].push({ ...p, y1: t.y1 + 4 }) } } }); for (const l of cuts.values()) l.sort((a, b) => a.y - b.y);
  // the rest: pieces of any size join nearest first, each one carrying its drawing a little further; then the odd words and marks
  const far = (p, r, k) => { const [dx, dy] = gap(p, r); return Math.hypot(dx, dy) + (p.y0 > V.all[k].y1 - 6 ? 300 : 0) }, mid = C.map((p, i) => i).filter(i => own[i] < 0 && C[i].n > 12), near = new Map(mid.map(i => { let b = -1, d = 1e9; R.forEach((l, k) => { for (const r of l) { const q = far(C[i], r, k); if (q < d) { d = q; b = k } } }); return [i, { d, b }] }));
  while (near.size) { let i = -1, d = 1e9; for (const [m, q] of near) if (q.d < d) { d = q.d; i = m } if (i < 0) break; const k = own[i] = near.get(i).b; near.delete(i); R[k].push(C[i]); for (const [m, q] of near) { const e = far(C[m], C[i], k); if (e < q.d) { q.d = e; q.b = k } } }
  C.forEach((p, i) => { if (own[i] >= 0) return; let b = -1, bd = 1e9; R.forEach((l, k) => { for (const r of l) { const d = far(p, r, k); if (d < bd) { bd = d; b = k } } }); own[i] = b });
  const at = (x, y) => { const i = Math.floor(x / c), j = Math.floor(y / c); for (let r = 0; r < 3; r++) for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) { const a = i + u, e = j + v; if (a >= 0 && e >= 0 && a < nx && e < nz) { const k = id[e * nx + a]; if (k >= 0) return cuts.get(k)?.find(q => y < q.y)?.k ?? own[k] } } return -1 };
  return V.main.map(m => { const k = V.all.findIndex(t => t.x0 === m.x0 && t.y0 === m.y0), box = { x0: 1e9, y0: 1e9, x1: -1, y1: -1 }; C.forEach((p, i) => { const pc = cuts.get(i); if (pc) { const n = pc.findIndex(q => q.k === k); if (n < 0 && own[i] !== k) return; p = { ...p, y0: n < 0 ? pc[pc.length - 1].y : n ? pc[n - 1].y : p.y0, y1: n < 0 ? p.y1 : pc[n].y } } if (pc || own[i] === k) { box.x0 = Math.min(box.x0, p.x0); box.y0 = Math.min(box.y0, p.y0); box.x1 = Math.max(box.x1, p.x1); box.y1 = Math.max(box.y1, p.y1) } }); return { ...m, box, keep: { at: (x, y) => at(x, y) === k, item: i => { const b = textBox(i), t = head((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); return t >= 0 ? t === k : at((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) === k }, seg: s => !frame(s) && at((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2) === k } } });
}

// a page as the rest of the reader sees it, cut down to one drawing where the sheet holds several. Lines are read from the file once and kept.
const store = new WeakMap();
export async function rawOf(page, OPS) { const p = page.page || page; if (!store.has(p)) store.set(p, readPage(p, OPS)); return store.get(p) }
export async function extract(page, OPS) { const r = await rawOf(page, OPS), k = page.keep; if (!k) return { segs: r.segs.slice(), arcs: r.arcs.slice(), fills: r.fills.slice() }; return { segs: r.segs.filter(k.seg), arcs: r.arcs.filter(a => k.at(a.x, a.y)), fills: r.fills.filter(f => k.at((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)) } }
export async function pageOf(pdf, s) { const page = await pdf.getPage(s.n); return s.keep ? { page, keep: s.keep, items: s.items, getViewport: o => page.getViewport(o), getTextContent: () => page.getTextContent() } : page }
