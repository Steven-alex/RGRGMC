-- ============================================================
--  RED GLOBAL RESTAURACIÓN · REFUERZO DE SEGURIDAD
--  Ejecútalo después de schema.sql en Supabase > SQL Editor.
--  No borra ni cambia tus datos. Se puede ejecutar varias veces.
-- ============================================================
begin;

-- ------------------------------------------------------------
--  1. VISITANTES SIN SESIÓN: ningún acceso a tablas ni funciones
-- ------------------------------------------------------------
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon;

-- Red del líder que inició sesión (no acepta la red de otra persona)
create or replace function public.mi_red() returns setof uuid
language sql stable security definer set search_path = public as $$
  select descendientes(mi_persona())
$$;

-- Avisa de cédulas repetidas sin revelar datos de otras iglesias
create or replace function public.cedula_registrada(ced text, excluir uuid default null) returns text
language sql stable security definer set search_path = public as $$
  select case when p.id in (select personas_visibles())
              then trim(p.nombres || ' ' || p.apellidos) || coalesce(' (' || i.nombre || ')', '')
              else 'pertenece a otra persona de la red. Consulta al administrador' end
  from personas p left join iglesias i on i.id = p.iglesia_id
  where mi_rol() is not null and p.cedula = trim(ced) and trim(ced) <> ''
    and (excluir is null or p.id <> excluir)
  limit 1
$$;

-- ------------------------------------------------------------
--  2. BITÁCORA: quién cambió qué y cuándo (nadie puede alterarla)
-- ------------------------------------------------------------
alter table public.usuarios add column if not exists modificado_por uuid;

create table if not exists public.bitacora (
  id bigint generated always as identity primary key,
  fecha timestamptz not null default now(),
  usuario_id uuid,
  usuario text not null,
  operacion text not null,
  tabla text not null,
  registro_id uuid,
  detalle text not null default '',
  cambios jsonb not null default '{}'
);
create index if not exists bitacora_fecha_idx on public.bitacora (fecha desc);
alter table public.bitacora enable row level security;
revoke all on public.bitacora from anon, authenticated;
grant select on public.bitacora to authenticated;
drop policy if exists leer on public.bitacora;
create policy leer on public.bitacora for select to authenticated using (public.es_admin());

create or replace function public.tg_bitacora() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  d jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  dif jsonb := '{}'; quien uuid; quien_nombre text; det text;
begin
  -- Los recálculos automáticos de etapa y perfil no se anotan
  if coalesce(current_setting('app.recalc', true), '') = '1' then return null; end if;
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k, jsonb_build_object('antes', a -> k, 'ahora', d -> k)), '{}') into dif
    from jsonb_object_keys(d) k
    where a -> k is distinct from d -> k and k not in ('actualizado', 'ultimo_acceso', 'modificado_por');
    if dif = '{}' then return null; end if;
  elsif tg_op = 'DELETE' then
    dif := a;
  end if;
  quien := coalesce(auth.uid(), case when tg_table_name = 'usuarios' then (r ->> 'modificado_por')::uuid end);
  select u.usuario into quien_nombre from usuarios u where u.id = quien;
  if tg_table_name = 'personas' then det := trim((r ->> 'nombres') || ' ' || (r ->> 'apellidos'));
  elsif r ? 'persona_id' and tg_table_name <> 'usuarios' then
    select trim(p.nombres || ' ' || p.apellidos) into det from personas p where p.id = (r ->> 'persona_id')::uuid;
  else det := r ->> 'nombre'; end if;
  insert into bitacora (usuario_id, usuario, operacion, tabla, registro_id, detalle, cambios)
  values (quien, coalesce(quien_nombre, 'sistema'),
          case tg_op when 'INSERT' then 'Creó' when 'UPDATE' then 'Modificó' else 'Eliminó' end,
          tg_table_name, (r ->> 'id')::uuid, coalesce(det, ''), dif);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['personas','usuarios','iglesias','zonas','pilares','etapas','perfiles','hitos','avances','hitos_persona'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format('create trigger bitacora after insert or update or delete on public.%I for each row execute function public.tg_bitacora()', t);
  end loop;
  -- En asistencia solo se anotan correcciones y borrados
  execute 'drop trigger if exists bitacora on public.asistencias';
  execute 'create trigger bitacora after update or delete on public.asistencias for each row execute function public.tg_bitacora()';
end $$;

-- ------------------------------------------------------------
--  3. REGLAS MÁS ESTRICTAS
-- ------------------------------------------------------------
do $$
declare t text;
begin
  -- La ruta solo la ven usuarios activos de la app
  foreach t in array array['pilares', 'etapas', 'perfiles', 'hitos'] loop
    execute format('drop policy if exists leer on public.%I', t);
    execute format('create policy leer on public.%I for select to authenticated using (public.mi_rol() is not null)', t);
  end loop;
  -- Un líder no puede registrarse avances, asistencia ni hitos a sí mismo
  foreach t in array array['avances', 'asistencias', 'hitos_persona'] loop
    execute format('drop policy if exists no_a_si_mismo_crear on public.%I', t);
    execute format('drop policy if exists no_a_si_mismo_editar on public.%I', t);
    execute format('drop policy if exists no_a_si_mismo_borrar on public.%I', t);
    execute format('create policy no_a_si_mismo_crear on public.%I as restrictive for insert to authenticated
      with check (public.mi_rol() <> ''LIDER'' or persona_id is distinct from public.mi_persona())', t);
    execute format('create policy no_a_si_mismo_editar on public.%I as restrictive for update to authenticated
      using (public.mi_rol() <> ''LIDER'' or persona_id is distinct from public.mi_persona())', t);
    execute format('create policy no_a_si_mismo_borrar on public.%I as restrictive for delete to authenticated
      using (public.mi_rol() <> ''LIDER'' or persona_id is distinct from public.mi_persona())', t);
  end loop;
end $$;

drop policy if exists leer on public.personas;
create policy leer on public.personas for select to authenticated using (
  public.es_admin()
  or (public.mi_rol() in ('SUPERVISOR', 'PASTOR') and iglesia_id in (select public.iglesias_visibles()))
  or (public.mi_rol() = 'LIDER' and iglesia_id = public.mi_iglesia() and (
        id = public.mi_persona()
        or discipulador_id = public.mi_persona()
        or discipulador_id in (select public.mi_red())))
);

-- Los usuarios solo se crean o editan con la Edge Function
revoke insert, update, delete, truncate on public.usuarios from authenticated;

-- ------------------------------------------------------------
--  4. FUNCIONES: cerradas por defecto, abiertas solo las necesarias
-- ------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'mi_rol','es_admin','mi_iglesia','mi_persona','iglesias_visibles','descendientes','mi_red',
             'personas_visibles','puede_escribir_persona','recalcular_persona','recalcular_todo_interno',
             'recalcular_todo','hay_usuarios','registrar_acceso','marcar_clave_cambiada','cedula_registrada',
             'tg_personas_proteger','tg_personas_recalcular','tg_avances_recalcular','tg_ruta_recalcular','tg_bitacora') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.firma);
  end loop;
end $$;
grant execute on function
  public.mi_rol(), public.es_admin(), public.mi_iglesia(), public.mi_persona(), public.iglesias_visibles(), public.mi_red(),
  public.personas_visibles(), public.puede_escribir_persona(uuid, uuid), public.recalcular_todo(),
  public.registrar_acceso(), public.marcar_clave_cambiada(), public.cedula_registrada(text, uuid)
to authenticated;
grant execute on function public.hay_usuarios() to anon, authenticated;

commit;
notify pgrst, 'reload schema';
