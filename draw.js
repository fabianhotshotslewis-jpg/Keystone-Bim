import { extract, weights, autoWeight, detect, readLevels, findScale } from './trace.js';
// KEYSTONE BIM — PDF drawings: sheets, per-view scales, length / area / count takeoff
const PT = 0.0254 / 72; // metres per PDF point on paper
const ELEMENTS = ['Excavation','Foundations','Concrete','Columns','Beams','Slabs','Walls','Blockwork','Plaster / render','Roof','Roof covering','Ceilings','Floor finishes','Tiling','Painting','Windows','Doors','Stairs','Railings','Plumbing','Electrical','Drainage','External works','Other'];

export function initDrawings(ctx) {
  const { $, esc, nf, toast, storeys, changed } = ctx;
  const host = $('#dv'), cvs = $('#pc'), ov = $('#ov'), bar = $('#dbar');
  let lib = null, pdf = null, fileName = '', key = '', pageNo = 1, page = null, pw = 0, ph = 0, labels = null;
  let z = 1, tx = 0, ty = 0, r0 = null, task = null, rT = null;
  let tool = 'pan', pts = [], hover = null, selM = null;
  let D = { file: '', views: [], sheet: {}, meas: [], traces: {} };
  const exCache = {}, found = {}; let levels;
  const uid = () => Math.random().toString(36).slice(2, 9);

  // ---------- persistence (measurements only; the PDF itself stays on your device) ----------
  const save = () => { try { localStorage.setItem('ksd:' + key, JSON.stringify(D)); localStorage.setItem('ksd:last', key) } catch (e) {} };
  const load = k => { try { return JSON.parse(localStorage.getItem('ksd:' + k) || 'null') } catch (e) { return null } };
  try { const k = localStorage.getItem('ksd:last'); const d = k && load(k); if (d) { key = k; D = d; D.traces = D.traces || {} } } catch (e) {}

  // ---------- scale ----------
  const parseRatio = s => { const m = String(s || '').replace(/\s/g, '').match(/^(?:1:)?(\d+(?:\.\d+)?)$/); return m ? +m[1] : null };
  const viewAt = (p, pg = pageNo) => D.views.filter(v => v.page === pg && p.x >= Math.min(v.x0, v.x1) && p.x <= Math.max(v.x0, v.x1) && p.y >= Math.min(v.y0, v.y1) && p.y <= Math.max(v.y0, v.y1))
    .sort((a, b) => Math.abs((a.x1 - a.x0) * (a.y1 - a.y0)) - Math.abs((b.x1 - b.x0) * (b.y1 - b.y0)))[0] || null;
  const mpuFor = m => { const v = m.view && D.views.find(x => x.id === m.view); return v?.mpu || D.sheet[m.page]?.mpu || null };
  const mpuAt = p => viewAt(p)?.mpu || D.sheet[pageNo]?.mpu || null;
  const scaleText = mpu => mpu ? '1:' + nf(mpu / PT, Math.abs(mpu / PT - Math.round(mpu / PT)) < .05 ? 0 : 1) : 'no scale';
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const polyLen = p => p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0);
  const polyArea = p => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0)) / 2;
  const value = (m, mpu = mpuFor(m)) => { if (m.type === 'count') return m.pts.length; if (!mpu) return null;
    const v = m.type === 'len' ? polyLen(m.pts) * mpu : polyArea(m.pts) * mpu * mpu; return m.deduct ? -v : v };
  const UNIT = { len: 'm', area: 'm²', count: 'nr' };

  // ---------- rendering ----------
  const W = () => host.clientWidth, H = () => host.clientHeight;
  function fit() { if (!page) return; z = Math.min(W() / pw, H() / ph) * .94; tx = (W() - pw * z) / 2; ty = (H() - ph * z) / 2; update(true) }
  function update(now) {
    if (r0) { const k = z / r0.z; cvs.style.transform = `translate(${tx - r0.tx * k}px,${ty - r0.ty * k}px) scale(${k})` }
    overlay(); clearTimeout(rT); rT = setTimeout(render, now ? 0 : 140);
  }
  async function render() {
    if (!page || host.hidden) return; const w = W(), h = H(), d = Math.min(devicePixelRatio || 1, 2); if (!w || !h) return;
    if (task) { try { task.cancel() } catch (e) {} }
    const b = document.createElement('canvas'); b.width = Math.round(w * d); b.height = Math.round(h * d);
    const bx = b.getContext('2d'); bx.fillStyle = '#fff'; bx.fillRect(0, 0, b.width, b.height);
    const st = { z, tx, ty }; const vp = page.getViewport({ scale: z * d });
    task = page.render({ canvasContext: bx, viewport: vp, transform: [1, 0, 0, 1, tx * d, ty * d] });
    try { await task.promise } catch (e) { return }
    cvs.width = b.width; cvs.height = b.height; cvs.style.width = w + 'px'; cvs.style.height = h + 'px';
    cvs.getContext('2d').drawImage(b, 0, 0); cvs.style.display = 'block'; r0 = st; const k = z / r0.z; cvs.style.transform = `translate(${tx - r0.tx * k}px,${ty - r0.ty * k}px) scale(${k})`;
  }
  const S = p => [p.x * z + tx, p.y * z + ty];
  const P = (cx, cy) => { const r = host.getBoundingClientRect(); return { x: (cx - r.left - tx) / z, y: (cy - r.top - ty) / z } };
  function overlay() {
    ov.setAttribute('viewBox', `0 0 ${W()} ${H()}`); if (!page) { ov.innerHTML = ''; return }
    let h = '';
    for (const v of D.views.filter(v => v.page === pageNo)) { const [a, b] = S({ x: Math.min(v.x0, v.x1), y: Math.min(v.y0, v.y1) }), [c, d] = S({ x: Math.max(v.x0, v.x1), y: Math.max(v.y0, v.y1) });
      h += `<rect x="${a}" y="${b}" width="${c - a}" height="${d - b}" fill="none" stroke="#1d4ed8" stroke-width="2" stroke-dasharray="7 5"/><g transform="translate(${a + 4},${b + 4})"><rect width="${Math.min(260, 12 + 7.2 * (v.name.length + 10))}" height="24" rx="5" fill="#1d4ed8"/><text x="8" y="16.5" fill="#fff" font-size="13" font-weight="600">${esc(v.name)} · ${esc(scaleText(v.mpu))}</text></g>` }
    for (const t of Object.values(D.traces || {}).filter(t => t.page === pageNo)) { const ox = Math.min(t.box.x0, t.box.x1), oy = Math.min(t.box.y0, t.box.y1);
      const Q = (x, zz) => S({ x: ox + x / t.mpu, y: oy + zz / t.mpu });
      for (const w of t.r.walls) if (!w.del) { const [a, b] = Q(w.x0, w.z0), [c, e] = Q(w.x1, w.z1); h += `<line x1="${a}" y1="${b}" x2="${c}" y2="${e}" stroke="${w.col ? '#16a34a' : '#7c3aed'}" stroke-opacity=".55" stroke-width="${Math.max(2, w.t / t.mpu * z)}"/>` }
      for (const o of t.r.openings) if (!o.del) { const [a, b] = Q(o.x0, o.z0), [c, e] = Q(o.x1, o.z1); h += `<line x1="${a}" y1="${b}" x2="${c}" y2="${e}" stroke="${o.kind === 'door' ? '#ea580c' : '#0891b2'}" stroke-width="${Math.max(3, o.t / t.mpu * z)}"/>` } }
    for (const m of D.meas.filter(m => m.page === pageNo)) h += shape(m.type, m.pts, m.id === selM, m.deduct);
    if (pts.length) { const live = hover && tool !== 'count' ? pts.concat([hover]) : pts;
      h += tool === 'view' && live.length === 2 ? (() => { const [a, b] = S(live[0]), [c, d] = S(live[1]); return `<rect x="${Math.min(a, c)}" y="${Math.min(b, d)}" width="${Math.abs(c - a)}" height="${Math.abs(d - b)}" fill="#1d4ed81a" stroke="#1d4ed8" stroke-width="2"/>` })()
        : shape(tool === 'cal' ? 'len' : tool, live, true) }
    ov.innerHTML = h;
  }
  const COL = { len: '#ea580c', area: '#16a34a', count: '#db2777', cal: '#1d4ed8', view: '#1d4ed8' };
  function shape(t, p, hi, ded) {
    const c = ded ? '#dc2626' : COL[t] || '#1d4ed8', w = hi ? 4 : 3, s = p.map(S);
    if (t === 'count') return s.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${hi ? 10 : 8}" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${x}" y="${y + 4}" fill="#fff" font-size="11" font-weight="700" text-anchor="middle">${i + 1}</text>`).join('');
    const d = s.map((q, i) => (i ? 'L' : 'M') + q[0] + ' ' + q[1]).join('') + (t === 'area' && s.length > 2 ? 'Z' : '');
    return `<path d="${d}" fill="${t === 'area' ? c + '40' : 'none'}" stroke="${c}" stroke-width="${w}" stroke-linejoin="round"/>` + s.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#fff" stroke="${c}" stroke-width="2"/>`).join('');
  }
  new ResizeObserver(() => { if (!host.hidden && page) update(true) }).observe(host);

  // ---------- pointer: drag pans, tap measures, pinch / wheel zoom ----------
  const ptrs = new Map(); let pinch = null, moved = false, last = null, start = null;
  host.addEventListener('pointerdown', e => { if (e.target.closest('.dtools,#dbar')) return; host.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = false; last = [e.clientX, e.clientY]; start = [e.clientX, e.clientY];
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z, tx, ty, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } } });
  host.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) { if (page && tool !== 'pan' && pts.length) { hover = constrain(P(e.clientX, e.clientY), e.shiftKey); overlay(); liveBar() } return }
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()], r = host.getBoundingClientRect(); const k = Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d; const nz = Math.max(.002, Math.min(20000, pinch.z * k));
      const mx = pinch.m[0] - r.left, my = pinch.m[1] - r.top; tx = mx - (mx - pinch.tx) * nz / pinch.z; ty = my - (my - pinch.ty) * nz / pinch.z; z = nz; moved = true; update(); return }
    if (pinch) return; if (!moved) { if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 6) return; moved = true }
    tx += e.clientX - last[0]; ty += e.clientY - last[1]; last = [e.clientX, e.clientY]; update() });
  const up = e => { if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (!moved && ptrs.size === 0 && page) tap(constrain(P(e.clientX, e.clientY), e.shiftKey), e) };
  host.addEventListener('pointerup', up); host.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); pinch = null });
  host.addEventListener('wheel', e => { if (!page) return; e.preventDefault(); const r = host.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const nz = Math.max(.002, Math.min(20000, z * Math.exp(-e.deltaY * .0015))); tx = mx - (mx - tx) * nz / z; ty = my - (my - ty) * nz / z; z = nz; update() }, { passive: false });
  host.addEventListener('dblclick', e => { if (['len', 'area'].includes(tool) && pts.length) { pts.pop(); finish() } });
  function constrain(p, shift) { if (!shift || !pts.length) return p; const a = pts[pts.length - 1]; return Math.abs(p.x - a.x) > Math.abs(p.y - a.y) ? { x: p.x, y: a.y } : { x: a.x, y: p.y } }

  function tap(p, e) {
    if (tool === 'pan') { const hit = D.meas.filter(m => m.page === pageNo).find(m => m.pts.some(q => dist(q, p) * z < 12)); selM = hit?.id || null; overlay(); changed(); return }
    if (['len', 'area', 'count'].includes(tool) && !pts.length && !mpuAt(p) && tool !== 'count') { toast('Set a scale for this view first — use View box or Calibrate'); return }
    pts.push(p); hover = null;
    if ((tool === 'view' || tool === 'cal') && pts.length === 2) { tool === 'view' ? viewForm() : calForm(); return }
    overlay(); liveBar();
  }
  function liveBar() {
    if (!['len', 'area', 'count'].includes(tool) || !pts.length) { bar.hidden = true; return }
    const live = hover && tool !== 'count' ? pts.concat([hover]) : pts; const v = value({ type: tool, pts: live, page: pageNo }, mpuAt(pts[0]));
    bar.hidden = false; bar.querySelector('b').textContent = (v == null ? '—' : nf(v, tool === 'count' ? 0 : 2)) + ' ' + UNIT[tool];
  }
  bar.querySelector('[data-a=done]').onclick = () => finish();
  bar.querySelector('[data-a=undo]').onclick = () => { pts.pop(); overlay(); liveBar() };
  bar.querySelector('[data-a=cancel]').onclick = () => { pts = []; hover = null; overlay(); liveBar() };
  addEventListener('keydown', e => { if (host.hidden || document.querySelector('.modal.on')) return; if (e.key === 'Escape') { pts = []; overlay(); liveBar() } if (e.key === 'Enter' && pts.length) finish() });

  // ---------- forms ----------
  function form(title, fields, ok, cancel) {
    const m = $('#modal'), b = m.querySelector('.card');
    b.innerHTML = `<h3>${esc(title)}</h3>` + fields.map(f => f.type === 'check' ? `<label class="ck"><input type="checkbox" name="${f.k}" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label>`
      : f.type === 'select' ? `<label>${esc(f.label)}<select class="f" name="${f.k}">${f.options.map(o => `<option value="${esc(o[0])}" ${o[0] === f.value ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`
      : f.type === 'note' ? `<p class="note">${esc(f.label)}</p>`
      : `<label>${esc(f.label)}<input class="f" name="${f.k}" value="${esc(f.value ?? '')}" ${f.list ? `list="dl-${f.k}"` : ''} ${f.num ? 'inputmode="decimal"' : ''} placeholder="${esc(f.ph || '')}">${f.list ? `<datalist id="dl-${f.k}">${f.list.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}</label>`).join('')
      + `<div class="seg"><button class="btn b" data-ok>Save</button><button class="btn" data-no>Cancel</button></div>`;
    m.classList.add('on'); setTimeout(() => b.querySelector('input,select')?.focus(), 30);
    const close = () => m.classList.remove('on');
    b.querySelector('[data-no]').onclick = () => { close(); cancel?.() };
    b.querySelector('[data-ok]').onclick = () => { const o = {}; b.querySelectorAll('[name]').forEach(i => o[i.name] = i.type === 'checkbox' ? i.checked : i.value.trim()); if (ok(o) !== false) close() };
    b.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') b.querySelector('[data-ok]').click(); if (e.key === 'Escape') b.querySelector('[data-no]').click() };
  }
  const reset = () => { pts = []; hover = null; overlay(); liveBar() };
  function viewForm(v) {
    const isNew = !v; const n = D.views.filter(x => x.page === pageNo).length + 1;
    form(isNew ? 'Name this view' : 'Edit view', [{ k: 'name', label: 'View name', value: v?.name || (n === 1 ? 'Plan' : 'View ' + n), list: ['Ground floor plan', 'First floor plan', 'Roof plan', 'Foundation plan', 'Section A-A', 'Section B-B', 'Front elevation', 'Rear elevation', 'Side elevation', 'Detail'] },
      { k: 'scale', label: 'Scale of this view', value: v?.mpu ? scaleText(v.mpu) : (found[pageNo] ? '1:' + found[pageNo].ratio : ''), ph: 'e.g. 1:50', num: true },
      ...(isNew && found[pageNo] ? [{ type: 'note', label: 'Filled in from the dimensions on this sheet. Printed scales are sometimes wrong when a sheet was shrunk to fit; this one is measured.' }] : []),
      { type: 'note', label: 'Leave scale blank if the view says NTS or you are unsure, then use Calibrate on a known dimension inside it.' }],
      o => { const r = parseRatio(o.scale); if (o.scale && !r) { toast('Scale should look like 1:50'); return false }
        if (isNew) { D.views.push({ id: uid(), page: pageNo, x0: pts[0].x, y0: pts[0].y, x1: pts[1].x, y1: pts[1].y, name: o.name || 'View', mpu: r ? r * PT : null }) }
        else { v.name = o.name || v.name; if (r) v.mpu = r * PT }
        save(); reset(); setTool('pan'); changed() }, reset);
  }
  function calForm() {
    const v = viewAt(pts[0]); const px = dist(pts[0], pts[1]);
    form('Calibrate scale', [{ k: 'len', label: 'Real length of the line you drew (metres)', ph: 'e.g. 3.6', num: true },
      { k: 'to', label: 'Apply to', type: 'select', value: v ? v.id : 'sheet', options: (v ? [[v.id, 'This view: ' + v.name]] : []).concat([['sheet', 'Whole sheet (parts outside any view box)']]) }],
      o => { const L = parseFloat(String(o.len).replace(/[^0-9.]/g, '')); if (!(L > 0)) { toast('Enter the real length in metres'); return false }
        const mpu = L / px; if (o.to === 'sheet') D.sheet[pageNo] = { mpu }; else D.views.find(x => x.id === o.to).mpu = mpu;
        save(); toast('Scale set to ' + scaleText(mpu)); reset(); setTool('pan'); changed() }, reset);
  }
  function measForm(m) {
    const isNew = !m.id; const st = storeys();
    form(isNew ? 'Save measurement' : 'Edit measurement', [{ k: 'name', label: 'Description', value: m.name || '', ph: m.type === 'area' ? 'e.g. Classroom 1 floor' : m.type === 'count' ? 'e.g. WC pans' : 'e.g. External wall, gridline A' },
      { k: 'element', label: 'Element / trade', value: m.element || '', list: ELEMENTS },
      { k: 'storey', label: 'Storey / area', value: m.storey || '', list: st.length ? st : ['Ground Floor', 'First Floor', 'Roof', 'External'] },
      ...(m.type === 'count' ? [] : [{ k: 'deduct', type: 'check', label: 'Deduction (e.g. door or window opening)', value: m.deduct }])],
      o => { Object.assign(m, { name: o.name || ({ len: 'Length', area: 'Area', count: 'Count' }[m.type]), element: o.element || 'Other', storey: o.storey || 'Unassigned', deduct: !!o.deduct });
        if (isNew) { m.id = uid(); D.meas.push(m) } save(); reset(); selM = m.id; overlay(); changed(); toast('Saved — it now shows in Quantities') }, () => { if (isNew) { pts = m.pts; overlay(); liveBar() } });
  }
  function finish() {
    if (tool === 'len' && pts.length < 2 || tool === 'area' && pts.length < 3 || !pts.length) { toast(tool === 'area' ? 'An area needs at least 3 points' : 'Add more points first'); return }
    const p0 = pts[0], v = viewAt(p0); const m = { type: tool, page: pageNo, pts: pts.slice(), view: v?.id || null }; pts = []; hover = null; bar.hidden = true; measForm(m);
  }
  function setTool(t) { tool = t; pts = []; hover = null; host.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t)); host.style.cursor = t === 'pan' ? 'grab' : 'crosshair'; overlay(); liveBar();
    const tip = { view: 'Tap two opposite corners around one view (plan, section or elevation).', cal: 'Tap both ends of a dimension you know, then enter its real length.', len: 'Tap along the line. Shift keeps it straight. Finish when done.', area: 'Tap round the outline. Finish to close it.', count: 'Tap each item. Finish when done.' }[t]; if (tip) toast(tip) }
  host.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { if (!page) { toast('Open a PDF drawing first'); return } setTool(b.dataset.t) });
  $('#dfit').onclick = () => fit();

  // ---------- make 3D from a view ----------
  async function traceForm(target) {
    const v = target === 'sheet' ? null : D.views.find(x => x.id === target), key = v ? v.id : 'sheet' + pageNo;
    const mpu = v ? v.mpu : D.sheet[pageNo]?.mpu; if (!mpu) { toast('Give this view a scale first (Edit, or Calibrate)'); return }
    toast('Reading the drawing lines…');
    const data = exCache[pageNo] || (exCache[pageNo] = await extract(page, lib.OPS));
    if (levels === undefined) { try { levels = await readLevels(pdf) } catch (e) { levels = null } }
    const box = v ? { x0: v.x0, y0: v.y0, x1: v.x1, y1: v.y1 } : { x0: 0, y0: 0, x1: pw, y1: ph };
    const ws = weights(data, box, mpu).filter(w => w.len > 1).slice(0, 8); if (!ws.length) { toast('No drawn lines found here — this may be a scanned PDF, which needs tracing by hand'); return }
    const aw = autoWeight(ws), old = D.traces[key], st = [...new Set(Object.values(D.traces).map(t => t.storey))];
    form((old ? 'Redo' : 'Make') + ' 3D from ' + (v ? v.name : sheetName(pageNo)), [
      { k: 'storey', label: 'Storey', value: old?.storey || 'Ground Floor', list: st.concat(['Ground Floor', 'First Floor', 'Second Floor']) },
      { k: 'h', label: 'Wall height, floor to underside of slab (m)', value: old?.h ?? (levels ? levels.height.toFixed(3) : '3.0'), num: true },
      ...(levels && !old ? [{ type: 'note', label: `Read from the sections: floor level ${levels.floor.toFixed(3)} m, underside of slab ${levels.bos.toFixed(3)} m.` }] : []),
      { k: 'w', label: 'Wall line weight', type: 'select', value: String(old?.w ?? aw), options: ws.map(x => [String(x.w), `${x.w} pt — ${Math.round(x.len)} m of line${x.w === aw ? ' (walls, best guess)' : ''}`]) },
      { k: 'sill', label: 'Window sill height (m)', value: old?.sill ?? '0.9', num: true },
      { k: 'head', label: 'Window and door head height (m)', value: old?.head ?? '2.1', num: true },
      { k: 'level', label: 'Floor level of this storey (m)', value: old?.level ?? '0', num: true },
      { k: 'ox', label: 'Shift east (m), to line up blocks on separate sheets', value: old?.ox ?? '0', num: true },
      { k: 'oz', label: 'Shift south (m)', value: old?.oz ?? '0', num: true }],
      o => { const n = x => parseFloat(String(x).replace(/[^0-9.\-]/g, '')); const h = n(o.h);
        if (!(h > 1 && h < 30)) { toast('Wall height should be in metres, like 3.05'); return false }
        const r = detect(data, box, mpu, { weight: parseFloat(o.w) });
        if (!r.walls.length) { toast('No walls found with that line weight — try another'); return false }
        D.traces[key] = { page: pageNo, box, mpu, view: v?.name || sheetName(pageNo), storey: o.storey || 'Ground Floor', h, w: parseFloat(o.w), sill: n(o.sill) || 0, head: n(o.head) || 2.1, level: n(o.level) || 0, ox: n(o.ox) || 0, oz: n(o.oz) || 0, r };
        save(); overlay(); changed(); ctx.onTraces(D.traces, D.file);
        const W = r.walls.filter(x => !x.col).length, dd = r.openings.filter(x => x.kind === 'door').length;
        toast(`Found ${W} walls, ${r.openings.length - dd} windows, ${dd} doors — open the Model tab to see it in 3D`) });
  }
  // ---------- open / page ----------
  async function open(file) {
    const prog = (t, p) => { $('#dempty').hidden = false; $('#dempty').innerHTML = `<div><h3>${esc(t)}</h3>${p != null ? `<div class="bar"><i style="width:${Math.round(p * 100)}%"></i></div>` : ''}</div>` };
    try { prog('Opening ' + file.name + '…', .05);
      if (!lib) { lib = await import(ctx.lazyURL('pdf') || new URL('./lib/pdf.min.js', import.meta.url).href); lib.GlobalWorkerOptions.workerSrc = ctx.lazyURL('pdfworker') || new URL('./lib/pdf.worker.min.js', import.meta.url).href }
      const buf = new Uint8Array(await file.arrayBuffer()); prog('Reading ' + file.name + ' (' + (buf.length / 1048576).toFixed(1) + ' MB)…', .3); const lt = lib.getDocument({ data: buf, isEvalSupported: false }); lt.onProgress = e => e.total && prog('Reading ' + file.name + '…', .3 + .6 * e.loaded / e.total); const doc = await lt.promise;
      if (pdf) pdf.destroy(); pdf = doc; fileName = file.name; key = file.name + ':' + file.size; D = load(key) || { file: file.name, views: [], sheet: {}, meas: [] }; D.file = file.name; D.traces = D.traces || {}; levels = undefined; for (const k in exCache) delete exCache[k];
      try { labels = await pdf.getPageLabels() } catch (e) { labels = null } save(); selM = null; await go(1); changed();
    } catch (e) { console.error(e); const msg = /password/i.test(e?.name + e?.message) ? 'This PDF is password-protected. Save an unlocked copy and open that.' : /Invalid|corrupt|structure/i.test(e?.message) ? 'This file looks damaged or is not a real PDF.' : 'Your browser could not open it (' + (e?.message || e) + '). Update Chrome or Edge, or open the offline KEYSTONE file instead.';
      $('#dempty').hidden = false; $('#dempty').innerHTML = `<div><h3>Could not open ${esc(file.name)}</h3><p class="note">${esc(msg)}</p><button class="btn y" onclick="document.getElementById('pdfIn').click()">Try another PDF</button></div>`; toast('Could not open the PDF') }
  }
  async function go(n) { if (!pdf) return; pageNo = Math.max(1, Math.min(pdf.numPages, n)); page = await pdf.getPage(pageNo); const vp = page.getViewport({ scale: 1 }); pw = vp.width; ph = vp.height; r0 = null; cvs.style.transform = ''; reset(); $('#dempty').hidden = true; fit(); changed(); autoScale(pageNo) }
  async function autoScale(n) {
    try { const pg = page; const data = exCache[n] || (exCache[n] = await extract(pg, lib.OPS)); if (found[n] === undefined) found[n] = await findScale(pg, data);
      const s = found[n]; if (n !== pageNo) return;
      if (s && !D.sheet[n]) { D.sheet[n] = { mpu: s.mpu, auto: true }; save(); overlay(); toast(`Scale worked out from ${s.agree} dimensions: 1:${s.ratio}`) }
      changed() } catch (e) { console.warn(e) }
  }
  const sheetName = n => labels?.[n - 1] ? 'Sheet ' + labels[n - 1] : 'Sheet ' + n;
  function zoomTo(m) { if (m.page !== pageNo) { go(m.page).then(() => zoomTo(m)); return } const xs = m.pts.map(p => p.x), ys = m.pts.map(p => p.y), pad = 40;
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); z = Math.min(8, (W() - 2 * pad) / Math.max(x1 - x0, 20), (H() - 2 * pad) / Math.max(y1 - y0, 20));
    tx = W() / 2 - (x0 + x1) / 2 * z; ty = H() / 2 - (y0 + y1) / 2 * z; selM = m.id; update(true) }

  // ---------- side panel ----------
  function panel() {
    const n = pdf?.numPages || 0, mv = D.meas.filter(m => m.page === pageNo), vs = D.views.filter(v => v.page === pageNo);
    return `<div class="sec"><h2>Drawings</h2><div class="seg"><button class="btn y" id="dopen">Open PDF drawing</button></div>
    ${pdf ? `<p class="note">${esc(fileName)} · ${n} sheet${n > 1 ? 's' : ''}</p><div class="seg"><button class="btn s" id="dprev" ${pageNo <= 1 ? 'disabled' : ''}>◀</button><select class="f" id="dpage" style="flex:1;width:auto">${Array.from({ length: n }, (_, i) => `<option value="${i + 1}" ${i + 1 === pageNo ? 'selected' : ''}>${esc(sheetName(i + 1))}${D.meas.some(m => m.page === i + 1) ? ' ✓' : ''}</option>`).join('')}</select><button class="btn s" id="dnext" ${pageNo >= n ? 'disabled' : ''}>▶</button></div>`
      : D.meas.length ? `<p class="note">${D.meas.length} saved measurements from ${esc(D.file)}. Open that PDF again to see and edit them on the drawing.</p>` : ''}
    <details class="help"><summary>Sections, views and scales</summary><p>A sheet often holds several views at different scales, such as a plan at 1:100 and sections at 1:50. Use <b>View box</b> to draw a box around each view and enter the scale printed under it. Anything you measure inside a box uses that box's scale.</p><p>If a view is NTS or you're unsure the PDF was printed to true size, use <b>Calibrate</b>: tap both ends of a dimension you know (a gridline spacing, a door width) and type its real length.</p><p>Lengths work in any direction, so you can measure heights on sections and elevations. Hold Shift for straight horizontal or vertical lines. Drag or use two fingers to move around; scroll or pinch to zoom.</p></details></div>
    ${pdf ? `<div class="sec"><h2 style="font-size:16px">Scales on this sheet</h2>
      ${vs.map(v => `<div class="row" style="border:1px solid var(--line);border-radius:8px;margin-bottom:6px"><span class="sw" style="background:#1d4ed8"></span><button class="nm" data-vz="${v.id}">${esc(v.name)}</button><span class="ct">${esc(scaleText(v.mpu))}</span><button class="btn s ${D.traces?.[v.id] ? '' : 'y'}" data-v3d="${v.id}">${D.traces?.[v.id] ? 'Redo 3D' : 'Make 3D'}</button><button class="btn s" data-ve="${v.id}">Edit</button><button class="btn s" data-vd="${v.id}" aria-label="Delete view">×</button></div>`).join('') || '<p class="note">No views marked yet.</p>'}
      ${D.sheet[pageNo]?.mpu ? `<div class="seg"><button class="btn s ${D.traces?.['sheet' + pageNo] ? '' : 'y'}" data-v3d="sheet">${D.traces?.['sheet' + pageNo] ? 'Redo 3D from whole sheet' : 'Make 3D from whole sheet'}</button></div>` : ''}
      ${Object.values(D.traces || {}).some(t => t.page === pageNo) ? '<p class="note">Purple = walls found, cyan = windows, orange = doors. Check them against the drawing, then see the Model tab.</p>' : ''}
      ${found[pageNo] ? `<p class="note">Scale from this sheet's dimensions: <b>1:${found[pageNo].ratio}</b> (${found[pageNo].agree} of ${found[pageNo].of} dimensions agree)${D.sheet[pageNo]?.auto ? ', in use' : ''}.</p>` : found[pageNo] === null ? '<p class="note">No scale could be worked out from dimensions here. Type one in or use Calibrate.</p>' : ''}
      <label class="note">Whole sheet scale <input class="f" id="dsheet" placeholder="e.g. 1:100" value="${esc(D.sheet[pageNo]?.mpu ? scaleText(D.sheet[pageNo].mpu) : '')}" inputmode="decimal"></label></div>` : ''}
    ${pdf ? `<div class="sec"><h2 style="font-size:16px">Measurements on this sheet</h2>${mv.length ? `<div class="scroll"><table><thead><tr><th>Description</th><th>Element</th><th class="n">Qty</th></tr></thead><tbody>${mv.map(m => { const v = value(m); return `<tr class="click${m.id === selM ? ' selr' : ''}" data-mz="${m.id}"><td>${esc(m.name)}${m.deduct ? ' <span class="chip" style="background:#dc2626">deduct</span>' : ''}<br><span class="note">${esc(m.storey)}</span></td><td>${esc(m.element)}</td><td class="n">${v == null ? 'no scale' : nf(v, m.type === 'count' ? 0 : 2) + ' ' + UNIT[m.type]}</td></tr>` }).join('')}</tbody></table></div>` : '<p class="note">Pick Length, Area or Count above the drawing to start.</p>'}
      ${selM && mv.some(m => m.id === selM) ? `<div class="seg"><button class="btn s b" id="medit">Edit selected</button><button class="btn s" id="mdel">Delete selected</button></div>` : ''}</div>` : ''}`;
  }
  function bind() {
    $('#dopen').onclick = () => $('#pdfIn').click();
    if (!pdf) return;
    $('#dpage').onchange = e => go(+e.target.value); $('#dprev').onclick = () => go(pageNo - 1); $('#dnext').onclick = () => go(pageNo + 1);
    $('#dsheet').onchange = e => { const r = parseRatio(e.target.value); if (e.target.value && !r) { toast('Scale should look like 1:100'); return } if (r) D.sheet[pageNo] = { mpu: r * PT }; else delete D.sheet[pageNo]; save(); changed() };
    document.querySelectorAll('[data-v3d]').forEach(b => b.onclick = () => traceForm(b.dataset.v3d));
    document.querySelectorAll('[data-ve]').forEach(b => b.onclick = () => viewForm(D.views.find(v => v.id === b.dataset.ve)));
    document.querySelectorAll('[data-vd]').forEach(b => b.onclick = () => { const id = b.dataset.vd; D.views = D.views.filter(v => v.id !== id); if (D.traces?.[id]) { delete D.traces[id]; ctx.onTraces(D.traces, D.file) } D.meas.forEach(m => { if (m.view === id) m.view = null }); save(); overlay(); changed() });
    document.querySelectorAll('[data-vz]').forEach(b => b.onclick = () => { const v = D.views.find(x => x.id === b.dataset.vz); zoomTo({ page: v.page, pts: [{ x: v.x0, y: v.y0 }, { x: v.x1, y: v.y1 }], id: null }) });
    document.querySelectorAll('[data-mz]').forEach(r => r.onclick = () => { zoomTo(D.meas.find(m => m.id === r.dataset.mz)); changed() });
    if ($('#medit')) { $('#medit').onclick = () => measForm(D.meas.find(m => m.id === selM)); $('#mdel').onclick = () => { D.meas = D.meas.filter(m => m.id !== selM); selM = null; save(); overlay(); changed() } }
  }
  $('#pdfIn').onchange = e => { const f = e.target.files[0]; if (f) open(f); e.target.value = '' };

  // ---------- takeoff rows for Quantities / CSV ----------
  function rows() {
    const g = {}; for (const m of D.meas) { const v = value(m); if (v == null) continue; const k = m.storey + '|' + m.element + '|' + m.type;
      const r = g[k] || (g[k] = { storey: m.storey, element: m.element, type: m.type, unit: UNIT[m.type], qty: 0, items: 0, sheets: new Set() }); r.qty += v; r.items++; r.sheets.add(m.page) }
    return Object.values(g).sort((a, b) => a.storey.localeCompare(b.storey) || a.element.localeCompare(b.element));
  }
  return { traces: () => D.traces || {}, editTrace(key, list, i, ch) { const t = D.traces[key]; if (!t) return; if (list === 'slab') t.noSlab = true; else Object.assign(t.r[list][i], ch); save(); overlay(); ctx.onTraces(D.traces, D.file) }, open, show() { host.hidden = false; if (page) update(true); else overlay() }, hide() { host.hidden = true; $('#modal').classList.remove('on') }, panel, bind, rows, file: () => D.file, count: () => D.meas.length };
}
