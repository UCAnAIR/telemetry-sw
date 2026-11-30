// Estación de tierra por USB: lee el puerto serie y reparte las líneas $TLM.
// La «fuente serie» se inyecta: la real usa el paquete «serialport» y las
// pruebas usan una falsa.
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { mkdir, readdir, stat, rename, rmdir, copyFile, unlink } from 'node:fs/promises';
import { fechaMadrid } from './carpetas.mjs';
import { join } from 'node:path';
import { EntradaUSB } from './caja.mjs';

/**
 * @typedef {Object} FuenteSerie
 * @property {() => Promise<{ruta:string, fabricante?:string, vendorId?:string}[]>} listar
 * @property {(ruta:string, baudios:number, onLinea:(l:string|Uint8Array)=>void, onCierre:(e?:Error)=>void, opc?:{crudo?:boolean}) => Promise<{cerrar:()=>Promise<void>}>} abrir
 *   Con opc.crudo, onLinea recibe los bytes tal cual llegan (receptor LR02: tramas binarias), no líneas.
 */

/** Fuente real (necesita «npm install»). @returns {Promise<FuenteSerie>} */
export async function crearFuenteSerieReal() {
  const sp = await import('serialport');
  return {
    async listar() {
      return (await sp.SerialPort.list()).map(p => ({ ruta: p.path, fabricante: p.manufacturer || p.friendlyName || '', vendorId: (p.vendorId || '').toLowerCase() }));
    },
    abrir(ruta, baudios, onLinea, onCierre, opc = {}) {
      return new Promise((ok, mal) => {
        const port = new sp.SerialPort({ path: ruta, baudRate: baudios, autoOpen: false });
        if (opc.crudo) port.on('data', b => onLinea(b));
        else port.pipe(new sp.ReadlineParser({ delimiter: '\n' })).on('data', l => onLinea(String(l).replace(/\r$/, '')));  // (ya no se usa: se lee en bruto)
        port.on('close', () => onCierre());
        port.on('error', e => onCierre(e));
        port.open(err => err ? mal(err) : ok({ cerrar: () => new Promise(r => port.isOpen ? port.close(() => r()) : r()), escribir: t => new Promise(r => port.write(t, () => r())) }));
      });
    },
  };
}

/** ID de fabricante USB de Espressif (la XIAO ESP32-S3 por USB nativo). */
const ESPRESSIF = '303a';
/** Adaptadores USB-TTL habituales (CH340, CP210x, FTDI, PL2303): los del kit del LR02. */
const ADAPTADORES_USB_TTL = ['1a86', '10c4', '0403', '067b'];

/**
 * Gestiona la conexión al puerto serie: modo fijo (COM5), automático o apagado, con reconexión cada pocos segundos.
 * No hace falta decir qué hay enchufado: el puerto se lee en bruto y EntradaUSB entiende a la vez las líneas de texto
 * de la estación ($TLM, $SEN, $SD) y las tramas binarias de la caja que pasa un DX-LR02 con adaptador USB-TTL.
 * Los baudios también se prueban (115 200 y 9600) salvo que se fijen con BAUDIOS.
 */
export class GestorSerie {
  /**
   * @param {object} o
   * @param {() => Promise<FuenteSerie>} o.obtenerFuente
   * @param {string} o.puerto  'auto', 'no' o nombre
   * @param {number|null} [o.baudios]  fijos (BAUDIOS); si no, se prueban 115 200 y 9600
   * @param {'auto'|'estacion'|'lr02'} [o.receptor='auto']  solo para forzar (LORA_RECEPTOR); normalmente se detecta
   * @param {(linea:string)=>void} o.onLinea   líneas $TLM y $SEN
   * @param {(estado:object)=>void} o.onEstado
   * @param {number} [o.reintentoMs=5000]
   * @param {number} [o.sondeoMs=3000] tiempo de espera de datos válidos al probar un puerto (y unos baudios)
   */
  constructor(o) {
    Object.assign(this, { reintentoMs: 5000, sondeoMs: 3000 }, o);
    this.receptor = ['estacion', 'lr02'].includes(o.receptor) ? o.receptor : 'auto';
    const bF = Number.isFinite(+o.baudios) && +o.baudios > 0 ? +o.baudios : null;
    this.listaBaudios = bF ? [bF] : this.receptor === 'lr02' ? [9600, 115200] : [115200, 9600];
    this.estado = { modo: o.puerto === 'no' ? 'no' : o.puerto === 'auto' ? 'auto' : 'fijo', puerto: o.puerto === 'auto' || o.puerto === 'no' ? '' : o.puerto, conectado: false, error: '', lineas: 0, ultima: 0, receptor: this.receptor, formato: null, baudios: null, tramasMalas: 0 };
    this.con = null; this.temporizador = null; this.parado = false; this.entrada = null;
  }

  _avisar(cambios) { Object.assign(this.estado, cambios); this.onEstado({ ...this.estado }); }

  async iniciar() { this.parado = false; if (this.estado.modo !== 'no') await this._intentar(); }

  async parar() { this.parado = true; clearTimeout(this.temporizador); clearTimeout(this.vigia); await this._cerrar(); }

  /** Cambia de puerto desde el panel de administración. @param {string} puerto 'auto', 'no' o nombre */
  async elegir(puerto) {
    await this._cerrar(); clearTimeout(this.temporizador);
    this._avisar({ modo: puerto === 'no' ? 'no' : puerto === 'auto' ? 'auto' : 'fijo', puerto: puerto === 'auto' || puerto === 'no' ? '' : puerto, error: '' });
    if (puerto !== 'no') { this.parado = false; await this._intentar(); }
  }

  async listar() { const f = await this._fuente(); return f ? f.listar() : []; }

  async _fuente() {
    if (this.fuente) return this.fuente;
    try { this.fuente = await this.obtenerFuente(); return this.fuente; }
    catch { this._avisar({ error: 'No está instalado el paquete «serialport»: ejecuta «npm install» en la carpeta asistente.' }); return null; }
  }

  async _cerrar() { const c = this.con; this.con = null; if (c) { try { await c.cerrar(); } catch { /* ya cerrado */ } } if (this.estado.conectado) this._avisar({ conectado: false }); }

  _programar() { if (!this.parado && this.estado.modo !== 'no') { clearTimeout(this.temporizador); this.temporizador = setTimeout(() => this._intentar(), this.reintentoMs); } }

  /** ¿Es un LR02 (tramas binarias)? Entonces no se escribe nada: saldría por la radio. */
  get esRadio() { return this.receptor === 'lr02' || this.estado.formato === 'binario'; }

  /** Manda una orden a la estación (p. ej. «$CMD,LISTAR»). Devuelve false si no hay puerto abierto o es un LR02. */
  async escribir(linea) { const c = this.con; if (!c || !c.escribir || this.esRadio) return false; await c.escribir(linea + '\n'); return true; }

  _linea(l) {
    if (l.startsWith('$SD,')) { this.estado.ultima = Date.now(); this.onSD?.(l.trim()); return; } // lector de la tarjeta de la estación
    if (!l.startsWith('$TLM,') && !l.startsWith('$SEN,')) return;
    this.estado.lineas++; this.estado.ultima = Date.now();
    this.onLinea(l.trim());
  }

  /** Entrada del puerto: texto y binario a la vez (los forzados con LORA_RECEPTOR solo admiten lo suyo). */
  _entrada() {
    const e = new EntradaUSB((l, origen) => {
      if ((this.receptor === 'estacion' && origen === 'binario') || (this.receptor === 'lr02' && origen === 'texto')) return;
      if (this.estado.formato !== origen) this._avisar({ formato: origen });
      this._linea(l);
    });
    this.entrada = e;
    return b => { const m = e.malas; e.meter(b); if (e.malas !== m) this.estado.tramasMalas += e.malas - m; };
  }

  async _abrir(ruta, baudios) {
    const f = await this._fuente(); if (!f) return false;
    const c = await f.abrir(ruta, baudios, this._entrada(), e => {
      if (this.con !== c) return;
      this.con = null; this._avisar({ conectado: false, error: e ? `Puerto ${ruta} cerrado: ${e.message}` : `Se ha desconectado ${ruta}` }); this._programar();
    }, { crudo: true });
    this.con = c; this._avisar({ conectado: true, puerto: ruta, baudios, error: '' });
    // Puerto abierto «a ciegas» (fijo o la XIAO): si en un rato no llega nada válido, se prueba con los otros baudios.
    if (this.listaBaudios.length > 1) {
      const lineas0 = this.estado.lineas;
      clearTimeout(this.vigia);
      this.vigia = setTimeout(async () => {
        if (this.con !== c || this.estado.lineas !== lineas0) return;
        this.iBaudio = ((this.listaBaudios.indexOf(baudios)) + 1) % this.listaBaudios.length;
        await this._cerrar(); this._avisar({ error: `${ruta}: no llegan datos a ${baudios} baudios; se prueba a ${this.listaBaudios[this.iBaudio]}.` });
        if (this.estado.modo === 'fijo') await this._abrir(ruta, this.listaBaudios[this.iBaudio]); else this._programar();
      }, this.sondeoMs * 2);
      this.vigia.unref?.();
    }
    return true;
  }

  /** Abre el puerto a unos baudios y espera datos válidos (texto o tramas). Devuelve el formato o null. */
  _sondear(f, ruta, baudios) {
    return new Promise(async res => {
      let c = null, hecho = false;
      const fin = async v => { if (hecho) return; hecho = true; clearTimeout(t); if (c) await c.cerrar().catch(() => {}); res(v); };
      const t = setTimeout(() => fin(null), this.sondeoMs);
      const e = new EntradaUSB((l, origen) => { if ((this.receptor === 'estacion' && origen === 'binario') || (this.receptor === 'lr02' && origen === 'texto')) return; fin(origen); });
      try { c = await f.abrir(ruta, baudios, b => e.meter(b), () => fin(null), { crudo: true }); } catch { fin(null); }
    });
  }

  async _intentar() {
    if (this.parado || this.con) return;
    const f = await this._fuente(); if (!f) return;
    try {
      if (this.estado.modo === 'fijo') { await this._abrir(this.estado.puerto, this.listaBaudios[this.iBaudio || 0]); return; } else {
        // Automático: la estación XIAO (USB nativo de Espressif) se abre directamente. Los demás puertos se prueban:
        // primero los adaptadores USB-TTL (los del LR02), con cada baudio, hasta que llegan datos válidos.
        let lista = await f.listar();
        const esp = this.receptor !== 'lr02' && lista.find(p => p.vendorId === ESPRESSIF);
        if (esp) { await this._abrir(esp.ruta, this.listaBaudios[this.iBaudio || 0]); return; }
        lista = [...lista.filter(p => ADAPTADORES_USB_TTL.includes(p.vendorId)), ...lista.filter(p => !ADAPTADORES_USB_TTL.includes(p.vendorId))];
        for (const p of lista) for (const b of this.listaBaudios) {
          if (this.parado || this.con) return;
          if (await this._sondear(f, p.ruta, b)) { await this._abrir(p.ruta, b); return; }
        }
        this._avisar({ error: lista.length ? `Ningún puerto USB manda datos todavía (probado a ${this.listaBaudios.join(' y ')} baudios): ¿está encendido el avión? ¿está el monitor serie del IDE abierto?` : 'No hay ningún puerto USB: enchufa la estación de tierra o el LR02 con su adaptador.' });
      }
    } catch (e) {
      this._avisar({ conectado: false, error: `No se pudo abrir el puerto: ${e.message}` });
    }
    if (!this.con) this._programar();
  }
}

/** Nombre válido de una sesión en la API: el nuevo «2026-11-28_sesion_completa_10h52.tlm» o el antiguo «20261128_1052.tlm». */
export const NOMBRE_SESION = /^(\d{4}-\d{2}-\d{2}_sesion_completa_\d{2}h\d{2}|\d{8}_\d{4})(_\d{1,3})?(_sim)?\.tlm$/;
const SESION_DIA = /^(\d{4}-\d{2}-\d{2})_(sesion_completa_.+)$/, SESION_VIEJA = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})((?:_\d{1,3})?(?:_sim)?)\.tlm$/;

/**
 * Graba la sesión en vivo entera (también lo de tierra) en la carpeta del día, junto a sus vuelos:
 * vuelos/2026-11-28/sesion_completa_10h52.tlm (hora de Madrid del primer dato).
 * Una sesión nueva empieza si pasan más de 60 s sin datos. Las de antes (asistente/sesiones/AAAAMMDD_HHMM.tlm)
 * se pasan solas a su día al arrancar.
 */
export class Grabador {
  /** @param {string} carpeta carpeta de los vuelos @param {() => Date} [ahora] @param {{legado?:string}} [o] carpeta antigua de sesiones */
  constructor(carpeta, ahora = () => new Date(), o = {}) { this.carpeta = carpeta; this.legado = o.legado || null; this.ahora = ahora; this.activa = true; this.flujo = null; this.nombre = ''; this.ultima = 0; this.lineas = 0; this.sim = false; }
  async iniciar() {
    await mkdir(this.carpeta, { recursive: true });
    this.migradas = 0;
    if (!this.legado || !existsSync(this.legado)) return;
    for (const f of await readdir(this.legado).catch(() => [])) {
      const m = SESION_VIEJA.exec(f); if (!m) continue;
      const dia = `${m[1]}-${m[2]}-${m[3]}`; await mkdir(join(this.carpeta, dia), { recursive: true });
      let nombre = `sesion_completa_${m[4]}h${m[5]}${m[6]}.tlm`;
      for (let i = 2; existsSync(join(this.carpeta, dia, nombre)); i++) nombre = `sesion_completa_${m[4]}h${m[5]}_${i}${m[6]}.tlm`;
      await moverArchivo(join(this.legado, f), join(this.carpeta, dia, nombre)); this.migradas++;
    }
    if (!(await readdir(this.legado).catch(() => [''])).length) await rmdir(this.legado).catch(() => {});   // solo si se ha quedado vacía
  }

  /** Ruta en disco de una sesión de la API (null si el nombre no vale). */
  ruta(nombre) {
    if (!NOMBRE_SESION.test(nombre)) return null;
    const m = SESION_DIA.exec(nombre);
    return m ? join(this.carpeta, m[1], m[2]) : this.legado ? join(this.legado, nombre) : null;
  }

  /** @param {string} linea */
  escribir(linea) {
    if (!this.activa) return;
    const t = this.ahora();
    if (!this.flujo || t.getTime() - this.ultima > 60000) this._nueva(t);
    this.ultima = t.getTime(); this.lineas++;
    this.flujo.write(linea + '\n');
  }

  _nueva(t) {
    this.cerrar();
    const { dia, hora } = fechaMadrid(t);
    const base = `sesion_completa_${hora.slice(0, 2)}h${hora.slice(2)}`, fin = this.sim ? '_sim.tlm' : '.tlm';
    mkdirSync(join(this.carpeta, dia), { recursive: true });
    let f = base + fin;
    for (let i = 2; existsSync(join(this.carpeta, dia, f)); i++) f = `${base}_${i}${fin}`;
    this.nombre = `${dia}_${f}`; this.lineas = 0;
    this.flujo = createWriteStream(join(this.carpeta, dia, f), { flags: 'a' });
    this.flujo.write(`# UCA&Air · sesión en vivo · ${t.toISOString()}\n`);
    if (this.sim) this.flujo.write('# SIMULACIÓN: datos generados por el simulador del portátil, no son de un vuelo real\n');
  }

  /** Apunta una línea de comentario en la sesión abierta (referencias, marcas): «# REF {…}». */
  comentario(t) { if (this.activa && this.flujo) this.flujo.write('# ' + String(t).replace(/\n/g, ' ') + '\n'); }

  /** Empieza (o termina) una sesión de simulación: archivo aparte y marcado. @param {boolean} sim */
  modoSimulacion(sim) { this.cerrar(); this.sim = !!sim; }

  /** Activa o pausa la grabación. */
  poner(activa) { this.activa = !!activa; if (!activa) this.cerrar(); }

  cerrar() { if (this.flujo) { this.flujo.end(); this.flujo = null; } }

  estado() { return { activa: this.activa, archivo: this.flujo ? this.nombre : '', lineas: this.flujo ? this.lineas : 0, sim: this.sim }; }

  async listar() {
    const out = [];
    for (const dia of await readdir(this.carpeta).catch(() => [])) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) continue;
      for (const f of await readdir(join(this.carpeta, dia)).catch(() => [])) {
        const nombre = `${dia}_${f}`; if (!NOMBRE_SESION.test(nombre)) continue;
        const s = await stat(join(this.carpeta, dia, f)).catch(() => null);
        if (s) out.push({ nombre, archivo: `${dia}/${f}`, bytes: s.size, fecha: s.mtime.toISOString(), simulacion: f.endsWith('_sim.tlm') });
      }
    }
    return out.sort((a, b) => b.nombre.localeCompare(a.nombre));
  }
}

/** Mover un archivo, también entre discos (p. ej. del portátil a la unidad de Google Drive). */
async function moverArchivo(a, b) { try { await rename(a, b); } catch (e) { if (e.code !== 'EXDEV') throw e; await copyFile(a, b); await unlink(a); } }
