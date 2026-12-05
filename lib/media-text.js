import { MediaError } from '../whatsapp-gateway/media-format.js';

export const MAX_NATIVE_TEXT_CHARS=60_000;
const textual=new Set(['txt','csv','tsv','rtf']);
const hiddenDestinations=new Set(['fonttbl','colortbl','stylesheet','info','pict','object','objdata','datastore','themedata','colorschememapping','generator','xmlnstbl','listtable','listoverridetable','rsidtbl','fldinst','filetbl','latentstyles','nonshppict','shppict','private','annotation','atnauthor','atnid']);
const specialWords={par:'\n',line:'\n',tab:'\t',emdash:'—',endash:'–',bullet:'•',lquote:'‘',rquote:'’',ldblquote:'“',rdblquote:'”',enspace:' ',emspace:' ',qmspace:' '};
function decoderFor(n){
 try{return new TextDecoder(n===65001?'utf-8':'windows-'+n);}
 catch{return new TextDecoder('windows-1252');}
}

// Bounded textual RTF extraction, not an RTF renderer. No objects, images,
// linked fields, macros, network or embedded binary are opened or executed.
export function extractRtfText(bytes,limit=MAX_NATIVE_TEXT_CHARS){
 const input=bytes.toString('latin1');
 if(!input.startsWith('{\\rtf'))throw new MediaError('invalid_file',415);
 const stack=[];let state={skip:false,hidden:false,uc:1,cp:1252},fallback=0,output='',truncated=false,ignored=false;
 let decoder=decoderFor(1252);
 const emit=(s,unicode=false)=>{
  if(!unicode&&fallback>0){fallback--;return;}
  if(state.skip||state.hidden)return;
  if(output.length+s.length>limit){output+=s.slice(0,Math.max(0,limit-output.length));truncated=true;}
  else output+=s;
 };
 for(let i=0;i<input.length&&!truncated;){
  const ch=input[i++];
  if(ch==='{'){
   if(stack.length>=128)throw new MediaError('invalid_file',415);
   stack.push({...state});continue;
  }
  if(ch==='}'){
   if(!stack.length)throw new MediaError('invalid_file',415);
   state=stack.pop();decoder=decoderFor(state.cp);fallback=0;continue;
  }
  if(ch==='\r'||ch==='\n')continue;
  if(ch!=='\\'){
   if(!stack.length){if(!/\s/.test(ch))throw new MediaError('invalid_file',415);continue;}
   const n=ch.charCodeAt(0);
   if(n>=32)emit(n>=128?decoder.decode(Uint8Array.of(n)):ch);
   continue;
  }
  if(i>=input.length)throw new MediaError('invalid_file',415);
  const sym=input[i++];
  if(sym==="'" ){
   const h=input.slice(i,i+2);
   if(!/^[0-9a-f]{2}$/i.test(h))throw new MediaError('invalid_file',415);
   i+=2;emit(decoder.decode(Uint8Array.of(parseInt(h,16))));continue;
  }
  if(sym==='*'){state.skip=true;ignored=true;continue;}
  if(sym==='\\'||sym==='{'||sym==='}'){emit(sym);continue;}
  if(sym==='~'){emit(' ');continue;}
  if(sym==='_'){emit('‑');continue;}
  if(sym==='-'){if(fallback>0)fallback--;continue;}
  if(!/[a-z]/i.test(sym))continue;
  const start=i-1;
  while(i<input.length&&/[a-z]/i.test(input[i]))i++;
  const word=input.slice(start,i).toLowerCase();
  let sign=1;
  if(input[i]==='-'&&/[0-9]/.test(input[i+1]||'')){sign=-1;i++;}
  const numStart=i;
  while(i<input.length&&/[0-9]/.test(input[i]))i++;
  const n=i>numStart?sign*Number(input.slice(numStart,i)):null;
  if(input[i]===' ')i++;
  if(word==='bin'){
   if(!Number.isSafeInteger(n)||n<0||i+n>input.length)throw new MediaError('invalid_file',415);
   i+=n;ignored=true;continue;
  }
  if(hiddenDestinations.has(word)){state.skip=true;ignored=true;continue;}
  if(state.skip)continue;
  if(word==='uc'){if(Number.isInteger(n)&&n>=0&&n<=16)state.uc=n;continue;}
  if(word==='ansicpg'){if(Number.isInteger(n)&&n>0){state.cp=n;decoder=decoderFor(n);}continue;}
  if(word==='v'){state.hidden=n!==0;continue;}
  if(word==='u'&&Number.isInteger(n)){
   emit(String.fromCharCode(n&65535),true);fallback=state.uc;continue;
  }
  if(Object.hasOwn(specialWords,word))emit(specialWords[word]);
 }
 if(!truncated&&stack.length)throw new MediaError('invalid_file',415);
 const clean=output.replace(/\u0000/g,'').trim();
 if(!clean)throw new MediaError('unreadable',422);
 return {text:clean,truncated,ignored};
}

export function readNativeText(file){
 if(!textual.has(file.ext))return null;
 if(file.ext==='rtf'){
  const result=extractRtfText(file.bytes);
  return {...result,limitations:['RTF: somente conteúdo textual visível; imagens, objetos e campos incorporados não são analisados.']};
 }
 let source;
 try{source=new TextDecoder('utf-8',{fatal:true}).decode(file.bytes);}
 catch{throw new MediaError('invalid_file',415);}
 const truncated=source.length>MAX_NATIVE_TEXT_CHARS;
 const text=source.slice(0,MAX_NATIVE_TEXT_CHARS).trim();
 if(!text)throw new MediaError('unreadable',422);
 return {text,truncated,limitations:[]};
}
