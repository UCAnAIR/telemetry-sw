// Contexto del vuelo (notas del equipo) y documentos Markdown de cada carpeta de vuelo.

/** Campos del contexto, agrupados como se ven en la web y en contexto.md. */
export const GRUPOS_CONTEXTO = [
  ['Ensayo', { objetivo: 'Objetivo del ensayo', piloto: 'Piloto' }],
  ['Configuración', { perfil: 'Perfil', helice: 'Hélice', bateria: 'Batería', cg: 'Centro de gravedad', carga: 'Carga' }],
  ['Condiciones', { viento: 'Viento percibido', temperatura: 'Temperatura', pista: 'Pista' }],
  ['Resultado', { incidencias: 'Incidencias', conclusiones: 'Conclusiones del equipo', notas: 'Otras notas' }],
];
export const CAMPOS_CONTEXTO = Object.assign({}, ...GRUPOS_CONTEXTO.map(g => g[1]));

/**
 * Mezcla el contexto nuevo con el anterior y apunta en el historial quién cambió qué y cuándo.
 * @param {any} previo @param {any} nuevo @param {string} autor @param {Date} cuando
 */
export function actualizarContexto(previo, nuevo, autor, cuando = new Date()) {
  if (!nuevo || typeof nuevo !== 'object') throw Object.assign(new Error('Falta el contexto'), { status: 400 });
  const p = previo || {}, c = { historial: Array.isArray(p.historial) ? p.historial.slice(-99) : [] }, cambios = [];
  for (const k of Object.keys(CAMPOS_CONTEXTO)) {
    const v = String(nuevo[k] ?? p[k] ?? '').slice(0, k === 'notas' || k === 'conclusiones' ? 6000 : 1500).trim();
    if (v) c[k] = v;
    if ((p[k] || '') !== (v || '')) cambios.push(k);
  }
  if (cambios.length) c.historial.push({ fecha: cuando.toISOString(), autor: String(autor || 'sin nombre').slice(0, 60), campos: cambios });
  return { contexto: c, cambios };
}

const fmt = (v, d = 1) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d).replace('.', ','));
const fecha = s => { try { return new Date(s).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'long', timeStyle: 'short' }); } catch { return s || '—'; } };

/** contexto.md */
export function mdContexto(v, adjuntos = []) {
  const c = v.contexto || {}, L = [`# Contexto del vuelo: ${v.name || v.id}`, ''];
  let algo = false;
  for (const [g, campos] of GRUPOS_CONTEXTO) {
    const filas = Object.entries(campos).filter(([k]) => c[k]);
    if (!filas.length) continue; algo = true;
    L.push(`## ${g}`, '');
    for (const [k, l] of filas) L.push(c[k].includes('\n') ? `**${l}:**\n\n${c[k]}\n` : `- **${l}:** ${c[k]}`);
    L.push('');
  }
  if (!algo) L.push('_Todavía no hay notas del equipo._', '');
  if (adjuntos.length) { L.push('## Adjuntos', ''); for (const a of adjuntos) L.push(`- [${a.nombre}](adjuntos/${encodeURI(a.nombre)}) (${a.tipo}, ${fmt(a.bytes / 1048576, 2)} MB)`); L.push(''); }
  if (c.historial?.length) { L.push('## Historial de cambios', ''); for (const h of c.historial) L.push(`- ${fecha(h.fecha)}, ${h.autor}: ${h.campos.map(k => CAMPOS_CONTEXTO[k] || k).join(', ')}`); L.push(''); }
  return L.join('\n');
}

/** comparacion_sd_vivo.md */
export function mdComparacion(v) {
  const L = [`# SD frente a vivo: ${v.name}`, '', 'La SD graba a 100 Hz y es la referencia; la radio manda unas 2 muestras por segundo.', '', '| Magnitud | SD | Vivo | Diferencia | Comentario |', '|---|---:|---:|---:|---|'];
  for (const c of v.comparacionVivo || []) L.push(`| ${c.magnitud}${c.unidad ? ` (${c.unidad})` : ''} | ${fmt(c.sd, 2)} | ${fmt(c.vivo, 2)} | ${c.diferencia == null ? '—' : fmt(c.diferencia, 2)} | ${String(c.comentario || '').replace(/\|/g, '/')} |`);
  return L.join('\n') + '\n';
}

const ETIQUETAS = {
  dist_despegue_m: ['Distancia de despegue', 'm'], dist_despegue_sin_viento_m: ['Despegue sin viento', 'm'], v_aire_despegue_ms: ['Velocidad del aire al despegar', 'm/s'],
  viento_ms: ['Viento', 'm/s'], viento_desde_deg: ['Viento desde', '°'], CL_despegue: ['C_L en el despegue', ''], altura_60s_m: ['Altura a los 60 s', 'm'], altura_max_m: ['Altura máxima', 'm'],
  planeo_max_dist_m: ['Planeo más largo', 'm'], planeo_dist_altura: ['Planeo (distancia/altura)', ''], alfa_critico_deg: ['Ángulo de ataque crítico', '°'], alfa_optimo_deg: ['Ángulo de ataque óptimo', '°'],
  LD_en_optimo: ['L/D en el óptimo', ''], LDmax_polar: ['L/D máx (polar)', ''], CLalfa_por_grado: ['Pendiente C_Lα', '/°'], n_max_g: ['Factor de carga máx.', 'g'], pico_aterrizaje_g: ['Pico en la toma', 'g'],
  vibracion_hz: ['Vibración dominante', 'Hz'], duracion_vuelo_s: ['Duración del vuelo', 's'],
  dist_despegue_gps_m: ['Distancia de despegue (GPS)', 'm'], vz_max_ms: ['Velocidad vertical máx.', 'm/s'], vz_min_ms: ['Velocidad vertical mín.', 'm/s'], v_suelo_max_ms: ['Velocidad GPS máx.', 'm/s'],
  distancia_recorrida_m: ['Distancia recorrida', 'm'], alfa_medio_deg: ['Ángulo de ataque medio', '°'], alfa_max_deg: ['Ángulo de ataque máx.', '°'], bateria_min_v: ['Batería mínima', 'V'], paquetes_perdidos_pct: ['Paquetes perdidos', '%'], rssi_medio_dbm: ['RSSI medio', 'dBm'], snr_medio_db: ['SNR medio', 'dB'],
};
function tabla(m) {
  const L = ['| Magnitud | Valor |', '|---|---:|'];
  for (const [k, [l, u]] of Object.entries(ETIQUETAS)) if (m && m[k] != null && Number.isFinite(+m[k])) L.push(`| ${l} | ${fmt(m[k], Math.abs(m[k]) < 10 ? 2 : 1)}${u ? ' ' + u : ''} |`);
  return L.length > 2 ? L.join('\n') : '_Sin resultados._';
}

/** informe.md: todo el vuelo en un documento, listo para copiar a un informe. */
export function mdInforme(v, { avion = null, adjuntos = [], carpeta = '' } = {}) {
  const sd = v.origen !== 'vivo', vivo = v.origen === 'vivo' ? v : v.vivo;
  const L = [`# ${v.name || 'Vuelo'}`, '', `- **Fecha:** ${fecha(vivo?.inicio || v.fechaVuelo || v.savedAt)}`, `- **Carpeta:** ${carpeta}`,
    `- **Datos:** ${[sd ? 'SD (100 Hz)' : '', vivo ? 'telemetría en vivo (radio)' : ''].filter(Boolean).join(' + ')}${v.simulado || vivo?.simulado ? ' · **SIMULACIÓN**' : ''}${v.sinSD ? ' · guardado sin SD' : ''}`];
  if (v.notes) L.push(`- **Notas:** ${v.notes}`);
  L.push('');
  if (avion) {
    L.push('## Avión', '', `**${avion.nombre}**${avion.competicion ? ` (${avion.competicion})` : ''}`, '');
    const f = [['Masa en vacío', avion.masa_vacio_kg, 'kg'], ['Masa al despegue', avion.masa_despegue_kg, 'kg'], ['Superficie alar', avion.superficie_m2, 'm²'], ['Envergadura', avion.envergadura_m, 'm'], ['Cuerda', avion.cuerda_m, 'm'], ['Alargamiento', avion.alargamiento, ''], ['Carga alar', avion.carga_alar_Nm2, 'N/m²']];
    for (const [l, x, u] of f) if (x != null) L.push(`- ${l}: ${fmt(x, 2)}${u ? ' ' + u : ''}`);
    for (const [l, x] of [['Perfil', avion.perfil], ['Motor', avion.motor], ['Hélice', avion.helice], ['Batería', avion.bateria], ['CG', avion.cg]]) if (x) L.push(`- ${l}: ${x}`);
    L.push('');
  }
  if (v.params && sd) L.push('## Parámetros del análisis', '', `- Masa ${fmt(v.params.masa_kg, 2)} kg, superficie alar ${fmt(v.params.superficie_m2, 3)} m², marca de despegue ${fmt(v.params.marca_m, 0)} m`, '');
  if (sd) L.push('## Resultados de la SD', '', tabla(v.m), '');
  if (vivo) L.push('## Resultados en vivo (radio, aproximados)', '', tabla(vivo.m), '');
  if (Array.isArray(v.comparacionVivo)) L.push(mdComparacion(v).replace(/^# .*\n/, '## SD frente a vivo\n'), '');
  if (sd && v.summary) L.push('## Resumen de la IA (SD)', '', v.summary, '');
  if (vivo?.summary) L.push('## Resumen de la IA (vivo)', '', vivo.summary, '');
  L.push(mdContexto(v, adjuntos).replace(/^# .*\n/, '## Contexto del equipo\n').replace(/^## (?!Contexto)/gm, '### '));
  return L.join('\n');
}
