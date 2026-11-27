// Adjuntos de un vuelo: fotos, renders, PDF y archivos de CAD.
// Aquí se decide qué nombres y tipos se aceptan y se saca la información
// que se pueda leer sin programas externos (para la IA y para el equipo).

/** Extensiones admitidas, por tipo. */
export const EXTENSIONES = {
  imagen: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  pdf: ['pdf'],
  cad: ['catpart', 'catproduct', 'catdrawing', 'cgr', 'step', 'stp', 'stl', 'igs', 'iges', '3mf', 'obj', 'dxf'],
  texto: ['txt', 'md', 'csv', 'json'],
};
const TIPO_DE = Object.fromEntries(Object.entries(EXTENSIONES).flatMap(([t, l]) => l.map(e => [e, t])));
const RESERVADOS = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/**
 * Valida el nombre de un adjunto (viene del navegador): sin carpetas, sin «..»,
 * sin nombres reservados de Windows y con una extensión admitida.
 * @param {unknown} n
 * @returns {string|null} el nombre limpio, o null si no vale
 */
export function nombreAdjunto(n) {
  if (typeof n !== 'string') return null;
  const s = n.normalize('NFC').trim();
  if (!s || s.length > 120 || s.startsWith('.') || /[.\s]$/.test(s) || s.includes('..')) return null;
  if (!/^[\p{L}\p{N} _.,()+\-]+$/u.test(s) || RESERVADOS.test(s)) return null;
  const ext = s.split('.').pop().toLowerCase();
  if (!s.includes('.') || !TIPO_DE[ext]) return null;
  return s;
}
export const tipoAdjunto = nombre => TIPO_DE[String(nombre).split('.').pop().toLowerCase()] || 'otro';
export const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8', json: 'application/json' };
export const mimeDe = nombre => MIME[String(nombre).split('.').pop().toLowerCase()] || 'application/octet-stream';

/** Ancho y alto de una imagen leyendo su cabecera (PNG, JPEG, GIF, WebP). @param {Buffer} b */
export function medidasImagen(b) {
  if (b.length > 24 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return { ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { ancho: b.readUInt16LE(6), alto: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const f = b.toString('ascii', 12, 16);
    if (f === 'VP8X') return { ancho: 1 + b.readUIntLE(24, 3), alto: 1 + b.readUIntLE(27, 3) };
    if (f === 'VP8L') { const v = b.readUInt32LE(21); return { ancho: 1 + (v & 0x3FFF), alto: 1 + ((v >> 14) & 0x3FFF) }; }
    if (f === 'VP8 ') return { ancho: b.readUInt16LE(26) & 0x3FFF, alto: b.readUInt16LE(28) & 0x3FFF };
  }
  if (b.length > 4 && b[0] === 0xFF && b[1] === 0xD8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { ancho: b.readUInt16BE(i + 7), alto: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/** Medidas de un STL (binario o de texto): caja envolvente, área, volumen y triángulos. @param {Buffer} b */
export function infoSTL(b) {
  const tris = [];
  const binario = b.length >= 84 && 84 + b.readUInt32LE(80) * 50 === b.length;
  if (binario) {
    const n = b.readUInt32LE(80);
    for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12, v = []; for (let k = 0; k < 9; k++) v.push(b.readFloatLE(o + k * 4)); tris.push(v); }
  } else {
    const t = b.toString('latin1'); const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m, v = [];
    while ((m = re.exec(t))) { v.push(+m[1], +m[2], +m[3]); if (v.length === 9) { tris.push(v); v = []; } }
  }
  if (!tris.length) return { error: 'No se han encontrado triángulos en el STL.' };
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; let area = 0, vol = 0;
  for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of tris) {
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) { mn[0] = Math.min(mn[0], x); mn[1] = Math.min(mn[1], y); mn[2] = Math.min(mn[2], z); mx[0] = Math.max(mx[0], x); mx[1] = Math.max(mx[1], y); mx[2] = Math.max(mx[2], z); }
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    area += Math.hypot(nx, ny, nz) / 2;
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  const r = v => Math.round(v * 1000) / 1000;
  return { formato: binario ? 'STL binario' : 'STL de texto', triangulos: tris.length, caja: { x: r(mx[0] - mn[0]), y: r(mx[1] - mn[1]), z: r(mx[2] - mn[2]) }, area: r(area), volumen: r(Math.abs(vol)),
    unidades: 'las del archivo (el STL no las guarda; normalmente mm)' };
}

/** Lo que se puede leer de un STEP: nombre del archivo, piezas y unidades. @param {Buffer} b */
export function infoSTEP(b) {
  const t = b.subarray(0, 400000).toString('latin1');
  const prim = re => (t.match(re) || [])[1];
  const productos = [...new Set([...t.matchAll(/PRODUCT\s*\(\s*'([^']*)'/g)].map(m => m[1]).filter(Boolean))].slice(0, 20);
  const unidades = /SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\./.test(t) ? 'mm' : /CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(t) ? 'pulgadas' : /SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\./.test(t) ? 'm' : 'no indicadas';
  return { formato: 'STEP', archivo_original: prim(/FILE_NAME\s*\(\s*'([^']*)'/), sistema: prim(/FILE_NAME\s*\([^;]*?'[^']*'\s*,\s*'[^']*'\s*,\s*\([^)]*\)\s*,\s*\([^)]*\)\s*,\s*'([^']*)'/), piezas: productos, unidades,
    nota: 'De un STEP solo se leen los nombres y las unidades; las medidas exactas hay que sacarlas en CATIA.' };
}

/**
 * Información de un adjunto que la IA y el equipo pueden usar.
 * @param {string} nombre @param {Buffer} b
 */
export function infoAdjunto(nombre, b) {
  const ext = nombre.split('.').pop().toLowerCase(), tipo = tipoAdjunto(nombre);
  const base = { nombre, tipo, bytes: b.length };
  try {
    if (tipo === 'imagen') return { ...base, ...(medidasImagen(b) || {}) };
    if (tipo === 'pdf') { const t = b.toString('latin1'); return { ...base, paginas: (t.match(/\/Type\s*\/Page(?![s\w])/g) || []).length || null }; }
    if (ext === 'stl') return { ...base, ...infoSTL(b) };
    if (ext === 'step' || ext === 'stp') return { ...base, ...infoSTEP(b) };
    if (tipo === 'cad') return { ...base, formato: ext.toUpperCase(), nota: 'Formato de CAD que no se puede leer sin el programa (CATIA u otro): solo se conocen el nombre y el tamaño. Exportad un STEP o un STL, o una captura con las cotas, para que la IA pueda usar medidas.' };
    if (tipo === 'texto') return { ...base, lineas: b.toString('utf8').split('\n').length };
  } catch (e) { return { ...base, error: 'No se pudo leer: ' + e.message }; }
  return base;
}

/** Límite de la API para una imagen (5 MB) y para un PDF (32 MB); somos más prudentes. */
export const MAX_IMAGEN_IA = 3.5 * 1024 * 1024, MAX_PDF_IA = 15 * 1024 * 1024;
