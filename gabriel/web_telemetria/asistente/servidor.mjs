// ============================================================================
//  Gabriel · UCA&Air · Asistente local (portátil del equipo)
//  Arranque:  npm install   (una vez, con internet)
//             npm start
//  Qué hace:
//   - Sirve la web de telemetría a todos los que estén en la misma red WiFi.
//   - Lee la estación de tierra por USB y reenvía la telemetría en vivo.
//   - Guarda los vuelos en disco y habla con Claude (necesita internet).
// ============================================================================
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { leerEnv, crearConfig } from './lib/config.mjs';
import { crearAsistente, VERSION } from './lib/app.mjs';
import { crearClienteClaude, hayInternet, verificarClave } from './lib/ia.mjs';
import { crearClienteAgente, estadoCuenta, textoCuenta, cerrarSesion, abrirInicioSesion } from './lib/agente.mjs';
import { crearFuenteSerieReal } from './lib/serie.mjs';
import { generarQR, qrTexto } from './lib/qr.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
// .env = clave y PIN (secretos); ajustes.env = ajustes sin secretos (p. ej. CARPETA_DATOS).
const config = crearConfig({ ...leerEnv(join(aqui, '.env')), ...leerEnv(join(aqui, 'ajustes.env')), ...process.env });

// Carpeta de los vuelos y las sesiones (p. ej. dentro de Google Drive para ordenador).
let base = aqui, avisoCarpeta = '';
if (config.carpetaDatos) {
  try {
    await mkdir(config.carpetaDatos, { recursive: true });
    const prueba = join(config.carpetaDatos, '.prueba_escritura');
    await writeFile(prueba, 'ok'); await unlink(prueba);
    base = config.carpetaDatos;
  } catch (e) {
    avisoCarpeta = `  ✖ No puedo escribir en ${config.carpetaDatos} (¿está abierto Google Drive para ordenador?).\n    Hoy se guarda en ${aqui}. Abre Google Drive y vuelve a abrir el programa.`;
  }
}

let estadoClave = null;
// Modo suscripción: la CLI de Claude Code instalada en node_modules (para «auth status» y para iniciar sesión).
const rutaCli = join(aqui, 'node_modules', '.bin', process.platform === 'win32' ? 'claude.cmd' : 'claude');
const suscripcion = config.iaModo === 'suscripcion';
const asistente = await crearAsistente({
  config,
  rutas: {
    web: join(aqui, '..', 'web', 'dist', 'telemetria_ucaair.html'),
    vuelos: join(base, 'vuelos'),
    sesiones: join(base, 'sesiones'),
    datos: join(aqui, 'datos'),
  },
  clientesIA: {
    // Con clave: la API. Sin clave: el plan de Claude de la cuenta conectada (Agent SDK, sin claves en el entorno).
    claude: async () => (suscripcion ? crearClienteAgente() : crearClienteClaude(config.claveApi)),
  },
  estadoCuenta: suscripcion ? () => estadoCuenta({ rutaCli }) : undefined,
  alCambiarCuenta: c => console.log(textoCuenta(c) + (c.correo ? ` · ${c.correo}` : '')),
  // Cambiar de cuenta desde la web (☰ → Cuenta de Claude), solo desde el propio portátil.
  cerrarSesionCuenta: suscripcion ? () => cerrarSesion({ rutaCli }) : undefined,
  abrirInicioSesion: suscripcion ? () => abrirInicioSesion({ rutaCli, rutaBat: join(aqui, '..', 'Conectar cuenta Claude.bat') }) : undefined,
  estadoClave: () => estadoClave,
  comprobarInternet: () => hayInternet(),
  obtenerFuenteSerie: crearFuenteSerieReal,
});

asistente.servidor.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n✖ El puerto ${config.puerto} ya está en uso. ¿Tienes el asistente abierto en otra ventana? Ciérrala o cambia PUERTO en .env.\n`);
  else console.error('\n✖ No se pudo arrancar:', e.message);
  process.exit(1);
});

asistente.servidor.listen(config.puerto, config.host, async () => {
  const urls = asistente.urlsInvitacion();
  console.log(`\n  Gabriel · telemetría de vuelo · UCA&Air · v${VERSION}\n  ────────────────────────────────────────`);
  console.log(`  En este portátil:   http://localhost:${config.puerto}`);
  if (config.host === '127.0.0.1') console.log('  (ESCUCHAR_EN=127.0.0.1: los demás dispositivos NO pueden entrar)');
  else if (!urls.length) console.log('  No hay ninguna red local: conecta el portátil al WiFi del móvil y reinicia.');
  for (const u of urls) console.log(`  Compañeros (${u.nombre}): ${u.url}`);
  if (urls.length && config.host !== '127.0.0.1') {
    console.log('\n  Escanead este QR con la cámara del móvil:\n');
    console.log(qrTexto(generarQR(urls[0].url, 'M')).split('\n').map(l => '    ' + l).join('\n'));
  }
  console.log('\n  IA: ' + (suscripcion
    ? `tu plan de Claude (modelo ${config.iaModelo}), ${config.iaCompartida ? 'la pueden lanzar todos (IA_COMPARTIDA=si)' : 'solo se lanza desde este portátil'}`
    : `clave de API, se paga aparte (${config.modelo})`));
  console.log('  Vuelos, aviones y chats en: ' + base);
  console.log('  Mapa: ' + (config.mapaUrl ? 'fuente propia (MAPA_URL)' : 'ortofoto PNOA del IGN') + (config.mapaProxy ? ', reenviado por el portátil (solo en memoria)' : ', la pide cada navegador') + '. No se guarda nada en disco.');
  if (avisoCarpeta) console.log(avisoCarpeta);
  console.log('  PIN: ' + (config.pin ? 'sí (los demás lo necesitan para usar la IA y guardar)' : 'no'));
  console.log('  Estación por USB: ' + (config.puertoSerie === 'no' ? 'desactivada' : config.puertoSerie));
  console.log('\n  Para parar: Ctrl+C\n');
  await asistente.iniciar();
  for (const av of await asistente.conocimiento.cargar().catch(() => [])) console.log('  ✖ Base de conocimiento: ' + av);
  const net = await asistente.internet(true);
  console.log(`  Internet: ${net ? 'sí' : 'no (los resúmenes quedan en cola hasta que vuelva)'}`);
  if (suscripcion) {
    const c = await asistente.verCuenta(true);
    console.log(textoCuenta(c));
    return;
  }
  const comprobarClave = async () => {
    estadoClave = await verificarClave(config.claveApi);
    const txt = { ok: '  Clave de Claude: correcta ✔', mala: '  ✖ Clave de Claude INCORRECTA: revisa ANTHROPIC_API_KEY en .env y vuelve a abrir el programa.', sin_internet: '  Clave de Claude: no se puede comprobar sin internet (se comprobará al volver la conexión).', sin_clave: '  ✖ Falta la clave de Claude: pégala en ANTHROPIC_API_KEY dentro de asistente\\.env.' }[estadoClave];
    console.log(txt);
    if (estadoClave === 'sin_internet') setTimeout(comprobarClave, 60000).unref?.();
  };
  await comprobarClave();
});

asistente.serie.onEstado = (e => { let previo = ''; return est => {
  const t = est.conectado ? `  USB: conectado a ${est.puerto}` : est.error ? `  USB: ${est.error}` : '';
  if (t && t !== previo) { console.log(t); previo = t; }
  asistente.ws.difundirJSON({ tipo: 'serie', serie: { ...est, grabacion: asistente.grabador.estado() } });
}; })();

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { console.log('\n  Cerrando…'); await asistente.cerrar().catch(() => {}); process.exit(0); });
