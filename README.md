# Rumbo · optimizador de rutas

Página web que ordena las visitas a clientes por la ruta más corta. Se elige la salida (depósito o local) y los clientes del día, y devuelve:

- el orden de visitas, con hora estimada de llegada a cada cliente,
- los km y el tiempo total,
- el recorrido en el mapa,
- los links de Google Maps para el chofer (por tramos de 10 paradas) y el envío por WhatsApp,
- una hoja para imprimir.

Todo corre en el navegador: no hay servidor propio ni base de datos, y no se guarda ningún dato.

## Cómo calcula

- **Distancias:** por calle, con el servidor público de demostración de [OSRM](https://project-osrm.org/). Si no responde, usa la distancia en línea recta multiplicada por 1,3, a 30 km/h.
  > El servidor de demostración de OSRM es solo para pruebas. Para uso productivo hay que levantar un OSRM propio y cambiar la constante `OSRM` en `app.js`.
- **Orden:**
  - Hasta 12 clientes: orden óptimo exacto (programación dinámica de Held-Karp).
  - Más clientes: vecino más cercano y arranques aleatorios, con mejoras 2-opt y Or-opt durante 1,5 s.
  - Se puede optimizar por tiempo de viaje o por distancia.

## Uso manual

Una línea por punto, `Nombre; latitud; longitud`. La primera línea es la salida.

## Uso desde otro sistema (GeneXus / Flota)

Se abre la página con parámetros en la URL. La ruta se calcula sola al abrir.

| Parámetro | Formato | Ejemplo |
|---|---|---|
| `o` | salida: `Nombre~lat~lon` | `Imprenta~-34.8937~-56.1659` |
| `b` | id de la salida en el sistema de origen (opcional) | `15` |
| `p` | clientes separados por `\|`: `cod~Nombre~lat~lon~horario~minutos~id` (cod, horario —M, T o 9-12—, minutos de visita e id son opcionales) | `12~Cliente A~-34.91~-56.15~M~20~1532\|15~Cliente B~-34.90~-56.20` |
| `r` | `1` vuelve a la salida (por defecto), `0` termina en el último cliente | `1` |
| `t` | hora de salida `HH:MM` | `08:00` |
| `s` | minutos por visita | `10` |
| `c` | `duration` (por defecto) o `distance` | `duration` |
| `sel` | `1`: no calcula al abrir, muestra la lista de clientes de `p` para elegir cuáles visitar | `1` |
| `h` | `0`: arranca con "Respetar horarios de visita" desmarcado | `0` |
| `pre` | `1`: con `sel=1`, los clientes llegan marcados (el sistema de origen ya los filtró) | `1` |
| `g` | URL (http/https) donde guardar la ruta calculada: muestra el botón "Guardar como plan" | `https://hermes.com.uy/gps18/h.rumboplanguardar` |

### Guardar como plan

Si vino `g`, debajo de la ruta aparece **Guardar como plan**. Abre `g?d=<plan>` en otra pestaña, con el plan codificado para URL:

```
salida HH:MM | id salida | km | minutos totales | parada | parada | ...
parada = id~orden~HH:MM estimada~ventana desde~ventana hasta~minutos de visita
```

La ventana va en minutos del día (`0~0` = sin horario; "de mañana" = `0~720`, "de tarde" = `780~1440`). Solo se mandan las paradas con `id`: las cargadas a mano en el cuadro de texto no se guardan. En Flota lo recibe `RumboPlanGuardar`, que pide el móvil y la fecha, y después se compara con el recorrido real del GPS.

Los parámetros pueden ir en la query (`?o=...&p=...`) o en el hash (`#o=...&p=...`). **Se recomienda el hash:** no viaja al servidor (los datos de los clientes no llegan a GitHub) y admite listas de cientos de puntos.

Hay que codificar los valores para URL (por ejemplo `UrlEncode()` en GeneXus). Los nombres no deben contener `~` ni `|`.

Ejemplo:

```
https://skipertech.github.io/rumbo/?o=Imprenta~-34.8937~-56.1659&p=1~Pocitos~-34.9105~-56.15|2~Malvin~-34.892~-56.103&t=08:00&s=10
```

Límite: 90 puntos por ruta. Con muchos puntos conviene mandar nombres cortos para no pasar el largo máximo de la URL.

## Archivos

- `index.html`, `styles.css`: la página.
- `app.js`: lectura de datos, distancias, mapa (Leaflet + OpenStreetMap) y links.
- `tsp.js`: algoritmo de orden de visitas. No depende de nada y se puede probar con Node.

© Skipertech
