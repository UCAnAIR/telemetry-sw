// Almacén en disco: vuelos (JSON + CSV opcional), cola de IA y consumo diario.
import { mkdir, readFile, writeFile, readdir, unlink, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Expresión obligatoria para cualquier id que venga del navegador. */
export const ID_VALIDO = /^[A-Za-z0-9_.~:@+-]{1,64}$/;
/** Un id válido no puede ser «.» ni «..» (evita salir de la carpeta). @param {unknown} id */
export const idValido = id => typeof id === 'string' && ID_VALIDO.test(id) && id !== '.' && id !== '..';

/** En Windows «:» no vale en nombres de archivo: se codifica. @param {string} id */
const nombreArchivo = id => id.replace(/[:@+~]/g, c => '%' + c.charCodeAt(0).toString(16));

/** Escritura atómica: primero a un temporal y luego se renombra. */
async function escribir(ruta, datos) {
  const tmp = ruta + '.tmp';
  await writeFile(tmp, datos);
  await rename(tmp, ruta);
}

export class AlmacenVuelos {
  /** @param {string} carpeta */
  constructor(carpeta) { this.carpeta = carpeta; }
  async iniciar() { await mkdir(this.carpeta, { recursive: true }); }
  _ruta(id, ext) {
    if (!idValido(id)) throw Object.assign(new Error('id no válido'), { status: 400 });
    return join(this.carpeta, nombreArchivo(id) + ext);
  }

  /** Lista todos los vuelos (sin el CSV). */
  async listar() {
    const out = [];
    for (const f of await readdir(this.carpeta).catch(() => [])) {
      if (!f.endsWith('.json')) continue;
      try { const r = JSON.parse(await readFile(join(this.carpeta, f), 'utf8')); if (r && r.id) out.push(r); } catch { /* archivo dañado: se ignora */ }
    }
    for (const r of out) r.tieneCsv = existsSync(this._ruta(r.id, '.csv'));
    return out.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  }

  /** @param {string} id */
  async leer(id) {
    try { const r = JSON.parse(await readFile(this._ruta(id, '.json'), 'utf8')); r.tieneCsv = existsSync(this._ruta(id, '.csv')); return r; }
    catch (e) { if (e.status) throw e; return null; }
  }

  /** Guarda (o reemplaza) un vuelo. @param {any} r */
  async guardar(r) {
    if (!r || typeof r !== 'object' || !idValido(r.id)) throw Object.assign(new Error('Vuelo sin id válido'), { status: 400 });
    const copia = { ...r }; delete copia.tieneCsv;
    await escribir(this._ruta(r.id, '.json'), JSON.stringify(copia));
    return copia;
  }

  /** Cambia algunos campos de un vuelo ya guardado. */
  async actualizar(id, cambios) {
    const r = await this.leer(id); if (!r) return null;
    return this.guardar({ ...r, ...cambios, id });
  }

  async borrar(id) {
    let algo = false;
    for (const ext of ['.json', '.csv', '.tlm']) { try { await unlink(this._ruta(id, ext)); algo = true; } catch { /* no estaba */ } }
    return algo;
  }

  /** Paquetes $TLM de un vuelo en vivo (texto, una línea por paquete). */
  async guardarTlm(id, texto) { await escribir(this._ruta(id, '.tlm'), texto); }
  async leerTlm(id) { try { return await readFile(this._ruta(id, '.tlm'), 'utf8'); } catch (e) { if (e.status) throw e; return null; } }
  async guardarCsv(id, texto) { await escribir(this._ruta(id, '.csv'), texto); }
  async leerCsv(id) { try { return await readFile(this._ruta(id, '.csv'), 'utf8'); } catch (e) { if (e.status) throw e; return null; } }
}

/**
 * Archivo JSON sencillo (cola de IA, consumo).
 */
export class ArchivoJSON {
  constructor(ruta, inicial) { this.ruta = ruta; this.datos = inicial; }
  async cargar() {
    try { this.datos = JSON.parse(await readFile(this.ruta, 'utf8')); } catch { /* primera vez */ }
    return this.datos;
  }
  async guardar() { await escribir(this.ruta, JSON.stringify(this.datos, null, 1)); }
}

/**
 * Lleva la cuenta del uso de la IA del día (peticiones y tokens) y el tope diario.
 */
export class Consumo {
  /** @param {ArchivoJSON} archivo @param {number} tope @param {() => Date} ahora */
  constructor(archivo, tope, ahora = () => new Date()) { this.a = archivo; this.tope = tope; this.ahora = ahora; this.sesion = { entrada: 0, salida: 0, analisis: 0, desde: ahora().toISOString() }; }
  _hoy() {
    const d = this.ahora().toISOString().slice(0, 10);
    if (!this.a.datos || this.a.datos.dia !== d) {
      const prev = this.a.datos, historico = Array.isArray(prev?.historico) ? prev.historico : [];
      if (prev?.dia) historico.push({ dia: prev.dia, entrada: prev.entrada || 0, salida: prev.salida || 0, peticiones: prev.peticiones || 0, analisis: prev.analisis || 0 });
      this.a.datos = { dia: d, peticiones: 0, entrada: 0, salida: 0, analisis: 0, porModelo: {}, ultimo: prev?.ultimo || null, historico: historico.slice(-90) };
    }
    return this.a.datos;
  }
  /** ¿Queda cupo hoy? */
  quedan() { const h = this._hoy(); return Math.max(0, this.tope - h.peticiones); }
  async apuntarPeticion() { this._hoy().peticiones++; await this.a.guardar().catch(() => {}); }
  /** @param {string} modelo @param {{input_tokens?:number, output_tokens?:number}} uso @param {string} [tipo] */
  async apuntarTokens(modelo, uso, tipo = '') {
    const h = this._hoy(), e = uso?.input_tokens || 0, s = uso?.output_tokens || 0;
    h.entrada += e; h.salida += s; h.analisis = (h.analisis || 0) + 1;
    const m = h.porModelo[modelo] ||= { entrada: 0, salida: 0 };
    m.entrada += e; m.salida += s;
    h.ultimo = { fecha: this.ahora().toISOString(), tipo, modelo, entrada: e, salida: s };
    this.sesion.entrada += e; this.sesion.salida += s; this.sesion.analisis++;
    await this.a.guardar().catch(() => {});
  }
  resumen() { const h = this._hoy(); return { ...h, tope: this.tope, quedan: this.quedan(), costeUSD: costeAprox(h.porModelo) }; }
  /** Lo que ve todo el equipo en la barra de uso (solo lectura). */
  publico() {
    const h = this._hoy();
    return { hoy: { dia: h.dia, entrada: h.entrada, salida: h.salida, peticiones: h.peticiones, analisis: h.analisis || 0 }, sesion: { ...this.sesion }, ultimo: h.ultimo || null,
      historico: [...(h.historico || []).slice(-29), { dia: h.dia, entrada: h.entrada, salida: h.salida, peticiones: h.peticiones, analisis: h.analisis || 0 }], tope: this.tope };
  }
}

/** Precios de la API (USD por millón de tokens, entrada/salida), noviembre de 2026. */
export const PRECIOS = { 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.10, 0.50], 'claude-opus-5-5': [4, 20] };
/** Coste aproximado en dólares. Los modelos locales no cuestan nada. */
export function costeAprox(porModelo) {
  let c = 0;
  for (const [m, u] of Object.entries(porModelo || {})) { const p = PRECIOS[m]; if (p) c += (u.entrada * p[0] + u.salida * p[1]) / 1e6; }
  return Math.round(c * 10000) / 10000;
}

/** Límite de peticiones por IP en una ventana de 60 s. */
export class LimitePorMinuto {
  constructor(max, ahora = () => Date.now()) { this.max = max; this.ahora = ahora; /** @type {Map<string,number[]>} */ this.m = new Map(); }
  /** @param {string} ip @returns {boolean} true si se permite */
  permitir(ip) {
    const t = this.ahora(), l = (this.m.get(ip) || []).filter(x => t - x < 60000);
    if (l.length >= this.max) { this.m.set(ip, l); return false; }
    l.push(t); this.m.set(ip, l); return true;
  }
}

