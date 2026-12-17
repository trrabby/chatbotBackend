import assert from "node:assert";
import zlib from "node:zlib";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  WEBCRAFT_LICENSE_KEY: "shared-key", PORTAL_SSO_SECRET: "sso-secret",
  CHATBOT_ADMIN_KEY: "adminkey", DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123",
  CHATBOT_SHOW: "true", LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY; delete process.env.WEBCRAFT_CONTACT_URL;
const { prisma } = await import("../dist/shared/prisma.js");

// generic in-memory delegate
let seq = 1;
const stores = {};
function matchVal(v, cond) {
  if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ("in" in cond) return cond.in.includes(v);
    if ("gt" in cond) return v > cond.gt;
    if ("gte" in cond) return v >= cond.gte;
    if ("contains" in cond) return String(v||"").toLowerCase().includes(String(cond.contains).toLowerCase());
    if ("not" in cond) return v !== cond.not;
    return true;
  }
  return v === cond;
}
function matches(store, row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") { if (!cond.some(w => matches(store, row, w))) return false; continue; }
    if (k === "AND") { if (!cond.every(w => matches(store, row, w))) return false; continue; }
    if (k === "session") { const s = stores.chatSession.find(x => x.id === row.sessionId); if (!s || !matches("chatSession", s, cond)) return false; continue; }
    if (k.includes("_") && cond && typeof cond === "object") { // composite unique
      for (const [fk, fv] of Object.entries(cond)) if (row[fk] !== fv) return false;
      continue;
    }
    if (!matchVal(row[k], cond)) return false;
  }
  return true;
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const withInclude = (row, args={}) => {
    if (!row) return null;
    const out = { ...row };
    if (args.select) { const sel = {}; for (const k of Object.keys(args.select)) sel[k] = row[k]; return sel; }
    if (args.include?._count) {
      out._count = {};
      for (const rel of Object.keys(args.include._count.select)) {
        const relStore = rel === "chunks" ? "knowledgeChunk" : rel === "messages" ? "chatMessage" : null;
        const fk = rel === "chunks" ? "entryId" : "sessionId";
        out._count[rel] = relStore ? stores[relStore].filter(r => r[fk] === row.id).length : 0;
      }
    }
    if (args.include?.user) out.user = stores.portalUser.find(u => u.id === row.userId) || null;
    if (args.include?.messages) out.messages = stores.chatMessage.filter(m => m.sessionId === row.id).slice(0, args.include.messages.take || 500);
    return out;
  };
  const find = (where) => rows.find(r => matches(name, r, where)) || null;
  return {
    findMany: async (args={}) => { let r = rows.filter(x => matches(name, x, args.where)); if (args.orderBy) { const [k,d]=Object.entries(args.orderBy)[0]; r.sort((a,b)=> (a[k]>b[k]?1:-1)*(d==="desc"?-1:1)); } if (args.take) r=r.slice(0,args.take); return r.map(x=>withInclude(x,args)); },
    findFirst: async (args={}) => withInclude(find(args.where), args),
    findUnique: async (args={}) => withInclude(find(args.where), args),
    create: async ({data}) => { const row = { id: name+"-"+(seq++), createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({data}) => { for (const d of data) rows.push({ id: name+"-"+(seq++), createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({where, data}) => { const row = find(where); if (!row) throw new Error("not found "+name); Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    updateMany: async ({where, data}) => { let n=0; for (const r of rows) if (matches(name,r,where)) { Object.assign(r,data); n++; } return { count: n }; },
    delete: async ({where}) => { const i = rows.findIndex(r=>matches(name,r,where)); const [row]=rows.splice(i,1);
      if (name==="knowledgeEntry") stores.knowledgeChunk = stores.knowledgeChunk.filter(c=>c.entryId!==row.id), stores.knowledgeChunk.length=0, rows===stores.knowledgeEntry;
      return row; },
    deleteMany: async ({where}={}) => { const before=rows.length; for (let i=rows.length-1;i>=0;i--) if (matches(name,rows[i],where)) rows.splice(i,1); return { count: before-rows.length }; },
    count: async (args={}) => rows.filter(r=>matches(name,r,args.where)).length,
    groupBy: async ({by, where}) => { const m=new Map(); for (const r of rows.filter(x=>matches(name,x,where))) { const k=r[by[0]]; m.set(k,(m.get(k)||0)+1);} return [...m].map(([k,n])=>({[by[0]]:k,_count:{_all:n}})); },
    upsert: async ({where, create, update}) => { const row=find(where); if (row) { Object.assign(row,update); return {...row}; } const r={id:name+"-"+(seq++),createdAt:new Date(),updatedAt:new Date(),...create}; rows.push(r); return {...r}; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features:{}, config:{}, licenseStatus:"TRIAL", allowedDomains:[], connector:{} });
prisma.portalUser = delegate("portalUser", { role:"viewer", status:"invited" });
prisma.portalSession = delegate("portalSession", {});
prisma.ssoNonce = delegate("ssoNonce", {});
prisma.knowledgeEntry = delegate("knowledgeEntry", { body:"", language:"auto", visibility:"public", status:"draft", metadata:{}, expiresAt:null, publishedAt:null, sourceName:null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config:{}, status:"disconnected" });
prisma.auditLog = delegate("auditLog", { metadata:{} });
prisma.chatbotSetting = delegate("chatbotSetting", { clientKey:"default" });
prisma.lead = delegate("lead", { status:"NEW" });
prisma.chatSession = delegate("chatSession", { channel:"web" });
prisma.chatMessage = delegate("chatMessage", {});
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved:false });
prisma.$queryRaw = async () => [{ok:1}];

const appMod = await import("../dist/app.js"); const app = appMod.default?.default || appMod.default;
const srv = app.listen(0, "127.0.0.1"); await new Promise(r=>srv.on("listening",r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const req = async (method, path, body, headers={}) => {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE+path, { method, headers: isForm?headers:{"content-type":"application/json",...headers}, body: body===undefined?undefined:isForm?body:JSON.stringify(body) });
  let j=null; try{j=await r.json()}catch{}
  return { status:r.status, j, headers:r.headers };
};
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;console.log("ok -",m);};
const W = { authorization: "Bearer shared-key" };

// crypto pure
const cryptoMod = await import("../dist/app/modules/Platform/platform.crypto.js");
const enc = cryptoMod.encryptSecret("page-token-1234");
ok(enc.startsWith("enc:v1:") && cryptoMod.decryptSecret(enc)==="page-token-1234", "AES-256-GCM roundtrip");
const kb = await import("../dist/app/modules/KnowledgeBase/knowledgebase.service.js");
ok(kb.chunkText("a ".repeat(600)).length>=2, "chunking splits long text");
const ranked = kb.rankChunks([{entryId:"1",title:"Delivery",chunkIndex:0,text:"Delivery charge inside Dhaka is 70 taka, outside 130 taka."}], "delivery charge inside dhaka");
ok(ranked.length===1 && ranked[0].score>0.2, "TF-IDF rank score "+ranked[0]?.score);
// docx stored-zip extraction
function zipStored(name, content) {
  const nameB=Buffer.from(name), data=Buffer.from(content);
  const h=Buffer.alloc(30); h.writeUInt32LE(0x04034b50,0); h.writeUInt16LE(0,8); h.writeUInt32LE(data.length,18); h.writeUInt32LE(data.length,22); h.writeUInt16LE(nameB.length,26);
  return Buffer.concat([h,nameB,data]);
}
const docx = zipStored("word/document.xml","<w:document><w:p><w:r><w:t>Returns within 7 days.</w:t></w:r></w:p></w:document>");
ok(kb.extractUploadText("policy.docx", docx).text.includes("Returns within 7 days"), "docx extract");
const pdfStream = zlib.deflateSync(Buffer.from("BT (Warranty is 1 year) Tj ET"));
const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj<</Length "+pdfStream.length+"/Filter/FlateDecode>>stream\n"), pdfStream, Buffer.from("\nendstream endobj")]);
ok(kb.extractUploadText("w.pdf", pdf).text.includes("Warranty is 1 year"), "pdf extract");
assert.throws(()=>kb.extractUploadText("x.exe", Buffer.from("hi")), /Unsupported/); n++; console.log("ok - unsupported upload rejected");

// provision A (idempotent) + licence + owner invite + domains
let r = await req("POST","/api/platform/provision",{clientKey:"client-alpha-1",webcraftProjectId:"proj-1",shopName:"Alpha Shop",allowedDomains:["https://shop.example.com/","*.example.com"],ownerEmail:"owner@alpha.test",licence:{status:"ACTIVE",validUntil:"2027-01-01T00:00:00Z",chatbot:true,whatsappChannel:true,chatbotMessenger:true,chatbotMonthlyMessages:1000}},W);
ok(r.status===201 && r.j.data.created && r.j.data.owner.inviteToken, "provision A created+invite "+JSON.stringify(r.j).slice(0,200));
const inviteToken = r.j.data.owner.inviteToken;
r = await req("POST","/api/platform/provision",{webcraftProjectId:"proj-1",shopName:"Alpha Shop"},W);
ok(r.status===200 && !r.j.data.created && r.j.data.clientKey==="client-alpha-1", "provision idempotent by projectId");
ok(stores.clientConfig.length===1, "no duplicate client");
r = await req("POST","/api/platform/provision",{clientKey:"client-beta-22",webcraftProjectId:"proj-2",shopName:"Beta",ownerEmail:"owner@beta.test",licence:{status:"ACTIVE",chatbot:true}},W);
const betaInvite = r.j.data.owner.inviteToken;
r = await req("POST","/api/platform/provision",{clientKey:"client-x-333"}, {authorization:"Bearer wrong"});
ok(r.status===401, "provision bad key 401");

// invite accept + login
r = await req("POST","/api/portal/invite/accept",{token:inviteToken,password:"password123",name:"Alpha Owner"});
ok(r.status===200 && r.j.data.token && r.j.data.user.role==="owner", "invite accept owner");
const A = { authorization:"Bearer "+r.j.data.token };
r = await req("POST","/api/portal/invite/accept",{token:inviteToken,password:"password123"});
ok(r.status===401, "invite token single-use");
r = await req("POST","/api/portal/login",{email:"owner@alpha.test",password:"wrong"});
ok(r.status===401, "login wrong password (email only, no clientKey)");
r = await req("POST","/api/portal/login",{email:"owner@alpha.test"});
ok(r.status===400 && /Email and password/.test(r.j.message), "login missing password clear message");
r = await req("POST","/api/portal/login",{email:"owner@alpha.test",password:"password123"});
ok(r.status===200 && r.j.data.token, "login email+password only ok P-07");
r = await req("GET","/api/portal/me",undefined,A);
ok(r.j.data.user.clientKey==="client-alpha-1" && r.j.data.licence.readOnly===true, "me + licence read-only");
ok(r.j.data.licence.features.find(f=>f.key==="whatsappChannel").value===true, "whatsappChannel in licence view");
r = await req("GET","/api/portal/dashboard?clientKey=client-beta-22",undefined,A);
ok(r.status===403, "cross-client query blocked T-02");

// settings within licence + isolation
r = await req("PUT","/api/portal/settings",{values:{chatbot_title:"Alpha Assistant",chatbot_gift_wrap_standard_fee:"100"}},A);
ok(r.status===403, "gift setting blocked without chatbotGift feature: "+r.j.message);
r = await req("PUT","/api/portal/settings",{values:{chatbot_title:"Alpha Assistant"}},A);
ok(r.status===200 && r.j.data.settings.find(s=>s.key==="chatbot_title").value==="Alpha Assistant", "portal settings save");
r = await req("PUT","/api/portal/settings",{values:{chatbot_ai_api_key:"sk-evil"}},A);
ok(r.status===403, "secret setting rejected in portal");
r = await req("POST","/api/portal/invite/accept",{token:betaInvite,password:"password123"});
const B = { authorization:"Bearer "+r.j.data.token };
r = await req("GET","/api/portal/settings",undefined,B);
ok(r.j.data.settings.find(s=>s.key==="chatbot_title").value!=="Alpha Assistant", "settings isolation T-01 (beta title="+JSON.stringify(r.j.data.settings.find(s=>s.key==="chatbot_title").value)+")");

// knowledge CRUD + retrieval + private tier
r = await req("POST","/api/portal/knowledge",{title:"Delivery charges",body:"Delivery charge inside Dhaka is 70 taka. Outside Dhaka delivery charge is 130 taka. Delivery takes 2-3 days.",status:"published"},A);
ok(r.status===201 && r.j.data.index.chunks>=1, "knowledge create+index");
const entryId = r.j.data.entry.id;
r = await req("POST","/api/knowledge-base",{title:"Staff discount",body:"Internal staff discount code is STAFF50 for verified accounts.",status:"published",visibility:"private"},A);
ok(r.status===201, "private knowledge via /knowledge-base alias");
r = await req("POST","/api/portal/test-bot",{message:"What is delivery charge inside Dhaka?"},A);
ok(r.j.data.grounded && r.j.data.chunks[0].title==="Delivery charges", "test-bot grounded chunks");
r = await req("POST","/api/portal/test-bot",{message:"staff discount code"},A);
ok(!JSON.stringify(r.j.data).includes("STAFF50"), "private tier hidden by default");
r = await req("POST","/api/portal/test-bot",{message:"staff discount code",includePrivate:true},A);
ok(JSON.stringify(r.j.data).includes("STAFF50"), "private tier with includePrivate");
// beta cannot see alpha knowledge
r = await req("POST","/api/portal/test-bot",{message:"delivery charge inside Dhaka"},B);
ok(!r.j.data.grounded, "knowledge isolation across clients");
r = await req("GET","/api/portal/knowledge/"+entryId,undefined,B);
ok(r.status===404, "cross-client knowledge get 404");
// re-embed changed only
r = await req("PUT","/api/portal/knowledge/"+entryId,{body:"Delivery charge inside Dhaka is 70 taka. Outside Dhaka delivery charge is 130 taka. Delivery takes 2-3 days."},A);
ok(r.j.data.index.reused>=1 && r.j.data.index.reembedded===0, "hash reuse no re-embed "+JSON.stringify(r.j.data.index));
// upload txt
const form = new FormData();
form.append("file", new Blob(["Warranty policy: every product has 1 year warranty."],{type:"text/plain"}), "warranty.txt");
form.append("status","published");
r = await req("POST","/api/portal/knowledge/upload",form,A);
ok(r.status===201 && r.j.data.extraction.format==="txt", "upload txt "+JSON.stringify(r.j).slice(0,160));
// viewer read-only
r = await req("POST","/api/portal/users/invite",{email:"viewer@alpha.test",role:"viewer"},A);
const vInvite = r.j.data.inviteToken;
r = await req("POST","/api/portal/invite/accept",{token:vInvite,password:"password123"});
const V = { authorization:"Bearer "+r.j.data.token };
r = await req("POST","/api/portal/knowledge",{title:"Nope entry",body:"x"},V);
ok(r.status===403, "viewer cannot write knowledge");
r = await req("GET","/api/portal/dashboard",undefined,V);
ok(r.status===200 && r.j.data.usage.monthlyMessageCap===1000, "viewer dashboard + cap");

// unanswered -> suggest
stores.unansweredQuestion.push({id:"uq1",clientKey:"client-alpha-1",question:"Do you sell gift cards?",resolved:false,createdAt:new Date()});
r = await req("POST","/api/portal/unanswered/uq1/suggest-knowledge",{},A);
ok(r.status===201 && r.j.data.entry.status==="draft", "unanswered -> draft knowledge K-05");
r = await req("POST","/api/portal/unanswered/uq1/suggest-knowledge",{},A);
ok(r.status===200 && !r.j.data.created, "suggest idempotent");

// channels status (seed encrypted)
stores.channelConfig.push({id:"ch1",clientKey:"client-alpha-1",channel:"whatsapp",externalId:"phone-123",tokenEncrypted:enc,config:{displayNumber:"+8801",accessToken:"leak"},status:"connected",createdAt:new Date(),updatedAt:new Date()});
r = await req("GET","/api/portal/channels",undefined,A);
ok(r.j.data.channels[0].hasToken && !JSON.stringify(r.j.data).includes("page-token") && !JSON.stringify(r.j.data).includes("leak"), "channels status no token leak");
ok(r.j.data.licensed.whatsapp===true, "whatsapp licensed flag");
r = await req("GET","/api/portal/install-snippet",undefined,A);
ok(r.j.data.script.includes("client-alpha-1"), "install snippet");

// SSO + replay
const auth = await import("../dist/app/modules/Portal/portal.auth.js");
const ssoTok = auth.signSsoToken({clientKey:"client-alpha-1",email:"sso@alpha.test",role:"staff",exp:Math.floor(Date.now()/1000)+300,nonce:"nonce-1"});
r = await req("POST","/api/portal/sso",{token:ssoTok});
ok(r.status===200 && r.j.data.user.role==="staff", "SSO login");
r = await req("POST","/api/portal/sso",{token:ssoTok});
ok(r.status===401, "SSO replay blocked");
const expired = auth.signSsoToken({clientKey:"client-alpha-1",email:"sso@alpha.test",exp:Math.floor(Date.now()/1000)-10,nonce:"nonce-2"});
r = await req("POST","/api/portal/sso",{token:expired});
ok(r.status===401, "SSO expired blocked");

// report
r = await req("GET","/api/platform/report/client-alpha-1",undefined,W);
ok(r.status===200 && r.j.data.knowledge.entries>=3 && r.j.data.channels.length===1 && r.j.data.health.database==="ok", "platform report W-03");
r = await req("GET","/api/platform/report/client-alpha-1",undefined,{authorization:"Bearer nope"});
ok(r.status===401, "report auth");

// domain allowlist
r = await req("GET","/api/license/public-config?clientKey=client-alpha-1",undefined,{origin:"https://evil.com"});
ok(r.status===403, "domain allowlist blocks evil origin");
r = await req("GET","/api/license/public-config?clientKey=client-alpha-1",undefined,{origin:"https://shop.example.com"});
ok(r.status===200 && r.j.data.enabled===true, "domain allowlist allows shop origin, enabled");
r = await req("GET","/api/license/public-config?clientKey=client-alpha-1");
ok(r.status===200, "no-origin allowed (SDK/curl)");
// rate limit
const guard = await import("../dist/app/modules/Platform/public.guard.js");
process.env.PUBLIC_RATE_LIMIT_PER_MIN="3"; guard.__resetPublicGuard();
let last;
for (let i=0;i<4;i++) last = await req("GET","/api/license/public-config?clientKey=client-beta-22");
ok(last.status===429, "rate limit 429");
process.env.PUBLIC_RATE_LIMIT_PER_MIN="300"; guard.__resetPublicGuard();

// licence read-only: admin + developer
r = await req("POST","/api/admin/clients",{clientKey:"client-alpha-1",features:{chatbot:true}},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===403 && r.j.code==="LICENCE_READ_ONLY", "admin licence edit 403 W-04");
r = await req("POST","/api/dev/login",{username:"dev",password:"devpass123"});
const D = { authorization:"Bearer "+r.j.data.token };
const alphaRow = stores.clientConfig.find(c=>c.clientKey==="client-alpha-1");
r = await req("PATCH","/api/dev/clients/"+alphaRow.id,{features:{chatbotGift:true},force:true},D);
ok(r.status===403, "developer licence edit 403 even with force");
r = await req("PATCH","/api/dev/clients/"+alphaRow.id,{shopName:"Alpha Shop Renamed",allowedDomains:["shop.example.com"]},D);
ok(r.status===200 && r.j.data.licenceReadOnly===true, "developer technical edit allowed");
// break-glass
r = await req("POST","/api/admin/clients/"+alphaRow.id+"/break-glass-pause",{hours:48,reason:"incident"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===200 && r.j.data.hours===24 && r.j.data.clampedToMax24h, "break-glass clamped 24h");
const lic = await import("../dist/app/modules/License/license.service.js");
ok((await lic.LicenseService.isChatbotEnabled("client-alpha-1")).enabled===false, "break-glass blocks chat");
ok(stores.auditLog.some(a=>a.action==="break_glass.pause"), "break-glass audited");
r = await req("POST","/api/dev/clients/"+alphaRow.id+"/break-glass-resume",{},D);
ok(r.status===200 && (await lic.LicenseService.isChatbotEnabled("client-alpha-1")).enabled===true, "break-glass resume");
// admin portal invite (operator fallback)
r = await req("POST","/api/admin/clients/"+alphaRow.id+"/portal-invite",{email:"invited-owner@alpha.test",role:"owner",clientKey:"client-alpha-1"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===201 && r.j.data.invitePath.startsWith("/portal?invite=") && r.j.data.inviteUrl.includes("/portal?invite=") && r.j.data.inviteExpiresAt, "admin portal invite created with expiry");
ok(stores.auditLog.some(a=>a.action==="portal.invite.created" && a.clientKey==="client-alpha-1"), "admin portal invite audited");
r = await req("POST","/api/admin/clients/"+alphaRow.id+"/portal-invite",{email:"x@alpha.test",clientKey:"client-beta-22"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===403, "admin portal invite cross-client guard");
r = await req("POST","/api/admin/clients/"+alphaRow.id+"/portal-invite",{email:"invited-owner@alpha.test"},{"x-chatbot-admin-key":"wrong"});
ok(r.status===401, "admin portal invite requires admin auth");
r = await req("POST","/api/admin/clients/nope/portal-invite",{email:"x@alpha.test"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===404, "admin portal invite unknown client 404");
// already-active: accept the invite, then re-invite same email
const invTok = stores.portalUser.find(u=>u.email==="invited-owner@alpha.test");
r = await req("POST","/api/portal/invite/accept",{token: (await req("POST","/api/admin/clients/"+alphaRow.id+"/portal-invite",{email:"second@alpha.test"},{"x-chatbot-admin-key":"adminkey"})).j.data.invitePath.split("invite=")[1], password:"password123"});
ok(r.status===200, "admin invite link accept works");
r = await req("POST","/api/admin/clients/"+alphaRow.id+"/portal-invite",{email:"second@alpha.test"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===200 && r.j.data.alreadyActive===true && r.j.data.invitePath===null, "admin invite already-active state");
// P-07 multi-client email picker + registered users table
const betaRow = stores.clientConfig.find(c=>c.clientKey==="client-beta-22");
r = await req("POST","/api/admin/clients/"+betaRow.id+"/portal-invite",{email:"owner@alpha.test",role:"staff"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===201 && r.j.data.invitePath, "same email invited to second client");
r = await req("POST","/api/portal/invite/accept",{token:r.j.data.invitePath.split("invite=")[1],password:"password123"});
ok(r.status===200, "second-client invite accept");
r = await req("POST","/api/portal/login",{email:"owner@alpha.test",password:"password123"});
ok(r.status===200 && r.j.data.needsClientChoice===true && r.j.data.choices.length===2 && !r.j.data.token, "multi-client login returns picker, no session yet P-07");
r = await req("POST","/api/portal/login",{email:"owner@alpha.test",password:"password123",clientKey:"client-beta-22"});
ok(r.status===200 && r.j.data.token && r.j.data.user.clientKey==="client-beta-22", "picker choice logs into chosen client");
r = await req("GET","/api/admin/clients/"+alphaRow.id+"/portal-users",undefined,{"x-chatbot-admin-key":"adminkey"});
ok(r.status===200 && Array.isArray(r.j.data) && r.j.data.some(u=>u.email==="owner@alpha.test" && u.status==="active" && "lastLoginAt" in u && "inviteExpiresAt" in u), "admin registered portal users table data P-07");
const secondUser = r.j.data.find(u=>u.email==="second@alpha.test");
r = await req("PATCH","/api/admin/clients/"+alphaRow.id+"/portal-users/"+secondUser.id,{status:"disabled"},{"x-chatbot-admin-key":"adminkey"});
ok(r.status===200 && r.j.data.status==="disabled", "admin disable portal user");
r = await req("GET","/api/portal/users",undefined,A);
ok(r.status===200 && r.j.data.some(u=>u.email==="owner@alpha.test"), "portal owner users list");
// logout revokes
r = await req("POST","/api/portal/logout",{},A);
r = await req("GET","/api/portal/me",undefined,A);
ok(r.status===401, "logout revokes session");

// public home + stats H-01/H-02
let homeRes = await fetch(BASE+"/"); let homeHtml = await homeRes.text();
ok(homeRes.status===200 && homeHtml.includes("https://webcraft.com.bd/contact") && !homeHtml.includes("__WEBCRAFT_CONTACT_URL__"), "public home 200 with default WebCraft contact CTA H-01");
ok(homeHtml.includes("/portal") && homeHtml.includes("webcraft.com.bd"), "public home portal link + footer credit");
ok(homeHtml.includes('id="chat-preview"') && homeHtml.includes("preview-stage") && homeHtml.includes("SCENARIOS"), "animated live-chat preview present H-06");
ok(homeHtml.includes("গল্প থেকে সঠিক পণ্য") && homeHtml.includes("ছবি দিয়ে পণ্য খোঁজা") && homeHtml.includes("ডেলিভারি ও গিফট"), "preview scenarios story/photo/delivery-gift H-06");
ok(homeHtml.includes("prefers-reduced-motion") && homeHtml.includes("IntersectionObserver") && homeHtml.includes("preview-pause"), "preview reduced-motion + off-screen pause + pause button H-06");
ok(!homeHtml.includes("স্থির উদাহরণ"), "static mock replaced by animated preview H-06");
const adminHtml = await (await fetch(BASE+"/admin")).text();
ok(adminHtml.includes("Developer / owner (operator") && !adminHtml.includes("Admin key (one shop)") && !adminHtml.includes("x-chatbot-admin-key") && adminHtml.includes("Registered portal users"), "admin human login developer-only, no admin-key tab V7 + users table P-07");
const portalHtml = await (await fetch(BASE+"/portal")).text();
ok(portalHtml.includes("needsClientChoice") && portalHtml.includes("Portal users"), "portal picker + users page P-07");
process.env.WEBCRAFT_CONTACT_URL = "https://example.test/contact-us";
homeHtml = await (await fetch(BASE+"/")).text();
ok(homeHtml.includes("https://example.test/contact-us"), "public home CTA follows WEBCRAFT_CONTACT_URL env");
delete process.env.WEBCRAFT_CONTACT_URL;
r = await req("GET","/api/public/stats");
ok(r.status===200 && r.j.data.available===true && typeof r.j.data.clients==="number" && typeof r.j.data.conversations==="number" && typeof r.j.data.messagesAnswered==="number" && typeof r.j.data.portalUsers==="number", "public stats aggregate shape H-02");
ok(!JSON.stringify(r.j).includes("alpha.test") && !JSON.stringify(r.j).includes("shopName"), "public stats no PII/client names");
r = await req("GET","/api/health");
ok(r.status===200 || r.status===503, "health endpoint still answers");

console.log(`\nV6 MOCK TEST: ${n} assertions passed`);
srv.close(); process.exit(0);
