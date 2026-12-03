# Historial de versiones · Gabriel (telemetría de pruebas de vuelo)

Formato: [versión semántica](https://semver.org/lang/es/). Cambia el primer número cuando cambia la forma de trabajar
(otra arquitectura), el segundo cuando hay funciones nuevas y el tercero cuando solo se corrigen fallos.
Todo esto se ha hecho en noviembre de 2026. Las fechas exactas solo constan desde la primera prueba con hardware.

---

## Web y programa del portátil (`web_telemetria/`)

### 2.9.0 · 03/12/2026 · modo competición AeroCup 2027 (prototipo)
- **Tres modos en el menú ☰ → «Modo de la web»**: Análisis, **XtraChallenge** y **AeroCup**. Cada competición guarda su
  configuración por separado; la cabecera dice «COMPETICIÓN · XTRACHALLENGE» o «COMPETICIÓN · AEROCUP».
- **AeroCup (clase manual)**, con lo básico del reglamento (AeroCup 2027 Regulations v1.0, comprobado con el original
  en inglés). Usa la misma pantalla que XtraChallenge y cambia lo que pide su reglamento:
  - **Botones de las tres pruebas dinámicas** (§5.2), en este orden: Prueba de despegue, Prestaciones en vuelo y
    Lanzamiento de agua.
  - **Altura entre 30 y 120 m sobre el terreno** (§5.2.1): el suelo de 30 m avisa desde que el avión lo alcanza por
    primera vez tras despegar (la subida inicial no cuenta); «Aterrizando» lo calla en la aproximación.
  - **Prueba de despegue**: altura máxima del intento frente a 30 m e «Intento N VÁLIDO» al llegar (§5.2.3);
    **carrera frente a 60 m** con la penalización de la tabla 5.3 (−10, −25, −100, −125).
  - **Prestaciones en vuelo**: botón «Bandera» (la primera empieza el tiempo, una por cada paso que cante el staff),
    tramos k/20, tiempo, **energía del circuito en Wh** y previsión al ritmo actual; «Deshacer» (§5.2.4, ec. 5.2).
  - **Energía de la batería en Wh** (∫V·I dt), potencia y Wh/km, en el sitio del ángulo de ataque. Hace falta un
    sensor de corriente que aguante la del motor.
  - **Lanzamiento de agua**: cuenta atrás de 20 min, vuelos, sueltas en la piscina (a mano) y flecha hacia la
    **piscina**, que se marca en el mapa desde el menú (§5.2.6).
- **Viento estimado con el límite de cada reglamento**: AeroCup 8 m/s de media (rachas 12, §5.2.1) y XtraChallenge
  6 m/s (§8.7), en el recuadro de la velocidad respecto al aire.
- El ZIP de datos se llama `competicion_aerocup_…` o `competicion_xtrachallenge_…`; el de AeroCup lleva despegues,
  circuitos, lanzamiento de agua y energía.
- Prueba nueva `tests/t12.js` (AeroCup: pruebas, suelo de 30 m, energía 12 V × 10 A × 6 min = 12,000 Wh, piscina,
  que quepa en pantalla y vuelta a XtraChallenge). `npm test` 124/124; Playwright t7, t10, t11 y t12 bien.

### 2.8.0 · 02/12/2026 · modo competición (XtraChallenge 2027)
- **Interruptor de modo** en el menú ☰ → «Modo de la web»: **Análisis** (todo como antes, sin cambios) o **Competición**.
  Cada dispositivo recuerda su modo. La cabecera muestra «COMPETICIÓN» cuando está activo.
- **Competición = una sola pantalla** para quien va al lado del piloto, como el cuadro de mandos de un coche: sin
  gráficas ni pestañas (Post-vuelo, Vuelos, Aviones y Asistente se ocultan). En ordenador y tableta apaisada **cabe
  entera sin desplazar** (los recuadros encogen con la altura de la ventana). Recuadros:
  - **Altura sobre el suelo / límite** (y sobre el mar), con una **barra vertical** a la derecha de 0 al límite, con
    franjas verde, ámbar y roja, la altura actual, la máxima y el objetivo de los 60 s. El límite se escribe respecto
    al suelo o al mar y el otro se calcula con la altitud del campo (del GPS al fijar la altura 0, o escrita a mano).
  - **Variómetro**, con los segundos que faltan para llegar al límite (o al suelo de 10 m) a ese ritmo.
  - **Cronómetro de 60 s del ascenso**: empieza al despegar, **objetivo 81 m** (máximo de la ecuación 6 del
    reglamento; más alto puntúa menos), altura y puntos previstos y cuántos metros sobran o faltan. Si el despegue 1
    se repite antes de los 60 s, vuelve a empezar.
  - **Fase**: el **planeo que puntúa** es el primer corte (< 1 A) después de los 60 s; acaba al pasar otra vez de 1 A,
    a los **7 min** (cronómetro) o al aterrizar. Los demás cortes salen como «Motor parado» y no puntúan.
  - **Carrera de despegue / declarada**: metros en vivo al rodar y, al despegar, la distancia hasta que dejó el suelo
    (rotación del cabeceo y/o codo de la velocidad; la distancia se integra con la velocidad GPS). En el simulador:
    17,5–17,7 m frente a 17,7 m reales. Precisión ±3 m con 2 paquetes/s y ±5–6 m con uno cada 1,1 s. Se colorea
    frente a la distancia declarada (20/40/60 m, en el menú). **También en modo Análisis → En vivo** y en los eventos.
  - Velocidad absoluta (GPS) y respecto al aire (estimada con el viento: no hay pitot), **ángulo de ataque / ideal**,
    **horizonte artificial** con el factor de carga, **batería** (pila que se vacía, tensión, corriente, potencia,
    consumido, temperatura y por celda), **mapa** con la trayectoria, **flecha hacia el despegue** respecto al morro y
    **enlace** (paquetes perdidos en 20 s y en total, ritmo, RSSI, SNR, GPS).
- **Botones de fase** (arriba, en este orden): **1 · Despegue y planeo** (pulsado al empezar) → **Pitstop**
  (cronómetro de 2 min) → **2 · Despegue y pilones**. Los pulsa el ayudante, así un aterrizaje mal detectado no
  cambia de fase. En la fase 2 los pilones empiezan en el primer tramo con viento en cola (rumbo opuesto al del
  despegue ±45°) o a los 60 s. Volver a la 1 empieza una ronda nueva (pregunta antes).
- **Colores verde → ámbar → rojo con degradado** (márgenes cambiables en el menú): altura, ámbar a 20 m y rojo a 10 m
  del límite; **suelo de 10 m** en el planeo y en los pilones (ámbar a 15 m y rojo a 5 m por encima); ángulo de ataque
  ±2° y ±4° del ideal; batería por celda, carga, corriente y temperatura; enlace; zonas.
- **Botón «Aterrizando»** (en gris salvo en el planeo y los pilones): calla el aviso del suelo hasta tocar tierra.
- **Zonas en el mapa**: área de vuelo (verde) y zona prohibida (roja), dibujadas tocando sus esquinas; aviso al
  acercarse al borde y al salir del área o entrar en la zona prohibida.
- **Pitidos** (se activan en el menú, con botones para escucharlos; nada de voz): techo agudo bip-bip, zonas dos tonos
  que suben, suelo grave que baja, enlace perdido ding-dong, cronómetros de 60 s y 7 min (tic en los 3 últimos
  segundos y largo al final). Suenan una vez al entrar en ámbar y sin parar en rojo; la batería solo da un «tic»
  corto y suave; el ángulo de ataque no pita.
- **Indicadores sin sensor en gris** con «sin sensor» (la caja actual solo tiene GPS).
- **Descargar los datos del vuelo (ZIP)** desde el menú: `sesion_en_vivo.csv` (se abre en Análisis → Post-vuelo),
  `eventos.txt` y `competicion.json` (límites, altura a los 60 s, planeo, pilones, carreras de despegue, pérdidas).
- **Ficha del avión**: campo nuevo «Ángulo de ataque ideal (°)», que usa el modo competición.
- Prueba nueva `tests/t11.js` (modo competición con el simulador, fases, pilones, zonas, carrera frente a la verdad
  del simulador y que quepa en 1920×1080, 1440×900 y 1366×768). `npm test` 124/124; Playwright t2, t7, t9–t11 bien.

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
