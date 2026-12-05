// Pure validation shared by gateway and API. No file execution, URL fetching or disk storage.
export const MAX_MEDIA_BYTES = 3_000_000;
export const MAX_CAPTION_CHARS = 12_000;
export const MAX_OBSERVATION_CHARS = 12_000;
const formats = Object.freeze({
 jpg:['image/jpeg','image'], jpeg:['image/jpeg','image'], png:['image/png','image'], webp:['image/webp','image'],
 ogg:['audio/ogg','audio'], opus:['audio/ogg','audio'], mp3:['audio/mpeg','audio'], wav:['audio/wav','audio'],
 m4a:['audio/mp4','audio'], flac:['audio/flac','audio'], webm:['audio/webm','audio'],
 pdf:['application/pdf','document'],
 docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document','document'],
 xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','document'],
 pptx:['application/vnd.openxmlformats-officedocument.presentationml.presentation','document'],
 odt:['application/vnd.oasis.opendocument.text','document'],
 doc:['application/msword','document'], xls:['application/vnd.ms-excel','document'], ppt:['application/vnd.ms-powerpoint','document'],
 rtf:['application/rtf','document'], txt:['text/plain','document'], csv:['text/csv','document'], tsv:['text/tsv','document']
});
const aliases = {'image/jpg':'image/jpeg','audio/x-wav':'audio/wav','audio/wave':'audio/wav','audio/x-m4a':'audio/mp4','audio/m4a':'audio/mp4','audio/mp3':'audio/mpeg','audio/opus':'audio/ogg','application/ogg':'audio/ogg','text/rtf':'application/rtf','application/csv':'text/csv','text/tab-separated-values':'text/tsv'};
export class MediaError extends Error {
 constructor(code,status=400) { super(code); this.code=code; this.status=status; }
}
export function normalizeMime(value) {
 const raw=String(value||'').split(';')[0].trim().toLowerCase();
 return aliases[raw]||raw;
}
export function safeFilename(value) {
 return String(value||'').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').slice(-160);
}
export function resolveFormat(filename,mime) {
 const name=safeFilename(filename), ext=name.includes('.')?name.split('.').pop().toLowerCase():'';
 const m=normalizeMime(mime), fromExt=formats[ext];
 if(ext&&!fromExt) throw new MediaError('unsupported_format',415);
 let chosen=fromExt, suffix=ext;
 if(!chosen) {
  suffix=Object.keys(formats).find(k=>formats[k][0]===m);
  chosen=formats[suffix];
 }
 if(!chosen) throw new MediaError('unsupported_format',415);
 if(m&&m!=='application/octet-stream'&&m!=='binary/octet-stream'&&m!==chosen[0]) throw new MediaError('mime_mismatch',415);
 return {kind:chosen[1],mime:chosen[0],ext:suffix,filename:name&&ext?name:'anexo.'+suffix};
}
const has=(b,hex,at=0)=>b.subarray(at,at+hex.length/2).equals(Buffer.from(hex,'hex'));
const str=(b,at,n)=>b.subarray(at,at+n).toString('ascii');
// Check the ZIP central directory before forwarding Office/ODT bytes, without extracting files.
function validateZip(b,ext) {
 const e=b.lastIndexOf(Buffer.from('504b0506','hex'));
 if(e<0||e+22>b.length||b.readUInt16LE(e+4)!==0||b.readUInt16LE(e+6)!==0||e+22+b.readUInt16LE(e+20)!==b.length) return false;
 const count=b.readUInt16LE(e+10),size=b.readUInt32LE(e+12),offset=b.readUInt32LE(e+16);
 if(!count||count>1500||b.readUInt16LE(e+8)!==count||offset+size!==e) return false;
 let p=offset,total=0; const names=new Set();
 for(let i=0;i<count;i++){
  if(p+46>e||!has(b,'504b0102',p))return false;
  const flags=b.readUInt16LE(p+8),method=b.readUInt16LE(p+10),compressed=b.readUInt32LE(p+20),uncompressed=b.readUInt32LE(p+24);
  const nl=b.readUInt16LE(p+28),xl=b.readUInt16LE(p+30),cl=b.readUInt16LE(p+32),local=b.readUInt32LE(p+42);
  if((flags&1)||![0,8].includes(method)||!nl||p+46+nl+xl+cl>e||local+30>offset||!has(b,'504b0304',local))return false;
  const name=b.subarray(p+46,p+46+nl).toString('utf8');
  if(name.includes('\\')||name.startsWith('/')||name.split('/').includes('..')||/vbaProject\.bin|(^|\/)macros?\/|\.exe$|\.dll$/i.test(name)||names.has(name))return false;
  const lnl=b.readUInt16LE(local+26),lxl=b.readUInt16LE(local+28),start=local+30+lnl+lxl;
  if(start+compressed>offset||b.subarray(local+30,local+30+lnl).toString('utf8')!==name)return false;
  total+=uncompressed;if(total>40_000_000||uncompressed>20_000_000)return false;
  names.add(name);p+=46+nl+xl+cl;
 }
 const required={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml',odt:'content.xml'};
 return p===e&&names.has(required[ext])&&(ext==='odt'?names.has('mimetype'):names.has('[Content_Types].xml'));
}
export function validateBytes(b,format) {
 if(!Buffer.isBuffer(b)||!b.length)throw new MediaError('empty_file');
 if(b.length>MAX_MEDIA_BYTES)throw new MediaError('file_too_large',413);
 let valid=false;
 const ext=format.ext;
 if(['jpg','jpeg'].includes(ext))valid=has(b,'ffd8ff')&&b.length>12;
 else if(ext==='png')valid=has(b,'89504e470d0a1a0a')&&b.length>24;
 else if(ext==='webp')valid=str(b,0,4)==='RIFF'&&str(b,8,4)==='WEBP'&&!b.includes(Buffer.from('ANIM'));
 else if(ext==='pdf')valid=str(b,0,5)==='%PDF-'&&b.subarray(-2048).includes(Buffer.from('%%EOF'));
 else if(['docx','xlsx','pptx','odt'].includes(ext))valid=validateZip(b,ext);
 else if(['doc','xls','ppt'].includes(ext))valid=has(b,'d0cf11e0a1b11ae1')&&b.length>=512;
 else if(['ogg','opus'].includes(ext))valid=str(b,0,4)==='OggS';
 else if(ext==='mp3')valid=str(b,0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224);
 else if(ext==='wav')valid=str(b,0,4)==='RIFF'&&str(b,8,4)==='WAVE';
 else if(ext==='m4a')valid=str(b,4,4)==='ftyp';
 else if(ext==='flac')valid=str(b,0,4)==='fLaC';
 else if(ext==='webm')valid=has(b,'1a45dfa3');
 else if(ext==='rtf')valid=str(b,0,5)==='{\\rtf';
 else if(['txt','csv','tsv'].includes(ext)){
  try {const t=new TextDecoder('utf-8',{fatal:true}).decode(b);valid=!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(t);} catch{}
 }
 if(!valid)throw new MediaError('invalid_file',415);
 return b;
}
export function decodeAttachment(input) {
 if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.data!=='string')throw new MediaError('missing_attachment');
 if(input.data.length>Math.ceil(MAX_MEDIA_BYTES/3)*4)throw new MediaError('file_too_large',413);
 if(!input.data.length||input.data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.data))throw new MediaError('invalid_base64');
 const bytes=Buffer.from(input.data,'base64');
 if(bytes.toString('base64')!==input.data)throw new MediaError('invalid_base64');
 const format=resolveFormat(input.filename,input.mime);
 validateBytes(bytes,format);
 return {...format,bytes};
}
export function mediaFailureMessage(code) {
 if(code==='view_once')return 'Não consigo analisar mídias de visualização única. Se quiser, envie como arquivo comum, respeitando a privacidade de todos.';
 if(code==='file_too_large')return 'O arquivo excede o limite de 3 MB para análise. Pode enviar uma versão menor, dividida em partes ou descrever o conteúdo?';
 if(code==='unsupported_format'||code==='mime_mismatch'||code==='invalid_file'||code==='empty_file')return 'Não consegui abrir esse formato de arquivo. Pode enviar em PDF, JPG, PNG, Word, Excel, PowerPoint, texto ou áudio compatível?';
 if(code==='busy')return 'O processamento de arquivos está ocupado neste momento. Pode tentar novamente ou enviar a informação por texto?';
 if(code==='unreadable')return 'Não consegui interpretar o conteúdo com segurança. Pode reenviar uma versão mais nítida ou descrever o que precisa?';
 return 'Não consegui analisar o arquivo agora. Pode reenviar ou descrever a informação por texto?';
}
