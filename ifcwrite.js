// KRONOS studio — IFC4 file writer (plain STEP text). Plan y (south) becomes IFC -Y (north up).
import { archParts } from './porch.js';
import { wallParts, corners, existing } from './retain.js';
import { partsOf, profile, railsOf } from './stairs.js';
import { pitched } from './roofs.js';
import { extendedWalls, openingsOf, slabFor, wallH, WALL_TYPES, foundations } from './model.js';

export function writeIFC(P) {
  const L = []; let n = 0;
  const id = () => '#' + (++n);
  const put = s => { const i = id(); L.push(i + '=' + s + ';'); return i };
  const f = v => { const s = (Math.round(v * 1e5) / 1e5).toString(); return s.includes('.') || s.includes('e') ? s : s + '.' };
  const str = s => "'" + String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, '?') + "'";
  const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  const guid = () => { let g = C[Math.floor(Math.random() * 4)]; for (let i = 0; i < 21; i++) g += C[Math.floor(Math.random() * 64)]; return str(g) };
  const pt = (x, y, z) => put(z === undefined ? `IFCCARTESIANPOINT((${f(x)},${f(y)}))` : `IFCCARTESIANPOINT((${f(x)},${f(y)},${f(z)}))`);
  const dir = (x, y, z) => put(z === undefined ? `IFCDIRECTION((${f(x)},${f(y)}))` : `IFCDIRECTION((${f(x)},${f(y)},${f(z)}))`);

  const person = put(`IFCPERSON($,${str('KRONOS user')},$,$,$,$,$,$)`);
  const org = put(`IFCORGANIZATION($,${str('KRONOS')},$,$,$)`);
  const po = put(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = put(`IFCAPPLICATION(${org},${str('1.0')},${str('KRONOS BIM')},${str('KRONOS')})`);
  const oh = put(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,$,$,$,${Math.floor(Date.now() / 1000)})`);
  const Z = dir(0, 0, 1), X = dir(1, 0, 0), O = pt(0, 0, 0);
  const wcs = put(`IFCAXIS2PLACEMENT3D(${O},${Z},${X})`);
  const ctx = put(`IFCGEOMETRICREPRESENTATIONCONTEXT($,${str('Model')},3,1.E-05,${wcs},$)`);
  const body = put(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT(${str('Body')},${str('Model')},*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const u1 = put(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`), u2 = put(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`), u3 = put(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`), u4 = put(`IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)`);
  const units = put(`IFCUNITASSIGNMENT((${u1},${u2},${u3},${u4}))`);
  const proj = put(`IFCPROJECT(${guid()},${oh},${str(P.name)},$,$,$,$,(${ctx}),${units})`);
  const place = (rel, x, y, z, rx = 1, ry = 0) => { const a = put(`IFCAXIS2PLACEMENT3D(${pt(x, y, z)},${Z},${rx === 1 && ry === 0 ? X : dir(rx, ry, 0)})`); return put(`IFCLOCALPLACEMENT(${rel || '$'},${a})`) };
  const sitePl = place(null, 0, 0, 0);
  const site = put(`IFCSITE(${guid()},${oh},${str('Site')},$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldPl = place(sitePl, 0, 0, 0);
  const bld = put(`IFCBUILDING(${guid()},${oh},${str(P.name)},$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`);
  put(`IFCRELAGGREGATES(${guid()},${oh},$,$,${proj},(${site}))`);
  put(`IFCRELAGGREGATES(${guid()},${oh},$,$,${site},(${bld}))`);

  // extruded rectangle, profile centred at (cx,cy) in the placement's XY, from z0 up by depth
  const box = (xd, yd, depth, cx, cy, z0) => {
    const pp = put(`IFCAXIS2PLACEMENT2D(${pt(cx, cy)},$)`);
    const prof = put(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${pp},${f(xd)},${f(yd)})`);
    const sp = put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, z0)},$,$)`);
    return put(`IFCEXTRUDEDAREASOLID(${prof},${sp},${Z},${f(depth)})`);
  };
  const shape = solids => { const r = put(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('SweptSolid')},(${solids.join(',')}))`); return put(`IFCPRODUCTDEFINITIONSHAPE($,$,(${r}))`) };
  const pset = (el, name, props) => { const ps = Object.entries(props).map(([k, v]) => put(`IFCPROPERTYSINGLEVALUE(${str(k)},$,${typeof v === 'number' ? `IFCREAL(${f(v)})` : typeof v === 'boolean' ? `IFCBOOLEAN(.${v ? 'T' : 'F'}.)` : `IFCLABEL(${str(v)})`},$)`));
    const s = put(`IFCPROPERTYSET(${guid()},${oh},${str(name)},$,(${ps.join(',')}))`); put(`IFCRELDEFINESBYPROPERTIES(${guid()},${oh},$,$,(${el}),${s})`) };

  const storeys = [];
  const lvls = [...P.levels].sort((a, b) => a.elev - b.elev);
  lvls.forEach((lv, li) => {
    const stPl = place(bldPl, 0, 0, lv.elev);
    const st = put(`IFCBUILDINGSTOREY(${guid()},${oh},${str(lv.name)},$,$,${stPl},$,$,.ELEMENT.,${f(lv.elev)})`);
    storeys.push(st); const inside = [];
    for (const e of extendedWalls(P, lv.id)) {
      const w = e.w, h = wallH(P, w);
      const pl = place(stPl, e.ax, -e.ay, 0, e.ux, -e.uy);
      const wall = put(`IFCWALL(${guid()},${oh},${str(WALL_TYPES[w.type]?.name || 'Wall')},$,$,${pl},${shape([box(e.len, w.t, h, e.len / 2, 0, 0)])},$,.STANDARD.)`);
      inside.push(wall); pset(wall, 'Pset_WallCommon', { Reference: WALL_TYPES[w.type]?.name || 'Wall', LoadBearing: w.type === 'rc250' });
      for (const o of openingsOf(P, w.id)) {
        const opl = place(pl, e.eA + o.off, 0, o.sill);
        const hh = Math.min(o.h, h - o.sill);
        const op = put(`IFCOPENINGELEMENT(${guid()},${oh},${str('Opening')},$,$,${opl},${shape([box(o.w, w.t + 0.1, hh, 0, 0, 0)])},$,.OPENING.)`);
        put(`IFCRELVOIDSELEMENT(${guid()},${oh},$,$,${wall},${op})`);
        const fpl = place(opl, 0, 0, 0);
        const fill = o.kind === 'door'
          ? put(`IFCDOOR(${guid()},${oh},${str('Door ' + Math.round(o.w * 1000) + ' x ' + Math.round(o.h * 1000))},$,$,${fpl},${shape([box(o.w, 0.05, hh, 0, 0, 0)])},$,${f(hh)},${f(o.w)},.DOOR.,${o.roll ? '.ROLLINGUP.' : o.w > 1.5 ? '.DOUBLE_DOOR_SINGLE_SWING.' : o.hs === 'b' ? '.SINGLE_SWING_RIGHT.' : '.SINGLE_SWING_LEFT.'},$)`)
          : put(`IFCWINDOW(${guid()},${oh},${str('Window ' + Math.round(o.w * 1000) + ' x ' + Math.round(o.h * 1000))},$,$,${fpl},${shape([box(o.w, 0.05, hh, 0, 0, 0)])},$,${f(hh)},${f(o.w)},.WINDOW.,.SINGLE_PANEL.,$)`);
        put(`IFCRELFILLSELEMENT(${guid()},${oh},$,$,${op},${fill})`); inside.push(fill);
      }
    }
    for (const c of P.columns.filter(c => c.lv === lv.id)) {
      const low = lv === [...P.levels].sort((a, b) => a.elev - b.elev)[0] ? Math.max(0, -(P.found?.gl ?? 0.15)) : 0, cpl = place(stPl, c.x, -c.y, -low);
      if (c.sh) { inside.push(put(`IFCCOLUMN(${guid()},${oh},${str('Stiffener column')},$,$,${cpl},${shape([put(`IFCEXTRUDEDAREASOLID(${put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${put(`IFCPOLYLINE((${[...c.sh, c.sh[0]].map(p => pt(p[0], -p[1])).join(',')}))`)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, 0)},$,$)`)},${Z},${f(lv.height + low)})`)])},$,.COLUMN.)`)); continue }
      inside.push(put(`IFCCOLUMN(${guid()},${oh},${str('Column ' + Math.round(c.s * 1000) + ' x ' + Math.round(c.s * 1000))},$,$,${cpl},${shape([c.rd ? put(`IFCEXTRUDEDAREASOLID(${put(`IFCCIRCLEPROFILEDEF(.AREA.,$,${put(`IFCAXIS2PLACEMENT2D(${pt(0, 0)},$)`)},${f(c.s / 2)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, 0)},$,$)`)},${Z},${f((c.h || lv.height) + low)})`) : box(c.s, c.s, (c.h || lv.height) + low, 0, 0, 0)])},$,.COLUMN.)`));
    }
    // fittings as plain boxes of the right size, in the right place
    for (const q of (P.fix || []).filter(q => q.lv === lv.id && !['step', 'fan', 'light', 'lamp', 'plant'].includes(q.k))) { const t = q.r % 2 ? [q.w, q.d] : [q.d, q.w], on = q.k === 'board', nm = { wc: 'Toilet', basin: 'Basin', counter: 'Counter', trough: 'Wash trough', urinal: 'Urinal', fridge: 'Freezer', board: 'White board', table: 'Table', shower: 'Shower', chair: 'Chair', range: 'Cooker', tray: 'Slop or mop sink', pin: 'Pin board', fire: 'Fire extinguisher', cupb: 'Wall cupboard', shelf: 'Shelves', socket: 'Double socket', switch: 'Light switch', bath: 'Bath tub', bed: 'Bed', sofa: 'Sofa', robe: 'Wardrobe', washer: 'Washing machine', tank: 'Water tank' }[q.k] || 'Fitting', sh = shape([on ? box(q.r % 2 ? q.w : 0.05, q.r % 2 ? 0.05 : q.w, 1.2, (q.r === 0 ? -1 : q.r === 2 ? 1 : 0) * (q.d - 0.05) / 2, (q.r === 1 ? 1 : q.r === 3 ? -1 : 0) * (q.d - 0.05) / 2, 0) : box(t[0], t[1], q.k === 'shower' ? 0.1 : q.h, 0, 0, (q.k === 'fire' ? 0.95 : q.k === 'switch' ? 1.2 : q.k === 'socket' ? 0.4 : q.z || 0) + (q.dz || 0))]);
      inside.push(put(`IFCFURNISHINGELEMENT(${guid()},${oh},${str(nm)},$,$,${place(stPl, q.x, -q.y, on ? 0.9 : 0)},${sh},$)`)) }
    // paving (open concrete areas) and ramps; plan y runs down the screen, IFC y runs north
    const poly = ps => put(`IFCPOLYLINE((${[...ps, ps[0]].map(p => pt(p[0], -p[1])).join(',')}))`);
    for (const a of (P.pave || []).filter(a => a.lv === lv.id)) { const t2 = a.t ?? 0.15;
      if (a.kind === 'beam') { const [p, q] = a.pts, len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.01) continue; const h = a.d - (a.over || 0), pr = put(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${put(`IFCAXIS2PLACEMENT2D(${pt(len / 2, 0)},$)`)},${f(len)},${f(a.w)})`);
        inside.push(put(`IFCBEAM(${guid()},${oh},${str((a.name || 'Beam') + ' ' + Math.round(a.w * 1000) + ' x ' + Math.round(a.d * 1000))},$,$,${place(stPl, 0, 0, 0)},${shape([put(`IFCEXTRUDEDAREASOLID(${pr},${put(`IFCAXIS2PLACEMENT3D(${pt(p[0], -p[1], a.top - a.d)},${Z},${dir((q[0] - p[0]) / len, -(q[1] - p[1]) / len, 0)})`)},${Z},${f(h)})`)])},$,.BEAM.)`)); continue }
      const mesh = q => { const n = q.poly.length, v = [...q.poly.map((p, i) => [...p, q.zb[i]]), ...q.poly.map((p, i) => [...p, q.zt[i]])], f3 = []; for (let i = 1; i + 1 < n; i++) f3.push([0, i, i + 1], [n, n + i + 1, n + i]); for (let i = 0; i < n; i++) { const j = (i + 1) % n; f3.push([i, n + i, n + j], [i, n + j, j]) } return put(`IFCTRIANGULATEDFACESET(${put(`IFCCARTESIANPOINTLIST3D((${v.map(p => `(${f(p[0])},${f(-p[1])},${f(p[2])})`).join(',')}))`)},$,.T.,(${f3.map(t => `(${t.map(k => k + 1).join(',')})`).join(',')}),$)`) };
      if (a.kind === 'arch') { inside.push(put(`IFCBEAM(${guid()},${oh},${str(a.name || 'Arch')},$,$,${place(stPl, 0, 0, 0)},${put(`IFCPRODUCTDEFINITIONSHAPE($,$,(${put(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('Tessellation')},(${archParts(a).map(mesh).join(',')}))`)}))`)},$,.BEAM.)`)); continue }
      if (a.kind === 'pitch') { const rep = l => put(`IFCPRODUCTDEFINITIONSHAPE($,$,(${put(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('Tessellation')},(${l.map(mesh).join(',')}))`)}))`), q = pitched(a);
        const rf = put(`IFCROOF(${guid()},${oh},${str(a.name || 'Pitched roof')},$,$,${place(stPl, 0, 0, 0)},${rep(q.sheets)},$,${a.form === 'hip' ? '.HIP_ROOF.' : a.form === 'shed' ? '.SHED_ROOF.' : '.GABLE_ROOF.'})`); inside.push(rf); pset(rf, 'Pset_RoofCommon', { ProjectedArea: q.sheets.reduce((s, k) => s + Math.abs(k.poly.reduce((t, p, i) => { const r = k.poly[(i + 1) % k.poly.length]; return t + p[0] * r[1] - r[0] * p[1] }, 0)) / 2, 0), TotalArea: q.area, Slope: a.deg + ' degrees' });
        if (q.gables.length) inside.push(put(`IFCWALL(${guid()},${oh},${str('Gable walls')},$,$,${place(stPl, 0, 0, 0)},${rep(q.gables)},$,.SOLIDWALL.)`)); continue }
      if (a.kind === 'exist') { const q = existing(a), tri = q.roof.flatMap(f => f.length === 4 ? [[f[0], f[1], f[2]], [f[0], f[2], f[3]]] : [f]), pl = put(`IFCCARTESIANPOINTLIST3D((${tri.flat().map(p => `(${f(p[0])},${f(-p[1])},${f(p[2])})`).join(',')}))`), fs = put(`IFCTRIANGULATEDFACESET(${pl},$,.F.,(${tri.map((_, i) => `(${i * 3 + 1},${i * 3 + 2},${i * 3 + 3})`).join(',')}),$)`), rr = put(`IFCSHAPEREPRESENTATION(${body},${str('Body')},${str('Tessellation')},(${fs}))`);
        inside.push(put(`IFCBUILDINGELEMENTPROXY(${guid()},${oh},${str(a.name)},$,$,${place(stPl, 0, 0, 0)},${shape([put(`IFCEXTRUDEDAREASOLID(${put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly(q.walls)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, a.base - 0.3)},$,$)`)},${Z},${f(a.h + 0.3)})`)])},$,$)`), put(`IFCROOF(${guid()},${oh},${str(a.name + ' roof')},$,$,${place(stPl, 0, 0, 0)},${put(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rr}))`)},$,$)`)); continue }
      if (a.kind === 'rwall') { const q = wallParts(a), run = (P2, w) => put(`IFCEXTRUDEDAREASOLID(${put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${put(`IFCPOLYLINE((${[...P2, P2[0]].map(k => pt(k[0], k[1])).join(',')}))`)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(a.pts[0][0] + q.uy * w / 2, -(a.pts[0][1] - q.ux * w / 2), 0)},${dir(-q.uy, -q.ux, 0)},${dir(q.ux, -q.uy, 0)})`)},${dir(0, 0, 1)},${f(w)})`), prof = (k, lo, hi) => [[k.s0, lo(k.s0)], [k.s1, lo(k.s1)], [k.s1, hi(k.s1)], [k.s0, hi(k.s0)]];
        inside.push(put(`IFCWALL(${guid()},${oh},${str(a.name || 'Retaining wall')},$,$,${place(stPl, 0, 0, 0)},${shape(q.steps.map(k => run(prof(k, () => k.top, q.top), a.w)))},$,.SOLIDWALL.)`)); const ft = q.steps.filter(k => k.d); if (ft.length) inside.push(put(`IFCFOOTING(${guid()},${oh},${str('Retaining wall footing')},$,$,${place(stPl, 0, 0, 0)},${shape(ft.map(k => run(prof(k, () => k.top - k.d, () => k.top), k.w)))},$,.STRIP_FOOTING.)`)); continue }
      if (a.kind === 'parts') { if (a.mat === 'mark') continue; const sols = a.m.map(m => { const k = corners(m), fl = v => dir(v[0], -v[1], v[2]), pr = put(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${put(`IFCAXIS2PLACEMENT2D(${pt(0, 0)},$)`)},${f(m[6])},${f(m[7])})`); return put(`IFCEXTRUDEDAREASOLID(${pr},${put(`IFCAXIS2PLACEMENT3D(${pt(m[0], -m[1], m[2])},${fl(k.u)},${fl(k.n)})`)},${dir(0, 0, 1)},${f(k.L)})`) }); inside.push(put(`IFCMEMBER(${guid()},${oh},${str(a.name)},$,$,${place(stPl, 0, 0, 0)},${shape(sols)},$,.MEMBER.)`)); continue }
      if (a.st === 'gate' && a.pil !== false) for (const p of [a.pts[0], a.pts.at(-1)]) inside.push(put(`IFCCOLUMN(${guid()},${oh},${str('Gate pillar')},$,$,${place(stPl, p[0], -p[1], a.base)},${shape([box(a.ps, a.ps, a.ph + 0.14, 0, 0, 0)])},$,.COLUMN.)`));
      if (a.kind === 'rail' && a.base2 != null) { const [p, q] = a.pts, l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, d = a.base2 - a.base, u = [(q[0] - p[0]) / l, -(q[1] - p[1]) / l], ac = [u[1], -u[0]], one = P2 => put(`IFCEXTRUDEDAREASOLID(${put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${put(`IFCPOLYLINE((${[...P2, P2[0]].map(k => pt(k[0], k[1])).join(',')}))`)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(p[0] - ac[0] * 0.02, -p[1] - ac[1] * 0.02, a.base)},${dir(ac[0], ac[1], 0)},${dir(u[0], u[1], 0)})`)},${dir(0, 0, 1)},${f(0.04)})`), nb = a.bars || 3; inside.push(put(`IFCRAILING(${guid()},${oh},${str('Sloping handrail')},$,$,${place(stPl, 0, 0, 0)},${shape(Array.from({ length: nb }, (_, i) => a.h * (i + 1) / nb).map(h => one([[0, h - 0.04], [l, d + h - 0.04], [l, d + h], [0, h]])))},$,.HANDRAIL.)`)); continue }
      if (a.kind === 'rail' || (a.kind === 'roof' && a.up > 0.02)) { // straight bars: handrails, or the roof's upstand
        const rings = a.kind === 'rail' ? [a.pts] : [a.pts, a.hole].filter(Boolean), sols = [];
        for (const r of rings) for (let i = 0; i < (a.kind === 'rail' ? r.length - 1 : r.length); i++) { const p = r[i], q = r[(i + 1) % r.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 0.01) continue; const ux = (q[0] - p[0]) / len, uy = -(q[1] - p[1]) / len;
          const bars = a.kind === 'rail' && a.st ? [[a.base, a.h, ['wall', 'balus', 'vase', 'wavy'].includes(a.st) ? 0.15 : 0.05]] : a.kind === 'rail' ? Array.from({ length: a.bars || 3 }, (_, i) => (i + 1) / (a.bars || 3)).map(k => [a.base + a.h * k - 0.04, 0.04, 0.04]) : [[a.base + t2, a.up, 0.15]];
          for (const [z, h, w] of bars) { const pr = put(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${put(`IFCAXIS2PLACEMENT2D(${pt(len / 2, 0)},$)`)},${f(len)},${f(w)})`); sols.push(put(`IFCEXTRUDEDAREASOLID(${pr},${put(`IFCAXIS2PLACEMENT3D(${pt(p[0], -p[1], z)},${Z},${dir(ux, uy, 0)})`)},${Z},${f(h)})`)) } }
        inside.push(put(a.st === 'wall' ? `IFCWALL(${guid()},${oh},${str(a.name || 'Low wall')},$,$,${place(stPl, 0, 0, 0)},${shape(sols)},$,.PARAPET.)` : a.kind === 'rail' ? `IFCRAILING(${guid()},${oh},${str('Handrail')},$,$,${place(stPl, 0, 0, 0)},${shape(sols)},$,.HANDRAIL.)` : `IFCWALL(${guid()},${oh},${str('Roof upstand')},$,$,${place(stPl, 0, 0, 0)},${shape(sols)},$,.PARAPET.)`)); if (a.kind === 'rail') continue }
      if (a.kind === 'stair') { const q = partsOf(a), runUp = (fl, P2, y, w) => { // plan y runs down, so across the stair in IFC is (v.x, -v.y); the shape's own up must come out as Z, which fixes which side it grows from
          const u = [fl.u[0], -fl.u[1]], ac = [u[1], -u[0]], V = [fl.v[0], -fl.v[1]], o = [fl.o[0] + V[0] * y - ac[0] * w / 2, -fl.o[1] + V[1] * y - ac[1] * w / 2], pr = put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${put(`IFCPOLYLINE((${[...P2, P2[0]].map(p => pt(p[0], p[1])).join(',')}))`)})`), ax = put(`IFCAXIS2PLACEMENT3D(${pt(o[0], o[1], 0)},${dir(ac[0], ac[1], 0)},${dir(u[0], u[1], 0)})`); return put(`IFCEXTRUDEDAREASOLID(${pr},${ax},${dir(0, 0, 1)},${f(w)})`) };
        const sols = q.fl.map(k => runUp(k, profile(k, t2, a.solid), 0, a.w)).concat(q.land.map(l => put(`IFCEXTRUDEDAREASOLID(${put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly(l.pts)})`)},${put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, l.top - t2)},$,$)`)},${Z},${f(t2)})`)));
        inside.push(put(`IFCSTAIR(${guid()},${oh},${str('Stair ' + Math.round(a.w * 1000) + ' wide, ' + a.n + ' risers')},$,$,${place(stPl, 0, 0, 0)},${shape(sols)},$,${a.form === 'U' ? '.HALF_TURN_STAIR.' : a.form === 'L' ? '.QUARTER_TURN_STAIR.' : '.STRAIGHT_RUN_STAIR.'})`));
        const rs = railsOf(a); if (rs.length) inside.push(put(`IFCRAILING(${guid()},${oh},${str('Stair handrail')},$,$,${place(stPl, 0, 0, 0)},${shape(rs.map(r => runUp(r.f, r.P, r.y, r.w)))},$,.HANDRAIL.)`)); continue }
      if (a.kind === 'ramp') {
        const lo = [(a.pts[0][0] + a.pts[1][0]) / 2, -(a.pts[0][1] + a.pts[1][1]) / 2], hi = [(a.pts[2][0] + a.pts[3][0]) / 2, -(a.pts[2][1] + a.pts[3][1]) / 2];
        const run = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) || 1, ux = (hi[0] - lo[0]) / run, uy = (hi[1] - lo[1]) / run, nx = uy, ny = -ux, w = a.w || Math.hypot(a.pts[1][0] - a.pts[0][0], a.pts[1][1] - a.pts[0][1]);
        const base = Math.min(a.low, a.high) - t2, prof = put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${put(`IFCPOLYLINE((${(a.cover ? [[0, a.low - t2], [run, a.high - t2], [run, a.high], [0, a.low], [0, a.low - t2]] : [[0, base], [run, base], [run, a.high], [0, a.low], [0, base]]).map(p => pt(p[0], p[1])).join(',')}))`)})`);
        const ax = put(`IFCAXIS2PLACEMENT3D(${pt(lo[0] - nx * w / 2, lo[1] - ny * w / 2, 0)},${dir(nx, ny, 0)},${dir(ux, uy, 0)})`);
        const sol = put(`IFCEXTRUDEDAREASOLID(${prof},${ax},${dir(0, 0, 1)},${f(w)})`);
        const r = a.cover ? put(`IFCCOVERING(${guid()},${oh},${str(a.name || 'Sheet roof')},$,$,${place(stPl, 0, 0, 0)},${shape([sol])},$,.ROOFING.)`) : put(`IFCRAMP(${guid()},${oh},${str('Ramp ' + Math.round(w * 1000) + ' wide')},$,$,${place(stPl, 0, 0, 0)},${shape([sol])},$,.STRAIGHT_RUN_RAMP.)`); inside.push(r);
      } else {
        const prof = a.hole ? put(`IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,${poly(a.pts)},(${poly(a.hole)}))`) : put(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${poly(a.pts)})`);
        const sol = put(`IFCEXTRUDEDAREASOLID(${prof},${put(`IFCAXIS2PLACEMENT3D(${pt(0, 0, a.kind === 'roof' ? a.base : a.top - t2)},$,$)`)},${Z},${f(t2)})`);
        inside.push(put(`IFCSLAB(${guid()},${oh},${str(a.name || 'Paving')},$,$,${place(stPl, 0, 0, 0)},${shape([sol])},$,${a.kind === 'roof' ? '.ROOF.' : '.BASESLAB.'})`));
      }
    }
    const rects = slabFor(P, lv.id), t = P.settings?.slabT || 0.15;
    if (rects.length) {
      const spl = place(stPl, 0, 0, 0);
      inside.push(put(`IFCSLAB(${guid()},${oh},${str(li === 0 ? 'Ground floor slab' : lv.name + ' floor slab')},$,$,${spl},${shape(rects.map(r => box(r.x1 - r.x0, r.z1 - r.z0, t, (r.x0 + r.x1) / 2, -(r.z0 + r.z1) / 2, -t)))},$,.FLOOR.)`));
      if (li === lvls.length - 1 && P.settings?.roofSlab !== false) {
        const rpl = place(stPl, 0, 0, lv.height);
        inside.push(put(`IFCSLAB(${guid()},${oh},${str('Roof slab')},$,$,${rpl},${shape(slabFor(P, lv.id, true).map(r => box(r.x1 - r.x0, r.z1 - r.z0, t, (r.x0 + r.x1) / 2, -(r.z0 + r.z1) / 2, 0)))},$,.ROOF.)`));
      }
    }
    if (li === 0) { const F = foundations(P); if (F.s.on !== false) { const sT = P.settings?.slabT || 0.15;
      for (const t of F.strips.filter(t => t.sub && !t.bare)) inside.push(put(`IFCWALL(${guid()},${oh},${str('Wall under the floor')},$,$,${place(stPl, t.ax, -t.ay, 0, t.ux, -t.uy)},${shape([box(t.len, t.w.t, lv.elev - sT - t.top, t.len / 2, 0, t.top - lv.elev)])},$,.SOLIDWALL.)`)); for (const p of F.pads.filter(p => p.c.stub)) inside.push(put(`IFCCOLUMN(${guid()},${oh},${str('Short column under the floor')},$,$,${place(stPl, p.c.x, -p.c.y, 0)},${shape([box(p.c.s, p.c.s, lv.elev - sT - p.top, 0, 0, p.top - lv.elev)])},$,.COLUMN.)`));
      for (const t of F.strips) { const pl = place(stPl, t.ax, -t.ay, 0, t.ux, -t.uy); const ft = put(`IFCFOOTING(${guid()},${oh},${str(t.mark + ' strip footing ' + Math.round(t.fw * 1000) + ' x ' + Math.round(t.fd * 1000))},$,$,${pl},${shape([box(t.len, t.fw, t.fd, t.len / 2, 0, t.bot - lv.elev)])},${str(t.mark)},.STRIP_FOOTING.)`); inside.push(ft) }
      for (const p of F.pads) { const pl = place(stPl, p.c.x, -p.c.y, 0); inside.push(put(`IFCFOOTING(${guid()},${oh},${str(p.mark + ' pad footing ' + Math.round(p.pw * 1000) + ' x ' + Math.round(p.pw * 1000) + ' x ' + Math.round(p.pd * 1000))},$,$,${pl},${shape([box(p.pw, p.pw, p.pd, 0, 0, p.bot - lv.elev)])},${str(p.mark)},.PAD_FOOTING.)`)) }
    } }
    if (inside.length) put(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},${oh},$,$,(${inside.join(',')}),${st})`);
  });
  if (storeys.length) put(`IFCRELAGGREGATES(${guid()},${oh},$,$,${bld},(${storeys.join(',')}))`);
  const ts = new Date().toISOString().slice(0, 19);
  return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    `FILE_NAME(${str((P.name || 'model') + '.ifc')},'${ts}',(${str('KRONOS user')}),(${str('KRONOS')}),'KRONOS BIM','KRONOS BIM','');`,
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', ...L, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n');
}
