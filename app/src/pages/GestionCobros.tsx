import { useEffect, useMemo, useState } from 'react'
import { nombreDe, useNombres } from '../lib/nombres'
import { useDatos } from '../lib/contexto'
import * as datos from '../lib/datos'
import type { CuentaListado, GestionMes } from '../lib/datos'
import { decimal, dinero, entero, fecha, pct } from '../lib/formato'
import { FilaKpi, Grafico, Kpi, Nota, Plot, Tabla, Titulo, Ayuda } from '../components/Bloques'
import { Radios, SelectBox } from '../components/Selectores'
import type { Data, Layout } from 'plotly.js'
import * as adm from '../lib/administracion'
import { EXCLUIDOS_GESTION_USUARIOS } from '../lib/metas'

// Gestión de cobros (modules/gestiones.py). Pendiente de Administración: el equipo de cobro (agentes con metas del
// mes), los filtros de departamento y tramo, el monto pagado por agente y la productividad por supervisor. Por ahora la
// productividad cuenta a todos los usuarios que registraron gestiones en los créditos del filtro global.

const PERIODOS = ['Acumulado del mes', 'Solo el día de seguimiento'] as const
// Sábados: por defecto no cuentan (igual que Metas y cumplimiento). Fecha aaaa-mm-dd → sábado (día 6 en JavaScript).
const DIAS = ['Sin sábado', 'Con sábado'] as const
const esSabado = (iso: string) => new Date(`${iso}T12:00:00`).getDay() === 6
const TOP = ['Todas', 'Solo cuentas Top', 'Sin cuentas Top'] as const
const ORDEN_DIAS = ['0 a 3 días', '4 a 7 días', '8 a 15 días', 'Más de 15 días', 'Sin gestión en el mes'] as const
const COLOR_PRIORIDAD: Record<string, string> = {
  'Critico Sin Gestion': '#e25c52', 'Critico Sin Contacto': '#F5821F', Riesgo: '#F2C20C',
  'Seguimiento Promesa': '#4B9D45', Normal: '#93BF02',
}

type Periodo = (typeof PERIODOS)[number]
type TopOpc = (typeof TOP)[number]

const etiquetaPrioridad = (p: string) => p.replace('Critico', 'Crítico').replace('Gestion', 'gestión')
  .replace('Contacto', 'contacto').replace('Seguimiento Promesa', 'Seguimiento promesa')

function diasSinGestion(d: number | null): (typeof ORDEN_DIAS)[number] {
  if (d === null) return 'Sin gestión en el mes'
  if (d <= 3) return '0 a 3 días'
  if (d <= 7) return '4 a 7 días'
  if (d <= 15) return '8 a 15 días'
  return 'Más de 15 días'
}

interface FilaAgente {
  gestiones: number
  creditos: number
  contactos: number
  rpc: number
  promesas: number
  monto: number
  dias: number
}

function resumen(xs: GestionMes[]): FilaAgente {
  const cred = new Set(xs.filter((x) => x.gestionada === 1).map((x) => x.credito))
  const dias = new Set(xs.map((x) => x.fecha_actividad.slice(0, 10)))
  return {
    gestiones: xs.length,
    creditos: cred.size,
    contactos: xs.reduce((a, x) => a + x.contacto, 0),
    rpc: xs.reduce((a, x) => a + x.rpc, 0),
    promesas: xs.reduce((a, x) => a + x.promesa, 0),
    monto: xs.reduce((a, x) => a + (x.promesa ? x.monto_promesa : 0), 0),
    dias: dias.size,
  }
}

function valoresDe(r: FilaAgente): (number | null)[] {
  return [
    r.gestiones, r.creditos, r.contactos, r.rpc, r.promesas, r.monto,
    r.creditos ? r.gestiones / r.creditos : null,
    r.dias,
    r.dias ? r.gestiones / r.dias : null,
    r.gestiones ? r.contactos / r.gestiones : null,
    r.gestiones ? r.rpc / r.gestiones : null,
    r.rpc ? r.promesas / r.rpc : null,
  ]
}

const CABECERAS_AGENTE = [
  { etiqueta: 'Gestiones', formato: entero }, { etiqueta: 'Créditos gestionados', formato: entero },
  { etiqueta: 'Contactos', formato: entero }, { etiqueta: 'RPC', formato: entero }, { etiqueta: 'Promesas', formato: entero },
  { etiqueta: 'Monto prometido', formato: (x: number | null) => dinero(x) },
  { etiqueta: 'Intentos por crédito', formato: (x: number | null) => decimal(x, 1) },
  { etiqueta: 'Días activos', formato: entero },
  { etiqueta: 'Gestiones por día activo', formato: (x: number | null) => decimal(x, 1) },
  { etiqueta: '% contacto', formato: (x: number | null) => pct(x) },
  { etiqueta: '% RPC', formato: (x: number | null) => pct(x) },
  { etiqueta: '% promesa', formato: (x: number | null) => pct(x) },
  { etiqueta: 'Monto pagado', formato: (x: number | null) => dinero(x) },
  { etiqueta: 'Recuperación', formato: (x: number | null) => pct(x) },
]

export default function GestionCobros() {
  const nombres = useNombres()
  const { fecha: corte, fechaBase, filtros, cargando } = useDatos()
  const [periodo, setPeriodo] = useState<Periodo>(PERIODOS[0])
  const [filtroSabado, setFiltroSabado] = useState<(typeof DIAS)[number]>('Sin sábado')
  const [top, setTop] = useState<TopOpc>('Todas')
  const [departamento, setDepartamento] = useState('')
  const [tramo, setTramo] = useState('')
  const [usuarios, setUsuarios] = useState<adm.Usuario[] | null>(null)
  const [asigs, setAsigs] = useState<adm.Asignacion[]>([])
  const [metasMes, setMetasMes] = useState<adm.MetaUsuario[]>([])
  const [pagos, setPagos] = useState<{ credito: string; fecha: string; pago: number; gestor: string | null }[] | null>(null)
  const [gestiones, setGestiones] = useState<GestionMes[] | null>(null)
  const [cuentas, setCuentas] = useState<CuentaListado[] | null>(null)
  const [activas, setActivas] = useState<CuentaListado[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    Promise.all([adm.usuarios(), adm.asignaciones()])
      .then(([u, a]) => {
        if (!vigente) return
        setUsuarios(u)
        setAsigs(a)
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [])

  useEffect(() => {
    if (!corte) return
    let vigente = true
    adm.metasUsuario(corte.slice(0, 7))
      .then((m) => vigente && setMetasMes(m))
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [corte])

  useEffect(() => {
    let vigente = true
    datos.pagosMes()
      .then((p) => vigente && setPagos(p))
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [])

  useEffect(() => {
    let vigente = true
    datos.gestionesMes()
      .then((g) => vigente && setGestiones(g))
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [])

  useEffect(() => {
    if (!corte || !filtros) return
    let vigente = true
    Promise.all([datos.cuentasListado(corte, 'cohorte', filtros), datos.cuentasListado(corte, 'activa', filtros)])
      .then(([a, b]) => {
        if (!vigente) return
        setActivas(b)
        setCuentas([...a, ...b])
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [corte, filtros])

  // Universo de créditos del filtro global (cohorte y cartera activa): la gestión se cuenta sobre ellos.
  // Equipo de cobro (modules/metas.equipo_cobro): agentes de rol «agente» con alguna meta del mes; si nadie tiene
  // metas, todos los agentes. Luego se filtra por departamento y tramo de la asignación del mes.
  const periodoMes = corte ? corte.slice(0, 7) : ''
  const equipo = useMemo(() => {
    if (!usuarios) return null
    const base = usuarios.filter((u) => u.tipo === 'agente' && (!u.rol || u.rol === 'agente') && !EXCLUIDOS_GESTION_USUARIOS.has(u.usuario_norm.toLowerCase()))
    const conMetas = base.filter((u) => metasMes.some((m) => m.usuario_id === u.id && m.valor_meta !== null))
    const lista = conMetas.length ? conMetas : base
    const asignacion = (uid: number) => asigs.filter((a) => a.usuario_id === uid && a.periodo <= periodoMes)
      .sort((a, b) => b.periodo.localeCompare(a.periodo))[0]
    return new Set(lista.filter((u) => {
      const a = asignacion(u.id)
      return (!departamento || a?.departamento === departamento) && (!tramo || a?.tramo === tramo)
    }).map((u) => u.usuario_norm.toLowerCase()))
  }, [usuarios, metasMes, asigs, periodoMes, departamento, tramo])

  const tramos = useMemo(() => [...new Set(asigs.map((a) => a.tramo).filter((t): t is string => !!t))].sort(), [asigs])
  const deptos = useMemo(() => [...new Set(asigs.map((a) => a.departamento).filter((t): t is string => !!t))].sort(), [asigs])

  const universo = useMemo(() => new Map((cuentas ?? []).map((c) => [c.credito, c] as const)), [cuentas])

  const filtradas = useMemo(() => {
    if (!gestiones || !corte) return []
    return gestiones.filter((g) => {
      const dia = g.fecha_actividad.slice(0, 10)
      // Solo gestiones del mes del corte: las promesas del mes anterior que siguen vigentes también vienen en la tabla.
      if (dia < corte.slice(0, 8) + '01' || dia > corte) return false
      if (filtroSabado === 'Sin sábado' && esSabado(dia)) return false
      if (periodo === PERIODOS[1] && dia !== corte) return false
      const c = universo.get(g.credito)
      if (!c) return false
      if (equipo && !equipo.has(g.usuario.trim().toLowerCase())) return false
      if (top === 'Solo cuentas Top' && !c.top) return false
      if (top === 'Sin cuentas Top' && c.top) return false
      return true
    })
  }, [gestiones, corte, periodo, top, universo, equipo, filtroSabado])

  if (cargando) return <p className="vacio">Cargando…</p>
  if (error) return <div className="error-pantalla">No se pudo cargar la gestión: {error}</div>
  if (!gestiones || !cuentas || !corte || !fechaBase) return <p className="vacio">Cargando la gestión…</p>

  const rango = periodo === PERIODOS[1] ? `el ${fecha(corte)}` : `del ${fecha(fechaBase)} al ${fecha(corte)}`
  const k = resumen(filtradas)

  const hoy = activas.filter((c) => (top === 'Solo cuentas Top' ? c.top : top === 'Sin cuentas Top' ? !c.top : true))
  const sinGestion = hoy.filter((c) => c.gestiones_mes === 0).length

  // Productividad por agente.
  const porAgente = new Map<string, GestionMes[]>()
  for (const g of filtradas) {
    const nombre = g.usuario.trim() || '(sin dato)'
    porAgente.set(nombre, [...(porAgente.get(nombre) ?? []), g])
  }
  const agentes = [...porAgente.entries()].sort((a, b) => b[1].length - a[1].length)
  // Monto pagado por agente (services/gestiones.productividad): pagos del gestor en el universo y el filtro Top.
  const pagadoDe = (xs: GestionMes[]) => {
    const claves = new Set(xs.map((g) => g.usuario.trim().toLowerCase()))
    return claves
  }
  const pagoAgente = (claves: Set<string>) => (pagos ?? []).filter((p) => {
    if (!corte || p.fecha.slice(0, 10) > corte) return false
    if (periodo === PERIODOS[1] && p.fecha.slice(0, 10) !== corte) return false
    if (!p.gestor || !claves.has(p.gestor.trim().toLowerCase())) return false
    const c = universo.get(p.credito)
    if (!c) return false
    if (top === 'Solo cuentas Top' && !c.top) return false
    if (top === 'Sin cuentas Top' && c.top) return false
    return true
  }).reduce((a, p) => a + p.pago, 0)
  const filaAgente = ([, xs]: [string, GestionMes[]]) => {
    const r = resumen(xs)
    const pagado = pagoAgente(pagadoDe(xs))
    return [...valoresDe(r), pagado, r.monto ? pagado / r.monto : null]
  }
  const filasAgente = agentes.map((a) => ({ etiqueta: nombreDe(nombres, a[0]), valores: filaAgente(a) }))
  const pagadoTotal = pagoAgente(new Set(filtradas.map((g) => g.usuario.trim().toLowerCase())))
  const totalAgente = { etiqueta: 'Total', valores: [...valoresDe(k), pagadoTotal, k.monto ? pagadoTotal / k.monto : null] }

  // Gestiones diarias (solo acumulado) y volumen por agente.
  const porDia = new Map<string, { gestiones: number; contactos: number; rpc: number; promesas: number }>()
  for (const g of filtradas) {
    const d = g.fecha_actividad.slice(0, 10)
    const x = porDia.get(d) ?? { gestiones: 0, contactos: 0, rpc: 0, promesas: 0 }
    x.gestiones += 1
    x.contactos += g.contacto
    x.rpc += g.rpc
    x.promesas += g.promesa
    porDia.set(d, x)
  }
  const dias = [...porDia.keys()].sort()
  const top20 = agentes.slice(0, 20).map(([n, xs]) => ({ n, r: resumen(xs) }))

  // Priorización de cuentas activas.
  const prioridades = new Map<string, { cuentas: number; saldo: number }>()
  for (const c of hoy) {
    const x = prioridades.get(c.prioridad) ?? { cuentas: 0, saldo: 0 }
    x.cuentas += 1
    x.saldo += c.saldo_dia
    prioridades.set(c.prioridad, x)
  }
  const etiquetasPrio = [...prioridades.keys()]
  const treemap: Data[] = [{
    type: 'treemap', labels: etiquetasPrio.map(etiquetaPrioridad), parents: etiquetasPrio.map(() => ''),
    values: etiquetasPrio.map((p) => prioridades.get(p)?.saldo ?? 0),
    customdata: etiquetasPrio.map((p) => prioridades.get(p)?.cuentas ?? 0),
    texttemplate: '%{label}<br>%{value:$,.0f}<br>%{customdata} cuentas',
    hovertemplate: '%{label}: %{value:$,.0f} · %{customdata} cuentas<extra></extra>',
    marker: { colors: etiquetasPrio.map((p) => COLOR_PRIORIDAD[p] ?? '#93BF02'), line: { color: '#ffffff', width: 2 } },
  } as unknown as Data]

  const dsg = new Map<string, { cuentas: number; saldo: number }>(ORDEN_DIAS.map((o) => [o, { cuentas: 0, saldo: 0 }]))
  for (const c of hoy) {
    const x = dsg.get(diasSinGestion(c.dias_sin_gestion))!
    x.cuentas += 1
    x.saldo += c.saldo_dia
  }
  const colorDias = ['#4B9D45', '#93BF02', '#F2C20C', '#F5821F', '#e25c52']

  const cruce = (etiqueta: string, campo: (c: CuentaListado) => string) => {
    const m = new Map<string, { cuentas: number; saldo: number }>()
    for (const c of hoy) {
      const key = campo(c) || 'Sin dato'
      const x = m.get(key) ?? { cuentas: 0, saldo: 0 }
      x.cuentas += 1
      x.saldo += c.saldo_dia
      m.set(key, x)
    }
    const totCuentas = hoy.length
    const totSaldo = hoy.reduce((a, c) => a + c.saldo_dia, 0)
    const filas = [...m.entries()].sort((a, b) => b[1].saldo - a[1].saldo).map(([k2, x]) => ({
      etiqueta: k2,
      valores: [x.cuentas, x.saldo, totCuentas ? x.cuentas / totCuentas : null, totSaldo ? x.saldo / totSaldo : null],
    }))
    return (
      <Tabla titulo={etiqueta}
        cabeceras={[{ etiqueta: 'Cuentas', formato: entero }, { etiqueta: 'Saldo del día', formato: (x) => dinero(x) },
          { etiqueta: '% de cuentas', formato: (x) => pct(x) }, { etiqueta: '% del saldo', formato: (x) => pct(x) }]}
        filas={filas}
        total={{ etiqueta: 'Total', valores: [totCuentas, totSaldo, totCuentas ? 1 : null, totSaldo ? 1 : null] }} />
    )
  }

  return (
    <>
      <h1 style={{ marginBottom: 6 }}>Gestión de cobros</h1>
      <p className="dc-desc">
        Volumen y efectividad de la gestión telefónica, productividad por agente y priorización de las cuentas activas.
        El agente es quien registró la gestión, no el gestor asignado.
      </p>

      <div className="dc-tarjeta">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-end', marginBottom: 8 }}>
          <Radios etiqueta="Periodo" opciones={[...PERIODOS]} valor={periodo} onChange={setPeriodo} />
          <Radios etiqueta="Sábados" opciones={[...DIAS]} valor={filtroSabado} onChange={setFiltroSabado} />
          <SelectBox etiqueta="Cuentas Top" opciones={TOP.map((t) => ({ valor: t, etiqueta: t }))} valor={top} onChange={setTop} />
          <SelectBox etiqueta="Departamento" opciones={[{ valor: '', etiqueta: 'Todos' }, ...deptos.map((d) => ({ valor: d, etiqueta: d }))]} valor={departamento} onChange={setDepartamento} />
          <SelectBox etiqueta="Tramo" opciones={[{ valor: '', etiqueta: 'Todos' }, ...tramos.map((t) => ({ valor: t, etiqueta: t }))]} valor={tramo} onChange={setTramo} />
        </div>
      </div>

      <Nota tipo="info" texto="Pendiente de Administración: el equipo de cobro (solo agentes con metas), departamento, tramo, monto pagado por agente y productividad por supervisor. Aquí cuentan todos los usuarios que registraron gestiones." />
      <Nota texto={`Gestiones registradas ${rango}, en los créditos del filtro global. Promesa: monto prometido de las gestiones con promesa.`} />
      {filtradas.length === 0 && <Nota tipo="alerta" texto="No hay gestiones con los filtros seleccionados." />}

      <FilaKpi>
        <Kpi etiqueta="Gestiones" valor={entero(k.gestiones)} detalle={`${entero(porAgente.size)} agentes`} />
        <Kpi etiqueta="Créditos gestionados" valor={entero(k.creditos)}
          detalle={k.creditos ? `${(k.gestiones / k.creditos).toFixed(1)} intentos por crédito` : ''} tono="info" />
        <Kpi etiqueta="Contactos" valor={entero(k.contactos)} detalle={k.gestiones ? `${pct(k.contactos / k.gestiones)} de las gestiones` : ''} />
        <Kpi etiqueta="RPC" valor={entero(k.rpc)} detalle={k.gestiones ? `${pct(k.rpc / k.gestiones)} de las gestiones` : ''} />
        <Kpi etiqueta="Promesas" valor={entero(k.promesas)} detalle={k.rpc ? `${pct(k.promesas / k.rpc)} de las RPC` : ''} tono="bueno" />
        <Kpi etiqueta="Cuentas sin gestión en el mes" valor={entero(sinGestion)} detalle={`de ${entero(hoy.length)} activas al ${fecha(corte)}`} tono={sinGestion ? 'malo' : 'bueno'} />
      </FilaKpi>

      <Tabla titulo={`Productividad por agente`} etiquetaFila="Agente" cabeceras={CABECERAS_AGENTE}
        filas={filasAgente} total={totalAgente} />
      <div className="dc-nota-tip"><Ayuda texto="% contacto y % RPC sobre gestiones; % promesa sobre RPC." /></div>

      {top20.length > 0 && (
        <Grafico titulo="Volumen y efectividad por agente (20 primeros)"
          data={[
            { type: 'bar', name: 'Gestiones', x: top20.map((t) => t.n), y: top20.map((t) => t.r.gestiones), marker: { color: '#93BF02' } },
            { type: 'bar', name: 'Contactos', x: top20.map((t) => t.n), y: top20.map((t) => t.r.contactos), marker: { color: '#4B9D45' } },
            { type: 'bar', name: 'RPC', x: top20.map((t) => t.n), y: top20.map((t) => t.r.rpc), marker: { color: '#F2C20C' } },
            { type: 'bar', name: 'Promesas', x: top20.map((t) => t.n), y: top20.map((t) => t.r.promesas), marker: { color: '#4B9D45' } },
          ]}
          layout={{ barmode: 'group', hovermode: 'x unified', xaxis: { type: 'category' } } as Partial<Layout>} />
      )}

      {periodo === PERIODOS[0] && dias.length > 0 && (
        <Grafico titulo="Gestiones diarias"
          data={[
            { type: 'bar', name: 'Gestiones', x: dias, y: dias.map((d) => porDia.get(d)!.gestiones), marker: { color: '#93BF02' } },
            { type: 'scatter', mode: 'lines+markers', name: 'Contactos', x: dias, y: dias.map((d) => porDia.get(d)!.contactos), line: { color: '#4B9D45' } },
            { type: 'scatter', mode: 'lines+markers', name: 'RPC', x: dias, y: dias.map((d) => porDia.get(d)!.rpc), line: { color: '#F2C20C' } },
            { type: 'scatter', mode: 'lines+markers', name: 'Promesas', x: dias, y: dias.map((d) => porDia.get(d)!.promesas), line: { color: '#4B9D45' } },
          ]}
          layout={{ hovermode: 'x unified', yaxis: { rangemode: 'tozero' } } as Partial<Layout>} />
      )}

      <Titulo texto={`Priorización de cuentas activas al ${fecha(corte)}`} />
      <div className="dc-nota-tip"><Ayuda texto="Estado acumulado del mes. El detalle de cada cuenta está en Cuentas a gestionar." /></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div className="dc-tarjeta">
          <Titulo texto="Prioridad (saldo)" />
          <Plot data={treemap} layout={{ height: 320, margin: { l: 8, r: 8, t: 8, b: 8 }, paper_bgcolor: '#ffffff' } as Partial<Layout>}
            config={{ displayModeBar: false, responsive: true }} style={{ width: '100%' }} useResizeHandler />
        </div>
        <Grafico titulo="Días sin gestión" alto={320}
          data={[{ type: 'bar', x: [...dsg.keys()], y: [...dsg.values()].map((x) => x.cuentas),
            marker: { color: colorDias }, customdata: [...dsg.values()].map((x) => x.saldo),
            hovertemplate: '%{x}: %{y} cuentas · %{customdata:$,.0f}<extra></extra>' } as unknown as Data]}
          layout={{ xaxis: { type: 'category' } } as Partial<Layout>} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div className="dc-tarjeta">{cruce('Estado de cobranza', (c) => c.estado_cobranza)}</div>
        <div className="dc-tarjeta">{cruce('Intentos en el mes', (c) => c.rango_intentos)}</div>
      </div>
    </>
  )
}
