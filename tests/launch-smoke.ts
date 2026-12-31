import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
async function main() {
 const base="http://127.0.0.1:3007";
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:970}});
 page.setDefaultTimeout(14000);
 const errors:string[]=[];
 page.on("pageerror",e=>errors.push(e.message));
 const client=page.request;
 async function call(path:string,data?:unknown){
  const response=await client.fetch(base+"/api/"+path,{method:data===undefined?"GET":"POST",data});
  assert.ok(response.ok(),path+" "+response.status()+" "+(!response.ok()?await response.text():""));
  return response.json();
 }
 try {
  await mkdir(".simula/launch",{recursive:true});
  await page.goto(base);
  await page.getByRole("button",{name:/Abrir meu laboratório/}).click();
  await page.getByText("5.000",{exact:true}).first().waitFor();
  const {datasets}=await call("state");
  assert.equal(datasets.length,1);
  assert.equal(datasets[0].id,"preset-demo-v1");
  assert.equal((await call("preset",{})).created,false);
  await page.locator("nav").getByText("Nova oferta").click();
  await page.getByLabel("Nome da oferta").fill("Atendimento");
  await page.getByLabel("Descrição livre").fill("Agenda fictícia para equipes");
  await page.locator("fieldset select").selectOption("service");
  await page.getByLabel("Categoria").fill("Bem-estar");
  await page.getByLabel("Preço (R$)").fill("4.35");
  await page.getByRole("checkbox").check();
  await page.getByText("Confirmar oferta e continuar").click();
  const created=page.waitForResponse(r=>r.url().endsWith("/api/simulation"));
  await page.getByRole("button",{name:/Executar simulação/}).click();
  const response=await created;
  const config=await response.json();
  assert.equal(response.status(),200,config.error);
  assert.equal(config.scenarios[1].price,3.92);
  const id=config.id;
  const res=await call("financial",{simulationId:id,product:"Atendimento",month:"2026-12",quantity:10,price:4.35,cost:10,discount:10,costIncrease:15});
  assert.equal(res.scenarios[1].price,config.scenarios[1].price);
  const invalid=await client.post(base+"/api/simulation",{data:{datasetId:"unknown",offerId:config.offer.id,discount:10,costIncrease:15,seed:42,segments:[]}});
  assert.equal(invalid.status(),400);
  await page.getByText("Concluída",{exact:true}).first().waitFor({timeout:90000});
  await page.getByRole("button",{name:"Resultados sintéticos"}).click();
  await page.getByText("Comparação dos cenários sintéticos").waitFor();
  const sim=await call("simulation/"+id);
  assert.equal(sim.processed,5000);
  for (const s of sim.scenarios){
   const sum=(a:Record<string,number>)=>Object.values(a).reduce((n,v)=>n+v,0);
   assert.equal(sum(sim.aggregates[s.id]),5000);
   assert.equal(Object.values(sim.segmentAggregates[s.id]).reduce<number>((n,v)=>n+sum(v as Record<string,number>),0),5000);
  }
  assert.ok((await call("simulation/"+id+"/replay")).events.length);
  const file=await call("simulation/"+id+"/export");
  assert.equal(file.decisions.length,15000);
  assert.equal(new Set(file.decisions.map((d:any)=>d.customerId+":"+d.scenarioId)).size,15000);
  const manual=await call("demo",{});
  assert.match(manual.id,/^[a-f0-9-]{36}$/);
  await page.screenshot({path:".simula/launch/results.png"});
  for (const width of [390,1280]){
   await page.setViewportSize({width,height:940});
   for(const path of ["/","/financials","/data/import","/customers","/offers/new","/simulations/new","/agents","/simulations/"+id+"/results"]){
    await page.goto(base+path);
    await page.locator("main h1").first().waitFor();
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+path+" at "+width);
   }
  }
  assert.deepEqual(errors,[]);
  console.log("PASS preset and manual demo, offer, prices, segments, replay, export 15000, responsive routes");
 } finally{
   await client.post(base+"/api/privacy/delete",{data:{}}).catch(()=>{});
   await browser.close();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});
