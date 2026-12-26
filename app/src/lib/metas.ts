import type { ActividadDia, RealAgente, RealVisitador } from './datos'

// Resultado real del mes a la fecha de corte por usuario (services/targets_engine.py: real_agentes y real_visitadores),
// calculado en Supabase (mart_metas_*). Aquí solo se arma el mapa por usuario y se compara con las metas.

export type TipoMeta = 'agente' | 'visitador'

export interface Indicador {
  clave: string
  etiqueta: string
  acumulable: boolean
  formato: 'entero' | 'decimal' | 'dinero'
}

export const INDICADORES: Record<TipoMeta, Indicador[]> = {
  agente: [
    { clave: 'gestiones', etiqueta: 'Gestiones', acumulable: true, formato: 'entero' },
    { clave: 'creditos_gestionados', etiqueta: 'Créditos gestionados', acumulable: true, formato: 'entero' },
    { clave: 'contactos', etiqueta: 'Contactos', acumulable: true, formato: 'entero' },
    { clave: 'rpc', etiqueta: 'RPC', acumulable: true, formato: 'entero' },
    { clave: 'promesas', etiqueta: 'Promesas', acumulable: true, formato: 'entero' },
    { clave: 'prp', etiqueta: 'PRP', acumulable: true, formato: 'entero' },
    { clave: 'monto_prometido', etiqueta: 'Monto prometido', acumulable: true, formato: 'dinero' },
    { clave: 'monto_pagado', etiqueta: 'Monto pagado', acumulable: true, formato: 'dinero' },
  ],
  visitador: [
    { clave: 'visitas', etiqueta: 'Visitas', acumulable: true, formato: 'entero' },
    { clave: 'creditos_visitados', etiqueta: 'Créditos únicos visitados', acumulable: true, formato: 'entero' },
    { clave: 'visitas_dia_activo', etiqueta: 'Visitas por día activo', acumulable: false, formato: 'decimal' },
    { clave: 'prp', etiqueta: 'PRP', acumulable: true, formato: 'entero' },
    { clave: 'kilometros', etiqueta: 'Kilómetros recorridos', acumulable: true, formato: 'decimal' },
  ],
}

export type Real = Record<string, number>

const normAgente = (u: string) => u.trim().toLowerCase()
const normVisitador = (u: string) => u.trim().toUpperCase()

export function realAgentes(filas: RealAgente[]): Map<string, Real> {
  return new Map(filas.map((f) => [normAgente(f.usuario), {
    gestiones: f.gestiones, creditos_gestionados: f.creditos_gestionados, contactos: f.contactos, rpc: f.rpc,
    promesas: f.promesas, prp: f.prp, monto_prometido: Number(f.monto_prometido), monto_pagado: Number(f.monto_pagado),
  }] as const))
}

export function realVisitadores(filas: RealVisitador[]): Map<string, Real> {
  return new Map(filas.map((f) => [normVisitador(f.usuario), {
    visitas: f.visitas, creditos_visitados: f.creditos_visitados,
    visitas_dia_activo: f.dias_activos ? f.visitas / f.dias_activos : 0, kilometros: Number(f.kilometros), prp: f.prp,
  }] as const))
}

// Cumplimiento = real ÷ meta a la fecha (indicadores mínimos). Sin meta, no hay cumplimiento.
export function cumplimiento(real: number, metaAFecha: number | null): number | null {
  if (metaAFecha === null || metaAFecha === 0) return null
  return real / metaAFecha
}

export const normalizarUsuario = (tipo: TipoMeta, usuario: string) =>
  tipo === 'agente' ? normAgente(usuario) : normVisitador(usuario)

// Meta mensual de gestiones cuando no se capturó: meta día hábil × días hábiles del mes + meta sábado × sábados
// (services/targets_engine.completar_mensuales). Lunes a viernes pesan según PESOS; el sábado cuenta si su peso es > 0.
export function diasDelMes(periodo: string, pesos: number[]): { habiles: number; sabados: number } {
  const [a, m] = periodo.split('-').map(Number)
  const fin = new Date(a, m, 0).getDate()
  let habiles = 0
  let sabados = 0
  for (let dia = 1; dia <= fin; dia++) {
    const d = new Date(a, m - 1, dia).getDay() // 0 = domingo
    const idx = (d + 6) % 7 // 0 = lunes … 6 = domingo, como PESOS_DIAS
    if (idx < 5) habiles += pesos[idx] / pesos[0]
    if (idx === 5 && pesos[5] > 0) sabados += 1
  }
  return { habiles, sabados }
}

export interface MetaFila {
  usuario_id: number
  indicador: string
  valor_meta: number | null
}

// Metas mensuales vacías: se derivan de la diaria del usuario (services/targets_engine.completar_mensuales):
// gestiones (de gestion_habil y gestion_sabado) y PRP (de prp_habil y prp_sabado). Las derivadas se marcan.
const DERIVADAS: [string, string][] = [['gestiones', 'gestion'], ['prp', 'prp']]

export function completarGestiones(metas: MetaFila[], periodo: string, pesos: number[]): (MetaFila & { derivada?: boolean })[] {
  const salida: (MetaFila & { derivada?: boolean })[] = [...metas]
  const { habiles, sabados } = diasDelMes(periodo, pesos)
  const ids = new Set(metas.map((m) => m.usuario_id))
  const llenas = (ind: string) => new Map(metas.filter((m) => m.indicador === ind && m.valor_meta !== null)
    .map((m) => [m.usuario_id, m.valor_meta as number] as const))
  const proporcionSabado = pesos[0] ? pesos[5] / pesos[0] : 0.5
  for (const [mensual, base] of DERIVADAS) {
    const habil = llenas(`${base}_habil`)
    const sabado = llenas(`${base}_sabado`)
    const ya = new Set(metas.filter((m) => m.indicador === mensual && m.valor_meta !== null).map((m) => m.usuario_id))
    for (const uid of ids) {
      if (ya.has(uid) || !habil.has(uid)) continue
      const h = habil.get(uid) ?? 0
      const sab = sabado.get(uid) ?? h * proporcionSabado
      salida.push({ usuario_id: uid, indicador: mensual, valor_meta: h * habiles + sab * sabados, derivada: true })
    }
  }
  return salida
}

export function semaforoCon(c: number | null, verde: number, amarillo: number): 'Verde' | 'Amarillo' | 'Rojo' | null {
  if (c === null) return null
  return c >= verde ? 'Verde' : c >= amarillo ? 'Amarillo' : 'Rojo'
}

// Evaluación por usuario e indicador (services/targets_engine.evaluar_usuarios): real acumulado, real del día, metas
// del mes y a la fecha, cumplimiento, avance del mes y semáforo.
export interface EvalFila {
  usuario_id: number
  nombre: string
  indicador: string
  real: number
  real_dia: number
  meta_mes: number | null
  meta_a_fecha: number | null
  cumplimiento: number | null
  avance: number | null
  diferencia: number | null
  semaforo: 'Verde' | 'Amarillo' | 'Rojo' | null
  acumulable: boolean
}

export interface UsuarioBase {
  id: number
  nombre: string
}

export function evaluar(
  tipo: TipoMeta, usuarios: UsuarioBase[], metas: (MetaFila & { derivada?: boolean })[],
  real: Map<string, Real>, realDia: Map<string, Real>, usuarioNorm: Map<number, string>,
  factor: number, verde: number, amarillo: number,
): EvalFila[] {
  const salida: EvalFila[] = []
  for (const ind of INDICADORES[tipo]) {
    for (const u of usuarios) {
      const clave = normalizarUsuario(tipo, usuarioNorm.get(u.id) ?? '')
      const r = real.get(clave)?.[ind.clave] ?? 0
      const rd = realDia.get(clave)?.[ind.clave] ?? 0
      const meta = metas.find((m) => m.usuario_id === u.id && m.indicador === ind.clave)?.valor_meta ?? null
      const metaAFecha = meta === null ? null : ind.acumulable ? meta * factor : meta
      const c = cumplimiento(r, metaAFecha)
      const sem = semaforoCon(c, verde, amarillo)
      salida.push({
        usuario_id: u.id, nombre: u.nombre, indicador: ind.clave, real: r, real_dia: rd, meta_mes: meta,
        meta_a_fecha: metaAFecha, cumplimiento: c, avance: meta ? r / meta : null,
        diferencia: metaAFecha === null ? null : r - metaAFecha, semaforo: sem, acumulable: ind.acumulable,
      })
    }
  }
  return salida
}

export function ranking(ev: EvalFila[]): { usuario_id: number; nombre: string; promedio: number; conMeta: number; enVerde: number }[] {
  const por = new Map<number, EvalFila[]>()
  for (const f of ev) if (f.meta_a_fecha !== null) por.set(f.usuario_id, [...(por.get(f.usuario_id) ?? []), f])
  return [...por.entries()].map(([id, xs]) => ({
    usuario_id: id,
    nombre: xs[0].nombre,
    promedio: xs.reduce((a, x) => a + Math.min(x.cumplimiento ?? 0, 2), 0) / xs.length,
    conMeta: xs.length,
    enVerde: xs.filter((x) => x.semaforo === 'Verde').length,
  })).sort((a, b) => b.promedio - a.promedio)
}

// Cumplimiento diario (services/targets_engine.cumplimiento_diario y dias_laborables).
// Medida de la tabla diaria (targets_engine.MEDIDAS_DIARIAS): columna que se cuenta y meta diaria que se usa.
export const MEDIDAS_DIARIAS: Record<string, { real: 'promesas' | 'gestiones'; base: 'prp' | 'gestion' }> = {
  Promesas: { real: 'promesas', base: 'prp' },
  Gestiones: { real: 'gestiones', base: 'gestion' },
}

const FRACCION_DIA_LABORABLE = 0.3

function diaSemana(iso: string): number {
  const [a, m, d] = iso.split('-').map(Number)
  return (new Date(a, m - 1, d).getDay() + 6) % 7 // 0 = lunes … 6 = domingo
}

// Días del mes con actividad del equipo (targets_engine.dias_laborables): peso > 0 y al menos el 30 % de los agentes del
// día con más agentes, con todo el mes publicado; luego solo hasta la fecha de seguimiento.
export function diasLaborables(actividad: ActividadDia[], corte: string, pesos: number[]): string[] {
  const porDia = new Map<string, Set<string>>()
  for (const g of actividad) porDia.set(g.fecha, (porDia.get(g.fecha) ?? new Set<string>()).add(normAgente(g.usuario)))
  const maximo = Math.max(0, ...[...porDia.values()].map((s) => s.size))
  return [...porDia.entries()]
    .filter(([d, s]) => s.size >= FRACCION_DIA_LABORABLE * maximo && pesos[diaSemana(d)] > 0 && d <= corte)
    .map(([d]) => d)
    .sort()
}

export interface CeldaDia {
  real: number
  meta: number | null
}

export function cumplimientoDiario(
  actividad: ActividadDia[], agentes: { id: number; norm: string }[], metas: (MetaFila & { derivada?: boolean })[],
  dias: string[], medida: string, pesos: number[],
): { filas: Map<number, Map<string, CeldaDia>>; habil: Map<number, number | null>; sabado: Map<number, number | null> } {
  const cfg = MEDIDAS_DIARIAS[medida]
  const llena = (ind: string) => new Map(metas.filter((m) => m.indicador === ind && m.valor_meta !== null)
    .map((m) => [m.usuario_id, m.valor_meta as number] as const))
  const habil = llena(`${cfg.base}_habil`)
  const sabadoMeta = llena(`${cfg.base}_sabado`)
  const proporcion = pesos[0] ? pesos[5] / pesos[0] : 0.5
  const hab = new Map<number, number | null>()
  const sab = new Map<number, number | null>()
  const real = new Map<string, Map<string, number>>()
  for (const g of actividad) {
    const d = g.fecha
    if (!dias.includes(d)) continue
    const u = normAgente(g.usuario)
    const v = g[cfg.real]
    const m = real.get(u) ?? new Map<string, number>()
    m.set(d, (m.get(d) ?? 0) + v)
    real.set(u, m)
  }
  const filas = new Map<number, Map<string, CeldaDia>>()
  for (const a of agentes) {
    const h = habil.get(a.id) ?? null
    const s = h === null ? null : (sabadoMeta.get(a.id) ?? h * proporcion)
    hab.set(a.id, h)
    sab.set(a.id, s)
    const r = real.get(a.norm) ?? new Map<string, number>()
    const celdas = new Map<string, CeldaDia>()
    for (const d of dias) {
      const dow = diaSemana(d)
      const meta = h === null ? null : dow === 5 ? s : h * (pesos[dow] / pesos[0])
      celdas.set(d, { real: r.get(d) ?? 0, meta: meta === null || meta === 0 ? null : meta })
    }
    filas.set(a.id, celdas)
  }
  return { filas, habil: hab, sabado: sab }
}

// Usuarios que no son agentes de cobro (config.USUARIOS_EXCLUIDOS_GESTION).
export const EXCLUIDOS_GESTION_USUARIOS = new Set(['arrivasg', 'cdhidalgog', 'eabaltodanom', 'gssolag', 'instacredit', 'jmcastillod', 'mggutierrezl', 'mncanasg'])

// Orden del consolidado (modules/metas.ordenar_usuarios): Administrativa, Legal, sin asignación; luego tramo (M0, M1…)
// y nombre.
const ORDEN_TRAMO = ['m0', 'm1', 'm2', 'm3-6 y prg', 'comodin', 'comodín', 'inbound', 'legal', 'comodin legal', 'comodín legal']

export function ordenarPorTramo<T extends { nombre: string; departamento: string | null; tramo: string | null }>(xs: T[]): T[] {
  const dep = (d: string | null) => (d === 'Administrativa' ? 0 : d === 'Legal' ? 1 : 2)
  const tramo = (t: string | null) => {
    const i = ORDEN_TRAMO.indexOf((t ?? '').replace(/\s+/g, ' ').trim().toLowerCase())
    return i === -1 ? ORDEN_TRAMO.length : i
  }
  return [...xs].sort((a, b) => dep(a.departamento) - dep(b.departamento) || tramo(a.tramo) - tramo(b.tramo) || a.nombre.localeCompare(b.nombre))
}
