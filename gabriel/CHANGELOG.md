# Historial de versiones · Gabriel (telemetría de pruebas de vuelo)

Formato: [versión semántica](https://semver.org/lang/es/). Cambia el primer número cuando cambia la forma de trabajar
(otra arquitectura), el segundo cuando hay funciones nuevas y el tercero cuando solo se corrigen fallos.
Todo esto se ha hecho en noviembre de 2026. Las fechas exactas solo constan desde la primera prueba con hardware.

---

## Web y programa del portátil (`web_telemetria/`)

### 2.7.0 · 30/11/2026 · los vuelos se guardan por días
- **Una carpeta por día y, dentro, una por vuelo**: `vuelos/2026-11-28/vuelo1_12h44/`, `vuelo2_13h05/`… (hora de
  Madrid del despegue; «h» porque Windows no admite «:»; los números no se reutilizan al borrar un vuelo). Al día
  siguiente se crea otra carpeta y se vuelve a empezar por `vuelo1`.
- **El `.tlm` de cada vuelo lleva su nombre**: `vuelo1_12h44.tlm` (antes `vivo.tlm`). El CSV no se guarda aparte: se
  saca abriendo el `.tlm` en la web («Abrir sesión .tlm» → «Descargar sesión (CSV)»).
- **La sesión completa** (si se activa su grabación) va a la carpeta del día: `sesion_completa_10h52.tlm`. Ya no hay
  carpeta `sesiones/` aparte.
- **Migración automática al arrancar, sin borrar nada**: las carpetas antiguas `2026-11-28_1244_vuelo01/` pasan a su
  día, numeradas por la hora, y las sesiones de `sesiones/` a su día como `sesion_completa_HHhMM.tlm`.
- Borrar un vuelo lo manda a `vuelos/_papelera/`; el ZIP de la carpeta se llama `2026-11-28_vuelo1_12h44.zip`.
- `LEEME.md` actualizado. Prueba nueva de la migración por días en `pruebas/carpetas.test.mjs` (124/124).

### 2.6.0 · 30/11/2026 · comparar vuelos en vivo, adjuntos en el chat y elegir modelo
- **Comparar vuelos en vivo**: la tabla «Comparación» solo tenía filas de la SD y con vuelos en vivo salía todo «—».
  Ahora cada fila acepta la magnitud de la SD o la del vivo (p. ej. despegue de la SD o por GPS), van agrupadas
  (General, Despegue, Ascenso y planeo, α y cargas, Viento/batería/radio) y solo salen las que tienen algún dato.
  Arriba: tipo, fecha, avión, masa y superficie (del avión si el vuelo no las trae). El L/D sin datos del motor va
  entre paréntesis y lo medido solo con GPS lleva «GPS». La lista de vuelos enseña el despegue GPS.
- **«Comparación de la IA» en texto**: salía como un JSON de avisos porque la IA imitaba la revisión guardada que le
  daba `get_vuelo`. `get_vuelo` ya no la devuelve (solo un recuento) y pone al día la nota antigua de sensores no
  instalados; la petición exige texto y explica cómo tratar falsos despegues; si aun así llega un JSON, la web lo
  enseña como lista.
- **Archivos adjuntos en los chats** (Asistente y Post-vuelo, botón 📎): STL, STEP, CSV, JSON, TXT, MD, imágenes y
  PDF; hasta 10 archivos, 15 MB cada uno y 20 MB en total; las fotos grandes se reducen. La IA los abre con la
  herramienta nueva `get_adjunto_chat` (texto por tramos de líneas, imágenes y PDF a la vista, medidas del STL).
- **Elegir modelo y esfuerzo** bajo cada chat (Haiku, Sonnet u Opus; esfuerzo automático, bajo, medio, alto, muy
  alto o máximo). Se recuerdan en el navegador y valen para el chat, «Resumir» y «Comparar» (también en cola). Con
  el plan de Claude se pasan al Agent SDK (`model`, `effort`). Cada respuesta dice qué modelo y esfuerzo se usaron.
- Pruebas nuevas: `pruebas/agente.test.mjs` (chat con adjuntos, modelo y esfuerzo), `pruebas/ia.test.mjs`
  (`get_adjunto_chat`) y `tests/t10.js` (comparación de vuelos en vivo y chat con adjuntos en el navegador).

### 2.5.0 · 30/11/2026 · Sin falsos despegues · RSSI del LR02
- **Falsos despegues con solo GPS**: la altura del GPS deriva (8–15 m con la caja quieta) y se tomaba por despegue. Sin barómetro, ahora hace falta velocidad de vuelo (> 6 m/s, o subir y a la vez ir a > 3 m/s) durante 3 s. Probado con las grabaciones del 28/11: el vuelo real se detecta; la deriva en tierra, no.
- **No gasta IA en lo que no parece un vuelo**: si al terminar no llega a 7 m/s, 8 m de altura o 15 s en el aire, se guarda como «Posible falso despegue» y la IA **no** lo resume ni lo revisa sola (se puede pedir a mano).
- **RSSI del LR02 de tierra**: si se activa `AT+DRSSI1` en el LR02 de tierra (si su firmware lo tiene; ver guía, apartado 4.2b), el programa lo reconoce solo y lo guarda en la columna `rssi` (CSV, vivo.tlm, enlace). Sin activarlo, todo sigue igual. El LR02 no da SNR.
- Pruebas nuevas: `pruebas/falsos_rssi.test.mjs` (121/121).

### 2.4.2 · 30/11/2026 · La lista de vuelos se actualiza sola
- El asistente vuelve a mirar la carpeta de vuelos cada vez que se piden (web, IA): una carpeta de vuelo copiada a mano (p. ej. un vuelo que se guardó en el portátil porque el Drive no estaba disponible) aparece sin reiniciar el programa.
- Prueba nueva en `pruebas/carpetas.test.mjs`.

### 2.4.1 · 29/11/2026 · Post-vuelo acepta la grabación en vivo
- Al cargar en Post-vuelo el CSV de la grabación en vivo (el que se descarga de «En vivo») ya no sale «Faltan columnas: az, gy, p_pa»: se reconoce y se analiza con lo que trae (GPS y enlace), igual que «Analizar lo recibido», y explica qué no se puede calcular sin la SD (ángulo de ataque, polar, C_L).
- Prueba nueva: `tests/t9.js`.

### 2.4.0 · 29/11/2026 · tras el primer vuelo real
- **Menú ☰ → Guardar archivos → «Descargar todo junto (ZIP)»**: un solo ZIP con la sesión en vivo (CSV), los
  resultados, todas las gráficas con datos (CSV e imagen PNG, en «gráficas en vivo» y «gráficas del vuelo»),
  todos los vuelos (JSON) y, si el vuelo está guardado en el portátil, su carpeta completa. Funciona también
  desde el móvil.
- **Sensores no instalados**: los que la caja no detecta al arrancar ya no salen como fallo en la revisión de la
  IA. La nota para la IA dice que es lo previsto, y `filtrarRevisionSensores` quita los avisos que solo dicen que
  faltan (también en vuelos ya guardados). Si un sensor que funcionaba falla en vuelo, el aviso se mantiene.
- **Planeos con solo GPS**: sin acelerador ni corriente, los tramos de bajada automáticos salen como
  «descensos (motor desconocido)» y no cuentan para «Mejor planeo (L/D)». Con marcas, INA219 o receptor, igual que antes.
- Pruebas nuevas en `pruebas/capacidades.test.mjs` (filtro de la revisión con el caso del primer vuelo y descensos sin motor conocido).

### 2.3.2 · 27/11/2026 · icono de Gabriel
- Icono propio: trompeta entre dos alas, emitiendo ondas (`web/assets/gabriel.svg`, `.ico` y `.png`).
- Es el icono de la pestaña del navegador y del acceso directo «Gabriel» (`Instalar.bat`).
- Nuevo `Crear acceso directo Gabriel.bat`, para rehacer el acceso directo con el icono sin reinstalar.

### 2.3.1 · 27/11/2026 · el proyecto se llama Gabriel
- Nombre del proyecto: **Gabriel** (el arcángel mensajero). Aparece en la pestaña y la cabecera de la web y en la consola.
- `Instalar.bat` crea el acceso directo «Gabriel»; la ventana de la consola se titula «Gabriel - UCA&Air Telemetria».
- En el repositorio, la carpeta pasa de `telemetria_pruebas_vuelo/` a `gabriel/`.

### 2.3.0 · 27/11/2026 · primera prueba con hardware real
- **Cambio de cuenta de Claude desde la web** (☰ → Cuenta de Claude, solo desde el portátil): enseña qué cuenta
  está conectada y permite **cerrar sesión** o **entrar con otra cuenta** (por ejemplo, la de un compañero si se
  acaba el plan). Al cambiar de cuenta se borra el aviso de «plan agotado» de la anterior.
- Recibe por radio la caja nueva (ESP32-C3 + GPS M10 + DX-LR02) a través del adaptador USB, sin estación con ESP.
- La plantilla `.env.example` ya no fija `BAUDIOS=115200`, que impedía encontrar el LR02 (va a 9600).
- `ajustes.env` en `.gitignore`.
- Prueba nueva en el navegador: `tests/t8.js` (cambio de cuenta).

### 2.2.0 · un solo producto para cualquier combinación de sensores
- ☰ → **Sensores conectados**: qué lleva la caja y cómo va cada sensor. Se vuela con lo que haya y se calcula lo que
  se pueda (cada cálculo tiene alternativas: v_z con barómetro + GPS → solo barómetro → solo GPS, etc.).
- **Fijar referencias en tierra**: altura del suelo, casa, hora 0, rumbo de pista, cabeceo y alabeo en reposo,
  cuerda, sesgo del giróscopo, cero de corriente y QFE. Automático o a mano, elemento a elemento, con «Deshacer».
- Aviso de **dispersión** (triángulo rojo o ámbar) cuando las muestras oscilan mucho, y **mini-gráfica** con todas
  las muestras (leyenda: un clic deja solo una; más clics van sumando).
- **Eventos automático / manual** (interruptor en ☰): en manual, el ayudante solo marca el comienzo de cada
  maniobra; acaba al marcar la siguiente. Botón «Vuelo normal».
- En vivo: mapa (2/3) y eventos (1/3) en la misma fila, con las fases debajo.
- Protocolo 2 de la caja (tramas binarias con máscara de campos y CRC-16, y trama de estado de sensores cada 5 s);
  el portátil detecta solo el formato y los baudios (115 200 o 9600).

### 2.1.0 · diseño, aviones y revisión con IA
- Diseño con los colores de la marca, modo noche con los complementarios, icono de avión en la trayectoria,
  menús contextuales al pasar el ratón y **horizonte artificial** nuevo.
- **Fichas de avión** (con duplicar), biblioteca de **motores y baterías**, «Importar medidas desde STL», contexto
  del vuelo y adjuntos (fotos, CATIA → STL).
- **Revisión de valores con IA** (puntos rojos y ámbar con la explicación al pasar el ratón), **solo dos veces por
  vuelo**: al aterrizar y al cargar la SD.
- Menú ☰: «Forzar análisis con IA», resúmenes, interruptores de la revisión, guardar archivos, fórmulas y sensores.
- Barra de uso de la IA (tokens). Chat con la IA sobre los vuelos.
- GPS nuevo: HGLRC M100-5883 (u-blox M10, 10 Hz, UBX, brújula QMC5883).

### 2.0.0 · el portátil hace de servidor
- **Asistente en el portátil** (Node.js): sirve la web a los móviles del equipo por el hotspot, guarda los vuelos y
  hace de puente con la estación de tierra por USB.
- **IA solo con internet** y con el **plan Pro** de la cuenta de Claude conectada (sin facturar aparte). Trabajos en
  cola si no hay red o se agota el plan.
- Guardado en **Google Drive** (una carpeta por vuelo: `AAAA-MM-DD_HHMM_vueloNN`).
- Mapa de satélite temporal (no se guarda en disco), centrado en el portátil.
- Datos en vivo y de la SD guardados juntos como un solo vuelo («Esperando la SD»).
- `Instalar.bat`, `Iniciar.bat` y `Conectar cuenta Claude.bat`.

### 1.x · web suelta
- Primera web de telemetría en un único archivo HTML, con simulador de vuelo y cálculos aerodinámicos
  (α, C_L, L/D, viento por círculo completo).

---

## Firmware de la caja del avión (`firmware/caja_avion/`)

### 2.0 · 27/11/2026 · probado en placa
- Placa ESPC3-12 V1.0 (ESP32-C3 con chip USB CH340), GPS HGLRC M100-5883 y DX-LR02-433T22D.
- Configura el LR02 en modo legal en **cada arranque** (10 dBm, canal 01 = 434,4 MHz, SF7/125 kHz), le pregunta qué
  tiene guardado y **solo emite si lo confirma**. No compila si se ponen valores ilegales.
- **UART1 compartida**: entrada = GPS (IO5), salida = LR02 (IO4), a 9600 baudios (GPS a 5 Hz). La UART por
  software se probó y el LR02 no la entiende.
- Arreglos de esta primera prueba: vigilancia de sensores (marcaba fallo justo al recibir un dato bueno), espacio
  de recepción del GPS (4096 B), `+++` con fin de línea, órdenes por USB que no se leían bien, plan B del GPS (lee
  NMEA o UBX sin la librería) y diagnóstico automático (`GPSRAW`).
