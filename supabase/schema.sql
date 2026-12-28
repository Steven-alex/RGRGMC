-- ============================================================
--  RED GLOBAL RESTAURACIÓN · RUTA DE DISCIPULADO
--  Esquema completo para Supabase (PostgreSQL)
--  Pégalo entero en Supabase > SQL Editor > New query > Run
--  Después ejecuta 02-seguridad.sql (también si vuelves a ejecutar este).
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
--  TABLAS
-- ------------------------------------------------------------
create table if not exists public.zonas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text not null default '',
  activo boolean not null default true,
  creado timestamptz not null default now()
);

create table if not exists public.iglesias (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  zona_id uuid references public.zonas(id) on delete set null,
  ciudad text not null default '',
  direccion text not null default '',
  telefono text not null default '',
  activo boolean not null default true,
  creado timestamptz not null default now()
);

create table if not exists public.pilares (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text not null default '',
  color text not null default '#ea580c',
  orden int not null default 0,
  activo boolean not null default true
);

create table if not exists public.etapas (
  id uuid primary key default gen_random_uuid(),
  pilar_id uuid not null references public.pilares(id) on delete cascade,
  nombre text not null,
  descripcion text not null default '',
  orden int not null default 0,
  lecciones int,
  activo boolean not null default true
);

create table if not exists public.perfiles (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text not null default '',
  color text not null default '#94a3b8',
  orden int not null default 0,
  etapa_requerida_id uuid references public.etapas(id) on delete set null,
  criterio text not null default 'completa' check (criterio in ('completa', 'inicia')),
  activo boolean not null default true
);

create table if not exists public.hitos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  orden int not null default 0,
  activo boolean not null default true
);

create table if not exists public.personas (
  id uuid primary key default gen_random_uuid(),
  iglesia_id uuid not null references public.iglesias(id),
  nombres text not null,
  apellidos text not null default '',
  cedula text not null default '',
  sexo text not null default '',
  fecha_nacimiento date,
  telefono text not null default '',
  email text not null default '',
  direccion text not null default '',
  fecha_ingreso date default current_date,
  discipulador_id uuid references public.personas(id) on delete set null,
  etapa_actual_id uuid references public.etapas(id) on delete set null,
  perfil_id uuid references public.perfiles(id) on delete set null,
  perfil_manual boolean not null default false,
  estado text not null default 'Activo' check (estado in ('Activo', 'Inactivo')),
  notas text not null default '',
  creado_por uuid,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create unique index if not exists personas_cedula_uk on public.personas (cedula) where cedula <> '';
create index if not exists personas_iglesia_idx on public.personas (iglesia_id);
create index if not exists personas_disc_idx on public.personas (discipulador_id);

create table if not exists public.usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  usuario text not null unique,
  nombre text not null,
  rol text not null check (rol in ('ADMIN', 'SUPERVISOR', 'PASTOR', 'LIDER')),
  iglesia_id uuid references public.iglesias(id) on delete set null,
  zona_id uuid references public.zonas(id) on delete set null,
  persona_id uuid references public.personas(id) on delete set null,
  activo boolean not null default true,
  debe_cambiar boolean not null default true,
  ultimo_acceso timestamptz,
  creado timestamptz not null default now()
);

create table if not exists public.avances (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  etapa_id uuid not null references public.etapas(id) on delete cascade,
  estado text not null check (estado in ('En curso', 'Completado')),
  fecha_inicio date,
  fecha_fin date,
  lecciones_hechas int,
  observacion text not null default '',
  registrado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (persona_id, etapa_id)
);

create table if not exists public.asistencias (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  iglesia_id uuid references public.iglesias(id) on delete set null,
  fecha date not null,
  tipo text not null,
  etapa_id uuid references public.etapas(id) on delete set null,
  presente boolean not null default false,
  registrado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (persona_id, fecha, tipo)
);
create index if not exists asistencias_fecha_idx on public.asistencias (fecha);

create table if not exists public.hitos_persona (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  hito_id uuid not null references public.hitos(id) on delete cascade,
  fecha date default current_date,
  nota text not null default '',
  registrado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (persona_id, hito_id)
);

-- ------------------------------------------------------------
--  FUNCIONES DE PERMISOS
-- ------------------------------------------------------------
create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from usuarios where id = auth.uid() and activo
$$;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select rol = 'ADMIN' from usuarios where id = auth.uid() and activo), false)
$$;

create or replace function public.mi_iglesia() returns uuid
language sql stable security definer set search_path = public as $$
  select iglesia_id from usuarios where id = auth.uid() and activo
$$;

create or replace function public.mi_persona() returns uuid
language sql stable security definer set search_path = public as $$
  select persona_id from usuarios where id = auth.uid() and activo
$$;

create or replace function public.iglesias_visibles() returns setof uuid
language sql stable security definer set search_path = public as $$
  select i.id from iglesias i join usuarios u on u.id = auth.uid() and u.activo
  where u.rol = 'ADMIN'
     or (u.rol = 'SUPERVISOR' and i.zona_id = u.zona_id)
     or (u.rol in ('PASTOR', 'LIDER') and i.id = u.iglesia_id)
$$;

-- Toda la red de una persona: sus discípulos, los discípulos de ellos, etc.
create or replace function public.descendientes(raiz uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive red as (
    select id from personas where discipulador_id = raiz
    union
    select p.id from personas p join red r on p.discipulador_id = r.id
  )
  select id from red where id <> raiz
$$;

create or replace function public.personas_visibles() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare u usuarios;
begin
  select * into u from usuarios where id = auth.uid() and activo;
  if not found then return; end if;
  if u.rol = 'ADMIN' then
    return query select p.id from personas p;
  elsif u.rol = 'LIDER' then
    if u.persona_id is null then return; end if;
    return query select p.id from personas p
      where p.iglesia_id = u.iglesia_id
        and (p.id = u.persona_id or p.id in (select descendientes(u.persona_id)));
  else
    return query select p.id from personas p where p.iglesia_id in (select iglesias_visibles());
  end if;
end $$;

create or replace function public.puede_escribir_persona(ig uuid, disc uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare u usuarios;
begin
  select * into u from usuarios where id = auth.uid() and activo;
  if not found then return false; end if;
  if ig is null or ig not in (select iglesias_visibles()) then return false; end if;
  if u.rol = 'LIDER' then
    return u.persona_id is not null and disc is not null
       and (disc = u.persona_id or disc in (select descendientes(u.persona_id)));
  end if;
  return true;
end $$;

-- ------------------------------------------------------------
--  RUTA: ETAPA ACTUAL Y PERFIL AUTOMÁTICO
-- ------------------------------------------------------------
create or replace function public.recalcular_persona(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_actual uuid; v_perfil uuid; v_manual boolean; v_hay int;
begin
  select perfil_manual into v_manual from personas where id = pid;
  if not found then return; end if;
  select count(*) into v_hay from avances where persona_id = pid;

  with ruta as (
    select e.id, row_number() over (order by p.orden, e.orden, e.nombre) as n
    from etapas e join pilares p on p.id = e.pilar_id
    where e.activo and p.activo
  ), av as (
    select etapa_id, estado from avances where persona_id = pid
  )
  select coalesce(
    (select r.id from ruta r join av on av.etapa_id = r.id and av.estado = 'En curso' order by r.n limit 1),
    (select r.id from ruta r where not exists (select 1 from av where av.etapa_id = r.id and av.estado = 'Completado') order by r.n limit 1),
    (select r.id from ruta r order by r.n desc limit 1)
  ) into v_actual;
  if v_hay = 0 then v_actual := null; end if;

  -- El perfil activo de mayor orden cuya regla se cumpla
  select pf.id into v_perfil from perfiles pf
  where pf.activo and (
    pf.etapa_requerida_id is null
    or exists (select 1 from avances a where a.persona_id = pid and a.etapa_id = pf.etapa_requerida_id
               and (a.estado = 'Completado' or pf.criterio = 'inicia'))
  )
  order by pf.orden desc limit 1;

  perform set_config('app.recalc', '1', true);
  update personas set
    etapa_actual_id = v_actual,
    perfil_id = case when v_manual then perfil_id else v_perfil end
  where id = pid
    and (etapa_actual_id is distinct from v_actual or (not v_manual and perfil_id is distinct from v_perfil));
  perform set_config('app.recalc', '', true);
end $$;

create or replace function public.recalcular_todo_interno() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from personas loop
    perform recalcular_persona(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.recalcular_todo() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'No tienes permiso para esta acción'; end if;
  return recalcular_todo_interno();
end $$;

-- ------------------------------------------------------------
--  TRIGGERS
-- ------------------------------------------------------------
create or replace function public.tg_personas_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := mi_rol();
begin
  if coalesce(current_setting('app.recalc', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.etapa_actual_id := null;
    new.creado_por := auth.uid();
    new.creado := now();
    if r = 'LIDER' then new.perfil_manual := false; end if;
    if not new.perfil_manual then new.perfil_id := null; end if;
  else
    new.etapa_actual_id := old.etapa_actual_id;
    new.creado_por := old.creado_por;
    new.creado := old.creado;
    if r = 'LIDER' then
      new.perfil_manual := old.perfil_manual;
      new.perfil_id := old.perfil_id;
    elsif not new.perfil_manual then
      new.perfil_id := old.perfil_id; -- lo recalcula el sistema
    end if;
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

create or replace function public.tg_personas_recalcular() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform recalcular_persona(new.id);
  return null;
end $$;

create or replace function public.tg_avances_recalcular() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform recalcular_persona(coalesce(new.persona_id, old.persona_id));
  return null;
end $$;

create or replace function public.tg_ruta_recalcular() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform recalcular_todo_interno();
  return null;
end $$;

drop trigger if exists personas_proteger on public.personas;
create trigger personas_proteger before insert or update on public.personas
  for each row execute function public.tg_personas_proteger();

drop trigger if exists personas_recalcular on public.personas;
create trigger personas_recalcular after insert or update of perfil_manual on public.personas
  for each row execute function public.tg_personas_recalcular();

drop trigger if exists avances_recalcular on public.avances;
create trigger avances_recalcular after insert or update or delete on public.avances
  for each row execute function public.tg_avances_recalcular();

drop trigger if exists etapas_recalcular on public.etapas;
create trigger etapas_recalcular after insert or update or delete on public.etapas
  for each statement execute function public.tg_ruta_recalcular();
drop trigger if exists pilares_recalcular on public.pilares;
create trigger pilares_recalcular after insert or update or delete on public.pilares
  for each statement execute function public.tg_ruta_recalcular();
drop trigger if exists perfiles_recalcular on public.perfiles;
create trigger perfiles_recalcular after insert or update or delete on public.perfiles
  for each statement execute function public.tg_ruta_recalcular();

-- ------------------------------------------------------------
--  FUNCIONES QUE LLAMA LA APP
-- ------------------------------------------------------------
-- ¿Ya se creó el primer administrador? (la pantalla de inicio lo consulta)
create or replace function public.hay_usuarios() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from usuarios)
$$;

create or replace function public.registrar_acceso() returns void
language sql security definer set search_path = public as $$
  update usuarios set ultimo_acceso = now() where id = auth.uid()
$$;

create or replace function public.marcar_clave_cambiada() returns void
language sql security definer set search_path = public as $$
  update usuarios set debe_cambiar = false where id = auth.uid()
$$;

-- Para avisar si una cédula ya existe en cualquier iglesia de la red
create or replace function public.cedula_registrada(ced text, excluir uuid default null) returns text
language sql stable security definer set search_path = public as $$
  select trim(p.nombres || ' ' || p.apellidos) || coalesce(' (' || i.nombre || ')', '')
  from personas p left join iglesias i on i.id = p.iglesia_id
  where auth.uid() is not null and p.cedula = trim(ced) and trim(ced) <> ''
    and (excluir is null or p.id <> excluir)
  limit 1
$$;

revoke execute on function public.recalcular_persona(uuid) from public, anon, authenticated;
revoke execute on function public.recalcular_todo_interno() from public, anon, authenticated;
grant execute on function public.hay_usuarios() to anon, authenticated;

-- ------------------------------------------------------------
--  SEGURIDAD POR FILA (cada rol ve solo lo suyo)
-- ------------------------------------------------------------
alter table public.zonas enable row level security;
alter table public.iglesias enable row level security;
alter table public.pilares enable row level security;
alter table public.etapas enable row level security;
alter table public.perfiles enable row level security;
alter table public.hitos enable row level security;
alter table public.personas enable row level security;
alter table public.usuarios enable row level security;
alter table public.avances enable row level security;
alter table public.asistencias enable row level security;
alter table public.hitos_persona enable row level security;

do $$
declare t text;
begin
  -- Catálogos de la ruta: todos leen, solo el admin escribe
  foreach t in array array['pilares', 'etapas', 'perfiles', 'hitos'] loop
    execute format('drop policy if exists leer on public.%I', t);
    execute format('drop policy if exists admin on public.%I', t);
    execute format('create policy leer on public.%I for select to authenticated using (true)', t);
    execute format('create policy admin on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
  -- Datos de cada discípulo: según la persona sea visible
  foreach t in array array['avances', 'asistencias', 'hitos_persona'] loop
    execute format('drop policy if exists visibles on public.%I', t);
    execute format('create policy visibles on public.%I for all to authenticated
      using (persona_id in (select public.personas_visibles()))
      with check (persona_id in (select public.personas_visibles()))', t);
  end loop;
end $$;

drop policy if exists leer on public.zonas;
drop policy if exists admin on public.zonas;
create policy leer on public.zonas for select to authenticated using (
  public.es_admin()
  or id in (select i.zona_id from public.iglesias i where i.id in (select public.iglesias_visibles()))
  or id = (select u.zona_id from public.usuarios u where u.id = auth.uid())
);
create policy admin on public.zonas for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists leer on public.iglesias;
drop policy if exists admin on public.iglesias;
create policy leer on public.iglesias for select to authenticated using (id in (select public.iglesias_visibles()));
create policy admin on public.iglesias for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists leer on public.personas;
drop policy if exists crear on public.personas;
drop policy if exists editar on public.personas;
drop policy if exists borrar on public.personas;
-- Se evalúa con las columnas de la propia fila para que también aplique a la fila recién creada
create policy leer on public.personas for select to authenticated using (
  public.es_admin()
  or (public.mi_rol() in ('SUPERVISOR', 'PASTOR') and iglesia_id in (select public.iglesias_visibles()))
  or (public.mi_rol() = 'LIDER' and iglesia_id = public.mi_iglesia() and (
        id = public.mi_persona()
        or discipulador_id = public.mi_persona()
        or discipulador_id in (select public.descendientes(public.mi_persona()))))
);
create policy crear on public.personas for insert to authenticated with check (public.puede_escribir_persona(iglesia_id, discipulador_id));
create policy editar on public.personas for update to authenticated
  using (id in (select public.personas_visibles()))
  with check (public.puede_escribir_persona(iglesia_id, discipulador_id));
create policy borrar on public.personas for delete to authenticated using (public.es_admin());

-- Usuarios: se leen aquí, pero solo se crean/editan con la Edge Function
drop policy if exists leer on public.usuarios;
create policy leer on public.usuarios for select to authenticated using (
  id = auth.uid() or public.es_admin()
  or (public.mi_rol() = 'PASTOR' and iglesia_id = public.mi_iglesia())
);

-- ------------------------------------------------------------
--  RUTA OFICIAL DE LA RED GLOBAL RESTAURACIÓN (solo si falta)
-- ------------------------------------------------------------
do $$
declare
  ruta jsonb := '[
    {"pilar":"Conecto","color":"#0ea5e9","etapas":["Ganar","Grupos de interés","Mi primer paso","Grupo de alcance"]},
    {"pilar":"Discípulo","color":"#22c55e","etapas":["Bautizo","Grupo de conexión","Una nueva historia · Pre-retiro","Una nueva historia · Retiro","Una nueva historia · Una vida victoriosa"]},
    {"pilar":"Evangelizo","color":"#f97316","etapas":["FORMEC","Grupos Elitte","Entrenamientos Elitte y seminario","Elitte"]},
    {"pilar":"Adoro","color":"#a855f7","etapas":[]},
    {"pilar":"Sirvo","color":"#ef4444","etapas":[]}
  ]';
  perfiles jsonb := '[
    ["Nuevo creyente","#94a3b8","","completa"],
    ["Conectado","#0ea5e9","Grupo de alcance","completa"],
    ["Discípulo","#22c55e","Una nueva historia · Una vida victoriosa","completa"],
    ["Líder en formación","#f97316","FORMEC","inicia"],
    ["Elitte","#eab308","Elitte","completa"]
  ]';
  p jsonb; e text; i int; j int; v_pilar uuid; v_etapa uuid;
begin
  -- Si la ruta ya existe no se toca: respeta los cambios hechos desde la app
  if exists (select 1 from pilares) then return; end if;
  i := 0;
  for p in select * from jsonb_array_elements(ruta) loop
    i := i + 1;
    select id into v_pilar from pilares where lower(nombre) = lower(p->>'pilar');
    if v_pilar is null then
      insert into pilares (nombre, color, orden) values (p->>'pilar', p->>'color', i) returning id into v_pilar;
    end if;
    j := 0;
    for e in select * from jsonb_array_elements_text(p->'etapas') loop
      j := j + 1;
      if not exists (select 1 from etapas where pilar_id = v_pilar and lower(nombre) = lower(e)) then
        insert into etapas (pilar_id, nombre, orden) values (v_pilar, e, j);
      end if;
    end loop;
  end loop;

  i := 0;
  for p in select * from jsonb_array_elements(perfiles) loop
    i := i + 1;
    if not exists (select 1 from public.perfiles where lower(nombre) = lower(p->>0)) then
      v_etapa := null;
      if p->>2 <> '' then select id into v_etapa from etapas where lower(nombre) = lower(p->>2) limit 1; end if;
      insert into public.perfiles (nombre, color, orden, etapa_requerida_id, criterio) values (p->>0, p->>1, i, v_etapa, p->>3);
    end if;
  end loop;

  if not exists (select 1 from hitos) then
    insert into hitos (nombre, orden) values ('Conversión', 1), ('Bautismo en agua', 2), ('Encuentro', 3), ('Sirve en un ministerio', 4);
  end if;
end $$;
