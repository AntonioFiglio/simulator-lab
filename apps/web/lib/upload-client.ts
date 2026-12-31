// The multipart envelope needs headroom below the host's request limit.
export const MB = 1024 * 1024;
export const partSize = 2 * MB;
export const directSize = 4 * MB;
export const maxSize = { file: 10 * MB, audio: 8 * MB };
export type UploadField = keyof typeof maxSize;
export function checkSize(field: UploadField, size: number) {
  if (!size || size > maxSize[field])
    throw Error(field === "audio"
      ? "Envie áudio de até 8 MB."
      : "Envie um arquivo de até 10 MB.");
}

async function post<T>(path: string, body: FormData | object):Promise<T>{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),90000);
  try{
    const response=await fetch("/api/"+path,{
      method:"POST",
      signal:controller.signal,
      redirect:"error",
      ...(body instanceof FormData ? {body} : {
        body:JSON.stringify(body),
        headers:{"Content-Type":"application/json"}
      }),
    });
    if(response.status===413) throw Error("O servidor recusou o tamanho do envio.");
    const result=await response.json();
    if(!response.ok) throw Error(result.error??"Não foi possível enviar o arquivo.");
    return result;
  } catch (error){
    if(controller.signal.aborted) throw Error("Tempo de envio excedido. Tente novamente.");
    throw error;
  } finally { clearTimeout(timeout); }
}

export async function uploadFile<T>(field: UploadField,file:File,progress?:(sent:number,total:number)=>void):Promise<T>{
  checkSize(field,file.size);
  const path=field==="audio"?"offer/transcribe":"import/preview";
  if(file.size<=directSize){
    const form=new FormData();
    form.set(field,file);
    return post<T>(path,form);
  }
  // The random transfer key stays in memory. Neither filename nor key is
  // needed in the database while an upload is incomplete.
  const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
  const total=Math.ceil(file.size/partSize);
  try{
    for(let i=0;i<total;i++){
      progress?.(i+1,total);
      const part=new FormData();
      part.set("field",field);
      part.set("size",String(file.size));
      part.set("key",key);
      part.set("index",String(i));
      part.set("chunk",file.slice(i*partSize,(i+1)*partSize));
      await post("uploads/part",part);
    }
    progress?.(total+1,total);
    return await post<T>(path,{key,name:file.name,type:file.type,size:file.size});
  } catch(error){
    // An interrupted client can also rely on automatic expiry.
    void post("uploads/part",{abort:key}).catch(()=>{});
    throw error;
  }
}
