-- Solo para una base local aislada, sin conector activo. NO ejecutar en producción.
-- Todos los datos de prueba se revierten.
begin;
insert into public.biotime_sync_log(tipo,estado,detalle)
values('personas_cargos_v2','ok','QA transaccional; se revierte al terminar');
do $$
declare v_id uuid;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(
    select user_id from public.nomina_perfiles where activo and rol='nomina' limit 1),'role','authenticated')::text,true);
  if (select auth.uid()) is null then raise exception 'Se requiere un perfil Nómina de prueba'; end if;
  insert into public.empleados(codigo,cedula,nombres,apellidos,cargo,centro_costos,area,fecha_ingreso,estado,rol,modulos_permitidos,areas_permitidas,puede_ver_todo)
  values('QA_EMPLEADOS_TX','QA_EMPLEADOS_TX','QA','TRANSACCION','AUXILIAR','DIRECCION ADMINISTRATIVA','Dirección Administrativa','2026-01-02',true,'empleado','[]','[]',false) returning id into v_id;
  perform set_config('qa.empleado_id',v_id::text,true);
end; $$;
set local role authenticated;
do $$
declare v_id uuid:=current_setting('qa.empleado_id')::uuid; v_original jsonb; v_r jsonb; v_p jsonb; v_c jsonb;
begin
  v_c:=public.consultar_catalogo_empleados_v1();
  if not (v_c->'cargos' ? 'APRENDIZ SENA') then raise exception 'Falta APRENDIZ SENA'; end if;
  if not (v_c->>'puede_editar')::boolean then raise exception 'Nómina no puede editar'; end if;
  perform public.crear_cargo_empleado_v1(' qa  cargo  pruebas ');
  perform public.crear_cargo_empleado_v1('QA CARGO PRUEBAS');
  if (select count(*) from public.empleados_cargos where nombre='QA CARGO PRUEBAS')<>1 then raise exception 'Cargo duplicado o sin normalizar'; end if;
  select jsonb_build_object('id',id,'codigo',codigo,'cedula',cedula,'nombres',nombres,'apellidos',apellidos,'cargo',cargo,
    'centro_costos',centro_costos,'area',area,'telefono',telefono,'correo',correo,'fecha_ingreso',fecha_ingreso,'estado',estado)
    into v_original from public.empleados where id=v_id;
  v_p:=jsonb_build_object('codigo_nomina','000QA0123','cedula','QA_EMPLEADOS_TX','nombres','qa','apellidos','transaccion',
    'cargo','aprendiz sena','centro_costos','DIRECCION ADMINISTRATIVA','departamento','DIRECCION ADMINISTRATIVA',
    'codigo_departamento','02','codigo_centro_costos','02001','area','Dirección Administrativa','estado',true,
    'fecha_ingreso','2026-01-02','rol','administrador','puede_ver_todo',true,'modulos_permitidos','["usuarios-admin"]'::jsonb);
  v_r:=public.actualizar_empleado_con_biotime_v1(v_id,v_p,v_original);
  if v_r->>'biotime_estado'<>'pendiente' then raise exception 'No se encoló la actualización'; end if;
  if not exists(select 1 from public.empleados where id=v_id and cargo='APRENDIZ SENA' and codigo='000QA0123' and rol='empleado' and not puede_ver_todo and modulos_permitidos='[]') then raise exception 'Ficha o permisos alterados incorrectamente'; end if;
  begin
    perform public.actualizar_empleado_con_biotime_v1(v_id,v_p,v_original);
    raise exception 'QA: se aceptó una ficha desactualizada';
  exception when others then
    if sqlerrm not like 'La ficha cambió%' then raise; end if;
  end;
  select jsonb_build_object('id',id,'codigo',codigo,'cedula',cedula,'nombres',nombres,'apellidos',apellidos,'cargo',cargo,
    'centro_costos',centro_costos,'area',area,'telefono',telefono,'correo',correo,'fecha_ingreso',fecha_ingreso,'estado',estado)
    into v_original from public.empleados where id=v_id;
  begin
    perform public.actualizar_empleado_con_biotime_v1(v_id,v_p,v_original);
    raise exception 'QA: se aceptó una segunda solicitud pendiente';
  exception when others then
    if sqlerrm not like 'Este empleado tiene una sincronización pendiente%' then raise; end if;
  end;
end; $$;
reset role;
do $$
begin
  if (select count(*) from public.biotime_personas_sync_queue where origen_id=current_setting('qa.empleado_id')::uuid)<>1 then raise exception 'Cola duplicada'; end if;
  if not exists(select 1 from public.biotime_personas_sync_queue where origen_id=current_setting('qa.empleado_id')::uuid
    and payload->>'nombre_cargo'='APRENDIZ SENA' and payload->>'conservar_biometricos'='true' and not (payload ? 'tarjeta_numero')) then raise exception 'Payload ZKTeco incompleto'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(
    select user_id from public.nomina_perfiles where activo and rol='aprobador' limit 1),'role','authenticated')::text,true);
end; $$;
set local role authenticated;
do $$ begin
  begin perform public.crear_cargo_empleado_v1('QA NO AUTORIZADO'); raise exception 'QA: Aprobador creó un cargo';
  exception when insufficient_privilege then null; end;
  begin perform public.actualizar_empleado_con_biotime_v1(current_setting('qa.empleado_id')::uuid,'{}','{}'); raise exception 'QA: Aprobador modificó un empleado';
  exception when insufficient_privilege then null; end;
end; $$;
reset role;
rollback;
