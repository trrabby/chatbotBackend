// Preset audit fix: unified botPublicAll preferred for every project
// preset (verified in Elite/School/Apartment/WebCraft backends),
// individual routes optional/disabled, admin/destructive/website/
// generic disabled by default, exact envelopes/headers, live mock
// pull per preset through memory import.
// Run AFTER `npx tsc`: node tests/preset-audit-bot.mjs
Object.assign(process.env, { LICENSE_MODE: "enforce" });
delete process.env.DATABASE_URL; delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + m); };

const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function matches(row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("in" in cond) { if (!cond.in.includes(row[k])) return false; continue; }
      continue;
    }
    if (row[k] !== cond) return false;
  }
  return true;
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  return {
    findMany: async (args = {}) => {
      let r = rows.filter((x) => matches(x, args.where));
      if (args.orderBy) { const [k, d] = Object.entries(args.orderBy)[0];
        r.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (d === "desc" ? -1 : 1)); }
      if (args.take) r = r.slice(0, args.take);
      return r.map((x) => ({ ...x }));
    },
    findFirst: async (args = {}) => { const r = find(args.where); return r ? { ...r } : null; },
    findUnique: async (args = {}) => { const r = find(args.where); return r ? { ...r } : null; },
    create: async ({ data }) => { const row = { id: name + "-" + (seq++),
      createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data };
      rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data)
      rows.push({ id: name + "-" + (seq++), createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where);
      if (!row) throw new Error("not found " + name);
      Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0;
      for (const r of rows) if (matches(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => matches(r, where));
      const [row] = rows.splice(i, 1); return row; },
    deleteMany: async ({ where = {} } = {}) => { const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length }; },
    count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
    upsert: async ({ where, create, update }) => { const row = find(where);
      if (row) { Object.assign(row, update); return { ...row }; }
      const r = { id: name + "-" + (seq++), createdAt: new Date(), updatedAt: new Date(), ...create };
      rows.push(r); return { ...r }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], connector: null });
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active" });
prisma.memoryRun = delegate("memoryRun", { status: "queued", errors: [] });
prisma.auditLog = delegate("auditLog", { metadata: {} });
prisma.chatbotSetting = delegate("chatbotSetting", { clientKey: "default" });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false });

const cat = await import("../dist/app/modules/Connector/connector.catalog.js");
const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const crawl = await import("../dist/app/modules/KnowledgeBase/website.crawl.js");
const publicResolver = async () => ["93.184.216.34"];


/* ── defaults: unified preferred, optional/disabled treatment ── */
for (const preset of ["elite-store","school","apartment","webcraft"]) {
  const routes = cfg.presetRoutes(preset).routes;
  const keys = Object.keys(routes);
  ok(keys[0] === "botPublicAll" && routes.botPublicAll.enabled === true
    && routes.botPublicAll.path === "/api/bot/public/all",
    `${preset}: botPublicAll first + enabled (preferred)`);
  const entry = cat.catalogByKey.get("botPublicAll");
  ok(entry.verified && entry.authHeaderName === "x-chatbot-client-secret"
    && entry.presets.includes(preset), `${preset}: botPublicAll verified + secret header`);
}
for (const preset of ["school","apartment","webcraft"]) {
  const routes = cfg.presetRoutes(preset).routes;
  const enabled = Object.entries(routes).filter(([,d])=>d.enabled).map(([k])=>k);
  // School additionally enables its verified HTML-memory-fetch pages
  // (faq/about/contact/sitemap, live sitemap 27 Dec 2026); the unified
  // bot route stays first/preferred and individual backend routes off.
  const expected = preset === "school"
    ? "botPublicAll,faq,about,contact,sitemap" : "botPublicAll";
  ok(enabled.join(",") === expected,
    `${preset}: botPublicAll preferred enabled (individual optional off${preset === "school" ? ", verified HTML pages on" : ", website off"})`);
}
const eliteRoutes = cfg.presetRoutes("elite-store").routes;
ok(["categoryList","categoryById","brandById","productOptionsById","productRelated","myCoupons","shipmentCarriers","orderManual"]
    .every(k=>eliteRoutes[k]?.enabled===false)
  && ["cartRemoveItem","cartClear","wishlistRemove","wishlistClear","orderCancel","returnCancel"]
    .every(k=>eliteRoutes[k]?.enabled===false)
  && ["delivery","policy","faq","about","contact","terms","privacy","sitemap"]
    .every(k=>eliteRoutes[k]?.enabled===false),
  "elite: admin-only + destructive + website routes disabled by default");
const genericRoutes = cfg.presetRoutes("generic-rest").routes;
ok(Object.values(genericRoutes).every(d=>d.enabled===false),
  "generic: nothing enabled by default (guessed paths)");
ok(cat.catalogByKey.get("siteChatbotConfig").authHeaderName === "x-chatbot-config-secret",
  "siteChatbotConfig uses x-chatbot-config-secret");
ok(cat.catalogByKey.get("productList").listPath === "data.products"
  && cat.catalogByKey.get("brandList").listPath === "data.brands"
  && cat.catalogByKey.get("vendorList").listPath === "data.vendors"
  && cat.catalogByKey.get("flashSaleList").listPath === "data.sales"
  && cat.catalogByKey.get("myOrders").listPath === "data.orders"
  && cat.catalogByKey.get("myReturns").listPath === "data.requests"
  && cat.catalogByKey.get("reviewsByProduct").listPath === "data.reviews"
  && cat.catalogByKey.get("notificationList").listPath === "data.notifications",
  "elite list envelopes exact");
process.env.AUDIT_JWT = "Bearer abc.def";
ok(cfg.authHeadersFor({preset:"elite-store",auth:{headerName:"Authorization",envName:"AUDIT_JWT"}}).Authorization === "abc.def",
  "elite customer auth: raw JWT, Bearer prefix stripped");

/* ── live mock pulls per preset through memory import ── */
const SHAPES = {
  "elite-store": { data: { generatedAt:"2026-12-27", businessType:"ecommerce", sections:{
    store:{name:"Elite Demo Shop",tagline:"Fashion and electronics",phone:"01700000001",email:"shop@example.com",address:"Dhaka"},
    catalogue:{counts:{products:1},categories:[{name:"Saree",slug:"saree"}],brands:[{name:"BrandA",slug:"branda"}],
      products:[{name:"Jamdani Saree",slug:"jamdani-saree",summary:"Handwoven jamdani",description:"Fine jamdani saree",
        imageUrl:"https://img.example.com/s.jpg",variants:[{name:"Red",price:2500,comparePrice:3000,stockStatus:"in_stock"}],
        brand:"BrandA",categories:["Saree"],price:2500,comparePrice:3000,currency:"BDT",stockStatus:"in_stock",rating:4.8,reviewCount:12,url:"/product/jamdani-saree"}],
      pagination:{page:1,totalPages:1}},
    delivery:{title:"Delivery",body:"Cash on delivery across Bangladesh, charge 60 taka"},
    payments:{title:"Payments",body:"COD, bKash and bank"},
    faq:[{question:"Delivery charge koto?",answer:"Dhaka 60 taka, outside 120 taka"}],
    policies:{privacy:{title:"Privacy",body:"We protect customer data"}},
    about:{title:"About us",body:"Trusted online shop since 2020"} },
    memoryText:"Elite Demo Shop sells Jamdani Saree at 2500 taka." } },
  school: { data: {
    school:{name:"Green Valley School",tagline:"Learn and grow",logoUrl:"https://img.example.com/l.png",
      address:"Mirpur, Dhaka",phone:"01700000002",email:"office@school.example.com",officeHours:"9am-4pm",
      admissionOpen:true,admissionSessionLabel:"2027"},
    circulars:[{titleBn:"ভর্তি বিজ্ঞপ্তি",titleEn:"Admission Circular 2027",session:"2027",classes:["Class Six"],
      applicationStart:"2026-12-01",applicationEnd:"2027-01-15",status:"OPEN",seats:120,applicationFee:500,
      eligibilityEn:"Class five passed",contactName:"Office",contactPhone:"01700000002"}],
    notices:[{title:"Winter vacation",body:"School closed 25-31 December",category:"holiday",pinned:true,publishAt:"2026-12-20"}],
    fees:{available:true,structures:[{className:"Class Six",section:"A",shift:"Morning",feeHead:"Monthly tuition",amount:1500,frequency:"MONTHLY",currency:"BDT"}]},
    classes:{session:"2027",classes:[{name:"Class Six",sections:[{name:"A",shift:"Morning",groupName:"Science"}]}]},
    achievements:[{titleEn:"Best School Award",bodyEn:"Won district award 2026",imageUrl:"https://img.example.com/a.jpg"}],
    quickMessages:[{bn:"ভর্তি চলছে",en:"Admission open"}],
    memoryText:"Green Valley School admission open for 2027." } },
  apartment: { data: { generatedAt:"2026-12-27", sections:{
    apartments:[{name:"Lakeview Residence",slug:"lakeview",address:"Uttara, Dhaka",tagline:"Calm family living",
      logoUrl:"https://img.example.com/apt.png",themeColor:"#123456",establishedYear:2018,stats:{buildings:2,units:40}}],
    servicesFacilities:[{apartmentSlug:"lakeview",kind:"facility",title:"Lift and generator",body:"24/7 lift with generator backup",sortOrder:1}],
    pricing:[{apartmentSlug:"lakeview",apartmentName:"Lakeview Residence",buildingName:"Building A",label:"A-5B",
      floor:5,type:"3BHK",sizeSqft:1250,bedrooms:3,monthlyRent:28000,status:"VACANT"}],
    contact:[{apartmentSlug:"lakeview",apartmentName:"Lakeview Residence",phone:"01700000003",email:"manager@example.com",address:"Uttara, Dhaka"}] } } },
  webcraft: { data: { generatedAt:"2026-12-27", source:"webcraft",
    site:{name:"WebCraft",tagline:"Software for Bangladesh",url:"https://webcraft.com.bd"},
    products:[{slug:"elite-store",name:"Elite Store",tagline:"Ecommerce platform",description:"Full online shop system",
      imageUrl:"https://img.example.com/elite.png",url:"https://webcraft.com.bd/products/elite-store",
      packages:[{name:"Starter",planType:"MONTHLY",price:999,comparePrice:1499,currency:"BDT",features:["Products","Orders"]}]}],
    services:[{slug:"custom-software",title:"Custom Software Development",tagline:"Built for your business",
      description:"Custom web applications",features:["Design","Development"],url:"https://webcraft.com.bd/services/custom-software"}],
    contact:{email:"hello@webcraft.com.bd",phone:"01700000004",whatsapp:"01700000004",address:"Dhaka, Bangladesh"},
    portfolio:[{slug:"elitestall",title:"EliteStall Shop",tagline:"Fashion store",description:"Online fashion shop",
      category:"Ecommerce",coverImage:"https://img.example.com/cover.jpg",liveUrl:"https://elitestall.shop",isFeatured:true}],
    testimonials:[{clientName:"Rahim Uddin",clientTitle:"Owner",company:"EliteStall",body:"Sales doubled after launch",rating:5}],
    faq:[{question:"Installation charge?",answer:"3000 taka including first month"}] } },
};
const EXPECT = {
  "elite-store": [/Elite Demo Shop/,/Jamdani Saree/,/Saree/,/Cash on delivery/,/Delivery charge/],
  school: [/Green Valley School/,/Admission Circular 2027/,/Monthly tuition/,/Class Six/,/Winter vacation/,/Best School Award/],
  apartment: [/Lakeview Residence/,/Lift and generator/,/A-5B/,/28000/,/01700000003/],
  webcraft: [/Elite Store/,/999/,/Custom Software Development/,/EliteStall Shop/,/Rahim Uddin/,/Installation charge/],
};
for (const preset of Object.keys(SHAPES)) {
  const clientKey = "audit-" + preset;
  const host = preset.replace(/[^a-z]/g,"") + ".example.com";
  stores.clientConfig.push({ id:"c-"+clientKey, clientKey, businessType:preset,
    allowedDomains:[host], config:{} });
  const applied = await cfg.applyConnectorPreset(clientKey, preset,
    { backendBaseUrl:"https://"+host, websiteUrl:"https://"+host });
  await cfg.saveConnectorRoutes(clientKey, { preset,
    backendBaseUrl:"https://"+host, websiteUrl:"https://"+host,
    routes: applied.routes, pagePatterns: [],
    fieldMapping: applied.fieldMapping,
    auth:{ headerName:"x-chatbot-client-secret", secret:"audit-secret" } });
  const fetched = [];
  const fetcher = async (url, opts={}) => {
    fetched.push({url, headers:opts.headers||{}});
    const u = new URL(url);
    if (u.pathname === "/api/products")
      return { status:200, contentType:"application/json", finalUrl:url,
        body: JSON.stringify({data:{products:[{publicId:"p1",name:"Jamdani Saree",slug:"jamdani-saree",shortDescription:"Handwoven",variants:[{price:2500,comparePrice:3000,stock:5}],brand:{name:"BrandA"},categories:[{category:{name:"Saree"}}],images:[{url:"https://img.example.com/s.jpg"}]}]}}) };
    if (u.pathname === "/api/categories/tree")
      return { status:200, contentType:"application/json", finalUrl:url,
        body: JSON.stringify({data:[{name:"Saree",slug:"saree",children:[]}]}) };
    if (u.pathname === "/api/bot/public/all")
      return { status:200, contentType:"application/json", finalUrl:url,
        body: JSON.stringify(SHAPES[preset]) };
    if (u.pathname === "/")
      return { status:200, contentType:"text/html", finalUrl:url,
        body:`<html><head><title>${preset}</title></head><body><main><p>Public website home page content for visitors.</p></main></body></html>` };
    return { status:404, contentType:"text/html", body:"nf", finalUrl:url };
  };
  const out = await crawl.runWebsiteImport(clientKey, {}, { fetcher, resolver: publicResolver });
  const botCalls = fetched.filter(f=>f.url.includes("/api/bot/public/all"));
  ok(botCalls.length===1 && botCalls[0].headers["x-chatbot-client-secret"]==="audit-secret",
    `${preset}: unified pull once with x-chatbot-client-secret`);
  const entries = stores.knowledgeEntry.filter(e=>e.clientKey===clientKey);
  const text = entries.map(e=>e.title+"\n"+e.body).join("\n");
  ok(EXPECT[preset].every(re=>re.test(text)),
    `${preset}: bot sections memorised (${entries.length} entries: ${entries.map(e=>e.title).slice(0,8).join(" | ")})`);
  ok(out.run.errors.length===0, `${preset}: no pull errors (${JSON.stringify(out.run.errors)})`);
}
console.log(`\npreset-audit-bot: ${pass} pass, ${fail} fail`);
process.exit(fail?1:0);
