import { useEffect, useMemo } from 'react'
import { useDatos } from '../lib/contexto'
import { factorProrrateo } from '../lib/prorrateo'
import RecaudoLegal from '../components/RecaudoLegal'

// Recaudo legal (modules/recaudo_legal.py en Streamlit): cartera JUR por canal y agente. No usa los filtros globales.
export default function RecaudoLegalPage() {
  const { fecha: corte, fechaBase, cargando } = useDatos()
  const factor = useMemo(() => (fechaBase && corte ? factorProrrateo(fechaBase, corte) : 1), [fechaBase, corte])
  useEffect(() => { document.title = 'Recaudo legal' }, [])
  if (cargando) return <p className="vacio">Cargando…</p>
  if (!corte || !fechaBase) return <p className="vacio">Cargando el mes…</p>
  return (
    <>
      <h1 style={{ marginBottom: 6 }}>Recaudo legal</h1>
      <RecaudoLegal corte={corte} fechaBase={fechaBase} factor={factor} />
    </>
  )
}
