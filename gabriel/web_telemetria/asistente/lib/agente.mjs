// Modo «suscripción»: la IA usa el plan de Claude (Pro/Max) con el que se inició sesión
// en Claude Code en este portátil, a través del Claude Agent SDK. No se paga API aparte:
// cada petición gasta de los mismos límites que el chat de Claude de esa cuenta.
//
// Seguridad: el agente SOLO puede usar nuestras herramientas de datos (get_resultados,
// get_serie, listar_vuelos…). Las herramientas de Claude Code (Bash, Read, Write, WebFetch…)
// se quitan, no se carga ningún CLAUDE.md ni ajuste del usuario, trabaja en una carpeta
// temporal vacía y no puede pedir permisos.
//
// El SDK se carga con import() solo cuando hace falta, y se puede sustituir por uno falso
// en las pruebas (sin red).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { SISTEMA } from './ia.mjs';

/** Nombre del servidor de herramientas: las herramientas se llaman mcp__ucaair__<nombre>. */
export const SERVIDOR = 'ucaair';
const PREFIJO = `mcp__${SERVIDOR}__`;

/** Herramientas de Claude Code que se prohíben expresamente (además de «tools: []»). */
export const PROHIBIDAS = ['Agent', 'Task', 'Bash', 'BashOutput', 'KillShell', 'TaskStop', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'LS',
  'WebFetch', 'WebSearch', 'TodoWrite', 'Skill', 'SlashCommand', 'ExitPlanMode', 'ToolSearch', 'Monitor', 'ListMcpResourcesTool', 'ReadMcpResourceTool'];

/** Variables que harían que se cobrase por API en lugar de por el plan: se quitan al proceso hijo. */
const VARIABLES_DE_PAGO = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

/** Copia del entorno sin las claves de API (para el proceso de Claude Code). */
export function entornoSinClaves(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!VARIABLES_DE_PAGO.includes(k) && v != null) out[k] = v;
  return out;
}

/** Error con código propio (no se confunde con los de la API). */
const errorIA = (codigo, mensaje, extra = {}) => Object.assign(new Error(mensaje), { codigo, ...extra });

export const MENSAJES = {
  sin_sesion: 'La IA no tiene sesión: en el portátil, ejecuta «Conectar cuenta Claude.bat» e inicia sesión con la cuenta del plan Pro.',
  no_es_plan: 'La sesión de Claude Code del portátil no es la del plan (es de Console o de clave de API, y se cobraría aparte). Ejecuta «Conectar cuenta Claude.bat» y entra con la cuenta del plan Pro.',
  limite_plan: 'Se ha agotado el uso de tu plan Pro por ahora; se reintentará más tarde.',
  sin_sdk: 'Falta instalar el Agent SDK de Claude: ejecuta Iniciar.bat (o «npm install» en la carpeta asistente) con internet.',
  cuenta: 'La cuenta de Claude no puede usarse ahora (en espera o sin acceso). Revísala en claude.ai.',
};

/**
 * Convierte el esquema JSON de nuestras herramientas en la «forma» de zod que pide tool().
 * Solo lo que usamos: string, number, integer, boolean, array de esos, enum y opcionales.
 */
export function formaZod(z, schema) {
  const props = schema?.properties || {}, req = new Set(schema?.required || []);
  const uno = s => {
    let t;
    if (Array.isArray(s?.enum) && s.enum.length) t = z.enum(s.enum);
    else if (s?.type === 'number') t = z.number();
    else if (s?.type === 'integer') t = z.number().int();
    else if (s?.type === 'boolean') t = z.boolean();
    else if (s?.type === 'array') t = z.array(uno(s.items || { type: 'string' }));
    else t = z.string();
    return s?.description ? t.describe(s.description) : t;
  };
  const forma = {};
  for (const [k, s] of Object.entries(props)) forma[k] = req.has(k) ? uno(s) : uno(s).optional();
  return forma;
}

/** Resultado de nuestra herramienta → resultado MCP (texto, imágenes y PDF). */
export function aResultadoMCP(salida, error = false) {
  const contenido = [];
  if (salida && salida.__bloques) {
    for (const b of salida.__bloques) {
      if (b.type === 'image') contenido.push({ type: 'image', data: b.source.data, mimeType: b.source.media_type });
      else if (b.type === 'document') contenido.push({ type: 'resource', resource: { uri: `adjunto:///${encodeURIComponent(b.title || 'documento.pdf')}`, mimeType: 'application/pdf', blob: b.source.data } });
    }
    salida = salida.texto;
  }
  let s = typeof salida === 'string' ? salida : JSON.stringify(salida);
  if (s.length > 30000) s = s.slice(0, 30000) + '…(recortado)';
  contenido.unshift({ type: 'text', text: s });
  return error ? { content: contenido, isError: true } : { content: contenido };
}

/** Une una conversación (chat con varios turnos) en un solo mensaje para el agente. */
export function textoDeMensajes(mensajes) {
  if (mensajes.length === 1) return String(mensajes[0].content);
  const antes = mensajes.slice(0, -1).map(m => `${m.role === 'assistant' ? 'ASISTENTE' : 'USUARIO'}: ${m.content}`).join('\n\n');
  return `Conversación hasta ahora:\n\n${antes}\n\n---\nNueva pregunta del usuario (contéstala):\n\n${mensajes[mensajes.length - 1].content}`;
}

/**
 * Cliente del modo suscripción.
 * @param {{cargar?: () => Promise<{query:Function, tool:Function, createSdkMcpServer:Function, z:any}>, rutaCli?: string,
 *          env?: Record<string,string|undefined>, tiempoMaxMs?: number, carpetaTmp?: string}} [o]
 */
export function crearClienteAgente(o = {}) {
  const cargar = o.cargar || (async () => {
    let sdk, zod;
    try { sdk = await import('@anthropic-ai/claude-agent-sdk'); zod = await import('zod'); }
    catch { throw errorIA('sin_sdk', MENSAJES.sin_sdk); }
    return { query: sdk.query, tool: sdk.tool, createSdkMcpServer: sdk.createSdkMcpServer, z: zod.z || zod.default || zod };
  });
  let piezas = null;
  return {
    nombre: 'suscripcion',
    /**
     * Una petición completa (el SDK hace solo el bucle de herramientas).
     * @param {{modelo:string, mensajes:{role:string,content:string}[], herramientas:any[], ejecutar:(n:string,e:any)=>Promise<any>,
     *          onTexto?:(t:string)=>void, onHerramienta?:(n:string,e:any)=>void, maxVueltas?:number}} p
     * @returns {Promise<{texto:string, uso:{input_tokens:number,output_tokens:number}, vueltas:number}>}
     */
    async conversar(p) {
      piezas ||= await cargar();
      const { query, tool, createSdkMcpServer, z } = piezas;
      const onTexto = p.onTexto || (() => {}), onHerramienta = p.onHerramienta || (() => {});
      const herramientas = (p.herramientas || []).map(d => tool(d.name, d.description, formaZod(z, d.input_schema), async entrada => {
        onHerramienta(d.name, entrada);
        try { return aResultadoMCP(await p.ejecutar(d.name, entrada || {})); }
        catch (e) { return aResultadoMCP({ error: String(e?.message || e) }, true); }
      }, { annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }));
      const servidor = createSdkMcpServer({ name: SERVIDOR, version: '1.0.0', tools: herramientas, alwaysLoad: true });
      const permitidas = (p.herramientas || []).map(d => PREFIJO + d.name);
      const cwd = await mkdtemp(join(o.carpetaTmp || tmpdir(), 'ucaair-ia-'));
      const corte = new AbortController();
      const reloj = setTimeout(() => corte.abort(), o.tiempoMaxMs ?? 300000); reloj.unref?.();
      let texto = '', uso = { input_tokens: 0, output_tokens: 0 }, vueltas = 0, final = null, errorAsistente = null, limite = null, infoLimite = null;
      const emitir = t => { if (!t) return; texto += t; onTexto(t); };
      try {
        const q = query({
          prompt: textoDeMensajes(p.mensajes),
          options: {
            model: p.modelo,
            ...(p.esfuerzo ? { effort: p.esfuerzo } : {}),  // cuánto piensa Claude (low … max); sin él, lo que decida el modelo
            systemPrompt: SISTEMA,
            tools: [],                                   // ninguna herramienta de Claude Code
            disallowedTools: PROHIBIDAS,
            allowedTools: permitidas,                   // solo las nuestras, sin preguntar
            mcpServers: { [SERVIDOR]: servidor },
            permissionMode: 'dontAsk',                  // lo que no está permitido se deniega, nunca se pregunta
            canUseTool: async (nombre, entrada) => (nombre.startsWith(PREFIJO) ? { behavior: 'allow', updatedInput: entrada } : { behavior: 'deny', message: 'Herramienta no permitida' }),
            settingSources: [],                         // sin CLAUDE.md ni ajustes del usuario
            cwd,
            env: entornoSinClaves(o.env || process.env), // que nunca se cobre por API
            maxTurns: p.maxVueltas ?? 10,
            includePartialMessages: true,
            persistSession: false,
            abortController: corte,
            ...(o.rutaCli ? { pathToClaudeCodeExecutable: o.rutaCli } : {}),
          },
        });
        for await (const m of q) {
          if (m.type === 'system' && m.subtype === 'init') {
            // Si la sesión usa una clave (Console o ANTHROPIC_API_KEY), se cobraría por API: se para.
            if (m.apiKeySource && m.apiKeySource !== 'none') { corte.abort(); throw errorIA('no_es_plan', MENSAJES.no_es_plan); }
          } else if (m.type === 'stream_event') {
            const ev = m.event || {};
            if (ev.type === 'message_start') { vueltas++; if (texto && !/\n\n$/.test(texto)) emitir('\n\n'); }
            else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') emitir(ev.delta.text);
          } else if (m.type === 'assistant') {
            if (m.error) errorAsistente = m.error;
          } else if (m.type === 'rate_limit_event') {
            if (m.rate_limit_info) infoLimite = m.rate_limit_info; // estado del límite del plan (si el SDK lo da)
            if (m.rate_limit_info?.status === 'rejected') limite = m.rate_limit_info;
          } else if (m.type === 'result') {
            final = m;
            if (m.usage) uso = { input_tokens: m.usage.input_tokens || 0, output_tokens: m.usage.output_tokens || 0 };
          }
        }
      } catch (e) {
        if (e?.codigo) throw e;
        if (limite || errorAsistente) throw traducir(errorAsistente, limite, e);
        if (corte.signal.aborted) throw Object.assign(new Error('Claude ha tardado demasiado en responder.'), { status: 504 });
        if (/ENOENT|spawn|not found|executable/i.test(String(e?.message))) throw errorIA('sin_sdk', MENSAJES.sin_sdk);
        throw traducir(null, null, e);
      } finally {
        clearTimeout(reloj);
        await rm(cwd, { recursive: true, force: true }).catch(() => {});
      }
      if (limite || (errorAsistente && errorAsistente !== 'max_output_tokens')) throw traducir(errorAsistente, limite, null);
      if (!texto && final?.subtype === 'success') emitir(String(final.result || ''));
      if (!texto) throw traducir(null, null, new Error((final?.errors || []).join(' ') || 'Claude no ha devuelto respuesta.'));
      return { texto: texto.trim(), uso, vueltas: vueltas || final?.num_turns || 1, limite: infoLimite };
    },
  };
}

/** Errores del SDK → errores nuestros (con mensaje en español y si son pasajeros o no). */
export function traducir(errorAsistente, limite, e) {
  const msg = String(e?.message || '');
  if (limite || errorAsistente === 'rate_limit' || /usage limit|limit reached|rate.?limit|credits_required/i.test(msg)) {
    const hasta = limite?.resetsAt ? new Date(limite.resetsAt * (limite.resetsAt < 1e12 ? 1000 : 1)) : null;
    return errorIA('limite_plan', MENSAJES.limite_plan, { status: 429, hasta: hasta && !Number.isNaN(+hasta) ? hasta.toISOString() : null });
  }
  if (errorAsistente === 'authentication_failed' || errorAsistente === 'oauth_org_not_allowed' || /not logged in|please run \/login|login expired|invalid api key|authentication/i.test(msg)) return errorIA('sin_sesion', MENSAJES.sin_sesion);
  if (errorAsistente === 'billing_error' || errorAsistente === 'account_on_hold') return errorIA('cuenta', MENSAJES.cuenta);
  if (errorAsistente === 'overloaded') return Object.assign(new Error('overloaded'), { status: 529 });
  if (errorAsistente === 'server_error') return Object.assign(new Error('Error de los servidores de Claude'), { status: 500 });
  return e || new Error('Error de Claude: ' + (errorAsistente || 'desconocido'));
}

/**
 * Estado de la sesión de Claude Code del portátil con «claude auth status» (JSON).
 * Nunca se leen ni se guardan los tokens: solo si hay sesión y de qué tipo.
 * @param {{rutaCli:string, ejecutar?: (cmd:string, args:string[], op:any) => Promise<{codigo:number, salida:string}>}} o
 * @returns {Promise<{estado:'conectada'|'sin_sesion'|'no_es_plan'|'sin_cli'|'desconocido', plan:string|null, metodo:string|null}>}
 */
export async function estadoCuenta(o) {
  const ejecutar = o.ejecutar || ((cmd, args, op) => new Promise(ok => {
    execFile(cmd, args, op, (err, stdout) => ok({ codigo: err ? (typeof err.code === 'number' ? err.code : -1) : 0, salida: String(stdout || ''), noExiste: err?.code === 'ENOENT' }));
  }));
  const r = await ejecutar(o.rutaCli, ['auth', 'status'], { env: entornoSinClaves(o.env || process.env), timeout: 15000, windowsHide: true, shell: process.platform === 'win32' });
  if (r.noExiste) return { estado: 'sin_cli', plan: null, metodo: null };
  let j = null; try { j = JSON.parse(r.salida.slice(r.salida.indexOf('{'))); } catch { /* */ }
  if (!j) return { estado: r.codigo === 1 ? 'sin_sesion' : 'desconocido', plan: null, metodo: null };
  const metodo = j.authMethod || null, plan = j.subscriptionType || null;
  const correo = j.email || j.emailAddress || j.account?.email || j.account?.emailAddress || null; // para saber QUÉ cuenta hay (solo se enseña en el portátil)
  if (j.loggedIn === false || metodo === 'none' || r.codigo === 1) return { estado: 'sin_sesion', plan: null, metodo, correo: null };
  if (metodo === 'claude.ai' || metodo === 'oauth_token') return { estado: 'conectada', plan, metodo, correo };
  return { estado: 'no_es_plan', plan, metodo, correo };
}

/**
 * Cierra la sesión de Claude Code del portátil («claude auth logout»). No toca .env ni claves de API.
 * @param {{rutaCli:string, ejecutar?: Function}} o
 * @returns {Promise<{ok:boolean, mensaje:string}>}
 */
export async function cerrarSesion(o) {
  const ejecutar = o.ejecutar || ((cmd, args, op) => new Promise(ok => {
    execFile(cmd, args, op, (err, stdout, stderr) => ok({ codigo: err ? (typeof err.code === 'number' ? err.code : -1) : 0, salida: String(stdout || '') + String(stderr || ''), noExiste: err?.code === 'ENOENT' }));
  }));
  const r = await ejecutar(o.rutaCli, ['auth', 'logout'], { env: entornoSinClaves(o.env || process.env), timeout: 20000, windowsHide: true, shell: process.platform === 'win32' });
  if (r.noExiste) return { ok: false, mensaje: 'Falta Claude Code: ejecuta Iniciar.bat con internet para instalarlo.' };
  return r.codigo === 0 ? { ok: true, mensaje: 'Sesión cerrada.' } : { ok: false, mensaje: 'No se pudo cerrar la sesión: ' + r.salida.trim().slice(0, 200) };
}

/**
 * Abre en el portátil la ventana de inicio de sesión («Conectar cuenta Claude.bat»), para entrar con otra cuenta.
 * Es una ventana nueva y visible: quien esté en el portátil sigue los pasos (navegador, autorizar, Intro).
 * @param {{rutaBat:string, rutaCli:string, plataforma?:string, lanzar?: Function}} o
 * @returns {{ok:boolean, mensaje:string}}
 */
export function abrirInicioSesion(o) {
  const plataforma = o.plataforma || process.platform;
  if (plataforma !== 'win32') return { ok: false, mensaje: `En este sistema, abre una terminal y ejecuta: "${o.rutaCli}" auth login --claudeai` };
  const lanzar = o.lanzar || ((cmd, args, op) => { const h = spawn(cmd, args, op); h.on('error', () => {}); h.unref(); });
  // start "" "…\Conectar cuenta Claude.bat": ventana nueva; las comillas, tal cual (windowsVerbatimArguments).
  lanzar('cmd.exe', ['/c', `start "" "${o.rutaBat}"`], { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true });
  return { ok: true, mensaje: 'Se ha abierto en el portátil la ventana «Conectar la cuenta de Claude»: sigue sus pasos.' };
}

/** Texto para la ventana negra. */
export function textoCuenta(c) {
  const plan = c.plan ? ` (plan ${String(c.plan).replace(/^./, x => x.toUpperCase())})` : '';
  return {
    conectada: `  Cuenta Claude: conectada${plan} ✔`,
    sin_sesion: '  ✖ Cuenta Claude: sin sesión. Ejecuta «Conectar cuenta Claude.bat» (en la carpeta del proyecto).',
    no_es_plan: '  ✖ Cuenta Claude: la sesión es de Console o de clave de API (se cobraría aparte). Ejecuta «Conectar cuenta Claude.bat» y entra con la cuenta del plan Pro.',
    sin_cli: '  ✖ Cuenta Claude: falta Claude Code. Ejecuta Iniciar.bat con internet para instalarlo.',
    desconocido: '  Cuenta Claude: no se ha podido comprobar (se intentará al usar la IA).',
  }[c.estado];
}
