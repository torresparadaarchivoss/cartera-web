-- 0047_promesas_por_estado.sql
-- Qué hace: tarjetas de Promesas (Resumen gerencial) calculadas por promesa, para el filtro «Estado de promesa»
-- (Cumplida, Incumplida, Pendiente): cada promesa de gestion cuenta solo si su estado está en p_estados.
-- Mismo criterio que cartera_promesas (promesa_dia): repromesas incluidas; Vencidas = del mes con fecha de pago
-- anterior al corte y registradas hasta ayer; Vigentes = todas (mes y anterior) con fecha de pago desde el corte;
-- Promesado del mes = todas las del mes hasta el corte; Del día = las registradas el día del corte. Solo créditos
-- que están en la foto del corte. El saldo de cada estado cuenta cada crédito una vez.
-- Requiere las promesas del mes anterior en gestion (cargar_detalle.py con la versión de esta fecha).
-- Orden: después de 0046. Quién la ejecuta: el administrador.

create or replace function public.cartera_promesas_por_estado(
  p_fecha date,
  p_estados text[] default null,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null
)
returns table (estado text, cuentas bigint, monto numeric, saldo numeric, promesas bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select c.credito, greatest(coalesce(c.saldo, 0), 0) as saldo
    from public.cobranza_diaria c
    where c.f_reporte = p_fecha
      and public.coincide(c.supervisor, p_supervisor)
      and public.coincide(c.tipo_credito, p_tipo_credito)
      and public.coincide(c.tipo_legal, p_tipo_legal)
  ),
  pr as (
    select g.credito, g.fecha_actividad::date as dia, g.fecha_promesa::date as fp,
           coalesce(g.monto_promesa, 0) as monto,
           (g.fecha_actividad::date >= date_trunc('month', p_fecha)::date) as del_mes
    from public.gestion g
    join base b on b.credito = g.credito
    where g.promesa = 1
      and g.fecha_actividad::date <= p_fecha
      and (p_estados is null or cardinality(p_estados) = 0 or g.estado_promesa = any(p_estados))
  ),
  clasif as (
    select 'Vencidas'::text as estado, credito, monto from pr where del_mes and fp < p_fecha and dia < p_fecha
    union all select 'Vigentes', credito, monto from pr where fp >= p_fecha
    union all select 'Promesado del mes', credito, monto from pr where del_mes
    union all select 'Del día', credito, monto from pr where dia = p_fecha
  ),
  por_credito as (
    select estado, credito, sum(monto) as monto, count(*) as n
    from clasif
    group by estado, credito
  )
  select pc.estado,
         count(*)::bigint as cuentas,
         coalesce(sum(pc.monto), 0) as monto,
         coalesce(sum(b.saldo), 0) as saldo,
         coalesce(sum(pc.n), 0)::bigint as promesas
  from por_credito pc
  join base b on b.credito = pc.credito
  group by pc.estado;
$$;

grant execute on function public.cartera_promesas_por_estado(date, text[], text[], text[], text[]) to authenticated;
