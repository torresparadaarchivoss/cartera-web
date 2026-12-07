"""Carga el detalle de gestiones y visitas del mes en Supabase (tablas gestion, visita, visita_ubicacion,
cliente_loantape y usuarios). Versión independiente del Streamlit: lee directo del DWH y no importa nada de
dashboard_cartera.

Lectura (solo lectura):
- MCCOLLECT (MCCOLLECT_CONN): cartera del mes, gestiones, catálogo de códigos, promesas del mes anterior y loantape
  (cierre anterior al día 1: dbo.loantape_his_musv en LOAN_TAPE, sin OPENQUERY).
- MASTER (MASTER_CONN): visitas de campo (HIST_VISITAS, por OPENQUERY al servidor de visitas).
Escritura: SUPABASE_DB_URL.
Opcional: VISITAS_LINKED_SERVER (por defecto SRV-MATINA, el mismo del Streamlit).

Reglas (las mismas del Streamlit, copiadas aquí):
- Marcas de gestión: fila del catálogo según el tipo de cartera del crédito ese día; RPC siempre de la fila Admin
  (services/codigos.py). Usuarios excluidos fuera; PRP (CODIGOS_PRP); SGL como promesa (CODIGOS_PROMESA_EXTRA).
- Tipo de ruta del cliente: Interna si el domicilio o el trabajo dice SAN SALVADOR o SANTA TECLA (services/loantape.py).
- Visitas: sin IDs repetidos (se queda la última por idtupla).

Uso (desde scripts/):
    python cargar_detalle_web.py --mes 2026-11 [--dry-run] [--completo]
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import os
import sys
import unicodedata

import pandas as pd

import cargar_cobranza as cc  # cartera, gestiones, catálogo, promesas previas y loantape (SQL_* y lecturas)
import carga_supabase as cd  # preparación de tablas y escritura en Supabase (no dependen del Streamlit)
import gestion_cobranza as gc  # marcas de gestión y reglas (copia verificada de services/codigos.py)

LINKED_VISITAS_DEFECTO = "SRV-MATINA"

# Catálogo completo para el detalle: además de las marcas, trae las descripciones de acción y resultado.
SQL_CODIGOS_DETALLE = """
SELECT UPPER(REPLACE(id_concatenado, ' ', ''))  AS codigo
     , LTRIM(RTRIM(tipo_cartera))                AS tipo_cartera
     , descripcion_accion, descripcion_resultado
     , ISNULL(gestionada, 0) AS gestionada, ISNULL(contacto, 0) AS contacto
     , ISNULL(rpc, 0) AS rpc, ISNULL(promesa, 0) AS promesa
FROM dbo.t_mccollect_codigos_gestiones
"""

_COLUMNAS_VISITA_REMOTA = (
    "HIST_VI_ID_VISITA, HIST_VI_CREDITO, HIST_VI_PRODUCTO, HIST_VI_VISITADOR, HIST_VI_RESULTADO, "
    "HIST_VI_CODRESULTADO, HIST_VI_FECHA_VISITA, HIST_VI_COMENTARIOS, HIST_VI_NUMFOTOS, "
    "HIST_VI_LATITUD, HIST_VI_LONGITUD, HIST_VI_ACCION, HIST_VI_CODACCION, HIST_VI_CAUSA_NP, "
    "HIST_VI_CODCAUSA_NP, HIST_VI_PARENTESCO, HIST_VI_NOMPARENTESCO, HIST_VI_KILOMETROS, IDTUPLA"
)

# Loantape: mismas columnas que database/loantape_queries.py (services/loantape.py).
LT_COLUMNAS = ["ciudad", "nombre_mod", "fecha_renov", "nombre_deudor", "edad", "genero", "salario", "ubicacion",
               "profesion", "dire_trabajo"]
LT_EXTRA = ["saldopagare", "primera_cuota", "codubidoc", "diasmora"]
RUTA_INTERNA, RUTA_FORANEA, SIN_DATO = "Ruta Interna", "Ruta Foránea", "Sin dato"
CLAVES_INTERNA = ("SAN SALVADOR", "SANTA TECLA")


@contextlib.contextmanager
def conexion_master():
    """Conexión a la base Master (visitas) que se cierra al salir del bloque."""
    import pyodbc  # noqa: E402

    cadena = os.environ.get("MASTER_CONN", "").strip()
    if not cadena:
        sys.exit("Falta la variable de entorno MASTER_CONN (cadena ODBC a la base Master, para las visitas).")
    con = pyodbc.connect(cadena, timeout=30)
    try:
        yield con
    finally:
        con.close()


# ----------------------------------------------------------------------------- gestiones
def marcar_detalle(g: pd.DataFrame, codigos: pd.DataFrame, cartera: pd.DataFrame) -> pd.DataFrame:
    """Marcas del catálogo (gestion_cobranza.marcar) más las descripciones de acción y resultado de la misma fila."""
    base = gc.marcar(g, codigos, cartera)
    if base.empty:
        return base.assign(descripcion_accion=pd.Series(dtype=str), descripcion_resultado=pd.Series(dtype=str))
    cod, tipo = gc._codigo(g), gc._tipo_dwh(g, cartera)
    cat = codigos.drop_duplicates(["codigo", "tipo_cartera"], keep="last").set_index(["codigo", "tipo_cartera"])
    otro = tipo.map({gc.ADMIN_DWH: gc.LEGAL_DWH, gc.LEGAL_DWH: gc.ADMIN_DWH})
    propio = cat.reindex(pd.MultiIndex.from_arrays([cod, tipo])).reset_index(drop=True)
    alterno = cat.reindex(pd.MultiIndex.from_arrays([cod, otro])).reset_index(drop=True)
    fila = propio.where(propio["gestionada"].notna(), alterno, axis=0)
    for c in ("descripcion_accion", "descripcion_resultado"):
        base[c] = fila[c].to_numpy()
    return base


def preparar_gestiones_detalle(g: pd.DataFrame) -> pd.DataFrame:
    """Igual que services/data_store._preparar_gestiones + cargar_detalle.preparar_gestion."""
    if g.empty:
        return pd.DataFrame(columns=cd.GESTION)
    g = gc.preparar(g)  # quita usuarios excluidos, promesa_catalogo y SGL como promesa
    codigo = g["codigo_resultado"].astype("string").str.strip().str.upper()
    g["prp"] = codigo.isin(gc.CODIGOS_PRP).fillna(False).astype(int)
    return cd.preparar_gestion(g)


def promesas_excluidas(ge: pd.DataFrame, pp: pd.DataFrame, inicio: dt.date) -> pd.DataFrame:
    """Promesas de los usuarios excluidos de gestión (mismas reglas que services/data_store._promesas_excluidas):
    del mes y del mes anterior vigentes. Van a promesa_excluida; no entran a gestion ni a los indicadores de gestión."""
    cols = ["credito", "usuario", "fecha_actividad", "fecha_promesa", "monto_promesa", "estado_promesa"]
    partes = []
    for g, solo_vigentes in ((ge, False), (pp, True)):
        if g is None or g.empty:
            continue
        x = g[g["usuario"].str.lower().isin(gc.USUARIOS_EXCLUIDOS_GESTION)].copy()
        if x.empty:
            continue
        codigo = x["codigo_resultado"].astype("string").str.strip().str.upper()
        x["promesa"] = x["promesa"].where(~codigo.isin(gc.CODIGOS_PROMESA_EXTRA).fillna(False), 1).astype(int)
        x = x[x["promesa"] == 1]
        if solo_vigentes:
            x = x[x["fecha_actividad"].dt.date < inicio]
        if x.empty:
            continue
        partes.append(pd.DataFrame({
            "credito": x["credito"].astype(str).str.strip(),
            "usuario": x["usuario"].str.lower(),
            "fecha_actividad": x["fecha_actividad"].dt.date,
            "fecha_promesa": pd.to_datetime(x["fecha_promesa"], errors="coerce").dt.date,
            "monto_promesa": pd.to_numeric(x["monto_promesa"], errors="coerce").fillna(0.0),
            "estado_promesa": (x["estado_promesa"].fillna("").astype(str).str.strip()
                               if "estado_promesa" in x else ""),
        }))
    if not partes:
        return pd.DataFrame(columns=cols)
    return pd.concat(partes, ignore_index=True)[cols]


def leer_gestiones_y_promesas(ini: dt.date, fin: dt.date, cartera: pd.DataFrame, inicio: dt.date):
    """Gestiones del mes y promesas del mes anterior vigentes (fecha de pago desde el día 1), ya preparadas."""
    gestion, prev, _excluidas = leer_gestiones_promesas_y_excluidas(ini, fin, cartera, inicio)
    return gestion, prev


def leer_gestiones_promesas_y_excluidas(ini: dt.date, fin: dt.date, cartera: pd.DataFrame, inicio: dt.date):
    """Igual que leer_gestiones_y_promesas, y además las promesas de usuarios excluidos (promesa_excluida)."""
    cat_raw = cc._leer_una_vez(SQL_CODIGOS_DETALLE)
    cat = cat_raw.assign(tipo_cartera=cat_raw["tipo_cartera"].fillna("").astype(str))
    for c in ("gestionada", "contacto", "rpc", "promesa"):
        cat[c] = pd.to_numeric(cat[c], errors="coerce").fillna(0).astype(int)

    def _crudo(raw: pd.DataFrame) -> pd.DataFrame:
        raw = raw.assign(fecha_actividad=pd.to_datetime(raw["fecha_actividad"], errors="coerce"),
                         usuario=raw["usuario"].fillna("").astype(str))
        return raw

    ge_raw = cc._leer_una_vez(cc.SQL_GESTIONES, [ini, fin])
    ge = marcar_detalle(_crudo(ge_raw), cat, cartera) if not ge_raw.empty else pd.DataFrame()
    gestion = preparar_gestiones_detalle(ge) if not ge.empty else pd.DataFrame(columns=cd.GESTION)

    ini_prev = (pd.Timestamp(ini) - pd.Timedelta(days=1)).replace(day=1).date()
    pp_raw = cc._leer_una_vez(cc.SQL_PROMESAS_PREVIAS, [ini_prev, ini, ini])
    pp = marcar_detalle(_crudo(pp_raw), cat, cartera) if not pp_raw.empty else pd.DataFrame()
    prev = preparar_gestiones_detalle(pp) if not pp.empty else pd.DataFrame(columns=cd.GESTION)
    if not prev.empty:
        prev = prev[(prev["promesa"] == 1) & (prev["fecha_actividad"].dt.date < inicio)]
    excluidas = promesas_excluidas(ge, pp, inicio)
    return gestion, prev, excluidas


# ----------------------------------------------------------------------------- visitas
def leer_visitas(ini: dt.date, fin: dt.date) -> pd.DataFrame:
    """Visitas del mes sin IDs repetidos (services/visitas: vq.extraer_visitas)."""
    a, b = ini.strftime("%Y%m%d"), fin.strftime("%Y%m%d")  # solo dígitos: seguro dentro del OPENQUERY
    linked = os.environ.get("VISITAS_LINKED_SERVER", "").strip() or LINKED_VISITAS_DEFECTO
    remota = (f"SELECT {_COLUMNAS_VISITA_REMOTA} FROM SLV.dbo.HIST_VISITAS "
              f"WHERE HIST_VI_FECHA_VISITA >= ''{a}'' AND HIST_VI_FECHA_VISITA < ''{b}''")
    sql = f"""
SELECT
      CAST(HIST_VI_ID_VISITA AS VARCHAR(100)) AS id_visita
    , LTRIM(RTRIM(HIST_VI_CREDITO))           AS credito_visita
    , HIST_VI_PRODUCTO       AS producto
    , LTRIM(RTRIM(HIST_VI_VISITADOR)) AS visitador
    , HIST_VI_RESULTADO      AS resultado
    , HIST_VI_CODRESULTADO   AS cod_resultado
    , HIST_VI_FECHA_VISITA   AS fecha_visita
    , HIST_VI_COMENTARIOS    AS comentario
    , HIST_VI_NUMFOTOS       AS num_fotos
    , HIST_VI_LATITUD        AS latitud
    , HIST_VI_LONGITUD       AS longitud
    , HIST_VI_ACCION         AS accion
    , HIST_VI_CODACCION      AS cod_accion
    , HIST_VI_CAUSA_NP       AS causa_no_pago
    , HIST_VI_CODCAUSA_NP    AS cod_causa_no_pago
    , HIST_VI_PARENTESCO     AS parentesco
    , HIST_VI_NOMPARENTESCO  AS nombre_cliente
    , HIST_VI_KILOMETROS     AS kilometros
    , IDTUPLA                AS idtupla
FROM OPENQUERY([{linked}], '{remota}')
"""
    with conexion_master() as con:
        df = pd.read_sql_query(sql, con)
    df["fecha_visita"] = pd.to_datetime(df["fecha_visita"], errors="coerce")
    df["fecha"] = df["fecha_visita"].dt.normalize()
    df["credito"] = df["credito_visita"].fillna("").str.replace("_", " ", regex=False)
    df["visitador"] = df["visitador"].fillna("").str.upper()
    for c in ("num_fotos", "latitud", "longitud", "kilometros", "idtupla"):
        df[c] = pd.to_numeric(df[c], errors="coerce")
    return (df.sort_values(["id_visita", "idtupla"]).drop_duplicates("id_visita", keep="last")
              .reset_index(drop=True))


# ----------------------------------------------------------------------------- loantape (datos del cliente)
def _normal(s: pd.Series) -> pd.Series:
    s = s.astype("string").fillna("").str.upper().str.strip()
    return s.map(lambda x: unicodedata.normalize("NFKD", x).encode("ascii", "ignore").decode())


def tipo_ruta(s: pd.Series) -> pd.Series:
    t = _normal(s)
    interna = pd.Series(False, index=s.index)
    for k in CLAVES_INTERNA:
        interna |= t.str.contains(k, regex=False)
    vacio = t.str.replace(r"[\s.,\-]", "", regex=True).eq("")
    return pd.Series(RUTA_FORANEA, index=s.index).where(~interna, RUTA_INTERNA).where(~vacio, SIN_DATO)


def leer_mora(ini: dt.date) -> pd.DataFrame:
    """Status, días de mora y saldo por crédito del último cierre de loantape anterior al día 1 (sin datos personales).
    Tabla dbo.loantape_his_musv en LOAN_TAPE (mismo servidor de MCCOLLECT, sin OPENQUERY); cierre = f_reporte."""
    vacio = pd.DataFrame(columns=["credito", "f_cierre", "status", "diasmora", "saldo"])
    with cc.conexion_origen() as con:
        cierres = pd.read_sql_query("SELECT DISTINCT f_reporte FROM LOAN_TAPE.dbo.loantape_his_musv", con)
        cierres["f_reporte"] = pd.to_datetime(cierres["f_reporte"], errors="coerce")
        cierres = cierres.dropna(subset=["f_reporte"]).sort_values("f_reporte")
        cierres = cierres[cierres["f_reporte"] < pd.Timestamp(ini)]
        if cierres.empty:
            return vacio
        f_cierre = cierres.iloc[-1]["f_reporte"]
        df = pd.read_sql_query("SELECT credito, status, diasmora, saldo FROM LOAN_TAPE.dbo.loantape_his_musv "
                               "WHERE f_reporte = ?", con, params=[f_cierre.date()])
    if df.empty:
        return vacio
    df["credito"] = df["credito"].astype(str).str.strip()
    df["status"] = pd.to_numeric(df["status"], errors="coerce")
    df["diasmora"] = pd.to_numeric(df["diasmora"], errors="coerce")
    df["saldo"] = pd.to_numeric(df["saldo"], errors="coerce").astype(float)
    df["f_cierre"] = f_cierre
    return df.drop_duplicates("credito", keep="last")[["credito", "f_cierre", "status", "diasmora", "saldo"]].reset_index(drop=True)


def leer_cliente(ini: dt.date) -> pd.DataFrame:
    """Un registro por crédito del último cierre de loantape anterior al día 1 (services/loantape.extraer_loantape).
    Tabla dbo.loantape_his_musv en LOAN_TAPE (mismo servidor de MCCOLLECT, sin OPENQUERY); cierre = f_reporte."""
    with cc.conexion_origen() as con:
        cierres = pd.read_sql_query("SELECT DISTINCT f_reporte FROM LOAN_TAPE.dbo.loantape_his_musv", con)
        cierres["f_reporte"] = pd.to_datetime(cierres["f_reporte"], errors="coerce")
        cierres = cierres.dropna(subset=["f_reporte"]).sort_values("f_reporte")
        cierres = cierres[cierres["f_reporte"] < pd.Timestamp(ini)]
        if cierres.empty:
            return pd.DataFrame(columns=cd.CLIENTE)
        f_cierre = cierres.iloc[-1]["f_reporte"]
        df = pd.read_sql_query(f"SELECT credito, {', '.join(LT_COLUMNAS + LT_EXTRA)} "
                               "FROM LOAN_TAPE.dbo.loantape_his_musv WHERE f_reporte = ?", con, params=[f_cierre.date()])
    if df.empty:
        return pd.DataFrame(columns=cd.CLIENTE)
    df["credito"] = df["credito"].astype(str).str.strip()
    for c in ("ciudad", "nombre_mod", "nombre_deudor", "genero", "ubicacion", "profesion", "dire_trabajo"):
        df[c] = df[c].astype("string").str.strip()
    df["fecha_renov"] = pd.to_datetime(df["fecha_renov"], errors="coerce")
    df["saldopagare"] = pd.to_numeric(df["saldopagare"], errors="coerce").astype(float)
    df["edad"] = pd.to_numeric(df["edad"], errors="coerce")
    df["salario"] = pd.to_numeric(df["salario"], errors="coerce").astype(float)
    df["f_cierre"] = f_cierre
    df = df.drop_duplicates("credito", keep="last").reset_index(drop=True)
    df["ruta_domicilio"] = tipo_ruta(df["ubicacion"])
    df["ruta_trabajo"] = tipo_ruta(df["dire_trabajo"])
    return cd.preparar_cliente(df)


# ----------------------------------------------------------------------------- main
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--mes", required=True, help="AAAA-MM")
    ap.add_argument("--dry-run", action="store_true", help="Lee el DWH y muestra el resumen; no escribe.")
    ap.add_argument("--completo", action="store_true", help="Reemplaza todo el mes (por defecto solo lo nuevo).")
    args = ap.parse_args()
    anio, mes = (int(x) for x in args.mes.split("-"))
    ini, fin = cc.limites_mes(anio, mes)

    print(f"Leyendo cartera de {ini} a {fin - dt.timedelta(days=1)} desde MCCOLLECT…")
    cartera = cc.leer_cartera(ini, fin)
    print(f"Cartera: {len(cartera):,} filas.")

    print("Leyendo gestiones y promesas del mes anterior…")
    gestion, prev, excluidas = leer_gestiones_promesas_y_excluidas(ini, fin, cartera, ini)
    print(f"Promesas del mes anterior: {len(prev):,} filas.")
    print(f"Promesas de usuarios excluidos (cuentan en promesado, no en gestión): {len(excluidas):,} filas.")
    print(f"Gestiones: {len(gestion):,} filas.")

    print("Leyendo visitas desde Master…")
    visitas_raw = leer_visitas(ini, fin)
    visita = cd.preparar_visita(visitas_raw)
    ubicacion = cd.preparar_ubicacion(visitas_raw)
    print(f"Visitas: {len(visita):,} filas.")
    print(f"Visitas con coordenadas válidas (acceso restringido): {len(ubicacion):,} filas.")

    print("Leyendo datos del cliente (loantape)…")
    cliente = leer_cliente(ini)
    print(f"Clientes (datos personales, acceso restringido): {len(cliente):,} filas.")

    agentes = {str(u).strip().lower() for u in gestion["usuario"].dropna() if str(u).strip()}
    visitadores = {str(u).strip().upper() for u in visitas_raw["visitador"].dropna() if str(u).strip()}
    supervisores = set(cartera["supervisor"].dropna().unique().tolist()) if not cartera.empty else set()
    print(f"Usuarios del mes: {len(agentes):,} agentes, {len(visitadores):,} visitadores, "
          f"{len(supervisores):,} supervisores.")

    if args.dry_run:
        print("Dry-run: no se escribió nada en Supabase.")
        return
    desde = None if args.completo else cd.desde_detalle(anio, mes)
    if desde is not None:
        print(f"Incremental desde {desde}.")
    cd.cargar_detalle(gestion, visita, cliente, ubicacion, (agentes, visitadores, supervisores), desde, prev, ini)
    cd.cargar_promesas_excluidas(excluidas)
    print("Leyendo status y mora del loantape (sin datos personales)…")
    mora = leer_mora(ini)
    cd.cargar_loantape_mora(mora)
    print(f"Loantape (status y mora): {len(mora):,} filas.")
    print("Detalle cargado en Supabase (gestion y visita del mes).")


if __name__ == "__main__":
    main()
