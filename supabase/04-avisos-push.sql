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
