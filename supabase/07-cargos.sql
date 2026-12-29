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
