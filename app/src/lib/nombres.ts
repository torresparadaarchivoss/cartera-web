import { useEffect, useState } from 'react'
import * as adm from './administracion'

// Nombres reales de los usuarios (pantalla Administración, campo nombre_mostrado). Se carga una vez por sesión y se
// comparte entre páginas; si un usuario no tiene nombre, se muestra su usuario tal como viene de MCCOLLECT.
let cache: Promise<Map<string, string>> | null = null

function cargar(): Promise<Map<string, string>> {
  if (!cache) {
    cache = adm.usuarios()
      .then((us) => new Map(us.map((u) => [u.usuario_norm.trim().toLowerCase(), u.nombre_mostrado || u.usuario_norm] as const)))
      .catch(() => {
        cache = null
        return new Map<string, string>()
      })
  }
  return cache
}

export function useNombres(): Map<string, string> {
  const [mapa, setMapa] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    let vigente = true
    cargar().then((m) => vigente && setMapa(m))
    return () => {
      vigente = false
    }
  }, [])
  return mapa
}

// Nombre para mostrar de un usuario (agente, gestor o visitador).
export function nombreDe(mapa: Map<string, string>, usuario: string | null | undefined): string {
  const u = (usuario ?? '').trim()
  if (!u) return ''
  return mapa.get(u.toLowerCase()) ?? u
}
