// Motor de IA: prompt de sistema, bucle de herramientas y adaptadores
// (Claude con el SDK oficial). Solo funciona con internet.
//
// «Cliente de IA» = cualquier objeto con este método (así las pruebas usan uno falso):
//   crear(parametros, onTexto) -> Promise<{content, stop_reason, usage}>
// con el mismo formato que la API de mensajes de Anthropic.

/** Prompt de sistema (español de España). Basado en la constante SYS de la web, ampliado. */
export const SISTEMA = `Eres el asistente de análisis de vuelos de ensayo del Área de Electrónica de UCA&Air (Universidad de Cádiz). Analizas los datos de una caja de telemetría (IMU BMI160, barómetro BMP280, GPS HGLRC M100-5883 (u-blox M10, 10 Hz, con brújula QMC5883), sensor de tensión y corriente INA219 y mandos del piloto) de un avión de competición (XtraChallenge y AeroCup 2027).

Cómo trabajar:
- Usa SOLO los datos que te dan las herramientas o el mensaje. No inventes cifras. Si algo no se puede saber con estos datos, dilo y explica qué medida o maniobra haría falta.
- Consulta primero get_resultados y get_eventos; pide series con get_serie solo del tramo que necesites (por ejemplo, la carrera de despegue a 0,1–0,2 s de paso, o todo el vuelo a 2 s).
- Para comparar vuelos usa listar_vuelos y get_vuelo.
- No anuncies que vas a consultar herramientas: responde directamente con el análisis.
- Cada cifra que des debe salir de una herramienta (no la recuerdes ni la calcules de cabeza si puedes consultarla). Si haces una cuenta propia, di cómo la has hecho.
- CUENTAS: para cualquier número derivado (densidad del aire, Reynolds, carga alar, V de pérdida, L/D teórica, despegue teórico, ascenso, viraje, motor y hélice, batería, autonomía) usa las herramientas calcular_atmosfera, calcular_reynolds, calcular_actuaciones, calcular_motor_helice y calcular_bateria. No hagas esas cuentas de cabeza. Cita los supuestos que devuelven (p. ej. «CD0 supuesto 0,03», «CT/CP orientativos»).
- RANGOS Y SENSORES: para saber si un valor es normal (carga alar, CLmax de un perfil, CD0, rendimientos, LiPo) o cómo falla un sensor (BMP280, GPS, IMU, INA219), consulta buscar_conocimiento y cita el archivo. Si allí pone «orientativo», dilo. Si no está, no lo inventes. Los reglamentos de competición también se buscan ahí (carpeta normativa).
- METEOROLOGÍA: si el vuelo trae «meteo» (Open-Meteo, del momento y lugar del vuelo), úsala para la densidad (calcular_atmosfera con su presión y temperatura) y para contrastar el viento medido; di que es un modelo meteorológico, no una medida en el campo.
- MOTOR Y BATERÍA: si el avión tiene motor (motorId) o el vuelo trae «avionFicha»/«motorFicha», usa get_motor y calcular_motor_helice para comparar la corriente y el consumo medidos (ibat, mah) con lo esperado. La ficha guardada en el vuelo es la de ese día: manda sobre la actual.
- VIENTO: di siempre qué viento has usado y de dónde sale: medido con un círculo completo (y a qué hora), escrito a mano, el del modelo meteorológico o ninguno (y entonces las velocidades son respecto al suelo, sin corregir).
- Si dos datos se contradicen o un valor no es plausible (p. ej. viento de 20 m/s o α de 40°), avísalo en «Avisos» en vez de usarlo sin más.
- Hay dos tipos de vuelo guardado: «sd» (archivo de la tarjeta, 100 Hz, la referencia) y «vivo» (telemetría por radio a ~2 Hz, con paquetes perdidos; sus cifras son aproximadas). Los vuelos «simulado» son pruebas con el simulador: dilo si analizas uno.
- Cada vuelo puede tener un avión (avionId): consulta get_avion para su masa, superficie, envergadura, perfil, motor, hélice y batería. Carga alar W/S = m·g/S (N/m²) y alargamiento AR = b²/S.
- Cada vuelo puede traer «contexto» del equipo (objetivo, configuración, condiciones, piloto, incidencias, conclusiones) y adjuntos (fotos, renders, PDF, CAD). Usa siempre el contexto (viene en get_vuelo); abre adjuntos con listar_adjuntos y get_adjunto cuando te ayuden. Cita de dónde sale cada medida (p. ej. «según plano_ala.pdf, pág. 2», «según el contexto», «según get_resultados»). De los archivos de CATIA no puedes leer medidas: dilo.

Qué es estimado (dilo cuando influya en la conclusión):
- No hay tubo de Pitot ni veleta: la velocidad del aire es la del GPS menos el viento, y el viento se mide con un círculo completo (máx − mín de la velocidad GPS). Si no hubo círculo, el viento y todo lo que depende de él es menos fiable.
- El ángulo de ataque se estima como α = θ − γ + i_w, con un error de ±1 a 3°. La i_w se calibra con «Cuerda del ala en tierra» menos el cabeceo de la caja en reposo; sin esa calibración α puede ir desplazado 1–2°.
- La distancia de despegue integra el acelerómetro y se corrige con el GPS; el GPS (u-blox M10 a 10 Hz) tiene ~2 m de error horizontal y da su precisión en cada punto (hacc, sacc).
- El viento en vivo se mide con círculos completos y, de forma continua, con la brújula (menos fiable: se perturba con el motor). Si no coinciden, manda el círculo.

Formato de la respuesta:
- Español de España, claro y directo, para estudiantes de ingeniería.
- Unidades del SI con coma decimal (17,1 m; 2,1 m/s; 7,9°).
- Párrafos cortos, títulos en negrita (**así**) y listas con «- ». Nada de tablas ni títulos con #.`;

/** Instrucción del resumen de un vuelo. @param {number} marca marca de despegue en metros */
export const pedirResumen = marca => `Haz un resumen del vuelo cargado con estas partes, cada una con un título corto en negrita: Resumen (2–3 frases), Despegue (distancia frente a la marca de ${marca || 20} m, viento, velocidad y C_L al despegar), Ascenso y planeo, Ángulo de ataque (crítico, óptimo y fiabilidad), Avisos (lo raro o preocupante en los datos) y Para el próximo ensayo (2–4 acciones concretas). Máximo 300 palabras.`;

/** Parte extra del resumen de la SD cuando está emparejada con un vuelo en vivo. @param {string} vivoId */
export const pedirSdVivo = vivoId => `\n\nEste archivo de la SD está emparejado con el vuelo EN VIVO ${vivoId} (la misma salida, grabada por la radio). En get_resultados, el campo «comparacion_vivo» trae la tabla de magnitudes medidas por las dos vías. Consulta también get_vuelo y, si hace falta, get_serie_vivo. Añade antes de «Avisos» una parte con título en negrita **SD frente a vivo**: qué magnitudes coinciden y cuáles difieren, por qué (frecuencia 100 Hz frente a ~2 Hz, paquetes perdidos, filtrado y retardo en el avión, GPS frente a integración del acelerómetro, α sin corrección i_w en vivo) y qué valor es más fiable en cada caso. En ese caso puedes llegar a 400 palabras.`;

/** Resumen automático de un vuelo en vivo al aterrizar. @param {{id:string,name:string,simulado?:boolean}} v */
export const pedirResumenVivo = v => `El avión acaba de aterrizar. Resume el vuelo EN VIVO ${v.id} «${v.name}»${v.simulado ? ' (es una SIMULACIÓN de prueba, dilo al principio)' : ''}. Consulta get_vuelo y, si lo necesitas, get_serie_vivo (y get_avion si tiene avión). Partes, cada una con un título corto en negrita: Resumen (2–3 frases con la duración y la altura máxima), Despegue y ascenso, Planeo y aterrizaje, Enlace de radio (paquetes perdidos, RSSI y SNR, ¿hubo cortes?), Batería, Avisos y Para el próximo vuelo (2–3 acciones). Recuerda que son datos de radio a ~2 Hz: lo preciso saldrá al cargar la SD. Máximo 250 palabras.`;

/** Instrucción de la comparación. @param {{id:string,name:string,avionId?:string}[]} vuelos */
export const pedirComparacion = vuelos => `Compara estos ${vuelos.length} vuelos guardados (ids: ${vuelos.map(v => `${v.id} «${v.name}»${v.avionId ? ` [avión ${v.avionId}]` : ''}`).join(', ')}). Consulta cada uno con get_vuelo y el avión de cada uno con get_avion. Explica qué cambió entre ellos: el avión y su configuración (masa, superficie alar, envergadura, carga alar W/S, alargamiento, perfil, motor, hélice, batería, CG) y las condiciones (viento, notas). Razona con las especificaciones: por ejemplo, más carga alar pide más velocidad y más distancia de despegue; más alargamiento, mejor planeo. Di qué mejoró o empeoró en el despegue, el ascenso, el planeo y los ángulos de ataque, qué diferencias pueden deberse solo al viento o al error de las estimaciones (y si alguno es «vivo», a la radio a 2 Hz), y qué configuración parece mejor para la competición y por qué. Termina con qué ensayo harías a continuación. Máximo 400 palabras.
Responde en texto con el formato de siempre (títulos en negrita y listas), NUNCA en JSON ni como lista de avisos. Si un vuelo no parece un vuelo real (muy corto, sin despegue, marcado como posible falso despegue), dilo al principio en una frase y compáralo solo en lo que tenga sentido. Los sensores que no estaban instalados no son una diferencia ni un fallo: no los menciones salvo para decir qué no se puede comparar.`;

/** Primer mensaje del chat general (sin vuelo cargado o con él). */
export const NOTA_CHAT = 'Contexto: estás en el chat del equipo. Puedes consultar los vuelos guardados (listar_vuelos, get_vuelo, get_serie_vivo), los aviones (listar_aviones, get_avion) y, si hay uno cargado en la web, el vuelo de la SD (get_resultados, get_eventos, get_serie). Si la pregunta no necesita datos, responde directamente.';

/**
 * Ejecuta una conversación con herramientas hasta que el modelo termina
 * (o se alcanzan maxVueltas, en cuyo caso la última vuelta va sin herramientas).
 * @param {object} o
 * @param {{crear:Function, nombre:string}} o.cliente
 * @param {string} o.modelo
 * @param {{role:string, content:any}[]} o.mensajes
 * @param {object[]|null} o.herramientas
 * @param {(nombre:string, entrada:any)=>Promise<any>} o.ejecutar
 * @param {(t:string)=>void} [o.onTexto]
 * @param {(nombre:string, entrada:any)=>void} [o.onHerramienta]
 * @param {number} [o.maxVueltas=8]
 * @param {number} [o.maxTokens=1800]
 */
export async function conversar(o) {
  const { cliente, modelo, ejecutar, onTexto = () => {}, onHerramienta = () => {}, maxVueltas = 8, maxTokens = 1800 } = o;
  const herramientas = o.herramientas;
  const mensajes = o.mensajes.map(m => ({ role: m.role, content: m.content }));
  const uso = { input_tokens: 0, output_tokens: 0 };
  let texto = '', vueltas = 0;
  const emitir = t => { if (!t) return; texto += t; onTexto(t); };
  while (vueltas < maxVueltas) {
    vueltas++;
    const ultima = vueltas === maxVueltas;
    const p = { model: modelo, max_tokens: maxTokens, system: SISTEMA, messages: mensajes };
    if (herramientas) { p.tools = herramientas; if (ultima) p.tool_choice = { type: 'none' }; }
    if (texto && !/\n\n$/.test(texto)) emitir('\n\n');
    const antes = texto.length;
    let r;
    for (let intento = 1; ; intento++) {
      try { r = await cliente.crear(p, emitir); break; }
      catch (e) {
        // Fallo pasajero (red, saturación, 5xx) antes de escribir nada en esta vuelta: se reintenta.
        if (texto.length === antes && esPasajero(e) && intento < (o.reintentos ?? 3)) { await esperar((o.esperaBaseMs ?? 2000) * 2 ** (intento - 1)); continue; }
        throw e;
      }
    }
    uso.input_tokens += r.usage?.input_tokens || 0;
    uso.output_tokens += r.usage?.output_tokens || 0;
    // Si el cliente no emitió el texto en streaming, se emite ahora.
    if (texto.length === antes) for (const b of r.content || []) if (b.type === 'text') emitir(b.text);
    mensajes.push({ role: 'assistant', content: r.content });
    const usos = (r.content || []).filter(b => b.type === 'tool_use');
    if (r.stop_reason !== 'tool_use' || !usos.length) break;
    const resultados = [], extra = [];
    for (const u of usos) {
      onHerramienta(u.name, u.input);
      let salida, error = false;
      try { salida = await ejecutar(u.name, u.input || {}); } catch (e) { salida = { error: String(e?.message || e) }; error = true; }
      // Imágenes y PDF: van como bloques del SDK detrás de los resultados (como mucho 4 por vuelta).
      if (salida && salida.__bloques) { const caben = Math.max(0, 4 - extra.length); extra.push(...salida.__bloques.slice(0, caben)); salida = caben ? salida.texto : 'No caben más archivos en esta vuelta: pídelo en la siguiente.'; }
      let s = typeof salida === 'string' ? salida : JSON.stringify(salida);
      if (s.length > 30000) s = s.slice(0, 30000) + '…(recortado)';
      resultados.push({ type: 'tool_result', tool_use_id: u.id, content: s, ...(error ? { is_error: true } : {}) });
    }
    mensajes.push({ role: 'user', content: resultados.concat(extra) });
  }
  return { texto: texto.trim(), uso, vueltas };
}

/** ¿Es un error que suele arreglarse solo reintentando? */
export function esPasajero(e) {
  // Sin sesión, plan agotado, cuenta bloqueada…: reintentar enseguida no sirve.
  if (['sin_sesion', 'no_es_plan', 'limite_plan', 'sin_sdk', 'cuenta', 'ia_personal'].includes(e?.codigo)) return false;
  const st = e?.status;
  if (st === 408 || st === 409 || st === 429 || st === 529 || (st >= 500 && st < 600)) return true;
  return /overloaded|fetch failed|network|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|timed? ?out|Connection error/i.test(String(e?.message || e || ''));
}
const esperar = ms => new Promise(r => setTimeout(r, ms));

/**
 * Comprueba la clave al arrancar.
 * @returns {Promise<'ok'|'mala'|'sin_internet'|'sin_clave'>}
 */
export async function verificarClave(clave, hacerFetch = fetch) {
  if (!clave) return 'sin_clave';
  try {
    const r = await hacerFetch('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(6000) });
    if (r.status === 401 || r.status === 403) return 'mala';
    return 'ok';
  } catch { return 'sin_internet'; }
}

/**
 * Cliente real de Claude con el SDK oficial (se carga solo si hace falta).
 * @param {string} clave
 */
export async function crearClienteClaude(clave) {
  let Anthropic;
  try { ({ default: Anthropic } = await import('@anthropic-ai/sdk')); }
  catch { throw Object.assign(new Error('Falta instalar el SDK de Claude: ejecuta «npm install» en la carpeta asistente.'), { code: 'sin_sdk' }); }
  const sdk = new Anthropic({ apiKey: clave, maxRetries: 4, timeout: 180000 });
  return {
    nombre: 'claude',
    async crear(p, onTexto) {
      const flujo = sdk.messages.stream(p);
      flujo.on('text', t => onTexto(t));
      return await flujo.finalMessage();
    },
  };
}

/**
 * Comprobación ligera de internet: cualquier respuesta HTTP de la API de Anthropic vale.
 * @param {typeof fetch} [hacerFetch]
 */
export async function hayInternet(hacerFetch = fetch) {
  try {
    const r = await hacerFetch('https://api.anthropic.com/v1/models', { method: 'GET', signal: AbortSignal.timeout(3500) });
    return r.status > 0;
  } catch { return false; }
}

// ------------------------------------------------------------------ revisión de valores
/**
 * Pide a la IA que revise los valores de un vuelo. Debe terminar con SOLO un JSON.
 * @param {'sd'|'vivo'} tipo @param {string[]} claves claves válidas @param {string} [id] vuelo a consultar
 */
export const pedirRevision = (tipo, claves, id) => `Revisa los valores ${tipo === 'vivo' ? `del vuelo EN VIVO ${id}` : 'del vuelo de la SD cargado'} y busca los que sean extraños teniendo en cuenta el avión (masa, superficie, envergadura, alargamiento, carga alar), el contexto del equipo y el resto de valores${tipo === 'sd' ? ' (incluida la comparación SD frente a vivo, si la hay)' : ''}. Consulta ${tipo === 'vivo' ? 'get_vuelo y get_avion' : 'get_resultados, get_eventos y get_avion'} antes de decidir. Marca solo lo que de verdad sea raro o incoherente (no repitas lo normal).
Responde ÚNICAMENTE con un array JSON, sin texto antes ni después, con este formato:
[{"clave": "<una de: ${claves.join(', ')}>", "nivel": "aviso" | "error", "motivo": "<qué es raro y por qué, con cifras, máx. 250 caracteres>", "sugerencia": "<qué comprobar o hacer, máx. 200 caracteres>"}]
Usa "general" si el problema no es de una magnitud concreta. Si todo es coherente, responde [].`;

/**
 * Valida la respuesta de la revisión. Lo que no cumple el esquema se descarta.
 * @param {string} texto @param {string[]} claves
 * @returns {{items:{clave:string,nivel:'aviso'|'error',motivo:string,sugerencia:string}[], valido:boolean, descartados:number}}
 */
export function leerRevision(texto, claves) {
  const t = String(texto || '');
  const a = t.indexOf('['), b = t.lastIndexOf(']');
  let datos = null;
  if (a >= 0 && b > a) { try { datos = JSON.parse(t.slice(a, b + 1)); } catch { datos = null; } }
  if (!Array.isArray(datos)) return { items: [], valido: false, descartados: 0 };
  const items = []; let descartados = 0;
  const ok = new Set([...claves, 'general']);
  for (const x of datos.slice(0, 30)) {
    if (!x || typeof x !== 'object' || !ok.has(x.clave) || !['aviso', 'error'].includes(x.nivel) || typeof x.motivo !== 'string' || !x.motivo.trim()) { descartados++; continue; }
    items.push({ clave: x.clave, nivel: x.nivel, motivo: x.motivo.trim().slice(0, 300), sugerencia: String(x.sugerencia || '').trim().slice(0, 240) });
  }
  return { items, valido: true, descartados };
}

/** Claves que se pueden marcar en un vuelo de la SD y en uno en vivo. */
export const CLAVES_SD = ['dist_despegue_m', 'dist_despegue_sin_viento_m', 't_carrera_s', 'v_suelo_despegue_ms', 'viento_cara_ms', 'v_aire_despegue_ms', 'CL_despegue', 'altura_60s_m', 'altura_max_m', 'planeo_max_dist_m', 'planeo_dist_altura', 'duracion_vuelo_s', 'n_max_g', 'pico_aterrizaje_g', 'vibracion_hz', 'alfa_critico_deg', 'alfa_optimo_deg', 'alfa_optimo_polar_deg', 'CLalfa_por_grado', 'bateria_min_v', 'corriente_max_a', 'mah_consumidos'];
export const CLAVES_VIVO = ['duracion_vuelo_s', 'altura_max_m', 'vz_max_ms', 'vz_min_ms', 'v_suelo_max_ms', 'distancia_recorrida_m', 'dist_despegue_gps_m', 'alfa_medio_deg', 'alfa_max_deg', 'n_max_g', 'bateria_min_v', 'corriente_max_a', 'mah_consumidos', 'paquetes_perdidos_pct', 'rssi_medio_dbm', 'snr_medio_db'];
