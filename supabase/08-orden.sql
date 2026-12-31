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
