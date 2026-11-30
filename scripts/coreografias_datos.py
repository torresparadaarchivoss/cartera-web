"""Parámetros, asuetos, presupuesto FPD y visitadores de las coreografías, leídos de Supabase (no del sqlite del Streamlit).

Reglas (copiadas de database_admin/coreografia_repository.py y users_repository.py del Streamlit):
- Parámetros: los del mes o los del último mes anterior registrado (heredan); los que falten, con DEFECTOS.
- Asuetos: fechas no hábiles (feriados y los que agregue Administración).
- Presupuesto FPD: tasa máxima por cosecha (mes de la primera cuota), en fracción.
- Visitadores: agentes con rol visitador en la tabla usuarios.
"""
from __future__ import annotations

import os
import sys
from datetime import date

import pandas as pd

# Valores por defecto de la especificación de coreografías. Fechas en días; umbrales en fracción.
DEFECTOS = {
    "dias_max_promesa": 5.0,
    "dias_salida_campo_prorroga": 1.0,
    "dias_visita_pyme": 2.0,
    "dias_visita_fpd": 2.0,
    "dias_fpd_desde_renovacion": 60.0,
    "dias_gracia_fpd": 0.0,
    "bucket_max_pyme": 2.0,
    "bucket_max_prorroga": 1.0,
    "sabado_habil": 1.0,
    "incluir_jur": 0.0,
    "dias_alerta_sin_gestion": 3.0,
    "umbral_verde": 0.90,
    "umbral_amarillo": 0.70,
}


def _conexion():
    import psycopg  # noqa: E402

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    return psycopg.connect(url)


def parametros(periodo: str) -> tuple[dict[str, float], str | None]:
    """({clave: valor}, periodo de origen | None). Mismo criterio que el Streamlit: el último periodo <= periodo."""
    with _conexion() as con:
        origen = con.execute("select max(periodo) from public.parametros_coreografia where periodo <= %s",
                             (periodo,)).fetchone()[0]
        filas = con.execute("select clave, valor from public.parametros_coreografia where periodo = %s",
                            (origen,)).fetchall() if origen else []
    return {**DEFECTOS, **{c: float(v) for c, v in filas if c in DEFECTOS}}, origen


def asuetos() -> pd.DataFrame:
    """Fechas no hábiles (fecha, descripcion)."""
    with _conexion() as con:
        filas = con.execute("select fecha, descripcion from public.asuetos order by fecha").fetchall()
    df = pd.DataFrame(filas, columns=["fecha", "descripcion"])
    df["fecha"] = pd.to_datetime(df["fecha"], errors="coerce")
    return df


def dias_no_habiles() -> set[date]:
    return {f.date() for f in asuetos()["fecha"].dropna()}


def presupuesto_fpd() -> pd.DataFrame:
    """mes (AAAA-MM), valor (tasa máxima FPD sobre saldo pagaré, en fracción), del más reciente al más antiguo."""
    with _conexion() as con:
        filas = con.execute("select mes, valor from public.presupuesto_fpd order by mes desc").fetchall()
    return pd.DataFrame(filas, columns=["mes", "valor"])


def visitadores() -> frozenset[str]:
    """Usuarios (en minúscula) con rol visitador."""
    with _conexion() as con:
        filas = con.execute("select usuario_norm from public.usuarios where tipo = 'agente' and rol = 'visitador'").fetchall()
    return frozenset(str(u).strip().lower() for (u,) in filas)
