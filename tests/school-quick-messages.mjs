// 27 Dec: School Clerk showed ecommerce greeting/chips. Exact regression.
import assert from "node:assert"; import fs from "node:fs";
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++};
const P=await import("../dist/app/modules/Presets/preset-lines.js");
ok(P.normaliseBusinessType("School Store")==="school","school before store");
ok(P.normaliseBusinessType("schoolos")==="school","schoolos");
ok(P.effectiveBusinessType({businessType:"ecommerce",connectorPreset:"school"})==="school","preset wins stale type");
ok(P.effectiveBusinessType({name:"School Clerk",domain:"schoolos.webcraft.com.bd"})==="school","name/domain hint");
const labels=P.defaultPresetLines("school").map(l=>l.labelEn);
for(const x of ["Admission information","Fees","Latest notices","Classes","Contact the school"]) ok(labels.includes(x),x);
ok(!labels.some(l=>/shop|order|parcel|gift/i.test(l)),"no ecommerce chips");
// self-heal seeded ecommerce defaults on school client; custom preserved
const healed=P.resolvePresetLines({stored:JSON.stringify(P.defaultPresetLines("ecommerce")),businessType:"school"});
ok(healed.presetLines[0].id==="admission","seeded ecommerce healed to school");
const custom=[{id:"mine",labelEn:"My chip",labelBn:"আমার",icon:"chat",action:"send-query",enabled:true,order:10}];
ok(P.resolvePresetLines({stored:JSON.stringify(custom),businessType:"school"}).presetLines[0].id==="mine","custom preserved");
const S=await import("../dist/app/modules/Chat/suggest.js");
const chips=S.suggestionsFor({lang:"en",intent:"unknown",productCount:0,nonShop:true,businessType:"school"});
ok(chips.join()=== "Admission information,Fees,Latest notices","school suggest chips");
const chat=fs.readFileSync("src/app/modules/Chat/business-fallback.ts","utf8");
ok(chat.includes("I'm the school's virtual assistant")&&chat.includes("admission, fees, notices or classes"),"school greeting/about");
const lic=fs.readFileSync("src/app/modules/License/license.controller.ts","utf8");
ok(lic.includes('presets.businessType === "ecommerce" ? menuFor')&&!lic.includes("!clientRow?.businessType) ? menuFor"),"menu ecommerce only");
const portal=fs.readFileSync("../chatbot-frontend/app/portal/page.tsx","utf8");
ok(portal.includes('"Quick messages & greeting"')&&portal.includes('setSettingsSection("appearance")'),"portal nav visible");
console.log(`school-quick-messages ${n}/${n}`);
