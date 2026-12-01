import { exigirModulo,tieneModulo } from "./permisos-modulos.js?v=che-1";
import { rpcConSesion,observarSesion,esErrorAcceso,mostrarErrorAcceso } from "./sesion-protegida.js?v=sesion-6-2-1";
import { consolidarAprobados,incorporarPoblacion,formatoHoras,centesimasHoras,claseConcepto } from "./control-horas-extras-metricas.js?v=2";

const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const decimal=n=>(n/100).toLocaleString("es-CO",{minimumFractionDigits:2,maximumFractionDigits:2});
const int=n=>Number(n).toLocaleString("es-CO");
const labelArea=a=>a==="AYB"?"Alimentos y Bebidas (AYB)":a;
const labelClase=c=>({extra:"Horas extras",recargo:"Recargos",dominical_festivo:"Dominicales y festivos",otro:"Otros conceptos"})[c]||c;
const fecha=d=>d?String(d).slice(0,10).split("-").reverse().join("/"):"—";
const today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Bogota",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day;};
const monthShift=(d,n)=>new Date(Date.UTC(+d.slice(0,4),+d.slice(5,7)-1+n,1)).toISOString().slice(0,10);
const dayShift=(d,n)=>{const x=new Date(d+"T00:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
const sort=(a,b)=>b.extra-a.extra||b.totalConceptos-a.totalConceptos;
const state={data:null,model:null,controller:null,token:0,permissionKey:null,details:new Map(),timer:null,datesDirty:false};
const empty=(s="Sin registros para estos filtros.")=>'<p class="che-empty">'+esc(s)+'</p>';
const put=(id,value)=>{$(id).textContent=value;};
const hours=n=>esc(formatoHoras(n))+' <small>('+esc(decimal(n))+' h)</small>';
const key=s=>JSON.stringify([(s?.modulos_permitidos||[]).slice().sort(),(s?.areas_permitidas||[]).slice().sort()]);
const numericHeader=h=>/^(#|Personas|Colaboradores|Registros|Promedio|Extras|Recargos|Dom\.|Otros|Suma|Horas|Conceptos \(h\)|Total \(h\)|Umbral)/.test(h);
const table=(headers,rows)=>rows.length?'<div class="che-scroll"><table class="che-table"><thead><tr>'+headers.map(h=>'<th scope="col" data-numeric="'+(numericHeader(h)?1:0)+'">'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map((v,i)=>'<td data-label="'+esc(headers[i])+'" data-numeric="'+(numericHeader(headers[i])?1:0)+'"><span>'+v+'</span></td>').join("")+'</tr>').join("")+'</tbody></table></div>':empty();
function compactTable(headers,rows,limit=10){
  if(rows.length<=limit)return table(headers,rows);
  return table(headers,rows.slice(0,limit))+'<details class="che-more"><summary>Ver los '+int(rows.length-limit)+' registros restantes ('+int(rows.length)+' en total)</summary>'+table(headers,rows.slice(limit))+'</details>';
}
const countPeople=n=>n.personas.size;
const plural=(n,s,p)=>int(n)+" "+(n===1?s:p);
const amount=n=>decimal(n)+" h";
function areaLabel(a){return a==="AYB"?"AYB":a;}
function personLabel(p){return '<span class="che-person">'+esc(p.empleado||"Sin nombre")+'</span>';}
function groupOptions(id,values,first){
  const el=$(id),prior=el.value;
  el.replaceChildren(new Option(first,""),...values.map(v=>new Option(v.label??v.value,v.value)));
  if(values.some(v=>v.value===prior))el.value=prior;
}
function presets(p){
  const t=today(),start=monthShift(t,0);
  let from=start,to=t;
  if(p==="anterior"){from=monthShift(t,-1);to=dayShift(start,-1);}
  if(p==="30dias")from=dayShift(t,-29);
  if(p==="trimestre")from=monthShift(t,-2);
  if(p==="historico")from="2026-08-23";
  $("cheDesde").value=from;$("cheHasta").value=to;
  document.querySelectorAll("[data-periodo]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.periodo===p)));
  state.datesDirty=true;
}
function markDirty(){
  state.datesDirty=true;
  document.querySelectorAll("[data-periodo]").forEach(b=>b.setAttribute("aria-pressed","false"));
  clearData();
  put("chePeriod","Pendiente de consultar");
  put("cheStatus","Fechas modificadas. Pulsa Consultar período para cargar los datos de ese rango.");
}
function filtros(){
  return {desde:state.data?.desde,hasta:state.data?.hasta,area:$("cheArea").value,cargo:$("cheCargo").value,concepto:$("cheConcepto").value,buscar:$("cheBuscar").value.trim()};
}
function clearData(){
  ++state.token;state.controller?.abort();state.data=null;state.model=null;state.details.clear();
  $("cheEmptyNotice").hidden=true;
  $("cheResults").hidden=true;$("cheExport").disabled=true;
  for(const id of ["cheKpis","cheAreas","cheConceptos","cheCargos","cheArbol","cheRanking","cheRankingCargos","cheMeses","cheAlertas"])$(id).replaceChildren();
}
function validate(d,from,to){
  if(!d||d.version!==1||d.completa!==true||d.desde!==from||d.hasta!==to||!Array.isArray(d.filas)||!Array.isArray(d.poblacion)||!Array.isArray(d.areas)||Number(d.total)!==d.filas.length)throw new Error("Respuesta incompleta. No se publicarán totales parciales.");
  if(!d.areas.length||d.areas.some(a=>!["AYB","Chef"].includes(a)))throw new Error("Alcance de áreas inesperado.");
  const seen=new Set();
  for(const r of d.filas){
    if(r.estado!=="aprobado"||!r.id||!r.empleado_id||!r.concepto_codigo||!r.fecha||r.fecha<from||r.fecha>to||seen.has(r.id)||!(r.area_control===null||d.areas.includes(r.area_control)))throw new Error("Registro fuera del alcance o duplicado.");
    centesimasHoras(r.horas);seen.add(r.id);
  }
  for(const p of d.poblacion)if(!p.empleado_id||!d.areas.includes(p.area_control))throw new Error("Población fuera del alcance autorizado.");
}
async function load(){
  const from=$("cheDesde").value,to=$("cheHasta").value;
  const days=(Date.parse(to)-Date.parse(from))/86400000;
  $("cheError").hidden=true;$("cheError").replaceChildren();
  if(!from||!to||!Number.isFinite(days)||days<0||days>365||to>today()){
    clearData();$("cheError").hidden=false;put("cheError","Selecciona un período válido, de máximo 366 días y sin fechas futuras.");put("chePeriod","Período inválido");put("cheStatus","No se realizó la consulta.");return;
  }
  clearData();const token=state.token,controller=new AbortController();state.controller=controller;
  $("cheRefresh").disabled=true;put("chePeriod",fecha(from)+" – "+fecha(to));put("cheStatus","Consultando aprobaciones en Supabase…");
  try{
    const s=await exigirModulo("control-horas-extras",{force:true});
    if(token!==state.token||!s)return;
    state.permissionKey=key(s);
    const timeout=setTimeout(()=>controller.abort(),60000);
    let res;
    try{res=await rpcConSesion("consultar_control_he_v1",{p_desde:from,p_hasta:to},{signal:controller.signal,read:true});}finally{clearTimeout(timeout);}
    if(token!==state.token)return;
    if(res.error)throw new Error(res.error.message||"No se pudo consultar Supabase.");
    validate(res.data,from,to);
    state.data=res.data;state.datesDirty=false;
    groupOptions("cheArea",state.data.areas.map(a=>({value:a,label:labelArea(a)})),"Áreas autorizadas");
    groupOptions("cheConcepto",[...new Map(state.data.filas.map(r=>[r.concepto_codigo,r.concepto_nombre])).entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([value,name])=>({value,label:value+" · "+name})),"Todos los conceptos");
    fillCargos();render();
    put("cheStatus",fecha(from)+" – "+fecha(to)+" · "+int(state.data.total)+" registros aprobados recibidos · Actualizado: "+new Date(state.data.generado_at).toLocaleString("es-CO",{timeZone:"America/Bogota"}));
  }catch(e){
    if(token!==state.token)return;
    clearData();$("cheError").hidden=false;
    if(esErrorAcceso(e))mostrarErrorAcceso($("cheError"),e,load);
    else put("cheError",e.name==="AbortError"?"La consulta excedió el tiempo disponible. Reduce el período.":"No fue posible completar la consulta: "+e.message);
    put("cheStatus","Consulta no disponible. No se muestran datos parciales.");
  }finally{if(state.controller===controller){$("cheRefresh").disabled=false;state.controller=null;}}
}
function fillCargos(){
  if(!state.data)return;
  const area=$("cheArea").value;
  const cargos=[...new Set([...state.data.poblacion,...state.data.filas].filter(r=>r.area_control&&(!area||r.area_control===area)).map(r=>String(r.cargo??"").trim()||"Sin cargo registrado"))].sort((a,b)=>a.localeCompare(b,"es"));
  groupOptions("cheCargo",cargos.map(value=>({value})),"Todos los cargos");
}
function visible(p){
  return $("cheCeros").checked||p.registros>0;
}
function bar(name,value,max,sub="",tone=""){
  const width=max>0?Math.min(100,Math.max(0,value/max*100)):0;
  return '<div class="che-bar-row"><div class="che-bar-label"><span>'+esc(name)+(sub?' <small>· '+esc(sub)+'</small>':'')+'</span><strong>'+hours(value)+'</strong></div><div class="che-bar-track"><i class="che-bar-fill" data-tone="'+esc(tone)+'" style="width:'+width+'%"></i></div></div>';
}
function kpi(name,value,note,tone=""){
  return '<article class="che-kpi" data-tone="'+esc(tone)+'"><small>'+esc(name)+'</small><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small></article>';
}
function treeNode(name,subtitle,amount,body,open=false){
  return '<details class="che-tree"'+(open?' open':'')+'><summary><span>'+esc(name)+'<small>'+esc(subtitle)+'</small></span><span class="che-summary-value">'+hours(amount)+'</span></summary><div class="che-tree-content">'+body+'</div></details>';
}
function detailsTable(rows){
  return table(["Fecha","Código","Concepto aprobado","Horas (decimal)","Horas/min aprox.","Aprobado por","Origen de área"],rows.slice().sort((a,b)=>a.fecha.localeCompare(b.fecha)||a.concepto_codigo.localeCompare(b.concepto_codigo)).map(r=>[esc(fecha(r.fecha)),esc(r.concepto_codigo),esc(r.concepto_nombre),esc(decimal(centesimasHoras(r.horas))),esc(formatoHoras(centesimasHoras(r.horas))),esc(r.aprobado_por||"—"),esc(String(r.origen_area||"").replaceAll("_"," "))]));
}
function render(){
  if(!state.data||state.datesDirty)return;
  const f=filtros(),m=incorporarPoblacion(consolidarAprobados(state.data.filas,f),state.data.poblacion,f);
  state.model=m;state.details.clear();
  const t=m.total,distinct=t.personas.size,positive=m.ranking.filter(p=>p.extra>0).length;
  const selected=f.concepto?state.data.filas.find(r=>r.concepto_codigo===f.concepto):null;
  const metricName=selected?selected.concepto_codigo+" · "+selected.concepto_nombre:"Horas extras";
  const subtotal=n=>f.concepto?n.totalConceptos:n.extra;
  const compare=(a,b)=>subtotal(b)-subtotal(a)||sort(a,b)||String(a.empleado||a.cargo||"").localeCompare(String(b.empleado||b.cargo||""),"es");
  const unresolved=state.data.filas.filter(r=>r.area_control===null);
  const provisional=state.data.filas.filter(r=>r.area_control&&r.origen_area!=="programacion_del_dia");
  const notice=$("cheEmptyNotice");
  const notes=[];
  if(state.data.total===0)notes.push("No se encontraron conceptos aprobados en el período seleccionado. La población corresponde a las programaciones existentes.");
  else if(t.registros===0)notes.push("Hay aprobaciones en la consulta general, pero ninguna incluida en los filtros o en las áreas con clasificación confirmada. Puedes limpiar los filtros.");
  else if(t.extra===0)notes.push("Hay conceptos aprobados para estos filtros, pero no horas extras. Los recargos y dominicales/festivos se muestran por separado.");
  if(unresolved.length)notes.push(int(unresolved.length)+" aprobaciones sin área inequívoca quedaron fuera de los totales.");
  if(provisional.length)notes.push(int(provisional.length)+" aprobaciones de la consulta general tienen área asignada de forma preliminar por programación cercana o plantilla exclusiva.");
  notice.hidden=!notes.length;notice.dataset.kind=unresolved.length||provisional.length?"warning":"info";notice.textContent=notes.join(" ");
  put("cheScope",[(f.area?labelArea(f.area):"Áreas autorizadas"),f.cargo||"Todos los cargos",selected?selected.concepto_codigo:"Todos los conceptos"].join(" · "));
  put("cheRankingMetric",metricName);
  put("cheCoverage","Período "+fecha(state.data.desde)+" – "+fecha(state.data.hasta)+". La población incluye colaboradores programados o con aprobación, y el total global cuenta personas únicas. Los cargos provienen del maestro actual. El promedio divide las extras entre toda la población del período filtrado, no solo entre quienes hicieron extras. Mostrar colaboradores sin conceptos modifica el detalle visual, no los totales ni el Excel. El ranking excluye valores cero. El total de conceptos no equivale a horas únicas trabajadas.");
  $("cheKpis").innerHTML=[
    kpi("Horas extras aprobadas",formatoHoras(t.extra),decimal(t.extra)+" h decimales","extra"),
    kpi("Recargos",formatoHoras(t.recargo),decimal(t.recargo)+" h decimales","recargo"),
    kpi("Dominicales y festivos",formatoHoras(t.dominical_festivo),decimal(t.dominical_festivo)+" h decimales","dominical"),
    kpi("Colaboradores del período",int(distinct),plural(positive,"con horas extras","con horas extras")),
    kpi("Promedio de extras",distinct?formatoHoras(t.extra/distinct):"—","Por colaborador del período"),
    kpi("Conceptos aprobados",int(t.registros),"Suma de conceptos: "+decimal(t.totalConceptos)+" h")
  ].join("");
  if(t.otro>0)$("cheKpis").innerHTML+=kpi("Otros conceptos",formatoHoras(t.otro),decimal(t.otro)+" h decimales");
  $("cheAreas").innerHTML=m.areas.length?'<div class="che-area-cards">'+m.areas.map(a=>{
    const values=[["Horas extras",a.extra],["Recargos",a.recargo],["Dom. / festivos",a.dominical_festivo],...(a.otro?[["Otros conceptos",a.otro]]:[]),["Suma conceptos",a.totalConceptos]];
    return '<article class="che-area-card"><h3>'+esc(labelArea(a.area))+'</h3><small>'+plural(countPeople(a),"colaborador","colaboradores")+' · '+plural(a.registros,"aprobación","aprobaciones")+'</small><dl>'+values.map(([name,n])=>'<div><dt>'+esc(name)+'</dt><dd>'+esc(amount(n))+'</dd></div>').join("")+'</dl></article>';
  }).join("")+'</div>':empty();
  const maxConcept=Math.max(0,...m.conceptos.map(c=>c.totalConceptos));
  $("cheConceptos").innerHTML=m.conceptos.length?m.conceptos.map(c=>bar(c.codigo+" · "+c.nombre,c.totalConceptos,maxConcept,labelClase(c.clase),c.clase)).join(""):empty("No hay conceptos aprobados para la consulta.");
  let index=0;const cargos=m.areas.flatMap(a=>[...a.cargos.values()].map(c=>({...c,area:a.area})));
  const cargoRows=cargos.filter(c=>[...c.empleados.values()].some(visible)).sort((a,b)=>a.area.localeCompare(b.area)||compare(a,b));
  const cargoHeaders=["Área","Cargo","Personas","Extras (h)","Recargos (h)","Dom./fest. (h)","Promedio extras (h)"];
  const cargoValues=c=>[esc(areaLabel(c.area)),esc(c.cargo),int(countPeople(c)),decimal(c.extra),decimal(c.recargo),decimal(c.dominical_festivo),countPeople(c)?decimal(c.extra/countPeople(c)):"—"];
  $("cheCargos").innerHTML=compactTable(cargoHeaders,cargoRows.map(cargoValues),12);
  $("cheArbol").innerHTML=m.areas.map(area=>{
    const children=[...area.cargos.values()].sort(compare).map(c=>{
      const people=[...c.empleados.values()].sort(compare).filter(visible);
      if(!people.length)return "";
      const body=people.map(p=>{
        const id="cheDetalle"+(++index);state.details.set(id,p.filas);
        const sub=plural(p.registros,"concepto aprobado","conceptos aprobados")+" · Extras "+amount(p.extra)+" · Recargos "+amount(p.recargo)+" · Dom./fest. "+amount(p.dominical_festivo)+(p.otro?" · Otros "+amount(p.otro):"");
        return treeNode(p.empleado||"Sin nombre",sub,subtotal(p),'<div id="'+id+'" data-che-detail="1">'+empty("Despliega para consultar el detalle.")+'</div>');
      }).join("");
      return treeNode(c.cargo,plural(countPeople(c),"colaborador","colaboradores")+" · "+amount(c.extra)+" extras · "+amount(c.recargo)+" recargos · "+amount(c.dominical_festivo)+" dom./fest.",subtotal(c),body);
    }).join("");
    return children?treeNode(labelArea(area.area),plural(countPeople(area),"colaborador","colaboradores")+" · "+plural(area.registros,"aprobación","aprobaciones")+" · "+(f.concepto?metricName:"Horas extras"),subtotal(area),children,true):"";
  }).join("")||empty("No hay colaboradores con conceptos aprobados para mostrar. Activa la opción de colaboradores sin conceptos para consultar la población.");
  const rank=m.ranking.filter(p=>subtotal(p)>0).slice().sort(compare);
  const rankHeaders=["#","Colaborador","Área(s)",f.concepto?"Total (h)":"Extras (h)","Registros","Suma conceptos (h)"];
  $("cheRanking").innerHTML=rank.length?compactTable(rankHeaders,rank.map((p,i)=>[int(i+1),personLabel(p),esc([...p.areas].map(areaLabel).join(" / ")),decimal(subtotal(p)),int(p.registros),decimal(p.totalConceptos)])):empty("No hay valores superiores a cero para el indicador seleccionado.");
  const rankedCargos=cargos.filter(c=>subtotal(c)>0).sort(compare);
  $("cheRankingCargos").innerHTML=rankedCargos.length?compactTable(["#","Área","Cargo","Personas",f.concepto?"Total (h)":"Extras (h)","Promedio extras (h)"],rankedCargos.map((c,i)=>[int(i+1),esc(areaLabel(c.area)),esc(c.cargo),int(countPeople(c)),decimal(subtotal(c)),countPeople(c)?decimal(c.extra/countPeople(c)):"—"])):empty("No hay cargos con valores superiores a cero para el indicador seleccionado.");
  const months=m.meses,mx=Math.max(0,...months.map(subtotal)),byMonth=new Map(months.map(x=>[x.mes,x]));
  const blocks=[];
  for(let d=monthShift(state.data.desde,0);d<=state.data.hasta;d=monthShift(d,1)){
    const mm=d.slice(0,7),v=byMonth.get(mm),end=dayShift(monthShift(d,1),-1);
    const partial=d<state.data.desde||end>state.data.hasta;
    const monthLabel=new Date(d+"T12:00:00Z").toLocaleDateString("es-CO",{month:"long",year:"numeric",timeZone:"UTC"})+(partial?" (parcial)":"");
    blocks.push(v?bar(monthLabel,subtotal(v),mx,plural(v.registros,"aprobación","aprobaciones"),f.concepto?claseConcepto(f.concepto):"extra"):'<div class="che-bar-row"><div class="che-bar-label"><span>'+esc(monthLabel)+'</span><small>Sin aprobaciones en los filtros</small></div></div>');
  }
  $("cheMeses").innerHTML=blocks.join("")||empty("No hay meses para comparar.");
  const threshold=Number($("cheUmbral").value);
  const thresholdLabel=threshold>0?decimal(Math.round(threshold*100))+" h":"";
  $("cheAlertas").innerHTML=threshold>0?table(["Colaborador","Horas extras","Umbral de consulta"],m.ranking.filter(p=>p.extra>=Math.round(threshold*100)).map(p=>[personLabel(p),decimal(p.extra)+" h",esc(thresholdLabel)])):empty("Configura un umbral de horas extras para el período. No constituye una evaluación de cumplimiento legal.");
  $("cheResults").hidden=false;$("cheExport").disabled=false;
}
function exportExcel(){
  if(!state.data||!state.model||state.datesDirty)return;
  if(!window.XLSX){$("cheError").hidden=false;put("cheError","No se pudo cargar la biblioteca de Excel. Recarga la página.");return;}
  const m=state.model,f=filtros(),wb=XLSX.utils.book_new(),h=n=>n/100;
  const add=(name,rows)=>{const sheet=XLSX.utils.aoa_to_sheet(rows);XLSX.utils.book_append_sheet(wb,sheet,name);};
  const cols=["Colaboradores únicos","Extras (h)","Recargos (h)","Dominical/festivo (h)","Otros (h)","Suma conceptos (h)"];
  const vals=n=>[n.personas.size,h(n.extra),h(n.recargo),h(n.dominical_festivo),h(n.otro),h(n.totalConceptos)];
  add("Resumen",[["Control de Horas Extras AYB y Chef"],["Desde",state.data.desde,"Hasta",state.data.hasta],["Área",f.area||"Áreas autorizadas","Cargo",f.cargo||"Todos"],["Concepto",f.concepto||"Todos","Búsqueda",f.buscar],["Fuente","Registros aprobados en el software; no se recalculan."],["Suma conceptos","No equivale a horas únicas."],["Registros sin área confirmada (consulta completa)",state.data.filas.filter(r=>r.area_control===null).length],["Registros con área por cercanía o plantilla",state.data.filas.filter(r=>r.area_control&&r.origen_area!=="programacion_del_dia").length],["Indicador",...cols],["Total",...vals(m.total)],...m.areas.map(a=>[labelArea(a.area),...vals(a)])]);
  const cargos=[],personas=[],detalle=[];
  for(const a of m.areas)for(const c of a.cargos.values()){
    cargos.push([labelArea(a.area),c.cargo,...vals(c)]);
    for(const p of c.empleados.values()){
      // El archivo conserva todas las aprobaciones incluidas en el total, aun al ocultar ceros en la pantalla.
      personas.push([labelArea(a.area),c.cargo,p.empleado,p.filas[0]?.cedula||p.cedula||"",p.registros,h(p.extra),h(p.recargo),h(p.dominical_festivo),h(p.otro),h(p.totalConceptos)]);
      for(const r of p.filas)detalle.push([labelArea(a.area),c.cargo,p.empleado,r.cedula,r.fecha,r.concepto_codigo,r.concepto_nombre,h(centesimasHoras(r.horas)),r.aprobado_por||"",r.aprobado_at||"",r.origen_area]);
    }
  }
  add("Cargos",[["Área","Cargo",...cols],...cargos]);
  add("Colaboradores",[["Área","Cargo","Empleado","Documento","Registros",...cols.slice(1)],...personas]);
  add("Conceptos",[["Código","Concepto","Clasificación","Registros","Horas aprobadas"],...m.conceptos.map(c=>[c.codigo,c.nombre,labelClase(c.clase),c.registros,h(c.totalConceptos)])]);
  add("Detalle aprobado",[["Área","Cargo","Empleado","Documento","Fecha","Código","Concepto","Horas aprobadas","Aprobó","Fecha aprobación","Origen área"],...detalle]);
  add("Mensual",[["Mes","Registros",...cols.slice(1)],...m.meses.map(c=>[c.mes,c.registros,...vals(c).slice(1)])]);
  XLSX.writeFile(wb,"Control_HE_AYB_Chef_"+state.data.desde+"_"+state.data.hasta+".xlsx");
}
async function init(){
  presets("anterior");$("cheHasta").max=today();
  $("cheForm").addEventListener("submit",e=>{e.preventDefault();load();});
  $("cheRefresh").addEventListener("click",load);
  for(const id of ["cheDesde","cheHasta"])$(id).addEventListener("change",markDirty);
  $("cheReset").addEventListener("click",()=>{$("cheArea").value="";fillCargos();$("cheCargo").value="";$("cheConcepto").value="";$("cheBuscar").value="";$("cheCeros").checked=false;render();});
  $("cheCollapse").addEventListener("click",()=>{$("cheArbol").querySelectorAll("details[open]").forEach(d=>d.open=false);});
  $("cheExport").addEventListener("click",exportExcel);
  document.querySelectorAll("[data-periodo]").forEach(b=>b.addEventListener("click",()=>{presets(b.dataset.periodo);load();}));
  $("cheArea").addEventListener("change",()=>{fillCargos();render();});
  for(const id of ["cheCargo","cheConcepto","cheCeros","cheUmbral"])$(id).addEventListener("change",render);
  $("cheBuscar").addEventListener("input",render);
  $("cheArbol").addEventListener("toggle",e=>{
    if(!e.target.open)return;
    const target=e.target.querySelector(":scope > .che-tree-content > [data-che-detail]");
    if(target&&state.details.has(target.id)&&target.dataset.loaded!=="1"){
      target.innerHTML=detailsTable(state.details.get(target.id));target.dataset.loaded="1";
    }
  },true);
  observarSesion(()=>{clearData();put("cheStatus","La sesión cambió. Vuelve a ingresar.");});
  window.addEventListener("ccp-permisos-actualizados",e=>{
    if(!tieneModulo(e.detail,"control-horas-extras")||(state.permissionKey!==null&&state.permissionKey!==key(e.detail))){
      clearData();put("cheStatus","Los permisos cambiaron. Actualiza la consulta.");
    }
  });
  // Actualizar al volver a la pestaña; sin escrituras ni suscripciones públicas.
  let last=Date.now();
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&state.data&&!state.datesDirty&&Date.now()-last>60000){last=Date.now();load();}});
  state.timer=setInterval(()=>{if(!document.hidden&&state.data&&!state.datesDirty&&!state.controller){last=Date.now();load();}},300000);
  window.addEventListener("pagehide",()=>{clearInterval(state.timer);state.controller?.abort();});
  await load();
}
init().catch(e=>{clearData();$("cheError").hidden=false;put("cheError","No fue posible iniciar el módulo: "+e.message);});
