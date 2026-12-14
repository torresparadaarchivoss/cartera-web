"""Motor de coreografías de gestión (copia de services/coreografias.py del Streamlit, sin dependencias del Streamlit).

Unidad de análisis: el EPISODIO de mora. Empieza el día en que el crédito pasa de mora <= 0 a >= 1 contra su foto
anterior (la del día 1 se compara con la última foto del mes anterior) y termina al recuperarse (mora <= 0), al
cancelarse (saldo <= 0 o sale de la cartera) o queda abierto a la fecha de corte. Todo hito posterior al corte se ignora.

Segmentos, en este orden de precedencia:
- FPD: nueva originación (no prórroga) cuya primera cuota cae en el mes siguiente al de la renovación, que entra en mora
  desde la primera cuota y a más tardar `dias_fpd_desde_renovacion` días después de la renovación.
- PRORROGA: nombre_mod empieza con PROCATA, PRG o DLO (cualquier clase); entra con bucket <= `bucket_max_prorroga`.
- PYME: nueva originación de clase PYMES; entra con bucket <= `bucket_max_pyme`.
- Asalariado / No Asalariado de nueva originación que no son FPD: fuera de alcance.
JUR solo si `incluir_jur`.

Pasos: CUMPLE · NO_CUMPLE · PENDIENTE, o un MOTIVO cuando el paso no se mide. % = CUMPLE ÷ (CUMPLE + NO_CUMPLE).
Canal: gestiones de usuarios con rol visitador y visitas = campo; el resto = Call Center.
Calendario hábil: sin domingos ni asuetos; sábado según parámetro.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from cargar_detalle_web import tipo_ruta  # clasificación de ruta (services/loantape.tipo_ruta)

LIMITES_BUCKET = (0, 30, 60, 90, 120, 150)  # igual que config.py del Streamlit

CUMPLE, NO_CUMPLE, PENDIENTE = "Cumple", "No cumple", "Pendiente"
MOT_AL_DIA = "Se puso al día antes del plazo"
MOT_SALIO = "Salió de cartera antes del plazo"
MOT_ACUERDO = "Acuerdo el día 1 (no hacía falta visita)"
MOT_SIN_PROMESA = "No prometió pago"
MOT_AL_DIA_SIN_PROMESA = "Se puso al día sin promesa"
MOT_NO_REQUIERE_VISITA = "No requería visita (promesa o ruta foránea)"
MOTIVOS = [MOT_AL_DIA, MOT_SALIO, MOT_ACUERDO, MOT_SIN_PROMESA, MOT_AL_DIA_SIN_PROMESA, MOT_NO_REQUIERE_VISITA]
BUCKET_MAX_POBLACION = 2
FPD, PRORROGA, PYME = "FPD", "Prórroga", "PYME"
SEGMENTOS = [FPD, PRORROGA, PYME]
PREFIJOS_PRORROGA = ("PROCATA", "PRG", "DLO")
ASALARIADO, NO_ASALARIADO, PYMES = "Asalariado", "No Asalariado", "PYMES"
_NO_ASAL = ("NO ASALARIADO", "NO ASAL", "N/ASAL", "NO/ASAL", "N-ASAL")
PASOS = {"paso_gestion_d1": "Gestión Call Center día 1", "paso_acuerdo_d1": "Acuerdo día 1",
         "paso_visita": "Visita de campo a tiempo", "paso_combinado": "Call Center + campo",
         "paso_promesa_pago": "Pagó lo que prometió", "coreografia": "Coreografía completa"}
RECUPERADO, CANCELADO, SALIO, ABIERTO = "Recuperado", "Cancelado", "Salió de cartera", "Abierto"
VENCIDO = "Vencido sin recuperar"
ACCION_URGENTE, ACCION_VISITAR, ACCION_LLAMAR, ACCION_SIN = "Urgente", "Visitar hoy", "Llamar hoy", "Sin acción hoy"
ACCION_CERRADA = "Recuperada"
INTENSIDAD_FPD = 2.0


def bucket_mora(dias: pd.Series) -> pd.Series:
    """0: <=0 · 1: 1-30 · 2: 31-60 · 3: 61-90 · 4: 91-120 · 5: 121-150 · 6: >150 · NA si no hay mora."""
    d = pd.to_numeric(dias, errors="coerce")
    condiciones = [d <= LIMITES_BUCKET[0]] + [d <= lim for lim in LIMITES_BUCKET[1:]]
    valores = list(range(len(condiciones)))
    out = pd.Series(np.select(condiciones, valores, default=len(condiciones)), index=d.index)
    return out.where(d.notna()).astype("Int64")


def es_jur(tipo_legal: pd.Series) -> pd.Series:
    return tipo_legal.fillna("").str.strip().str.upper().eq("JUR")


def filtrar(df: pd.DataFrame) -> pd.DataFrame:
    """Sin filtros (la carga de coreografías no filtra por usuario ni segmento)."""
    return df


@dataclass
class Calendario:
    no_habiles: frozenset = frozenset()
    sabado_habil: bool = True

    def habil(self, d: date) -> bool:
        return d.weekday() != 6 and (self.sabado_habil or d.weekday() != 5) and d not in self.no_habiles

    def dia_habil(self, desde: date, n: int = 0) -> date:
        """Primer día hábil >= desde; con n > 0, n días hábiles después de ese."""
        d = desde
        while not self.habil(d):
            d += timedelta(days=1)
        for _ in range(max(n, 0)):
            d += timedelta(days=1)
            while not self.habil(d):
                d += timedelta(days=1)
        return d


def _texto(s) -> pd.Series:
    return pd.Series(s, dtype="string").fillna("").str.upper().str.strip()


def es_prorroga(nombre_mod: pd.Series) -> pd.Series:
    t = _texto(nombre_mod)
    return t.str.startswith(PREFIJOS_PRORROGA).fillna(False).astype(bool)


def clase_credito(nombre_mod: pd.Series, tipo_credito: pd.Series | None = None) -> pd.Series:
    t = _texto(nombre_mod)
    no_asal = pd.Series(False, index=t.index)
    for k in _NO_ASAL:
        no_asal |= t.str.contains(k, regex=False)
    out = pd.Series(ASALARIADO, index=t.index).where(~no_asal, NO_ASALARIADO)
    out = out.where(~t.str.contains("PYME", regex=False), PYMES)
    if tipo_credito is not None:
        out = out.where(~_texto(tipo_credito).reindex(t.index).eq("PYMES").to_numpy(), PYMES)
    return out


def _d(x) -> date | None:
    return None if x is None or pd.isna(x) else pd.Timestamp(x).date()


def episodios(datos, corte: pd.Timestamp, visitadores: set[str] | frozenset = frozenset(),
              fpd: set | frozenset = frozenset()) -> pd.DataFrame:
    """Episodios que entran en mora en el mes hasta el corte, con sus hitos y atributos del día de entrada."""
    c = datos.cartera
    if c.empty:
        return pd.DataFrame()
    cols = ["credito", "f_reporte", "dias_mora", "saldo", "supervisor", "gestor", "tipo_credito", "tipo_legal",
            "saldo_vencido", "fecha_proximo_pago"]
    mes = c.loc[c["f_reporte"] <= corte, cols]
    prev = getattr(datos, "mora_previa", pd.DataFrame())
    base = pd.concat([prev.assign(previa=True) if not prev.empty else None, mes.assign(previa=False)], ignore_index=True)
    base["mora"] = pd.to_numeric(base["dias_mora"], errors="coerce").fillna(0)
    base["saldo"] = pd.to_numeric(base["saldo"], errors="coerce").fillna(0)
    base["sv"] = pd.to_numeric(base["saldo_vencido"], errors="coerce").fillna(0)
    dia_pago = pd.to_datetime(base["fecha_proximo_pago"], errors="coerce").dt.day
    ini_mes = base["f_reporte"].dt.to_period("M").dt.to_timestamp()
    ult_dia = ini_mes.dt.days_in_month
    base["fecha_pago"] = ini_mes + pd.to_timedelta(np.minimum(dia_pago, ult_dia) - 1, unit="D")
    base.loc[(base["saldo"] <= 0) | dia_pago.isna(), "fecha_pago"] = pd.NaT
    base = base.sort_values(["credito", "f_reporte"], kind="stable").reset_index(drop=True)
    base["mora_ant"] = base.groupby("credito")["mora"].shift()
    mora_ini = getattr(datos, "mora_inicial", pd.DataFrame())
    mi = (mora_ini.set_index("credito")["dias_mora_inicial"]
          if not mora_ini.empty and "dias_mora_inicial" in mora_ini else pd.Series(dtype=float))
    d1 = mes["f_reporte"].min()
    base["bucket_ini"] = bucket_mora(base["credito"].map(mi).fillna(base["mora"])).astype(int)
    en_dia1 = (base["f_reporte"] == d1) & (base["bucket_ini"] <= BUCKET_MAX_POBLACION)
    con_dia1 = set(base.loc[en_dia1 & (~base["previa"]) & (base["saldo"] > 0), "credito"])
    en_mes = ((base["f_reporte"] > d1) & (base["mora"] >= 1) & (base["mora_ant"].fillna(0) <= 0)
              & ~base["credito"].isin(con_dia1))
    base.loc[en_mes, "bucket_ini"] = 0
    entra = ((~base["previa"]) & (en_dia1 | en_mes) & (base["saldo"] > 0))
    if not entra.any():
        return pd.DataFrame()
    fotos = sorted(mes["f_reporte"].unique())
    creditos = set(base.loc[entra, "credito"])

    def _arr(df, fecha, *cols):
        out = {}
        if df is None or df.empty:
            return out
        df = df.sort_values(fecha, kind="stable")
        f = df[fecha].to_numpy("datetime64[ns]").astype("int64")
        extra = [df[c].to_numpy() for c in cols]
        for cred, idx in df.groupby("credito", sort=False).indices.items():
            out[cred] = (f[idx], *[x[idx] for x in extra])
        return out

    hist = _arr(base[base["credito"].isin(creditos) & ~base["previa"]], "f_reporte", "mora", "saldo", "sv")
    g = datos.gestiones
    if not g.empty:
        g = g[g["credito"].isin(creditos)]
        g = g.assign(fecha=g["fecha_actividad"].dt.normalize())
        g = g[g["fecha"] <= corte]
        g = g.assign(campo=g["usuario"].isin(visitadores),
                     prp1=(g["prp"] == 1) if "prp" in g else False)
    gest = _arr(g, "fecha", "campo", "prp1") if not g.empty else {}
    v = datos.visitas
    vis = _arr(v[v["credito"].isin(creditos) & (v["fecha"] <= corte)], "fecha") if not v.empty else {}
    pg = datos.pagos
    pag = _arr(pg[pg["credito"].isin(creditos) & (pg["fecha"] <= corte)], "fecha") if not pg.empty else {}
    gm = getattr(datos, "gestor_mes", pd.Series(dtype=str))
    sup_ok = (base[~base["previa"] & ~base["supervisor"].fillna("").astype(str).str.strip().isin(["", "Sin Supervisor"])]
              .sort_values("f_reporte").groupby("credito")["supervisor"].last())
    fotos_i = np.array([pd.Timestamp(f).value for f in fotos], dtype="int64")
    corte_i = pd.Timestamp(corte).value
    NAT = None

    def mn(x):
        return int(x.min()) if len(x) else NAT

    def ts(x):
        return pd.Timestamp(x) if x is not None else pd.NaT

    vacio = np.array([], dtype="int64")
    filas = []
    for i in np.flatnonzero(entra.to_numpy()):
        e = base.iloc[i]
        cred, f_ent = e["credito"], pd.Timestamp(e["f_reporte"]).value
        hf, hm, hs, hsv = hist[cred]
        desp = hf > f_ent
        ini_mora = mn(hf[(hf >= f_ent) & (hm >= 1)])
        rec = mn(hf[desp & (hm <= 0) & (hs > 0) & (hf > ini_mora)]) if ini_mora is not None else None
        canc = mn(hf[desp & (hs <= 0)])
        cand = fotos_i[fotos_i > f_ent]
        falt = cand[~np.isin(cand, hf)]
        falta = int(falt[0]) if len(falt) else NAT
        fines = [(k, f) for k, f in ((RECUPERADO, rec), (CANCELADO, canc), (SALIO, falta)) if f is not None]
        motivo, ffin = min(fines, key=lambda kf: kf[1]) if fines else (None, NAT)
        fin_ev = ffin if ffin is not None else corte_i
        en_ep = (hf == f_ent) | (desp & (hf < fin_ev) if ffin is not None else desp)
        fm = {k: ts(mn(hf[en_ep & (hm > lim)])) for k, lim in (("fm31", 30), ("fm61", 60), ("fm91", 90))}
        bi = int(e["bucket_ini"])
        hb = np.where(hm == 1, 0, bucket_mora(pd.Series(hm)).to_numpy())
        rod_f = mn(hf[desp & (hb > bi) & (hf <= fin_ev)])
        bmax = int(hb[hf <= fin_ev].max()) if (hf <= fin_ev).any() else bi

        gx = gest.get(cred)
        if gx is not None:
            sel = (gx[0] >= f_ent) & (gx[0] <= fin_ev)
            gf, gc, gp = gx[0][sel], gx[1][sel].astype(bool), gx[2][sel].astype(bool)
        else:
            gf, gc, gp = vacio, np.array([], bool), np.array([], bool)
        vx = vis.get(cred)
        vf = vx[0][(vx[0] >= f_ent) & (vx[0] <= fin_ev)] if vx is not None else vacio
        if gx is not None and len(gf):
            dias_u, cuenta = np.unique(gf, return_counts=True)
            gest_dias = {pd.Timestamp(int(x)).date(): int(n) for x, n in zip(dias_u, cuenta)}
        else:
            gest_dias = {}
        fcc = ts(mn(gf[~gc])) if gx is not None else pd.NaT
        cv = [x for x in ((mn(gf[gc]) if gx is not None else None), mn(vf)) if x is not None]
        fvis = ts(min(cv)) if cv else pd.NaT
        fprom_i = mn(gf[gp]) if gx is not None else None
        px = pag.get(cred)
        fpago = ts(mn(px[0][px[0] >= fprom_i])) if px is not None and fprom_i is not None else pd.NaT
        dias_ev = [pd.Timestamp(x) for x in np.unique(np.concatenate([gf, vf]))]
        pos_fin = np.flatnonzero(hf <= fin_ev)
        ult = int(pos_fin[-1]) if len(pos_fin) else None
        ev_c = (hf > f_ent) & (hf <= fin_ev)
        filas.append({
            "sv_entrada": float(e["sv"]),
            "sv_cierre": float(hsv[ult]) if ult is not None else None,
            "mora_cierre": int(hm[ult]) if ult is not None else None,
            "bajo_cero": int(bool((hsv[ev_c] <= 0).any())),
            "bucket_inicio": bi, "rodo": int(rod_f is not None), "fecha_rodamiento": ts(rod_f), "bucket_max_mes": bmax,
            "fecha_pago": ts(e["fecha_pago"]), "gest_dias": gest_dias,
            "credito": cred, "fecha_entrada": pd.Timestamp(f_ent), "mora_entrada": int(e["mora"]),
            "saldo_entrada": float(e["saldo"]), "bucket_entrada": e["mora"],
            "gestor": str(gm.get(cred, e["gestor"]) or ""), "supervisor": sup_ok.get(cred) or e["supervisor"] or "",
            "tipo_credito": e["tipo_credito"] or "", "tipo_legal": e["tipo_legal"] or "",
            "fcc": fcc, "fvis": fvis, "fprom": ts(fprom_i), "fpago": fpago, "frec": ts(rec), "ffin": ts(ffin),
            "motivo_fin": motivo, **fm,
            "gestiones": len(gf) if gx is not None else 0, "gestiones_cc": int((~gc).sum()) if gx is not None else 0,
            "gestiones_campo": (int(gc.sum()) if gx is not None else 0) + len(vf),
            "dias_sin_gestion_max": _brecha(pd.Timestamp(f_ent), pd.Timestamp(fin_ev), dias_ev),
        })
    ep = pd.DataFrame(filas)
    if not ep.empty:
        ep = ep[ep["rodo"].eq(1) | ep["credito"].isin(set(fpd))].reset_index(drop=True)  # FPD de Riesgos entran aunque estén en mora 1
    if ep.empty:
        return pd.DataFrame()
    ep["bucket_entrada"] = ep["bucket_inicio"]
    lt = getattr(datos, "loantape", pd.DataFrame())
    extra = ["nombre_mod", "fecha_renov", "primera_cuota", "saldopagare", "ubicacion", "dire_trabajo"]
    if not lt.empty and all(k in lt for k in extra):
        ep = ep.merge(lt[["credito"] + extra], on="credito", how="left")
    else:
        ep = ep.assign(**{k: pd.NA for k in extra})
    ep["ruta_domicilio"] = tipo_ruta(ep["ubicacion"])
    ep["ruta_trabajo"] = tipo_ruta(ep["dire_trabajo"])
    ep = ep.drop(columns=["ubicacion", "dire_trabajo"])
    ep["clase"] = clase_credito(ep["nombre_mod"], ep["tipo_credito"])
    ep["es_prorroga"] = es_prorroga(ep["nombre_mod"])
    return ep


def _brecha(ini: pd.Timestamp, fin: pd.Timestamp, dias: list) -> int:
    """Mayor cantidad de días calendario seguidos sin gestión ni visita dentro del episodio."""
    if not dias:
        return int((fin - ini).days) + 1
    tramos = [(dias[0] - ini).days] + [(b - a).days - 1 for a, b in zip(dias, dias[1:])] + [(fin - dias[-1]).days]
    return int(max(0, max(tramos)))


def segmentar(ep: pd.DataFrame, prm: dict, cosecha: set | None = None) -> pd.Series:
    if ep.empty:
        return pd.Series(dtype=object)
    renov, cuota = pd.to_datetime(ep["fecha_renov"]), pd.to_datetime(ep["primera_cuota"])
    cosecha_ok = (cuota >= renov) & (cuota.dt.to_period("M") == pd.to_datetime(ep["fecha_entrada"]).dt.to_period("M"))
    dias_renov = (ep["fecha_entrada"] - renov).dt.days
    fpd = (~ep["es_prorroga"] & cosecha_ok.fillna(False)
           & dias_renov.between(0, prm["dias_fpd_desde_renovacion"]).fillna(False))
    if cosecha is not None:  # FPD = marca 1PD de Riesgos (misma cosecha)
        fpd = fpd & ep["credito"].isin(cosecha)
    pro = ep["es_prorroga"] & (ep["bucket_entrada"] <= prm["bucket_max_prorroga"])
    pyme = ~ep["es_prorroga"] & ep["clase"].eq(PYMES) & (ep["bucket_entrada"] <= prm["bucket_max_pyme"])
    seg = pd.Series(np.select([fpd, pro, pyme], [FPD, PRORROGA, PYME], default=""), index=ep.index, dtype=object)
    seg = seg.where(seg != "", None)
    if not prm.get("incluir_jur"):
        seg = seg.where(~es_jur(ep["tipo_legal"]), None)
    return seg


def pasos(r: dict, corte: date, prm: dict, cal: Calendario) -> dict:
    """Estado de cada paso de un episodio a la fecha de corte."""
    def h(k):
        x = _d(r.get(k))
        return x if x is not None and x <= corte else None
    entrada = _d(r["fecha_entrada"])
    pago = _d(r.get("fecha_pago")) if r.get("fecha_pago") is not None else None
    fcc, fvis, fprom, fpago, frec, ffin = h("fcc"), h("fvis"), h("fprom"), h("fpago"), h("frec"), h("ffin")
    if r["segmento"] in (PRORROGA, PYME) and pago is not None:
        dia1 = cal.dia_habil(pago, 1)
    else:
        dia1 = cal.dia_habil(entrada, 0)
    plazo = {PRORROGA: prm["dias_salida_campo_prorroga"], PYME: prm["dias_visita_pyme"],
             FPD: prm["dias_visita_pyme"]}.get(r["segmento"], prm["dias_visita_fpd"])
    limite = cal.dia_habil(dia1, int(plazo))
    fpag = min([x for x in (fpago, frec) if x is not None], default=None)
    maxp = int(prm["dias_max_promesa"])

    def cerrado(tope):
        return MOT_AL_DIA if frec is not None else MOT_SALIO

    def a_tiempo(f, tope):
        if f is not None and f <= tope:
            return CUMPLE
        if ffin is not None and ffin <= tope:
            return cerrado(tope)
        return PENDIENTE if corte <= tope else NO_CUMPLE
    g_d1, a_d1 = a_tiempo(fcc, dia1), a_tiempo(fprom, dia1)
    if r["segmento"] == FPD:
        g_d1 = _intensidad_fpd(r.get("gest_dias") or {}, dia1, fprom, corte, cal)
    if fprom is None:
        p_pago = MOT_AL_DIA_SIN_PROMESA if frec is not None else MOT_SIN_PROMESA
    elif fpag is not None and (fpag - fprom).days <= maxp:
        p_pago = CUMPLE
    elif fpag is None and (corte - fprom).days <= maxp:
        p_pago = PENDIENTE
    else:
        p_pago = NO_CUMPLE
    if r["segmento"] == FPD:
        ruta = str(r.get("ruta_domicilio") or "")
        if ruta in ("", "Sin dato", "nan", "None"):
            ruta = str(r.get("ruta_trabajo") or "")
        interna = ruta == "Ruta Interna"
        requiere = interna and (fprom is None or fprom > limite)
        vis = (MOT_ACUERDO if a_d1 == CUMPLE else a_tiempo(fvis, limite)) if requiere else MOT_NO_REQUIERE_VISITA
    else:
        vis = MOT_ACUERDO if a_d1 == CUMPLE else a_tiempo(fvis, limite)
    if fcc is not None and fvis is not None:
        comb = CUMPLE
    elif vis in MOTIVOS:
        comb = vis
    elif ffin is None and corte <= limite:
        comb = PENDIENTE
    else:
        comb = NO_CUMPLE
    trio = (g_d1, vis, p_pago)
    cor = (NO_CUMPLE if NO_CUMPLE in trio else PENDIENTE if PENDIENTE in trio
           else cerrado(None) if all(x in MOTIVOS for x in trio) else CUMPLE)
    fallido, f_fallo = None, None
    if g_d1 == NO_CUMPLE:
        fallido, f_fallo = PASOS["paso_gestion_d1"], dia1 + timedelta(days=1)
    elif vis == NO_CUMPLE:
        fallido, f_fallo = PASOS["paso_visita"], limite + timedelta(days=1)
    elif p_pago == NO_CUMPLE:
        fallido, f_fallo = PASOS["paso_promesa_pago"], fprom + timedelta(days=maxp + 1)
    estado = RECUPERADO if frec is not None else (r.get("motivo_fin") or SALIO) if ffin is not None else (
        ABIERTO if corte <= limite else VENCIDO)
    max_b = prm["bucket_max_prorroga"] if r["segmento"] == PRORROGA else prm["bucket_max_pyme"]
    salto = h("fm31") if max_b <= 1 else h("fm61") if max_b == 2 else h("fm91")
    alerta = r.get("dias_sin_gestion_max", 0) >= prm["dias_alerta_sin_gestion"]
    if estado == VENCIDO:
        accion = ACCION_URGENTE
    elif estado == ABIERTO and fvis is None and limite == corte:
        accion = ACCION_VISITAR
    elif estado == ABIERTO and alerta:
        accion = ACCION_LLAMAR
    elif estado != ABIERTO:
        accion = ACCION_CERRADA   # recuperado, cancelado o salió de cartera: ya no está en mora
    else:
        accion = ACCION_SIN
    return {"dia1": dia1, "limite_visita": limite, "estado": estado, "accion": accion,
            "dias_abierto": ((ffin or corte) - entrada).days,
            "dias_a_recuperar": (frec - entrada).days if frec else None, "fuera_alcance": salto is not None,
            "paso_gestion_d1": g_d1, "paso_acuerdo_d1": a_d1, "paso_visita": vis, "paso_combinado": comb,
            "paso_promesa_pago": p_pago, "coreografia": cor,
            "dias_promesa_pago": (fpag - fprom).days if fprom and fpag else None,
            "alerta_sin_gestion": alerta,
            "paso_fallido": fallido, "fecha_fallo": f_fallo,
            "dias_desde_fallo": (corte - f_fallo).days if f_fallo else None,
            "recup_plazo": int(frec is not None and frec <= limite)}


def _intensidad_fpd(gest_dias: dict, dia1: date, fprom: date | None, corte: date, cal: Calendario) -> str:
    """FPD: cada día hábil desde el día 1 hasta la promesa (o el corte) necesita al menos INTENSIDAD_FPD gestiones."""
    if dia1 > corte:
        return PENDIENTE
    fin = min(fprom, corte) if fprom is not None else corte
    hubo_habil = False
    d = dia1
    while d <= fin:
        if cal.habil(d):
            hubo_habil = True
            if gest_dias.get(d, 0) < INTENSIDAD_FPD:
                return NO_CUMPLE
        d += timedelta(days=1)
    if not hubo_habil:
        return PENDIENTE
    return CUMPLE


def evaluar(ep: pd.DataFrame, corte: pd.Timestamp, prm: dict, cal: Calendario, cosecha: set | None = None) -> pd.DataFrame:
    """Episodios en alcance (con segmento) y el estado de cada paso a la fecha de corte."""
    if ep.empty:
        return ep
    ep = ep.assign(segmento=segmentar(ep, prm, cosecha))
    ep = ep[ep["segmento"].notna()]
    ep = filtrar(ep)
    if ep.empty:
        return ep
    c = pd.Timestamp(corte).date()
    ev = pd.DataFrame([pasos(r, c, prm, cal) for r in ep.to_dict("records")], index=ep.index)
    out = pd.concat([ep, ev], axis=1)
    out["semana"] = (out["fecha_entrada"] - pd.to_timedelta(out["fecha_entrada"].dt.weekday, unit="D")).dt.normalize()
    return out


def fpd_cosecha(datos, corte: pd.Timestamp, prm: dict) -> pd.DataFrame:
    """FPD de la cosecha del mes tal como lo calcula Riesgos (th_pds_diario_MOB). Una fila por cuenta."""
    p = getattr(datos, "pd_riesgos", pd.DataFrame())
    if p.empty:
        return pd.DataFrame()
    dia = pd.Timestamp(corte).normalize() - pd.Timedelta(days=1)
    previas = p[p["f_reporte"].dt.normalize() <= dia]
    if previas.empty:
        return pd.DataFrame()
    x = previas[previas["f_reporte"] == previas["f_reporte"].max()]
    x = x[~x["restructurado"].astype(bool)]
    if x.empty:
        return pd.DataFrame()
    out = x[["credito", "primera_cuota", "fecha_renov", "saldopagare", "nombre_mod"]].copy().reset_index(drop=True)
    out["fecha_evaluacion"] = x["f_reporte"].dt.normalize().to_numpy()
    out["vence_corte"] = out["primera_cuota"].dt.normalize() == out["fecha_evaluacion"]
    out["fpd"] = (pd.to_numeric(x["marca_1pd"], errors="coerce") == 1).to_numpy()
    car = datos.cartera
    ult = (car.loc[car["credito"].isin(set(out["credito"])), ["credito", "f_reporte", "tipo_credito", "supervisor", "gestor"]]
           .sort_values("f_reporte").drop_duplicates("credito", keep="last").set_index("credito"))
    out["clase"] = clase_credito(out["nombre_mod"], out["credito"].map(ult["tipo_credito"]))
    out["supervisor"] = out["credito"].map(ult["supervisor"]).fillna("")
    gm = getattr(datos, "gestor_mes", pd.Series(dtype=str))
    out["gestor"] = out["credito"].map(gm).fillna(out["credito"].map(ult["gestor"])).fillna("")
    return out
