-- Control de Horas Extras AYB / Chef: consulta inicial de auditoría (solo lectura).
-- Ajustar el rango según el período laboral que se quiera consultar.
-- No ejecutar como endpoint público: falta integrar el control de acceso del servidor.
WITH parametros AS (
  SELECT DATE '2026-08-23' AS desde,
         (now() AT TIME ZONE 'America/Bogota')::date AS hasta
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
  SELECT r.id, r.cedula, r.fecha, r.concepto_codigo, r.concepto_nombre,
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
)
SELECT coalesce(area_control,'Por validar AYB/Chef') AS area,
       origen_area, clase, concepto_codigo, concepto_nombre,
       count(*) AS registros, count(DISTINCT empleado_id) AS empleados_con_concepto,
       sum(horas) AS horas_aprobadas
FROM clasificado
GROUP BY 1,2,3,4,5
ORDER BY 1,2,3,4;
