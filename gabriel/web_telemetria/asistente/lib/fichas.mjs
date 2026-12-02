// Fichas guardadas en el portátil: aviones y conversaciones del chat. Cada ficha es un .json y, si tiene, una imagen.
import { mkdir, readFile, writeFile, readdir, unlink, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { idValido } from './almacen.mjs';

const G = 9.80665;
const mal = (msg) => Object.assign(new Error(msg), { status: 400 });
const nombreArchivo = id => id.replace(/[:@+~]/g, c => '%' + c.charCodeAt(0).toString(16));

/** Tipo de imagen por sus primeros bytes (no nos fiamos de la extensión). @param {Buffer} b */
export function tipoImagen(b) {
  if (b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Comprueba un número opcional dentro de un rango. */
function numero(v, nombre, min, max) {
  if (v === '' || v == null) return null;
  const n = +v;
  if (!Number.isFinite(n) || n < min || n > max) throw mal(`${nombre} debe estar entre ${min} y ${max}`);
  return n;
}
const texto = (v, max) => String(v ?? '').slice(0, max);

/**
 * Valida y completa la ficha de un avión. Calcula alargamiento y carga alar.
 * @param {any} a
 */
export function validarAvion(a) {
  if (!a || typeof a !== 'object') throw mal('Faltan los datos del avión');
  if (!idValido(a.id)) throw mal('id no válido');
  const nombre = texto(a.nombre, 80).trim();
  if (!nombre) throw mal('El avión necesita un nombre');
  const v = {
    id: a.id, nombre,
    competicion: texto(a.competicion, 80),
    masa_vacio_kg: numero(a.masa_vacio_kg, 'La masa en vacío', 0.05, 50),
    masa_despegue_kg: numero(a.masa_despegue_kg, 'La masa al despegue', 0.05, 50),
    superficie_m2: numero(a.superficie_m2, 'La superficie alar', 0.01, 10),
    envergadura_m: numero(a.envergadura_m, 'La envergadura', 0.1, 10),
    cuerda_m: numero(a.cuerda_m, 'La cuerda', 0.01, 2),
    perfil: texto(a.perfil, 80), motor: texto(a.motor, 120), helice: texto(a.helice, 80), bateria: texto(a.bateria, 120),
    cg: texto(a.cg, 120), notas: texto(a.notas, 2000),
    alfa_ideal_deg: numero(a.alfa_ideal_deg, 'El ángulo de ataque ideal', -10, 25), // para el modo competición
    // Motor y batería de la biblioteca (si se eligen) y el avión del que se duplicó
    motorId: idOpcional(a.motorId, 'motorId'), bateriaId: idOpcional(a.bateriaId, 'bateriaId'), basadoEn: idOpcional(a.basadoEn, 'basadoEn'),
    helice_diametro_in: numero(a.helice_diametro_in, 'El diámetro de la hélice', 2, 40), helice_paso_in: numero(a.helice_paso_in, 'El paso de la hélice', 1, 30),
    stl: validarStl(a.stl),
    actualizado: new Date().toISOString(),
  };
  if (v.basadoEn === v.id) v.basadoEn = null;
  if (v.masa_vacio_kg != null && v.masa_despegue_kg != null && v.masa_vacio_kg > v.masa_despegue_kg) throw mal('La masa en vacío no puede ser mayor que la de despegue');
  // Calculados (no se fían del navegador)
  v.alargamiento = v.envergadura_m && v.superficie_m2 ? Math.round(v.envergadura_m ** 2 / v.superficie_m2 * 100) / 100 : null;
  v.carga_alar_Nm2 = v.masa_despegue_kg && v.superficie_m2 ? Math.round(v.masa_despegue_kg * G / v.superficie_m2 * 10) / 10 : null;
  v.cuerda_media_m = v.envergadura_m && v.superficie_m2 ? Math.round(v.superficie_m2 / v.envergadura_m * 1000) / 1000 : null;
  return v;
}

/** Medidas sacadas de un STL del avión (las calcula la web; aquí se comprueban los rangos). */
function validarStl(x) {
  if (!x || typeof x !== 'object') return null;
  const m = x.medidas && typeof x.medidas === 'object' ? x.medidas : {};
  const med = {};
  for (const [k, max] of Object.entries({ envergadura_m: 20, longitud_m: 20, altura_m: 10, area_planta_m2: 50, superficie_alar_m2: 20, cuerda_media_m: 5, alargamiento: 60, volumen_m3: 5, area_mojada_m2: 200, franja_ini_m: 20, franja_fin_m: 20 }))
    if (m[k] != null && m[k] !== '') { const n = +m[k]; if (!Number.isFinite(n) || n < 0 || n > max) throw mal(`Medida del STL fuera de rango: ${k}`); med[k] = Math.round(n * 1e5) / 1e5; }
  return { archivo: texto(x.archivo, 120), unidades: ['mm', 'cm', 'm', 'in'].includes(x.unidades) ? x.unidades : 'mm', ejes: texto(x.ejes, 40), soloAla: !!x.soloAla, triangulos: numero(x.triangulos, 'Los triángulos', 0, 5e7), medidas: med, fecha: new Date().toISOString() };
}

function idOpcional(v, nombre) { if (v == null || v === '') return null; if (!idValido(v)) throw mal(`${nombre} no válido`); return v; }

/**
 * Motor de la biblioteca. Kv (rpm/V), Rm (Ω), I0 (A) a la tensión de referencia, límites y datos de banco opcionales.
 * @param {any} m
 */
export function validarMotor(m) {
  if (!m || typeof m !== 'object') throw mal('Faltan los datos del motor');
  if (!idValido(m.id)) throw mal('id no válido');
  const nombre = texto(m.nombre, 80).trim();
  if (!nombre) throw mal('El motor necesita un nombre');
  const banco = (Array.isArray(m.banco) ? m.banco : []).slice(0, 60).map(f => ({
    tension_v: numero(f?.tension_v, 'La tensión del banco', 0, 60), corriente_a: numero(f?.corriente_a, 'La corriente del banco', 0, 300),
    empuje_g: numero(f?.empuje_g, 'El empuje del banco', 0, 50000), rpm: numero(f?.rpm, 'Las rpm del banco', 0, 100000), helice: texto(f?.helice, 40),
  })).filter(f => f.tension_v != null || f.corriente_a != null);
  const v = {
    id: m.id, nombre, modelo: texto(m.modelo, 120),
    kv: numero(m.kv, 'El Kv', 10, 20000), rm_ohm: numero(m.rm_ohm, 'La Rm', 0.0005, 5), i0_a: numero(m.i0_a, 'La I0', 0, 20), i0_tension_v: numero(m.i0_tension_v, 'La tensión de la I0', 1, 60),
    imax_a: numero(m.imax_a, 'La corriente máxima', 0.5, 300), pmax_w: numero(m.pmax_w, 'La potencia máxima', 1, 20000),
    celdas_min: numero(m.celdas_min, 'Las celdas mínimas', 1, 14), celdas_max: numero(m.celdas_max, 'Las celdas máximas', 1, 14),
    peso_g: numero(m.peso_g, 'El peso', 1, 5000), esc: texto(m.esc, 120), helices: texto(m.helices, 200), banco, notas: texto(m.notas, 2000),
    basadoEn: idOpcional(m.basadoEn, 'basadoEn'), actualizado: new Date().toISOString(),
  };
  if (v.celdas_min != null && v.celdas_max != null && v.celdas_min > v.celdas_max) throw mal('Las celdas mínimas no pueden ser más que las máximas');
  if (v.basadoEn === v.id) v.basadoEn = null;
  return v;
}

/** Batería de la biblioteca. */
export function validarBateria(b) {
  if (!b || typeof b !== 'object') throw mal('Faltan los datos de la batería');
  if (!idValido(b.id)) throw mal('id no válido');
  const nombre = texto(b.nombre, 80).trim();
  if (!nombre) throw mal('La batería necesita un nombre');
  const quimica = b.quimica === 'liion' ? 'liion' : 'lipo';
  return {
    id: b.id, nombre, quimica, celdas: numero(b.celdas, 'Las celdas', 1, 14), capacidad_mah: numero(b.capacidad_mah, 'La capacidad', 50, 50000),
    c_descarga: numero(b.c_descarga, 'La tasa C', 1, 300), peso_g: numero(b.peso_g, 'El peso', 1, 10000), notas: texto(b.notas, 1000),
    basadoEn: idOpcional(b.basadoEn, 'basadoEn'), actualizado: new Date().toISOString(),
  };
}

const NO_COMPARAR = new Set(['id', 'actualizado', 'imagen', 'basadoEn', 'nombre']);
/**
 * Diferencias entre dos fichas (p. ej. un avión y su copia con el ala nueva).
 * @returns {{campo:string, antes:any, despues:any}[]}
 */
export function diffFichas(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (NO_COMPARAR.has(k)) continue;
    const x = a?.[k] ?? null, y = b?.[k] ?? null;
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ campo: k, antes: x, despues: y });
  }
  return out;
}

/** Valida una conversación guardada. */
export function validarChat(c) {
  if (!c || typeof c !== 'object' || !idValido(c.id)) throw mal('id no válido');
  const mensajes = (Array.isArray(c.mensajes) ? c.mensajes : []).slice(-60).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: texto(m.content, 12000) }));
  if (!mensajes.length) throw mal('La conversación está vacía');
  return { id: c.id, titulo: texto(c.titulo || mensajes[0].content, 100), mensajes, actualizado: new Date().toISOString() };
}

/** Almacén genérico de fichas en una carpeta. */
export class Fichas {
  /** @param {string} carpeta @param {(x:any)=>any} validar @param {number} [maxImagen] bytes */
  constructor(carpeta, validar, maxImagen = 4 * 1024 * 1024) { this.carpeta = carpeta; this.validar = validar; this.maxImagen = maxImagen; }
  async iniciar() { await mkdir(this.carpeta, { recursive: true }); }
  _ruta(id, ext) { if (!idValido(id)) throw mal('id no válido'); return join(this.carpeta, nombreArchivo(id) + ext); }
  async listar() {
    const out = [];
    for (const f of await readdir(this.carpeta).catch(() => [])) {
      if (!f.endsWith('.json')) continue;
      try { const x = JSON.parse(await readFile(join(this.carpeta, f), 'utf8')); if (x && x.id) out.push({ ...x, imagen: this._img(x.id) }); } catch { /* dañado */ }
    }
    return out.sort((a, b) => String(a.nombre || a.titulo).localeCompare(String(b.nombre || b.titulo), 'es'));
  }
  _img(id) { for (const e of ['.jpg', '.png', '.webp']) if (existsSync(this._ruta(id, e))) return e; return null; }
  async leer(id) {
    try { const x = JSON.parse(await readFile(this._ruta(id, '.json'), 'utf8')); return { ...x, imagen: this._img(id) }; }
    catch (e) { if (e.status) throw e; return null; }
  }
  async guardar(x) {
    const v = this.validar(x);
    const tmp = this._ruta(v.id, '.json') + '.tmp';
    await writeFile(tmp, JSON.stringify(v, null, 1)); await rename(tmp, this._ruta(v.id, '.json'));
    return { ...v, imagen: this._img(v.id) };
  }
  async borrar(id) {
    let algo = false;
    for (const e of ['.json', '.jpg', '.png', '.webp']) { try { await unlink(this._ruta(id, e)); algo = true; } catch { /* */ } }
    return algo;
  }
  /** Guarda la imagen (jpeg, png o webp, comprobado por su contenido). @param {Buffer} b */
  async guardarImagen(id, b) {
    if (!(await this.leer(id))) throw Object.assign(new Error('Guarda primero la ficha'), { status: 404 });
    if (b.length > this.maxImagen) throw Object.assign(new Error(`Imagen demasiado grande (máximo ${Math.round(this.maxImagen / 1048576)} MB)`), { status: 413 });
    const t = tipoImagen(b); if (!t) throw mal('Solo se admiten fotos JPEG, PNG o WebP');
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[t];
    for (const e of ['.jpg', '.png', '.webp']) if (e !== ext) await unlink(this._ruta(id, e)).catch(() => {});
    await writeFile(this._ruta(id, ext), b);
    return ext;
  }
  async leerImagen(id) {
    const e = this._img(id); if (!e) return null;
    return { datos: await readFile(this._ruta(id, e)), tipo: { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[e] };
  }
}
