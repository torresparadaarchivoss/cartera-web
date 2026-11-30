import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useDatos } from '../lib/contexto'
import * as datos from '../lib/datos'
import { fecha } from '../lib/formato'
import { MultiSelect, SelectBox } from './Selectores'

// Mismas páginas que el Streamlit (app.py). Las que aún no están portadas se ven deshabilitadas.
const PAGINAS: { ruta?: string; etiqueta: string }[] = [
  { ruta: '/', etiqueta: 'Resumen gerencial' },
  { ruta: '/cartera', etiqueta: 'Cartera' },
  { ruta: '/rodamiento', etiqueta: 'Rodamiento' },
  { ruta: '/gestion-cobros', etiqueta: 'Gestión de cobros' },
  { ruta: '/coreografias', etiqueta: 'Coreografías de gestión' },
  { ruta: '/recuperacion', etiqueta: 'Recaudo' },
  { ruta: '/visitas-campo', etiqueta: 'Visitas de campo' },
  { ruta: '/comisiones', etiqueta: 'Comisiones de campo' },
  { ruta: '/cuentas-gestionar', etiqueta: 'Cuentas a gestionar' },
  { ruta: '/ficha-credito', etiqueta: 'Ficha de crédito' },
  { ruta: '/metas', etiqueta: 'Metas y cumplimiento' },
  { ruta: '/parametros', etiqueta: 'Administración' },
]


export default function Layout() {
  const { perfil, cerrarSesion } = useAuth()
  const { fechas, fecha: fechaSel, setFecha, opciones, filtros, setFiltros, cargando, error } = useDatos()
  const ubicacion = useLocation()
  const [oculto, setOculto] = useState(() => localStorage.getItem('menuOculto') === '1')
  const [ultima, setUltima] = useState<string | null>(null)
  useEffect(() => {
    let vigente = true
    datos.ultimaCarga()
      .then((u) => vigente && setUltima(u))
      .catch((e: Error) => {
        console.error('No se pudo leer la última carga:', e.message)
        if (vigente) setUltima(null)
      })
    return () => {
      vigente = false
    }
  }, [])
  // La preferencia del menú se guarda fuera del cambio de estado (sin efectos secundarios en el setState).
  useEffect(() => {
    try {
      localStorage.setItem('menuOculto', oculto ? '1' : '0')
    } catch {
      // Sin almacenamiento disponible, el menú igual funciona; solo no recuerda la preferencia.
    }
  }, [oculto])
  const alternar = () => setOculto((v) => !v)

  return (
    <>
      <header className="barra-sup">
        <button className="boton-menu" onClick={alternar} title={oculto ? 'Mostrar el menú' : 'Ocultar el menú'}>
          ☰
        </button>
        <img src={`${import.meta.env.BASE_URL}brand/logo_oscuro.png`} alt="Instacredit" />
        <span className="usuario">{perfil?.nombre ?? ''}</span>
        {ultima && (
          <span className="usuario" title="Última carga que terminó bien">
            Última actualización: {new Date(ultima).toLocaleString('es-SV', { dateStyle: 'short', timeStyle: 'short' })}
          </span>
        )}
        <span className="sep" />
        <button className="boton" onClick={() => void cerrarSesion()}>Salir</button>
      </header>
      <div className={`con-lateral${oculto ? ' oculto' : ''}`}>
        <aside className="lateral">
          <div className="marca">Cartera y cobranza · El Salvador</div>
          <nav className="menu">
            {PAGINAS.map((p) => {
              const activa = p.ruta !== undefined && ubicacion.pathname === p.ruta
              const cuerpo = (
                <>
                  <span className={`punto${activa ? ' on' : ''}`} />
                  {p.etiqueta}
                </>
              )
              return p.ruta === undefined ? (
                <span key={p.etiqueta} className="radio pendiente" title="Pendiente de portar">{cuerpo}</span>
              ) : (
                <Link key={p.etiqueta} to={p.ruta} className={`radio${activa ? ' activo' : ''}`}>{cuerpo}</Link>
              )
            })}
          </nav>
          <hr style={{ width: '100%', border: 0, borderTop: '1px solid var(--linea)' }} />
          {cargando && <div className="vacio">Cargando fechas…</div>}
          {error && <div className="error-pantalla">{error}</div>}
          {fechas.length > 0 && (
            <SelectBox etiqueta="Fecha de seguimiento" opciones={[...fechas].reverse().map((f) => ({ valor: f, etiqueta: fecha(f) }))}
              valor={fechaSel ?? ''} onChange={setFecha} />
          )}
          {opciones && filtros && (
            <>
              <MultiSelect etiqueta="Supervisor" opciones={opciones.supervisor} valor={filtros.supervisor}
                onChange={(v) => setFiltros({ ...filtros, supervisor: v })} />
              <MultiSelect etiqueta="Tipo de crédito" opciones={opciones.tipo_credito} valor={filtros.tipo_credito}
                onChange={(v) => setFiltros({ ...filtros, tipo_credito: v })} />
              <MultiSelect etiqueta="Tipo legal" opciones={opciones.tipo_legal} valor={filtros.tipo_legal}
                onChange={(v) => setFiltros({ ...filtros, tipo_legal: v })} />
              <div className="marca">Un filtro vacío incluye todos los valores. Tipo legal excluye JUR por defecto.</div>
            </>
          )}
          {fechas.length > 0 && (
            <div className="marca">
              Fechas disponibles: {fecha(fechas[0])} al {fecha(fechas[fechas.length - 1])}.
            </div>
          )}
        </aside>
        <main className="contenido">
          <Outlet />
        </main>
      </div>
    </>
  )
}
