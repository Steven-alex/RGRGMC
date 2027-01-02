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
