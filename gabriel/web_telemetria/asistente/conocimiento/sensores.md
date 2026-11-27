# Sensores de la caja de telemetría y sus errores típicos

## Barómetro BMP280 (altura y velocidad vertical)
- Hoja de datos de Bosch: precisión relativa de presión ±0,12 hPa (≈ ±1 m) entre 950 y 1050 hPa a 25 °C; precisión absoluta ±1 hPa; coeficiente de temperatura del offset ±1,5 Pa/K (≈ ±12,6 cm por cada °C).
- Deriva térmica: el sol directo o el calor del variador dentro del fuselaje cambian la temperatura del sensor y la altura medida deriva. Mejor dentro, protegido y con espuma.
- Viento y velocidad: la presión dinámica (q = ½ρV²) se suma o se resta a la estática si el sensor «ve» el flujo. A 15 m/s, q ≈ 138 Pa, del orden de 11 m de altura. Por eso el barómetro debe ir en un hueco sin corriente de aire (ni la de la hélice).
- La altura es relativa a la presión de la pista al empezar (si cambia el tiempo durante el día, la referencia se mueve: unos metros por hora con cambios de presión normales).

## GPS HGLRC M100-5883 (u-blox M10)
- Módulo de dron con chip u-blox M10 (10.ª generación), antena cerámica, 72 canales; GPS/QZSS L1C/A, SBAS, Galileo E1B/C, BeiDou B1I y GLONASS L1OF; 115 200 bps; protocolo UBX; hasta 10 Hz; 3,3–5 V; 21×21×8 mm; 7,7 g; brújula QMC5883 por I2C (datos del fabricante y de las tiendas).
- Precisión horizontal del orden de 2 m (dato del fabricante, cielo abierto); la vertical es peor (típicamente 1,5–2 veces la horizontal, orientativo). El mensaje UBX NAV-PVT da en cada punto su propia precisión: hAcc (horizontal), vAcc (vertical) y sAcc (velocidad): la web descarta los puntos con hAcc > 5 m.
- Velocidad: la del GPS (por efecto Doppler) es mucho mejor que derivar posiciones; sAcc suele ser de décimas de m/s. La velocidad vertical del GPS (velD) se puede fusionar con la del barómetro.
- Latencia: la solución llega con algo de retraso respecto a la IMU (orientativo, del orden de 0,1 s a 10 Hz): no compares instantes exactos entre GPS e IMU sin tenerlo en cuenta.
- Las posiciones tienen ruido de pocos metros: sumar distancias entre puntos con ruido ALARGA las distancias cortas (p. ej. la carrera de despegue por GPS sale más larga).
- Configuración recomendada para el avión: NAV-PVT a 10 Hz, modelo dinámico «airborne <2g», constelaciones GPS + Galileo + BeiDou (+ GLONASS si el M10 lo admite a la vez con la frecuencia elegida: con 4 constelaciones algunos M10 bajan la frecuencia máxima; comprobarlo con u-center).

## Brújula QMC5883 (rumbo de proa)
- Da el rumbo magnético de la proa; con la declinación (en Cádiz, menor de 1° en 2026: revisar) se pasa a rumbo verdadero.
- Se perturba mucho con las corrientes del motor, del variador y de los cables de la batería (campos magnéticos que cambian con el gas) y con piezas de hierro cercanas. Montarla lo más lejos posible (p. ej. en el ala o en un mástil), con los cables de potencia trenzados.
- Calibración de hierro duro y blando: girar el avión despacio en todas las orientaciones (o al menos 360° en horizontal, con el motor como en vuelo si se puede), guardar el máximo y el mínimo de cada eje: offset = (máx + mín)/2 (hierro duro) y escala = media de los semiejes / semieje del eje (hierro blando, aproximación diagonal). Guardar los 6 valores en el firmware.
- Con el rumbo de proa y la velocidad GPS se estima el viento de forma continua (mínimos cuadrados). Es menos fiable que el círculo completo: si no coinciden, manda el círculo.

## IMU BMI160 (acelerómetro y giróscopo)
- El giróscopo tiene un sesgo (offset) que cambia con la temperatura: se mide con el avión quieto y se resta, pero puede derivar durante el vuelo. La hoja de Bosch da valores típicos de offset del orden de ±3 °/s (giróscopo) y ±40 mg (acelerómetro) antes de calibrar.
- Vibraciones del motor: si la caja no está amortiguada, el acelerómetro mide vibraciones de varios g. Con la SD a 100 Hz, las vibraciones de más de 50 Hz se «doblan» (aliasing) y aparecen a frecuencias falsas.
- El acelerómetro mide fuerza específica (no la aceleración pura): en reposo marca 1 g hacia arriba.

## Sensor de tensión y corriente INA219
- Hoja de datos de Texas Instruments (SBOS448G): mide la tensión del bus de 0 a 26 V; el rango de tensión en el shunt es como mucho ±320 mV (con PGA /8); resolución del shunt 10 µV y del bus 4 mV; ADC de 12 bits.
- La corriente máxima medible es I = 0,32 V / R_shunt. El módulo típico lleva un shunt de 0,1 Ω ⇒ ±3,2 A: NO sirve para la corriente del motor de un aeromodelo (decenas de amperios) sin cambiar el shunt.
- Con un shunt de 1 mΩ el rango llega a ±320 A teóricos, pero cada paso de 10 µV son 10 mA y el shunt disipa I²·R (40 A ⇒ 1,6 W): hay que elegir su potencia y recalibrar (registro de calibración: Cal = trunc(0,04096 / (Current_LSB·R_shunt))).
- Error típico de corriente según la hoja: ±0,2 % (máx. ±0,5 % en el INA219A) en condiciones de la hoja; a esto se suma la tolerancia del shunt.
- El bus de 26 V como máximo admite baterías de hasta 6S LiPo (25,2 V cargada).

## Radio LoRa (telemetría en vivo)
- La radio manda unas 2 muestras por segundo y pierde paquetes: los picos cortos (golpes, vibraciones) solo se ven en la SD.
- RSSI por debajo de unos −115 dBm o SNR negativo: el enlace está al límite.
