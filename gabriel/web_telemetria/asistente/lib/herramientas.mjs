// Herramientas que Claude puede usar para consultar los datos bajo demanda,
// en lugar de meter todo el CSV en el mensaje (más barato y más preciso).
import { idValido } from './almacen.mjs';
import { parsearTLM, serieVivo, VARIABLES_VIVO } from './vivo.mjs';
import * as AERO from './aero.mjs';
import { diffFichas } from './fichas.mjs';
import { infoAdjunto, nombreAdjunto, tipoAdjunto, MAX_IMAGEN_IA, MAX_PDF_IA, medidasImagen } from './adjuntos.mjs';

/** Máximo de puntos que devuelve get_serie en una llamada. */
export const MAX_PUNTOS = 400;

/** Variables que la web manda en «contexto.serie» (todas en unidades SI o grados). */
export const VARIABLES = {
  altura_m: 'altura barométrica sobre la pista',
  vz_ms: 'velocidad vertical (+ sube)',
  v_suelo_ms: 'velocidad GPS respecto al suelo',
  v_aire_ms: 'velocidad del aire estimada (GPS − viento)',
  cabeceo_deg: 'cabeceo θ', alabeo_deg: 'alabeo φ',
  alfa_deg: 'ángulo de ataque estimado α', gamma_deg: 'ángulo de trayectoria γ',
  acelerador_pct: 'acelerador', profundidad_pct: 'profundidad (+ tirar)',
  n_g: 'factor de carga', ax_ms2: 'aceleración longitudinal', bateria_v: 'batería de la caja',
};

/** Definiciones en el formato de la API de Anthropic. */
export const DEFINICIONES = [
  { name: 'get_resultados', description: 'Resultados ya calculados por la web para el vuelo cargado: distancia de despegue, viento, velocidades, C_L, altura a los 60 s, planeos, ángulos de ataque crítico y óptimo, polar, factor de carga, vibraciones y parámetros (masa, superficie alar, marca de despegue). Úsala primero.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_serie', description: `Series temporales del vuelo cargado entre t0 y t1 (segundos desde el inicio del archivo), con un paso mínimo de paso_s. Devuelve CSV con como mucho ${MAX_PUNTOS} filas. Variables disponibles: ${Object.entries(VARIABLES).map(([k, v]) => `${k} (${v})`).join('; ')}.`, input_schema: { type: 'object', properties: { variables: { type: 'array', items: { type: 'string', enum: Object.keys(VARIABLES) }, description: 'Variables que quieres' }, t0: { type: 'number' }, t1: { type: 'number' }, paso_s: { type: 'number', description: 'Paso entre puntos en segundos (p. ej. 0,2 para detalle, 2 para todo el vuelo)' } }, required: ['variables'] } },
  { name: 'get_eventos', description: 'Eventos del vuelo cargado con su instante: motor a fondo, despegue, pérdidas, círculo de viento, planeos, toma.', input_schema: { type: 'object', properties: {} } },
  { name: 'listar_vuelos', description: 'Lista de vuelos guardados por el equipo (id, nombre, fecha, origen «sd» o «vivo», avión, notas y cifras clave), para comparar. Los vuelos «vivo» son la telemetría por radio a ~2 Hz; los «sd», el archivo de la tarjeta a 100 Hz.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_vuelo', description: 'Todos los resultados guardados de un vuelo por su id (sacado de listar_vuelos), con su resumen de la IA si lo tiene.', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'get_serie_vivo', description: `Series de un vuelo EN VIVO (origen «vivo») por su id, entre t0 y t1 (s desde el primer paquete guardado, que incluye la carrera de despegue). Telemetría por radio a ~2 Hz, con huecos donde se perdieron paquetes. Como mucho 400 filas. Variables: ${Object.entries(VARIABLES_VIVO).map(([k, v]) => `${k} (${v[1]})`).join('; ')}.`, input_schema: { type: 'object', properties: { id: { type: 'string' }, variables: { type: 'array', items: { type: 'string', enum: Object.keys(VARIABLES_VIVO) } }, t0: { type: 'number' }, t1: { type: 'number' }, paso_s: { type: 'number' } }, required: ['id', 'variables'] } },
  { name: 'listar_adjuntos', description: 'Archivos que el equipo adjuntó a un vuelo (guardado o esperando la SD): fotos del avión, renders, PDF, CATIA, STEP, STL… con lo que se puede leer de cada uno (medidas de la foto, caja envolvente y volumen del STL, piezas y unidades del STEP; de CATIA solo nombre y tamaño).', input_schema: { type: 'object', properties: { id: { type: 'string', description: 'id del vuelo' } }, required: ['id'] } },
  { name: 'get_adjunto_chat', description: 'Abre un archivo que el usuario ha adjuntado a ESTA conversación (STL, CSV, JSON, TXT, imágenes, PDF…). Las imágenes y los PDF te llegan para que los veas; de un STL, sus medidas (caja envolvente, volumen, triángulos); de un texto (CSV, JSON), su contenido por tramos de líneas.', input_schema: { type: 'object', properties: { nombre: { type: 'string' }, desde_linea: { type: 'number', description: 'Solo texto: primera línea (empieza en 1).' }, lineas: { type: 'number', description: 'Solo texto: cuántas líneas (máx. 1500).' } }, required: ['nombre'] } },
  { name: 'get_adjunto', description: 'Abre un adjunto de un vuelo: las imágenes y los PDF te llegan para que los veas; de los archivos de CAD, lo que se pueda leer. Cita siempre el archivo (y la página o la vista) de donde saques cada medida.', input_schema: { type: 'object', properties: { id: { type: 'string' }, nombre: { type: 'string' } }, required: ['id', 'nombre'] } },
  { name: 'listar_aviones', description: 'Aviones del equipo con sus especificaciones (masa en vacío y al despegue, superficie alar, envergadura, cuerda, alargamiento, carga alar, perfil, motor, hélice, batería, CG).', input_schema: { type: 'object', properties: {} } },
  { name: 'get_avion', description: 'Ficha completa de un avión por su id (el campo «avionId» de un vuelo).', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'listar_motores', description: 'Motores guardados por el equipo (Kv, Rm, I0, corriente y potencia máximas, celdas, peso, ESC, hélices, datos de banco). Úsalo con calcular_motor_helice para comparar el consumo medido con el esperado.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_motor', description: 'Ficha completa de un motor por su id (el campo «motorId» de un avión).', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'diferencias_aviones', description: 'Qué cambia entre dos versiones de un avión (p. ej. uno duplicado con el ala nueva): campos con su valor antes y después. Da dos aviones (avion_a, avion_b) o dos vuelos (vuelo_a, vuelo_b): con vuelos usa la ficha guardada en cada vuelo ese día.', input_schema: { type: 'object', properties: { avion_a: { type: 'string' }, avion_b: { type: 'string' }, vuelo_a: { type: 'string' }, vuelo_b: { type: 'string' } } } },
  { name: 'medidas_stl_avion', description: 'Medidas sacadas del modelo 3D (STL exportado de CATIA) de un avión: envergadura, longitud, altura, área en planta, superficie alar estimada, cuerda media, alargamiento, volumen y área mojada, con las unidades y ejes usados. Son estimaciones geométricas: la superficie alar depende de la franja elegida.', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'listar_baterias', description: 'Baterías guardadas por el equipo (celdas, química, capacidad en mAh, C, peso).', input_schema: { type: 'object', properties: {} } },
  { name: 'calcular_atmosfera', description: 'Atmósfera: con presion_pa y temperatura_c da la densidad real y la altitud de densidad; si no, la atmósfera ISA a altitud_m. Úsala para cualquier densidad del aire.', input_schema: { type: 'object', properties: { altitud_m: { type: 'number' }, presion_pa: { type: 'number' }, temperatura_c: { type: 'number' } } } },
  { name: 'calcular_reynolds', description: 'Número de Reynolds Re = ρ·V·c/μ (μ con la ley de Sutherland). Si no das presión y temperatura, usa ISA a nivel del mar.', input_schema: { type: 'object', properties: { velocidad_ms: { type: 'number' }, cuerda_m: { type: 'number' }, temperatura_c: { type: 'number' }, presion_pa: { type: 'number' } }, required: ['velocidad_ms', 'cuerda_m'] } },
  { name: 'calcular_actuaciones', description: 'Actuaciones con la polar parabólica: carga alar, alargamiento, Oswald (Raymer si no se da), L/D máx, V de pérdida, V de L/D máx (máximo alcance), V de mínima potencia, tasa de caída mínima. Con velocidad_ms: CL, CD, resistencia y potencia necesaria. Con alabeo_deg: viraje. Con empuje_n: despegue teórico (μ de rodadura) y ascenso. Con altura_m: planeo. Devuelve los SUPUESTOS usados: cítalos.', input_schema: { type: 'object', properties: { masa_kg: { type: 'number' }, superficie_m2: { type: 'number' }, envergadura_m: { type: 'number' }, alargamiento: { type: 'number' }, cd0: { type: 'number' }, oswald: { type: 'number' }, clmax: { type: 'number' }, temperatura_c: { type: 'number' }, presion_pa: { type: 'number' }, velocidad_ms: { type: 'number' }, alabeo_deg: { type: 'number' }, empuje_n: { type: 'number' }, mu: { type: 'number' }, viento_cara_ms: { type: 'number' }, altura_m: { type: 'number' } }, required: ['masa_kg', 'superficie_m2'] } },
  { name: 'calcular_motor_helice', description: 'Motor eléctrico de 1.er orden (Kv, Rm, I0) con hélice en ESTÁTICO: rpm, corriente, empuje, potencias y rendimiento. Con corriente_a, además el punto de trabajo del motor a esa corriente. CT/CP por defecto son ORIENTATIVOS: dilo.', input_schema: { type: 'object', properties: { kv: { type: 'number' }, rm_ohm: { type: 'number' }, i0_a: { type: 'number' }, tension_v: { type: 'number' }, diametro_in: { type: 'number' }, paso_in: { type: 'number' }, ct: { type: 'number' }, cp: { type: 'number' }, acelerador: { type: 'number', description: '0–1' }, corriente_a: { type: 'number' }, temperatura_c: { type: 'number' }, presion_pa: { type: 'number' } }, required: ['kv', 'rm_ohm', 'tension_v', 'diametro_in'] } },
  { name: 'calcular_bateria', description: 'Batería: tensión por celda, % estimado por tensión (curva orientativa, solo en reposo) y por consumo, tasa C, potencia y autonomía hasta la reserva.', input_schema: { type: 'object', properties: { celdas: { type: 'number' }, quimica: { type: 'string', enum: ['lipo', 'liion'] }, capacidad_mah: { type: 'number' }, tension_v: { type: 'number' }, corriente_a: { type: 'number' }, consumido_mah: { type: 'number' }, reserva_pct: { type: 'number' } } } },
  { name: 'buscar_conocimiento', description: 'Busca en la base de conocimiento del equipo: rangos típicos de aeromodelos (carga alar, CLmax por perfil, CD0, Oswald), propulsión y baterías, errores de los sensores (BMP280, GPS u-blox M10 y brújula, BMI160, INA219), cómo calcula la web cada magnitud y los reglamentos que haya en conocimiento/normativa. Cita el archivo de cada dato y si es «orientativo».', input_schema: { type: 'object', properties: { consulta: { type: 'string' }, max: { type: 'number' } }, required: ['consulta'] } },
];

/**
 * Crea la función que ejecuta las herramientas para una petición concreta.
 * @param {{contexto?: any, almacen: import('./almacen.mjs').AlmacenVuelos, extraVuelos?: any[]}} o
 * @returns {(nombre:string, entrada:any) => Promise<any>}
 */
/** Un archivo listo para la IA: imágenes y PDF como bloques (los ve), el resto con lo que se pueda leer. @param {string} n @param {Buffer} datos */
function paraIA(n, datos, copiaIA = false) {
  const t = tipoAdjunto(n);
  if (t === 'imagen') {
    if (datos.length > MAX_IMAGEN_IA) return { error: 'La imagen es demasiado grande para enviarla. Súbela de nuevo desde la web (se reduce sola).' };
    const tipo = copiaIA ? 'image/jpeg' : ({ png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[n.split('.').pop().toLowerCase()] || 'image/jpeg');
    return { __bloques: [{ type: 'image', source: { type: 'base64', media_type: tipo, data: datos.toString('base64') } }], texto: `Imagen «${n}» adjunta a continuación${(m => (m ? ` (${m.ancho}×${m.alto} px)` : ''))(medidasImagen(datos))}.` };
  }
  if (t === 'pdf') {
    if (datos.length > MAX_PDF_IA) return { error: 'El PDF es demasiado grande (más de 15 MB).' };
    return { __bloques: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: datos.toString('base64') }, title: n }], texto: `PDF «${n}» adjunto a continuación.` };
  }
  if (t === 'texto') return { nombre: n, texto: datos.toString('utf8').slice(0, 20000) };
  return infoAdjunto(n, datos);
}

export function crearEjecutor({ contexto, almacen, pendientes = null, aviones = null, motores = null, baterias = null, conocimiento = null, leerStlAvion = null, extraVuelos = [], extraTlm = null, adjuntosChat = null }) {
  const sinVuelo = { error: 'No hay ningún vuelo cargado en esta conversación.' };
  const extra = new Map(extraVuelos.filter(v => v && idValido(v.id)).map(v => [v.id, v]));
  const todos = async () => {
    const lista = await almacen.listar();
    if (pendientes) for (const v of await pendientes.listar()) lista.push({ ...v, notes: `[ESPERANDO LA SD] ${v.notes || ''}` });
    for (const v of extra.values()) if (!lista.some(x => x.id === v.id)) lista.push(v);
    return lista;
  };
  return async (nombre, e = {}) => {
    switch (nombre) {
      case 'get_resultados':
        if (!contexto) return sinVuelo;
        return { nombre: contexto.nombre, parametros: contexto.parametros, resultados: contexto.resultados };
      case 'get_eventos':
        if (!contexto) return sinVuelo;
        return contexto.eventos || [];
      case 'get_serie': return contexto ? recortarSerie(contexto.serie, e) : sinVuelo;
      case 'listar_vuelos':
        return (await todos()).map(v => ({ id: v.id, nombre: v.name, fecha: v.inicio || v.savedAt, origen: v.origen === 'vivo' ? 'vivo' : 'sd', simulado: !!v.simulado, avionId: v.avionId || null, vivoId: v.vivoId || null, notas: v.notes, masa_kg: v.params?.masa_kg,
          despegue_m: v.m?.dist_despegue_m ?? v.m?.dist_despegue_gps_m, altura_max_m: v.m?.altura_max_m, altura_60s_m: v.m?.altura_60s_m, duracion_s: v.m?.duracion_vuelo_s, alfa_critico_deg: v.m?.alfa_critico_deg, alfa_optimo_deg: v.m?.alfa_optimo_deg, viento_ms: v.m?.viento_ms }));
      case 'get_serie_vivo': {
        if (!idValido(e.id)) return { error: 'id no válido' };
        const t = (extraTlm && extraTlm[e.id]) || (await almacen.leerTlm(e.id)) || (pendientes && await pendientes.leerTlm(e.id));
        if (!t) return { error: 'Ese vuelo no es en vivo o no tiene paquetes guardados.' };
        return serieVivo(t.split('\n').map(parsearTLM).filter(Boolean), e);
      }
      case 'listar_adjuntos': {
        if (!idValido(e.id)) return { error: 'id no válido' };
        const alm = (await almacen.leer(e.id)) ? almacen : pendientes && (await pendientes.leer(e.id)) ? pendientes : null;
        if (!alm || !alm.listarAdjuntos) return { error: 'No existe ese vuelo' };
        const out = [];
        for (const a of await alm.listarAdjuntos(e.id)) { const d = await alm.leerAdjunto(e.id, a.nombre); out.push(d ? infoAdjunto(a.nombre, d.datos) : a); }
        return out.length ? out : { nota: 'Este vuelo no tiene adjuntos.' };
      }
      case 'get_adjunto_chat': {
        const n = nombreAdjunto(e.nombre), datos = n && adjuntosChat ? adjuntosChat.get(n) : null;
        if (!datos) return { error: adjuntosChat && adjuntosChat.size ? `No hay ningún adjunto «${e.nombre}» en esta conversación. Hay: ${[...adjuntosChat.keys()].join(', ')}.` : 'En esta conversación no hay archivos adjuntos.' };
        const t = tipoAdjunto(n);
        if (t === 'texto') {
          const L = datos.toString('utf8').split(/\r?\n/), ini = Math.max(1, Math.floor(+e.desde_linea || 1)), cuantas = Math.min(1500, Math.max(1, Math.floor(+e.lineas || 400)));
          let texto = L.slice(ini - 1, ini - 1 + cuantas).join('\n');
          if (texto.length > 25000) texto = texto.slice(0, 25000) + '…(recortado: pide menos líneas)';
          return { nombre: n, lineas_totales: L.length, desde_linea: ini, hasta_linea: Math.min(L.length, ini - 1 + cuantas), texto, nota: ini - 1 + cuantas < L.length ? 'Hay más líneas: pide el siguiente tramo con desde_linea.' : undefined };
        }
        return paraIA(n, datos);
      }
      case 'get_adjunto': {
        const n = nombreAdjunto(e.nombre);
        if (!idValido(e.id) || !n) return { error: 'id o nombre no válido' };
        const alm = (await almacen.leer(e.id)) ? almacen : pendientes && (await pendientes.leer(e.id)) ? pendientes : null;
        if (!alm || !alm.leerAdjunto) return { error: 'No existe ese vuelo' };
        const t = tipoAdjunto(n);
        const d = await alm.leerAdjunto(e.id, n, { paraIA: t === 'imagen' });
        if (!d) return { error: 'No existe ese adjunto' };
        return paraIA(n, d.datos, d.copiaIA);
      }
      case 'listar_aviones':
        if (!aviones) return [];
        return (await aviones.listar()).map(({ imagen, ...a }) => a);
      case 'get_avion': {
        if (!aviones || !idValido(e.id)) return { error: 'id no válido' };
        const a = await aviones.leer(e.id); if (!a) return { error: 'No existe ese avión' };
        const { imagen, ...r } = a; return r;
      }
      case 'get_vuelo': {
        if (!idValido(e.id)) return { error: 'id no válido' };
        const v = extra.get(e.id) || await almacen.leer(e.id) || (pendientes && await pendientes.leer(e.id));
        if (!v) return { error: 'No existe ese vuelo' };
        const { summary, revisionIA, revisionMarcas, ...resto } = v;
        if (revisionIA?.items?.length) resto.revision_guardada = `${revisionIA.items.length} avisos de una revisión anterior (no forman parte de esta tarea)`;
        if (resto.sensores?.nota) resto.sensores = { ...resto.sensores, nota: String(resto.sensores.nota).replace(/NO había: ([^:]+?): no inventes datos de esos sensores\./, 'NO INSTALADOS en este vuelo (la caja no los lleva montados): $1. Es lo previsto, no un fallo: no lo marques como aviso ni error ni recomiendes revisarlos, y no inventes datos de esos sensores.') };
        if (resto.vivo?.summary) resto.vivo = { ...resto.vivo, summary: String(resto.vivo.summary).slice(0, 1200) };
        return { ...resto, resumen_ia: String(summary || '').slice(0, 1500) };
      }
      case 'listar_motores': return motores ? await motores.listar() : [];
      case 'get_motor': {
        if (!motores || !idValido(e.id)) return { error: 'id no válido' };
        return (await motores.leer(e.id)) || { error: 'No existe ese motor' };
      }
      case 'diferencias_aviones': {
        const sinImg = x => { if (!x) return null; const { imagen, ...r } = x; return r; };
        const ficha = async (avionId, vueloId) => {
          if (vueloId) { if (!idValido(vueloId)) return null; const v = extra.get(vueloId) || await almacen.leer(vueloId) || (pendientes && await pendientes.leer(vueloId)); return v ? (v.avionFicha ? { ...v.avionFicha, motor_ficha: v.motorFicha || null } : (v.avionId && aviones ? sinImg(await aviones.leer(v.avionId)) : null)) : null; }
          if (!aviones || !idValido(avionId)) return null; return sinImg(await aviones.leer(avionId));
        };
        const a = await ficha(e.avion_a, e.vuelo_a), b = await ficha(e.avion_b, e.vuelo_b);
        if (!a || !b) return { error: 'No encuentro alguno de los dos aviones (o el vuelo no tiene avión).' };
        const d = diffFichas(a, b);
        return { a: a.nombre, b: b.nombre, mismo_avion: a.id === b.id, b_basado_en_a: b.basadoEn === a.id, cambios: d.length ? d : 'Ningún dato distinto.' };
      }
      case 'medidas_stl_avion': {
        if (!aviones || !idValido(e.id)) return { error: 'id no válido' };
        const a = await aviones.leer(e.id); if (!a) return { error: 'No existe ese avión' };
        if (!a.stl) return { nota: 'Este avión no tiene STL importado. Se puede importar en la pestaña Aviones («Importar medidas desde STL»).' };
        const d = leerStlAvion ? await leerStlAvion(e.id).catch(() => null) : null;
        return { ...a.stl, archivo_en_el_portatil: !!d, comprobacion_del_portatil: d ? { ...infoAdjunto('avion.stl', d), nota: 'en las unidades del archivo' } : null };
      }
      case 'listar_baterias': return baterias ? await baterias.listar() : [];
      case 'buscar_conocimiento': {
        if (!conocimiento) return { error: 'No hay base de conocimiento.' };
        const r = await conocimiento.buscar(String(e.consulta || ''), Number(e.max) || 4);
        return r.length ? r : { nota: 'No hay nada sobre eso en la base de conocimiento. No lo inventes: dilo.' };
      }
      case 'calcular_atmosfera': case 'calcular_reynolds': case 'calcular_actuaciones': case 'calcular_motor_helice': case 'calcular_bateria':
        try { return AERO.redondear(calcular(nombre, e)); } catch (err) { return { error: String(err?.message || err) }; }
      default: return { error: `Herramienta desconocida: ${nombre}` };
    }
  };
}

/**
 * Devuelve un trozo de la serie como CSV, con como mucho MAX_PUNTOS filas.
 * @param {{paso_s:number, t:number[], [k:string]:any}|undefined} serie
 * @param {{variables?:string[], t0?:number, t1?:number, paso_s?:number}} e
 */
export function recortarSerie(serie, e) {
  if (!serie || !Array.isArray(serie.t) || !serie.t.length) return { error: 'Este vuelo no trae series.' };
  const vars = (Array.isArray(e.variables) ? e.variables : []).filter(v => v in VARIABLES && Array.isArray(serie[v]));
  if (!vars.length) return { error: `Pide alguna de estas variables: ${Object.keys(VARIABLES).join(', ')}` };
  const t = serie.t, tA = t[0], tB = t[t.length - 1];
  const t0 = Number.isFinite(e.t0) ? Math.max(tA, e.t0) : tA, t1 = Number.isFinite(e.t1) ? Math.min(tB, e.t1) : tB;
  if (!(t1 >= t0)) return { error: `El vuelo va de ${tA} a ${tB} s.` };
  const paso = Math.max(Number(e.paso_s) || 0, serie.paso_s || 0, (t1 - t0) / (MAX_PUNTOS - 1));
  const filas = ['t_s,' + vars.join(',')];
  let siguiente = t0;
  for (let i = 0; i < t.length && filas.length <= MAX_PUNTOS; i++) {
    if (t[i] < t0 - 1e-9) continue;
    if (t[i] > t1 + 1e-9) break;
    if (t[i] + 1e-9 < siguiente) continue;
    siguiente = t[i] + paso;
    filas.push([t[i], ...vars.map(v => serie[v][i])].map(x => (x == null || !Number.isFinite(+x) ? '' : (+x).toFixed(2))).join(','));
  }
  return { paso_s: +paso.toFixed(3), filas: filas.length - 1, csv: filas.join('\n') };
}

/** Herramientas de cálculo (lib/aero.mjs). Lanzan RangeError si faltan datos. */
export function calcular(nombre, e) {
  const n = v => (v == null || v === '' ? undefined : Number(v));
  const rho = Number.isFinite(n(e.presion_pa)) && Number.isFinite(n(e.temperatura_c)) ? AERO.densidad(n(e.presion_pa), n(e.temperatura_c)) : undefined;
  const supuestoAire = rho ? 'densidad con la presión y la temperatura dadas' : 'ISA a nivel del mar (1,225 kg/m³)';
  switch (nombre) {
    case 'calcular_atmosfera': {
      if (rho) return { densidad: rho, altitud_densidad_m: AERO.altitudDensidad(rho), viscosidad: AERO.viscosidadSutherland(n(e.temperatura_c) + 273.15), fuente: 'gas ideal con p y T medidas (aire seco)' };
      return { ...AERO.atmosferaISA(n(e.altitud_m) ?? 0), fuente: 'atmósfera estándar ISA' };
    }
    case 'calcular_reynolds': return { ...AERO.reynolds({ velocidad_ms: n(e.velocidad_ms), cuerda_m: n(e.cuerda_m), densidad: rho, temperatura_c: n(e.temperatura_c) ?? 15 }), supuesto: supuestoAire };
    case 'calcular_actuaciones': {
      const base = { masa_kg: n(e.masa_kg), superficie_m2: n(e.superficie_m2), envergadura_m: n(e.envergadura_m), alargamiento: n(e.alargamiento), cd0: n(e.cd0), oswald: n(e.oswald), clmax: n(e.clmax), densidad: rho };
      const p = AERO.polar(base), out = { geometria: AERO.geometria(base), polar: p, aire: supuestoAire };
      if (Number.isFinite(n(e.velocidad_ms))) out.a_esa_velocidad = AERO.vueloNivelado({ ...base, velocidad_ms: n(e.velocidad_ms), cd0: p.supuestos.cd0, k: p.k, densidad: p.supuestos.densidad });
      if (Number.isFinite(n(e.alabeo_deg))) out.viraje = AERO.viraje({ alabeo_deg: n(e.alabeo_deg), velocidad_ms: n(e.velocidad_ms), V_perdida_ms: p.V_perdida_ms });
      if (Number.isFinite(n(e.empuje_n))) {
        out.despegue = AERO.despegue({ masa_kg: base.masa_kg, superficie_m2: base.superficie_m2, empuje_N: n(e.empuje_n), cd0: p.supuestos.cd0, k: p.k, clmax: p.supuestos.clmax, mu: n(e.mu) ?? 0.05, viento_cara_ms: n(e.viento_cara_ms) ?? 0, densidad: p.supuestos.densidad });
        const V = n(e.velocidad_ms) ?? p.V_LDmax_ms, D = AERO.vueloNivelado({ ...base, velocidad_ms: V, cd0: p.supuestos.cd0, k: p.k, densidad: p.supuestos.densidad }).resistencia_N;
        out.ascenso = { ...AERO.ascenso({ masa_kg: base.masa_kg, empuje_N: n(e.empuje_n), resistencia_N: D, velocidad_ms: V }), velocidad_ms: V, nota: 'con el empuje dado constante (en vuelo el empuje real es menor que el estático)' };
      }
      if (Number.isFinite(n(e.altura_m))) out.planeo = AERO.planeo({ LD: p.LD_max, velocidad_ms: p.V_LDmax_ms, altura_m: n(e.altura_m) });
      return out;
    }
    case 'calcular_motor_helice': {
      const o = { kv: n(e.kv), rm_ohm: n(e.rm_ohm), i0_a: n(e.i0_a) ?? 0, tension_v: n(e.tension_v), diametro_in: n(e.diametro_in), paso_in: n(e.paso_in), ct: n(e.ct), cp: n(e.cp), acelerador: n(e.acelerador) ?? 1, densidad: rho };
      const r = { estatico: AERO.motorHelice(o), aviso: 'Modelo de 1.er orden; CT/CP orientativos si no se dan. Sin pérdidas del variador ni calentamiento.' };
      if (Number.isFinite(n(e.corriente_a))) r.a_esa_corriente = AERO.motorPunto({ kv: o.kv, rm_ohm: o.rm_ohm, i0_a: o.i0_a, tension_v: o.tension_v, corriente_a: n(e.corriente_a) });
      return r;
    }
    case 'calcular_bateria': return AERO.bateria({ celdas: n(e.celdas), quimica: e.quimica === 'liion' ? 'liion' : 'lipo', capacidad_mah: n(e.capacidad_mah), tension_v: n(e.tension_v), corriente_a: n(e.corriente_a), consumido_mah: n(e.consumido_mah), reserva_pct: n(e.reserva_pct) ?? 20 });
    default: throw new RangeError('desconocida');
  }
}
