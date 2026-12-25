import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import {createAdministrativeReceipt} from "./administrative-receipt.js";

test("isolated admin route, exact PDF, persistent idempotency and fromMe echo",async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mon-receipt-"));
 const token="x".repeat(48),phone="5512999990000",protocol="MON-TESTE-ATD-1234";
 const bytes=Buffer.from("%PDF-1.4\nfake test");
 let calls=0,id,ready=true,failSend=false;
 const sock={onWhatsApp:async p=>[{exists:true,jid:p+"@s.whatsapp.net"}],sendMessage:async(jid,payload,options)=>{
  calls++;id=options.messageId;
  assert.equal(jid,phone+"@s.whatsapp.net");assert.deepEqual(payload.document,bytes);assert.equal(payload.fileName,protocol+".pdf");
  assert.equal(service.isOwnEcho({key:{fromMe:true,id}}),true);
  assert.equal(service.isOwnEcho({key:{fromMe:false,id}}),false);
  if(failSend)throw Error("mock");
  return {key:{id}};
 }};
 const make=()=>createAdministrativeReceipt({token,directory:dir,getSocket:()=>ready?sock:null});
 const service=make(),app=express();service.install(app,express.json);
 app.use(express.json());app.post("/old",(req,res)=>res.json(req.body));
 const server=app.listen(0,"127.0.0.1");
 await new Promise(resolve=>server.once("listening",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 const post=(body,secret=token)=>fetch(url+"/admin/receipt",{method:"POST",headers:{"Content-Type":"application/json","x-mon-receipt-token":secret},body:JSON.stringify(body)});
 const body={protocol,phone,pdfBase64:bytes.toString("base64")};
 try{
  assert.equal((await post(body,"bad")).status,401);
  assert.equal((await post({...body,phone:"123"})).status,400);
  assert.equal((await post({...body,pdfBase64:"AAAA"})).status,400);
  ready=false;assert.equal((await post(body)).status,503);ready=true;
  assert.equal((await post(body)).status,200);
  assert.equal((await post(body)).status,409);
  assert.equal(calls,1);
  assert.equal(make().isOwnEcho({key:{fromMe:true,id}}),true);
  assert.equal(service.isOwnEcho({key:{fromMe:true,id:"3EB0000000000000000000"}}),false);
  failSend=true;assert.equal((await post({...body,protocol:"MON-TESTE-ATD-1235"})).status,502);
  assert.equal((await post({...body,protocol:"MON-TESTE-ATD-1235"})).status,409);
  assert.equal(calls,2);
  assert.equal((await fetch(url+"/admin/receipt/status",{headers:{"x-mon-receipt-token":token}})).status,200);
  assert.deepEqual(await (await fetch(url+"/old",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"old":true}'})).json(),{old:true});
 }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});

test("Brazilian canonical response, rejection of ambiguous results and preflight without delivery",async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mon-receipt-check-"));
 const token="x".repeat(48),phone="5592999990000",protocol="MON-TESTE-ATD-9999";
 const jid="559299990000@s.whatsapp.net", good={exists:true,jid};
 let calls=0, answers=[];
 const sock={onWhatsApp:async p=>{assert.equal(p,phone);return answers;},
   sendMessage:async (to,payload,{messageId})=>{calls++;assert.equal(to,jid);return {key:{id:messageId}};}};
 const service=createAdministrativeReceipt({token,directory:dir,getSocket:()=>sock});
 const app=express();service.install(app,express.json);
 const server=app.listen(0,"127.0.0.1");
 await new Promise(resolve=>server.once("listening",resolve));
 const url="http://127.0.0.1:"+server.address().port+"/admin/receipt";
 const post=(suffix,secret=token)=>fetch(url+suffix,{method:"POST",headers:{"Content-Type":"application/json","x-mon-receipt-token":secret},
   body:JSON.stringify({protocol,phone,...(suffix?{}:{pdfBase64:Buffer.from("%PDF-1.4").toString("base64")})})});
 try{
   assert.equal((await post("/check","bad")).status,401);
   for(const result of [null,[],[{...good,exists:false}],[{...good,jid:"551299990000@s.whatsapp.net"}],
     [{...good,jid:"559299990000@lid"}],[{...good,jid:"559299990001@s.whatsapp.net"}],[good,{exists:true,jid:phone+"@s.whatsapp.net"}]]){
     answers=result;
     assert.equal((await post("/check")).status,422);
     assert.equal((await post("")).status,422);
   }
   answers=[good];
   assert.equal((await (await post("/check")).json()).match,"br_canonical");
   assert.equal(calls,0);
   assert.deepEqual(fs.readdirSync(dir),[]);
   assert.equal((await post("")).status,200);
   assert.equal((await post("/check")).status,409);
   assert.equal((await post("")).status,409);
   assert.equal(calls,1);
 } finally {await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});
