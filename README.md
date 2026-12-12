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

Opciones comunes: `--budget MIN,MAX`, `--income-link 0-1`, `--income-passthrough N`, `--capacity N`, `--allocation lottery|merit`, `--agents N`, `--runs N`, `--seed N`, `--students archivo.csv|json`, `--config archivo.json`, `--out resultados.csv|json`. Ayuda completa: `node src/edu/cli.js --help`.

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
| Importacion de datos | Solo archivo de registros de estudiantes (CSV o JSON); no hay importadores de admision, costos ni capacidad por sede |
| Optimizacion | Barrido de precios con restriccion de matricula minima y frontera beneficio-matricula; no hay optimizacion conjunta de pension y beca |
| Calibracion historica, backtesting, comparacion con logit, elasticidades por segmento | No implementado (obligatorio de forma manual para el piloto) |
| Herramientas MCP (`tuition_optimize`, `scholarship_compare`, `tuition_stress`, `tuition_benchmark`) | Implementado y con pruebas, en el servidor `prezzio-mcp` |
| Competencia, desercion, expansion de sedes, interfaz web, API REST | No implementado |
| `market generate`, `program evaluate`, `validate` | No implementado |

## Servidor MCP

`node src/mcp.js` (o `prezzio-mcp`) expone por stdio las herramientas educativas junto con las de precios y tasas. Los supuestos del usuario (rango de WTP, costos, tamano de mercado, choques, politicas) son entradas obligatorias: el agente debe pedirlas, nunca inventarlas, y cada respuesta las repite junto con la semilla, la version y las replicas. Limites por MCP: 200 precios, 500 replicas, 20.000 agentes.

## Codigo heredado

Los archivos de `src/` fuera de `src/edu/` vienen del Prezzio original (precios de producto y tasas de credito). Son el CLI `abs` (`src/cli.js` y `src/cli/`), `abs-credit` (`src/credit-cli.js`) y el servidor MCP de precios y tasas (`src/mcp.js`). Al copiarlos al repo se habian aplanado las carpetas y `abs` no arrancaba; se restauro `src/cli/` y hoy tienen pruebas de humo (`test/abs-cli.test.js`). No forman parte del motor educativo.
