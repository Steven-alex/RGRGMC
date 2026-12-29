-- ============================================================
--  RED GLOBAL RESTAURACIÓN · DEVOCIONAL DIARIO Y CONÓCENOS
--  Ejecútalo después de 04-avisos-push.sql en Supabase > SQL Editor.
--  (05-correo.sql puede quedar pendiente.)
--  No borra tus datos. Se puede ejecutar varias veces.
-- ============================================================
do $$ begin
  if to_regclass('public.config_privada') is null then
    raise exception 'Primero ejecuta 03-miembros.sql y 04-avisos-push.sql, y después este archivo';
  end if;
end $$;
begin;

create or replace function public.hoy_red() returns date
language sql stable set search_path = public as $$ select (now() at time zone 'America/Caracas')::date $$;

-- ------------------------------------------------------------
--  1. DEVOCIONALES: uno por día, se pueden dejar programados
-- ------------------------------------------------------------
create table if not exists public.devocionales (
  id uuid primary key default gen_random_uuid(),
  fecha date not null unique,
  titulo text not null,
  cita text not null default '',
  versiculo text not null default '',
  contenido text not null,
  oracion text not null default '',
  autor text not null default '',
  publicado boolean not null default true,
  avisado_en timestamptz,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.devocionales enable row level security;
revoke all on public.devocionales from anon;
grant select, insert, update, delete on public.devocionales to authenticated;
drop policy if exists leer on public.devocionales;
drop policy if exists admin on public.devocionales;
-- Los programados para otro día solo los ve el administrador
create policy leer on public.devocionales for select to authenticated using (public.mi_rol() is not null and publicado and fecha <= public.hoy_red());
create policy admin on public.devocionales for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- ------------------------------------------------------------
--  2. CONÓCENOS: visible para todos, también sin iniciar sesión
-- ------------------------------------------------------------
create table if not exists public.red_info (
  clave text primary key check (clave in ('quienes', 'mision', 'vision')),
  texto text not null default ''
);
create table if not exists public.programas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text not null default '',
  direccion text not null default '',
  telefono text not null default '',
  enlace text not null default '' check (enlace = '' or enlace ~* '^https?://'),
  orden int not null default 0,
  activo boolean not null default true
);
alter table public.red_info enable row level security;
alter table public.programas enable row level security;
revoke all on public.red_info, public.programas from anon;
grant select on public.red_info, public.programas to anon;
grant select, insert, update, delete on public.red_info, public.programas to authenticated;
drop policy if exists leer on public.red_info;
drop policy if exists admin on public.red_info;
drop policy if exists leer on public.programas;
drop policy if exists admin on public.programas;
create policy leer on public.red_info for select to anon, authenticated using (true);
create policy admin on public.red_info for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy leer on public.programas for select to anon, authenticated using (activo);
create policy admin on public.programas for all to authenticated using (public.es_admin()) with check (public.es_admin());

insert into public.programas (nombre, orden)
  select v.nombre, v.orden from (values ('Centros Médicos Wesley', 1), ('Seminario Wesleyano de Venezuela', 2)) v(nombre, orden)
  where not exists (select 1 from public.programas);

do $$ declare t text; begin
  foreach t in array array['devocionales', 'red_info', 'programas'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format('create trigger bitacora after insert or update or delete on public.%I for each row execute function public.tg_bitacora()', t);
  end loop;
end $$;

-- ------------------------------------------------------------
--  3. AVISO DIARIO A TODOS, DESDE LAS 6:00 A. M. (VENEZUELA)
-- ------------------------------------------------------------
create or replace function public.avisar_devocional() returns int
language plpgsql security definer set search_path = public as $$
declare d devocionales; n int;
begin
  if extract(hour from now() at time zone 'America/Caracas') < 6 then return 0; end if;
  select * into d from devocionales where fecha = hoy_red() and publicado and avisado_en is null for update skip locked;
  if not found then return 0; end if;
  -- Los avisos de devocionales viejos se borran para no llenar la base
  delete from notificaciones where tipo = 'devocional';
  insert into notificaciones (usuario_id, tipo, titulo, texto)
    select id, 'devocional', 'Devocional de hoy', d.titulo || case when d.cita <> '' then ' · ' || d.cita else '' end
    from usuarios where activo;
  get diagnostics n = row_count;
  update devocionales set avisado_en = now() where id = d.id;
  return n;
end $$;

-- La app la llama al guardar, por si el devocional de hoy se publica después de las 6
create or replace function public.publicar_devocional() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  return avisar_devocional();
end $$;

-- Llave con la que el reloj de la base le pide a la función que envíe los avisos
insert into public.config_privada (clave, valor) values
  ('llave_reloj', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  ('url_funcion', 'https://nqcglqzwraykctdqktvo.supabase.co/functions/v1/admin-usuarios')
on conflict (clave) do nothing;

create or replace function public.reloj_avisos() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform avisar_devocional();
  if exists (select 1 from notificaciones where not enviada) then
    perform net.http_post(
      url := (select valor from config_privada where clave = 'url_funcion'),
      body := jsonb_build_object('accion', 'despachar', 'llave', (select valor from config_privada where clave = 'llave_reloj')),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 60000);
  end if;
end $$;

revoke execute on function public.hoy_red(), public.avisar_devocional(), public.publicar_devocional(), public.reloj_avisos() from public, anon, authenticated;
grant execute on function public.hoy_red(), public.publicar_devocional() to authenticated;

commit;
notify pgrst, 'reload schema';

-- El reloj revisa cada hora, de 6 a. m. a 7 p. m. de Venezuela; si una hora falla, lo intenta en la siguiente
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
select cron.schedule('rgr-avisos', '0 10-23 * * *', 'select public.reloj_avisos()');
select 'Listo: devocionales, Conócenos y aviso diario activados' as resultado;
