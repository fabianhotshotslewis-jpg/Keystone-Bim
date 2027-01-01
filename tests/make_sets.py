# Makes drawing sets in different drafting styles, with the right answer beside each (for run_sets.mjs). Invented buildings only.
import json, math, sys
from reportlab.pdfgen import canvas
OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
PT = 72 / 0.0254
def ftin(m):
    i = round(m / 0.0254); return f"{i//12}'-{i%12}\""
class Sheet:
    def __init__(s, c, W, H, scale, ox, oy, st): s.c, s.W, s.H, s.k, s.ox, s.oy, s.st = c, W, H, PT / scale, ox, oy, st
    def p(s, x, y): return s.ox + x * s.k, s.H - (s.oy + y * s.k)
    def line(s, x0, y0, x1, y1, w=.25, col=(0,0,0)): s.c.setStrokeColorRGB(*col); s.c.setLineWidth(w); s.c.line(*s.p(x0, y0), *s.p(x1, y1))
    def text(s, x, y, t, h=9, cen=True, rot=0):
        s.c.setFillColorRGB(0,0,0); s.c.setFont('Helvetica', h); X, Y = s.p(x, y); s.c.saveState(); s.c.translate(X, Y); s.c.rotate(rot); (s.c.drawCentredString if cen else s.c.drawString)(0, -h * .35, t); s.c.restoreState()
    def arc(s, cx, cy, r, a0, sweep, w=.25):
        s.c.setLineWidth(w); s.c.setStrokeColorRGB(0,0,0); n = 14; P = [s.p(cx + r * math.cos(a0 + sweep * i / n), cy + r * math.sin(a0 + sweep * i / n)) for i in range(n + 1)]
        if s.st.get('curve'): X, Y = s.p(cx, cy); R = r * s.k; path = s.c.beginPath(); path.arc(X - R, Y - R, X + R, Y + R, -math.degrees(a0), -math.degrees(sweep)); s.c.drawPath(path)
        else:
            for a, b in zip(P, P[1:]): s.c.line(*a, *b)
    def dim(s, x0, y0, x1, y1, off=.9):
        L = math.hypot(x1 - x0, y1 - y0); nx, ny = (y1 - y0) / L, -(x1 - x0) / L; a = (x0 + nx * off, y0 + ny * off); b = (x1 + nx * off, y1 + ny * off); col = s.st['dimcol']
        s.line(*a, *b, .2, col); s.line(x0 + nx * .2, y0 + ny * .2, *a, .15, col); s.line(x1 + nx * .2, y1 + ny * .2, *b, .15, col)
        for q in (a, b): s.line(q[0] - .1, q[1] + .1, q[0] + .1, q[1] - .1, .4, col)
        u = s.st['units']; t = ftin(L) if u == 'ft' else f'{L:.3f}' if u == 'm' else str(round(L * 1000)); m = ((a[0] + b[0]) / 2 + nx * .2, (a[1] + b[1]) / 2 + ny * .2); s.text(*m, t, 7, True, 90 if abs(y1 - y0) > abs(x1 - x0) else 0)
def frame(c, W, H, no, title, st, scale):
    c.setStrokeColorRGB(0,0,0); c.setLineWidth(1.2); c.rect(20, 20, W - 40, H - 40)
    if st['block'] == 'right': c.line(W - 190, 20, W - 190, H - 20); x, y = W - 180, 150
    else: c.line(20, 90, W - 20, 90); x, y = W - 330, 62
    c.setFillColorRGB(0,0,0); c.setFont('Helvetica', 7); c.drawString(x, y, st['tlabel']); c.setFont('Helvetica-Bold', 11); c.drawString(x, y - 15, title); c.setFont('Helvetica', 7); c.drawString(x, y - 30, st['nlabel']); c.setFont('Helvetica-Bold', 12); c.drawString(x + 70, y - 32, no)
def plan(c, W, H, st, no, title, B, caption, scale):
    frame(c, W, H, no, title, st, scale); s = Sheet(c, W, H, scale, st['at'][0], st['at'][1], st); t = st['t']; ww = st['ww']
    for (x0, y0, x1, y1, th, ops) in B['walls']:
        L = math.hypot(x1 - x0, y1 - y0); ux, uy = (x1 - x0) / L, (y1 - y0) / L; nx, ny = -uy, ux; h = th / 2; cuts = sorted([(o[1] - o[2] / 2, o[1] + o[2] / 2, o) for o in ops]); pos = -h; segs = []
        for a, b, o in cuts: segs.append((pos, a)); pos = b
        segs.append((pos, L + h)); q = lambda u, v: (x0 + ux * u + nx * v, y0 + uy * u + ny * v)
        for a, b in segs:
            if st['fill']:
                c.setFillColorRGB(*st['wcol']); pa = c.beginPath(); P = [s.p(*q(a, h)), s.p(*q(b, h)), s.p(*q(b, -h)), s.p(*q(a, -h))]; pa.moveTo(*P[0]); [pa.lineTo(*z) for z in P[1:]]; pa.close(); c.drawPath(pa, stroke=0, fill=1)
            else:
                s.line(*q(a, h), *q(b, h), ww, st['wcol']); s.line(*q(a, -h), *q(b, -h), ww, st['wcol']); s.line(*q(a, h), *q(a, -h), ww, st['wcol']); s.line(*q(b, h), *q(b, -h), ww, st['wcol'])
        for a, b, o in cuts:
            if o[0] == 'w': [s.line(*q(a, v), *q(b, v), .25) for v in (h, 0, -h)]
            else:
                side = o[3]; H0 = q(a, h * side); s.line(*H0, H0[0] + nx * side * o[2], H0[1] + ny * side * o[2], .35); a0 = math.atan2(uy, ux); s.arc(*H0, o[2], a0, side * math.pi / 2)
            if st['tags']: m = q((a + b) / 2, h + .45 if o[0] == 'w' else -(h + .35) * o[3]); s.text(*m, o[4], 6.5)
    for x, y, n in B['rooms']: s.text(x, y, n, 10)
    for x, y, d in B.get('cols', []):
        X, Y = s.p(x - d / 2, y + d / 2); c.setFillColorRGB(0,0,0); c.rect(X, Y, d * s.k, d * s.k, stroke=0, fill=1)
    for d in B['dims']: s.dim(*d)
    X, Y = s.p(0, B['size'][1] + 2.2); c.setFillColorRGB(0,0,0); c.setFont('Helvetica-Bold', 13); c.drawString(X, Y, caption); c.setFont('Helvetica', 8); c.drawString(X, Y - 12, st['stext']); c.showPage()
def section(c, W, H, st, no, title, lv, scale):
    frame(c, W, H, no, title, st, scale); s = Sheet(c, W, H, scale, 200, 500, st)
    for n, z in lv: s.line(0, -z, 14, -z, .2); s.text(14.4, -z, st['lfmt'](n, z), 8, False)
    for x in (0, 9): s.line(x, 0, x, -lv[-1][1], .7); s.line(x + .15, 0, x + .15, -lv[-1][1], .7)
    X, Y = s.p(0, 1.8); c.setFont('Helvetica-Bold', 13); c.drawString(X, Y, 'SECTION A-A'); c.showPage()
def foundation(c, W, H, st, no, title, B, scale, fw):
    st = dict(st, at=(st['at'][0] + 40, st['at'][1] + 25)); frame(c, W, H, no, title, st, scale); s = Sheet(c, W, H, scale, *st['at'], st)
    for (x0, y0, x1, y1, th, ops) in B['walls']:
        L = math.hypot(x1 - x0, y1 - y0); ux, uy = (x1 - x0) / L, (y1 - y0) / L; nx, ny = -uy, ux
        for h, w in ((th / 2, .9), (fw / 2, .3)):
            for k in (h, -h): s.line(x0 - ux * h + nx * k, y0 - uy * h + ny * k, x1 + ux * h + nx * k, y1 + uy * h + ny * k, w)
    for d in B['dims']: s.dim(*d, **({} if len(d) > 4 else {'off': 1.2}))
    X, Y = s.p(0, B['size'][1] + 2.2); c.setFont('Helvetica-Bold', 13); c.drawString(X, Y, 'FOUNDATION PLAN'); c.showPage()
W_, D_ = (lambda u, w, tg='W1': ('w', u, w, 1, tg)), (lambda u, w, sd=1, tg='D1': ('d', u, w, sd, tg))
def truth(floors, **k):
    f = [{'walls': len(B['walls']), 'len': round(sum(math.hypot(w[2]-w[0], w[3]-w[1]) for w in B['walls']), 1), 'doors': sum(o[0]=='d' for w in B['walls'] for o in w[5]), 'windows': sum(o[0]=='w' for w in B['walls'] for o in w[5]), 'size': B['size'], 'rooms': [r[2] for r in B['rooms']], 'cols': len(B.get('cols', []))} for B in floors]
    return {'floors': f, **k}
# 1 — two-storey house, feet and inches, one line weight, title block along the bottom
ft = .3048
def house(name='house', us=False):
    st = dict(units='ft', dimcol=(0,0,0), block='bottom', tlabel='DRAWING TITLE', nlabel='SHEET', at=(190, 170), t=.2, ww=.5, wcol=(0,0,0), fill=False, tags=True, curve=True, stext='SCALE: 1/4" = 1\'-0"', lfmt=lambda n, z: f"{n}  {ftin(z)}"); W, H = 1224, 792; w, d = 36*ft, 26*ft
    if us: st.update(ww=.25, stext='SCALE: 3/16" = 1\'-0"', tags=False, curve=False)
    sc, N = (64, ('FIRST FLOOR', 'SECOND FLOOR')) if us else (48, ('GROUND FLOOR', 'FIRST FLOOR'))
    g = dict(size=(w, d), walls=[(0,0,w,0,.2,[W_(2.2,1.5),W_(6,1.5),W_(9,1.2)]),(w,0,w,d,.2,[W_(2,1.5),W_(6,1.2)]),(w,d,0,d,.2,[D_(5.5,.95,-1),W_(2,1.5),W_(9,1.5)]),(0,d,0,0,.2,[W_(3,1.5)]),(14*ft,0,14*ft,d,.15,[D_(2,.85),D_(6,.85,-1)]),(14*ft,13*ft,w,13*ft,.15,[D_(1.5,.8),])], rooms=[(2.1,4,'LIVING ROOM'),(7.6,2,'KITCHEN'),(7.6,6,'DINING')], dims=[(0,0,w,0),(0,0,14*ft,0,.5),(w,0,w,d),(w,0,w,13*ft,.5)])
    u = dict(size=(w, d), walls=[(0,0,w,0,.2,[W_(2.2,1.5),W_(7,1.5)]),(w,0,w,d,.2,[W_(4,1.5)]),(w,d,0,d,.2,[W_(2,1.5),W_(9,1.5)]),(0,d,0,0,.2,[W_(3,1.5)]),(18*ft,0,18*ft,d,.15,[D_(2,.85),D_(6,.85,-1)])], rooms=[(2.5,4,'BEDROOM 1'),(8.2,4,'BEDROOM 2')], dims=[(0,0,w,0),(0,0,18*ft,0,.5),(w,0,w,d)])
    if us:
        for B in (g, u): B['rooms'] = [(x, y, n.title()) for x, y, n in B['rooms']]
    c = canvas.Canvas(f'{OUT}/{name}.pdf', pagesize=(W, H))
    def turn():
        if us: c.setPageRotation(90); c.translate(H, 0); c.rotate(90)
    turn(); plan(c, W, H, st, 'A-1', N[0] + ' PLAN', g, N[0] + ' PLAN', sc); turn(); plan(c, W, H, st, 'A-2', N[1] + ' PLAN', u, N[1] + ' PLAN', sc); turn(); section(c, W, H, st, 'A-3', 'SECTIONS', [('GRADE' if us else 'GROUND', 0), (N[0], 1.5*ft), (N[1], 11.5*ft), ('ROOF', 21*ft)], sc); c.save(); return truth([g, u], height=10*ft-.15, floor=1.5*ft)
# 2 — clinic, millimetres, walls drawn as solid black shapes, no door or window marks
def clinic():
    st = dict(units='mm', dimcol=(0,0,0), block='right', tlabel='Title', nlabel='Drawing No.', at=(180, 190), t=.2, ww=.5, wcol=(0,0,0), fill=True, tags=False, curve=False, stext='Scale 1:100', lfmt=lambda n, z: f"{n} +{z:.3f}"); W, H = 1191, 842; w, d = 18.0, 9.0
    b = dict(size=(w, d), walls=[(0,0,w,0,.2,[W_(2,1.8),W_(6.5,1.8),W_(10.5,1.8),W_(15.5,1.8)]),(w,0,w,d,.2,[W_(4.5,1.5)]),(w,d,0,d,.2,[W_(2,1.8),D_(9,1.0,-1),W_(13,1.8),W_(16.2,1.2)]),(0,d,0,0,.2,[W_(4.5,1.5)]),(0,4.2,w,4.2,.15,[D_(2.2,.9),D_(6.6,.9),D_(10.5,.9),D_(15,.9)]),(0,5.8,7.5,5.8,.15,[D_(3,.9,-1)]),(4.5,0,4.5,4.2,.15,[]),(8.5,0,8.5,4.2,.15,[]),(12.5,0,12.5,4.2,.15,[]),(7.5,5.8,7.5,d,.15,[])], rooms=[(2.2,2,'CONSULT 1'),(6.5,2,'CONSULT 2'),(10.5,2,'PHARMACY'),(15,2,'TREATMENT'),(3.5,7.4,'WAITING'),(12,6.6,'RECEPTION')], dims=[(0,0,w,0),(0,0,4.5,0,.5),(4.5,0,8.5,0,.5),(8.5,0,12.5,0,.5),(w,0,w,d),(w,0,w,4.2,.5)])
    c = canvas.Canvas(f'{OUT}/clinic.pdf', pagesize=(W, H)); plan(c, W, H, st, '101', 'FLOOR PLAN', b, 'FLOOR PLAN', 100); foundation(c, W, H, st, '102', 'FOUNDATION PLAN', b, 100, .7); section(c, W, H, st, '201', 'SECTION A-A', [('G.L.', 0), ('F.F.L.', .45), ('CEILING', 3.45), ('ROOF', 3.6)], 100); c.save(); return truth([b], height=3.0, floor=.45, strip=.7)
# 3 — hall with a slanted wing, metres, blue walls, square columns
def hall():
    st = dict(units='m', dimcol=(0,.5,0), block='right', tlabel='DRAWING TITLE:', nlabel='DRG NO', at=(150, 230), t=.25, ww=.9, wcol=(0,0,.8), fill=False, tags=True, curve=True, stext='1:100', lfmt=lambda n, z: f"{n} {z:.2f}m"); W, H = 1191, 842; w, d = 15.0, 10.0; a = math.radians(30); cx, cy = w, 2.0; L1, D1 = 7.0, 5.0; ux, uy = math.cos(a), math.sin(a); P = lambda u, v: (cx + ux*u - uy*v, cy + uy*u + ux*v)
    k = (0, 0); A, B_, C_ = P(0,0), P(L1,0), P(L1,D1); v0 = D1; # wing meets the hall's east wall
    bu = (w - (cx - uy*D1)) / ux; E = P(bu, D1)
    b = dict(size=(w, d), walls=[(0,0,w,0,.25,[W_(3,2.0),W_(7.5,2.0),W_(12,2.0)]),(w,0,w,d,.25,[D_(4.5,1.0,-1)]),(w,d,0,d,.25,[W_(3,2.0),D_(7.5,1.8,-1,'D2'),W_(12,2.0)]),(0,d,0,0,.25,[W_(5,2.0)]),(*A,*B_,.2,[W_(3.5,1.5,'W2')]),(*B_,*C_,.2,[W_(2.5,1.5,'W2')]),(*C_,*E,.2,[W_(2.5,1.5,'W2')])], rooms=[(7,5,'MAIN HALL'),(18,6.3,'STAGE')], cols=[(3.75,3.3,.4),(7.5,3.3,.4),(11.25,3.3,.4),(3.75,6.6,.4),(7.5,6.6,.4),(11.25,6.6,.4)], dims=[(0,0,w,0),(0,d,0,0),(0,0,7.5,0,.5)])
    c = canvas.Canvas(f'{OUT}/hall.pdf', pagesize=(W, H)); plan(c, W, H, st, 'AR-01', 'FLOOR PLAN', b, 'PROPOSED FLOOR PLAN', 100); section(c, W, H, st, 'AR-02', 'CROSS SECTION', [('GROUND LEVEL', 0), ('FLOOR LEVEL', .3), ('WALL PLATE', 4.8)], 100); c.save(); return truth([b], height=4.5, floor=.3)
json.dump({'house': house(), 'house_us': house('house_us', True), 'clinic': clinic(), 'hall': hall()}, open(f'{OUT}/truth.json', 'w'), indent=1)
