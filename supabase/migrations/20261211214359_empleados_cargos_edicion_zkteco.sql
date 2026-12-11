-- Catálogo y edición de fichas laborales. No cambia roles ni permisos existentes.
create table public.empleados_cargos (
  nombre text primary key check (nombre = upper(btrim(nombre)) and length(nombre) between 1 and 100),
  creado_por uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.empleados_cargos enable row level security;
revoke all on public.empleados_cargos from anon, authenticated;
grant select, insert on public.empleados_cargos to authenticated;
grant all on public.empleados_cargos to service_role;
create policy cargos_lectura_nomina on public.empleados_cargos for select to authenticated
using (exists(select 1 from public.nomina_perfiles p where p.user_id=(select auth.uid()) and p.activo and lower(p.rol) in ('nomina','administrador','auditor')));
create policy cargos_alta_nomina on public.empleados_cargos for insert to authenticated
with check (creado_por=(select auth.uid()) and exists(select 1 from public.nomina_perfiles p where p.user_id=(select auth.uid()) and p.activo and lower(p.rol) in ('nomina','administrador')));
insert into public.empleados_cargos(nombre)
select distinct upper(btrim(cargo)) from public.empleados where length(btrim(cargo)) between 1 and 100
on conflict do nothing;
insert into public.empleados_cargos(nombre) values ('APRENDIZ SENA') on conflict do nothing;

create function public.crear_cargo_empleado_v1(p_nombre text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v_nombre text:=upper(btrim(regexp_replace(coalesce(p_nombre,''),'\s+',' ','g')));
begin
  if (select auth.uid()) is null or not exists(select 1 from public.nomina_perfiles p
    where p.user_id=(select auth.uid()) and p.activo and lower(p.rol) in ('nomina','administrador')) then
    raise exception 'Solo Nómina o un administrador puede crear cargos' using errcode='42501';
  end if;
  if length(v_nombre) not between 1 and 100 then raise exception 'El cargo debe tener entre 1 y 100 caracteres'; end if;
  insert into public.empleados_cargos(nombre) values(v_nombre) on conflict do nothing;
  return jsonb_build_object('nombre',v_nombre);
end; $$;
revoke all on function public.crear_cargo_empleado_v1(text) from public, anon;
grant execute on function public.crear_cargo_empleado_v1(text) to authenticated;

-- Lee únicamente los metadatos necesarios: nunca direcciones internas de terminales.
create function public.consultar_catalogo_empleados_v1() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_rol text;
begin
  select lower(p.rol) into v_rol from public.nomina_perfiles p where p.user_id=(select auth.uid()) and p.activo;
  if (select auth.uid()) is null or v_rol is null or v_rol not in ('nomina','administrador','auditor') then
    raise exception 'Usuario no autorizado' using errcode='42501';
  end if;
  return jsonb_build_object(
    'puede_editar',v_rol in ('nomina','administrador'),
    'conector_actualizado',exists(select 1 from public.biotime_sync_log where tipo='personas_cargos_v2' and estado='ok' and inicio>now()-interval '30 minutes'),
    'cargos',(select coalesce(jsonb_agg(nombre order by nombre),'[]'::jsonb) from public.empleados_cargos),
    'biometricos',(select coalesce(jsonb_agg(jsonb_build_object('codigo',area_code,'nombre',area_name,'biometrico',alias) order by area_code,alias),'[]'::jsonb)
      from public.biotime_terminales where estado=1 and area_code is not null),
    'fichas',(select coalesce(jsonb_agg(jsonb_build_object('empleado_id',s.origen_id,'queue_id',s.id,'payload',jsonb_build_object(
      'nombre_departamento',s.payload->'nombre_departamento','codigo_departamento',s.payload->'codigo_departamento',
      'codigo_centro_costos',s.payload->'codigo_centro_costos','tarjeta_numero',s.payload->'tarjeta_numero','tipo_personal',s.payload->'tipo_personal'))),'[]'::jsonb)
      from (select distinct on(q.origen_id) q.origen_id,q.id,q.payload from public.biotime_personas_sync_queue q
        where q.origen='empleado_nomina' order by q.origen_id,q.solicitado_at desc,q.id desc) s));
end; $$;
revoke all on function public.consultar_catalogo_empleados_v1() from public, anon;
grant execute on function public.consultar_catalogo_empleados_v1() to authenticated;

create function public.actualizar_empleado_con_biotime_v1(p_id uuid,p_payload jsonb,p_original jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_e public.empleados%rowtype;
  v_q public.biotime_personas_sync_queue%rowtype;
  v_anterior public.biotime_personas_sync_queue%rowtype;
  v_base jsonb;
  v_p jsonb;
  v_cedula text:=nullif(btrim(p_payload->>'cedula'),'');
  v_codigo text:=nullif(upper(btrim(coalesce(p_payload->>'codigo_nomina',p_payload->>'codigo'))),'');
  v_nombres text:=nullif(upper(btrim(p_payload->>'nombres')),'');
  v_apellidos text:=nullif(upper(btrim(p_payload->>'apellidos')),'');
  v_cargo text:=nullif(upper(btrim(regexp_replace(p_payload->>'cargo','\s+',' ','g'))),'');
  v_centro text:=nullif(upper(btrim(p_payload->>'centro_costos')),'');
  v_departamento text:=nullif(upper(btrim(p_payload->>'departamento')),'');
  v_cod_dep text:=nullif(btrim(p_payload->>'codigo_departamento'),'');
  v_area text:=nullif(btrim(p_payload->>'area'),'');
  v_fecha date;
  v_estado boolean;
begin
  if (select auth.uid()) is null or not exists(select 1 from public.nomina_perfiles p
    where p.user_id=(select auth.uid()) and p.activo and lower(p.rol) in ('nomina','administrador')) then
    raise exception 'Solo Nómina o un administrador puede modificar empleados' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(p_original) is distinct from 'object' then
    raise exception 'Ficha de empleado inválida';
  end if;
  if not exists(select 1 from public.biotime_sync_log where tipo='personas_cargos_v2' and estado='ok' and inicio>now()-interval '30 minutes') then
    raise exception 'El conector está pendiente de confirmar su actualización automática. Recarga después del siguiente ciclo de sincronización';
  end if;
  select * into v_e from public.empleados where id=p_id for update;
  if not found then raise exception 'El empleado ya no existe'; end if;
  v_base:=jsonb_build_object('id',v_e.id,'codigo',v_e.codigo,'cedula',v_e.cedula,'nombres',v_e.nombres,
    'apellidos',v_e.apellidos,'cargo',v_e.cargo,'centro_costos',v_e.centro_costos,'area',v_e.area,
    'telefono',v_e.telefono,'correo',v_e.correo,'fecha_ingreso',v_e.fecha_ingreso,'estado',v_e.estado);
  if v_base is distinct from p_original then raise exception 'La ficha cambió mientras la editabas. Recarga y revisa los datos antes de guardar'; end if;
  if exists(select 1 from public.biotime_personas_sync_queue where origen='empleado_nomina' and origen_id=p_id and estado in ('pendiente','procesando')) then
    raise exception 'Este empleado tiene una sincronización pendiente. Espera a que termine antes de modificarlo';
  end if;
  if v_cedula is null or v_codigo is null or v_nombres is null or v_apellidos is null or v_cargo is null or v_centro is null or v_departamento is null or v_cod_dep is null then
    raise exception 'Completa cédula, código de nómina, nombres, apellidos, cargo, centro y departamento';
  end if;
  if length(v_cargo)>100 then raise exception 'El cargo no puede superar 100 caracteres'; end if;
  if exists(select 1 from public.empleados where cedula=v_cedula and id<>p_id) then raise exception 'Ya existe otro empleado con esa cédula'; end if;
  if exists(select 1 from public.empleados where codigo=v_codigo and id<>p_id) then raise exception 'Ya existe otro empleado con ese código de nómina'; end if;
  v_fecha:=nullif(p_payload->>'fecha_ingreso','')::date;
  v_estado:=(p_payload->>'estado')::boolean;
  if v_fecha is null or v_estado is null then raise exception 'La fecha de ingreso y el estado son obligatorios'; end if;
  if nullif(p_payload->>'correo','') is not null and p_payload->>'correo' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Correo inválido'; end if;
  select * into v_anterior from public.biotime_personas_sync_queue where origen='empleado_nomina' and origen_id=p_id order by solicitado_at desc,id desc limit 1;
  -- Partir del último envío conserva datos ZKTeco que no están en empleados.
  v_p:=coalesce(v_anterior.payload,'{}'::jsonb)||jsonb_build_object(
    'empleado_id',v_cedula,'emp_code_anterior',coalesce(v_anterior.payload->>'emp_code_anterior',v_anterior.emp_code,v_e.cedula),'accion','actualizacion',
    'nombres',v_nombres,'apellidos',v_apellidos,'codigo_nomina',v_codigo,
    'cargo',v_cargo,'nombre_cargo',v_cargo,'codigo_departamento',v_cod_dep,'nombre_departamento',v_departamento,
    'codigo_centro_costos',nullif(upper(btrim(p_payload->>'codigo_centro_costos')),''),'nombre_centro_costos',v_centro,'centro_costos',v_centro,
    'area_sistema',v_area,'fecha_contratacion',v_fecha,'celular',nullif(btrim(p_payload->>'telefono'),''),
    'correo_electronico',nullif(lower(btrim(p_payload->>'correo')),''),'conservar_biometricos',true,
    'codigo_empresa',coalesce(nullif(p_payload->>'codigo_empresa',''),v_anterior.payload->>'codigo_empresa','1'),
    'nombre_empresa',upper(coalesce(nullif(p_payload->>'nombre_empresa',''),v_anterior.payload->>'nombre_empresa','CORPORACION CLUB CAMPESTRE DE PEREIRA')),
    'codigo_compania',coalesce(nullif(p_payload->>'codigo_compania',''),v_anterior.payload->>'codigo_compania','1'));
  -- Solo una edición explícita cambia la tarjeta, para conservar las enroladas en BioTime.
  v_p:=v_p-'tarjeta_numero';
  if p_payload ? 'tarjeta_numero' then v_p:=v_p||jsonb_build_object('tarjeta_numero',nullif(btrim(p_payload->>'tarjeta_numero'),'')); end if;
  update public.empleados set codigo=v_codigo,cedula=v_cedula,nombres=v_nombres,apellidos=v_apellidos,
    cargo=v_cargo,centro_costos=v_centro,telefono=nullif(btrim(p_payload->>'telefono'),''),
    correo=nullif(lower(btrim(p_payload->>'correo')),''),estado=v_estado,area=v_area,fecha_ingreso=v_fecha where id=p_id;
  insert into public.empleados_cargos(nombre,creado_por) values(v_cargo,(select auth.uid())) on conflict do nothing;
  insert into public.biotime_personas_sync_queue(origen,origen_id,operacion,emp_code,nombre,telefono,departamento,cargo,activo,payload,estado,solicitado_por)
    values('empleado_nomina',p_id,'upsert',v_cedula,btrim(concat_ws(' ',v_nombres,v_apellidos)),nullif(btrim(p_payload->>'telefono'),''),
      v_departamento,v_cargo,v_estado,v_p,'pendiente',(select auth.uid())) returning * into v_q;
  return jsonb_build_object('empleado_id',p_id,'codigo_nomina',v_codigo,'biotime_estado',v_q.estado,'biotime_queue_id',v_q.id);
end; $$;
revoke all on function public.actualizar_empleado_con_biotime_v1(uuid,jsonb,jsonb) from public, anon;
grant execute on function public.actualizar_empleado_con_biotime_v1(uuid,jsonb,jsonb) to authenticated;
