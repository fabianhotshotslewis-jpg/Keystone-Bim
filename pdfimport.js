// KRONOS BIM — turn a set of PDF drawings into a building.
// Reads every sheet's title, finds the floor plans, works out each one's real scale from its own dimensions,
// finds the walls (heavy lines), windows (light lines in line with walls), doors and other openings, splits a
// sheet into buildings, and places each building on the site by matching its room names with the overall plan.
import { gridSet } from './gridset.js';
import { weights, autoWeight, detect, findScale, readLevels, textItems, printedScale, parseLen } from './trace.js';
import { extract, pageOf, rawOf, ROLE, mainViews, titles, share } from './views.js';
import { fittings } from './fittings.js';
import { beamSteel, TYPICAL, STEEL_ROWS } from './steel.js';
import { readWall } from './retain.js';
import { trimWalls, joinPlans, settleOpenings, finishJoin, buildJoin, outfit, ownFeet } from './hill.js';
import { fuse, register, runs } from './fuse.js';

const PT = 0.0254 / 72;

export async function readSet(pdf, OPS, progress = () => { }) {
  const sheets = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    progress('Reading sheet ' + n + ' of ' + pdf.numPages, n / pdf.numPages * 0.35);
    const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
    const items = textItems(tc, vp);
    const lab = items.find(i => /^(?:sheet|drawing|dwg\.?|drg\.?)?\s*(?:title|name)\s*:?$/i.test(i.s) && (i.x > vp.width * 0.6 || i.y > vp.height * 0.7));
    let title = lab ? items.filter(i => Math.abs(i.x - lab.x) < 40 && i.y > lab.y + 5 && i.y < lab.y + 60 && !/^(?:(?:SHEET|DRAWING|DWG|DRG|JOB|PROJECT|REV|REVISION)\.?\s*(?:NO|NUMBER|#)?\.?|SCALE|DATE|DRAWN|CHECKED|DESIGNED?|APPROVED|CLIENT)\b\s*(?:BY|NO\.?)?\s*:?$/i.test(i.s)).sort((a, b) => a.y - b.y).map(i => i.s).join(' ') : '';
    if (!title) { const big = items.filter(i => /PLAN|ELEVATION|SECTION|DETAIL|SCHEDULE/i.test(i.s) && i.s.length < 50).sort((a, b) => b.h - a.h)[0]; title = big ? big.s : '' }
    title = title.replace(/\s+/g, ' ').trim();
    const no = (items.find(i => /^[AS]-?\d{2,3}$/.test(i.s) && i.x > vp.width * 0.8) || items.find(i => /^[A-Z]{1,3}[-.]?\d{1,3}(?:\.\d)?$/.test(i.s) && lab && Math.hypot(i.x - lab.x, i.y - lab.y) < 200) || {}).s || '';
    const mv = mainViews(items), xMax = lab && lab.x > vp.width * 0.7 ? lab.x - 40 : Infinity; if (mv) { const V = share(await rawOf(page, OPS), items, vp, mv, xMax).filter(v => v.box.x1 > v.box.x0); if (V.length > 1) { for (const v of V) sheets.push({ n, title: v.s, no, role: v.role, items: items.filter(v.keep.item), vp, lab: null, keep: v.keep, box: v.box, ratio0: v.ratio, sheetTitle: title }); continue } }
    const only = titles(items).filter(t => t.ratio >= 40); if (only.length === 1 && ROLE(title) === 'other' && ROLE(only[0].s) !== 'other') title = only[0].s;
    sheets.push({ n, title, no, role: ROLE(title), items, vp, lab });
  }
  const plans = sheets.filter(s => s.role === 'plan');
  let k = 0;
  for (const s of plans) { progress('Finding walls on sheet ' + s.n + (s.title ? ' (' + s.title + ')' : ''), 0.35 + 0.55 * (k++ / Math.max(1, plans.length))); Object.assign(s, await analyse(await pageOf(pdf, s), s, OPS)) }
  progress('Reading levels from the sections', 0.92);
  let levels = null; try { levels = levelsFrom(sheets) || await readLevels(pdf) } catch (e) { /* none */ }
  place(plans);
  let J = null; try { J = joinPlans({ plans, sheets }) } catch (e) { console.warn('blocks', e) }
  // no overall plan, but one plan that holds the ground floor: that plan is the site
  let site = plans.find(s => s.site); if (!site) { const g = plans.filter(s => s._data && (s.buildings || []).some(b => !(b.floor > 0))), up = plans.filter(s => s._data && !g.includes(s)); if (g.length === 1 || g.length && !up.length && false) { site = g[0]; site.self = true; for (const b of site.buildings) b.place = b.floor > 0 ? null : { rot: 0, dx: 0, dz: 0, e: 0, n: 0, by: 'its own sheet' } } }
  const areas = site ? findAreas(site) : [];
  const R = { sheets, plans, levels, areas, J }, grid1 = !J && !plans.some(s => s.site && !s.self) ? await gridSet(pdf, OPS, progress).catch(e => { console.warn('grid', e); return null }) : null;
  try { await fuse(pdf, OPS, R, analyse, progress) } catch (e) { console.warn('fuse', e) }
  if (J) { await finishJoin(J, R, async s => extract(await pageOf(pdf, s), OPS)); const LA = J.LS; J.A.LL = [J.A.place.dx, J.A.place.dz]; const guess = []; for (const b of [J.A, J.S, J.C]) for (const t of b?.tags || []) if (t.s[0] === 'W' && R.fused && !R.fused.sizes[t.s]) { R.fused.sizes[t.s] = J.more?.win?.[t.s] ? { ...J.more.win[t.s], from: 0 } : { w: 0.9, h: 1, sill: 1, from: 0 }; if (!J.more?.win?.[t.s]) guess.push(t.s) } for (const b of [J.A, J.S, J.C]) if (b) { b.place = { ...b.place, dx: 0, dz: 0 }; trimWalls(b, b === J.C ? J.LU : LA); settleOpenings(b, R.fused?.sizes || {}, b === J.C ? J.LU : LA) } ownFeet(J); J.site.site = false; R.levels = { ...(R.levels || {}), ...J.levels }; R.fused.fix = outfit(J, sheets); R.fused.join = { columns: J.columns, ...buildJoin(J) }; const say = (t, q) => R.fused.report.push({ t, sheets: q }), nm = { L: J.LB, U: J.UB }, q = R.fused.steel ||= { beams: {}, from: [] };
    for (const k of ['L', 'U']) if (J.sizes[k]) { const b = beamSteel(sheets, ...J.sizes[k]); if (b) q.beams['Roof beam ' + J.sizes[k].map(v => Math.round(v * 1000)).join(' × ')] = { m: b.m, l: b.l } } const miss = ['col', 'colLink', 'pad', 'strip', 'stripT', 'wallV', 'wallH', 'beam', 'beamLink', 'lintel', 'lintelLink', 'roof', 'roofTop', 'chair'].filter(k => !q[k]); for (const k of miss) q[k] = TYPICAL[k]; q.roofDist ??= q.roof; if (J.more?.frame) { q.frame = J.more.frame; say('The frame that joins the blocks: short columns and bases under the classrooms, ground beams, tie beams from the classrooms through the storeroom to the last canteen column, balcony beams, and roof beams out under the overhangs', [8, 9, 10, 18, 19, 20, 21]) } if (J.more?.roofSteel) { q.lay = J.more.roofSteel; say('Roof slab steel set out from the sizes on its sheets, with the over-supports carried out over the overhangs and the corridor', J.more.roofSteel.map(k => k.sheet)) } q.assumed = miss.filter(k => !/^(chair|beam)/.test(k));
    say((J.S ? J.C.name + ' set over the ' + J.S.name : J.C.name + ' set above the ' + J.A.name) + ' by its grid, with its floor ' + J.levels.floors.at(-1).toFixed(2) + ' m above the ' + J.A.name + ' floor', [J.site.n, J.up.n]); say(J.columns.length + ' columns on the grid lines, and roof beams between them' + (J.sizes.L || J.sizes.U ? ' (' + [...new Set([J.sizes.L, J.sizes.U].filter(Boolean).map(v => v.map(x => Math.round(x * 1000)).join(' × ')))].join(' and ') + ')' : ''), [J.site.n, J.up.n]); const rn = J.ramps.filter(b => !b.land).length; if (rn) say(rn + ' ramps and ' + (J.ramps.length - rn) + ' landings', [J.site.n, J.up.n]); for (const n of R.fused.join.notes || []) say(n.t, n.n); const RW = R.fused.join.pave.filter(a => a.kind === 'rwall' && !a.plain && a.every); if (RW.length) { const b = readWall(R.sheets); if (b) q.rw = b; say('Retaining walls, ' + RW.reduce((t, a) => t + Math.hypot(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1]), 0).toFixed(0) + ' m: 203 mm filled block with a belt beam, stiffener columns at 3.05 m, weep holes and a stepped footing' + (b ? '' : ' (usual sizes, no detail found)'), [...new Set([J.site.n, J.up.n, ...(b ? [b.from] : [])])]) } if (q.assumed.length) say('Not found on the sheets, so typical bars are used. Check them in the steel settings: ' + q.assumed.map(k => (STEEL_ROWS.find(r => r[0] === k) || [0, k])[1].toLowerCase()).join(', '), []);
    { const all = [J.A, J.S, J.C].filter(Boolean).flatMap(b => b.fix || []), lit = R.fused.fix, N = { wc: 'toilet', urinal: 'urinal', shower: 'shower', trough: 'wash trough', tray: 'slop or mop sink', board: 'white board', pin: 'pin board', table: 'table', chair: 'chair', fridge: 'freezer', range: 'cooker' }, c = (l, k) => l.filter(q => q.k === k).length, b = all.filter(q => q.k === 'basin').reduce((t, q) => t + Math.max(1, q.n?.length || 0), 0), pl = (v, t) => v + ' ' + t + (v > 1 ? 's' : ''), a = Object.keys(N).filter(k => c(all, k)).map(k => pl(c(all, k), N[k])); if (b) a.push(b > 1 ? b + ' basins and sinks' : 'a basin'); if (a.length) say('From the floor plans: ' + a.join(', '), [J.site.n, J.up.n]); const e = [[c(lit, 'light'), 'tube light'], [c(lit, 'lamp'), 'round light'], [c(lit, 'fire'), 'fire extinguisher'], [c(lit, 'socket'), 'double socket'], [c(lit, 'switch'), 'switch plate']].filter(x => x[0]).map(x => pl(...x)); if (e.length) say('From the electrical plans: ' + e.join(', '), [...new Set((J.fit || []).map(q => q.from))]) }
    if (J.steps?.length) say(J.steps.length + ' flights of steps are drawn outside. They are left out, and can be drawn with the Stair tool if they are wanted', [J.site.n, J.up.n]); if (guess.length) say('No size found for ' + [...new Set(guess)].join(', ') + ', so 900 × 1000 is used. Check it', []);
    const un = [...new Set([J.A, J.S, J.C].filter(Boolean).flatMap(b => b.tags.map(t => t.s)))].filter(t => !R.fused.sizes[t]); if (un.length) say('No size found for ' + un.join(', ') + ', so ' + (un.length > 1 ? 'they are' : 'it is') + ' left out', []) }
  if (grid1) useGrid(grid1, R);
  else if (!J) stack(plans);
  if (!globalThis.DBK) for (const s of plans) delete s._data;
  return R;
}

// one building on a grid: the sheets laid over each other replace the walls found sheet by sheet
function useGrid(g, R) {
  const B = g.B, by = new Map(B.walls.map(w => [w.id, { ...w, openings: [] }])); for (const o of B.openings) by.get(o.wall)?.openings.push(o);
  const s = R.sheets.find(q => q.n === g.sheet && q.role === 'plan') || R.sheets.find(q => q.n === g.sheet), b = { name: g.name, ratio: g.ratio, walls: [...by.values()], len: g.len, bbox: g.bbox, sheetBox: B.under[0].box, mpu: B.under[0].mpu, origin: { x: 0, y: 0 }, place: { rot: 0, dx: 0, dz: 0 }, labels: [], cols: [], fix: [], floor: 0 };
  for (const p of R.plans) { p.buildings = []; p.site = false } s.self = true; s.buildings = [b]; R.plans.splice(0, R.plans.length, s); R.areas = []; R.levels = { ...(R.levels || {}), height: g.H, floor: g.G, floors: undefined, bos: undefined };
  const st = B.steel || R.fused?.steel || null; if (st) { delete st.frame; delete st.lay; const miss = ['col', 'colLink', 'pad', 'strip', 'stripT', 'wallV', 'wallH', 'lintel', 'lintelLink', 'roof', 'roofDist', 'roofTop', 'chair', ...(Object.keys(st.beams || {}).length ? [] : ['beam', 'beamLink']), ...(B.columns.some(c => c.sh) ? ['stiff', 'stiffLink'] : [])].filter(k => !st[k]); for (const k of miss) st[k] = TYPICAL[k]; if (miss.includes('chair')) st.chairMine = true; st.assumed = miss.filter(k => k !== 'chair') } B.steel = st; R.fused = { sizes: {}, columns: [], foyers: [], ...(R.fused || {}), join: null, fix: [], roof: B.roof, report: g.rep, ready: B, steel: st };
}

// floor and roof levels written on the sections and elevations, whatever words and units they use (metres above the ground)
const FLOOR_RE = [/\bBASEMENT\b|\bLOWER\s+(?:GROUND|FLOOR|LEVEL)/i, /\bGROUND\s+(?:FLOOR|FLR)|\bMAIN\s+(?:FLOOR|LEVEL)/i, /\b(?:FIRST|1ST|UPPER)\s+(?:FLOOR|FLR|LEVEL)/i, /\b(?:SECOND|2ND)\s+(?:FLOOR|FLR|LEVEL)/i, /\b(?:THIRD|3RD)\s+(?:FLOOR|FLR|LEVEL)/i, /\b(?:FOURTH|4TH)\s+(?:FLOOR|FLR|LEVEL)/i];
const floorOf = t => { const i = FLOOR_RE.findIndex(r => r.test(t || '')); return i < 0 ? null : i - 1 };
function levelsFrom(sheets) {
  const val = t => { const m = /([-+±]?)\s*((?:\d{1,3}\s*'\s*-?\s*\d{0,2}(?:\s+\d+\/\d+)?\s*"?)|\d{1,3}\.\d{1,3}|\d{1,2},\d{3}|\d{1,5})\s*(?:mm|m)?\.?$/i.exec(t.trim().replace(/[′’]/g, "'").replace(/[″”“]/g, '"')); if (!m) return null; const sg = m[1] === '-' ? -1 : 1, q = m[2].trim(), f = /'/.test(q) ? (/^0\s*'\s*-?\s*0?\s*"?$/.test(q) ? 0 : parseLen(q)) : /\./.test(q) ? +q : +q.replace(',', '') / 1000; return f == null ? null : sg * f };
  const K = [['ground', /\bGROUND\s+(?:LEVEL|LINE)|\b(?:FINISHED|NATURAL|EXISTING)\s+(?:GROUND|GRADE)|\bGRADE\b|^N?\.?G\.?\s?L\.?(?![A-Z])|^GROUND\b(?!\s+FL)/i], ['top', /\bB\.?\s?O\.?\s?S\b|\bWALL\s*PLATE|\bCEILING|\bSOFFIT|\bU\/S|\bUNDERSIDE|\bRING\s?BEAM|\bT\.?\s?O\.?\s?W\b|\bTOP\s+OF\s+WALL|\bEAVES?\b|\bBELT\s?(?:BEAM|COURSE)/i], ['roof', /\bROOF\b|\bT\.?\s?O\.?\s?R\b/i], ['f0', /\bF\.?\s?F\.?\s?L\b|\bFLOOR\s+LEVEL|\bFINISH(?:ED)?\s+FLOOR|\bF\.?F\.?E\b/i]], got = {};
  for (const s of sheets.filter(s => /section|elevation/.test(s.role))) for (const i of s.items) { if (i.s.length > 44 || i.rot) continue; const fl = floorOf(i.s), k = fl != null && fl >= 0 && !/PLAN|SLAB|FINISH/i.test(i.s) ? 'F' + fl : (K.find(([, r]) => r.test(i.s)) || [])[0]; if (!k) continue; if (i.s.replace(/[-+±\d.,'"\s]|mm|m$/gi, '').length > 26) continue; let v = val(i.s.replace(/^.*?(?:1ST|2ND|3RD|4TH)/i, ''));
      if (v == null) { let bd = 46; for (const q of s.items) { if (q === i || q.rot || !/^[-+±]?\s*\d/.test(q.s) || q.s.length > 12) continue; const dx = q.x > i.x + i.w ? q.x - i.x - i.w : q.x + q.w < i.x ? i.x - q.x - q.w : 0, dy = Math.abs(q.y - i.y), d = dx + dy * 1.4; if (dy < 24 && d < bd) { const w = val(q.s); if (w != null) { bd = d; v = w } } } } if (v != null && Math.abs(v) < 60) (got[k] ||= []).push(v) }
  const mode = a => { if (!a?.length) return null; const c = {}; let b = a[0]; for (const x of a) { const k = x.toFixed(2); c[k] = (c[k] || 0) + 1; if (c[k] > (c[b.toFixed(2)] || 0)) b = x } return b };
  if (!got.F0 && got.F1 && got.F2) { for (const i of [0, 1, 2, 3]) got['F' + i] = got['F' + (i + 1)]; delete got.F4 } // first and second floor, with nothing called ground
  const g = mode(got.ground) ?? 0, f0 = mode(got.F0) ?? mode(got.f0) ?? mode(got.F1); if (f0 == null) return null; const up = [1, 2, 3, 4].map(i => mode(got['F' + i])).filter(v => v != null && v > f0 + 1.5), last = up.length ? up[up.length - 1] : f0, tops = a => (a || []).filter(v => v > last + 1.5), t = mode(tops(got.top)), rf = mode(tops(got.roof)), bos = t ?? (rf != null ? rf - 0.15 : null), h = up.length ? up[0] - f0 - 0.15 : bos != null ? bos - f0 : null; if (h == null || h < 1.8 || h > 15) return null;
  const r = v => Math.round(v * 1000) / 1000; return { floor: r(f0 - g), bos: r((bos ?? f0 + h) - g), height: r(h), floors: [f0, ...up].map(v => r(v - f0)), topHeight: bos != null ? r(bos - last) : r(h) };
}

// upper floors sit on the floor below: match their walls with it and give them its place
const FNAME = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'];
function stack(plans) {
  const all = plans.filter(s => !s.site).flatMap(s => s.buildings || []), base = b => b.name.replace(/\b(?:GROUND|MAIN|FIRST|SECOND|THIRD|FOURTH|UPPER|LOWER|BASEMENT|1ST|2ND|3RD|4TH|PROPOSED|TYPICAL)\b/gi, '').replace(/\bFLOOR\b|\bLEVEL\b/gi, '').replace(/\s+/g, ' ').trim();
  // "first floor" is the lowest floor where nothing is called ground
  const fl = all.map(b => b.floor).filter(f => f != null), low = fl.length ? Math.min(...fl) : 0; for (const b of all) b.floor = b.floor == null ? 0 : b.floor - low;
  if (!all.some(b => b.floor > 0)) { for (const b of all) b.name = b.name.replace(/^PROPOSED\s*/i, '') || 'Building'; return }
  for (const b of all.filter(b => b.floor > 0).sort((p, q) => p.floor - q.floor)) { const under = all.filter(o => o.floor === b.floor - 1), same = under.filter(o => base(o) === base(b)); let best = null; for (const o of same.length ? same : under) { const f = register(runs(b.walls), runs(o.walls), { tol: 0.12 }); if (f && (!best || f.share > best.share)) best = { ...f, o } }
    if (!best || best.share < 0.3) { const o = (same.length ? same : under)[0]; if (!o) { b.floor = 0; continue } best = { o, dx: o.bbox.x0 - b.bbox.x0, dz: o.bbox.z0 - b.bbox.z0 } } const o = best.o; o.place ||= { rot: 0, dx: 0, dz: 0, by: 'its own sheet' }; const c = Math.round(Math.cos(o.place.rot * Math.PI / 180)), n = Math.round(Math.sin(o.place.rot * Math.PI / 180)); b.place = { rot: o.place.rot, dx: best.dx * c - best.dz * n + o.place.dx, dz: best.dx * n + best.dz * c + o.place.dz, by: 'the floor below' } }
  for (const b of all) { const k = base(b); b.name = k ? (b.floor > 0 ? k + ' ' + FNAME[b.floor].toLowerCase() : k) : FNAME[b.floor] || 'Building' }
}

export async function analyse(page, s, OPS) {
  const W = s.vp.width, H = s.vp.height, raw = await extract(page, OPS);
  const box = s.box ? { ...s.box } : { x0: 0, y0: 0, x1: W, y1: H };
  // the title block: cut off at its own border line where there is one
  if (s.lab) { const V = raw.segs.filter(g => Math.abs(g.x0 - g.x1) < 1 && Math.abs(g.y1 - g.y0) > H * 0.6 && g.x0 > W * 0.6 && g.x0 < s.lab.x + 2), L = raw.segs.filter(g => Math.abs(g.y0 - g.y1) < 1 && Math.abs(g.x1 - g.x0) > W * 0.6 && g.y0 > H * 0.6 && g.y0 < s.lab.y + 2), by = L.length ? Math.max(...L.map(g => g.y0)) : null;
    if (s.lab.x > W * 0.7 && (V.length || by == null)) box.x1 = s.lab.x - 15; else if (by != null && by < H * 0.97) box.y1 = by - 2; else if (s.lab.y > H * 0.7) box.y1 = s.lab.y - 15 }
  const data = { segs: raw.segs.filter(g => Math.hypot(g.x1 - g.x0, g.y1 - g.y0) < Math.max(W, H) * 0.45), arcs: raw.arcs, fills: raw.fills, all: raw.segs };
  const sc = await findScale(page, data, box);
  const printed = s.ratio0 || printedScale(s.items);
  // dimension lines stop short at their arrows, which makes a drawing measure a little large: where the printed scale is that close, it is right
  const near = r => r && printed && Math.abs(r / printed - 1) < 0.12 && r > printed ? +printed : r;
  const ratio = near(sc?.ratio) || (printed ? +printed : null);
  if (!ratio) return { ratio: null, groups: [], box, why: 'no scale found' };
  const mpu = ratio * PT;
  let buildings = scan(s, data, box, mpu);
  // each drawing on a sheet can have its own scale (viewports at different sizes): check every building against its own dimensions
  const out = [];
  for (const b of buildings) {
    const own = await findScale(page, data, b.sheetBox); if (own) own.ratio = near(own.ratio);
    if (own && Math.abs(own.ratio / ratio - 1) > 0.08) {
      // read at the sheet's scale but drawn at its own: resize everything it found
      const k = own.ratio / ratio;
      // better still, read that part of the sheet again at the right scale: thin things such as door leaves are judged by size
      { const B = b.sheetBox, pad = 1.6 / mpu, bx = { x0: Math.max(box.x0, Math.min(B.x0, B.x1) - pad), x1: Math.min(box.x1, Math.max(B.x0, B.x1) + pad), y0: Math.max(box.y0, Math.min(B.y0, B.y1) - pad), y1: Math.min(box.y1, Math.max(B.y0, B.y1) + pad) }, m2 = own.ratio * PT, q = scan(s, data, bx, m2).sort((p, q) => q.len - p.len)[0];
        if (q && Math.abs(q.len / (b.len * k) - 1) < 0.2) { const dx = (bx.x0 - box.x0) * m2, dz = (bx.y0 - box.y0) * m2; for (const w of q.walls) { w.x1 += dx; w.x2 += dx; w.y1 += dz; w.y2 += dz } for (const l of q.labels) { l.x += dx; l.z += dz } for (const c of q.cols || []) { c.x += dx; c.z += dz } q.bbox = { x0: q.bbox.x0 + dx, z0: q.bbox.z0 + dz, x1: q.bbox.x1 + dx, z1: q.bbox.z1 + dz }; q.name = b.name; q.origin = b.origin; q.sheetBox = b.sheetBox; q.mpu = m2; q.ratio = own.ratio; q.scaleFrom = 'its own dimensions (' + own.agree + ' of ' + own.of + ' agree)'; out.push(q); continue } }
      for (const w of b.walls) { w.x1 *= k; w.y1 *= k; w.x2 *= k; w.y2 *= k; w.t = Math.max(0.1, Math.min(0.35, w.t * k)); for (const o of w.openings) { o.off *= k; o.w *= k } }
      for (const l of b.labels) { l.x *= k; l.z *= k }
      b.bbox = { x0: b.bbox.x0 * k, z0: b.bbox.z0 * k, x1: b.bbox.x1 * k, z1: b.bbox.z1 * k }; b.len *= k; b.mpu = own.ratio * PT;
      b.ratio = own.ratio; b.scaleFrom = 'its own dimensions (' + own.agree + ' of ' + own.of + ' agree)'; out.push(b); continue;
    }
    b.ratio = ratio; out.push(b);
  }
  buildings = out;
  for (const b of buildings) try { b.fix = fittings(data, s.items, b, autoWeight(weights(data, box, mpu)) || 1) } catch (e) { b.fix = [] }
  // same name twice on one sheet (e.g. two pieces of one block): number them
  const seen = {}; for (const b of buildings) { seen[b.name] = (seen[b.name] || 0) + 1; if (seen[b.name] > 1) b.name += ' (' + seen[b.name] + ')' }
  const ox = box.x0, oy = box.y0, wallW = autoWeight(weights(data, box, mpu));
  return { ratio, scaleFrom: sc ? 'dimensions (' + sc.agree + ' of ' + sc.of + ' agree)' : 'printed scale', mpu, wallW, box, buildings, origin: { x: ox, y: oy }, _data: data };
}

// blockwork and hatching drawn inside walls: short lines that run from one face of a wall to the other, part way along both. They say what the
// wall is made of, not where walls are. Returns the lines without them, or the lines as they were where a drawing has hardly any.
export function noFilling(segs, mpu, least = 60) {
  const E = 0.012 / mpu, cell = 0.5 / mpu, G = new Map(), long = []; for (const g of segs) { const L = Math.hypot(g.x1 - g.x0, g.y1 - g.y0); if (L * mpu < 0.45) continue; const ux = (g.x1 - g.x0) / L, uy = (g.y1 - g.y0) / L; if (Math.min(Math.abs(ux), Math.abs(uy)) > 0.02) continue; const o = { g, L, ux, uy }; long.push(o); const n = Math.ceil(L / cell); for (let i = 0; i <= n; i++) { const k = Math.floor((g.x0 + (g.x1 - g.x0) * i / n) / cell) + ',' + Math.floor((g.y0 + (g.y1 - g.y0) * i / n) / cell), l = G.get(k) || G.set(k, []).get(k); if (l[l.length - 1] !== o) l.push(o) } }
  const on = (x, y, vx, vy) => { const i = Math.floor(x / cell), j = Math.floor(y / cell); let b = null; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const o of G.get((i + u) + ',' + (j + v)) || []) { if (Math.abs(o.ux * vx + o.uy * vy) > 0.9) continue; const s = (x - o.g.x0) * o.ux + (y - o.g.y0) * o.uy, d = Math.abs(-(x - o.g.x0) * o.uy + (y - o.g.y0) * o.ux); if (d < E && s > 0.07 / mpu && s < o.L - 0.07 / mpu) b = o } return b };
  const out = [], keep = segs.filter(g => { const dx = g.x1 - g.x0, dy = g.y1 - g.y0, L = Math.hypot(dx, dy), m = L * mpu; if (m > 0.42 || m < 0.02) return true; const a = on(g.x0, g.y0, dx / L, dy / L), b = a && on(g.x1, g.y1, dx / L, dy / L); if (!b || a === b || Math.abs(a.ux * b.ux + a.uy * b.uy) < 0.9) return true; out.push(g); return false });
  if (globalThis.DBF) console.log('filling', out.length, segs.length); return out.length >= Math.max(least, segs.length * 0.008) ? keep : segs;
}
function scan(s, data, box, mpu, minLen = 12) {
  const full = data.segs; data = { ...data, segs: noFilling(data.segs, mpu) };
  const ws = weights(data, box, mpu);
  const ox = box.x0, oy = box.y0, toM = (x, y) => ({ x: (x - ox) * mpu, z: (y - oy) * mpu });
  // every line weight that pairs up at wall thickness; on each wall line the heaviest pieces are wall, lighter ones in line are glazing
  const all = [], allOpen = [], wallW = autoWeight(ws) || 1, thinLim = Math.min(0.4, wallW * 0.8), plain = wallW < 0.4;
  // walls drawn as solid shapes: their edges paired at wall thickness. Solid squares standing alone are columns.
  const dark = c => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || ''); return m && (parseInt(m[1], 16) * 0.3 + parseInt(m[2], 16) * 0.59 + parseInt(m[3], 16) * 0.11) < 190 }, area = p => Math.abs(p.reduce((t, [a, b]) => t + a[0] * b[1] - b[0] * a[1], 0)) / 2;
  const fillS = [], cols = []; for (const f of data.fills || []) { if (!f.p || !dark(f.c) || isRed(f.c) || f.x0 < box.x0 || f.x1 > box.x1 || f.y0 < box.y0 || f.y1 > box.y1) continue; const w = (f.x1 - f.x0) * mpu, h = (f.y1 - f.y0) * mpu;
    if (w > 0.14 && h > 0.14 && w < 1.05 && h < 1.05 && Math.abs(w - h) < 0.35 * Math.max(w, h) && area(f.p) > 0.93 * (f.x1 - f.x0) * (f.y1 - f.y0)) { const C = toM((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2); if (!cols.some(c => Math.hypot(c.x - C.x, c.z - C.z) < 0.1)) cols.push({ ...C, s: Math.round((w + h) / 2 * 100) / 100 }); continue }
    if (Math.max(w, h) < 0.3) continue; for (const [a, b] of f.p) if (Math.hypot(b[0] - a[0], b[1] - a[1]) * mpu > 0.05) fillS.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], w: 50 }) }
  if (fillS.length) { const r = detect({ segs: fillS, arcs: [] }, box, mpu, { weight: 50, weightTol: 1, tMin: 0.07, tMax: 0.42 }), sum = ws => ws.reduce((t, x) => t + Math.hypot(x.x1 - x.x0, x.z1 - x.z0), 0), fl = sum(r.walls.filter(x => !x.col)), hv = sum(detect(data, box, mpu, { weight: wallW, weightTol: 0.02, tMin: 0.05 }).walls.filter(x => !x.col));
    // solid walls outrank outlines only where most of the walls are drawn solid; a few filled pieces among outlined walls are just wall
    if (fl > 10) for (const x of r.walls) all.push({ ...x, lw: fl > hv * 0.6 ? 50 : wallW, thin: false }) }
  for (const g of ws) { if (g.len < 4) continue; const thin = g.w < thinLim, r = detect(data, box, mpu, { weight: g.w, weightTol: 0.02, tMin: 0.05 });
    // thin lines pair up in hatching and furniture too, so only long thin runs count (window bands drawn thin)
    for (const x of r.walls) { if (thin && (x.col || Math.hypot(x.x1 - x.x0, x.z1 - x.z0) < 1.5)) continue; all.push({ ...x, lw: g.w, thin }) }
    if (!thin) for (const o of r.openings) allOpen.push(o) }
  // opening tags (D1, W3 …) in metres
  const tags = s.items.filter(i => /^[A-Z]?[DW]\d{1,3}[A-Z]?$/i.test(i.s)).map(i => ({ s: i.s.toUpperCase(), k: i.s.toUpperCase().replace(/^[A-Z](?=[DW])/, '')[0], ...toM(i.x + i.w / 2, i.y - i.h / 2) }));
  const ROOM = /\b(BED|BEDROOM|BATH|BATHROOM|KITCHEN|LIVING|DINING|OFFICE|ROOM|STORE|STORAGE|CLASS|CLASSROOM|TOILET|W\.?C|HALL|LOBBY|LOUNGE|STUDY|LAUNDRY|GARAGE|PORCH|CLOSET|PANTRY|CORRIDOR|LAB|LIBRARY|RECEPTION|WAITING|STAGE|PASSAGE|FOYER|VERANDAH?|PATIO|WARD|PHARMACY)\b/i;
  const labels = s.items.filter(i => (i.h >= 8 || i.h * mpu > 0.16 && ROOM.test(i.s)) && (/[A-Z]{3,}/.test(i.s) || /^[A-Z][a-z]/.test(i.s) && ROOM.test(i.s)) && i.s.length <= 30 && !/PLAN|SCALE|SLAB|CONCRETE|FINISH|MESH|COLOR|CLIENT|NOTE|SEE |DETAIL|SECTION/i.test(i.s) && i.x < box.x1).map(i => ({ s: i.s.toUpperCase(), h: i.h * mpu, rot: !!i.rot, ...toM(i.x, i.y) }));
  const pieces = all.map(w => ({ ...line(w), kind: w.col ? 'pier' : 'wall' }));
  const opens = allOpen.map(o => ({ ...line(o), kind: o.kind }));
  // every drawn line in metres, by direction, to check what is drawn in a gap between two wall pieces
  const raw = {}; for (const g of data.segs) { if (g.x0 < box.x0 || g.x0 > box.x1 || g.y0 < box.y0 || g.y0 > box.y1) continue; const A = toM(g.x0, g.y0), B = toM(g.x1, g.y1); if (Math.hypot(B.x - A.x, B.z - A.z) < 0.05) continue;
    const l = line({ x0: A.x, z0: A.z, x1: B.x, z1: B.z }); l.w = g.w; (raw[l.deg] ||= []).push(l) }
  // points along door swings: short chords and curves, to tell which end a door hangs from and which side it opens to
  const cell = 1.2, sg = new Map(), sp = (x, z) => { const k = Math.floor(x / cell) + ',' + Math.floor(z / cell); (sg.get(k) || sg.set(k, []).get(k)).push([x, z]) };
  for (const g of data.segs) { if (Math.hypot(g.x1 - g.x0, g.y1 - g.y0) * mpu > 0.4) continue; for (const [x, y] of [[g.x0, g.y0], [g.x1, g.y1]]) { const P = toM(x, y); sp(P.x, P.z) } }
  const curves = data.arcs.filter(c => c.a && c.r * mpu > 0.35 && c.r * mpu < 2.2).map(c => [toM(...c.a), toM(...c.b)]);
  const swings = { near(x, z, r) { const out = []; for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++) { const l = sg.get(i + ',' + j); if (l) out.push(...l) } return out }, curves };
  // an open door leaf is two close lines too, but a swing starts at its tip: that is a door, not a bit of wall
  const leaves = swings.leaves = [];
  for (let i = pieces.length - 1; i >= 0; i--) { const p = pieces[i], L = p.b - p.a; if (p.kind === 'wall' && L > 0.55 && L < 1.3 && p.t < 0.125) { const q = swingOf(swings, p.deg, p.v, p.a, p.b, ['a', 'b'], 0.07); if (!q.sw) continue; pieces.splice(i, 1); const H = pt(p.deg, q.hs === 'a' ? p.a : p.b, p.v), T = pt(p.deg, q.hs === 'a' ? p.b : p.a, p.v), t = p.deg * Math.PI / 180; leaves.push({ H, d: { x: (T.x - H.x) / L, z: (T.z - H.z) / L }, n: { x: -Math.sin(t) * q.sw, z: Math.cos(t) * q.sw }, w: L }) } }
  // leaves drawn in thinner lines than the walls
  for (const [deg, l] of Object.entries(raw)) { const seen = new Set(), c = l.filter(r => { if (r.b - r.a < 0.55 || r.b - r.a > 1.3) return false; const k = Math.round(r.a * 100) + ',' + Math.round(r.b * 100) + ',' + Math.round(r.v * 100); return !seen.has(k) && seen.add(k) }).sort((p, q) => p.v - q.v); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length && c[j].v - c[i].v < 0.085; j++) { const p = c[i], r = c[j]; if (r.v - p.v < 0.02 || Math.abs(p.a - r.a) > 0.03 || Math.abs(p.b - r.b) > 0.03) continue; const a = (p.a + r.a) / 2, b = (p.b + r.b) / 2, v = (p.v + r.v) / 2, L = b - a, M = pt(+deg, (a + b) / 2, v); if (leaves.some(q => Math.hypot(q.H.x + q.d.x * q.w / 2 - M.x, q.H.z + q.d.z * q.w / 2 - M.z) < 0.15)) continue; const q = swingOf(swings, +deg, v, a, b, ['a', 'b'], 0.07); if (!q.sw) continue;
    const H = pt(+deg, q.hs === 'a' ? a : b, v), T = pt(+deg, q.hs === 'a' ? b : a, v), t = deg * Math.PI / 180; leaves.push({ H, d: { x: (T.x - H.x) / L, z: (T.z - H.z) / L }, n: { x: -Math.sin(t) * q.sw, z: Math.cos(t) * q.sw }, w: L }) } }
  // where every line has one weight, glass is told from wall by the line drawn down its middle
  if (plain) for (const p of pieces) { const mid = (raw[p.deg] || []).filter(r => Math.abs(r.v - p.v) < p.t * 0.25 + 0.005 && r.b > p.a && r.a < p.b).map(r => [Math.max(r.a, p.a), Math.min(r.b, p.b)]).sort((a, b) => a[0] - b[0]); let c = 0, e = p.a; for (const [a, b] of mid) if (b > e) { c += b - Math.max(a, e); e = b } if (p.b - p.a > 0.4 && c > 0.8 * (p.b - p.a)) p.kind = 'glass'; else if (p.b - p.a > 0.4 && pieces.some(q => q.deg === p.deg && q.t > 1.5 * p.t && Math.abs(q.v - p.v) < q.t * 0.35 && (Math.abs(q.a - p.b) < 0.1 || Math.abs(q.b - p.a) < 0.1))) p.kind = 'glass' }
  const buildings = groupPieces(pieces, raw).map(ps => assemble(ps, opens, tags, raw, swings)).filter(b => b.walls.length >= (minLen ? 4 : 1) && b.len >= minLen);
  // name each building: a big BLOCK label inside, else a PLAN title just below it, else the sheet title
  for (const b of buildings) {
    const inside = s.items.filter(i => /^BLOCK\s+[A-Z0-9]+$/i.test(i.s)).map(i => ({ i, ...toM(i.x, i.y) })).filter(p => p.x >= b.bbox.x0 && p.x <= b.bbox.x1 && p.z >= b.bbox.z0 && p.z <= b.bbox.z1).sort((a, c) => c.i.h - a.i.h)[0];
    const below = s.items.filter(i => /PLAN/i.test(i.s) && i.x < box.x1).map(i => ({ i, ...toM(i.x, i.y) })).filter(p => p.z > b.bbox.z1 - 0.3 && p.z < b.bbox.z1 + 160 * mpu && p.x + p.i.w * mpu > b.bbox.x0 - 2 && p.x < b.bbox.x1 + 2).sort((a, c) => a.z - c.z)[0];
    b.floor = floorOf(below ? below.i.s : '') ?? floorOf(s.title); b.cols = cols.filter(c => c.x > b.bbox.x0 - 0.6 && c.x < b.bbox.x1 + 0.6 && c.z > b.bbox.z0 - 0.6 && c.z < b.bbox.z1 + 0.6);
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
function groupPieces(ps, raw = {}) {
  const par = ps.map((_, i) => i), f = i => par[i] === i ? i : (par[i] = f(par[i])), cell = 3, grid = new Map();
  const ends = p => { const A = pt(p.deg, p.a, p.v), B = pt(p.deg, p.b, p.v); return [A, B] };
  ps.forEach((p, i) => { const [A, B] = ends(p); p._A = A; p._B = B; for (let a = Math.floor(Math.min(A.x, B.x) / cell); a <= Math.floor(Math.max(A.x, B.x) / cell); a++) for (let b = Math.floor(Math.min(A.z, B.z) / cell); b <= Math.floor(Math.max(A.z, B.z) / cell); b++) { const k = a + ',' + b; (grid.get(k) || grid.set(k, []).get(k)).push(i) } });
  const sd = (P, p) => { const dx = p._B.x - p._A.x, dz = p._B.z - p._A.z, L2 = dx * dx + dz * dz; let t = L2 ? ((P.x - p._A.x) * dx + (P.z - p._A.z) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(P.x - p._A.x - dx * t, P.z - p._A.z - dz * t) };
  const near = (p, q) => Math.min(sd(p._A, q), sd(p._B, q), sd(q._A, p), sd(q._B, p)) < 1.2;
  for (const [k, list] of grid) { const [a, b] = k.split(',').map(Number), cand = new Set(); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get((a + i) + ',' + (b + j)) || []) cand.add(q); for (const i of list) for (const j of cand) if (j > i && f(i) !== f(j) && near(ps[i], ps[j])) par[f(i)] = f(j) }
  // two pieces of one wall line with a window drawn between them belong together too
  const by = new Map(); ps.forEach((p, i) => { const k = p.deg; (by.get(k) || by.set(k, []).get(k)).push(i) });
  for (const ix of by.values()) { ix.sort((i, j) => ps[i].v - ps[j].v || ps[i].a - ps[j].a); for (let m = 0; m < ix.length; m++) for (let n = m + 1; n < ix.length && ps[ix[n]].v - ps[ix[m]].v < 0.06; n++) { let p = ps[ix[m]], q = ps[ix[n]]; if (p.a > q.a) [p, q] = [q, p]; const g = q.a - p.b; if (g < 0.5 || g > 4 || f(ix[m]) === f(ix[n]) || p.thin || q.thin) continue; const on = (raw[p.deg] || []).filter(r => Math.abs(r.v - p.v) < p.t / 2 + 0.03 && r.b > p.b + 0.05 && r.a < q.a - 0.05); let c = 0, e = p.b; for (const r of on.sort((a, b) => a.a - b.a)) { const b = Math.min(r.b, q.a); if (b > e) { c += b - Math.max(r.a, e); e = b } } if (c > 0.85 * g && on.some(r => Math.abs(r.v - p.v) < p.t * 0.3 && r.b - r.a > 0.5)) par[f(ix[m])] = f(ix[n]) } }
  const G = {}; ps.forEach((p, i) => (G[f(i)] ||= []).push(p)); return Object.values(G);
}

// join the pieces on each wall line into whole walls with their doors and windows
// hinge end ('a' start, 'b' end of the gap) and side (1 or -1 across the wall) of a door drawn in the gap a–b of a wall line
function swingOf(sw, deg, v, a, b, ends = ['a', 'b'], tol = 0.16) {
  let best = null; const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  for (const e of ends) { const u0 = e === 'a' ? a : b, du = e === 'a' ? 1 : -1, H = pt(deg, u0, v), w = b - a, P = sw.near(H.x, H.z, w * 1.2);
    for (const side of [1, -1]) { let n = 0; const seen = new Set(), rs = [[], [], [], []];
      for (const [x, z] of P) { const X = ((x - H.x) * c + (z - H.z) * s) * du, Y = (-(x - H.x) * s + (z - H.z) * c) * side, r = Math.hypot(X, Y); if (X < 0.1 * w || Y < 0.2 * w || r < (1 - tol) * w || r > (1 + tol) * w) continue; const k = Math.round(Math.atan2(Y, X) * 14); if (!seen.has(k)) { seen.add(k); n++ } rs[Math.max(0, Math.min(3, Math.floor((Math.atan2(Y, X) - 0.2) / 0.32)))].push(r / w) }
      // a real swing runs the whole quarter circle at one radius; a socket symbol or a letter beside the wall does not
      if (!rs.every(l => l.length)) n = 0; else { const all = rs.flat().sort((p, q) => p - q), m = all[all.length >> 1]; if (!rs.every(l => l.some(r => Math.abs(r - m) < 0.08))) n = 0 }
      for (const [A, B] of sw.curves) for (const [p, q] of [[A, B], [B, A]]) { const X1 = ((p.x - H.x) * c + (p.z - H.z) * s) * du, Y1 = (-(p.x - H.x) * s + (p.z - H.z) * c) * side, X2 = ((q.x - H.x) * c + (q.z - H.z) * s) * du, Y2 = (-(q.x - H.x) * s + (q.z - H.z) * c) * side; if (Math.abs(X1 - w) < 0.2 * w && Math.abs(Y1) < 0.2 * w && Math.abs(X2) < 0.2 * w && Math.abs(Y2 - w) < 0.25 * w) n += 12 }
      if (n >= 5 && (!best || n > best.n)) best = { n, hs: e, sw: side } } }
  return best ? { hs: best.hs, sw: best.sw } : {};
}
function assemble(ps, opens, tags, raw = {}, swings = null) {
  const lines = []; // cluster by direction and offset
  for (const p of [...ps].sort((a, b) => a.deg - b.deg || a.v - b.v)) { const L = lines.find(l => l.deg === p.deg && Math.abs(l.v - p.v) < 0.13); if (L) L.ps.push(p); else lines.push({ deg: p.deg, v: p.v, ps: [p] }) }
  const tagAt = (P, r = 1.6) => { let best = null, bd = r; for (const t of tags) { const d = Math.hypot(t.x - P.x, t.z - P.z); if (d < bd) { bd = d; best = t } } return best };
  const markAt = (P, k, r = 2.4) => { let best = null, bd = r; for (const t of tags) { if (t.k !== k) continue; const d = Math.hypot(t.x - P.x, t.z - P.z); if (d < bd) { bd = d; best = t.s } } return best };
  const walls = [];
  for (const L of lines) {
    const maxW = Math.max(...L.ps.map(p => p.lw || 0)); for (const p of L.ps) if (p.kind === 'wall' && (p.lw || 0) < maxW - 0.1) p.kind = 'glass';
    // a short block whose long sides are drawn lighter than the walls is a window frame between two jambs
    for (const p of L.ps) { if (p.kind === 'glass' || p.b - p.a < 0.4 || p.b - p.a > 3.5) continue; const f = (raw[L.deg] || []).filter(r => Math.abs(r.a - p.a) < 0.04 && Math.abs(r.b - p.b) < 0.04 && Math.abs(r.v - p.v) < p.t / 2 + 0.03); if (f.length > 1 && f.every(r => r.w < maxW * 0.75) && new Set(f.map(r => Math.round(r.v * 25))).size > 1) { p.kind = 'glass'; p.sure = true } }
    // frames with no block behind them yet: both faces lighter than the wall, with the same start and end, butting on a wall end
    { const sol = L.ps.filter(p => p.kind !== 'glass'); if (sol.length) { const T = sol.reduce((m, p) => Math.max(m, p.b - p.a) === m ? m : p.b - p.a, 0), t0 = sol.find(p => p.b - p.a === T)?.t || 0.15, v0 = sol.find(p => p.b - p.a === T)?.v ?? L.v, fr = new Map(); for (const r of raw[L.deg] || []) { const l = r.b - r.a; if (l < 0.4 || l > 3.5 || !(r.w < maxW * 0.75) || Math.abs(Math.abs(r.v - v0) - t0 / 2) > 0.035) continue; const k = Math.round(r.a * 40) + ',' + Math.round(r.b * 40), f = fr.get(k) || fr.set(k, { a: r.a, b: r.b, s: new Set() }).get(k); f.s.add(Math.sign(r.v - v0)) }
      const pd = (L.deg + 90) % 180, pq = pd * Math.PI / 180, jamb = u => { const Q = pt(L.deg, u, v0), P = line({ x0: Q.x, z0: Q.z, x1: Q.x + Math.cos(pq), z1: Q.z + Math.sin(pq) }); return (raw[pd] || []).some(r => Math.abs(r.v - P.v) < 0.03 && Math.abs(r.b - r.a - t0) < 0.05 && Math.abs((r.a + r.b) / 2 - P.a) < 0.06) }, real = [...fr.values()].filter(f => f.s.size > 1 && jamb(f.a) && jamb(f.b)); for (const p of L.ps) if (p.kind === 'glass' && real.some(f => Math.abs(f.a - p.a) < 0.05 && Math.abs(f.b - p.b) < 0.05)) p.sure = true;
      const fs = real.filter(f => !L.ps.some(p => p.kind === 'glass' && p.a < f.b - 0.1 && p.b > f.a + 0.1) && !sol.some(p => p.a < f.b - 0.1 && p.b > f.a + 0.1)), ok = new Set(); for (let n = 0; n < 4; n++) for (const f of fs) if (!ok.has(f) && (sol.some(p => Math.abs(p.b - f.a) < 0.1 || Math.abs(p.a - f.b) < 0.1) || [...ok].some(q => Math.abs(q.b - f.a) < 0.06 || Math.abs(q.a - f.b) < 0.06))) ok.add(f);
      for (const f of ok) L.ps.push({ deg: L.deg, v: v0, a: f.a, b: f.b, t: t0, kind: 'glass', sure: true, lw: maxW * 0.5 }) } }
    if (L.ps.every(p => p.thin)) { if (!L.ps.some(p => tagAt(pt(L.deg, (p.a + p.b) / 2, L.v), 2.5)?.k === 'W')) continue; for (const p of L.ps) p.kind = 'glass' }
    const wallPs = L.ps.filter(p => p.kind !== 'glass'); if (!wallPs.length) { const anyW = L.ps.some(p => tagAt(pt(L.deg, (p.a + p.b) / 2, L.v), 1.3)?.k === 'W'); if (!anyW) continue }
    const v = (wallPs.length ? wallPs : L.ps).reduce((s, p) => s + p.v * (p.b - p.a), 0) / (wallPs.length ? wallPs : L.ps).reduce((s, p) => s + (p.b - p.a), 0);
    const tl = {}; for (const p of wallPs) { const k = Math.round(p.t * 100); tl[k] = (tl[k] || 0) + (p.b - p.a) } const tk = Object.entries(tl).sort((a, b) => b[1] - a[1])[0]; const t = tk ? +tk[0] / 100 : 0.15;
    const lo = opens.filter(o => o.deg === L.deg && Math.abs(o.v - L.v) < 0.2);
    const iv = L.ps.map(p => ({ a: p.a, b: p.b, glass: p.kind === 'glass', sure: p.sure })).sort((a, b) => a.a - b.a);
    // a window's frame: lines on two or more faces that start and stop exactly where the wall does
    const framed = (a, b) => { const o = new Set(); for (const r of raw[L.deg] || []) if (Math.abs(r.a - a) < 0.035 && Math.abs(r.b - b) < 0.035 && Math.abs(r.v - v) < t / 2 + 0.04) o.add(Math.round(r.v * 25)); return o.size > 1 };
    // chains: keep joining while the gap is small or is a recognised opening
    let ch = null; const chains = [];
    for (const x of iv) {
      if (ch && (x.a - ch.b <= 0.7 || (x.a - ch.b < 4 && framed(ch.b, x.a)) || lo.some(o => o.a <= ch.b + 0.15 && o.b >= x.a - 0.15) || (x.a - ch.b <= 3.2 && tagAt(pt(L.deg, (ch.b + x.a) / 2, v), 1.4)) || (swings && x.a - ch.b < 2.4 && swingOf(swings, L.deg, v, ch.b, x.a).sw))) { ch.b = Math.max(ch.b, x.b); ch.iv.push(x) }
      else { ch = { a: x.a, b: x.b, iv: [x] }; chains.push(ch) }
    }
    // a longer gap along the same wall where lines are still drawn on the wall's faces (fittings against it, a wall drawn
    // lighter): carry the wall through, as a window or door if one is marked there
    const faces = (raw[L.deg] || []).filter(r => Math.abs(r.v - v) <= t / 2 + 0.08);
    // lines running through a gap inside the wall's thickness: a window's glass
    const through = (a, b, mid = t / 2 + 0.03) => { let c = 0, e = a; for (const r of (raw[L.deg] || []).filter(r => Math.abs(r.v - v) < mid && r.b > a && r.a < b).sort((p, q) => p.a - q.a)) { const z = Math.min(r.b, b); if (z > e) { c += z - Math.max(r.a, e); e = z } } return c > 0.8 * (b - a) };
    // doors drawn swinging in a gap: one across it, a double door meeting in the middle, or two single doors with a column between
    const doorsIn = (a, b) => { if (!swings || b - a < 0.55) return null; const w = b - a, one = swingOf(swings, L.deg, v, a, b); if (w < 1.5 && one.sw) return { n: 1 }; const at = (p, q, e) => { const r = swingOf(swings, L.deg, v, p, q); return r.sw ? r : null }; if (w > 1.2 && w < 2.6) { const p = at(a, a + w / 2), q = at(b - w / 2, b); if (p && q && p.hs === 'a' && q.hs === 'b' && p.sw === q.sw) return { n: 2, sw: p.sw } } if (w > 1.55 && w < 3.4) for (let d = 0.7; d <= 1.25; d += 0.05) { if (2 * d > w - 0.05) break; const p = at(a, a + d), q = at(b - d, b); if (p && q) return { n: 2, pair: d, p, q } } return one.sw && w < 1.7 ? { n: 1 } : null };
    for (let k = 0; k + 1 < chains.length; k++) { const c1 = chains[k], c2 = chains[k + 1], g = c2.a - c1.b; if (g <= 0.7 || g > 4.5) continue;
      const iv = faces.filter(r => r.b > c1.b && r.a < c2.a).map(r => [Math.max(r.a, c1.b), Math.min(r.b, c2.a)]).sort((p, q) => p[0] - q[0]); let cov = 0, e = c1.b; for (const [p, q] of iv) { if (q > e) { cov += q - Math.max(p, e); e = q } }
      if (cov < 0.6 * g) continue; const tg = tagAt(pt(L.deg, (c1.b + c2.a) / 2, v), 1.6);
      if (tg?.k !== 'D') { const mid = []; if (!tg) for (const r of (raw[L.deg] || []).filter(r => Math.abs(r.v - v) < t * 0.3 && r.b > c1.b && r.a < c2.a).sort((p, q) => p.a - q.a)) { const a = Math.max(r.a, c1.b), b = Math.min(r.b, c2.a), l = mid[mid.length - 1]; if (l && a - l[1] < 0.12) l[1] = Math.max(l[1], b); else mid.push([a, b]) }
        // glass drawn down the middle of parts of the gap: windows there, wall between
        let at = c1.b; for (const [a, b] of mid.filter(m => m[1] - m[0] >= 0.6)) { if (a - at > 0.05) c1.iv.push({ a: at, b: a, glass: false }); c1.iv.push({ a, b, glass: true, sure: true }); at = b } if (c2.a - at > 0.02) c1.iv.push({ a: at, b: c2.a, glass: tg?.k === 'W' }) }
      c1.b = c2.b; c1.iv.push(...c2.iv); chains.splice(k + 1, 1); k--; }
    for (const c of chains) {
      // window runs hanging past the last solid piece are leader or extension lines unless a window tag sits beside them
      const sol = c.iv.filter(x => !x.glass);
      if (sol.length) { const sa = Math.min(...sol.map(x => x.a)), sb = Math.max(...sol.map(x => x.b));
        c.iv = c.iv.filter(x => !x.glass || (x.sure && x.b > sa - 0.06 && x.a < sb + 0.06) || (x.b > sa + 0.05 && x.a < sb - 0.05) || tagAt(pt(L.deg, (x.a + x.b) / 2, v), 1.5)?.k === 'W');
        c.a = Math.min(...c.iv.map(x => x.a)); c.b = Math.max(...c.iv.map(x => x.b)) }
      if (c.b - c.a < 0.6) continue;
      if (!c.iv.some(x => !x.glass) && !c.iv.some(x => tagAt(pt(L.deg, (x.a + x.b) / 2, v), 1.3))) continue;
      const ops = [], pieces0 = (a, b) => { const c = new Map(); for (const r of raw[L.deg] || []) if (Math.abs(r.v - v) < t / 2 + 0.03 && r.a > a - 0.1 && r.b < b + 0.1 && r.b - r.a > 0.3 && r.b - r.a < (b - a) * 0.6) { const k = r.a.toFixed(2) + '|' + r.b.toFixed(2); (c.get(k) || c.set(k, new Set()).get(k)).add(Math.round(r.v * 50)) } return [...c.values()].filter(q => q.size > 2).length > 1 };
      // windows: glazing runs (mullion breaks under 0.3 m joined)
      const gl = c.iv.filter(x => x.glass).sort((a, b) => a.a - b.a), gm = [];
      for (const g of gl) { const l = gm[gm.length - 1]; if (l && g.a - l.b < 0.3 && !(g.sure && l.sure && g.a - l.b > -0.04)) { l.b = Math.max(l.b, g.b); l.sure ||= g.sure } else gm.push({ a: g.a, b: g.b, sure: g.sure }) }
      for (const g of gm) if (g.b - g.a >= 0.4) ops.push({ kind: 'window', a: g.a, b: g.b, src: g.sure ? 'glass' : 'glazing' });
      // gaps between pieces: doors and windows
      const solid = c.iv.slice().sort((a, b) => a.a - b.a); let reach = solid[0].b;
      for (let i = 1; i < solid.length; i++) { const x = solid[i]; if (x.a - reach >= 0.55 && !ops.some(o => o.a < x.a && o.b > reach)) { const P = pt(L.deg, (reach + x.a) / 2, v), tg = tagAt(P), d = lo.find(o => o.a <= reach + 0.15 && o.b >= x.a - 0.15), seen = doorsIn(reach, x.a) ? 'door' : framed(reach, x.a) && x.a - reach < 4 && tg?.k !== 'D' ? 'window' : !tg && through(reach, x.a) ? 'window' : null; ops.push({ kind: seen === 'door' ? 'door' : tg ? (tg.k === 'D' ? 'door' : 'window') : seen ? seen : d ? d.kind : (x.a - reach <= 1.3 ? 'door' : 'window'), a: reach, b: x.a, src: tg ? 'tag' : 'gap', lit: framed(reach, x.a) }) } reach = Math.max(reach, x.b) }
      // a short unmarked run of thin lines is an open door leaf or a fitting, not a window
      for (let i = ops.length - 1; i >= 0; i--) { const o = ops[i]; if (o.src !== 'glazing' || o.b - o.a >= 1.1 || markAt(pt(L.deg, (o.a + o.b) / 2, v), 'W')) continue; const w = c.iv.filter(x => !x.glass); if (!(o.b - o.a < 0.95 && w.some(x => Math.abs(x.b - o.a) < 0.09) && w.some(x => Math.abs(x.a - o.b) < 0.09) && through(o.a, o.b))) ops.splice(i, 1) }
      // a window mark beside an unbroken wall with glass lines drawn inside it: a window above the height the plan is cut at
      for (const g of tags) { if (g.k !== 'W') continue; const q = line({ x0: g.x, z0: g.z, x1: g.x + Math.cos(L.deg * Math.PI / 180), z1: g.z + Math.sin(L.deg * Math.PI / 180) }), u = Math.min(q.a, q.b), off = Math.abs(q.v - v); if (off > 1.3 || off < t / 2 || u < c.a || u > c.b || ops.some(o => o.a < u + 0.5 && o.b > u - 0.5)) continue;
        // a pane is three or more lines of the same length side by side; a dashed grid line is not
        const pane = new Map(); for (const r of raw[L.deg] || []) if (Math.abs(r.v - v) < t / 2 + 0.03 && r.b - r.a > 0.3 && r.b - r.a < 5) { const k = r.a.toFixed(2) + '|' + r.b.toFixed(2), m = pane.get(k) || pane.set(k, { a: r.a, b: r.b, o: new Set() }).get(k); m.o.add(Math.round(r.v * 50)) }
        const runs = []; for (const r of [...pane.values()].filter(m => m.o.size > 2).sort((p, q) => p.a - q.a)) { const l = runs[runs.length - 1]; if (l && r.a - l.b < 0.3) l.b = Math.max(l.b, r.b); else runs.push({ a: r.a, b: r.b }) }
        const r = runs.find(r => r.a < u + 0.6 && r.b > u - 0.6 && r.b - r.a > 0.4 && r.b - r.a < 5); if (r && !ops.some(o => o.a < r.b && o.b > r.a)) ops.push({ kind: 'window', a: Math.max(r.a, c.a + 0.05), b: Math.min(r.b, c.b - 0.05), src: 'tag' }) }
      ops.sort((p, q) => p.a - q.a);
      // one wide opening with a door mark beside its middle and no window mark: a shutter or folding door, not glass
      for (const o of ops) if (o.kind === 'window' && o.b - o.a > 2.5) { const M = pt(L.deg, (o.a + o.b) / 2, v), N = k => Math.min(9, ...tags.filter(g => g.k === k).map(g => { const q = line({ x0: g.x, z0: g.z, x1: g.x + Math.cos(L.deg * Math.PI / 180), z1: g.z + Math.sin(L.deg * Math.PI / 180) }), u = Math.min(q.a, q.b); return Math.abs(u - (o.a + o.b) / 2) < (o.b - o.a) * 0.25 && Math.abs(q.v - v) < 2.6 ? Math.abs(q.v - v) : 9 })); if (N('D') < 9 && N('D') < N('W') && !pieces0(o.a, o.b)) { o.kind = 'door'; o.src = 'wide' } }
      // a run read as glass but with doors drawn swinging in it
      for (const o of ops) if (o.kind === 'window' && o.src !== 'tag' && doorsIn(o.a, o.b)) o.kind = 'door';
      for (const o of ops.slice()) if (o.kind === 'door' && o.b - o.a > 1.55) { const d = doorsIn(o.a, o.b); if (d?.pair) ops.splice(ops.indexOf(o), 1, { ...o, b: o.a + d.pair, sg: d.p }, { ...o, a: o.b - d.pair, sg: d.q }); else if (d?.n === 2) o.sg = { hs: 'a', sw: d.sw } }
      const A = pt(L.deg, c.a, v), B = pt(L.deg, c.b, v);
      walls.push({ x1: A.x, y1: A.z, x2: B.x, y2: B.z, t: Math.max(0.1, Math.min(0.35, t)), openings: ops.map(o => ({ kind: o.kind, off: (o.a + o.b) / 2 - c.a, w: o.b - o.a, src: o.src, lit: o.lit, ...(o.kind === 'door' && swings ? { ...(o.sg || swingOf(swings, L.deg, v, o.a, o.b)), ...(o.b - o.a > 1.55 ? { two: [0.82, 0.9, 0.98, 1.05].map(w => [swingOf(swings, L.deg, v, o.a, o.a + w), swingOf(swings, L.deg, v, o.b - w, o.b)]).sort((p, q) => (q[0].sw ? 1 : 0) + (q[1].sw ? 1 : 0) - (p[0].sw ? 1 : 0) - (p[1].sw ? 1 : 0))[0] } : {}) } : {}), tag: markAt(pt(L.deg, (o.a + o.b) / 2, v), o.kind === 'door' ? 'D' : 'W') })), deg: L.deg });
    }
  }
  // a short piece running right alongside a longer wall is part of that wall's drawing (a pier, a frame): drop it
  for (let i = walls.length - 1; i >= 0; i--) { const w = walls[i], L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1); if (L < 1e-6 || (L < 1.2 && w.openings.length)) continue; const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L, mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2;
    if (walls.some(o => { if (o === w) return false; const M = Math.hypot(o.x2 - o.x1, o.y2 - o.y1); if (M <= L) return false; const vx = (o.x2 - o.x1) / M, vy = (o.y2 - o.y1) / M; if (Math.abs(ux * vy - uy * vx) > 0.1) return false;
      const along = (mx - o.x1) * vx + (my - o.y1) * vy, off = Math.abs(-(mx - o.x1) * vy + (my - o.y1) * vx), lap = Math.min(M, along + L / 2) - Math.max(0, along - L / 2); return L < 1.2 ? along > -0.3 && along < M + 0.3 && off < (w.t + o.t) / 2 + 0.3 : lap > 0.7 * L && off < (w.t + o.t) / 2 + 0.12 })) walls.splice(i, 1) }
  // a wall end closed off by its own end line, with nothing drawn beyond it, really does stop there
  const stops = (x, y, ux, uy, t, ext) => { const deg = Math.round((Math.atan2(uy, ux) * 180 / Math.PI + 360) % 180) % 180, L0 = line({ x0: x, z0: y, x1: x + ux, z1: y + uy }), u = L0.a === line({ x0: x, z0: y, x1: x, z1: y }).a ? L0.a : L0.b, fw = L0.a === u ? 1 : -1, lo = fw > 0 ? u + 0.06 : u - ext + 0.06, hi = fw > 0 ? u + ext - 0.06 : u - 0.06; let c = 0, e = lo; for (const r of (raw[L0.deg] || []).filter(r => Math.abs(r.v - L0.v) < t / 2 + 0.04 && r.b > lo && r.a < hi).sort((p, q) => p.a - q.a)) { const b = Math.min(r.b, hi); if (b > e) { c += b - Math.max(r.a, e); e = b } } if (c > 0.5 * (hi - lo)) return false;
    const pd = (L0.deg + 90) % 180, P = line({ x0: x, z0: y, x1: x + Math.cos(pd * Math.PI / 180), z1: y + Math.sin(pd * Math.PI / 180) }), pu = P.a; return (raw[pd] || []).some(r => Math.abs(r.v - P.v) < 0.05 && r.b - r.a > t * 0.7 && r.b - r.a < t + 0.3 && r.a < pu + 0.06 && r.b > pu - 0.06) };
  heal(walls, tagAt, stops);
  settleDoors(walls, swings?.leaves || [], tags, raw);
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9, len = 0; for (const w of walls) { x0 = Math.min(x0, w.x1, w.x2); x1 = Math.max(x1, w.x1, w.x2); z0 = Math.min(z0, w.y1, w.y2); z1 = Math.max(z1, w.y1, w.y2); len += Math.hypot(w.x2 - w.x1, w.y2 - w.y1) }
  return { walls, bbox: { x0, z0, x1, z1 }, len };
}

// every door leaf drawn open is one door: its hinge, width and the way it closes are all there. Use that to put the doors right:
// the width of a door that swallowed a column, a door nobody found, and a gap with no leaf that is only a way through.
function settleDoors(walls, all, tags, raw) {
  const U = w => { const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1e-9; return { L, x: (w.x2 - w.x1) / L, y: (w.y2 - w.y1) / L } }, doorsOf = () => walls.flatMap(w => w.openings.filter(o => o.kind === 'door').map(o => ({ w, o })));
  const bx = { x0: Math.min(...walls.map(w => Math.min(w.x1, w.x2))) - 1, x1: Math.max(...walls.map(w => Math.max(w.x1, w.x2))) + 1, z0: Math.min(...walls.map(w => Math.min(w.y1, w.y2))) - 1, z1: Math.max(...walls.map(w => Math.max(w.y1, w.y2))) + 1 };
  const leaves = all.filter(l => l.H.x > bx.x0 && l.H.x < bx.x1 && l.H.z > bx.z0 && l.H.z < bx.z1).map(l => ({ ...l, m: { x: l.H.x + l.n.x * l.w / 2, z: l.H.z + l.n.z * l.w / 2 } }));
  const sit = (w, l) => { const u = U(w); if (Math.abs(u.x * l.n.z - u.y * l.n.x) > 0.12) return null; const off = Math.abs(-(l.m.x - w.x1) * u.y + (l.m.z - w.y1) * u.x); return { u, off, at: (l.m.x - w.x1) * u.x + (l.m.z - w.y1) * u.y } };
  const turn = (w, o, l) => { const u = U(w), h = (l.H.x - w.x1) * u.x + (l.H.z - w.y1) * u.y; o.hs = h < o.off ? 'a' : 'b'; o.sw = -l.d.x * u.y + l.d.z * u.x > 0 ? 1 : -1 };
  const taken = new Map();
  for (const l of leaves) { let b = null; for (const { w, o } of doorsOf()) { const q = sit(w, l); if (!q || q.off > 0.3) continue; const lap = Math.min(q.at + l.w / 2, o.off + o.w / 2) - Math.max(q.at - l.w / 2, o.off - o.w / 2); if (lap > l.w * 0.5 && (!b || lap > b.lap)) b = { lap, w, o, at: q.at } } if (b) { l.o = b.o; l.w0 = b.w; l.at = b.at; (taken.get(b.o) || taken.set(b.o, []).get(b.o)).push(l) } }
  for (const [o, ls] of taken) if (ls.length === 1) { const l = ls[0]; if (o.w > l.w + 0.22 && !(o.w > 1.5 && o.w < l.w * 2.3)) { o.w = l.w + 0.04; o.off = l.at; delete o.two } if (o.w < 1.5) turn(l.w0, o, l) }
  
  // doors nobody found
  const free = l => { const t = tags.filter(t => t.k === 'D').map(t => ({ t, d: Math.hypot(t.x - l.m.x, t.z - l.m.z) })).sort((p, q) => p.d - q.d)[0]; return t && t.d < 1.4 ? t.t : null };
  const cross = (P, n, reach, t) => { let b = null; for (const w of walls) { const u = U(w), den = n.x * u.y - n.z * u.x; if (Math.abs(den) < 0.7) continue; const s = ((w.x1 - P.x) * u.y - (w.y1 - P.z) * u.x) / den, k = ((w.x1 - P.x) * n.z - (w.y1 - P.z) * n.x) / den; if (s > -0.2 && s < reach && k > -0.25 && k < u.L + 0.25 && (!b || s < b)) b = s } return b };
  for (const l of leaves) { if (l.o) continue; const tg = free(l); const own = walls.map(w => ({ w, q: sit(w, l) })).filter(c => c.q && c.q.off < 0.28), put = (w, at) => { const o = { kind: 'door', off: at, w: l.w + 0.04, src: 'leaf', ...(tg ? { tag: tg.s } : {}) }; w.openings.push(o); w.openings.sort((p, q) => p.off - q.off); turn(w, o, l); l.o = o; taken.set(o, [l]) };
    const inW = own.find(c => c.q.at - l.w / 2 > -0.05 && c.q.at + l.w / 2 < c.q.u.L + 0.05); if (inW) { if (!inW.w.openings.some(o => Math.abs(o.off - inW.q.at) < (o.w + l.w) / 2 - 0.15)) put(inW.w, inW.q.at); continue }
    const end = own.map(c => { const a = c.q.at - l.w / 2 - c.q.u.L, b = -(c.q.at + l.w / 2); return { ...c, e: Math.abs(a) < 0.5 ? 2 : Math.abs(b) < 0.5 ? 1 : 0 } }).find(c => c.e);
    if (end) { const { w, q, e } = end, n = e === 2 ? { x: q.u.x, z: q.u.y } : { x: -q.u.x, z: -q.u.y }, J = { x: w.x1 + q.u.x * (q.at + (e === 2 ? 1 : -1) * l.w / 2), z: w.y1 + q.u.y * (q.at + (e === 2 ? 1 : -1) * l.w / 2) }, c = cross(J, n, 0.6), k = c == null ? 0.05 : Math.max(0.02, c), X = { x: J.x + n.x * k, z: J.z + n.z * k }; if (e === 2) { w.x2 = X.x; w.y2 = X.z; put(w, q.at) } else { const g = Math.hypot(w.x1 - X.x, w.y1 - X.z); w.x1 = X.x; w.y1 = X.z; for (const o of w.openings) o.off += g; put(w, q.at + g) } continue }
    const t = 0.1, C = { x: l.H.x - l.d.x * t / 2, z: l.H.z - l.d.z * t / 2 }, E = { x: C.x + l.n.x * l.w, z: C.z + l.n.z * l.w }, a = cross(C, { x: -l.n.x, z: -l.n.z }, 0.7), b = cross(E, l.n, 0.9); if (a == null && b == null || !tg && (a == null || b == null)) continue; const ka = a ?? 0.05, kb = b ?? 0.05, w = { x1: C.x - l.n.x * ka, y1: C.z - l.n.z * ka, x2: E.x + l.n.x * kb, y2: E.z + l.n.z * kb, t, openings: [], deg: 0 }; walls.push(w); put(w, ka + l.w / 2) }
  // where doors are drawn with leaves, a gap without one is a way through: no door, no wall over it
  const ds = doorsOf(), shown = ds.filter(({ o }) => o.sw || taken.has(o)).length; if (leaves.length > 3 && shown > ds.length * 0.6) for (const { w, o } of ds) { if (o.sw || o.two?.some(q => q.sw) || taken.has(o) || o.w > 2.5) continue; const u = U(w), a = o.off - o.w / 2, b = o.off + o.w / 2; w.openings.splice(w.openings.indexOf(o), 1);
    const rest = { ...w, x1: w.x1 + u.x * b, y1: w.y1 + u.y * b, openings: w.openings.filter(q => q.off > b).map(q => ({ ...q, off: q.off - b })) }; w.openings = w.openings.filter(q => q.off < a); w.x2 = w.x1 + u.x * a; w.y2 = w.y1 + u.y * a; if (u.L - b > 0.12) walls.push(rest); if (a < 0.12) walls.splice(walls.indexOf(w), 1) }
  // each mark belongs to one opening, the nearest; an opening left without one keeps a neighbour's only as a hint
  const ops = walls.flatMap(w => { const u = U(w); return w.openings.map(o => ({ o, w, x: w.x1 + u.x * o.off, z: w.y1 + u.y * o.off })) }), pr = []; for (const t of tags) for (const q of ops) if ((t.k === 'D') === (q.o.kind === 'door')) { const d = Math.hypot(t.x - q.x, t.z - q.z); if (d < 2.6) pr.push({ t, q, d }) } pr.sort((a, b) => a.d - b.d); const dt = new Set(), dq = new Set(); for (const { t, q } of pr) if (!dt.has(t) && !dq.has(q)) { dt.add(t); dq.add(q); q.o.tag = t.s; q.o.own = true }
  // a sliver of window with no mark of its own and no glass is where a column breaks the wall lines
  for (const q of ops) if (q.o.kind === 'window' && !q.o.own && !q.o.lit && q.o.w < 0.7 && /gap|tag/.test(q.o.src || '')) q.w.openings.splice(q.w.openings.indexOf(q.o), 1);
}

// join the walls: bring each wall end that stops short of (or runs past) a crossing wall onto that wall's centre line,
// reaching up to 1.5 m, and where two walls both stop short of a corner, carry both on to meet. A gap carried over
// that has a door or window mark beside it stays open as that door or window.
function heal(ws, tagAt = () => null, stops = () => false) {
  const REACH = 1.5, used = [];
  for (const w of ws) { const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1; for (const o of w.openings) used.push({ x: w.x1 + (w.x2 - w.x1) * o.off / L, z: w.y1 + (w.y2 - w.y1) * o.off / L }) }
  const freeTag = (P, r) => { const tg = tagAt(P, r); return tg && !used.some(u => Math.hypot(u.x - tg.x, u.z - tg.z) < 1.3) ? tg : null };
  const endInfo = (w, e) => { const ex = w['x' + e], ey = w['y' + e], ox = w['x' + (3 - e)], oy = w['y' + (3 - e)], L = Math.hypot(ex - ox, ey - oy); return { ex, ey, ox, oy, L, ux: (ex - ox) / (L || 1), uy: (ey - oy) / (L || 1) } };
  const moveEnd = (w, e, x, y) => { const I = endInfo(w, e), ext = Math.hypot(x - I.ox, y - I.oy) - I.L;
    if (e === 1) for (const op of w.openings) op.off += ext;
    // a long carry past the jamb: a door or window if one is marked there
    if (ext > 0.55) { const gap = ext - 0.05, mid = { x: I.ex + I.ux * gap / 2, z: I.ey + I.uy * gap / 2 }, tg = freeTag(mid, 1.0);
      if (tg && gap >= 0.55) { w.openings.push({ kind: tg.k === 'D' ? 'door' : 'window', off: e === 2 ? I.L + gap / 2 : gap / 2 + 0.05, w: gap, src: 'corner', tag: tg.s }); used.push({ x: tg.x, z: tg.z }) } }
    w['x' + e] = x; w['y' + e] = y };
  for (let pass = 0; pass < 2; pass++) for (const w of ws) for (const e of [1, 2]) {
    const I = endInfo(w, e); if (I.L < 1e-6) continue;
    let best = null;
    for (const o of ws) { if (o === w) continue; const vx = o.x2 - o.x1, vy = o.y2 - o.y1, M = Math.hypot(vx, vy); if (M < 1e-6) continue; const wx = vx / M, wy = vy / M; const den = I.ux * wy - I.uy * wx; if (Math.abs(den) < 0.34) continue;
      const sA = ((o.x1 - I.ox) * wy - (o.y1 - I.oy) * wx) / den, tt = ((o.x1 - I.ox) * I.uy - (o.y1 - I.oy) * I.ux) / den; // along w from its other end, along o
      const ext = sA - I.L, back = Math.max(w.t, o.t) / 2 + 0.25; if (ext < -back || ext > REACH) continue; if (ext > 0.6 && !freeTag({ x: I.ex + I.ux * ext / 2, z: I.ey + I.uy * ext / 2 }, 1.0) && stops(I.ex, I.ey, I.ux, I.uy, w.t, ext - o.t / 2)) continue;
      let oe = 0, oext = 0; if (tt < -o.t) { oe = 1; oext = -tt } else if (tt > M + o.t) { oe = 2; oext = tt - M } if (oext > REACH) continue;
      const cost = Math.abs(ext) + oext * 1.5; if (!best || cost < best.cost) best = { cost, x: I.ox + I.ux * sA, y: I.oy + I.uy * sA, o, oe } }
    if (!best || best.cost < 1e-4) continue;
    moveEnd(w, e, best.x, best.y); if (best.oe) moveEnd(best.o, best.oe, best.x, best.y);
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
          b.bbox = { x0: b.bbox.x0 * k, z0: b.bbox.z0 * k, x1: b.bbox.x1 * k, z1: b.bbox.z1 * k }; b.len *= k; b.mpu *= k; b.ratio = Math.round(b.ratio * k); b.scaleFrom = 'matching the overall plan'; if (s._data) try { b.fix = fittings(s._data, s.items, b, s.wallW || 1) } catch (e) { /* none */ }
          bestT.dx = cm.x - cl.x * k; bestT.dz = cm.z - cl.z * k; bestT.e = e;
        }
      }
    }
    if (bestT && bestT.e < 2) b.place = { ...bestT, by: site.title || 'sheet ' + site.n };
  }
}

// open concrete areas between the buildings (a named area inside a rectangle of lines) and the ramps drawn in them
const AREA_RE = /^(OPEN|PLAY|PAVED|HARD|CONCRETE|ASSEMBLY|RECREATION(AL)?)\s+(AREA|COURT|COURTYARD|SPACE)$|^COURTYARD$|^QUADRANGLE$|^PLAZA$|^QUAD$/i;
const isRed = c => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || ''); return !!m && parseInt(m[1], 16) > 180 && parseInt(m[2], 16) < 120 && parseInt(m[3], 16) < 120 };
function findAreas(site) {
  const d = site._data; if (!d) return [];
  const mpu = site.mpu, o = site.origin, X = x => (x - o.x) * mpu, Z = y => (y - o.y) * mpu;
  const H = [], V = [];
  for (const g of d.segs) { if (isRed(g.c)) continue; const x0 = X(g.x0), z0 = Z(g.y0), x1 = X(g.x1), z1 = Z(g.y1);
    if (Math.abs(z1 - z0) < 0.03 && Math.abs(x1 - x0) > 0.05) H.push({ v: (z0 + z1) / 2, a: Math.min(x0, x1), b: Math.max(x0, x1) });
    else if (Math.abs(x1 - x0) < 0.03 && Math.abs(z1 - z0) > 0.05) V.push({ v: (x0 + x1) / 2, a: Math.min(z0, z1), b: Math.max(z0, z1) }) }
  const merge = ls => { ls.sort((p, q) => p.v - q.v || p.a - q.a); const m = []; for (const l of ls) { const k = m.findLast(q => Math.abs(q.v - l.v) < 0.03 && l.a <= q.b + 0.12); if (k && m.length - m.lastIndexOf(k) < 6) k.b = Math.max(k.b, l.b); else m.push({ ...l }) } return m };
  const HM = merge(H), VM = merge(V), out = [];
  const near = (ls, v, along, dir) => { let best = null; for (const l of ls) { if (l.b - l.a < 3 || along < l.a - 0.05 || along > l.b + 0.05) continue; const dd = (l.v - v) * dir; if (dd > 0.3 && (!best || dd < best.dd)) best = { l, dd } } return best?.l };
  for (const i of site.items.filter(i => AREA_RE.test(i.s))) {
    const px = X(i.x + i.w / 2), pz = Z(i.y - i.h / 2);
    const t = near(HM, pz, px, -1), b = near(HM, pz, px, 1), l = near(VM, px, pz, -1), r = near(VM, px, pz, 1);
    if (!t || !b || !l || !r) continue;
    const R = { x0: l.v, x1: r.v, z0: t.v, z1: b.v }, w = R.x1 - R.x0, h = R.z1 - R.z0;
    if (w < 3 || h < 3 || w > 250 || h > 250 || out.some(a => Math.abs(a.rect.x0 - R.x0) < 0.5 && Math.abs(a.rect.z0 - R.z0) < 0.5)) continue;
    // slab thickness from a note inside it ("150MM ... SLAB")
    const note = site.items.find(q => /SLAB/i.test(q.s) && /(\d{2,3})\s*MM/i.test(q.s) && X(q.x) > R.x0 && X(q.x) < R.x1 && Z(q.y) > R.z0 && Z(q.y) < R.z1) || site.items.find(q => /^\W*(\d{2,3})\s*MM/i.test(q.s) && X(q.x) > R.x0 && X(q.x) < R.x1 && Z(q.y) > R.z0 && Z(q.y) < R.z1);
    const tm = note && +((note.s.match(/(\d{2,3})\s*MM/i) || [])[1]);
    const ramps = [];
    for (const q of site.items.filter(q => /^RAMP\b/i.test(q.s))) {
      const qx = X(q.x + q.w / 2), qz = Z(q.y - q.h / 2); if (qx < R.x0 - 3 || qx > R.x1 + 3 || qz < R.z0 - 3 || qz > R.z1 + 3) continue;
      let best = null;
      for (const [ls, horiz] of [[HM, true], [VM, false]]) {
        const sides = horiz ? [R.x0, R.x1] : [R.z0, R.z1];
        const cand = ls.filter(k => k.b - k.a >= 1 && k.b - k.a <= 12 && (horiz ? k.v > R.z0 + 0.3 && k.v < R.z1 - 0.3 : k.v > R.x0 + 0.3 && k.v < R.x1 - 0.3) && sides.some(e => Math.abs(k.a - e) < 0.35 || Math.abs(k.b - e) < 0.35));
        for (let m = 0; m < cand.length; m++) for (let n = m + 1; n < cand.length; n++) { const p1 = cand[m], p2 = cand[n], sep = Math.abs(p2.v - p1.v);
          if (sep < 0.8 || sep > 4) continue; const a = Math.max(p1.a, p2.a), bb = Math.min(p1.b, p2.b); if (bb - a < 0.85 * Math.max(p1.b - p1.a, p2.b - p2.a)) continue;
          const v0 = Math.min(p1.v, p2.v), v1 = Math.max(p1.v, p2.v), u = horiz ? qx : qz, v = horiz ? qz : qx;
          const dist = Math.hypot(Math.max(0, a - u, u - bb), Math.max(0, v0 - v, v - v1)); if (dist > 2.5) continue;
          if (!best || dist < best.dist - 0.05 || (Math.abs(dist - best.dist) < 0.05 && bb - a > best.b - best.a)) best = { dist, horiz, a, b: bb, v0, v1, sides } } }
      if (!best || ramps.some(x => Math.abs(x.a0 - best.a) < 0.3 && Math.abs(x.v0 - best.v0) < 0.3)) continue;
      // the end against the area's edge is the top (it rises to the walkway); the inner end is at the area's level
      const atA = best.sides.some(e => Math.abs(best.a - e) < 0.35), hi = atA ? best.a : best.b, lo = atA ? best.b : best.a, vm = (best.v0 + best.v1) / 2;
      const P2 = (u, v) => best.horiz ? { x: u, z: v } : { x: v, z: u };
      ramps.push({ a0: best.a, v0: best.v0, low: P2(lo, vm), high: P2(hi, vm), w: best.v1 - best.v0, run: best.b - best.a });
    }
    out.push({ name: i.s.toUpperCase(), rect: R, t: tm >= 75 && tm <= 400 ? tm / 1000 : 0.15, ramps: ramps.map(({ a0, v0, ...k }) => k) });
  }
  return out;
}

// two doors side by side with only a column between them read as one wide gap: put back the two doors
const splitPair = (o, sizes) => { const S = sizes?.[o.tag]; if (o.kind !== 'door' || !S || S.w > 1.3 || o.w < S.w * 1.75 || o.w > S.w * 2 + 1) return [o]; const d = (o.w - S.w) / 2; return [{ ...o, hs: null, sw: null, ...o.two?.[0], off: o.off - d, w: S.w }, { ...o, hs: null, sw: null, ...o.two?.[1], off: o.off + d, w: S.w }] };
// convert the chosen buildings into studio walls and openings (plan metres, y down), laid out on the site
export function toProject(chosen, opts = {}) {
  if (opts.fused?.ready) return JSON.parse(JSON.stringify(opts.fused.ready));
  const out = { walls: [], openings: [], labels: [], under: [] }; let rowX = 0, rowZ = null;
  const placed = chosen.filter(c => c.b.place), loose = chosen.filter(c => !c.b.place);
  let maxZ = -Infinity; for (const { b } of placed) { const T = xf(b.place); for (const p of [[b.bbox.x0, b.bbox.z0], [b.bbox.x1, b.bbox.z1]]) maxZ = Math.max(maxZ, T(p[0], p[1]).z) }
  rowZ = isFinite(maxZ) ? maxZ + 8 : 0;
  for (const { s, b } of [...placed, ...loose]) {
    const T = b.place ? xf(b.place) : ((x, z) => ({ x: x - b.bbox.x0 + rowX, z: z - b.bbox.z0 + rowZ }));
    for (const c of b.cols || []) { const Q = T(c.x, c.z); (out.columns ||= []).push({ x: r3(Q.x), y: r3(Q.z), s: c.s, floor: b.floor || 0 }) }
    if (!b.place) rowX += (b.bbox.x1 - b.bbox.x0) + 6;
    for (const w of b.walls) {
      const A = T(w.x1, w.y1), B = T(w.x2, w.y2), id = 'W' + Math.random().toString(36).slice(2, 9);
      out.walls.push({ id, x1: r3(A.x), y1: r3(A.z), x2: r3(B.x), y2: r3(B.z), t: r3(w.t), ...(b.floor ? { floor: b.floor } : {}), ...(w.foot != null ? { foot: w.foot } : {}) });
      const L = Math.hypot(B.x - A.x, B.z - A.z);
      for (const o of w.openings.flatMap(o => { const Z = opts.fused?.sizes?.[o.tag]; if (o.own === false || (o.own == null && o.tag && Z && Math.abs(Z.w - o.w) > 0.2)) o = { ...o, tag: undefined }; const n = Z && o.kind === 'window' ? Math.round(o.w / Z.w) : 1; return n > 1 && n < 6 && Math.abs(o.w - n * Z.w) < 0.12 * n ? Array.from({ length: n }, (_, i) => ({ ...o, w: o.w / n, off: o.off + (i - (n - 1) / 2) * o.w / n })) : [o] }).flatMap(o => splitPair(o, opts.fused?.sizes))) { const S = opts.fused?.sizes?.[o.tag], sw = S && S.w > 0.4 && Math.abs(S.w - o.w) < 0.4 ? S.w : o.w, width = Math.min(sw, L - 0.1), off = Math.max(width / 2 + 0.05, Math.min(L - width / 2 - 0.05, o.off)); if (width < 0.4) continue;
        const mk = { ...(o.tag ? { mark: o.tag } : {}), ...(o.kind === 'door' && o.sw ? { hs: o.hs, sw: o.sw } : {}), ...(o.kind === 'door' && !o.sw && width > 2.5 ? { roll: true } : {}), ...(b.fan && o.kind === 'door' && width < 1.3 && (o.seen?.h || S?.h || 0) > 2.3 ? { fan: b.fan } : {}) }; const ent = o.kind === 'door' ? { wall: id, kind: 'door', off: r3(off), w: r3(width), h: o.seen?.h || S?.h || 2.1, sill: 0, ...mk } : { wall: id, kind: 'window', off: r3(off), w: r3(width), h: o.seen?.h || S?.h || 1.2, sill: o.seen ? o.seen.sill : S ? S.sill ?? r3(Math.max(0, 2.134 - S.h)) : 0.9, ...mk, ...(o.seen ? o.seen.louv : S?.louv) ? { louv: true } : {} }; if (o.set) { const { dsill, ...z } = o.set; Object.assign(ent, z); if (dsill) ent.sill = r3(ent.sill + dsill); if (z.roll || z.grill) delete ent.louv } out.openings.push(ent) }
    }
    for (const q of b.fix || []) { const Q = T(q.x, q.y); (out.fix ||= []).push({ ...q, x: r3(Q.x), y: r3(Q.z), r: (q.r + Math.round((b.place?.rot || 0) / 90) + 8) % 4, ...(b.floor ? { floor: b.floor } : {}) }) }
    const own = b.labels.find(l => l.s === b.name), C = own ? T(own.x, own.z) : T((b.bbox.x0 + b.bbox.x1) / 2, (b.bbox.z0 + b.bbox.z1) / 2); out.labels.push({ s: b.name, x: r3(C.x), y: r3(C.z), h: 0.6, ...(b.floor ? { floor: b.floor } : {}) });
    for (const l of b.labels) { if (l.s === b.name || l.rot || !/^[A-Z][A-Z .&'\/-]{2,}[A-Z0-9.]?( ?\d{1,2})?$/.test(l.s) || /^(RAMP|BLOCK|UP|DOWN|FRZ|GFI|TYP|WHITE|BOARD|PIN|WALL|COUNTER|SKIRTING|FLOOR|TILE|TILED|COLOR|COLOUR)\b/.test(l.s) || /\b(TO|WITH|AS|BE|OR|BY|TILE|THE)\b/.test(l.s)) continue; if (l.x < b.bbox.x0 || l.x > b.bbox.x1 || l.z < b.bbox.z0 || l.z > b.bbox.z1) continue; const Q = T(l.x, l.z); out.labels.push({ s: l.s, x: r3(Q.x), y: r3(Q.z), h: r3(Math.max(0.22, Math.min(0.42, l.h))), room: true, ...(b.floor ? { floor: b.floor } : {}) }) }
    // where the corner of this drawing's piece of sheet lands, so the drawing can lie faintly under the walls
    const o = b.origin || { x: 0, y: 0 }, P = T((b.sheetBox.x0 - o.x) * b.mpu, (b.sheetBox.y0 - o.y) * b.mpu), rot = b.place ? b.place.rot : 0;
    out.under.push({ sheet: s.n, box: b.sheetBox, mpu: b.mpu, x: r3(P.x), y: r3(P.z), rot, floor: b.floor || 0, w: (b.sheetBox.x1 - b.sheetBox.x0) * b.mpu, h: (b.sheetBox.y1 - b.sheetBox.y0) * b.mpu });
  }
  const fu = opts.fused; if (fu?.join) out.join = { pave: fu.join.pave, land: fu.join.land, grade: fu.join.grade };
  if (fu?.fix) for (const q of fu.fix) if (chosen.some(({ b }) => { if (!b.place) return false; const T = xf(b.place), p = T(b.bbox.x0, b.bbox.z0), r = T(b.bbox.x1, b.bbox.z1); return q.x > Math.min(p.x, r.x) - 5 && q.x < Math.max(p.x, r.x) + 5 && q.y > Math.min(p.z, r.z) - 5 && q.y < Math.max(p.z, r.z) + 5 })) (out.fix ||= []).push({ ...q });
  if (fu) { const inB = (b, x, z) => { if (!b.place) return false; const T = xf(b.place), p = T(b.bbox.x0, b.bbox.z0), q = T(b.bbox.x1, b.bbox.z1); return x > Math.min(p.x, q.x) - 0.8 && x < Math.max(p.x, q.x) + 0.8 && z > Math.min(p.z, q.z) - 0.8 && z < Math.max(p.z, q.z) + 0.8 };
    const drawn = out.columns || []; out.columns = fu.columns.filter(c => chosen.some(({ b }) => inB(b, c.x, c.z))).map(c => ({ x: r3(c.x), y: r3(c.z), s: c.s })); for (const c of drawn) if (!out.columns.some(o => (o.floor || 0) === c.floor && Math.hypot(o.x - c.x, o.y - c.y) < 0.6)) out.columns.push(c);
    for (const c of fu.stiff || []) if (chosen.some(({ b }) => inB(b, c.x, c.z))) out.columns.push({ x: r3(c.x), y: r3(c.z), s: c.s, sh: c.sh, ...(c.pw ? { pw: c.pw } : {}), ...(c.pd ? { pd: c.pd } : {}) });
    if (fu.join) out.columns = [...fu.join.columns.map(c => ({ x: c.x, y: c.z, s: c.s, floor: c.floor, ...(c.own ? { own: true } : {}) })), ...out.columns.filter(c => c.sh)];
    const whole = !fu.join && placed.length && (opts.allPlaced ?? true); out.roof = whole ? fu.roof : null; out.foyers = whole ? fu.foyers : []; out.corridor = fu.corridor; out.found = fu.found; out.rails = fu.rails; out.railing = fu.railing || null; out.ceiling = fu.ceiling || null; out.steel = fu.steel || null;
    out.beams = whole ? fu.beams || [] : []; out.gbeams = (fu.gbeams || []).filter(g => chosen.some(({ b }) => inB(b, (g.p[0] + g.q[0]) / 2, (g.p[1] + g.q[1]) / 2)));
    // outside ramps run from the ground up to the corridor, or to room level at an entrance; the entrance handrail stops either side
    out.cuts = whole ? fu.cuts || [] : [];
    out.ramps = []; out.erails = []; for (const r of whole ? fu.ramps || [] : []) { const f = r.d === 'V' && out.foyers.find(f => r.a > f.x0 - 0.5 && r.b < f.x1 + 0.5 && Math.abs(r.edge - f.z1) < 0.6), e = f ? f.z1 : r.edge, P2 = (u, v) => (r.d === 'H' ? [u, v] : [v, u]).map(r3);
      out.ramps.push({ pts: [P2(r.far, r.a), P2(r.far, r.b), P2(e, r.b), P2(e, r.a)], w: r3(r.b - r.a), entrance: !!f }); if (f && fu.rails && !fu.railing) for (const [m, n] of [[f.x0, r.a], [r.b, f.x1]]) if (n - m > 0.3) out.erails.push([[r3(m), r3(f.z1 - 0.05)], [r3(n), r3(f.z1 - 0.05)]]) } }
  // the open areas, and the walkway between each and the walls around it
  out.areas = [];
  for (const A of opts.areas || []) { const R = A.rect, side = (axisH, v, lo, hi, dir) => { let best = null;
      for (const w of out.walls) { const h = Math.abs(w.y2 - w.y1) < 0.05, vv = Math.abs(w.x2 - w.x1) < 0.05; if (axisH ? !h : !vv) continue;
        const wv = axisH ? (w.y1 + w.y2) / 2 : (w.x1 + w.x2) / 2, a = axisH ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2), b = axisH ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2);
        const ov = Math.min(b, hi) - Math.max(a, lo); if (ov < Math.min(2, (hi - lo) * 0.3)) continue; const dd = (wv - v) * dir - w.t / 2; if (dd > 0.3 && dd < 6 && (!best || dd < best)) best = dd }
      return best || 0 };
    const gT = side(true, R.z0, R.x0, R.x1, -1), gB = side(true, R.z1, R.x0, R.x1, 1), gL = side(false, R.x0, R.z0, R.z1, -1), gR = side(false, R.x1, R.z0, R.z1, 1);
    const E = { x0: R.x0 - gL, x1: R.x1 + gR, z0: R.z0 - gT, z1: R.z1 + gB }, rect = q => [[q.x0, q.z0], [q.x1, q.z0], [q.x1, q.z1], [q.x0, q.z1]].map(([x, z]) => [r3(x), r3(z)]);
    // the covered strips between neighbouring blocks at the corners of the walkway, out to the roof edge
    const strips = []; if (out.roof) { const xs = out.roof.pts.map(p => p[0]), zs = out.roof.pts.map(p => p[1]), rb = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
      const horiz = out.walls.filter(w => Math.abs(w.y2 - w.y1) < 0.05).map(w => ({ v: w.y1, a: Math.min(w.x1, w.x2), b: Math.max(w.x1, w.x2), t: w.t }));
      for (const [xa, xb] of [[rb.x0, E.x0], [E.x1, rb.x1]]) for (const [z, dir] of [[E.z0, 1], [E.z1, -1]]) { if (xb - xa < 2) continue; const m = (xa + xb) / 2, n = horiz.filter(h => h.a < m - 1 && h.b > m + 1 && (h.v - z) * dir > 0.8 && (h.v - z) * dir < 6).sort((p, q) => (p.v - q.v) * dir)[0], back = horiz.some(h => h.a < m - 1 && h.b > m + 1 && Math.abs(h.v - z) < 0.6); if (!n || !back) continue;
        const e = n.v - dir * n.t / 2; strips.push(rect({ x0: xa, x1: xb, z0: Math.min(z, e), z1: Math.max(z, e) })) } }
    const run = Math.max(0, ...A.ramps.map(r => r.run));
    out.areas.push({ strips, name: A.name, t: A.t, pts: rect(R), walk: gT + gB + gL + gR > 0 ? { pts: rect(E), hole: rect(R) } : null, rise: run ? Math.round(run / 12 / 0.025) * 0.025 : 0,
      rails: fu?.rails ? [[[R.x0, R.z0], [R.x1, R.z0]], [[R.x1, R.z0], [R.x1, R.z1]], [[R.x1, R.z1], [R.x0, R.z1]], [[R.x0, R.z1], [R.x0, R.z0]]].flatMap(([p, q]) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / L, uz = (q[1] - p[1]) / L; let parts = [[0, L]];
        for (const r of A.ramps) { const d = Math.abs(-(r.high.x - p[0]) * uz + (r.high.z - p[1]) * ux); if (d > 0.5) continue; const t = (r.high.x - p[0]) * ux + (r.high.z - p[1]) * uz; parts = parts.flatMap(([m, n]) => t + r.w / 2 <= m || t - r.w / 2 >= n ? [[m, n]] : [[m, t - r.w / 2], [t + r.w / 2, n]].filter(([e, f]) => f - e > 0.2)) }
        return parts.map(([m, n]) => [[r3(p[0] + ux * m), r3(p[1] + uz * m)], [r3(p[0] + ux * n), r3(p[1] + uz * n)]]) }) : [],
      ramps: A.ramps.map(r => { const ux = r.high.x - r.low.x, uz = r.high.z - r.low.z, L = Math.hypot(ux, uz) || 1, nx = -uz / L * r.w / 2, nz = ux / L * r.w / 2;
        return { w: r3(r.w), run: r3(r.run), pts: [[r.low.x + nx, r.low.z + nz], [r.low.x - nx, r.low.z - nz], [r.high.x - nx, r.high.z - nz], [r.high.x + nx, r.high.z + nz]].map(([x, z]) => [r3(x), r3(z)]) } }) });
  }
  return out;
}
const r3 = v => Math.round(v * 1000) / 1000;
function xf(p) { const c = Math.round(Math.cos(p.rot * Math.PI / 180)), s = Math.round(Math.sin(p.rot * Math.PI / 180)); return (x, z) => ({ x: x * c - z * s + p.dx, z: x * s + z * c + p.dz }) }
