// El asistente: servidor HTTP con la web, la API REST, la IA y el WebSocket en vivo.
// Todo lo que habla con el exterior (Claude, internet, puerto serie) se
// inyecta desde fuera, para poder probarlo con piezas falsas.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, readFile as leer, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { AlmacenVuelos, ArchivoJSON, Consumo, LimitePorMinuto, idValido } from './almacen.mjs';
import { CentroWS } from './websocket.mjs';
import { origenPermitido, esLocal, direccionesLocales } from './red.mjs';
import { DEFINICIONES, crearEjecutor } from './herramientas.mjs';
import { conversar, pedirResumen, pedirComparacion, pedirResumenVivo, pedirSdVivo, NOTA_CHAT, esPasajero, pedirRevision, leerRevision, CLAVES_SD, CLAVES_VIVO } from './ia.mjs';
import { zipCarpeta } from './zip.mjs';
import { MENSAJES } from './agente.mjs';
import { LectorSD, huella, esVuelo } from './estacion.mjs';
import { createHash } from 'node:crypto';
import { Grabador, GestorSerie, NOMBRE_SESION } from './serie.mjs';
import { generarQR, qrFilas } from './qr.mjs';
import { Fichas, validarAvion, validarChat, validarMotor, validarBateria, diffFichas } from './fichas.mjs';
import { Conocimiento } from './conocimiento.mjs';
import { crearMeteo } from './meteo.mjs';
import { fileURLToPath } from 'node:url';
import { AlmacenCarpetas } from './carpetas.mjs';
import { actualizarContexto } from './informe.mjs';
import { mimeDe, tipoAdjunto, nombreAdjunto, infoSTL, infoAdjunto } from './adjuntos.mjs';
import { ProxyTeselas, crearDescargador, PNOA, ESRI } from './teselas.mjs';
import { DetectorVuelo, parsearTLM, resultadosVivo, EstimadorViento, VientoBrujula, vueloDudoso } from './vivo.mjs';
import { SimulacionEnVivo, lineaTLM } from './simulador.mjs';
import { parsearSEN } from './caja.mjs';
import { ReferenciasAuto, refsVacias, validarRef, fijarRef, deshacerRef, restablecerRef, autoRef, aplicarAuto, alt0De, rumboDespegueCalidad, analizarVuelo, ETIQUETAS_MARCA, EstadoSensores, capacidades, notaSensores, notaEventos, marcarRevisar, quitarRevisar, notaReferencias, filtrarRevisionSensores } from './capacidades.mjs';

const r1 = v => Math.round(v * 10) / 10;
export const VERSION = '2.8.0';
const MB = 1024 * 1024;
/** Límites de tamaño de las peticiones. */
export const LIMITES = { json: 2 * MB, contexto: 6 * MB, csv: 20 * MB };

/** Modelos y niveles de esfuerzo que se pueden elegir en la web. */
export const MODELOS_IA = ['haiku', 'sonnet', 'opus'];
const MODELO_API = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' };
export const ESFUERZOS_IA = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Archivos adjuntos al chat: como mucho 10, 15 MB cada uno y 20 MB en total. */
export const LIMITES_ADJ_CHAT = { n: 10, uno: 15 * 1024 * 1024, total: 20 * 1024 * 1024 };

/**
 * Lee los adjuntos del chat que manda la web ([{nombre, datos (base64)}]).
 * @returns {Map<string, Buffer>}
 */
export function leerAdjuntosChat(lista) {
  const m = new Map(); let total = 0;
  if (!Array.isArray(lista)) return m;
  if (lista.length > LIMITES_ADJ_CHAT.n) throw fallo(413, `Como mucho ${LIMITES_ADJ_CHAT.n} archivos por conversación.`);
  for (const a of lista) {
    const n = nombreAdjunto(a?.nombre);
    if (!n) throw fallo(400, `Archivo no admitido: «${String(a?.nombre || '').slice(0, 60)}». Se admiten imágenes, PDF, STL, STEP, CSV, JSON, TXT y MD.`);
    if (typeof a.datos !== 'string' || !/^[A-Za-z0-9+/=\s]*$/.test(a.datos)) throw fallo(400, `«${n}» no llega bien codificado.`);
    const b = Buffer.from(a.datos, 'base64');
    if (!b.length) throw fallo(400, `«${n}» está vacío.`);
    if (b.length > LIMITES_ADJ_CHAT.uno) throw fallo(413, `«${n}» pasa de 15 MB.`);
    total += b.length; if (total > LIMITES_ADJ_CHAT.total) throw fallo(413, 'Los adjuntos pasan de 20 MB en total.');
    m.set(n, b);
  }
  return m;
}

/** Error con código HTTP. */
const fallo = (status, mensaje, extra = {}) => Object.assign(new Error(mensaje), { status, ...extra });

/**
 * @typedef {Object} Opciones
 * @property {import('./config.mjs').Config} config
 * @property {{web:string, vuelos:string, sesiones:string, datos:string, aviones?:string, chats?:string}} rutas
 *   (aviones y chats van por defecto junto a «vuelos»; los vuelos pendientes de SD, en datos/pendientes)
 * @property {(z:number,x:number,y:number)=>Promise<Buffer|null>} [descargarTesela]  inyectable en pruebas
 * @property {number} [revisarSilencioMs=2000] cada cuánto se mira si el avión ha dejado de emitir
 * @property {{claude:()=>Promise<any>, local:()=>Promise<any>}} clientesIA  fábricas de clientes
 * @property {()=>Promise<boolean>} comprobarInternet
 * @property {()=>Promise<import('./serie.mjs').FuenteSerie>} obtenerFuenteSerie
 * @property {(req:import('node:http').IncomingMessage)=>string} [ipDe]  IP del cliente (inyectable en pruebas)
 * @property {number} [intervaloColaMs=20000]
 * @property {number} [cacheInternetMs=30000] cada cuánto se vuelve a comprobar internet
 * @property {()=>Date} [ahora]
 * @property {()=>Promise<{estado:string, plan:string|null, metodo?:string|null}>} [estadoCuenta]  sesión de Claude Code (modo suscripción)
 */

/**
 * Crea el asistente (sin ponerlo a escuchar).
 * @param {Opciones} o
 */
export async function crearAsistente(o) {
  const { config, rutas } = o;
  const ahora = o.ahora || (() => new Date());
  const ipDe = o.ipDe || (req => req.socket.remoteAddress || '');
  for (const d of [rutas.vuelos, rutas.datos]) await mkdir(d, { recursive: true });

  // Una carpeta por vuelo (AAAA-MM-DD_HHMM_vueloNN); los del formato anterior se migran al arrancar.
  const almacen = new AlmacenCarpetas(rutas.vuelos, { aviones: { leer: id => aviones.leer(id) } }); await almacen.iniciar();
  if (almacen.migrados) console.log(`[asistente] ${almacen.migrados} vuelos pasados al formato de una carpeta por vuelo (los originales, en vuelos/_migrados).`);
  const colaArchivo = new ArchivoJSON(join(rutas.datos, 'cola.json'), []); await colaArchivo.cargar();
  if (!Array.isArray(colaArchivo.datos)) colaArchivo.datos = [];
  // Si el asistente se cerró a mitad de un trabajo, vuelve a pendiente.
  for (const t of colaArchivo.datos) if (t.estado === 'procesando') t.estado = 'pendiente';
  const consumoArchivo = new ArchivoJSON(join(rutas.datos, 'consumo.json'), null); await consumoArchivo.cargar();
  const consumo = new Consumo(consumoArchivo, config.iaTopeDiario, ahora);
  const limite = new LimitePorMinuto(config.iaPorMinuto);
  const ws = new CentroWS();
  const grabador = new Grabador(rutas.vuelos, ahora, { legado: rutas.sesiones }); await grabador.iniciar(); // sesiones completas: en la carpeta de cada día
  // Referencias en tierra (altura 0, casa, hora 0…) y marcas del ayudante: sobreviven a un reinicio del portátil.
  const refsArchivo = new ArchivoJSON(join(rutas.datos, 'referencias.json'), refsVacias()); await refsArchivo.cargar();
  if (!refsArchivo.datos || !refsArchivo.datos.items) refsArchivo.datos = refsVacias();
  refsArchivo.datos.congeladas = false;
  let marcas = []; // marcas de la sesión (las del vuelo se guardan con él)
  const junto = n => join(rutas.vuelos, '..', n);
  const aviones = new Fichas(rutas.aviones || junto('aviones'), validarAvion, 3 * MB); await aviones.iniciar();
  const chats = new Fichas(rutas.chats || junto('chats'), validarChat); await chats.iniciar();
  // Biblioteca de motores y baterías (junto a los vuelos, en CARPETA_DATOS)
  const motores = new Fichas(rutas.motores || junto('motores'), validarMotor); await motores.iniciar();
  const baterias = new Fichas(rutas.baterias || junto('baterias'), validarBateria); await baterias.iniciar();
  // Base de conocimiento de la IA (asistente/conocimiento y conocimiento/normativa)
  const conocimiento = new Conocimiento(rutas.conocimiento || join(dirname(fileURLToPath(import.meta.url)), '..', 'conocimiento'));
  // Meteorología del momento (Open-Meteo), inyectable en las pruebas
  const meteo = o.meteo || crearMeteo();
  const rutaStl = id => join(rutas.aviones || junto('aviones'), id.replace(/[:@+~]/g, c => '%' + c.charCodeAt(0).toString(16)) + '.stl');
  /** Copia de las fichas del avión, motor y batería de ese momento (el histórico no cambia si luego se editan). */
  async function fichasDe(avionId) {
    const sinImg = x => { if (!x) return null; const { imagen, ...r } = x; return r; };
    const a = avionId ? sinImg(await aviones.leer(avionId).catch(() => null)) : null;
    if (!a) return {};
    return { avionFicha: a, motorFicha: a.motorId ? sinImg(await motores.leer(a.motorId).catch(() => null)) : null, bateriaFicha: a.bateriaId ? sinImg(await baterias.leer(a.bateriaId).catch(() => null)) : null };
  }
  /** Meteo del momento y lugar de un vuelo, si hay internet (si no, se omite). */
  async function meteoDe(lugar, cuando) {
    const l = lugar && Number.isFinite(+lugar.lat) && Number.isFinite(+lugar.lon) ? lugar : ubicacion;
    if (!l || !(await internet())) return null;
    try { return await meteo.obtener(+l.lat, +l.lon, cuando); } catch { return null; }
  }
  const ajustes = new ArchivoJSON(join(rutas.datos, 'ajustes.json'), {}); await ajustes.cargar();
  if (!ajustes.datos || typeof ajustes.datos !== 'object') ajustes.datos = {};
  /** Ajustes del portátil, compartidos por todos: resumen y revisión con IA al aterrizar y al cargar la SD. */
  const AJ = { autoVivo: true, revVivo: true, autoSD: true, revSD: true, umbral: 'todo', eventosModo: 'auto' }; // eventosModo: auto = el sistema detecta las maniobras; manual = las apunta el ayudante
  const ajustesVer = () => { const o = {}; for (const k of Object.keys(AJ)) o[k] = ajustes.datos[k] ?? AJ[k]; return o; };
  // Mapa: PNOA del IGN por defecto (o MAPA_URL de ajustes.env)
  const fuenteMapa = config.mapaUrl ? { url: config.mapaUrl, atribucion: config.mapaAtribucion || (config.mapaUrl.includes('arcgisonline') ? ESRI.atribucion : 'Fuente: ' + new URL(config.mapaUrl.replace(/[{}]/g, '')).hostname), zmax: config.mapaZmax || 19 } : { ...PNOA, zmax: config.mapaZmax || PNOA.zmax };
  const teselas = new ProxyTeselas({ descargar: o.descargarTesela || crearDescargador(fuenteMapa.url), zmax: fuenteMapa.zmax }); // solo RAM
  // Vuelos en vivo que esperan a que se cargue su SD (local, no en Drive): al juntarse, pasan a «vuelos».
  const pendientes = new AlmacenCarpetas(join(rutas.datos, 'pendientes'), { porFecha: false, aviones: { leer: id => aviones.leer(id) } }); await pendientes.iniciar();
  grabador.poner(false); // la grabación suelta de sesiones es manual (el vivo de cada vuelo va dentro del propio vuelo)
  let ubicacion = null;  // posición del portátil (solo en memoria), para centrar el mapa de todos

  // ---------------------------------------------------------------- internet (caché 30 s)
  let red = { valor: false, cuando: 0, pendiente: null };
  async function internet(forzar = false) {
    if (!forzar && Date.now() - red.cuando < (o.cacheInternetMs ?? 30000)) return red.valor;
    if (!red.pendiente) red.pendiente = o.comprobarInternet().catch(() => false).then(v => {
      const cambio = v !== red.valor; red = { valor: v, cuando: Date.now(), pendiente: null };
      if (cambio) { ws.difundirJSON({ tipo: 'estado' }); if (v) procesarCola(); }
      return v;
    });
    return red.pendiente;
  }

  // ---------------------------------------------------------------- modo de la IA
  // «suscripcion»: el plan de Claude de la sesión de Claude Code del portátil (Agent SDK).
  // «api»: la clave ANTHROPIC_API_KEY (se paga aparte).
  const suscripcion = config.iaModo === 'suscripcion';
  const MSG_PERSONAL = 'La IA usa la cuenta personal de Daniel: pídeselo a quien tiene el portátil.';
  const SIN_CUENTA = ['sin_sesion', 'no_es_plan', 'sin_cli'];
  let cuenta = { estado: suscripcion ? 'desconocido' : 'no_aplica', plan: null, correo: null, cuando: 0 };
  let bloqueoPlanHasta = 0; // plan agotado: no se llama a Claude hasta esta hora (ms)
  /** Comprueba la sesión de Claude Code (como mucho cada 5 min, salvo que se fuerce). */
  async function verCuenta(forzar = false) {
    if (!suscripcion || !o.estadoCuenta) return cuenta;
    const vigencia = SIN_CUENTA.includes(cuenta.estado) ? 30000 : 300000; // sin sesión se mira más a menudo (por si ya se conectó)
    if (!forzar && Date.now() - cuenta.cuando < vigencia && cuenta.estado !== 'desconocido') return cuenta;
    try {
      const c = await o.estadoCuenta(); const antes = cuenta.estado, correoAntes = cuenta.correo;
      cuenta = { estado: c.estado, plan: c.plan || null, correo: c.correo || null, cuando: Date.now() };
      const otra = antes !== c.estado || (correoAntes && cuenta.correo && correoAntes !== cuenta.correo);
      if (otra && antes !== 'desconocido') {
        if (cuenta.estado === 'conectada') bloqueoPlanHasta = 0; // cuenta nueva: el «plan agotado» era de la anterior
        o.alCambiarCuenta?.(cuenta); ws.difundirJSON({ tipo: 'estado' }); if (iaConfigurada()) procesarCola();
      }
    }
    catch { cuenta = { ...cuenta, cuando: Date.now() }; }
    return cuenta;
  }
  /** ¿Hay IA montada (aunque ahora no se pueda usar por la red o por el plan)? */
  const iaConfigurada = () => (suscripcion ? !SIN_CUENTA.includes(cuenta.estado) : !!config.claveApi);
  const planAgotado = () => suscripcion && ahora().getTime() < bloqueoPlanHasta;
  function bloquearPlan(hasta) {
    const h = Date.parse(hasta || '');
    bloqueoPlanHasta = Number.isFinite(h) && h > ahora().getTime() ? h + 60000 : ahora().getTime() + 3600000;
    limitePlan = { ...(limitePlan || {}), estado: 'rejected', renueva: Number.isFinite(h) ? new Date(h).toISOString() : limitePlan?.renueva || null, cuando: ahora().toISOString() };
    ws.difundirJSON({ tipo: 'estado' });
  }
  // Estado del límite del plan, SOLO si el SDK lo ha dicho (rate_limit_event). No se inventa.
  let limitePlan = null;
  function ponerLimitePlan(i) {
    const r = Number.isFinite(i?.resetsAt) ? new Date(i.resetsAt * (i.resetsAt < 1e12 ? 1000 : 1)) : null;
    const u = Number.isFinite(i?.utilization) ? (i.utilization <= 1 ? i.utilization * 100 : i.utilization) : null;
    limitePlan = { estado: i?.status || null, usado_pct: u, renueva: r && !Number.isNaN(+r) ? r.toISOString() : null, cuando: ahora().toISOString() };
  }
  const consumoPublico = () => ({ ...consumo.publico(), modo: config.iaModo, limitePlan: suscripcion ? limitePlan : null });
  /** Qué IA se usaría ahora mismo. */
  async function modoIA() {
    if (suscripcion) await verCuenta();
    if (!iaConfigurada() || planAgotado()) return 'ninguna';
    return (await internet()) ? 'claude' : 'ninguna';
  }
  /** Por qué no se puede usar la IA ahora (para los mensajes); null si se puede. */
  async function motivoSinIA() {
    if (!iaConfigurada()) {
      if (!suscripcion) return { codigo: 'sin_ia', encolable: false, mensaje: 'No hay IA configurada: falta ANTHROPIC_API_KEY en asistente/.env (o quítala del todo para usar tu plan de Claude).' };
      return { codigo: cuenta.estado === 'sin_cli' ? 'sin_sdk' : cuenta.estado, encolable: false, mensaje: cuenta.estado === 'no_es_plan' ? MENSAJES.no_es_plan : cuenta.estado === 'sin_cli' ? MENSAJES.sin_sdk : MENSAJES.sin_sesion };
    }
    if (planAgotado()) return { codigo: 'limite_plan', encolable: true, mensaje: MENSAJES.limite_plan, hasta: new Date(bloqueoPlanHasta).toISOString() };
    if (!(await internet())) return { codigo: 'sin_internet', encolable: true, mensaje: 'Sin internet: se hará solo cuando vuelva la conexión.' };
    return null;
  }
  const modeloDe = () => (suscripcion ? config.iaModelo : config.modelo);
  /** Modelo pedido desde la web (haiku, sonnet u opus); si no vale, el de los ajustes. Con clave de API se usa el nombre completo. */
  const modeloPedido = (m, modo) => (MODELOS_IA.includes(m) ? (suscripcion || modo === 'suscripcion' ? m : MODELO_API[m]) : modeloDe(modo));
  const clientes = {};
  async function cliente(modo) { return clientes[modo] ||= await o.clientesIA[modo](); }

  // ---------------------------------------------------------------- telemetría en vivo
  let historial = []; // últimas líneas, para quien se conecta tarde
  let ultimaReal = 0, ultimaLinea = 0, vueloSimulado = false;
  /** Toda línea $TLM (del USB o de la simulación) pasa por aquí. */
  function entrada(l, { sim = false } = {}) {
    if (!sim) { ultimaReal = Date.now(); if (simulacion.activa) return; } // durante la simulación se ignora el USB
    ultimaLinea = Date.now();
    historial.push(l); if (historial.length > 600) historial.shift();
    grabador.escribir(l);
    ws.difundir(l);
    // Estado de la caja (sensores detectados y su salud): la web lo enseña en «Sensores»; aquí se guarda con el vuelo
    if (l.startsWith('$SEN,')) { sensores.añadirEstadoCaja(parsearSEN(l), Date.now() / 1000); return; }
    const pq = parsearTLM(l);
    if (pq) sensores.añadir(pq, Date.now() / 1000);
    if (pq) ultimoPaquete = pq;
    detector.añadir(pq);
    // Referencias automáticas (por fila, solo las que tienen el «auto» encendido), con el avión quieto en el suelo
    if (pq && !refsArchivo.datos.congeladas) {
      const calc = refsAuto.añadir(pq, detector.fase === 'aire');
      if (calc) { const r = aplicarAuto(refsArchivo.datos, calc, ahora().toISOString()); if (r.fijadas.length || r.rechazadas.length) cambiarRefs(r.estado, { auto: true, fijadas: r.fijadas, rechazadas: r.rechazadas }); }
    }
    // Viento en vivo: cada giro completo de 360° da una estimación nueva (la difunde a todos)
    const w = estimadorViento.añadir(pq, ahora());
    if (w) { vientoVivo = { ...w, simulado: simulacion.activa }; ws.difundirJSON({ tipo: 'viento', viento: vientoVivo }); }
    // y de forma continua con la brújula (si el avión la manda)
    const wb = vientoBrujula.añadir(pq, ahora());
    if (wb) { vientoBrujulaVivo = wb; if (wb.buena) brujulaVuelo.push(wb); if (brujulaVuelo.length > 200) brujulaVuelo.shift(); ws.difundirJSON({ tipo: 'viento_brujula', viento: wb }); }
  }
  const estimadorViento = new EstimadorViento(), vientoBrujula = new VientoBrujula(), brujulaVuelo = [];
  const refsAuto = new ReferenciasAuto(o.refsAuto || {});
  const sensores = new EstadoSensores(); // qué sensores hay y cómo van (con el estado de la caja o deducido de los datos)
  let ultimoPaquete = null;
  /** Cambia las referencias: las guarda, las apunta en la sesión, las usa el detector y las difunde a todos. */
  function cambiarRefs(estado, info = {}) {
    refsArchivo.datos = estado; refsArchivo.guardar().catch(() => {});
    detector.refAlt0 = alt0De(estado);
    grabador.comentario?.('REF ' + JSON.stringify({ items: estado.items, ...info }));
    ws.difundirJSON({ tipo: 'referencias', refs: estado, ...info });
  }
  let vientoVivo = null, vientoBrujulaVivo = null;
  const serie = new GestorSerie({
    obtenerFuente: o.obtenerFuenteSerie, puerto: config.puertoSerie, baudios: config.baudios, receptor: config.receptor,
    onLinea: l => entrada(l),
    onEstado: () => ws.difundirJSON({ tipo: 'serie', serie: estadoSerie() }),
    onSD: l => lectorSD.recibir(l),
  });

  // ---------------------------------------------------------------- tarjeta SD del avión en la estación
  // La estación lee la microSD (solo lectura) y la manda por el mismo USB. Aquí se recuerda lo ya importado.
  const sdImportados = new ArchivoJSON(join(rutas.datos, 'sd_importados.json'), { huellas: {} }); await sdImportados.cargar();
  const dirSD = join(rutas.datos, 'sd'); await mkdir(dirSD, { recursive: true });
  let sdEstado = { tarjeta: null, archivos: [], cuando: null, error: '' };
  const lectorSD = new LectorSD({
    escribir: l => serie.escribir(l), esperaMs: o.esperaSDms ?? 10000,
    onEstado: t => { sdEstado = { ...sdEstado, tarjeta: t, archivos: t ? sdEstado.archivos : [] }; ws.difundirJSON({ tipo: 'sd', sd: sdEstado }); if (t) setTimeout(() => revisarSD().catch(() => {}), 300); },
  });
  const idSD = a => `${String(a.ruta).split('/').pop().replace(/\.csv$/i, '')}_${createHash('sha1').update(huella(a)).digest('hex').slice(0, 8)}`;
  async function revisarSD() {
    try {
      const L = await lectorSD.listar();
      sdEstado = { tarjeta: true, cuando: ahora().toISOString(), error: '', archivos: L.map(a => ({ ...a, id: idSD(a), importado: !!sdImportados.datos.huellas[huella(a)] })) };
    } catch (e) { sdEstado = { ...sdEstado, error: e.message }; }
    ws.difundirJSON({ tipo: 'sd', sd: sdEstado });
    return sdEstado;
  }
  const estadoSerie = () => ({ ...serie.estado, grabacion: grabador.estado() });

  // ---------------------------------------------------------------- vuelos en vivo (despegue → aterrizaje)
  const detector = new DetectorVuelo({
    onDespegue: () => {
      vueloSimulado = simulacion.activa; ws.difundirJSON({ tipo: 'fase', fase: 'aire', simulado: vueloSimulado });
      // Al despegar, las referencias se congelan; el rumbo de la pista (si su «auto» está encendido y no se fijó) sale de la carrera.
      let e = { ...refsArchivo.datos, congeladas: true };
      const info = { congeladas: true };
      if (e.auto.rumbo_pista && !e.items.rumbo_pista) {
        const rb = rumboDespegueCalidad(detector.paquetes);
        if (rb && rb.calidad.nivel === 'peligro') { e = marcarRevisar(e, 'rumbo_pista', { ...rb.calidad, valor: rb.valor }, ahora().toISOString()); Object.assign(info, { auto: true, fijadas: [], rechazadas: ['rumbo_pista'] }); }
        else if (rb) { e = fijarRef(e, 'rumbo_pista', { valor: rb.valor, origen: 'auto', ahora: ahora().toISOString(), calidad: rb.calidad }); Object.assign(info, { auto: true, fijadas: ['rumbo_pista'], rechazadas: [] }); }
      }
      cambiarRefs(e, info);
    },
    onAterrizaje: d => {
      refsAuto.rearmar(); cambiarRefs({ ...refsArchivo.datos, congeladas: false }, { congeladas: false });
      guardarVueloVivo(d).catch(e => console.error('[asistente] no se pudo guardar el vuelo en vivo:', e.message));
    },
  });
  const relojSilencio = setInterval(() => { if (ultimaLinea) detector.comprobarSilencio(Date.now() - ultimaLinea); }, o.revisarSilencioMs ?? 2000);
  relojSilencio.unref?.();

  /** Al aterrizar: guarda el vuelo en vivo como «pendiente de SD», avisa a todos y pide el resumen a la IA (o lo deja en cola). */
  async function guardarVueloVivo({ paquetes, motivo, alt0: altSalida }) {
    if (paquetes.length < 6) return null;
    const alt0 = alt0De(refsArchivo.datos) ?? altSalida;
    const sens = sensores.todos(Date.now() / 1000);
    const m = resultadosVivo(paquetes, alt0);
    const fin = ahora(), dur = (paquetes[paquetes.length - 1].t_ms - paquetes[0].t_ms) / 1000;
    const inicio = new Date(fin.getTime() - dur * 1000);
    const p2 = n => String(n).padStart(2, '0');
    const avion = ajustes.datos.avionActual ? await aviones.leer(ajustes.datos.avionActual).catch(() => null) : null;
    const v = {
      id: `vivo${inicio.getFullYear()}${p2(inicio.getMonth() + 1)}${p2(inicio.getDate())}_${p2(inicio.getHours())}${p2(inicio.getMinutes())}${p2(inicio.getSeconds())}`,
      name: `${vueloSimulado ? 'Simulación' : 'Vuelo en vivo'} ${p2(inicio.getDate())}/${p2(inicio.getMonth() + 1)} ${p2(inicio.getHours())}:${p2(inicio.getMinutes())}`,
      origen: 'vivo', simulado: vueloSimulado, motivo, savedAt: fin.toISOString(), inicio: inicio.toISOString(), fin: fin.toISOString(),
      avionId: avion?.id || null, notes: vueloSimulado ? 'Simulación del portátil: no es un vuelo real.' : '',
      params: { masa_kg: avion?.masa_despegue_kg ?? null, superficie_m2: avion?.superficie_m2 ?? null }, m,
      ...(await fichasDe(avion?.id)),
    };
    // Vientos medidos con círculos durante este vuelo (el más reciente, en los resultados)
    { const t0 = paquetes[0].t_ms, t1 = paquetes[paquetes.length - 1].t_ms; const W = estimadorViento.estimaciones.filter(w => w.t_ms >= t0 && w.t_ms <= t1);
      const B = brujulaVuelo.filter(w => w.t_ms >= t0 && w.t_ms <= t1);
      if (B.length) { const md = a => a.slice().sort((x, y) => x - y)[a.length >> 1]; Object.assign(v.m, { viento_brujula_ms: md(B.map(w => w.v)), viento_brujula_desde_deg: md(B.map(w => w.desde_deg)), viento_brujula_estimaciones: B.length }); }
      if (W.length) { const u = W[W.length - 1]; v.vientoVivo = W; Object.assign(v.m, { viento_ms: u.v, viento_desde_deg: u.desde_deg, viento_metodo: `círculo completo (${W.length} en este vuelo; se usa el último)` }); }
      else if (B.length) Object.assign(v.m, { viento_ms: v.m.viento_brujula_ms, viento_desde_deg: v.m.viento_brujula_desde_deg, viento_metodo: `brújula + GPS (mediana de ${B.length} ventanas buenas; no hubo círculo completo)` });
      else v.m.viento_metodo = 'sin círculo completo ni brújula: velocidades respecto al suelo sin corregir'; }
    v.estado = 'esperando_sd';
    // ¿Falso despegue? (deriva o saltos del GPS con el avión en tierra): se guarda igual, marcado, y la IA no lo resume sola.
    { const dud = vueloSimulado ? null : vueloDudoso(v.m);
      if (dud) { v.dudoso = dud; v.name = v.name.replace('Vuelo en vivo', 'Posible falso despegue'); v.notes = `Posible falso despegue (${dud}). No se ha pedido el resumen a la IA para no gastar; si fue un vuelo, pídelo a mano. Si no, bórralo.`; } }
    { const fx = paquetes.find(p => p.fix > 0 && Number.isFinite(p.lat) && p.lat !== 0); const mt = await meteoDe(fx ? { lat: fx.lat, lon: fx.lon } : null, inicio); if (mt) v.meteo = mt; }
    // Referencias, eventos y sensores del vuelo, y análisis con lo recibido (con los sensores que haya; vale sin SD)
    { const t0 = paquetes[0].t_ms, t1 = paquetes[paquetes.length - 1].t_ms;
      v.referencias = { items: refsArchivo.datos.items, auto: refsArchivo.datos.auto, revisar: refsArchivo.datos.revisar || {} };
      v.referencias.nota = notaReferencias(v.referencias) || null;
      v.marcas = marcas.filter(x => x.t_ms >= t0 && x.t_ms <= t1);
      v.eventosModo = ajustesVer().eventosModo;
      const T = v.meteo?.temperatura_C, Pr = v.meteo?.presion_superficie_Pa;
      const rho = Number.isFinite(T) && Number.isFinite(Pr) ? Pr / (287.05 * (T + 273.15)) : 1.225;
      const vi = Number.isFinite(v.m.viento_ms) ? { v: v.m.viento_ms, desde_deg: v.m.viento_desde_deg } : null;
      // Sensores de este vuelo: los que había (por el estado de la caja o deducidos de los datos) y los que fallaron
      const presentes = sens.presentes.filter(k => k !== 'sd' || sens.deCaja);
      v.sensores = { presentes, funcionan: sens.funcionan, deCaja: sens.deCaja, firmware: sens.firmware,
        fallos: sens.fallos.filter(f => f.t_ms == null || (f.t_ms >= t0 && f.t_ms <= t1)).map(f => ({ k: f.k, t: f.t, estado: f.estado, t_s: f.t_ms != null ? r1((f.t_ms - t0) / 1000) : null })),
        lista: sens.lista.map(x => ({ k: x.k, t: x.t, estado: x.estado, porque: x.porque, hz: x.hz })) };
      v.capacidades = capacidades(presentes);
      v.analisisVivo = analizarVuelo(paquetes, { alt0, masa_kg: v.params.masa_kg ?? undefined, superficie_m2: v.params.superficie_m2 ?? undefined, viento: vi, rho, marcas: v.eventosModo === 'manual' ? v.marcas : [], sensores: presentes });
      for (const k of ['v_perdida_ms', 'cl_max', 'ld_max', 'v_ld_max_ms', 'v_despegue_aire_ms', 't_carrera_s']) if (v.analisisVivo[k] != null && v.m[k] == null) v.m[k] = v.analisisVivo[k];
      v.sensores.nota = notaSensores(v.sensores) + ' ' + notaEventos(v.eventosModo, v.marcas); }
    await pendientes.guardar(v);
    await pendientes.guardarTlm(v.id, paquetes.map(lineaTLM).join('\n'));
    ws.difundirJSON({ tipo: 'vuelo_vivo', vuelo: { id: v.id, name: v.name, simulado: v.simulado, motivo, dudoso: v.dudoso || null } });
    ws.difundirJSON({ tipo: 'fase', fase: 'tierra' });
    ws.difundirJSON({ tipo: 'pendientes' });
    const aj = ajustesVer();
    // Las lanza el propio portátil: valen también en modo suscripción sin IA_COMPARTIDA.
    const ia = iaConfigurada() && !v.dudoso;
    if (ia && aj.autoVivo) await encolar('resumen_vivo', { vueloId: v.id });
    if (ia && aj.revVivo) await encolar('revision_vivo', { vueloId: v.id });
    if (ia && (aj.autoVivo || aj.revVivo)) procesarCola();
    return v;
  }

  // ---------------------------------------------------------------- simulación para todos
  let simulacion = new SimulacionEnVivo({ onLinea: () => {} });
  const estadoSim = () => simulacion.estado();
  /** @param {number} velocidad @param {{sensores?:object, fallo?:object, previo_s?:number}} [opc] sensores de la caja simulada y fallo en vuelo */
  function empezarSimulacion(velocidad, opc = {}) {
    if (simulacion.activa) throw fallo(409, 'Ya hay una simulación en marcha.');
    if (Date.now() - ultimaReal < 10000) throw fallo(409, 'Están llegando datos reales por USB: desenchufa la estación o espera a que termine el vuelo.');
    detector.reiniciar(); historial = []; grabador.modoSimulacion(true);
    sensores.reiniciar();
    simulacion = new SimulacionEnVivo({ velocidad, ...opc, onLinea: l => entrada(l, { sim: true }), onFin: () => terminarSimulacion(false) });
    simulacion.empezar();
    ws.difundirJSON({ tipo: 'simulacion', ...estadoSim() });
  }
  function terminarSimulacion(aMano) {
    if (aMano) { simulacion.parar(); detector.reiniciar(); } // a medio vuelo: no se guarda
    else detector.forzar('fin de la simulación');
    grabador.modoSimulacion(false); historial = [];
    ws.difundirJSON({ tipo: 'simulacion', ...estadoSim() });
  }

  ws.alConectar = enviar => {
    enviar(JSON.stringify({ tipo: 'hola', version: VERSION, serie: estadoSerie(), cola: resumenCola(), simulacion: estadoSim(), fase: detector.fase, ubicacion, refs: refsArchivo.datos, marcas: marcas.slice(-100), eventosModo: ajustesVer().eventosModo }));
    for (const l of historial) enviar(l);
  };

  // ---------------------------------------------------------------- cola de IA
  const resumenCola = () => colaArchivo.datos.slice(-30).map(({ contexto, ...t }) => t);
  const avisarCola = () => ws.difundirJSON({ tipo: 'cola', cola: resumenCola() });
  const guardarCola = () => colaArchivo.guardar().catch(() => {});
  const rutaCtx = id => join(rutas.datos, `ctx_${id}.json`);

  async function encolar(tipo, datos) {
    const t = { id: 't' + Date.now().toString(36) + randomBytes(2).toString('hex'), tipo, estado: 'pendiente', creado: ahora().toISOString(), ...datos };
    if (t.contexto) { await writeFile(rutaCtx(t.id), JSON.stringify(t.contexto)); delete t.contexto; t.conContexto = true; }
    colaArchivo.datos.push(t);
    const viva = x => x.estado === 'pendiente' || x.estado === 'espera_confirmacion';
    if (colaArchivo.datos.length > 200) colaArchivo.datos = colaArchivo.datos.filter(viva).concat(colaArchivo.datos.filter(x => !viva(x)).slice(-100));
    await guardarCola();
    if (tipo.startsWith('revision')) { /* nada que marcar */ }
    else if (t.vueloId && tipo === 'resumen_vivo') await ponerResumenVivo(t.vueloId, { ia: { estado: 'pendiente', trabajo: t.id, tipo } });
    else if (t.vueloId) { await almacen.actualizar(t.vueloId, { ia: { estado: 'pendiente', trabajo: t.id, tipo } }); ws.difundirJSON({ tipo: 'vuelos' }); }
    avisarCola();
    return t;
  }

  /** Marcas de la revisión: { «fuente:clave:huella»: {estado, cuando, quien} }. null quita la marca. Máx. 200. */
  function limpiarMarcas(nuevas, previas) {
    if (!nuevas || typeof nuevas !== 'object' || Array.isArray(nuevas)) throw fallo(400, 'marcas: hace falta un objeto');
    const out = previas && typeof previas === 'object' && !Array.isArray(previas) ? { ...previas } : {};
    for (const [k, x] of Object.entries(nuevas)) {
      if (!/^(reglas|ia):[A-Za-z0-9_]{1,40}:[0-9a-z]{1,12}$/.test(k)) throw fallo(400, 'marca no válida');
      if (x === null) { delete out[k]; continue; }
      if (!x || !['revisado', 'ignorado'].includes(x.estado)) throw fallo(400, 'estado: «revisado» o «ignorado»');
      const c = typeof x.cuando === 'string' && !Number.isNaN(Date.parse(x.cuando)) ? new Date(x.cuando) : ahora();
      out[k] = { estado: x.estado, cuando: c.toISOString(), quien: String(x.quien || '').slice(0, 60) };
    }
    if (Object.keys(out).length > 200) throw fallo(400, 'Demasiadas marcas');
    return out;
  }

  /** Al sustituir un resumen o una revisión, el anterior se guarda en «historialIA». */
  function conHistorial(prev, cambios) {
    const h = Array.isArray(prev?.historialIA) ? prev.historialIA.slice(-19) : [];
    if (cambios.summary && prev?.summary && prev.summary !== cambios.summary) h.push({ fecha: prev.ia?.fecha || prev.savedAt, tipo: 'resumen', texto: prev.summary });
    if (cambios.revisionIA && prev?.revisionIA) h.push({ fecha: prev.revisionIA.fecha, tipo: 'revision', items: prev.revisionIA.items });
    return h.length ? { ...cambios, historialIA: h } : cambios;
  }
  /** El resumen (o la revisión) del vivo va al pendiente o, si ya se juntó con su SD, a la parte «vivo» del vuelo guardado. */
  async function ponerResumenVivo(id, cambios) {
    const pe = await pendientes.leer(id);
    if (pe) { await pendientes.actualizar(id, conHistorial(pe, cambios)); ws.difundirJSON({ tipo: 'pendientes' }); return; }
    const sv = await almacen.leer(id);
    if (sv && sv.origen === 'vivo') { await almacen.actualizar(id, conHistorial(sv, cambios)); ws.difundirJSON({ tipo: 'vuelos' }); return; }
    for (const v of await almacen.listar()) if (v.vivo && v.vivo.pendienteId === id) { await almacen.actualizar(v.id, { vivo: { ...v.vivo, ...conHistorial(v.vivo, cambios) } }); ws.difundirJSON({ tipo: 'vuelos' }); return; }
  }
  /** Busca un vuelo guardado o pendiente. */
  const leerVuelo = async id => (await almacen.leer(id)) || (await pendientes.leer(id));

  let procesando = false;
  async function procesarCola() {
    if (procesando || !iaConfigurada() || planAgotado()) return;
    if (!colaArchivo.datos.some(t => t.estado === 'pendiente')) return;
    procesando = true;
    try {
      for (const t of colaArchivo.datos) {
        if (t.estado !== 'pendiente') continue;
        if ((await modoIA()) !== 'claude') break;
        if (consumo.quedan() <= 0) break;
        t.estado = 'procesando'; avisarCola();
        try {
          const contexto = t.conContexto ? JSON.parse(await leer(rutaCtx(t.id), 'utf8')) : null;
          const r = await ejecutarIA({ modo: 'claude', tipo: t.tipo, contexto, ids: t.ids, marca: t.marca, vueloId: t.vueloId, vivoId: t.vivoId, modelo: t.modelo, esfuerzo: t.esfuerzo });
          Object.assign(t, { estado: 'listo', texto: r.texto, modelo: r.modelo, terminado: ahora().toISOString() });
          if (t.tipo === 'resumen' && t.vueloId) {
            const pv = await almacen.leer(t.vueloId);
            await almacen.actualizar(t.vueloId, conHistorial(pv, { summary: r.texto, ia: { estado: 'listo', fecha: t.terminado, modelo: r.modelo } }));
            ws.difundirJSON({ tipo: 'vuelos' });
          }
          if (t.tipo === 'resumen_vivo' && t.vueloId) await ponerResumenVivo(t.vueloId, { summary: r.texto, ia: { estado: 'listo', fecha: t.terminado, modelo: r.modelo } });
          if (t.tipo === 'revision_vivo' && t.vueloId) await ponerResumenVivo(t.vueloId, { revisionIA: { items: r.items, fecha: t.terminado, modelo: r.modelo, aviso: r.aviso } });
          if (t.tipo === 'revision_sd' && t.vueloId) { const pv = await almacen.leer(t.vueloId); if (pv) { await almacen.actualizar(t.vueloId, conHistorial(pv, { revisionIA: { items: r.items, fecha: t.terminado, modelo: r.modelo, aviso: r.aviso } })); ws.difundirJSON({ tipo: 'vuelos' }); } }
          if (t.conContexto) await unlink(rutaCtx(t.id)).catch(() => {});
        } catch (e) {
          const deRed = esPasajero(e);
          if (deRed) { t.estado = 'pendiente'; red.cuando = 0; break; }
          // Plan agotado: se reintenta a la hora (o cuando diga Claude), sin bucles.
          if (e?.codigo === 'limite_plan') { t.estado = 'pendiente'; t.aviso = MENSAJES.limite_plan; bloquearPlan(e.hasta); break; }
          // Sin sesión: se queda en cola hasta que se conecte la cuenta.
          if (SIN_CUENTA.includes(e?.codigo) || e?.codigo === 'sin_sdk') { t.estado = 'pendiente'; t.aviso = e.message; cuenta = { ...cuenta, estado: e.codigo === 'sin_sdk' ? 'sin_cli' : e.codigo, cuando: Date.now() }; break; }
          Object.assign(t, { estado: 'error', error: String(e?.message || e).slice(0, 300) });
          if (t.vueloId && t.tipo.startsWith('revision')) { /* una revisión fallida no marca el vuelo */ }
          else if (t.vueloId && t.tipo === 'resumen_vivo') await ponerResumenVivo(t.vueloId, { ia: { estado: 'error', error: t.error } }).catch(() => {});
          else if (t.vueloId) await almacen.actualizar(t.vueloId, { ia: { estado: 'error', error: t.error } }).catch(() => {});
        } finally { await guardarCola(); avisarCola(); }
      }
    } finally { procesando = false; }
  }
  const relojCola = setInterval(() => { internet().then(() => procesarCola()); }, o.intervaloColaMs ?? 20000);
  relojCola.unref?.();

  /**
   * Ejecuta una petición de IA (resumen, chat o comparación).
   * @returns {Promise<{texto:string, uso:object, modelo:string, ia:string}>}
   */
  async function ejecutarIA({ modo, tipo, contexto, ids, vuelos, mensajes, marca, vueloId, vivoId, onTexto, onHerramienta, extraTlm = null, adjuntosChat = null, modelo: pedido = null, esfuerzo = null }) {
    const cli = await cliente(modo);
    const modelo = modeloPedido(pedido, modo);
    let msgs;
    if (tipo === 'resumen') msgs = [{ role: 'user', content: `Vuelo cargado: «${contexto?.nombre || 'vuelo'}»${contexto?.avion ? ` (avión ${contexto.avion.id} «${contexto.avion.nombre}»)` : ''}${vueloId ? `; está guardado con id ${vueloId}: lee su contexto y sus adjuntos con get_vuelo y listar_adjuntos` : ''}.\n\n${pedirResumen(marca || contexto?.parametros?.marca_m)}${vivoId ? pedirSdVivo(vivoId) : ''}` }];
    else if (tipo === 'resumen_vivo') {
      const v = (vuelos || []).find(x => x.id === vueloId) || await leerVuelo(vueloId); if (!v) throw fallo(404, 'Ya no existe ese vuelo en vivo');
      msgs = [{ role: 'user', content: pedirResumenVivo(v) + (v.enCurso ? ' OJO: el avión sigue en el aire; los valores todavía pueden cambiar, dilo al principio.' : '') + (v.referencias?.nota ? ' ' + v.referencias.nota : '') + (v.sensores?.nota ? ' ' + v.sensores.nota : '') }];
    } else if (tipo === 'revision_vivo') {
      const v = (vuelos || []).find(x => x.id === vueloId) || await leerVuelo(vueloId); if (!v) throw fallo(404, 'Ya no existe ese vuelo en vivo');
      msgs = [{ role: 'user', content: pedirRevision('vivo', CLAVES_VIVO, v.id) + (v.avionId ? ` El avión es ${v.avionId}.` : '') + (v.referencias?.nota ? ' ' + v.referencias.nota : '') + (v.sensores?.nota ? ' ' + v.sensores.nota : '') }];
    } else if (tipo === 'revision_sd') {
      msgs = [{ role: 'user', content: `Vuelo cargado: «${contexto?.nombre || 'vuelo'}»${contexto?.avion ? ` (avión ${contexto.avion.id})` : ''}${vueloId ? `; guardado con id ${vueloId}` : ''}${vivoId ? `; emparejado con el vuelo en vivo ${vivoId}` : ''}.\n\n${pedirRevision('sd', CLAVES_SD)}` }];
    } else if (tipo === 'comparar') {
      const lista = [];
      for (const id of ids || []) { const v = (vuelos || []).find(x => x.id === id) || await leerVuelo(id); if (v) lista.push(v); }
      if (lista.length < 2) throw fallo(400, 'Hacen falta al menos 2 vuelos que existan.');
      msgs = [{ role: 'user', content: pedirComparacion(lista) }];
    } else {
      const adj = adjuntosChat && adjuntosChat.size ? `\n\nEl usuario ha adjuntado a esta conversación estos archivos (ábrelos con get_adjunto_chat antes de contestar sobre ellos; cita el archivo de donde sale cada dato):\n${[...adjuntosChat].map(([n, d]) => `- ${JSON.stringify(infoAdjunto(n, d))}`).join('\n')}` : '';
      msgs = mensajes.map((m, i) => (i === 0 ? { ...m, content: `${NOTA_CHAT}${contexto ? ` Vuelo cargado en la web: «${contexto.nombre}».` : ' Ahora mismo no hay ningún vuelo de la SD cargado en la web.'}${adj}\n\n${m.content}` } : m));
    }
    await consumo.apuntarPeticion();
    const ejecutar = crearEjecutor({ contexto, almacen, pendientes, aviones, motores, baterias, conocimiento, leerStlAvion: id => readFile(rutaStl(id)), extraVuelos: vuelos, extraTlm, adjuntosChat });
    // Modo suscripción: el Agent SDK hace el bucle de herramientas. Modo API: lo hacemos nosotros.
    const r = cli.conversar
      ? await cli.conversar({ modelo, esfuerzo, mensajes: msgs, herramientas: DEFINICIONES, ejecutar, onTexto, onHerramienta, maxVueltas: 10 })
      : await conversar({ cliente: cli, modelo, mensajes: msgs, herramientas: DEFINICIONES, ejecutar, onTexto, onHerramienta, esperaBaseMs: o.esperaBaseIAms, extraTlm });
    await consumo.apuntarTokens(modelo, r.uso, tipo);
    if (r.limite) ponerLimitePlan(r.limite);
    ws.difundirJSON({ tipo: 'consumo', consumo: consumoPublico() });
    if (tipo.startsWith('revision')) {
      const rv = leerRevision(r.texto, tipo === 'revision_vivo' ? CLAVES_VIVO : CLAVES_SD);
      // Los sensores que no estaban instalados no son un fallo: se quitan los avisos que solo dicen eso.
      const sensRev = tipo === 'revision_vivo' ? ((vuelos || []).find(x => x.id === vueloId) || await leerVuelo(vueloId))?.sensores : contexto?.sensores;
      rv.items = filtrarRevisionSensores(rv.items, sensRev).items;
      return { ...r, modelo, ia: modo, items: rv.items, aviso: !rv.valido ? 'La IA no devolvió una revisión con el formato esperado: se ha ignorado.' : rv.descartados ? `Se han descartado ${rv.descartados} avisos con formato incorrecto.` : '' };
    }
    return { ...r, modelo, esfuerzo, ia: modo };
  }

  // ---------------------------------------------------------------- utilidades HTTP
  function cabecerasCors(req) {
    const origen = req.headers.origin;
    if (!origen || !origenPermitido(origen)) return {};
    return {
      'access-control-allow-origin': origen, vary: 'Origin',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'content-type, x-ucaair-pin',
      'access-control-allow-private-network': 'true',
      'access-control-max-age': '600',
    };
  }
  function json(req, res, status, obj) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cabecerasCors(req) });
    res.end(JSON.stringify(obj));
  }
  function leerCuerpo(req, max) {
    return new Promise((ok, mal) => {
      const largo = +req.headers['content-length'] || 0;
      if (largo > max) { mal(fallo(413, `Demasiado grande (máximo ${Math.round(max / MB)} MB).`)); req.resume(); return; }
      const trozos = []; let n = 0, roto = false;
      req.on('data', d => { if (roto) return; n += d.length; if (n > max) { roto = true; mal(fallo(413, `Demasiado grande (máximo ${Math.round(max / MB)} MB).`)); return; } trozos.push(d); });
      req.on('end', () => { if (!roto) ok(Buffer.concat(trozos).toString('utf8')); });
      req.on('error', mal);
    });
  }
  function leerBinario(req, max) {
    return new Promise((ok, mal) => {
      const trozos = []; let n = 0, roto = false;
      if ((+req.headers['content-length'] || 0) > max) { mal(fallo(413, `Demasiado grande (máximo ${Math.round(max / MB)} MB).`)); req.resume(); return; }
      req.on('data', d => { if (roto) return; n += d.length; if (n > max) { roto = true; mal(fallo(413, `Demasiado grande (máximo ${Math.round(max / MB)} MB).`)); return; } trozos.push(d); });
      req.on('end', () => { if (!roto) ok(Buffer.concat(trozos)); });
      req.on('error', mal);
    });
  }
  async function leerJSON(req, max = LIMITES.json) {
    const t = await leerCuerpo(req, max);
    try { return t ? JSON.parse(t) : {}; } catch { throw fallo(400, 'JSON mal formado'); }
  }
  const esAdmin = req => esLocal(ipDe(req));
  function pedirPin(req) {
    if (!config.pin || esAdmin(req)) return;
    if (String(req.headers['x-ucaair-pin'] || '') !== config.pin) throw fallo(401, 'Hace falta el PIN del equipo.', { codigo: 'pin' });
  }
  /** Referencias: desde el propio portátil o, si hay PIN del equipo, con el PIN. */
  function pinRefs(req) {
    if (esAdmin(req)) return;
    if (!config.pin) throw fallo(403, 'Las referencias solo se fijan desde el portátil (o pon PIN_IA en ajustes para fijarlas con el PIN).', { codigo: 'refs' });
    if (String(req.headers['x-ucaair-pin'] || '') !== config.pin) throw fallo(401, 'Hace falta el PIN del equipo.', { codigo: 'pin' });
  }
  function soloAdmin(req) { if (!esAdmin(req)) throw fallo(403, 'Solo desde el propio portátil.'); }
  function controlIA(req) {
    pedirPin(req);
    // Modo suscripción: la cuenta es personal; por defecto solo se usa desde el propio portátil.
    if (suscripcion && !config.iaCompartida && !esAdmin(req)) throw fallo(403, MSG_PERSONAL, { codigo: 'ia_personal' });
    if (!limite.permitir(ipDe(req))) throw fallo(429, 'Demasiadas peticiones a la IA: espera un minuto.');
    if (consumo.quedan() <= 0) throw fallo(429, 'Se ha llegado al tope diario de peticiones de IA (IA_TOPE_DIARIO en .env).');
  }
  function urlsInvitacion() {
    return direccionesLocales().map(d => ({ ...d, url: `http://${d.ip}:${config.puerto}` }));
  }

  /** Abre una respuesta SSE y devuelve la función para mandar eventos. */
  function abrirSSE(req, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', ...cabecerasCors(req) });
    res.flushHeaders?.();
    return (evento, datos) => { if (!res.writableEnded) res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`); };
  }

  /** Atiende /api/ia/{resumen,chat,comparar}. */
  async function rutaIA(req, res, tipo) {
    controlIA(req);
    const b = await leerJSON(req, tipo === 'chat' ? LIMITES.csv : LIMITES.contexto);
    const contexto = b.contexto && typeof b.contexto === 'object' ? b.contexto : null;
    if (tipo === 'resumen' && !contexto) throw fallo(400, 'Falta el contexto del vuelo.');
    const adjuntosChat = tipo === 'chat' ? leerAdjuntosChat(b.adjuntos) : new Map();
    const pref = { modelo: MODELOS_IA.includes(b.modelo) ? b.modelo : null, esfuerzo: ESFUERZOS_IA.includes(b.esfuerzo) ? b.esfuerzo : null };
    if (b.vivoId != null && !idValido(b.vivoId)) throw fallo(400, 'id no válido');
    const vivoId = b.vivoId || null;
    if (tipo === 'chat' && (!Array.isArray(b.mensajes) || !b.mensajes.length)) throw fallo(400, 'Faltan los mensajes.');
    const ids = Array.isArray(b.ids) ? b.ids.filter(idValido).slice(0, 8) : [];
    if (tipo === 'comparar' && ids.length < 2) throw fallo(400, 'Elige al menos 2 vuelos.');
    const vuelos = Array.isArray(b.vuelos) ? b.vuelos.filter(v => v && idValido(v.id)).slice(0, 8) : [];
    if (b.vueloId != null && !idValido(b.vueloId)) throw fallo(400, 'id no válido');
    const mensajes = tipo === 'chat' ? b.mensajes.slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 8000) })) : null;
    if (mensajes && mensajes[mensajes.length - 1].role !== 'user') throw fallo(400, 'El último mensaje debe ser del usuario.');

    const modo = await modoIA();
    if (modo === 'ninguna') {
      const sin = (await motivoSinIA()) || { codigo: 'sin_internet', encolable: true, mensaje: 'Sin internet.' };
      if (!sin.encolable) throw fallo(503, sin.mensaje, { codigo: sin.codigo });
      if (tipo === 'chat') throw fallo(503, sin.codigo === 'limite_plan' ? sin.mensaje + ' El chat no se puede dejar en cola.' : 'Sin internet: el chat necesita conexión. «Resumir» y «Comparar» sí se pueden dejar en cola.', { codigo: sin.codigo });
      if (tipo === 'resumen' && !b.vueloId) throw fallo(409, 'Guarda el vuelo para dejar el resumen en cola.', { codigo: 'guardar_primero' });
      const t = await encolar(tipo, { vueloId: b.vueloId || null, vivoId, ids, contexto, marca: b.marca, nombres: vuelos.map(v => v.name), ...pref });
      return json(req, res, 202, { pendiente: true, motivo: sin.codigo, mensaje: sin.mensaje, trabajo: { ...t, contexto: undefined } });
    }

    const enviar = abrirSSE(req, res);
    let cerrado = false; res.on('close', () => { cerrado = true; });
    enviar('inicio', { ia: modo, modelo: modeloPedido(pref.modelo, modo), esfuerzo: pref.esfuerzo });
    try {
      const r = await ejecutarIA({ modo, tipo, contexto, ids, vuelos, mensajes, marca: b.marca, vivoId, vueloId: b.vueloId || null, adjuntosChat, ...pref,
        onTexto: t => { if (!cerrado) enviar('texto', { t }); },
        onHerramienta: n => { if (!cerrado) enviar('herramienta', { nombre: n }); } });
      const prevV = tipo === 'resumen' && b.vueloId ? await almacen.leer(b.vueloId) : null;
      if (prevV) {
        await almacen.actualizar(b.vueloId, conHistorial(prevV, { summary: r.texto, ia: { estado: 'listo', fecha: ahora().toISOString(), modelo: r.modelo } }));
        ws.difundirJSON({ tipo: 'vuelos' });
      }
      enviar('fin', { texto: r.texto, uso: r.uso, modelo: r.modelo, esfuerzo: r.esfuerzo || null, ia: r.ia, vueltas: r.vueltas });
    } catch (e) {
      // Si falla por la red o por saturación, el resumen o la comparación se dejan en cola y se hacen solos después.
      let enCola = false;
      const agotado = e?.codigo === 'limite_plan'; if (agotado) bloquearPlan(e.hasta);
      if (!cerrado && (esPasajero(e) || agotado) && (tipo === 'comparar' || (tipo === 'resumen' && b.vueloId && await almacen.leer(b.vueloId)))) {
        try { await encolar(tipo, { vueloId: b.vueloId || null, vivoId, ids, contexto, marca: b.marca, nombres: vuelos.map(v => v.name), ...pref }); enCola = true; if (!agotado) red.cuando = 0; } catch { /* */ }
      }
      enviar('error', { mensaje: agotado ? MENSAJES.limite_plan + (enCola ? ' Queda en «Cola de la IA».' : '') : enCola ? 'Claude no ha respondido (conexión o servidores saturados). Lo he dejado en «Cola de la IA»: se hará solo en cuanto se pueda.' : mensajeError(e), enCola, codigo: e?.codigo || null });
    }
    res.end();
  }

  /** Revisión de valores de un vuelo de la SD (al cargarla o a mano). Respuesta JSON validada con el esquema. */
  async function rutaRevision(req, res) {
    controlIA(req);
    const b = await leerJSON(req, LIMITES.contexto);
    const contexto = b.contexto && typeof b.contexto === 'object' ? b.contexto : null;
    if (!contexto) throw fallo(400, 'Falta el contexto del vuelo.');
    for (const k of ['vueloId', 'vivoId']) if (b[k] != null && !idValido(b[k])) throw fallo(400, 'id no válido');
    const guardado = b.vueloId ? await almacen.leer(b.vueloId) : null;
    if ((await modoIA()) === 'ninguna') {
      const sin = (await motivoSinIA()) || { codigo: 'sin_internet', encolable: true, mensaje: 'Sin internet.' };
      if (!sin.encolable) throw fallo(503, sin.mensaje, { codigo: sin.codigo });
      if (!guardado) throw fallo(409, 'Sin internet: guarda el vuelo para dejar la revisión en cola.', { codigo: 'guardar_primero' });
      const t = await encolar('revision_sd', { vueloId: b.vueloId, vivoId: b.vivoId || null, contexto });
      return json(req, res, 202, { pendiente: true, motivo: sin.codigo, mensaje: sin.mensaje, trabajo: { ...t, contexto: undefined } });
    }
    try {
      const r = await ejecutarIA({ modo: 'claude', tipo: 'revision_sd', contexto, vueloId: b.vueloId || null, vivoId: b.vivoId || null });
      const rev = { items: r.items, fecha: ahora().toISOString(), modelo: r.modelo, aviso: r.aviso };
      if (guardado) { await almacen.actualizar(b.vueloId, conHistorial(guardado, { revisionIA: rev })); ws.difundirJSON({ tipo: 'vuelos' }); }
      return json(req, res, 200, rev);
    } catch (e) {
      if (e?.codigo === 'limite_plan') bloquearPlan(e.hasta);
      if ((esPasajero(e) || e?.codigo === 'limite_plan') && guardado) { const t = await encolar('revision_sd', { vueloId: b.vueloId, vivoId: b.vivoId || null, contexto }); if (e?.codigo !== 'limite_plan') red.cuando = 0; return json(req, res, 202, { pendiente: true, motivo: e?.codigo || 'sin_internet', mensaje: e?.codigo === 'limite_plan' ? MENSAJES.limite_plan : '', trabajo: { ...t, contexto: undefined } }); }
      if (e?.codigo) throw fallo(e.codigo === 'limite_plan' ? 429 : 503, e.message, { codigo: e.codigo });
      throw fallo(e.status === 401 ? 502 : e.status || 502, mensajeError(e));
    }
  }

  /** «Forzar análisis con IA»: resumen y revisión de un vuelo en vivo terminado, o de lo que está volando ahora. */
  async function rutaForzar(req, res) {
    controlIA(req);
    const b = await leerJSON(req);
    if (b.objetivo === 'pendiente') {
      if (!idValido(b.id)) throw fallo(400, 'id no válido');
      if (!(await pendientes.leer(b.id)) && !(await almacen.leer(b.id))) throw fallo(404, 'No existe ese vuelo en vivo');
      const t1 = await encolar('resumen_vivo', { vueloId: b.id, forzado: true }), t2 = await encolar('revision_vivo', { vueloId: b.id, forzado: true });
      const enCola = (await modoIA()) === 'ninguna'; procesarCola();
      const sin = enCola ? await motivoSinIA() : null;
      return json(req, res, 202, { pendiente: true, enCola, motivo: sin?.codigo || null, mensaje: sin?.mensaje || '', trabajos: [t1.id, t2.id] });
    }
    if (b.objetivo !== 'vivo') throw fallo(400, 'objetivo: «pendiente» o «vivo»');
    const P = detector.fase === 'aire' ? detector.paquetes.slice() : historial.map(parsearTLM).filter(Boolean);
    if (P.length < 6) throw fallo(409, 'Todavía no hay datos en vivo suficientes para analizar.');
    if ((await modoIA()) === 'ninguna') {
      const sin = await motivoSinIA();
      if (sin && sin.codigo !== 'sin_internet') throw fallo(503, sin.mensaje, { codigo: sin.codigo });
      throw fallo(503, 'Sin internet no se puede analizar en directo. Al aterrizar se hará solo, en cuanto haya conexión.', { codigo: 'sin_internet' });
    }
    const rec = { id: 'en_curso', name: 'Vuelo en curso', origen: 'vivo', enCurso: detector.fase === 'aire', simulado: simulacion.activa, avionId: ajustes.datos.avionActual || null, inicio: ahora().toISOString(), m: resultadosVivo(P, detector.alt0 ?? 0) };
    const extraTlm = { en_curso: P.map(lineaTLM).join('\n') };
    const enviar = abrirSSE(req, res);
    let cerrado = false; res.on('close', () => { cerrado = true; });
    enviar('inicio', { ia: 'claude', modelo: modeloDe(), enCurso: rec.enCurso });
    try {
      const r = await ejecutarIA({ modo: 'claude', tipo: 'resumen_vivo', vueloId: rec.id, vuelos: [rec], extraTlm, onTexto: t => { if (!cerrado) enviar('texto', { t }); }, onHerramienta: n => { if (!cerrado) enviar('herramienta', { nombre: n }); } });
      const rv = await ejecutarIA({ modo: 'claude', tipo: 'revision_vivo', vueloId: rec.id, vuelos: [rec], extraTlm });
      enviar('revision', { items: rv.items, aviso: rv.aviso });
      enviar('fin', { texto: r.texto, modelo: r.modelo, resultados: rec.m, enCurso: rec.enCurso });
    } catch (e) { if (e?.codigo === 'limite_plan') bloquearPlan(e.hasta); enviar('error', { mensaje: mensajeError(e), codigo: e?.codigo || null }); }
    res.end();
  }

  function mensajeError(e) {
    const m = String(e?.message || e || 'error');
    if (e?.codigo && MENSAJES[e.codigo]) return MENSAJES[e.codigo];
    if (e?.status === 401 || /authentication|api[_ -]?key/i.test(m)) return 'La clave de API no es válida. Revisa ANTHROPIC_API_KEY en asistente/.env.';
    if (e?.status === 429) return 'Anthropic pide esperar (límite de uso). Prueba en un minuto.';
    if (e?.status === 529 || /overloaded/i.test(m)) return 'Los servidores de Claude están saturados ahora mismo. Prueba en un par de minutos.';
    if (esPasajero(e)) return 'No hay conexión estable con Claude. Comprueba que el portátil tiene internet (datos del móvil) y vuelve a probar.';
    if (/credit|billing|balance/i.test(m)) return 'La cuenta de Anthropic no tiene saldo o ha llegado al límite de gasto.';
    return m.slice(0, 300);
  }

  // ---------------------------------------------------------------- rutas
  async function atender(req, res) {
    const url = new URL(req.url || '/', 'http://x');
    const p = url.pathname, m = req.method || 'GET';
    if (m === 'OPTIONS') {
      const c = cabecerasCors(req);
      res.writeHead(Object.keys(c).length ? 204 : 403, c); res.end(); return;
    }
    // Una web de fuera (origen no permitido) no puede escribir nada.
    if (req.headers.origin && !origenPermitido(req.headers.origin) && m !== 'GET') throw fallo(403, 'Origen no permitido');

    if (m === 'GET' && (p === '/' || p === '/index.html')) {
      let html;
      try { html = await readFile(rutas.web); } catch { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Falta la web: ejecuta «python web/build.py» en la carpeta del proyecto.'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); res.end(html); return;
    }
    if (p === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (!p.startsWith('/api/')) throw fallo(404, 'No encontrado');

    const partes = p.split('/').slice(2).map(x => { try { return decodeURIComponent(x); } catch { throw fallo(400, 'Dirección mal formada'); } }); // ['vuelos', id, 'csv']
    const [r0, r1, r2] = partes;

    if (r0 === 'estado' && m === 'GET') {
      const modo = await modoIA();
      return json(req, res, 200, {
        ok: true, version: VERSION, internet: red.valor, ia: modo, modelo: iaConfigurada() ? modeloDe() : null,
        clave: iaConfigurada(), claveValida: suscripcion ? null : o.estadoClave?.() ?? null, pin: !!config.pin, admin: esAdmin(req),
        // Modo de la IA: «suscripcion» (plan de Claude de la cuenta conectada) o «api» (clave).
        iaModo: config.iaModo, cuenta: suscripcion ? { estado: cuenta.estado, plan: cuenta.plan, ...(esAdmin(req) ? { correo: cuenta.correo } : {}) } : null,
        iaPermitida: !suscripcion || config.iaCompartida || esAdmin(req), iaCompartida: suscripcion ? config.iaCompartida : true,
        planAgotadoHasta: planAgotado() ? new Date(bloqueoPlanHasta).toISOString() : null,
        cola: colaArchivo.datos.filter(t => t.estado === 'pendiente' || t.estado === 'procesando').length,
        serie: estadoSerie(), clientes: ws.clientes.size,
        invitar: urlsInvitacion().map(d => d.url),
        simulacion: estadoSim(), fase: detector.fase, avionActual: ajustes.datos.avionActual || null, autoVivo: ajustes.datos.autoVivo !== false,
        mapa: { url: config.mapaProxy ? null : fuenteMapa.url, proxy: config.mapaProxy, atribucion: fuenteMapa.atribucion, zmax: fuenteMapa.zmax },
        ubicacion, sd: sdEstado, viento: vientoVivo, vientoBrujula: vientoBrujulaVivo, pendientes: (await pendientes.listar()).length,
        adjuntoMaxMB: config.adjuntoMaxMB, ajustes: ajustesVer(), ...(esAdmin(req) ? { carpetaDatos: join(rutas.vuelos, '..') } : {}),
      });
    }
    if (r0 === 'invitar' && m === 'GET') {
      const urls = urlsInvitacion();
      const principal = urls[0]?.url || `http://localhost:${config.puerto}`;
      return json(req, res, 200, { url: principal, urls, qr: qrFilas(generarQR(principal, 'M')) });
    }
    if (r0 === 'pin' && m === 'POST') { pedirPin(req); return json(req, res, 200, { ok: true }); }
    // ---- cuenta de Claude del portátil: cerrar sesión y entrar con otra (solo desde el propio portátil)
    if (r0 === 'cuenta' && m === 'POST' && (r1 === 'cerrar' || r1 === 'conectar')) {
      soloAdmin(req);
      if (!suscripcion) throw fallo(400, 'La IA no usa una cuenta de Claude (está en modo clave de API).');
      if (r1 === 'cerrar') {
        if (!o.cerrarSesionCuenta) throw fallo(501, 'No disponible.');
        const r = await o.cerrarSesionCuenta();
        await verCuenta(true); ws.difundirJSON({ tipo: 'estado' });
        return json(req, res, r.ok ? 200 : 500, { ...r, cuenta: { estado: cuenta.estado, plan: cuenta.plan } });
      }
      if (!o.abrirInicioSesion) throw fallo(501, 'No disponible.');
      const r = o.abrirInicioSesion();
      // Mientras se inicia sesión en la otra ventana, se mira la cuenta cada 10 s durante 5 min.
      if (r.ok) { let n = 0; const t = setInterval(async () => { n++; const antes = cuenta.correo + cuenta.estado; await verCuenta(true); if (cuenta.correo + cuenta.estado !== antes) ws.difundirJSON({ tipo: 'estado' }); if (n >= 30) clearInterval(t); }, 10000); t.unref?.(); }
      return json(req, res, r.ok ? 200 : 400, r);
    }
    // ---- uso de la IA (tokens) para la barra: lo ve todo el equipo, solo lectura
    if (r0 === 'consumo' && m === 'GET') return json(req, res, 200, consumoPublico());

    // ---- tarjeta SD del avión leída por la estación (importar solo desde el portátil)
    if (r0 === 'sd') {
      if (!r1 && m === 'GET') return json(req, res, 200, sdEstado);
      if (r1 === 'listar' && m === 'POST') { soloAdmin(req); return json(req, res, 200, await revisarSD()); }
      if (r1 === 'importar' && m === 'POST') {
        soloAdmin(req);
        const b = await leerJSON(req);
        const a = sdEstado.archivos.find(x => x.ruta === b.ruta);
        if (!a || !esVuelo(a.ruta)) throw fallo(404, 'Ese archivo no está en la lista de la tarjeta.');
        let ultimo = 0;
        const datos = await lectorSD.descargar(a.ruta, (h, t) => { const pct = Math.floor((h / t) * 100); if (pct >= ultimo + 5 || h === t) { ultimo = pct; ws.difundirJSON({ tipo: 'sd_progreso', ruta: a.ruta, hechos: h, total: t }); } })
          .catch(e => { throw fallo(e.status || 502, e.message); });
        await writeFile(join(dirSD, a.id + '.csv'), datos);
        sdImportados.datos.huellas[huella(a)] = { ruta: a.ruta, id: a.id, importado: ahora().toISOString(), bytes: datos.length };
        await sdImportados.guardar();
        sdEstado = { ...sdEstado, archivos: sdEstado.archivos.map(x => (x.ruta === a.ruta ? { ...x, importado: true } : x)) };
        ws.difundirJSON({ tipo: 'sd', sd: sdEstado });
        return json(req, res, 200, { ok: true, id: a.id, ruta: a.ruta, fecha: a.fecha, bytes: datos.length });
      }
      if (r1 === 'archivo' && r2 && m === 'GET') {
        if (!/^VUELO_\d{3}_[0-9a-f]{8}$/i.test(r2)) throw fallo(400, 'id no válido');
        let d; try { d = await readFile(join(dirSD, r2 + '.csv')); } catch { throw fallo(404, 'No está importado'); }
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', ...cabecerasCors(req) }); res.end(d); return;
      }
      throw fallo(404, 'No encontrado');
    }

    // ---- meteorología del momento (Open-Meteo, solo con internet; no se guarda nada en disco)
    if (r0 === 'meteo' && m === 'GET') {
      const lat = +url.searchParams.get('lat'), lon = +url.searchParams.get('lon'), t = url.searchParams.get('t') || ahora().toISOString();
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Number.isNaN(Date.parse(t))) throw fallo(400, 'lat, lon y t');
      const r = await meteoDe({ lat, lon }, t);
      return json(req, res, 200, r || { sinDatos: true });
    }

    // ---- ajustes del portátil (compartidos por todos)
    if (r0 === 'ajustes') {
      if (m === 'GET') return json(req, res, 200, ajustesVer());
      if (m !== 'PUT') throw fallo(405, 'Método no permitido');
      pedirPin(req);
      const b = await leerJSON(req);
      for (const k of ['autoVivo', 'revVivo', 'autoSD', 'revSD']) if (k in b) { if (typeof b[k] !== 'boolean') throw fallo(400, k + ' debe ser sí o no'); ajustes.datos[k] = b[k]; }
      if ('umbral' in b) { if (!['errores', 'todo'].includes(b.umbral)) throw fallo(400, 'umbral: «errores» o «todo»'); ajustes.datos.umbral = b.umbral; }
      await ajustes.guardar(); ws.difundirJSON({ tipo: 'estado' });
      return json(req, res, 200, ajustesVer());
    }

    // ---- marcas de la revisión de valores: «revisado» o «ignorar» (se guardan en el vuelo)
    if ((r0 === 'vuelos' || r0 === 'pendientes') && r1 && r2 === 'marcas') {
      if (m !== 'PUT') throw fallo(405, 'Método no permitido');
      pedirPin(req);
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      const alm = r0 === 'vuelos' ? almacen : pendientes;
      const v = await alm.leer(r1); if (!v) throw fallo(404, 'No existe ese vuelo');
      const b = await leerJSON(req);
      const marcas = limpiarMarcas(b.marcas, v.revisionMarcas);
      await alm.actualizar(r1, { revisionMarcas: marcas });
      ws.difundirJSON({ tipo: r0 === 'vuelos' ? 'vuelos' : 'pendientes', id: r1 });
      return json(req, res, 200, { revisionMarcas: marcas });
    }

    // ---- contexto y adjuntos de un vuelo (guardado o esperando la SD)
    if ((r0 === 'vuelos' || r0 === 'pendientes') && r1 && (r2 === 'contexto' || r2 === 'adjuntos')) {
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      const alm = r0 === 'vuelos' ? almacen : pendientes;
      if (!(await alm.leer(r1))) throw fallo(404, 'No existe ese vuelo');
      const avisar = () => ws.difundirJSON({ tipo: r0 === 'vuelos' ? 'vuelos' : 'pendientes', id: r1 });
      if (r2 === 'contexto') {
        if (m === 'GET') return json(req, res, 200, (await alm.leer(r1)).contexto || {});
        if (m !== 'PUT') throw fallo(405, 'Método no permitido');
        pedirPin(req);
        const b = await leerJSON(req);
        const prev = await alm.leer(r1);
        const { contexto, cambios } = actualizarContexto(prev.contexto, b.contexto, b.autor, ahora());
        await alm.actualizar(r1, { contexto }); avisar();
        return json(req, res, 200, { contexto, cambios });
      }
      const [, , , nombre, extra] = partes;
      if (!nombre) { if (m === 'GET') return json(req, res, 200, await alm.listarAdjuntos(r1)); throw fallo(405, 'Método no permitido'); }
      if (!nombreAdjunto(nombre)) throw fallo(400, 'Nombre de archivo no válido o tipo no admitido (fotos, PDF, CATIA, STEP, STL, texto…)');
      if (extra === 'ia' && m === 'PUT') { pedirPin(req); await alm.guardarCopiaIA(r1, nombre, await leerBinario(req, 5 * MB)); return json(req, res, 200, { ok: true }); }
      if (extra) throw fallo(404, 'No encontrado');
      if (m === 'GET') {
        const a = await alm.leerAdjunto(r1, nombre); if (!a) throw fallo(404, 'No existe ese adjunto');
        const inline = tipoAdjunto(nombre) === 'imagen' || tipoAdjunto(nombre) === 'pdf';
        res.writeHead(200, { 'content-type': mimeDe(nombre), 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nombreAdjunto(nombre))}`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...cabecerasCors(req) });
        res.end(a.datos); return;
      }
      if (m === 'PUT') { pedirPin(req); const info = await alm.guardarAdjunto(r1, nombre, await leerBinario(req, config.adjuntoMaxMB * MB)); avisar(); return json(req, res, 200, info); }
      if (m === 'DELETE') { pedirPin(req); if (!(await alm.borrarAdjunto(r1, nombre))) throw fallo(404, 'No existe ese adjunto'); avisar(); return json(req, res, 200, { ok: true }); }
      throw fallo(405, 'Método no permitido');
    }

    if (r0 === 'vuelos') {
      if (!r1) {
        if (m === 'GET') return json(req, res, 200, await almacen.listar());
        throw fallo(405, 'Método no permitido');
      }
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      if (r2 === 'csv') {
        if (m === 'GET') {
          const t = await almacen.leerCsv(r1); if (t == null) throw fallo(404, 'Este vuelo no tiene CSV guardado');
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r1.replace(/[^A-Za-z0-9_.-]/g, '_')}.csv"`, ...cabecerasCors(req) });
          res.end(t); return;
        }
        if (m === 'PUT') {
          pedirPin(req);
          if (!(await almacen.leer(r1))) throw fallo(404, 'Guarda primero el vuelo');
          await almacen.guardarCsv(r1, await leerCuerpo(req, LIMITES.csv));
          ws.difundirJSON({ tipo: 'vuelos' });
          return json(req, res, 200, { ok: true });
        }
        throw fallo(405, 'Método no permitido');
      }
      if (r2 === 'carpeta.zip' && m === 'GET') {
        const v = await almacen.leer(r1); if (!v) throw fallo(404, 'No existe ese vuelo');
        const nz = String(v.carpeta).replace(/[\\/]/g, '_');   // «2026-11-28/vuelo1_12h44» → 2026-11-28_vuelo1_12h44.zip
        const z = await zipCarpeta(almacen._dir(r1), nz);
        res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${nz}.zip"`, ...cabecerasCors(req) }); res.end(z); return;
      }
      if (r2) throw fallo(404, 'No encontrado');
      if (m === 'GET') { const v = await almacen.leer(r1); if (!v) throw fallo(404, 'No existe ese vuelo'); return json(req, res, 200, v); }
      if (m === 'PUT') {
        pedirPin(req);
        const v = await leerJSON(req);
        if (v.id !== r1) throw fallo(400, 'El id del cuerpo no coincide con la URL');
        if (!v.m || typeof v.m !== 'object') throw fallo(400, 'Faltan los resultados del vuelo');
        const prev = await almacen.leer(r1);
        if (prev?.ia && !v.ia) v.ia = prev.ia; // no perder el estado de la cola
        if (prev?.summary && !v.summary) v.summary = prev.summary;
        // La revisión de la IA, su historial y las marcas («revisado» / «ignorar») no se pierden al volver a guardar.
        for (const k of ['revisionIA', 'historialIA', 'revisionMarcas']) if (prev?.[k] && v[k] === undefined) v[k] = prev[k];
        if (v.revisionMarcas !== undefined) v.revisionMarcas = limpiarMarcas(v.revisionMarcas, prev?.revisionMarcas);
        if (v.avionId != null && !idValido(v.avionId)) throw fallo(400, 'avionId no válido');
        // Fichas del avión, motor y batería de ese momento (si ya estaban y el avión es el mismo, se conservan)
        for (const k of ['avionFicha', 'motorFicha', 'bateriaFicha']) delete v[k];
        if (v.avionId) Object.assign(v, prev?.avionId === v.avionId && prev?.avionFicha ? { avionFicha: prev.avionFicha, motorFicha: prev.motorFicha ?? null, bateriaFicha: prev.bateriaFicha ?? null } : await fichasDe(v.avionId));
        // Meteorología del momento del vuelo (Open-Meteo) si no la tenía
        if (prev?.meteo) v.meteo = prev.meteo;
        else if (v.meteo && typeof v.meteo === 'object' && /Open-Meteo/.test(String(v.meteo.fuente))) { /* la trajo la web desde /api/meteo */ }
        else { delete v.meteo; const lg = v.lugar && typeof v.lugar === 'object' ? { lat: +v.lugar.lat, lon: +v.lugar.lon } : null; const mt = await meteoDe(lg, v.fechaVuelo || v.savedAt); if (mt) v.meteo = mt; }
        if (v.lugar && !(Number.isFinite(+v.lugar.lat) && Number.isFinite(+v.lugar.lon))) delete v.lugar;
        if (v.vivoId != null && !idValido(v.vivoId)) throw fallo(400, 'vivoId no válido');
        // SD + vivo = un solo vuelo: se copia el vivo (resultados, resumen y paquetes) y se borra el pendiente.
        let juntado = false;
        if (v.vivoId) {
          const pe = await pendientes.leer(v.vivoId);
          if (pe) {
            const { id: pid, m: mv, summary: sv, ia: iav, tieneCsv, tieneTlm, estado, carpeta, adjuntos, contexto: cx, ...resto } = pe;
            v.vivo = { pendienteId: pid, m: mv, summary: sv || '', ia: iav || null, ...resto };
            if (cx && !v.contexto && !prev?.contexto) v.contexto = cx; // las notas que se pusieron esperando la SD
            juntado = pe;
          } else if (!prev?.vivo) throw fallo(404, 'Ese vuelo en vivo ya no está pendiente');
        }
        if (prev?.vivo && !v.vivo) v.vivo = prev.vivo;
        // El contexto se edita con su propia ruta (con historial); aquí no se pisa.
        if (prev?.contexto) v.contexto = prev.contexto; else if (v.contexto && !juntado) v.contexto = actualizarContexto(null, v.contexto, 'importado', ahora()).contexto;
        const g = await almacen.guardar(v);
        if (juntado) {
          const tlm = await pendientes.leerTlm(juntado.id); if (tlm) await almacen.guardarTlm(r1, tlm);
          await almacen.traerAdjuntos(pendientes, juntado.id, r1);
          await pendientes.eliminar(juntado.id); ws.difundirJSON({ tipo: 'pendientes' });
        }
        if (v.avionId && ajustes.datos.avionActual !== v.avionId) { ajustes.datos.avionActual = v.avionId; await ajustes.guardar().catch(() => {}); }
        ws.difundirJSON({ tipo: 'vuelos' });
        return json(req, res, 200, g);
      }
      if (m === 'DELETE') {
        pedirPin(req);
        const ok = await almacen.borrar(r1);
        if (!ok) throw fallo(404, 'No existe ese vuelo');
        ws.difundirJSON({ tipo: 'vuelos' });
        return json(req, res, 200, { ok: true });
      }
      throw fallo(405, 'Método no permitido');
    }

    if (r0 === 'ia') {
      if (['resumen', 'chat', 'comparar'].includes(r1) && m === 'POST' && !r2) return rutaIA(req, res, r1);
      if (r1 === 'revision' && m === 'POST') return rutaRevision(req, res);
      if (r1 === 'forzar' && m === 'POST') return rutaForzar(req, res);
      if (r1 === 'cola' && m === 'GET') return json(req, res, 200, resumenCola());
      // Análisis automático pedido desde otro dispositivo en modo suscripción: espera a que lo confirme el portátil.
      if (r1 === 'solicitar' && m === 'POST') {
        pedirPin(req);
        const b = await leerJSON(req, LIMITES.contexto);
        if (!idValido(b.vueloId) || !(await almacen.leer(b.vueloId))) throw fallo(400, 'Guarda primero el vuelo.', { codigo: 'guardar_primero' });
        if (b.vivoId != null && !idValido(b.vivoId)) throw fallo(400, 'id no válido');
        const tipos = (Array.isArray(b.tipos) ? b.tipos : []).filter(x => x === 'resumen' || x === 'revision_sd');
        if (!tipos.length) throw fallo(400, 'tipos: «resumen» y/o «revision_sd»');
        if (!iaConfigurada()) { const sin = await motivoSinIA(); throw fallo(503, sin.mensaje, { codigo: sin.codigo }); }
        const directo = !suscripcion || config.iaCompartida || esAdmin(req);
        const contexto = b.contexto && typeof b.contexto === 'object' ? b.contexto : null;
        const ts = [];
        for (const tp of tipos) {
          // El estado va desde el principio: la cola no puede cogerlo antes de que se confirme.
          const t = await encolar(tp, { vueloId: b.vueloId, vivoId: b.vivoId || null, contexto, marca: b.marca, solicitado: true, estado: directo ? 'pendiente' : 'espera_confirmacion' });
          ts.push(t.id);
        }
        await guardarCola(); avisarCola();
        if (directo) procesarCola();
        return json(req, res, 202, { pendiente: true, confirmar: !directo, trabajos: ts, mensaje: directo ? '' : 'Queda pendiente hasta que se confirme en el portátil (la IA usa la cuenta personal de Daniel).' });
      }
      if (r1 === 'cola' && r2 && partes[3] === 'confirmar' && m === 'POST') {
        soloAdmin(req);
        const t = colaArchivo.datos.find(x => x.id === r2 && x.estado === 'espera_confirmacion');
        if (!t) throw fallo(404, 'No hay nada que confirmar con ese id');
        t.estado = 'pendiente'; await guardarCola(); avisarCola(); procesarCola();
        return json(req, res, 200, { ok: true });
      }
      if (r1 === 'cola' && r2 && m === 'DELETE') {
        pedirPin(req);
        const i = colaArchivo.datos.findIndex(t => t.id === r2 && t.estado !== 'procesando');
        if (i < 0) throw fallo(404, 'No existe ese trabajo (o se está procesando)');
        const [t] = colaArchivo.datos.splice(i, 1);
        if (t.vueloId && (t.estado === 'pendiente' || t.estado === 'espera_confirmacion') && !t.tipo.startsWith('revision')) { await almacen.actualizar(t.vueloId, { ia: null }).catch(() => {}); ws.difundirJSON({ tipo: 'vuelos' }); }
        await unlink(rutaCtx(t.id)).catch(() => {});
        await guardarCola(); avisarCola();
        return json(req, res, 200, { ok: true });
      }
      throw fallo(404, 'No encontrado');
    }

    // ---- vuelos en vivo que esperan su SD
    if (r0 === 'pendientes') {
      if (!r1) { if (m === 'GET') return json(req, res, 200, await pendientes.listar()); throw fallo(405, 'Método no permitido'); }
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      if (!r2 && m === 'GET') { const v = await pendientes.leer(r1); if (!v) throw fallo(404, 'No existe'); return json(req, res, 200, v); }
      if (!r2 && m === 'DELETE') { pedirPin(req); if (!(await pendientes.borrar(r1))) throw fallo(404, 'No existe'); ws.difundirJSON({ tipo: 'pendientes' }); return json(req, res, 200, { ok: true }); }
      if (r2 === 'sin_sd' && m === 'POST') {
        // Se perdió la SD: se guarda solo con los datos en vivo.
        pedirPin(req);
        const pe = await pendientes.leer(r1); if (!pe) throw fallo(404, 'No existe');
        const { tieneCsv, tieneTlm, estado, carpeta, adjuntos, ...v } = pe;
        await almacen.guardar({ ...v, sinSD: true, savedAt: ahora().toISOString() });
        const tlm = await pendientes.leerTlm(r1); if (tlm) await almacen.guardarTlm(r1, tlm);
        await almacen.traerAdjuntos(pendientes, r1, r1);
        await pendientes.eliminar(r1);
        ws.difundirJSON({ tipo: 'pendientes' }); ws.difundirJSON({ tipo: 'vuelos' });
        return json(req, res, 200, { ok: true, id: r1 });
      }
      throw fallo(404, 'No encontrado');
    }

    // ---- STL del avión (para sacar sus medidas): se guarda junto a su ficha
    if (r0 === 'aviones' && r1 && r2 === 'stl') {
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      const ruta = rutaStl(r1);
      if (m === 'GET') { let d; try { d = await readFile(ruta); } catch { throw fallo(404, 'Este avión no tiene STL'); } res.writeHead(200, { 'content-type': 'model/stl', 'content-disposition': `attachment; filename="${r1}.stl"`, ...cabecerasCors(req) }); res.end(d); return; }
      if (m === 'PUT') {
        pedirPin(req);
        if (!(await aviones.leer(r1))) throw fallo(404, 'Guarda primero el avión');
        const d = await leerBinario(req, config.adjuntoMaxMB * MB);
        const info = infoSTL(d); if (info.error) throw fallo(400, 'No parece un STL: ' + info.error);
        await writeFile(ruta, d); ws.difundirJSON({ tipo: 'aviones' });
        return json(req, res, 200, { ok: true, info });
      }
      throw fallo(405, 'Método no permitido');
    }

    // ---- aviones y conversaciones guardadas
    const fichas = { aviones: [aviones, 'foto'], chats: [chats, null], motores: [motores, null], baterias: [baterias, null] }[r0];
    if (fichas) {
      const [almF, nombreImg] = fichas;
      if (!r1) { if (m === 'GET') return json(req, res, 200, await almF.listar()); throw fallo(405, 'Método no permitido'); }
      if (!idValido(r1)) throw fallo(400, 'id no válido');
      if (r2 && r2 === nombreImg) {
        if (m === 'GET') {
          const im = await almF.leerImagen(r1); if (!im) throw fallo(404, 'No tiene imagen');
          res.writeHead(200, { 'content-type': im.tipo, 'cache-control': 'no-cache', ...cabecerasCors(req) }); res.end(im.datos); return;
        }
        if (m === 'PUT') { pedirPin(req); const ext = await almF.guardarImagen(r1, await leerBinario(req, almF.maxImagen)); ws.difundirJSON({ tipo: r0 }); return json(req, res, 200, { ok: true, imagen: ext }); }
        throw fallo(405, 'Método no permitido');
      }
      if (r2) throw fallo(404, 'No encontrado');
      if (m === 'GET') { const x = await almF.leer(r1); if (!x) throw fallo(404, 'No existe'); return json(req, res, 200, x); }
      if (m === 'PUT') {
        pedirPin(req); const x = await leerJSON(req);
        if (x.id !== r1) throw fallo(400, 'El id del cuerpo no coincide con la URL');
        const g = await almF.guardar(x); ws.difundirJSON({ tipo: r0 }); return json(req, res, 200, g);
      }
      if (m === 'DELETE') { pedirPin(req); if (!(await almF.borrar(r1))) throw fallo(404, 'No existe'); ws.difundirJSON({ tipo: r0 }); return json(req, res, 200, { ok: true }); }
      throw fallo(405, 'Método no permitido');
    }

    // ---- teselas del mapa (proxy con caché)
    if (r0 === 'teselas' && m === 'GET') {
      const [z, x, y] = [r1, r2, partes[3]].map(v => (/^\d{1,7}$/.test(v || '') ? +v : NaN));
      if (!teselas.valida(z, x, y)) throw fallo(400, 'Tesela no válida');
      const t = await teselas.obtener(z, x, y, { conRed: red.valor });
      const tipo = t.datos[0] === 0x89 ? 'image/png' : 'image/jpeg';
      res.writeHead(200, { 'content-type': tipo, 'cache-control': 'no-store', 'x-tesela': t.origen, ...cabecerasCors(req) }); // ni el navegador la guarda en disco
      res.end(t.datos); return;
    }

    if (r0 === 'referencias') {
      if (m === 'GET') return json(req, res, 200, { refs: refsArchivo.datos, quieto_s: refsAuto.quietoDesde(ultimoPaquete) });
      if (m === 'POST') {
        pinRefs(req);
        const b = await leerJSON(req), k = String(b.k || ''), cuando = ahora().toISOString();
        let e = refsArchivo.datos;
        if (b.accion === 'auto') { e = autoRef(e, k, b.activo); cambiarRefs(e, { k, accion: 'auto' }); return json(req, res, 200, { refs: e }); }
        if (e.congeladas && !b.forzar) throw fallo(409, 'El avión está en el aire: las referencias están congeladas hasta que aterrice.');
        if (b.accion === 'descartar_revisar') e = quitarRevisar(e, k);
        else if (b.accion === 'deshacer') e = deshacerRef(e, k);
        else if (b.accion === 'restablecer') e = restablecerRef(e, k);
        else if (b.accion === 'fijar') {
          const origen = b.origen === 'sensor' ? 'sensor' : 'manual';
          if (k === 't0' && b.valor === 'ahora') { if (!ultimoPaquete) throw fallo(409, 'Todavía no llegan datos del avión.'); b.valor = ultimoPaquete.t_ms; }
          const vr = validarRef(k, b.valor); if (!vr.ok) throw fallo(400, vr.error);
          e = fijarRef(e, k, { valor: vr.valor, origen, ahora: cuando, hora: vr.hora || (k === 't0' ? cuando : null), calidad: b.calidad && typeof b.calidad === 'object' ? b.calidad : null });
        } else if (b.accion === 'fijar_varias') {
          for (const [kk, it] of Object.entries(b.items || {})) {
            const vr = validarRef(kk, it?.valor); if (!vr.ok) throw fallo(400, vr.error);
            e = fijarRef(e, kk, { valor: vr.valor, origen: 'sensor', ahora: cuando, hora: kk === 't0' ? cuando : null, calidad: it.calidad && typeof it.calidad === 'object' ? it.calidad : null });
          }
        } else throw fallo(400, 'Acción desconocida');
        cambiarRefs(e, { k, accion: b.accion });
        return json(req, res, 200, { refs: e });
      }
    }
    if (r0 === 'eventos' && r1 === 'modo') {
      if (m === 'GET') return json(req, res, 200, { modo: ajustesVer().eventosModo });
      if (m === 'POST') {
        pinRefs(req); // desde el portátil o con el PIN: vale para todo el equipo
        const b = await leerJSON(req); if (!['auto', 'manual'].includes(b.modo)) throw fallo(400, 'modo: «auto» o «manual»');
        ajustes.datos.eventosModo = b.modo; await ajustes.guardar();
        grabador.comentario?.('EVENTOS ' + JSON.stringify({ modo: b.modo }));
        ws.difundirJSON({ tipo: 'eventos_modo', modo: b.modo });
        return json(req, res, 200, { modo: b.modo });
      }
    }
    if (r0 === 'marcas') {
      if (m === 'GET') return json(req, res, 200, marcas);
      if (m === 'POST') {
        pedirPin(req);
        const b = await leerJSON(req);
        const etiqueta = ETIQUETAS_MARCA.includes(b.etiqueta) ? b.etiqueta : 'Otro';
        const t_ms = Number.isFinite(+b.t_ms) && b.t_ms !== null ? +b.t_ms : ultimoPaquete?.t_ms;
        if (!Number.isFinite(t_ms)) throw fallo(409, 'Todavía no llegan datos del avión: no hay hora a la que poner la marca.');
        const x = { id: randomBytes(4).toString('hex'), t_ms, etiqueta, nota: String(b.nota || '').slice(0, 200), hora: ahora().toISOString(), quien: esAdmin(req) ? 'portátil' : 'móvil', origen: b.origen === 'sugerencia' ? 'sugerencia' : 'manual' };
        marcas.push(x); if (marcas.length > 300) marcas.shift();
        grabador.comentario?.('MARCA ' + JSON.stringify(x));
        ws.difundirJSON({ tipo: 'marca', marca: x });
        return json(req, res, 200, x);
      }
      if (m === 'PATCH' && r1) { // editar la etiqueta o la nota de un evento manual
        pedirPin(req);
        const b = await leerJSON(req), x = marcas.find(y => y.id === r1); if (!x) throw fallo(404, 'No existe');
        if ('etiqueta' in b) { if (!ETIQUETAS_MARCA.includes(b.etiqueta)) throw fallo(400, 'Etiqueta no válida'); x.etiqueta = b.etiqueta; }
        if ('nota' in b) x.nota = String(b.nota || '').slice(0, 200);
        x.editada = ahora().toISOString();
        grabador.comentario?.('MARCA ' + JSON.stringify(x));
        ws.difundirJSON({ tipo: 'marca_editada', marca: x });
        return json(req, res, 200, x);
      }
      if (m === 'DELETE' && r1) {
        pedirPin(req);
        const i = marcas.findIndex(x => x.id === r1); if (i < 0) throw fallo(404, 'No existe');
        marcas.splice(i, 1); ws.difundirJSON({ tipo: 'marca_borrada', id: r1 });
        return json(req, res, 200, { ok: true });
      }
    }
    if (r0 === 'sesiones' && m === 'GET') {
      if (!r1) return json(req, res, 200, await grabador.listar());
      const ruta = grabador.ruta(r1); if (!ruta) throw fallo(400, 'Nombre de sesión no válido');
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="${r1}"`, ...cabecerasCors(req) });
      createReadStream(ruta).on('error', () => res.end()).pipe(res); return;
    }

    if (r0 === 'admin') {
      soloAdmin(req);
      if (r1 === 'puertos' && m === 'GET') return json(req, res, 200, { puertos: await serie.listar().catch(() => []), serie: estadoSerie() });
      if (r1 === 'serie' && m === 'POST') {
        const b = await leerJSON(req); const pu = String(b.puerto || '').trim();
        if (!pu || pu.length > 120 || /[\0\r\n]/.test(pu)) throw fallo(400, 'Puerto no válido');
        await serie.elegir(pu);
        return json(req, res, 200, estadoSerie());
      }
      if (r1 === 'grabacion' && m === 'POST') {
        const b = await leerJSON(req); grabador.poner(!!b.activa);
        ws.difundirJSON({ tipo: 'serie', serie: estadoSerie() });
        return json(req, res, 200, estadoSerie());
      }
      if (r1 === 'consumo' && m === 'GET') return json(req, res, 200, consumo.resumen());
      if (r1 === 'simular' && m === 'POST') {
        const b = await leerJSON(req);
        if (b.accion === 'parar') { if (simulacion.activa) terminarSimulacion(true); return json(req, res, 200, estadoSim()); }
        const vel = +b.velocidad || 1; if (!(vel >= 0.5 && vel <= 20)) throw fallo(400, 'Velocidad entre 0,5 y 20');
        const SENS = ['imu', 'baro', 'gps', 'mag', 'ina', 'rc', 'sd', 'pilas'];
        const sens = b.sensores && typeof b.sensores === 'object' ? Object.fromEntries(SENS.filter(k => k in b.sensores).map(k => [k, !!b.sensores[k]])) : undefined;
        const falloS = b.fallo && SENS.includes(b.fallo.k) && Number.isFinite(+b.fallo.t_s) && +b.fallo.t_s >= 0 ? { k: b.fallo.k, t_s: +b.fallo.t_s } : null;
        const previo = Math.max(0, Math.min(120, +b.previo_s || 0));
        empezarSimulacion(vel, { sensores: sens, fallo: falloS, previo_s: previo }); return json(req, res, 200, estadoSim());
      }
      if (r1 === 'avion' && m === 'POST') {
        const b = await leerJSON(req);
        if (b.avionId != null && b.avionId !== '' && !idValido(b.avionId)) throw fallo(400, 'id no válido');
        ajustes.datos.avionActual = b.avionId || null;
        if (typeof b.autoVivo === 'boolean') ajustes.datos.autoVivo = b.autoVivo;
        await ajustes.guardar(); ws.difundirJSON({ tipo: 'estado' });
        return json(req, res, 200, { avionActual: ajustes.datos.avionActual, autoVivo: ajustes.datos.autoVivo !== false });
      }
      if (r1 === 'ubicacion' && m === 'POST') {
        // Posición del portátil (geolocalización del navegador): solo en memoria, para centrar el mapa de todos.
        const b = await leerJSON(req); const lat = +b.lat, lon = +b.lon;
        if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) throw fallo(400, 'Ubicación no válida');
        ubicacion = { lat, lon, precision: Number.isFinite(+b.precision) ? Math.round(+b.precision) : null };
        ws.difundirJSON({ tipo: 'ubicacion', ubicacion });
        return json(req, res, 200, { ok: true });
      }
      throw fallo(404, 'No encontrado');
    }
    throw fallo(404, 'No encontrado');
  }

  const servidor = createServer((req, res) => {
    atender(req, res).catch(e => {
      const status = e?.status || 500;
      if (status === 500) console.error('[asistente]', e);
      if (res.headersSent) { try { res.end(); } catch { /* */ } return; }
      json(req, res, status, { error: e?.message || 'Error interno', codigo: e?.codigo });
    });
  });
  servidor.on('upgrade', (req, socket) => {
    if (new URL(req.url || '/', 'http://x').pathname !== '/ws') { socket.destroy(); return; }
    const origen = req.headers.origin;
    if (origen && !origenPermitido(origen)) { socket.destroy(); return; }
    ws.aceptar(req, socket);
  });

  return {
    servidor, ws, almacen, serie, lectorSD, revisarSD, grabador, consumo, internet, procesarCola, modoIA, urlsInvitacion, verCuenta,
    aviones, chats, motores, baterias, conocimiento, pendientes, teselas, detector, guardarVueloVivo,
    simulacion: () => simulacion, empezarSimulacion, terminarSimulacion,
    cola: () => colaArchivo.datos,
    /** Inyecta una línea como si llegara del puerto serie (pruebas y modo STA). */
    lineaSerie: l => serie._linea(l),
    entrada,
    async iniciar() { internet(true); await serie.iniciar(); },
    async cerrar() {
      clearInterval(relojCola); clearInterval(relojSilencio); simulacion.parar(); teselas.vaciar(); await serie.parar(); grabador.cerrar(); ws.cerrarTodo();
      await new Promise(r => servidor.close(() => r()));
    },
  };
}
