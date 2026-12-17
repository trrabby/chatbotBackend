// URL naming: BACKEND_PUBLIC_URL + FRONTEND_URL primary, legacy aliases,
// frontend-looking PUBLIC_BASE_URL treated as frontend + warned.
import assert from "node:assert";
const { resolveUrls, looksLikeFrontendUrl } = await import("../dist/config/index.js");
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
// clear pair
let u=resolveUrls({BACKEND_PUBLIC_URL:"https://chatbotapi.webcraft.com.bd/",FRONTEND_URL:"https://chatbot.webcraft.com.bd/"});
assert.equal(u.backendPublicUrl,"https://chatbotapi.webcraft.com.bd");assert.equal(u.frontendUrl,"https://chatbot.webcraft.com.bd");n+=2;
// legacy aliases correct places
u=resolveUrls({PUBLIC_BASE_URL:"https://chatbotapi.webcraft.com.bd",CHATBOT_FRONTEND_URL:"https://chatbot.webcraft.com.bd"});
assert.equal(u.backendPublicUrl,"https://chatbotapi.webcraft.com.bd");assert.equal(u.frontendUrl,"https://chatbot.webcraft.com.bd");ok(!u.legacyPublicBaseLooksFrontend,"api host not frontend");
// owner trap: frontend domain in PUBLIC_BASE_URL, no frontend url
u=resolveUrls({PUBLIC_BASE_URL:"https://chatbot.webcraft.com.bd"});
ok(u.legacyPublicBaseLooksFrontend,"chatbot.* detected frontend");
ok(u.frontendFromLegacyPublicBase,"treated as frontend");
assert.equal(u.frontendUrl,"https://chatbot.webcraft.com.bd");
assert.equal(u.backendPublicUrl,"");n+=2; // never embed origin
// primary wins over legacy
u=resolveUrls({BACKEND_PUBLIC_URL:"https://api.example.com",PUBLIC_BASE_URL:"https://chatbot.webcraft.com.bd",FRONTEND_URL:"https://chat.example.com"});
assert.equal(u.backendPublicUrl,"https://api.example.com");assert.equal(u.frontendUrl,"https://chat.example.com");n+=2;
ok(looksLikeFrontendUrl("https://chatbot.example.com"),"chatbot.* frontend");
ok(!looksLikeFrontendUrl("https://chatbotapi.example.com"),"chatbotapi.* backend");
console.log(`url-naming: ${n} assertions PASS`);
