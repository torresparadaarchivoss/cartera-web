-- 0058_promesas_excluidos.sql
-- Qué hace: las promesas de los usuarios excluidos de gestión (arrivasg, gssolag, eabaltodanom, jmcastillod, etc.)
-- cuentan en el Promesado del Resumen gerencial, pero no en gestion (gestiones ni indicadores de gestión). Se guardan
-- en promesa_excluida (solo promesas: crédito, fechas, monto y estado) y promesas_clasif las suma a las de gestion.
-- Réplica de services/data_store._promesas_excluidas y services/promesas._promesas (Streamlit).
-- La carga la llena scripts/cargar_detalle_web.py (reemplaza la tabla completa en cada carga).
-- Orden: después de 0057. Quién la ejecuta: el administrador. Después, correr la carga del detalle.

create table if not exists public.promesa_excluida (
  credito text not null,
  usuario text not null,
  fecha_actividad date not null,
  fecha_promesa date,
  monto_promesa numeric(14, 2) not null default 0,
  estado_promesa text not null default ''
);

create index if not exists promesa_excluida_credito_idx on public.promesa_excluida (credito);

alter table public.promesa_excluida enable row level security;

create policy promesa_excluida_lectura on public.promesa_excluida
  for select to authenticated
  using (true);

create policy promesa_excluida_escritura_admin on public.promesa_excluida
  for all to authenticated
  using (public.es_super_admin())
  with check (public.es_super_admin());

grant select on public.promesa_excluida to authenticated;

-- Igual que 0048, más las promesas de usuarios excluidos (promesa_excluida).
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
    union all
    select x.credito,
           x.fecha_actividad as dia,
           x.fecha_promesa as fp,
           coalesce(x.monto_promesa, 0)::numeric as monto,
           (x.fecha_actividad >= date_trunc('month', p_fecha)::date) as del_mes
    from public.promesa_excluida x
    join base b on b.credito = x.credito
    where x.fecha_actividad <= p_fecha
      and (cardinality(coalesce(p_estados, '{}'::text[])) = 0 or x.estado_promesa = any(p_estados))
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
