// KRONOS — DXF (AutoCAD exchange) writer and reader. Plain functions, no DOM.
// Writer takes simple primitives in plan coordinates (metres, y down) and writes an R12 ASCII DXF (metres, y up).
// Reader returns raw entities in DXF coordinates (y up, file units) for the studio to convert.

const ACI = { 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [255, 255, 255], 8: [128, 128, 128], 9: [192, 192, 192], 30: [255, 127, 0] };
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
export function aciToHex(i) {
  i = Math.abs(+i || 7); if (ACI[i]) return hex(ACI[i]);
  if (i >= 10 && i <= 249) { const h = Math.floor((i - 10) / 10) * 15, sub = (i - 10) % 10, v = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][sub], s = sub % 2 ? 0.5 : 1, f = (n, k = (n + h / 60) % 6) => v - v * s * Math.max(Math.min(k, 4 - k, 1), 0); return hex([f(5) * 255, f(3) * 255, f(1) * 255]) }
  if (i >= 250 && i <= 255) { const g = [51, 91, 132, 173, 214, 255][i - 250]; return hex([g, g, g]) }
  return '#ffffff';
}
export function hexToAci(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); if (!m) return 7; const n = parseInt(m[1], 16), r = n >> 16, g = n >> 8 & 255, b = n & 255;
  let best = 7, bd = Infinity; for (const [k, [R, G, B]] of Object.entries(ACI)) { const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2; if (d < bd) { bd = d; best = +k } } return best;
}
const LTN = { cont: 'CONTINUOUS', dash: 'DASHED', center: 'CENTER', hidden: 'HIDDEN', dot: 'DOT', dashdot: 'DASHDOT', phantom: 'PHANTOM' };
export const layerName = s => String(s || '0').replace(/[<>\/\\":;?*|=`,]/g, '_').slice(0, 60) || '0';
const f4 = v => { const s = (+v || 0).toFixed(4); return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s };
const deg = a => { let d = a * 180 / Math.PI % 360; if (d < 0) d += 360; return d };

export function toDXF(prims, layers) {
  const o = [], g = (c, v) => o.push(String(c), String(v));
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 6); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  const lts = [['CONTINUOUS', 'Solid line', []], ['DASHED', 'Dashed __ __ __', [0.4, -0.2]], ['CENTER', 'Center ____ _ ____', [0.8, -0.15, 0.15, -0.15]], ['HIDDEN', 'Hidden _ _ _', [0.15, -0.1]], ['DOT', 'Dot . . . .', [0.03, -0.12]], ['DASHDOT', 'Dash dot __ . __', [0.5, -0.12, 0.03, -0.12]], ['PHANTOM', 'Phantom ____ _ _', [0.9, -0.15, 0.2, -0.15, 0.2, -0.15]]];
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, lts.length);
  for (const [n, d, p] of lts) { g(0, 'LTYPE'); g(2, n); g(70, 0); g(3, d); g(72, 65); g(73, p.length); g(40, f4(p.reduce((s, v) => s + Math.abs(v), 0))); for (const v of p) g(49, f4(v)) }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length);
  for (const l of layers) { g(0, 'LAYER'); g(2, layerName(l.name)); g(70, 0); g(62, l.on === false ? -hexToAci(l.color) : hexToAci(l.color)); g(6, 'CONTINUOUS') }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const head = (t, p) => { g(0, t); g(8, layerName(p.layer)); if (p.color) g(62, hexToAci(p.color)); if (p.lt && LTN[p.lt] && p.lt !== 'cont') g(6, LTN[p.lt]) };
  for (const p of prims) {
    if (p.t === 'line') { head('LINE', p); g(10, f4(p.x1)); g(20, f4(-p.y1)); g(30, 0); g(11, f4(p.x2)); g(21, f4(-p.y2)); g(31, 0) }
    else if (p.t === 'poly') { if (p.pts.length < 2) continue; head('POLYLINE', p); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, p.closed ? 1 : 0); if (p.w) { g(40, f4(p.w)); g(41, f4(p.w)) } for (const [x, y] of p.pts) { g(0, 'VERTEX'); g(8, layerName(p.layer)); g(10, f4(x)); g(20, f4(-y)); g(30, 0) } g(0, 'SEQEND'); g(8, layerName(p.layer)) }
    else if (p.t === 'circle') { head('CIRCLE', p); g(10, f4(p.cx)); g(20, f4(-p.cy)); g(30, 0); g(40, f4(p.r)) }
    else if (p.t === 'arc') { head('ARC', p); g(10, f4(p.cx)); g(20, f4(-p.cy)); g(30, 0); g(40, f4(p.r)); g(50, f4(deg(-p.a1))); g(51, f4(deg(-p.a0))) }
    else if (p.t === 'text') { if (!p.s) continue; head('TEXT', p); g(10, f4(p.x)); g(20, f4(-p.y)); g(30, 0); g(40, f4(p.h)); g(1, String(p.s).replace(/[\r\n]+/g, ' ')); if (p.rot) g(50, f4(deg(-p.rot))) }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return o.join('\r\n') + '\r\n';
}

/* ---------------- reader ---------------- */
function bulgePts(x1, y1, x2, y2, b) {
  if (!b || Math.abs(b) < 1e-9) return [];
  const th = 4 * Math.atan(b), dx = x2 - x1, dy = y2 - y1, c = Math.hypot(dx, dy); if (c < 1e-12) return [];
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, nx = -dy / c, ny = dx / c, d = c * (1 - b * b) / (4 * b), cx = mx + nx * d, cy = my + ny * d, r = Math.hypot(x1 - cx, y1 - cy), a1 = Math.atan2(y1 - cy, x1 - cx);
  const n = Math.max(2, Math.min(32, Math.ceil(Math.abs(th) / (Math.PI / 16)))), out = [];
  for (let k = 1; k < n; k++) { const a = a1 + th * k / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]) }
  return out;
}
function polyFrom(vs, closed) { // vs: [{x,y,b}]
  const pts = [];
  for (let i = 0; i < vs.length; i++) { const v = vs[i], w = vs[i + 1] || (closed ? vs[0] : null); pts.push([v.x, v.y]); if (w) pts.push(...bulgePts(v.x, v.y, w.x, w.y, v.b)) }
  return pts;
}
const mtext = s => s.replace(/\\P/g, ' ').replace(/\\[ACcFfHhQqTtWwLlOoKkp][^;\\{}]*;?/g, '').replace(/\\~/g, ' ').replace(/[{}]/g, '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').trim();
const txt = s => s.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '');

export function parseDXF(text) {
  const L = text.split(/\r\n|\r|\n/), pr = [];
  for (let i = 0; i + 1 < L.length; i += 2) { const c = parseInt(L[i], 10); if (isNaN(c)) { i--; continue } pr.push([c, L[i + 1]]) }
  const res = { insunits: 0, layers: {}, blocks: {}, ents: [], skipped: {} };
  let i = 0;
  const is0 = (k, v) => pr[k] && pr[k][0] === 0 && pr[k][1].trim() === v;
  const readEnt = k => { const type = pr[k][1].trim(), g = []; k++; while (k < pr.length && pr[k][0] !== 0) { g.push(pr[k]); k++ } return { type, g, next: k } };
  const val = (g, c, d) => { const x = g.find(p => p[0] === c); return x ? x[1] : d };
  const num = (g, c, d = 0) => { const x = g.find(p => p[0] === c); return x ? parseFloat(x[1]) : d };
  const all = (g, c) => g.filter(p => p[0] === c).map(p => parseFloat(p[1]));
  const common = g => { const o = { layer: val(g, 8, '0').trim() }, c = parseInt(val(g, 62, '256'), 10); if (c > 0 && c < 256) o.color = aciToHex(c); const lt = (val(g, 6, '') || '').trim().toUpperCase(); if (/DASH/.test(lt)) o.lt = 'dash'; else if (/CENT/.test(lt)) o.lt = 'center'; else if (/HID/.test(lt)) o.lt = 'hidden'; else if (/PHAN/.test(lt)) o.lt = 'phantom'; else if (/^DOT/.test(lt)) o.lt = 'dot'; return o };
  function readList(k, stop) {
    const out = [];
    while (k < pr.length && !stop(k)) {
      if (pr[k][0] !== 0) { k++; continue }
      const e = readEnt(k); k = e.next; const g = e.g, base = () => common(g);
      try {
        switch (e.type) {
          case 'LINE': out.push({ k: 'line', ...base(), x1: num(g, 10), y1: num(g, 20), x2: num(g, 11), y2: num(g, 21) }); break;
          case 'LWPOLYLINE': { const vs = []; let cur = null; for (const [c, v] of g) { if (c === 10) { cur = { x: parseFloat(v), y: 0, b: 0 }; vs.push(cur) } else if (c === 20 && cur) cur.y = parseFloat(v); else if (c === 42 && cur) cur.b = parseFloat(v) } const cl = (parseInt(val(g, 70, '0'), 10) & 1) === 1; if (vs.length > 1) out.push({ k: 'pline', ...base(), closed: cl, pts: polyFrom(vs, cl) }); break }
          case 'POLYLINE': { const fl = parseInt(val(g, 70, '0'), 10), vs = []; while (k < pr.length && is0(k, 'VERTEX')) { const v = readEnt(k); k = v.next; if (!(parseInt(val(v.g, 70, '0'), 10) & 16)) vs.push({ x: num(v.g, 10), y: num(v.g, 20), b: num(v.g, 42) }) } if (is0(k, 'SEQEND')) k = readEnt(k).next; if (fl & (16 | 64)) { res.skipped.MESH = (res.skipped.MESH || 0) + 1; break } if (vs.length > 1) out.push({ k: 'pline', ...base(), closed: (fl & 1) === 1, pts: polyFrom(vs, (fl & 1) === 1) }); break }
          case 'CIRCLE': out.push({ k: 'circle', ...base(), cx: num(g, 10), cy: num(g, 20), r: num(g, 40) }); break;
          case 'ARC': out.push({ k: 'arc', ...base(), cx: num(g, 10), cy: num(g, 20), r: num(g, 40), a0: num(g, 50) * Math.PI / 180, a1: num(g, 51) * Math.PI / 180 }); break;
          case 'TEXT': case 'ATTRIB': { const s = txt(val(g, 1, '')); if (!s.trim()) break; const ha = parseInt(val(g, 72, '0'), 10), va = parseInt(val(g, e.type === 'TEXT' ? 73 : 74, '0'), 10), al = (ha || va) && g.some(p => p[0] === 11);
            out.push({ k: 'text', ...base(), x: num(g, al ? 11 : 10), y: num(g, al ? 21 : 20), h: num(g, 40, 2.5), s, rot: num(g, 50) * Math.PI / 180, ha: al ? (ha === 4 ? 1 : Math.min(ha, 2)) : 0, va: al ? (ha === 4 || va === 2 ? 1 : va === 3 ? 2 : 0) : 0 }); break }
          case 'MTEXT': { const s = mtext(g.filter(p => p[0] === 3).map(p => p[1]).join('') + val(g, 1, '')); const h = num(g, 40, 2.5), at = parseInt(val(g, 71, '1'), 10) || 1; let rot = num(g, 50) * Math.PI / 180; if (g.some(p => p[0] === 11)) rot = Math.atan2(num(g, 21), num(g, 11)); if (s) out.push({ k: 'text', ...base(), x: num(g, 10), y: num(g, 20), h, s, rot, ha: (at - 1) % 3, va: [2, 1, 0][Math.floor((at - 1) / 3)] }); break }
          case 'ELLIPSE': { const mx = num(g, 11), my = num(g, 21), rx = Math.hypot(mx, my), ratio = num(g, 40, 1), t0 = num(g, 41, 0), t1 = num(g, 42, Math.PI * 2), rot = Math.atan2(my, mx), cx = num(g, 10), cy = num(g, 20);
            if (Math.abs(((t1 - t0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)) < 1e-6 || Math.abs(t1 - t0 - Math.PI * 2) < 1e-6) out.push({ k: 'ellipse', ...base(), cx, cy, rx, ry: rx * ratio, rot });
            else { let sp = t1 - t0; if (sp < 0) sp += Math.PI * 2; const n = 48, pts = []; for (let j = 0; j <= n; j++) { const t = t0 + sp * j / n, x = rx * Math.cos(t), y = rx * ratio * Math.sin(t); pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]) } out.push({ k: 'pline', ...base(), closed: false, pts }) } break }
          case 'SPLINE': { const fx = all(g, 11), fy = all(g, 21), cxs = all(g, 10), cys = all(g, 20), xs = fx.length > 1 ? fx : cxs, ys = fx.length > 1 ? fy : cys, pts = xs.map((x, j) => [x, ys[j] || 0]); if (pts.length > 1) out.push({ k: 'spline', ...base(), closed: (parseInt(val(g, 70, '0'), 10) & 1) === 1, pts }); break }
          case 'INSERT': { const name = val(g, 2, '').trim(); const sx = num(g, 41, 1), sy = num(g, 42, 1); out.push({ k: 'insert', ...base(), name, x: num(g, 10), y: num(g, 20), sx, sy, rot: num(g, 50) * Math.PI / 180 }); while (k < pr.length && (is0(k, 'ATTRIB'))) { const a = readEnt(k); k = a.next; const s = txt(val(a.g, 1, '')); if (s.trim()) out.push({ k: 'text', ...common(a.g), x: num(a.g, 10), y: num(a.g, 20), h: num(a.g, 40, 2.5), s, rot: num(a.g, 50) * Math.PI / 180 }) } if (is0(k, 'SEQEND')) k = readEnt(k).next; break }
          case 'DIMENSION': { const name = val(g, 2, '').trim(); if (name) out.push({ k: 'insert', ...base(), name, x: 0, y: 0, sx: 1, sy: 1, rot: 0 }); break }
          case 'HATCH': { const h = readHatch(g); if (h) out.push({ k: 'hatch', ...base(), ...h }); break }
          default: res.skipped[e.type] = (res.skipped[e.type] || 0) + 1;
        }
      } catch (err) { res.skipped[e.type] = (res.skipped[e.type] || 0) + 1 }
    }
    return { out, k };
  }
  function readHatch(g) {
    const pat = (val(g, 2, 'ANSI31') || '').trim().toUpperCase(), solid = parseInt(val(g, 70, '0'), 10) === 1 || pat === 'SOLID';
    let j = g.findIndex(p => p[0] === 91); if (j < 0) return null; const npaths = parseInt(g[j][1], 10); j++;
    const paths = [];
    for (let pi = 0; pi < npaths && j < g.length; pi++) {
      while (j < g.length && g[j][0] !== 92) j++; if (j >= g.length) break; const fl = parseInt(g[j][1], 10); j++;
      const pts = [];
      if (fl & 2) { let hasB = 0, n = 0; while (j < g.length && g[j][0] !== 93) { if (g[j][0] === 72) hasB = parseInt(g[j][1], 10); j++ } n = parseInt(g[j][1], 10); j++; const vs = []; for (let v = 0; v < n; v++) { const o = { x: 0, y: 0, b: 0 }; while (j < g.length && g[j][0] !== 10) j++; o.x = parseFloat(g[j][1]); j++; o.y = parseFloat(g[j][1]); j++; if (hasB && g[j] && g[j][0] === 42) { o.b = parseFloat(g[j][1]); j++ } vs.push(o) } pts.push(...polyFrom(vs, true)) }
      else {
        while (j < g.length && g[j][0] !== 93) j++; const ne = parseInt(g[j][1], 10); j++;
        for (let e = 0; e < ne; e++) {
          while (j < g.length && g[j][0] !== 72) j++; const t = parseInt(g[j][1], 10); j++;
          const rd = c => { while (j < g.length && g[j][0] !== c) j++; return parseFloat(g[j++][1]) };
          if (t === 1) { const x1 = rd(10), y1 = rd(20), x2 = rd(11), y2 = rd(21); if (!pts.length) pts.push([x1, y1]); pts.push([x2, y2]) }
          else if (t === 2) { const cx = rd(10), cy = rd(20), r = rd(40), a0 = rd(50) * Math.PI / 180, a1 = rd(51) * Math.PI / 180, ccw = rd(73); let sp = a1 - a0; if (sp <= 0) sp += Math.PI * 2; const n = 16; for (let q = 0; q <= n; q++) { const a = ccw ? a0 + sp * q / n : -(a0 + sp * q / n); pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]) } }
          else return null;
        }
      }
      if (pts.length > 2) paths.push(pts);
    }
    if (!paths.length) return null;
    const area = p => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y }, 0));
    const pts = paths.sort((a, b) => area(b) - area(a))[0];
    const map = { ANSI31: 'ansi31', ANSI32: 'ansi31', ANSI37: 'cross', ANSI38: 'cross', NET: 'cross', 'AR-CONC': 'dots', 'AR-SAND': 'dots', 'AR-B816': 'brick', 'AR-BRSTD': 'brick', BRICK: 'brick' };
    return { pts, pat: solid ? 'solid' : map[pat] || 'ansi31', sc: 1 };
  }
  while (i < pr.length) {
    if (is0(i, 'SECTION')) {
      const name = (pr[i + 1] || [0, ''])[1].trim(); i += 2;
      const end = k => is0(k, 'ENDSEC');
      if (name === 'HEADER') { while (i < pr.length && !end(i)) { if (pr[i][0] === 9 && pr[i][1].trim() === '$INSUNITS') res.insunits = parseInt(pr[i + 1][1], 10); i++ } }
      else if (name === 'TABLES') { while (i < pr.length && !end(i)) { if (is0(i, 'LAYER')) { const e = readEnt(i); i = e.next; const n = (val(e.g, 2, '') || '').trim(); if (n) { const c = parseInt(val(e.g, 62, '7'), 10); res.layers[n] = { color: aciToHex(Math.abs(c)), on: c >= 0 } } } else i++ } }
      else if (name === 'BLOCKS') {
        while (i < pr.length && !end(i)) {
          if (is0(i, 'BLOCK')) { const b = readEnt(i); i = b.next; const n = (val(b.g, 2, '') || '').trim(); const r = readList(i, k => is0(k, 'ENDBLK') || is0(k, 'ENDSEC')); i = r.k; if (is0(i, 'ENDBLK')) i = readEnt(i).next; if (n) res.blocks[n] = { base: { x: num(b.g, 10), y: num(b.g, 20) }, ents: r.out } }
          else i++;
        }
      }
      else if (name === 'ENTITIES') { const r = readList(i, end); res.ents.push(...r.out); i = r.k }
      else while (i < pr.length && !end(i)) i++;
      i++;
    } else i++;
  }
  return res;
}
