import { useEffect, useMemo, useState } from 'react'
import { nombreDe, useNombres } from '../lib/nombres'
import { useAuth } from '../lib/auth'
import { useDatos } from '../lib/contexto'
import * as datos from '../lib/datos'
import type { CuentaListado, VisitaDelDia, VisitaMart } from '../lib/datos'
import { decimal, dinero, entero, fecha, pct } from '../lib/formato'
import { FilaKpi, Grafico, Kpi, Nota, Plot, Tabla, Titulo, Ayuda } from '../components/Bloques'
import { MultiSelect, Radios, SelectBox } from '../components/Selectores'
import type { Data, Layout } from 'plotly.js'
import { descargarExcel } from '../lib/exportar'

// Visitas de campo (modules/visitas.py del Streamlit). Las visitas del mes llegan sin número de crédito (mart_visitas_dia,
// clave anónima k) con los atributos de cartera del día de la visita: bucket, supervisor, Top, saldo capital, promesa por
// catálogo y kilómetros por tramo. El detalle con crédito y el mapa son solo del último día (mart_visitas_ultimo_dia).

const PERIODOS = ['Acumulado del mes', 'Solo el día de seguimiento'] as const
// Sábados: por defecto no cuentan (igual que Metas y cumplimiento). Fecha aaaa-mm-dd → sábado (día 6 en JavaScript).
const DIAS = ['Sin sábado', 'Con sábado'] as const
const esSabado = (iso: string) => new Date(`${iso}T12:00:00`).getDay() === 6
const pasa = (v: string, lista: string[]) => lista.length === 0 || lista.includes(v)
const TOP = ['Todas', 'Solo cuentas Top', 'Sin cuentas Top'] as const
const COLOR_MOV: Record<string, string> = { Mejora: '#63BE7B', Mantiene: '#A3A8BD', Desmejora: '#F8696B', 'Sin registro': '#FFD966' }
const COLORES = ['#4B9D45', '#4B9D45', '#F5821F', '#e25c52', '#93BF02', '#93BF02', '#00A4E0']

type Periodo = (typeof PERIODOS)[number]
type TopOpc = (typeof TOP)[number]

function conteo(xs: string[]): { etiqueta: string; n: number }[] {
  const m = new Map<string, number>()
  for (const x of xs) {
    const k = x.trim() || 'Sin dato'
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return [...m.entries()].map(([etiqueta, n]) => ({ etiqueta, n })).sort((a, b) => a.n - b.n)
}

function barrasH(xs: { etiqueta: string; n: number }[], color: string): Data[] {
  return [{ type: 'bar', orientation: 'h', x: xs.map((x) => x.n), y: xs.map((x) => x.etiqueta), marker: { color },
    hovertemplate: '%{y}: %{x}<extra></extra>' } as unknown as Data]
}

const layoutBarras: Partial<Layout> = { margin: { l: 8, r: 16, t: 16, b: 30 }, hovermode: 'closest', yaxis: { automargin: true } }

export default function VisitasCampo() {
  const nombres = useNombres()
  const { fecha: corte, fechaBase, filtros, cargando } = useDatos()
  const { perfil } = useAuth()
  const esAdmin = perfil?.es_admin === true
  const [periodo, setPeriodo] = useState<Periodo>(PERIODOS[0])
  const [filtroSabado, setFiltroSabado] = useState<(typeof DIAS)[number]>('Sin sábado')
  const [visitadores, setVisitadores] = useState<string[]>([])
  const [top, setTop] = useState<TopOpc>('Todas')
  const [agrupacion, setAgrupacion] = useState<'Visitador' | 'Supervisor'>('Visitador')
  const [buckets, setBuckets] = useState<string[]>([])
  const [visitas, setVisitas] = useState<VisitaMart[] | null>(null)
  const [delDia, setDelDia] = useState<VisitaDelDia[]>([])
  const [cuentas, setCuentas] = useState<CuentaListado[] | null>(null)
  const [activas, setActivas] = useState<CuentaListado[] | null>(null)
  const [cohorte, setCohorte] = useState<CuentaListado[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!corte) return
    let vigente = true
    setError(null)
    Promise.all([datos.visitasDelMes(corte), datos.visitasDelDia()])
      .then(([v, dd]) => {
        if (!vigente) return
        setVisitas(v)
        setDelDia(dd)
      })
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
        setCuentas([...a, ...b])
        setActivas(b)
        setCohorte(a)
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [corte, filtros])

  // Filtros como services/visitas.del_periodo: periodo, filtros globales sobre los atributos del día de la visita,
  // visitador, bucket del día y marca Top del día.
  const visitasFiltradas = useMemo(() => {
    if (!visitas || !corte || !filtros) return []
    return visitas.filter((v) => {
      if (filtroSabado === 'Sin sábado' && esSabado(v.fecha)) return false
      if (v.fecha > corte) return false
      if (periodo === PERIODOS[1] && v.fecha !== corte) return false
      if (!pasa(v.supervisor, filtros.supervisor) || !pasa(v.tipo_credito, filtros.tipo_credito) || !pasa(v.tipo_legal, filtros.tipo_legal)) return false
      if (visitadores.length && !visitadores.includes(v.visitador)) return false
      if (buckets.length && !buckets.includes(v.bucket)) return false
      if (top === 'Solo cuentas Top' && !v.top) return false
      if (top === 'Sin cuentas Top' && v.top) return false
      return true
    })
  }, [visitas, corte, filtros, periodo, visitadores, top, buckets, filtroSabado])

  const creditosVisitados = useMemo(() => new Set(visitasFiltradas.map((v) => v.k)), [visitasFiltradas])

  // Saldo visitado: saldo capital del día de la última visita de cada crédito (services/visitas.kpis).
  const saldoDe = (xs: VisitaMart[]) => {
    const ultima = new Map<number, VisitaMart>()
    for (const x of xs) if (!ultima.has(x.k) || x.orden > ultima.get(x.k)!.orden) ultima.set(x.k, x)
    let total = 0
    for (const x of ultima.values()) total += x.saldo_capital ?? 0
    return total
  }
  const saldoVisitado = useMemo(() => saldoDe(visitasFiltradas), [visitasFiltradas])

  // Evolución de la cohorte: visitadas en el mes vs sin visita, % del saldo base por movimiento (services/visitas.evolucion_visitados).
  const evolucionVisitas = useMemo(() => {
    const grupos = new Map<string, Map<string, number>>()
    const cuentasG = new Map<string, number>()
    for (const c of cohorte ?? []) {
      if (c.origen === 'Sin referencia') continue
      const g = c.visitas_mes > 0 ? 'Visitadas en el mes' : 'Sin visita'
      const mv = grupos.get(g) ?? new Map<string, number>()
      mv.set(c.movimiento, (mv.get(c.movimiento) ?? 0) + c.saldo_congelado)
      grupos.set(g, mv)
      cuentasG.set(g, (cuentasG.get(g) ?? 0) + 1)
    }
    return ['Visitadas en el mes', 'Sin visita'].filter((g) => grupos.has(g)).map((g) => {
      const mv = grupos.get(g)!
      const total = [...mv.values()].reduce((a, b) => a + b, 0)
      const pct = Object.fromEntries([...mv.entries()].map(([k, v]) => [k, total ? v / total : 0]))
      return { grupo: g, cuentas: cuentasG.get(g) ?? 0, pct }
    })
  }, [cohorte])

  // Cartera visitada: cuentas críticas (prioridad «Crítico») de la cartera activa, con o sin visita en el mes.
  const criticas = useMemo(() => {
    const unicas = new Map<string, CuentaListado>()
    for (const c of activas ?? []) unicas.set(c.credito, c)
    const crit = [...unicas.values()].filter((c) => c.prioridad.startsWith('Critico'))
    const visitadas = crit.filter((c) => c.visitas_mes > 0)
    const sinVisita = crit.filter((c) => c.visitas_mes === 0)
    return {
      total: crit.length,
      visitadas: visitadas.length,
      sinVisita: sinVisita.length,
      saldoSinVisita: sinVisita.reduce((a, c) => a + c.saldo_dia, 0),
    }
  }, [activas])

  // Mapa y detalle: solo el último día, con los mismos filtros (menos el periodo).
  const delDiaFiltradas = useMemo(() => delDia.filter((v) => {
    if (!filtros) return false
    if (!pasa(v.supervisor, filtros.supervisor) || !pasa(v.tipo_credito, filtros.tipo_credito) || !pasa(v.tipo_legal, filtros.tipo_legal)) return false
    if (visitadores.length && !visitadores.includes(v.visitador)) return false
    if (buckets.length && !buckets.includes(v.bucket)) return false
    if (top === 'Solo cuentas Top' && !v.top) return false
    if (top === 'Sin cuentas Top' && v.top) return false
    return true
  }), [delDia, filtros, visitadores, buckets, top])
  const ubicacionesFiltradas = useMemo(() => (esAdmin ? delDiaFiltradas.filter((u) => u.latitud !== null && u.longitud !== null) : []),
    [esAdmin, delDiaFiltradas])

  if (cargando) return <p className="vacio">Cargando…</p>
  if (error) return <div className="error-pantalla">No se pudieron cargar las visitas: {error}</div>
  if (!visitas || !cuentas || !corte || !fechaBase) return <p className="vacio">Cargando las visitas…</p>

  const v = visitasFiltradas
  const visitadoresOpc = [...new Set(visitas.map((x) => x.visitador))].filter(Boolean).sort()
  const diasActivos = new Set(v.map((x) => `${x.visitador}|${x.fecha}`)).size
  const km = v.reduce((a, x) => a + x.km, 0)
  const fotos = v.reduce((a, x) => a + x.num_fotos, 0)
  const conFoto = v.filter((x) => x.num_fotos > 0).length
  const promesas = v.filter((x) => x.promesa).length
  const rango = periodo === PERIODOS[1] ? `el ${fecha(corte)}` : `del ${fecha(fechaBase)} al ${fecha(corte)}`

  // Tabla por visitador o por supervisor del día de la visita (services/visitas.por_grupo).
  const claveGrupo = (x: VisitaMart) => (agrupacion === 'Supervisor' ? x.supervisor || '(sin dato)' : x.visitador_nombre || '(sin dato)')
  const porVisitador = new Map<string, VisitaMart[]>()
  for (const x of v) porVisitador.set(claveGrupo(x), [...(porVisitador.get(claveGrupo(x)) ?? []), x])
  const grupos = [...porVisitador.entries()].sort((a, b) => b[1].length - a[1].length)
  const filaGrupo = (xs: VisitaMart[]) => {
    const creditos = new Set(xs.map((x) => x.k)).size
    const dias = new Set(xs.map((x) => x.fecha)).size
    const kms = xs.reduce((a, x) => a + x.km, 0)
    const prom = xs.filter((x) => x.promesa).length
    const cumplidas = xs.filter((x) => x.estado_promesa === 'Cumplida').length
    const incumplidas = xs.filter((x) => x.estado_promesa === 'Incumplida').length
    const f = xs.reduce((a, x) => a + x.num_fotos, 0)
    return [xs.length, creditos, dias, dias ? xs.length / dias : null, kms, f, prom, xs.length ? prom / xs.length : null,
      cumplidas, incumplidas, cumplidas + incumplidas ? cumplidas / (cumplidas + incumplidas) : null, saldoDe(xs)]
  }
  const cabeceras = [
    { etiqueta: 'Visitas', formato: entero }, { etiqueta: 'Créditos visitados', formato: entero },
    { etiqueta: 'Días activos', formato: entero }, { etiqueta: 'Visitas por día', formato: (x: number | null) => decimal(x, 1) },
    { etiqueta: 'Kilómetros', formato: (x: number | null) => (x === null ? '—' : x.toLocaleString('es-SV', { maximumFractionDigits: 1 })) },
    { etiqueta: 'Fotos', formato: entero }, { etiqueta: 'Promesas', formato: entero }, { etiqueta: '% promesa', formato: (x: number | null) => pct(x) },
    { etiqueta: 'Cumplidas', formato: entero }, { etiqueta: 'Incumplidas', formato: entero },
    { etiqueta: '% cumplimiento', formato: (x: number | null) => pct(x) }, { etiqueta: 'Saldo capital', formato: (x: number | null) => dinero(x) },
  ]
  const filasGrupo = grupos.map(([nombre, xs]) => ({ etiqueta: nombre || 'Sin visitador', valores: filaGrupo(xs) }))
  const totalGrupo = { etiqueta: 'Total', valores: filaGrupo(v) }

  // Resultados, causas y acciones.
  const resultados = conteo(v.map((x) => x.resultado))
  const causas = conteo(v.filter((x) => x.causa_no_pago).map((x) => x.causa_no_pago))
  const acciones = conteo(v.map((x) => x.accion))

  // Visitas por día y visitador (solo en acumulado).
  const diaVisitador = new Map<string, Map<string, number>>()
  for (const x of v) {
    const d = x.fecha
    const m = diaVisitador.get(x.visitador_nombre) ?? new Map<string, number>()
    m.set(d, (m.get(d) ?? 0) + 1)
    diaVisitador.set(x.visitador_nombre, m)
  }
  const diasOrden = [...new Set(v.map((x) => x.fecha))].sort()
  const serieDia: Data[] = [...diaVisitador.entries()].map(([nombre, m], i) => ({
    type: 'bar', name: nombre || 'Sin visitador', x: diasOrden, y: diasOrden.map((d) => m.get(d) ?? 0),
    marker: { color: COLORES[i % COLORES.length] },
  } as unknown as Data))

  const mapaData = (() => {
    const porV = new Map<string, VisitaDelDia[]>()
    for (const u of ubicacionesFiltradas) porV.set(u.visitador_nombre, [...(porV.get(u.visitador_nombre) ?? []), u])
    return [...porV.entries()].map(([nombre, us], i) => ({
      type: 'scattermap', mode: 'markers', name: nombre || 'Sin visitador',
      lat: us.map((u) => u.latitud), lon: us.map((u) => u.longitud),
      text: us.map((u) => `${u.credito} · ${fecha(u.fecha_visita.slice(0, 10))}<br>${u.resultado}`),
      hoverinfo: 'text', marker: { size: 9, opacity: 0.8, color: COLORES[i % COLORES.length] },
    })) as unknown as Data[]
  })()
  const centro = (() => {
    const us = ubicacionesFiltradas
    if (!us.length) return null
    return { lat: us.reduce((a, u) => a + (u.latitud ?? 0), 0) / us.length, lon: us.reduce((a, u) => a + (u.longitud ?? 0), 0) / us.length }
  })()

  const detalle = [...delDiaFiltradas].sort((a, b) => b.fecha_visita.localeCompare(a.fecha_visita))

  const descargarTodo = () => {
    descargarExcel(`visitas_${corte}.xlsx`, [{ nombre: 'Visitas', filas: detalle.map((x) => ({
      Fecha: x.fecha_visita.slice(0, 10), Crédito: x.credito, Visitador: x.visitador, Acción: x.accion, Resultado: x.resultado,
      'Causa de no pago': x.causa_no_pago, Parentesco: x.parentesco, Fotos: x.num_fotos, Km: x.kilometros ?? '',
      'Saldo capital': x.saldo_capital ?? '', 'Días de mora': x.dias_mora ?? '', 'Fecha de promesa': x.fecha_promesa ?? '',
      'Monto de promesa': x.monto_promesa ?? '', 'Estatus de promesa': x.estatus_promesa,
    })) }])
  }

  return (
    <>
      <h1 style={{ marginBottom: 6 }}>Visitas de campo</h1>
      <p className="dc-desc">
        Visitas registradas en el mes, cada una con los datos del crédito. Respeta los filtros globales.
      </p>

      <div className="dc-tarjeta">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-end', marginBottom: 8 }}>
          <Radios etiqueta="Periodo" opciones={[...PERIODOS]} valor={periodo} onChange={setPeriodo} />
          <Radios etiqueta="Sábados" opciones={[...DIAS]} valor={filtroSabado} onChange={setFiltroSabado} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
          <MultiSelect etiqueta="Visitador" opciones={visitadoresOpc} valor={visitadores} onChange={setVisitadores} formato={(v) => nombreDe(nombres, v)} placeholder="Todos los visitadores" />
          <MultiSelect etiqueta="Bucket de mora (día de la visita)" opciones={['0', '1', '2', '3', '4', '5', '6', 'Sin dato']} valor={buckets} onChange={setBuckets} placeholder="Todos los buckets" />
          <Radios etiqueta="Agrupar por" opciones={['Visitador', 'Supervisor'] as const} valor={agrupacion} onChange={setAgrupacion} />
          <SelectBox etiqueta="Cuentas Top" opciones={TOP.map((t) => ({ valor: t, etiqueta: t }))} valor={top} onChange={setTop} />
        </div>
      </div>

      <Nota texto={`Visitas ${rango}. Promesa: según el catálogo (acción + resultado; SGL cuenta). Saldo visitado: saldo capital del día de la última visita de cada crédito. Los filtros globales, de bucket y de Cuentas Top usan el día de la visita.`} />
      {v.length === 0 && <Nota tipo="alerta" texto="No hay visitas con los filtros seleccionados." />}

      <FilaKpi>
        <Kpi etiqueta="Saldo visitado" valor={dinero(saldoVisitado)} detalle="saldo del día de la última visita" tono="info" />
        <Kpi etiqueta="Cuentas críticas" valor={entero(criticas.total)} detalle="mora > 90 sin gestión o sin contacto" tono="malo" />
        <Kpi etiqueta="Críticas visitadas" valor={entero(criticas.visitadas)} detalle={pct(criticas.total ? criticas.visitadas / criticas.total : null)} tono="bueno" />
        <Kpi etiqueta="Críticas sin visita" valor={entero(criticas.sinVisita)} detalle={dinero(criticas.saldoSinVisita)} tono="alerta" />
      </FilaKpi>
      <FilaKpi>
        <Kpi etiqueta="Visitas" valor={entero(v.length)} detalle={`${entero(porVisitador.size)} visitadores`} />
        <Kpi etiqueta="Créditos únicos visitados" valor={entero(creditosVisitados.size)}
          detalle={creditosVisitados.size ? `${(v.length / creditosVisitados.size).toFixed(1)} visitas por crédito` : ''} tono="info" />
        <Kpi etiqueta="Visitas por día activo" valor={diasActivos ? (v.length / diasActivos).toFixed(1) : '—'} detalle="promedio por visitador" />
        <Kpi etiqueta="Kilómetros" valor={km.toLocaleString('es-SV', { maximumFractionDigits: 1 })}
          detalle={v.length ? `${(km / v.length).toFixed(2)} km por visita` : ''} />
        <Kpi etiqueta="Con fotografía" valor={pct(v.length ? conFoto / v.length : null)} detalle={`${entero(fotos)} fotos`} />
        <Kpi etiqueta="Con promesa" valor={entero(promesas)} detalle={pct(v.length ? promesas / v.length : null)} tono="bueno" />
      </FilaKpi>

      {evolucionVisitas.length > 0 && (
        <Grafico titulo="Evolución de mora de la cohorte: visitadas vs sin visita" alto={200}
          data={(['Mejora', 'Mantiene', 'Desmejora', 'Sin registro'] as const).map((mv) => ({
            type: 'bar', orientation: 'h', name: mv, y: evolucionVisitas.map((g) => `${g.grupo} (${entero(g.cuentas)})`),
            x: evolucionVisitas.map((g) => g.pct[mv] ?? 0), marker: { color: COLOR_MOV[mv] },
            hovertemplate: `${mv}: %{x:.1%}<extra></extra>`,
          })) as unknown as Data[]}
          layout={{ barmode: 'stack', xaxis: { tickformat: '.0%', range: [0, 1] }, margin: { l: 8, r: 16, t: 16, b: 30 } } as Partial<Layout>} />
      )}
      <Tabla titulo={`Resultados por ${agrupacion.toLowerCase()}`} etiquetaFila={agrupacion}
        cabeceras={cabeceras} filas={filasGrupo} total={totalGrupo} />

      {periodo === PERIODOS[0] && diasOrden.length > 0 && (
        <div className="dc-tarjeta">
          <Titulo texto="Visitas por día y visitador" />
          <Plot data={serieDia} layout={{ height: 320, barmode: 'stack', hovermode: 'x unified', legend: { orientation: 'h', y: -0.2 },
            margin: { l: 48, r: 16, t: 16, b: 40 }, paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff' } as Partial<Layout>}
            config={{ displayModeBar: false, responsive: true }} style={{ width: '100%' }} useResizeHandler />
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <Grafico titulo="Resultados" data={barrasH(resultados, '#4B9D45')} layout={layoutBarras} alto={320} />
        <Grafico titulo="Causas de no pago" data={barrasH(causas, '#F5821F')} layout={layoutBarras} alto={320} />
        <Grafico titulo="Acciones realizadas" data={barrasH(acciones, '#4B9D45')} layout={layoutBarras} alto={320} />
      </div>

      {esAdmin && (
        <div className="dc-tarjeta">
          <Titulo texto={`Mapa de visitas del último día (${entero(ubicacionesFiltradas.length)}) · solo administradores`} />
          {centro && mapaData.length ? (
            <Plot data={mapaData} layout={{ height: 460, autosize: true, margin: { l: 0, r: 0, t: 0, b: 0 }, paper_bgcolor: '#ffffff',
              legend: { orientation: 'h' }, map: { style: 'carto-positron', center: centro, zoom: 8 } } as unknown as Partial<Layout>}
              config={{ displayModeBar: false, responsive: true }} style={{ width: '100%' }} useResizeHandler />
          ) : (
            <p style={{ fontSize: 13 }}>Ninguna visita con coordenadas válidas en este filtro.</p>
          )}
          <div className="dc-nota-tip"><Ayuda texto="Solo visitas con coordenadas dentro de El Salvador." /></div>
        </div>
      )}

      <div className="dc-tarjeta">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Titulo texto={`Detalle de visitas del último día (${entero(detalle.length)})`} />
          <button className="boton" onClick={descargarTodo}>Descargar Excel</button>
        </div>
        <div className="ventana">
          <table className="dc-tabla">
            <thead>
              <tr><th>Fecha</th><th>Crédito</th><th>Visitador</th><th>Acción</th><th>Resultado</th><th>Causa de no pago</th><th>Parentesco</th><th>Fotos</th><th>Km</th></tr>
            </thead>
            <tbody>
              {detalle.map((x, i) => (
                <tr key={i}>
                  <td>{fecha(x.fecha_visita.slice(0, 10))}</td><td>{x.credito}</td><td>{nombreDe(nombres, x.visitador)}</td><td>{x.accion}</td>
                  <td>{x.resultado}</td><td>{x.causa_no_pago}</td><td>{x.parentesco}</td><td>{entero(x.num_fotos)}</td>
                  <td>{x.kilometros === null ? '—' : entero(x.kilometros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="dc-nota-tip"><Ayuda texto="Por crédito solo se publica el último día (resultados del día); el resto del mes llega agregado, sin número de crédito." /></div>
      </div>
    </>
  )
}
