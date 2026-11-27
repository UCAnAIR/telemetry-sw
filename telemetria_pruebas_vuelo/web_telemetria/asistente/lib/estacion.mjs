// Lector de la tarjeta microSD del avión a través de la estación de tierra (por el puerto serie/USB).
// Protocolo de texto (ver firmware/ucaair_estacion_tierra/ucaair_sd.h): órdenes «$CMD,…» y respuestas «$SD,…»,
// con los bloques en base64 y CRC32. SOLO LECTURA: nunca se pide escribir ni borrar nada en la tarjeta.
import { crc32 } from 'node:zlib';

/** ¿Es un archivo de vuelo? /UCAAIR/VUELO_NNN.CSV o VUELO_NNN.CSV en la raíz. */
export const esVuelo = ruta => /^\/?(?:UCAAIR\/)?VUELO_\d{3}\.CSV$/i.test(String(ruta).replace(/^\/+/, '/').replace(/^\//, ''));

/** Huella de un archivo de la lista (ruta, tamaño y fecha) para no importarlo dos veces. */
export const huella = a => `${String(a.ruta).toUpperCase()}|${a.bytes}|${a.fecha || '-'}`;

/** Lee una línea $SD,… (null si no lo es). */
export function leerLineaSD(l) {
  if (typeof l !== 'string' || !l.startsWith('$SD,')) return null;
  const p = l.trim().split(',');
  switch (p[1]) {
    case 'ESTADO': return { tipo: 'estado', tarjeta: p[2] === '1' };
    case 'ARCHIVO': return { tipo: 'archivo', ruta: p[2], bytes: +p[3], fecha: p[4] && p[4] !== '-' ? p[4] : null };
    case 'FIN_LISTA': return { tipo: 'fin_lista', n: +p[2] };
    case 'INICIO': return { tipo: 'inicio', ruta: p[2], bytes: +p[3], bloques: +p[4], tam: +p[5] };
    case 'B': {
      const datos = Buffer.from(p.slice(5).join(','), 'base64');
      return { tipo: 'bloque', n: +p[2], len: +p[3], crc: parseInt(p[4], 16) >>> 0, datos, ok: datos.length === +p[3] && (crc32(datos) >>> 0) === (parseInt(p[4], 16) >>> 0) };
    }
    case 'FIN': return { tipo: 'fin', ruta: p[2], crc: parseInt(p[3], 16) >>> 0 };
    case 'ERROR': return { tipo: 'error', mensaje: p.slice(2).join(',') };
    default: return null;
  }
}

/**
 * Habla con la estación: lista los vuelos de la tarjeta y los descarga verificando cada bloque.
 * @param {{escribir:(l:string)=>Promise<boolean>, esperaMs?:number, reintentos?:number}} o
 */
export class LectorSD {
  constructor(o) { this.escribir = o.escribir; this.esperaMs = o.esperaMs ?? 10000; this.reintentos = o.reintentos ?? 3; this.tarjeta = null; this.oyentes = new Set(); this.ocupado = false; this.onEstado = o.onEstado || (() => {}); }

  /** Cada línea $SD que llega del puerto serie. */
  recibir(l) {
    const m = leerLineaSD(l); if (!m) return;
    if (m.tipo === 'estado' && m.tarjeta !== this.tarjeta) { const antes = this.tarjeta; this.tarjeta = m.tarjeta; this.onEstado(m.tarjeta, antes); }
    for (const f of [...this.oyentes]) f(m);
  }

  /** Espera mensajes hasta que «hecho» devuelva true (o salta el tiempo de espera, que se renueva con cada mensaje). */
  _esperar(hecho) {
    let cancelar = () => {};
    const pr = new Promise((ok, mal) => {
      let t;
      cancelar = () => { clearTimeout(t); this.oyentes.delete(f); };
      const reloj = () => { clearTimeout(t); t = setTimeout(() => { this.oyentes.delete(f); mal(Object.assign(new Error('La estación no responde (¿cable USB o tarjeta?).'), { codigo: 'sin_respuesta' })); }, this.esperaMs); };
      const f = m => { reloj(); if (m.tipo === 'error') { clearTimeout(t); this.oyentes.delete(f); mal(new Error('Estación: ' + m.mensaje)); return; } const r = hecho(m); if (r !== undefined) { clearTimeout(t); this.oyentes.delete(f); ok(r); } };
      this.oyentes.add(f); reloj();
    });
    pr.cancelar = cancelar;
    return pr;
  }

  async _orden(l, espera) { if (!(await this.escribir(l))) { espera?.cancelar(); throw Object.assign(new Error('La estación no está conectada por USB.'), { codigo: 'sin_estacion' }); } }

  /** Lista los archivos de vuelo de la tarjeta. */
  async listar() {
    const L = [];
    const p = this._esperar(m => { if (m.tipo === 'archivo' && esVuelo(m.ruta)) L.push({ ruta: m.ruta, bytes: m.bytes, fecha: m.fecha }); if (m.tipo === 'fin_lista') return L; return undefined; });
    await this._orden('$CMD,LISTAR', p);
    return p;
  }

  /**
   * Descarga un archivo: bloques con CRC32, reintento de los que lleguen mal y comprobación del CRC total.
   * @param {string} ruta @param {(hechos:number, total:number)=>void} [progreso]
   * @returns {Promise<Buffer>}
   */
  async descargar(ruta, progreso = () => {}) {
    if (!esVuelo(ruta) || /[\r\n,]/.test(ruta)) throw new Error('Nombre de archivo no válido');
    if (this.ocupado) throw Object.assign(new Error('Ya hay una descarga en marcha.'), { status: 409 });
    this.ocupado = true;
    try {
      let info = null; const bloques = new Map(); let crcFin = null;
      const p = this._esperar(m => {
        if (m.tipo === 'inicio' && m.ruta === ruta) info = m;
        if (m.tipo === 'bloque' && info) { if (m.ok) bloques.set(m.n, m.datos); progreso(bloques.size, info.bloques); }
        if (m.tipo === 'fin' && m.ruta === ruta) { crcFin = m.crc; return true; }
        return undefined;
      });
      await this._orden(`$CMD,ENVIAR,${ruta}`, p);
      await p;
      if (!info) throw new Error('La estación no ha empezado a mandar el archivo.');
      // bloques que faltan o llegaron mal: se piden otra vez (hasta «reintentos» veces cada uno)
      for (let n = 0; n < info.bloques; n++) {
        for (let i = 0; !bloques.has(n) && i < this.reintentos; i++) {
          const q = this._esperar(m => (m.tipo === 'bloque' && m.n === n ? (m.ok ? (bloques.set(n, m.datos), true) : false) : undefined));
          await this._orden(`$CMD,BLOQUE,${ruta},${n}`, q);
          await q; progreso(bloques.size, info.bloques);
        }
        if (!bloques.has(n)) throw new Error(`El bloque ${n} llega mal una y otra vez: revisa el cable.`);
      }
      const datos = Buffer.concat([...Array(info.bloques).keys()].map(n => bloques.get(n)));
      if (datos.length !== info.bytes) throw new Error(`Tamaño distinto: ${datos.length} en vez de ${info.bytes} bytes.`);
      if ((crc32(datos) >>> 0) !== crcFin) throw new Error('El CRC del archivo completo no coincide: vuelve a importarlo.');
      return datos;
    } finally { this.ocupado = false; }
  }
}

/**
 * Estación falsa (para pruebas y para el servidor de pruebas): una tarjeta con archivos y
 * la posibilidad de estropear bloques la primera vez que se mandan.
 * @param {{archivos?: Record<string,Buffer|string>, estropear?: number[], tam?: number}} o
 */
export function estacionFalsa(o = {}) {
  const archivos = new Map(Object.entries(o.archivos || {}).map(([k, v]) => [k, Buffer.from(v)]));
  const tam = o.tam || 512, estropear = new Set(o.estropear || []);
  let tarjeta = o.tarjeta ?? true; const salida = new Set();
  const mandar = l => setImmediate(() => { for (const f of salida) f(l); });
  const linea = (n, d, mal) => { const b = mal ? Buffer.from(d.map(x => x ^ 1)) : d; return `$SD,B,${n},${d.length},${(crc32(d) >>> 0).toString(16).padStart(8, '0')},${b.toString('base64')}`; };
  const est = {
    archivos, leidos: [], escrituras: 0,
    ponerTarjeta(v) { tarjeta = v; mandar(`$SD,ESTADO,${v ? 1 : 0}`); },
    escuchar(f) { salida.add(f); return () => salida.delete(f); },
    /** Lo que el portátil manda a la estación. */
    async orden(l) {
      const [, c, ...a] = l.trim().split(',');
      if (c === 'ESTADO') return mandar(`$SD,ESTADO,${tarjeta ? 1 : 0}`);
      if (!tarjeta) return mandar('$SD,ERROR,No hay tarjeta');
      if (c === 'LISTAR') { for (const [r, d] of archivos) mandar(`$SD,ARCHIVO,${r},${d.length},2026-11-25T10:00:00Z`); return mandar(`$SD,FIN_LISTA,${archivos.size}`); }
      const ruta = c === 'BLOQUE' ? a.slice(0, -1).join(',') : a.join(','), d = archivos.get(ruta);
      if (!d) return mandar(`$SD,ERROR,No existe ${ruta}`);
      est.leidos.push(ruta);
      const nb = Math.ceil(d.length / tam) || 1, blq = n => d.subarray(n * tam, (n + 1) * tam);
      if (c === 'ENVIAR') {
        mandar(`$SD,INICIO,${ruta},${d.length},${nb},${tam}`);
        for (let n = 0; n < nb; n++) { mandar(linea(n, blq(n), estropear.has(n))); if (n % 3 === 0) mandar('$TLM,1,1000,10.0,0.5,12.0,90.0,36.5,-6.2,5.0,0.0,0.1,1.0,50,0,11.1,3,10,-70,8.0'); }
        estropear.clear();
        return mandar(`$SD,FIN,${ruta},${(crc32(d) >>> 0).toString(16).padStart(8, '0')}`);
      }
      if (c === 'BLOQUE') return mandar(linea(+a[a.length - 1], blq(+a[a.length - 1]), false));
      return mandar('$SD,ERROR,Orden desconocida');
    },
  };
  return est;
}
