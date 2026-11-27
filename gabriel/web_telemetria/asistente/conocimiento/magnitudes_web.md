# Cómo calcula la web cada magnitud (para interpretar bien los datos)

## Altura y velocidad vertical
- h = 44 330·[1 − (p/p0)^(1/5,255)], con p0 = presión media en tierra los 2 s antes de dar motor. Media móvil de 0,6 s; v_z derivando la altura suavizada 1,2 s.

## Cabeceo y alabeo
- Filtro complementario con τ = 2 s: el giróscopo manda a corto plazo y la gravedad a largo plazo.

## Distancia de despegue
- Doble integración de la aceleración longitudinal desde el reposo (restando el sesgo y g·sen θ), corrigiendo la deriva para que la velocidad coincida con la del GPS al despegar. El inicio es el acelerador por encima del 50 %; el despegue, cuando cae la vibración de las ruedas tras la rotación.

## Viento
- Método del círculo: V_viento = (V_GPS,máx − V_GPS,mín)/2 en el último círculo completo con el acelerador fijo; viene de rumbo(V_máx) + 180°. Sin círculo, no hay viento medido (salvo que se escriba a mano).

## Velocidad del aire, C_L y despegue sin viento
- V_LO = V_GPS(despegue) + viento de cara. C_L = 2·m·g/(ρ·V_LO²·S) con ρ = p0/(287,05·T0). s0 = s·(V_LO/(V_LO − V_cara))².

## Ángulo de ataque
- α = θ − γ + i_w, con γ = atan(v_z/V_h) y V_h la velocidad horizontal respecto al aire (GPS menos viento). Error típico ±1–3°.
- α crítico: media del α máximo en los 2,5 s antes de cada pérdida detectada. α óptimo: máximo de una parábola L/D(α) ajustada a los tramos de planeo estables.

## Planeos
- Tramos de 5 s o más en el aire con acelerador < 5 %. Distancia/altura respecto al SUELO (con viento cambia).

## Energía (sensor INA219)
- Corriente «ibat» (A) y consumo «mah» (mAh) integrados en el avión; potencia = tensión × corriente; Wh = ∫V·I·dt. Tensión por celda = tensión / nº de celdas de la batería del avión (si no se sabe, se estima y se dice).
