# prezzio-educational

Experimentacion economica con agentes sinteticos para universidades privadas (mercado inicial: Peru). Simula pensiones, becas, escenarios de estres y restricciones de capacidad antes de aplicarlos. Ver `PREZZIO_EDUCATION_PRD.md` para la especificacion completa.

La simulacion compara escenarios; no predice matricula real, no identifica causalidad y la aceptacion simulada no es matricula observada.

## Requisitos

Node.js 18 o superior. Sin dependencias.

```bash
npm test
```

## Uso: `prezzio-edu`

Se ejecuta con `node src/edu/cli.js` (o `prezzio-edu` si se instala con `npm link`). Los supuestos de mercado y costos son obligatorios y no tienen valores por defecto: son del usuario.

```bash
# Barrido de pensiones (51 precios) con comparacion contra la pension actual
node src/edu/cli.js tuition optimize --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price-range 600,1500 --step 18 --current-price 850 --runs 200 --seed 42

# Comparar politicas de becas (se incluye siempre "none" como referencia)
node src/edu/cli.js scholarship compare --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price 975 --income-link 0.6 --policy need30:need:30:40 --policy merit20:merit:20:20 --policy all10:all:10

# Escenarios economicos (los choques los define el usuario; "baseline" sin choques siempre se incluye)
node src/edu/cli.js stress --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price 975 --scenario adverse:-10:5 --scenario severe:-25:10

# Validacion del motor contra la solucion analitica (valores del PRD, seccion 9)
node src/edu/cli.js benchmark --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price-range 600,1500 --step 75
```

```bash
# Exportar la poblacion sintetica (reproducible con la semilla)
node src/edu/cli.js market generate --agents 5000 --wtp 600,1500 --budget 500,1200 --income-link 0.5 --seed 42 --out poblacion.csv

# Importar archivos institucionales (admision, pensiones, costos, capacidad) y armar el historial de una carrera
node src/edu/cli.js import admissions admision.csv
node src/edu/cli.js import build --admissions admision.csv --pensions pensiones.csv --costs costos.csv \
  --capacity-file capacidad.csv --career Ingenieria --market-size 2000 --out historial.csv --config-out derivados.json

# Backtest: calibra con los periodos tempranos, predice los ultimos N y compara con modelos simples
node src/edu/cli.js validate --data historial.csv --holdout-periods 2 --report
```

Opciones comunes: `--budget MIN,MAX`, `--income-link 0-1`, `--income-passthrough N`, `--capacity N`, `--allocation lottery|merit`, `--agents N`, `--runs N`, `--seed N`, `--students archivo.csv|json`, `--config archivo.json`, `--out resultados.csv|json`. Ayuda completa: `node src/edu/cli.js --help`.

## Datos institucionales y validacion

Formatos de los archivos (CSV con encabezado, separador coma, punto y coma o tabulador; una fila es un periodo):

| Archivo | Columnas (obligatorias primero) |
|---|---|
| admision | `period, career, applicants, admitted, enrolled` (unico por periodo y carrera) |
| pensiones | `period, career, tuition` y opcionales `discount_pct, scholarship_students` |
| costos | `period, career, category, type (fixed o variable), amount` (total del periodo) |
| capacidad | `period, career, seats` y opcionales `campus, occupied` |
| historial (salida de `import build`) | `period, price, enrolled` y opcionales `career, market_size` |

- La pension, los costos y el periodo deben estar en el mismo horizonte. `price` del historial es la pension de lista menos el descuento promedio.
- Los periodos van en orden cronologico en el archivo; `validate` reserva los ultimos N.
- `import build` deriva, del ultimo periodo comun, el costo variable por estudiante (costos variables entre matriculados), el costo fijo y los cupos. Son propuestas para que las confirmes: **el rango de WTP y el tamano de mercado nunca se derivan** (el tamano de mercado no es el numero de postulantes).
- `validate` calibra un WTP uniforme por minimos cuadrados con los periodos de entrenamiento, predice los reservados con el motor y los compara con cuatro referencias: ultimo valor, media, regresion lineal y logit en el precio. Dice si el motor gana, pierde o empata en error absoluto medio. Con pocos periodos la comparacion es evidencia debil; el informe lo advierte.

## Modelo implementado

- Regla de decision (PRD, seccion 8): el estudiante se matricula si el precio efectivo es menor o igual que `min(WTP, presupuesto)`. Beneficio: suma de `(precio efectivo - costo variable)` menos costo fijo, todo en el mismo horizonte.
- Poblacion: WTP uniforme entre los extremos dados, o registros importados (se remuestrean con reemplazo). El ingreso del hogar es un rango percentil; `--income-link` fija cuanto sigue al WTP (0 independiente, 1 mismo orden). El presupuesto, si se da, crece con el ingreso. El merito es independiente salvo que venga en el archivo.
- Becas: `all`, `need` (el porcentaje de menor ingreso) o `merit` (el porcentaje de mayor merito), con un descuento sobre la pension de lista.
- Escenarios: el choque de ingreso escala WTP y presupuesto por `1 + choque x passthrough` (passthrough por defecto 1, es un supuesto); el choque de costo escala el costo variable.
- Capacidad: si la demanda supera los cupos, se asigna por sorteo con prioridad fija por estudiante (`lottery`) o por merito (`merit`).
- Replicas: cada replica usa una semilla derivada de `--seed`; todas las celdas (precio, politica, escenario) se evaluan sobre la misma poblacion, de modo que las diferencias entre celdas no son ruido de muestreo.
- Resultados: matricula (media, P5, P95), conversion, ocupacion, ingresos, costo de becas, beneficio (media, P5, P95), probabilidad de perdida, elasticidad, punto de equilibrio y acceso por tercil de ingreso. Cada exportacion incluye parametros, version del motor y semilla.

## Estado respecto al PRD

| Pieza | Estado |
|---|---|
| Poblaciones reproducibles, barrido de precios, demanda/ingresos/beneficio, becas, escenarios, capacidad, replicas, exportacion CSV/JSON, benchmark analitico | Implementado y con pruebas (`npm test`) |
| Importacion de datos | Registros de estudiantes (CSV o JSON) y archivos de admision, pensiones, costos y capacidad con validacion y derivacion de supuestos. Faltan retencion, oferta y prospectos |
| Optimizacion | Barrido de precios con restriccion de matricula minima y frontera beneficio-matricula; no hay optimizacion conjunta de pension y beca |
| Backtesting con calibracion de WTP uniforme y comparacion con modelos simples y logit (`validate`) | Implementado; probado solo con datos sinteticos. Falta calibrar con datos reales, elasticidades por segmento y validacion fuera de muestra con muchos periodos |
| Herramientas MCP (`tuition_optimize`, `scholarship_compare`, `tuition_stress`, `tuition_benchmark`) | Implementado y con pruebas, en el servidor `prezzio-mcp` |
| Competencia, desercion, expansion de sedes, interfaz web, API REST | No implementado |
| `market generate`, `validate`, `import` | Implementado (`market generate` sin perfiles predefinidos: los supuestos los da el usuario) |
| `program evaluate`, `scholarship optimize` | No implementado |

## Servidor MCP

`node src/mcp.js` (o `prezzio-mcp`) expone por stdio las herramientas educativas junto con las de precios y tasas. Los supuestos del usuario (rango de WTP, costos, tamano de mercado, choques, politicas) son entradas obligatorias: el agente debe pedirlas, nunca inventarlas, y cada respuesta las repite junto con la semilla, la version y las replicas. Limites por MCP: 200 precios, 500 replicas, 20.000 agentes.

## Codigo heredado

Los archivos de `src/` fuera de `src/edu/` vienen del Prezzio original (precios de producto y tasas de credito). Son el CLI `abs` (`src/cli.js` y `src/cli/`), `abs-credit` (`src/credit-cli.js`) y el servidor MCP de precios y tasas (`src/mcp.js`). Al copiarlos al repo se habian aplanado las carpetas y `abs` no arrancaba; se restauro `src/cli/` y hoy tienen pruebas de humo (`test/abs-cli.test.js`). No forman parte del motor educativo.
