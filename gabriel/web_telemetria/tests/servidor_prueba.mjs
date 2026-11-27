// Asistente REAL con piezas falsas, para las pruebas de Playwright:
//  - cliente de IA falso (usa las herramientas y responde por streaming),
//  - estación de tierra falsa por «USB» (desenchufada salvo que se pase «usb»),
//  - teselas falsas (PNG de cuadros de colores generados aquí, sin internet),
//  - internet controlable: si existe <datos>/sin_internet, no hay internet.
// Uso: node tests/servidor_prueba.mjs <puerto> <carpeta_datos> [pin] [usb] [suscripcion|suscripcion_sin_sesion]
//  - «suscripcion»: modo plan de Claude con un Agent SDK falso (que por dentro usa la misma IA falsa).
import { join, dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { crearAsistente } from '../asistente/lib/app.mjs';
import { crearConfig } from '../asistente/lib/config.mjs';
import { crearClienteAgente } from '../asistente/lib/agente.mjs';
import { conversar } from '../asistente/lib/ia.mjs';
import { zFalso } from '../asistente/pruebas/sdk_falso.mjs';
import { estacionFalsa } from '../asistente/lib/estacion.mjs';
import { simulate } from '../asistente/lib/simulador.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
let cuentaFalsa = null; // se rellena al saber el modo
const [puerto = '8787', datos = '/tmp/ucaair_prueba', pin = '', usb = '', modoIA = ''] = process.argv.slice(2);
cuentaFalsa = modoIA === 'suscripcion_sin_sesion' ? { estado: 'sin_sesion', plan: null, correo: null } : { estado: 'conectada', plan: 'pro', correo: 'dani@ejemplo.es' };
const num = v => String(v ?? '?').replace('.', ',');

/** IA falsa: 1.ª vuelta pide herramientas; 2.ª responde con datos sacados de ellas. */
const ia = {
  nombre: 'falso',
  async crear(p, onTexto) {
    const ultimo = p.messages.at(-1), primero = String(p.messages[0].content);
    if (typeof ultimo.content === 'string') {
      const idVivo = (primero.match(/EN VIVO (\S+)/) || [])[1];
      const rev = /Revisa los valores/.test(primero);
      const pide = rev ? (idVivo ? [{ name: 'get_vuelo', input: { id: idVivo } }] : [{ name: 'get_resultados', input: {} }])
        : /aterrizar/.test(primero) ? [{ name: 'get_vuelo', input: { id: idVivo } }]
        : /Compara/.test(ultimo.content) ? [{ name: 'listar_vuelos', input: {} }, { name: 'listar_aviones', input: {} }]
        : /chat del equipo/.test(primero) ? [{ name: 'listar_vuelos', input: {} }]
        : [{ name: 'get_resultados', input: {} }, { name: 'get_serie', input: { variables: ['altura_m'], t0: 0, t1: 300, paso_s: 1 } }];
      return { content: pide.map((h, i) => ({ type: 'tool_use', id: 'tu' + i + Date.now(), ...h })), stop_reason: 'tool_use', usage: { input_tokens: 2500, output_tokens: 60 } };
    }
    const d0 = JSON.parse(ultimo.content[0].content), d1 = ultimo.content[1] ? JSON.parse(ultimo.content[1].content) : null;
    let texto;
    if (/Revisa los valores/.test(primero)) {
      // Revisión de valores: un array JSON (uno de los avisos lleva HTML, que debe salir como texto).
      const r = d0.resultados || {};
      texto = JSON.stringify(d0.m ? [{ clave: 'paquetes_perdidos_pct', nivel: 'aviso', motivo: `Se perdió el ${num(d0.m.paquetes_perdidos_pct)} % de los paquetes: más de lo normal a esta distancia.`, sugerencia: 'Revisa la antena del avión.' }]
        : [{ clave: 'CL_despegue', nivel: 'error', motivo: `C_L de despegue ${num(r.CL_despegue?.toFixed?.(2))}: comprobado por la IA <b>sin negrita</b>.`, sugerencia: 'Comprueba la masa y la superficie de la ficha del avión.' },
          { clave: 'general', nivel: 'aviso', motivo: 'Prueba de aviso general de la IA.', sugerencia: '' }]);
    } else if (/aterrizar/.test(primero)) texto = `**Resumen**\n${d0.simulado ? 'Es una simulación. ' : ''}Vuelo en vivo de ${num(d0.m?.duracion_vuelo_s)} s con ${num(d0.m?.altura_max_m)} m de altura máxima.\n**Enlace de radio**\n- ${num(d0.m?.paquetes_perdidos_pct)} % de paquetes perdidos.`;
    else if (/chat del equipo/.test(primero)) texto = `Hay ${d0.length} vuelos guardados o esperando la SD.\n- ${d0.map(v => v.nombre).join('\n- ')}\nPara comparar bien, conviene volar con el mismo avión y la misma batería, y apuntar el viento en el contexto del vuelo. Así sabremos si una mejora es del avión o del día.`;
    else if (Array.isArray(d0)) texto = `**Comparación**\nHay ${d0.length} vuelos y ${d1 ? d1.length : 0} aviones.\n- Carga alar de cada avión: ${(d1 || []).map(a => `${a.nombre} ${num(a.carga_alar_Nm2)} N/m²`).join(', ') || 'sin aviones'}\n- <b>esto no debe salir en negrita</b>`;
    else {
      const r = d0.resultados || {};
      texto = `**Resumen**\nEl despegue fue de ${num(r.dist_despegue_m?.toFixed?.(1))} m frente a la marca.\n**Avisos**\n- α crítico ${num(r.alfa_critico_deg?.toFixed?.(1))}° (estimado, ±1–3°).\n- <img src=x onerror=alert(1)> se muestra como texto.` +
        (r.comparacion_vivo ? `\n**SD frente a vivo**\n- ${r.comparacion_vivo.filter(c => c.coinciden === false).length} magnitudes difieren; la SD es la referencia.` : '');
    }
    for (const trozo of texto.match(/.{1,9}/gs)) { onTexto(trozo); await new Promise(r => setTimeout(r, 15)); }
    return { content: [{ type: 'text', text: texto }], stop_reason: 'end_turn', usage: { input_tokens: 6000, output_tokens: 350 } };
  },
};

/** PNG de 256×256 con un color por tesela y su borde, para ver que el mapa encaja. */
function pngTesela(z, x, y) {
  const W = 256, fila = 1 + W * 3, raw = Buffer.alloc(fila * W);
  const c = [60 + (x * 37) % 120, 90 + (y * 53) % 120, 70 + (z * 29) % 100];
  for (let j = 0; j < W; j++) { raw[j * fila] = 0; for (let i = 0; i < W; i++) { const borde = i < 2 || j < 2, o = j * fila + 1 + i * 3; raw[o] = borde ? 255 : c[0]; raw[o + 1] = borde ? 255 : c[1]; raw[o + 2] = borde ? 255 : c[2]; } }
  const trozo = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const k = Buffer.alloc(4); k.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, k]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(W, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), trozo('IHDR', ih), trozo('IDAT', deflateSync(raw)), trozo('IEND', Buffer.alloc(0))]);
}

/** Estación falsa: si «usb», un círculo subiendo con RSSI que baja. Si no, desenchufada (para la simulación). */
// «estacion»: la estación de tierra por USB con una tarjeta SD con 2 vuelos (se «mete» a los 1,5 s)
const HEAD = 't_ms,ax,ay,az,gx,gy,gz,p_pa,t_c,lat,lon,gps_alt,gs,crs,fix,sats,thr,ele,vbat,ibat,mah,vz_gps,hacc,vacc,sacc,hdg_mag'.split(',');
const f0 = v => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(Math.abs(v) > 1000 ? 1 : 6).replace(/\.?0+$/, ''));
const csvSim = () => HEAD.join(',') + '\n' + simulate().rows.map(r => HEAD.map(k => f0(r[k])).join(',')).join('\n');
const est = usb === 'estacion' ? estacionFalsa({ archivos: { '/UCAAIR/VUELO_001.CSV': csvSim(), '/UCAAIR/VUELO_002.CSV': HEAD.join(',') + '\n' + '0,0,0,9.8\n'.repeat(5) }, estropear: [3], tarjeta: false }) : null;
if (est) setTimeout(() => est.ponerTarjeta(true), 1500);
const fuenteEstacion = {
  async listar() { return [{ ruta: 'COM7', fabricante: 'Espressif (estación falsa)', vendorId: '303a' }]; },
  async abrir(ruta, b, onLinea) { const quitar = est.escuchar(onLinea); return { cerrar: async () => quitar(), escribir: async l => est.orden(l) }; },
};
const fuente = est ? fuenteEstacion : {
  async listar() { return usb ? [{ ruta: 'COM5', fabricante: 'Espressif (falso)', vendorId: '303a' }, { ruta: 'COM3', fabricante: 'Bluetooth' }] : [{ ruta: 'COM3', fabricante: 'Bluetooth' }]; },
  async abrir(ruta, b, onLinea) {
    if (!usb || ruta !== 'COM5') return { cerrar: async () => {} };
    let n = 0;
    const iv = setInterval(() => {
      n++; const t = n * 0.5, alt = Math.min(80, t * 1.6), a = t / 12;
      const lat = 36.5296 + Math.sin(a) * 0.0006, lon = -6.2156 + (1 - Math.cos(a)) * 0.0008;
      onLinea(`$TLM,${n},${n * 500},${alt.toFixed(1)},1.60,13.90,${((a * 57.3) % 360).toFixed(1)},${lat.toFixed(7)},${lon.toFixed(7)},${(8 + 2 * Math.cos(t / 2)).toFixed(2)},${(25 + 5 * Math.sin(t)).toFixed(2)},0.12,1.10,100,15,${(4.1 - n * 0.0005).toFixed(3)},3,11,${(-60 - n * 0.05).toFixed(0)},${(9 - n * 0.01).toFixed(1)}\r`);
    }, 200);
    return { cerrar: async () => clearInterval(iv) };
  },
};

const suscripcion = modoIA.startsWith('suscripcion');
const config = crearConfig({ ANTHROPIC_API_KEY: suscripcion ? '' : 'clave-falsa-de-pruebas', PUERTO: puerto, PUERTO_SERIE: 'auto', PIN_IA: pin, MAPA_PROXY: 'si' });

/** Agent SDK falso: query() hace el bucle con la IA falsa y llama a las herramientas por el servidor MCP en proceso. */
function sdkFalso() {
  const tool = (name, description, forma, handler) => ({ name, description, handler });
  const createSdkMcpServer = o => ({ type: 'sdk', name: o.name, instance: { tools: o.tools } });
  function query({ prompt, options }) {
    const cola = [], esperas = [];
    const meter = m => { const w = esperas.shift(); if (w) w(m); else cola.push(m); };
    (async () => {
      meter({ type: 'system', subtype: 'init', apiKeySource: 'none' });
      try {
        const herr = options.mcpServers.ucaair.instance.tools;
        const r = await conversar({ cliente: ia, modelo: options.model, mensajes: [{ role: 'user', content: prompt }], herramientas: herr.map(t => ({ name: t.name })),
          onTexto: t => meter({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }),
          ejecutar: async (n, e) => (await herr.find(t => t.name === n).handler(e)).content.map(c => c.text || '').join('') });
        meter({ type: 'result', subtype: 'success', result: r.texto, num_turns: r.vueltas, usage: r.uso });
      } catch (e) { meter({ type: 'result', subtype: 'error_during_execution', errors: [String(e.message)] }); }
      meter(null);
    })();
    return (async function* () { for (;;) { const m = cola.length ? cola.shift() : await new Promise(r => esperas.push(r)); if (m === null) return; yield m; } })();
  }
  return async () => ({ query, tool, createSdkMcpServer, z: zFalso });
}
const a = await crearAsistente({
  config,
  rutas: { web: join(aqui, '..', 'web', 'dist', 'telemetria_ucaair.html'), vuelos: join(datos, 'vuelos'), sesiones: join(datos, 'sesiones'), datos: join(datos, 'datos') },
  clientesIA: { claude: async () => (suscripcion ? crearClienteAgente({ cargar: sdkFalso() }) : ia) },
  estadoCuenta: suscripcion ? async () => cuentaFalsa : undefined,
  // Cambio de cuenta falso: cerrar deja sin sesión; «abrir la ventana» conecta otra cuenta al cabo de 1 s.
  cerrarSesionCuenta: suscripcion ? async () => { cuentaFalsa = { estado: 'sin_sesion', plan: null, correo: null }; return { ok: true, mensaje: 'Sesión cerrada.' }; } : undefined,
  abrirInicioSesion: suscripcion ? () => { setTimeout(() => { cuentaFalsa = { estado: 'conectada', plan: 'max', correo: 'companero@ejemplo.es' }; }, 1000); return { ok: true, mensaje: 'Se ha abierto en el portátil la ventana «Conectar la cuenta de Claude»: sigue sus pasos.' }; } : undefined,
  comprobarInternet: async () => !existsSync(join(datos, 'sin_internet')),
  obtenerFuenteSerie: async () => fuente,
  descargarTesela: async (z, x, y) => pngTesela(z, x, y),
  // meteo falsa (Open-Meteo no se usa en las pruebas: sin red)
  meteo: { obtener: async (lat, lon, t) => ({ fuente: 'Open-Meteo (modelo meteorológico, no medida en el campo)', hora_utc: new Date(t).toISOString(), lat, lon, temperatura_C: 19.5, humedad_pct: 60, presion_superficie_Pa: 101180, presion_mar_Pa: 101500, viento_ms: 3.4, viento_desde_deg: 80, rachas_ms: 6.1 }) },
  // Para probar el PIN desde «otro dispositivo»: la cabecera x-ip-prueba simula la IP.
  ipDe: req => String(req.headers['x-ip-prueba'] || req.socket.remoteAddress),
  intervaloColaMs: 700, cacheInternetMs: 500, esperaBaseIAms: 1,
});
a.servidor.listen(+puerto, '127.0.0.1', async () => { await a.iniciar(); console.log('LISTO ' + puerto); });
process.on('SIGTERM', async () => { await a.cerrar(); process.exit(0); });
