// Motor inicial de consolidación. Todas las cantidades internas son centésimas de hora.
// El servidor debe autenticar, autorizar y entregar exclusivamente registros del alcance AYB/Chef.
// No calcula horas a partir de marcaciones. No realiza escrituras en nómina.
export function claseConcepto(codigo) {
  if (["P003","P004","P008","P009"].includes(codigo)) return "extra";
  if (["P005","P100"].includes(codigo)) return "recargo";
  if (["P006","P007"].includes(codigo)) return "dominical_festivo";
  return "otro";
}

export function centesimasHoras(valor) {
  if (valor===null || valor===undefined || String(valor).trim()==="") throw new Error("Cantidad aprobada ausente");
  const texto=String(valor).trim();
  if(!/^\d+(?:\.\d{1,2})?$/.test(texto)) throw new Error("Cantidad aprobada inválida: "+texto);
  const [entero,decimal=""]=texto.split(".");
  const n=Number(entero)*100+Number(decimal.padEnd(2,"0"));
  if(!Number.isSafeInteger(n)) throw new Error("Cantidad fuera de rango");
  return n;
}

export function consolidarAprobados(filas, filtros={}) {
  const grupos=new Map(), personas=new Map(), conceptos=new Map(), meses=new Map(), ids=new Set(), porValidar=[];
  const crear=(datos={})=>({...datos,extra:0,recargo:0,dominical_festivo:0,otro:0,totalConceptos:0,registros:0,personas:new Set(),conceptos:new Map()});
  const total=crear(), buscar=String(filtros.buscar??"").trim().toLocaleLowerCase("es-CO");
  const obtener=(mapa,k,datos)=>{if(!mapa.has(k))mapa.set(k,crear(datos));return mapa.get(k);};
  const agregar=(n,r,h,c)=>{n[c]+=h;n.totalConceptos+=h;n.registros++;n.personas.add(r.empleado_id);n.conceptos.set(r.concepto_codigo,(n.conceptos.get(r.concepto_codigo)||0)+h);};
  for (const r of filas) {
    if (r.estado!=="aprobado") continue;
    if (!r.id||!r.empleado_id||!r.concepto_codigo||!r.fecha) throw new Error("Registro aprobado incompleto");
    if(ids.has(r.id)) throw new Error("Registro aprobado duplicado: "+r.id);
    ids.add(r.id);
    if(filtros.desde&&r.fecha<filtros.desde||filtros.hasta&&r.fecha>filtros.hasta)continue;
    if(filtros.concepto&&r.concepto_codigo!==filtros.concepto)continue;
    if(!["AYB","Chef"].includes(r.area_control)){porValidar.push(r.id);continue;}
    if(filtros.area&&r.area_control!==filtros.area)continue;
    const cargo=String(r.cargo??"").trim()||"Sin cargo registrado";
    if(filtros.cargo&&cargo!==filtros.cargo)continue;
    if(buscar&&!`${r.empleado??""} ${r.cedula??""} ${cargo}`.toLocaleLowerCase("es-CO").includes(buscar))continue;
    const h=centesimasHoras(r.horas), c=claseConcepto(r.concepto_codigo);
    const area=obtener(grupos,r.area_control,{area:r.area_control,cargos:new Map()});
    const puesto=obtener(area.cargos,cargo,{cargo,empleados:new Map()});
    const persona=obtener(puesto.empleados,r.empleado_id,{empleado_id:r.empleado_id,empleado:r.empleado,filas:[]});
    persona.filas.push(r);
    const ranking=obtener(personas,r.empleado_id,{empleado_id:r.empleado_id,empleado:r.empleado,areas:new Set()});ranking.areas.add(r.area_control);
    const concepto=obtener(conceptos,r.concepto_codigo,{codigo:r.concepto_codigo,nombre:r.concepto_nombre,clase:c});
    const mes=obtener(meses,r.fecha.slice(0,7),{mes:r.fecha.slice(0,7)});
    for(const n of [total,area,puesto,persona,ranking,concepto,mes]) agregar(n,r,h,c);
  }
  const sort=(a,b)=>b.extra-a.extra||b.totalConceptos-a.totalConceptos;
  return {total,areas:[...grupos.values()].sort(sort),ranking:[...personas.values()].sort(sort),conceptos:[...conceptos.values()].sort(sort),meses:[...meses.values()].sort((a,b)=>a.mes.localeCompare(b.mes)),porValidar};
}

export function formatoHoras(centesimas) {
  const minutos=Math.round(centesimas*60/100);
  return `${Math.floor(minutos/60)} h ${String(minutos%60).padStart(2,"0")} m`;
}

/** Añade la población programada sin fabricar aprobaciones ni alterar cantidades. */
export function incorporarPoblacion(modelo,poblacion,filtros={}) {
  const buscar=String(filtros.buscar??"").trim().toLocaleLowerCase("es-CO");
  const crear=(datos={})=>({...datos,extra:0,recargo:0,dominical_festivo:0,otro:0,totalConceptos:0,registros:0,personas:new Set(),conceptos:new Map()});
  const areas=new Map(modelo.areas.map(a=>[a.area,a]));
  const ranking=new Map(modelo.ranking.map(a=>[a.empleado_id,a]));
  for(const p of poblacion){
    if(!p.empleado_id||!["AYB","Chef"].includes(p.area_control))continue;
    if(filtros.area&&filtros.area!==p.area_control)continue;
    const cargo=String(p.cargo??"").trim()||"Sin cargo registrado";
    if(filtros.cargo&&filtros.cargo!==cargo)continue;
    if(buscar&&!String([p.empleado,p.cedula,cargo].join(" ")).toLocaleLowerCase("es-CO").includes(buscar))continue;
    if(!areas.has(p.area_control))areas.set(p.area_control,crear({area:p.area_control,cargos:new Map()}));
    const area=areas.get(p.area_control);
    if(!area.cargos.has(cargo))area.cargos.set(cargo,crear({cargo,empleados:new Map()}));
    const puesto=area.cargos.get(cargo);
    if(!puesto.empleados.has(p.empleado_id))puesto.empleados.set(p.empleado_id,crear({empleado_id:p.empleado_id,empleado:p.empleado,cedula:p.cedula,filas:[]}));
    if(!ranking.has(p.empleado_id))ranking.set(p.empleado_id,crear({empleado_id:p.empleado_id,empleado:p.empleado,areas:new Set()}));
    const persona=ranking.get(p.empleado_id);
    persona.areas.add(p.area_control);
    persona.personas.add(p.empleado_id);
    for(const n of [modelo.total,area,puesto])n.personas.add(p.empleado_id);
  }
  modelo.areas=[...areas.values()].sort((a,b)=>b.extra-a.extra||a.area.localeCompare(b.area));
  modelo.ranking=[...ranking.values()].sort((a,b)=>b.extra-a.extra||b.totalConceptos-a.totalConceptos||String(a.empleado).localeCompare(String(b.empleado),"es"));
  return modelo;
}
