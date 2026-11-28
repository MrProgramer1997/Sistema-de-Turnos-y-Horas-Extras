# Control de Horas Extras: AYB y Chef

## Alcance
Módulo administrativo de solo lectura. Las cantidades provienen de `turnos_conceptos_revision.horas_aprobadas` con `estado = 'aprobado'`. No importa el Excel histórico, no recalcula marcaciones ni modifica conceptos, aprobaciones o exportaciones a PROSOF.

- P003, P004, P008 y P009: horas extras.
- P005 y P100: recargos.
- P006 y P007: dominicales y festivos, independientes del total de extras.
- Otros conceptos aprobados se presentan por separado hasta clasificar su significado.
- Los cargos se consultan del maestro actual; no existe en esta implementación un historial de cargos.
- Población por área: personas programadas o con aprobación durante el período. Una persona puede figurar en dos áreas si tuvo actividad en ambas, pero el indicador global cuenta personas únicas.
- La asignación a área prioriza la programación del día. Las asignaciones por programación cercana (±7 días) o plantilla exclusiva se identifican como preliminares. Los conflictos sin resolución quedan fuera de los consolidados por área y se notifican cuando la consulta abarca ambas áreas.
- La suma de conceptos no equivale a horas únicas trabajadas. La exportación conserva cantidades decimales sin recalcular; horas/minutos en pantalla son aproximadas.
- La consulta acepta cortes de nómina por fechas, sin asumir cortes fijos no confirmados. El rango máximo es 366 días.
- El umbral de alertas es un parámetro de visualización, no un límite legal.

## Pruebas realizadas
1. Consulta SQL de solo lectura sobre datos existentes; coincidencia con el motor JavaScript en registros, extras, suma de conceptos y población única del período de noviembre.
2. Pruebas de alcance por área: AYB sola, Chef sola y ambas.
3. Casos sintéticos: rechazos excluidos, clasificación de conceptos, empleados sin aprobaciones, persona en dos áreas, filtro por área, conversión a horas/minutos.
4. Validación de sintaxis JavaScript y referencias de identificadores HTML.
5. Catálogo de módulos de la Edge Function: acepta el permiso nuevo, conserva permisos existentes y rechaza permisos arbitrarios.

## Secuencia de publicación (pendiente)
1. Revisar el SQL candidato `rpc-control-he-v1.sql` en un entorno de pruebas. Confirmar el esquema privado no expuesto, aplicar únicamente el cambio aditivo de RPC y comprobar los permisos con sesiones reales (sin acceso, AYB, Chef, ambos), además de ejecutar los asesores de seguridad y rendimiento. No agregar permisos generales a tablas.
2. Obtener de nuevo la versión vigente de la Edge Function `gestionar-usuarios-auth-v720` (la revisión se hizo sobre la versión 9). Aplicar únicamente el cambio de catálogo descrito en `gestionar-usuarios-auth-v720.patch`; conservar autenticación y restantes archivos. Verificar y desplegar con la misma configuración de JWT. No reemplazar a ciegas una versión más reciente.
3. Publicar el frontend mediante la revisión del pull request y asignar explícitamente `control-horas-extras` solo a los perfiles aprobados por Sistemas. Los permisos no se heredan de Horas extras ni se asignan automáticamente.
4. Validar desde una sesión autorizada en navegador: acceso directo, navegación, filtros, detalle desplegable, Excel (consolidado contra detalle), actualización, revocación de permisos y carga móvil. Recargar sin caché cuando sea necesario.
5. Revisar los registros clasificados por cercanía/plantilla, y definir el tratamiento de cargos históricos si se requiere. No convertir resultados preliminares en reportes definitivos sin revisión.

## Retirada
Deshabilitar primero la asignación del permiso y retirar el enlace mediante revert del PR. Si se requiere revertir el backend, retirar las funciones nuevas tras comprobar dependencias, y revertir únicamente el cambio del catálogo de módulos. No modificar registros de nómina.
