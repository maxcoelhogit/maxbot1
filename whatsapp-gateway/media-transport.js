import { MAX_MEDIA_BYTES, MAX_CAPTION_CHARS, resolveFormat, validateBytes, MediaError } from './media-format.js';
export function describeMedia(message) {
 let c=message?.message,depth=0;
 while(c&&depth++<12){
  if(c.viewOnceMessage||c.viewOnceMessageV2||c.viewOnceMessageV2Extension)return {blocked:'view_once'};
  if(c.ephemeralMessage?.message){c=c.ephemeralMessage.message;continue;}
  if(c.documentWithCaptionMessage?.message){c=c.documentWithCaptionMessage.message;continue;}
  break;
 }
 if(!c||depth>12)return null;
 for(const key of ['imageMessage','audioMessage','documentMessage','videoMessage','stickerMessage']){
  const node=c[key];if(!node)continue;
  if(node.viewOnce)return {blocked:'view_once'};
  if(key==='videoMessage'||key==='stickerMessage')return {blocked:'unsupported_format'};
  try{
   const defaultMime=key==='imageMessage'?'image/jpeg':key==='audioMessage'?'audio/ogg':'';
   const format=resolveFormat(node.fileName,node.mimetype||defaultMime);
   if(key==='imageMessage'&&format.kind!=='image'||key==='audioMessage'&&format.kind!=='audio')return {blocked:'mime_mismatch'};
   const declared=Number(node.fileLength?.toString?.()||0);
   if(!Number.isFinite(declared)||declared<0)return {blocked:'invalid_file'};
   if(declared>MAX_MEDIA_BYTES)return {blocked:'file_too_large'};
   return {format,declared,caption:typeof node.caption==='string'?node.caption.trim():''};
  }catch(error){return {blocked:error.code||'unsupported_format'};}
 }
 return null;
}
export function createMediaProcessor({download,fetcher=fetch,apiUrl,token,maxConcurrent=2,downloadTimeoutMs=25_000,requestTimeoutMs=175_000}){
 let active=0;
 return async function processMedia(message,descriptor,{mensagem,thread_id},canContinue=()=>true){
  if(descriptor.blocked)throw new MediaError(descriptor.blocked);
  if(!token||token.length<32||!apiUrl)throw new MediaError('media_unconfigured',503);
  if(!canContinue())throw new MediaError('human_paused',409);
  if(active>=maxConcurrent)throw new MediaError('busy',429);
  active++;
  let stream,timer,expired=false;
  try{
   // Download from Baileys only; never follow arbitrary URLs supplied in captions/files.
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;stream?.destroy?.();reject(new MediaError('download_timeout',504));},downloadTimeoutMs);});
   const read=async()=>{
    stream=await download(message);
    if(expired){stream?.destroy?.();throw new MediaError('download_timeout',504);}
    const chunks=[];let size=0;
    for await(const chunk of stream){
     const b=Buffer.from(chunk);size+=b.length;
     if(size>MAX_MEDIA_BYTES){stream?.destroy?.();throw new MediaError('file_too_large',413);}
     chunks.push(b);
    }
    if(!size)throw new MediaError('empty_file');
    return Buffer.concat(chunks,size);
   };
   const bytes=await Promise.race([read(),timeout]);
   clearTimeout(timer);
   validateBytes(bytes,descriptor.format);
   if(!canContinue())throw new MediaError('human_paused',409);
   let result;
   try{
    result=await fetcher(apiUrl,{method:'POST',headers:{'Content-Type':'application/json','x-maxbot-media-token':token},body:JSON.stringify({mensagem:String(mensagem||'').slice(0,MAX_CAPTION_CHARS),thread_id:thread_id||null,attachment:{filename:descriptor.format.filename,mime:descriptor.format.mime,data:bytes.toString('base64')}}),signal:AbortSignal.timeout(requestTimeoutMs)});
   }catch{throw new MediaError('provider_unavailable',502);}
   let data;try{data=await result.json();}catch{throw new MediaError('provider_unavailable',502);}
   if(!result.ok)throw new MediaError(typeof data?.code==='string'?data.code:'provider_rejected',result.status);
   if(typeof data.resposta!=='string'||!data.resposta.trim()||typeof data.thread_id!=='string')throw new MediaError('provider_unavailable',502);
   return data;
  }finally{clearTimeout(timer);active--;}
 };
}
// Incoming messages are serialized per chat; human outgoing messages bypass this queue.
export function createChatQueue(){
 const pending=new Map();
 return function enqueue(chatId,task){
  const previous=pending.get(chatId)||Promise.resolve();
  const job=previous.catch(()=>{}).then(task);
  const tail=job.catch(()=>{});
  pending.set(chatId,tail);
  return job.finally(()=>{if(pending.get(chatId)===tail)pending.delete(chatId);});
 };
}
