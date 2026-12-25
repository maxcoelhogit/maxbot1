import fs from "node:fs";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

const MAX_PDF = 1024 * 1024;
const PROTOCOL = /^MON-(?:20\d{2}|TESTE)-ATD-[0-9]{4,8}$/;
const PHONE = /^55[1-9]\d9\d{8}$/;
const ID = /^3EB0[0-9A-F]{18}$/;
const messageId = protocol => "3EB0" + createHash("sha256").update("moncoes-admin-receipt-v1:"+protocol).digest("hex").slice(0,18).toUpperCase();

// Only trust a single positive answer to a lookup of the full submitted phone.
// Never query a second number or construct a different destination for sending.
export function confirmedRecipient(phone, found) {
  if (!PHONE.test(phone) || !Array.isArray(found) || found.length !== 1 ||
      found[0]?.exists !== true) return null;
  const jid = found[0].jid;
  if (jid === phone + "@s.whatsapp.net") return {jid, match:"exact"};
  if (jid === phone.slice(0,4) + phone.slice(5) + "@s.whatsapp.net") {
    return {jid, match:"br_canonical"};
  }
  return null;
}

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
    app.get("/admin/receipt/status", authenticate, (_req,res)=>res.json({ok:true,version:1,revision:"1.7",ready:Boolean(getSocket())}));
    // Short-lived single approved action. No resident data or message in the source.
    app.post("/admin/receipt/reply",authenticate,json({limit:"6kb"}),async(req,res)=>{
      const {nonce,protocol,phone,text,check}=req.body||{};
      if(Date.now()>Date.parse("2026-12-25T17:00:00Z")) return fail(res,410,"expired");
      if(typeof check!=="boolean" || typeof protocol!=="string" || !PROTOCOL.test(protocol) ||
         typeof phone!=="string" || !PHONE.test(phone) || typeof text!=="string" ||
         typeof nonce!=="string" || !/^[0-9a-f]{32}$/.test(nonce)) return fail(res,400,"invalid");
      const digest=createHash("sha256").update([nonce,protocol,phone,text].join("\n")).digest("hex");
      if(digest!=="991dfedd198f663f2e6537443969383b00cec19512bf2a5cdd5778485e30f1e5")return fail(res,403,"not_approved");
      const id=messageId("reply:"+protocol), marker=file(id);
      if(busy)return fail(res,429,"busy");
      let reserved=false;
      busy=true;
      try {
        if(fs.existsSync(marker))return fail(res,409,"already_reserved");
        if(fs.readFileSync(file(messageId(protocol)),"utf8")!=="sent")return fail(res,412,"no_receipt");
        const socket=getSocket();
        if(!socket)return fail(res,503,"not_connected");
        const target=confirmedRecipient(phone,await socket.onWhatsApp(phone));
        if(!target||target.match!=="br_canonical")return fail(res,422,"unconfirmed");
        if(socket!==getSocket())return fail(res,503,"connection_changed");
        if(check)return res.json({ok:true,code:"confirmed"});
        try{fs.writeFileSync(marker,"reserved",{flag:"wx",mode:0o600});reserved=true;}
        catch(e){if(e.code==="EEXIST")return fail(res,409,"already_reserved");throw e;}
        const result=await socket.sendMessage(target.jid,{text},{messageId:id});
        if(result?.key?.id!==id)return fail(res,502,"delivery_uncertain");
        fs.writeFileSync(marker,"sent",{mode:0o600});
        return res.json({ok:true,code:"submitted",id});
      }catch{return fail(res,reserved?502:503,reserved?"delivery_uncertain":"unavailable");}
      finally{busy=false;}
    });
    // Authenticated preflight, no PDF, no reservation, no side effects on delivery.
    app.post("/admin/receipt/check", authenticate, json({limit:"1kb"}), async (req,res)=>{
      const {protocol,phone}=req.body || {};
      if(typeof protocol!=="string" || !PROTOCOL.test(protocol) ||
         typeof phone!=="string" || !PHONE.test(phone)) return fail(res,400,"invalid_input");
      if(busy) return fail(res,429,"busy");
      busy=true;
      try {
        if(fs.existsSync(file(messageId(protocol)))) return fail(res,409,"already_reserved");
        const socket=getSocket();
        if(!socket) return fail(res,503,"not_connected");
        const target=confirmedRecipient(phone,await socket.onWhatsApp(phone));
        if(!target) return fail(res,422,"number_not_confirmed_by_whatsapp");
        if(getSocket()!==socket) return fail(res,503,"connection_changed");
        return res.json({ok:true,code:"confirmed",match:target.match});
      } catch { return fail(res,503,"unavailable"); }
      finally { busy=false; }
    });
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
        const target=confirmedRecipient(phone,await socket.onWhatsApp(phone));
        if(!target) return fail(res,422,"number_not_confirmed_by_whatsapp");
        const {jid}=target;
        if(getSocket()!==socket) return fail(res,503,"connection_changed");
        fs.mkdirSync(directory,{recursive:true,mode:0o700});
        // Persist before sending; never retry an uncertain delivery. No phone or PDF stored.
        try {fs.writeFileSync(marker,"reserved",{flag:"wx",mode:0o600});reserved=true;}
        catch(err){if(err.code==="EEXIST")return fail(res,409,"already_reserved");throw err;}
        const result=await socket.sendMessage(jid,{document:pdf,mimetype:"application/pdf",fileName:protocol+".pdf",
          caption:"Edifício Monções • Administração\n\nSua manifestação foi recebida e registrada.\nRegistro: "+protocol+"\nO comprovante segue em anexo."},{messageId:id});
        if(result?.key?.id!==id) return fail(res,502,"delivery_uncertain");
        fs.writeFileSync(marker,"sent",{mode:0o600});
        return res.json({ok:true,code:"submitted",match:target.match});
      } catch {return fail(res,reserved?502:503,reserved?"delivery_uncertain":"unavailable");}
      finally {busy=false;}
    });
    app.use("/admin/receipt", (err,_req,res,_next)=>fail(res,err?.status===413?413:400,"invalid_body"));
  }
  return {install,isOwnEcho};
}
