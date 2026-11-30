import { Suspense, lazy } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { configuracionCompleta } from './lib/supabase'
import { DatosProvider } from './lib/contexto'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'
import Login from './pages/Login'

// Cada página se carga al abrirla (no todas al entrar): el primer cargado es más liviano.
const Resumen = lazy(() => import('./pages/Resumen'))
const Cartera = lazy(() => import('./pages/Cartera'))
const Recuperacion = lazy(() => import('./pages/Recuperacion'))
const RollRates = lazy(() => import('./pages/RollRates'))
const CuentasGestionar = lazy(() => import('./pages/CuentasGestionar'))
const VisitasCampo = lazy(() => import('./pages/VisitasCampo'))
const GestionCobros = lazy(() => import('./pages/GestionCobros'))
const FichaCredito = lazy(() => import('./pages/FichaCredito'))
const Administracion = lazy(() => import('./pages/Administracion'))
const MetasCumplimiento = lazy(() => import('./pages/MetasCumplimiento'))
const ComisionesCampo = lazy(() => import('./pages/ComisionesCampo'))
const CoreografiasGestion = lazy(() => import('./pages/CoreografiasGestion'))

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
            <Route path="/recuperacion" element={<Recuperacion />} />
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
