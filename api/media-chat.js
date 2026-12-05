import { timingSafeEqual } from 'node:crypto';
import { decodeAttachment, MAX_CAPTION_CHARS, MediaError } from '../whatsapp-gateway/media-format.js';
import { interpretAttachment } from '../lib/media-insight.js';
import { handleChat } from './chat.js';
let active=0;
const MAX_ACTIVE=3;
function authorized(req) {
 const expected=process.env.MAXBOT_MEDIA_TOKEN, provided=req.headers?.['x-maxbot-media-token'];
 if(typeof expected!=='string'||expected.length<32||typeof provided!=='string')return false;
 const a=Buffer.from(expected),b=Buffer.from(provided);
 return a.length===b.length&&timingSafeEqual(a,b);
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({erro:'Método não permitido'});
 if(!process.env.MAXBOT_MEDIA_TOKEN||process.env.MAXBOT_MEDIA_TOKEN.length<32)return res.status(503).json({erro:'Processamento de mídias indisponível',code:'media_unconfigured'});
 if(!authorized(req))return res.status(401).json({erro:'Não autorizado',code:'unauthorized'});
 if(active>=MAX_ACTIVE)return res.status(429).json({erro:'Processamento ocupado',code:'busy'});
 active++;
 try{
  const {mensagem='',thread_id=null,attachment}=req.body||{};
  if(typeof mensagem!=='string'||mensagem.length>MAX_CAPTION_CHARS||!(thread_id===null||typeof thread_id==='string'&&/^resp_[A-Za-z0-9_-]{1,200}$/.test(thread_id)))throw new MediaError('invalid_request');
  const file=decodeAttachment(attachment);
  const observation=await interpretAttachment(file,{key:process.env.OPENAI_API_KEY,caption:mensagem});
  res.setHeader('X-MaxBot-Media','4.0-20261205');
  // Do not include filename, raw bytes or analysis response ID in conversational state.
  return await handleChat(req,res,observation);
 }catch(error){
  const code=error instanceof MediaError?error.code:'media_failure';
  const status=error instanceof MediaError?error.status:500;
  // Only machine-readable errors: no upstream bodies, bytes, user details or secrets.
  console.warn('MaxBot media status',code);
  return res.status(status).json({erro:'Não foi possível interpretar o anexo.',code});
 }finally{active--;}
}
