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
