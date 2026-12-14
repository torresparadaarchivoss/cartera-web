"""Calcula las coreografías del mes y las guarda en Supabase (coreo_episodio, coreo_fpd, coreo_config).

Versión independiente del Streamlit: lee el DWH directo (MCCOLLECT y MASTER), usa el motor de coreografias_motor.py y los
parámetros, asuetos, presupuesto y visitadores de Supabase (coreografias_datos.py).

Datos que usa el motor:
- Cartera del mes (con próxima fecha de pago) y mora de inicio de mes (loantape).
- Mora previa: la última foto del mes anterior.
- Gestiones del mes (sin usuarios excluidos) y visitas del mes (Master).
- Pagos del mes (CHIRICO), solo crédito y fecha.
- Datos del cliente de loantape: nombre_mod, renovación, primera cuota, pagaré, ubicación y dirección de trabajo.
- Cosecha FPD de Riesgos (th_pds_diario_MOB), en MCCOLLECT.

Uso (desde scripts/, con MCCOLLECT_CONN, MASTER_CONN y SUPABASE_DB_URL):
    python cargar_coreografias_web.py --mes 2026-11 [--dry-run]
"""
from __future__ import annotations

import argparse
import datetime as dt
from types import SimpleNamespace

import pandas as pd

import cargar_cobranza as cc
import carga_supabase as cco  # escritura en Supabase (no depende del Streamlit)
import cargar_detalle_web as dw
import coreografias_datos as cdat
import coreografias_motor as co
import gestion_cobranza as gc

SQL_CARTERA_COREO = cc.SQL_CARTERA.replace(
    "FROM dbo.th_mccollect_cartera_diaria_regional C",
    ", C.DTE_PROXIMO_PAGO AS fecha_proximo_pago\nFROM dbo.th_mccollect_cartera_diaria_regional C", 1)

# Mora previa: última foto del mes anterior (services/... cartera_queries.SQL_MORA_PREVIA; parámetros en orden: desde, ini).
SQL_MORA_PREVIA = """
SELECT
      LTRIM(RTRIM(C.PR_MC_CREDITO))      AS credito
    , C.F_REPORTE                        AS f_reporte
    , C.PR_CL_DIA_MORA_HOY               AS dias_mora
    , CAST(C.PR_CL_SALDO_DOC AS FLOAT)   AS saldo
FROM dbo.th_mccollect_cartera_diaria_regional C
WHERE C.PAIS = 'el salvador'
  AND C.F_REPORTE = (SELECT MAX(X.F_REPORTE) FROM dbo.th_mccollect_cartera_diaria_regional X
                     WHERE X.PAIS = 'el salvador' AND X.F_REPORTE >= ? AND X.F_REPORTE < ?)
"""

# PD por cosecha de Riesgos (database/riesgos_queries.SQL_PD); parámetro: cosecha (último día del mes anterior).
SQL_PD = """
SELECT pd.dia                                AS dia
     , pd.f_reporte                          AS f_reporte
     , LTRIM(RTRIM(pd.credito))              AS credito
     , pd.fecha_ult_reno                     AS fecha_renov
     , pd.primera_cuota                      AS primera_cuota
     , CAST(pd.monto_pagare AS FLOAT)        AS saldopagare
     , pd.Marca_1PD                          AS marca_1pd
     , o.dco_desc_modalidad                  AS nombre_mod
FROM [INSTACREDIT].[dbo].[th_pds_diario_MOB] pd
OUTER APPLY (
    SELECT TOP 1 d.dco_desc_modalidad
    FROM [INSTACREDIT].[dbo].[th_detalle_originaciones] d
    WHERE d.dco_nit = pd.nit AND d.dco_credito = pd.credito
      AND CAST(d.dco_f_ult_reno AS DATE) = CAST(pd.fecha_ult_reno AS DATE)
) o
WHERE pd.pais = 'El Salvador' AND pd.cosecha = ? AND pd.MOB = 1
"""

# Loantape del cierre anterior al día 1 con la primera cuota (services/loantape.extraer_loantape + primera_cuota).
LT_COLUMNAS = ["ciudad", "nombre_mod", "fecha_renov", "nombre_deudor", "edad", "genero", "salario", "ubicacion",
               "profesion", "dire_trabajo", "saldopagare", "primera_cuota", "codubidoc", "diasmora"]


def leer_cartera(ini: dt.date, fin: dt.date) -> pd.DataFrame:
    with cc.conexion_origen() as con:
        df = pd.read_sql_query(SQL_CARTERA_COREO, con, params=[ini, fin])
    df["f_reporte"] = pd.to_datetime(df["f_reporte"]).dt.normalize()
    df["credito"] = df["credito"].astype(str).str.strip()
    df["saldo"] = pd.to_numeric(df["saldo"], errors="coerce").fillna(0.0)
    df["saldo_vencido"] = pd.to_numeric(df["saldo_vencido"], errors="coerce")
    df["dias_mora"] = pd.to_numeric(df["dias_mora"], errors="coerce")
    df["fecha_proximo_pago"] = pd.to_datetime(df["fecha_proximo_pago"], errors="coerce")
    for c in ("supervisor", "gestor", "tipo_credito", "tipo_legal"):
        df[c] = df[c].fillna("").astype(str)
    df["tipo_cartera"] = df["tipo_legal"].str.strip().str.upper().map(lambda t: "Legal" if t == "JUR" else "Administrativa")
    return df.drop_duplicates(["credito", "f_reporte"], keep="last").reset_index(drop=True)


def leer_mora_previa(ini: dt.date) -> pd.DataFrame:
    with cc.conexion_origen() as con:
        df = pd.read_sql_query(SQL_MORA_PREVIA, con, params=[ini - dt.timedelta(days=10), ini])
    df["credito"] = df["credito"].astype(str).str.strip()
    df["f_reporte"] = pd.to_datetime(df["f_reporte"]).dt.normalize()
    df["dias_mora"] = pd.to_numeric(df["dias_mora"], errors="coerce")
    df["saldo"] = pd.to_numeric(df["saldo"], errors="coerce").fillna(0.0)
    return df.drop_duplicates("credito", keep="last").reset_index(drop=True)


def leer_pagos(ini: dt.date, fin: dt.date) -> pd.DataFrame:
    """Pagos del mes: solo crédito y fecha (el motor no usa montos)."""
    with cc.conexion_origen() as con:
        pagos = pd.read_sql_query(cc.SQL_PAGOS, con, params=[ini, fin])
    pagos["fecha"] = pd.to_datetime(pagos["fecha"]).dt.normalize()
    pagos["credito"] = pagos["credito"].astype(str).str.strip()
    return pagos[["credito", "fecha"]]


def leer_loantape(ini: dt.date) -> pd.DataFrame:
    """Un registro por crédito del último cierre anterior al día 1."""
    with cc.conexion_origen() as con:
        # Misma fuente que cargar_detalle_web: LOAN_TAPE.dbo.loantape_his_musv (sin OPENQUERY); cierre = f_reporte.
        cierres = pd.read_sql_query("SELECT DISTINCT f_reporte FROM LOAN_TAPE.dbo.loantape_his_musv", con)
        cierres["f_reporte"] = pd.to_datetime(cierres["f_reporte"], errors="coerce")
        cierres = cierres.dropna(subset=["f_reporte"]).sort_values("f_reporte")
        cierres = cierres[cierres["f_reporte"] < pd.Timestamp(ini)]
        if cierres.empty:
            return pd.DataFrame(columns=["credito"] + LT_COLUMNAS)
        f_cierre = cierres.iloc[-1]["f_reporte"]
        df = pd.read_sql_query(f"SELECT credito, {', '.join(LT_COLUMNAS)} "
                               "FROM LOAN_TAPE.dbo.loantape_his_musv WHERE f_reporte = ?", con, params=[f_cierre.date()])
    if df.empty:
        return pd.DataFrame(columns=["credito"] + LT_COLUMNAS)
    df["credito"] = df["credito"].astype(str).str.strip()
    for c in ("nombre_mod", "ubicacion", "dire_trabajo"):
        df[c] = df[c].astype("string").str.strip()
    df["fecha_renov"] = pd.to_datetime(df["fecha_renov"], errors="coerce")
    df["primera_cuota"] = pd.to_datetime(df["primera_cuota"], errors="coerce")
    df["saldopagare"] = pd.to_numeric(df["saldopagare"], errors="coerce").astype(float)
    return df.drop_duplicates("credito", keep="last").reset_index(drop=True)


def leer_pd_cosecha(ini: dt.date) -> pd.DataFrame:
    """PD 1 de la cosecha del mes (cosecha = último día del mes anterior), todos los días (database/riesgos_queries)."""
    with cc.conexion_origen() as con:
        df = pd.read_sql_query(SQL_PD, con, params=[ini - dt.timedelta(days=1)])
    df["credito"] = df["credito"].astype(str).str.split().str.join(" ")
    for c in ("f_reporte", "fecha_renov", "primera_cuota"):
        df[c] = pd.to_datetime(df[c], errors="coerce")
    df["dia"] = pd.to_numeric(df["dia"], errors="coerce").astype("Int64")
    df["saldopagare"] = pd.to_numeric(df["saldopagare"], errors="coerce").astype(float)
    df["marca_1pd"] = pd.to_numeric(df["marca_1pd"], errors="coerce")
    df["nombre_mod"] = df["nombre_mod"].fillna("").astype(str).str.strip()
    mod = df["nombre_mod"].str.upper()
    df["restructurado"] = mod.str.contains("PRG") | mod.str.contains("DLO") | mod.str.contains("PROCATA")
    return df.drop_duplicates(["dia", "credito"], keep="last").reset_index(drop=True)


def calcular(anio: int, mes: int) -> dict:
    ini, fin = cc.limites_mes(anio, mes)
    periodo = f"{anio:04d}-{mes:02d}"
    cartera = leer_cartera(ini, fin)
    if cartera.empty:
        raise SystemExit("No hay cartera para el mes seleccionado.")
    corte = pd.Timestamp(cartera["f_reporte"].max())
    print(f"Cartera: {len(cartera):,} filas · corte {corte.date()}")

    gestion, _prev = dw.leer_gestiones_y_promesas(ini, fin, cartera, ini)
    visitas = dw.leer_visitas(ini, fin)
    pagos = leer_pagos(ini, fin)
    mora_prev = leer_mora_previa(ini)
    mora_ini = cc.leer_mora_inicial(ini)
    lt = leer_loantape(ini)
    pdr = leer_pd_cosecha(ini)
    print(f"Gestiones: {len(gestion):,} · visitas: {len(visitas):,} · pagos: {len(pagos):,} · "
          f"mora previa: {len(mora_prev):,} · cierre loantape: {len(lt):,} · PD cosecha: {len(pdr):,}")

    datos = SimpleNamespace(
        periodo=periodo, cartera=cartera, gestiones=gestion,
        visitas=visitas.assign(fecha=visitas["fecha"]) if not visitas.empty else visitas,
        pagos=pagos, mora_previa=mora_prev, mora_inicial=mora_ini, loantape=lt, pd_riesgos=pdr,
        gestor_mes=gc.ultimo_gestor(cartera), f0=cartera["f_reporte"].min(),
    )
    prm, origen = cdat.parametros(periodo)
    cal = co.Calendario(frozenset(cdat.dias_no_habiles()), bool(prm["sabado_habil"]))
    visitadores = cdat.visitadores()
    fpd = co.fpd_cosecha(datos, corte, prm)
    cosecha = set(fpd.loc[fpd["fpd"], "credito"]) if not fpd.empty else set()  # FPD = marca 1PD de Riesgos
    ep = co.episodios(datos, corte, visitadores, frozenset(cosecha))
    ev = co.evaluar(ep, corte, prm, cal, cosecha) if not ep.empty else pd.DataFrame()
    print(f"Parámetros de {origen or 'defecto'} · episodios en alcance: {len(ev):,} · cosecha FPD: {len(fpd):,} filas")
    if not ev.empty:
        for seg, g in ev.groupby("segmento"):
            cum = (g["coreografia"] == co.CUMPLE).sum()
            nc = (g["coreografia"] == co.NO_CUMPLE).sum()
            pen = (g["coreografia"] == co.PENDIENTE).sum()
            print(f"  {seg}: {len(g)} episodios · cumple {cum} · no cumple {nc} · pendiente {pen} · "
                  f"saldo entrada {g['saldo_entrada'].sum():,.2f}")
    return {"ev": ev, "fpd": fpd, "prm": prm, "corte": corte}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--mes", required=True, help="AAAA-MM")
    ap.add_argument("--dry-run", action="store_true", help="Calcula y muestra el resumen; no escribe.")
    args = ap.parse_args()
    anio, mes = (int(x) for x in args.mes.split("-"))
    r = calcular(anio, mes)
    if args.dry_run:
        print("Dry-run: no se escribió nada en Supabase.")
        return
    cco.cargar_coreografias(r, args.mes)
    print("Coreografías cargadas en Supabase (episodios, cosecha FPD y parámetros del mes).")


if __name__ == "__main__":
    main()
