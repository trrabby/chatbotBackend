// V5.5 suite: Facebook truth/control, fail-closed admin, WebCraft contract. Mock Graph + in-memory DB.
import assert from "node:assert";
import http from "node:http";
import crypto from "node:crypto";
const graphCalls = []; let privateOk = true;
const graph = http.createServer((req, res) => { let b=""; req.on("data",c=>b+=c); req.on("end",()=>{ graphCalls.push({url:req.url, body:JSON.parse(b||"{}")});
  const fail = req.url.includes("private_replies") && !privateOk;
  res.writeHead(fail?400:200,{"content-type":"application/json"}); res.end(JSON.stringify(fail?{error:{message:"no"}}:{id:"ok"})); }); });
await new Promise(r=>graph.listen(0,"127.0.0.1",r));
const gport = graph.address().port;
Object.assign(process.env, { SHOP_API_BASE_URL:"http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS:"0",
  CHATBOT_CLIENT_KEY:"client-v55-1", LICENSE_MODE:"enforce", WEBCRAFT_LICENSE_KEY:"shared-key", WEBCRAFT_AUTO_PROVISION:"true", // legacy auto-create; locked default is Owner-Portal create first
  FB_PAGE_ID:"111", FB_PAGE_ACCESS_TOKEN:"tok", FB_APP_SECRET:"appsecret", FB_WEBHOOK_VERIFY_TOKEN:"verifytok",
  FB_GRAPH_BASE_URL:`http://127.0.0.1:${gport}`, FB_AUTO_REPLY_ENABLED:"true", CHATBOT_FB_ENABLED:"true", CHATBOT_SHOW:"true" });
delete process.env.CHATBOT_ADMIN_KEY; delete process.env.DATABASE_URL; delete process.env.CHATBOT_ALLOW_INSECURE_ADMIN;
const eff = await import("../dist/app/modules/License/license.effective.js");
const fb = await import("../dist/app/modules/Facebook/facebook.js");
const fbsvc = await import("../dist/app/modules/Facebook/facebook.service.js");
const catalog = await import("../dist/app/modules/Developer/dev.catalog.js");
const storage = await import("../dist/app/modules/ImageSearch/storage.js");
const { prisma } = await import("../dist/shared/prisma.js");
const store = new Map(); let seq=1;
const find=w=>w.id?[...store.values()].find(r=>r.id===w.id)??null:store.get(w.clientKey)??null;
prisma.clientConfig={ findMany:async()=>[...store.values()], findUnique:async({where})=>find(where), count:async()=>store.size,
 create:async({data})=>{const row={id:"id"+seq++,createdAt:new Date(),shopName:null,shopApiBaseUrl:null,validUntil:null,features:{},config:{},licenseStatus:"TRIAL",...data};store.set(row.clientKey,row);return row;},
 update:async({where,data})=>{const row=find(where);Object.assign(row,data);store.set(row.clientKey,row);return row;},
 delete:async({where})=>{const row=find(where);store.delete(row.clientKey);return row;} };
prisma.chatMessage={count:async()=>0}; prisma.chatSession={groupBy:async()=>[],findMany:async()=>[]};
prisma.$queryRaw=async()=>[{ok:1}]; prisma.lead={findMany:async()=>[]};
const appMod=await import("../dist/app.js"); const app=appMod.default?.default || appMod.default;
const srv=app.listen(0,"127.0.0.1"); await new Promise(r=>srv.on("listening",r));
const BASE=`http://127.0.0.1:${srv.address().port}`;
const req=async(method,path,body,headers={})=>{const r=await fetch(BASE+path,{method,headers:{"content-type":"application/json",...headers},body:body===undefined?undefined:typeof body==="string"?body:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}return{status:r.status,j};};
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};

// pure: policy reserved out of features
const parsed=eff.parseSyncBody({clientKey:"client-v55-1",status:"ACTIVE",chatbot:true,chatbotMonthlyMessages:100,maintenanceMode:true,lockBehaviour:"READ_ONLY",provisional:true,unknownKey:"x"});
ok(parsed.features.maintenanceMode===undefined && parsed.policy.maintenanceMode===true,"policy reserved");
ok(parsed.features.unknownKey==="x","unknown tolerated");
ok(eff.resolveEffective({licenseStatus:"PAST_DUE",validUntil:new Date(Date.now()-864e5).toISOString(),features:{chatbot:true},config:{}}).mode==="LICENSED","past due licensed");
const prov=eff.resolveEffective({licenseStatus:"ACTIVE",validUntil:new Date(Date.now()+864e5).toISOString(),features:{chatbot:true},config:{license:{policy:{provisional:true}}}});
ok(prov.policy.provisional===true && prov.mode==="LICENSED","provisional");
const imp=catalog.webcraftImportJson();
ok(imp.find(x=>x.key==="chatbotMonthlyMessages")?.valueType==="INT","cap INT in catalog");
ok(!imp.some(x=>x.key==="maintenanceMode"),"policy not in import json");
ok(!/sent you/.test(fb.commentReplyFor("product_search","en",false)),"public reply truthful when private not sent");
ok(/sent you/.test(fb.commentReplyFor("product_search","en",true)),"public reply claims only when sent");
ok(fbsvc.claimEvent("comment:x1")===true && fbsvc.claimEvent("comment:x1")===false,"dedupe");
ok(storage.detectImageMime(Buffer.from([0xff,0xd8,0xff,0]))==="image/jpeg","magic jpeg");
ok(storage.detectImageMime(Buffer.from("not image"))===null,"magic reject");
const att=fb.parseWebhookEvents({entry:[{id:"111",messaging:[{sender:{id:"9"},message:{mid:"m1",attachments:[{type:"image",payload:{url:"http://x/y.jpg"}}]}}]}]});
ok(att.messages[0].attachments[0].type==="image","attachment parsed");

// admin fail closed (no CHATBOT_ADMIN_KEY)
let r=await req("GET","/api/admin/exports/leads?clientKey=client-v55-1");
ok(r.status===503,"admin fail closed 503, got "+r.status);
// health
r=await req("GET","/api/health"); ok(r.status===200 && r.j.database==="ok","health db ok");
// sync locked FULL_LOCK + policy
r=await req("POST","/api/internal/license-sync",{clientKey:"client-v55-1",status:"SUSPENDED",planType:"SUBSCRIPTION",tier:"PRO",chatbot:true,chatbotMessenger:true,showLicenseNoticeOnFrontend:true,noticeLanguage:"en",renewalUrl:"https://example.com/renew"},{authorization:"Bearer shared-key"});
ok(r.status===200 && r.j.synced===true,"sync ok");
r=await req("GET","/api/license/public-config?clientKey=client-v55-1");
ok(r.j.data.licenceState.locked===true && r.j.data.licenceState.lockBehaviour==="FULL_LOCK","locked state");
ok(/Please contact website service provider WebCraft/.test(r.j.data.licenceState.notice.message),"contact copy");
ok(r.j.data.licenceState.notice.renewalUrl==="https://example.com/renew","renewal url");
// drift
r=await req("GET","/api/internal/license-status",undefined,{authorization:"Bearer shared-key","x-chatbot-client-key":"client-v55-1"});
ok(r.status===200 && r.j.status==="SUSPENDED" && r.j.chatbot===true,"drift flat");
// wrong key clean 401
r=await req("POST","/api/internal/license-sync",{clientKey:"client-v55-1",status:"ACTIVE"},{authorization:"Bearer wrong"});
ok(r.status===401,"wrong key 401");
// export locked blocked even with insecure-dev off -> admin 503 first; enable flag dynamically not possible (env read live)
process.env.CHATBOT_ALLOW_INSECURE_ADMIN="true";
r=await req("GET","/api/admin/exports/leads?clientKey=client-v55-1");
ok(r.status===403,"export locked blocked "+r.status);
r=await req("POST","/api/internal/license-sync",{clientKey:"client-v55-1",status:"SUSPENDED",chatbot:true,allowDataExportWhenLocked:true},{authorization:"Bearer shared-key"});
r=await req("GET","/api/admin/exports/leads?clientKey=client-v55-1&format=json");
ok(r.status===200,"export allowed when policy allows "+r.status);
delete process.env.CHATBOT_ALLOW_INSECURE_ADMIN;
// activate for FB
r=await req("POST","/api/internal/license-sync",{clientKey:"client-v55-1",status:"ACTIVE",chatbot:true,chatbotMessenger:true,chatbotMonthlyMessages:100},{authorization:"Bearer shared-key"});
ok(r.status===200,"activate");
// FB comment webhook signed, private first, duplicate deduped
const payload=JSON.stringify({object:"page",entry:[{id:"111",changes:[{field:"feed",value:{item:"comment",verb:"add",comment_id:"c100",post_id:"p1",from:{id:"222",name:"A"},message:"price?"}}]}]});
const sig="sha256="+crypto.createHmac("sha256","appsecret").update(payload).digest("hex");
graphCalls.length=0;
r=await req("POST","/api/facebook/webhook",payload,{"x-hub-signature-256":sig});
await new Promise(r2=>setTimeout(r2,300));
ok(graphCalls.some(c=>c.url.includes("private_replies")),"private reply sent");
ok(graphCalls.findIndex(c=>c.url.includes("private_replies"))<graphCalls.findIndex(c=>c.url.includes("/comments")),"private before public");
const before=graphCalls.length;
r=await req("POST","/api/facebook/webhook",payload,{"x-hub-signature-256":sig});
await new Promise(r2=>setTimeout(r2,300));
ok(graphCalls.length===before,"duplicate webhook deduped");
// private fails -> public truthful
privateOk=false; graphCalls.length=0;
const payload2=JSON.stringify({object:"page",entry:[{id:"111",changes:[{field:"feed",value:{item:"comment",verb:"add",comment_id:"c101",from:{id:"223"},message:"price?"}}]}]});
const sig2="sha256="+crypto.createHmac("sha256","appsecret").update(payload2).digest("hex");
r=await req("POST","/api/facebook/webhook",payload2,{"x-hub-signature-256":sig2});
await new Promise(r2=>setTimeout(r2,300));
const pub=graphCalls.find(c=>c.url.includes("/comments"));
ok(pub && !/sent you/.test(pub.body.message),"public truthful on private failure: "+pub?.body.message);
// forged signature skipped
graphCalls.length=0;
r=await req("POST","/api/facebook/webhook",payload2,{"x-hub-signature-256":"sha256=bad"});
await new Promise(r2=>setTimeout(r2,200));
ok(graphCalls.length===0,"forged webhook skipped");
// activity admin-visible (insecure dev flag on for test)
process.env.CHATBOT_ALLOW_INSECURE_ADMIN="true";
r=await req("GET","/api/facebook/activity");
ok(r.status===200 && Array.isArray(r.j.data.activity) && r.j.data.activity.length>0,"activity visible");
console.log(`v55-contract: ${n} assertions passed`);
srv.close(); graph.close(); process.exit(0);
