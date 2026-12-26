import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { useDatos } from '../lib/contexto'
import * as datos from '../lib/datos'
import type { ClienteDetalle, CuentaListado, GestionDetalle, PagoCredito, VisitaDetalle } from '../lib/datos'
import { dinero, entero, fecha } from '../lib/formato'
import { FilaKpi, Kpi, Nota, Plot, Titulo } from '../components/Bloques'
import * as adm from '../lib/administracion'
import type { Data, Layout } from 'plotly.js'

// Ficha de crédito (modules/ficha_credito.py), solo para las cuentas del día: las cifras del mes salen del listado
// (mart_cuentas_dia) y el detalle de gestiones y visitas es del último día (resultados por crédito solo del día).
// El historial diario de saldo y mora por crédito ya no se publica.

interface Evento {
  fecha: string
  tipo: string
  detalle: string
}

// Tipos de la línea de tiempo (modules/ficha_credito.EVENTOS).
const EVENTOS: Record<string, string> = {
  'Gestión sin contacto': '#8A8FA6', Contacto: '#4B9D45', RPC: '#06255B', Promesa: '#4B9D45', Pago: '#2E7D3C', Visita: '#F5821F',
}

function tipoGestion(g: GestionDetalle): string {
  if (g.promesa) return 'Promesa'
  if (g.rpc) return 'RPC'
  if (g.contacto) return 'Contacto'
  return 'Gestión sin contacto'
}

function eventos(g: GestionDetalle[], p: PagoCredito[], v: VisitaDetalle[], agentes: Map<string, string>): Evento[] {
  const salida: Evento[] = []
  for (const x of g) {
    let det = `${x.resultado || x.accion} · ${agentes.get(x.usuario.trim().toLowerCase()) ?? x.usuario}`
    if (x.promesa && x.monto_promesa) det += ` · promete ${dinero(x.monto_promesa, 2)}`
    if (x.promesa && x.fecha_promesa) det += ` para el ${fecha(x.fecha_promesa)}`
    salida.push({ fecha: x.fecha_actividad, tipo: tipoGestion(x), detalle: det })
  }
  for (const x of p) salida.push({ fecha: x.fecha, tipo: 'Pago', detalle: `pagó ${dinero(x.pago, 2)}${x.canal ? ` · ${x.canal}` : ''}` })
  for (const x of v) {
    const det = [x.resultado, x.causa_no_pago, x.visitador].filter((s) => s && s.trim()).join(' · ')
    salida.push({ fecha: x.fecha_visita, tipo: 'Visita', detalle: det })
  }
  return salida.sort((a, b) => b.fecha.localeCompare(a.fecha))
}

export default function FichaCredito() {
  const { fecha: corte, filtros, cargando } = useDatos()
  const { perfil } = useAuth()
  const esAdmin = perfil?.es_admin === true
  const [entrada, setEntrada] = useState('')
  const [credito, setCredito] = useState<string | null>(null)
  const [cuentas, setCuentas] = useState<CuentaListado[]>([])
  const [ficha, setFicha] = useState<Awaited<ReturnType<typeof datos.fichaCredito>> | null>(null)
  const [cliente, setCliente] = useState<ClienteDetalle | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [usuarios, setUsuarios] = useState<adm.Usuario[] | null>(null)

  useEffect(() => {
    let vigente = true
    adm.usuarios()
      .then((u) => vigente && setUsuarios(u))
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [])

  useEffect(() => {
    if (!corte || !filtros) return
    let vigente = true
    Promise.all([datos.cuentasListado(corte, 'activa', filtros), datos.cuentasListado(corte, 'cohorte', filtros)])
      .then(([a, b]) => {
        if (!vigente) return
        const vistos = new Set(a.map((c) => c.credito))
        setCuentas([...a, ...b.filter((c) => !vistos.has(c.credito))])
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [corte, filtros])

  useEffect(() => {
    if (!credito) return
    let vigente = true
    setError(null)
    datos.fichaCredito(credito)
      .then((f) => vigente && setFicha(f))
      .catch((e: Error) => vigente && setError(e.message))
    if (esAdmin) {
      datos.clientesDe([credito])
        .then((c) => vigente && setCliente(c[0] ?? null))
        .catch(() => vigente && setCliente(null))
    }
    return () => {
      vigente = false
    }
  }, [credito, esAdmin])

  const cuenta = useMemo(() => cuentas.find((c) => c.credito === credito) ?? null, [cuentas, credito])

  const buscar = () => {
    const x = entrada.trim()
    if (!x) return
    setFicha(null)
    setCliente(null)
    setCredito(x)
  }

  const ficha0 = cargando ? null : ficha
  const agentes = new Map((usuarios ?? []).map((u) => [u.usuario_norm.toLowerCase(), u.nombre_mostrado || u.usuario_norm] as const))
  const ev = ficha0 ? eventos(ficha0.gestiones, ficha0.pagos, ficha0.visitas, agentes) : []
  const nombreAgente = (u: string) => agentes.get(u.trim().toLowerCase()) ?? u

  return (
    <>
      <h1 style={{ marginBottom: 6 }}>Ficha de crédito</h1>
      <p className="dc-desc">Cuentas del día: saldo, mora y acumulados del mes del crédito, con sus gestiones y visitas del último día.</p>

      <div className="dc-tarjeta">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="st-campo" style={{ minWidth: 280 }}>
            <div className="st-etiqueta">Crédito</div>
            <input list="creditos-ficha" value={entrada} placeholder="Escribe o elige un crédito"
              onChange={(e) => setEntrada(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && buscar()} />
            <datalist id="creditos-ficha">
              {cuentas.slice(0, 5000).map((c) => <option key={c.credito} value={c.credito} />)}
            </datalist>
          </div>
          <button className="boton" onClick={buscar} disabled={!entrada.trim()}>Ver ficha</button>
        </div>
      </div>

      {error && <div className="error-pantalla">No se pudo cargar la ficha: {error}</div>}
      {!credito && <Nota texto="Elige un crédito para ver su ficha." />}
      {credito && !ficha && !error && <p className="vacio">Cargando la ficha…</p>}
      {credito && ficha && !cuenta && (
        <Nota tipo="alerta" texto={`El crédito ${credito} no está en las cuentas del día con los filtros elegidos. La ficha solo se publica para las cuentas del día.`} />
      )}

      {ficha && cuenta && (
        <>
          <Nota texto={`Crédito ${credito} · supervisor ${cuenta.supervisor || '—'} · gestor ${cuenta.gestor || '—'} · tipo ${cuenta.tipo_credito || '—'} · tipo legal ${cuenta.tipo_legal || '—'} · prioridad ${cuenta.prioridad || '—'}.`} />

          <FilaKpi>
            <Kpi etiqueta="Saldo del día 1" valor={dinero(cuenta.saldo_congelado, 2)} detalle="saldo congelado de la cohorte" />
            <Kpi etiqueta={`Saldo al ${fecha(corte ?? '')}`} valor={dinero(cuenta.saldo_dia, 2)} detalle="saldo del día" tono="info" />
            <Kpi etiqueta="Bucket inicial" valor={cuenta.origen} detalle={`hoy: ${cuenta.destino}`} />
            <Kpi etiqueta="Mora hoy" valor={cuenta.dias_mora === null ? '—' : `${entero(cuenta.dias_mora)} días`} detalle={cuenta.estado_cobranza || ''} />
            <Kpi etiqueta="Evolución" valor={cuenta.movimiento} tono={cuenta.movimiento === 'Mejora' ? 'bueno' : cuenta.movimiento === 'Desmejora' ? 'malo' : 'neutro'} />
            <Kpi etiqueta="Gestiones del mes" valor={entero(cuenta.gestiones_mes)} detalle={`${entero(cuenta.visitas_mes)} visitas · ${entero(cuenta.promesa_mes)} promesas`} />
            <Kpi etiqueta="Pagado en el mes" valor={dinero(cuenta.monto_pagado, 2)} detalle={`prometido ${dinero(cuenta.monto_prometido, 2)}`} tono={cuenta.monto_pagado ? 'bueno' : 'neutro'} />
          </FilaKpi>

          {ev.length > 0 && (
            <div className="dc-tarjeta">
              <Titulo texto="Línea de tiempo del último día" />
              <Plot data={Object.keys(EVENTOS).filter((t) => ev.some((e) => e.tipo === t)).map((t) => ({
                type: 'scatter', mode: 'markers', name: t, x: ev.filter((e) => e.tipo === t).map((e) => e.fecha),
                y: ev.filter((e) => e.tipo === t).map(() => t), text: ev.filter((e) => e.tipo === t).map((e) => e.detalle),
                hovertemplate: '%{x|%d/%m %H:%M}<br>%{text}<extra>' + t + '</extra>',
                marker: { size: 12, color: EVENTOS[t], line: { color: '#FFFFFF', width: 1.5 } },
              })) as unknown as Data[]}
                layout={{ height: 80 + 42 * Object.keys(EVENTOS).filter((t) => ev.some((e) => e.tipo === t)).length, hovermode: 'closest',
                  showlegend: false, margin: { l: 8, r: 16, t: 16, b: 30 }, yaxis: { type: 'category', automargin: true } } as unknown as Partial<Layout>}
                config={{ displayModeBar: false, responsive: true }} style={{ width: '100%' }} useResizeHandler />
            </div>
          )}

          <div className="dc-tarjeta">
            <Titulo texto={`Gestiones del último día (${entero(ficha0?.gestiones.length ?? 0)})`} />
            <div>
              <table className="dc-tabla">
                <thead><tr><th>Fecha</th><th>Agente</th><th>Acción</th><th>Resultado</th><th>Tipo</th><th>Monto prometido</th><th>Fecha de promesa</th></tr></thead>
                <tbody>
                  {(ficha0?.gestiones ?? []).map((g, i) => (
                    <tr key={i}><td>{fecha(g.fecha_actividad.slice(0, 10))}</td><td>{nombreAgente(g.usuario)}</td><td>{g.accion}</td>
                      <td>{g.resultado}</td><td>{tipoGestion(g)}</td><td>{g.promesa ? dinero(g.monto_promesa, 2) : '—'}</td>
                      <td>{g.fecha_promesa ? fecha(g.fecha_promesa) : '—'}</td></tr>
                  ))}
                </tbody>
                {(ficha0?.gestiones.length ?? 0) > 0 && (
                  <tfoot>
                    <tr className="total"><td>Total</td><td /><td /><td /><td>{entero(ficha0?.gestiones.length)} gestiones</td>
                      <td>{dinero(ficha0?.gestiones.reduce((a, g) => a + (g.promesa ? g.monto_promesa : 0), 0), 2)}</td><td /></tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          <div className="dc-tarjeta">
            <Titulo texto={`Visitas del último día (${entero(ficha0?.visitas.length ?? 0)})`} />
            <div>
              <table className="dc-tabla">
                <thead><tr><th>Fecha</th><th>Visitador</th><th>Acción</th><th>Resultado</th><th>Causa de no pago</th><th>Fotos</th><th>Km</th></tr></thead>
                <tbody>
                  {(ficha0?.visitas ?? []).map((v, i) => (
                    <tr key={i}><td>{fecha(v.fecha_visita.slice(0, 10))}</td><td>{nombreAgente(v.visitador)}</td><td>{v.accion}</td>
                      <td>{v.resultado}</td><td>{v.causa_no_pago}</td><td>{entero(v.num_fotos)}</td><td>{v.kilometros === null ? '—' : entero(v.kilometros)}</td></tr>
                  ))}
                </tbody>
                {(ficha0?.visitas.length ?? 0) > 0 && (
                  <tfoot>
                    <tr className="total"><td>Total</td><td /><td /><td /><td />
                      <td>{entero(ficha0?.visitas.reduce((a, v) => a + (v.num_fotos ?? 0), 0))}</td>
                      <td>{entero(ficha0?.visitas.reduce((a, v) => a + (v.kilometros ?? 0), 0))}</td></tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          <div className="dc-tarjeta">
            <Titulo texto={`Actividad del último día (${entero(ev.length)} eventos)`} />
            {ev.length === 0 ? <Nota tipo="info" texto="Sin gestiones ni visitas del crédito en el último día." /> : (
              <div>
                <table className="dc-tabla">
                  <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th></tr></thead>
                  <tbody>
                    {ev.map((e, i) => <tr key={i}><td>{fecha(e.fecha.slice(0, 10))}</td><td>{e.tipo}</td><td>{e.detalle}</td></tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {esAdmin && (
            <div className="dc-tarjeta">
              <Titulo texto="Datos del cliente (loantape) · solo administradores" />
              {cliente ? (
                <table className="dc-tabla">
                  <tbody>
                    {([
                      ['Nombre', cliente.nombre_deudor], ['Edad', cliente.edad], ['Género', cliente.genero],
                      ['Salario', cliente.salario === null ? null : dinero(cliente.salario)], ['Profesión', cliente.profesion],
                      ['Domicilio', cliente.ubicacion], ['Dirección de trabajo', cliente.dire_trabajo], ['Ciudad', cliente.ciudad],
                    ] as [string, string | number | null][]).map(([k, v]) => (
                      <tr key={k}><th style={{ textAlign: 'left' }}>{k}</th><td>{v ?? '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <p style={{ fontSize: 13 }}>Sin datos del cliente para este crédito.</p>}
            </div>
          )}
        </>
      )}
    </>
  )
}
