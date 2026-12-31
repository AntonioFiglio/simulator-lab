import "server-only";
import type {Dataset,Simulation,CustomerDecision} from "@packages/contracts";
import {hasBookingContrast, type Study, type StudySummary} from "../../../packages/studies";

export function summarizeDataset({purchases,profiles,...metadata}:Dataset) {
 const segments = new Map<string,number>(), anonymous = new Map<string,number>();
 const categories=new Set<string>();
 for(const p of profiles){
   const segment=p.segmentId??"";
   segments.set(segment,(segments.get(segment)??0)+1);
 }
 for(const p of purchases){
  if(p.category)categories.add(p.category);
  if(!p.customerId){
   const name=p.category??"Desconhecida";
   anonymous.set(name,(anonymous.get(name)??0)+1);
  }
 }
 return {...metadata,profileCount:profiles.length, distinctFeatures:new Set(profiles.map(p=>JSON.stringify(p.features))).size,
  segments:Object.fromEntries(segments),categories:[...categories], anonymousCategories:Object.fromEntries(anonymous)};
}

export function summarizeStudy({id,createdAt,parentId,input,result}:Study):StudySummary{
 return {id,createdAt,parentId,question:input.question,kind:input.kind,profiles:input.profiles.length,
  variants:input.variants.length,bookingContrast:hasBookingContrast(input),verdict:result.verdict,leaders:result.leaders,coverage:result.coverage};
}

export function exportSimulation(simulation:Simulation,load:(id:string)=>Promise<CustomerDecision[]|undefined>){
 const encoder=new TextEncoder();
 async function* chunks(){
  yield JSON.stringify({simulation,caveat:"Resultados sintéticos, sem previsão de conversão real. Insuficientes são um subconjunto de indecisos quando registrados."}).slice(0,-1)+',"decisions":[';
  let separator="";
  for(const scenario of simulation.scenarios){
   for(let start=0;start<simulation.processed;start+=250){
    const decisions=await load(simulation.id+":"+scenario.id+":"+start);
    if(!decisions || decisions.length!==Math.min(250,simulation.processed-start))throw Error("Lote incompleto. Refaça a exportação.");
    yield separator+JSON.stringify(decisions).slice(1,-1);
    separator=",";
   }
  }
  yield "]}";
 }
 const iter=chunks();
 return new ReadableStream<Uint8Array>({
  async pull(controller){
    const chunk=await iter.next();
    if(chunk.done)controller.close();else controller.enqueue(encoder.encode(chunk.value));
  },
  async cancel(){await iter.return(undefined);}
 });
}
