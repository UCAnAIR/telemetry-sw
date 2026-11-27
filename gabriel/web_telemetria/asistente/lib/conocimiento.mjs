// Base de conocimiento de la IA: los .md/.txt de asistente/conocimiento y lo que Daniel suelte en
// conocimiento/normativa (PDF, .md, .txt). Búsqueda sencilla por palabras (sin dependencias).
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname, basename } from 'node:path';
import { inflateSync } from 'node:zlib';

const norm = t => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const VACIAS = new Set('para como con por los las del una uno unos unas que mas menos sin sus esta este esto son hay muy pero cuando donde entre sobre desde hasta the and'.split(' '));
const palabras = t => norm(t).split(/[^a-z0-9_]+/).filter(w => w.length >= 3 && !VACIAS.has(w));

/**
 * Saca el texto de un PDF «de texto» sin librerías: descomprime los flujos (FlateDecode) y lee los operadores Tj/TJ.
 * Si el PDF es escaneado o usa fuentes con codificación propia, devuelve legible = false.
 * @param {Buffer} buf
 * @returns {{texto:string, legible:boolean}}
 */
export function textoPDF(buf) {
  const s = buf.toString('latin1');
  if (!s.startsWith('%PDF')) return { texto: '', legible: false };
  const trozos = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(s))) {
    const ini = m.index + m[0].length, fin = s.indexOf('endstream', ini);
    if (fin < 0) break;
    let datos = buf.subarray(ini, fin);
    if (/\/FlateDecode/.test(m[1])) { try { datos = inflateSync(datos); } catch { continue; } }
    else if (/\/Filter/.test(m[1])) continue; // otros filtros (imágenes): se ignoran
    const c = datos.toString('latin1');
    if (!/\bBT\b/.test(c)) continue;
    trozos.push(textoDeContenido(c));
    re.lastIndex = fin;
  }
  const texto = trozos.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const letras = (texto.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  return { texto, legible: texto.length > 100 && letras / texto.length > 0.5 };
}

/** Texto de un flujo de contenido: cadenas (…) de Tj, TJ, ' y ", con saltos en Td/T* y entre bloques BT/ET. */
function textoDeContenido(c) {
  let out = '';
  const re = /\((?:\\.|[^\\)])*\)|\bT[dD*]\b|\bET\b|\bTJ\b/g;
  let m;
  while ((m = re.exec(c))) {
    const t = m[0];
    if (t[0] === '(') out += desescapar(t.slice(1, -1));
    else if (t === 'ET' || t === 'T*' || t === 'Td' || t === 'TD') out += '\n';
  }
  return out;
}
function desescapar(t) {
  return t.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => ({ n: '\n', r: '\n', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[e] ?? String.fromCharCode(parseInt(e, 8))));
}

/** Parte un texto en trozos por títulos (#, ##, ###) o, si no hay, por párrafos de ~900 caracteres. */
export function trocear(texto, archivo) {
  const lineas = String(texto).split(/\r?\n/), out = [];
  let titulo = '', cuerpo = [];
  const cerrar = () => { const t = cuerpo.join('\n').trim(); if (t) out.push({ archivo, titulo, texto: t }); cuerpo = []; };
  const conTitulos = lineas.some(l => /^#{1,3} /.test(l));
  if (conTitulos) {
    for (const l of lineas) { const h = l.match(/^#{1,3} (.*)/); if (h) { cerrar(); titulo = h[1].trim(); } else cuerpo.push(l); }
    cerrar();
    return out;
  }
  let acum = '';
  for (const p of String(texto).split(/\n\s*\n/)) { if ((acum + p).length > 900 && acum) { out.push({ archivo, titulo: `${archivo} (trozo ${out.length + 1})`, texto: acum.trim() }); acum = ''; } acum += p + '\n\n'; }
  if (acum.trim()) out.push({ archivo, titulo: `${archivo} (trozo ${out.length + 1})`, texto: acum.trim() });
  return out;
}

/** Índice de la base de conocimiento. Se recarga solo si cambian los archivos. */
export class Conocimiento {
  /** @param {string} dir carpeta asistente/conocimiento */
  constructor(dir) { this.dir = dir; this.trozos = []; this.avisos = []; this.firma = ''; }

  async _archivos() {
    const out = [];
    for (const sub of ['', 'normativa']) {
      let L = [];
      try { L = await readdir(join(this.dir, sub)); } catch { continue; }
      for (const n of L) {
        const ext = extname(n).toLowerCase();
        if (!['.md', '.txt', '.pdf'].includes(ext) || /^leeme\./i.test(n)) continue;
        const ruta = join(this.dir, sub, n);
        try { const st = await stat(ruta); if (st.isFile() && st.size < 30 * 1048576) out.push({ ruta, nombre: sub ? `${sub}/${n}` : n, ext, mtime: st.mtimeMs, size: st.size }); } catch { /* */ }
      }
    }
    return out;
  }

  /** Carga (o recarga si algo cambió). Devuelve los avisos (PDF que no se han podido leer). */
  async cargar() {
    const A = await this._archivos();
    const firma = A.map(a => `${a.nombre}:${a.mtime}:${a.size}`).join('|');
    if (firma === this.firma) return this.avisos;
    const trozos = [], avisos = [];
    const conTxt = new Set(A.filter(a => a.ext === '.txt').map(a => basename(a.nombre, '.txt')));
    for (const a of A) {
      try {
        if (a.ext === '.pdf') {
          if (conTxt.has(basename(a.nombre, '.pdf'))) continue; // ya hay un .txt con su texto
          const r = textoPDF(await readFile(a.ruta));
          if (!r.legible) { avisos.push(`No se ha podido leer el texto de «${a.nombre}» (¿escaneado?). Copia su texto a un .txt con el mismo nombre.`); continue; }
          trozos.push(...trocear(r.texto, a.nombre));
        } else trozos.push(...trocear(await readFile(a.ruta, 'utf8'), a.nombre));
      } catch { avisos.push(`No se ha podido leer «${a.nombre}».`); }
    }
    for (const t of trozos) { t.palabras = palabras(`${t.titulo} ${t.titulo} ${t.texto}`); }
    this.trozos = trozos; this.avisos = avisos; this.firma = firma;
    return avisos;
  }

  /**
   * Busca los trozos más parecidos a la consulta.
   * @returns {Promise<{archivo:string, titulo:string, texto:string}[]>}
   */
  async buscar(consulta, max = 4) {
    await this.cargar();
    const q = [...new Set(palabras(consulta))];
    if (!q.length) return [];
    const N = this.trozos.length || 1;
    const df = Object.fromEntries(q.map(w => [w, this.trozos.filter(t => t.palabras.some(p => p.startsWith(w))).length]));
    const puntuados = this.trozos.map(t => {
      let s = 0;
      for (const w of q) { const n = t.palabras.filter(p => p.startsWith(w)).length; if (n) s += (1 + Math.log(n)) * Math.log(1 + N / (df[w] || 1)); }
      return { t, s };
    }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, Math.max(1, Math.min(8, max)));
    return puntuados.map(({ t }) => ({ archivo: t.archivo, titulo: t.titulo, texto: t.texto.length > 2000 ? t.texto.slice(0, 2000) + '…' : t.texto }));
  }
}
