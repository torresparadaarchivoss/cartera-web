"""Respaldo del mes en un archivo SQLite local, antes de que la carga de diciembre reemplace los datos de noviembre.

Copia las tablas de Supabase (solo lectura) a un .sqlite fuera del repositorio. Por defecto NO incluye cliente_loantape
(datos personales del deudor); para incluirla hay que pasar --incluir-personales.

Uso (desde scripts/, con SUPABASE_DB_URL en el perfil del usuario):
    python respaldo_sqlite.py --salida "C:\\Users\\jctorresp\\Videos\\respaldos\\cartera_2026-11.sqlite"
"""
from __future__ import annotations

import argparse
import datetime as dt
import decimal
import os
import sqlite3
import sys
from pathlib import Path

import psycopg

TABLAS = ["cobranza_diaria", "gestion", "promesa", "promesa_dia", "pago", "visita", "visita_ubicacion",
          "usuarios", "asignaciones", "perfiles", "paises", "acceso_paises", "carga_estado", "metas_bucket",
          "metas_legal", "metas_usuario", "legal_canal", "presupuesto_fpd", "parametros_comision",
          "parametros_coreografia", "coreo_config", "coreo_episodio", "coreo_fpd", "asuetos"]
PERSONALES = ["cliente_loantape"]
LOTE = 5000


def _valor(v):
    """Tipos de Postgres a tipos de SQLite."""
    if v is None or isinstance(v, (int, float, str, bytes)):
        return v
    if isinstance(v, decimal.Decimal):
        return float(v)
    if isinstance(v, (dt.datetime, dt.date, dt.time)):
        return v.isoformat()
    return str(v)


def copiar_tabla(pg: psycopg.Connection, lite: sqlite3.Connection, tabla: str) -> int:
    with pg.cursor(name=f"c_{tabla}") as cur:  # cursor del lado del servidor: no trae la tabla entera a memoria
        cur.itersize = LOTE
        cur.execute(f"select * from public.{tabla}")
        columnas = [d.name for d in cur.description]
        lite.execute(f'drop table if exists "{tabla}"')
        definicion = ", ".join('"' + c + '"' for c in columnas)
        lite.execute('create table "' + tabla + '" (' + definicion + ')')
        marcas = ", ".join("?" for _ in columnas)
        total = 0
        for fila in cur:
            lite.execute(f'insert into "{tabla}" values ({marcas})', [_valor(v) for v in fila])
            total += 1
            if total % LOTE == 0:
                lite.commit()
    lite.commit()
    return total


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--salida", required=True, help="Ruta del .sqlite a crear (se reemplaza si existe).")
    ap.add_argument("--incluir-personales", action="store_true", help="Incluye cliente_loantape (datos personales).")
    args = ap.parse_args()

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    salida = Path(args.salida)
    if salida.exists():
        salida.unlink()
    salida.parent.mkdir(parents=True, exist_ok=True)

    tablas = TABLAS + (PERSONALES if args.incluir_personales else [])
    with psycopg.connect(url, autocommit=False) as pg, sqlite3.connect(salida) as lite:
        pg.read_only = True
        lite.execute("create table respaldo_info (clave text primary key, valor text)")
        lite.execute("insert into respaldo_info values ('creado_en', ?)", (dt.datetime.now().isoformat(timespec="seconds"),))
        with pg.cursor() as cur:
            cur.execute("select max(f_reporte)::text from public.cobranza_diaria")
            lite.execute("insert into respaldo_info values ('ultimo_corte_cartera', ?)", (cur.fetchone()[0],))
        for tabla in tablas:
            n = copiar_tabla(pg, lite, tabla)
            print(f"{tabla}: {n:,} filas")
        lite.commit()
    print(f"Respaldo listo: {salida}")
    if not args.incluir_personales:
        print("No incluye cliente_loantape (datos personales). Usa --incluir-personales si lo necesitas.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
