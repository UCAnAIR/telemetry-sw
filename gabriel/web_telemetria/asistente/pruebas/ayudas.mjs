// Utilidades comunes de las pruebas: asistente con piezas falsas.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearAsistente } from '../lib/app.mjs';
import { crearConfig } from '../lib/config.mjs';

/**
 * Cliente de IA falso: devuelve las respuestas del guion en orden; la última se repite.
 * Cada respuesta es {texto?, herramientas?:[{name,input}]}.
 */
export function clienteFalso(guion) {
  const llamadas = [];
  return {
    nombre: 'falso', llamadas,
    async crear(p, onTexto) {
      llamadas.push(structuredClone(p));
      const r = guion[Math.min(llamadas.length - 1, guion.length - 1)];
      const content = [];
      if (r.texto) { for (const trozo of r.texto.match(/.{1,12}/gs)) onTexto(trozo); content.push({ type: 'text', text: r.texto }); }
      (r.herramientas || []).forEach((h, i) => content.push({ type: 'tool_use', id: `tu_${llamadas.length}_${i}`, name: h.name, input: h.input || {} }));
      if (r.error) throw r.error;
      return { content, stop_reason: r.herramientas?.length ? 'tool_use' : 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 } };
    },
  };
}

/** Fuente serie falsa: un puerto que se puede «enchufar» y al que se le mandan líneas. */
export function serieFalsa(puertos = [{ ruta: 'COM5', vendorId: '303a' }], estacion = null) {
  const f = { abiertos: [], puertos, estacion,
    async listar() { return f.puertos; },
    async abrir(ruta, baudios, onLinea, onCierre) {
      const c = { ruta, onLinea, onCierre, cerrado: false, cerrar: async () => { c.cerrado = true; quitar?.(); }, escribir: async l => { if (estacion && !c.cerrado) await estacion.orden(l); } };
      const quitar = estacion?.escuchar(l => { if (!c.cerrado) onLinea(l); });
      f.abiertos.push(c); return c; },
    enviar(l) { for (const c of f.abiertos) if (!c.cerrado) c.onLinea(l); } };
  return f;
}

/** Crea un asistente de pruebas escuchando en un puerto libre. */
export async function montar({ env = {}, guion = [{ texto: 'Hola' }], internet = true, serie = serieFalsa(), html = '<!doctype html><title>t</title>', clienteIA = null, estadoCuenta = undefined, cerrarSesionCuenta = undefined, abrirInicioSesion = undefined, meteo = { obtener: async () => null } } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ucaair-'));
  await writeFile(join(dir, 'web.html'), html);
  const config = crearConfig({ ANTHROPIC_API_KEY: 'clave-falsa', PUERTO: '0', PUERTO_SERIE: 'auto', ...env });
  const estado = { internet };
  const cliente = clienteIA || clienteFalso(guion);
  const a = await crearAsistente({
    config, rutas: { web: join(dir, 'web.html'), vuelos: join(dir, 'vuelos'), sesiones: join(dir, 'sesiones'), datos: join(dir, 'datos') },
    clientesIA: { claude: async () => cliente },
    estadoCuenta, cerrarSesionCuenta, abrirInicioSesion, meteo,
    esperaBaseIAms: 1,
    comprobarInternet: async () => estado.internet,
    obtenerFuenteSerie: async () => serie,
    ipDe: req => String(req.headers['x-ip-prueba'] || '127.0.0.1'),
    intervaloColaMs: 3600000,
  });
  await new Promise(r => a.servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${a.servidor.address().port}`;
  await a.iniciar();
  return { a, base, dir, cliente, estado, serie,
    pedir: (ruta, op = {}) => fetch(base + ruta, op),
    cerrar: () => a.cerrar() };
}

/** Sesiones completas grabadas: vuelos/<día>/sesion_completa_*.tlm → ['2026-11-28/sesion_completa_10h52.tlm', …]. */
export async function sesionesEn(dir) {
  const { readdir } = await import('node:fs/promises'); const out = [];
  for (const d of await readdir(join(dir, 'vuelos')).catch(() => [])) if (/^\d{4}-\d{2}-\d{2}$/.test(d)) for (const f of await readdir(join(dir, 'vuelos', d))) if (f.startsWith('sesion_completa_')) out.push(`${d}/${f}`);
  return out;
}

/** Lee una respuesta SSE completa y devuelve la lista de eventos. */
export async function leerSSE(res) {
  const txt = await res.text();
  return txt.split('\n\n').filter(Boolean).map(b => {
    const ev = b.match(/^event: (.*)$/m)?.[1], d = b.match(/^data: (.*)$/m)?.[1];
    return { ev, datos: d ? JSON.parse(d) : null };
  });
}

/** Vuelo mínimo válido. */
export const vuelo = (id, extra = {}) => ({ id, name: 'Ensayo ' + id, savedAt: new Date().toISOString(), m: { dist_despegue_m: 17.1 }, params: { masa_kg: 3.2 }, ...extra });

/** Contexto mínimo de un vuelo, como lo manda la web. */
export const contexto = () => {
  const t = Array.from({ length: 1500 }, (_, i) => i * 0.2);
  return { nombre: 'vuelo de prueba', parametros: { masa_kg: 3.2, marca_m: 20 }, resultados: { dist_despegue_m: 17.1, alfa_critico_deg: 11.9 },
    eventos: [{ t: 7.45, texto: 'despegue' }], serie: { paso_s: 0.2, t, altura_m: t.map(x => x / 3), vz_ms: t.map(() => 1.2) } };
};

export const json = (cuerpo, cab = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(cuerpo) });
