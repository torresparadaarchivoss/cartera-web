import { useEffect, useMemo, useState } from 'react'
import * as co from '../lib/coreografias'
import type { CosechaFpd, FilaCoreo, MetaCoreo, Vuelta } from '../lib/coreografias'
import { dinero, entero, fecha, pct } from '../lib/formato'
import { FilaKpi, Kpi, Nota, Tabla, Titulo, Ayuda } from '../components/Bloques'
import { MultiSelect, Radios, SelectBox } from '../components/Selectores'
import { descargarExcel } from '../lib/exportar'

// Coreografías de gestión (modules/coreografias.construir del Streamlit, regla vigente del commit d63d69d). Todo llega
// evaluado al corte del último día (mart_coreo_vueltas, mart_coreo_fpd, mart_coreo_meta); la página filtra y recalcula
// los % con la misma fórmula del Streamlit (services/coreografias._fila).

const DESGLOSES: Record<string, (r: Vuelta) => string> = {
  Segmento: (r) => r.segmento, Gestor: (r) => r.gestor_nombre, Supervisor: (r) => r.supervisor,
  'Semana del día 1': (r) => (r.semana ? fecha(r.semana) : ''), 'Clase de crédito': (r) => r.clase,
}
const VER = ['En mora', 'Recuperadas'] as const

const tono = (x: number | null, verde: number, amarillo: number) =>
  x === null ? 'neutro' : x >= verde ? 'bueno' : x >= amarillo ? 'alerta' : 'malo'
const vacioSiPlazo = (s: string) => (s === co.PENDIENTE ? '' : s)

export default function CoreografiasGestion() {
  const [vueltas, setVueltas] = useState<Vuelta[] | null>(null)
  const [cosecha, setCosecha] = useState<CosechaFpd[]>([])
  const [meta, setMeta] = useState<MetaCoreo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [segmentos, setSegmentos] = useState<string[]>([])
  const [estados, setEstados] = useState<string[]>([])
  const [gestores, setGestores] = useState<string[]>([])
  const [supervisores, setSupervisores] = useState<string[]>([])
  const [acciones, setAcciones] = useState<string[]>([])
  const [ver, setVer] = useState<(typeof VER)[number]>('En mora')
  const [desglose, setDesglose] = useState('Segmento')

  useEffect(() => {
    let vigente = true
    co.cargar()
      .then(({ vueltas: v, fpd, meta: m }) => {
        if (!vigente) return
        setVueltas(v)
        setCosecha(fpd)
        setMeta(m)
      })
      .catch((e: Error) => vigente && setError(e.message))
    return () => {
      vigente = false
    }
  }, [])

  const x = useMemo(() => (vueltas ?? []).filter((r) =>
    (!segmentos.length || segmentos.includes(r.segmento)) && (!estados.length || estados.includes(r.estado))
    && (!gestores.length || gestores.includes(r.gestor_nombre)) && (!supervisores.length || supervisores.includes(r.supervisor))
    && (!acciones.length || acciones.includes(r.accion))), [vueltas, segmentos, estados, gestores, supervisores, acciones])

  if (error) return <div className="error-pantalla">No se pudieron cargar las coreografías: {error}</div>
  if (!vueltas || !meta) return <p className="vacio">Cargando las coreografías…</p>

  const verde = meta.umbral_verde
  const amarillo = meta.umbral_amarillo
  const opcGestor = [...new Set(vueltas.map((r) => r.gestor_nombre).filter(Boolean))].sort()
  const opcSup = [...new Set(vueltas.map((r) => r.supervisor).filter(Boolean))].sort()

  const filtros = (
    <div className="dc-tarjeta">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <MultiSelect etiqueta="Segmento" opciones={co.SEGMENTOS} valor={segmentos} onChange={setSegmentos} placeholder="Todos los segmentos" />
        <MultiSelect etiqueta="Estado" opciones={co.ESTADOS} valor={estados} onChange={setEstados} placeholder="Todos los estados" />
        <MultiSelect etiqueta="Gestor" opciones={opcGestor} valor={gestores} onChange={setGestores} placeholder="Todos los gestores" />
        <MultiSelect etiqueta="Supervisor" opciones={opcSup} valor={supervisores} onChange={setSupervisores} placeholder="Todos" />
        <MultiSelect etiqueta="Acción" opciones={co.ORDEN_ACCION} valor={acciones} onChange={setAcciones} placeholder="Todas" />
        <Radios etiqueta="Cuentas" opciones={[...VER]} valor={ver} onChange={setVer} />
      </div>
    </div>
  )

  const encabezado = (
    <>
      <h1 style={{ marginBottom: 6 }}>Coreografía de gestión</h1>
      <p className="dc-desc">Corte del {fecha(meta.f_reporte)}: cuentas en coreografía desde el {fecha(meta.inicio)}, el
        cumplimiento del proceso, lo que se recuperó y la lista de cuentas que siguen sin pagar.</p>
      <div className="dc-nota-tip"><Ayuda texto={meta.ayuda} /></div>
    </>
  )

  const fpd = bloqueFpd(cosecha, meta, supervisores, gestores)

  if (x.length === 0) {
    return <>{encabezado}{filtros}<Nota tipo="alerta" texto="No hay cuentas en coreografía con los filtros seleccionados." />{fpd}</>
  }

  const tot = co.fila(x)
  const u = x.filter((r) => r.es_ultima === 1) // una fila por cuenta; x tiene una por vuelta
  const rc = u.filter((r) => r.recup_cierre === 1)
  const ab = u.filter((r) => r.estado !== co.RECUPERADO)
  const av = u.filter((r) => r.alerta_visita)
  const suma = (xs: Vuelta[]) => xs.reduce((a, r) => a + r.saldo_entrada, 0)
  const nCumple = x.filter((r) => r.coreografia === co.CUMPLE).length
  const nNo = x.filter((r) => r.coreografia === co.NO_CUMPLE).length
  const nPlazo = x.filter((r) => r.coreografia === co.PENDIENTE).length

  // Tabla de pasos (modules/coreografias._tabla_pasos): las cuatro columnas suman las vueltas del paso.
  const filasPasos = co.PASOS_TABLA.map(([k, etq]) => {
    const base = k === 'intensidad_estado' ? x.filter((r) => co.SEG_INTENSIDAD.includes(r.segmento)) : x
    const cu = base.filter((r) => r[k] === co.CUMPLE).length
    const nc = base.filter((r) => r[k] === co.NO_CUMPLE).length
    const pe = base.filter((r) => r[k] === co.PENDIENTE).length
    return { etiqueta: etq, valores: [cu, nc, pe, base.length - cu - nc - pe, cu + nc ? cu / (cu + nc) : null] }
  })

  // Cuentas (modules/coreografias._tabla_episodios): por atender o recuperadas; urgentes primero y luego por saldo.
  const rango = new Map(co.ORDEN_ACCION.map((a, i) => [a, i]))
  const vista = u.filter((r) => (ver === 'Recuperadas' ? r.estado === co.RECUPERADO : r.estado !== co.RECUPERADO))
    .sort((a, b) => (rango.get(a.accion) ?? 9) - (rango.get(b.accion) ?? 9) || Number(b.alerta_visita) - Number(a.alerta_visita)
      || b.saldo_entrada - a.saldo_entrada)
  const estadoPromesa = (r: Vuelta) => (!r.ult_promesa ? 'Sin promesa' : r.estado_promesa_ult || 'Sin dato')

  const filaExcel = (r: Vuelta) => ({
    Acción: r.accion, Alerta: r.alerta, Crédito: r.credito, Segmento: r.segmento, Vuelta: r.vuelta,
    'Saldo de entrada': r.saldo_entrada, 'Bucket inicial': r.bucket_inicio, 'Bucket actual': r.bucket_actual,
    'Días de mora hoy': r.dias_mora_hoy, 'Bucket máximo del mes': r.bucket_max_mes, 'Estado actual': r.estado,
    'Entrada en mora': r.fecha_entrada, 'Día 1': r.dia1, 'Límite visita': r.limite_visita, Coreografía: r.coreografia,
    'Paso fallido': r.paso_fallido, 'Días desde el fallo': r.dias_desde_fallo, 'Días sin gestión (máx.)': r.dias_sin_gestion_max,
    'Gestión CC día 1': vacioSiPlazo(r.paso_gestion_d1), 'Gestiones por día hábil (FPD y PD, mín. 2)': r.intensidad_fpd,
    'Acuerdo día 1': vacioSiPlazo(r.paso_acuerdo_d1), 'Visita a tiempo': vacioSiPlazo(r.paso_visita),
    'Última promesa (fecha de pago)': r.ult_promesa, 'Vence promesa': r.vence_promesa, 'Promesa (por mejora)': r.estatus_promesa,
    'Estado de la promesa (MCCOLLECT)': estadoPromesa(r), 'Falta para decidir': r.paso_a_realizar,
    'Último pago (fecha)': r.ult_pago_fecha, 'Monto último pago': r.ult_pago_monto, 'Canal último pago': r.ult_pago_canal,
    'Condonación (fecha)': r.condonacion_fecha, 'Monto condonado': r.condonacion_monto, 'Última gestión': r.ult_gestion,
    'Última visita': r.ult_visita, 'Gestor asignado': r.gestor_nombre, Supervisor: r.supervisor,
  })
  const descargar = () => descargarExcel(`coreografias_${meta.f_reporte}.xlsx`, [
    { nombre: 'Cuentas', filas: vista.map(filaExcel) },
    { nombre: 'Vueltas', filas: [...x].sort((a, b) => a.credito.localeCompare(b.credito) || a.vuelta - b.vuelta).map((r) => ({
      Crédito: r.credito, Segmento: r.segmento, Vuelta: r.vuelta, 'Vueltas del mes': r.vueltas, Empieza: r.fecha_entrada,
      'Día 1': r.dia1, 'Límite visita': r.limite_visita, 'Gestión CC día 1': r.paso_gestion_d1, 'Visita a tiempo': r.paso_visita,
      Coreografía: r.coreografia, 'Paso fallido': r.paso_fallido, Estado: r.estado, 'Gestor asignado': r.gestor_nombre,
      Supervisor: r.supervisor })) },
  ])

  // Desglose (modules/coreografias._desglose): Total recalculado, no suma de filas.
  const valoresFila = (f: FilaCoreo) => [f.episodios, f.vueltas, f.abiertos, f.recuperados, f.saldo,
    ...co.PASOS.map(([, etq]) => f.pct[etq]), f.pendientes, f.alertasSinGestion, f.alertasVisita, f.pctRecuperados, f.efectividad]
  const ent = (v: number | null) => entero(v ?? 0)
  const por = (v: number | null) => pct(v)
  const cabDesglose = [
    { etiqueta: 'Episodios', formato: ent }, { etiqueta: 'Vueltas', formato: ent }, { etiqueta: 'Abiertos', formato: ent },
    { etiqueta: 'Recuperados', formato: ent }, { etiqueta: 'Saldo de entrada', formato: (v: number | null) => dinero(v) },
    ...co.PASOS.map(([, etq]) => ({ etiqueta: etq, formato: por })),
    { etiqueta: 'Pendientes', formato: ent }, { etiqueta: 'Alertas sin gestión', formato: ent },
    { etiqueta: 'Alertas de visita', formato: ent }, { etiqueta: '% recuperados', formato: por },
    { etiqueta: 'Efectividad total', formato: por },
  ]
  const grupos = co.agrupar(x, DESGLOSES[desglose])
    .sort((a, b) => (desglose === 'Segmento' ? co.SEGMENTOS.indexOf(a[0]) - co.SEGMENTOS.indexOf(b[0]) : a[0].localeCompare(b[0])))

  return (
    <>
      {encabezado}
      {filtros}
      <Nota texto={`De ${entero(u.length)} cuentas en coreografía, ${entero(av.length)} incumplieron y no tienen visita: van primero en la lista. El proceso se cumplió en ${pct(tot.pct['% coreografía'])} de ${entero(x.length)} vueltas y siguen sin pagar ${entero(ab.length)} cuentas.`} />
      <FilaKpi>
        <Kpi etiqueta="Cuentas en coreografía" valor={entero(u.length)} detalle={`saldo ${dinero(suma(u))} · desde el ${fecha(meta.inicio)}`} tono="info" />
        <Kpi etiqueta="Cumplió el proceso" valor={pct(tot.pct['% coreografía'])}
          detalle={`de ${entero(x.length)} vueltas: ${entero(nCumple)} cumplen · ${entero(nNo)} no · ${entero(nPlazo)} en plazo`}
          tono={tono(tot.pct['% coreografía'], verde, amarillo)} />
        <Kpi etiqueta="Alertas de visita" valor={entero(av.length)} detalle={`saldo ${dinero(suma(av))} · incumplió y sin visita`} tono="malo" />
        <Kpi etiqueta="Recuperadas antes del cierre" valor={entero(rc.length)} detalle={`saldo ${dinero(suma(rc))}`} tono="bueno" />
        <Kpi etiqueta="Siguen sin pagar" valor={entero(ab.length)} detalle={`saldo ${dinero(suma(ab))} · lista de atención`} tono="malo" />
      </FilaKpi>

      <Tabla titulo={`Cumplimiento de la coreografía · ${entero(x.length)} vueltas`} etiquetaFila="Paso"
        ayuda="Cumple y No cumple: resultado del paso. En plazo: el paso todavía no vence. No aplica: el paso no se exigía (la cuenta se puso al día antes del plazo, tenía acuerdo o promesa activa, o no requería visita). % cumple = Cumple ÷ (Cumple + No cumple). La intensidad cuenta solo FPD y PD 2 a 4."
        cabeceras={[{ etiqueta: 'Cumple', formato: ent }, { etiqueta: 'No cumple', formato: ent }, { etiqueta: 'En plazo', formato: ent },
          { etiqueta: 'No aplica', formato: ent }, { etiqueta: '% cumple', formato: por }]}
        filas={filasPasos} />

      <div className="dc-tarjeta">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Titulo texto={`Cuentas en coreografía (${entero(vista.length)})`} />
          <button className="boton" onClick={descargar}>Descargar Excel</button>
        </div>
        <div className="ventana" style={{ maxHeight: 460 }}>
          <table className="dc-tabla">
            <thead>
              <tr><th>Acción</th><th>Alerta</th><th>Crédito</th><th>Segmento</th><th>Vuelta</th><th>Saldo de entrada</th>
                <th>Bucket inicial</th><th>Bucket actual</th><th>Días de mora hoy</th><th>Estado</th><th>Día 1</th>
                <th>Límite visita</th><th>Coreografía</th><th>Gestión CC día 1</th><th>Visita a tiempo</th>
                <th>Última promesa</th><th>Promesa (por mejora)</th><th>Falta para decidir</th><th>Gestor</th><th>Supervisor</th></tr>
            </thead>
            <tbody>
              {vista.map((r) => (
                <tr key={`${r.credito}-${r.vuelta}`}>
                  <td>{r.accion}</td><td>{r.alerta}</td><td>{r.credito}</td><td>{r.segmento}</td><td>{r.vuelta}</td>
                  <td>{dinero(r.saldo_entrada)}</td><td>{r.bucket_inicio}</td><td>{r.bucket_actual}</td>
                  <td>{r.dias_mora_hoy ?? '—'}</td><td>{r.estado}</td><td>{r.dia1 ? fecha(r.dia1) : ''}</td>
                  <td>{r.limite_visita ? fecha(r.limite_visita) : ''}</td><td>{r.coreografia}</td>
                  <td>{vacioSiPlazo(r.paso_gestion_d1)}</td><td>{vacioSiPlazo(r.paso_visita)}</td>
                  <td>{r.ult_promesa ? fecha(r.ult_promesa) : ''}</td><td>{r.estatus_promesa}</td><td>{r.paso_a_realizar}</td>
                  <td>{r.gestor_nombre}</td><td>{r.supervisor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="dc-nota-tip"><Ayuda texto="Visitar: incumplió la coreografía y no tiene visita, o hoy vence su límite. Llamar: incumplió y ya se visitó, lleva días sin gestión o empieza de nuevo por una promesa incumplida. Seguimiento: con promesa vigente o dentro de plazo. Recuperada: la cuenta ya no está en mora. Vuelta: 1 + las veces que incumplió una promesa en el mes. Un paso vacío todavía no llega su plazo." /></div>
      </div>

      <Titulo texto="Análisis detallado" />
      <div style={{ maxWidth: 320 }}>
        <SelectBox etiqueta="Desglose" opciones={Object.keys(DESGLOSES).map((k) => ({ valor: k, etiqueta: k }))} valor={desglose} onChange={setDesglose} />
      </div>
      <Tabla titulo={`Cumplimiento por ${desglose.toLowerCase()}`} etiquetaFila={desglose} cabeceras={cabDesglose}
        ayuda="Episodios = cuentas; los % de cumplimiento usan todas las vueltas. Total recalculado (no es la suma de las filas)."
        filas={grupos.map(([k, f]) => ({ etiqueta: k, valores: valoresFila(f) }))}
        total={{ etiqueta: 'Total', valores: valoresFila(tot) }} />
      <Nota texto={`${entero(meta.fuera)} entradas en mora quedan fuera de alcance (Asalariado/No Asalariado sin FPD, JUR o bucket mayor al del segmento). Parámetros de ${meta.origen} (Administración → Coreografías del Streamlit).`} />
      {fpd}
    </>
  )
}

// FPD de la cosecha (modules/coreografias._fpd) y «vencen hoy» (_vencen_hoy), con los filtros de supervisor y gestor.
function bloqueFpd(cosecha: CosechaFpd[], meta: MetaCoreo, supervisores: string[], gestores: string[]) {
  const det = cosecha.filter((r) => (!supervisores.length || supervisores.includes(r.supervisor))
    && (!gestores.length || gestores.includes(r.gestor_nombre)))
  const mes = meta.inicio.slice(0, 7)
  const titulo = <Titulo texto={`FPD · cosecha ${mes.slice(5, 7)}/${mes.slice(0, 4)}`}
    ayuda="El 1PD de Riesgos tal cual: cuentas renovadas el mes anterior con primera cuota en este mes, sin restructurados (PRG, DLO, PROCATA). Se mide al día anterior a la fecha de seguimiento. Tasa FPD = pagaré de las FPD ÷ pagaré de las que ciclaron. Cumplimiento = presupuesto ÷ tasa real (meta 100 %, tope 200 %)." />
  if (!det.length) return <>{titulo}<Nota tipo="alerta" texto="Riesgos todavía no tiene cuentas de la cosecha que hayan ciclado a esta fecha." /></>
  const pres = meta.presupuesto_fpd
  const t = co.resumenFpd(det, pres)
  const dia = det[0].fecha_evaluacion ? fecha(det[0].fecha_evaluacion) : ''
  const clases = [...new Set(det.map((r) => r.clase))].sort()
  const valores = (r: ReturnType<typeof co.resumenFpd>) => [r.cuentas, r.pagare, r.vencen, r.fpd, r.pagareFpd, r.tasa, r.presupuesto, r.cumplimiento]
  const vencen = det.filter((r) => r.vence_hoy)
  const descargar = () => descargarExcel(`fpd_${mes}.xlsx`, [{ nombre: 'Cosecha FPD', filas: det.map((r) => ({
    Crédito: r.credito, Clase: r.clase, Supervisor: r.supervisor, 'Gestor asignado': r.gestor_nombre, Modalidad: r.nombre_mod,
    'Fecha de renovación': r.fecha_renov, 'Primera cuota': r.primera_cuota, 'Día medido': r.fecha_evaluacion,
    'Venció el día medido': r.vence_corte ? 'Sí' : 'No', FPD: r.fpd ? 'Sí' : 'No', 'Monto pagaré': r.saldopagare })) }])
  return (
    <>
      {titulo}
      <FilaKpi>
        <Kpi etiqueta="Cuentas que ciclaron" valor={entero(t.cuentas)} detalle={`pagaré ${dinero(t.pagare)} · ${entero(t.vencen)} vencieron el ${dia}`} tono="info" />
        <Kpi etiqueta="Cuentas FPD" valor={entero(t.fpd)} detalle={`${dinero(t.pagareFpd)} · medido al ${dia}`} tono="malo" />
        <Kpi etiqueta="Tasa FPD (pagaré)" valor={pct(t.tasa, 2)} detalle={pres !== null ? `presupuesto ${pct(pres, 2)}` : 'sin presupuesto cargado'} tono="alerta" />
        <Kpi etiqueta="Cumplimiento" valor={pres !== null ? pct(t.cumplimiento, 2) : '—'} detalle="meta 100 %"
          tono={pres !== null ? tono(t.cumplimiento, 1, 0.9) : 'neutro'} />
      </FilaKpi>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="boton" onClick={descargar}>Descargar cosecha FPD (Excel)</button></div>
      <Tabla titulo="FPD por clase de crédito" etiquetaFila="Clase de crédito"
        cabeceras={[{ etiqueta: 'Cuentas', formato: (v) => entero(v ?? 0) }, { etiqueta: 'Saldo pagaré', formato: (v) => dinero(v) },
          { etiqueta: 'Vencen el día medido', formato: (v) => entero(v ?? 0) }, { etiqueta: 'Cuentas FPD', formato: (v) => entero(v ?? 0) },
          { etiqueta: 'Pagaré FPD', formato: (v) => dinero(v) }, { etiqueta: 'Tasa FPD (pagaré)', formato: (v) => pct(v, 2) },
          { etiqueta: 'Presupuesto', formato: (v) => pct(v, 2) }, { etiqueta: 'Cumplimiento', formato: (v) => pct(v, 2) }]}
        filas={clases.map((c) => ({ etiqueta: c, valores: valores(co.resumenFpd(det.filter((r) => r.clase === c), pres)) }))}
        total={{ etiqueta: 'Total', valores: valores(t) }} />
      {vencen.length > 0 && (
        <div className="dc-tarjeta">
          <Titulo texto={`Vencen hoy (${entero(vencen.length)}) · FPD de Riesgos, aún no en coreografía`} />
          <table className="dc-tabla">
            <thead><tr><th>Crédito</th><th>Fecha renovación</th><th>Primera cuota</th><th>Días de mora</th><th>Clase</th><th>Gestor</th><th>Supervisor</th></tr></thead>
            <tbody>
              {vencen.map((r) => (
                <tr key={r.credito}><td>{r.credito}</td><td>{r.fecha_renov}</td><td>{r.primera_cuota}</td><td>{r.dias_mora ?? '—'}</td>
                  <td>{r.clase}</td><td>{r.gestor_nombre}</td><td>{r.supervisor}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
