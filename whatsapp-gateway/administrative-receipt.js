import fs from "node:fs";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

const MAX_PDF = 1024 * 1024;
const PROTOCOL = /^MON-(?:20\d{2}|TESTE)-ATD-[0-9]{4,8}$/;
const PHONE = /^55[1-9]\d9\d{8}$/;
const ID = /^3EB0[0-9A-F]{18}$/;
const messageId = protocol => "3EB0" + createHash("sha256").update("moncoes-admin-receipt-v1:"+protocol).digest("hex").slice(0,18).toUpperCase();

export function createAdministrativeReceipt({ token = "", directory, getSocket }) {
  let busy = false;
  const enabled = token.length >= 32;
  const file = id => path.join(directory, id);
  const fail = (res,status,code) => res.status(status).json({ok:false,code});
  function authenticate(req,res,next) {
    if(!enabled) return fail(res,503,"disabled");
    const supplied=Buffer.from(String(req.get("x-mon-receipt-token") || ""));
    const secret=Buffer.from(token);
    if(supplied.length!==secret.length || !timingSafeEqual(supplied,secret)) return fail(res,401,"unauthorized");
    next();
  }
  function isOwnEcho(message) {
    const id=message?.key?.id;
    if(!message?.key?.fromMe || typeof id!=="string" || !ID.test(id)) return false;
    try { return fs.existsSync(file(id)); } catch { return false; }
  }
  function install(app, json) {
    app.get("/admin/receipt/status", authenticate, (_req,res)=>res.json({ok:true,version:1,ready:Boolean(getSocket())}));
    app.post("/admin/receipt", authenticate, json({limit:"1450kb"}), async (req,res)=>{
      const {protocol,phone,pdfBase64}=req.body || {};
      if(typeof protocol!=="string" || !PROTOCOL.test(protocol) || typeof phone!=="string" || !PHONE.test(phone) ||
         typeof pdfBase64!=="string" || pdfBase64.length>Math.ceil(MAX_PDF/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdfBase64)) return fail(res,400,"invalid_input");
      const pdf=Buffer.from(pdfBase64,"base64");
      if(pdf.length>MAX_PDF || pdf.length<5 || pdf.toString("ascii",0,5)!=="%PDF-" || pdf.toString("base64")!==pdfBase64) return fail(res,400,"invalid_pdf");
      const id=messageId(protocol), marker=file(id);
      if(busy) return fail(res,429,"busy");
      let reserved=false;
      busy=true;
      try {
        if(fs.existsSync(marker)) return fail(res,409,"already_reserved");
        const socket=getSocket();
        if(!socket) return fail(res,503,"not_connected");
        const jid=phone+"@s.whatsapp.net";
        const found=await socket.onWhatsApp(phone);
        if(!Array.isArray(found)||!found.some(x=>x.exists===true&&x.jid===jid)) return fail(res,422,"number_not_confirmed_by_whatsapp");
        if(getSocket()!==socket) return fail(res,503,"connection_changed");
        fs.mkdirSync(directory,{recursive:true,mode:0o700});
        // Persist before sending; never retry an uncertain delivery. No phone or PDF stored.
        try {fs.writeFileSync(marker,"reserved",{flag:"wx",mode:0o600});reserved=true;}
        catch(err){if(err.code==="EEXIST")return fail(res,409,"already_reserved");throw err;}
        const result=await socket.sendMessage(jid,{document:pdf,mimetype:"application/pdf",fileName:protocol+".pdf",
          caption:"Edifício Monções • Administração\n\nSua manifestação foi recebida e registrada.\nRegistro: "+protocol+"\nO comprovante segue em anexo."},{messageId:id});
        if(result?.key?.id!==id) return fail(res,502,"delivery_uncertain");
        fs.writeFileSync(marker,"sent",{mode:0o600});
        return res.json({ok:true,code:"submitted"});
      } catch {return fail(res,reserved?502:503,reserved?"delivery_uncertain":"unavailable");}
      finally {busy=false;}
    });
    app.use("/admin/receipt", (err,_req,res,_next)=>fail(res,err?.status===413?413:400,"invalid_body"));
  }
  return {install,isOwnEcho};
}
