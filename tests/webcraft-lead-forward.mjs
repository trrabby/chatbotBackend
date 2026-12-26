// WebCraft own-client lead forwarding (26 Dec 2026, no licence keys):
// leads of the platform's own client (webcraft-chatbot) forward to
// POST https://api.webcraft.com.bd/api/contact (WEBCRAFT_LEAD_API_URL
// override) with a proper summary in message/projectType; phone-only /
// no-valid-email / short-name leads wait in the durable BackgroundJob
// queue (type webcraft.lead.forward, dedupe per lead, never a fake
// email) and send when a later update brings email+name; failures retry
// with backoff via the processor; success marks done; same-contact
// updates never duplicate, new contact info re-forwards; other clients
// never forward. Portal lead note carries the summary block.
// Fetch is mocked — no real endpoint is called.
// Run AFTER `npx tsc`: node tests/webcraft-lead-forward.mjs
import assert from "node:assert";
Object.assign(process.env, {
  WEBCRAFT_LEAD_FORWARD_ENABLED: "true",
  SETTINGS_CACHE_TTL_MS: "0", LICENSE_MODE: "enforce",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-lead-forward",
});
delete process.env.DATABASE_URL;
delete process.env.WEBCRAFT_LEAD_API_URL;
delete process.env.CHATBOT_OWN_CLIENT_KEY;
delete process.env.OWN_CLIENT_KEY;
delete process.env.AI_API_KEY;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── mock fetch (the WebCraft contact endpoint) ── */
const calls = [];
let fetchMode = "ok"; // ok | fail500 | throw
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method, headers: opts.headers,
    body: JSON.parse(opts.body || "{}") });
  if (fetchMode === "throw") throw new Error("network down");
  if (fetchMode === "fail500")
    return { ok: false, status: 500, text: async () => "server exploded" };
  return { ok: true, status: 201, text: async () => JSON.stringify({ success: true }) };
};

/* ── fake prisma: lead + backgroundJob delegates (house pattern) ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k === "AND") return v.every((w) => match(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(row[k]);
      if ("lt" in v) return row[k] && new Date(row[k]) < new Date(v.lt);
      if ("lte" in v) return row[k] && new Date(row[k]) <= new Date(v.lte);
      if ("gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    }
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const sortRows = (list, orderBy) => {
    if (!orderBy) return list;
    const [field, dir] = Object.entries(orderBy)[0] || [];
    return [...list].sort((a, b) =>
      (new Date(a[field] || 0) - new Date(b[field] || 0)) * (dir === "desc" ? -1 : 1));
  };
  return {
    findMany: async (a = {}) => sortRows(rows.filter((r) => match(r, a.where)), a.orderBy)
      .slice(a.skip || 0, (a.skip || 0) + (a.take || 100000)).map((r) => ({ ...r })),
    findFirst: async (a = {}) => { const r = sortRows(rows.filter((x) => match(x, a.where)), a.orderBy)[0]; return r ? { ...r } : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    create: async ({ data }) => {
      if (data.dedupeKey && rows.some((r) => r.dedupeKey === data.dedupeKey))
        throw Object.assign(new Error("unique dedupeKey"), { code: "P2002" });
      const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(),
        ...structuredClone(defaults), ...data };
      rows.push(row); return { ...row };
    },
    update: async ({ where, data }) => {
      const row = find(where);
      if (!row) throw Object.assign(new Error("nf " + name), { code: "P2025" });
      Object.assign(row, data); row.updatedAt = new Date(); return { ...row };
    },
    updateMany: async ({ where, data }) => {
      let c = 0;
      for (const r of rows) if (match(r, where)) { Object.assign(r, data); r.updatedAt = new Date(); c++; }
      return { count: c };
    },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
  };
}
prisma.lead = delegate("lead", { status: "NEW", name: "", phone: "", email: "",
  channel: "web", optIn: true, deletedAt: null, assignedTo: null, note: null });
prisma.backgroundJob = delegate("backgroundJob", { status: "queued", payload: {},
  attempts: 0, maxAttempts: 5, runAt: new Date(), lockedAt: null, lockedBy: null,
  lastError: null, finishedAt: null });

const F = await import("../dist/app/modules/Leads/webcraft-lead-forward.js");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const OWN = "webcraft-chatbot";
const jobs = () => stores.backgroundJob;
const jobFor = (leadId) => jobs().find((j) => j.dedupeKey === `webcraft.lead.forward:${leadId}`);
const waitFor = async (fn, label) => {
  for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.ok(fn(), "waitFor: " + label);
};
const ctx = (over = {}) => ({
  interest: "Elite Store Premium package", language: "banglish", channel: "web",
  source: "buy_intent", intent: "buy",
  landingPage: "https://webcraft.com.bd/pricing?token=secret123#top",
  conversation: [
    { role: "user", content: "elite store premium package er dam koto? urgent, ajkei lagbe" },
    { role: "assistant", content: "Premium package er details dilam. Bearer abcdefgh12345678" },
    { role: "user", content: "amar number 01712345678, email rahim@example.com, kinte chai" },
  ],
  ...over,
});

/* ── 1. summary + payload shape (interest/language/source/intent/turns) ── */
{
  const summary = F.buildWebcraftLeadSummary(
    { id: "x1", clientKey: OWN, name: "Rahim Uddin", phone: "01712345678",
      email: "Rahim@Example.com", productInterest: "Elite Store", channel: "web" }, ctx());
  ok(summary.interest === "Elite Store Premium package", "summary interest from context");
  ok(summary.language === "Banglish (Roman Bangla)", "summary language label");
  ok(summary.sourcePage === "https://webcraft.com.bd/pricing", "landing page query/hash stripped");
  ok(summary.domain === "webcraft.com.bd" && summary.channel === "web", "summary domain/channel");
  ok(/Wants to buy/.test(summary.intent), "intent inferred cautiously: " + summary.intent);
  ok(/High/.test(summary.urgency), "urgency inferred from urgent/ajkei: " + summary.urgency);
  ok(summary.conversation.length === 3, "recent turns kept");
  const joined = summary.conversation.map((t) => t.content).join(" ");
  ok(!joined.includes("01712345678") && joined.includes("[phone]"), "phone redacted in turns");
  ok(!joined.includes("rahim@example.com") && joined.includes("[email]"), "email redacted in turns");
  ok(!joined.includes("abcdefgh12345678"), "secret-shaped token redacted in turns");
  const payload = F.buildWebcraftLeadPayload(summary);
  ok(payload.name === "Rahim Uddin" && payload.email === "rahim@example.com"
    && payload.phone === "01712345678", "payload contact fields");
  ok(payload.projectType === "Elite Store Premium package", "projectType = interest");
  ok(payload.utmSource === "chatbot" && payload.landingPage === "https://webcraft.com.bd/pricing",
    "payload utmSource/landingPage");
  ok(payload.message.length >= 10, "message >= 10 chars");
  for (const frag of ["Interest: Elite Store Premium package", "name Rahim Uddin",
    "phone 01712345678", "email rahim@example.com", "Language: Banglish",
    "web chat on webcraft.com.bd", "Intent:", "Urgency:", "Recent conversation:",
    "Visitor: elite store premium"])
    ok(payload.message.includes(frag), "message summary contains: " + frag);
  ok(F.webcraftLeadApiUrl() === "https://api.webcraft.com.bd/api/contact", "default endpoint URL");
  ok(F.isOwnClientKey(OWN) && !F.isOwnClientKey("some-shop"), "own-client check");
}

/* ── 2. email lead (own client) sends once, job done, portal note ── */
let lead2;
{
  const before = calls.length;
  lead2 = await LeadsService.upsertLead(OWN, {
    name: "Rahim Uddin", phone: "01712345678", email: "rahim@example.com",
    channel: "web", source: "buy_intent", productInterest: "Elite Store Premium package",
    optIn: true, context: ctx(),
  });
  await waitFor(() => calls.length === before + 1, "forward fetch fired");
  const call = calls[before];
  ok(call.url === "https://api.webcraft.com.bd/api/contact" && call.method === "POST",
    "POST to default WebCraft contact endpoint");
  ok(call.body.projectType === "Elite Store Premium package" && call.body.utmSource === "chatbot",
    "forwarded projectType/utmSource");
  ok(call.body.message.includes("Recent conversation:"), "forwarded summary message");
  const job = jobFor(lead2.id);
  ok(job && job.type === "webcraft.lead.forward" && job.clientKey === OWN, "durable job row, dedupe per lead");
  await waitFor(() => jobFor(lead2.id).status === "done", "job marked done");
  ok(jobFor(lead2.id).payload.forward.status === "sent"
    && jobFor(lead2.id).payload.forward.sentAt
    && jobFor(lead2.id).payload.forward.httpStatus === 201, "sent status stored in payload");
  ok(jobFor(lead2.id).payload.summary.interest === "Elite Store Premium package",
    "summary stored in job payload");
  const row = stores.lead.find((r) => r.id === lead2.id);
  ok(row.note.includes("[chatbot-summary]") && row.note.includes("Interest: Elite Store Premium package")
    && row.note.includes("Language: Banglish"), "portal lead note carries summary");
  ok(lead2.note && lead2.note.includes("[chatbot-summary]"), "returned lead carries note");
}

/* ── 3. same-contact update: no duplicate; staff note preserved ── */
{
  const row = stores.lead.find((r) => r.id === lead2.id);
  row.note = "Staff: called once, asked to ring back.\n\n" + row.note;
  const before = calls.length;
  await LeadsService.upsertLead(OWN, {
    name: "Rahim Uddin", phone: "01712345678", email: "rahim@example.com",
    channel: "web", source: "offer_followup", productInterest: "Elite Store Standard",
    optIn: true, context: ctx({ interest: "Elite Store Standard", source: "offer_followup" }),
  });
  await new Promise((r) => setTimeout(r, 80));
  ok(calls.length === before, "same contact update does not re-forward");
  ok(jobs().filter((j) => j.dedupeKey === `webcraft.lead.forward:${lead2.id}`).length === 1,
    "still one job per lead");
  const note = stores.lead.find((r) => r.id === lead2.id).note;
  ok(note.includes("Staff: called once"), "staff note text preserved");
  ok(note.split("[chatbot-summary]").length === 2, "exactly one summary block");
  ok(note.includes("Interest: Elite Store Standard"), "summary block refreshed");
}

/* ── 4. new contact info (phone added to email-only lead) re-forwards ── */
{
  const lead = await LeadsService.upsertLead(OWN, {
    name: "Karim Islam", email: "karim@example.com", channel: "web",
    source: "offer_followup", productInterest: "Chatbot", optIn: true,
    context: ctx({ interest: "Chatbot", source: "offer_followup", language: "en",
      conversation: [{ role: "user", content: "I want the chatbot for my shop" }] }),
  });
  await waitFor(() => jobFor(lead.id)?.status === "done", "email-only lead sent");
  const before = calls.length;
  await LeadsService.upsertLead(OWN, {
    name: "Karim Islam", email: "karim@example.com", phone: "01812345678",
    channel: "web", source: "offer_followup", productInterest: "Chatbot", optIn: true,
    context: ctx({ interest: "Chatbot", source: "offer_followup", language: "en" }),
  });
  await waitFor(() => calls.length === before + 1, "new phone re-forwards");
  ok(calls[before].body.phone === "01812345678", "re-forward carries the new phone");
  ok(jobs().filter((j) => j.dedupeKey === `webcraft.lead.forward:${lead.id}`).length === 1,
    "re-forward reuses the same deduped job row");
  await waitFor(() => jobFor(lead.id).status === "done", "job done again after re-forward");
}

/* ── 5. phone-only lead: queued awaiting email, never a fake email ── */
{
  const before = calls.length;
  const lead = await LeadsService.upsertLead(OWN, {
    name: "Sumon Ali", phone: "01912345678", channel: "web",
    source: "preset:callback", productInterest: "School Management", optIn: true,
    context: ctx({ interest: "School Management", source: "preset:callback", language: "bn",
      conversation: [{ role: "user", content: "স্কুল সফটওয়্যার সম্পর্কে জানতে চাই" }] }),
  });
  await new Promise((r) => setTimeout(r, 80));
  ok(calls.length === before, "phone-only lead is not sent");
  const job = jobFor(lead.id);
  ok(job && job.status === "queued", "phone-only job durably queued");
  ok(job.payload.forward.status === "awaiting_contact"
    && job.payload.forward.reason === "awaiting_email", "awaiting status/reason in payload");
  ok(job.payload.summary.contact.email === "", "no invented email stored");
  ok(job.payload.summary.language === "Bangla", "summary language Bangla");
  ok(new Date(job.runAt) > new Date(), "awaiting job recheck scheduled in future");

  // Later update brings the email: same job sends, once.
  await LeadsService.upsertLead(OWN, {
    name: "Sumon Ali", phone: "01912345678", email: "sumon@example.com",
    channel: "web", source: "preset:callback", productInterest: "School Management",
    optIn: true, context: ctx({ interest: "School Management", source: "preset:callback", language: "bn" }),
  });
  await waitFor(() => calls.length === before + 1, "email update sends the queued lead");
  ok(calls[before].body.email === "sumon@example.com"
    && calls[before].body.projectType === "School Management", "queued lead payload after email");
  await waitFor(() => jobFor(lead.id).status === "done", "queued job done after email");
}

/* ── 6. short name / invalid email wait too ── */
{
  const before = calls.length;
  const lead = await LeadsService.upsertLead(OWN, {
    name: "A", email: "abul@example.com", channel: "web", source: "support",
    productInterest: "Apartment Owner OS", optIn: true,
    context: ctx({ interest: "Apartment Owner OS", source: "support" }),
  });
  await new Promise((r) => setTimeout(r, 60));
  ok(calls.length === before, "name < 2 chars is not sent");
  ok(jobFor(lead.id).payload.forward.reason === "awaiting_name", "awaiting_name reason stored");
  await LeadsService.upsertLead(OWN, {
    name: "Abul Kalam", email: "abul@example.com", channel: "web", source: "support",
    productInterest: "Apartment Owner OS", optIn: true,
    context: ctx({ interest: "Apartment Owner OS", source: "support" }),
  });
  await waitFor(() => calls.length === before + 1, "full name unblocks the send");
  ok(calls[before].body.name === "Abul Kalam", "sent with the real name");

  const before2 = calls.length;
  const bad = await LeadsService.upsertLead(OWN, {
    name: "Bad Email", phone: "01612345678", email: "not-an-email",
    channel: "web", source: "buy_intent", optIn: true, context: ctx(),
  });
  await new Promise((r) => setTimeout(r, 60));
  ok(calls.length === before2, "invalid email is not sent");
  ok(jobFor(bad.id).payload.forward.reason === "invalid_email", "invalid_email reason stored");
  ok(jobFor(bad.id).payload.summary.contact.email === "not-an-email",
    "email stored as given, never replaced with a fake one");
}

/* ── 7. other clients never forward (portal lead + note still saved) ── */
{
  const before = calls.length; const jobCount = jobs().length;
  const lead = await LeadsService.upsertLead("some-shop-client", {
    name: "Shop Customer", phone: "01512345678", email: "customer@example.com",
    channel: "web", source: "buy_intent", productInterest: "Silk Saree", optIn: true,
    context: ctx({ interest: "Silk Saree" }),
  });
  await new Promise((r) => setTimeout(r, 60));
  ok(calls.length === before && jobs().length === jobCount, "other client: no fetch, no job");
  ok(lead && lead.id, "other client portal lead still saved");
  ok(stores.lead.find((r) => r.id === lead.id).note.includes("Interest: Silk Saree"),
    "other client portal note summary still stored");
  const direct = await F.queueOrForwardWebcraftLead(
    { id: "zz1", clientKey: "some-shop-client", name: "X Y", email: "x@example.com" }, ctx());
  ok(direct.status === "skipped_other_client", "direct forward refuses other clients");
}

/* ── 8. failure queues retry with backoff; processor sends when due ── */
{
  fetchMode = "fail500";
  const lead = await LeadsService.upsertLead(OWN, {
    name: "Retry Rahman", phone: "01412345678", email: "retry@example.com",
    channel: "web", source: "buy_intent", productInterest: "Elite Store", optIn: true,
    context: ctx({ interest: "Elite Store" }),
  });
  await waitFor(() => jobFor(lead.id)?.attempts === 1, "failed attempt recorded");
  const job = jobFor(lead.id);
  ok(job.status === "queued", "failure re-queues the job");
  ok(/HTTP 500/.test(job.lastError) && /HTTP 500/.test(job.payload.forward.lastError),
    "error stored on job + payload");
  ok(job.payload.forward.httpStatus === 500, "http status stored in payload");
  const backoff = new Date(job.runAt) - Date.now();
  ok(backoff > 30_000 && backoff <= 61_000, "retry backoff ~60s after attempt 1: " + backoff);

  const before = calls.length;
  let res = await F.processDueWebcraftLeadJobs({ now: new Date() });
  ok(calls.length === before, "processor does not send before runAt");
  fetchMode = "ok";
  res = await F.processDueWebcraftLeadJobs({ now: new Date(Date.now() + 61_000) });
  ok(calls.length === before + 1, "processor sends the due retry");
  ok(jobFor(lead.id).status === "done"
    && jobFor(lead.id).payload.forward.status === "sent", "retry success marks done/sent");
  ok(res.processed >= 1, "processor reports processed count");
}

/* ── 9. attempts exhaust -> failed; processor leaves failed alone ── */
{
  fetchMode = "throw";
  const lead = await LeadsService.upsertLead(OWN, {
    name: "Failing Ferdous", phone: "01312345678", email: "fail@example.com",
    channel: "web", source: "buy_intent", optIn: true, context: ctx(),
  });
  await waitFor(() => jobFor(lead.id)?.attempts === 1, "first failure recorded");
  for (let i = 0; i < 4; i++) await F.attemptWebcraftLeadJob(jobFor(lead.id).id);
  const job = jobFor(lead.id);
  ok(job.attempts === 5 && job.status === "failed", "exhausted after maxAttempts=5");
  ok(job.payload.forward.status === "failed" && /unreachable/.test(job.payload.forward.lastError),
    "failed status/error in payload");
  const before = calls.length;
  fetchMode = "ok";
  await F.processDueWebcraftLeadJobs({ now: new Date(Date.now() + 24 * 3600_000) });
  ok(!calls.slice(before).some((c) => c.body.email === "fail@example.com"),
    "processor never retries a failed job");
}

/* ── 10. env override URL + disabled switch + stale-running reclaim ── */
{
  process.env.WEBCRAFT_LEAD_API_URL = "https://example.test/api/contact";
  ok(F.webcraftLeadApiUrl() === "https://example.test/api/contact", "env override URL");
  const before = calls.length;
  const lead = await LeadsService.upsertLead(OWN, {
    name: "Override Omar", email: "omar@example.com", channel: "web",
    source: "buy_intent", optIn: true, context: ctx(),
  });
  await waitFor(() => calls.length === before + 1, "override endpoint called");
  ok(calls[before].url === "https://example.test/api/contact", "posted to override URL");
  delete process.env.WEBCRAFT_LEAD_API_URL;

  process.env.WEBCRAFT_LEAD_FORWARD_ENABLED = "false";
  const off = await F.queueOrForwardWebcraftLead(
    { id: "off1", clientKey: OWN, name: "Off Lead", email: "off@example.com" }, ctx());
  ok(off.status === "skipped_disabled", "explicit disable switch respected");
  process.env.WEBCRAFT_LEAD_FORWARD_ENABLED = "true";

  // Stale running claim (crashed attempt) is reclaimed by the processor.
  stores.lead.find((r) => r.id === lead.id).email = "omar2@example.com";
  const enq = await F.enqueueWebcraftLeadForward(
    { id: lead.id, clientKey: OWN, name: "Override Omar", email: "omar2@example.com" }, ctx());
  ok(enq.status === "queued", "new email re-arms done job");
  const row = jobs().find((j) => j.id === enq.jobId);
  row.status = "running"; row.lockedAt = new Date(Date.now() - 11 * 60_000);
  row.runAt = new Date(Date.now() - 1000);
  const before2 = calls.length;
  await F.processDueWebcraftLeadJobs({ now: new Date() });
  ok(calls.length === before2 + 1 && calls[before2].body.email === "omar2@example.com",
    "stale running job reclaimed and sent");
  ok(jobFor(lead.id).status === "done", "reclaimed job done");
}

console.log(`webcraft-lead-forward: ${n} assertions passed`);
