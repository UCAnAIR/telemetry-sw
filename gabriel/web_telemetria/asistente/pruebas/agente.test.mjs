// Modo «suscripción» (plan de Claude con el Agent SDK), con un SDK falso: sin red ni Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, json, leerSSE, contexto, vuelo } from './ayudas.mjs';
import { sdkFalso, zFalso } from './sdk_falso.mjs';
import { crearClienteAgente, formaZod, entornoSinClaves, estadoCuenta, cerrarSesion, abrirInicioSesion, PROHIBIDAS, MENSAJES } from '../lib/agente.mjs';
import { DEFINICIONES } from '../lib/herramientas.mjs';
import { crearConfig } from '../lib/config.mjs';
import { esPasajero } from '../lib/ia.mjs';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const put = (s, ruta, cuerpo, cab = {}) => s.pedir(ruta, { method: 'PUT', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(cuerpo) });
const otraIP = { 'x-ip-prueba': '192.168.43.20' };
const conectada = async () => ({ estado: 'conectada', plan: 'pro', metodo: 'claude.ai' });
/** Asistente en modo suscripción con el SDK falso. */
async function montarSus(guion, { env = {}, cuenta = conectada, internet = true } = {}) {
  const sdk = sdkFalso(guion);
  const s = await montar({ env: { ANTHROPIC_API_KEY: '', ...env }, internet, clienteIA: crearClienteAgente({ cargar: sdk.piezas, env: { ...process.env, ANTHROPIC_API_KEY: 'sk-no-debe-llegar', ANTHROPIC_AUTH_TOKEN: 'tampoco', PATH: process.env.PATH } }), estadoCuenta: cuenta });
  return { ...s, sdk };
}

test('configuración: sin clave → suscripción (sonnet, solo el portátil); con clave → API', () => {
  const c = crearConfig({});
  assert.equal(c.iaModo, 'suscripcion'); assert.equal(c.iaModelo, 'sonnet'); assert.equal(c.iaCompartida, false);
  assert.equal(crearConfig({ ANTHROPIC_API_KEY: 'k' }).iaModo, 'api');
  assert.equal(crearConfig({ IA_MODELO: 'opus', IA_COMPARTIDA: 'si' }).iaCompartida, true);
  assert.equal(crearConfig({ IA_MODELO: 'opus' }).iaModelo, 'opus');
});

test('formaZod traduce los esquemas de nuestras herramientas', () => {
  const get = DEFINICIONES.find(d => d.name === 'get_serie');
  const f = formaZod(zFalso, get.input_schema);
  assert.ok(Object.keys(f).length >= 3);
  for (const v of Object.values(f)) assert.ok(v.tipo);
  const id = formaZod(zFalso, DEFINICIONES.find(d => d.name === 'get_vuelo').input_schema).id;
  assert.equal(id.tipo, 'string'); assert.equal(id.opcional, false);
});

test('suscripción: streaming, nuestras herramientas, sin herramientas de Claude Code y sin claves en el entorno del hijo', async () => {
  let resultadoHerr = null;
  const s = await montarSus([{ pasos: [{ herramienta: 'get_resultados', resultado: r => { resultadoHerr = r; } }, { texto: '**Resumen**\nEl despegue fue de 17,1 m. Todo correcto en este vuelo de prueba.' }] }]);
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/resumen', json({ contexto: contexto() })));
    const tipos = ev.map(e => e.ev);
    assert.equal(tipos[0], 'inicio'); assert.equal(ev[0].datos.modelo, 'sonnet');
    assert.ok(tipos.filter(t => t === 'texto').length >= 5, 'llega en trozos: ' + tipos.join());
    assert.ok(tipos.includes('herramienta'));
    const fin = ev.find(e => e.ev === 'fin').datos;
    assert.match(fin.texto, /17,1 m/);
    assert.match(resultadoHerr.content[0].text, /resultados/);
    const op = s.sdk.llamadas[0].options;
    assert.deepEqual(op.tools, []);
    assert.deepEqual(op.settingSources, []);
    assert.equal(op.permissionMode, 'dontAsk');
    assert.equal(op.persistSession, false);
    assert.ok(op.maxTurns <= 10);
    assert.ok(op.allowedTools.length === DEFINICIONES.length && op.allowedTools.every(n => n.startsWith('mcp__ucaair__')));
    for (const h of ['Bash', 'Read', 'Write', 'Edit', 'WebFetch', 'WebSearch', 'Task', 'Glob', 'Grep']) assert.ok(op.disallowedTools.includes(h), h);
    assert.equal(op.env.ANTHROPIC_API_KEY, undefined); assert.equal(op.env.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.ok(op.env.PATH);
    assert.match(op.cwd, /ucaair-ia-/);
    assert.match(op.systemPrompt, /UCA&Air/);
    assert.deepEqual(await (await op.canUseTool('Bash', {})).behavior, 'deny');
    // el resumen queda apuntado sin coste (el plan no se paga por tokens)
    const est = await (await s.pedir('/api/estado')).json();
    assert.equal(est.iaModo, 'suscripcion'); assert.equal(est.cuenta.estado, 'conectada'); assert.equal(est.cuenta.plan, 'pro'); assert.ok(!est.cuenta.correo);
    assert.equal(est.iaPermitida, true); assert.equal(est.ia, 'claude');
  } finally { await s.cerrar(); }
});

test('entorno del hijo: se quitan ANTHROPIC_API_KEY y ANTHROPIC_AUTH_TOKEN; nada más', () => {
  const e = entornoSinClaves({ ANTHROPIC_API_KEY: 'a', ANTHROPIC_AUTH_TOKEN: 'b', PATH: '/x', HOME: '/h' });
  assert.deepEqual(e, { PATH: '/x', HOME: '/h' });
  assert.ok(PROHIBIDAS.includes('Bash'));
});

test('sin sesión: mensaje claro, no se reintenta y no se encola', async () => {
  const s = await montarSus([{ pasos: [{ error: 'authentication_failed' }] }]);
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'hola' }] })));
    const err = ev.find(e => e.ev === 'error').datos;
    assert.equal(err.codigo, 'sin_sesion'); assert.match(err.mensaje, /Conectar cuenta Claude\.bat/);
    assert.equal(s.sdk.llamadas.length, 1, 'no reintenta');
  } finally { await s.cerrar(); }
  // y si «claude auth status» dice que no hay sesión, ni se llama
  const s2 = await montarSus([{ pasos: [{ texto: 'no' }] }], { cuenta: async () => ({ estado: 'sin_sesion', plan: null }) });
  try {
    const r = await s2.pedir('/api/ia/resumen', json({ contexto: contexto() }));
    assert.equal(r.status, 503); assert.match((await r.json()).error, /Conectar cuenta Claude/);
    const est = await (await s2.pedir('/api/estado')).json();
    assert.equal(est.cuenta.estado, 'sin_sesion'); assert.equal(est.clave, false); assert.equal(est.ia, 'ninguna');
    assert.equal(s2.sdk.llamadas.length, 0);
  } finally { await s2.cerrar(); }
});

test('sesión de Console o con clave (se cobraría por API): se para', async () => {
  const s = await montarSus([{ apiKeySource: '/login managed key', pasos: [{ texto: 'no debería salir' }] }]);
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'hola' }] })));
    const err = ev.find(e => e.ev === 'error').datos;
    assert.equal(err.codigo, 'no_es_plan'); assert.ok(!ev.some(e => e.ev === 'texto'));
  } finally { await s.cerrar(); }
});

test('plan agotado: a la cola con reintento a la hora, sin bucles', async () => {
  const s = await montarSus([{ pasos: [{ limite: { resetsAt: Math.floor(Date.now() / 1000) + 7200 } }] }]);
  try {
    await put(s, '/api/vuelos/v1', vuelo('v1'));
    const ev = await leerSSE(await s.pedir('/api/ia/resumen', json({ contexto: contexto(), vueloId: 'v1' })));
    const err = ev.find(e => e.ev === 'error').datos;
    assert.equal(err.codigo, 'limite_plan'); assert.equal(err.enCola, true);
    assert.match(err.mensaje, /Se ha agotado el uso de tu plan Pro por ahora; se reintentará más tarde/);
    assert.equal(esPasajero({ codigo: 'limite_plan', status: 429 }), false);
    const est = await (await s.pedir('/api/estado')).json();
    assert.ok(Date.parse(est.planAgotadoHasta) > Date.now() + 7000e3, 'espera hasta que se renueve: ' + est.planAgotadoHasta);
    // la cola no vuelve a llamar mientras tanto
    for (let i = 0; i < 5; i++) { await s.a.procesarCola(); await esperar(5); }
    assert.equal(s.sdk.llamadas.length, 1);
    assert.equal(s.a.cola()[0].estado, 'pendiente');
    // una petición nueva tampoco llama: va directa a la cola con el mismo aviso
    const r = await s.pedir('/api/ia/revision', json({ contexto: contexto(), vueloId: 'v1' }));
    assert.equal(r.status, 202); const j = await r.json();
    assert.equal(j.motivo, 'limite_plan'); assert.match(j.mensaje, /plan Pro/);
    assert.equal(s.sdk.llamadas.length, 1);
    // el chat no se puede dejar en cola
    const c = await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'hola' }] }));
    assert.equal(c.status, 503); assert.match((await c.json()).error, /plan Pro/);
  } finally { await s.cerrar(); }
});

test('IA_COMPARTIDA=no (por defecto): solo el portátil lanza la IA; los demás ven lo hecho', async () => {
  const s = await montarSus([{ pasos: [{ texto: 'Resumen del portátil' }] }]);
  try {
    const r = await s.pedir('/api/ia/resumen', { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: JSON.stringify({ contexto: contexto() }) });
    assert.equal(r.status, 403); const j = await r.json();
    assert.equal(j.codigo, 'ia_personal'); assert.match(j.error, /cuenta personal de Daniel/);
    for (const ruta of ['/api/ia/chat', '/api/ia/comparar', '/api/ia/revision', '/api/ia/forzar']) {
      assert.equal((await s.pedir(ruta, { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: '{}' })).status, 403, ruta);
    }
    const est = await (await s.pedir('/api/estado', { headers: otraIP })).json();
    assert.equal(est.iaPermitida, false); assert.equal(est.iaCompartida, false);
    // desde el portátil sí
    const ev = await leerSSE(await s.pedir('/api/ia/resumen', json({ contexto: contexto() })));
    assert.ok(ev.some(e => e.ev === 'fin'));
    // la SD cargada en otro dispositivo: el análisis automático espera a que lo confirme el portátil
    await put(s, '/api/vuelos/v2', vuelo('v2'));
    const so = await s.pedir('/api/ia/solicitar', { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: JSON.stringify({ vueloId: 'v2', tipos: ['resumen', 'revision_sd'], contexto: contexto() }) });
    assert.equal(so.status, 202); const sj = await so.json();
    assert.equal(sj.confirmar, true);
    await s.a.procesarCola(); await esperar(20);
    assert.deepEqual(s.a.cola().map(t => t.estado), ['espera_confirmacion', 'espera_confirmacion']);
    assert.equal(s.sdk.llamadas.length, 1, 'no se ha llamado a la IA sin confirmar');
    assert.equal((await s.pedir(`/api/ia/cola/${sj.trabajos[0]}/confirmar`, { method: 'POST', headers: otraIP })).status, 403);
    for (const id of sj.trabajos) assert.equal((await s.pedir(`/api/ia/cola/${id}/confirmar`, { method: 'POST' })).status, 200);
    for (let i = 0; i < 100 && s.a.cola().some(t => t.estado !== 'listo'); i++) await esperar(20);
    assert.deepEqual(s.a.cola().map(t => t.estado), ['listo', 'listo']);
    assert.equal((await (await s.pedir('/api/vuelos/v2')).json()).summary, 'Resumen del portátil');
  } finally { await s.cerrar(); }
});

test('IA_COMPARTIDA=si: los demás dispositivos también pueden (con el PIN si lo hay)', async () => {
  const s = await montarSus([{ pasos: [{ texto: 'Hola desde el móvil' }] }], { env: { IA_COMPARTIDA: 'si' } });
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/chat', { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: JSON.stringify({ mensajes: [{ role: 'user', content: 'hola' }] }) }));
    assert.match(ev.find(e => e.ev === 'fin').datos.texto, /móvil/);
    assert.equal((await (await s.pedir('/api/estado', { headers: otraIP })).json()).iaPermitida, true);
    await put(s, '/api/vuelos/v3', vuelo('v3'));
    const sj = await (await s.pedir('/api/ia/solicitar', { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: JSON.stringify({ vueloId: 'v3', tipos: ['resumen'], contexto: contexto() }) })).json();
    assert.equal(sj.confirmar, false);
  } finally { await s.cerrar(); }
});

test('chat con varios turnos: se manda como una sola conversación', async () => {
  const s = await montarSus([{ pasos: [{ texto: 'Vale.' }] }]);
  try {
    await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'primera' }, { role: 'assistant', content: 'respuesta' }, { role: 'user', content: 'segunda' }] })));
    const pr = s.sdk.llamadas[0].prompt;
    assert.match(pr, /USUARIO: .*primera/s); assert.match(pr, /ASISTENTE: respuesta/); assert.match(pr, /segunda$/);
  } finally { await s.cerrar(); }
});

test('estado de la cuenta con «claude auth status» (sin leer tokens)', async () => {
  const con = (codigo, salida, extra = {}) => async (cmd, args, op) => { assert.deepEqual(args, ['auth', 'status']); assert.equal(op.env.ANTHROPIC_API_KEY, undefined); return { codigo, salida, ...extra }; };
  assert.deepEqual(await estadoCuenta({ rutaCli: 'claude', env: { ANTHROPIC_API_KEY: 'x' }, ejecutar: con(0, '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}') }), { estado: 'conectada', plan: 'pro', metodo: 'claude.ai', correo: null });
  assert.equal((await estadoCuenta({ rutaCli: 'claude', ejecutar: con(0, '{"loggedIn":true,"authMethod":"claude.ai","email":"amigo@ejemplo.es"}') })).correo, 'amigo@ejemplo.es');
  assert.equal((await estadoCuenta({ rutaCli: 'claude', ejecutar: con(1, '{"loggedIn":false,"authMethod":"none"}') })).estado, 'sin_sesion');
  assert.equal((await estadoCuenta({ rutaCli: 'claude', ejecutar: con(0, '{"loggedIn":true,"authMethod":"api_key"}') })).estado, 'no_es_plan');
  assert.equal((await estadoCuenta({ rutaCli: 'claude', ejecutar: con(-1, '', { noExiste: true }) })).estado, 'sin_cli');
  assert.equal((await estadoCuenta({ rutaCli: 'claude', ejecutar: con(1, 'Not logged in') })).estado, 'sin_sesion');
});

test('modo clave de API: sigue igual (y las restricciones de la suscripción no se aplican)', async () => {
  const s = await montar({ guion: [{ texto: 'Por API' }] });
  try {
    const ev = await leerSSE(await s.pedir('/api/ia/chat', { method: 'POST', headers: { 'content-type': 'application/json', ...otraIP }, body: JSON.stringify({ mensajes: [{ role: 'user', content: 'hola' }] }) }));
    assert.match(ev.find(e => e.ev === 'fin').datos.texto, /Por API/);
    const est = await (await s.pedir('/api/estado')).json();
    assert.equal(est.iaModo, 'api'); assert.equal(est.cuenta, null); assert.equal(est.iaPermitida, true);
    assert.equal(s.cliente.llamadas[0].model, 'claude-sonnet-5-5');
  } finally { await s.cerrar(); }
});

test('mensajes: sin sesión y plan agotado dicen qué hacer', () => {
  assert.match(MENSAJES.sin_sesion, /Conectar cuenta Claude\.bat/);
  assert.equal(MENSAJES.limite_plan, 'Se ha agotado el uso de tu plan Pro por ahora; se reintentará más tarde.');
});

test('cuenta de Claude: cerrar sesión y entrar con otra (solo desde el portátil; el plan agotado era de la otra)', async () => {
  // Ayudantes: logout y abrir la ventana, sin ejecutar nada de verdad.
  const llam = [];
  const r = await cerrarSesion({ rutaCli: 'claude', env: { ANTHROPIC_API_KEY: 'x' }, ejecutar: async (cmd, args, op) => { llam.push(args); assert.equal(op.env.ANTHROPIC_API_KEY, undefined); return { codigo: 0, salida: '' }; } });
  assert.equal(r.ok, true); assert.deepEqual(llam[0], ['auth', 'logout']);
  const lanz = [];
  const a = abrirInicioSesion({ rutaCli: 'claude', rutaBat: 'C:\\UCA\\Conectar cuenta Claude.bat', plataforma: 'win32', lanzar: (c, args, op) => lanz.push({ c, args, op }) });
  assert.equal(a.ok, true); assert.equal(lanz[0].c, 'cmd.exe'); assert.match(lanz[0].args[1], /start "" "C:\\UCA\\Conectar cuenta Claude\.bat"/); assert.equal(lanz[0].op.windowsVerbatimArguments, true);
  assert.equal(abrirInicioSesion({ rutaCli: 'claude', rutaBat: 'x', plataforma: 'linux', lanzar: () => assert.fail('no debe lanzar') }).ok, false);

  // Servidor: estado de la cuenta cambia de A → sin sesión → B.
  let actual = { estado: 'conectada', plan: 'pro', metodo: 'claude.ai', correo: 'dani@ejemplo.es' };
  let cerradas = 0, abiertas = 0;
  const s = await montar({ env: { ANTHROPIC_API_KEY: '' }, estadoCuenta: async () => actual,
    cerrarSesionCuenta: async () => { cerradas++; actual = { estado: 'sin_sesion', plan: null, metodo: 'none', correo: null }; return { ok: true, mensaje: 'Sesión cerrada.' }; },
    abrirInicioSesion: () => { abiertas++; return { ok: true, mensaje: 'Ventana abierta' }; } });
  try {
    let est = await (await s.pedir('/api/estado')).json();
    assert.equal(est.cuenta.correo, 'dani@ejemplo.es'); // el portátil sí ve qué cuenta hay
    // Un móvil no puede cerrar la sesión ni abrir la ventana.
    assert.equal((await s.pedir('/api/cuenta/cerrar', { method: 'POST', headers: otraIP })).status, 403);
    assert.equal((await s.pedir('/api/cuenta/conectar', { method: 'POST', headers: otraIP })).status, 403);
    assert.equal(cerradas + abiertas, 0);
    // Desde el portátil: cerrar.
    const rc = await s.pedir('/api/cuenta/cerrar', { method: 'POST' });
    assert.equal(rc.status, 200); assert.equal((await rc.json()).cuenta.estado, 'sin_sesion'); assert.equal(cerradas, 1);
    est = await (await s.pedir('/api/estado')).json(); assert.equal(est.cuenta.estado, 'sin_sesion');
    // Abrir la ventana para la otra cuenta.
    const ra = await s.pedir('/api/cuenta/conectar', { method: 'POST' }); assert.equal(ra.status, 200); assert.equal(abiertas, 1);
    // Desde otra web (origen no permitido) tampoco.
    assert.equal((await s.pedir('/api/cuenta/cerrar', { method: 'POST', headers: { origin: 'https://malo.example' } })).status, 403);
  } finally { await s.cerrar(); }
});

test('chat con adjuntos (CSV, imagen, STL) y con modelo y esfuerzo elegidos en la web', async () => {
  // STL binario mínimo: un triángulo de 0..100 mm
  const stl = Buffer.alloc(84 + 50); stl.writeUInt32LE(1, 80);
  [0, 0, 1, 0, 0, 0, 100, 0, 0, 0, 100, 0].forEach((v, i) => stl.writeFloatLE(v, 84 + i * 4));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const csv = Array.from({ length: 1000 }, (_, i) => `${i};${i * 2}`).join('\n');
  const s = await montarSus([{ pasos: [{ herramienta: 'get_adjunto_chat', entrada: { nombre: 'datos.csv', desde_linea: 990, lineas: 20 } }, { herramienta: 'get_adjunto_chat', entrada: { nombre: 'foto.png' } }, { texto: 'Visto.' }] }]);
  try {
    const adjuntos = [{ nombre: 'datos.csv', datos: Buffer.from(csv).toString('base64') }, { nombre: 'foto.png', datos: png.toString('base64') }, { nombre: 'ala.stl', datos: stl.toString('base64') }];
    const ev = await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: '¿Qué hay en los archivos?' }], adjuntos, modelo: 'opus', esfuerzo: 'high' })));
    assert.equal(ev.find(e => e.ev === 'fin')?.datos.texto, 'Visto.');
    assert.equal(ev.find(e => e.ev === 'inicio').datos.modelo, 'opus');
    const op = s.sdk.llamadas[0].options;
    assert.equal(op.model, 'opus'); assert.equal(op.effort, 'high');
    assert.ok(op.allowedTools.includes('mcp__ucaair__get_adjunto_chat'));
    assert.match(s.sdk.llamadas[0].prompt, /get_adjunto_chat/); assert.match(s.sdk.llamadas[0].prompt, /ala\.stl/); assert.match(s.sdk.llamadas[0].prompt, /"triangulos":1|triangulos/);
    // modelo o esfuerzo no válidos: se usa lo de siempre y sin «effort»
    await leerSSE(await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'x' }], modelo: 'gpt', esfuerzo: 'turbo' })));
    const op2 = s.sdk.llamadas.at(-1).options; assert.equal(op2.model, 'sonnet'); assert.equal(op2.effort, undefined);
    // adjuntos no admitidos o demasiados
    const r1 = await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'x' }], adjuntos: [{ nombre: 'virus.exe', datos: 'AAAA' }] }));
    assert.equal(r1.status, 400); assert.match((await r1.json()).error, /no admitido/);
    const r2 = await s.pedir('/api/ia/chat', json({ mensajes: [{ role: 'user', content: 'x' }], adjuntos: Array.from({ length: 11 }, (_, i) => ({ nombre: `a${i}.txt`, datos: 'aG9sYQ==' })) }));
    assert.equal(r2.status, 413);
  } finally { await s.cerrar(); }
});
