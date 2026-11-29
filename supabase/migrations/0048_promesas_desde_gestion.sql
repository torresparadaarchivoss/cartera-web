-- 0048_promesas_desde_gestion.sql
-- Qué hace: Promesas (tarjetas, tabla por bucket y tendencia) sale de la tabla gestion, no de promesa_dia. Así el
-- filtro «Estado de promesa» y las cifras usan la misma fuente, y el SGL cuenta como promesa en todas las vistas
-- (gestion.promesa ya lo incluye: CODIGOS_PROMESA_EXTRA en scripts/gestion_cobranza.py y cargar_detalle.py).
-- Reglas (las mismas de cartera_promesas):
--   Vencidas: del mes, fecha de pago anterior al corte y registradas hasta ayer; todas las repromesas suman.
--   Vigentes: todas las promesas (mes y anterior) con fecha de pago desde el corte; solo créditos de la foto del corte.
--   Promesado del mes: todas las promesas del mes hasta el corte.
--   Del día: las registradas el día del corte.
-- El saldo de cada estado cuenta cada crédito una vez. Las funciones anteriores (cartera_promesas*) se quedan en la base
-- por si hay que volver atrás. Requiere las promesas de octubre en gestion (cargar_detalle.py desde esta versión).
-- Orden: después de 0047. Quién la ejecuta: el administrador.

-- Créditos de la foto del corte con los filtros de la página (globales y de la sección).
create or replace function public.promesas_base(
  p_fecha date,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null,
  p_sec_supervisor text[] default null,
  p_sec_gestor text[] default null,
  p_top text default 'Todas'
)
returns table (credito text, saldo numeric, fila text)
language sql
stable
security invoker
set search_path = public
as $$
  select c.credito,
         greatest(coalesce(c.saldo, 0), 0)::numeric as saldo,
         case
           when c.tipo_cartera = 'Legal' then 'Legal'
           when c.bucket_inicial is null then 'Sin referencia'
           when c.bucket_inicial = 0 then case when c.bucket_actual >= 1 then '0 (desmejora)' else '0 (al día)' end
           else c.bucket_inicial::text
         end as fila
  from public.cobranza_diaria c
  where c.f_reporte = p_fecha
    and public.coincide(c.supervisor, p_supervisor)
    and public.coincide(c.tipo_credito, p_tipo_credito)
    and public.coincide(c.tipo_legal, p_tipo_legal)
    and public.coincide(c.supervisor, p_sec_supervisor)
    and public.cartera_top_ok(p_top, c.top)
    and (cardinality(coalesce(p_sec_gestor, '{}'::text[])) = 0
         or exists (select 1 from public.promesa_dia pd
                    where pd.credito = c.credito and pd.f_reporte = p_fecha and pd.gestor = any(p_sec_gestor)));
$$;

-- Una fila por crédito y estado: monto y cantidad de promesas que cuentan en ese estado.
create or replace function public.promesas_clasif(
  p_fecha date,
  p_estados text[] default null,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null,
  p_sec_supervisor text[] default null,
  p_sec_gestor text[] default null,
  p_top text default 'Todas'
)
returns table (estado text, credito text, monto numeric, n bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select * from public.promesas_base(p_fecha, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top)
  ),
  pr as (
    select g.credito,
           g.fecha_actividad::date as dia,
           g.fecha_promesa::date as fp,
           coalesce(g.monto_promesa, 0)::numeric as monto,
           (g.fecha_actividad::date >= date_trunc('month', p_fecha)::date) as del_mes
    from public.gestion g
    join base b on b.credito = g.credito
    where g.promesa = 1
      and g.fecha_actividad::date <= p_fecha
      and (cardinality(coalesce(p_estados, '{}'::text[])) = 0 or g.estado_promesa = any(p_estados))
  ),
  clasif as (
    select 'Vencidas'::text as estado, credito, monto from pr where del_mes and fp < p_fecha and dia < p_fecha
    union all select 'Vigentes', credito, monto from pr where fp >= p_fecha
    union all select 'Promesado del mes', credito, monto from pr where del_mes
    union all select 'Del día', credito, monto from pr where dia = p_fecha
  )
  select estado, credito, sum(monto), count(*)::bigint
  from clasif
  group by estado, credito;
$$;

-- Tarjetas: cuentas, monto, saldo y promesas por estado.
create or replace function public.cartera_promesas_gestion(
  p_fecha date,
  p_estados text[] default null,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null,
  p_sec_supervisor text[] default null,
  p_sec_gestor text[] default null,
  p_top text default 'Todas'
)
returns table (estado text, cuentas bigint, monto numeric, saldo numeric, promesas bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select * from public.promesas_base(p_fecha, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top)
  )
  select pc.estado,
         count(*)::bigint,
         coalesce(sum(pc.monto), 0),
         coalesce(sum(b.saldo), 0),
         coalesce(sum(pc.n), 0)::bigint
  from public.promesas_clasif(p_fecha, p_estados, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top) pc
  join base b on b.credito = pc.credito
  group by pc.estado;
$$;

-- Tabla por bucket de inicio: Vencidas, Promesas activas (Vigentes) y Promesado del mes, por monto o por saldo.
create or replace function public.cartera_promesas_tabla_gestion(
  p_fecha date,
  p_medida text default 'monto',
  p_estados text[] default null,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null,
  p_sec_supervisor text[] default null,
  p_sec_gestor text[] default null,
  p_top text default 'Todas'
)
returns table (fila text, vencidas numeric, vigentes numeric, promesado_mes numeric, vigentes_saldo numeric, cartera_saldo numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select * from public.promesas_base(p_fecha, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top)
  ),
  pc as (
    select * from public.promesas_clasif(p_fecha, p_estados, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top)
  ),
  agg as (
    select b.fila,
           coalesce(sum(case when p_medida = 'saldo' then b.saldo else pc.monto end) filter (where pc.estado = 'Vencidas'), 0) as vencidas,
           coalesce(sum(case when p_medida = 'saldo' then b.saldo else pc.monto end) filter (where pc.estado = 'Vigentes'), 0) as vigentes,
           coalesce(sum(case when p_medida = 'saldo' then b.saldo else pc.monto end) filter (where pc.estado = 'Promesado del mes'), 0) as promesado_mes,
           coalesce(sum(b.saldo) filter (where pc.estado = 'Vigentes'), 0) as vigentes_saldo
    from pc join base b on b.credito = pc.credito
    group by b.fila
  ),
  cart as (
    select fila, sum(saldo) as cartera_saldo from base where saldo > 0 group by fila
  ),
  filas as (
    select fila from agg union select fila from cart
  )
  select f.fila,
         coalesce(a.vencidas, 0), coalesce(a.vigentes, 0), coalesce(a.promesado_mes, 0),
         coalesce(a.vigentes_saldo, 0), coalesce(c.cartera_saldo, 0)
  from filas f
  left join agg a on a.fila = f.fila
  left join cart c on c.fila = f.fila;
$$;

-- Tendencia por día cerrado (antes de hoy): vigentes al cierre (monto y saldo) y promesas registradas ese día.
create or replace function public.cartera_promesas_serie_gestion(
  p_fecha date,
  p_estados text[] default null,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null,
  p_sec_supervisor text[] default null,
  p_sec_gestor text[] default null,
  p_top text default 'Todas'
)
returns table (fecha date, vig_monto numeric, vig_saldo numeric, promesas_dia bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with dias as (
    select distinct f_reporte as f from public.cobranza_diaria
    where f_reporte <= p_fecha and f_reporte < current_date
  )
  select d.f,
         (select coalesce(sum(x.monto), 0) from public.promesas_clasif(d.f, p_estados, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top) x
           where x.estado = 'Vigentes'),
         (select coalesce(sum(b.saldo), 0)
           from public.promesas_clasif(d.f, p_estados, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top) x
           join public.promesas_base(d.f, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top) b on b.credito = x.credito
           where x.estado = 'Vigentes'),
         (select coalesce(sum(x.n), 0) from public.promesas_clasif(d.f, p_estados, p_supervisor, p_tipo_credito, p_tipo_legal, p_sec_supervisor, p_sec_gestor, p_top) x
           where x.estado = 'Del día')::bigint
  from dias d
  order by d.f;
$$;

grant execute on function public.promesas_base(date, text[], text[], text[], text[], text[], text) to authenticated;
grant execute on function public.promesas_clasif(date, text[], text[], text[], text[], text[], text[], text) to authenticated;
grant execute on function public.cartera_promesas_gestion(date, text[], text[], text[], text[], text[], text[], text) to authenticated;
grant execute on function public.cartera_promesas_tabla_gestion(date, text, text[], text[], text[], text[], text[], text[], text) to authenticated;
grant execute on function public.cartera_promesas_serie_gestion(date, text[], text[], text[], text[], text[], text[], text) to authenticated;
