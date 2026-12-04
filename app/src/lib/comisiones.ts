// Comisiones de campo (services/comisiones.py). Reglas del tablero de motorizados:
// - Cuenta asignada: crédito × motorizado con visita en el mes; fecha de asignación = primera visita.
// Modelo de noviembre 2026 (confirmado; igual que services/comisiones.py):
// - Visitas efectivas: solo los 12 resultados de la hoja Indicaciones. DMT: «Dejé mensaje con Tercero» y «Cliente Fuera del País».
// - Recaudo normal = unión de pagos: el pago del mismo día de una PPA, o el pago posterior a otra visita efectiva (sin límite de días); cada pago cuenta una vez. Recaudo DMT = pagos en los 10 días siguientes
//   a la visita DMT. Se usa DMT solo si el recaudo normal es 0 y el DMT es mayor que 0; en cualquier otro caso (también empate), normal.
// - Recaudo meta = saldo vencido + cuota de la cartera del primer día (o del día de asignación). Válido = mín(elegido, meta).
// - Categoría = due de inicio de mes; la cartera legal (JUR) usa «Legal» y CJT/TEN usa «CJT».
// - Por gestor y por cuenta: un gestor del equipo Legal cuenta solo créditos legales (JUR); un gestor Administrativo,
//   solo los no legales. Lo que no le corresponde se señala (excluida) y no cuenta.
// - Paga cuota: válido ≥ cuota (cuota 0 incluida). Alcance = % que paga ÷ meta de 42.53 %, tope 120 %. Comisión cuentas pago = monto × alcance.
// - Equipo Legal: comisión fija por banda de eficiencia (válido ÷ saldo capital, en %).

// Legal: comisión fija por banda de eficiencia (límite inferior en %). Sin banda, 0.
export const BANDAS_LEGAL: [number, number][] = [[0.81, 600], [0.71, 550], [0.60, 500], [0.50, 400], [0.40, 350]]
export function comisionLegal(valido: number, saldo: number): number {
  const eff = saldo ? (valido / saldo) * 100 : 0
  const banda = BANDAS_LEGAL.find(([minimo]) => eff >= minimo)
  return banda ? banda[1] : 0
}

export const ADMIN = 'Administrativa'
export const LEGAL = 'Legal'
export const CJT = 'CJT'
export const SIN_DUE = 'Sin dato'
export const CATEGORIAS = ['0', '1', '2', '3', '4', '5', '6', CJT, LEGAL] as const

export const RESULTADOS_VALIDOS = [
  'Bien en proceso de adjudicación', 'Seguimiento de acuerdo', 'Cliente pago en visita', 'Cliente solicita retiro',
  'Confirmación de Pago', 'Contacto Sin Promesa', 'Entrega Carta Mediacion', 'Pago pendiente por aplicar', 'Poder firmado',
  'Postergación de Pago', 'Promesa de Pago', 'Promesa No Cumplida', 'Dejé mensaje con Tercero', 'Cliente Fuera del País',
]
const DMT = ['deje mensaje con tercero', 'cliente fuera del pais']

export const TASA_EFECTIVA_DEFECTO: Record<string, number> = {
  '0': 0.02, '1': 0.03, '2': 0.04, '3': 0.05, '4': 0.05, '5': 0.05, '6': 0.05, [CJT]: 0.06, [LEGAL]: 0.06,
}
export const TASA_DMT_DEFECTO: Record<string, number> = {
  '0': 0.005, '1': 0.01, '2': 0.02, '3': 0.02, '4': 0.02, '5': 0.03, '6': 0.03, [CJT]: 0.03, [LEGAL]: 0.025,
}
export const GENERALES_DEFECTO = {
  tope_mora: 480, meta_cuentas_pago: 0.4253, tope_alcance: 1.2, monto_cuentas_pago: 100, dias_dmt: 10,
}

export interface Parametros {
  tasaEfectiva: Record<string, number>
  tasaDmt: Record<string, number>
  tope_mora: number
  meta_cuentas_pago: number
  tope_alcance: number
  monto_cuentas_pago: number
  dias_dmt: number
}

// Valores guardados en Administración (parametros_comision) sobre los del tablero.
export function parametrosDesde(valores: Record<string, number>): Parametros {
  const p: Parametros = {
    tasaEfectiva: { ...TASA_EFECTIVA_DEFECTO },
    tasaDmt: { ...TASA_DMT_DEFECTO },
    ...GENERALES_DEFECTO,
  }
  for (const cat of CATEGORIAS) {
    p.tasaEfectiva[cat] = valores[`tasa_efectiva|${cat}`] ?? p.tasaEfectiva[cat]
    p.tasaDmt[cat] = valores[`tasa_dmt|${cat}`] ?? p.tasaDmt[cat]
  }
  for (const k of Object.keys(GENERALES_DEFECTO) as (keyof typeof GENERALES_DEFECTO)[]) {
    p[k] = valores[k] ?? p[k]
  }
  return p
}

export interface VisitaC {
  credito: string
  fecha_visita: string
  visitador: string
  resultado: string
  cod_resultado?: string
}
interface VisitaF extends VisitaC {
  fecha: string
}
export interface PagoC {
  credito: string
  fecha: string
  pago: number
}
export interface CarteraC {
  credito: string
  f_reporte: string
  saldo: number
  saldo_vencido: number | null
  valor_cuota: number | null
  due_inicio_mes: number | null
  tipo_cartera: string
  tipo_legal: string
}
export interface MiembroC {
  usuario: string
  equipo: string
  supervisor: string
}

export interface Cuenta {
  usuario: string
  equipo: string
  supervisor: string
  credito: string
  fecha_asignacion: string
  visita_valida: boolean
  categoria: string
  saldo: number
  cuota: number
  recaudo_meta: number
  recaudo: number
  recaudo_dmt: number
  recaudo_valido: number
  tasa: number
  comision: number
  paga_cuota: boolean
  excluida: boolean  // crédito que no corresponde al equipo del gestor (legal JUR ↔ administrativo): no cuenta
  codigo_visita: string
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
export const esDmt = (r: string) => DMT.includes(sinTildes(r))
export const esValido = (r: string) => {
  const validos = new Set(RESULTADOS_VALIDOS.map(sinTildes))
  return validos.has(sinTildes(r))
}
// Efectiva = válida y no DMT (los 12 resultados de Indicaciones).
export const esEfectiva = (r: string) => esValido(r) && !esDmt(r)

function sumarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

function diferenciaDias(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000
}

// Cálculo por crédito × motorizado. f0 = primer día del mes; hasta = fecha de corte.
export function cuentas(
  visitas: VisitaC[], pagos: PagoC[], cartera: CarteraC[], equipo: MiembroC[],
  f0: string, hasta: string, prm: Parametros,
): Cuenta[] {
  const miembros = new Map(equipo.map((m) => [m.usuario, m]))
  const v: VisitaF[] = visitas.filter((x) => x.fecha_visita.slice(0, 10) <= hasta && miembros.has(x.visitador))
    .map((x) => ({ ...x, fecha: x.fecha_visita.slice(0, 10) }))
  if (v.length === 0) return []

  // Pares motorizado × crédito con su primera visita.
  const pares = new Map<string, { usuario: string; credito: string; fecha_asignacion: string }>()
  for (const x of v) {
    const k = `${x.visitador}|${x.credito}`
    const previa = pares.get(k)
    if (!previa || x.fecha < previa.fecha_asignacion) pares.set(k, { usuario: x.visitador, credito: x.credito, fecha_asignacion: x.fecha })
  }

  const validas = v.filter((x) => esValido(x.resultado))
  const validasKeys = new Set(validas.map((x) => `${x.visitador}|${x.credito}`))

  // Cartera por crédito: fila del primer día y la más cercana al día de asignación.
  const carteraPorCredito = new Map<string, CarteraC[]>()
  for (const c of cartera) carteraPorCredito.set(c.credito, [...(carteraPorCredito.get(c.credito) ?? []), c])

  // Pagos por crédito.
  const pagosPorCredito = new Map<string, PagoC[]>()
  for (const p of pagos) if (p.fecha <= hasta) pagosPorCredito.set(p.credito, [...(pagosPorCredito.get(p.credito) ?? []), p])

  // Mayor recaudo por motorizado × crédito: pagos desde cada visita; con dias = null, sin límite (normal); si no, [visita, visita + dias] (DMT).
  const ventana = (xs: VisitaF[], dias: number | null) => {
    const mejor = new Map<string, number>()
    const vistas = new Map<string, Set<string>>()
    for (const x of xs) {
      const k = `${x.visitador}|${x.credito}`
      const fin = dias === null ? '9999-12-31' : sumarDias(x.fecha, dias)
      const suma = (pagosPorCredito.get(x.credito) ?? [])
        .filter((p) => p.fecha >= x.fecha && p.fecha <= fin).reduce((a, p) => a + p.pago, 0)
      const conjunto = vistas.get(k) ?? new Set<string>()
      if (conjunto.has(x.fecha)) continue
      conjunto.add(x.fecha)
      vistas.set(k, conjunto)
      mejor.set(k, Math.max(mejor.get(k) ?? 0, suma))
    }
    return mejor
  }
  // Recaudo normal (unión de pagos, como services/comisiones.py): cada pago cuenta una vez si lo abre
  // una PPA del mismo día (pago pendiente por aplicar) o una visita efectiva de otro código desde su fecha.
  const recEf = new Map<string, number>()
  const efectivas = v.filter((x) => esEfectiva(x.resultado))
  const grupos = new Map<string, VisitaF[]>()
  for (const x of efectivas) grupos.set(`${x.visitador}|${x.credito}`, [...(grupos.get(`${x.visitador}|${x.credito}`) ?? []), x])
  for (const [k, xs] of grupos) {
    const credito = xs[0].credito
    const fechasPpa = new Set(xs.filter((x) => sinTildes(x.resultado) === 'pago pendiente por aplicar').map((x) => x.fecha))
    const fechasOtras = xs.filter((x) => sinTildes(x.resultado) !== 'pago pendiente por aplicar').map((x) => x.fecha)
    const total = (pagosPorCredito.get(credito) ?? [])
      .filter((p) => fechasPpa.has(p.fecha) || fechasOtras.some((f) => f <= p.fecha))
      .reduce((a, p) => a + p.pago, 0)
    recEf.set(k, total)
  }
  const recDmt = ventana(v.filter((x) => esValido(x.resultado) && esDmt(x.resultado)), prm.dias_dmt)

  // Código de visita: los códigos de resultado de las visitas válidas del par (como el tablero).
  const codigos = new Map<string, Set<string>>()
  for (const x of validas) {
    const c = (x.cod_resultado ?? '').trim()
    if (!c) continue
    const k = `${x.visitador}|${x.credito}`
    codigos.set(k, (codigos.get(k) ?? new Set<string>()).add(c))
  }

  const salida: Cuenta[] = []
  for (const par of pares.values()) {
    const k = `${par.usuario}|${par.credito}`
    const m = miembros.get(par.usuario)!
    const filas = carteraPorCredito.get(par.credito) ?? []
    const cercana = filas.length
      ? filas.reduce((a, b) => (diferenciaDias(b.f_reporte, par.fecha_asignacion) < diferenciaDias(a.f_reporte, par.fecha_asignacion) ? b : a))
      : null
    const ini = filas.find((f) => f.f_reporte === f0) ?? cercana
    const venc0 = ini?.saldo_vencido ?? cercana?.saldo_vencido ?? 0
    const cuota = ini?.valor_cuota ?? cercana?.valor_cuota ?? 0
    const recaudoMeta = venc0 + cuota
    // Categoría, saldo y tipo de cartera del día 1 del mes; si el crédito no tenía fila ese día, la más cercana.
    // La categoría es el bucket de inicio de mes (loantape, cierre anterior), no el due de la cartera.
    const base = ini ?? cercana
    const legal = base?.tipo_cartera === LEGAL
    const cjt = !legal && ['CJT', 'TEN'].includes((base?.tipo_legal ?? '').trim().toUpperCase())
    const due = base?.due_inicio_mes
    const categoria = legal ? LEGAL : cjt ? CJT
      : due === null || due === undefined || Number.isNaN(due) ? SIN_DUE : String(Math.min(6, Math.max(0, Math.trunc(due))))
    const recaudo = recEf.get(k) ?? 0
    const recaudoDmt = recDmt.get(k) ?? 0
    // DMT solo si el normal no tiene valor; empate o normal con valor: normal.
    const tasaEf = prm.tasaEfectiva[categoria] ?? 0
    const tasaDm = prm.tasaDmt[categoria] ?? 0
    const usaDmt = recaudo <= 0 && recaudoDmt > 0
    const evaluado = usaDmt ? recaudoDmt : recaudo
    const recaudoValido = Math.min(evaluado, recaudoMeta)
    const tasa = usaDmt ? tasaDm : tasaEf
    // Por gestor y por cuenta: el gestor Legal cuenta solo créditos legales (JUR); el Administrativo, solo los no legales.
    const excluida = legal !== (m.equipo === LEGAL)
    salida.push({
      usuario: par.usuario, equipo: m.equipo, supervisor: m.supervisor, credito: par.credito,
      fecha_asignacion: par.fecha_asignacion, visita_valida: validasKeys.has(k), categoria,
      saldo: base?.saldo ?? 0, cuota, recaudo_meta: recaudoMeta, recaudo, recaudo_dmt: recaudoDmt,
      recaudo_valido: recaudoValido, tasa: excluida ? 0 : tasa, comision: excluida ? 0 : recaudoValido * tasa,
      paga_cuota: !excluida && recaudoValido >= cuota, excluida,
      codigo_visita: [...(codigos.get(k) ?? [])].sort().join(', '),
    })
  }
  return salida.sort((a, b) => a.equipo.localeCompare(b.equipo) || a.usuario.localeCompare(b.usuario) || a.fecha_asignacion.localeCompare(b.fecha_asignacion) || a.credito.localeCompare(b.credito))
}

export interface FilaResumen {
  supervisor: string
  motorizado: string
  usuario: string
  cuentas: number
  cuentasValidas: number
  cumpleCuota: number | null
  saldo: number
  recaudoValido: number
  eficiencia: number | null
  comisionMora: number
  comisionValida: number
  metaCuentaPago: number
  alcance: number
  comisionCuentasPago: number
  comisionTotal: number
}

export function resumenEquipo(cs: Cuenta[], equipo: MiembroC[], prm: Parametros, nombres: Map<string, string>, eq: string): FilaResumen[] {
  const miembros = equipo.filter((m) => m.equipo === eq).sort((a, b) => a.supervisor.localeCompare(b.supervisor) ||
    (nombres.get(a.usuario) ?? a.usuario).localeCompare(nombres.get(b.usuario) ?? b.usuario))
  return miembros.map((m) => {
    const g = cs.filter((c) => c.usuario === m.usuario && !c.excluida)  // lo excluido no cuenta para el equipo
    const n = g.length
    const paga = g.filter((c) => c.paga_cuota).length
    const saldo = g.reduce((a, c) => a + c.saldo, 0)
    const valido = g.reduce((a, c) => a + c.recaudo_valido, 0)
    const mora = g.reduce((a, c) => a + c.comision, 0)
    const cumple = n ? paga / n : null
    const alcance = prm.meta_cuentas_pago && cumple !== null ? Math.min(cumple / prm.meta_cuentas_pago, prm.tope_alcance) : 0
    // Legal: comisión fija por banda de eficiencia; administrativo: mora con tope + cuentas que pagan.
    const esLegal = eq === LEGAL
    const comisionValida = esLegal ? comisionLegal(valido, saldo) : Math.min(mora, prm.tope_mora)
    const comisionCuentas = esLegal ? 0 : prm.monto_cuentas_pago * alcance
    return {
      supervisor: m.supervisor, motorizado: nombres.get(m.usuario) ?? m.usuario, usuario: m.usuario,
      cuentas: n, cuentasValidas: paga, cumpleCuota: cumple, saldo, recaudoValido: valido,
      eficiencia: saldo ? valido / saldo : null, comisionMora: mora, comisionValida, metaCuentaPago: prm.meta_cuentas_pago,
      alcance, comisionCuentasPago: comisionCuentas, comisionTotal: comisionValida + comisionCuentas,
    }
  })
}
