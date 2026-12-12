# prezzio-educational

Experimentación económica con agentes sintéticos para decidir pensiones y becas en universidades privadas (mercado inicial: Perú), antes de aplicarlas.

> La simulación compara escenarios. No predice matrícula real, no identifica causalidad, y la aceptación simulada no es matrícula observada. Los ejemplos de este documento usan supuestos ficticios.

![Barrido de pensiones: la curva de beneficio y la de matrícula se dibujan precio a precio, con la pensión actual y la mejor marcadas](docs/prezzio-edu-demo.gif)

El GIF muestra el barrido de pensiones del ejemplo de la sección 3, con salidas reales del motor y supuestos ficticios.

## 1. El problema

Una universidad privada fija su pensión casi siempre mirando el pasado: lo que cobró el año anterior, más un reajuste, más lo que cobra la competencia. De ahí salen cuatro dificultades:

| Dificultad | Consecuencia |
|---|---|
| No se conoce cuánto cae la matrícula si sube la pensión (la elasticidad) | Se pierde matrícula o se deja ingreso sobre la mesa |
| Las becas se reparten sin medir a quién alcanzan ni cuánto cuestan | Se regalan descuentos a quien igual se habría matriculado |
| Los indicadores son promedios | Se oculta que el estudiante de menor ingreso reacciona distinto |
| El plan es estático | No se sabe qué pasa si el ingreso de las familias cae 10% |

Probar una política de precios en la realidad es lento (un precio por año), caro y no se puede deshacer. Un error se paga durante una cohorte completa.

## 2. La idea

Construir un mercado sintético donde cada estudiante decide por sí mismo y probar ahí las políticas, tantas veces como haga falta, antes de aplicar una sola.

1. Se crea una población de estudiantes sintéticos, cada uno con una disposición a pagar (WTP), un ingreso familiar, un presupuesto y un mérito.
2. Se aplica una política: una pensión, una beca, un choque de ingreso.
3. Cada estudiante decide: se matricula si el precio que le toca es menor o igual que lo que está dispuesto y puede pagar.
4. Se suman matrícula, ingresos, costo de becas y beneficio, y se repite con muchas semillas para medir la incertidumbre.
5. Una persona decide. La herramienta no recomienda por sí sola: muestra el costo de cada opción.

Los supuestos de mercado (rango de WTP, costos, tamaño de mercado) los pone quien usa la herramienta. El programa nunca los inventa ni los trae por defecto.

## 3. Un ejemplo de punta a punta

Supuestos ficticios, tomados del caso analítico del PRD: WTP uniforme entre 600 y 1.500, costo variable 450 por estudiante, costo fijo 300.000, mercado de 2.000 postulantes potenciales.

**Pregunta 1: ¿qué pensión conviene?**

```bash
node src/edu/cli.js tuition optimize --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price-range 600,1500 --step 75 --current-price 850 --runs 200 --seed 42
```

```text
price  enrolled    conv.    revenue    profit  P(loss)  elasticity
  850   1,444.6    72.2%  1,227,919   277,844       0%       -1.31   (pensión actual)
  975   1,167.3    58.4%  1,138,127   312,838       0%       -1.85   (mejor beneficio)
1,350     334.7    16.7%    451,791     1,194      49%       -8.98
```

Con esos supuestos, pasar de 850 a 975 sube el beneficio 12,6% y baja la matrícula 19,2%. La herramienta marca la frontera entre beneficio y matrícula; elegir un punto de esa frontera es una decisión de la universidad, no un cálculo.

**Pregunta 2: ¿qué beca cuesta menos por estudiante adicional?**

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

La beca por necesidad (30% de descuento al 40% de menor ingreso) lleva el acceso del tercil más pobre de 14% a 74%. El costo de la beca incluye descuentos a quienes igual se habrían matriculado, y eso queda a la vista.

**Pregunta 3: ¿y si el ingreso de las familias cae?**

```bash
node src/edu/cli.js stress --wtp 600,1500 --cost 450 --fixed-cost 300000 --market-size 2000 \
  --price 975 --scenario adverso:-10:0
```

Con estos supuestos, un choque de -10% reduce la matrícula 20,6% (de 1.167 a 927). El resultado depende mucho de cuánto del choque de ingreso llega a la disposición a pagar (`--income-passthrough`). En una prueba con choques tomados del empleo formal peruano, la caída de matrícula fue casi proporcional a ese traspaso (con traspaso 1, un choque de -5,4% quitaba 10,5% de matrícula; con 0,25, solo 2,5%). Ese supuesto pesa más que el choque mismo, y hay que estimarlo con datos.

## 4. Cómo decide un estudiante

- **Regla** (PRD, sección 8): se matricula si el precio efectivo es menor o igual que `min(WTP, presupuesto)`.
- **Beneficio:** suma de `(precio efectivo - costo variable)` menos costo fijo, todo en el mismo horizonte.
- **Población:** WTP uniforme entre los extremos dados, o registros importados (se remuestrean con reemplazo). El ingreso es un rango percentil (0 es el más pobre); `--income-link` fija cuánto sigue al WTP (0 independiente, 1 mismo orden). El presupuesto, si se da, crece con el ingreso. El mérito es independiente salvo que venga en el archivo.
- **Becas:** `all`, `need` (el porcentaje de menor ingreso) o `merit` (el porcentaje de mayor mérito), con un descuento sobre la pensión de lista.
- **Escenarios:** el choque de ingreso escala WTP y presupuesto por `1 + choque x passthrough` (passthrough por defecto 1, es un supuesto); el choque de costo escala el costo variable.
- **Capacidad:** si la demanda supera los cupos, se asigna por sorteo con prioridad fija por estudiante (`lottery`) o por mérito (`merit`).
- **Réplicas:** cada réplica usa una semilla derivada de `--seed`. Todas las celdas (precio, política, escenario) se evalúan sobre la misma población, de modo que las diferencias entre ellas no son ruido de muestreo.
- **Resultados:** matrícula (media, P5, P95), conversión, ocupación, ingresos, costo de becas, beneficio (media, P5, P95), probabilidad de pérdida, elasticidad, punto de equilibrio y acceso por tercil de ingreso. Cada exportación incluye parámetros, versión del motor y semilla.

## 5. Por qué confiar en el motor (y hasta dónde)

- **Contra una solución exacta.** Para WTP uniforme existe una fórmula cerrada (PRD, sección 9): con los supuestos del ejemplo, el óptimo es 975 y el beneficio 312.500. `benchmark` compara el motor contra esa fórmula; en la verificación hecha, la desviación máxima fue 1,93 errores estándar.
- **Reproducible.** Misma semilla, mismo resultado.
- **Rápido.** En las mediciones hechas, 10.000 agentes por 50 precios en una réplica tardaron unos 13 ms, y 10.000 agentes por 51 precios con 20 réplicas, 0,55 s.
- **Con pruebas.** `npm test` ejecuta las pruebas del motor, los importadores, el servidor MCP y el CLI heredado.

Lo que todavía no está demostrado:

- **No se ha validado con datos reales.** El backtest (`validate`) solo se ha probado con datos sintéticos. En una serie sintética con ruido, una regresión lineal simple (error absoluto medio 29,9) le ganó por poco al motor (30,7). Hoy no hay evidencia de que el motor supere a modelos simples.
- **No hay datos públicos que lo permitan.** Se buscó en las bases de Neon del proyecto y en los datos abiertos de SUNEDU y universidades. Hay admisión agregada de universidades públicas (UNMSM) y valores del crédito por escala de algunas privadas (PUCP), pero **ninguna serie de pensiones por carrera y periodo con la matrícula observada**. Eso es lo que pide `validate`, y solo lo tiene la propia universidad.
- **El efecto del precio no se identifica solo con precios públicos.** Si todos los alumnos vieron el mismo reajuste (la PUCP subió 2,0% parejo en todas las escalas), no hay variación para estimar elasticidad.

## 6. Cómo empezar

Requisitos: Node.js 18 o superior. Sin dependencias.

```bash
npm test
node src/edu/cli.js --help
```

Se ejecuta con `node src/edu/cli.js` (o `prezzio-edu` si se instala con `npm link`).

| Comando | Para qué sirve |
|---|---|
| `tuition optimize` | Barrido de pensiones con matrícula mínima opcional y frontera beneficio-matrícula |
| `scholarship compare` | Compara políticas de becas (siempre incluye `none` como referencia) |
| `stress` | Escenarios económicos; `baseline` sin choques siempre se incluye |
| `benchmark` | Valida el motor contra la solución analítica |
| `market generate` | Exporta la población sintética (reproducible con la semilla) |
| `import ...` | Valida archivos institucionales y arma el historial de una carrera |
| `validate` | Backtest: calibra con los periodos tempranos, predice los últimos N y compara con modelos simples |

Opciones comunes: `--budget MIN,MAX`, `--income-link 0-1`, `--income-passthrough N`, `--capacity N`, `--allocation lottery|merit`, `--agents N`, `--runs N`, `--seed N`, `--students archivo.csv|json`, `--config archivo.json`, `--out resultados.csv|json`.

```bash
# Exportar la población sintética
node src/edu/cli.js market generate --agents 5000 --wtp 600,1500 --budget 500,1200 --income-link 0.5 --seed 42 --out poblacion.csv

# Validar el motor contra la fórmula cerrada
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
2. **Confirmar los supuestos derivados.** `import build` propone costo variable por estudiante (costos variables entre matriculados), costo fijo y cupos, a partir del último periodo común. **El rango de WTP y el tamaño de mercado nunca se derivan**; el tamaño de mercado no es el número de postulantes.
3. **Hacer el backtest:**
   ```bash
   node src/edu/cli.js validate --data historial.csv --holdout-periods 2 --report
   ```
   `validate` calibra un WTP uniforme por mínimos cuadrados con los periodos de entrenamiento, predice los reservados con el motor y los compara con cuatro referencias: último valor, media, regresión lineal y logit en el precio. Dice si el motor gana, pierde o empata en error absoluto medio. Con pocos periodos la comparación es evidencia débil, y el informe lo advierte.
4. **Experimentar** con `tuition optimize`, `scholarship compare` y `stress` usando los supuestos confirmados.

Formatos (CSV con encabezado; separador coma, punto y coma o tabulador; una fila es un periodo):

| Archivo | Columnas (obligatorias primero) |
|---|---|
| admisión | `period, career, applicants, admitted, enrolled` (único por periodo y carrera) |
| pensiones | `period, career, tuition` y opcionales `discount_pct, scholarship_students` |
| costos | `period, career, category, type (fixed o variable), amount` (total del periodo) |
| capacidad | `period, career, seats` y opcionales `campus, occupied` |
| historial (salida de `import build`) | `period, price, enrolled` y opcionales `career, market_size` |

La pensión, los costos y el periodo deben estar en el mismo horizonte. `price` del historial es la pensión de lista menos el descuento promedio. Los periodos van en orden cronológico; `validate` reserva los últimos N.

Si tienes registros de estudiantes, `--students archivo.csv|json` los usa en lugar de la población uniforme: columna `wtp` obligatoria; `income`, `budget` y `merit` (0 a 1) opcionales.

Limitación de los formatos: la pensión es por carrera. Universidades que cobran por escala socioeconómica y por crédito (como la PUCP) no encajan directamente; habría que convertir con supuestos explícitos sobre créditos y distribución de alumnos por escala.

## 8. Estado

| Pieza | Estado |
|---|---|
| Poblaciones reproducibles, barrido de precios, demanda, ingresos y beneficio, becas, escenarios, capacidad, réplicas, exportación CSV/JSON, benchmark analítico | Implementado y con pruebas |
| Importación de datos | Registros de estudiantes y archivos de admisión, pensiones, costos y capacidad, con validación y derivación de supuestos. Faltan retención, oferta y prospectos |
| Optimización | Barrido de precios con restricción de matrícula mínima y frontera beneficio-matrícula. No hay optimización conjunta de pensión y beca |
| Backtest con calibración de WTP uniforme (`validate`) | Implementado; probado solo con datos sintéticos. Falta calibrar con datos reales y elasticidades por segmento |
| Herramientas MCP | Implementado y con pruebas |
| `market generate`, `import` | Implementado (`market generate` sin perfiles predefinidos: los supuestos los da el usuario) |
| Competencia, deserción, expansión de sedes, interfaz web, API REST | No implementado |
| `program evaluate`, `scholarship optimize` | No implementado |

La especificación completa y el estado por requisito están en `PREZZIO_EDUCATION_PRD.md` (sección 26).

## 9. Servidor MCP

`node src/mcp.js` (o `prezzio-mcp`) expone por stdio cuatro herramientas educativas (`tuition_optimize`, `scholarship_compare`, `tuition_stress`, `tuition_benchmark`) junto con las de precios y tasas. Los supuestos del usuario (rango de WTP, costos, tamaño de mercado, choques, políticas) son entradas obligatorias: el agente debe pedirlas, nunca inventarlas, y cada respuesta las repite junto con la semilla, la versión y las réplicas. Límites por MCP: 200 precios, 500 réplicas, 20.000 agentes.

## 10. Estructura del repositorio

| Ruta | Contenido |
|---|---|
| `src/edu/` | Motor educativo: `engine.js` (simulación), `cli.js`, `io.js`, `importers.js`, `validate.js`, `mcp-tools.js` |
| `src/mcp.js` | Servidor MCP |
| `test/` | Pruebas (`node --test`) |
| `PREZZIO_EDUCATION_PRD.md` | Especificación del producto y estado por requisito |
| `src/` (resto) | Código heredado, ver abajo |

### Código heredado

Los archivos de `src/` fuera de `src/edu/` vienen del Prezzio original (precios de producto y tasas de crédito): el CLI `abs` (`src/cli.js` y `src/cli/`), `abs-credit` (`src/credit-cli.js`) y la parte de precios y tasas del servidor MCP. Al copiarlos al repo se habían aplanado las carpetas y `abs` no arrancaba; se restauró `src/cli/` y hoy tienen pruebas de humo (`test/abs-cli.test.js`). No forman parte del motor educativo.
