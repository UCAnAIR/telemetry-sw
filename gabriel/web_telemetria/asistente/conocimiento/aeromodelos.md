# Aerodinámica de aeromodelos de competición (valores orientativos)

Estos rangos sirven para decidir si un resultado es plausible, no para diseñar. Cuando haya datos del avión (ficha del avión, polar medida), mandan los datos.

## Carga alar W/S
- Se calcula como W/S = m·g/S (N/m²) o en g/dm² = masa (g) / superficie (dm²). Usa la herramienta calcular_actuaciones.
- Orientativo: entrenadores y «park flyers», 30–60 g/dm²; acrobáticos y deportivos, 60–100 g/dm²; aviones de carga de competición, muy variable según la carga útil (se diseñan para el máximo C_L con poca velocidad de despegue).
- Más carga alar ⇒ más velocidad de pérdida (V_s ∝ √(W/S)) y más carrera de despegue.

## C_L máximo según el perfil (orientativo)
- Hay que distinguir el C_l del perfil (2D, de túnel) y el C_L del ala (3D). Estimación habitual: C_L,máx del ala ≈ 0,9 · c_l,máx del perfil (Raymer, ala recta sin flecha). Es orientativo.
- Perfil simétrico tipo NACA 0012 a Re ≈ 2–5·10⁵: c_l,máx del orden de 1,0–1,2.
- Perfiles de intradós plano tipo Clark Y: del orden de 1,2–1,4.
- Perfiles de alta sustentación a bajo Re como el Selig S1223: diseñado para c_l,máx > 2 a Re ≈ 2·10⁵ (Selig y Guglielmo, «High-Lift Low Reynolds Number Airfoil Design», J. of Aircraft, 1997). Es muy sensible a la calidad del entelado y a la turbulencia.
- Flaps simples o «flaperones»: aumentan el C_L,máx; el incremento depende mucho del tipo y del recorrido (orientativo: varias décimas). Si el avión tiene flaps, pide al equipo el ángulo usado en el contexto del vuelo.
- Un C_L de despegue por encima de ~1,6 en un ala sin flaps suele indicar un error de masa, superficie, viento o velocidad.

## C_D0 (resistencia parásita) — orientativo
- Aeromodelo limpio con tren fijo: del orden de 0,025–0,05.
- Con carga externa, tren grande, cables o fuselaje «caja»: puede pasar de 0,05.
- Con la polar medida en planeos (C_D = C_D0 + k·C_L²), se puede estimar C_D0 del propio avión: si sale negativo o mayor de ~0,1, los puntos de planeo no son buenos.

## Factor de Oswald e
- Fórmula de Raymer para ala recta: e = 1,78·(1 − 0,045·AR^0,68) − 0,64 (Raymer, «Aircraft Design: A Conceptual Approach»). Para AR = 6–10 da 0,78–0,86.
- Rango habitual en aeromodelos: 0,7–0,85 (orientativo). Lo bajan el fuselaje, los marginales poco cuidados y un ala con mucho diedro o torsión.
- Resistencia inducida: C_Di = k·C_L², k = 1/(π·e·AR).

## Relación L/D
- L/D máx teórica = 1 / (2·√(C_D0·k)). Usa calcular_actuaciones.
- Orientativo: aeromodelos deportivos 8–14; veleros de modelismo, 15–25 o más.
- La «distancia/altura» de un planeo medido con GPS es respecto al SUELO: con viento de cola sale mayor que la L/D real y con viento de cara, menor.

## Número de Reynolds
- Re = ρ·V·c/μ. Usa calcular_reynolds (μ con la ley de Sutherland).
- Un ala de 0,25 m de cuerda a 15 m/s está en Re ≈ 2,5·10⁵: régimen de bajo Reynolds, con burbujas de separación laminar. Los datos de perfiles a Re de aviones grandes (10⁶–10⁷) NO valen aquí: buscad polares a Re 1–5·10⁵.

## Velocidades características (polar parabólica)
- V de pérdida: V_s = √(2W/(ρ·S·C_L,máx)).
- V de L/D máxima (máximo alcance de un avión de hélice eléctrico): C_L = √(C_D0/k).
- V de mínima potencia (máxima autonomía y mínima tasa de caída en planeo): C_L = √(3·C_D0/k), más lenta.
- Volar cerca de la mínima potencia deja poco margen sobre la pérdida: en viraje la V de pérdida sube con √n (n = 1/cos φ: a 60° de alabeo, n = 2).

## Despegue
- Modelo: a = [T − D − μ·(W − L)]/m evaluada a 0,7·V_LO; s = (V_LO − V_viento)²/(2a); V_LO ≈ 1,1·V_s. Usa calcular_actuaciones.
- Coeficiente de rodadura μ (orientativo): asfalto o pista lisa, ~0,02–0,05; hierba corta, ~0,05–0,10; hierba alta o tierra blanda, más.
- El viento de cara reduce mucho la carrera: s ∝ (V_LO − V_w)².
