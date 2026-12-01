-- 0054_coreo_periodo.sql
-- Qué hace: las coreografías y la cosecha FPD quedan marcadas con su periodo (AAAA-MM). Antes la carga borraba
-- la tabla entera, así que un mes sin episodios dejaba visibles los del mes anterior. Ahora cada carga reemplaza
-- solo las filas de su periodo.
-- Episodios: periodo = mes de entrada. Cosecha FPD: periodo = mes de la fecha de evaluación.
-- Orden: después de 0053. Quién la ejecuta: el administrador.

alter table public.coreo_episodio add column if not exists periodo text;
alter table public.coreo_fpd add column if not exists periodo text;

update public.coreo_episodio set periodo = to_char(fecha_entrada, 'YYYY-MM') where periodo is null;
update public.coreo_fpd set periodo = to_char(coalesce(fecha_evaluacion, primera_cuota), 'YYYY-MM') where periodo is null;

create index if not exists coreo_episodio_periodo_idx on public.coreo_episodio (periodo);
create index if not exists coreo_fpd_periodo_idx on public.coreo_fpd (periodo);
