# Prezzio Education — Product Requirements Document

**Versión:** 0.3 | **Fecha:** 2026-12-11  
**Autor:** Ricardo Cuba Alván  
**Estado:** Especificación con MVP parcial implementado (ver sección 26)  
**Mercado inicial:** Perú — educación superior privada  
**Producto base:** [Prezzio](https://github.com/AntonioCuba123/prezzio)  
**Categoría:** Computational Economics & Decision Intelligence  
**Modelo comercial propuesto:** Consultoría especializada + SaaS B2B

## 1. Resumen ejecutivo

Prezzio Education es una propuesta de plataforma de experimentación económica basada en agentes (ABM), diseñada para simular, evaluar y optimizar decisiones comerciales, académicas y financieras de universidades privadas antes de implementarlas. Construye poblaciones sintéticas heterogéneas para experimentar con pensiones, becas, atributos académicos y escenarios de mercado.

**Propuesta de valor:** reducir la incertidumbre económica mediante experimentación computacional reproducible. No sustituye ERP, CRM ni dashboards.

## 2. Problema

| Problema | Consecuencia |
|---|---|
| Pensiones basadas en históricos | Precios potencialmente subóptimos |
| Elasticidad desconocida | Pérdida de matrículas |
| Becas sin optimización | Sacrificio innecesario de ingresos |
| Apertura de carreras con demanda incierta | Inversiones difíciles de recuperar |
| Indicadores agregados | Heterogeneidad oculta |
| Planeamiento estático | Baja anticipación |
| Deserción | Deterioro del valor de cohortes |

## 3. Visión

Infraestructura de inteligencia económica experimental para educación superior. Flujo: datos institucionales → mercado sintético → motor ABM → políticas alternativas → resultados económicos y de acceso → decisión humana.

## 4. Usuarios objetivo

| Usuario | Necesidad |
|---|---|
| Rectorado y gerencia general | Crecimiento sostenible |
| Finanzas | Ingresos, costos y márgenes |
| Admisión y marketing | Captación, conversión y atributos valorados |
| Planeamiento | Escenarios e inversiones |
| Dirección académica | Portafolio de programas |
| Analistas | Experimentos reproducibles |

## 5. Objetivos y alcance

- Estimar curvas de demanda y elasticidades.
- Optimizar pensiones, becas y descuentos con restricciones de acceso y capacidad.
- Evaluar aceptación de nuevos programas y atributos.
- Identificar políticas robustas ante shocks económicos.
- Cuantificar incertidumbre y generar evidencia para comités directivos.
- No sustituir sistemas transaccionales ni automatizar decisiones individuales de admisión.

## 6. Arquitectura funcional

| Módulo | Función | Fase |
|---|---|---|
| Synthetic Student Engine | Poblaciones sintéticas | MVP |
| Tuition Pricing Engine | Pensiones y demanda | MVP |
| Scholarship Engine | Becas y descuentos | MVP |
| Academic Product Engine | Atributos y nuevos programas | MVP |
| Economic Stress Engine | Shocks de ingresos y costos | MVP |
| Competitive Market Engine | Sustitución entre universidades | V2 |
| Student Lifecycle Engine | Retención, deserción y valor de cohorte | V2 |
| Capacity Engine | Vacantes, aulas y docentes; límite simple en MVP | V2 |
| Campus Expansion Engine | Nuevas sedes | V3 |
| Governance & Regulatory Engine | Trazabilidad y controles | Transversal |

## 7. Modelo de agentes

### Estudiante

Campos propuestos: `agent_id`, `household_income`, `willingness_to_pay`, `education_budget`, `price_sensitivity`, `career_preference`, `modality_preference`, `location`, `travel_cost`, `required_features`, `quality_perception`, `scholarship_eligibility`, `dropout_probability`, `employment_status`.

Los campos representan atributos sintéticos; los datos personales reales deberán minimizarse y protegerse. Deserción y elección competitiva pertenecen a V2.

### Universidad / oferta

Campos: `university_id`, `career_id`, `tuition_fee`, `enrollment_fee`, `capacity`, `fixed_cost`, `variable_cost`, `academic_features`, `scholarship_policy`, `campus_location`, `program_duration`.

### Competidores

V2: ofertas alternativas y opción externa de no matricularse. No se utilizará el sistema para coordinar precios entre competidores.

## 8. Modelo económico

Regla MVP: el agente acepta si el precio efectivo es menor o igual a su disposición a pagar y presupuesto, y cumple sus atributos mínimos y elegibilidad.

$$D_{ij}=\\mathbf{1}(P_j^{ef}\\leq\\min(WTP_i,Budget_i))F_{ij}$$

Demanda emergente: $Q_j=\\sum_i D_{ij}$. La matrícula efectiva debe respetar las vacantes; el mecanismo de asignación debe documentarse.

V2: utilidad de elección discreta $U_{ij}=\\beta_i X_j-\\alpha_i P_j-\\gamma_i C_{ij}+\\epsilon_{ij}$, con alternativa externa.

Función objetivo: maximizar el beneficio esperado sobre precios, becas y atributos, sujeto a capacidad, calidad, acceso y normativa:

$$\\Pi=\\sum_i D_i(P_i-B_i-CV_i)-CF$$

Pensión bruta P, descuento B, costo variable CV y costo fijo CF deben corresponder al mismo horizonte. La rentabilidad no es el único objetivo institucional. Reportar compromisos entre beneficio, matrícula y acceso; no confundir aceptación simulada con matrícula observada.

## 9. Caso demostrativo

Supuestos ficticios mensuales: mercado potencial 2.000; pensión actual S/850; costo variable S/450; costos fijos S/300.000; disposición a pagar uniforme entre S/600 y S/1.500. Sin límites de capacidad, deserción ni competencia.

Demanda esperada: `Q(p) = 2000 * clamp((1500-p)/900, 0, 1)`.
Beneficio: `Q(p)*(p-450)-300000`.

| Indicador | Actual | Óptimo teórico |
|---|---:|---:|
| Pensión | S/850 | S/975 |
| Demanda esperada | 1.444,4 | 1.166,7 |
| Ingresos | S/1.227.778 | S/1.137.500 |
| Beneficio operativo | S/277.778 | S/312.500 |
| Variación del beneficio | — | +12,5% |
| Variación de demanda | — | -19,2% |

El óptimo analítico es S/975. El ejemplo es un benchmark matemático, no una ejecución de Prezzio ni evidencia de una universidad real.

## 10. Requerimientos funcionales

| ID | Requerimiento | Prioridad |
|---|---|---|
| RF-001 | Importar CSV y JSON | P0 |
| RF-002 | Generar poblaciones reproducibles | P0 |
| RF-003 | Configurar distribuciones WTP | P0 |
| RF-004 | Definir atributos y preferencias | P0 |
| RF-005 | Barridos de precios | P0 |
| RF-006 | Demanda, ingresos, costos y beneficio | P0 |
| RF-007 | Comparar becas y descuentos | P0 |
| RF-008 | Escenarios económicos | P0 |
| RF-009 | Restricciones de capacidad | P0 |
| RF-010 | Réplicas con semillas controladas | P0 |
| RF-011 | Exportar CSV y JSON | P0 |
| RF-012 | Reportes ejecutivos | P1 |
| RF-013 | Calibración histórica automatizada | P1 |
| RF-014 | Elasticidades por segmento | P1 |
| RF-015 | Optimización multiobjetivo | P1 |
| RF-016 | Competencia entre universidades | P2 |
| RF-017 | Cohortes multiperiodo | P2 |
| RF-018 | Deserción y retención | P2 |
| RF-019 | Expansión territorial | P2 |
| RF-020 | Herramientas MCP | P1 |

P0: MVP; P1: siguiente versión; P2: expansión. La calibración y validación metodológica manual son obligatorias para el piloto, aunque su automatización sea P1.

## 11. Experiencia de usuario

Workspace con secciones Market, Experiments, Policies, Scenarios y Reports. Pantalla de experimento: precio, demanda, beneficio, conversión, curva de resultados, incertidumbre y comparación de políticas.

Flujo: crear proyecto → importar datos → calibrar población → configurar políticas → ejecutar → comparar → exportar evidencia. Toda ejecución debe mostrar supuestos, versión y semilla.

## 12. Arquitectura tecnológica propuesta

| Componente | Tecnología |
|---|---|
| Motor base | Prezzio / Node.js |
| Education Engine | TypeScript |
| API | REST |
| Web | Next.js |
| Persistencia | PostgreSQL |
| Procesamiento | Worker Threads |
| Integración agéntica | MCP |
| Visualización | ECharts o Plotly |
| Exportación | CSV, JSON, PDF |
| Acceso | RBAC |
| Despliegue | Cloud o infraestructura privada |

Separar motor, orquestación, datos e interfaces. La ejecución computacional no dependerá de un LLM.

## 13. CLI propuesta

Estado a 2026-12-11: `tuition optimize` (sin `--career`), `stress` (con `--scenario` en lugar de `--scenarios` e `--income-shock`) y `scholarship compare` están implementados; `market generate` (sin `--profile`: los supuestos los da el usuario), `validate` (con `--data` y `--holdout-periods`) e `import` también están implementados; `scholarship optimize` y `program evaluate` no lo están. El detalle está en la sección 26. Los comandos de abajo son la propuesta original.

```bash
prezzio-edu market generate --agents 10000 --profile peru-private-university --seed 42
prezzio-edu tuition optimize --career engineering --price-range 600,1500 --step 25 --objective operating-profit
prezzio-edu scholarship optimize --budget 500000 --discount-range 10,50 --objective enrollment
prezzio-edu program evaluate --config programs/artificial-intelligence.json --runs 1000
prezzio-edu stress --scenarios baseline,adverse,severe --income-shock 0,-10,-25 --runs 1000
prezzio-edu validate --data historical-enrollment.csv --holdout-periods 2 --report
```

## 14. Datos

| Dataset | Campos / granularidad |
|---|---|
| Admisión | Postulantes, admitidos, matriculados por carrera y campaña |
| Pensiones | Precio, descuentos y becas por carrera y periodo |
| Costos | Docentes, infraestructura, administración por programa y periodo |
| Oferta | Modalidad, duración y atributos |
| Capacidad | Vacantes y ocupación por sede y programa |
| Retención | Continuidad, retiros y deserción por cohorte |
| Prospectos | Interés, conversión y canal; registros anonimizados |

Fuentes externas potenciales: SUNEDU, INEI (ENAHO y censos), MINEDU, MTPE, BCRP y oferta pública de universidades. Verificar disponibilidad, licencia, actualidad y granularidad.

## 15. Indicadores

Elasticidad, conversión, demanda, ingresos, margen, punto de equilibrio, costo de adquisición, ocupación, eficiencia de becas, accesibilidad por segmento, P5/P95 de resultados y riesgo de pérdidas. En V2: valor económico por estudiante (SLTV), deserción y participación de mercado.

## 16. Validación científica

- Calibración empírica y backtesting de campañas.
- Validación fuera de muestra y comparación con modelos logit, regresiones y benchmarks financieros.
- Sensibilidad, Monte Carlo, convergencia y ablation testing.
- Evaluación de equidad e incertidumbre paramétrica.
- Documentar fuentes, supuestos, errores y límites de uso.

La simulación no identifica causalidad automáticamente. Los efectos de políticas requieren evidencia experimental o econométrica adecuada. El valor incremental frente a modelos simples debe demostrarse.

## 17. Normativa y gobernanza

Referencias peruanas pendientes de verificación de vigencia y aplicabilidad: Ley 30220 (Universitaria), normativa SUNEDU, Ley 29571 (consumidor), Ley 29733 y reglamento vigente (datos personales), Ley 29947 (protección de economía familiar respecto a pensiones), DL 1034 (libre competencia) y normativa institucional. ISO/IEC 42001 y NIST AI RMF son referencias voluntarias cuando correspondan.

Controles: supervisión humana, minimización de datos, trazabilidad, revisión jurídica y académica, políticas transparentes y evaluación de impactos diferenciados. No usar atributos sensibles para precios individualizados discriminatorios ni facilitar coordinación de precios entre competidores.

## 18. Requerimientos no funcionales

| ID | Criterio propuesto |
|---|---|
| RNF-001 | Reproducibilidad con misma versión, configuración y semilla |
| RNF-002 | Soportar 100.000 agentes por experimento |
| RNF-003 | 10.000 agentes × 50 precios en menos de 10 s en hardware de referencia |
| RNF-004 | Cifrado en tránsito y reposo |
| RNF-005 | Minimización o anonimización de datos |
| RNF-006 | Aislamiento entre instituciones |
| RNF-007 | Registro de parámetros, versiones y resultados |
| RNF-008 | CLI independiente de interfaz web |
| RNF-009 | API documentada y exportación abierta |
| RNF-010 | Explicabilidad de supuestos y resultados |

Metas de rendimiento pendientes de benchmarking.

## 19. Modelo comercial y piloto

Discovery: diagnóstico. Pilot: carreras seleccionadas. Professional: laboratorio institucional. Enterprise: múltiples sedes e integraciones. Advisory: consultoría y validación económica.

Entregables del piloto: diagnóstico, población calibrada, experimentos de pensiones y becas, informe financiero y de riesgos, alternativas para comité y evidencia reproducible autorizada.

## 20. Roadmap indicativo

| Semanas | Entregable |
|---|---|
| 1–4 | Datos y agentes |
| 5–8 | Pricing |
| 9–12 | Becas y estrés |
| 13–16 | Calibración y validación |
| 17–20 | Interfaz e integraciones |
| 21–24 | Piloto institucional |

## 21. Criterios de aceptación MVP

Estado a 2026-12-11. Se marca lo que tiene prueba automatizada o una ejecución verificada; las notas indican los límites.

- [x] Importar datos institucionales estructurados. Se importan registros de estudiantes y archivos de admisión, pensiones, costos y capacidad (4 de los 7 conjuntos de la sección 14; faltan oferta, retención y prospectos). Los nombres de columnas son una propuesta y solo se probaron con archivos sintéticos.
- [x] Generar poblaciones reproducibles. Misma versión, configuración y semilla dan el mismo resultado (prueba automatizada).
- [x] Simular al menos 50 precios. Un barrido de 51 precios entre 600 y 1.500 con paso 18 se ejecutó con 10.000 agentes.
- [x] Comparar tres políticas de becas. `scholarship compare` acepta cualquier número de políticas y se ejecutó con tres (necesidad, mérito y general).
- [x] Ejecutar tres escenarios económicos. `stress` ejecuta la línea base más los escenarios que defina el usuario; se ejecutó con base, adverso y severo.
- [x] Calcular demanda, ingresos y beneficio.
- [x] Aplicar restricciones de capacidad. Sorteo o mérito cuando la demanda supera los cupos (prueba automatizada).
- [x] Exportar resultados y parámetros. CSV (con archivo `.meta.json`) y JSON, con versión, semilla y supuestos.
- [x] Documentar supuestos y limitaciones. README y aviso en cada resultado; falta una nota metodológica formal.
- [ ] Validar contra un benchmark económico. Parcial: el motor coincide con la solución analítica del caso de la sección 9 (WTP uniforme, sin presupuesto, capacidad, becas ni choques). Eso valida la implementación, no el modelo frente a datos reales de una universidad. `validate` hace un backtest con modelos simples, pero solo se probó con historiales sintéticos, así que no hay validación con datos reales.

## 22. Riesgos

| Riesgo | Mitigación |
|---|---|
| Mala calibración | Validación empírica |
| Datos insuficientes | Diagnóstico previo |
| Confundir simulación con predicción | Comunicar incertidumbre |
| Sobreoptimización | Restricciones y múltiples objetivos |
| Discriminación | Evaluación de equidad |
| Resistencia institucional | Pilotos acotados |
| Complejidad | Modularidad |
| Falta de ventaja frente a modelos simples | Benchmarking independiente |

## 23. Diferenciación

ERP registra; dashboard describe; Excel modela escenarios financieros; Prezzio propone experimentación económica especializada con agentes heterogéneos y políticas reproducibles. Excel también puede implementar simulaciones y ABM mediante programación: la ventaja buscada es la especialización, no una exclusividad matemática.

## 24. Posicionamiento

**PREZZIO / EDUCATION — Simulate before you decide.**

Computational Economics for Higher Education. Experimenta con el mercado educativo antes de comprometer recursos, modificar pensiones o lanzar nuevas carreras.

## 25. Decisión estratégica y pendientes

Comenzar con un motor especializado en economía universitaria, no una plataforma integral de gestión educativa. Activos centrales: metodología, calibración y experimentación reproducible.

La universidad no compra un dashboard adicional: compra capacidad de evaluar consecuencias económicas antes de implementar decisiones.

**Decisiones propuestas pendientes de validación:** mercado inicial peruano, modelo comercial híbrido, stack tecnológico y roadmap de seis meses. El ejemplo numérico es ficticio. La normativa de la sección 17 no se ha verificado. El estado de implementación está en la sección 26; fuera de él, los módulos, comandos y metas son especificaciones.

## 26. Estado de implementación (2026-12-11)

Implementación en `src/edu/` (Node.js, sin dependencias), con pruebas automatizadas (`npm test`). Ninguna pieza se ha calibrado ni validado con datos de una universidad real.

### Módulos (sección 6)

| Módulo | Estado |
|---|---|
| Synthetic Student Engine | Parcial: disposición a pagar, presupuesto, rango de ingreso, mérito y prioridad de sorteo. Faltan carrera, modalidad, ubicación, atributos requeridos, empleo y probabilidad de deserción |
| Tuition Pricing Engine | Implementado |
| Scholarship Engine | Implementado: políticas general, por necesidad y por mérito. No optimiza el diseño de la beca |
| Academic Product Engine | No implementado |
| Economic Stress Engine | Implementado: choques de ingreso y de costo definidos por el usuario |
| Capacity Engine (V2) | Límite simple de cupos, como prevé el MVP |
| Competitive Market, Student Lifecycle, Campus Expansion (V2 y V3) | No implementados |
| Governance & Regulatory Engine | Parcial: cada exportación registra versión, semilla y supuestos |

### Requerimientos funcionales (sección 10)

| ID | Estado |
|---|---|
| RF-001 | Parcial: CSV de admisión, pensiones, costos y capacidad, y CSV o JSON de estudiantes; JSON no se acepta para los demás |
| RF-002, RF-005, RF-006, RF-007, RF-008, RF-009, RF-010, RF-011 | Implementado |
| RF-003 | Parcial: uniforme o remuestreo de datos importados |
| RF-004 | No implementado en el motor educativo |
| RF-012, RF-014 | No implementado (hay elasticidad global por precio, no por segmento) |
| RF-013 | Parcial: `validate` calibra un WTP uniforme con los periodos tempranos y lo contrasta con modelos simples; probado solo con datos sintéticos |
| RF-015 | Parcial: frontera beneficio-matrícula y restricción de matrícula mínima |
| RF-016, RF-017, RF-018, RF-019 | No implementado |
| RF-020 | Implementado: `tuition_optimize`, `scholarship_compare`, `tuition_stress` y `tuition_benchmark` en el servidor MCP |

### Requerimientos no funcionales (sección 18)

| ID | Estado |
|---|---|
| RNF-001 | Verificado con prueba automatizada |
| RNF-002 | Medido una vez: 100.000 agentes por 51 precios y una réplica en unos 130 ms en esta máquina; falta un benchmark en hardware de referencia |
| RNF-003 | Medido: 10.000 agentes por 50 precios y una réplica en unos 13 ms en esta máquina (prueba automatizada con límite de 10 s) |
| RNF-007, RNF-008 | Parcial y cumplido, respectivamente: la exportación registra parámetros y versión; la CLI es independiente de cualquier interfaz web |
| RNF-004, RNF-005, RNF-006, RNF-009, RNF-010 | No implementado o no evaluado |

### Stack (sección 12)

Hoy: Node.js con CommonJS, sin TypeScript, sin API REST, sin web, sin base de datos. El servidor MCP y la CLI llaman al motor directamente. Todo lo demás de la tabla de la sección 12 sigue siendo propuesta.

### CLI (sección 13)

| Comando propuesto | Estado |
|---|---|
| `tuition optimize` | Implementado (sin `--career`) |
| `stress` | Implementado (`--scenario nombre:ingreso%:costo%`) |
| `scholarship compare` | Implementado; sustituye en parte a `scholarship optimize`, que no existe |
| `market generate`, `validate`, `import` (no estaba en la propuesta) | Implementado; `market generate` exporta la población sintética y no trae perfiles predefinidos |
| `program evaluate`, `scholarship optimize` | No implementado |
| `benchmark` (no estaba en la propuesta) | Implementado: contrasta el motor con la solución analítica |
