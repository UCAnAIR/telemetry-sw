# Propulsión eléctrica y baterías (valores orientativos)

## Modelo de motor sin escobillas (1.er orden)
- Constantes: Kv (rpm/V en vacío), Rm (resistencia del bobinado, Ω), I0 (corriente en vacío, A, a una tensión de referencia).
- Ecuaciones: rpm = Kv·(V − I·Rm); par = Kt·(I − I0) con Kt = 60/(2π·Kv) N·m/A; potencia en el eje = (V − I·Rm)·(I − I0); rendimiento = P_eje / (V·I).
- Usa calcular_motor_helice. El modelo no incluye el calentamiento (Rm sube con la temperatura) ni las pérdidas del variador.
- Con este modelo, el rendimiento es η = (1 − I·Rm/V)·(1 − I0/I) y es máximo con I ≈ √(I0·V/Rm) (derivando η respecto a I).
- Orientativo: rendimiento de un motor «outrunner» de calidad, 75–90 % cerca de esa corriente; baja mucho a corriente muy alta (pérdidas I²·Rm) o muy baja (pérdidas en vacío).
- Variador (ESC): rendimiento orientativo 90–97 %; a gas parcial, algo menos.

## Hélice
- Empuje T = C_T·ρ·n²·D⁴ y potencia P = C_P·ρ·n³·D⁵ (n en rev/s, D en m).
- C_T y C_P dependen de la hélice y del avance J = V/(n·D). En estático (J = 0) de hélices de aeromodelo, orientativo: C_T ≈ 0,08–0,14 y C_P ≈ 0,03–0,08 (sube con el paso). Las bases de datos de hélices de UIUC (Brandt y Selig) tienen medidas reales: si sabéis la hélice exacta, mejor usar esos datos.
- En vuelo, el empuje cae al aumentar la velocidad. El empuje estático sirve para el despegue, no para crucero.
- «g/W» estático orientativo: 4–8 g/W según hélice y motor (hélices grandes y lentas, más g/W).

## Baterías LiPo
- Tensión por celda: 4,20 V cargada; 3,7 V nominal; ~3,8–3,85 V para guardarlas; no bajar de ~3,3 V con carga ni de ~3,0 V en reposo (orientativo; mirad la hoja del fabricante).
- La tensión cae con la corriente (resistencia interna): el % de carga por tensión solo vale con la batería en reposo.
- Usar como mucho ~80 % de la capacidad alarga la vida de la batería.
- La tasa «C» comercial suele ser optimista. Corriente = C × capacidad (Ah): 2200 mAh a 10 C son 22 A.
- Usa calcular_bateria para tensión por celda, % estimado, tasa C y autonomía.

## Baterías de iones de litio (18650, 21700)
- Tensión por celda: 4,20 V cargada; la mínima depende de la celda (2,5–3,0 V, mirad la hoja).
- Corriente continua mucho más baja que una LiPo de igual tamaño (orientativo: celdas «de alta descarga» de 10–30 A); a cambio, más energía por kilo.

## Consumo en vuelo
- Energía: Wh = V·A·h; mAh = ∫I·dt (la caja integra la corriente: campo «mah»).
- Comparar el consumo medido con el del modelo del motor ayuda a detectar hélices mal elegidas, motor que se calienta o batería degradada (más caída de tensión de la esperada).
