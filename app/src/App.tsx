import { Suspense, lazy } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { configuracionCompleta } from './lib/supabase'
import { DatosProvider } from './lib/contexto'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'
import Login from './pages/Login'

// Cada página se carga al abrirla (no todas al entrar): el primer cargado es más liviano.
// Si el sitio se actualizó y el navegador tiene la versión anterior, el archivo de la página ya no existe:
// en ese caso se recarga una vez para tomar la versión nueva (sin bucle: se marca en sessionStorage).
function lazyConRecarga<T extends { default: React.ComponentType }>(cargar: () => Promise<T>) {
  return lazy(() =>
    cargar().catch((error: unknown) => {
      const clave = 'recargaPorVersion'
      if (!sessionStorage.getItem(clave)) {
        sessionStorage.setItem(clave, '1')
        window.location.reload()
        return new Promise<T>(() => undefined) // espera a la recarga
      }
      throw error
    }))
}

const Resumen = lazyConRecarga(() => import('./pages/Resumen'))
const Cartera = lazyConRecarga(() => import('./pages/Cartera'))
const Recuperacion = lazyConRecarga(() => import('./pages/Recuperacion'))
const RecaudoLegalPage = lazyConRecarga(() => import('./pages/RecaudoLegalPage'))
const RollRates = lazyConRecarga(() => import('./pages/RollRates'))
const Historico = lazyConRecarga(() => import('./pages/Historico'))
const CuentasGestionar = lazyConRecarga(() => import('./pages/CuentasGestionar'))
const VisitasCampo = lazyConRecarga(() => import('./pages/VisitasCampo'))
const GestionCobros = lazyConRecarga(() => import('./pages/GestionCobros'))
const FichaCredito = lazyConRecarga(() => import('./pages/FichaCredito'))
const Administracion = lazyConRecarga(() => import('./pages/Administracion'))
const MetasCumplimiento = lazyConRecarga(() => import('./pages/MetasCumplimiento'))
const ComisionesCampo = lazyConRecarga(() => import('./pages/ComisionesCampo'))
const CoreografiasGestion = lazyConRecarga(() => import('./pages/CoreografiasGestion'))

// Guarda: sin sesión → /login
function Protegido({ children }: { children: JSX.Element }) {
  const { cargando, session } = useAuth()
  if (cargando) return <p className="contenido">Cargando…</p>
  if (!session) return <Navigate to="/login" replace />
  return children
}

// Guarda: sin permiso de administrador → redirige
function SoloAdmin({ children }: { children: JSX.Element }) {
  const { cargando, perfil } = useAuth()
  if (cargando) return <p className="contenido">Cargando…</p>
  if (!perfil?.es_admin) return <Navigate to="/" replace />
  return children
}

export default function App() {
  if (!configuracionCompleta) {
    return (
      <div className="contenido">
        <div className="aviso">
          <strong>Falta la configuración.</strong> Copiá <code>app/.env.production.example</code> como{' '}
          <code>app/.env.production</code> y pegá la URL y la anon key de Supabase.
        </div>
      </div>
    )
  }

  return (
    <HashRouter>
      <ErrorBoundary>
        <Suspense fallback={<p className="contenido">Cargando…</p>}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            element={
              <Protegido>
                <DatosProvider>
                  <Layout />
                </DatosProvider>
              </Protegido>
            }
          >
            <Route path="/" element={<Resumen />} />
            <Route path="/cartera" element={<Cartera />} />
            <Route path="/historico" element={<Historico />} />
            <Route path="/recuperacion" element={<Recuperacion />} />
            <Route path="/recaudo-legal" element={<RecaudoLegalPage />} />
            <Route path="/rodamiento" element={<RollRates />} />
            <Route path="/roll-rates" element={<Navigate to="/rodamiento" replace />} />
            <Route path="/rodamiento-real" element={<Navigate to="/rodamiento" replace />} />
            <Route path="/cuentas-gestionar" element={<CuentasGestionar />} />
            <Route path="/visitas-campo" element={<VisitasCampo />} />
            <Route path="/gestion-cobros" element={<GestionCobros />} />
            <Route path="/ficha-credito" element={<FichaCredito />} />
            <Route path="/evolucion-mora" element={<Navigate to="/cartera" replace />} />
            <Route path="/metas" element={<MetasCumplimiento />} />
            <Route path="/comisiones" element={<ComisionesCampo />} />
            <Route path="/coreografias" element={<CoreografiasGestion />} />
            <Route
              path="/parametros"
              element={
                <SoloAdmin>
                  <Administracion />
                </SoloAdmin>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </ErrorBoundary>
    </HashRouter>
  )
}
