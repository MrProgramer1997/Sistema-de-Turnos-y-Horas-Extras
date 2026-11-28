import test from 'node:test';
import assert from 'node:assert/strict';
import {limitarAybChef,esMarcacionPuntoTrabajo,puntoValidoParaTurno,equipoEsperado,esServicioUbicacionVariable,extremosDePunto} from '../js/centro-control-alcance.js';

const employee=(id,cedula,area)=>({id,cedula,area,nombres:id});
test('solo programacion AYB y Chef; no incluye otras areas',()=>{
 const ctx={
  employees:[employee('a','101','ALIMENTOS Y BEBIDAS'),employee('b','202','COCINA'),employee('c','303','MANTENIMIENTO')],
  legacy:[{cedula:'101',fecha:'2026-11-24',area:'ALIMENTOS Y BEBIDAS',subarea:'Hoyo 19'},{cedula:'303',fecha:'2026-11-24',area:'MANTENIMIENTO'}],
  chefPeople:[{id:'p2',empleado_id:'b',documento:'202',tipo_personal:'fijo'}],
  chef:[{cronograma_personal_id:'p2',fecha:'2026-11-24',codigo_turno:'3'}],
  general:[{empleado_id:'c',fecha:'2026-11-24'}],
  requests:[{empleado_id:'c'},{empleado_id:'b'}]
 };
 const marks=[{emp_code:'101'},{emp_code:'202'},{emp_code:'303'}];
 const out=limitarAybChef(ctx,marks);
 assert.deepEqual(out.ctx.employees.map(e=>e.id),['a','b']);
 assert.equal(out.ctx.legacy.length,1);
 assert.equal(out.ctx.chef.length,1);
 assert.equal(out.ctx.general.length,0);
 assert.deepEqual(out.marcaciones.map(e=>e.emp_code),['101','202']);
 assert.equal(out.ctx.requests.length,1);
});
test('Porteria y dispositivos ajenos no determinan llegada',()=>{
 assert.equal(esMarcacionPuntoTrabajo({alias:'Ingreso Portería',point:'Porteria'}),false);
 assert.equal(esMarcacionPuntoTrabajo({alias:'Salida Porteria',point:'Porteria'}),false);
 assert.equal(esMarcacionPuntoTrabajo({alias:'Cuarto de Tacos'}),false);
 assert.equal(puntoValidoParaTurno({alias:'Hy 19'},'Hoyo 19'),true);
 assert.equal(puntoValidoParaTurno({alias:'Piscina'},'Hoyo 19'),false);
 assert.equal(puntoValidoParaTurno({alias:'Administracion'},'Rialto'),true);
 assert.equal(puntoValidoParaTurno({alias:'Tenis'},'Tenis'),true);
 assert.equal(equipoEsperado('Eventos'),null);
});
test('Eventos es servicio de ubicación variable: su punto válido es donde marca',()=>{
 assert.equal(esServicioUbicacionVariable('Eventos'),true);
 assert.equal(esServicioUbicacionVariable('Evento'),true);
 assert.equal(esServicioUbicacionVariable('Hoyo 19'),false);
 for(const terminal of ['Administracion','Hy 19','Tenis','Piscina'])
   assert.equal(puntoValidoParaTurno({alias:terminal},'Eventos'),true);
 assert.equal(puntoValidoParaTurno({alias:'Ingreso Porteria',point:'Porteria'},'Eventos'),false);
 assert.equal(puntoValidoParaTurno({alias:'Cuarto de Tacos'},'Eventos'),false);
 assert.equal(puntoValidoParaTurno({alias:'Hy 19'},''),false);
});
test('la salida de Eventos se toma del mismo biométrico de la entrada real',()=>{
 const mk=(t,terminal_sn,alias,point)=>({t,terminal_sn,alias,point,direction:'unknown'});
 const entrada=mk(100,'adm','Administracion','Bodega');
 const jornada={status:'tarde',subarea:'Eventos',entry:entrada};
 const evs=[mk(90,'pt','Ingreso Porteria','Porteria'),entrada,
   mk(150,'hy','Hy 19','HOYO 19'),mk(200,'adm','Administracion','Bodega'),
   mk(210,'pt','Salida Porteria','Porteria')];
 const r=extremosDePunto(jornada,evs);
 assert.equal(r.primera,entrada);
 assert.equal(r.ultima.t,200);
 assert.equal(r.ultima.point,'Bodega');
 assert.equal(r.variable,true);
 assert.equal(r.marcasPunto.length,2);
 const noEntry=extremosDePunto({status:'sin_marca',subarea:'Eventos'},evs);
 assert.equal(noEntry.primera,null);
 assert.equal(noEntry.ultima,null);
});
test('otras subareas sin mapeo no adquieren un punto ficticio',()=>{
 assert.equal(puntoValidoParaTurno({alias:'Administracion'},'Steward'),false);
});

test('Rialto sin terminal propio admite únicamente biométricos internos autorizados',()=>{
 assert.equal(esServicioUbicacionVariable('Rialto'),true);
 assert.equal(equipoEsperado('Rialto'),null);
 for(const alias of ['Hy 19','Administracion','Tenis','Piscina']) assert.equal(puntoValidoParaTurno({alias},'Rialto'),true);
 for(const alias of ['Ingreso Portería','Salida Porteria','Cuarto de Tacos']) assert.equal(puntoValidoParaTurno({alias},'Rialto'),false);
 assert.equal(equipoEsperado('Porcionamiento'),'ADMINISTRACION');
 assert.equal(equipoEsperado('Fria'),'ADMINISTRACION');
 assert.equal(puntoValidoParaTurno({alias:'Tenis'},'Hoyo 19'),false);
 const entry={t:100,alias:'Hy 19',terminal_sn:'hy'};
 const last={t:200,alias:'Hy 19',terminal_sn:'hy'};
 const r=extremosDePunto({subarea:'Rialto',entry,status:'puntual'},[entry,last,{t:220,alias:'Administracion',terminal_sn:'adm'},{t:230,alias:'Salida Porteria'}]);
 assert.equal(r.primera,entry);assert.equal(r.ultima,last);
});
