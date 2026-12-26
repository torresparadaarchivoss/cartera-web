// Coreografías de gestión: misma regla que el Streamlit (services/coreografias y modules/coreografias, commit d63d69d).
// Los episodios y vueltas llegan ya evaluados al corte del día (mart_coreo_vueltas); aquí solo se recalculan los % con
// la misma fórmula de services/coreografias._fila, para que los filtros de la página den lo mismo que el Streamlit.
import { supabase } from './supabase'

export const CUMPLE = 'Cumple'
export const NO_CUMPLE = 'No cumple'
export const PENDIENTE = 'En plazo'
export const RECUPERADO = 'Recuperado'
export const ABIERTO = 'Abierto'
export const SEGMENTOS = ['FPD', 'PD 2', 'PD 3', 'PD 4', 'Prórroga', 'PYME']
export const SEG_INTENSIDAD = ['FPD', 'PD 2', 'PD 3', 'PD 4']
export const ORDEN_ACCION = ['Visitar', 'Llamar', 'Seguimiento', 'Recuperada']
export const ESTADOS = ['Recuperado', 'Abierto', 'Desmejora sin recuperar', 'Mantiene sin recuperar', 'Vencido sin recuperar', 'Salió de cartera', 'Cancelado']

// services/coreografias.PASOS (los % de cumplimiento).
export const PASOS: [keyof Vuelta, string][] = [
  ['paso_gestion_d1', '% gestión call center día 1'], ['paso_acuerdo_d1', '% acuerdo día 1'],
  ['paso_visita', '% visita de campo a tiempo'], ['paso_combinado', '% call center + campo'],
  ['paso_promesa_pago', '% cumplió la promesa (mejoró)'], ['coreografia', '% coreografía'],
]

// modules/coreografias.PASOS_TABLA: la tabla de pasos (intensidad solo FPD y PD 2 a 4).
export const PASOS_TABLA: [keyof Vuelta, string][] = [
  ['paso_gestion_d1', 'Gestión Call Center día 1'], ['intensidad_estado', 'Intensidad FPD y PD 2 a 4 (≥2 por día)'],
  ['paso_acuerdo_d1', 'Acuerdo día 1'], ['paso_visita', 'Visita de campo a tiempo'], ['coreografia', 'Coreografía completa'],
]

export interface Vuelta {
  credito: string
  vuelta: number
  vueltas: number
  es_ultima: number
  segmento: string
  clase: string
  gestor: string
  gestor_nombre: string
  supervisor: string
  accion: string
  estado: string
  coreografia: string
  paso_fallido: string
  dias_desde_fallo: number | null
  dias_sin_gestion_max: number
  saldo_entrada: number
  bucket_inicio: number
  bucket_actual: number
  bucket_max_mes: number
  fecha_entrada: string
  dia1: string
  limite_visita: string
  alerta_visita: boolean
  alerta_sin_gestion: boolean
  recup_plazo: number
  recup_cierre: number
  causa_recuperacion: string
  paso_gestion_d1: string
  paso_acuerdo_d1: string
  paso_visita: string
  paso_combinado: string
  paso_promesa_pago: string
  intensidad_fpd: number | null
  intensidad_estado: string
  paso_a_realizar: string
  ult_gestion: string
  ult_visita: string
  ult_promesa: string
  vence_promesa: string
  estatus_promesa: string
  estado_promesa_ult: string
  ult_pago_fecha: string
  ult_pago_monto: number | null
  ult_pago_canal: string
  condonacion_fecha: string
  condonacion_monto: number | null
  dias_mora_hoy: number | null
  alerta: string
  semana: string
  f_reporte: string
}

export interface CosechaFpd {
  credito: string
  primera_cuota: string
  fecha_renov: string
  saldopagare: number
  nombre_mod: string
  fecha_evaluacion: string
  vence_corte: boolean
  fpd: boolean
  clase: string
  supervisor: string
  gestor: string
  gestor_nombre: string
  dias_mora: number | null
  vence_hoy: boolean
}

export interface MetaCoreo {
  umbral_verde: number
  umbral_amarillo: number
  ayuda: string
  fuera: number
  origen: string
  presupuesto_fpd: number | null
  dias_alerta: number
  inicio: string
  f_reporte: string
}

type Res<T> = { data: T[] | null; error: { message: string } | null }

async function todas<T>(fn: string, orden: string): Promise<T[]> {
  const salida: T[] = []
  for (let desde = 0; ; desde += 1000) {
    const r = (await supabase.rpc(fn).order(orden).range(desde, desde + 999)) as unknown as Res<T>
    if (r.error) throw new Error(r.error.message)
    salida.push(...(r.data ?? []))
    if (!r.data || r.data.length < 1000) return salida
  }
}

const num = (x: unknown) => (x === null || x === undefined || x === '' ? null : Number(x))

export async function cargar(): Promise<{ vueltas: Vuelta[]; fpd: CosechaFpd[]; meta: MetaCoreo | null }> {
  const [v, f, m] = await Promise.all([
    todas<Vuelta>('mart_coreo_vueltas', 'credito'), todas<CosechaFpd>('mart_coreo_fpd', 'credito'),
    todas<{ clave: string; valor: string; f_reporte: string }>('mart_coreo_meta', 'clave'),
  ])
  const vueltas = v.map((x) => ({ ...x, saldo_entrada: Number(x.saldo_entrada), ult_pago_monto: num(x.ult_pago_monto),
    condonacion_monto: num(x.condonacion_monto), dias_desde_fallo: num(x.dias_desde_fallo), intensidad_fpd: num(x.intensidad_fpd) }))
  const fpd = f.map((x) => ({ ...x, saldopagare: Number(x.saldopagare) }))
  const meta = m.length ? {
    ...Object.fromEntries(m.map((x) => [x.clave, JSON.parse(x.valor)])), f_reporte: m[0].f_reporte,
  } as MetaCoreo : null
  return { vueltas, fpd, meta }
}

// services/coreografias._fila: cuentas, saldos y estados de la última vuelta de cada cuenta; % con todas las vueltas.
export interface FilaCoreo {
  episodios: number
  vueltas: number
  abiertos: number
  recuperados: number
  saldo: number
  pct: Record<string, number | null>
  pendientes: number
  alertasSinGestion: number
  alertasVisita: number
  pctRecuperados: number | null
  efectividad: number | null
}

export function fila(x: Vuelta[]): FilaCoreo {
  const u = x.filter((r) => r.es_ultima === 1)
  const pct: Record<string, number | null> = {}
  for (const [k, etq] of PASOS) {
    const cu = x.filter((r) => r[k] === CUMPLE).length
    const nc = x.filter((r) => r[k] === NO_CUMPLE).length
    pct[etq] = cu + nc ? cu / (cu + nc) : null
  }
  const recuperados = u.filter((r) => r.estado === RECUPERADO).length
  const decididos = x.filter((r) => r.coreografia !== PENDIENTE)
  const exitos = decididos.filter((r) => r.coreografia === CUMPLE || r.recup_plazo === 1).length
  return {
    episodios: u.length, vueltas: x.length, abiertos: u.filter((r) => r.estado === ABIERTO).length, recuperados,
    saldo: u.reduce((a, r) => a + r.saldo_entrada, 0), pct,
    pendientes: x.filter((r) => r.coreografia === PENDIENTE).length,
    alertasSinGestion: u.filter((r) => r.alerta_sin_gestion).length, alertasVisita: u.filter((r) => r.alerta_visita).length,
    pctRecuperados: u.length ? recuperados / u.length : null, efectividad: decididos.length ? exitos / decididos.length : null,
  }
}

export function agrupar(x: Vuelta[], clave: (r: Vuelta) => string): [string, FilaCoreo][] {
  const m = new Map<string, Vuelta[]>()
  for (const r of x) {
    const k = clave(r) || '(sin dato)'
    m.set(k, [...(m.get(k) ?? []), r])
  }
  return [...m.entries()].map(([k, xs]) => [k, fila(xs)] as [string, FilaCoreo])
}

// services/coreografias.resumen_fpd: tasa FPD = pagaré de las FPD ÷ pagaré de las que ciclaron; cumplimiento =
// presupuesto ÷ tasa (tope 200 %).
export function resumenFpd(x: CosechaFpd[], presupuesto: number | null) {
  const pm = x.reduce((a, r) => a + r.saldopagare, 0)
  const pf = x.filter((r) => r.fpd).reduce((a, r) => a + r.saldopagare, 0)
  const tasa = pm ? pf / pm : null
  const cumplimiento = presupuesto === null || tasa === null ? null : tasa === 0 ? 2 : Math.min(presupuesto / tasa, 2)
  return { cuentas: x.length, pagare: pm, vencen: x.filter((r) => r.vence_corte).length, fpd: x.filter((r) => r.fpd).length,
    pagareFpd: pf, tasa, presupuesto, cumplimiento }
}
