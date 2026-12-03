# Asistente local de UCA&Air (el portátil del equipo)

El asistente es un pequeño programa que se ejecuta en el portátil. Hace cuatro cosas:

1. **Sirve la web de telemetría** a todos los que estén en la misma red WiFi (el punto de acceso del móvil de Daniel).
2. **Lee la estación de tierra por USB** y reenvía la telemetría en vivo a todos los navegadores a la vez.
3. **Guarda los vuelos** en el disco del portátil (carpeta `asistente/vuelos/`), con su CSV de la SD si se quiere.
4. **Habla con Claude** para resumir, revisar y comparar vuelos. Por defecto usa **tu plan de Claude (Pro)**, con la cuenta conectada en este portátil; no hace falta clave de API ni pagar nada aparte (ver «Usar tu plan Pro»).

---

## 1. Instalar Node.js (una sola vez)

1. Entra en <https://nodejs.org> y descarga la versión **LTS** (la 22 o más nueva) para Windows.
2. Instálala con las opciones por defecto.
3. Abre **PowerShell** (tecla Windows, escribe «PowerShell», Intro) y escribe:
   ```
   node -v
   ```
   Debe salir algo como `v22.11.0`. Si sale «no se reconoce», reinicia el portátil.

## 2. Usar tu plan Pro (lo normal, una sola vez)

La IA del asistente usa **tu plan de Claude**: la misma cuenta con la que entras en claude.ai. No se paga nada aparte.

**Conectar la cuenta** (una vez, con internet):

1. Doble clic en **`Conectar cuenta Claude.bat`** (en la carpeta del proyecto). Si dice que falta Claude Code, abre antes `Iniciar.bat` con internet para que instale las librerías.
2. Se abre el navegador: inicia sesión con la cuenta de tu **plan Pro** y pulsa «Autorizar». **No uses una cuenta de Console** (platform.claude.com): esa se cobra aparte por uso.
3. Si el navegador te da un código, pégalo en la ventana negra y pulsa Intro. Cuando ponga «Login successful», ciérrala.

La sesión queda guardada en tu usuario de Windows (no en la carpeta del proyecto, así que nunca se sube a ningún sitio). El asistente nunca lee ni guarda los tokens: solo pregunta «¿hay sesión y de qué tipo?».

**Cómo saber que va**: al arrancar, la ventana negra dice `Cuenta Claude: conectada (plan Pro) ✔`, y en la web el indicador pone **IA: tu plan Claude**. Si pone `✖ Sin sesión` o **IA: inicia sesión**, vuelve a ejecutar `Conectar cuenta Claude.bat` (en un minuto el asistente lo detecta solo).

**Qué gasta**: cada resumen, revisión o pregunta gasta de **los mismos límites que tu chat de Claude** (un resumen son varias consultas de Claude a los datos del vuelo, como una conversación de varios mensajes). Lo automático es como mucho: resumen + revisión al aterrizar y resumen + revisión al cargar la SD. Si no lo necesitas, apágalo en el menú ☰.

**Si se agota el plan**: la web dice «Se ha agotado el uso de tu plan Pro por ahora; se reintentará más tarde» y el indicador pone **IA: plan agotado hasta HH:MM**. Lo pendiente se queda en «Cola de la IA» y se hace solo cuando se renueve el límite (o a la hora); no se reintenta en bucle. El chat no se puede dejar en cola.

**Los compañeros (`IA_COMPARTIDA`)**: las condiciones del plan Pro son para uso **individual** de su titular, así que, por defecto, la IA **solo se lanza desde este portátil**:

- Los móviles de los compañeros ven todos los resúmenes y revisiones ya hechos, pero sus botones de IA dicen «La IA usa la cuenta personal de Daniel: pídeselo a quien tiene el portátil».
- Lo automático lo lanza el portátil, así que funciona igual. Si un compañero carga la SD en su móvil, el vuelo se guarda y el análisis **espera a que lo confirmes en el portátil** (sale un aviso con el botón «Confirmar», y también en «Cola de la IA»).
- `IA_COMPARTIDA=si` en `ajustes.env` deja que lancen la IA desde cualquier dispositivo (con el PIN si lo hay). Úsalo solo si de verdad eres tú quien la usa; para el uso compartido del equipo, lo correcto es una clave de API.

Otros ajustes (en `ajustes.env`, ver `ajustes.env.example`): `IA_MODELO=sonnet` (por defecto; `opus` gasta el plan más deprisa, `haiku` menos).

**Seguridad del modo plan**: el asistente lanza Claude con el *Claude Agent SDK*, pero Claude **solo puede usar las herramientas de datos del asistente** (resultados, series, vuelos, aviones, adjuntos). No puede ejecutar comandos, leer ni escribir archivos del portátil ni navegar por internet: esas herramientas se quitan, no se carga ninguna configuración tuya de Claude Code y trabaja en una carpeta temporal vacía. Si la sesión del portátil fuese de Console o de una clave (se cobraría aparte), el asistente se para y lo avisa.

## 2 bis. Alternativa: clave de la API (se paga aparte)

Solo si prefieres pagar por uso (por ejemplo, para el uso compartido del equipo). Con una clave en `.env`, la IA usa la API y **no** el plan.

1. Entra en <https://console.anthropic.com> con la cuenta del club.
2. **Primero pon un límite de gasto**: *Settings → Limits*, por ejemplo 5 $ al mes. Así, aunque algo falle, nunca se gasta más.
3. *Settings → API keys → Create key*. Ponle un nombre («portátil UCA&Air») y **cópiala** (empieza por `sk-ant-`). Solo se ve una vez.
4. No la pegues en WhatsApp, en el Drive ni en ningún archivo que se suba a internet.

## 3. Preparar el asistente (una sola vez)

En PowerShell, dentro de la carpeta del proyecto (cambia la ruta por la tuya):

```
cd C:\Users\Daniel\Documents\ucaair_telemetria\asistente
copy .env.example .env
notepad .env
```

En el Bloc de notas:

- Si usas tu plan Pro (lo normal), deja `ANTHROPIC_API_KEY=` **vacío**. Solo si usas la alternativa de pago, pega ahí la clave (sin espacios ni comillas).
- Si quieres que los compañeros necesiten un PIN para usar la IA y guardar vuelos, ponlo en `PIN_IA=` (por ejemplo `PIN_IA=1234`, pero elige otro). Desde el propio portátil nunca se pide.
- Guarda y cierra.

Después, **con internet**, instala las dependencias (el Agent SDK y Claude Code para el plan, el SDK de la API y el lector del puerto serie). `Iniciar.bat` lo hace solo si faltan:

```
npm install
```

Tarda uno o dos minutos. Deben salir unas líneas y terminar sin `ERR!`.

## 4. Arrancarlo (cada día de ensayos)

```
cd C:\Users\Daniel\Documents\ucaair_telemetria\asistente
npm start
```

Debes ver algo así:

```
  UCA&Air · Asistente local v2.0.0
  ────────────────────────────────────────
  En este portátil:   http://localhost:8787
  Compañeros (Wi-Fi): http://192.168.43.17:8787

  Escanead este QR con la cámara del móvil:
    (un cuadrado de bloques)

  IA: tu plan de Claude (modelo sonnet), solo se lanza desde este portátil
  PIN: sí (los demás lo necesitan para usar la IA y guardar)
  Estación por USB: auto
  USB: conectado a COM5
  Internet: sí
  Cuenta Claude: conectada (plan Pro) ✔
```

- **Tú** abres `http://localhost:8787` en Chrome o Edge.
- **Los compañeros** escanean el QR (o, en la web, el botón del código QR arriba a la derecha).
- **Para pararlo**: `Ctrl+C` en la ventana de PowerShell.
- Si cambias la web (`web/src.html`), compílala antes: `py web\build.py` desde la carpeta del proyecto. No hace falta reiniciar el asistente.

### Qué significan los indicadores de la cabecera de la web

| Indicador | Significado |
|---|---|
| `Portátil: -71 dBm, SNR 8 dB, hace 0,4 s` (verde) | Llega telemetría. RSSI y SNR son la calidad de la radio; «hace» es la edad del último paquete. |
| `Portátil: sin datos hace 5 s` (rojo) | Se ha perdido el enlace con el avión (o la estación está desenchufada). |
| `IA: tu plan Claude` (verde) | La IA funciona con tu plan de Claude. En los demás dispositivos pone `IA: plan de Daniel`. |
| `IA: inicia sesión` (rojo) | Falta conectar la cuenta: ejecuta `Conectar cuenta Claude.bat`. |
| `IA: plan agotado hasta 18:40` (naranja) | Se ha gastado el límite del plan por ahora: lo pendiente se hará solo a esa hora. |
| `IA: Claude` (verde) | Modo clave de API: hay internet y clave. |
| `Sin internet, 2 en cola` (naranja) | Sin internet: los resúmenes se hacen solos cuando vuelva. |
| `IA: clave incorrecta` (rojo) | La clave de `.env` no vale: revísala y vuelve a abrir el programa. |
| `Sin asistente` (gris) | La web no encuentra el portátil (ver «Problemas»). |

En el propio portátil aparece además, en «En vivo», el recuadro **Portátil (solo se ve aquí)**: elegir el puerto USB, el avión que vuela ahora, «Simular vuelo para todos», activar la grabación suelta de sesiones (apagada por defecto) y ver cuánto se ha gastado hoy en IA.

### El menú ☰ (arriba a la derecha)

El botón cuadrado con tres rayas abre el menú (en el móvil sube desde abajo). Dentro:

- **Forzar análisis con IA** (el botón naranja grande): pide en el momento un resumen nuevo y una revisión de valores. Analiza, por este orden: el vuelo cargado en «Post-vuelo» (con su comparación SD frente a vivo si está emparejado); si no hay, el último vuelo en vivo terminado; y si tampoco, lo que está llegando en vivo (avisa de que los valores pueden cambiar). Tarda 20–40 s y enseña el progreso. Si no hay nada que analizar, el botón está apagado y dice por qué. Pide el PIN como el resto de la IA, respeta los límites de gasto y, sin internet, lo deja en la cola. El resultado nuevo sustituye al anterior, pero el anterior se guarda en el historial del vuelo (`historialIA`).
- **Resúmenes**: resumen automático al aterrizar y al cargar la SD (sí/no).
- **Revisión de valores con IA**: al aterrizar y al cargar la SD (sí/no) y «qué marcar» (avisos y errores, o solo errores).
- **Guardar archivos**: guardar el vuelo, descargar su carpeta entera en ZIP, resultados en CSV, todos los vuelos en JSON, informe para imprimir y dónde se guardan.
- **Fórmulas y sensores**: una ficha por magnitud (fórmula, sensor, frecuencia, filtrado, incertidumbre y supuestos), con el ángulo de ataque explicado paso a paso y con dibujo. También sale con «¿Cómo se calcula?» en el menú «…» de cada dato.
- **Ajustes**: dirección del portátil y PIN, modo día/noche e invitar con QR.

Los ajustes de resúmenes y revisión se guardan **en el portátil** (`datos/ajustes.json`) y valen para todo el equipo; cambiarlos desde otro dispositivo pide el PIN. El modo día/noche es de cada navegador.

### Revisión de valores (los circulitos de colores)

Encima de cada dato raro sale un circulito **naranja** (aviso) o **rojo** (error); con anillo blanco si lo ha dicho la IA. Al pasar el ratón (o tocarlo en el móvil) sale un globo con el motivo, quién lo ha detectado, qué hacer y dos botones: **Marcar como revisado** e **Ignorar**. La marca se guarda en el vuelo (y se puede deshacer con «Ver también los revisados»).

- **Reglas de la web** (siempre, gratis y al instante): C_L de despegue imposible, velocidad por debajo de la de pérdida, α fuera de −5…20°, viento muy fuerte, L/D mayor de lo que permite el alargamiento, factor de carga alto, toma dura, batería baja, IMU y GPS muy distintos, saltos del GPS o pocos satélites, más de 120 m, C_Lα rara y masa distinta de la ficha del avión. En vivo: altura, batería, factor de carga, α cerca del crítico, paquetes perdidos y señal.
- **IA**: exactamente **dos veces por vuelo**: al aterrizar (con los resultados en vivo, junto al resumen) y al cargar la SD (resultados de la SD y comparación con el vivo). Durante el vuelo solo trabajan las reglas. Sin internet, a la cola.

---

## 5. Cómo montarlo en el campo

### Forma principal: el portátil como centro (todo funciona)

```
                  LoRa 869,525 MHz                USB
  [ Avión ] ~~~~~~~~~~~~~~~~~~~~~~> [ Estación XIAO ] ======> [ PORTÁTIL ]
                                    + lector microSD          (web, IA, vuelos)
                                                              npm start
                                                                  |
                                    WiFi del móvil de Daniel      |  (punto de acceso,
           [ Móvil de Daniel ] <----------------------------------+   con datos = internet)
                  ^       ^
                  |       |  WiFi
       [ Móvil compañero ] [ Móvil compañero ]
          abren http://IP-del-portátil:8787  (escaneando el QR)
```

1. Daniel activa el **punto de acceso** del móvil (con datos móviles).
2. El portátil y los móviles de los compañeros se conectan a esa red.
3. La estación de tierra va **por USB al portátil**. El asistente la encuentra solo (`PUERTO_SERIE=auto`). Por el mismo cable llega la telemetría y se lee la **tarjeta microSD del avión**: al meterla en el lector de la estación, la web del portátil avisa «Tarjeta SD en la estación: N vuelos nuevos» y basta pulsar **Importar** (ver «Tarjeta SD por la estación»).
4. `npm start` en el portátil, y los compañeros escanean el QR.

Todos ven a la vez la telemetría en vivo, los vuelos guardados y el progreso de los resúmenes.

### Variantes

- **(a) (Solo con la estación WiFi alternativa, `firmware/_alternativa_estacion_wifi`.) Portátil conectado al WiFi de la estación (`UCAAir-Telemetria`), sin internet.** El análisis, el guardado y la comparación funcionan. La IA queda **en cola** hasta que el portátil tenga internet. Los móviles abren `http://192.168.4.1`.
  ```
  [Avión] ~~LoRa~~> [Estación XIAO, WiFi «UCAAir-Telemetria»] <--WiFi-- [Portátil] [Móviles]
  ```
- **(b) Estación por USB y el móvil comparte internet por WiFi.** Es la forma principal: todo funciona.
- **(c) Igual que (b), pero el móvil va por cable USB al portátil** («Compartir conexión por USB» en Android, «Punto de acceso personal» por cable en iPhone). Todo funciona en el portátil; para que entren los compañeros el portátil tiene que estar además en una red WiFi común (por ejemplo, otro móvil compartiendo).

### Forma secundaria: solo la estación, sin portátil (solo con la estación WiFi alternativa)

Conectarse a la red WiFi **UCAAir-Telemetria** y abrir `http://192.168.4.1`. Funciona todo menos la IA. Los vuelos se guardan en el navegador de cada uno; más tarde, con el portátil en marcha, el botón **Sincronizar con el asistente** (pestaña «Vuelos») los sube sin duplicar.

---

## 6. Cortafuegos de Windows (importante para que entren los compañeros)

La primera vez que hagas `npm start`, Windows puede preguntar si permites a **Node.js JavaScript Runtime** usar la red:

- Marca **Redes privadas** y pulsa **Permitir acceso**.
- No marques «Redes públicas».

Además, la red del móvil tiene que estar marcada como **privada**:

1. *Configuración → Red e Internet → Wi-Fi →* (el nombre de la red del móvil).
2. *Tipo de perfil de red*: **Red privada**.

Si te equivocaste en el aviso del cortafuegos: *Panel de control → Firewall de Windows Defender → Permitir una aplicación… → Cambiar la configuración*, busca **Node.js JavaScript Runtime** y marca la columna **Privada**.

---

## 7. Sin internet

Claude se ejecuta en los servidores de Anthropic: **ningún programa de Claude funciona sin conexión**. Por eso:

1. Todo lo que no es IA (en vivo, análisis, guardado, comparación en tabla) funciona sin internet.
2. **Cola de IA**: si no hay internet y se pulsa «Resumir el vuelo», el vuelo se guarda en el portátil con la etiqueta **Resumen pendiente**. El portátil comprueba la conexión cada 20 s y, cuando vuelve, lo hace solo: la etiqueta pasa a **Resumen listo** en todos los dispositivos. Con «Comparar con IA» pasa lo mismo (aparece en «Cola de la IA»). El chat sí necesita conexión.
3. **Fiabilidad con internet**: si Claude falla por un corte de conexión o porque sus servidores están saturados, el portátil **reintenta solo** (hasta 3 veces, esperando cada vez más). Si aun así no responde, el resumen de un vuelo guardado (o la comparación) pasa a la **Cola de la IA** y se hace solo en cuanto se pueda; la web lo avisa.
4. **Clave**: al arrancar, la ventana negra dice si la clave de Claude es correcta. Si pone «Clave INCORRECTA», revisa `ANTHROPIC_API_KEY` en `.env`.

---

## 8. ¿Cuánto cuesta?

**Con tu plan Pro (lo normal): nada aparte.** Gasta de los límites del plan (ver «Usar tu plan Pro»). Lo de abajo es solo para el modo de clave de API.

Medido con el vuelo de ejemplo: un resumen manda a Claude unos **5 500–7 000 tokens** (instrucciones, resultados, eventos y dos trozos de series que pide la propia IA) y recibe unos **750**.

| Modelo | Precio (entrada / salida por millón de tokens) | Un resumen | 100 resúmenes |
|---|---|---|---|
| `claude-sonnet-5-5` (por defecto) | 2 $ / 10 $ | ≈ 0,02 $ | ≈ 2 $ |
| `claude-haiku-5-5` (barato) | 0,10 $ / 0,50 $ | ≈ 0,001 $ | ≈ 0,10 $ |

Una pregunta del chat cuesta algo menos que un resumen; una comparación, algo más. Es una estimación: el gasto real del día sale en el recuadro **Portátil** de la web (tokens y coste aproximado) y en console.anthropic.com. Para gastar menos, pon `MODELO=claude-haiku-5-5` en `.env`.

---

## 9. Seguridad

- Modo plan: la sesión de Claude está en tu usuario de Windows, fuera del proyecto. El asistente no lee los tokens y, al lanzar Claude, quita `ANTHROPIC_API_KEY` y `ANTHROPIC_AUTH_TOKEN` del entorno para que nunca se cobre por API.
- Modo clave: la clave solo está en `asistente/.env`, que **no se sube** a ningún sitio (está en `.gitignore`). Nunca va en la web ni en el firmware.
- `PIN_IA`: los demás dispositivos necesitan el PIN para usar la IA, guardar o borrar vuelos. Ver datos y gráficas no lo necesita. La web lo pide una vez y lo recuerda hasta cerrar la pestaña.
- Límites: 10 peticiones de IA por minuto y por dispositivo (`IA_POR_MINUTO`) y un tope diario (`IA_TOPE_DIARIO`, 150 por defecto).
- Archivos: CSV de hasta 20 MB. Los nombres de vuelo se validan; nadie puede leer otros archivos del portátil.
- El recuadro de administración (puerto USB, grabación, consumo) solo funciona desde el propio portátil.

## 10. Dónde se guarda cada cosa

| Carpeta | Qué hay |
|---|---|
| `vuelos/AAAA-MM-DD/` | **Una carpeta por día** (fecha de Madrid del despegue). Dentro, la sesión completa si se graba (`sesion_completa_10h52.tlm`) y una carpeta por vuelo. |
| `vuelos/AAAA-MM-DD/vueloN_HHhMM/` | **Una carpeta por vuelo**, numerados por orden en ese día (`vuelo1_12h44`, `vuelo2_13h05`…; «h» porque Windows no admite «:»): `vuelo1_12h44.tlm` (lo recibido por radio; se abre en la web con «Abrir sesión .tlm» y de ahí se baja en CSV), `vuelo.json` (resultados, resúmenes, revisión y marcas), `sd.csv`, `resumen_vivo.md`, `resumen_sd.md`, `comparacion_sd_vivo.md`, `contexto.md`, `informe.md` y `adjuntos/` (fotos, PDF, CATIA, STEP, STL…). Los `.md` se abren con cualquier editor. |
| `vuelos/_migrados/`, `vuelos/_papelera/` | Los `.json` del formato antiguo ya convertidos, y los vuelos borrados (no se pierden). Las carpetas antiguas `AAAA-MM-DD_HHMM_vueloNN/` (con `vivo.tlm`) y las sesiones de `sesiones/` se pasan solas al formato por días al arrancar. |
| `asistente/datos/pendientes/` | Vuelos en vivo **esperando su SD** (misma estructura de carpeta). |
| `asistente/datos/` | Ajustes del equipo (`ajustes.json`), aviones, conversaciones del chat, la cola de la IA y el consumo del día. |

`vuelos/` va en `CARPETA_DATOS` (ver abajo). Haz copia de `vuelos/` de vez en cuando (o descarga el ZIP de cada vuelo desde el menú ☰).

### Flujo normal de un vuelo

1. Al aterrizar, el portátil detecta el fin del vuelo y lo deja en **«Esperando la SD»** (pestaña «Vuelos»), con su resumen y su revisión automáticos.
2. Al cargar el CSV de la SD en «Post-vuelo», la web propone su vuelo en vivo (por el reloj del avión); al guardar, **SD + vivo quedan en un solo vuelo**, con la tabla «SD frente a vivo» y las conclusiones de la IA.
3. Si no hay SD, «Guardar sin SD» o «Descartar». Si un vuelo lleva más de 24 h esperando, la web lo avisa.

### Mapa

El mapa es la ortofoto **PNOA del IGN** (CC BY 4.0, «PNOA cedido por © Instituto Geográfico Nacional»). Necesita internet; **no se guarda nada en disco**: las teselas solo viven en la memoria del navegador (o del portátil si `MAPA_PROXY=si`). Se centra en la ubicación del portátil (Chrome pide permiso la primera vez). Se puede poner encima una foto propia del dron, colocada con dos puntos; tampoco se guarda.

## 11. Problemas frecuentes

- **«El puerto 8787 ya está en uso»**: ya tienes otro asistente abierto. Ciérralo o cambia `PUERTO` en `.env`.
- **Los compañeros no pueden entrar**: revisa el cortafuegos (punto 6) y que estáis en la misma red. Algunos móviles aíslan a los clientes del punto de acceso: prueba otro móvil como punto de acceso.
- **`USB: Ningún puerto USB manda líneas $TLM`**: la estación no está enchufada, el avión no emite, o el **monitor serie del IDE de Arduino** está abierto (ciérralo: solo un programa puede usar el puerto). También puedes fijar el puerto: `PUERTO_SERIE=COM5` (lo ves en el *Administrador de dispositivos → Puertos (COM y LPT)*).
- **`No está instalado el paquete «serialport»`**: falta `npm install`.
- **«La clave de API no es válida»**: revisa `ANTHROPIC_API_KEY` en `.env` y reinicia (`Ctrl+C` y `npm start`).
- **`✖ Cuenta Claude: la sesión es de Console…`**: entraste con una cuenta de Console. Ejecuta `Conectar cuenta Claude.bat` y entra con la del plan Pro.
- **Quieres usar el plan pero tienes una clave en `.env`**: con clave manda la API. Borra lo que haya detrás de `ANTHROPIC_API_KEY=` y reinicia.
- **El mapa sale gris o con cuadros**: no hay internet en el portátil, o el IGN no responde. Prueba `MAPA_PROXY=si` en `ajustes.env` (el portátil pide las teselas y las reenvía, solo en memoria).
- **La web abierta como archivo no encuentra el asistente**: en la web, menú ☰ → «Dirección del portátil y PIN», escribe `http://localhost:8787` (o la IP del portátil) y pulsa «Guardar y buscar».

## 12. Para quien mantenga el código

- JavaScript con módulos (`.mjs`) y comentarios JSDoc. Sin paso de compilación.
- `servidor.mjs` arranca todo; `lib/app.mjs` tiene las rutas; `lib/ia.mjs` el prompt y el bucle de herramientas (máximo 8 vueltas); `lib/herramientas.mjs` las herramientas que usa Claude; `lib/serie.mjs` el puerto serie y la grabación; `lib/websocket.mjs` y `lib/qr.mjs` son implementaciones propias sin dependencias.
- El SDK de Claude y `serialport` se cargan con `import()` solo cuando hacen falta, y se pueden sustituir por piezas falsas. Por eso las pruebas funcionan sin instalar nada:
  ```
  npm test
  ```
- Fase 5: `lib/aero.mjs` (cálculo aeronáutico), `lib/conocimiento.mjs` (base de conocimiento, con lector de texto de PDF sin dependencias), `lib/meteo.mjs` (Open-Meteo), `lib/estacion.mjs` (tarjeta SD por la estación, CRC32) y en `lib/vivo.mjs` el viento en vivo (círculo y brújula). Rutas nuevas: `GET /api/consumo`, `/api/motores`, `/api/baterias`, `GET|PUT /api/aviones/:id/stl`, `GET /api/meteo?lat&lon&t`, `GET /api/sd`, `POST /api/sd/{listar,importar}` (solo el portátil), `GET /api/sd/archivo/:id`; mensajes del WebSocket `viento`, `viento_brujula`, `consumo`, `sd` y `sd_progreso`.
- Modo plan: `lib/agente.mjs` (Agent SDK: `query()` con un servidor MCP en proceso con nuestras herramientas, `tools: []`, `permissionMode: 'dontAsk'`, `settingSources: []`, carpeta temporal y entorno sin claves; estado de la cuenta con `claude auth status`). Las pruebas usan un SDK falso (`pruebas/sdk_falso.mjs`).
- Módulos nuevos: `lib/carpetas.mjs` (una carpeta por vuelo), `lib/vivo.mjs` (detector de vuelo en vivo), `lib/simulador.mjs`, `lib/fichas.mjs` (aviones y chats), `lib/teselas.mjs` (mapa en memoria), `lib/adjuntos.mjs`, `lib/informe.mjs` y `lib/zip.mjs`.
- API: `GET /api/estado`, `GET /api/invitar`, `GET|PUT /api/ajustes`, `GET|PUT|DELETE /api/vuelos/:id`, `GET|PUT /api/vuelos/:id/csv`, `GET /api/vuelos/:id/carpeta.zip`, `PUT /api/{vuelos|pendientes}/:id/{contexto,marcas}`, `/api/{vuelos|pendientes}/:id/adjuntos[/:nombre[/ia]]`, `GET|DELETE /api/pendientes[/:id]`, `POST /api/pendientes/:id/sin_sd`, `/api/aviones`, `/api/chats`, `GET /api/teselas/z/x/y`, `POST /api/ia/{resumen,chat,comparar,forzar}` (respuesta SSE: eventos `inicio`, `texto`, `herramienta`, `revision`, `fin`, `error`; o `202` si va a la cola), `POST /api/ia/revision` (JSON), `POST /api/ia/solicitar` (análisis pedido desde otro dispositivo), `POST /api/ia/cola/:id/confirmar` (solo el portátil), `GET /api/ia/cola`, `GET /api/sesiones[/:nombre]`, `/api/admin/*` (solo el portátil: puertos, serie, grabación, consumo, simular, avión, ubicación) y el WebSocket `/ws` (líneas `$TLM` y mensajes JSON con `tipo`).
- Pruebas de la web (Playwright, con el asistente de verdad y una IA falsa): `node tests/t2.js`, `t3.js`, `t4.js` (menú, forzar y revisión), `t5.js` (modo plan: portátil, móvil y sin sesión), `telem_test.js` y `wstest.js`.

---

## Novedades: aviones, batería, viento, uso de la IA y tarjeta SD

### Aviones, motores y baterías (pestaña «Aviones»)
- **Duplicar**: cada avión tiene «Duplicar». Copia todo con el nombre «… (copia)» y abre la ficha para cambiar solo lo distinto (por ejemplo, el ala). Queda apuntado «basado en» y la tarjeta dice qué cambia. La IA puede comparar las dos versiones (herramienta `diferencias_aviones`).
- **Motores y baterías**: biblioteca del equipo (en `CARPETA_DATOS/motores` y `…/baterias`). Motor: Kv, Rm, I0, corriente y potencia máximas, celdas, peso, ESC, hélices y datos de banco. Batería: química, celdas, mAh, C y peso. En la ficha del avión se eligen en una lista, o «＋ Registrar … nuevo» abre su formulario y lo deja elegido. También se pueden duplicar. Cada vuelo guarda una copia del avión, del motor y de la batería de ese día: editarlos después no cambia el histórico.
- **Medidas desde STL**: en la ficha del avión, **«Importar medidas desde STL»** (o arrastrar el archivo). **CATIA no se puede leer directamente: exporta desde CATIA a STL** (*Archivo → Guardar como → .stl*); CATIA suele exportar en **milímetros** (se puede elegir cm, m o pulgadas). Se eligen los ejes (por defecto X morro–cola, Y envergadura, Z vertical) y se ven la planta, el perfil y el frente. Calcula envergadura, longitud, altura, área en planta, superficie alar (la franja del ala se detecta sola y se puede cambiar arrastrando sobre la planta; o «el archivo es solo el ala»), cuerda media, alargamiento, volumen y área mojada. Las medidas pasan a la ficha **marcadas en naranja para revisarlas**. El STL se guarda con el avión y la IA lo consulta (`medidas_stl_avion`). También vale OBJ.
- **Dónde se suben los adjuntos**: los de un vuelo (fotos, PDF, CATIA, STEP, STL…) en **Post-vuelo → «Contexto del vuelo» → «Añadir contexto y archivos»**; el modelo 3D del avión, en su ficha.

### Batería en vivo (sensor INA219)
En «En vivo», debajo de los datos principales: tensión, corriente, potencia, mAh y Wh consumidos, tensión por celda, % estimado y autonomía (con la batería del avión elegido), con avisos (menos de 3,5 V por celda con carga; corriente por encima de la máxima del motor o de la batería) y su gráfica. En Post-vuelo: energía por fases y comparación con el modelo del motor. **Aviso de hardware**: el INA219 típico (shunt de 0,1 Ω) solo mide unos ±3,2 A: para el motor hay que cambiar el shunt y recalibrar (ver `firmware/ucaair_estacion_tierra/LEEME.md`).

### Viento en vivo y velocidad del aire
- El portátil mide el viento **en cada giro completo de 360°** (ajuste de una circunferencia a las velocidades GPS) y, con la **brújula** del GPS, también de forma continua (mínimos cuadrados en ventanas de 20 s con rumbo variado). Si no coinciden, **manda el círculo**.
- Con viento medido, «Velocidad del aire» y el ángulo de ataque en vivo usan la velocidad respecto al aire, y la tarjeta dice «corregida por viento (círculo de las HH:MM)»; si no, «sin corregir: haz un círculo completo». En el mapa sale una flecha de viento.
- Post-vuelo usa el círculo más cercano al despegue si hay varios. Con internet, la meteorología del momento (Open-Meteo, modelo) sale como referencia; manda lo medido. La IA dice siempre qué viento ha usado.
- La velocidad vertical del GPS se combina con la del barómetro para el ángulo de ataque en vivo; en Post-vuelo es opcional («Fusionar v_z con el GPS»).

### Barra de uso de la IA
Debajo de la cabecera: tokens del último análisis, de hoy y de la sesión, y nº de análisis. Con el plan de Claude, si Claude informa del estado del límite, el % usado y la hora de renovación; si no, «límite del plan: sin dato». Al pasar el ratón explica que los tokens del plan Pro se comparten con el chat de Claude. El histórico diario está en `datos/consumo.json` y en el menú ☰ («Uso de la IA»).

### La IA se equivoca menos
- **Cálculo** (`lib/aero.mjs`, probado contra valores de referencia): atmósfera ISA y densidad con presión y temperatura reales, Reynolds, polar, velocidades de pérdida, de L/D máx y de mínima potencia, Oswald (Raymer), despegue y ascenso teóricos, viraje, planeo, motor eléctrico + hélice (orientativo) y batería. La IA tiene que usar estas herramientas para cualquier número derivado y citar los supuestos.
- **Base de conocimiento** (`asistente/conocimiento/*.md`): rangos orientativos de aeromodelos, propulsión y baterías, errores de los sensores (BMP280, GPS u-blox M10 y brújula, BMI160, INA219) y cómo calcula la web cada cosa. Los **reglamentos** se sueltan en `asistente/conocimiento/normativa/` (PDF, `.md` o `.txt`); si un PDF no se puede leer (escaneado), copiad su texto a un `.txt` con el mismo nombre.
- **Meteorología** del momento y lugar del vuelo (Open-Meteo, sin clave, solo con internet): se guarda en el vuelo.

### Tarjeta SD por la estación
Al meter la microSD del avión en el lector de la estación, la web del portátil avisa y en Post-vuelo sale «Tarjeta SD en la estación: N vuelos nuevos → Importar». Se descarga por USB (barra de progreso, cada bloque con CRC32 y reintento), se guarda una copia en `asistente/datos/sd/` y se analiza como si se subiera a mano (emparejado con su vuelo en vivo, resumen, revisión y carpeta del vuelo). Lo ya importado se recuerda (`datos/sd_importados.json`). **Solo lectura**: nunca se borra ni se cambia nada en la tarjeta. La subida manual del CSV sigue igual. El firmware del avión debe guardar los vuelos como `/UCAAIR/VUELO_NNN.CSV`.

## Volar con los sensores que haya (y la prueba del sábado)

Hay **una sola** web y un solo asistente para cualquier caja. Si un sensor no está o falla, se vuela igual: se calcula lo que se pueda con los que haya. Cada tarjeta y cada resultado dice con qué se ha calculado; lo que no se puede calcular sale atenuado. Por ejemplo:

- «solo con GPS: menos preciso»;
- «necesita: IMU».

En la clase del sábado la caja lleva GPS HGLRC M100-5883 (con brújula) y pilas, con radio DX-LR02 a 434 MHz. Montaje, cableado, pilas y configuración de las radios: `firmware/ucaair_caja_avion/LEEME.md` y `configurar_lr02.md`.

**En el portátil no hay que ajustar nada.** El asistente:

- busca el puerto;
- distingue si es la estación de tierra (líneas `$TLM`) o un LR02 con su adaptador USB-TTL (tramas binarias de la caja);
- prueba 115 200 y 9600 baudios.

`LORA_RECEPTOR` y `BAUDIOS` solo sirven para forzarlo si algo fallara. Con un LR02 no escribe nada en el puerto, porque saldría por la radio.

**☰ → Sensores conectados** (o la etiqueta **«Sensores n/m»** de la cabecera: verde si todos los detectados funcionan, ámbar si alguno falla, rojo si falla el GPS). Para cada sensor enseña:

- estado: funciona, con fallos, sin datos o no detectado;
- último valor y frecuencia real (Hz);
- detalle: dirección I2C, errores, satélites y hAcc; RSSI, SNR y % perdidos del enlace;
- qué se pierde sin él.

Debajo, qué se puede calcular con los sensores presentes y cómo. El estado lo manda la propia caja cada 5 s (`$SEN`). Con cajas antiguas, que no lo mandan, se deduce de los datos que llegan. Si un sensor que funcionaba falla (en vuelo o no), salta un aviso y queda en Eventos. Se guarda con el vuelo qué sensores había y cuáles fallaron, y la IA lo recibe para no inventar datos de sensores ausentes y explicar lo que no se pudo calcular.

**Eventos: automático o manual** (interruptor en ☰ → Eventos; vale para todo el equipo; se cambia desde el portátil o con el PIN):

- **Automático** (por defecto): el sistema detecta las maniobras (despegue, planeo, aterrizaje…).
- **Manual:** en la tarjeta Eventos sale una botonera grande:
  - Despegue, Motor parado / Planeo, Círculo izq./der., Pasada a favor/en contra, Pérdida, Otro, **Vuelo normal**, Aterrizaje, y una nota opcional.
  - El ayudante solo marca el **comienzo** de cada maniobra: termina cuando se marca la siguiente. «Vuelo normal» la cierra sin maniobra especial y el aterrizaje cierra la que esté en curso.
  - Se ve «En curso: Planeo · 6 s» y los tramos salen como bandas de color en las gráficas.
  - Lo que detecta el sistema sale como **sugerencia** atenuada («el sistema detectó: Despegue…»), que se acepta con un toque.
  - Los eventos manuales se pueden editar o borrar, con «Deshacer».
- **En los dos modos** siguen siendo automáticos los avisos de seguridad: sensores, enlace, batería, referencias y altura.
- El análisis usa los tramos manuales (en manual) o la detección (en automático), y la IA sabe el modo y el origen de cada evento.

**El resto:**

- **Fijar referencias en tierra:** altura 0, casa, hora 0, rumbo de pista… cada una a mano, del sensor o en automático, con aviso de dispersión.
- **Analizar lo recibido** y, en Vuelos, **Análisis** del pendiente. Como no hay SD: «Guardar sin SD».
- **Abrir sesión .tlm:** para la grabación de a bordo descargada con `descargar_vuelo.mjs`.
- **Simulador:** casillas por sensor (IMU, barómetro, GPS, brújula, INA219, mandos, SD), fallo en vuelo de un sensor a los N s y «40 s quieto antes». Sirven para «Simulador (solo aquí)» y para «Simular vuelo para todos».

## Guardar en Google Drive

Los vuelos guardados (con su CSV y su resumen) y las grabaciones de las sesiones en vivo se guardan en la carpeta que diga `CARPETA_DATOS` en el archivo **`ajustes.env`** (no en `.env`, que es solo para la clave y el PIN). Ahora mismo:

```
CARPETA_DATOS=G:\Mi unidad\UCAAir_Telemetria
```

Esa carpeta está dentro de **Google Drive para ordenador**, así que todo se sube solo a tu Drive; sin internet se guarda en el portátil y se sube cuando vuelva la conexión.

- Al arrancar, la ventana negra dice «Vuelos y sesiones en: …». Si sale «✖ No puedo escribir en G:\…», Google Drive no está abierto: ese día se guarda en la carpeta del asistente. Abre Google Drive y vuelve a abrir el programa.
- La cola de la IA y el contador de gasto se quedan en el portátil (`asistente/datos`).
- Usa tu Drive personal, **nunca el Drive de electrónica del club** (es solo de lectura).

### Otras líneas opcionales de `ajustes.env`

Todas están explicadas en `ajustes.env.example` (cópialo como `ajustes.env`). Las de la IA:

```
#IA_MODELO=sonnet
#IA_COMPARTIDA=no
#IA_MODO=suscripcion
```

Las del mapa y los adjuntos:

```
# Mapa: otra fuente de teselas ({z} {x} {y}), su atribución y zoom máximo
#MAPA_URL=https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}
#MAPA_ATRIBUCION=Esri, Maxar, Earthstar Geographics
#MAPA_ZMAX=19
# si: el portátil pide las teselas y las reenvía (solo en memoria, nunca en disco)
#MAPA_PROXY=si
# Radio en el USB: NO hace falta (se detecta sola). Solo para forzarla: estacion o lr02, y los baudios
#LORA_RECEPTOR=lr02
#BAUDIOS=9600
# Tamaño máximo de cada adjunto del contexto de un vuelo, en MB
#ADJUNTO_MAX_MB=50
```

## Modo competición (v2.8)

Menú ☰ → **Modo de la web** → **Competición**. La web pasa a una sola pantalla para quien va al lado del piloto (sin Post-vuelo, Vuelos, Aviones ni Asistente). Se vuelve con **Análisis**, que sigue exactamente igual. Cada dispositivo recuerda su modo.

| Qué se ve | De dónde sale |
|---|---|
| Altura sobre el suelo / límite (y sobre el mar) | Sensor de altura menos la **altura 0**. Sobre el mar: + la altitud del campo (del GPS al fijar la altura 0, o escrita en el menú) |
| Barra vertical a la derecha | De 0 al límite, con franjas verde, ámbar y roja; en el menú se cambia entre suelo y mar |
| Variómetro | v<sub>z</sub> y cuántos segundos faltan para el límite (o para el suelo del planeo) a ese ritmo |
| Cronómetro de 60 s | Empieza solo al despegar; objetivo 81 m (máximo de la ecuación 6: más alto puntúa menos). Predice la altura a los 60 s, los puntos y cuántos metros sobran o faltan; la barra marca «OBJETIVO 60 s» |
| Carrera de despegue / declarada | Metros recorridos en vivo desde que el avión empieza a rodar (desde parado, > 2 m/s), integrando la velocidad GPS. Al despegar se queda con la distancia hasta el instante en que dejó el suelo: la rotación (cabeceo, con IMU) y/o el codo de la velocidad (la aceleración cae al despegar). Precisión: ±3 m con 2 paquetes por segundo, ±5–6 m con uno cada 1,1 s. Se colorea frente a la distancia declarada en el menú (20/40/60 m). También sale en modo Análisis → En vivo («Carrera de despegue») y en los eventos |
| Fase / PLANEO | El planeo que puntúa es el **primer** corte de motor (< 1 A) **después de los 60 s** del ascenso; acaba al pasar otra vez de 1 A, a los 7 min o al aterrizar (§8.6 y §9.5.2). Cronómetro de 7 min y metros planeados. Los demás cortes salen como «Motor parado» y no puntúan |
| Botones de fase (arriba) | **1 · Despegue y planeo** (pulsado al empezar) → **Pitstop** (cronómetro de 2 min) → **2 · Despegue y pilones**, en ese orden. Los pulsa el ayudante: la web no adivina la fase por los aterrizajes. En la fase 1 se puede repetir la carrera de despegue (el cronómetro de 60 s vuelve a empezar); volver a la 1 desde otra fase empieza una ronda nueva |
| Pilones y botón «Aterrizando» | Tras el pitstop, el segundo despegue; los pilones empiezan en el primer tramo con viento en cola (rumbo opuesto al del despegue, ±45°) o, como mucho, a los 60 s (§8.6). Muestra el tiempo desde que empiezan (el oficial lo cronometran los jueces). El suelo de 10 m avisa en el planeo que puntúa y en los pilones; el botón «Aterrizando» (en gris salvo en esas dos fases) lo calla hasta tocar tierra |
| Zonas en el mapa | Área de vuelo (verde) y zona prohibida (roja), dibujadas tocando sus esquinas en el mapa (menú ☰). Aviso al acercarse al borde (ámbar a 30 m, rojo a 10 m) y si se sale del área o se entra en la zona prohibida |
| Velocidades, ángulo de ataque / ideal, actitud, aceleración | Las mismas de En vivo. El ideal sale de la ficha del avión (campo nuevo «Ángulo de ataque ideal») o del menú |
| Batería | Tensión, corriente, potencia, consumido, temperatura y % (capacidad y celdas de la ficha) |
| Hacia el despegue, mapa y enlace | Flecha respecto al morro, distancia, paquetes perdidos (últimos 20 s y total), ritmo, RSSI, SNR y GPS |

Colores: verde → ámbar → rojo con degradado. Por defecto la altura pasa a ámbar a 20 m del límite y a rojo a 10 m; en el planeo y en los pilones, el suelo de 10 m avisa a 15 m (ámbar) y 5 m (rojo) por encima. Todo se cambia en el menú. Lo que no tiene sensor sale en gris con «sin sensor».

**Pitidos** (se activan en el menú, con botones para escucharlos): techo agudo bip-bip, zonas dos tonos que suben, suelo del planeo grave que baja, enlace perdido ding-dong, cronómetros (60 s del ascenso y 7 min del planeo) tic en los 3 últimos segundos y largo al final. Suenan una vez al entrar en ámbar y sin parar en rojo; si hay varios en rojo, manda la altura. La batería solo da un «tic» corto y suave al pasar a ámbar y otro al pasar a rojo (nunca se repite ni suena encima de otro aviso). El ángulo de ataque no pita: solo cambia de color.

**Descargar los datos del vuelo (ZIP)**: `sesion_en_vivo.csv` (se abre en Análisis → Post-vuelo), `eventos.txt` y `competicion.json` (límites, altura a los 60 s, planeos, pérdidas). El `.tlm` de cada vuelo lo sigue guardando el portátil solo.

## Modo competición AeroCup 2027 (clase manual) · prototipo

Menú ☰ → **Modo de la web** → **AeroCup**. Usa la misma pantalla que XtraChallenge, pero con lo que pide el reglamento de AeroCup (la configuración de cada competición se guarda por separado). Arriba, los botones de las tres pruebas dinámicas (§5.2): **Prueba de despegue**, **Prestaciones en vuelo** y **Lanzamiento de agua**.

| Qué se ve | Regla de AeroCup |
|---|---|
| Altura con techo de **120 m** y suelo de **30 m** (barra y avisos) | §5.2.1: entre 30 y 120 m sobre el terreno. El suelo avisa desde que el avión llega a 30 m tras despegar; el botón «Aterrizando» lo calla en la aproximación |
| Prueba de despegue: altura máxima del intento frente a 30 m y «VÁLIDO» | §5.2.3: el vuelo vale si llega a 30 m. 2 turnos de 2 intentos |
| Carrera de despegue frente a **60 m**, con la penalización de la tabla 5.3 (−10, −25, −100, −125) | §5.2.3 |
| Prestaciones en vuelo: botón «Bandera» (la 1.ª empieza el tiempo), tramos k/20, tiempo, **energía del circuito en Wh** y previsión al ritmo actual | §5.2.4: S_MFP = 50·(t_min/t)² + 50·(E_min/E)² + 25 |
| Energía de la batería en Wh (= ∫V·I dt), potencia y Wh/km | Puntúa en la prueba de vuelo; necesita el sensor de corriente |
| Lanzamiento de agua: cuenta atrás de **20 min**, vuelos, sueltas en la piscina (a mano) y flecha hacia la **piscina** (se marca en el mapa desde el menú) | §5.2.6 |
| Viento estimado con su límite de **8 m/s** de media (rachas 12) | §5.2.1 (en XtraChallenge, 6 m/s, §8.7) |

El ZIP de «Descargar los datos del vuelo» se llama `competicion_aerocup_…` y su `competicion.json` lleva los despegues, los circuitos, el lanzamiento de agua y la energía.
