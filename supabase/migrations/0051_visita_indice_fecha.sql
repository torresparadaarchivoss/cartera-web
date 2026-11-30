-- 0051_visita_indice_fecha.sql
-- Qué hace: índice por fecha_visita para el listado de visitas del mes (Visitas de campo y Comisiones).
-- Sin él, la consulta ordenada por fecha recorre toda la tabla en cada página.
-- Orden: después de 0050. Quién la ejecuta: el administrador (SQL Editor).

create index if not exists visita_fecha_visita_idx on public.visita (fecha_visita);
