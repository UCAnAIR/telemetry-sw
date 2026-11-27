// Lectura de la configuración (.env) sin dependencias.
import { readFileSync, existsSync } from 'node:fs';

/**
 * Lee un archivo .env sencillo (CLAVE=valor, # comentarios).
 * @param {string} ruta
 * @returns {Record<string,string>}
 */
export function leerEnv(ruta) {
  /** @type {Record<string,string>} */
  const out = {};
  if (!existsSync(ruta)) return out;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

/**
 * @typedef {Object} Config
 * @property {string} claveApi        Clave de Anthropic ('' si no hay)
 * @property {string} carpetaDatos    Dónde guardar vuelos y sesiones ('' = carpeta del asistente)
 * @property {string} modelo
 * @property {number} puerto
 * @property {string} host
 * @property {string} pin             '' = sin PIN
 * @property {number} iaPorMinuto
 * @property {number} iaTopeDiario
 * @property {string} puertoSerie     'auto', 'no' o el nombre del puerto
 * @property {string} mapaUrl         plantilla de teselas con {z}, {x}, {y} (por defecto, PNOA del IGN)
 * @property {string} mapaAtribucion  texto que se pinta en el mapa
 * @property {boolean} mapaProxy      true = el portátil reenvía las teselas (solo en RAM); false = cada navegador las pide directamente
 * @property {number} mapaZmax        zoom máximo de la fuente
 * @property {number} adjuntoMaxMB    tamaño máximo de cada adjunto de un vuelo
 * @property {'suscripcion'|'api'} iaModo  'suscripcion' = el plan de Claude de la sesión de Claude Code del portátil; 'api' = clave de API
 * @property {string} iaModelo        modelo en modo suscripción (alias del SDK: sonnet, opus, haiku… o nombre completo)
 * @property {'auto'|'estacion'|'lr02'} receptor  qué hay enchufado al USB (auto = se detecta)
 * @property {number|null} baudios  fijos, o null para probar 115 200 y 9600
 * @property {boolean} iaCompartida   en modo suscripción, ¿pueden lanzar la IA otros dispositivos?
 */

/**
 * Combina .env y variables de entorno (estas mandan) en una configuración.
 * @param {Record<string,string|undefined>} env
 * @returns {Config}
 */
export function crearConfig(env) {
  const n = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);
  return {
    claveApi: (env.ANTHROPIC_API_KEY || '').trim(),
    carpetaDatos: (env.CARPETA_DATOS || '').trim(),
    modelo: env.MODELO || 'claude-sonnet-5-5',
    puerto: n(env.PUERTO, 8787),
    host: env.ESCUCHAR_EN || '0.0.0.0',
    pin: (env.PIN_IA || '').trim(),
    iaPorMinuto: n(env.IA_POR_MINUTO, 10),
    iaTopeDiario: n(env.IA_TOPE_DIARIO, 150),
    puertoSerie: (env.PUERTO_SERIE || 'auto').trim(),
    // Normalmente NO hace falta nada: el asistente detecta solo si llegan líneas de la estación o tramas de un LR02,
    // y los baudios (115 200 o 9600). LORA_RECEPTOR (estacion | lr02) y BAUDIOS solo sirven para forzarlo.
    receptor: /^(lr02|estacion)$/i.test((env.LORA_RECEPTOR || '').trim()) ? env.LORA_RECEPTOR.trim().toLowerCase() : 'auto',
    baudios: n(env.BAUDIOS, null),
    mapaUrl: (env.MAPA_URL || '').trim(),
    mapaAtribucion: (env.MAPA_ATRIBUCION || '').trim(),
    mapaProxy: /^(si|sí|1|true)$/i.test((env.MAPA_PROXY || '').trim()),
    mapaZmax: n(env.MAPA_ZMAX, 0),
    adjuntoMaxMB: n(env.ADJUNTO_MAX_MB, 50),
    // Con ANTHROPIC_API_KEY se usa la API (se paga aparte); sin ella, el plan de Claude de la cuenta conectada.
    iaModo: /^api$/i.test((env.IA_MODO || '').trim()) || (!/^suscripci[oó]n$/i.test((env.IA_MODO || '').trim()) && (env.ANTHROPIC_API_KEY || '').trim()) ? 'api' : 'suscripcion',
    iaModelo: (env.IA_MODELO || 'sonnet').trim(),
    iaCompartida: /^(si|sí|1|true)$/i.test((env.IA_COMPARTIDA || '').trim()),
  };
}
