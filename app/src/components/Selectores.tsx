import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Ayuda } from './Bloques'

// Widgets con el aspecto de Streamlit (multiselect y selectbox del tema de components/theme.py).
// Multiselección: chips verdes con × y lista desplegable con buscador y marca de selección.

interface Base {
  etiqueta: string
  ayuda?: string
}

// La lista se dibuja en document.body (portal): un clic dentro de ella no cuenta como clic fuera.
function useCerrarAfuera(ref: RefObject<HTMLDivElement | null>, abierto: boolean, cerrar: () => void, lista?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!abierto) return
    const fuera = (e: MouseEvent) => {
      const dentro = (ref.current?.contains(e.target as Node) ?? false) || (lista?.current?.contains(e.target as Node) ?? false)
      if (!dentro) cerrar()
    }
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && cerrar()
    document.addEventListener('mousedown', fuera)
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('mousedown', fuera)
      document.removeEventListener('keydown', tecla)
    }
  }, [abierto, ref, cerrar, lista])
}

// Posición fija de la lista bajo la caja: así no la corta el panel lateral ni ningún contenedor con desplazamiento.
function usePosicion(cajaRef: RefObject<HTMLDivElement | null>, abierto: boolean): CSSProperties {
  const [pos, setPos] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    if (!abierto) return
    const medir = () => {
      const r = cajaRef.current?.getBoundingClientRect()
      if (!r) return
      // Ancho de la caja, pero nunca menos de 220 px; si no hay espacio abajo, la lista se abre hacia arriba.
      const ancho = Math.min(Math.max(r.width, 220), window.innerWidth - r.left - 8)
      const alto = 300
      const abajo = window.innerHeight - r.bottom
      const arriba = r.top
      const hacia_arriba = abajo < alto && arriba > abajo
      const base = { position: 'fixed' as const, left: Math.max(8, r.left), width: ancho, right: 'auto', zIndex: 1000 }
      setPos(hacia_arriba
        ? { ...base, bottom: window.innerHeight - r.top + 4, top: 'auto', maxHeight: Math.min(alto, arriba - 12) }
        : { ...base, top: r.bottom + 4, bottom: 'auto', maxHeight: Math.min(alto, abajo - 12) })
    }
    medir()
    window.addEventListener('scroll', medir, true)
    window.addEventListener('resize', medir)
    return () => {
      window.removeEventListener('scroll', medir, true)
      window.removeEventListener('resize', medir)
    }
  }, [abierto, cajaRef])
  return pos
}

export function MultiSelect({ etiqueta, ayuda, opciones, valor, onChange, formato, placeholder = 'Todos' }: Base & {
  opciones: string[]
  valor: string[]
  onChange: (v: string[]) => void
  formato?: (v: string) => string
  placeholder?: string
}) {
  const [abierto, setAbierto] = useState(false)
  const [texto, setTexto] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const caja = useRef<HTMLDivElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const cerrar = () => { setAbierto(false); setTexto('') }
  useCerrarAfuera(ref, abierto, cerrar, lista)
  const pos = usePosicion(caja, abierto)
  const nombre = (v: string) => (formato ? formato(v) : v || '(sin dato)')
  const filtradas = useMemo(
    () => opciones.filter((o) => nombre(o).toLowerCase().includes(texto.toLowerCase())),
    [opciones, texto], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const alternar = (v: string) =>
    onChange(valor.includes(v) ? valor.filter((x) => x !== v) : [...valor, v])

  return (
    <div className="st-campo" ref={ref}>
      <div className="st-etiqueta">{etiqueta}{ayuda && <Ayuda texto={ayuda} />}</div>
      <div className="st-wrap">
      <div ref={caja} className={`st-caja${abierto ? ' abierta' : ''}`} onClick={() => setAbierto(true)}>
        {valor.length === 0 && !abierto && <span className="st-placeholder">{placeholder}</span>}
        {valor.map((v) => (
          <span key={v} className="st-chip">
            {nombre(v)}
            <button type="button" aria-label={`Quitar ${nombre(v)}`} onClick={(e) => { e.stopPropagation(); alternar(v) }}>×</button>
          </span>
        ))}
        <input
          className="st-entrada"
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setAbierto(true) }}
          onFocus={() => setAbierto(true)}
          placeholder={valor.length === 0 ? '' : ''}
          aria-label={etiqueta}
        />
        <span className="st-flecha">▾</span>
      </div>
      {abierto && createPortal(
        <ul ref={lista} className="st-lista" style={pos} role="listbox" aria-multiselectable="true">
          {filtradas.length === 0 && <li className="st-vacio">Sin coincidencias</li>}
          {filtradas.map((o) => {
            const sel = valor.includes(o)
            return (
              <li key={o} role="option" aria-selected={sel} className={sel ? 'sel' : undefined}
                onMouseDown={(e) => { e.preventDefault(); alternar(o) }}>
                <span className="st-check">{sel ? '✓' : ''}</span>
                {nombre(o)}
              </li>
            )
          })}
        </ul>,
        document.body,
      )}
      </div>
    </div>
  )
}

export function SelectBox<T extends string>({ etiqueta, ayuda, opciones, valor, onChange }: Base & {
  opciones: { valor: T; etiqueta: string }[]
  valor: T
  onChange: (v: T) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const caja = useRef<HTMLDivElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const cerrar = () => setAbierto(false)
  useCerrarAfuera(ref, abierto, cerrar, lista)
  const pos = usePosicion(caja, abierto)
  const actual = opciones.find((o) => o.valor === valor)?.etiqueta ?? ''
  return (
    <div className="st-campo" ref={ref}>
      <div className="st-etiqueta">{etiqueta}{ayuda && <Ayuda texto={ayuda} />}</div>
      <div className="st-wrap">
      <div ref={caja} className={`st-caja${abierto ? ' abierta' : ''}`} onClick={() => setAbierto(!abierto)} role="combobox"
        aria-expanded={abierto} tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAbierto(!abierto) } }}>
        <span className="st-valor">{actual}</span>
        <span className="st-flecha">▾</span>
      </div>
      {abierto && createPortal(
        <ul ref={lista} className="st-lista" style={pos} role="listbox">
          {opciones.map((o) => (
            <li key={o.valor} role="option" aria-selected={o.valor === valor}
              className={o.valor === valor ? 'sel' : undefined}
              onMouseDown={(e) => { e.preventDefault(); onChange(o.valor); cerrar() }}>
              {o.etiqueta}
            </li>
          ))}
        </ul>,
        document.body,
      )}
      </div>
    </div>
  )
}

// Radios horizontales (como st.radio horizontal).
export function Radios<T extends string>({ etiqueta, opciones, valor, onChange }: {
  etiqueta: string
  opciones: T[]
  valor: T
  onChange: (v: T) => void
}) {
  return (
    <div className="st-campo">
      <div className="st-etiqueta">{etiqueta}</div>
      <div className="st-radios">
        {opciones.map((o) => (
          <label key={o} className="st-radio">
            <input type="radio" checked={o === valor} onChange={() => onChange(o)} />
            <span className="punto-radio" />
            {o}
          </label>
        ))}
      </div>
    </div>
  )
}
