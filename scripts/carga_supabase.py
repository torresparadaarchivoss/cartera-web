"""Preparación y escritura en Supabase de las tablas de detalle (gestion, visita, visita_ubicacion, cliente_loantape,
usuarios) y de coreografías (coreo_episodio, coreo_fpd, coreo_config). No depende del Streamlit.

Lo usan cargar_detalle_web.py y cargar_coreografias_web.py.
"""
from __future__ import annotations

import datetime as dt
import os
import sys
import unicodedata

import pandas as pd


GESTION = ["credito", "fecha_actividad", "usuario", "accion", "resultado", "contacto", "rpc", "promesa",
           "monto_promesa", "fecha_promesa", "prp", "promesa_catalogo", "gestionada", "estado_promesa"]
CLIENTE = ["credito", "ciudad", "nombre_mod", "fecha_renov", "nombre_deudor", "edad", "genero", "salario",
           "ubicacion", "profesion", "dire_trabajo", "saldopagare", "ruta_domicilio", "ruta_trabajo", "f_cierre"]
UBICACION = ["credito", "fecha_visita", "visitador", "resultado", "latitud", "longitud"]
LAT, LON = (13.0, 14.6), (-90.3, -87.5)  # rango válido (services/visitas.py)
VISITA = ["credito", "fecha_visita", "visitador", "accion", "resultado", "causa_no_pago", "parentesco", "num_fotos",
          "kilometros", "cod_resultado"]


def preparar_gestion(g: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame({
        "credito": g["credito"].astype(str).str.strip(),
        "fecha_actividad": pd.to_datetime(g["fecha_actividad"], errors="coerce"),
        "usuario": g["usuario"].fillna("").astype(str),
        "accion": g["descripcion_accion"].fillna("").astype(str),
        "resultado": g["descripcion_resultado"].fillna("").astype(str),
        "contacto": pd.to_numeric(g["contacto"], errors="coerce").fillna(0).astype(int),
        "rpc": pd.to_numeric(g["rpc"], errors="coerce").fillna(0).astype(int),
        "promesa": pd.to_numeric(g["promesa"], errors="coerce").fillna(0).astype(int),
        "monto_promesa": pd.to_numeric(g["monto_promesa"], errors="coerce").fillna(0.0),
        "fecha_promesa": pd.to_datetime(g["fecha_promesa"], errors="coerce").dt.date,
        "prp": pd.to_numeric(g["prp"], errors="coerce").fillna(0).astype(int),
        "promesa_catalogo": pd.to_numeric(g["promesa_catalogo"], errors="coerce").fillna(0).astype(int),
        "gestionada": pd.to_numeric(g["gestionada"], errors="coerce").fillna(0).astype(int),
        "estado_promesa": g["estado_promesa"].fillna("").astype(str).str.strip() if "estado_promesa" in g else "",
    })
    return out.dropna(subset=["fecha_actividad"])[GESTION]


def preparar_visita(v: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame({
        "credito": v["credito"].astype(str).str.strip(),
        "fecha_visita": pd.to_datetime(v["fecha_visita"], errors="coerce"),
        "visitador": v["visitador"].fillna("").astype(str),
        "accion": v["accion"].fillna("").astype(str),
        "resultado": v["resultado"].fillna("").astype(str),
        "causa_no_pago": v["causa_no_pago"].fillna("").astype(str),
        "parentesco": v["parentesco"].fillna("").astype(str),
        "num_fotos": pd.to_numeric(v["num_fotos"], errors="coerce").fillna(0).astype(int),
        "kilometros": pd.to_numeric(v["kilometros"], errors="coerce"),
        "cod_resultado": v["cod_resultado"].fillna("").astype(str).str.strip() if "cod_resultado" in v else "",
    })
    return out.dropna(subset=["fecha_visita"])[VISITA]


def preparar_ubicacion(v: pd.DataFrame) -> pd.DataFrame:
    """Coordenadas válidas de cada visita (restringidas a administradores)."""
    out = pd.DataFrame({
        "credito": v["credito"].astype(str).str.strip(),
        "fecha_visita": pd.to_datetime(v["fecha_visita"], errors="coerce"),
        "visitador": v["visitador"].fillna("").astype(str),
        "resultado": v["resultado"].fillna("").astype(str),
        "latitud": pd.to_numeric(v["latitud"], errors="coerce"),
        "longitud": pd.to_numeric(v["longitud"], errors="coerce"),
    }).dropna(subset=["fecha_visita", "latitud", "longitud"])
    ok = out["latitud"].between(*LAT) & out["longitud"].between(*LON)
    return out[ok][UBICACION]


def preparar_cliente(lt: pd.DataFrame) -> pd.DataFrame:
    """Datos personales del cierre de loantape: solo para la tabla restringida cliente_loantape."""
    out = lt.assign(credito=lt["credito"].astype(str).str.strip())
    for c in ("fecha_renov", "f_cierre"):
        out[c] = pd.to_datetime(out[c], errors="coerce").dt.date
    for c in ("edad", "salario", "saldopagare"):
        out[c] = pd.to_numeric(out[c], errors="coerce")
    out["edad"] = out["edad"].astype("Int64")
    return out.drop_duplicates("credito", keep="last")[CLIENTE]


def valor_sql(v):
    """Valor de pandas/numpy listo para psycopg: nulos (None, NaN, NaT, pd.NA) → None; escalares numpy → Python."""
    if v is None or v is pd.NA or v is pd.NaT or (isinstance(v, float) and v != v):
        return None
    return v.item() if hasattr(v, "item") else v


def usuario_de_nombre(nombre) -> str:
    """Usuario institucional desde el nombre: «Celia Dolores Hidalgo Guzman» -> cdhidalgog."""
    base = unicodedata.normalize("NFD", str(nombre or "").lower())
    base = "".join(c for c in base if unicodedata.category(c) != "Mn")
    t = [x for x in base.split() if x.isalpha()]
    if len(t) < 3:
        return ""
    return "".join(x[0] for x in t[:-2]) + t[-2] + t[-1][0]


def sincronizar_usuarios(cur, agentes: set[str], visitadores: set[str], supervisores: set[str]) -> dict[str, int]:
    """Alta de usuarios nuevos del mes y rol de los agentes sin rol. Nunca cambia usuarios existentes ni roles ya definidos."""
    cur.execute("select id, tipo, usuario_norm, rol from public.usuarios")
    existentes = {(tipo, u): (id_, rol) for id_, tipo, u, rol in cur.fetchall()}
    siguiente = max([v[0] for v in existentes.values()] or [0]) + 1
    altas = {"agente": 0, "visitador": 0}
    for tipo, lista in (("agente", agentes), ("visitador", visitadores)):
        for u in sorted(lista):
            if (tipo, u) in existentes:
                continue
            rol = "visitador" if tipo == "visitador" else "agente"
            cur.execute("insert into public.usuarios (id, tipo, usuario_norm, nombre_mostrado, estado, rol) "
                        "values (%s, %s, %s, %s, 'activo', %s)", (siguiente, tipo, u, u, rol))
            existentes[(tipo, u)] = (siguiente, rol)
            siguiente += 1
            altas[tipo] += 1
    sup = {usuario_de_nombre(s) for s in supervisores} - {""}
    vis = {u.lower() for (tipo, u) in existentes if tipo == "visitador"}
    roles = 0
    for (tipo, u), (id_, rol) in list(existentes.items()):
        if tipo != "agente" or rol:
            continue
        nuevo = "visitador" if u in vis else "supervisor" if u in sup else "agente"
        cur.execute("update public.usuarios set rol = %s where id = %s", (nuevo, id_))
        roles += 1
    return {"altas_agente": altas["agente"], "altas_visitador": altas["visitador"], "roles_asignados": roles}


def desde_detalle(anio: int, mes: int) -> dt.date | None:
    """Primer día a reemplazar en modo incremental: el último día de gestiones cargado, menos uno. None = sin datos del
    mes en Supabase (carga completa)."""
    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    import psycopg  # noqa: E402  (solo al escribir)
    inicio = dt.date(anio, mes, 1)
    with psycopg.connect(url, autocommit=True) as con:
        ultimo = con.execute("select max(fecha_actividad::date) from public.gestion where fecha_actividad >= %s", (inicio,)).fetchone()[0]
    if ultimo is None:
        return None
    return max(inicio, ultimo - dt.timedelta(days=1))


def cargar_promesas_excluidas(promesas: pd.DataFrame) -> None:
    """Reemplaza promesa_excluida (promesas de usuarios excluidos de gestión, del mes y del mes anterior vigentes)."""
    import psycopg  # solo al escribir

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    cols = ["credito", "usuario", "fecha_actividad", "fecha_promesa", "monto_promesa", "estado_promesa"]
    with psycopg.connect(url, autocommit=False) as con:
        with con.cursor() as cur:
            cur.execute("delete from public.promesa_excluida")
            with cur.copy(f"copy public.promesa_excluida ({', '.join(cols)}) from stdin") as cp:
                for fila in promesas[cols].itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
        con.commit()


def cargar_loantape_mora(mora: pd.DataFrame) -> None:
    """Reemplaza loantape_mora (status, días de mora y saldo del cierre). Sin datos personales."""
    import psycopg  # solo al escribir

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    cols = ["credito", "f_cierre", "status", "diasmora", "saldo"]
    out = mora.assign(credito=mora["credito"].astype(str).str.strip(),
                      f_cierre=pd.to_datetime(mora["f_cierre"], errors="coerce").dt.date,
                      status=pd.to_numeric(mora["status"], errors="coerce").astype("Int64"),
                      diasmora=pd.to_numeric(mora["diasmora"], errors="coerce").astype("Int64"),
                      saldo=pd.to_numeric(mora["saldo"], errors="coerce")).drop_duplicates("credito", keep="last")
    with psycopg.connect(url, autocommit=False) as con:
        with con.cursor() as cur:
            cur.execute("delete from public.loantape_mora")
            with cur.copy(f"copy public.loantape_mora ({', '.join(cols)}) from stdin") as cp:
                for fila in out[cols].itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
        con.commit()


def cargar_detalle(gestion: pd.DataFrame, visita: pd.DataFrame, cliente: pd.DataFrame, ubicacion: pd.DataFrame,
                   usuarios: tuple[set[str], set[str], set[str]] | None = None, desde: dt.date | None = None,
                   prev_promesas: pd.DataFrame | None = None, inicio: dt.date | None = None) -> None:
    import psycopg  # solo al escribir

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    with psycopg.connect(url, autocommit=False) as con:
        with con.cursor() as cur:
            # Incremental: se reemplazan solo los días desde «desde»; completo: todo el mes.
            # Promesas del mes anterior vigentes: se reemplazan completas en cada carga.
            if desde is None:
                cur.execute("delete from public.gestion")
            else:
                cur.execute("delete from public.gestion where fecha_actividad::date >= %s", (desde,))
                cur.execute("delete from public.gestion where promesa = 1 and fecha_actividad::date < %s", (inicio,))
                gestion = gestion[gestion["fecha_actividad"].dt.date >= desde]
            if prev_promesas is not None and not prev_promesas.empty:
                gestion = pd.concat([gestion, prev_promesas], ignore_index=True)
            with cur.copy(f"copy public.gestion ({', '.join(GESTION)}) from stdin") as cp:
                for fila in gestion.itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
            if desde is None:
                cur.execute("delete from public.visita_ubicacion")
            else:
                cur.execute("delete from public.visita_ubicacion where fecha_visita::date >= %s", (desde,))
                ubicacion = ubicacion[ubicacion["fecha_visita"].dt.date >= desde]
            with cur.copy(f"copy public.visita_ubicacion ({', '.join(UBICACION)}) from stdin") as cp:
                for fila in ubicacion.itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
            cur.execute("delete from public.cliente_loantape")
            with cur.copy(f"copy public.cliente_loantape ({', '.join(CLIENTE)}) from stdin") as cp:
                for fila in cliente.itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
            if desde is None:
                cur.execute("delete from public.visita")
            else:
                cur.execute("delete from public.visita where fecha_visita::date >= %s", (desde,))
                visita = visita[visita["fecha_visita"].dt.date >= desde]
            with cur.copy(f"copy public.visita ({', '.join(VISITA)}) from stdin") as cp:
                for fila in visita.itertuples(index=False):
                    cp.write_row([valor_sql(v) for v in fila])
            if usuarios is not None:
                r = sincronizar_usuarios(cur, *usuarios)
                print(f"Usuarios: altas agente {r['altas_agente']}, altas visitador {r['altas_visitador']}, "
                      f"roles asignados {r['roles_asignados']}.")
        con.commit()


# ----------------------------------------------------------------------------- coreografías
# (columna, tipo): d = fecha, n = número, i = entero, b = sí/no, t = texto.
EPISODIO = [("credito", "t"), ("fecha_entrada", "d"), ("segmento", "t"), ("clase", "t"), ("gestor", "t"),
            ("supervisor", "t"), ("tipo_credito", "t"), ("tipo_legal", "t"), ("nombre_mod", "t"), ("fecha_renov", "d"),
            ("primera_cuota", "d"), ("saldopagare", "n"), ("bucket_entrada", "i"), ("saldo_entrada", "n"), ("dia1", "d"),
            ("limite_visita", "d"), ("semana", "d"), ("estado", "t"), ("coreografia", "t"), ("paso_gestion_d1", "t"),
            ("paso_acuerdo_d1", "t"), ("paso_visita", "t"), ("paso_combinado", "t"), ("paso_promesa_pago", "t"),
            ("paso_fallido", "t"), ("fecha_fallo", "d"), ("dias_desde_fallo", "i"), ("dias_sin_gestion_max", "i"),
            ("dias_promesa_pago", "i"), ("gestiones_cc", "i"), ("gestiones_campo", "i"), ("alerta_sin_gestion", "b"),
            ("recup_plazo", "i"), ("fuera_alcance", "b"), ("accion", "t")]
FPD = [("credito", "t"), ("primera_cuota", "d"), ("fecha_renov", "d"), ("saldopagare", "n"), ("nombre_mod", "t"),
       ("fecha_evaluacion", "d"), ("vence_corte", "b"), ("fpd", "b"), ("clase", "t"), ("supervisor", "t"), ("gestor", "t")]


def _celda(v, tipo: str):
    if v is None or (not isinstance(v, str) and pd.isna(v)):
        return None
    if tipo == "d":
        return pd.Timestamp(v).date()
    if tipo == "n":
        return float(v)
    if tipo == "i":
        return int(v)
    if tipo == "b":
        return bool(v)
    return str(v)


def _filas(df: pd.DataFrame, cols: list) -> list:
    if df is None or df.empty:  # p. ej. el primer día del mes: aún no hay episodios; no es un error
        return []
    return [[_celda(v, t) for v, (_, t) in zip(fila, cols)] for fila in df[[c for c, _ in cols]].itertuples(index=False)]


def cargar_coreografias(r: dict, periodo: str) -> None:
    """Reemplaza episodios, cosecha FPD y parámetros DEL PERIODO (AAAA-MM). r: {'ev', 'fpd', 'prm'}.
    Las filas de otros meses no se tocan; un mes sin episodios queda vacío y no muestra los del mes anterior."""
    import psycopg  # solo al escribir

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        sys.exit("Falta la variable de entorno SUPABASE_DB_URL.")
    ev, fpd, prm = r["ev"], r["fpd"], r["prm"]
    config = [[periodo, k, float(v)] for k, v in prm.items()]
    with psycopg.connect(url, autocommit=False) as con:
        with con.cursor() as cur:
            cur.execute("delete from public.coreo_episodio where periodo = %s", (periodo,))
            cols = ["periodo"] + [c for c, _ in EPISODIO]
            with cur.copy(f"copy public.coreo_episodio ({', '.join(cols)}) from stdin") as cp:
                for fila in _filas(ev, EPISODIO):
                    cp.write_row([periodo, *fila])
            cur.execute("delete from public.coreo_fpd where periodo = %s", (periodo,))
            cols = ["periodo"] + [c for c, _ in FPD]
            with cur.copy(f"copy public.coreo_fpd ({', '.join(cols)}) from stdin") as cp:
                for fila in _filas(fpd, FPD):
                    cp.write_row([periodo, *fila])
            cur.execute("delete from public.coreo_config where periodo = %s", (periodo,))
            with cur.copy("copy public.coreo_config (periodo, clave, valor) from stdin") as cp:
                for fila in config:
                    cp.write_row(fila)
        con.commit()
