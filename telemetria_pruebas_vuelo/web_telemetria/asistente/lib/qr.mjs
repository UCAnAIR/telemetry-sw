// Generador de códigos QR sin dependencias (modo byte, versiones 1–10).
// Sigue el algoritmo de la norma ISO/IEC 18004, como la biblioteca de Nayuki.
// Lo usamos para la URL del portátil: la consola la dibuja con caracteres
// y la web con un <canvas>.

const ECC = { L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18], M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26] };
const BLOQUES = { L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4], M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5] };
const FORMATO = { L: 1, M: 0 };

const modulosDatos = v => {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) { const na = Math.floor(v / 7) + 2; r -= (25 * na - 10) * na - 55; if (v >= 7) r -= 36; }
  return r;
};
const palabrasDatos = (v, n) => Math.floor(modulosDatos(v) / 8) - ECC[n][v] * BLOQUES[n][v];

function mulGF(x, y) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; }
function divisorRS(g) {
  const r = new Array(g).fill(0); r[g - 1] = 1; let raiz = 1;
  for (let i = 0; i < g; i++) {
    for (let j = 0; j < g; j++) { r[j] = mulGF(r[j], raiz); if (j + 1 < g) r[j] ^= r[j + 1]; }
    raiz = mulGF(raiz, 2);
  }
  return r;
}
function restoRS(datos, div) {
  const r = new Array(div.length).fill(0);
  for (const b of datos) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mulGF(c, f); }); }
  return r;
}

/**
 * Codifica un texto en una matriz QR.
 * @param {string} texto
 * @param {'L'|'M'} [nivel='M'] corrección de errores
 * @returns {boolean[][]} matriz [fila][columna], true = módulo oscuro
 */
export function generarQR(texto, nivel = 'M') {
  const bytes = [...Buffer.from(texto, 'utf8')];
  let v = 1;
  for (; v <= 10; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= palabrasDatos(v, nivel) * 8) break;
  if (v > 10) throw new Error('Texto demasiado largo para el QR');
  // 1) bits de datos
  const bits = [];
  const poner = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  poner(4, 4); poner(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => poner(b, 8));
  const cap = palabrasDatos(v, nivel) * 8;
  poner(0, Math.min(4, cap - bits.length));
  poner(0, (8 - bits.length % 8) % 8);
  for (let p = 0xEC; bits.length < cap; p ^= 0xEC ^ 0x11) poner(p, 8);
  const datos = []; for (let i = 0; i < bits.length; i += 8) datos.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  // 2) corrección de errores y entrelazado
  const nb = BLOQUES[nivel][v], le = ECC[nivel][v], tot = Math.floor(modulosDatos(v) / 8);
  const cortos = nb - tot % nb, largoCorto = Math.floor(tot / nb), div = divisorRS(le);
  const bloques = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const d = datos.slice(k, k + largoCorto - le + (i < cortos ? 0 : 1)); k += d.length;
    const e = restoRS(d, div); if (i < cortos) d.push(0); bloques.push(d.concat(e));
  }
  const final = [];
  for (let i = 0; i < bloques[0].length; i++) bloques.forEach((b, j) => { if (i !== largoCorto - le || j >= cortos) final.push(b[i]); });
  // 3) patrones fijos
  const N = v * 4 + 17;
  const M = Array.from({ length: N }, () => new Array(N).fill(false));
  const F = Array.from({ length: N }, () => new Array(N).fill(false));
  const fijo = (x, y, o) => { M[y][x] = o; F[y][x] = true; };
  for (let i = 0; i < N; i++) { fijo(6, i, i % 2 === 0); fijo(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [N - 4, 3], [3, N - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < N && y >= 0 && y < N) fijo(x, y, d !== 2 && d !== 4);
    }
  if (v > 1) {
    const na = Math.floor(v / 7) + 2, paso = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
    for (let p = N - 7; pos.length < na; p -= paso) pos.splice(1, 0, p);
    pos.forEach((a, i) => pos.forEach((b, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fijo(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  const formato = mask => {
    const d = FORMATO[nivel] << 3 | mask; let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = (d << 10 | r) ^ 0x5412, bit = i => ((b >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) fijo(8, i, bit(i));
    fijo(8, 7, bit(6)); fijo(8, 8, bit(7)); fijo(7, 8, bit(8));
    for (let i = 9; i < 15; i++) fijo(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) fijo(N - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) fijo(8, N - 15 + i, bit(i));
    fijo(8, N - 8, true);
  };
  formato(0);
  if (v >= 7) {
    let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
    const b = v << 12 | r;
    for (let i = 0; i < 18; i++) { const o = ((b >>> i) & 1) === 1, a = N - 11 + i % 3, c = Math.floor(i / 3); fijo(a, c, o); fijo(c, a, o); }
  }
  // 4) colocar los datos en zigzag
  let i = 0;
  for (let der = N - 1; der >= 1; der -= 2) {
    if (der === 6) der = 5;
    for (let vert = 0; vert < N; vert++) for (let j = 0; j < 2; j++) {
      const x = der - j, sube = ((der + 1) & 2) === 0, y = sube ? N - 1 - vert : vert;
      if (!F[y][x] && i < final.length * 8) { M[y][x] = ((final[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  // 5) elegir la máscara con menos penalización
  const MASK = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
  const aplicar = m => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!F[y][x] && MASK[m](x, y)) M[y][x] = !M[y][x]; };
  const penal = () => {
    let p = 0, oscuros = 0;
    for (let a = 0; a < N; a++) for (const fila of [true, false]) {
      let run = 1;
      for (let b = 1; b < N; b++) {
        const c = fila ? M[a][b] : M[b][a], pr = fila ? M[a][b - 1] : M[b - 1][a];
        if (c === pr) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
      }
    }
    for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) { const c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
    for (const f of M) for (const c of f) if (c) oscuros++;
    return p + Math.floor(Math.abs(oscuros * 20 - N * N * 10) / (N * N)) * 10;
  };
  let mejor = 0, minP = Infinity;
  for (let m = 0; m < 8; m++) { aplicar(m); formato(m); const p = penal(); if (p < minP) { minP = p; mejor = m; } aplicar(m); }
  aplicar(mejor); formato(mejor);
  return M;
}

/**
 * Dibuja el QR para la consola con medios bloques (dos filas por línea).
 * @param {boolean[][]} M
 */
export function qrTexto(M) {
  const N = M.length, borde = 4, at = (x, y) => x >= 0 && y >= 0 && x < N && y < N && M[y][x];
  const lineas = [];
  for (let y = -borde; y < N + borde; y += 2) {
    let s = '';
    for (let x = -borde; x < N + borde; x++) {
      const a = at(x, y), b = at(x, y + 1);
      // Fondo claro en la consola: los módulos «claros» se pintan con bloque.
      s += !a && !b ? '█' : !a && b ? '▀' : a && !b ? '▄' : ' ';
    }
    lineas.push(s);
  }
  return lineas.join('\n');
}

/** Convierte la matriz a filas de '0' y '1' (para enviarla a la web). @param {boolean[][]} M */
export const qrFilas = M => M.map(f => f.map(c => (c ? '1' : '0')).join(''));
