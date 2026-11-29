// Una carpeta por vuelo, legible fuera del programa (por ejemplo, en Google Drive):
//
//   2026-11-24_1032_vuelo02/
//     vuelo.json               metadatos y resultados (lo que usa el programa)
//     sd.csv                   CSV original de la tarjeta SD
//     vivo.tlm                 telemetría en vivo (líneas $TLM)
//     resumen_sd.md            resumen de la IA del archivo de la SD
//     resumen_vivo.md          resumen de la IA del vuelo en vivo
//     comparacion_sd_vivo.md   tabla SD frente a vivo
//     contexto.md              notas del equipo (objetivo, configuración, condiciones…)
//     informe.md               todo junto, listo para documentos
//     adjuntos/                fotos, renders, PDF, CATIA, STEP, STL…
//
// El nombre lleva la fecha y la hora de Madrid del despegue y el número de vuelo del día.
import { mkdir, readFile, writeFile, readdir, rename, rm, cp, stat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { idValido } from './almacen.mjs';
import { nombreAdjunto, infoAdjunto, tipoAdjunto } from './adjuntos.mjs';
import { mdContexto, mdComparacion, mdInforme } from './informe.mjs';

const mal = (s, m) => Object.assign(new Error(m), { status: s });
const nombreArchivo = id => id.replace(/[:@+~]/g, c => '%' + c.charCodeAt(0).toString(16));

/** Fecha y hora de Madrid de un instante: {dia:'2026-11-24', hora:'1032'}. */
export function fechaMadrid(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}${p.minute}` };
}

async function escribir(ruta, datos) { await writeFile(ruta + '.tmp', datos); await rename(ruta + '.tmp', ruta); }

export class AlmacenCarpetas {
  /**
   * @param {string} carpeta
   * @param {{porFecha?:boolean, aviones?:{leer:(id:string)=>Promise<any>}}} [o]
   *   porFecha: carpetas «AAAA-MM-DD_HHMM_vueloNN» (vuelos) o por id (pendientes de SD)
   */
  constructor(carpeta, o = {}) { this.carpeta = carpeta; this.porFecha = o.porFecha !== false; this.aviones = o.aviones || null; this.idx = new Map(); }

  async iniciar() {
    await mkdir(this.carpeta, { recursive: true });
    await this._indexar();
    this.migrados = await this._migrar();
  }

  /** Lee qué carpetas hay. Se llama al arrancar y cada vez que se piden los vuelos, para ver también las carpetas
   *  copiadas a mano (p. ej. un vuelo que se guardó en el portátil porque el Drive no estaba) sin reiniciar el programa. */
  async _indexar() {
    const nuevo = new Map();
    for (const e of await readdir(this.carpeta, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || e.name.startsWith('_')) continue;
      try { const v = JSON.parse(await readFile(join(this.carpeta, e.name, 'vuelo.json'), 'utf8')); if (idValido(v.id) && !nuevo.has(v.id)) nuevo.set(v.id, e.name); } catch { /* sin vuelo.json */ }
    }
    this.idx = nuevo;
  }

  /** Vuelos del formato anterior (<id>.json suelto, con .csv y .tlm): pasan a su carpeta. Los originales se guardan en _migrados/. */
  async _migrar() {
    let n = 0;
    for (const f of await readdir(this.carpeta).catch(() => [])) {
      if (!f.endsWith('.json')) continue;
      const ruta = join(this.carpeta, f);
      let v; try { v = JSON.parse(await readFile(ruta, 'utf8')); } catch { continue; }
      if (!v || !idValido(v.id) || this.idx.has(v.id)) continue;
      const base = f.slice(0, -5);
      const csv = await readFile(join(this.carpeta, base + '.csv'), 'utf8').catch(() => null);
      const tlm = await readFile(join(this.carpeta, base + '.tlm'), 'utf8').catch(() => null);
      await this.guardar(v);
      if (csv != null) await this.guardarCsv(v.id, csv);
      if (tlm != null) await this.guardarTlm(v.id, tlm);
      const dest = join(this.carpeta, '_migrados'); await mkdir(dest, { recursive: true });
      for (const ext of ['.json', '.csv', '.tlm']) await rename(join(this.carpeta, base + ext), join(dest, base + ext)).catch(() => {});
      n++;
    }
    return n;
  }

  _dir(id) { if (!idValido(id)) throw mal(400, 'id no válido'); const n = this.idx.get(id); return n ? join(this.carpeta, n) : null; }

  /** Nombre de la carpeta nueva: fecha y hora de Madrid del despegue y número de vuelo de ese día. */
  _nombreNuevo(v) {
    if (!this.porFecha) return nombreArchivo(v.id);
    const cuando = new Date(v.vivo?.inicio || v.inicio || v.fechaVuelo || v.savedAt || Date.now());
    const { dia, hora } = fechaMadrid(Number.isFinite(cuando.getTime()) ? cuando : new Date());
    const usados = new Set([...this.idx.values()]);
    let n = [...usados].filter(x => x.startsWith(dia + '_')).length + 1, nombre;
    do { nombre = `${dia}_${hora}_vuelo${String(n).padStart(2, '0')}`; n++; } while (usados.has(nombre) || existsSync(join(this.carpeta, nombre)));
    return nombre;
  }

  async listar() {
    await this._indexar();
    const out = [];
    for (const [id, n] of this.idx) {
      try {
        const v = JSON.parse(await readFile(join(this.carpeta, n, 'vuelo.json'), 'utf8'));
        out.push({ ...v, carpeta: n, tieneCsv: existsSync(join(this.carpeta, n, 'sd.csv')), tieneTlm: existsSync(join(this.carpeta, n, 'vivo.tlm')), nAdjuntos: (await this.listarAdjuntos(id)).length });
      } catch { /* dañado */ }
    }
    return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  }

  async leer(id) {
    if (idValido(id) && !this.idx.has(id)) await this._indexar();
    const d = this._dir(id); if (!d) return null;
    try { const v = JSON.parse(await readFile(join(d, 'vuelo.json'), 'utf8')); return { ...v, carpeta: this.idx.get(id), tieneCsv: existsSync(join(d, 'sd.csv')), tieneTlm: existsSync(join(d, 'vivo.tlm')), adjuntos: await this.listarAdjuntos(id) }; }
    catch { return null; }
  }

  /** Guarda (o reemplaza) un vuelo y regenera sus archivos .md. */
  async guardar(r) {
    if (!r || typeof r !== 'object' || !idValido(r.id)) throw mal(400, 'Vuelo sin id válido');
    let d = this._dir(r.id);
    if (!d) { const n = this._nombreNuevo(r); d = join(this.carpeta, n); await mkdir(d, { recursive: true }); this.idx.set(r.id, n); }
    const v = { ...r }; for (const k of ['tieneCsv', 'tieneTlm', 'carpeta', 'adjuntos', 'nAdjuntos']) delete v[k];
    await escribir(join(d, 'vuelo.json'), JSON.stringify(v, null, 1));
    await this._documentos(v, d);
    return { ...v, carpeta: this.idx.get(r.id) };
  }

  async actualizar(id, cambios) { const r = await this.leer(id); if (!r) return null; return this.guardar({ ...r, ...cambios, id }); }

  /** Los .md legibles en Drive: resúmenes, comparación, contexto e informe. */
  async _documentos(v, d) {
    const vivoTexto = v.origen === 'vivo' ? v.summary : v.vivo?.summary;
    const sdTexto = v.origen === 'vivo' ? '' : v.summary;
    const md = {
      'resumen_sd.md': sdTexto ? `# Resumen de la SD: ${v.name}\n\n${sdTexto}\n` : null,
      'resumen_vivo.md': vivoTexto ? `# Resumen del vuelo en vivo: ${v.name}\n\n${vivoTexto}\n` : null,
      'comparacion_sd_vivo.md': Array.isArray(v.comparacionVivo) ? mdComparacion(v) : null,
      'contexto.md': mdContexto(v, await this.listarAdjuntos(v.id)),
    };
    const avion = v.avionId && this.aviones ? await this.aviones.leer(v.avionId).catch(() => null) : null;
    md['informe.md'] = mdInforme(v, { avion, adjuntos: await this.listarAdjuntos(v.id), carpeta: this.idx.get(v.id) });
    for (const [f, t] of Object.entries(md)) { if (t) await escribir(join(d, f), t); else await unlink(join(d, f)).catch(() => {}); }
  }

  /** Borrar = mover a _papelera (no se pierde nada por un clic equivocado). */
  async borrar(id) {
    const d = this._dir(id); if (!d) return false;
    const pap = join(this.carpeta, '_papelera'); await mkdir(pap, { recursive: true });
    await mover(d, join(pap, `${this.idx.get(id)}__${Date.now()}`));
    this.idx.delete(id); return true;
  }
  /** Quitar del todo (para los pendientes que se juntan con su SD). */
  async eliminar(id) { const d = this._dir(id); if (!d) return false; await rm(d, { recursive: true, force: true }); this.idx.delete(id); return true; }

  async _archivo(id, f) { const d = this._dir(id); if (!d) throw mal(404, 'No existe ese vuelo'); return join(d, f); }
  async guardarCsv(id, t) { await escribir(await this._archivo(id, 'sd.csv'), t); }
  async leerCsv(id) { const d = this._dir(id); if (!d) return null; return readFile(join(d, 'sd.csv'), 'utf8').catch(() => null); }
  async guardarTlm(id, t) { await escribir(await this._archivo(id, 'vivo.tlm'), t); }
  async leerTlm(id) { const d = this._dir(id); if (!d) return null; return readFile(join(d, 'vivo.tlm'), 'utf8').catch(() => null); }

  // ------------------------------------------------------------ adjuntos
  _adj(id, nombre) {
    const d = this._dir(id); if (!d) throw mal(404, 'No existe ese vuelo');
    if (nombre == null) return join(d, 'adjuntos');
    const n = nombreAdjunto(nombre); if (!n) throw mal(400, 'Nombre de archivo no válido o tipo no admitido');
    return join(d, 'adjuntos', n);
  }
  async listarAdjuntos(id) {
    let d; try { d = this._adj(id); } catch { return []; }
    const out = [];
    for (const f of await readdir(d).catch(() => [])) {
      if (f.startsWith('.') || !nombreAdjunto(f)) continue;
      const s = await stat(join(d, f)).catch(() => null); if (!s || !s.isFile()) continue;
      out.push({ nombre: f, tipo: tipoAdjunto(f), bytes: s.size, fecha: s.mtime.toISOString(), copiaIA: existsSync(join(d, '.ia', f + '.jpg')) });
    }
    return out.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  async guardarAdjunto(id, nombre, b) { const r = this._adj(id, nombre); await mkdir(join(r, '..'), { recursive: true }); await escribir(r, b); await this._docs(id); return infoAdjunto(nombreAdjunto(nombre), b); }
  /** Copia reducida (≤ 1568 px, JPEG) que hace el navegador para la IA. */
  async guardarCopiaIA(id, nombre, b) { const r = this._adj(id, nombre); const d = join(r, '..', '.ia'); await mkdir(d, { recursive: true }); await escribir(join(d, nombreAdjunto(nombre) + '.jpg'), b); }
  async leerAdjunto(id, nombre, { paraIA = false } = {}) {
    const r = this._adj(id, nombre);
    if (paraIA) { const c = join(r, '..', '.ia', nombreAdjunto(nombre) + '.jpg'); if (existsSync(c)) return { datos: await readFile(c), copiaIA: true }; }
    try { return { datos: await readFile(r), copiaIA: false }; } catch { return null; }
  }
  async borrarAdjunto(id, nombre) {
    const r = this._adj(id, nombre); if (!existsSync(r)) return false;
    const pap = join(this.carpeta, '_papelera', 'adjuntos'); await mkdir(pap, { recursive: true });
    await mover(r, join(pap, `${Date.now()}__${nombreAdjunto(nombre)}`));
    await unlink(join(r, '..', '.ia', nombreAdjunto(nombre) + '.jpg')).catch(() => {});
    await this._docs(id); return true;
  }
  async _docs(id) { const v = await this.leer(id); if (v) await this._documentos(v, this._dir(id)); }

  /** Trae los adjuntos de otro almacén (del pendiente de SD a la carpeta definitiva). */
  async traerAdjuntos(otro, idOrigen, idDestino) {
    let o; try { o = otro._adj(idOrigen); } catch { return; }
    if (!existsSync(o)) return;
    await cp(o, this._adj(idDestino), { recursive: true });
    await this._docs(idDestino);
  }
}

/** Mover, también entre discos (p. ej. de C: a la unidad de Google Drive). */
async function mover(a, b) {
  try { await rename(a, b); } catch (e) { if (e.code !== 'EXDEV') throw e; await cp(a, b, { recursive: true }); await rm(a, { recursive: true, force: true }); }
}
