import { supabase } from './supabase'
import { memo, paginar } from './cache'

// Filtros del menú lateral. Lista vacía = todos los valores (igual que el Streamlit).
export interface Filtros {
  supervisor: string[]
  tipo_credito: string[]
  tipo_legal: string[]
}

export interface Opciones {
  supervisor: string[]
  tipo_credito: string[]
  tipo_legal: string[]
}

export interface Stock {
  cuentas: number
  saldo: number
  cuentas_mora: number
  cuentas_mora_90: number
  saldo_mora_90: number
  indice_mora_90: number | null
}

export interface FilaGrupo {
  grupo: string
  cuentas: number
  saldo: number
  cuentas_mora: number
  saldo_mora_90: number
}

export interface PuntoSerie {
  f_reporte: string
  grupo: string
  saldo: number
}

export type Dimension = 'bucket' | 'supervisor' | 'tipo_credito' | 'tipo_cartera'

// Respuesta de una consulta del builder de Supabase (que no tiene tipos de fila útiles): un solo punto de conversión.
type Pagina<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

// La base devuelve como máximo 1,000 filas por llamada: estas funciones que pueden devolver más traen todo por páginas.
async function rpcTodas<T>(fn: string, args: Record<string, unknown>, orden: string): Promise<T[]> {
  return memo(`rpc:${fn}:${JSON.stringify(args)}`, () => paginar<T>((desde) =>
    supabase.rpc(fn, args).order(orden).range(desde, desde + 999) as unknown as Pagina<T>))
}

function args(f: Filtros) {
  return {
    p_supervisor: f.supervisor,
    p_tipo_credito: f.tipo_credito,
    p_tipo_legal: f.tipo_legal,
  }
}

function lanzar<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

export async function fechas(): Promise<string[]> {
  return lanzar(await supabase.rpc('mart_fechas'))
}

export async function opciones(): Promise<Opciones> {
  return lanzar(await supabase.rpc('mart_opciones'))
}

export async function stock(fecha: string, f: Filtros): Promise<Stock> {
  // Desde el mart (plataforma/datos): misma forma y mismas cifras que cartera_stock (paridad 400/400 casos, 2026-12-25);
  // si la fecha aún no está en el mart, la función responde con cartera_stock.
  return lanzar(await supabase.rpc('mart_stock', { p_fecha: fecha, ...args(f) }))
}

export interface PuntoMora90 {
  f_reporte: string
  saldo: number
  saldo_mora_90: number
  indice_mora_90: number | null
}

export interface PuntoProyeccion90 {
  fecha: string
  transcurridos: number
  faltantes: number
  saldoIni: number
  cuentasIni: number
  saldoIniP90: number
  cuentasIniP90: number
  saldoCierre90: number
  cuentasCierre90: number
  totalNoJur: number  // denominador del índice (regional): cartera total sin JUR del día de seguimiento
}

// Serie diaria de la proyección del 90+ del mes: modules/resumen._proyeccion_mes del Streamlit (mart_proyeccion90).
export async function proyeccion90Serie(fecha: string, f: Filtros): Promise<PuntoProyeccion90[]> {
  return memo(`proy90:${fecha}:${JSON.stringify([f.supervisor, f.tipo_credito])}`, async () => {
    const filas = lanzar(await supabase.rpc('mart_proyeccion90_serie', { p_fecha: fecha, p_supervisor: f.supervisor, p_tipo_credito: f.tipo_credito })) as
      { fecha: string; transcurridos: number; faltantes: number; saldo_inicial: number; cuentas_inicial: number;
        saldo_inicial_p90: number; cuentas_inicial_p90: number; saldo_cierre_90: number; cuentas_cierre_90: number; total_no_jur: number }[]
    return filas.map((r) => ({ fecha: r.fecha, transcurridos: r.transcurridos, faltantes: r.faltantes, saldoIni: Number(r.saldo_inicial),
      cuentasIni: Number(r.cuentas_inicial), saldoIniP90: Number(r.saldo_inicial_p90), cuentasIniP90: Number(r.cuentas_inicial_p90),
      saldoCierre90: Number(r.saldo_cierre_90), cuentasCierre90: Number(r.cuentas_cierre_90), totalNoJur: Number(r.total_no_jur) }))
  })
}

export async function mora90Serie(desde: string, fecha: string, f: Filtros): Promise<PuntoMora90[]> {
  // Desde el mart: mismas cifras que cartera_mora90_serie (375/375 puntos), ~18 veces más rápido.
  return lanzar(await supabase.rpc('mart_mora90_serie', { p_fecha: fecha, p_desde: desde, ...args(f) }))
}

export async function porDimension(fecha: string, dim: Dimension, f: Filtros): Promise<FilaGrupo[]> {
  return lanzar(await supabase.rpc('mart_por_dimension', { p_fecha: fecha, p_dimension: dim, ...args(f) }))
}

export interface FlujoMes {
  cuentas: number
  gestiones: number
  creditos_gestionados: number
  creditos_contacto: number
  creditos_rpc: number
  creditos_promesa: number
  canceladas: number
}

export interface FilaFlujoGrupo {
  grupo: string
  cuentas: number
  gestionadas: number
  rpc: number
  monto_prometido: number
  monto_pagado: number
}

export async function pagadoPeriodo(fecha: string, f: Filtros, s: FiltrosSeccion): Promise<number> {
  return lanzar(await supabase.rpc('mart_pagado_periodo', { p_fecha: fecha, ...args(f), ...argsSeccion(s) }))
}

export async function flujoPorDimension(fecha: string, dim: Dimension, f: Filtros): Promise<FilaFlujoGrupo[]> {
  return lanzar(await supabase.rpc('mart_flujo_por_dimension', { p_fecha: fecha, p_dimension: dim, ...args(f) }))
}

export interface Bucket0Desmejora {
  desmejoran: number
  sin_gestion: number
}

export async function bucket0Desmejora(fecha: string, f: Filtros): Promise<Bucket0Desmejora> {
  // Del Streamlit (resumen._bucket0): las gestiones de excluidos cuentan. Respaldo: cartera_bucket0_desmejora.
  return lanzar(await supabase.rpc('mart_bucket0_desmejora', { p_fecha: fecha, ...args(f) }))
}

export interface PromesasEstado {
  cuentas: number
  monto: number
  saldo: number
  promesas: number
}

export interface PromesasResumen {
  Vencidas: PromesasEstado
  Vigentes: PromesasEstado
  'Promesado del mes': PromesasEstado
  'Del día': PromesasEstado
}

// Filtros propios de la sección Promesas (se suman a los globales).
export interface FiltrosSeccion {
  supervisor: string[]
  gestor: string[]
  top: 'Todas' | 'Solo Cuentas Top' | 'Sin Cuentas Top'
}

function argsSeccion(s: FiltrosSeccion) {
  return { p_sec_supervisor: s.supervisor, p_sec_gestor: s.gestor, p_top: s.top }
}

export async function promesaGestores(): Promise<string[]> {
  return lanzar(await supabase.rpc('mart_promesa_gestores'))
}

// Tarjetas de Promesas: resultados de services/promesas.py del Streamlit (mart_promesas_dia). Sin filtro por estado
// de promesa (decisión del usuario, 2026-12-25).
export async function promesasPorEstado(fecha: string, f: Filtros, s: FiltrosSeccion): Promise<PromesasResumen> {
  const filas = await lanzar(await supabase.rpc('mart_promesas_gestion', {
    p_fecha: fecha, ...args(f), ...argsSeccion(s),
  })) as { estado: string; cuentas: number; monto: number; saldo: number; promesas: number }[]
  const vacio = (): PromesasEstado => ({ cuentas: 0, monto: 0, saldo: 0, promesas: 0 })
  const out: PromesasResumen = { Vencidas: vacio(), Vigentes: vacio(), 'Promesado del mes': vacio(), 'Del día': vacio() }
  for (const r of filas) {
    if (r.estado in out) out[r.estado as keyof PromesasResumen] = { cuentas: r.cuentas, monto: r.monto, saldo: r.saldo, promesas: r.promesas }
  }
  return out
}

export interface FilaPromesaTabla {
  fila: string
  vencidas: number
  vigentes: number
  promesado_mes: number
  vigentes_saldo: number
  cartera_saldo: number
}

export async function promesasTabla(fecha: string, medida: 'monto' | 'saldo', f: Filtros, s: FiltrosSeccion): Promise<FilaPromesaTabla[]> {
  return lanzar(await supabase.rpc('mart_promesas_tabla', { p_fecha: fecha, p_medida: medida, ...args(f), ...argsSeccion(s) }))
}

export interface PuntoPromesaDia {
  fecha: string
  vig_monto: number
  vig_saldo: number
  promesas_dia: number
}

export async function promesasSerie(fecha: string, f: Filtros, s: FiltrosSeccion): Promise<PuntoPromesaDia[]> {
  return lanzar(await supabase.rpc('mart_promesas_serie', { p_fecha: fecha, ...args(f), ...argsSeccion(s) }))
}

export interface Cohorte {
  creditos_cohorte: number
  creditos_con_referencia: number
  creditos_sin_referencia: number
  saldo_base_con_referencia: number
  movimientos: Record<string, { creditos: number; saldo: number; pct_saldo: number | null }>
}

export async function cohorte(fecha: string, f: Filtros): Promise<Cohorte> {
  return lanzar(await supabase.rpc('mart_cohorte', { p_fecha: fecha, ...args(f) }))
}

export async function flujoMes(fecha: string, f: Filtros): Promise<FlujoMes> {
  // Calculado con el código del Streamlit (plataforma/datos/marts_streamlit.py): paridad 660/660 con la página Resumen.
  // Alinea «con promesa» con el Streamlit (suma las promesas de usuarios excluidos). Respaldo: cartera_gestion_mes.
  return lanzar(await supabase.rpc('mart_gestion_mes', { p_fecha: fecha, ...args(f) }))
}

export async function serie(dim: Dimension, f: Filtros): Promise<PuntoSerie[]> {
  return lanzar(await supabase.rpc('mart_serie', { p_dimension: dim, ...args(f) }))
}

// ----------------------------------------------------------------------------- Recuperación (0017)
export type BucketRecuperacion = 'bucket_pago' | 'bucket_inicial'

export interface FilaRecuperacion {
  fila: string // '0'..'6', 'Legal', 'Sin mora', 'Sin referencia' o 'Total'
  creditos: number
  pagos: number
  pagado: number
}

export async function recuperacionPorBucket(fecha: string, bucket: BucketRecuperacion, f: Filtros): Promise<FilaRecuperacion[]> {
  return lanzar(await supabase.rpc('mart_recuperacion_por_bucket', { p_fecha: fecha, p_bucket: bucket, ...args(f) }))
}

export interface PagoDia {
  fecha: string
  pagado_dia: number
  pagado_acum: number
}

export async function recuperacionPagosDia(fecha: string, f: Filtros): Promise<PagoDia[]> {
  return lanzar(await supabase.rpc('mart_recuperacion_pagos_dia', { p_fecha: fecha, ...args(f) }))
}

export interface MetasRecuperacion {
  metaBucket: Record<string, number>   // '0'..'6' → meta del mes (indicador recuperacion)
  metaLegal: number | null             // suma de metas de canal (Recaudo legal) del mes
  metaCanal: Record<string, number>    // canal → meta del mes (individual sumada o de canal)
  origenCanal: Record<string, 'individual' | 'canal'>
  metaAgente: Record<string, number>   // gestor → meta individual del mes
  canalGestor: Record<string, string>  // gestor → canal del mes (legal_canal)
}

export const CANALES_LEGAL = ['Embargo', 'Externo', 'Interno'] as const

// Réplica de services/recaudo_legal.metas: meta por canal = suma de metas individuales de sus gestores si las hay;
// si no, la meta del canal. La meta Legal es la suma de las metas de canal.
export async function metasRecuperacion(periodo: string): Promise<MetasRecuperacion> {
  const [mb, ml, lc] = await Promise.all([
    supabase.from('metas_bucket').select('bucket, valor_meta').eq('periodo', periodo).eq('indicador', 'recuperacion'),
    supabase.from('metas_legal').select('llave, indicador, valor_meta').eq('periodo', periodo),
    // Canal vigente: el del mes o el del último mes registrado (como el Streamlit); las metas son del mes exacto.
    supabase.from('legal_canal').select('gestor, canal, periodo').lte('periodo', periodo).order('periodo', { ascending: false }),
  ])
  for (const r of [mb, ml, lc]) if (r.error) throw new Error(r.error.message)

  const metaBucket: Record<string, number> = {}
  for (const r of mb.data ?? []) if (r.valor_meta !== null) metaBucket[String(r.bucket)] = Number(r.valor_meta)

  const individual = new Map<string, number>()
  const porCanal = new Map<string, number>()
  for (const r of ml.data ?? []) {
    if (r.valor_meta === null) continue
    if (r.indicador === 'gestor') individual.set(r.llave, Number(r.valor_meta))
    if (r.indicador === 'canal') porCanal.set(r.llave, Number(r.valor_meta))
  }
  const canalGestor: Record<string, string> = {}
  for (const r of (lc.data ?? []) as { gestor: string; canal: string | null }[]) {
    if (r.canal && !(r.gestor in canalGestor)) canalGestor[r.gestor] = r.canal
  }

  const metaCanal: Record<string, number> = {}
  const origenCanal: Record<string, 'individual' | 'canal'> = {}
  for (const canal of CANALES_LEGAL) {
    const gestores = [...individual.keys()].filter((g) => canalGestor[g] === canal)
    if (gestores.length) {
      metaCanal[canal] = gestores.reduce((a, g) => a + (individual.get(g) ?? 0), 0)
      origenCanal[canal] = 'individual'
    } else if (porCanal.has(canal)) {
      metaCanal[canal] = porCanal.get(canal) as number
      origenCanal[canal] = 'canal'
    }
  }
  const valores = Object.values(metaCanal)
  const metaLegal = valores.length ? valores.reduce((a, b) => a + b, 0) : null
  const metaAgente = Object.fromEntries(individual)
  return { metaBucket, metaLegal, metaCanal, origenCanal, metaAgente, canalGestor }
}

// ----------------------------------------------------------------------------- Recaudo legal (0018)
export interface CreditoLegal {
  credito: string
  saldo: number
  gestor: string      // '' = sin asignar
  recaudo: number
  con_pago: boolean
  embargo: boolean
}

export async function recaudoLegalBase(fecha: string): Promise<CreditoLegal[]> {
  return rpcTodas<CreditoLegal>('mart_recaudo_legal_base', { p_fecha: fecha }, 'credito')
}

export async function recaudoLegalVigentes(fecha: string): Promise<{ credito: string; monto: number }[]> {
  return rpcTodas<{ credito: string; monto: number }>('mart_recaudo_legal_vigentes', { p_fecha: fecha }, 'credito')
}

// ----------------------------------------------------------------------------- Roll rates (0019)
export interface CeldaRoll {
  origen: string   // '0'..'6' o 'Sin referencia'
  destino: string  // '0'..'6' o 'Sin registro'
  creditos: number
  saldo_base: number
  saldo_obs: number
}

export async function rollRatesGrilla(fecha: string, f: Filtros): Promise<CeldaRoll[]> {
  return lanzar(await supabase.rpc('mart_roll_rates_grilla', { p_fecha: fecha, ...args(f) }))
}

// ----------------------------------------------------------------------------- Rodamiento real (0020)
export interface CeldaRodamiento {
  origen: string   // '0'..'6', 'Sin referencia' o 'Nuevo en el mes'
  destino: string  // '0'..'6' o 'Sin mora'
  creditos: number
  saldo_congelado: number
}

export async function rodamientoRealGrilla(fecha: string, f: Filtros): Promise<CeldaRodamiento[]> {
  return lanzar(await supabase.rpc('mart_rodamiento_real_grilla', { p_fecha: fecha, ...args(f) }))
}

// ----------------------------------------------------------------------------- Cuentas a gestionar (0025, 0022)
export type VistaCuentas = 'cohorte' | 'activa'

export interface CuentaListado {
  credito: string
  origen: string
  destino: string
  movimiento: string
  saldo_congelado: number
  saldo_dia: number
  dias_mora: number | null
  prioridad: string
  estado_cobranza: string
  rango_intentos: string
  top: boolean
  gestiones_mes: number
  contacto_mes: number
  rpc_mes: number
  promesa_mes: number
  monto_prometido: number
  monto_pagado: number
  ultima_gestion: string | null
  dias_sin_gestion: number | null
  visitas_mes: number
  supervisor: string
  tipo_credito: string
  tipo_legal: string
  gestor: string
}

export async function cuentasListado(fecha: string, vista: VistaCuentas, f: Filtros): Promise<CuentaListado[]> {
  return rpcTodas<CuentaListado>('mart_cuentas_listado', { p_fecha: fecha, p_vista: vista, ...args(f) }, 'credito')
}

export interface ClaseCredito {
  credito: string
  modalidad: string
  clase: string
  es_prorroga: boolean
  nuevo_mes: boolean
  ruta_domicilio: string
  ruta_trabajo: string
}

// Modalidad (nombre_mod), clase de crédito (PYMES / Asalariado / No Asalariado), Prórroga, crédito nuevo y tipo de ruta
// por crédito de las cuentas del último día (mart_clase_dia, reglas del Streamlit): sin datos del cliente.
export async function clasesCuentas(_fecha: string): Promise<ClaseCredito[]> {
  return rpcTodas<ClaseCredito>('mart_clase_cuentas', {}, 'credito')
}

export interface GestionDetalle {
  credito: string
  fecha_actividad: string
  usuario: string
  accion: string
  resultado: string
  contacto: number
  rpc: number
  promesa: number
  monto_promesa: number
  fecha_promesa: string | null
  estado_promesa: string | null  // Cumplida, Pendiente… (catálogo de MCCOLLECT)
}

export interface VisitaDetalle {
  credito: string
  fecha_visita: string
  visitador: string
  accion: string
  resultado: string
  causa_no_pago: string
  parentesco: string
  num_fotos: number
  kilometros: number | null
  cod_resultado?: string
}

// Consultas por lotes de créditos (la URL no admite listas muy largas). Cada lote se pagina: la base devuelve
// como máximo 1,000 filas por consulta.
// El desempate debe ser una columna única (id) para que las páginas no repitan ni pierdan filas.
async function porLotes<T>(creditos: string[], tabla: string, columnas: string, orden: string, desempate = 'id'): Promise<T[]> {
  const lotes: string[][] = []
  for (let i = 0; i < creditos.length; i += 300) lotes.push(creditos.slice(i, i + 300))
  const partes = await Promise.all(lotes.map((lote) => paginar<T>((desde) =>
    supabase.from(tabla).select(columnas).in('credito', lote)
      .order(orden, { ascending: false }).order(desempate, { ascending: true })
      .range(desde, desde + 999) as unknown as Pagina<T>)))
  return partes.flat()
}

// Detalle de gestiones y visitas por crédito: solo del último día (mart_gestiones_ultimo_dia, mart_visitas_ultimo_dia).
// El resto del mes se publica agregado, sin número de crédito.
export async function gestionesDe(creditos: string[]): Promise<GestionDetalle[]> {
  const ids = new Set(creditos)
  const filas = await rpcTodas<GestionDetalle>('mart_gestiones_detalle', {}, 'fecha_actividad')
  return filas.filter((g) => ids.has(g.credito)).map((g) => ({ ...g, monto_promesa: Number(g.monto_promesa) }))
    .sort((a, b) => b.fecha_actividad.localeCompare(a.fecha_actividad))
}

export async function visitasDe(creditos: string[]): Promise<VisitaDetalle[]> {
  const ids = new Set(creditos)
  return (await visitasDelDia()).filter((v) => ids.has(v.credito)).map((v) => ({
    credito: v.credito, fecha_visita: v.fecha_visita, visitador: v.visitador, accion: v.accion, resultado: v.resultado,
    causa_no_pago: v.causa_no_pago, parentesco: v.parentesco, num_fotos: v.num_fotos,
    kilometros: v.kilometros === null ? null : Number(v.kilometros),
  }))
}

// Datos personales (solo administradores generales: RLS es_super_admin en la base).
export interface ClienteDetalle {
  credito: string
  nombre_deudor: string | null
  edad: number | null
  genero: string | null
  salario: number | null
  profesion: string | null
  ubicacion: string | null
  dire_trabajo: string | null
  ciudad: string | null
}

export interface UbicacionDetalle {
  credito: string
  fecha_visita: string
  visitador: string
  resultado: string
  latitud: number
  longitud: number
}

export function clientesDe(creditos: string[]): Promise<ClienteDetalle[]> {
  return porLotes<ClienteDetalle>(creditos, 'cliente_loantape',
    'credito, nombre_deudor, edad, genero, salario, profesion, ubicacion, dire_trabajo, ciudad', 'credito', 'credito')
}

export async function ubicacionesDe(creditos: string[]): Promise<UbicacionDetalle[]> {
  const ids = new Set(creditos)
  return (await visitasDelDia()).filter((v) => ids.has(v.credito) && v.latitud !== null && v.longitud !== null)
    .map((v) => ({ credito: v.credito, fecha_visita: v.fecha_visita, visitador: v.visitador, resultado: v.resultado,
      latitud: v.latitud as number, longitud: v.longitud as number }))
}

// Visitas del mes completas (el listado de la base pasa de 1,000 filas: se pagina).
async function todasLasFilas<T>(tabla: string, columnas: string, orden: string, desempate: string | string[] = 'id',
  igual?: { columna: string; valor: string }): Promise<T[]> {
  const claves = [orden, ...(Array.isArray(desempate) ? desempate : [desempate])]
  const clave = igual ? `${tabla}:${columnas}:${igual.columna}=${igual.valor}` : `tabla:${tabla}:${columnas}`
  return memo(clave, () => paginar<T>((desde) => {
    let consulta = supabase.from(tabla).select(columnas)
    if (igual) consulta = consulta.eq(igual.columna, igual.valor)
    for (const c of claves) consulta = consulta.order(c, { ascending: true })
    return consulta.range(desde, desde + 999) as unknown as Pagina<T>
  }))
}

export function visitasMes(): Promise<VisitaDetalle[]> {
  return todasLasFilas<VisitaDetalle>('visita',
    'credito, fecha_visita, visitador, accion, resultado, causa_no_pago, parentesco, num_fotos, kilometros, cod_resultado', 'fecha_visita')
}

export function ubicacionesMes(): Promise<UbicacionDetalle[]> {
  return todasLasFilas<UbicacionDetalle>('visita_ubicacion',
    'credito, fecha_visita, visitador, resultado, latitud, longitud', 'fecha_visita')
}

export interface GestionMes {
  credito: string
  fecha_actividad: string
  usuario: string
  contacto: number
  rpc: number
  promesa: number
  monto_promesa: number
  prp: number
  promesa_catalogo: number
  gestionada: number
}

export function gestionesMes(): Promise<GestionMes[]> {
  return todasLasFilas<GestionMes>('gestion',
    // Orden por id (clave primaria, indexada): ordenar por fecha_actividad en cada página tardaba más que el límite.
    'credito, fecha_actividad, usuario, contacto, rpc, promesa, monto_promesa, prp, promesa_catalogo, gestionada', 'id')
}

// Gestión de cobros (modules/gestiones.construir del Streamlit), calculada en Supabase sobre los marts
// mart_gestion_cobros_dia y mart_pagos_gestor_dia: la web ya no baja gestiones ni pagos por crédito.
export interface OpcionesGestion {
  soloDia: boolean
  conSabado: boolean
  top: 'solo' | 'sin' | null
  equipo: string[] | null // usuarios del equipo de cobro en minúsculas; null = todos
}

export interface FilaProductividad {
  grupo: string
  gestiones: number
  creditos: number
  contactos: number
  rpc: number
  promesas: number
  dias: number
  agentes: number
  prometido: number
  pagado: number
}

export async function gestionProductividad(fecha: string, o: OpcionesGestion, agrupacion: 'usuario' | 'supervisor',
  f: Filtros): Promise<FilaProductividad[]> {
  const filas = lanzar(await supabase.rpc('mart_gestion_productividad', {
    p_fecha: fecha, p_solo_dia: o.soloDia, p_con_sabado: o.conSabado, p_top: o.top, p_equipo: o.equipo,
    p_agrupacion: agrupacion, ...args(f),
  })) as FilaProductividad[]
  return filas.map((r) => ({ ...r, prometido: Number(r.prometido), pagado: Number(r.pagado) }))
}

export interface GestionDia {
  fecha: string
  gestiones: number
  contactos: number
  rpc: number
  promesas: number
}

export async function gestionDiaria(fecha: string, o: OpcionesGestion, f: Filtros): Promise<GestionDia[]> {
  return lanzar(await supabase.rpc('mart_gestion_diaria', {
    p_fecha: fecha, p_con_sabado: o.conSabado, p_top: o.top, p_equipo: o.equipo, ...args(f),
  })) as GestionDia[]
}

// Metas y cumplimiento (services/targets_engine del Streamlit), calculado en Supabase sobre mart_actividad_gestion y
// mart_actividad_visita (sin número de crédito).
export interface RealAgente {
  usuario: string
  gestiones: number
  creditos_gestionados: number
  contactos: number
  rpc: number
  promesas: number
  prp: number
  monto_prometido: number
  monto_pagado: number
}

export interface RealVisitador {
  usuario: string
  visitas: number
  creditos_visitados: number
  dias_activos: number
  kilometros: number
  prp: number
}

export interface ActividadDia {
  usuario: string
  fecha: string
  gestiones: number
  promesas: number
  prp: number
}

export interface EmbudoGestion {
  gestiones: number
  contactos: number
  rpc: number
  promesas: number
  cuentas_gestionadas: number
  cuentas_contacto: number
  cuentas_rpc: number
  cuentas_promesa: number
}

export async function metasAgentes(fecha: string, soloDia: boolean, conSabado: boolean): Promise<RealAgente[]> {
  return lanzar(await supabase.rpc('mart_metas_agentes', { p_fecha: fecha, p_solo_dia: soloDia, p_con_sabado: conSabado }))
}

export async function metasVisitadores(fecha: string, soloDia: boolean, conSabado: boolean): Promise<RealVisitador[]> {
  return lanzar(await supabase.rpc('mart_metas_visitadores', { p_fecha: fecha, p_solo_dia: soloDia, p_con_sabado: conSabado }))
}

export async function metasDiario(fecha: string, conSabado: boolean): Promise<ActividadDia[]> {
  return lanzar(await supabase.rpc('mart_metas_diario', { p_fecha: fecha, p_con_sabado: conSabado }))
}

export async function metasEmbudo(fecha: string, usuarios: string[], conSabado: boolean): Promise<EmbudoGestion> {
  const filas = lanzar(await supabase.rpc('mart_metas_embudo', { p_fecha: fecha, p_usuarios: usuarios, p_con_sabado: conSabado })) as EmbudoGestion[]
  return filas[0]
}

// Visitas de campo (modules/visitas del Streamlit): una fila por visita del mes sin número de crédito (k anónimo), con
// los atributos del día de la visita. El detalle con crédito y coordenadas es solo del último día.
export interface VisitaMart {
  k: number
  fecha: string
  orden: number
  visitador: string
  visitador_nombre: string
  supervisor: string
  tipo_credito: string
  tipo_legal: string
  top: boolean
  bucket: string
  accion: string
  resultado: string
  causa_no_pago: string
  parentesco: string
  num_fotos: number
  km: number
  saldo_capital: number | null
  promesa: boolean
  estado_promesa: string
}

export interface VisitaDelDia {
  fecha_visita: string
  credito: string
  visitador: string
  visitador_nombre: string
  supervisor: string
  tipo_credito: string
  tipo_legal: string
  top: boolean
  bucket: string
  accion: string
  resultado: string
  causa_no_pago: string
  parentesco: string
  num_fotos: number
  kilometros: number | null
  saldo_capital: number | null
  dias_mora: number | null
  latitud: number | null
  longitud: number | null
  fecha_promesa: string | null
  monto_promesa: number | null
  estatus_promesa: string
}

export async function visitasDelMes(fecha: string): Promise<VisitaMart[]> {
  const filas = await rpcTodas<VisitaMart>('mart_visitas_mes', { p_fecha: fecha }, 'orden')
  return filas.map((v) => ({ ...v, km: Number(v.km), saldo_capital: v.saldo_capital === null ? null : Number(v.saldo_capital) }))
}

export async function visitasDelDia(): Promise<VisitaDelDia[]> {
  return rpcTodas<VisitaDelDia>('mart_visitas_detalle', {}, 'fecha_visita')
}

// Comisiones de campo: services/comisiones.cuentas del Streamlit (crédito × motorizado), solo del último día.
export async function comisionesCuentas(): Promise<Record<string, unknown>[]> {
  return rpcTodas<Record<string, unknown>>('mart_comisiones', {}, 'credito')
}

// Ficha de un crédito: su historial de cartera del mes y toda su actividad (lecturas pequeñas, por crédito).
export interface HistorialCartera {
  f_reporte: string
  saldo: number
  dias_mora: number | null
  bucket_actual: number | null
  dias_mora_inicial: number | null
  gestor: string
  supervisor: string
  tipo_credito: string
  tipo_legal: string
}

export interface PagoCredito {
  fecha: string
  pago: number
  canal: string
}

// Ficha de un crédito del día: gestiones y visitas del último día (los pagos y la historia diaria por crédito ya no se
// publican; los acumulados del mes vienen en el listado de cuentas).
export async function fichaCredito(credito: string): Promise<{
  historia: HistorialCartera[]; gestiones: GestionDetalle[]; pagos: PagoCredito[]; visitas: VisitaDetalle[]
}> {
  const [gestiones, visitas] = await Promise.all([gestionesDe([credito]), visitasDe([credito])])
  return { historia: [], gestiones, pagos: [], visitas }
}

export function pagosMes(): Promise<{ credito: string; fecha: string; pago: number; gestor: string | null }[]> {
  return todasLasFilas('pago', 'credito, fecha, pago, gestor', 'fecha')
}

export function carteraDeCreditos(creditos: string[]): Promise<{
  credito: string; f_reporte: string; saldo: number; saldo_vencido: number | null; valor_cuota: number | null
  due_inicio_mes: number | null; bucket_inicial: number | null; tipo_cartera: string; tipo_legal: string
  bucket_actual: number | null; supervisor: string
}[]> {
  return porLotes(creditos, 'cobranza_diaria',
    'credito, f_reporte, saldo, saldo_vencido, valor_cuota, due_inicio_mes, bucket_inicial, tipo_cartera, tipo_legal, bucket_actual, supervisor', 'f_reporte')
}

// Coreografías de gestión (calculadas en la carga con el motor del Streamlit: scripts/cargar_coreografias.py).
export interface CoreoEpisodio {
  credito: string
  fecha_entrada: string
  segmento: string | null
  clase: string | null
  gestor: string | null
  supervisor: string | null
  tipo_credito: string | null
  tipo_legal: string | null
  nombre_mod: string | null
  bucket_entrada: number | null
  saldo_entrada: number | null
  semana: string | null
  dia1: string | null
  estado: string | null
  coreografia: string | null
  paso_gestion_d1: string | null
  paso_acuerdo_d1: string | null
  paso_visita: string | null
  paso_combinado: string | null
  paso_promesa_pago: string | null
  paso_fallido: string | null
  dias_desde_fallo: number | null
  dias_sin_gestion_max: number | null
  dias_promesa_pago: number | null
  gestiones_cc: number | null
  gestiones_campo: number | null
  alerta_sin_gestion: boolean
  recup_plazo: number | null
  fuera_alcance: boolean
  accion: string | null
}

export interface CoreoFpdFila {
  credito: string
  primera_cuota: string | null
  fecha_renov: string | null
  saldopagare: number | null
  nombre_mod: string | null
  fecha_evaluacion: string | null
  vence_corte: boolean
  fpd: boolean
  clase: string | null
  supervisor: string | null
  gestor: string | null
}

const COLUMNAS_EPISODIO = 'credito, fecha_entrada, segmento, clase, gestor, supervisor, tipo_credito, tipo_legal, nombre_mod, bucket_entrada, saldo_entrada, semana, dia1, estado, coreografia, paso_gestion_d1, paso_acuerdo_d1, paso_visita, paso_combinado, paso_promesa_pago, paso_fallido, dias_desde_fallo, dias_sin_gestion_max, dias_promesa_pago, gestiones_cc, gestiones_campo, alerta_sin_gestion, recup_plazo, fuera_alcance, accion'

// Solo el periodo pedido (AAAA-MM): un mes sin episodios no muestra los del mes anterior.
export function coreoEpisodios(periodo: string): Promise<CoreoEpisodio[]> {
  // Sin id: la clave de desempate es (credito, fecha_entrada), que identifica cada episodio.
  return todasLasFilas<CoreoEpisodio>('coreo_episodio', COLUMNAS_EPISODIO, 'fecha_entrada', ['credito'],
    { columna: 'periodo', valor: periodo })
}

export function coreoFpd(periodo: string): Promise<CoreoFpdFila[]> {
  return todasLasFilas<CoreoFpdFila>('coreo_fpd',
    'credito, primera_cuota, fecha_renov, saldopagare, nombre_mod, fecha_evaluacion, vence_corte, fpd, clase, supervisor, gestor',
    'credito', ['fecha_evaluacion'], { columna: 'periodo', valor: periodo })
}

export async function coreoConfig(periodo: string): Promise<Record<string, number>> {
  const res = await supabase.from('coreo_config').select('clave, valor').eq('periodo', periodo)
  if (res.error) throw new Error(res.error.message)
  return Object.fromEntries(((res.data ?? []) as { clave: string; valor: number }[]).map((x) => [x.clave, Number(x.valor)]))
}

// Última carga que terminó bien (la programada escribe en carga_estado; si falla, queda la del último run bueno).
export async function ultimaCarga(): Promise<string | null> {
  const res = await supabase.from('carga_estado').select('ejecutado_en').eq('clave', 'ultima_carga_ok').maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as { ejecutado_en: string } | null)?.ejecutado_en ?? null
}

export type EstadoSolicitud = { estado: string; ejecutado_en: string; detalle: string }

// Estado de la última solicitud «Cargar ahora» (pedida, en curso, atendida o error).
export async function estadoSolicitudCarga(): Promise<EstadoSolicitud | null> {
  const res = await supabase
    .from('carga_estado')
    .select('estado, ejecutado_en, detalle')
    .eq('clave', 'solicitud_carga')
    .maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as EstadoSolicitud | null) ?? null
}

// Último intento de la carga programada (bueno o malo), para ver si hubo atrasos antes de pedir una carga.
export async function ultimoIntentoCarga(): Promise<EstadoSolicitud | null> {
  const res = await supabase
    .from('carga_estado')
    .select('estado, ejecutado_en, detalle')
    .eq('clave', 'ultimo_intento')
    .maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return (res.data as EstadoSolicitud | null) ?? null
}

// Pide una carga: la toma el watcher local (carga_programada.py --si-solicitada) en unos minutos.
export async function pedirCarga(): Promise<void> {
  const res = await supabase.rpc('solicitar_carga')
  if (res.error) throw new Error(res.error.message)
}

// Proyección del 90+ (réplica de services/proyeccion90.py). Universo: cuentas del cierre de loantape anterior al mes
// (loantape_mora, f_cierre = día anterior al día 1) con status 0. Días de mora de inicio y saldo inicial: del mismo
// cierre (saldo del día 1 es igual). Transcurridos = día 1 a la fecha de seguimiento incluida; faltantes = días del mes
// − transcurridos. Proyectado inicio = mora de inicio + transcurridos; proyectado cierre = mora actual + faltantes.
// Saldo actual: cartera diaria de la fecha (si es el último día y existe el cierre de ese mes, la foto del cierre).
// Exclusión: si es el último día y existe el cierre, status 1 en ese cierre; si no, JUR (tipo_cartera Legal) en la
// cartera de la fecha. Requiere la migración 0056 (tabla loantape_mora) y la carga.
export interface Proyeccion90 {
  transcurridos: number
  faltantes: number
  cuentasIni: number
  saldoIni: number
  cuentasIniP90: number
  saldoIniP90: number
  cuentasCierre90: number
  saldoCierre90: number
  totalNoJur: number  // denominador del índice (regional, 2026-12-09)
}


export async function proyeccion90(corte: string, f0: string, f: Filtros): Promise<Proyeccion90> {
  // Del mart (modules/resumen._proyeccion_dia del Streamlit): ya no se bajan loantape ni la cartera por crédito.
  void f0
  const serie = await proyeccion90Serie(corte, f)
  const p = serie.find((x) => x.fecha === corte)
  if (!p) throw new Error(`Sin proyección para ${corte}: el pipeline de marts todavía no la publicó.`)
  return { transcurridos: p.transcurridos, faltantes: p.faltantes, cuentasIni: p.cuentasIni, saldoIni: p.saldoIni,
    cuentasIniP90: p.cuentasIniP90, saldoIniP90: p.saldoIniP90, cuentasCierre90: p.cuentasCierre90,
    saldoCierre90: p.saldoCierre90, totalNoJur: p.totalNoJur }
}
