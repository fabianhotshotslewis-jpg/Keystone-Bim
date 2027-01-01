// KRONOS BIM — the closed area round a point, made from any lines that cross or touch. Plain functions, no DOM.
const D = Math.hypot, K = p => Math.round(p[0] * 500) + ',' + Math.round(p[1] * 500); // ends within 2 mm count as touching
const area = r => r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y }, 0) / 2;
const inside = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [x, y] = r[i], [u, v] = r[j]; if ((y > p[1]) !== (v > p[1]) && p[0] < (u - x) * (p[1] - y) / (v - y) + x) c = !c } return c };
export function regionAt(segs, p) { // segs: [[x1,y1],[x2,y2]]; gives { pts, holes } or null
  segs = segs.filter(([a, b]) => D(b[0] - a[0], b[1] - a[1]) > 1e-4); if (segs.length > 4000) return null;
  const B = segs.map(([a, b]) => [Math.min(a[0], b[0]) - 0.002, Math.min(a[1], b[1]) - 0.002, Math.max(a[0], b[0]) + 0.002, Math.max(a[1], b[1]) + 0.002]), cut = segs.map(() => [0, 1]);
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const m = B[i], n = B[j]; if (m[0] > n[2] || n[0] > m[2] || m[1] > n[3] || n[1] > m[3]) continue;
    const [a, b] = segs[i], [c, d] = segs[j], r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], k = r[0] * s[1] - r[1] * s[0], L = D(...r), M = D(...s);
    if (Math.abs(k) > 1e-9 * L * M) { const q = [c[0] - a[0], c[1] - a[1]], t = (q[0] * s[1] - q[1] * s[0]) / k, u = (q[0] * r[1] - q[1] * r[0]) / k; if (t > -0.002 / L && t < 1 + 0.002 / L && u > -0.002 / M && u < 1 + 0.002 / M) { cut[i].push(t); cut[j].push(u) } }
    const on = (e, o, v, l, list) => { const t = ((e[0] - o[0]) * v[0] + (e[1] - o[1]) * v[1]) / (l * l); if (t > 0 && t < 1 && Math.abs((e[0] - o[0]) * v[1] - (e[1] - o[1]) * v[0]) / l < 0.002) list.push(t) };
    on(c, a, r, L, cut[i]); on(d, a, r, L, cut[i]); on(a, c, s, M, cut[j]); on(b, c, s, M, cut[j]);
  }
  const N = new Map(), node = q => { const k = K(q); if (N.has(k)) return k; const [i, j] = k.split(',').map(Number); for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const o = (i + a) + ',' + (j + b), m = N.get(o); if (m && D(m.q[0] - q[0], m.q[1] - q[1]) < 0.002) return o } N.set(k, { q, to: new Set() }); return k };
  segs.forEach(([a, b], i) => { const t = cut[i].map(v => Math.max(0, Math.min(1, v))).sort((x, y) => x - y); let was = null; for (const v of t) { const k = node([a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v]); if (was && was !== k) { N.get(was).to.add(k); N.get(k).to.add(was) } was = k } });
  const loose = [...N.keys()].filter(k => N.get(k).to.size < 2); while (loose.length) { const k = loose.pop(), n = N.get(k); if (!n) continue; N.delete(k); for (const o of n.to) { const m = N.get(o); if (m) { m.to.delete(k); if (m.to.size < 2) loose.push(o) } } }
  for (const n of N.values()) n.ring = [...n.to].sort((a, b) => { const g = k => { const q = N.get(k).q; return Math.atan2(q[1] - n.q[1], q[0] - n.q[0]) }; return g(a) - g(b) });
  const seen = new Set(), faces = []; for (const [k, n] of N) for (const o of n.ring) { if (seen.has(k + '>' + o)) continue; const r = []; let a = k, b = o; while (!seen.has(a + '>' + b)) { seen.add(a + '>' + b); r.push(N.get(a).q); const R = N.get(b).ring, c = R[(R.indexOf(a) + R.length - 1) % R.length]; a = b; b = c } faces.push({ r, a: area(r) }) }
  const f = faces.filter(f => f.a > 1e-6 && inside(p, f.r)).sort((x, y) => x.a - y.a)[0]; if (!f) return null;
  const own = new Set(f.r.map(K)), hs = faces.filter(h => h.a < -1e-6 && !h.r.some(q => own.has(K(q))) && inside(h.r[0], f.r)), rd = r => r.filter((q, i) => { const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length]; return Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 1e-9 }).map(q => q.map(v => Math.round(v * 1000) / 1000));
  return { pts: rd(f.r), holes: hs.filter(h => !hs.some(o => o !== h && inside(h.r[0], o.r))).map(h => rd(h.r)) };
}
