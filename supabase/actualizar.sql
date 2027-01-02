-- ============================================================
--  RED GLOBAL RESTAURACIÓN · ACTUALIZACIÓN COMPLETA
--  Un solo código: pégalo entero en Supabase > SQL Editor > Run.
--  No borra tus datos. Se puede repetir las veces que haga falta.
--  (Se genera con unir.sh a partir de los archivos 03 al 09.)
-- ============================================================


-- >>>>>> 03-miembros.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · MIEMBROS, EVENTOS, CARNET Y AVISOS
--  Ejecútalo después de 02-seguridad.sql en Supabase > SQL Editor.
--  No borra tus datos. Se puede ejecutar varias veces.
-- ============================================================
begin;

-- ------------------------------------------------------------
--  1. NUEVO TIPO DE USUARIO: MIEMBRO (se registra solo, sin cargo)
-- ------------------------------------------------------------
alter table public.usuarios drop constraint if exists usuarios_rol_check;
alter table public.usuarios add constraint usuarios_rol_check
  check (rol in ('ADMIN', 'SUPERVISOR', 'PASTOR', 'LIDER', 'MIEMBRO'));

-- Quien se registra todavía no ha elegido iglesia
alter table public.personas alter column iglesia_id drop not null;
alter table public.personas add column if not exists codigo text;
alter table public.personas add column if not exists foto_en timestamptz;
alter table public.personas add column if not exists origen text not null default 'equipo';
alter table public.personas add column if not exists atendida boolean not null default true;

create sequence if not exists public.personas_codigo_seq;
select set_config('app.recalc', '1', true);
update public.personas p set codigo = 'RGR' || lpad(nextval('public.personas_codigo_seq')::text, 6, '0')
  from (select id from public.personas where codigo is null order by creado) x where x.id = p.id;
select set_config('app.recalc', '', true);
create unique index if not exists personas_codigo_uk on public.personas (codigo);
create index if not exists personas_atender_idx on public.personas (iglesia_id) where not atendida;

create or replace function public.tg_personas_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := mi_rol();
begin
  if coalesce(current_setting('app.recalc', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.etapa_actual_id := null;
    new.creado_por := auth.uid();
    new.creado := now();
    new.codigo := 'RGR' || lpad(nextval('personas_codigo_seq')::text, 6, '0');
    if r is not null then new.origen := 'equipo'; new.atendida := true; end if;
    if r = 'LIDER' then new.perfil_manual := false; end if;
    if not new.perfil_manual then new.perfil_id := null; end if;
  else
    new.etapa_actual_id := old.etapa_actual_id;
    new.creado_por := old.creado_por;
    new.creado := old.creado;
    new.codigo := old.codigo;
    new.origen := old.origen;
    if r in ('LIDER', 'MIEMBRO') then
      new.perfil_manual := old.perfil_manual;
      new.perfil_id := old.perfil_id;
    elsif not new.perfil_manual then
      new.perfil_id := old.perfil_id; -- lo recalcula el sistema
    end if;
    -- Al asignarle un líder deja de estar "por atender"
    if new.discipulador_id is not null and old.discipulador_id is null then new.atendida := true; end if;
    if new.discipulador_id is not null then
      if new.discipulador_id = new.id then
        raise exception 'Una persona no puede ser su propio discipulador';
      end if;
      if new.discipulador_id in (select descendientes(new.id)) then
        raise exception 'Ese discipulador está dentro de la red de esta persona (se formaría un ciclo)';
      end if;
    end if;
  end if;
  new.actualizado := now();
  return new;
end $$;

-- "Visitante" pasa a ser el estatus inicial; "Nuevo creyente" se gana al iniciar la ruta
do $$
declare v_etapa uuid;
begin
  if exists (select 1 from perfiles where lower(nombre) = 'visitante') then return; end if;
  select e.id into v_etapa from etapas e join pilares p on p.id = e.pilar_id
    where e.activo and p.activo order by p.orden, e.orden limit 1;
  if v_etapa is not null then
    update perfiles set etapa_requerida_id = v_etapa, criterio = 'inicia' where etapa_requerida_id is null;
  end if;
  insert into perfiles (nombre, color, orden) values ('Visitante', '#64748b', 0);
end $$;

-- ------------------------------------------------------------
--  2. EVENTOS
-- ------------------------------------------------------------
create table if not exists public.eventos (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  descripcion text not null default '',
  fecha date not null,
  hora time,
  lugar text not null default '',
  iglesia_id uuid references public.iglesias(id) on delete cascade, -- vacío = toda la red
  publicado boolean not null default true,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists eventos_fecha_idx on public.eventos (fecha);
alter table public.eventos enable row level security;
revoke all on public.eventos from anon;
grant select, insert, update, delete on public.eventos to authenticated;
drop policy if exists leer on public.eventos;
drop policy if exists escribir on public.eventos;
create policy leer on public.eventos for select to authenticated using (public.mi_rol() is not null and publicado);
create policy escribir on public.eventos for all to authenticated
  using (public.es_admin() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()))
  with check (public.es_admin() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()));
drop trigger if exists bitacora on public.eventos;

-- La bitácora muestra el título de los eventos
create or replace function public.tg_bitacora() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  d jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  dif jsonb := '{}'; quien uuid; quien_nombre text; det text;
begin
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
  else det := coalesce(r ->> 'nombre', r ->> 'titulo'); end if;
  insert into bitacora (usuario_id, usuario, operacion, tabla, registro_id, detalle, cambios)
  values (quien, coalesce(quien_nombre, 'sistema'),
          case tg_op when 'INSERT' then 'Creó' when 'UPDATE' then 'Modificó' else 'Eliminó' end,
          tg_table_name, (r ->> 'id')::uuid, coalesce(det, ''), dif);
  return null;
end $$;
create trigger bitacora after insert or update or delete on public.eventos
  for each row execute function public.tg_bitacora();

-- ------------------------------------------------------------
--  3. AVISOS DENTRO DE LA APP
-- ------------------------------------------------------------
create table if not exists public.notificaciones (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  tipo text not null,
  titulo text not null,
  texto text not null default '',
  persona_id uuid references public.personas(id) on delete cascade,
  leida boolean not null default false,
  creado timestamptz not null default now()
);
create index if not exists notificaciones_usuario_idx on public.notificaciones (usuario_id, id desc);
alter table public.notificaciones enable row level security;
revoke all on public.notificaciones from anon, authenticated;
grant select on public.notificaciones to authenticated;
grant update (leida) on public.notificaciones to authenticated;
drop policy if exists mias on public.notificaciones;
drop policy if exists marcar on public.notificaciones;
create policy mias on public.notificaciones for select to authenticated using (usuario_id = auth.uid());
create policy marcar on public.notificaciones for update to authenticated using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());

-- Al asignar un líder se avisa al líder y a la persona
create or replace function public.tg_personas_avisar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_persona text := trim(new.nombres || ' ' || new.apellidos); v_lider text;
begin
  -- La cuenta de un miembro sigue a la iglesia de su ficha
  if new.iglesia_id is distinct from old.iglesia_id then
    update usuarios set iglesia_id = new.iglesia_id where persona_id = new.id and rol = 'MIEMBRO';
  end if;
  if new.discipulador_id is not null and new.discipulador_id is distinct from old.discipulador_id then
    select trim(nombres || ' ' || apellidos) into v_lider from personas where id = new.discipulador_id;
    insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
      select id, 'asignado', 'Tienes una persona nueva a tu cargo', v_persona, new.id
      from usuarios where persona_id = new.discipulador_id and activo and rol <> 'MIEMBRO' and id is distinct from auth.uid();
    insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
      select id, 'lider', 'Ya tienes quien te acompañe', v_lider || ' caminará contigo en tu discipulado', new.id
      from usuarios where persona_id = new.id and activo;
  end if;
  return null;
end $$;
drop trigger if exists personas_avisar on public.personas;
create trigger personas_avisar after update of discipulador_id, iglesia_id on public.personas
  for each row execute function public.tg_personas_avisar();

-- ------------------------------------------------------------
--  4. LO QUE CADA PERSONA PUEDE VER Y EDITAR DE SÍ MISMA
--     (nunca ve las notas de sus líderes)
-- ------------------------------------------------------------
create or replace function public.mi_ficha() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', p.codigo, 'nombres', p.nombres, 'apellidos', p.apellidos, 'cedula', p.cedula, 'sexo', p.sexo,
    'fechaNacimiento', p.fecha_nacimiento, 'telefono', p.telefono, 'email', p.email, 'direccion', p.direccion,
    'fotoEn', p.foto_en, 'iglesiaId', p.iglesia_id, 'iglesia', i.nombre, 'atendida', p.atendida,
    'perfil', pf.nombre, 'perfilColor', pf.color, 'etapa', e.nombre, 'pilar', pl.nombre,
    'lider', trim(l.nombres || ' ' || l.apellidos),
    'puedeCambiarIglesia', mi_rol() = 'MIEMBRO' and (p.iglesia_id is null or not p.atendida))
  from personas p
  left join iglesias i on i.id = p.iglesia_id
  left join perfiles pf on pf.id = p.perfil_id
  left join etapas e on e.id = p.etapa_actual_id
  left join pilares pl on pl.id = e.pilar_id
  left join personas l on l.id = p.discipulador_id
  where p.id = mi_persona()
$$;

create or replace function public.guardar_mi_perfil(d jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid := mi_persona(); v_ced text := left(trim(coalesce(d ->> 'cedula', '')), 20); v_nom text := left(trim(coalesce(d ->> 'nombres', '')), 80);
begin
  if v_id is null then raise exception 'Tu usuario no tiene una ficha vinculada'; end if;
  if v_nom = '' then raise exception 'El nombre es obligatorio'; end if;
  if v_ced <> '' and exists (select 1 from personas where cedula = v_ced and id <> v_id) then
    raise exception 'Esa cédula ya está registrada. Pide a tu pastor que vincule tu ficha';
  end if;
  update personas set
    nombres = v_nom, apellidos = left(trim(coalesce(d ->> 'apellidos', '')), 80), cedula = v_ced,
    sexo = case when d ->> 'sexo' in ('Masculino', 'Femenino') then d ->> 'sexo' else '' end,
    fecha_nacimiento = nullif(d ->> 'fechaNacimiento', '')::date,
    telefono = left(trim(coalesce(d ->> 'telefono', '')), 30), email = left(trim(coalesce(d ->> 'email', '')), 120),
    direccion = left(trim(coalesce(d ->> 'direccion', '')), 250)
  where id = v_id;
  update usuarios set nombre = (select trim(nombres || ' ' || apellidos) from personas where id = v_id) where id = auth.uid();
  return mi_ficha();
end $$;

create or replace function public.iglesias_publicas() returns table (id uuid, nombre text, ciudad text)
language sql stable security definer set search_path = public as $$
  select i.id, i.nombre, i.ciudad from iglesias i where i.activo and mi_rol() is not null order by i.nombre
$$;

-- La persona elige su iglesia y se avisa a sus pastores (o al admin si no hay)
create or replace function public.elegir_iglesia(ig uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p personas; v_ig text; v_n int;
begin
  select * into p from personas where id = mi_persona() for update;
  if not found or mi_rol() <> 'MIEMBRO' then raise exception 'No tienes permiso para esta acción'; end if;
  select nombre into v_ig from iglesias where id = ig and activo;
  if v_ig is null then raise exception 'Iglesia no válida'; end if;
  if p.iglesia_id = ig then return mi_ficha(); end if;
  if p.iglesia_id is not null and p.atendida then raise exception 'Para cambiar de iglesia habla con tu pastor'; end if;
  delete from notificaciones where persona_id = p.id and tipo = 'nuevo' and not leida;
  update personas set iglesia_id = ig, atendida = false where id = p.id;
  insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, 'nuevo', 'Persona nueva en ' || v_ig, trim(p.nombres || ' ' || p.apellidos) || ' se registró. Asígnale un líder', p.id
    from usuarios where activo and rol = 'PASTOR' and iglesia_id = ig;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
      select id, 'nuevo', 'Persona nueva en ' || v_ig, trim(p.nombres || ' ' || p.apellidos) || ' se registró y esa iglesia no tiene pastor con usuario', p.id
      from usuarios where activo and rol = 'ADMIN';
  end if;
  return mi_ficha();
end $$;

-- Admin, supervisor o pastor sin ficha: crea la suya para tener carnet
create or replace function public.crear_mi_ficha() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u usuarios; v_id uuid;
begin
  select * into u from usuarios where id = auth.uid() and activo and rol in ('ADMIN', 'SUPERVISOR', 'PASTOR') for update;
  if not found or u.persona_id is not null then raise exception 'No tienes permiso para esta acción'; end if;
  insert into personas (iglesia_id, nombres) values (u.iglesia_id, u.nombre) returning id into v_id;
  update usuarios set persona_id = v_id where id = u.id;
  return mi_ficha();
end $$;

-- ------------------------------------------------------------
--  5. ATENDER A LOS NUEVOS (pastor, supervisor o admin)
-- ------------------------------------------------------------
create or replace function public.puede_atender(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() in ('ADMIN', 'SUPERVISOR', 'PASTOR'), false) and pid in (select personas_visibles())
$$;

create or replace function public.asignar_nuevo(pid uuid, lider uuid, etapa uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not puede_atender(pid) then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from personas l join personas p on p.id = pid and p.iglesia_id = l.iglesia_id where l.id = lider and l.estado = 'Activo') then
    raise exception 'El líder debe ser de la misma iglesia';
  end if;
  update personas set discipulador_id = lider, atendida = true where id = pid;
  if etapa is not null then
    insert into avances (persona_id, etapa_id, estado, fecha_inicio) values (pid, etapa, 'En curso', current_date)
    on conflict (persona_id, etapa_id) do nothing;
  end if;
  update notificaciones set leida = true where persona_id = pid and tipo = 'nuevo';
end $$;

create or replace function public.rechazar_nuevo(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_ig text;
begin
  if not puede_atender(pid) or not exists (select 1 from personas where id = pid and not atendida) then
    raise exception 'No tienes permiso para esta acción';
  end if;
  select i.nombre into v_ig from personas p join iglesias i on i.id = p.iglesia_id where p.id = pid;
  update personas set iglesia_id = null, atendida = true where id = pid;
  delete from notificaciones where persona_id = pid and tipo = 'nuevo';
  insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, 'iglesia', 'Revisa tu iglesia', v_ig || ' no te encontró en su congregación. Elige de nuevo a cuál asistes', pid
    from usuarios where persona_id = pid and activo;
end $$;

-- La persona ya tenía ficha cargada por el equipo: se une su cuenta a esa ficha
create or replace function public.vincular_ficha(nueva uuid, existente uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n personas; e personas;
begin
  if nueva = existente or not puede_atender(nueva) or not puede_atender(existente) then raise exception 'No tienes permiso para esta acción'; end if;
  select * into n from personas where id = nueva for update;
  select * into e from personas where id = existente for update;
  if n.origen <> 'app' or n.atendida then raise exception 'Solo se puede vincular a una persona recién registrada'; end if;
  if e.iglesia_id is distinct from n.iglesia_id then raise exception 'La ficha debe ser de la misma iglesia'; end if;
  if exists (select 1 from usuarios where persona_id = existente) then raise exception 'Esa ficha ya tiene un usuario'; end if;
  update usuarios set persona_id = existente, iglesia_id = e.iglesia_id where persona_id = nueva;
  delete from personas where id = nueva;
  update personas set telefono = case when telefono = '' then n.telefono else telefono end where id = existente;
  insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, 'iglesia', 'Tu ficha quedó vinculada', 'Tu pastor te confirmó. Revisa tu perfil y sube tu foto', existente
    from usuarios where persona_id = existente and activo;
end $$;

-- Un miembro no puede consultar cédulas de otros
create or replace function public.cedula_registrada(ced text, excluir uuid default null) returns text
language sql stable security definer set search_path = public as $$
  select case when p.id in (select personas_visibles())
              then trim(p.nombres || ' ' || p.apellidos) || coalesce(' (' || i.nombre || ')', '')
              else 'pertenece a otra persona de la red. Consulta al administrador' end
  from personas p left join iglesias i on i.id = p.iglesia_id
  where mi_rol() in ('ADMIN', 'SUPERVISOR', 'PASTOR', 'LIDER') and p.cedula = trim(ced) and trim(ced) <> ''
    and (excluir is null or p.id <> excluir)
  limit 1
$$;

-- ------------------------------------------------------------
--  6. FOTOS PRIVADAS (cada quien la suya; su equipo puede verla)
-- ------------------------------------------------------------
create or replace function public.puede_foto(archivo text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  if archivo !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then return false; end if;
  v_id := left(archivo, 36)::uuid;
  return v_id = mi_persona() or v_id in (select personas_visibles());
end $$;

create or replace function public.marcar_foto(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not puede_foto(pid::text || '.jpg') then raise exception 'No tienes permiso para esta acción'; end if;
  update personas set foto_en = now() where id = pid;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 524288, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 524288, allowed_mime_types = array['image/jpeg'];
drop policy if exists "rgr fotos ver" on storage.objects;
drop policy if exists "rgr fotos subir" on storage.objects;
drop policy if exists "rgr fotos cambiar" on storage.objects;
create policy "rgr fotos ver" on storage.objects for select to authenticated using (bucket_id = 'fotos' and public.puede_foto(name));
create policy "rgr fotos subir" on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and public.puede_foto(name));
create policy "rgr fotos cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.puede_foto(name)) with check (bucket_id = 'fotos' and public.puede_foto(name));

-- ------------------------------------------------------------
--  7. FRENO AL REGISTRO MASIVO (solo lo usa la Edge Function)
-- ------------------------------------------------------------
create table if not exists public.registros_intentos (
  id bigint generated always as identity primary key,
  origen text not null,
  fecha timestamptz not null default now()
);
alter table public.registros_intentos enable row level security;
revoke all on public.registros_intentos from anon, authenticated;
grant all on public.registros_intentos, public.eventos, public.notificaciones to service_role;

-- ------------------------------------------------------------
--  8. PERMISOS DE FUNCIONES
-- ------------------------------------------------------------
revoke execute on function
  public.mi_ficha(), public.guardar_mi_perfil(jsonb), public.iglesias_publicas(), public.elegir_iglesia(uuid), public.crear_mi_ficha(),
  public.puede_atender(uuid), public.asignar_nuevo(uuid, uuid, uuid), public.rechazar_nuevo(uuid), public.vincular_ficha(uuid, uuid),
  public.puede_foto(text), public.marcar_foto(uuid), public.tg_personas_avisar()
from public, anon, authenticated;
grant execute on function
  public.mi_ficha(), public.guardar_mi_perfil(jsonb), public.iglesias_publicas(), public.elegir_iglesia(uuid), public.crear_mi_ficha(),
  public.asignar_nuevo(uuid, uuid, uuid), public.rechazar_nuevo(uuid), public.vincular_ficha(uuid, uuid),
  public.puede_foto(text), public.marcar_foto(uuid)
to authenticated;

commit;
notify pgrst, 'reload schema';


-- >>>>>> 04-avisos-push.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · AVISOS AL TELÉFONO Y CALENDARIO
--  Ejecútalo después de 03-miembros.sql en Supabase > SQL Editor.
--  No borra tus datos. Se puede ejecutar varias veces.
-- ============================================================
do $$ begin
  if to_regclass('public.notificaciones') is null then
    raise exception 'Primero ejecuta 03-miembros.sql y después este archivo';
  end if;
end $$;
begin;

-- Llaves internas del servicio de avisos: solo las lee la Edge Function
create table if not exists public.config_privada (clave text primary key, valor text not null);
alter table public.config_privada enable row level security;
revoke all on public.config_privada from anon, authenticated;

-- Teléfonos y computadoras que activaron los avisos
create table if not exists public.push_suscripciones (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  creado timestamptz not null default now()
);
create index if not exists push_usuario_idx on public.push_suscripciones (usuario_id);
alter table public.push_suscripciones enable row level security;
revoke all on public.push_suscripciones from anon, authenticated;
grant all on public.config_privada, public.push_suscripciones to service_role;

-- Los avisos anteriores se dan por enviados; los nuevos quedan pendientes
alter table public.notificaciones add column if not exists enviada boolean not null default true;
alter table public.notificaciones alter column enviada set default false;
create index if not exists notificaciones_pendientes_idx on public.notificaciones (id) where not enviada;

alter table public.eventos add column if not exists hora_fin time;
alter table public.eventos add column if not exists avisado_en timestamptz;

create or replace function public.guardar_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if mi_rol() is null then raise exception 'No tienes permiso para esta acción'; end if;
  -- Solo los servicios oficiales de Google, Apple, Mozilla y Microsoft
  if length(p_endpoint) > 1000 or length(p_p256dh) > 120 or length(p_auth) > 60 or p_endpoint !~
     '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/' then
    raise exception 'Este navegador no admite avisos';
  end if;
  insert into push_suscripciones (usuario_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- Máximo 10 equipos por persona
  delete from push_suscripciones where usuario_id = auth.uid() and id not in
    (select id from push_suscripciones where usuario_id = auth.uid() order by id desc limit 10);
end $$;

create or replace function public.quitar_push(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_suscripciones where endpoint = p_endpoint and usuario_id = auth.uid()
$$;

-- Avisa de un evento una sola vez: a toda la red o a la iglesia que lo organiza
create or replace function public.avisar_evento(eid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare e eventos; n int;
begin
  select * into e from eventos where id = eid for update;
  if not found or not coalesce(es_admin() or (mi_rol() = 'PASTOR' and e.iglesia_id = mi_iglesia()), false) then
    raise exception 'No tienes permiso para esta acción';
  end if;
  if e.avisado_en is not null or not e.publicado or e.fecha < (now() at time zone 'America/Caracas')::date then return 0; end if;
  insert into notificaciones (usuario_id, tipo, titulo, texto)
    select u.id, 'evento', e.titulo,
           to_char(e.fecha, 'DD/MM/YYYY') || coalesce(' a las ' || to_char(e.hora, 'FMHH12:MI') || case when e.hora < '12:00' then ' a. m.' else ' p. m.' end, '')
           || case when e.lugar <> '' then ' · ' || e.lugar else '' end
    from usuarios u where u.activo and u.id <> auth.uid() and (e.iglesia_id is null or u.iglesia_id = e.iglesia_id);
  get diagnostics n = row_count;
  update eventos set avisado_en = now() where id = eid;
  return n;
end $$;

-- La Edge Function toma los avisos pendientes por tandas, sin repetir ninguno
create or replace function public.tomar_avisos(cuantos int)
returns table (aviso_id bigint, tipo text, titulo text, texto text, suscripcion_id bigint, endpoint text, p256dh text, auth text, tomados int)
language sql security definer set search_path = public as $$
  with t as (
    update notificaciones n set enviada = true
    where n.id in (select x.id from notificaciones x where not x.enviada order by x.id limit cuantos for update skip locked)
    returning n.id, n.usuario_id, n.tipo, n.titulo, n.texto, n.leida, n.creado
  ), c as (select count(*)::int as total from t)
  select t.id, t.tipo, t.titulo, t.texto, s.id, s.endpoint, s.p256dh, s.auth, c.total
  from c left join (t join usuarios u on u.id = t.usuario_id and u.activo join push_suscripciones s on s.usuario_id = u.id)
    on not t.leida and t.creado > now() - interval '1 day'
$$;

revoke execute on function public.guardar_push(text, text, text), public.quitar_push(text), public.avisar_evento(uuid), public.tomar_avisos(int) from public, anon, authenticated;
grant execute on function public.guardar_push(text, text, text), public.quitar_push(text), public.avisar_evento(uuid) to authenticated;
grant execute on function public.tomar_avisos(int) to service_role;

commit;
notify pgrst, 'reload schema';


-- >>>>>> 05-correo.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · CORREO CONFIRMADO Y RECUPERAR CLAVE
--  Ejecútalo después de 04-avisos-push.sql en Supabase > SQL Editor.
--  No borra tus datos. Se puede ejecutar varias veces.
-- ============================================================
do $$ begin
  if to_regclass('public.push_suscripciones') is null then
    raise exception 'Primero ejecuta 03-miembros.sql y 04-avisos-push.sql, y después este archivo';
  end if;
end $$;
begin;

-- Solo se guarda aquí un correo que la persona ya confirmó con un código
alter table public.usuarios add column if not exists correo text not null default '';
create index if not exists usuarios_correo_idx on public.usuarios (correo) where correo <> '';

-- Códigos enviados: se guarda su huella, nunca el código
create table if not exists public.codigos_correo (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  tipo text not null check (tipo in ('correo', 'clave')),
  correo text not null,
  huella text not null,
  intentos int not null default 0,
  usado boolean not null default false,
  expira timestamptz not null default now() + interval '15 minutes',
  creado timestamptz not null default now()
);
create index if not exists codigos_usuario_idx on public.codigos_correo (usuario_id, id desc);
create index if not exists codigos_creado_idx on public.codigos_correo (creado);
alter table public.codigos_correo enable row level security;
revoke all on public.codigos_correo from anon, authenticated;
grant all on public.codigos_correo to service_role;

-- Reserva un envío si no se pasó de los límites: 4 por hora por persona y 400 al día en total
create or replace function public.crear_codigo(p_usuario uuid, p_tipo text, p_correo text, p_huella text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(727274);
  delete from codigos_correo where creado < now() - interval '1 day';
  if (select count(*) from codigos_correo) >= 400
     or (select count(*) from codigos_correo where usuario_id = p_usuario and creado > now() - interval '1 hour') >= 4 then
    return false;
  end if;
  update codigos_correo set usado = true where usuario_id = p_usuario and tipo = p_tipo and not usado;
  insert into codigos_correo (usuario_id, tipo, correo, huella) values (p_usuario, p_tipo, p_correo, p_huella);
  return true;
end $$;

-- Comprueba un código: sirve una vez, vence en 15 minutos y admite 5 intentos
create or replace function public.usar_codigo(p_usuario uuid, p_tipo text, p_huella text) returns text
language plpgsql security definer set search_path = public as $$
declare c codigos_correo;
begin
  select * into c from codigos_correo where usuario_id = p_usuario and tipo = p_tipo and not usado order by id desc limit 1 for update;
  if not found or c.expira < now() or c.intentos >= 5 then return null; end if;
  if c.huella <> p_huella then
    update codigos_correo set intentos = intentos + 1 where id = c.id;
    return null;
  end if;
  update codigos_correo set usado = true where id = c.id;
  if p_tipo = 'correo' then
    -- Los códigos de clave enviados a un correo anterior dejan de servir
    update codigos_correo set usado = true where usuario_id = p_usuario and tipo = 'clave';
    update usuarios set correo = c.correo, modificado_por = p_usuario where id = p_usuario;
    update personas set email = c.correo where email = '' and id = (select persona_id from usuarios where id = p_usuario);
  end if;
  return c.correo;
end $$;

revoke execute on function public.crear_codigo(uuid, text, text, text), public.usar_codigo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crear_codigo(uuid, text, text, text), public.usar_codigo(uuid, text, text) to service_role;

commit;
notify pgrst, 'reload schema';


-- >>>>>> 06-contenido.sql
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


-- >>>>>> 07-cargos.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · CARGOS, GRUPOS Y FLUJO DE TRABAJO
--  Ejecútalo después de 06-contenido.sql en Supabase > SQL Editor.
--  (05-correo.sql puede quedar pendiente.)
--  No borra tus datos. Se puede ejecutar varias veces.
-- ============================================================
do $$ begin
  if to_regclass('public.devocionales') is null then
    raise exception 'Primero ejecuta 06-contenido.sql y después este archivo';
  end if;
end $$;
begin;

-- ------------------------------------------------------------
--  1. TABLAS
-- ------------------------------------------------------------
-- Una persona puede tener varios cargos además de su rol
create table if not exists public.cargos (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  cargo text not null check (cargo in ('OBRERO_RED', 'OBRERO_LOCAL', 'CONSOLIDADOR', 'DEVOCIONAL')),
  pilar_id uuid references public.pilares(id) on delete cascade,
  iglesia_id uuid references public.iglesias(id) on delete cascade,
  creado timestamptz not null default now(),
  check ((cargo in ('OBRERO_RED', 'OBRERO_LOCAL')) = (pilar_id is not null)),
  check ((cargo in ('OBRERO_LOCAL', 'CONSOLIDADOR')) = (iglesia_id is not null))
);
create unique index if not exists cargos_red_uk on public.cargos (pilar_id) where cargo = 'OBRERO_RED';
create unique index if not exists cargos_local_uk on public.cargos (iglesia_id, pilar_id) where cargo = 'OBRERO_LOCAL';
create unique index if not exists cargos_simple_uk on public.cargos (usuario_id, cargo) where cargo in ('CONSOLIDADOR', 'DEVOCIONAL');
create index if not exists cargos_usuario_idx on public.cargos (usuario_id);

alter table public.usuarios add column if not exists principal boolean not null default false;
alter table public.etapas add column if not exists consolidacion boolean not null default false;
alter table public.etapas add column if not exists grupo_tipo text;
alter table public.personas add column if not exists pilar_id uuid references public.pilares(id) on delete set null;
alter table public.personas add column if not exists en_ruta boolean not null default true;
alter table public.personas add column if not exists asignada_en timestamptz;
alter table public.personas add column if not exists alerta_en timestamptz;
create index if not exists personas_pilar_idx on public.personas (pilar_id, iglesia_id);

-- Paso de un pilar a otro: lo aprueba el pastor
create table if not exists public.pases (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  de_pilar_id uuid references public.pilares(id) on delete cascade,
  a_pilar_id uuid not null references public.pilares(id) on delete cascade,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'devuelto')),
  nota text not null default '',
  resuelto_por uuid,
  resuelto_en timestamptz,
  creado timestamptz not null default now()
);
create unique index if not exists pases_pendiente_uk on public.pases (persona_id) where estado = 'pendiente';

create table if not exists public.seguimientos (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  fecha date not null default current_date,
  tipo text not null check (tipo in ('Llamada', 'Visita', 'Mensaje', 'Reunión')),
  contactada boolean not null default true,
  nota text not null default '' check (length(nota) <= 2000),
  creado_por uuid default auth.uid(),
  autor text not null default '',
  creado timestamptz not null default now()
);
create index if not exists seguimientos_persona_idx on public.seguimientos (persona_id, creado desc);

create table if not exists public.grupos (
  id uuid primary key default gen_random_uuid(),
  iglesia_id uuid not null references public.iglesias(id) on delete cascade,
  tipo text not null check (tipo in ('INTERES', 'ALCANCE', 'CONEXION')),
  nombre text not null,
  lider_id uuid references public.personas(id) on delete set null,
  dia text not null default '',
  hora time,
  lugar text not null default '',
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create index if not exists grupos_iglesia_idx on public.grupos (iglesia_id);
create table if not exists public.grupo_miembros (
  grupo_id uuid not null references public.grupos(id) on delete cascade,
  persona_id uuid not null references public.personas(id) on delete cascade,
  desde date not null default current_date,
  hasta date,
  primary key (grupo_id, persona_id)
);
create index if not exists grupo_miembros_persona_idx on public.grupo_miembros (persona_id) where hasta is null;
create table if not exists public.grupo_reuniones (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.grupos(id) on delete cascade,
  fecha date not null,
  tema text not null default '',
  novedades text not null default '',
  presentes int not null default 0,
  total int not null default 0,
  registrado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (grupo_id, fecha)
);
alter table public.asistencias add column if not exists grupo_id uuid references public.grupos(id) on delete set null;

-- ------------------------------------------------------------
--  2. QUIÉN ES QUIÉN
-- ------------------------------------------------------------
create or replace function public.primer_pilar() returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from pilares p where p.activo and exists (select 1 from etapas e where e.pilar_id = p.id and e.activo) order by p.orden limit 1
$$;

create or replace function public.tiene_cargo(c text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cargos g join usuarios u on u.id = g.usuario_id and u.activo where u.id = auth.uid() and g.cargo = c)
$$;

-- Iglesia y pilar de los que responde como obrero local
create or replace function public.mis_ambitos() returns table (iglesia_id uuid, pilar_id uuid)
language sql stable security definer set search_path = public as $$
  select g.iglesia_id, g.pilar_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo
  where u.id = auth.uid() and g.cargo = 'OBRERO_LOCAL'
$$;
create or replace function public.mis_pilares_red() returns setof uuid
language sql stable security definer set search_path = public as $$
  select g.pilar_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo where u.id = auth.uid() and g.cargo = 'OBRERO_RED'
$$;
create or replace function public.mis_grupos() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from grupos where activo and lider_id = mi_persona()
$$;
create or replace function public.es_equipo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() in ('ADMIN', 'SUPERVISOR', 'PASTOR'), false)
      or exists (select 1 from cargos g join usuarios u on u.id = g.usuario_id and u.activo where u.id = auth.uid() and g.cargo <> 'DEVOCIONAL')
      or exists (select 1 from mis_grupos())
$$;

create or replace function public.iglesias_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select i.id from iglesias i join usuarios u on u.id = auth.uid() and u.activo
  where u.rol = 'ADMIN'
     or (u.rol = 'SUPERVISOR' and i.zona_id = u.zona_id)
     or (u.rol = 'PASTOR' and i.id = u.iglesia_id)
     or (i.id = u.iglesia_id and es_equipo())
     or tiene_cargo('OBRERO_RED')
$$;

-- Personas que puede CORREGIR (nadie se califica a sí mismo, salvo pastor y admin)
create or replace function public.personas_editables() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare u usuarios;
begin
  select * into u from usuarios where id = auth.uid() and activo;
  if not found then return; end if;
  if u.rol = 'ADMIN' then return query select p.id from personas p; return; end if;
  if u.rol = 'PASTOR' then return query select p.id from personas p where p.iglesia_id = u.iglesia_id; end if;
  return query
    select p.id from personas p
    where p.id is distinct from u.persona_id and p.iglesia_id is not null and (
      (p.iglesia_id, p.pilar_id) in (select a.iglesia_id, a.pilar_id from mis_ambitos() a)
      or p.pilar_id in (select mis_pilares_red())
      -- El consolidador acompaña hasta que se completa Mi primer paso
      or (p.discipulador_id = u.persona_id and tiene_cargo('CONSOLIDADOR') and not exists (
            select 1 from avances v join etapas e on e.id = v.etapa_id and e.consolidacion
            where v.persona_id = p.id and v.estado = 'Completado')));
end $$;

-- Personas que puede VER: las que corrige, las de su zona (supervisor) y las de sus grupos (líder)
create or replace function public.personas_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select personas_editables()
  union
  select p.id from personas p join usuarios u on u.id = auth.uid() and u.activo and u.rol = 'SUPERVISOR'
    join iglesias i on i.id = p.iglesia_id and i.zona_id = u.zona_id
  union
  select m.persona_id from grupo_miembros m where m.hasta is null and m.grupo_id in (select mis_grupos())
    and m.persona_id is distinct from mi_persona()
$$;

create or replace function public.puede_escribir_persona(ig uuid, disc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select ig is not null and (es_admin() or (mi_rol() = 'PASTOR' and ig = mi_iglesia()) or ig in (select iglesia_id from mis_ambitos()))
$$;
-- Puede recibir y asignar personas nuevas
create or replace function public.puede_atender(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from personas p where p.id = pid and (
    es_admin() or (mi_rol() = 'PASTOR' and p.iglesia_id = mi_iglesia())
    or (p.iglesia_id, p.pilar_id) in (select a.iglesia_id, a.pilar_id from mis_ambitos() a)))
$$;
create or replace function public.puede_grupos(ig uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(es_admin() or (mi_rol() = 'PASTOR' and ig = mi_iglesia()) or ig in (select iglesia_id from mis_ambitos()), false)
$$;
create or replace function public.grupos_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select g.id from grupos g where puede_grupos(g.iglesia_id) or g.lider_id = mi_persona()
    or (mi_rol() = 'SUPERVISOR' and g.iglesia_id in (select iglesias_visibles())) or tiene_cargo('OBRERO_RED')
$$;

-- Lo que la app necesita saber para armar el menú de cada quien
create or replace function public.mis_permisos() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'principal', u.principal,
    'grupos', (select count(*) from mis_grupos()),
    'recibe', u.rol in ('ADMIN', 'PASTOR') or exists (select 1 from mis_ambitos() a where a.pilar_id = primer_pilar()),
    'cargos', coalesce((select jsonb_agg(jsonb_build_object('cargo', g.cargo, 'pilarId', g.pilar_id, 'pilar', p.nombre) order by g.cargo, p.orden)
               from cargos g left join pilares p on p.id = g.pilar_id where g.usuario_id = u.id), '[]'))
  from usuarios u where u.id = auth.uid() and u.activo
$$;

create or replace function public.avisar(destinos uuid[], p_tipo text, p_titulo text, p_texto text, pid uuid) returns int
language sql security definer set search_path = public as $$
  with x as (insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, p_tipo, p_titulo, p_texto, pid from usuarios where id = any (destinos) and activo and id is distinct from auth.uid() returning 1)
  select count(*)::int from x
$$;
create or replace function public.pastores_de(ig uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from usuarios where rol = 'PASTOR' and activo and iglesia_id = ig)
    then array(select id from usuarios where rol = 'PASTOR' and activo and iglesia_id = ig)
    else array(select id from usuarios where rol = 'ADMIN' and activo) end
$$;
create or replace function public.obrero_de(ig uuid, pil uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select array(select g.usuario_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo where g.cargo = 'OBRERO_LOCAL' and g.iglesia_id = ig and g.pilar_id = pil)
$$;

-- ------------------------------------------------------------
--  3. LA PERSONA: qué puede cambiar cada quien
-- ------------------------------------------------------------
create or replace function public.tg_personas_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := mi_rol(); libre boolean := auth.uid() is null; interno boolean := coalesce(current_setting('app.interno', true), '') = '1';
begin
  if coalesce(current_setting('app.recalc', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.etapa_actual_id := null;
    new.creado_por := auth.uid();
    new.creado := now();
    new.codigo := 'RGR' || lpad(nextval('personas_codigo_seq')::text, 6, '0');
    new.alerta_en := null;
    if not interno then
      new.en_ruta := true;
      if not libre then new.origen := 'equipo'; new.atendida := true; end if;
    end if;
    new.pilar_id := case when new.en_ruta then primer_pilar() end;
    new.asignada_en := case when new.discipulador_id is not null then now() end;
    if not libre and r not in ('ADMIN', 'PASTOR') then new.perfil_manual := false; end if;
    if not new.perfil_manual then new.perfil_id := null; end if;
  else
    new.id := old.id;
    new.etapa_actual_id := old.etapa_actual_id;
    new.creado_por := old.creado_por;
    new.creado := old.creado;
    new.codigo := old.codigo;
    new.origen := old.origen;
    if not interno then
      new.pilar_id := old.pilar_id; new.en_ruta := old.en_ruta; new.asignada_en := old.asignada_en; new.alerta_en := old.alerta_en;
      if not libre then
        new.atendida := old.atendida;
        if r <> 'ADMIN' then new.iglesia_id := old.iglesia_id; end if;
        if r not in ('ADMIN', 'PASTOR') and not tiene_cargo('OBRERO_LOCAL') and not tiene_cargo('OBRERO_RED') then new.discipulador_id := old.discipulador_id; end if;
      end if;
    end if;
    if not libre and r not in ('ADMIN', 'PASTOR') then
      new.perfil_manual := old.perfil_manual;
      new.perfil_id := old.perfil_id;
    elsif not new.perfil_manual then
      new.perfil_id := old.perfil_id; -- lo recalcula el sistema
    end if;
    if new.discipulador_id is not null and new.discipulador_id is distinct from old.discipulador_id then
      if new.discipulador_id = new.id then raise exception 'Una persona no puede acompañarse a sí misma'; end if;
      if new.discipulador_id in (select descendientes(new.id)) then
        raise exception 'Esa persona está dentro de la red de quien quieres asignarle (se formaría un ciclo)';
      end if;
      if not libre and r <> 'ADMIN' and not exists (select 1 from personas where id = new.discipulador_id and iglesia_id = new.iglesia_id) then
        raise exception 'Quien la acompañe debe ser de la misma iglesia';
      end if;
      new.atendida := true; new.asignada_en := now(); new.alerta_en := null;
    end if;
  end if;
  new.actualizado := now();
  return new;
end $$;

-- Nadie adelanta a una persona a otro pilar sin su pastor; si lo registra el pastor, cuenta como aprobado
create or replace function public.tg_avances_pilar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_act int; v_nuevo int; v_pil uuid; v_nom text;
begin
  select coalesce(p.orden, -1) into v_act from personas x left join pilares p on p.id = x.pilar_id where x.id = new.persona_id;
  select p.orden, p.id, p.nombre into v_nuevo, v_pil, v_nom from etapas e join pilares p on p.id = e.pilar_id where e.id = new.etapa_id;
  if v_nuevo <= v_act then return new; end if;
  if auth.uid() is not null and mi_rol() not in ('ADMIN', 'PASTOR') and v_act >= 0 then
    raise exception 'El pastor debe aprobar primero el paso a %', v_nom;
  end if;
  perform set_config('app.interno', '1', true);
  update personas set pilar_id = v_pil, en_ruta = true where id = new.persona_id;
  perform set_config('app.interno', '', true);
  update pases set estado = 'aprobado', resuelto_por = auth.uid(), resuelto_en = now() where persona_id = new.persona_id and estado = 'pendiente';
  return new;
end $$;
drop trigger if exists avances_pilar on public.avances;
create trigger avances_pilar before insert or update of etapa_id, persona_id on public.avances for each row execute function public.tg_avances_pilar();

create or replace function public.recalcular_persona(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x personas; v_ord int; v_actual uuid; v_sig uuid; v_sig_ord int; v_perfil uuid; v_nuevo uuid; v_pide boolean := false;
begin
  select * into x from personas where id = pid;
  if not found then return; end if;
  select orden into v_ord from pilares where id = x.pilar_id;

  if exists (select 1 from avances where persona_id = pid) then
    with ruta as (
      select e.id, p.orden as po, row_number() over (order by p.orden, e.orden, e.nombre) as n
      from etapas e join pilares p on p.id = e.pilar_id
      where e.activo and p.activo and p.orden >= coalesce(v_ord, -1)
    )
    select coalesce(
      (select r.id from ruta r join avances a on a.persona_id = pid and a.etapa_id = r.id and a.estado = 'En curso' order by r.n limit 1),
      (select r.id from ruta r where not exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = r.id and a.estado = 'Completado') order by r.n limit 1),
      (select r.id from ruta r order by r.n desc limit 1)
    ) into v_actual;
    select p.id, p.orden into v_sig, v_sig_ord from etapas e join pilares p on p.id = e.pilar_id where e.id = v_actual;
    if v_ord is not null and v_sig_ord > v_ord then
      -- Terminó su pilar: se queda en la última etapa hasta que el pastor apruebe
      v_pide := true;
      select e.id into v_actual from etapas e where e.pilar_id = x.pilar_id and e.activo order by e.orden desc, e.nombre desc limit 1;
    end if;
  end if;

  if v_pide and x.iglesia_id is not null then
    insert into pases (persona_id, de_pilar_id, a_pilar_id) values (pid, x.pilar_id, v_sig) on conflict do nothing returning id into v_nuevo;
    if v_nuevo is not null then
      perform avisar(pastores_de(x.iglesia_id), 'pase', 'Un paso por aprobar',
        trim(x.nombres || ' ' || x.apellidos) || ' terminó ' || (select nombre from pilares where id = x.pilar_id) || ' y espera pasar a ' || (select nombre from pilares where id = v_sig), pid);
    end if;
  else
    delete from pases where persona_id = pid and estado = 'pendiente';
  end if;

  select pf.id into v_perfil from perfiles pf
  where pf.activo and (pf.etapa_requerida_id is null
    or exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = pf.etapa_requerida_id and (a.estado = 'Completado' or pf.criterio = 'inicia')))
  order by pf.orden desc limit 1;

  perform set_config('app.recalc', '1', true);
  update personas set etapa_actual_id = v_actual, perfil_id = case when x.perfil_manual then perfil_id else v_perfil end
  where id = pid and (etapa_actual_id is distinct from v_actual or (not x.perfil_manual and perfil_id is distinct from v_perfil));
  perform set_config('app.recalc', '', true);
end $$;

create or replace function public.resolver_pase(p_id uuid, aprobar boolean, p_nota text default '') returns void
language plpgsql security definer set search_path = public as $$
declare s pases; x personas; v_a text; v_et uuid;
begin
  select * into s from pases where id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Ese paso ya fue resuelto'; end if;
  select * into x from personas where id = s.persona_id;
  if not coalesce(es_admin() or (mi_rol() = 'PASTOR' and x.iglesia_id = mi_iglesia()), false) then raise exception 'Solo el pastor puede aprobar este paso'; end if;
  select nombre into v_a from pilares where id = s.a_pilar_id;
  update pases set estado = case when aprobar then 'aprobado' else 'devuelto' end, nota = left(trim(coalesce(p_nota, '')), 500), resuelto_por = auth.uid(), resuelto_en = now() where id = p_id;
  if aprobar then
    perform set_config('app.interno', '1', true);
    update personas set pilar_id = s.a_pilar_id where id = x.id;
    perform set_config('app.interno', '', true);
    perform recalcular_persona(x.id);
    perform avisar(obrero_de(x.iglesia_id, s.a_pilar_id), 'asignado', 'Recibes a alguien en ' || v_a, trim(x.nombres || ' ' || x.apellidos), x.id);
    perform avisar(array(select id from usuarios where persona_id = x.id), 'lider', '¡Avanzaste a ' || v_a || '!', 'Tu pastor aprobó tu paso', x.id);
  else
    -- La última etapa del pilar vuelve a quedar en curso
    select a.etapa_id into v_et from avances a join etapas e on e.id = a.etapa_id
      where a.persona_id = x.id and e.pilar_id = s.de_pilar_id and a.estado = 'Completado' order by e.orden desc limit 1;
    update avances set estado = 'En curso', fecha_fin = null where persona_id = x.id and etapa_id = v_et;
    perform avisar(obrero_de(x.iglesia_id, s.de_pilar_id), 'asignado', 'El pastor pide acompañarla un poco más',
      trim(x.nombres || ' ' || x.apellidos) || case when trim(coalesce(p_nota, '')) <> '' then ': ' || left(trim(p_nota), 200) else '' end, x.id);
  end if;
end $$;

-- ------------------------------------------------------------
--  4. RECIBIR PERSONAS NUEVAS
-- ------------------------------------------------------------
create or replace function public.avisar_nueva(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x personas; v_ig text;
begin
  select * into x from personas where id = pid;
  select nombre into v_ig from iglesias where id = x.iglesia_id;
  perform avisar(pastores_de(x.iglesia_id) || obrero_de(x.iglesia_id, primer_pilar()), 'nuevo', 'Persona nueva en ' || v_ig,
    trim(x.nombres || ' ' || x.apellidos) || ' espera que le asignen un consolidador', pid);
end $$;

create or replace function public.elegir_iglesia(ig uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p personas;
begin
  select * into p from personas where id = mi_persona() for update;
  if not found or mi_rol() <> 'MIEMBRO' then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from iglesias where id = ig and activo) then raise exception 'Iglesia no válida'; end if;
  if p.iglesia_id = ig then return mi_ficha(); end if;
  if p.iglesia_id is not null and p.atendida then raise exception 'Para cambiar de iglesia habla con tu pastor'; end if;
  delete from notificaciones where persona_id = p.id and tipo = 'nuevo' and not leida;
  perform set_config('app.interno', '1', true);
  update personas set iglesia_id = ig, atendida = false where id = p.id;
  perform set_config('app.interno', '', true);
  perform avisar_nueva(p.id);
  return mi_ficha();
end $$;

create or replace function public.rechazar_nuevo(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_ig text;
begin
  if not puede_atender(pid) or not exists (select 1 from personas where id = pid and not atendida) then raise exception 'No tienes permiso para esta acción'; end if;
  select i.nombre into v_ig from personas p join iglesias i on i.id = p.iglesia_id where p.id = pid;
  perform set_config('app.interno', '1', true);
  update personas set iglesia_id = null, atendida = true where id = pid;
  perform set_config('app.interno', '', true);
  delete from notificaciones where persona_id = pid and tipo = 'nuevo';
  insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, 'iglesia', 'Revisa tu iglesia', v_ig || ' no te encontró en su congregación. Elige de nuevo a cuál asistes', pid
    from usuarios where persona_id = pid and activo;
end $$;

create or replace function public.asignar_nuevo(pid uuid, lider uuid, etapa uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not puede_atender(pid) then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from usuarios u join personas l on l.id = u.persona_id join personas p on p.id = pid and p.iglesia_id = l.iglesia_id
                 where l.id = lider and u.activo and (u.rol = 'PASTOR' or exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo in ('CONSOLIDADOR', 'OBRERO_LOCAL')))) then
    raise exception 'Elige a un consolidador de la misma iglesia';
  end if;
  perform set_config('app.interno', '1', true);
  update personas set discipulador_id = lider, atendida = true where id = pid;
  perform set_config('app.interno', '', true);
  if etapa is not null then
    insert into avances (persona_id, etapa_id, estado, fecha_inicio) values (pid, etapa, 'En curso', current_date) on conflict (persona_id, etapa_id) do nothing;
  end if;
  update notificaciones set leida = true where persona_id = pid and tipo = 'nuevo';
end $$;

create or replace function public.tg_personas_avisar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_acompana text;
begin
  if new.iglesia_id is distinct from old.iglesia_id then
    update usuarios set iglesia_id = new.iglesia_id where persona_id = new.id and rol = 'MIEMBRO';
  end if;
  if new.discipulador_id is not null and new.discipulador_id is distinct from old.discipulador_id then
    select trim(nombres || ' ' || apellidos) into v_acompana from personas where id = new.discipulador_id;
    perform avisar(array(select id from usuarios where persona_id = new.discipulador_id), 'asignado', 'Tienes una persona nueva a tu cargo', trim(new.nombres || ' ' || new.apellidos) || '. Contáctala en las próximas 48 horas', new.id);
    perform avisar(array(select id from usuarios where persona_id = new.id), 'lider', 'Ya tienes quien te acompañe', v_acompana || ' caminará contigo en tus primeros pasos', new.id);
  end if;
  return null;
end $$;

-- Quien cambia de iglesia deja los cargos que tenía en la anterior
create or replace function public.tg_usuarios_cargos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from cargos where usuario_id = new.id and iglesia_id is not null and iglesia_id is distinct from new.iglesia_id;
  update grupos set lider_id = null where lider_id = new.persona_id and iglesia_id is distinct from new.iglesia_id and new.iglesia_id is not null;
  return null;
end $$;
drop trigger if exists usuarios_cargos on public.usuarios;
create trigger usuarios_cargos after update of iglesia_id on public.usuarios for each row
  when (old.iglesia_id is distinct from new.iglesia_id) execute function public.tg_usuarios_cargos();

create or replace function public.tg_seguimiento_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.creado_por := auth.uid(); new.creado := now();
  select nombre into new.autor from usuarios where id = auth.uid();
  new.autor := coalesce(new.autor, '');
  return new;
end $$;
drop trigger if exists seguimiento_autor on public.seguimientos;
create trigger seguimiento_autor before insert on public.seguimientos for each row execute function public.tg_seguimiento_autor();

-- ------------------------------------------------------------
--  5. NOMBRAR CARGOS
-- ------------------------------------------------------------
create or replace function public.guardar_cargos(p_usuario uuid, p_cargos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios; c jsonb; v_c text; v_p uuid; v_otro text; permitidos text[];
begin
  select * into u from usuarios where id = p_usuario;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if es_admin() then permitidos := array['OBRERO_RED', 'OBRERO_LOCAL', 'CONSOLIDADOR', 'DEVOCIONAL'];
  elsif mi_rol() = 'PASTOR' and u.iglesia_id = mi_iglesia() then permitidos := array['OBRERO_LOCAL', 'CONSOLIDADOR'];
  else raise exception 'No tienes permiso para esta acción'; end if;
  delete from cargos where usuario_id = p_usuario and cargo = any (permitidos);
  for c in select * from jsonb_array_elements(coalesce(p_cargos, '[]')) loop
    v_c := c ->> 'cargo'; v_p := nullif(c ->> 'pilarId', '')::uuid;
    if not (v_c = any (permitidos)) then continue; end if;
    if v_c in ('OBRERO_LOCAL', 'CONSOLIDADOR') and u.iglesia_id is null then raise exception 'Esa persona todavía no tiene iglesia'; end if;
    if v_c in ('OBRERO_LOCAL', 'CONSOLIDADOR') and u.persona_id is null then raise exception 'Vincula primero su ficha de persona'; end if;
    if v_c in ('OBRERO_RED', 'OBRERO_LOCAL') then
      select x.nombre into v_otro from cargos g join usuarios x on x.id = g.usuario_id
        where g.cargo = v_c and g.pilar_id = v_p and (v_c = 'OBRERO_RED' or g.iglesia_id = u.iglesia_id) limit 1;
      if v_otro is not null then
        raise exception 'El obrero principal de % ya es %. Quítale el cargo primero', (select nombre from pilares where id = v_p), v_otro;
      end if;
    end if;
    insert into cargos (usuario_id, cargo, pilar_id, iglesia_id) values (p_usuario, v_c,
      case when v_c in ('OBRERO_RED', 'OBRERO_LOCAL') then v_p end, case when v_c in ('OBRERO_LOCAL', 'CONSOLIDADOR') then u.iglesia_id end)
    on conflict do nothing;
  end loop;
end $$;

create or replace function public.marcar_principal(p_usuario uuid, valor boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from usuarios where id = auth.uid() and activo and rol = 'ADMIN' and principal) then raise exception 'Solo un administrador principal puede hacer esto'; end if;
  if valor and not exists (select 1 from usuarios where id = p_usuario and activo and rol = 'ADMIN') then raise exception 'Primero dale el rol de administrador'; end if;
  if not valor and (select count(*) from usuarios where principal and activo and id <> p_usuario) = 0 then raise exception 'Debe quedar al menos un administrador principal'; end if;
  update usuarios set principal = valor, modificado_por = auth.uid() where id = p_usuario;
end $$;

-- Personas de una iglesia con usuario activo, para elegir consolidadores y líderes de grupo
create or replace function public.equipo_iglesia(ig uuid) returns table (id uuid, nombre text, cargos text[])
language sql stable security definer set search_path = public as $$
  select p.id, trim(p.nombres || ' ' || p.apellidos),
    array(select c.cargo from cargos c where c.usuario_id = u.id) || case when u.rol = 'MIEMBRO' then '{}'::text[] else array[u.rol] end
  from usuarios u join personas p on p.id = u.persona_id
  where p.iglesia_id = ig and u.activo and p.estado = 'Activo' and p.atendida and puede_grupos(ig) order by 2
$$;

-- ------------------------------------------------------------
--  6. GRUPOS DE INTERÉS, ALCANCE Y CONEXIÓN
-- ------------------------------------------------------------
create or replace function public.tg_grupos_lider() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.iglesia_id := old.iglesia_id; new.tipo := old.tipo; end if;
  if new.lider_id is not null and (tg_op = 'INSERT' or new.lider_id is distinct from old.lider_id) then
    if not exists (select 1 from personas where id = new.lider_id and iglesia_id = new.iglesia_id) then raise exception 'El líder debe ser de la misma iglesia'; end if;
    perform avisar(array(select id from usuarios where persona_id = new.lider_id), 'grupo', 'Tienes un grupo a tu cargo', new.nombre, null);
  end if;
  return new;
end $$;
drop trigger if exists grupos_lider on public.grupos;
create trigger grupos_lider before insert or update on public.grupos for each row execute function public.tg_grupos_lider();

create or replace function public.grupo_detalle(g uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'administra', puede_grupos(x.iglesia_id), 'lidera', x.id in (select mis_grupos()),
    'miembros', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', trim(p.nombres || ' ' || p.apellidos), 'telefono', p.telefono, 'enRuta', p.en_ruta, 'desde', m.desde)
        order by p.nombres, p.apellidos) from grupo_miembros m join personas p on p.id = m.persona_id where m.grupo_id = x.id and m.hasta is null), '[]'),
    'reuniones', coalesce((select jsonb_agg(to_jsonb(r) order by r.fecha desc) from (select id, fecha, tema, novedades, presentes, total from grupo_reuniones where grupo_id = x.id order by fecha desc limit 20) r), '[]'))
  from grupos x where x.id = g and x.id in (select grupos_visibles())
$$;

create or replace function public.agregar_a_grupo(g uuid, pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x grupos; v_et uuid;
begin
  select * into x from grupos where id = g and activo;
  if not found or not puede_grupos(x.iglesia_id) or pid not in (select personas_visibles()) then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from personas where id = pid and iglesia_id = x.iglesia_id) then raise exception 'La persona debe ser de la misma iglesia'; end if;
  insert into grupo_miembros (grupo_id, persona_id) values (g, pid) on conflict (grupo_id, persona_id) do update set hasta = null, desde = case when grupo_miembros.hasta is null then grupo_miembros.desde else current_date end;
  -- Entrar a un grupo de alcance o de conexión inicia esa etapa de la ruta
  select e.id into v_et from etapas e where e.grupo_tipo = x.tipo and e.activo limit 1;
  if v_et is not null and exists (select 1 from personas where id = pid and en_ruta) then
    insert into avances (persona_id, etapa_id, estado, fecha_inicio) values (pid, v_et, 'En curso', current_date) on conflict (persona_id, etapa_id) do nothing;
  end if;
  perform avisar(array(select id from usuarios where persona_id = x.lider_id), 'grupo', 'Alguien nuevo en ' || x.nombre, (select trim(nombres || ' ' || apellidos) from personas where id = pid), null);
  perform avisar(array(select id from usuarios where persona_id = pid), 'lider', 'Ya tienes grupo', 'Ahora eres parte de ' || x.nombre, pid);
end $$;

-- El líder de un grupo de interés registra a un invitado: queda fuera de la ruta
create or replace function public.agregar_invitado(g uuid, p_nombres text, p_apellidos text, p_telefono text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x grupos; v_id uuid;
begin
  select * into x from grupos where id = g and activo and tipo = 'INTERES';
  if not found or not (puede_grupos(x.iglesia_id) or x.id in (select mis_grupos())) then raise exception 'No tienes permiso para esta acción'; end if;
  if trim(coalesce(p_nombres, '')) = '' then raise exception 'El nombre es obligatorio'; end if;
  perform set_config('app.interno', '1', true);
  insert into personas (iglesia_id, nombres, apellidos, telefono, origen, en_ruta, atendida)
    values (x.iglesia_id, left(trim(p_nombres), 80), left(trim(coalesce(p_apellidos, '')), 80), left(trim(coalesce(p_telefono, '')), 30), 'interes', false, true) returning id into v_id;
  perform set_config('app.interno', '', true);
  insert into grupo_miembros (grupo_id, persona_id) values (g, v_id);
  return v_id;
end $$;

-- El invitado aceptó: entra a la ruta como persona nueva
create or replace function public.invitado_acepta(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from personas where id = pid and not en_ruta)
     or not exists (select 1 from grupo_miembros m join grupos x on x.id = m.grupo_id where m.persona_id = pid and m.hasta is null and (puede_grupos(x.iglesia_id) or x.id in (select mis_grupos()))) then
    raise exception 'No tienes permiso para esta acción';
  end if;
  perform set_config('app.interno', '1', true);
  update personas set en_ruta = true, atendida = false, pilar_id = primer_pilar(), fecha_ingreso = current_date where id = pid;
  perform set_config('app.interno', '', true);
  update grupo_miembros set hasta = current_date where persona_id = pid and hasta is null;
  perform recalcular_persona(pid);
  perform avisar_nueva(pid);
end $$;

create or replace function public.quitar_de_grupo(g uuid, pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from grupos x where x.id = g and (puede_grupos(x.iglesia_id) or x.id in (select mis_grupos()))) then raise exception 'No tienes permiso para esta acción'; end if;
  update grupo_miembros set hasta = current_date where grupo_id = g and persona_id = pid and hasta is null;
end $$;

create or replace function public.guardar_reunion(g uuid, p_fecha date, p_tema text, p_novedades text, p_presentes uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare x grupos; v_tipo text; v_si int; v_total int;
begin
  select * into x from grupos where id = g and activo;
  if not found or not (puede_grupos(x.iglesia_id) or x.id in (select mis_grupos())) then raise exception 'No tienes permiso para esta acción'; end if;
  if p_fecha is null or p_fecha > hoy_red() then raise exception 'La fecha no puede ser futura'; end if;
  v_tipo := case x.tipo when 'INTERES' then 'Grupo de interés' when 'ALCANCE' then 'Grupo de alcance' else 'Grupo de conexión' end;
  insert into asistencias (persona_id, iglesia_id, fecha, tipo, etapa_id, presente, grupo_id)
    select p.id, x.iglesia_id, p_fecha, v_tipo, p.etapa_actual_id, p.id = any (coalesce(p_presentes, '{}')), g
    from grupo_miembros m join personas p on p.id = m.persona_id where m.grupo_id = g and m.hasta is null
  on conflict (persona_id, fecha, tipo) do update set presente = excluded.presente, grupo_id = excluded.grupo_id, registrado_por = auth.uid();
  select count(*) filter (where p_presentes @> array[m.persona_id]), count(*) into v_si, v_total from grupo_miembros m where m.grupo_id = g and m.hasta is null;
  insert into grupo_reuniones (grupo_id, fecha, tema, novedades, presentes, total) values (g, p_fecha, left(coalesce(p_tema, ''), 200), left(coalesce(p_novedades, ''), 2000), v_si, v_total)
  on conflict (grupo_id, fecha) do update set tema = excluded.tema, novedades = excluded.novedades, presentes = excluded.presentes, total = excluded.total, registrado_por = auth.uid();
  return v_si;
end $$;

-- Lo que cada persona ve de sí misma, ahora con su grupo y sus cargos
create or replace function public.mi_ficha() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', p.codigo, 'nombres', p.nombres, 'apellidos', p.apellidos, 'cedula', p.cedula, 'sexo', p.sexo,
    'fechaNacimiento', p.fecha_nacimiento, 'telefono', p.telefono, 'email', p.email, 'direccion', p.direccion,
    'fotoEn', p.foto_en, 'iglesiaId', p.iglesia_id, 'iglesia', i.nombre, 'atendida', p.atendida,
    'perfil', pf.nombre, 'perfilColor', pf.color, 'etapa', e.nombre, 'pilar', pl.nombre,
    'lider', case when not exists (select 1 from avances v join etapas c on c.id = v.etapa_id and c.consolidacion where v.persona_id = p.id and v.estado = 'Completado')
      then trim(l.nombres || ' ' || l.apellidos) end,
    'grupos', coalesce((select jsonb_agg(jsonb_build_object('nombre', g.nombre, 'dia', g.dia, 'hora', g.hora, 'lugar', g.lugar, 'lider', trim(gl.nombres || ' ' || gl.apellidos)))
      from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo left join personas gl on gl.id = g.lider_id where m.persona_id = p.id and m.hasta is null), '[]'),
    'puedeCambiarIglesia', mi_rol() = 'MIEMBRO' and (p.iglesia_id is null or not p.atendida))
  from personas p
  left join iglesias i on i.id = p.iglesia_id left join perfiles pf on pf.id = p.perfil_id
  left join etapas e on e.id = p.etapa_actual_id left join pilares pl on pl.id = e.pilar_id left join personas l on l.id = p.discipulador_id
  where p.id = mi_persona()
$$;

create or replace function public.cedula_registrada(ced text, excluir uuid default null) returns text
language sql stable security definer set search_path = public as $$
  select case when p.id in (select personas_visibles())
              then trim(p.nombres || ' ' || p.apellidos) || coalesce(' (' || i.nombre || ')', '')
              else 'pertenece a otra persona de la red. Consulta al administrador' end
  from personas p left join iglesias i on i.id = p.iglesia_id
  where es_equipo() and p.cedula = trim(ced) and trim(ced) <> '' and (excluir is null or p.id <> excluir)
  limit 1
$$;

-- ------------------------------------------------------------
--  7. ALERTA DE LAS 48 HORAS (la revisa el reloj cada hora)
-- ------------------------------------------------------------
create or replace function public.alertar_sin_contacto() returns int
language plpgsql security definer set search_path = public as $$
declare x record; n int := 0; v_dest uuid[];
begin
  for x in
    select p.id, p.iglesia_id, trim(p.nombres || ' ' || p.apellidos) as nombre, trim(d.nombres || ' ' || d.apellidos) as acompana
    from personas p join personas d on d.id = p.discipulador_id
    where p.en_ruta and p.estado = 'Activo' and p.alerta_en is null and p.asignada_en < now() - interval '48 hours'
      and not exists (select 1 from seguimientos s where s.persona_id = p.id and s.creado >= p.asignada_en)
      and not exists (select 1 from avances v join etapas e on e.id = v.etapa_id and e.consolidacion where v.persona_id = p.id and v.estado = 'Completado')
    limit 200
  loop
    v_dest := obrero_de(x.iglesia_id, primer_pilar());
    if coalesce(array_length(v_dest, 1), 0) = 0 then v_dest := pastores_de(x.iglesia_id); end if;
    perform avisar(v_dest, 'alerta', 'Falta el primer contacto', x.nombre || ' lleva 48 horas asignada a ' || x.acompana || ' sin seguimiento', x.id);
    perform set_config('app.recalc', '1', true);
    update personas set alerta_en = now() where id = x.id;
    perform set_config('app.recalc', '', true);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.reloj_avisos() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform avisar_devocional();
  perform alertar_sin_contacto();
  if exists (select 1 from notificaciones where not enviada) then
    perform net.http_post(
      url := (select valor from config_privada where clave = 'url_funcion'),
      body := jsonb_build_object('accion', 'despachar', 'llave', (select valor from config_privada where clave = 'llave_reloj')),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 60000);
  end if;
end $$;

-- El devocional lo publica el administrador o quien tenga ese permiso
create or replace function public.publicar_devocional() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(es_admin() or tiene_cargo('DEVOCIONAL'), false) then raise exception 'No tienes permiso para esta acción'; end if;
  return avisar_devocional();
end $$;

-- ------------------------------------------------------------
--  8. SEGURIDAD POR FILA
-- ------------------------------------------------------------
alter table public.cargos enable row level security;
alter table public.pases enable row level security;
alter table public.seguimientos enable row level security;
alter table public.grupos enable row level security;
alter table public.grupo_miembros enable row level security;
alter table public.grupo_reuniones enable row level security;
revoke all on public.cargos, public.pases, public.seguimientos, public.grupos, public.grupo_miembros, public.grupo_reuniones from anon, authenticated;
grant select on public.cargos, public.pases, public.grupo_miembros, public.grupo_reuniones to authenticated;
grant select, insert, delete on public.seguimientos to authenticated;
grant select, insert, update on public.grupos to authenticated;
grant all on public.cargos, public.pases, public.seguimientos, public.grupos, public.grupo_miembros, public.grupo_reuniones to service_role;

do $$
declare t text; p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public'
    and tablename in ('personas', 'avances', 'asistencias', 'hitos_persona', 'devocionales', 'cargos', 'pases', 'seguimientos', 'grupos', 'grupo_miembros', 'grupo_reuniones') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
  foreach t in array array['avances', 'asistencias', 'hitos_persona'] loop
    execute format('create policy leer on public.%I for select to authenticated using (persona_id in (select public.personas_visibles()))', t);
    execute format('create policy crear on public.%I for insert to authenticated with check (persona_id in (select public.personas_editables()))', t);
    execute format('create policy editar on public.%I for update to authenticated using (persona_id in (select public.personas_editables())) with check (persona_id in (select public.personas_editables()))', t);
    execute format('create policy borrar on public.%I for delete to authenticated using (persona_id in (select public.personas_editables()))', t);
  end loop;
end $$;

-- Con las columnas de la propia fila, para que también valga para la recién creada
create policy leer on public.personas for select to authenticated using (
  public.es_admin()
  or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia())
  or (iglesia_id, pilar_id) in (select a.iglesia_id, a.pilar_id from public.mis_ambitos() a where id is distinct from public.mi_persona())
  or id in (select public.personas_visibles())
);
create policy crear on public.personas for insert to authenticated with check (public.puede_escribir_persona(iglesia_id, discipulador_id));
create policy editar on public.personas for update to authenticated using (id in (select public.personas_editables())) with check (id in (select public.personas_editables()));
create policy borrar on public.personas for delete to authenticated using (public.es_admin());

create policy leer on public.cargos for select to authenticated using (usuario_id = auth.uid() or public.es_admin() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()));
create policy leer on public.pases for select to authenticated using (persona_id in (select public.personas_visibles()));
create policy leer on public.seguimientos for select to authenticated using (persona_id in (select public.personas_visibles()));
create policy crear on public.seguimientos for insert to authenticated with check (persona_id in (select public.personas_editables()));
create policy borrar on public.seguimientos for delete to authenticated using (public.es_admin());
create policy leer on public.grupos for select to authenticated using (public.puede_grupos(iglesia_id) or id in (select public.grupos_visibles()));
create policy crear on public.grupos for insert to authenticated with check (public.puede_grupos(iglesia_id));
create policy editar on public.grupos for update to authenticated using (public.puede_grupos(iglesia_id)) with check (public.puede_grupos(iglesia_id));
create policy leer on public.grupo_miembros for select to authenticated using (grupo_id in (select public.grupos_visibles()));
create policy leer on public.grupo_reuniones for select to authenticated using (grupo_id in (select public.grupos_visibles()));

create policy leer on public.devocionales for select to authenticated using (public.mi_rol() is not null and publicado and fecha <= public.hoy_red());
create policy escribir on public.devocionales for all to authenticated
  using (public.es_admin() or public.tiene_cargo('DEVOCIONAL')) with check (public.es_admin() or public.tiene_cargo('DEVOCIONAL'));

do $$ declare t text; begin
  foreach t in array array['cargos', 'pases', 'grupos', 'grupo_miembros'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format('create trigger bitacora after insert or update or delete on public.%I for each row execute function public.tg_bitacora()', t);
  end loop;
end $$;

-- ------------------------------------------------------------
--  9. PUESTA EN MARCHA (una sola vez)
-- ------------------------------------------------------------
do $$
begin
  if exists (select 1 from config_privada where clave = 'cargos_listo') then return; end if;
  -- El primer administrador creado queda como principal
  update usuarios set principal = true where id = (select id from usuarios where rol = 'ADMIN' and activo order by creado limit 1);
  -- El rol "Líder" se reparte: quienes lo tenían pasan a ser consolidadores
  insert into cargos (usuario_id, cargo, iglesia_id) select id, 'CONSOLIDADOR', iglesia_id from usuarios where rol = 'LIDER' and iglesia_id is not null on conflict do nothing;
  update usuarios set rol = 'MIEMBRO' where rol = 'LIDER';
  update etapas set consolidacion = true where lower(nombre) = 'mi primer paso';
  update etapas set grupo_tipo = 'ALCANCE' where lower(nombre) = 'grupo de alcance';
  update etapas set grupo_tipo = 'CONEXION' where lower(nombre) in ('grupo de conexión', 'grupo de conexion');
  -- Cada persona arranca en el pilar donde ya estaba
  perform set_config('app.recalc', '1', true);
  update personas p set pilar_id = coalesce((select e.pilar_id from etapas e where e.id = p.etapa_actual_id), primer_pilar()) where pilar_id is null and en_ruta;
  perform set_config('app.recalc', '', true);
  -- Los grupos de interés salen de la ruta
  update etapas set activo = false where lower(nombre) in ('grupos de interés', 'grupos de interes', 'grupo de interés');
  insert into config_privada (clave, valor) values ('cargos_listo', now()::text);
end $$;
alter table public.usuarios drop constraint if exists usuarios_rol_check;
alter table public.usuarios add constraint usuarios_rol_check check (rol in ('ADMIN', 'SUPERVISOR', 'PASTOR', 'MIEMBRO'));

-- ------------------------------------------------------------
--  10. PERMISOS DE FUNCIONES: cerradas, y abiertas solo las que usa la app
-- ------------------------------------------------------------
do $$
declare f record;
  internas text[] := array['primer_pilar', 'avisar', 'pastores_de', 'obrero_de', 'avisar_nueva', 'alertar_sin_contacto', 'reloj_avisos', 'puede_atender',
    'tg_avances_pilar', 'tg_usuarios_cargos', 'tg_seguimiento_autor', 'tg_grupos_lider', 'recalcular_persona', 'tg_personas_avisar', 'tg_personas_proteger'];
  abiertas text[] := array['tiene_cargo', 'mis_ambitos', 'mis_pilares_red', 'mis_grupos', 'es_equipo', 'iglesias_visibles', 'personas_editables', 'personas_visibles',
    'puede_escribir_persona', 'puede_grupos', 'grupos_visibles', 'mis_permisos', 'resolver_pase', 'elegir_iglesia', 'rechazar_nuevo', 'asignar_nuevo', 'guardar_cargos',
    'marcar_principal', 'equipo_iglesia', 'grupo_detalle', 'agregar_a_grupo', 'agregar_invitado', 'invitado_acepta', 'quitar_de_grupo', 'guardar_reunion', 'mi_ficha', 'cedula_registrada', 'publicar_devocional'];
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any (internas || abiertas) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.firma);
    if f.proname = any (abiertas) then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';
select 'Listo: cargos, grupos y flujo de trabajo activados' as resultado;


-- >>>>>> 08-orden.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · EL ORDEN DE LA RED
--  Visitante, miembro y cada rol, desde que alguien entra a la app.
--  Va después de 07-cargos.sql. No borra tus datos. Se puede repetir.
-- ============================================================
do $$ begin
  if to_regclass('public.cargos') is null then raise exception 'Primero ejecuta 07-cargos.sql y después este archivo'; end if;
end $$;
begin;

-- ------------------------------------------------------------
--  1. TABLAS
-- ------------------------------------------------------------
-- Cargos: OBRERO_RED es el pilar de red, OBRERO_LOCAL el pilar de la iglesia y COLABORADOR su colaborador
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.cargos'::regclass and contype = 'c' loop
    execute format('alter table public.cargos drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cargos
  add constraint cargos_tipo_ck check (cargo in ('OBISPO', 'COORDINADOR', 'OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR', 'DEVOCIONAL')),
  add constraint cargos_pilar_ck check ((cargo in ('OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR')) = (pilar_id is not null)),
  add constraint cargos_iglesia_ck check ((cargo in ('OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR')) = (iglesia_id is not null));
drop index if exists public.cargos_simple_uk;
create unique index cargos_simple_uk on public.cargos (usuario_id, cargo) where cargo in ('OBISPO', 'COORDINADOR', 'CONSOLIDADOR', 'DEVOCIONAL');
create unique index if not exists cargos_colab_uk on public.cargos (usuario_id, iglesia_id, pilar_id) where cargo = 'COLABORADOR';

-- Lo que respondió al crear su cuenta: "¿Eres parte del equipo principal de la red?"
alter table public.usuarios add column if not exists pide_equipo text not null default '';
alter table public.usuarios add column if not exists pide_equipo_en timestamptz;

-- Quién marca cada etapa. Vacío: el pastor y los pilares de la iglesia
alter table public.etapas add column if not exists responsable text;
alter table public.etapas drop constraint if exists etapas_responsable_ck;
alter table public.etapas add constraint etapas_responsable_ck check (responsable in ('CONSOLIDADOR', 'LIDER'));
alter table public.avances add column if not exists hora_fin time;
-- Etapa que la cerró automáticamente (Bautizo cierra Grupo de alcance)
alter table public.avances add column if not exists cerrada_con uuid references public.etapas(id) on delete set null;
alter table public.grupos add column if not exists colaborador_id uuid references public.personas(id) on delete set null;

-- Un estatus también se puede obtener al elegir iglesia
alter table public.perfiles drop constraint if exists perfiles_criterio_check;
alter table public.perfiles add constraint perfiles_criterio_check check (criterio in ('completa', 'inicia', 'iglesia'));

-- Historial del obispo y los coordinadores: lo ven todos en Conócenos
create table if not exists public.historiales (
  persona_id uuid primary key references public.personas(id) on delete cascade,
  texto text not null default '' check (length(texto) <= 4000),
  actualizado timestamptz not null default now()
);
-- Perfil ampliado del pastor: solo lo ven él, el obispo, los coordinadores y el administrador
create table if not exists public.pastores_datos (
  persona_id uuid primary key references public.personas(id) on delete cascade,
  profesion text not null default '' check (length(profesion) <= 120),
  conyuge text not null default '' check (length(conyuge) <= 160),
  hijos text not null default '' check (length(hijos) <= 300),
  enfermedad text not null default '' check (length(enfermedad) <= 500),
  actualizado timestamptz not null default now()
);

-- ------------------------------------------------------------
--  2. QUIÉN ES QUIÉN
-- ------------------------------------------------------------
create or replace function public.es_direccion() returns boolean
language sql stable security definer set search_path = public as $$
  select tiene_cargo('OBISPO') or tiene_cargo('COORDINADOR')
$$;
-- Ruta, Conócenos, devocionales y eventos de la red
create or replace function public.gestiona_red() returns boolean
language sql stable security definer set search_path = public as $$
  select es_admin() or es_direccion()
$$;
-- Orden para quitar accesos: nadie toca a quien está a su altura o más arriba
create or replace function public.jerarquia(uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when u.rol = 'ADMIN' and u.principal then 1 when u.rol = 'ADMIN' then 2
    when exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo = 'OBISPO') then 3
    when exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo = 'COORDINADOR') then 4 else 5 end
  from usuarios u where u.id = uid
$$;
-- Fichas del administrador, el obispo y los coordinadores: no aparecen en las listas de una iglesia
create or replace function public.personas_reservadas() returns setof uuid
language sql stable security definer set search_path = public as $$
  select u.persona_id from usuarios u where u.persona_id is not null
    and (u.rol = 'ADMIN' or exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo in ('OBISPO', 'COORDINADOR')))
$$;
-- Iglesias donde es pilar o colaborador de pilar
create or replace function public.mis_iglesias_apoyo() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct g.iglesia_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo
  where u.id = auth.uid() and g.cargo in ('OBRERO_LOCAL', 'COLABORADOR')
$$;
create or replace function public.pilares_de(ig uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select array(select distinct g.usuario_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo where g.cargo = 'OBRERO_LOCAL' and g.iglesia_id = ig)
$$;

create or replace function public.es_equipo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() in ('ADMIN', 'SUPERVISOR', 'PASTOR'), false)
      or exists (select 1 from cargos g join usuarios u on u.id = g.usuario_id and u.activo where u.id = auth.uid() and g.cargo <> 'DEVOCIONAL')
      or exists (select 1 from grupos where activo and mi_persona() in (lider_id, colaborador_id))
$$;

create or replace function public.iglesias_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select i.id from iglesias i join usuarios u on u.id = auth.uid() and u.activo
  where u.rol = 'ADMIN' or es_direccion() or tiene_cargo('OBRERO_RED')
     or (u.rol = 'SUPERVISOR' and i.zona_id = u.zona_id)
     or (u.rol = 'PASTOR' and i.id = u.iglesia_id)
     or (i.id = u.iglesia_id and es_equipo())
$$;

-- Personas cuyos datos puede corregir y a quienes puede marcar cualquier etapa
create or replace function public.personas_editables() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare u usuarios;
begin
  select * into u from usuarios where id = auth.uid() and activo;
  if not found then return; end if;
  if u.rol = 'ADMIN' then return query select p.id from personas p; return; end if;
  if u.rol = 'PASTOR' then
    return query select p.id from personas p where p.iglesia_id = u.iglesia_id and p.id not in (select personas_reservadas());
  end if;
  -- El pilar cuida a toda su iglesia, menos a sí mismo y a sus pastores
  return query select p.id from personas p
    where p.iglesia_id in (select a.iglesia_id from mis_ambitos() a) and p.id is distinct from u.persona_id
      and p.id not in (select personas_reservadas())
      and not exists (select 1 from usuarios s where s.persona_id = p.id and s.rol = 'PASTOR');
end $$;
-- Las que el consolidador acompaña, hasta que terminan Mi primer paso
create or replace function public.personas_consolida() returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.id from personas p join usuarios u on u.id = auth.uid() and u.activo and u.persona_id = p.discipulador_id
  where p.en_ruta and p.id <> u.persona_id
    and exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo = 'CONSOLIDADOR' and c.iglesia_id = p.iglesia_id)
    and not exists (select 1 from avances v join etapas e on e.id = v.etapa_id and e.consolidacion where v.persona_id = p.id and v.estado = 'Completado')
$$;
-- Las del grupo que dirige
create or replace function public.personas_lidero() returns setof uuid
language sql stable security definer set search_path = public as $$
  select m.persona_id from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo and g.tipo <> 'INTERES' join personas p on p.id = m.persona_id and p.en_ruta
  where m.hasta is null and g.lider_id = mi_persona() and m.persona_id <> g.lider_id
$$;
-- El líder de grupo no está aquí: solo ve su grupo, con lo necesario
create or replace function public.personas_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select personas_editables()
  union
  select personas_consolida()
  union
  select p.id from personas p where p.iglesia_id in (select mis_iglesias_apoyo()) and p.id is distinct from mi_persona() and p.id not in (select personas_reservadas())
  union
  select p.id from personas p join usuarios u on u.id = auth.uid() and u.activo and u.rol = 'SUPERVISOR'
    join iglesias i on i.id = p.iglesia_id and i.zona_id = u.zona_id
$$;
create or replace function public.puede_marcar(pid uuid, et uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid in (select personas_editables())
    or exists (select 1 from etapas e where e.id = et and e.activo
         and ((e.responsable = 'CONSOLIDADOR' and pid in (select personas_consolida())) or (e.responsable = 'LIDER' and pid in (select personas_lidero()))))
$$;
create or replace function public.puede_asistencia(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid in (select personas_editables())
    or exists (select 1 from personas p where p.id = pid and p.id is distinct from mi_persona() and p.iglesia_id in (select mis_iglesias_apoyo()))
$$;
-- Recibir personas nuevas: el pastor y todos los pilares de esa iglesia
create or replace function public.puede_atender(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from personas p where p.id = pid and (
    es_admin() or (mi_rol() = 'PASTOR' and p.iglesia_id = mi_iglesia()) or p.iglesia_id in (select a.iglesia_id from mis_ambitos() a)))
$$;
create or replace function public.grupos_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select g.id from grupos g where puede_grupos(g.iglesia_id) or mi_persona() in (g.lider_id, g.colaborador_id)
    or g.iglesia_id in (select mis_iglesias_apoyo())
    or (mi_rol() = 'SUPERVISOR' and g.iglesia_id in (select iglesias_visibles()))
$$;
create or replace function public.puede_reunion(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from grupos x where x.id = g and x.activo
    and (puede_grupos(x.iglesia_id) or mi_persona() in (x.lider_id, x.colaborador_id) or x.iglesia_id in (select mis_iglesias_apoyo())))
$$;

create or replace function public.mis_permisos() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'principal', u.principal,
    'grupos', (select count(*) from mis_grupos()),
    'colabora', (select count(*) from grupos where activo and colaborador_id = u.persona_id),
    'recibe', u.rol in ('ADMIN', 'PASTOR') or exists (select 1 from mis_ambitos()),
    'pideEquipo', u.pide_equipo,
    'cargos', coalesce((select jsonb_agg(jsonb_build_object('cargo', g.cargo, 'pilarId', g.pilar_id, 'pilar', p.nombre) order by
                 array_position(array['OBISPO', 'COORDINADOR', 'OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR', 'DEVOCIONAL'], g.cargo), p.orden)
               from cargos g left join pilares p on p.id = g.pilar_id where g.usuario_id = u.id), '[]'))
  from usuarios u where u.id = auth.uid() and u.activo
$$;

create or replace function public.avisar(destinos uuid[], p_tipo text, p_titulo text, p_texto text, pid uuid) returns int
language sql security definer set search_path = public as $$
  with x as (insert into notificaciones (usuario_id, tipo, titulo, texto, persona_id)
    select id, p_tipo, p_titulo, p_texto, pid from usuarios
    where id = any (destinos) and activo and id is distinct from auth.uid() and coalesce(current_setting('app.silencio', true), '') <> '1' returning 1)
  select count(*)::int from x
$$;
create or replace function public.nombre_persona(pid uuid) returns text
language sql stable security definer set search_path = public as $$ select trim(nombres || ' ' || apellidos) from personas where id = pid $$;
create or replace function public.texto_cargo(c text, pil uuid default null) returns text
language sql stable security definer set search_path = public as $$
  select case c when 'ADMIN' then 'Administrador' when 'PASTOR' then 'Pastor' when 'OBISPO' then 'Obispo' when 'COORDINADOR' then 'Coordinador'
    when 'OBRERO_RED' then 'Pilar de red' when 'OBRERO_LOCAL' then 'Pilar de la iglesia' when 'COLABORADOR' then 'Colaborador de pilar'
    when 'CONSOLIDADOR' then 'Consolidador' when 'DEVOCIONAL' then 'Escritor de devocionales' else 'Miembro' end
    || coalesce(' · ' || (select nombre from pilares where id = pil), '')
$$;

-- ------------------------------------------------------------
--  3. LA PERSONA Y SU AVANCE
-- ------------------------------------------------------------
create or replace function public.tg_personas_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := mi_rol(); libre boolean := auth.uid() is null; interno boolean := coalesce(current_setting('app.interno', true), '') = '1';
begin
  if coalesce(current_setting('app.recalc', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.etapa_actual_id := null;
    new.creado_por := auth.uid();
    new.creado := now();
    new.codigo := 'RGR' || lpad(nextval('personas_codigo_seq')::text, 6, '0');
    new.alerta_en := null;
    if not interno then
      new.en_ruta := true;
      if not libre then new.origen := 'equipo'; new.atendida := true; end if;
    end if;
    new.pilar_id := case when new.en_ruta then primer_pilar() end;
    new.asignada_en := case when new.discipulador_id is not null then now() end;
    if not libre and r not in ('ADMIN', 'PASTOR') then new.perfil_manual := false; end if;
    if not new.perfil_manual then new.perfil_id := null; end if;
  else
    new.id := old.id;
    new.etapa_actual_id := old.etapa_actual_id;
    new.creado_por := old.creado_por;
    new.creado := old.creado;
    new.codigo := old.codigo;
    new.origen := old.origen;
    if not interno then
      new.pilar_id := old.pilar_id; new.en_ruta := old.en_ruta; new.asignada_en := old.asignada_en; new.alerta_en := old.alerta_en;
      if not libre then
        new.atendida := old.atendida;
        if r is distinct from 'ADMIN' then new.iglesia_id := old.iglesia_id; end if;
        if coalesce(r, '') not in ('ADMIN', 'PASTOR') and not tiene_cargo('OBRERO_LOCAL') then new.discipulador_id := old.discipulador_id; end if;
      end if;
    end if;
    if not libre and coalesce(r, '') not in ('ADMIN', 'PASTOR') then
      new.perfil_manual := old.perfil_manual;
      new.perfil_id := old.perfil_id;
    elsif not new.perfil_manual then
      new.perfil_id := old.perfil_id; -- lo recalcula el sistema
    end if;
    if new.discipulador_id is not null and new.discipulador_id is distinct from old.discipulador_id then
      if new.discipulador_id = new.id then raise exception 'Una persona no puede acompañarse a sí misma'; end if;
      if new.discipulador_id in (select descendientes(new.id)) then
        raise exception 'Esa persona está dentro de la red de quien quieres asignarle (se formaría un ciclo)';
      end if;
      if not libre and r is distinct from 'ADMIN' and not exists (select 1 from personas where id = new.discipulador_id and iglesia_id = new.iglesia_id) then
        raise exception 'Quien la acompañe debe ser de la misma iglesia';
      end if;
      new.atendida := true; new.asignada_en := now(); new.alerta_en := null;
    end if;
  end if;
  new.actualizado := now();
  return new;
end $$;
-- El estatus también cambia al elegir iglesia
drop trigger if exists personas_recalcular on public.personas;
create trigger personas_recalcular after insert or update of perfil_manual, iglesia_id, en_ruta on public.personas
  for each row execute function public.tg_personas_recalcular();

-- Por dónde va dentro de un pilar. Vacío: ya lo terminó. Una etapa saltada no la detiene
create or replace function public.etapa_en_pilar(pid uuid, pil uuid) returns uuid
language sql stable security definer set search_path = public as $$
  with s as (
    select e.id, a.estado, row_number() over (order by e.orden, e.nombre) as n
    from etapas e left join avances a on a.etapa_id = e.id and a.persona_id = pid where e.pilar_id = pil and e.activo
  ), t as (select coalesce(max(n) filter (where estado = 'Completado'), 0) as hecho from s)
  select s.id from s, t where s.estado is distinct from 'Completado'
  order by (s.n < t.hecho), (s.estado is distinct from 'En curso'), s.n limit 1
$$;
-- A un pilar que empieza con una etapa del líder o del consolidador se entra sin aprobación del pastor
create or replace function public.pilar_libre(pil uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select e.responsable is not null from etapas e where e.pilar_id = pil and e.activo order by e.orden, e.nombre limit 1), false)
$$;
create or replace function public.avisar_pilar(pid uuid, pil uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_nom text := (select nombre from pilares where id = pil); v_ig uuid := (select iglesia_id from personas where id = pid);
begin
  perform avisar(obrero_de(v_ig, pil), 'asignado', 'Recibes a alguien en ' || v_nom, nombre_persona(pid), pid);
  perform avisar(array(select id from usuarios where persona_id = pid), 'avance', '¡Avanzaste a ' || v_nom || '!', 'Mira tu avance en La ruta', pid);
end $$;

create or replace function public.recalcular_persona(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x personas; v_pil uuid; v_actual uuid; v_sig uuid; v_perfil uuid; v_nuevo uuid; v_pide boolean := false;
begin
  select * into x from personas where id = pid;
  if not found then return; end if;
  v_pil := coalesce(x.pilar_id, case when x.en_ruta then primer_pilar() end);

  if x.en_ruta and v_pil is not null and exists (select 1 from avances where persona_id = pid) then
    loop
      v_actual := etapa_en_pilar(pid, v_pil);
      exit when v_actual is not null;
      select p.id into v_sig from pilares p where p.activo and p.orden > (select orden from pilares where id = v_pil)
        and exists (select 1 from etapas e where e.pilar_id = p.id and e.activo) order by p.orden limit 1;
      exit when v_sig is null;
      if not pilar_libre(v_sig) then v_pide := true; exit; end if;
      v_pil := v_sig;
    end loop;
    -- Terminó todo su pilar: se queda en la última etapa hasta que el pastor apruebe
    if v_actual is null then
      select e.id into v_actual from etapas e where e.pilar_id = v_pil and e.activo order by e.orden desc, e.nombre desc limit 1;
    end if;
  end if;

  delete from pases where persona_id = pid and estado = 'pendiente' and (not v_pide or a_pilar_id is distinct from v_sig);
  if v_pide and x.iglesia_id is not null then
    insert into pases (persona_id, de_pilar_id, a_pilar_id) values (pid, v_pil, v_sig) on conflict do nothing returning id into v_nuevo;
    if v_nuevo is not null then
      perform avisar(pastores_de(x.iglesia_id), 'pase', 'Un paso por aprobar',
        nombre_persona(pid) || ' terminó ' || (select nombre from pilares where id = v_pil) || ' y espera pasar a ' || (select nombre from pilares where id = v_sig), pid);
    end if;
  end if;

  select pf.id into v_perfil from perfiles pf
  where pf.activo and case when pf.criterio = 'iglesia' then x.en_ruta and x.iglesia_id is not null
    else pf.etapa_requerida_id is null
      or exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = pf.etapa_requerida_id and (a.estado = 'Completado' or pf.criterio = 'inicia')) end
  order by pf.orden desc limit 1;

  perform set_config('app.recalc', '1', true);
  update personas set etapa_actual_id = v_actual, pilar_id = v_pil, perfil_id = case when x.perfil_manual then perfil_id else v_perfil end
  where id = pid and (etapa_actual_id is distinct from v_actual or pilar_id is distinct from v_pil or (not x.perfil_manual and perfil_id is distinct from v_perfil));
  perform set_config('app.recalc', '', true);
  if x.pilar_id is not null and v_pil is distinct from x.pilar_id then perform avisar_pilar(pid, v_pil); end if;
end $$;

create or replace function public.recalcular_todo() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not gestiona_red() then raise exception 'No tienes permiso para esta acción'; end if;
  return recalcular_todo_interno();
end $$;

-- Entrar a un pilar que pide aprobación sigue siendo decisión del pastor
create or replace function public.tg_avances_pilar() returns trigger
language plpgsql security definer set search_path = public as $$
declare x personas; v_act int; v_nuevo int; v_pil uuid; v_nom text; v_cerrado text;
begin
  select * into x from personas where id = new.persona_id;
  if not x.en_ruta and x.id in (select personas_reservadas()) then return new; end if;
  v_act := coalesce((select orden from pilares where id = x.pilar_id), -1);
  select p.orden, p.id, p.nombre into v_nuevo, v_pil, v_nom from etapas e join pilares p on p.id = e.pilar_id where e.id = new.etapa_id;
  if v_nuevo <= v_act then return new; end if;
  if auth.uid() is not null and coalesce(mi_rol(), '') not in ('ADMIN', 'PASTOR') and v_act >= 0 then
    select p.nombre into v_cerrado from pilares p where p.activo and p.orden > v_act and p.orden <= v_nuevo
      and exists (select 1 from etapas e where e.pilar_id = p.id and e.activo) and not pilar_libre(p.id) order by p.orden limit 1;
    if v_cerrado is not null then raise exception 'El pastor debe aprobar primero el paso a %', v_cerrado; end if;
  end if;
  perform set_config('app.interno', '1', true);
  update personas set pilar_id = v_pil, en_ruta = true where id = new.persona_id;
  perform set_config('app.interno', '', true);
  update pases set estado = 'aprobado', resuelto_por = auth.uid(), resuelto_en = now() where persona_id = new.persona_id and estado = 'pendiente';
  if v_act >= 0 then perform avisar_pilar(new.persona_id, v_pil); end if;
  return new;
end $$;

create or replace function public.tg_avances_listo() returns trigger
language plpgsql security definer set search_path = public as $$
declare e etapas; v_ig uuid; v_quien text; v_dest uuid[];
begin
  if new.estado <> 'Completado' or (tg_op = 'UPDATE' and old.estado = 'Completado') then return null; end if;
  select * into e from etapas where id = new.etapa_id;
  select iglesia_id into v_ig from personas where id = new.persona_id;
  if e.responsable = 'LIDER' then
    -- Lo que tenía en curso en los pilares anteriores queda terminado
    update avances a set estado = 'Completado', fecha_fin = coalesce(new.fecha_fin, hoy_red()), cerrada_con = e.id
      from etapas v join pilares p on p.id = v.pilar_id
      where a.persona_id = new.persona_id and a.estado = 'En curso' and v.id = a.etapa_id and p.orden < (select orden from pilares where id = e.pilar_id);
    select nombre into v_quien from usuarios where id = auth.uid();
    perform avisar(pastores_de(v_ig), 'paso', e.nombre || ' de ' || nombre_persona(new.persona_id),
      to_char(coalesce(new.fecha_fin, hoy_red()), 'DD/MM/YYYY') || coalesce(' a las ' || to_char(new.hora_fin, 'FMHH12:MI') || case when new.hora_fin < '12:00' then ' a. m.' else ' p. m.' end, '')
      || coalesce(' · Lo registró ' || v_quien, ''), new.persona_id);
  elsif e.consolidacion and not exists (select 1 from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo and g.tipo <> 'INTERES' where m.persona_id = new.persona_id and m.hasta is null) then
    v_dest := pilares_de(v_ig);
    if coalesce(array_length(v_dest, 1), 0) = 0 then v_dest := pastores_de(v_ig); end if;
    perform avisar(v_dest, 'sinlider', 'Asígnale su líder de grupo', nombre_persona(new.persona_id) || ' terminó ' || e.nombre, new.persona_id);
  end if;
  return null;
end $$;
drop trigger if exists avances_listo on public.avances;
create trigger avances_listo after insert or update of estado on public.avances for each row execute function public.tg_avances_listo();

-- El botón Bautizo o Encuentro: sin fecha guarda la de este momento, en hora de Venezuela
create or replace function public.marcar_paso(pid uuid, et uuid, p_fecha date default null, p_hora time default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_f date := coalesce(p_fecha, hoy_red()); v_h time := case when p_fecha is null then date_trunc('minute', now() at time zone 'America/Caracas')::time else p_hora end;
begin
  if not puede_marcar(pid, et) then raise exception 'No tienes permiso para esta acción'; end if;
  if v_f > hoy_red() then raise exception 'La fecha no puede ser futura'; end if;
  insert into avances (persona_id, etapa_id, estado, fecha_inicio, fecha_fin, hora_fin) values (pid, et, 'Completado', v_f, v_f, v_h)
  on conflict (persona_id, etapa_id) do update set estado = 'Completado', fecha_inicio = least(avances.fecha_inicio, excluded.fecha_fin), fecha_fin = excluded.fecha_fin, hora_fin = excluded.hora_fin;
  -- Lo que este paso cerró conserva la misma fecha
  update avances set fecha_fin = v_f where persona_id = pid and cerrada_con = et and fecha_fin is distinct from v_f;
end $$;
-- Si se marcó por error, vuelve a como estaba
create or replace function public.quitar_paso(pid uuid, et uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_vuelve uuid;
begin
  if not puede_marcar(pid, et) then raise exception 'No tienes permiso para esta acción'; end if;
  delete from avances where persona_id = pid and etapa_id = et;
  -- Lo que este paso había cerrado queda otra vez en curso, y la persona vuelve a ese pilar
  select e.pilar_id into v_vuelve from avances a join etapas e on e.id = a.etapa_id join pilares p on p.id = e.pilar_id
    where a.persona_id = pid and a.cerrada_con = et order by p.orden desc limit 1;
  if v_vuelve is not null and not exists (select 1 from avances a join etapas e on e.id = a.etapa_id join pilares p on p.id = e.pilar_id
       where a.persona_id = pid and p.orden > (select orden from pilares where id = v_vuelve)) then
    update avances set estado = 'En curso', fecha_fin = null, cerrada_con = null where persona_id = pid and cerrada_con = et;
    perform set_config('app.recalc', '1', true);
    update personas set pilar_id = v_vuelve where id = pid;
    perform set_config('app.recalc', '', true);
  end if;
  perform recalcular_persona(pid);
end $$;

-- ------------------------------------------------------------
--  4. ENTRAR A LA RED: VISITANTE, MIEMBRO Y EQUIPO PRINCIPAL
-- ------------------------------------------------------------
create or replace function public.pedir_equipo(p_cargo text) returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios;
begin
  select * into u from usuarios where id = auth.uid() and activo for update;
  if u.id is null or u.rol <> 'MIEMBRO' then raise exception 'No tienes permiso para esta acción'; end if;
  if p_cargo is null or p_cargo not in ('OBISPO', 'COORDINADOR', 'OBRERO_RED') then raise exception 'Elige cuál es tu función'; end if;
  if u.pide_equipo = p_cargo or exists (select 1 from cargos where usuario_id = u.id and cargo in ('OBISPO', 'COORDINADOR', 'OBRERO_RED')) then return; end if;
  update usuarios set pide_equipo = p_cargo, pide_equipo_en = now() where id = u.id;
  -- Solo es una alerta: no da ningún acceso
  if u.pide_equipo_en is null or u.pide_equipo_en < now() - interval '1 hour' then
    perform avisar(array(select id from usuarios where rol = 'ADMIN' and activo), 'equipo', 'Dice ser del equipo principal',
      u.nombre || ' dice ser ' || lower(texto_cargo(p_cargo)) || '. Confírmalo antes de darle su perfil', u.persona_id);
  end if;
end $$;
create or replace function public.descartar_equipo(p_usuario uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  update usuarios set pide_equipo = '' where id = p_usuario;
end $$;

create or replace function public.avisar_nueva(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_ig uuid := (select iglesia_id from personas where id = pid);
begin
  perform avisar(pastores_de(v_ig) || pilares_de(v_ig), 'nuevo', 'Persona nueva en ' || (select nombre from iglesias where id = v_ig),
    nombre_persona(pid) || ' quiere ser parte. Asígnale un consolidador', pid);
end $$;

create or replace function public.elegir_iglesia(ig uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p personas;
begin
  select * into p from personas where id = mi_persona() for update;
  if not found or mi_rol() <> 'MIEMBRO' or es_direccion() then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from iglesias where id = ig and activo) then raise exception 'Iglesia no válida'; end if;
  if p.iglesia_id = ig then return mi_ficha(); end if;
  if p.iglesia_id is not null and p.atendida then raise exception 'Para cambiar de iglesia habla con tu pastor'; end if;
  delete from notificaciones where persona_id = p.id and tipo = 'nuevo' and not leida;
  perform set_config('app.interno', '1', true);
  update personas set iglesia_id = ig, atendida = false where id = p.id;
  perform set_config('app.interno', '', true);
  perform avisar_nueva(p.id);
  return mi_ficha();
end $$;

-- Lo que cada persona ve de sí misma, con su avance, sus pastores y su grupo
create or replace function public.mi_ficha() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', p.codigo, 'nombres', p.nombres, 'apellidos', p.apellidos, 'cedula', p.cedula, 'sexo', p.sexo,
    'fechaNacimiento', p.fecha_nacimiento, 'telefono', p.telefono, 'email', p.email, 'direccion', p.direccion,
    'fotoEn', p.foto_en, 'iglesiaId', p.iglesia_id, 'iglesia', i.nombre, 'atendida', p.atendida, 'enRuta', p.en_ruta,
    'perfil', pf.nombre, 'perfilColor', pf.color, 'etapa', e.nombre, 'pilar', pl.nombre,
    'lider', case when not hecho.si then trim(l.nombres || ' ' || l.apellidos) end,
    'esperaGrupo', hecho.si and p.en_ruta and p.pilar_id is not distinct from primer_pilar()
      and not exists (select 1 from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo and g.tipo <> 'INTERES' where m.persona_id = p.id and m.hasta is null),
    'pasos', coalesce((select jsonb_agg(jsonb_build_object('etapaId', v.etapa_id, 'estado', v.estado, 'fecha', v.fecha_fin, 'hora', v.hora_fin)) from avances v where v.persona_id = p.id), '[]'),
    'pastores', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'nombre', trim(q.nombres || ' ' || q.apellidos), 'sexo', q.sexo, 'fotoEn', q.foto_en) order by q.sexo desc, q.nombres)
      from usuarios s join personas q on q.id = s.persona_id where s.rol = 'PASTOR' and s.activo and s.iglesia_id = p.iglesia_id), '[]'),
    'grupos', coalesce((select jsonb_agg(jsonb_build_object('nombre', g.nombre, 'dia', g.dia, 'hora', g.hora, 'lugar', g.lugar, 'lider', trim(gl.nombres || ' ' || gl.apellidos)))
      from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo left join personas gl on gl.id = g.lider_id where m.persona_id = p.id and m.hasta is null), '[]'),
    'historial', case when gestiona_red() then coalesce((select h.texto from historiales h where h.persona_id = p.id), '') end,
    'puedeCambiarIglesia', mi_rol() = 'MIEMBRO' and not es_direccion() and (p.iglesia_id is null or not p.atendida))
  from personas p
  cross join lateral (select exists (select 1 from avances v join etapas c on c.id = v.etapa_id and c.consolidacion where v.persona_id = p.id and v.estado = 'Completado') as si) hecho
  left join iglesias i on i.id = p.iglesia_id left join perfiles pf on pf.id = p.perfil_id
  left join etapas e on e.id = p.etapa_actual_id left join pilares pl on pl.id = e.pilar_id left join personas l on l.id = p.discipulador_id
  where p.id = mi_persona()
$$;

-- ------------------------------------------------------------
--  5. DAR Y QUITAR PERFILES
-- ------------------------------------------------------------
-- Quien recibe un cargo ya no es "persona nueva por atender"
create or replace function public.dar_por_atendida(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from personas where id = pid and not atendida) then return; end if;
  perform set_config('app.interno', '1', true);
  update personas set atendida = true where id = pid;
  perform set_config('app.interno', '', true);
  update notificaciones set leida = true where persona_id = pid and tipo = 'nuevo';
end $$;

-- Administrador, obispo y coordinadores ya cumplieron la ruta: no salen como discípulos
create or replace function public.ajustar_ruta(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios; v_fuera boolean;
begin
  select * into u from usuarios where id = uid;
  if u.persona_id is null then return; end if;
  v_fuera := u.persona_id in (select personas_reservadas());
  if exists (select 1 from personas where id = u.persona_id and en_ruta = v_fuera) then
    perform set_config('app.interno', '1', true);
    update personas set en_ruta = not v_fuera, atendida = atendida or v_fuera, pilar_id = case when v_fuera then pilar_id else coalesce(pilar_id, primer_pilar()) end where id = u.persona_id;
    perform set_config('app.interno', '', true);
  end if;
end $$;

create or replace function public.tg_nombrado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'grupos' then
    perform dar_por_atendida(new.lider_id); perform dar_por_atendida(new.colaborador_id);
  elsif tg_table_name = 'usuarios' then
    if new.rol <> 'MIEMBRO' then perform dar_por_atendida(new.persona_id); end if;
    perform ajustar_ruta(new.id);
  elsif tg_op = 'DELETE' then
    -- Deja de ser obispo o coordinador: vuelve a su iglesia y a la ruta
    if old.cargo in ('OBISPO', 'COORDINADOR') then
      update usuarios u set iglesia_id = (select iglesia_id from personas where id = u.persona_id) where id = old.usuario_id and rol = 'MIEMBRO';
      perform ajustar_ruta(old.usuario_id);
    end if;
  else
    perform dar_por_atendida((select persona_id from usuarios where id = new.usuario_id));
    if new.cargo in ('OBISPO', 'COORDINADOR') then
      update usuarios set iglesia_id = iglesia_id where id = new.usuario_id and rol = 'MIEMBRO';
      perform ajustar_ruta(new.usuario_id);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists nombrado on public.cargos;
drop trigger if exists nombrado_quitar on public.cargos;
drop trigger if exists nombrado on public.grupos;
drop trigger if exists nombrado on public.usuarios;
create trigger nombrado after insert on public.cargos for each row when (new.cargo <> 'DEVOCIONAL') execute function public.tg_nombrado();
create trigger nombrado_quitar after delete on public.cargos for each row execute function public.tg_nombrado();
create trigger nombrado after insert or update of lider_id, colaborador_id on public.grupos for each row execute function public.tg_nombrado();
create trigger nombrado after insert or update of rol, persona_id on public.usuarios for each row execute function public.tg_nombrado();

-- Obispo y coordinadores son de toda la red: su cuenta no depende de una iglesia.
-- Cada iglesia tiene un pastor y una pastora, y no más de dos
create or replace function public.tg_usuarios_orden() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sexo text;
begin
  if new.rol = 'MIEMBRO' and exists (select 1 from cargos where usuario_id = new.id and cargo in ('OBISPO', 'COORDINADOR')) then new.iglesia_id := null; end if;
  if new.rol = 'PASTOR' and new.activo and (tg_op = 'INSERT' or old.rol <> 'PASTOR' or not old.activo or old.iglesia_id is distinct from new.iglesia_id) then
    perform pg_advisory_xact_lock(hashtext('pastores' || coalesce(new.iglesia_id::text, '')));
    if (select count(*) from usuarios where rol = 'PASTOR' and activo and iglesia_id = new.iglesia_id and id <> new.id) >= 2 then raise exception 'Esta iglesia ya tiene pastor y pastora'; end if;
    select sexo into v_sexo from personas where id = new.persona_id;
    if coalesce(v_sexo, '') <> '' and exists (select 1 from usuarios o join personas p on p.id = o.persona_id where o.rol = 'PASTOR' and o.activo and o.iglesia_id = new.iglesia_id and o.id <> new.id and p.sexo = v_sexo) then
      raise exception 'Esta iglesia ya tiene %', case v_sexo when 'Femenino' then 'pastora' else 'pastor' end;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists usuarios_orden on public.usuarios;
create trigger usuarios_orden before insert or update of rol, iglesia_id, activo on public.usuarios for each row execute function public.tg_usuarios_orden();

create or replace function public.tg_usuarios_cargos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from cargos where usuario_id = new.id and iglesia_id is not null and iglesia_id is distinct from new.iglesia_id;
  if new.iglesia_id is not null and new.persona_id is not null then
    update grupos set lider_id = null where lider_id = new.persona_id and iglesia_id <> new.iglesia_id;
    update grupos set colaborador_id = null where colaborador_id = new.persona_id and iglesia_id <> new.iglesia_id;
  end if;
  return null;
end $$;

create or replace function public.guardar_cargos(p_usuario uuid, p_cargos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios; c record; v_otro text; permitidos text[]; v_nuevos text[] := '{}';
begin
  select * into u from usuarios where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if es_admin() then permitidos := array['OBISPO', 'COORDINADOR', 'OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR', 'DEVOCIONAL'];
  elsif mi_rol() = 'PASTOR' and u.rol = 'MIEMBRO' and u.iglesia_id = mi_iglesia() then permitidos := array['OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR'];
  else raise exception 'No tienes permiso para esta acción'; end if;

  delete from cargos g where g.usuario_id = p_usuario and g.cargo = any (permitidos)
    and not exists (select 1 from jsonb_array_elements(coalesce(p_cargos, '[]')) j where j ->> 'cargo' = g.cargo and coalesce(j ->> 'pilarId', '') = coalesce(g.pilar_id::text, ''));
  for c in select distinct j ->> 'cargo' as cargo, nullif(j ->> 'pilarId', '')::uuid as pil from jsonb_array_elements(coalesce(p_cargos, '[]')) j loop
    if c.cargo is null or not (c.cargo = any (permitidos)) or exists (select 1 from cargos g where g.usuario_id = p_usuario and g.cargo = c.cargo and g.pilar_id is not distinct from c.pil) then continue; end if;
    select * into u from usuarios where id = p_usuario;
    if c.cargo in ('OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR') then
      if u.iglesia_id is null then raise exception 'Esa persona todavía no tiene iglesia'; end if;
      if u.persona_id is null then raise exception 'Vincula primero su ficha de persona'; end if;
    end if;
    if c.cargo in ('OBRERO_RED', 'OBRERO_LOCAL') then
      -- El puesto de alguien sin acceso queda libre
      delete from cargos g using usuarios x where x.id = g.usuario_id and not x.activo and g.cargo = c.cargo and g.pilar_id = c.pil and (c.cargo = 'OBRERO_RED' or g.iglesia_id = u.iglesia_id);
      select x.nombre into v_otro from cargos g join usuarios x on x.id = g.usuario_id
        where g.cargo = c.cargo and g.pilar_id = c.pil and (c.cargo = 'OBRERO_RED' or g.iglesia_id = u.iglesia_id) limit 1;
      if v_otro is not null then raise exception '% ya es %. Quítale el cargo primero', v_otro, texto_cargo(c.cargo, c.pil); end if;
    end if;
    insert into cargos (usuario_id, cargo, pilar_id, iglesia_id) values (p_usuario, c.cargo,
      case when c.cargo in ('OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR') then c.pil end, case when c.cargo in ('OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR') then u.iglesia_id end);
    v_nuevos := v_nuevos || texto_cargo(c.cargo, c.pil);
    if c.cargo in ('OBISPO', 'COORDINADOR', 'OBRERO_RED') then update usuarios set pide_equipo = '' where id = p_usuario; end if;
  end loop;
  if array_length(v_nuevos, 1) > 0 then
    perform avisar(array[p_usuario], 'cargo', 'Tienes un perfil nuevo', array_to_string(v_nuevos, ', ') || '. Tócalo para ver tus opciones nuevas', null);
  end if;
end $$;

create or replace function public.cambiar_rol(p_usuario uuid, p_rol text, p_iglesia uuid default null, p_sexo text default '') returns void
language plpgsql security definer set search_path = public as $$
declare yo usuarios; u usuarios;
begin
  select * into yo from usuarios where id = auth.uid() and activo;
  if yo.rol is distinct from 'ADMIN' then raise exception 'No tienes permiso para esta acción'; end if;
  select * into u from usuarios where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if p_rol is null or p_rol not in ('ADMIN', 'PASTOR', 'MIEMBRO') then raise exception 'Rol inválido'; end if;
  if u.id = yo.id then raise exception 'No puedes cambiar tu propio rol'; end if;
  if u.principal and not yo.principal then raise exception 'Es un administrador principal: solo otro principal puede cambiarlo'; end if;
  if u.principal and p_rol <> 'ADMIN' then raise exception 'Quítale primero el cargo de administrador principal'; end if;
  if p_rol <> 'ADMIN' and u.persona_id is null then raise exception 'Vincula primero su ficha de persona'; end if;
  if p_rol = 'PASTOR' then
    if not exists (select 1 from iglesias where id = p_iglesia and activo) then raise exception 'Selecciona la iglesia'; end if;
    perform set_config('app.interno', '1', true);
    update personas set iglesia_id = p_iglesia, atendida = true, sexo = case when p_sexo in ('Masculino', 'Femenino') then p_sexo else sexo end where id = u.persona_id;
    perform set_config('app.interno', '', true);
    delete from cargos where usuario_id = u.id and cargo in ('OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR');
    update usuarios set rol = 'PASTOR', iglesia_id = p_iglesia, zona_id = null, pide_equipo = '', modificado_por = yo.id where id = u.id;
  elsif p_rol = 'ADMIN' then
    update usuarios set rol = 'ADMIN', iglesia_id = null, zona_id = null, pide_equipo = '', modificado_por = yo.id where id = u.id;
  else
    update usuarios set rol = 'MIEMBRO', iglesia_id = (select iglesia_id from personas where id = u.persona_id), zona_id = null, modificado_por = yo.id where id = u.id;
  end if;
  if p_rol <> 'MIEMBRO' and p_rol <> u.rol then
    perform avisar(array[u.id], 'cargo', 'Tienes un perfil nuevo', texto_cargo(p_rol) || '. Tócalo para ver tus opciones nuevas', null);
  end if;
end $$;

-- Quitar o devolver el acceso: el administrador, el obispo y los coordinadores
create or replace function public.cambiar_acceso(p_usuario uuid, p_activo boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios;
begin
  if not gestiona_red() or p_activo is null then raise exception 'No tienes permiso para esta acción'; end if;
  select * into u from usuarios where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if u.id = auth.uid() then raise exception 'No puedes quitarte el acceso a ti mismo'; end if;
  if jerarquia(auth.uid()) >= jerarquia(u.id) then raise exception 'No puedes cambiar el acceso de esta persona'; end if;
  update usuarios set activo = p_activo, modificado_por = auth.uid() where id = u.id;
  if not p_activo then delete from push_suscripciones where usuario_id = u.id; end if;
  begin
    update auth.users set banned_until = case when p_activo then null else now() + interval '100 years' end where id = u.id;
    if not p_activo then delete from auth.sessions where user_id = u.id; end if;
  exception when others then null; -- sin acceso a esas tablas igual queda sin ver nada
  end;
end $$;

-- ------------------------------------------------------------
--  6. GRUPOS: LÍDER Y COLABORADOR
-- ------------------------------------------------------------
create or replace function public.tg_grupos_lider() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.iglesia_id := old.iglesia_id; new.tipo := old.tipo; end if;
  if new.colaborador_id = new.lider_id then raise exception 'El colaborador debe ser otra persona, no el mismo líder'; end if;
  if new.lider_id is not null and (tg_op = 'INSERT' or new.lider_id is distinct from old.lider_id) then
    if not exists (select 1 from personas where id = new.lider_id and iglesia_id = new.iglesia_id) then raise exception 'El líder debe ser de la misma iglesia'; end if;
    perform avisar(array(select id from usuarios where persona_id = new.lider_id), 'cargo', 'Tienes un grupo a tu cargo', new.nombre || '. Tócalo para verlo', null);
  end if;
  if new.colaborador_id is not null and (tg_op = 'INSERT' or new.colaborador_id is distinct from old.colaborador_id) then
    if not exists (select 1 from personas where id = new.colaborador_id and iglesia_id = new.iglesia_id) then raise exception 'El colaborador debe ser de la misma iglesia'; end if;
    perform avisar(array(select id from usuarios where persona_id = new.colaborador_id), 'cargo', 'Eres colaborador de un grupo', new.nombre || '. Tócalo para verlo', null);
  end if;
  return new;
end $$;

create or replace function public.grupos_nombres() returns table (id uuid, lider text, colaborador text)
language sql stable security definer set search_path = public as $$
  select g.id, nombre_persona(g.lider_id), nombre_persona(g.colaborador_id) from grupos g where g.id in (select grupos_visibles())
$$;

create or replace function public.grupo_detalle(g uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'administra', puede_grupos(x.iglesia_id), 'lidera', x.id in (select mis_grupos()), 'pasa', puede_reunion(x.id),
    'miembros', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', trim(p.nombres || ' ' || p.apellidos), 'telefono', p.telefono,
          'enRuta', p.en_ruta or p.origen <> 'interes', 'desde', m.desde,
          'marca', p.id in (select personas_lidero()) or p.id in (select personas_editables()),
          'pasos', case when p.en_ruta and x.tipo <> 'INTERES' then coalesce((select jsonb_agg(jsonb_build_object('etapaId', e.id, 'nombre', e.nombre, 'hecho', coalesce(a.estado = 'Completado', false), 'fecha', a.fecha_fin, 'hora', a.hora_fin) order by pl.orden, e.orden)
              from etapas e join pilares pl on pl.id = e.pilar_id and pl.activo left join avances a on a.etapa_id = e.id and a.persona_id = p.id where e.activo and e.responsable = 'LIDER'), '[]') else '[]' end)
        order by p.nombres, p.apellidos) from grupo_miembros m join personas p on p.id = m.persona_id where m.grupo_id = x.id and m.hasta is null), '[]'),
    'reuniones', coalesce((select jsonb_agg(to_jsonb(r) order by r.fecha desc) from (select id, fecha, tema, novedades, presentes, total from grupo_reuniones where grupo_id = x.id order by fecha desc limit 20) r), '[]'))
  from grupos x where x.id = g and x.id in (select grupos_visibles())
$$;

create or replace function public.agregar_a_grupo(g uuid, pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x grupos; v_et uuid; v_falta text; v_ruta boolean;
begin
  select * into x from grupos where id = g and activo;
  if not found or not puede_grupos(x.iglesia_id) or pid not in (select personas_visibles()) then raise exception 'No tienes permiso para esta acción'; end if;
  if not exists (select 1 from personas where id = pid and iglesia_id = x.iglesia_id) then raise exception 'La persona debe ser de la misma iglesia'; end if;
  select en_ruta into v_ruta from personas where id = pid;
  -- El líder de grupo se asigna al terminar Mi primer paso
  if x.tipo = 'ALCANCE' and v_ruta then
    select e.nombre into v_falta from etapas e where e.consolidacion and e.activo
      and not exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = e.id and a.estado = 'Completado') limit 1;
    if v_falta is not null then raise exception 'Primero debe terminar %', v_falta; end if;
  end if;
  -- Un solo grupo de cada tipo a la vez
  update grupo_miembros m set hasta = current_date from grupos o where o.id = m.grupo_id and o.tipo = x.tipo and o.id <> g and m.persona_id = pid and m.hasta is null;
  insert into grupo_miembros (grupo_id, persona_id) values (g, pid) on conflict (grupo_id, persona_id) do update set hasta = null, desde = case when grupo_miembros.hasta is null then grupo_miembros.desde else current_date end;
  -- Entrar a un grupo de alcance o de conexión inicia esa etapa de la ruta
  select e.id into v_et from etapas e where e.grupo_tipo = x.tipo and e.activo limit 1;
  if v_et is not null and v_ruta then
    insert into avances (persona_id, etapa_id, estado, fecha_inicio) values (pid, v_et, 'En curso', current_date) on conflict (persona_id, etapa_id) do nothing;
  end if;
  update notificaciones set leida = true where persona_id = pid and tipo = 'sinlider';
  perform avisar(array(select id from usuarios where persona_id in (x.lider_id, x.colaborador_id)), 'grupo', 'Alguien nuevo en ' || x.nombre, nombre_persona(pid), null);
  perform avisar(array(select id from usuarios where persona_id = pid), 'lider', 'Ya tienes grupo', 'Ahora eres parte de ' || x.nombre || coalesce('. Tu líder es ' || nombre_persona(x.lider_id), ''), pid);
end $$;

create or replace function public.guardar_reunion(g uuid, p_fecha date, p_tema text, p_novedades text, p_presentes uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare x grupos; v_tipo text; v_si int; v_total int;
begin
  select * into x from grupos where id = g and activo;
  if not found or not puede_reunion(g) then raise exception 'No tienes permiso para esta acción'; end if;
  if p_fecha is null or p_fecha > hoy_red() then raise exception 'La fecha no puede ser futura'; end if;
  v_tipo := case x.tipo when 'INTERES' then 'Grupo de interés' when 'ALCANCE' then 'Grupo de alcance' else 'Grupo de conexión' end;
  insert into asistencias (persona_id, iglesia_id, fecha, tipo, etapa_id, presente, grupo_id)
    select p.id, x.iglesia_id, p_fecha, v_tipo, p.etapa_actual_id, p.id = any (coalesce(p_presentes, '{}')), g
    from grupo_miembros m join personas p on p.id = m.persona_id where m.grupo_id = g and m.hasta is null
  on conflict (persona_id, fecha, tipo) do update set presente = excluded.presente, grupo_id = excluded.grupo_id, registrado_por = auth.uid();
  select count(*) filter (where p_presentes @> array[m.persona_id]), count(*) into v_si, v_total from grupo_miembros m where m.grupo_id = g and m.hasta is null;
  insert into grupo_reuniones (grupo_id, fecha, tema, novedades, presentes, total) values (g, p_fecha, left(coalesce(p_tema, ''), 200), left(coalesce(p_novedades, ''), 2000), v_si, v_total)
  on conflict (grupo_id, fecha) do update set tema = excluded.tema, novedades = excluded.novedades, presentes = excluded.presentes, total = excluded.total, registrado_por = auth.uid();
  return v_si;
end $$;

-- Terminaron Mi primer paso y todavía no tienen líder de grupo
create or replace function public.esperan_grupo() returns table (id uuid, nombre text, telefono text, iglesia_id uuid, desde date, foto_en timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, trim(p.nombres || ' ' || p.apellidos), p.telefono, p.iglesia_id, v.fecha_fin, p.foto_en
  from personas p join lateral (select a.fecha_fin from avances a join etapas e on e.id = a.etapa_id and e.consolidacion where a.persona_id = p.id and a.estado = 'Completado' limit 1) v on true
  where p.en_ruta and p.estado = 'Activo' and p.id in (select personas_editables()) and puede_grupos(p.iglesia_id)
    and not exists (select 1 from grupo_miembros m join grupos g on g.id = m.grupo_id and g.activo and g.tipo <> 'INTERES' where m.persona_id = p.id and m.hasta is null)
    and not exists (select 1 from avances a join etapas e on e.id = a.etapa_id where a.persona_id = p.id and a.estado = 'Completado' and e.pilar_id is distinct from primer_pilar())
  order by v.fecha_fin nulls first, 2
$$;

create or replace function public.equipo_iglesia(ig uuid) returns table (id uuid, nombre text, cargos text[])
language sql stable security definer set search_path = public as $$
  select p.id, trim(p.nombres || ' ' || p.apellidos),
    array(select c.cargo from cargos c where c.usuario_id = u.id) || case when u.rol = 'MIEMBRO' then '{}'::text[] else array[u.rol] end
  from usuarios u join personas p on p.id = u.persona_id
  where p.iglesia_id = ig and u.activo and p.estado = 'Activo' and puede_grupos(ig) and p.id not in (select personas_reservadas()) order by 2
$$;

-- ------------------------------------------------------------
--  7. LO QUE MIRAN EL OBISPO, LOS COORDINADORES Y LOS PILARES DE RED
-- ------------------------------------------------------------
-- Números de toda la red, sin nombres ni datos de nadie
create or replace function public.estadisticas_base() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (gestiona_red() or tiene_cargo('OBRERO_RED')) then raise exception 'No tienes permiso para esta acción'; end if;
  with ps as (select p.*, row_number() over (order by p.creado, p.id)::text as k from personas p where p.atendida and p.en_ruta and p.iglesia_id is not null)
  select jsonb_build_object(
    'personas', coalesce((select jsonb_agg(jsonb_build_object('id', a.k, 'iglesiaId', a.iglesia_id, 'estado', a.estado, 'etapaActualId', a.etapa_actual_id, 'perfilId', a.perfil_id,
        'fechaIngreso', a.fecha_ingreso, 'discipuladorId', b.k)) from ps a left join ps b on b.id = a.discipulador_id), '[]'),
    'avances', coalesce((select jsonb_agg(jsonb_build_object('personaId', ps.k, 'etapaId', v.etapa_id, 'estado', v.estado, 'fechaInicio', v.fecha_inicio, 'fechaFin', v.fecha_fin)) from avances v join ps on ps.id = v.persona_id), '[]'),
    'asistencias', coalesce((select jsonb_agg(jsonb_build_object('personaId', ps.k, 'fecha', s.fecha, 'presente', s.presente)) from asistencias s join ps on ps.id = s.persona_id where s.fecha >= hoy_red() - 61), '[]'),
    'hitos', coalesce((select jsonb_agg(jsonb_build_object('personaId', ps.k, 'hitoId', h.hito_id, 'fecha', h.fecha)) from hitos_persona h join ps on ps.id = h.persona_id), '[]'))
  into r;
  return r;
end $$;

-- Quién sirve en cada iglesia
create or replace function public.equipo_red() returns table (iglesia_id uuid, persona_id uuid, nombre text, cargo text, pilar text, foto_en timestamptz)
language sql stable security definer set search_path = public as $$
  select t.ig, p.id, trim(p.nombres || ' ' || p.apellidos), t.cargo, t.pilar, p.foto_en from (
    select u.iglesia_id as ig, u.persona_id as pid, case when q.sexo = 'Femenino' then 'PASTORA' else 'PASTOR' end as cargo, null::text as pilar, 0 as n, 0 as o from usuarios u join personas q on q.id = u.persona_id where u.rol = 'PASTOR' and u.activo
    union all
    select c.iglesia_id, u.persona_id, c.cargo, l.nombre, array_position(array['OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR'], c.cargo), coalesce(l.orden, 0) from cargos c join usuarios u on u.id = c.usuario_id and u.activo left join pilares l on l.id = c.pilar_id where c.iglesia_id is not null
    union all
    select g.iglesia_id, g.lider_id, 'LIDER_GRUPO', g.nombre, 4, 0 from grupos g where g.activo and g.lider_id is not null
    union all
    select g.iglesia_id, g.colaborador_id, 'COLAB_GRUPO', g.nombre, 5, 0 from grupos g where g.activo and g.colaborador_id is not null
  ) t join personas p on p.id = t.pid
  where (gestiona_red() or tiene_cargo('OBRERO_RED')) order by t.ig, t.n, t.o, 3
$$;

-- El historial de quienes dirigen la red, para todos los que tienen cuenta
create or replace function public.lideres_red() returns table (id uuid, nombre text, cargo text, historial text, foto_en timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, trim(p.nombres || ' ' || p.apellidos),
    coalesce((select texto_cargo(c.cargo) from cargos c where c.usuario_id = u.id and c.cargo in ('OBISPO', 'COORDINADOR') order by c.cargo desc limit 1), 'Administrador'), h.texto, p.foto_en
  from historiales h join personas p on p.id = h.persona_id join usuarios u on u.persona_id = p.id and u.activo
  where mi_rol() is not null and trim(h.texto) <> '' and p.id in (select personas_reservadas())
  order by case when u.rol = 'ADMIN' and not exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo in ('OBISPO', 'COORDINADOR')) then 9 else jerarquia(u.id) end, 2
$$;

-- ------------------------------------------------------------
--  8. EVENTOS, DEVOCIONALES Y FOTOS
-- ------------------------------------------------------------
create or replace function public.avisar_evento(eid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare e eventos; n int;
begin
  select * into e from eventos where id = eid for update;
  if not found or not coalesce(gestiona_red() or (mi_rol() = 'PASTOR' and e.iglesia_id = mi_iglesia()), false) then
    raise exception 'No tienes permiso para esta acción';
  end if;
  if e.avisado_en is not null or not e.publicado or e.fecha < hoy_red() then return 0; end if;
  insert into notificaciones (usuario_id, tipo, titulo, texto)
    select u.id, 'evento', e.titulo,
           to_char(e.fecha, 'DD/MM/YYYY') || coalesce(' a las ' || to_char(e.hora, 'FMHH12:MI') || case when e.hora < '12:00' then ' a. m.' else ' p. m.' end, '')
           || case when e.lugar <> '' then ' · ' || e.lugar else '' end
    from usuarios u where u.activo and u.id <> auth.uid() and (e.iglesia_id is null or u.iglesia_id = e.iglesia_id);
  get diagnostics n = row_count;
  update eventos set avisado_en = now() where id = eid;
  return n;
end $$;
create or replace function public.publicar_devocional() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(gestiona_red() or tiene_cargo('DEVOCIONAL'), false) then raise exception 'No tienes permiso para esta acción'; end if;
  return avisar_devocional();
end $$;

-- Cambiar una foto: la propia, o la de quien puede corregir
create or replace function public.puede_foto(archivo text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  if archivo !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then return false; end if;
  v_id := left(archivo, 36)::uuid;
  return v_id = mi_persona() or v_id in (select personas_editables());
end $$;
-- Verla: además, la de los pastores de su iglesia y la de quienes escribieron su historial
create or replace function public.puede_ver_foto(archivo text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  if archivo !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' or mi_rol() is null then return false; end if;
  v_id := left(archivo, 36)::uuid;
  return coalesce(v_id = mi_persona(), false) or v_id in (select personas_visibles())
    or exists (select 1 from usuarios u where u.persona_id = v_id and u.rol = 'PASTOR' and u.activo and (u.iglesia_id = mi_iglesia() or gestiona_red() or tiene_cargo('OBRERO_RED')))
    or v_id in (select l.id from lideres_red() l);
end $$;
drop policy if exists "rgr fotos ver" on storage.objects;
create policy "rgr fotos ver" on storage.objects for select to authenticated using (bucket_id = 'fotos' and public.puede_ver_foto(name));

-- ------------------------------------------------------------
--  9. SEGURIDAD POR FILA
-- ------------------------------------------------------------
alter table public.historiales enable row level security;
alter table public.pastores_datos enable row level security;
revoke all on public.historiales, public.pastores_datos from anon, authenticated;
grant select, insert, update on public.historiales, public.pastores_datos to authenticated;
grant all on public.historiales, public.pastores_datos to service_role;

do $$
declare t text; p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' and permissive = 'PERMISSIVE'
    and tablename in ('personas', 'avances', 'asistencias', 'seguimientos', 'cargos', 'usuarios', 'eventos', 'devocionales', 'red_info', 'programas', 'pilares', 'etapas', 'perfiles', 'hitos', 'historiales', 'pastores_datos') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
  -- La ruta y sus estatus: todos la leen; la acomodan el administrador, el obispo y los coordinadores
  foreach t in array array['pilares', 'etapas', 'perfiles', 'hitos'] loop
    execute format('create policy leer on public.%I for select to authenticated using (public.mi_rol() is not null)', t);
    execute format('create policy gestion on public.%I for all to authenticated using (public.gestiona_red()) with check (public.gestiona_red())', t);
  end loop;
  foreach t in array array['red_info', 'programas'] loop
    execute format('create policy gestion on public.%I for all to authenticated using (public.gestiona_red()) with check (public.gestiona_red())', t);
  end loop;
end $$;
create policy leer on public.red_info for select to anon, authenticated using (true);
create policy leer on public.programas for select to anon, authenticated using (activo);

create policy leer on public.personas for select to authenticated using (
  public.es_admin()
  or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia() and id not in (select public.personas_reservadas()))
  or (iglesia_id in (select public.mis_iglesias_apoyo()) and id is distinct from public.mi_persona() and id not in (select public.personas_reservadas()))
  or id in (select public.personas_visibles())
);
create policy crear on public.personas for insert to authenticated with check (public.puede_escribir_persona(iglesia_id, discipulador_id));
create policy editar on public.personas for update to authenticated using (id in (select public.personas_editables())) with check (id in (select public.personas_editables()));
create policy borrar on public.personas for delete to authenticated using (public.es_admin());

create policy leer on public.avances for select to authenticated using (persona_id in (select public.personas_visibles()));
create policy crear on public.avances for insert to authenticated with check (public.puede_marcar(persona_id, etapa_id));
create policy editar on public.avances for update to authenticated using (public.puede_marcar(persona_id, etapa_id)) with check (public.puede_marcar(persona_id, etapa_id));
create policy borrar on public.avances for delete to authenticated using (public.puede_marcar(persona_id, etapa_id));

create policy leer on public.asistencias for select to authenticated using (persona_id in (select public.personas_visibles()));
create policy crear on public.asistencias for insert to authenticated with check (public.puede_asistencia(persona_id));
create policy editar on public.asistencias for update to authenticated using (public.puede_asistencia(persona_id)) with check (public.puede_asistencia(persona_id));
create policy borrar on public.asistencias for delete to authenticated using (persona_id in (select public.personas_editables()));

create policy leer on public.seguimientos for select to authenticated using (persona_id in (select public.personas_visibles()));
create policy crear on public.seguimientos for insert to authenticated with check (persona_id in (select public.personas_editables()) or persona_id in (select public.personas_consolida()));
create policy borrar on public.seguimientos for delete to authenticated using (public.es_admin());

create policy leer on public.usuarios for select to authenticated using (
  id = auth.uid() or public.gestiona_red() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()));
create policy leer on public.cargos for select to authenticated using (
  usuario_id = auth.uid() or public.gestiona_red() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()));

create policy leer on public.eventos for select to authenticated using (public.mi_rol() is not null and publicado);
create policy escribir on public.eventos for all to authenticated
  using (public.gestiona_red() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()))
  with check (public.gestiona_red() or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia()));
create policy leer on public.devocionales for select to authenticated using (public.mi_rol() is not null and publicado and fecha <= public.hoy_red());
create policy escribir on public.devocionales for all to authenticated
  using (public.gestiona_red() or public.tiene_cargo('DEVOCIONAL')) with check (public.gestiona_red() or public.tiene_cargo('DEVOCIONAL'));

create policy leer on public.historiales for select to authenticated using (public.es_admin() or persona_id = public.mi_persona());
create policy escribir on public.historiales for insert to authenticated with check (public.es_admin() or (public.es_direccion() and persona_id = public.mi_persona()));
create policy editar on public.historiales for update to authenticated using (public.es_admin() or (public.es_direccion() and persona_id = public.mi_persona())) with check (public.es_admin() or (public.es_direccion() and persona_id = public.mi_persona()));
create policy leer on public.pastores_datos for select to authenticated using (public.gestiona_red() or persona_id = public.mi_persona());
create policy escribir on public.pastores_datos for insert to authenticated with check (public.mi_rol() = 'PASTOR' and persona_id = public.mi_persona());
create policy editar on public.pastores_datos for update to authenticated using (public.mi_rol() = 'PASTOR' and persona_id = public.mi_persona()) with check (public.mi_rol() = 'PASTOR' and persona_id = public.mi_persona());

-- La bitácora anota los cambios del historial. Los datos de salud del pastor no se copian ahí
drop trigger if exists bitacora on public.historiales;
create trigger bitacora after insert or update or delete on public.historiales for each row execute function public.tg_bitacora();

-- ------------------------------------------------------------
--  10. PUESTA EN MARCHA (una sola vez)
-- ------------------------------------------------------------
do $$
declare v_ids uuid[]; v_base uuid; v_min int; v_orden int; x record;
begin
  perform set_config('app.silencio', '1', true);
  if not exists (select 1 from config_privada where clave = 'orden_listo') then
    -- Encuentro reúne los pasos de Una nueva historia: pre-retiro, retiro y una vida victoriosa
    if not exists (select 1 from etapas where activo and lower(nombre) = 'encuentro') then
      select array_agg(id order by orden, nombre), min(orden) into v_ids, v_min from etapas where activo and lower(nombre) like 'una nueva historia%';
      if v_ids is not null then
        v_base := v_ids[array_upper(v_ids, 1)];
        insert into avances (persona_id, etapa_id, estado, fecha_inicio)
          select a.persona_id, v_base, 'En curso', min(coalesce(a.fecha_inicio, a.fecha_fin)) from avances a where a.etapa_id = any (v_ids) group by a.persona_id
        on conflict (persona_id, etapa_id) do update set fecha_inicio = least(avances.fecha_inicio, excluded.fecha_inicio);
        update etapas set activo = false where id = any (v_ids) and id <> v_base;
        update etapas set nombre = 'Encuentro', orden = v_min, descripcion = case when descripcion = '' then 'Una nueva historia: pre-retiro, retiro y una vida victoriosa' else descripcion end where id = v_base;
      else
        insert into etapas (pilar_id, nombre, orden) select pilar_id, 'Encuentro', orden + 1 from etapas where activo and lower(nombre) = 'bautizo' limit 1;
      end if;
    end if;
    update etapas set responsable = 'CONSOLIDADOR' where activo and responsable is null and (consolidacion or lower(nombre) = 'ganar');
    update etapas set responsable = 'LIDER' where activo and responsable is null and lower(nombre) in ('bautizo', 'encuentro');
    -- Estatus Miembro: se obtiene al elegir iglesia
    if not exists (select 1 from perfiles where criterio = 'iglesia') then
      select coalesce(min(orden) filter (where lower(nombre) = 'visitante'), min(orden), 0) into v_orden from perfiles;
      update perfiles set orden = orden + 1 where orden > v_orden;
      insert into perfiles (nombre, descripcion, color, orden, criterio) values ('Miembro', 'Ya eligió su iglesia', '#0f766e', v_orden + 1, 'iglesia');
    end if;
    insert into config_privada (clave, valor) values ('orden_listo', now()::text);
  end if;
  -- Quienes ya tenían un cargo dejan de estar como nuevos, y la dirección sale de la lista de discípulos
  for x in select u.id, u.persona_id, u.rol <> 'MIEMBRO' or exists (select 1 from cargos c where c.usuario_id = u.id and c.cargo <> 'DEVOCIONAL')
      or exists (select 1 from grupos g where u.persona_id in (g.lider_id, g.colaborador_id)) as sirve from usuarios u where u.persona_id is not null and u.activo loop
    if x.sirve then perform dar_por_atendida(x.persona_id); end if;
    if x.persona_id in (select personas_reservadas()) then perform ajustar_ruta(x.id); end if;
  end loop;
  perform recalcular_todo_interno();
  perform set_config('app.silencio', '', true);
end $$;

-- La app la usa para saber si la base está al día
create or replace function public.version_base() returns int language sql stable set search_path = public as $$ select 8 $$;

-- ------------------------------------------------------------
--  11. PERMISOS DE FUNCIONES: cerradas, y abiertas solo las que usa la app
-- ------------------------------------------------------------
do $$
declare f record;
  internas text[] := array['jerarquia', 'pilares_de', 'avisar', 'nombre_persona', 'texto_cargo', 'tg_personas_proteger', 'etapa_en_pilar', 'pilar_libre', 'avisar_pilar', 'recalcular_persona',
    'tg_avances_pilar', 'tg_avances_listo', 'avisar_nueva', 'dar_por_atendida', 'ajustar_ruta', 'tg_nombrado', 'tg_usuarios_orden', 'tg_usuarios_cargos', 'tg_grupos_lider', 'puede_atender', 'puede_reunion'];
  abiertas text[] := array['es_direccion', 'gestiona_red', 'personas_reservadas', 'mis_iglesias_apoyo', 'es_equipo', 'iglesias_visibles', 'personas_editables', 'personas_consolida', 'personas_lidero', 'personas_visibles',
    'puede_marcar', 'puede_asistencia', 'grupos_visibles', 'mis_permisos', 'recalcular_todo', 'marcar_paso', 'quitar_paso', 'pedir_equipo', 'descartar_equipo', 'elegir_iglesia', 'mi_ficha',
    'guardar_cargos', 'cambiar_rol', 'cambiar_acceso', 'grupos_nombres', 'grupo_detalle', 'agregar_a_grupo', 'guardar_reunion', 'esperan_grupo', 'equipo_iglesia', 'estadisticas_base', 'equipo_red', 'lideres_red',
    'avisar_evento', 'publicar_devocional', 'puede_foto', 'puede_ver_foto', 'version_base'];
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any (internas || abiertas) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.firma);
    if f.proname = any (abiertas) then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;
grant execute on function public.version_base() to anon;

commit;
notify pgrst, 'reload schema';
select 'Listo: la base de datos está al día' as resultado;


-- >>>>>> 09-visitantes.sql
-- ============================================================
--  RED GLOBAL RESTAURACIÓN · VISITANTES
--  Quien elige su iglesia sigue siendo visitante hasta que lo aceptan.
--  Al aceptarlo se le puede dar su perfil, y también desde Cuentas y accesos.
--  Va después de 08-orden.sql. No borra tus datos. Se puede repetir.
-- ============================================================
do $$ begin
  if to_regclass('public.historiales') is null then raise exception 'Primero ejecuta 08-orden.sql y después este archivo'; end if;
end $$;
begin;

-- ------------------------------------------------------------
--  1. QUIÉN RECIBE A LOS VISITANTES
-- ------------------------------------------------------------
create or replace function public.mis_iglesias_consolida() returns setof uuid
language sql stable security definer set search_path = public as $$
  select g.iglesia_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo where u.id = auth.uid() and g.cargo = 'CONSOLIDADOR'
$$;
-- El pastor, los pilares y los consolidadores de esa iglesia. El consolidador, solo mientras es visitante
create or replace function public.puede_atender(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from personas p where p.id = pid and (
    es_admin() or (mi_rol() = 'PASTOR' and p.iglesia_id = mi_iglesia()) or p.iglesia_id in (select a.iglesia_id from mis_ambitos() a)
    or (not p.atendida and p.en_ruta and p.iglesia_id in (select mis_iglesias_consolida()))))
$$;
create or replace function public.personas_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select personas_editables()
  union
  select personas_consolida()
  union
  -- Los visitantes que esperan que alguien los acepte
  select p.id from personas p where not p.atendida and p.en_ruta and p.iglesia_id in (select mis_iglesias_consolida())
  union
  select p.id from personas p where p.iglesia_id in (select mis_iglesias_apoyo()) and p.id is distinct from mi_persona() and p.id not in (select personas_reservadas())
  union
  select p.id from personas p join usuarios u on u.id = auth.uid() and u.activo and u.rol = 'SUPERVISOR'
    join iglesias i on i.id = p.iglesia_id and i.zona_id = u.zona_id
$$;
create or replace function public.mis_permisos() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'principal', u.principal,
    'grupos', (select count(*) from mis_grupos()),
    'colabora', (select count(*) from grupos where activo and colaborador_id = u.persona_id),
    'recibe', u.rol in ('ADMIN', 'PASTOR') or exists (select 1 from mis_ambitos()) or exists (select 1 from mis_iglesias_consolida()),
    'pideEquipo', u.pide_equipo,
    -- Con estos dos, la app abierta nota que lo aceptaron o que cambió de iglesia
    'ig', u.iglesia_id,
    'miembro', u.iglesia_id is not null and not exists (select 1 from personas x where x.id = u.persona_id and not x.atendida),
    'ella', exists (select 1 from personas x where x.id = u.persona_id and x.sexo = 'Femenino'),
    'cargos', coalesce((select jsonb_agg(jsonb_build_object('cargo', g.cargo, 'pilarId', g.pilar_id, 'pilar', p.nombre) order by
                 array_position(array['OBISPO', 'COORDINADOR', 'OBRERO_RED', 'OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR', 'DEVOCIONAL'], g.cargo), p.orden)
               from cargos g left join pilares p on p.id = g.pilar_id where g.usuario_id = u.id), '[]'))
  from usuarios u where u.id = auth.uid() and u.activo
$$;

create or replace function public.avisar_nueva(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_ig uuid := (select iglesia_id from personas where id = pid);
begin
  perform avisar(pastores_de(v_ig) || pilares_de(v_ig)
      || array(select g.usuario_id from cargos g join usuarios u on u.id = g.usuario_id and u.activo where g.cargo = 'CONSOLIDADOR' and g.iglesia_id = v_ig),
    'nuevo', 'Un visitante quiere ser parte de ' || (select nombre from iglesias where id = v_ig), 'Acepta a ' || nombre_persona(pid) || ' en Visitantes', pid);
end $$;

-- ------------------------------------------------------------
--  2. VISITANTE HASTA QUE LO ACEPTAN
-- ------------------------------------------------------------
-- El estatus Miembro ya no se obtiene al elegir iglesia, sino cuando esa iglesia lo acepta
create or replace function public.recalcular_persona(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x personas; v_pil uuid; v_actual uuid; v_sig uuid; v_perfil uuid; v_nuevo uuid; v_pide boolean := false;
begin
  select * into x from personas where id = pid;
  if not found then return; end if;
  v_pil := coalesce(x.pilar_id, case when x.en_ruta then primer_pilar() end);

  if x.en_ruta and v_pil is not null and exists (select 1 from avances where persona_id = pid) then
    loop
      v_actual := etapa_en_pilar(pid, v_pil);
      exit when v_actual is not null;
      select p.id into v_sig from pilares p where p.activo and p.orden > (select orden from pilares where id = v_pil)
        and exists (select 1 from etapas e where e.pilar_id = p.id and e.activo) order by p.orden limit 1;
      exit when v_sig is null;
      if not pilar_libre(v_sig) then v_pide := true; exit; end if;
      v_pil := v_sig;
    end loop;
    -- Terminó todo su pilar: se queda en la última etapa hasta que el pastor apruebe
    if v_actual is null then
      select e.id into v_actual from etapas e where e.pilar_id = v_pil and e.activo order by e.orden desc, e.nombre desc limit 1;
    end if;
  end if;

  delete from pases where persona_id = pid and estado = 'pendiente' and (not v_pide or a_pilar_id is distinct from v_sig);
  if v_pide and x.iglesia_id is not null then
    insert into pases (persona_id, de_pilar_id, a_pilar_id) values (pid, v_pil, v_sig) on conflict do nothing returning id into v_nuevo;
    if v_nuevo is not null then
      perform avisar(pastores_de(x.iglesia_id), 'pase', 'Un paso por aprobar',
        nombre_persona(pid) || ' terminó ' || (select nombre from pilares where id = v_pil) || ' y espera pasar a ' || (select nombre from pilares where id = v_sig), pid);
    end if;
  end if;

  select pf.id into v_perfil from perfiles pf
  where pf.activo and case when pf.criterio = 'iglesia' then x.en_ruta and x.atendida and x.iglesia_id is not null
    else pf.etapa_requerida_id is null
      or exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = pf.etapa_requerida_id and (a.estado = 'Completado' or pf.criterio = 'inicia')) end
  order by pf.orden desc limit 1;

  perform set_config('app.recalc', '1', true);
  update personas set etapa_actual_id = v_actual, pilar_id = v_pil, perfil_id = case when x.perfil_manual then perfil_id else v_perfil end
  where id = pid and (etapa_actual_id is distinct from v_actual or pilar_id is distinct from v_pil or (not x.perfil_manual and perfil_id is distinct from v_perfil));
  perform set_config('app.recalc', '', true);
  if x.pilar_id is not null and v_pil is distinct from x.pilar_id then perform avisar_pilar(pid, v_pil); end if;
end $$;
drop trigger if exists personas_recalcular on public.personas;
create trigger personas_recalcular after insert or update of perfil_manual, iglesia_id, en_ruta, atendida on public.personas
  for each row execute function public.tg_personas_recalcular();

create or replace function public.tg_personas_avisar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_acompana text;
begin
  if new.iglesia_id is distinct from old.iglesia_id then
    update usuarios set iglesia_id = new.iglesia_id where persona_id = new.id and rol = 'MIEMBRO';
  end if;
  if new.discipulador_id is not null and new.discipulador_id is distinct from old.discipulador_id then
    select trim(nombres || ' ' || apellidos) into v_acompana from personas where id = new.discipulador_id;
    perform avisar(array(select id from usuarios where persona_id = new.discipulador_id), 'asignado', 'Tienes una persona nueva a tu cargo', trim(new.nombres || ' ' || new.apellidos) || '. Contáctala en las próximas 48 horas', new.id);
    -- Al visitante que se acepta se le dice quién lo acompaña en su bienvenida
    if old.atendida and old.iglesia_id is not null then
      perform avisar(array(select id from usuarios where persona_id = new.id), 'lider', 'Ya tienes quien te acompañe', v_acompana || ' caminará contigo en tus primeros pasos', new.id);
    end if;
  end if;
  return null;
end $$;

create or replace function public.dar_bienvenida(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p personas;
begin
  select * into p from personas where id = pid;
  update notificaciones set leida = true where persona_id = pid and tipo = 'nuevo';
  perform avisar(array(select id from usuarios where persona_id = pid), 'aceptado', '¡Ya eres miembro!',
    'Te recibieron en ' || (select nombre from iglesias where id = p.iglesia_id) || coalesce('. ' || nombre_persona(p.discipulador_id) || ' te acompañará en tus primeros pasos', ''), pid);
end $$;

-- ------------------------------------------------------------
--  3. DAR EL PERFIL Y LA IGLESIA EN UN SOLO PASO
-- ------------------------------------------------------------
-- p_cargos es la lista completa con la que queda. El pastor solo nombra al equipo de su iglesia
create or replace function public.definir_perfil(p_usuario uuid, p_rol text, p_cargos jsonb, p_iglesia uuid default null, p_sexo text default '') returns void
language plpgsql security definer set search_path = public as $$
declare u usuarios; p personas; v_dirige boolean; v_visita boolean; v_cargos jsonb := coalesce(p_cargos, '[]');
begin
  select * into u from usuarios where id = p_usuario for update;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if u.id = auth.uid() then raise exception 'No puedes cambiar tu propio perfil'; end if;
  if mi_rol() = 'PASTOR' and u.rol = 'MIEMBRO' and u.iglesia_id = mi_iglesia() and p_rol = 'MIEMBRO' then p_iglesia := u.iglesia_id;
  elsif not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  if p_rol is null or p_rol not in ('ADMIN', 'PASTOR', 'MIEMBRO') then raise exception 'Rol inválido'; end if;

  -- El pastor ya hace todo lo de su iglesia, y quien dirige la red no es de una sola
  v_dirige := p_rol = 'ADMIN' or exists (select 1 from jsonb_array_elements(v_cargos) j where j ->> 'cargo' in ('OBISPO', 'COORDINADOR'));
  if v_dirige or p_rol = 'PASTOR' then
    select coalesce(jsonb_agg(j), '[]') into v_cargos from jsonb_array_elements(v_cargos) j where j ->> 'cargo' not in ('OBRERO_LOCAL', 'COLABORADOR', 'CONSOLIDADOR');
  end if;

  if p_rol <> 'MIEMBRO' then
    if u.rol <> p_rol or (p_rol = 'PASTOR' and (u.iglesia_id is distinct from p_iglesia
        or coalesce(p_sexo, '') not in ('', (select sexo from personas where id = u.persona_id)))) then
      perform cambiar_rol(p_usuario, p_rol, p_iglesia, p_sexo);
    end if;
  else
    if u.persona_id is null then raise exception 'Vincula primero su ficha de persona'; end if;
    if u.rol <> 'MIEMBRO' then perform cambiar_rol(p_usuario, 'MIEMBRO'); end if;
    select * into p from personas where id = u.persona_id for update;
    v_visita := p.iglesia_id is null or not p.atendida;
    -- Quien dirige la red conserva la iglesia de su ficha, por si vuelve a ella
    if not v_dirige and (p.iglesia_id is distinct from p_iglesia or not p.atendida) then
      if p_iglesia is not null and not exists (select 1 from iglesias where id = p_iglesia and activo) then raise exception 'Iglesia no válida'; end if;
      perform set_config('app.interno', '1', true);
      update personas set iglesia_id = p_iglesia, atendida = true,
        discipulador_id = case when p.iglesia_id is not distinct from p_iglesia then discipulador_id end,
        fecha_ingreso = case when v_visita and p_iglesia is not null then hoy_red() else fecha_ingreso end where id = p.id;
      perform set_config('app.interno', '', true);
      if v_visita and p_iglesia is not null then perform dar_bienvenida(p.id); end if;
    end if;
  end if;
  update notificaciones set leida = true where persona_id = u.persona_id and tipo = 'nuevo';
  -- Quien cambia de iglesia sale de los grupos de la anterior
  update grupo_miembros m set hasta = current_date from grupos g, personas x
    where x.id = u.persona_id and m.persona_id = x.id and m.hasta is null and g.id = m.grupo_id and g.iglesia_id is distinct from x.iglesia_id;
  perform guardar_cargos(p_usuario, v_cargos);
end $$;

-- El visitante pasa a ser miembro. El pastor y el administrador también pueden darle su perfil de una vez
create or replace function public.aceptar_visitante(pid uuid, p_iglesia uuid default null, p_lider uuid default null, p_etapa uuid default null,
  p_rol text default 'MIEMBRO', p_cargos jsonb default '[]', p_sexo text default '') returns void
language plpgsql security definer set search_path = public as $$
declare p personas; u usuarios; v_ig uuid; v_nombra boolean := coalesce(mi_rol() in ('ADMIN', 'PASTOR'), false);
  v_sirve boolean := coalesce(p_rol, 'MIEMBRO') <> 'MIEMBRO' or jsonb_array_length(coalesce(p_cargos, '[]')) > 0;
begin
  select * into p from personas where id = pid for update;
  if es_equipo() and p.iglesia_id is not null and p.atendida then raise exception 'Alguien ya aceptó a esta persona'; end if;
  if p.id is null or not p.en_ruta or not puede_atender(pid) then raise exception 'No tienes permiso para esta acción'; end if;
  v_ig := case when es_admin() then coalesce(p_iglesia, p.iglesia_id) else p.iglesia_id end;
  if not exists (select 1 from iglesias where id = v_ig and activo) then raise exception 'Elige su iglesia'; end if;
  if v_sirve then
    if not v_nombra then raise exception 'Los perfiles los da el pastor o el administrador'; end if;
    select * into u from usuarios where persona_id = pid;
    if not found then raise exception 'Esta persona no tiene cuenta en la app. Acéptala como miembro'; end if;
  end if;
  -- El consolidador que acepta es quien acompaña
  if not v_nombra and v_ig not in (select a.iglesia_id from mis_ambitos() a) then p_lider := mi_persona(); end if;
  if p_lider is not null and not exists (select 1 from usuarios s join personas l on l.id = s.persona_id
      where l.id = p_lider and l.iglesia_id = v_ig and s.activo and (s.rol = 'PASTOR' or exists (select 1 from cargos c where c.usuario_id = s.id and c.cargo in ('CONSOLIDADOR', 'OBRERO_LOCAL')))) then
    raise exception 'Elige a un consolidador de la misma iglesia';
  end if;

  perform set_config('app.interno', '1', true);
  update personas set iglesia_id = v_ig, atendida = true, discipulador_id = p_lider, fecha_ingreso = hoy_red() where id = pid;
  perform set_config('app.interno', '', true);
  if p_etapa is not null then
    insert into avances (persona_id, etapa_id, estado, fecha_inicio) values (pid, p_etapa, 'En curso', hoy_red()) on conflict (persona_id, etapa_id) do nothing;
  end if;
  perform dar_bienvenida(pid);
  if v_sirve then
    perform definir_perfil(u.id, coalesce(p_rol, 'MIEMBRO'),
      (select coalesce(jsonb_agg(jsonb_build_object('cargo', c.cargo, 'pilarId', c.pilar_id)), '[]') from cargos c where c.usuario_id = u.id) || coalesce(p_cargos, '[]'), v_ig, p_sexo);
  end if;
end $$;
-- La versión anterior de la app llama a esta
create or replace function public.asignar_nuevo(pid uuid, lider uuid, etapa uuid default null) returns void
language sql security definer set search_path = public as $$ select aceptar_visitante(pid, null, lider, etapa) $$;

-- Un registro de prueba o repetido: se va con su cuenta. Nunca a quien ya es miembro
create or replace function public.borrar_visitante(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p personas; u usuarios;
begin
  if not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  select * into p from personas where id = pid for update;
  select * into u from usuarios where persona_id = pid;
  if p.id is null or (p.iglesia_id is not null and p.atendida) or not p.en_ruta or coalesce(u.rol, 'MIEMBRO') <> 'MIEMBRO' or exists (select 1 from cargos c where c.usuario_id = u.id) then
    raise exception 'Solo se puede borrar a quien todavía es visitante';
  end if;
  if u.id is not null then
    delete from usuarios where id = u.id;
    delete from auth.users where id = u.id;
  end if;
  delete from personas where id = pid;
end $$;
-- Su foto la quita la app justo antes
drop policy if exists "rgr fotos borrar" on storage.objects;
create policy "rgr fotos borrar" on storage.objects for delete to authenticated using (bucket_id = 'fotos' and public.es_admin());

-- La ficha de una cuenta que se crea desde Cuentas y accesos
create or replace function public.ficha_para_cuenta(p_nombres text, p_apellidos text, p_iglesia uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if mi_rol() = 'PASTOR' then p_iglesia := mi_iglesia(); elsif not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  if trim(coalesce(p_nombres, '')) = '' then raise exception 'El nombre es obligatorio'; end if;
  insert into personas (iglesia_id, nombres, apellidos) values (p_iglesia, left(trim(p_nombres), 80), left(trim(coalesce(p_apellidos, '')), 80)) returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------
--  4. PUESTA EN MARCHA
-- ------------------------------------------------------------
do $$ begin
  perform set_config('app.silencio', '1', true);
  update perfiles set descripcion = 'Su iglesia ya lo aceptó' where criterio = 'iglesia' and descripcion = 'Ya eligió su iglesia';
  perform recalcular_todo_interno();
  perform set_config('app.silencio', '', true);
end $$;

-- La app la usa para saber si la base está al día
create or replace function public.version_base() returns int language sql stable set search_path = public as $$ select 9 $$;

-- Funciones cerradas, y abiertas solo las que usa la app
do $$
declare f record;
  internas text[] := array['mis_iglesias_consolida', 'puede_atender', 'avisar_nueva', 'recalcular_persona', 'tg_personas_avisar', 'dar_bienvenida'];
  abiertas text[] := array['personas_visibles', 'mis_permisos', 'definir_perfil', 'aceptar_visitante', 'asignar_nuevo', 'borrar_visitante', 'ficha_para_cuenta', 'version_base'];
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = any (internas || abiertas) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.firma);
    if f.proname = any (abiertas) then execute format('grant execute on function %s to authenticated', f.firma); end if;
  end loop;
end $$;
grant execute on function public.version_base() to anon;

commit;
notify pgrst, 'reload schema';
select 'Listo: la base de datos está al día' as resultado;
