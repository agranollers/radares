# Radares

Avisador de radares para conducir por España, hecho como aplicación web instalable (PWA) para Android.
Avisa con voz y pitidos de los radares que tienes por delante, con antelación según tu velocidad, te dice qué tipo de radar es, qué mide, el límite y si vas por encima.

## Qué avisa

| Tipo | Qué mide | De dónde sale |
|---|---|---|
| Radar fijo | Velocidad instantánea en un punto | DGT, Servei Català de Trànsit, Gobierno Vasco, Navarra, ayuntamientos (Madrid, Donostia, Salamanca), OpenStreetMap |
| Radar de tramo | Velocidad media entre dos puntos | DGT, SCT, Gobierno Vasco, Madrid, Salamanca, OpenStreetMap |
| Radar de semáforo | Paso en rojo | OpenStreetMap |
| Radar en remolque | Velocidad instantánea (puede estar o no) | Servei Català de Trànsit |
| Radar móvil anunciado | Velocidad instantánea, solo el día anunciado | León, Murcia, Donostia |
| Zona habitual de radar móvil | Lugares con muchas multas de radar móvil | Datos de multas de Madrid y Barcelona |
| Tramo de vigilancia (INVIVE) | Tramos donde la DGT intensifica el radar móvil | DGT |
| Aviso sin confirmar (desactivado por defecto) | Notas de usuarios | OpenStreetMap |

Los datos vienen de la recopilación abierta **«Radares Anunciados»** (publicada en datos.gob.es, se regenera cada 6 horas), que reúne las fuentes oficiales. Los radares de semáforo, y los límites y nombres de calle que faltan, se completan con OpenStreetMap al construir los datos.

## Cómo funciona

- **Antelación:** el primer aviso llega unos 30 s antes (a 120 km/h, 1 km); el segundo, unos 9 s antes. En ciudad, a unos 250 m. Se puede elegir corta, normal o larga.
- **Dirección:** solo avisa de los radares que tienes delante en tu sentido de marcha; si el radar tiene sentido conocido, descarta los de la calzada contraria.
- **Tramos:** al entrar calcula tu velocidad media real, los km que quedan y a qué velocidad puedes ir para salir con la media dentro del límite.
- **Límite de la vía:** además del límite de cada radar, consulta a OpenStreetMap el de la calle o carretera por la que vas (necesita datos; si el servidor no responde, se indica «desconocido»).
- **Sin conexión:** los radares quedan guardados en el móvil. Con conexión se renuevan solos cada 6 horas.
- **Privacidad:** la app no tiene servidor propio ni envía tu ubicación a nadie; solo pregunta a OpenStreetMap por el límite de un punto cercano.

## Instalar en Android

1. Abre la dirección de la app en **Chrome**.
2. Menú ⋮ → **Instalar aplicación** (o «Añadir a pantalla de inicio»).
3. Ábrela desde el icono, pulsa **Empezar a conducir** y permite la ubicación.
4. Ponla en el soporte con la pantalla encendida (la app impide que se apague). Para usarla a la vez que Google Maps, ábrelas en **pantalla dividida**.

Limitación de las apps web: Android no les da el GPS con la pantalla apagada o si la app queda en segundo plano.

## Límites honestos

- Las cabinas de la DGT pueden estar vacías: la DGT rota los cinemómetros.
- Los radares móviles de la Guardia Civil y de las policías, los camuflados y el helicóptero Pegasus no se publican.
- Los límites marcados «según OpenStreetMap» son aproximados. Manda siempre la señal.
- Un avisador por GPS es legal en España; los detectores e inhibidores de radar no.

## Desarrollo

```
node build/serve.mjs            # servidor local en http://localhost:4330 (demo: /?demo&x=4&v=110)
node build/build-data.mjs       # renueva app/data/radares.json (feed + OpenStreetMap)
node build/build-data.mjs --cache   # igual, sin consultar OpenStreetMap (usa la caché)
node build/build-demo.mjs       # recalcula el recorrido de la demostración
node build/check-pwa.mjs        # comprueba con Chrome que es instalable y funciona sin conexión
python build/make-icons.py      # regenera los iconos
```

`app/` es el sitio estático que se publica. `.github/workflows/publicar.yml` lo publica en GitHub Pages en cada cambio y renueva los radares cada lunes.

Licencias de los datos: DGT (CC BY 4.0), Servei Català de Trànsit (Llicència oberta d'ús d'informació), ayuntamientos (CC BY 4.0 u otras, según la fuente), © colaboradores de OpenStreetMap (ODbL 1.0).
