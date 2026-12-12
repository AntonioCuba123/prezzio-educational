# prezzio-educational

Experimentación económica con agentes sintéticos para decidir pensiones y becas en universidades privadas (mercado inicial: Perú), antes de aplicarlas.

> La simulación compara escenarios. No predice matrícula real, no identifica causalidad, y la aceptación simulada no es matricula observada. Los ejemplos de este documento usan supuestos ficticios.

## 1. El problema

Una universidad privada fija su pensión casi siempre mirando el pasado: lo que cobro el ano anterior, mas un reajuste, mas lo que cobra la competencia. De ahi salen cuatro dificultades:

| Dificultad | Consecuencia |
|---|---|
| No se conoce cuanto cae la matricula si sube la pension (la elasticidad) | Se pierde matricula o se deja ingreso sobre la mesa |
| Las becas se reparten sin medir a quien alcanzan ni cuanto cuestan | Se regalan descuentos a quien igual se habria matriculado |
| Los indicadores son promedios | Se oculta que el estudiante de menor ingreso reacciona distinto |
| El plan es estatico | No se sabe que pasa si el ingreso de las familias cae 10% |

Probar una politica de precios en la realidad es lento (un precio por ano), caro y no se puede deshacer. Un error se paga durante una cohorte completa.

## 2. La idea

Construir un mercado sintetico donde cada estudiante decide por si mismo y probar ahi las politicas, tantas veces como haga falta, antes de aplicar una sola.

1. Se crea una poblacion de estudiantes sinteticos, cada uno con una disposicion a pagar (WTP), un ingreso familiar, un presupuesto y un merito.
2. Se aplica una politica: una pension, una beca, un choque de ingreso.
3. Cada estudiante decide: se matricula si el precio que le toca es menor o igual que lo que esta dispuesto y puede pagar.
4. Se suman matricula, ingresos, costo de becas y beneficio, y se repite con muchas semillas para medir la incertidumbre.
5. Una persona decide. La herramienta no recomienda por si sola: muestra el costo de cada opcion.

Los supuestos de mercado (rango de WTP, costos, tamano de mercado) los pone quien usa la herramienta. El programa nunca los inventa ni los trae por defecto.

## 3. Un ejemplo de punta a punta

Supuestos ficticios, tomados del caso analitico del PRD: WTP uniforme entre 600 y 1.500, costo variable 450 por estudiante, costo fijo 300.000, mercado de 2.000 postulantes potenciales.

**Pregunta 1: que pension conviene?**

```bash
node src/edu/cli.js tuition optimize --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price-range 600,1500 --step 75 --current-price 850 --runs 200 --seed 42
```

```text
price  enrolled    conv.    revenue    profit  P(loss)  elasticity
  850   1,444.6    72.2%  1,227,919   277,844       0%       -1.31   (pension actual)
  975   1,167.3    58.4%  1,138,127   312,838       0%       -1.85   (mejor beneficio)
1,350     334.7    16.7%    451,791     1,194      49%       -8.98
```

Con esos supuestos, pasar de 850 a 975 sube el beneficio 12,6% y baja la matricula 19,2%. La herramienta marca la frontera entre beneficio y matricula; elegir un punto de esa frontera es una decision de la universidad, no un calculo.

**Pregunta 2: que beca cuesta menos por estudiante adicional?**

```bash
node src/edu/cli.js scholarship compare --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price 975 --income-link 0.6 --policy need30:need:30:40 --policy merit20:merit:20:20
```

```text
policy   enrolled  recipients  scholarship cost   profit  access T1  cost / extra student
none      1,167.3           0                 0  312,838      14.0%                     -
need30    1,633.8         617           180,380  377,349      74.2%                   387
merit20   1,253.2         320            62,384  295,538      21.0%                   726
```

La beca por necesidad (30% de descuento al 40% de menor ingreso) lleva el acceso del tercil mas pobre de 14% a 74%. El costo de la beca incluye descuentos a quienes igual se habrian matriculado, y eso queda a la vista.

**Pregunta 3: y si el ingreso de las familias cae?**

```bash
node src/edu/cli.js stress --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price 975 --scenario adverso:-10:0
```

El resultado depende mucho de cuanto del choque de ingreso llega a la disposicion a pagar (`--income-passthrough`). En una prueba con choques tomados del empleo formal peruano, la caida de matricula fue casi proporcional a ese traspaso (con traspaso 1, un choque de -5,4% quitaba 10,5% de matricula; con 0,25, solo 2,5%). Ese supuesto pesa mas que el choque mismo, y hay que estimarlo con datos.

## 4. Como decide un estudiante

- **Regla** (PRD, seccion 8): se matricula si el precio efectivo es menor o igual que `min(WTP, presupuesto)`.
- **Beneficio:** suma de `(precio efectivo - costo variable)` menos costo fijo, todo en el mismo horizonte.
- **Poblacion:** WTP uniforme entre los extremos dados, o registros importados (se remuestrean con reemplazo). El ingreso es un rango percentil (0 es el mas pobre); `--income-link` fija cuanto sigue al WTP (0 independiente, 1 mismo orden). El presupuesto, si se da, crece con el ingreso. El merito es independiente salvo que venga en el archivo.
- **Becas:** `all`, `need` (el porcentaje de menor ingreso) o `merit` (el porcentaje de mayor merito), con un descuento sobre la pension de lista.
- **Escenarios:** el choque de ingreso escala WTP y presupuesto por `1 + choque x passthrough` (passthrough por defecto 1, es un supuesto); el choque de costo escala el costo variable.
- **Capacidad:** si la demanda supera los cupos, se asigna por sorteo con prioridad fija por estudiante (`lottery`) o por merito (`merit`).
- **Replicas:** cada replica usa una semilla derivada de `--seed`. Todas las celdas (precio, politica, escenario) se evaluan sobre la misma poblacion, de modo que las diferencias entre ellas no son ruido de muestreo.
- **Resultados:** matricula (media, P5, P95), conversion, ocupacion, ingresos, costo de becas, beneficio (media, P5, P95), probabilidad de perdida, elasticidad, punto de equilibrio y acceso por tercil de ingreso. Cada exportacion incluye parametros, version del motor y semilla.

## 5. Por que confiar en el motor (y hasta donde)

- **Contra una solucion exacta.** Para WTP uniforme existe una formula cerrada (PRD, seccion 9): con los supuestos del ejemplo, el optimo es 975 y el beneficio 312.500. `benchmark` compara el motor contra esa formula; en la verificacion hecha, la desviacion maxima fue 1,93 errores estandar.
- **Reproducible.** Misma semilla, mismo resultado.
- **Rapido.** En las mediciones hechas, 10.000 agentes por 50 precios en una replica tardaron unos 13 ms, y 10.000 agentes por 51 precios con 20 replicas, 0,55 s.
- **Con pruebas.** `npm test` ejecuta las pruebas del motor, los importadores, el servidor MCP y el CLI heredado.

Lo que todavia no esta demostrado:

- **No se ha validado con datos reales.** El backtest (`validate`) solo se ha probado con datos sinteticos. En una serie sintetica con ruido, una regresion lineal simple (error absoluto medio 29,9) le gano por poco al motor (30,7). Hoy no hay evidencia de que el motor supere a modelos simples.
- **No hay datos publicos que lo permitan.** Se busco en las bases de Neon del proyecto y en los datos abiertos de SUNEDU y universidades. Hay admision agregada de universidades publicas (UNMSM) y valores del credito por escala de algunas privadas (PUCP), pero **ninguna serie de pensiones por carrera y periodo con la matricula observada**. Eso es lo que pide `validate`, y solo lo tiene la propia universidad.
- **El efecto del precio no se identifica solo con precios publicos.** Si todos los alumnos vieron el mismo reajuste (la PUCP subio 2,0% parejo en todas las escalas), no hay variacion para estimar elasticidad.

## 6. Como empezar

Requisitos: Node.js 18 o superior. Sin dependencias.

```bash
npm test
node src/edu/cli.js --help
```

Se ejecuta con `node src/edu/cli.js` (o `prezzio-edu` si se instala con `npm link`).

| Comando | Para que sirve |
|---|---|
| `tuition optimize` | Barrido de pensiones con matricula minima opcional y frontera beneficio-matricula |
| `scholarship compare` | Compara politicas de becas (siempre incluye `none` como referencia) |
| `stress` | Escenarios economicos; `baseline` sin choques siempre se incluye |
| `benchmark` | Valida el motor contra la solucion analitica |
| `market generate` | Exporta la poblacion sintetica (reproducible con la semilla) |
| `import ...` | Valida archivos institucionales y arma el historial de una carrera |
| `validate` | Backtest: calibra con los periodos tempranos, predice los ultimos N y compara con modelos simples |

Opciones comunes: `--budget MIN,MAX`, `--income-link 0-1`, `--income-passthrough N`, `--capacity N`, `--allocation lottery|merit`, `--agents N`, `--runs N`, `--seed N`, `--students archivo.csv|json`, `--config archivo.json`, `--out resultados.csv|json`.

```bash
# Exportar la poblacion sintetica
node src/edu/cli.js market generate --agents 5000 --wtp 600,1500 --budget 500,1200 --income-link 0.5 --seed 42 --out poblacion.csv

# Validar el motor contra la formula cerrada
node src/edu/cli.js benchmark --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 --price-range 600,1500 --step 75
```

## 7. Usarlo con datos de una universidad

El camino previsto, en orden:

1. **Importar** los archivos institucionales. Cada uno se valida y resume:
   ```bash
   node src/edu/cli.js import admissions admision.csv
   node src/edu/cli.js import build --admissions admision.csv --pensions pensiones.csv --costs costos.csv \
     --capacity-file capacidad.csv --career Ingenieria --market-size 2000 --out historial.csv --config-out derivados.json
   ```
2. **Confirmar los supuestos derivados.** `import build` propone costo variable por estudiante (costos variables entre matriculados), costo fijo y cupos, a partir del ultimo periodo comun. **El rango de WTP y el tamano de mercado nunca se derivan**; el tamano de mercado no es el numero de postulantes.
3. **Hacer el backtest:**
   ```bash
   node src/edu/cli.js validate --data historial.csv --holdout-periods 2 --report
   ```
   `validate` calibra un WTP uniforme por minimos cuadrados con los periodos de entrenamiento, predice los reservados con el motor y los compara con cuatro referencias: ultimo valor, media, regresion lineal y logit en el precio. Dice si el motor gana, pierde o empata en error absoluto medio. Con pocos periodos la comparacion es evidencia debil, y el informe lo advierte.
4. **Experimentar** con `tuition optimize`, `scholarship compare` y `stress` usando los supuestos confirmados.

Formatos (CSV con encabezado; separador coma, punto y coma o tabulador; una fila es un periodo):

| Archivo | Columnas (obligatorias primero) |
|---|---|
| admision | `period, career, applicants, admitted, enrolled` (unico por periodo y carrera) |
| pensiones | `period, career, tuition` y opcionales `discount_pct, scholarship_students` |
| costos | `period, career, category, type (fixed o variable), amount` (total del periodo) |
| capacidad | `period, career, seats` y opcionales `campus, occupied` |
| historial (salida de `import build`) | `period, price, enrolled` y opcionales `career, market_size` |

La pension, los costos y el periodo deben estar en el mismo horizonte. `price` del historial es la pension de lista menos el descuento promedio. Los periodos van en orden cronologico; `validate` reserva los ultimos N.

Si tienes registros de estudiantes, `--students archivo.csv|json` los usa en lugar de la poblacion uniforme: columna `wtp` obligatoria; `income`, `budget` y `merit` (0 a 1) opcionales.

Limitacion de los formatos: la pension es por carrera. Universidades que cobran por escala socioeconomica y por credito (como la PUCP) no encajan directamente; habria que convertir con supuestos explicitos sobre creditos y distribucion de alumnos por escala.

## 8. Estado

| Pieza | Estado |
|---|---|
| Poblaciones reproducibles, barrido de precios, demanda, ingresos y beneficio, becas, escenarios, capacidad, replicas, exportacion CSV/JSON, benchmark analitico | Implementado y con pruebas |
| Importacion de datos | Registros de estudiantes y archivos de admision, pensiones, costos y capacidad, con validacion y derivacion de supuestos. Faltan retencion, oferta y prospectos |
| Optimizacion | Barrido de precios con restriccion de matricula minima y frontera beneficio-matricula. No hay optimizacion conjunta de pension y beca |
| Backtest con calibracion de WTP uniforme (`validate`) | Implementado; probado solo con datos sinteticos. Falta calibrar con datos reales y elasticidades por segmento |
| Herramientas MCP | Implementado y con pruebas |
| `market generate`, `import` | Implementado (`market generate` sin perfiles predefinidos: los supuestos los da el usuario) |
| Competencia, desercion, expansion de sedes, interfaz web, API REST | No implementado |
| `program evaluate`, `scholarship optimize` | No implementado |

La especificacion completa y el estado por requisito estan en `PREZZIO_EDUCATION_PRD.md` (seccion 26).

## 9. Servidor MCP

`node src/mcp.js` (o `prezzio-mcp`) expone por stdio cuatro herramientas educativas (`tuition_optimize`, `scholarship_compare`, `tuition_stress`, `tuition_benchmark`) junto con las de precios y tasas. Los supuestos del usuario (rango de WTP, costos, tamano de mercado, choques, politicas) son entradas obligatorias: el agente debe pedirlas, nunca inventarlas, y cada respuesta las repite junto con la semilla, la version y las replicas. Limites por MCP: 200 precios, 500 replicas, 20.000 agentes.

## 10. Estructura del repositorio

| Ruta | Contenido |
|---|---|
| `src/edu/` | Motor educativo: `engine.js` (simulacion), `cli.js`, `io.js`, `importers.js`, `validate.js`, `mcp-tools.js` |
| `src/mcp.js` | Servidor MCP |
| `test/` | Pruebas (`node --test`) |
| `PREZZIO_EDUCATION_PRD.md` | Especificacion del producto y estado por requisito |
| `src/` (resto) | Codigo heredado, ver abajo |

### Codigo heredado

Los archivos de `src/` fuera de `src/edu/` vienen del Prezzio original (precios de producto y tasas de credito): el CLI `abs` (`src/cli.js` y `src/cli/`), `abs-credit` (`src/credit-cli.js`) y la parte de precios y tasas del servidor MCP. Al copiarlos al repo se habian aplanado las carpetas y `abs` no arrancaba; se restauro `src/cli/` y hoy tienen pruebas de humo (`test/abs-cli.test.js`). No forman parte del motor educativo.
