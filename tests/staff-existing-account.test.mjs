import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
// Remove apenas as anotações usadas neste arquivo, mantendo compatibilidade com Node 20 no CI.
const source=fs.readFileSync(new URL('../supabase/functions/create-staff/index.ts',import.meta.url),'utf8').replace(/^import .*;\s*/,'').replaceAll(')!;',');').replace('let targetId: string | undefined;','let targetId;');
async function run({existing=true,conflict=false,permitted=true}={}){
  let handler,created=0,saved;
  const admin={auth:{admin:{listUsers:async()=>({data:{users:existing?[{id:'google-user',email:'pessoa@ifms.edu.br'}]:[]}}),createUser:async()=>{created++;return {data:{user:{id:'new-user'}}}},deleteUser:async()=>{throw Error('Não deve apagar conta existente')}}},from:table=>({select:()=>({eq:()=>({single:async()=>({data:{active:true,role:permitted?'tecnico':'supervisor'}}),then:resolve=>resolve({data:conflict?[{email:'outra@ifms.edu.br',siape:'1234567'}]:[]})})}),upsert:async payload=>{saved=payload;return {error:null}}})};
  let clients=0;
  vm.runInNewContext(source,{Deno:{env:{get:()=>''},serve:fn=>handler=fn},createClient:()=>++clients===1?{auth:{getUser:async()=>({data:{user:{id:'caller'}}})}}:admin,Response});
  const result=await handler({method:'POST',headers:{get:()=>''},json:async()=>({email:'Pessoa@ifms.edu.br',siape:'1234567',full_name:'Pessoa Teste',role:'tecnico',password:'temporary'})});
  return {body:await result.json(),created,saved};
}
test('concede perfil à conta Google existente sem recriar login',async()=>{
  const result=await run();assert.equal(result.body.ok,true);assert.equal(result.created,0);assert.equal(result.saved.id,'google-user');assert.equal(result.saved.active,true);
});
test('cria login apenas quando ainda não existe',async()=>{
  const result=await run({existing:false});assert.equal(result.body.ok,true);assert.equal(result.created,1);assert.equal(result.saved.id,'new-user');
});
test('recusa conflito de identidade sem criar conta ou perfil',async()=>{
  const result=await run({conflict:true});assert.equal(result.body.ok,false);assert.equal(result.created,0);assert.equal(result.saved,undefined);
});
test('servidor sem perfil técnico não pode conceder acessos',async()=>{
  const result=await run({permitted:false});assert.equal(result.body.ok,false);assert.equal(result.saved,undefined);
});
test('desativação finaliza processamento inclusive em erro e tem limite de espera',()=>{
  const js=fs.readFileSync(new URL('../supabase-integration.js',import.meta.url),'utf8');
  const action=js.slice(js.indexOf("document.querySelectorAll('#registryList .delete-button')"),js.indexOf('const adminTeacherSelect='));
  assert.match(action,/finally\{b.disabled=false;setProcessing\(false\)\}/);
  assert.match(action,/AbortSignal.timeout\(20000\)/);assert.match(action,/changed\?\.length/);
});
