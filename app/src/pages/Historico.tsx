import { useEffect, useMemo, useState } from 'react'
import type { Data } from 'plotly.js'
import { useDatos } from '../lib/contexto'
import * as h from '../lib/historico'
import type { CierreMes, FpdDia, PagoMes, Publicacion } from '../lib/historico'
import { dinero, entero, pct, pp } from '../lib/formato'
import { FilaKpi, Grafico, Kpi, Nota, Titulo, TONOS } from '../components/Bloques'
import { Radios } from '../components/Selectores'

const CARTERAS = ['Administrativa', 'Legal'] as const
type Cartera = (typeof CARTERAS)[number]
const BUCKETS = ['0', '1', '2', '3', '4', '5', '6'] as const
const COLORES_BUCKET = ['#4B9D45', '#93BF02', '#F2C20C', '#F5821F', '#E25C52', '#B23A48', '#06255B']

const AYUDA = 'Cierres mensuales (última foto de cada mes; la foto D trae el cierre de D−1) desde los marts que publica ' +
  'la plataforma de datos cada hora. Índice 90+ = saldo con más de 90 días de mora / saldo de las activas (saldo > 0). ' +
  'Legal = tipo legal JUR. Esta página respeta el filtro de tipo de crédito; supervisor y tipo legal no aplican aquí.'

function nombreMes(m: string): string {
  const [a, mm] = m.split('-').map(Number)
  return new Date(a, mm - 1, 1).toLocaleDateString('es-SV', { month: 'short', year: '2-digit' })
}

export default function Historico() {
  const { filtros } = useDatos()
  const [cartera, setCartera] = useState<Cartera>('Administrativa')
  const [cierres, setCierres] = useState<CierreMes[] | null>(null)
  const [pagos, setPagos] = useState<PagoMes[]>([])
  const [fpd, setFpd] = useState<FpdDia[]>([])
  const [pub, setPub] = useState<Publicacion[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([h.cierresMes(), h.pagosMes(), h.fpdDia(), h.publicacion()])
      .then(([c, p, f, u]) => { setCierres(c); setPagos(p); setFpd(f); setPub(u) })
      .catch((e: Error) => setError(e.message))
  }, [])

  const filas = useMemo(() => (cierres ?? []).filter((r) => r.tipo_cartera === cartera &&
    (!filtros?.tipo_credito?.length || filtros.tipo_credito.includes(r.tipo_credito))), [cierres, cartera, filtros])

  const meses = useMemo(() => [...new Set(filas.map((r) => r.mes))].sort(), [filas])

  const serie = useMemo(() => meses.map((m) => {
    const x = filas.filter((r) => r.mes === m)
    const saldo = x.reduce((s, r) => s + r.saldo, 0)
    const s90 = x.reduce((s, r) => s + r.saldo_90, 0)
    return { mes: m, foto: x[0]?.f_reporte, saldo, saldo90: s90, cuentas: x.reduce((s, r) => s + r.cuentas, 0),
             indice: saldo ? s90 / saldo : null }
  }), [filas, meses])

  if (error) return <Nota texto={`No se pudieron leer los marts: ${error}`} tipo="error" />
  if (!cierres) return <div className="vacio">Cargando histórico…</div>
  if (serie.length === 0) return <Nota texto="Sin datos para este filtro." tipo="alerta" />

  const ult = serie[serie.length - 1]
  const ant = serie.length > 1 ? serie[serie.length - 2] : null
  const delta = ant && ult.indice !== null && ant.indice !== null ? ult.indice - ant.indice : null
  const publicado = pub.find((p) => p.mart === 'mart_cartera_cierre_mes')?.publicado_en
  const x = serie.map((s) => nombreMes(s.mes))

  const dataIndice: Data[] = [
    { type: 'bar', name: 'Saldo', x, y: serie.map((s) => s.saldo), marker: { color: '#00A4E0', opacity: 0.35 },
      yaxis: 'y2', hovertemplate: '$%{y:,.0f}<extra>Saldo</extra>' },
    { type: 'scatter', mode: 'lines+markers+text', name: 'Índice 90+', x, y: serie.map((s) => (s.indice ?? 0) * 100),
      text: serie.map((s) => `${((s.indice ?? 0) * 100).toFixed(1)}%`), textposition: 'top center',
      line: { color: '#06255B', width: 3 }, marker: { size: 8 }, hovertemplate: '%{y:.2f} %<extra>90+</extra>' },
  ]

  // JUR es cartera Legal: un solo grupo «Legal», nunca repartida en buckets (regla del tablero).
  const dataBuckets: Data[] = cartera === 'Legal'
    ? [{ type: 'bar' as const, name: 'Legal', x, y: serie.map((s) => s.saldo), marker: { color: '#06255B' },
         hovertemplate: '$%{y:,.0f}<extra>Legal</extra>' }]
    : BUCKETS.map((b, i) => ({
        type: 'bar' as const, name: `Bucket ${b}`, x,
        y: meses.map((m) => filas.filter((r) => r.mes === m && String(r.bucket) === b).reduce((s, r) => s + r.saldo, 0)),
        marker: { color: COLORES_BUCKET[i] }, hovertemplate: `$%{y:,.0f}<extra>Bucket ${b}</extra>`,
      })).filter((d) => (d.y as number[]).some((v) => v > 0))

  const pagosCartera = pagos.filter((p) => p.tipo_cartera === cartera)
  const mesesPago = [...new Set(pagosCartera.map((p) => p.mes))].sort()
  const canales = [...new Set(pagosCartera.map((p) => p.canal))].sort()
  const dataPagos: Data[] = canales.map((c) => ({
    type: 'bar' as const, name: c, x: mesesPago.map(nombreMes),
    y: mesesPago.map((m) => pagosCartera.filter((p) => p.mes === m && p.canal === c).reduce((s, p) => s + p.monto, 0)),
    hovertemplate: `$%{y:,.0f}<extra>${c}</extra>`,
  }))

  const fpdSin = fpd.filter((f) => !f.es_prorroga)
  const cosechas = [...new Set(fpdSin.map((f) => f.cosecha))].sort().slice(-6)
  const dataFpd: Data[] = cosechas.map((c) => {
    const dias = [...new Set(fpdSin.filter((f) => f.cosecha === c).map((f) => f.dia))].sort((a, b) => a - b)
    return {
      type: 'scatter' as const, mode: 'lines' as const, name: `Cosecha ${nombreMes(c)}`, x: dias,
      y: dias.map((d) => {
        const r = fpdSin.filter((f) => f.cosecha === c && f.dia === d)
        const base = r.reduce((s, f) => s + f.saldopagare, 0)
        return base ? (100 * r.reduce((s, f) => s + f.saldopagare_fpd, 0)) / base : null
      }),
      hovertemplate: 'Día %{x}: %{y:.2f} %<extra></extra>',
    }
  })

  return (
    <>
      <div className="dc-head" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Titulo texto="Histórico de cartera" ayuda={AYUDA} />
        <Radios etiqueta="Cartera" opciones={[...CARTERAS]} valor={cartera} onChange={setCartera} />
      </div>
      <FilaKpi>
        <Kpi etiqueta={`Índice 90+ · ${nombreMes(ult.mes)}`} valor={pct(ult.indice, 2)}
          detalle={delta !== null ? `${pp(delta, 2)} vs ${nombreMes(ant!.mes)}` : undefined}
          tono={delta === null ? 'neutro' : delta > 0 ? 'malo' : 'bueno'} />
        <Kpi etiqueta="Saldo al cierre" valor={dinero(ult.saldo)} detalle={`${entero(ult.cuentas)} cuentas`} />
        <Kpi etiqueta="Saldo 90+" valor={dinero(ult.saldo90)} tono="malo" />
        <Kpi etiqueta="Meses con historia" valor={entero(serie.length)}
          detalle={publicado ? `publicado ${new Date(publicado).toLocaleString('es-SV', { dateStyle: 'short', timeStyle: 'short' })}` : undefined} />
      </FilaKpi>
      <Grafico titulo="Índice 90+ por cierre de mes" data={dataIndice} alto={360}
        layout={{ yaxis: { ticksuffix: ' %', gridcolor: '#e3e6f0', zeroline: false },
                  yaxis2: { overlaying: 'y', side: 'right', showgrid: false, tickformat: '$,.2s' },
                  margin: { l: 64, r: 64, t: 36, b: 40 } }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 16 }}>
        <Grafico titulo={cartera === 'Legal' ? 'Saldo legal al cierre' : 'Saldo por bucket al cierre'} data={dataBuckets} layout={{ barmode: 'stack', yaxis: { tickformat: '$,.2s' } }} />
        <Grafico titulo="Recaudo por mes y canal" data={dataPagos} layout={{ barmode: 'stack', yaxis: { tickformat: '$,.2s' } }} />
      </div>
      <Grafico titulo="FPD por cosecha y día medido (sin prórrogas, % del saldo pagaré)" data={dataFpd}
        layout={{ xaxis: { dtick: 2, ticksuffix: '' }, yaxis: { ticksuffix: ' %' }, hovermode: 'closest' }} />
      <div style={{ color: TONOS.info, fontSize: 12 }}>
        Fuente: marts de la plataforma de datos (lago parquet → DuckDB), foto {ult.foto}.
      </div>
    </>
  )
}
