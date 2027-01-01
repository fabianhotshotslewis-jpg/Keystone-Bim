// KRONOS — units. The model is always kept in metres; this turns lengths into what is read and typed.
// mix: metres on screen, millimetres on the drawings · m: metres · mm: millimetres · ft: feet and inches
export const UNITS = { mix: 'Metres, drawings in mm', m: 'Metres', mm: 'Millimetres', ft: 'Feet and inches' };
let mode = 'mix'; export const unit = () => mode, setUnit = m => { mode = UNITS[m] ? m : 'mix' };
const n = (v, d) => (+v || 0).toLocaleString('en-JM', { minimumFractionDigits: d, maximumFractionDigits: d }), big = v => Math.round(v * 1000).toLocaleString('en-JM');
const gcd = (a, b) => b ? gcd(b, a % b) : a;
export function feet(v, part = 16) { const s = v < 0 ? '-' : '', k = Math.round(Math.abs(v) / 0.0254 * part), f = Math.floor(k / (12 * part)), r = k - f * 12 * part, i = Math.floor(r / part), q = r % part, g = gcd(q, part) || 1, fr = q ? q / g + '/' + part / g : '', inch = (i || !fr || f ? i : '') + ((i || f) && fr ? ' ' : '') + fr + '"'; return !k ? '0"' : s + (f ? f + "'-" + inch : inch) }
// a length to read, with its unit
export const Ln = (v, d = 2) => mode === 'ft' ? (d === 0 ? n(v / 0.3048, 0) + ' ft' : feet(v, 8)) : mode === 'mm' && d !== 0 ? big(v) + ' mm' : n(v, d) + ' m';
export const Ls = v => mode === 'ft' ? feet(v) : mode === 'm' ? n(v, 3) + ' m' : Math.round(v * 1000) + ' mm'; // small sizes: thicknesses, covers
export const Dm = v => mode === 'ft' ? feet(v, 8) : mode === 'm' ? n(v, 3) : String(Math.round(v * 1000)); // written on a drawing, with no unit
export const Dc = v => mode === 'ft' ? feet(v, 8) : mode === 'm' ? n(v, 3) : big(v);
export const Lv = v => mode === 'ft' ? feet(v, 8) : mode === 'mm' ? big(v) : n(v, 3); // levels
export const Ar = (v, d = 2) => mode === 'ft' ? n(v / 0.09290304, d ? 1 : 0) + ' sq ft' : n(v, d) + ' m²';
export const Vo = (v, d = 2) => mode === 'ft' ? n(v / 0.764554858, d) + ' cu yd' : n(v, d) + ' m³';
export const arN = v => n(mode === 'ft' ? v / 0.09290304 : v, 2), voN = v => n(mode === 'ft' ? v / 0.764554858 : v, 2), leN = v => n(mode === 'ft' ? v / 0.3048 : v, 2);
export const uS = () => mode === 'ft' ? 'ft-in' : mode === 'm' ? 'm' : 'mm', uA = () => mode === 'ft' ? 'sq ft' : 'm²', uV = () => mode === 'ft' ? 'cu yd' : 'm³', uL = () => mode === 'ft' ? 'ft' : 'm', uF = () => mode === 'ft' ? 'ft-in' : mode === 'mm' ? 'mm' : 'm'; // names for table headings and boxes
// what goes in a box you type in
export const boxV = v => v === '' || v == null || !isFinite(v) ? '' : mode === 'ft' ? feet(+v) : mode === 'mm' ? String(Math.round(v * 10000) / 10) : String(Math.round(v * 1000) / 1000);
// a typed length, in metres: 3.6, 3600mm, 12'6, 12'-6 1/2", 8", 12ft 6in. A bare number is in the unit chosen (feet in feet and inches)
const Q = '(\\d+(?:\\.\\d+)?|\\.\\d+)', FR = '(?:(\\d+)\\/(\\d+))';
export const LEN = `-?(?:${Q}\\s*(?:mm|cm|m(?![a-z]))|${Q}\\s*(?:'|ft)[\\s-]*(?:${Q}?(?:[\\s-]*${FR})?\\s*(?:"|''|in)?)?|(?:${Q}[\\s-]+)?${FR}\\s*(?:"|''|in)?|${Q}\\s*(?:"|''|in)?)`.replace(/\((?!\?)/g, '(?:');
export function parseLen(s) { s = String(s ?? '').trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"').replace(/,(?=\d{3}\b)/g, ''); if (!s) return NaN; let sg = 1; if (/^[-+]/.test(s)) { if (s[0] === '-') sg = -1; s = s.slice(1).trim() } let m;
  if (m = s.match(new RegExp(`^${Q}\\s*(mm|cm|m|metres?|meters?)$`))) return sg * m[1] * ({ mm: 0.001, cm: 0.01 }[m[2]] || 1);
  const fr = (a, b) => a ? +b ? a / b : NaN : 0;
  if (m = s.match(new RegExp(`^${Q}\\s*(?:'(?!')|ft|feet|foot)[\\s-]*(?:${Q}(?![\\d/]))?[\\s-]*${FR}?\\s*(?:"|''|in|inches)?$`))) return sg * (m[1] * 0.3048 + ((+m[2] || 0) + fr(m[3], m[4])) * 0.0254);
  if (m = s.match(new RegExp(`^(?:${Q}[\\s-]+)?${FR}\\s*(?:"|''|in|inches)?$`))) return sg * ((+m[1] || 0) + fr(m[2], m[3])) * 0.0254;
  if (m = s.match(new RegExp(`^${Q}\\s*(?:"|''|in|inches)$`))) return sg * m[1] * 0.0254;
  if (m = s.match(new RegExp(`^${Q}$`))) return sg * m[1] * (mode === 'ft' ? 0.3048 : mode === 'mm' ? 0.001 : 1); return NaN }
// a size as it is called on site: a 150 mm slab is 6 in, bars at 400 mm are at 1'-4"
export const Nm = v => { const i = Math.round(v / 0.0254) * 0.0254; return mode === 'ft' && i && Math.abs(i - v) < v * 0.025 ? feet(i, 8) : Dm(v) };
