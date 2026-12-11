const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function connector(fetchImpl = async () => { throw new Error('Unexpected request'); }) {
  const module = { exports: {} };
  const context = {
    module, console, process: { env: {} }, fetch: fetchImpl,
    require(name) {
      if (name === 'dotenv') return { config() {} };
      if (name === 'crypto') return crypto;
      if (name === '@supabase/supabase-js') return { createClient: () => ({}) };
      throw new Error(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/sync-people-queue.js'), 'utf8'), context);
  return module.exports;
}

test('edición transmite el cargo y conserva tarjetas y configuración biométrica no editadas', () => {
  const { buildEmployeePayload } = connector();
  const result = buildEmployeePayload({ emp_code:'00123', nombre:'ANA PEREZ', activo:true,
    payload:{ nombres:'ANA',apellidos:'PEREZ',codigo_nomina:'00007',cargo:'APRENDIZ SENA' } },
    { id:2 }, [3,7], { id:18 }, { id:90, card_no:'1234' });
  assert.equal(result.position,18);
  assert.equal(result.payroll_code,'00007');
  for (const key of ['card_no','hire_date','enable_att','enable_overtime','enable_holiday','fingerprint','face','device_password']) {
    assert.equal(Object.hasOwn(result,key),false,key);
  }
  assert.deepEqual(Array.from(result.area),[3,7]);
});

test('la edición explícita de tarjeta permite vaciarla y conserva fecha de contratación', () => {
  const p = connector().buildEmployeePayload({emp_code:'5',nombre:'ANA PEREZ',payload:{tarjeta_numero:null,fecha_contratacion:'2026-01-02'}},{id:2},[7],null,{id:5});
  assert.equal(p.card_no,null);
  assert.equal(p.hire_date,'2026-01-02');
  assert.equal(Object.hasOwn(p,'position'),false);
});

test('el alta conserva las reglas biométricas anteriores', () => {
  const p = connector().buildEmployeePayload({emp_code:'5',nombre:'ANA PEREZ',payload:{}},{id:2},[3,4,7],{id:10});
  assert.equal(p.enable_att,true);
  assert.equal(p.enable_overtime,false);
  assert.equal(p.enable_holiday,true);
  assert.match(p.hire_date,/^\d{4}-\d{2}-\d{2}$/);
});

test('reutiliza cargos que están en otra página y con acentos o mayúsculas diferentes', async () => {
  const calls=[];
  const api=connector(async (url,opts) => {
    calls.push([url,opts?.method]);
    return {ok:true,json:async()=>url.includes('page=1&')?{data:[{id:1,position_name:'OTRO'}],next:'http://untrusted/next'}:{data:[{id:9,position_name:'TÉCNICO'}],next:null}};
  });
  const position=await api.getOrCreatePosition('test','TECNICO');
  assert.equal(position.id,9);
  assert.equal(calls.length,2);
  assert.ok(calls.every(([url])=>url.startsWith('undefined/personnel/api/positions/')));
  assert.ok(calls.every(([,method])=>!method));
});

test('crea un cargo en mayúsculas con código estable y tolera un alta concurrente', async () => {
  let queries=0; let posted;
  const api=connector(async (_url,opts) => {
    if (opts?.method==='POST') { posted=JSON.parse(opts.body);return {ok:false,status:400,text:async()=>'{"position_code":["exists"]}'}; }
    queries++;
    return {ok:true,json:async()=>({data:queries===1?[]:[{id:15,position_name:'APRENDIZ SENA'}],next:null})};
  });
  const result=await api.getOrCreatePosition('test','Aprendiz Sena');
  assert.equal(result.id,15);
  assert.equal(posted.position_name,'APRENDIZ SENA');
  assert.equal(posted.position_code,api.positionCode('APRENDIZ SENA'));
});

test('rechaza un error de autorización al consultar cargos', async () => {
  const api=connector(async()=>({ok:false,status:403}));
  await assert.rejects(api.getOrCreatePosition('test','APRENDIZ SENA'),/HTTP 403/);
});
