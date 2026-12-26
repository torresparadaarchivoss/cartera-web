import { useEffect, useMemo, useState } from 'react'
import { nombreDe, useNombres } from '../lib/nombres'
import { useDatos } from '../lib/contexto'
import * as datos from '../lib/datos'
import type { CuentaListado, FilaProductividad, GestionDia, OpcionesGestion } from '../lib/datos'
import { decimal, dinero, entero, fecha, pct } from '../lib/formato'
import { FilaKpi, Grafico, Kpi, Nota, Plot, Tabla, Titulo, Ayuda } from '../components/Bloques'
import { Radios, SelectBox } from '../components/Selectores'
import type { Data, Layout } from 'plotly.js'
import * as adm from '../lib/administracion'
import { EXCLUIDOS_GESTION_USUARIOS } from '../lib/metas'

// Gestión de cobros (modules/gestiones.py del Streamlit). La productividad y las gestiones diarias se calculan en
// Supabase (mart_gestion_productividad y mart_gestion_diaria) con el equipo de cobro, el periodo, los sábados, la marca
// Top y los filtros globales: la web no baja gestiones ni pagos por crédito.

const PERIODOS = ['Acumulado del mes', 'Solo el día de seguimiento'] as const
// Sábados: por defecto no cuentan (igual que Metas y cumplimiento). Fecha aaaa-mm-dd → sábado (día 6 en JavaScript).
const DIAS = ['Sin sábado', 'Con sábado'] as const
const TOP = ['Todas', 'Solo cuentas Top', 'Sin cuentas Top'] as const
const AGRUPACIONES = ['Agente', 'Supervisor'] as const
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

// Misma tabla que services/gestion.productividad: conteos, días activos, montos y razones.
function valoresDe(r: FilaProductividad): (number | null)[] {
  return [
    r.gestiones, r.creditos, r.contactos, r.rpc, r.promesas, r.dias, r.prometido, r.pagado,
    r.creditos ? r.gestiones / r.creditos : null,
    r.dias ? r.gestiones / r.dias : null,
    r.gestiones ? r.contactos / r.gestiones : null,
    r.gestiones ? r.rpc / r.gestiones : null,
    r.rpc ? r.promesas / r.rpc : null,
    r.prometido ? r.pagado / r.prometido : null,
  ]
}

const CABECERAS_AGENTE = [
  { etiqueta: 'Gestiones', formato: entero }, { etiqueta: 'Créditos gestionados', formato: entero },
  { etiqueta: 'Contactos', formato: entero }, { etiqueta: 'RPC', formato: entero }, { etiqueta: 'Promesas', formato: entero },
  { etiqueta: 'Días activos', formato: entero },
  { etiqueta: 'Monto prometido', formato: (x: number | null) => dinero(x) },
  { etiqueta: 'Monto pagado', formato: (x: number | null) => dinero(x) },
  { etiqueta: 'Intentos por crédito', formato: (x: number | null) => decimal(x, 1) },
  { etiqueta: 'Gestiones por día activo', formato: (x: number | null) => decimal(x, 1) },
  { etiqueta: '% contacto', formato: (x: number | null) => pct(x) },
  { etiqueta: '% RPC', formato: (x: number | null) => pct(x) },
  { etiqueta: '% promesa sobre RPC', formato: (x: number | null) => pct(x) },
  { etiqueta: 'Recuperación', formato: (x: number | null) => pct(x) },
]

export default function GestionCobros() {
  const nombres = useNombres()
  const { fecha: corte, fechaBase, filtros, cargando } = useDatos()
  const [periodo, setPeriodo] = useState<Periodo>(PERIODOS[0])
  const [filtroSabado, setFiltroSabado] = useState<(typeof DIAS)[number]>('Sin sábado')
  const [top, setTop] = useState<TopOpc>('Todas')
  const [agrupacion, setAgrupacion] = useState<(typeof AGRUPACIONES)[number]>('Agente')
  const [departamento, setDepartamento] = useState('')
  const [tramo, setTramo] = useState('')
  const [usuarios, setUsuarios] = useState<adm.Usuario[] | null>(null)
  const [asigs, setAsigs] = useState<adm.Asignacion[]>([])
  const [metasMes, setMetasMes] = useState<adm.MetaUsuario[]>([])
  const [prod, setProd] = useState<FilaProductividad[] | null>(null)
  const [porDia, setPorDia] = useState<GestionDia[]>([])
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

  // Productividad y gestiones diarias del equipo, calculadas en Supabase con los mismos cortes que el Streamlit.
  const opciones = useMemo<OpcionesGestion | null>(() => equipo === null ? null : {
    soloDia: periodo === PERIODOS[1], conSabado: filtroSabado === 'Con sábado',
    top: top === 'Solo cuentas Top' ? 'solo' : top === 'Sin cuentas Top' ? 'sin' : null, equipo: [...equipo],
  }, [equipo, periodo, filtroSabado, top])

  useEffect(() => {
    if (!corte || !filtros || !opciones) return
    let vigente = true
    setProd(null)
    Promise.all([datos.gestionProductividad(corte, opciones, agrupacion === 'Agente' ? 'usuario' : 'supervisor', filtros),
      opciones.soloDia ? Promise.resolve([]) : datos.gestionDiaria(corte, opciones, filtros)])
      .then(([p, d]) => {
        if (!vigente) return
        setProd(p)
        setPorDia(d)
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [corte, filtros, opciones, agrupacion])

  if (cargando) return <p className="vacio">Cargando…</p>
  if (error) return <div className="error-pantalla">No se pudo cargar la gestión: {error}</div>
  if (!prod || !cuentas || !corte || !fechaBase) return <p className="vacio">Cargando la gestión…</p>

  const rango = periodo === PERIODOS[1] ? `el ${fecha(corte)}` : `del ${fecha(fechaBase)} al ${fecha(corte)}`
  const vacio: FilaProductividad = { grupo: 'Total', gestiones: 0, creditos: 0, contactos: 0, rpc: 0, promesas: 0, dias: 0, agentes: 0, prometido: 0, pagado: 0 }
  const k = prod.find((r) => r.grupo === 'Total') ?? vacio
  // Orden del Streamlit: más gestiones primero; en un empate, por nombre.
  const grupos = prod.filter((r) => r.grupo !== 'Total')
    .map((r) => ({ ...r, grupo: agrupacion === 'Agente' ? nombreDe(nombres, r.grupo) : r.grupo }))
    .sort((a, b) => b.gestiones - a.gestiones || a.grupo.localeCompare(b.grupo))
  const filasAgente = grupos.map((r) => ({ etiqueta: r.grupo, valores: valoresDe(r) }))
  const totalAgente = { etiqueta: 'Total', valores: valoresDe(k) }
  const top20 = grupos.slice(0, 20)
  const etiquetaAgr = agrupacion.toLowerCase()

  const hoy = activas.filter((c) => (top === 'Solo cuentas Top' ? c.top : top === 'Sin cuentas Top' ? !c.top : true))
  const sinGestion = hoy.filter((c) => c.gestiones_mes === 0).length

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
        Volumen y efectividad de la gestión telefónica, productividad por agente y supervisor, y priorización de las cuentas activas.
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

      <Nota texto={`Gestiones registradas ${rango}, con los atributos de cartera del día de cada gestión. Solo cuentan los ${entero(equipo?.size ?? 0)} agentes de cobro con metas del mes (sin visitadores ni supervisores), con el departamento y el tramo elegidos; el monto prometido y el pagado, de los créditos asignados a ellos. La priorización de cuentas usa todas las gestiones.`} />
      {k.gestiones === 0 && <Nota tipo="alerta" texto="No hay gestiones con los filtros seleccionados." />}

      <FilaKpi>
        <Kpi etiqueta="Gestiones" valor={entero(k.gestiones)} detalle={`${entero(k.agentes)} agentes`} />
        <Kpi etiqueta="Créditos gestionados" valor={entero(k.creditos)}
          detalle={k.creditos ? `${(k.gestiones / k.creditos).toFixed(1)} intentos por crédito` : ''} tono="info" />
        <Kpi etiqueta="Contactos" valor={entero(k.contactos)} detalle={k.gestiones ? `${pct(k.contactos / k.gestiones)} de las gestiones` : ''} />
        <Kpi etiqueta="RPC" valor={entero(k.rpc)} detalle={k.gestiones ? `${pct(k.rpc / k.gestiones)} de las gestiones` : ''} />
        <Kpi etiqueta="Promesas" valor={entero(k.promesas)} detalle={k.rpc ? `${pct(k.promesas / k.rpc)} de las RPC` : ''} tono="bueno" />
        <Kpi etiqueta="Cuentas sin gestión en el mes" valor={entero(sinGestion)} detalle={`de ${entero(hoy.length)} activas al ${fecha(corte)}`} tono={sinGestion ? 'malo' : 'bueno'} />
      </FilaKpi>

      <div style={{ margin: '8px 0' }}>
        <Radios etiqueta="Productividad por" opciones={[...AGRUPACIONES]} valor={agrupacion} onChange={setAgrupacion} />
      </div>
      <Tabla titulo={`Productividad por ${etiquetaAgr}`} etiquetaFila={agrupacion} cabeceras={CABECERAS_AGENTE}
        filas={filasAgente} total={totalAgente} />
      <div className="dc-nota-tip"><Ayuda texto="% contacto y % RPC sobre gestiones; % promesa sobre RPC. Prometido: todas las promesas del mes, asignadas al gestor del crédito el día de la gestión. Pagado: pagos reales, asignados al gestor del crédito el día del pago. Recuperación = pagado ÷ prometido." /></div>

      {top20.length > 0 && (
        <Grafico titulo={`Volumen y efectividad por ${etiquetaAgr} (20 primeros)`}
          data={[
            { type: 'bar', name: 'Gestiones', x: top20.map((t) => t.grupo), y: top20.map((t) => t.gestiones), marker: { color: '#93BF02' } },
            { type: 'bar', name: 'Contactos', x: top20.map((t) => t.grupo), y: top20.map((t) => t.contactos), marker: { color: '#4B9D45' } },
            { type: 'bar', name: 'RPC', x: top20.map((t) => t.grupo), y: top20.map((t) => t.rpc), marker: { color: '#F2C20C' } },
            { type: 'bar', name: 'Promesas', x: top20.map((t) => t.grupo), y: top20.map((t) => t.promesas), marker: { color: '#4B9D45' } },
          ]}
          layout={{ barmode: 'group', hovermode: 'x unified', xaxis: { type: 'category' } } as Partial<Layout>} />
      )}

      {periodo === PERIODOS[0] && porDia.length > 0 && (
        <Grafico titulo="Gestiones diarias"
          data={[
            { type: 'bar', name: 'Gestiones', x: porDia.map((d) => d.fecha), y: porDia.map((d) => d.gestiones), marker: { color: '#93BF02' } },
            { type: 'scatter', mode: 'lines+markers', name: 'Contactos', x: porDia.map((d) => d.fecha), y: porDia.map((d) => d.contactos), line: { color: '#4B9D45' } },
            { type: 'scatter', mode: 'lines+markers', name: 'RPC', x: porDia.map((d) => d.fecha), y: porDia.map((d) => d.rpc), line: { color: '#F2C20C' } },
            { type: 'scatter', mode: 'lines+markers', name: 'Promesas', x: porDia.map((d) => d.fecha), y: porDia.map((d) => d.promesas), line: { color: '#4B9D45' } },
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
