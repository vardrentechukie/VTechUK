export const documentFileTypes = ["application/pdf", "text/plain", "image/png", "image/jpeg"] as const;
export function validDocumentFile(bytes:Uint8Array,type:string):boolean {
  if(!bytes.length || bytes.length>10*1024*1024)return false;
  if(type==="application/pdf")return new TextDecoder().decode(bytes.slice(0,5))==="%PDF-";
  if(type==="image/png")return [137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value);
  if(type==="image/jpeg")return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  if(type==="text/plain"){
    if(bytes.includes(0))return false;
    try{new TextDecoder("utf-8",{fatal:true}).decode(bytes);return true;}catch{return false;}
  }
  return false;
}
