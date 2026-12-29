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
