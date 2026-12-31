import assert from "node:assert/strict";
import {test} from "node:test";
import {createCipheriv, randomBytes} from "node:crypto";
import {encodeRecord,decodeRecord} from "../apps/web/lib/storage-codec";
import {exportSimulation,summarizeDataset} from "../apps/web/lib/summaries";
import type {Simulation,CustomerDecision} from "../packages/contracts";
import {demoDataset} from "../apps/web/lib/demo";

test("read encrypted legacy records without rewriting them or requiring keys on new records",()=>{
 const saved=process.env.SIMULA_ENCRYPTION_KEY;
 const key=randomBytes(32),iv=randomBytes(12);
 const cipher=createCipheriv("aes-256-gcm",key,iv);
 const input={name:"A"};
 const content=Buffer.concat([cipher.update(JSON.stringify(input)),cipher.final()]).toString("base64");
 const old=Object.freeze({v:1,content,iv:iv.toString("hex"),tag:cipher.getAuthTag().toString("hex")});
 try{
  delete process.env.SIMULA_ENCRYPTION_KEY;
  assert.throws(()=>decodeRecord(old),/chave original/);
  assert.deepEqual(decodeRecord(encodeRecord(input)),input);
  process.env.SIMULA_ENCRYPTION_KEY=key.toString("hex");
  assert.deepEqual(decodeRecord(old),input);
 }finally{
  if(saved===undefined)delete process.env.SIMULA_ENCRYPTION_KEY;
  else process.env.SIMULA_ENCRYPTION_KEY=saved;
 }
});
test("summary contains only aggregates and no purchase or profile identifiers",()=>{
 const d=demoDataset("test");
 const s=summarizeDataset(d);
 assert.equal(s.profileCount,5000);
 assert.equal(Object.values(s.segments).reduce((a,b)=>a+b,0),5000);
 assert.ok(!JSON.stringify(s).includes(d.profiles[0].id));
});
test("stream one batch at a time, fail on missing data, release on abort",async()=>{
 const sim={id:"sim",processed:251,scenarios:[{id:"a"},{id:"b"}]} as Simulation;
 const calls:string[]=[];
 const load=async(id:string)=>{
  calls.push(id);
  return Array.from({length:id.endsWith(":0")?250:1},()=>({customerId:id} as CustomerDecision));
 };
 const stream=exportSimulation(sim,load);
 assert.equal(calls.length,0);
 const result=await new Response(stream).json();
 assert.equal(result.decisions.length,502);
 assert.deepEqual(calls,["sim:a:0","sim:a:250","sim:b:0","sim:b:250"]);
 await assert.rejects(new Response(exportSimulation(sim,async()=>[])).text(),/incompleto/);
 const reader=exportSimulation(sim,load).getReader();
 await reader.read(); await reader.cancel(); assert.ok(calls.length<=5);
});
