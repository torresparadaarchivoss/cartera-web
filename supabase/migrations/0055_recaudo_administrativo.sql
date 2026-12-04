-- 0055_recaudo_administrativo.sql
-- Qué hace: Recaudo Administrativo (Streamlit: solo pagos de la cartera administrativa). El pago diario excluye la
-- cartera legal (tipo_cartera = 'Legal'), que va en la página Recaudo legal. La tabla por bucket sigue devolviendo la fila
-- «Legal» para no romper la firma; la web no la muestra.
-- Orden: después de 0054. Quién la ejecuta: el administrador (no se ejecutó desde el asistente).

create or replace function public.recuperacion_pagos_dia(
  p_fecha date,
  p_supervisor text[] default null,
  p_tipo_credito text[] default null,
  p_tipo_legal text[] default null
)
returns table (
  fecha date,
  pagado_dia numeric,
  pagado_acum numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with dia as (
    select p.fecha, sum(p.pago) as pagado_dia
    from public.pago p
    where p.fecha <= p_fecha
      and p.tipo_cartera is distinct from 'Legal'
      and public.coincide(p.supervisor, p_supervisor)
      and public.coincide(p.tipo_credito, p_tipo_credito)
      and public.coincide(p.tipo_legal, p_tipo_legal)
    group by p.fecha
  )
  select d.fecha, d.pagado_dia,
         sum(d.pagado_dia) over (order by d.fecha rows between unbounded preceding and current row) as pagado_acum
  from dia d
  order by d.fecha;
$$;

grant execute on function public.recuperacion_pagos_dia(date, text[], text[], text[]) to authenticated;
