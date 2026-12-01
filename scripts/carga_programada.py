"""Carga programada: cartera diaria y detalle del mes en curso, y registro del estado en Supabase (tabla carga_estado).

La corre el Programador de tareas de Windows cada hora, de lunes a viernes, de 8:05 a 18:05 (ver scripts/programar_carga.ps1).
Dos tareas más: «CarteraSolicitudCarga» corre con --si-solicitada cada 5 min y atiende el botón «Cargar ahora» de la web
(migración 0053). Sin argumentos corre la carga completa (también a mano, desde este equipo).
Si un run falla, la app sigue mostrando la fecha del último run que terminó bien (clave ultima_carga_ok); el intento
fallido queda en ultimo_intento.

Requiere la variable de entorno SUPABASE_DB_URL del usuario (no se guarda en el repositorio).
Solo carga cobranza y detalle. Administración y coreografías no: administración se edita en la web, y coreografías
depende de un motor que todavía está cambiando.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import subprocess
import sys
import time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
# Python del propio repo (scripts/.venv): los scripts de carga ya no dependen del tablero Streamlit.
PYTHON_CARGA = AQUI / ".venv" / "Scripts" / "python.exe"
BLOQUEO = AQUI / ".carga_en_curso"
TIMEOUT_PASO_S = 45 * 60  # cada paso (cobranza, detalle) tiene como máximo 45 min


def _conectar():
    import psycopg  # noqa: E402

    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        raise RuntimeError("Falta la variable de entorno SUPABASE_DB_URL.")
    return psycopg.connect(url, autocommit=True)


def _registrar(clave: str, estado: str, detalle: str, ahora: dt.datetime) -> None:
    with _conectar() as con:
        con.execute(
            "insert into public.carga_estado (clave, ejecutado_en, estado, detalle) values (%s, %s, %s, %s) "
            "on conflict (clave) do update set ejecutado_en = excluded.ejecutado_en, estado = excluded.estado, "
            "detalle = excluded.detalle",
            (clave, ahora, estado, detalle[:2000]),
        )


def _estado_solicitud(con) -> str | None:
    fila = con.execute("select estado from public.carga_estado where clave = 'solicitud_carga'").fetchone()
    return fila[0] if fila else None


def _correr(script: str, *args: str) -> float:
    """Corre un paso y devuelve sus segundos. Límite por paso: un SQL Server que no responde no deja el run colgado."""
    inicio = time.monotonic()
    try:
        res = subprocess.run([str(PYTHON_CARGA), str(AQUI / script), *args], capture_output=True, text=True,
                             encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"},
                             timeout=TIMEOUT_PASO_S)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"{script} superó {TIMEOUT_PASO_S // 60} min y se cortó (posible SQL Server sin respuesta).") from exc
    if res.returncode != 0:
        raise RuntimeError(f"{script} falló:\n{res.stderr[-1500:]}")
    return time.monotonic() - inicio


def _duracion(seg: float) -> str:
    return f"{int(seg) // 60}m{int(seg) % 60:02d}s"


def _vigilar(intervalo_s: int = 15) -> int:
    """Proceso permanente: revisa la solicitud cada pocos segundos y corre la carga en cuanto la web la pide.
    Solo puede haber un vigilante: se bloquea un archivo mientras vive el proceso (Windows lo libera al terminar)."""
    import msvcrt

    candado = open(AQUI / ".vigilante.lock", "a+")
    try:
        msvcrt.locking(candado.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        print("Ya hay un vigilante corriendo; este proceso sale.", flush=True)
        return 0
    while True:
        try:
            main(["--si-solicitada"])
        except Exception as exc:  # noqa: BLE001 (un corte de red no debe matar el vigilante)
            print(f"Vigilante: {exc}", file=sys.stderr, flush=True)
        time.sleep(intervalo_s)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--si-solicitada", action="store_true",
                    help="Corre solo si la web pidió una carga (estado 'pedida' en solicitud_carga).")
    ap.add_argument("--vigilar", action="store_true",
                    help="Queda corriendo y atiende la solicitud de la web a los pocos segundos.")
    args = ap.parse_args(argv)
    if args.vigilar:
        return _vigilar()
    solicitada = args.si_solicitada
    if solicitada:
        with _conectar() as con:
            if _estado_solicitud(con) != "pedida":
                return 0  # nadie pidió carga: el watcher sale en silencio
    if BLOQUEO.exists():
        # Un run anterior sigue activo (o quedó colgado): no se lanza otro encima.
        edad = dt.datetime.now().timestamp() - BLOQUEO.stat().st_mtime
        if edad < 3 * 3600:
            print("Hay una carga en curso; se omite este run.")
            return 0
    BLOQUEO.write_text(str(os.getpid()))
    ahora = dt.datetime.now().astimezone()
    mes = ahora.strftime("%Y-%m")
    tiempos: list[str] = []  # duración de cada paso terminado, para ver dónde se va el tiempo
    paso = "inicio"
    try:
        _registrar("ultimo_intento", "en curso", f"Mes {mes}", ahora)
        if solicitada:
            _registrar("solicitud_carga", "en curso", "Atendiendo la solicitud de la web", ahora)
        for nombre, args in (
            ("cobranza", ("cargar_cobranza.py", "--mes", mes)),
            ("detalle", ("cargar_detalle_web.py", "--mes", mes)),
            ("coreografías", ("cargar_coreografias_web.py", "--mes", mes)),
        ):
            paso = nombre
            tiempos.append(f"{nombre} {_duracion(_correr(*args))}")
            print(f"Paso {tiempos[-1]}", flush=True)
        fin = dt.datetime.now().astimezone()
        total = _duracion((fin - ahora).total_seconds())
        detalle = f"Mes {mes} · total {total} · " + " · ".join(tiempos)
        _registrar("ultima_carga_ok", "ok", detalle, fin)
        _registrar("ultimo_intento", "ok", detalle, fin)
        if solicitada:
            _registrar("solicitud_carga", "atendida", f"Carga terminada {fin:%H:%M} ({total})", fin)
        print(f"Carga correcta: {fin:%Y-%m-%d %H:%M} · total {total}")
        return 0
    except Exception as exc:  # noqa: BLE001 (se registra el error y el run termina con código de fallo)
        fin = dt.datetime.now().astimezone()
        detalle_err = f"Falló en {paso} · " + " · ".join(tiempos) + f" · {exc}"
        try:
            _registrar("ultimo_intento", "error", detalle_err, fin)
            if solicitada:
                _registrar("solicitud_carga", "error", detalle_err, fin)
        except Exception:  # noqa: BLE001
            pass
        print(f"Carga fallida: {exc}", file=sys.stderr)
        return 1
    finally:
        BLOQUEO.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
