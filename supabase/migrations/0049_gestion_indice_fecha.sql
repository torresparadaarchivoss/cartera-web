-- 0049_gestion_indice_fecha.sql
-- Qué hace: índice por fecha_actividad para las consultas de gestión del mes (Gestión de cobros, Promesas).
-- Sin él, las lecturas por rango de fecha hacían un recorrido completo y se pasaban del límite de tiempo.
-- Orden: después de 0048. Quién la ejecuta: el administrador (SQL Editor).

create index if not exists gestion_fecha_actividad_idx on public.gestion (fecha_actividad);
