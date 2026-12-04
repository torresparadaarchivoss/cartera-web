-- 0057_proyeccion90_serie.sql
-- Qué hace: serie diaria de la proyección del 90+ del mes (réplica de modules/resumen._proyeccion_mes en Streamlit).
-- Universo: loantape del cierre anterior al mes (loantape_mora, f_cierre = día anterior al día 1) con status 0.
-- Mora de inicio = diasmora del cierre. Saldo inicial = saldo del día 1 de esas cuentas.
-- Transcurridos = días del día 1 al día de la serie (incluido); faltantes = días del mes − transcurridos.
-- Día sin cartera todavía: se usa la última foto disponible. Último día con cierre: foto del cierre (status 1 fuera).
-- Otros días: cartera diaria del día (JUR = tipo_cartera 'Legal' fuera).
-- Orden: después de 0056. Quién la ejecuta: el administrador.

create or replace function public.proyeccion90_serie(
  p_fecha date,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null
)
returns table (
  fecha date,
  transcurridos int,
  faltantes int,
  saldo_inicial numeric,
  cuentas_inicial bigint,
  saldo_inicial_p90 numeric,
  cuentas_inicial_p90 bigint,
  saldo_cierre_90 numeric,
  cuentas_cierre_90 bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with p as (
    select date_trunc('month', p_fecha)::date as f0,
           (date_trunc('month', p_fecha) + interval '1 month - 1 day')::date as fin,
           (date_trunc('month', p_fecha) - interval '1 day')::date as ant,
           p_fecha as hasta,
           (select max(f_reporte) from public.cobranza_diaria) as ult
  ),
  base as (
    select i.credito, i.saldo, u.diasmora
    from p
    join public.cobranza_diaria i on i.f_reporte = p.f0
    join public.loantape_mora u on u.f_cierre = p.ant and u.credito = i.credito and u.status = 0
    where public.coincide(i.supervisor, p_supervisor)
      and public.coincide(i.tipo_credito, p_tipo_credito)
  ),
  dias as (
    select d::date as d from p, generate_series(p.f0, p.hasta, interval '1 day') as d
  ),
  fotos as (
    select dd.d, lm.credito, lm.saldo, lm.diasmora as dias
    from dias dd cross join p
    join public.loantape_mora lm on lm.f_cierre = p.fin
    where dd.d = p.fin and lm.status <> 1
    union all
    select dd.d, c.credito, c.saldo, c.dias_mora
    from dias dd cross join p
    join public.cobranza_diaria c on c.f_reporte = least(dd.d, p.ult)
    where c.tipo_cartera is distinct from 'Legal'
      and not (dd.d = p.fin and exists (select 1 from public.loantape_mora z where z.f_cierre = p.fin))
  )
  select dd.d as fecha,
         (dd.d - p.f0 + 1)::int as transcurridos,
         ((p.fin - p.f0 + 1) - (dd.d - p.f0 + 1))::int as faltantes,
         coalesce((select sum(b.saldo) from base b), 0) as saldo_inicial,
         (select count(*) from base b) as cuentas_inicial,
         coalesce((select sum(b.saldo) from base b where b.diasmora + (dd.d - p.f0 + 1) > 90), 0) as saldo_inicial_p90,
         (select count(*) from base b where b.diasmora + (dd.d - p.f0 + 1) > 90) as cuentas_inicial_p90,
         coalesce((select sum(f.saldo) from fotos f join base b using (credito)
                   where f.d = dd.d and f.dias + ((p.fin - p.f0 + 1) - (dd.d - p.f0 + 1)) > 90), 0) as saldo_cierre_90,
         (select count(*) from fotos f join base b using (credito)
          where f.d = dd.d and f.dias + ((p.fin - p.f0 + 1) - (dd.d - p.f0 + 1)) > 90) as cuentas_cierre_90
  from dias dd cross join p
  order by dd.d;
$$;

grant execute on function public.proyeccion90_serie(date, text[], text[]) to authenticated;
