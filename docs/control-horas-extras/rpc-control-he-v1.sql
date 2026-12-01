-- Candidato para despliegue posterior. No modifica registros de nómina ni permisos existentes.
-- El esquema privado no debe agregarse a los esquemas expuestos por PostgREST.
CREATE SCHEMA IF NOT EXISTS control_he_privado;
REVOKE ALL ON SCHEMA control_he_privado FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA control_he_privado TO authenticated;

CREATE OR REPLACE FUNCTION control_he_privado.consultar_v1(p_desde date,p_hasta date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  uid uuid := auth.uid();
  areas jsonb;
  ver_ayb boolean := false;
  ver_chef boolean := false;
  resultado jsonb;
BEGIN
  IF uid IS NULL OR NOT permisos_simples_v720.tiene(ARRAY['control-horas-extras']) THEN
    RAISE EXCEPTION 'Sin permiso para Control de Horas Extras' USING ERRCODE='42501';
  END IF;
  -- Alcance explícito del módulo, separado de los permisos generales de nómina.
  SELECT CASE
    WHEN jsonb_typeof(u.raw_app_meta_data->'control_he_areas_permitidas')='array'
      THEN u.raw_app_meta_data->'control_he_areas_permitidas'
    ELSE u.raw_app_meta_data->'areas_permitidas'
  END INTO areas
  FROM auth.users u JOIN public.nomina_perfiles p ON p.user_id=u.id
  WHERE u.id=uid AND p.activo
    AND lower(p.rol) IN ('administrador','gerencia','nomina','auditor','aprobador')
    AND NOT coalesce(u.is_anonymous,false)
    AND (u.banned_until IS NULL OR u.banned_until<now());
  IF jsonb_typeof(areas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'No hay áreas autorizadas' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(bool_or(upper(btrim(a)) IN ('*','DIRECCION ALIMENTOS Y BEBIDAS','DIRECCIÓN ALIMENTOS Y BEBIDAS','ALIMENTOS Y BEBIDAS','AYB','A&B')),false),
         coalesce(bool_or(upper(btrim(a)) IN ('*','DIRECCION ALIMENTOS Y BEBIDAS','DIRECCIÓN ALIMENTOS Y BEBIDAS','ALIMENTOS Y BEBIDAS','CHEF','COCINA')),false)
    INTO ver_ayb,ver_chef FROM jsonb_array_elements_text(areas) a;
  IF NOT ver_ayb AND NOT ver_chef THEN
    RAISE EXCEPTION 'No hay acceso a AYB o Chef' USING ERRCODE='42501';
  END IF;
  IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta<p_desde OR p_hasta-p_desde>365
      OR p_hasta>(now() AT TIME ZONE 'America/Bogota')::date THEN
    RAISE EXCEPTION 'Rango inválido (máximo 366 días)' USING ERRCODE='22023';
  END IF;
WITH parametros AS (
  SELECT p_desde AS desde, p_hasta AS hasta
),
programacion AS MATERIALIZED (
  SELECT DISTINCT p.cedula, p.fecha, 'AYB'::text AS area
  FROM public.programacion_turnos p CROSS JOIN parametros f
  WHERE p.fecha BETWEEN f.desde - 7 AND f.hasta + 7
    AND (upper(btrim(p.area)) LIKE 'ALIMENTOS Y BEBIDAS%'
         OR upper(btrim(p.area)) IN ('AYB','A&B'))
  UNION
  SELECT DISTINCT e.cedula, p.fecha, 'Chef'::text AS area
  FROM public.cocina_programacion_turnos p
  JOIN public.cocina_cronograma_personal c ON c.id = p.cronograma_personal_id
  JOIN public.empleados e ON e.id = c.empleado_id
    OR (c.empleado_id IS NULL AND e.cedula = c.documento)
  CROSS JOIN parametros f
  WHERE p.fecha BETWEEN f.desde - 7 AND f.hasta + 7
    AND c.externo_id IS NULL
    AND coalesce(c.tipo_personal,'') !~* 'extern|extra|eventual'
    AND coalesce(p.estado,'') !~* 'cancel|rechaz|borrador'
),
plantilla AS (
  SELECT e.cedula,
    EXISTS (SELECT 1 FROM public.ayb_cronograma_personal a
      WHERE a.empleado_id = e.id OR (a.empleado_id IS NULL AND a.cedula = e.cedula)) AS en_ayb,
    EXISTS (SELECT 1 FROM public.cocina_cronograma_personal c
      WHERE (c.empleado_id = e.id OR (c.empleado_id IS NULL AND c.documento = e.cedula))
        AND c.externo_id IS NULL AND coalesce(c.tipo_personal,'') !~* 'extern|extra|eventual') AS en_chef
  FROM public.empleados e
),
base AS (
  SELECT r.id, r.cedula, r.fecha, r.estado, r.concepto_codigo, r.concepto_nombre,
    r.horas_aprobadas AS horas, r.aprobado_por, r.aprobado_at,
    r.grupo_codigo, e.id AS empleado_id,
    trim(concat_ws(' ', e.nombres, e.apellidos)) AS empleado,
    coalesce(nullif(btrim(e.cargo),''),'Sin cargo registrado') AS cargo,
    e.centro_costos, e.area AS area_maestra, t.en_ayb, t.en_chef,
    d.areas AS areas_dia, d.area AS area_dia, n.areas AS areas_cercanas, n.area AS area_cercana
  FROM public.turnos_conceptos_revision r
  JOIN public.empleados e ON e.cedula = r.cedula
  JOIN plantilla t ON t.cedula = e.cedula
  CROSS JOIN parametros f
  CROSS JOIN LATERAL (
    SELECT count(DISTINCT p.area) AS areas, min(p.area) AS area
    FROM programacion p WHERE p.cedula = r.cedula AND p.fecha = r.fecha
  ) d
  CROSS JOIN LATERAL (
    SELECT count(DISTINCT p.area) AS areas, min(p.area) AS area
    FROM programacion p WHERE p.cedula = r.cedula
      AND p.fecha BETWEEN r.fecha - 7 AND r.fecha + 7
  ) n
  WHERE r.estado = 'aprobado'
    AND r.horas_aprobadas IS NOT NULL
    AND r.fecha BETWEEN f.desde AND f.hasta
    AND (r.grupo_codigo IS NULL OR r.grupo_codigo = 'ALIMENTOS_BEBIDAS')
),
clasificado AS (
  SELECT b.*,
    CASE
      WHEN areas_dia = 1 THEN area_dia
      WHEN areas_dia > 1 THEN NULL
      WHEN areas_cercanas = 1 THEN area_cercana
      WHEN areas_cercanas > 1 THEN NULL
      WHEN en_ayb AND NOT en_chef THEN 'AYB'
      WHEN en_chef AND NOT en_ayb THEN 'Chef'
      ELSE NULL
    END AS area_control,
    CASE
      WHEN areas_dia = 1 THEN 'programacion_del_dia'
      WHEN areas_dia > 1 THEN 'conflicto_programacion_del_dia'
      WHEN areas_cercanas = 1 THEN 'programacion_cercana'
      WHEN areas_cercanas > 1 THEN 'conflicto_programacion_cercana'
      WHEN en_ayb <> en_chef THEN 'plantilla_exclusiva'
      ELSE 'sin_area_confirmada'
    END AS origen_area,
    CASE
      WHEN concepto_codigo IN ('P003','P004','P008','P009') THEN 'extra'
      WHEN concepto_codigo IN ('P005','P100') THEN 'recargo'
      WHEN concepto_codigo IN ('P006','P007') THEN 'dominical_festivo'
      ELSE 'otro_por_validar'
    END AS clase
  FROM base b
  WHERE areas_dia > 0
    OR grupo_codigo = 'ALIMENTOS_BEBIDAS'
    OR (
      (upper(btrim(coalesce(centro_costos,''))) = 'DIRECCION ALIMENTOS Y BEBIDAS'
       OR upper(btrim(coalesce(area_maestra,''))) IN ('ALIMENTOS Y BEBIDAS','AYB','A&B'))
      AND (en_ayb OR en_chef OR areas_cercanas > 0)
    )
),
filas AS MATERIALIZED (
  SELECT id, cedula, empleado_id, empleado, cargo, fecha, estado,
         concepto_codigo, concepto_nombre, horas, aprobado_por, aprobado_at,
         area_control, origen_area
  FROM clasificado
  WHERE (area_control = 'AYB' AND ver_ayb)
     OR (area_control = 'Chef' AND ver_chef)
     OR (area_control IS NULL AND ver_ayb AND ver_chef)
),
poblacion AS (
  SELECT DISTINCT e.id AS empleado_id, e.cedula,
    trim(concat_ws(' ',e.nombres,e.apellidos)) AS empleado,
    coalesce(nullif(btrim(e.cargo),''),'Sin cargo registrado') AS cargo,
    p.area AS area_control
  FROM programacion p JOIN public.empleados e ON e.cedula = p.cedula
  CROSS JOIN parametros f
  WHERE p.fecha BETWEEN f.desde AND f.hasta
    AND ((p.area = 'AYB' AND ver_ayb) OR (p.area = 'Chef' AND ver_chef))
  UNION
  SELECT empleado_id,cedula,empleado,cargo,area_control
  FROM filas WHERE area_control IS NOT NULL
) 
SELECT jsonb_build_object(
  'version',1,'desde',p_desde,'hasta',p_hasta,'completa',true,
  'generado_at',now(),
  'areas',to_jsonb(array_remove(ARRAY[CASE WHEN ver_ayb THEN 'AYB' END,CASE WHEN ver_chef THEN 'Chef' END],NULL)),
  'total',(SELECT count(*) FROM filas),
  'filas',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.fecha,q.id),'[]'::jsonb) FROM filas q),
  'poblacion',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.area_control,q.cargo,q.empleado,q.empleado_id),'[]'::jsonb) FROM poblacion q)
) INTO resultado;
  RETURN resultado;
END;
$function$;

REVOKE ALL ON FUNCTION control_he_privado.consultar_v1(date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_he_privado.consultar_v1(date,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.consultar_control_he_v1(p_desde date,p_hasta date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $function$ SELECT control_he_privado.consultar_v1(p_desde,p_hasta); $function$;
REVOKE ALL ON FUNCTION public.consultar_control_he_v1(date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consultar_control_he_v1(date,date) TO authenticated;
